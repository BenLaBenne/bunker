// server/game/Match.js — Simulation autoritaire d'un match showdown (BrawlStars-like).
// 10 combattants (humains + bots), fusil à pompe 5 plombs, munitions, super chargée,
// zone de radium, cubes de puissance, buissons. 30 Hz, snapshots JSON compacts 15 Hz.

import { CFG } from './const.js';
import { walls, bushes, crates as mapCrates, spawns, moveCircle, pointInBush, rayWall, losClear } from './map.js';
import { Bots } from './Bots.js';

const TAU = Math.PI * 2;
const norm = a => { a %= TAU; if (a > Math.PI) a -= TAU; if (a < -Math.PI) a += TAU; return a; };
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const rnd = (v) => (Math.random() * 2 - 1) * v;

export class Match {
  constructor(id, humans) {
    this.id = id;
    this.state = 'play';
    this.time = 0;
    this.endT = 0;
    this.units = [];
    this.bullets = [];
    this.cubes = [];
    this.crates = mapCrates.map((c, i) => ({ id: i, x: c.x, y: c.y, hp: c.hp, cubes: c.cubes }));
    this.events = [];
    this.zone = { x: 1200, y: 1200, r: 1160, st: 0 };
    this.results = null;
    this.nextId = 1;
    this.tickNo = 0;
    this.zoneAcc = new Map();   // unitId → dégâts de zone accumulés (inutile d'envoyer chaque tick)

    humans.forEach((h, i) => this.addUnit(h, i));
    // Bots pour compléter jusqu'à MAX_PLAYERS
    while (this.units.length < CFG.MAX_PLAYERS) {
      this.addUnit({ userId: null, uname: '', isBot: true }, this.units.length);
    }
  }

