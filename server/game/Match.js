// server/game/Match.js — Simulation autoritaire d'un match showdown (BrawlStars-like).
// 10 combattants (humains + bots), CHACUN avec son fighter unique : attaque
// (tir / fusil à pompe / sniper / grenade lobée / mêlée / dards poison) et super
// (barrage / charge / railgun / méga-bombe / saut de choc / nuée toxique).
// Zone de radium, cubes de puissance, buissons. 30 Hz, snapshots JSON compacts 15 Hz.

import { CFG } from './const.js';
import { FIGHTERS, fighterById, trophiesForRank } from './fighters.js';
import { buildDefaultMap, activateMap, moveCircle, pointInBush, rayWall, losClear, blockedAt } from './map.js';
import { Bots } from './Bots.js';

const TAU = Math.PI * 2;
const norm = a => { a %= TAU; if (a > Math.PI) a -= TAU; if (a < -Math.PI) a += TAU; return a; };
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const rnd = (v) => (Math.random() * 2 - 1) * v;

const KIND_IDX = { p: 0, lob: 1, rail: 2, dart: 3 };   // encodage compact des balles

export class Match {
  /** mapDef : carte validée (finalizeMap) issue du pool GameServer — défaut si absente. */
  constructor(id, humans, mapDef = null) {
    this.id = id;
    this.state = 'play';
    this.time = 0;
    this.endT = 0;
    this.units = [];
    this.bullets = [];
    this.cubes = [];
    this.mapDef = mapDef || buildDefaultMap();
    // Caisses vivantes : les MÊMES références sont activées côté collisions
    // (une caisse détruite redevient traversable pour balles + bots).
    this.crates = this.mapDef.crates.map((c, i) => ({ id: i, x: c.x, y: c.y, hp: CFG.CRATE_HP, cubes: c.cubes || 1 }));
    activateMap(this.mapDef, this.crates);
    this.events = [];
    this.zone = { x: 1200, y: 1200, r: 1160, st: 0 };
    this.results = null;
    this.nextId = 1;
    this.tickNo = 0;
    this.zoneAcc = new Map();

    humans.forEach((h, i) => this.addUnit(h, i));
    // Bots pour compléter jusqu'à MAX_PLAYERS (fighter aléatoire pour la variété)
    while (this.units.length < CFG.MAX_PLAYERS) {
      const F = FIGHTERS[Math.floor(Math.random() * FIGHTERS.length)];
      this.addUnit({ userId: null, uname: '', isBot: true, fighter: F.id }, this.units.length);
    }
  }

  addUnit(h, i) {
    const F = fighterById(h.fighter || 'ranger');
    const sp = this.mapDef.spawns;
    const [x, y] = sp[i % sp.length];
    const u = {
      id: this.nextId++,
      uname: h.uname || ('Bot-' + i),
      userId: h.userId || null,
      human: h.human || null,          // connexion WS (humain) ou null (bot)
      isBot: !!h.isBot,
      fighter: F.id, F,
      colorIdx: i % 10,
      x, y, ang: Math.atan2(1200 - y, 1200 - x),
      vx: 0, vy: 0,
      hp: F.hp, mhp: F.hp, dmgMult: 1,
      ammo: F.ammo, ammoT: 0, cd: 0, chg: 0, cubes: 0,
      poison: null,                    // {t, dps, from, acc}
      dash: null,                      // super CHARGE en cours
      leap: null,                      // super SAUT en cours
      dead: false, deathT: 0, rank: 0, kills: 0, dmgDealt: 0, lastDmgT: -99, survivedS: 0,
      inBush: false, moved: false,
      in: { mx: 0, my: 0, ax: 1, ay: 0, ad: 0.55, s: 0, g: 0 },
      bot: h.isBot === false ? null : { state: 'roam', path: [], pathI: 0, pathT: 0, target: null,
        strafe: Math.random() < 0.5 ? 1 : -1, strafeT: 0, reactT: 0, wanderX: 0, wanderY: 0, dodgeT: 0,
        aimErr: CFG.BOT_DIFFICULTY.aimError * (0.75 + Math.random() * 0.8) }
    };
    this.units.push(u);
    return u;
  }

  /** Un humain déconnecte → le bot prend le relais. */
  releaseHuman(conn) {
    for (const u of this.units) {
      if (u.human === conn) { u.human = null; u.isBot = true; }
    }
  }

