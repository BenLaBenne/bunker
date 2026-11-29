// server/game/Match.js — Simulation autoritaire d'un match (façon BrawlStars).
// MODES : Survie SOLO / DUO / TRIO (zone de radium, un seul survivant par équipe)
// et DM / TDM (réapparition, victoire au score de kills).
// Chaque combattant a son fighter unique : attaque (tir / pompe / lob / mêlée /
// dards) avec EFFETS SPÉCIAUX (poison, brûlure, ralenti, étourdi) et super.
// Buissons façon BrawlStars : chaque joueur ne reçoit que ce qu'il VOIT
// (snapshot filtré par destinataire). Emotes et tags au sol diffusés en events.
// 30 Hz, snapshots JSON compacts 15 Hz.

import { CFG, MODES, TEAM_COLORS } from './const.js';
import { FIGHTERS, fighterById, trophiesForRank } from './fighters.js';
import { buildDefaultMap, activateMap, moveCircle, pointInBush, rayWall, losClear, blockedAt } from './map.js';
import { Bots } from './Bots.js';

const TAU = Math.PI * 2;
const norm = a => { a %= TAU; if (a > Math.PI) a -= TAU; if (a < -Math.PI) a += TAU; return a; };
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const rnd = (v) => (Math.random() * 2 - 1) * v;

const KIND_IDX = { p: 0, lob: 1, rail: 2, dart: 3 };   // encodage compact des balles

// Bits de flags du snapshot (états visibles par le client)
export const FL = {
  BUSH: 1, DEAD: 2, READY: 4, POISON: 16, LEAP: 32, DASH: 64,
  BURN: 128, SLOW: 256, STUN: 512
};

export class Match {
  /** humans : [{userId, uname, human, isBot:false, fighter, party (id d'équipe
   *  entre amis ou null), skin, tag, emotes}] — mapDef : carte validée. */
  constructor(id, humans, mapDef = null, mode = 'solo') {
    this.id = id;
    this.mode = MODES[mode] ? mode : 'solo';
    this.M = MODES[this.mode];
    this.state = 'play';
    this.time = 0;
    this.endT = 0;
    this.units = [];
    this.bullets = [];
    this.cubes = [];
    this.mapDef = mapDef || buildDefaultMap();
    // Caisses vivantes : les MÊMES références sont activées côté collisions
    this.crates = this.mapDef.crates.map((c, i) => ({ id: i, x: c.x, y: c.y, hp: CFG.CRATE_HP, cubes: c.cubes || 1 }));
    activateMap(this.mapDef, this.crates);
    this.events = [];
    this.zone = { x: 1200, y: 1200, r: 1160, st: 0 };
    this.results = null;
    this.nextId = 1;
    this.tickNo = 0;
    this.zoneAcc = new Map();
    this.teamScores = [0, 0];          // TDM : kills par équipe (2 équipes max)

    this.buildTeams(humans);
  }

  /** Répartit humains (amis regroupés) + bots en équipes selon le mode. */
  buildTeams(humans) {
    const M = this.M;
    const teamCount = Math.max(Math.ceil(M.count / M.teamSize), Math.ceil(humans.length / M.teamSize));
    const teams = Array.from({ length: teamCount }, () => []);

    // 1) Les amis (party) forment une équipe
    const singles = [];
    let ti = 0;
    if (M.teamSize > 1) {
      const parties = new Map();
      for (const h of humans) {
        if (h.party) {
          if (!parties.has(h.party)) parties.set(h.party, []);
          const g = parties.get(h.party);
          (g.length < M.teamSize ? g : singles).push(h);
        } else singles.push(h);
      }
      for (const [, members] of parties) { teams[ti++] = members; }
    } else {
      // solo / dm : chaque humain seul dans son équipe
      for (const h of humans) teams[ti++] = [h];
    }

    // 2) Les autres humains : chacun dans une équipe nouvelle (avec des bots en
    //    teammate — jamais forcé avec un inconnu)
    for (const h of singles) { if (ti < teamCount) teams[ti++] = [h]; else teams[teams.length - 1].push(h); }

    // 3) Bots : complète les équipes avec humains, puis équipes de bots
    const specs = [];
    let colorIdx = 0, spawnIdx = 0;
    const pushUnit = (spec, team) => {
      specs.push({ ...spec, team, colorIdx: colorIdx % 10, spawn: spawnIdx++ });
      colorIdx++;
    };
    const nextBot = () => ({ userId: null, uname: '', isBot: true, human: null,
      fighter: FIGHTERS[Math.floor(Math.random() * FIGHTERS.length)].id });
    for (const members of teams) {
      for (const h of members) pushUnit(h, teams.indexOf(members));
      for (let k = members.length; k < M.teamSize; k++) pushUnit(nextBot(), teams.indexOf(members));
    }
    while (specs.length < M.count) {
      const team = teams.length;
      teams.push([]);
      for (let k = 0; k < M.teamSize; k++) pushUnit(nextBot(), team);
    }

    // Les spawns sont contigus par équipe → les équipiers apparaissent ensemble
    for (const spec of specs) this.addUnit(spec, spec.spawn);
  }