  addUnit(h, i) {
    const [x, y] = spawns[i % spawns.length];
    const u = {
      id: this.nextId++,
      uname: h.uname || ('Bot-' + i),
      userId: h.userId || null,
      human: h.human || null,          // connexion WS (humain) ou null (bot)
      isBot: !!h.isBot,
      colorIdx: i % 10,
      x, y, ang: Math.atan2(1200 - y, 1200 - x),
      vx: 0, vy: 0,
      hp: CFG.HP, mhp: CFG.HP, dmgMult: 1,
      ammo: CFG.AMMO, ammoT: 0, cd: 0, chg: 0, cubes: 0,
      dead: false, deathT: 0, rank: 0, kills: 0, dmgDealt: 0, lastDmgT: -99, survivedS: 0,
      inBush: false, moved: false,
      in: { mx: 0, my: 0, ax: 1, ay: 0, s: 0, g: 0 },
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
      if (u.human === conn) { u.human = null; u.isBot = true; u.uname = u.uname; }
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

    // 2) Mouvement
    for (const u of this.units) {
      if (u.dead) continue;
      const m = Math.hypot(u.in.mx, u.in.my);
      let dx = 0, dy = 0;
      if (m > 0.05) {
        const s = Math.min(1, m) * CFG.SPEED * dt / m;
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
      if (u.ammo < CFG.AMMO) {
        u.ammoT += dt;
        if (u.ammoT >= CFG.RELOAD_S) { u.ammo++; u.ammoT = 0; }
      } else u.ammoT = 0;
      if (u.in.s && u.cd <= 0 && u.ammo >= 1) this.fire(u);
      if (u.in.g && u.chg >= 1) { u.in.g = 0; this.throwSuper(u); }
      else if (u.in.g) u.in.g = 0;   // consommé même si pas chargée
    }

    // 4) Balles
    this.updateBullets(dt);

    // 5) Zone de radium
    this.updateZone(dt);

    // 6) Régénération hors combat
    for (const u of this.units) {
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
    let best = null, bestScore = Infinity;
    for (const t of this.units) {
      if (t === u || t.dead) continue;
      const d = dist(u, t);
      if (d > CFG.RANGE * 1.1) continue;
      if (t.inBush && d > CFG.BUSH_REVEAL_R) continue;      // caché dans un buisson
      const to = Math.atan2(t.y - u.y, t.x - u.x);
      const diff = Math.abs(norm(to - aim));
      if (diff > CFG.ASSIST_CONE) continue;
      if (!losClear(u.x, u.y, t.x, t.y)) continue;
      if (diff < bestScore) { bestScore = diff; best = t; }
    }
    if (!best) return aim;
    const d = dist(u, best);
    const tof = d / CFG.BULLET_SPEED;
    let px = best.x + Math.max(-CFG.ASSIST_LEAD_MAX, Math.min(CFG.ASSIST_LEAD_MAX, best.vx * tof * CFG.ASSIST_LEAD));
    let py = best.y + Math.max(-CFG.ASSIST_LEAD_MAX, Math.min(CFG.ASSIST_LEAD_MAX, best.vy * tof * CFG.ASSIST_LEAD));
    const want = Math.atan2(py - u.y, px - u.x);
    return aim + Math.max(-CFG.ASSIST_MAX, Math.min(CFG.ASSIST_MAX, norm(want - aim)));
  }

  fire(u) {
    const aim = u.isBot ? Math.atan2(u.in.ay, u.in.ax) : this.assistAim(u);
    u.ammo--; u.cd = CFG.COOLDOWN;
    for (let i = 0; i < CFG.PELLETS; i++) {
      const off = CFG.PELLETS === 1 ? 0 : (i / (CFG.PELLETS - 1) - 0.5) * 2 * CFG.SPREAD + rnd(0.015);
      const a = aim + off;
      this.bullets.push({
        id: this.nextId++,
        x: u.x + Math.cos(a) * (CFG.UNIT_R + 4), y: u.y + Math.sin(a) * (CFG.UNIT_R + 4),
        ang: a, left: CFG.RANGE, dmg: CFG.PELLET_DMG * u.dmgMult, owner: u.id, kind: 'p'
      });
    }
    this.events.push({ e: 'shot', id: u.id, x: Math.round(u.x), y: Math.round(u.y), a: +aim.toFixed(3) });
  }

  throwSuper(u) {
    const aim = Math.atan2(u.in.ay, u.in.ax);
    u.chg = 0;
    this.bullets.push({
      id: this.nextId++,
      x: u.x + Math.cos(aim) * (CFG.UNIT_R + 4), y: u.y + Math.sin(aim) * (CFG.UNIT_R + 4),
      ang: aim, left: CFG.SUPER_RANGE, dmg: CFG.SUPER_DMG * u.dmgMult, owner: u.id, kind: 'g'
    });
    this.events.push({ e: 'super', id: u.id, x: Math.round(u.x), y: Math.round(u.y), a: +aim.toFixed(3) });
  }

  explode(b) {
    const owner = this.units.find(u => u.id === b.owner);
    this.events.push({ e: 'boom', x: Math.round(b.x), y: Math.round(b.y), r: CFG.SUPER_R });
    for (const t of this.units) {
      if (t.dead || t === owner) continue;
      const d = dist(b, t);
      if (d < CFG.SUPER_R) {
        const fall = 1 - 0.5 * (d / CFG.SUPER_R);
        this.damage(t, Math.round(b.dmg * fall), owner);
      }
    }
    for (const c of this.crates) {
      if (c.hp > 0 && Math.hypot(c.x - b.x, c.y - b.y) < CFG.SUPER_R + CFG.CRATE_R) this.hitCrate(c, b.dmg, owner);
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
    const speed = (b) => b.kind === 'g' ? CFG.SUPER_SPEED : CFG.BULLET_SPEED;
    for (let bi = this.bullets.length - 1; bi >= 0; bi--) {
      const b = this.bullets[bi];
      const step = speed(b) * dt;
      const steps = Math.ceil(step / 14);
      let hit = false;
      for (let s = 0; s < steps && !hit; s++) {
        const sub = step / steps;
        b.x += Math.cos(b.ang) * sub;
        b.y += Math.sin(b.ang) * sub;
        b.left -= sub;
        // murs / caisses
        const wd = rayWall(b.x, b.y, b.ang, sub + 4);
        if (wd < sub + 2) {
          hit = true;
          b.x -= Math.cos(b.ang) * 2; b.y -= Math.sin(b.ang) * 2;
          if (b.kind === 'g') this.explode(b);
          else {
            // caisse touchée ?
            let hitCrate = null;
            for (const c of this.crates) {
              if (c.hp > 0 && Math.hypot(c.x - b.x, c.y - b.y) < CFG.CRATE_R + CFG.BULLET_R) { hitCrate = c; break; }
            }
            if (hitCrate) this.hitCrate(hitCrate, b.dmg, this.units.find(u => u.id === b.owner));
            else this.events.push({ e: 'wall', x: Math.round(b.x), y: Math.round(b.y) });
          }
          break;
        }
        // unités
        for (const t of this.units) {
          if (t.dead || t.id === b.owner) continue;
          const rr = CFG.HIT_R + (b.kind === 'g' ? 6 : CFG.BULLET_R - 4);
          if ((t.x - b.x) ** 2 + (t.y - b.y) ** 2 < rr * rr) {
            hit = true;
            if (b.kind === 'g') this.explode(b);
            else this.damage(t, Math.round(b.dmg), this.units.find(u => u.id === b.owner));
            break;
          }
        }
        if (b.left <= 0) {
          hit = true;
          if (b.kind === 'g') this.explode(b);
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
      attacker.chg = Math.min(1, attacker.chg + amount / CFG.SUPER_CHARGE_DMG);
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
        id: u.id, userId: u.userId, uname: u.uname, bot: u.isBot,
        rank: u.rank, kills: u.kills, deaths: u.dead ? 1 : 0, cubes: u.cubes,
        dmg: Math.round(u.dmgDealt), survived: Math.round(u.survivedS)
      }))
    };
    this.events.push({ e: 'end' });
  }

  /** Gains pour les humains (appliqués par le GameServer en BDD). */
  gainsFor(u) {
    const win = u.rank === 1;
    return {
      trophies: win ? 8 : 3,
      coins: (win ? 100 : 25) + u.kills * 10,
      xp: (win ? 50 : 20) + u.kills * 15
    };
  }

  // ---------------- SNAPSHOT ----------------
  snapshot(myId) {
    const p = [];
    for (const u of this.units) {
      p.push([
        u.id,
        Math.round(u.x), Math.round(u.y),
        +u.ang.toFixed(2),
        Math.round(u.hp), Math.round(u.mhp),
        (u.inBush ? 1 : 0) | (u.dead ? 2 : 0) | (u.chg >= 1 ? 4 : 0),
        u.cubes,
        Math.round(u.chg * 100),
        u.ammo, Math.round(u.cd * 100), Math.round(u.ammoT * 100)
      ]);
    }
    const b = this.bullets.map(x => [x.id, Math.round(x.x), Math.round(x.y), +x.ang.toFixed(2), x.kind === 'g' ? 1 : 0]);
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

export { walls, bushes };