  alive() { return this.units.filter(u => !u.dead); }

  // ---------------- TICK ----------------
  tick(dt) {
    if (this.state === 'end') return;
    this.time += dt;
    this.tickNo++;

    // 1) IA des bots (tous les 2 ticks suffisent)
    if (this.tickNo % 2 === 0) for (const u of this.units) if (u.isBot && !u.dead) Bots.think(this, u, dt * 2);

    // 2) Mouvement + supers de déplacement (dash / saut)
    for (const u of this.units) {
      if (u.dead) continue;
      if (u.leap) { this.stepLeap(u, dt); continue; }
      if (u.dash) { this.stepDash(u, dt); continue; }
      const m = Math.hypot(u.in.mx, u.in.my);
      let dx = 0, dy = 0;
      if (m > 0.05) {
        const s = Math.min(1, m) * u.F.speed * dt / m;
        dx = u.in.mx * s; dy = u.in.my * s;
        const [nx, ny] = moveCircle(u.x, u.y, dx, dy, CFG.UNIT_R);
        u.vx = (nx - u.x) / dt; u.vy = (ny - u.y) / dt;
        u.x = nx; u.y = ny;
        u.moved = true;
      } else { u.vx = 0; u.vy = 0; u.moved = false; }
      u.inBush = pointInBush(u.x, u.y);
    }

    // 3) Orientation = visée, puis tir / rechargement / super
    for (const u of this.units) {
      if (u.dead) continue;
      if (u.in.ax || u.in.ay) u.ang = Math.atan2(u.in.ay, u.in.ax);
      u.cd = Math.max(0, u.cd - dt);
      if (u.ammo < u.F.ammo) {
        u.ammoT += dt;
        if (u.ammoT >= u.F.reload) { u.ammo++; u.ammoT = 0; }
      } else u.ammoT = 0;
      if (u.dash || u.leap) continue;               // pas d'action pendant une super de déplacement
      if (u.in.s && u.cd <= 0 && u.ammo >= 1) this.fire(u);
      if (u.in.g && u.chg >= 1) { u.in.g = 0; this.useSuper(u); }
      else if (u.in.g) u.in.g = 0;   // consommé même si pas chargée
    }

    // 4) Balles
    this.updateBullets(dt);

    // 5) Zone de radium
    this.updateZone(dt);

    // 6) Régénération hors combat + poison
    for (const u of this.units) {
      if (u.dead) continue;
      if (u.poison) this.tickPoison(u, dt);
      if (u.dead) continue;
      if (this.time - u.lastDmgT >= CFG.REGEN_DELAY && u.hp < u.mhp) {
        u.hp = Math.min(u.mhp, u.hp + u.mhp * CFG.REGEN_PCT * dt);
      }
      u.survivedS = this.time;
    }

    // 7) Ramassage des cubes
    for (const u of this.units) {
      if (u.dead) continue;
      for (let i = this.cubes.length - 1; i >= 0; i--) {
        const c = this.cubes[i];
        if ((u.x - c.x) ** 2 + (u.y - c.y) ** 2 < CFG.CUBE_PICK_R ** 2) {
          this.cubes.splice(i, 1);
          u.mhp += CFG.CUBE_HP; u.hp += CFG.CUBE_HP;
          u.dmgMult += CFG.CUBE_DMG_PCT;
          u.cubes++;
          this.events.push({ e: 'cube', p: u.id, x: c.x, y: c.y });
        }
      }
    }

    // 8) Fin de match
    const alive = this.alive();
    if (alive.length <= 1 || this.time >= CFG.MATCH_MAX_S) this.finish(alive);
  }