  addUnit(spec, spawnIdx) {
    const F = fighterById(spec.fighter || 'ranger');
    const sp = this.mapDef.spawns;
    const [x, y] = sp[spawnIdx % sp.length];
    const u = {
      id: this.nextId++,
      uname: spec.uname || ('Bot-' + this.nextId),
      userId: spec.userId || null,
      human: spec.human || null,
      isBot: !!spec.isBot,
      fighter: F.id, F,
      team: spec.team || 0,
      colorIdx: spec.colorIdx || 0,
      skin: spec.skin || null, tag: spec.tag || null, emotes: spec.emotes || [],
      x, y, ang: Math.atan2(1200 - y, 1200 - x),
      vx: 0, vy: 0,
      hp: F.hp, mhp: F.hp, dmgMult: 1,
      ammo: F.ammo, ammoT: 0, cd: 0, chg: 0, cubes: 0,
      fx: null,                         // effet en cours {kind, dps, t, from, acc}
      slowT: 0, slowPct: 0, stunT: 0,
      revealT: 0,                       // révélation forcée (tir dans un buisson)
      safeT: 0,                         // protection au respawn (dm/tdm)
      respawnT: 0,
      dash: null, leap: null,
      dead: false, deathT: 0, rank: 0, kills: 0, deaths: 0, dmgDealt: 0, lastDmgT: -99, survivedS: 0,
      inBush: false, moved: false,
      lastEmoteT: -9, lastTagT: -9,
      in: { mx: 0, my: 0, ax: 1, ay: 0, ad: 0.55, s: 0, g: 0 },
      bot: spec.isBot === false ? null : { state: 'roam', path: [], pathI: 0, pathT: 0, target: null,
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
  unit(id) { return this.units.find(u => u.id === id) || null; }
  unitByConn(conn) { return this.units.find(u => u.human === conn) || null; }

  // ---------------- TICK ----------------
  tick(dt) {
    if (this.state === 'end') return;
    this.time += dt;
    this.tickNo++;

    // 1) IA des bots (tous les 2 ticks suffisent)
    if (this.tickNo % 2 === 0) for (const u of this.units) if (u.isBot && !u.dead) Bots.think(this, u, dt * 2);

    // 2) Mouvement + supers de déplacement (dash / saut) + séparation des unités
    for (const u of this.units) {
      if (u.dead) continue;
      u.revealT = Math.max(0, u.revealT - dt);
      u.safeT = Math.max(0, u.safeT - dt);
      u.slowT = Math.max(0, u.slowT - dt);
      if (u.leap) { this.stepLeap(u, dt); continue; }
      if (u.dash) { this.stepDash(u, dt); continue; }
      if (u.stunT > 0) {                       // étourdi : ne bouge pas
        u.stunT = Math.max(0, u.stunT - dt);
        u.vx = 0; u.vy = 0; u.moved = false;
        u.inBush = pointInBush(u.x, u.y);
        continue;
      }
      const m = Math.hypot(u.in.mx, u.in.my);
      let dx = 0, dy = 0;
      if (m > 0.05) {
        const spd = u.F.speed * (u.slowT > 0 ? (1 - u.slowPct) : 1);   // ralenti
        const s = Math.min(1, m) * spd * dt / m;
        dx = u.in.mx * s; dy = u.in.my * s;
        const [nx, ny] = moveCircle(u.x, u.y, dx, dy, CFG.UNIT_R);
        u.vx = (nx - u.x) / dt; u.vy = (ny - u.y) / dt;
        u.x = nx; u.y = ny;
        u.moved = true;
      } else { u.vx = 0; u.vy = 0; u.moved = false; }
      u.inBush = pointInBush(u.x, u.y);
    }
    this.separateUnits();

    // 3) Orientation = visée, puis tir / rechargement / super
    for (const u of this.units) {
      if (u.dead) continue;
      if (u.in.ax || u.in.ay) u.ang = Math.atan2(u.in.ay, u.in.ax);
      u.cd = Math.max(0, u.cd - dt);
      if (u.ammo < u.F.ammo) {
        u.ammoT += dt;
        if (u.ammoT >= u.F.reload) { u.ammo++; u.ammoT = 0; }
      } else u.ammoT = 0;
      if (u.dash || u.leap || u.stunT > 0) continue;   // rien pendant une super de déplacement ni étourdi
      if (u.in.s && u.cd <= 0 && u.ammo >= 1) this.fire(u);
      if (u.in.g && u.chg >= 1) { u.in.g = 0; this.useSuper(u); }
      else if (u.in.g) u.in.g = 0;   // consommé même si pas chargée
    }

    // 4) Balles
    this.updateBullets(dt);

    // 5) Zone de radium (modes survie uniquement)
    if (this.M.zone) this.updateZone(dt);

    // 6) Régénération hors combat + effets (poison / brûlure)
    for (const u of this.units) {
      if (u.dead) continue;
      if (u.fx) this.tickStatus(u, dt);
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

    // 8) Réapparition (DM / TDM)
    if (this.M.respawn) {
      for (const u of this.units) {
        if (!u.dead || u.respawnT <= 0) continue;
        u.respawnT -= dt;
        if (u.respawnT <= 0) this.doRespawn(u);
      }
    }

    // 9) Fin de match
    this.checkEnd();
  }

  checkEnd() {
    const alive = this.alive();
    if (this.M.respawn) {
      if (this.mode === 'dm') {
        if (alive.some(u => u.kills >= this.M.killTarget)) return this.finish(alive);
      } else if (this.mode === 'tdm') {
        if (this.teamScores[0] >= this.M.killTarget || this.teamScores[1] >= this.M.killTarget) return this.finish(alive);
      }
      if (this.time >= this.M.timeS) this.finish(alive);
    } else {
      if (alive.length <= 1 || this.time >= this.M.timeS) this.finish(alive);
    }
  }

  /** Les unités vivantes ne se chevauchent plus : écartement doux (2 par 2). */
  separateUnits() {
    const live = this.units.filter(u => !u.dead && !u.leap && !u.dash);
    const min = CFG.UNIT_R * 1.7;
    for (let i = 0; i < live.length; i++) {
      for (let j = i + 1; j < live.length; j++) {
        const a = live[i], b = live[j];
        let dx = b.x - a.x, dy = b.y - a.y;
        const d = Math.hypot(dx, dy);
        if (d > min || d === 0) { if (d === 0) b.x += 1; continue; }
        const push = (min - d) / 2;
        dx /= d; dy /= d;
        const [ax, ay] = moveCircle(a.x, a.y, -dx * push, -dy * push, CFG.UNIT_R);
        const [bx, by] = moveCircle(b.x, b.y, dx * push, dy * push, CFG.UNIT_R);
        a.x = ax; a.y = ay; b.x = bx; b.y = by;
      }
    }
  }

  // ---------------- VISION (buissons façon BrawlStars) ----------------
  /** u est-il visible depuis v ? (camarades toujours, caché révélé à proximité
   *  ou s'il a tiré récemment) */
  visibleTo(v, u) {
    if (u === v) return true;
    if (this.M.teamSize > 1 && u.team === v.team) return true;
    if (!u.inBush) return true;
    if (u.revealT > 0) return true;
    return dist(u, v) <= CFG.BUSH_REVEAL_R;
  }

  /** Le spectateur observe via l'unité `specId` (ou une unité vivante quelconque). */
  viewerFor(unit, specId) {
    if (unit && !unit.dead) return unit;
    const spec = specId ? this.unit(specId) : null;
    if (spec && !spec.dead) return spec;
    return this.alive()[0] || null;
  }

  // ---------------- COMBAT ----------------
  /** Aim assist serveur : magnétisme dans un cône + anticipation du déplacement. */
  assistAim(u) {
    const aim = Math.atan2(u.in.ay, u.in.ax);
    const F = u.F.attack;
    let best = null, bestScore = Infinity;
    for (const t of this.units) {
      if (t === u || t.dead) continue;
      if (this.M.teamSize > 1 && t.team === u.team) continue;      // jamais visé : camarade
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
    if (u.inBush) u.revealT = CFG.BUSH_FIRE_REVEAL;              // tirer depuis un buisson révèle
    switch (F.kind) {
      case 'melee': this.meleeFire(u, aim); return;
      case 'lob': this.lobFire(u, aim, F); break;
      case 'single':
        u.ammo--; u.cd = F.cd;
        this.pushBullet(u, aim, F);
        break;
      case 'shotgun':
        u.ammo--; u.cd = F.cd;
        for (let i = 0; i < F.pellets; i++) {
          const off = (i / (F.pellets - 1) - 0.5) * 2 * F.spread + rnd(0.015);
          this.pushBullet(u, aim + off, F);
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

  /** Attaque de mêlée : arc de choc instantané devant le porteur. */
  meleeFire(u, aim) {
    const F = u.F.attack;
    u.ammo--; u.cd = F.cd;
    for (const t of this.units) {
      if (t.dead || t.id === u.id) continue;
      if (this.M.teamSize > 1 && t.team === u.team) continue;
      const d = dist(u, t);
      if (d > F.radius + CFG.HIT_R) continue;
      const diff = Math.abs(norm(Math.atan2(t.y - u.y, t.x - u.x) - aim));
      if (diff > F.arc / 2 + 0.15) continue;
      if (!losClear(u.x, u.y, t.x, t.y)) continue;
      this.damage(t, Math.round(F.dmg * u.dmgMult), u);
      this.applyEffect(t, F.effect, u);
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
  lobFire(u, aim, F) {
    u.ammo--; u.cd = F.cd;
    const throwD = Math.max(90, Math.min(F.range, Math.max(0.25, Math.min(1, u.in.ad)) * F.range * 1.06));
    this.bullets.push({
      id: this.nextId++,
      x: u.x + Math.cos(aim) * (CFG.UNIT_R + 2), y: u.y + Math.sin(aim) * (CFG.UNIT_R + 2),
      ang: aim, left: throwD, dmg: F.dmg * u.dmgMult, owner: u.id,
      kind: 'lob', speed: F.speed, r: F.r || 13, radius: F.radius,
      eff: F.effect || null
    });
  }

  pushBullet(u, ang, F, kind = 'p') {
    this.bullets.push({
      id: this.nextId++,
      x: u.x + Math.cos(ang) * (CFG.UNIT_R + 4), y: u.y + Math.sin(ang) * (CFG.UNIT_R + 4),
      ang, left: F.range, dmg: F.dmg * u.dmgMult, owner: u.id,
      kind, speed: F.speed, r: F.r || 12,
      eff: F.effect || null
    });
  }

  // ---------------- SUPERS ----------------
  useSuper(u) {
    const S = u.F.super;
    const aim = u.isBot ? Math.atan2(u.in.ay, u.in.ax) : this.assistAim(u);
    u.chg = 0;
    if (u.inBush) u.revealT = CFG.BUSH_FIRE_REVEAL;
    this.events.push({ e: 'super', id: u.id, x: Math.round(u.x), y: Math.round(u.y), a: +aim.toFixed(3), k: S.kind });
    switch (S.kind) {
      case 'barrage':
        for (let i = 0; i < S.pellets; i++) {
          const off = (i / (S.pellets - 1) - 0.5) * 2 * S.spread + rnd(0.01);
          this.pushBullet(u, aim + off, S);
        }
        break;
      case 'charge':
        u.dash = { ang: aim, speed: S.speed, left: S.dist, dmg: S.dmg * u.dmgMult, hit: new Set(), eff: S.effect || null };
        break;
      case 'rail':
        this.bullets.push({
          id: this.nextId++,
          x: u.x + Math.cos(aim) * (CFG.UNIT_R + 4), y: u.y + Math.sin(aim) * (CFG.UNIT_R + 4),
          ang: aim, left: S.range, dmg: S.dmg * u.dmgMult, owner: u.id,
          kind: 'rail', speed: S.speed, r: S.r, pierce: new Set(), eff: S.effect || null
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
      eff: S.effect || null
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

  /** Vol du porteur : trajectoire directe (au-dessus des murs), impact à l'arrivée. */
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
        if (t.dead || t === u || (this.M.teamSize > 1 && t.team === u.team)) continue;
        const d = dist(u, t);
        if (d < S.radius) {
          this.damage(t, Math.round(S.dmg * u.dmgMult * (1 - 0.4 * (d / S.radius))), u);
          this.applyEffect(t, S.effect, u);
        }
      }
      for (const c of this.crates) {
        if (c.hp > 0 && Math.hypot(c.x - u.x, c.y - u.y) < S.radius + CFG.CRATE_R) this.hitCrate(c, S.dmg * u.dmgMult, u);
      }
    }
  }

  /** Charge : fonce, frappe les ennemis traversés, détruit les caisses. */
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
      if (this.M.teamSize > 1 && t.team === u.team) continue;
      if (dist(u, t) < CFG.HIT_R + 16) {
        D.hit.add(t.id);
        this.damage(t, Math.round(D.dmg), u);
        this.applyEffect(t, D.eff, u);
      }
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

  // ---------------- EFFETS SPÉCIAUX (poison / brûlure / ralenti / étourdi) ----------------
  applyEffect(victim, eff, attacker) {
    if (!eff || victim.dead || this.state === 'end') return;
    if (victim.safeT > 0) return;                       // protégé au respawn
    if (eff.kind === 'poison' || eff.kind === 'burn') {
      const cur = victim.fx;
      if (cur && cur.kind === eff.kind && cur.t > 0) {  // rafraîchit, garde le plus fort
        cur.t = Math.max(cur.t, eff.dur); cur.dps = Math.max(cur.dps, eff.dps);
        cur.from = attacker ? attacker.id : cur.from;
      } else {
        victim.fx = { kind: eff.kind, t: eff.dur, dps: eff.dps, from: attacker ? attacker.id : 0, acc: 0 };
      }
    } else if (eff.kind === 'slow') {
      victim.slowT = Math.max(victim.slowT, eff.dur);
      victim.slowPct = Math.max(0.05, Math.min(0.8, eff.pct));
    } else if (eff.kind === 'stun') {
      victim.stunT = Math.max(victim.stunT, Math.max(0.3, Math.min(2.5, eff.dur)));
    }
  }

  tickStatus(u, dt) {
    const P = u.fx;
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
          v: u.id, k: from ? from.id : 0, p: P.kind === 'poison' ? 1 : 2 });
      }
      P.acc = 0;
    }
    if (u.hp <= 0) this.kill(u, from);
    if (P.t <= 0) u.fx = null;
  }

  // ---------------- BALLES ----------------
  explode(b) {
    const owner = this.units.find(u => u.id === b.owner);
    const R = b.radius || 120;
    this.events.push({ e: 'boom', x: Math.round(b.x), y: Math.round(b.y), r: R });
    for (const t of this.units) {
      if (t.dead || t === owner || t.leap) continue;
      if (this.M.teamSize > 1 && owner && t.team === owner.team) continue;
      const d = dist(b, t);
      if (d < R) {
        const fall = 1 - 0.45 * (d / R);
        this.damage(t, Math.round(b.dmg * fall), owner);
        this.applyEffect(t, b.eff, owner);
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
        const owner = this.units.find(u => u.id === b.owner);
        for (const t of this.units) {
          if (t.dead || t.id === b.owner) continue;
          if (this.M.teamSize > 1 && owner && t.team === owner.team) continue;   // pas de tir camarade
          if (b.kind === 'lob' && (t.leap)) continue;
          const rr = CFG.HIT_R + (b.r || 12) - 4;
          if ((t.x - b.x) ** 2 + (t.y - b.y) ** 2 < rr * rr) {
            if (b.kind === 'lob') continue;          // la grenade traverse, explose au point visé
            if (b.kind === 'rail') {
              if (b.pierce.has(t.id)) continue;
              b.pierce.add(t.id);
              this.damage(t, Math.round(b.dmg), owner);
              this.applyEffect(t, b.eff, owner);
              continue;                              // le rail PERCE et continue
            }
            hit = true;
            this.damage(t, Math.round(b.dmg), owner);
            this.applyEffect(t, b.eff, owner);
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
    if (victim.safeT > 0) return;                       // protection de respawn (dm/tdm)
    // Jamais de dégâts entre camarades (duo/trio/tdm)
    if (attacker && attacker !== victim && this.M.teamSize > 1 && attacker.team === victim.team) return;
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
    victim.deaths++;
    // Lâche ses cubes
    for (let i = 0; i < victim.cubes; i++) this.cubes.push({ x: victim.x + rnd(36), y: victim.y + rnd(36) });
    victim.cubes = 0;
    if (attacker && attacker !== victim && !attacker.dead) {
      attacker.kills++;
      if (this.mode === 'tdm') this.teamScores[Math.min(1, attacker.team)]++;
    }
    this.events.push({ e: 'kill', k: attacker ? attacker.id : 0, v: victim.id,
      x: Math.round(victim.x), y: Math.round(victim.y) });
    if (this.M.respawn) victim.respawnT = CFG.RESPAWN_S;
  }

  /** Réapparition DM/TDM : spawn le plus loin des ennemis + 1,5 s de protection. */
  doRespawn(u) {
    const enemies = this.units.filter(x => !x.dead && x.team !== u.team);
    let best = this.mapDef.spawns[0], bestScore = -1;
    for (const [sx, sy] of this.mapDef.spawns) {
      let score = Infinity;
      for (const e of enemies) score = Math.min(score, Math.hypot(e.x - sx, e.y - sy));
      if (!enemies.length) score = Math.random() * 100;
      if (score > bestScore) { bestScore = score; best = [sx, sy]; }
    }
    u.x = best[0]; u.y = best[1];
    u.hp = u.mhp; u.ammo = u.F.ammo; u.cd = 0;
    u.fx = null; u.slowT = 0; u.stunT = 0;
    u.dash = null; u.leap = null;
    u.dead = false; u.respawnT = 0; u.safeT = 1.5;
    u.ang = Math.atan2(1200 - u.y, 1200 - u.x);
    u.inBush = pointInBush(u.x, u.y);
    this.events.push({ e: 'respawn', id: u.id, x: Math.round(u.x), y: Math.round(u.y) });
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

  // ---------------- EMOTES & TAGS ----------------
  pushEmote(u, i) {
    if (this.state === 'end') return;
    const idx = (Number(i) | 0);
    if (!Array.isArray(u.emotes) || idx < 0 || idx >= Math.min(4, u.emotes.length)) return;
    if (this.time - u.lastEmoteT < CFG.EMOTE_CD) return;
    u.lastEmoteT = this.time;
    this.events.push({ e: 'emote', p: u.id, i: idx });
  }

  pushTag(u) {
    if (this.state === 'end') return;
    if (!u.tag) return;
    if (this.time - u.lastTagT < CFG.TAG_CD) return;
    u.lastTagT = this.time;
    this.events.push({ e: 'tag', p: u.id, x: Math.round(u.x), y: Math.round(u.y) });
  }

  // ---------------- FIN DE MATCH ----------------
  finish(alive) {
    this.state = 'end';
    this.endT = this.time;
    const byTeam = new Map();
    for (const u of this.units) {
      if (!byTeam.has(u.team)) byTeam.set(u.team, []);
      byTeam.get(u.team).push(u);
    }
    const order = [];
    if (this.M.respawn) {
      // DM : classement par kills · TDM : l'équipe gagnante d'abord
      if (this.mode === 'dm') {
        order.push(...this.units.slice().sort((a, b) =>
          b.kills - a.kills || a.deaths - b.deaths || b.dmgDealt - a.dmgDealt));
      } else {
        const t0 = this.teamScores[0], t1 = this.teamScores[1];
        const winTeam = t1 > t0 ? 1 : 0;
        const win = this.units.filter(u => u.team === winTeam).sort((a, b) => b.kills - a.kills);
        const lose = this.units.filter(u => u.team !== winTeam).sort((a, b) => b.kills - a.kills);
        order.push(...win, ...lose);
      }
      order.forEach((u, i) => { u.rank = i + 1; });
    } else {
      // Survie : rang PAR ÉQUIPE (duo/trio : les équipiers partagent le rang)
      const infos = [...byTeam.entries()].map(([ti, mem]) => ({
        ti, mem,
        alive: mem.some(u => !u.dead),
        lastDeath: Math.max(0, ...mem.map(u => u.deathT || 0)),
        hp: mem.reduce((s, u) => s + u.hp, 0)
      }));
      infos.sort((a, b) =>
        (b.alive ? 1 : 0) - (a.alive ? 1 : 0) ||
        (!a.alive && !b.alive ? b.lastDeath - a.lastDeath : 0) ||
        b.hp - a.hp);
      infos.forEach((info, i) => { for (const u of info.mem) u.rank = i + 1; });
      order.push(...this.units.slice().sort((a, b) => a.rank - b.rank || b.kills - a.kills));
    }
    const winner = order[0];
    this.results = {
      mode: this.mode,
      winnerId: winner ? winner.id : 0,
      ranking: order.map(u => ({
        id: u.id, userId: u.userId, uname: u.uname, bot: u.isBot, fighter: u.fighter,
        team: u.team, rank: u.rank, kills: u.kills, deaths: u.deaths,
        cubes: u.cubes, dmg: Math.round(u.dmgDealt), survived: Math.round(u.survivedS)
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

  // ---------------- SNAPSHOT (filtré par destinataire) ----------------
  /** Consomme la file d'events (diffusée à TOUS les destinataires du tick). */
  takeEvents() { const e = this.events; this.events = []; return e; }

  /** viewer : unité du destinataire (ou celle qu'il regarde en spectateur).
   *  evs : events déjà consommés par takeEvents() — partagés entre destins. */
  snapshotFor(viewer, evs = null) {
    const p = [];
    for (const u of this.units) {
      if (u.dead) continue;                                  // jamais de morts dans les lignes
      if (viewer && !this.visibleTo(viewer, u)) continue;    // caché dans les buissons
      const flags = (u.inBush ? FL.BUSH : 0) | (u.chg >= 1 ? FL.READY : 0) |
        (u.fx && u.fx.kind === 'poison' && u.fx.t > 0 ? FL.POISON : 0) |
        (u.fx && u.fx.kind === 'burn' && u.fx.t > 0 ? FL.BURN : 0) |
        (u.slowT > 0 ? FL.SLOW : 0) | (u.stunT > 0 ? FL.STUN : 0) |
        (u.leap ? FL.LEAP : 0) | (u.dash ? FL.DASH : 0);
      p.push([
        u.id,
        Math.round(u.x), Math.round(u.y),
        +u.ang.toFixed(2),
        Math.round(u.hp), Math.round(u.mhp),
        flags,
        u.cubes,
        Math.round(u.chg * 100),
        u.ammo, Math.round(u.cd * 100), Math.round(u.ammoT * 100),
        u.kills, u.team
      ]);
    }
    const b = this.bullets.map(x => [x.id, Math.round(x.x), Math.round(x.y),
      +x.ang.toFixed(2), KIND_IDX[x.kind] || 0, Math.round(x.speed)]);
    const cr = this.crates.map(c => [c.id, Math.max(0, Math.round(c.hp))]);
    const cb = this.cubes.map(c => [Math.round(c.x), Math.round(c.y)]);

    const aliveCount = this.alive().length;
    const teamsAlive = this.M.teamSize > 1 && !this.M.respawn
      ? new Set(this.alive().map(u => u.team)).size : undefined;
    let sc;
    if (this.mode === 'dm' && viewer) {
      const top = Math.max(0, ...this.units.filter(u => u !== viewer).map(u => u.kills));
      sc = [viewer.kills, Math.max(top, viewer.kills)];
    } else if (this.mode === 'tdm' && viewer) {
      const my = Math.min(1, viewer.team);
      sc = my === 0 ? [this.teamScores[0], this.teamScores[1]] : [this.teamScores[1], this.teamScores[0]];
    }
    const snap = {
      t: 'st', tk: this.tickNo, z: [1200, 1200, Math.round(this.zone.r), this.zone.st],
      al: aliveCount, p, b, cr, cb, ev: this.events
    };
    if (teamsAlive !== undefined) snap.ta = teamsAlive;
    if (sc) snap.sc = sc;
    if (viewer && viewer.dead && viewer.respawnT > 0) snap.rs = Math.ceil(viewer.respawnT * 10) / 10;
    snap.ev = evs !== null ? evs : this.takeEvents();
    return snap;
  }
}