  // ---------------- COMBAT ----------------
  /** Aim assist serveur : magnétisme dans un cône + anticipation du déplacement. */
  assistAim(u) {
    const aim = Math.atan2(u.in.ay, u.in.ax);
    const F = u.F.attack;
    let best = null, bestScore = Infinity;
    for (const t of this.units) {
      if (t === u || t.dead) continue;
      const d = dist(u, t);
      if (d > F.range * 1.1) continue;
      if (t.inBush && d > CFG.BUSH_REVEAL_R) continue;      // caché dans un buisson
      const to = Math.atan2(t.y - u.y, t.x - u.x);
      const diff = Math.abs(norm(to - aim));
      if (diff > CFG.ASSIST_CONE) continue;
      if (F.kind !== 'lob' && F.kind !== 'melee' && !losClear(u.x, u.y, t.x, t.y)) continue;
      if (diff < bestScore) { bestScore = diff; best = t; }
    }
    if (!best) return aim;
    const d = dist(u, best);
    // Grenade lobée : la distance de lancer vise la cible
    if (F.kind === 'lob') u.in.ad = Math.max(0.25, Math.min(1, d / F.range));
    const tof = d / F.speed;
    let px = best.x + Math.max(-CFG.ASSIST_LEAD_MAX, Math.min(CFG.ASSIST_LEAD_MAX, best.vx * tof * CFG.ASSIST_LEAD));
    let py = best.y + Math.max(-CFG.ASSIST_LEAD_MAX, Math.min(CFG.ASSIST_LEAD_MAX, best.vy * tof * CFG.ASSIST_LEAD));
    const want = Math.atan2(py - u.y, px - u.x);
    return aim + Math.max(-CFG.ASSIST_MAX, Math.min(CFG.ASSIST_MAX, norm(want - aim)));
  }

  fire(u) {
    const F = u.F.attack;
    const aim = u.isBot ? Math.atan2(u.in.ay, u.in.ax) : this.assistAim(u);
    switch (F.kind) {
      case 'melee': this.meleeFire(u, aim); return;
      case 'lob': this.lobFire(u, aim, F, 'lob'); break;
      case 'single':
        u.ammo--; u.cd = F.cd;
        this.pushBullet(u, aim, F, 'p');
        break;
      case 'shotgun':
        u.ammo--; u.cd = F.cd;
        for (let i = 0; i < F.pellets; i++) {
          const off = (i / (F.pellets - 1) - 0.5) * 2 * F.spread + rnd(0.015);
          this.pushBullet(u, aim + off, F, 'p');
        }
        break;
      case 'darts':
        u.ammo--; u.cd = F.cd;
        for (let i = 0; i < F.pellets; i++) {
          const off = (i / (F.pellets - 1) - 0.5) * 2 * F.spread + rnd(0.02);
          this.pushBullet(u, aim + off, F, 'dart');
        }
        break;
    }
    this.events.push({ e: 'shot', id: u.id, x: Math.round(u.x), y: Math.round(u.y), a: +aim.toFixed(3), k: F.kind });
  }

  /** Attaque de mêlée : arc de choc instantané devant le TANK. */
  meleeFire(u, aim) {
    const F = u.F.attack;
    u.ammo--; u.cd = F.cd;
    for (const t of this.units) {
      if (t.dead || t.id === u.id) continue;
      const d = dist(u, t);
      if (d > F.radius + CFG.HIT_R) continue;
      const diff = Math.abs(norm(Math.atan2(t.y - u.y, t.x - u.x) - aim));
      if (diff > F.arc / 2 + 0.15) continue;
      if (!losClear(u.x, u.y, t.x, t.y)) continue;
      this.damage(t, Math.round(F.dmg * u.dmgMult), u);
    }
    for (const c of this.crates) {
      if (c.hp <= 0) continue;
      if (Math.hypot(c.x - u.x, c.y - u.y) > F.radius + CFG.CRATE_R) continue;
      const diff = Math.abs(norm(Math.atan2(c.y - u.y, c.x - u.x) - aim));
      if (diff <= F.arc / 2 + 0.25) this.hitCrate(c, F.dmg * u.dmgMult, u);
    }
    this.events.push({ e: 'melee', id: u.id, x: Math.round(u.x), y: Math.round(u.y),
      a: +aim.toFixed(3), r: F.radius });
  }

  /** Grenade lobée : vole AU-DESSUS des murs, explose au point visé. */
  lobFire(u, aim, F, kind) {
    u.ammo--; u.cd = F.cd;
    const throwD = Math.max(90, Math.min(F.range, Math.max(0.25, Math.min(1, u.in.ad)) * F.range * 1.06));
    this.bullets.push({
      id: this.nextId++,
      x: u.x + Math.cos(aim) * (CFG.UNIT_R + 2), y: u.y + Math.sin(aim) * (CFG.UNIT_R + 2),
      ang: aim, left: throwD, dmg: F.dmg * u.dmgMult, owner: u.id,
      kind, speed: F.speed, r: F.r || 13, radius: F.radius,
      poison: F.poison ? { dps: F.poison.dps, dur: F.poison.dur } : null
    });
  }

  pushBullet(u, ang, F, kind) {
    this.bullets.push({
      id: this.nextId++,
      x: u.x + Math.cos(ang) * (CFG.UNIT_R + 4), y: u.y + Math.sin(ang) * (CFG.UNIT_R + 4),
      ang, left: F.range, dmg: F.dmg * u.dmgMult, owner: u.id,
      kind, speed: F.speed, r: F.r || 12,
      poison: F.poison ? { dps: F.poison.dps, dur: F.poison.dur } : null
    });
  }

  // ---------------- SUPERS ----------------
  useSuper(u) {
    const S = u.F.super;
    const aim = u.isBot ? Math.atan2(u.in.ay, u.in.ax) : this.assistAim(u);
    u.chg = 0;
    this.events.push({ e: 'super', id: u.id, x: Math.round(u.x), y: Math.round(u.y), a: +aim.toFixed(3), k: S.kind });
    switch (S.kind) {
      case 'barrage':
        for (let i = 0; i < S.pellets; i++) {
          const off = (i / (S.pellets - 1) - 0.5) * 2 * S.spread + rnd(0.01);
          this.pushBullet(u, aim + off, S, 'p');
        }
        break;
      case 'charge':
        u.dash = { ang: aim, speed: S.speed, left: S.dist, dmg: S.dmg * u.dmgMult, hit: new Set() };
        break;
      case 'rail':
        this.bullets.push({
          id: this.nextId++,
          x: u.x + Math.cos(aim) * (CFG.UNIT_R + 4), y: u.y + Math.sin(aim) * (CFG.UNIT_R + 4),
          ang: aim, left: S.range, dmg: S.dmg * u.dmgMult, owner: u.id,
          kind: 'rail', speed: S.speed, r: S.r, pierce: new Set()
        });
        break;
      case 'lob':
        u.in.ad = Math.max(0.25, Math.min(1, u.in.ad));
        this.lobFireSuper(u, aim, S);
        break;
      case 'leap': {
        const d = Math.max(120, Math.min(S.dist, Math.max(0.3, Math.min(1, u.in.ad)) * S.dist * 1.05));
        const tx = u.x + Math.cos(aim) * d, ty = u.y + Math.sin(aim) * d;
        const [lx, ly] = this.freeSpotNear(tx, ty);
        u.leap = { x0: u.x, y0: u.y, x1: lx, y1: ly, t: 0, dur: 0.5 + d * 0.0006 };
        this.events.push({ e: 'leap', id: u.id, x0: Math.round(u.x), y0: Math.round(u.y),
          x1: Math.round(lx), y1: Math.round(ly), d: +u.leap.dur.toFixed(2) });
        break;
      }
    }
  }

  lobFireSuper(u, aim, S) {
    const throwD = Math.max(90, Math.min(S.range, Math.max(0.25, Math.min(1, u.in.ad)) * S.range * 1.06));
    this.bullets.push({
      id: this.nextId++,
      x: u.x + Math.cos(aim) * (CFG.UNIT_R + 2), y: u.y + Math.sin(aim) * (CFG.UNIT_R + 2),
      ang: aim, left: throwD, dmg: S.dmg * u.dmgMult, owner: u.id,
      kind: 'lob', speed: S.speed, r: S.r || 15, radius: S.radius,
      poison: S.poison ? { dps: S.poison.dps, dur: S.poison.dur } : null
    });
  }

  /** Trouve une position libre proche (atterrissage du saut). */
  freeSpotNear(x, y) {
    if (!blockedAt(x, y, CFG.UNIT_R)) return [x, y];
    for (let r = 30; r <= 150; r += 30) {
      for (let a = 0; a < TAU; a += TAU / 8) {
        const nx = x + Math.cos(a) * r, ny = y + Math.sin(a) * r;
        if (!blockedAt(nx, ny, CFG.UNIT_R)) return [nx, ny];
      }
    }
    return [x, y];
  }

  /** Vol du TANK : trajectoire directe (au-dessus des murs), impact à l'arrivée. */
  stepLeap(u, dt) {
    const L = u.leap;
    L.t += dt;
    const p = Math.min(1, L.t / L.dur);
    u.x = L.x0 + (L.x1 - L.x0) * p;
    u.y = L.y0 + (L.y1 - L.y0) * p;
    u.vx = (L.x1 - L.x0) / L.dur; u.vy = (L.y1 - L.y0) / L.dur;
    u.inBush = pointInBush(u.x, u.y);
    if (p >= 1) {
      u.leap = null;
      const S = u.F.super;
      this.events.push({ e: 'boom', x: Math.round(u.x), y: Math.round(u.y), r: S.radius });
      for (const t of this.units) {
        if (t.dead || t === u) continue;
        const d = dist(u, t);
        if (d < S.radius) this.damage(t, Math.round(S.dmg * u.dmgMult * (1 - 0.4 * (d / S.radius))), u);
      }
      for (const c of this.crates) {
        if (c.hp > 0 && Math.hypot(c.x - u.x, c.y - u.y) < S.radius + CFG.CRATE_R) this.hitCrate(c, S.dmg * u.dmgMult, u);
      }
    }
  }

  /** Charge de la BRUTE : fonce, frappe les ennemis traversés, détruit les caisses. */
  stepDash(u, dt) {
    const D = u.dash;
    const step = Math.min(D.left, D.speed * dt);
    const [nx, ny] = moveCircle(u.x, u.y, Math.cos(D.ang) * step, Math.sin(D.ang) * step, CFG.UNIT_R);
    const moved = Math.hypot(nx - u.x, ny - u.y);
    D.left -= moved;
    u.x = nx; u.y = ny;
    u.vx = Math.cos(D.ang) * D.speed; u.vy = Math.sin(D.ang) * D.speed;
    u.inBush = pointInBush(u.x, u.y);
    for (const t of this.units) {
      if (t.dead || t.id === u.id || D.hit.has(t.id)) continue;
      if (dist(u, t) < CFG.HIT_R + 16) { D.hit.add(t.id); this.damage(t, Math.round(D.dmg), u); }
    }
    for (const c of this.crates) {
      if (c.hp > 0 && Math.hypot(c.x - u.x, c.y - u.y) < CFG.CRATE_R + CFG.UNIT_R + 4) {
        this.hitCrate(c, D.dmg, u);
        D.left = 0;                              // la charge s'arrête sur une caisse
      }
    }
    if (moved < step * 0.5) D.left = 0;          // mur → stop
    if (D.left <= 0) u.dash = null;
  }

  // ---------------- POISON ----------------
  applyPoison(victim, poison, attacker) {
    const cur = victim.poison;
    if (cur && cur.t > 0) {                      // rafraîchit, garde le plus fort
      cur.t = Math.max(cur.t, poison.dur); cur.dps = Math.max(cur.dps, poison.dps);
      cur.from = attacker ? attacker.id : cur.from;
    } else {
      victim.poison = { t: poison.dur, dps: poison.dps, from: attacker ? attacker.id : 0, acc: 0 };
    }
  }

  tickPoison(u, dt) {
    const P = u.poison;
    P.t -= dt;
    const dmg = P.dps * dt;
    u.hp -= dmg;
    u.lastDmgT = this.time;
    P.acc += dmg;
    const from = this.units.find(x => x.id === P.from && !x.dead) || null;
    if (P.acc >= 55 || P.t <= 0) {
      const amount = Math.round(P.acc);
      if (amount > 0) {
        if (from) {
          from.dmgDealt += Math.min(amount, u.hp + amount);
          from.chg = Math.min(1, from.chg + amount / from.F.super.charge);
        }
        this.events.push({ e: 'hit', x: Math.round(u.x), y: Math.round(u.y), d: amount,
          v: u.id, k: from ? from.id : 0, p: 1 });
      }
      P.acc = 0;
    }
    if (u.hp <= 0) this.kill(u, from);
    if (P.t <= 0) u.poison = null;
  }

  // ---------------- BALLES ----------------
  explode(b) {
    const owner = this.units.find(u => u.id === b.owner);
    const R = b.radius || 120;
    this.events.push({ e: 'boom', x: Math.round(b.x), y: Math.round(b.y), r: R });
    for (const t of this.units) {
      if (t.dead || t === owner || t.leap) continue;
      const d = dist(b, t);
      if (d < R) {
        const fall = 1 - 0.45 * (d / R);
        this.damage(t, Math.round(b.dmg * fall), owner);
        if (b.poison) this.applyPoison(t, b.poison, owner);
      }
    }
    for (const c of this.crates) {
      if (c.hp > 0 && Math.hypot(c.x - b.x, c.y - b.y) < R + CFG.CRATE_R) this.hitCrate(c, b.dmg, owner);
    }
  }

  hitCrate(c, dmg, attacker) {
    c.hp -= dmg;
    if (c.hp <= 0) {
      this.events.push({ e: 'crate', id: c.id, x: c.x, y: c.y });
      for (let i = 0; i < c.cubes; i++) {
        this.cubes.push({ x: c.x + rnd(28), y: c.y + rnd(28) });
      }
    } else {
      this.events.push({ e: 'cratedmg', id: c.id, hp: Math.max(0, Math.round(c.hp)) });
    }
  }

  updateBullets(dt) {
    for (let bi = this.bullets.length - 1; bi >= 0; bi--) {
      const b = this.bullets[bi];
      const step = b.speed * dt;
      const steps = Math.ceil(step / 14);
      let hit = false;
      for (let s = 0; s < steps && !hit; s++) {
        const sub = step / steps;
        b.x += Math.cos(b.ang) * sub;
        b.y += Math.sin(b.ang) * sub;
        b.left -= sub;

        // Les grenades lobées passent au-dessus de tout, sauf fin de course
        if (b.kind !== 'lob') {
          const wd = rayWall(b.x, b.y, b.ang, sub + 4);
          if (wd < sub + 2) {
            hit = true;
            b.x -= Math.cos(b.ang) * 2; b.y -= Math.sin(b.ang) * 2;
            if (b.kind === 'rail') {
              this.events.push({ e: 'boom', x: Math.round(b.x), y: Math.round(b.y), r: 34, rail: 1 });
            } else {
              let hitCrate = null;
              for (const c of this.crates) {
                if (c.hp > 0 && Math.hypot(c.x - b.x, c.y - b.y) < CFG.CRATE_R + (b.r || 12)) { hitCrate = c; break; }
              }
              if (hitCrate) this.hitCrate(hitCrate, b.dmg, this.units.find(u => u.id === b.owner));
              else this.events.push({ e: 'wall', x: Math.round(b.x), y: Math.round(b.y) });
            }
            break;
          }
        }

        // Unités
        for (const t of this.units) {
          if (t.dead || t.id === b.owner) continue;
          if (b.kind === 'lob' && (t.leap)) continue;
          const rr = CFG.HIT_R + (b.r || 12) - 4;
          if ((t.x - b.x) ** 2 + (t.y - b.y) ** 2 < rr * rr) {
            if (b.kind === 'lob') continue;          // la grenade traverse, explose au point visé
            if (b.kind === 'rail') {
              if (b.pierce.has(t.id)) continue;
              b.pierce.add(t.id);
              this.damage(t, Math.round(b.dmg), this.units.find(u => u.id === b.owner));
              continue;                              // le rail PERCE et continue
            }
            hit = true;
            const attacker = this.units.find(u => u.id === b.owner);
            this.damage(t, Math.round(b.dmg), attacker);
            if (b.poison) this.applyPoison(t, b.poison, attacker);
            break;
          }
        }
        if (b.left <= 0) {
          hit = true;
          if (b.kind === 'lob') this.explode(b);
          break;
        }
      }
      if (hit) this.bullets.splice(bi, 1);
    }
  }

  damage(victim, amount, attacker) {
    if (victim.dead || amount <= 0 || this.state === 'end') return;
    victim.hp -= amount;
    victim.lastDmgT = this.time;
    if (attacker && attacker !== victim && !attacker.dead) {
      attacker.dmgDealt += Math.min(amount, victim.hp + amount);
      attacker.chg = Math.min(1, attacker.chg + amount / attacker.F.super.charge);
    }
    this.events.push({ e: 'hit', x: Math.round(victim.x), y: Math.round(victim.y), d: amount,
      v: victim.id, k: attacker ? attacker.id : 0 });
    if (victim.hp <= 0) this.kill(victim, attacker);
  }

  kill(victim, attacker) {
    victim.dead = true;
    victim.hp = 0;
    victim.deathT = this.time;
    victim.rank = this.alive().length + 1;
    // Lâche ses cubes
    for (let i = 0; i < victim.cubes; i++) this.cubes.push({ x: victim.x + rnd(36), y: victim.y + rnd(36) });
    victim.cubes = 0;
    if (attacker && attacker !== victim) attacker.kills++;
    this.events.push({ e: 'kill', k: attacker ? attacker.id : 0, v: victim.id,
      x: Math.round(victim.x), y: Math.round(victim.y) });
  }

  updateZone(dt) {
    const z = this.zone;
    if (this.time > CFG.ZONE_START_S) {
      z.st = 1;
      z.r = Math.max(CFG.ZONE_MIN_R, 1160 - (this.time - CFG.ZONE_START_S) * CFG.ZONE_SHRINK);
    }
    const prog = Math.max(0, Math.min(1, (1160 - z.r) / (1160 - CFG.ZONE_MIN_R)));
    const dps = CFG.ZONE_DPS0 + (CFG.ZONE_DPS1 - CFG.ZONE_DPS0) * prog;
    for (const u of this.units) {
      if (u.dead) continue;
      const d = Math.hypot(u.x - z.x, u.y - z.y);
      if (d > z.r) {
        u.hp -= dps * dt;
        u.lastDmgT = this.time;
        const acc = (this.zoneAcc.get(u.id) || 0) + dps * dt;
        if (acc >= 100) { this.zoneAcc.set(u.id, 0); }
        else this.zoneAcc.set(u.id, acc);
        if (u.hp <= 0) this.kill(u, null);
      }
    }
  }

  finish(alive) {
    this.state = 'end';
    this.endT = this.time;
    // Classement : morts d'abord inversées, puis survivants (le gagnant = dernier debout / plus de PV)
    const dead = this.units.filter(u => u.dead).sort((a, b) => b.deathT - a.deathT);
    const survivors = this.units.filter(u => !u.dead).sort((a, b) => b.hp - a.hp);
    const order = [...survivors, ...dead];
    order.forEach((u, i) => { u.rank = i + 1; });
    const winner = order[0];
    this.results = {
      winnerId: winner ? winner.id : 0,
      ranking: order.map(u => ({
        id: u.id, userId: u.userId, uname: u.uname, bot: u.isBot, fighter: u.fighter,
        rank: u.rank, kills: u.kills, deaths: u.dead ? 1 : 0, cubes: u.cubes,
        dmg: Math.round(u.dmgDealt), survived: Math.round(u.survivedS)
      }))
    };
    this.events.push({ e: 'end' });
  }

  /** Gains pour les humains (appliqués par le GameServer en BDD) — trophées par rang. */
  gainsFor(u) {
    const tr = trophiesForRank(u.rank);
    return {
      trophies: tr,
      coins: (u.rank === 1 ? 100 : 25) + u.kills * 10,
      xp: (u.rank === 1 ? 50 : 20) + u.kills * 15
    };
  }

  // ---------------- SNAPSHOT ----------------
  snapshot(myId) {
    const p = [];
    for (const u of this.units) {
      const flags = (u.inBush ? 1 : 0) | (u.dead ? 2 : 0) | (u.chg >= 1 ? 4 : 0) |
        (u.poison && u.poison.t > 0 ? 16 : 0) | (u.leap ? 32 : 0) | (u.dash ? 64 : 0);
      p.push([
        u.id,
        Math.round(u.x), Math.round(u.y),
        +u.ang.toFixed(2),
        Math.round(u.hp), Math.round(u.mhp),
        flags,
        u.cubes,
        Math.round(u.chg * 100),
        u.ammo, Math.round(u.cd * 100), Math.round(u.ammoT * 100)
      ]);
    }
    const b = this.bullets.map(x => [x.id, Math.round(x.x), Math.round(x.y),
      +x.ang.toFixed(2), KIND_IDX[x.kind] || 0, Math.round(x.speed)]);
    const cr = this.crates.map(c => [c.id, Math.max(0, Math.round(c.hp))]);
    const cb = this.cubes.map(c => [Math.round(c.x), Math.round(c.y)]);
    const snap = {
      t: 'st', tk: this.tickNo, z: [1200, 1200, Math.round(this.zone.r), this.zone.st],
      p, b, cr, cb, ev: this.events
    };
    this.events = [];
    return snap;
  }
}
