// server/game/Match.js — Simulation autoritaire d'un match (façon BrawlStars).
// MODES : Survie SOLO / DUO / TRIO (zone de radium, à terre → revive en 5 s),
// DM / TDM (réapparition, victoire au score de kills), DUEL 1v1 (3 manches,
// grande carte, loot : armes améliorées + grenades fumigène/flash/glue/feu)
// et CACHE-CACHE (le chercheur a X tirs pour trouver le joueur caché parmi
// les bots ; il peut se transformer en bot un instant).
// Chaque combattant a son fighter unique : attaque (tir / pompe / lob / mêlée /
// dards) avec EFFETS SPÉCIAUX (poison, brûlure, ralenti, étourdi) et super.
// SYSTÈME DE MEMBRES : chaque quart de vie perdu coûte un bras (attaque moins
// rapide et moins loin) ou une jambe (déplacement ralenti) — sans jambes on ne
// bouge plus, sans bras on ne frappe qu'au corps à corps.
// Buissons façon BrawlStars : chaque joueur ne reçoit que ce qu'il VOIT
// (snapshot filtré par destinataire — buissons + fumigènes + aveuglement).
// Emotes et tags au sol diffusés en events. 30 Hz, snapshots JSON compacts 15 Hz.

import { CFG, MODES, DOWNED_MODES, TEAM_COLORS, LOOT_KINDS, LOOT_WEIGHTS } from './const.js';
import { FIGHTERS, fighterById, trophiesForRank } from './fighters.js';
import { buildDefaultMap, activateMap, moveCircle, pointInBush, rayWall, losClear, blockedAt } from './map.js';
import { Bots } from './Bots.js';

const TAU = Math.PI * 2;
const norm = a => { a %= TAU; if (a > Math.PI) a -= TAU; if (a < -Math.PI) a += TAU; return a; };
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const rnd = (v) => (Math.random() * 2 - 1) * v;
const clamp01 = v => Math.max(0.2, Math.min(1, v));

const KIND_IDX = { p: 0, lob: 1, rail: 2, dart: 3 };   // encodage compact des balles
const GREN_IDX = { smoke: 1, flash: 2, glue: 3, fire: 4 };
const GUN_IDX = { rapid: 1, heavy: 2, reach: 3 };

// Bits de flags du snapshot (états visibles par le client)
export const FL = {
  BUSH: 1, DEAD: 2, READY: 4, POISON: 16, LEAP: 32, DASH: 64,
  BURN: 128, SLOW: 256, STUN: 512,
  DOWNED: 1024,     // à terre (showdown) : survis 5 s ou tu meurs
  BLIND: 2048,      // aveuglé (grenade flash)
  DISG: 4096        // chercheur transformé en bot (cache-cache)
};

const GREN_TYPES = ['smoke', 'flash', 'glue', 'fire'];

function weightedKind() {
  const total = LOOT_WEIGHTS.reduce((s, w) => s + w, 0);
  let r = Math.random() * total;
  for (let i = 0; i < LOOT_KINDS.length; i++) {
    r -= LOOT_WEIGHTS[i];
    if (r <= 0) return LOOT_KINDS[i];
  }
  return LOOT_KINDS[0];
}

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
    this.cx = this.mapDef.center || 1200;      // centre du monde (cartes 2400..3600)
    this.cy = this.mapDef.center || 1200;
    // Caisses vivantes : les MÊMES références sont activées côté collisions
    this.crates = this.mapDef.crates.map((c, i) => ({ id: i, x: c.x, y: c.y, hp: CFG.CRATE_HP, cubes: c.cubes || 1 }));
    activateMap(this.mapDef, this.crates);
    this.events = [];
    const r0 = this.cx - CFG.WALL_T;
    this.zone = { x: this.cx, y: this.cy, r: r0, r0, st: 0 };
    this.results = null;
    this.nextId = 1;
    this.tickNo = 0;
    this.zoneAcc = new Map();
    this.fireAcc = new Map();
    this.teamScores = [0, 0];          // TDM : kills par équipe (2 équipes max)

    // Grenades (fumigènes / feux actifs) + loot du duel
    this.smokes = [];
    this.fires = [];
    this.loot = [];

    // DUEL 1v1 : manches
    this.roundWins = [0, 0];
    this.round = 1;
    this.roundT = 0;
    this.roundPause = 0;
    this.forcedWinnerId = 0;

    this.buildTeams(humans);
    if (this.mode === 'prophunt') this.setupProphunt(humans);
    if (this.mode === 'duel') this.spawnLoot();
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
      // solo / dm / duel / prophunt : chaque humain seul dans son équipe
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

  /** CACHE-CACHE : un chercheur, un joueur caché, des bots « props »
   *  indiscernables (même fighter, même couleur, même skin côté client). */
  setupProphunt(humans) {
    const F = FIGHTERS[Math.floor(Math.random() * FIGHTERS.length)];
    for (const u of this.units) {
      u.role = 'prop';
      u.fighter = F.id; u.F = F; u.colorIdx = 0;
      u.bot && (u.bot.aimErr = CFG.BOT_DIFFICULTY.aimError * (0.75 + Math.random() * 0.8));
    }
    const hum = this.units.filter(u => !u.isBot);
    let seeker, hider;
    if (hum.length >= 2) {
      const shuffled = hum.slice().sort(() => Math.random() - 0.5);
      seeker = shuffled[0]; hider = shuffled[1];
      for (let i = 2; i < shuffled.length; i++) shuffled[i].role = 'prop';
    } else if (hum.length === 1) {
      hider = hum[0];
      seeker = this.units.find(u => u.isBot) || hum[0];
    } else {
      seeker = this.units[0];
      hider = this.units[1] || this.units[0];
    }
    seeker.role = 'seeker';
    seeker.shots = this.M.shots || CFG.PROP_SHOTS;
    seeker.disgT = 0; seeker.disgCd = 0;
    hider.role = 'hider';
    this.seekerId = seeker.id;
    this.hiderId = hider.id;
  }

  /** DUEL : installe le loot (grenades + armes) sur les spots de la carte. */
  spawnLoot() {
    const spots = (this.mapDef.lootSpots && this.mapDef.lootSpots.length)
      ? this.mapDef.lootSpots : [[this.cx - 500, this.cy], [this.cx + 500, this.cy]];
    this.loot = spots.slice(0, CFG.LOOT_MAX).map(([x, y], i) => ({
      id: 1000 + i, x, y, kind: weightedKind()
    }));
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
      role: '',                            // prophunt : seeker / hider / prop
      team: spec.team || 0,
      colorIdx: spec.colorIdx || 0,
      skin: spec.skin || null, tag: spec.tag || null, emotes: spec.emotes || [],
      x, y, ang: Math.atan2(this.cy - y, this.cx - x),
      vx: 0, vy: 0,
      hp: F.hp, mhp: F.hp, dmgMult: 1,
      ammo: F.ammo, ammoT: 0, cd: 0, chg: 0, cubes: 0,
      fx: null,                         // effet en cours {kind, dps, t, from, acc}
      slowT: 0, slowPct: 0, stunT: 0,
      revealT: 0,                       // révélation forcée (tir dans un buisson)
      blindT: 0,                        // aveuglé (grenade flash)
      safeT: 0,                         // protection au respawn (dm/tdm)
      respawnT: 0,
      // --- Membres (2 bras + 2 jambes) ---
      arms: 2, legs: 2, limbStage: 0,
      // --- À terre / revive (showdown) ---
      downed: false, downT: 0,
      // --- Grenades + arme ramassée (duel) ---
      gren: { smoke: 0, flash: 0, glue: 0, fire: 0 },
      grenSel: 'smoke', grenCd: 0,
      gun: null,                        // {kind:'rapid'|'heavy'|'reach', t}
      // --- Cache-cache ---
      shots: 0, disgT: 0, disgCd: 0,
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

    // Pause entre deux manches de duel : tout est gelé
    if (this.roundPause > 0) {
      this.roundPause -= dt;
      if (this.roundPause <= 0) this.resetRound();
      return;
    }
    this.roundT += dt;

    // 1) IA des bots (tous les 2 ticks suffisent)
    if (this.tickNo % 2 === 0) for (const u of this.units) if (u.isBot && !u.dead && !u.downed) Bots.think(this, u, dt * 2);

    // 2) Mouvement + supers de déplacement (dash / saut) + séparation des unités
    for (const u of this.units) {
      if (u.dead) continue;
      u.revealT = Math.max(0, u.revealT - dt);
      u.safeT = Math.max(0, u.safeT - dt);
      u.slowT = Math.max(0, u.slowT - dt);
      u.blindT = Math.max(0, u.blindT - dt);
      u.grenCd = Math.max(0, u.grenCd - dt);
      if (u.disgCd > 0) u.disgCd = Math.max(0, u.disgCd - dt);
      if (u.disgT > 0) { u.disgT -= dt; if (u.disgT <= 0) this.events.push({ e: 'disg', id: u.id, on: 0 }); }
      if (u.gun) { u.gun.t -= dt; if (u.gun.t <= 0) u.gun = null; }
      if (u.downed) {                         // à terre : immobile, compte à rebours
        u.downT -= dt;
        if (u.downT <= 0) this.revive(u);
        continue;
      }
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
      if (m > 0.05 && u.legs > 0) {            // sans jambes : immobile
        const spd = u.F.speed * this.legMult(u) * (u.slowT > 0 ? (1 - u.slowPct) : 1);   // ralenti + jambes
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
      if (u.dead || u.downed) continue;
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

    // 6) Fumigènes & feux actifs
    this.updateSmokes(dt);
    this.updateFires(dt);

    // 7) Régénération hors combat + effets (poison / brûlure)
    for (const u of this.units) {
      if (u.dead) continue;
      if (u.fx) this.tickStatus(u, dt);
      if (u.dead || u.downed) continue;
      if (this.time - u.lastDmgT >= CFG.REGEN_DELAY && u.hp < u.mhp) {
        u.hp = Math.min(u.mhp, u.hp + u.mhp * CFG.REGEN_PCT * dt);
      }
      u.survivedS = this.time;
    }

    // 8) Ramassage des cubes (désactivé en cache-cache : tout le monde doit rester identique)
    if (this.mode !== 'prophunt') {
      for (const u of this.units) {
        if (u.dead || u.downed) continue;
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
    }

    // 9) Ramassage du LOOT (grenades + armes — duel)
    if (this.mode === 'duel') this.pickLoot();

    // 10) À terre : compte à rebours déjà géré au mouvement ; réapparition DM/TDM
    if (this.M.respawn) {
      for (const u of this.units) {
        if (!u.dead || u.respawnT <= 0) continue;
        u.respawnT -= dt;
        if (u.respawnT <= 0) this.doRespawn(u);
      }
    }

    // 11) Fin de manche / de match
    if (this.mode === 'duel') {
      if (this.roundT >= this.M.timeS) this.endRound(null);   // temps écoulé → PV restants
    } else if (this.mode === 'prophunt') {
      const seeker = this.unit(this.seekerId);
      if (seeker && seeker.shots <= 0) return this.winBy('hider', 'PLUS DE TIRS');
      if (this.time >= this.M.timeS) return this.winBy('hider', 'TEMPS ÉCOULÉ');
    }
    this.checkEnd();
  }

  checkEnd() {
    const alive = this.alive();
    if (this.mode === 'duel') {
      // Le duel se termine par les manches (endRound → finish) ; garde-fou temps
      if (this.time >= (this.M.timeS + 4) * this.M.rounds) this.finish(alive);
      return;
    }
    if (this.mode === 'prophunt') return;      // gagnant forcé (winBy)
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
    const live = this.units.filter(u => !u.dead && !u.downed && !u.leap && !u.dash);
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

  // ---------------- VISION (buissons + fumigènes façon BrawlStars) ----------------
  /** u est-il visible depuis v ? (camarades toujours, caché révélé à proximité
   *  ou s'il a tiré récemment ; un fumigène masque la vision à distance) */
  visibleTo(v, u) {
    if (u === v) return true;
    if (this.M.teamSize > 1 && u.team === v.team) return true;
    for (const s of this.smokes) {
      if (Math.hypot(u.x - s.x, u.y - s.y) < s.r && dist(u, v) > 150) return false;
    }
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

  // ---------------- MEMBRES (bras / jambes) ----------------
  legMult(u) {
    if (u.legs <= 0) return 0;                       // plus de jambes : immobile
    if (u.legs === 1) return 1 - CFG.LEG_SPEED_LOSS; // une jambe : ralenti
    return 1;
  }

  /** Vérifie les seuils de perte de membres après une baisse de PV.
   *  75 % → 1er membre, 50 % → 2e, 25 % → 3e (aléatoire parmi les restants). */
  checkLimbs(u) {
    while (u.limbStage < CFG.LIMB_STAGES && u.hp <= u.mhp * (1 - 0.25 * (u.limbStage + 1))) {
      const options = [];
      if (u.arms > 0) options.push('arm');
      if (u.legs > 0) options.push('leg');
      if (!options.length) break;
      const kind = options[Math.floor(Math.random() * options.length)];
      if (kind === 'arm') u.arms--; else u.legs--;
      u.limbStage++;
      this.events.push({ e: 'limb', p: u.id, k: kind, a: u.arms, g: u.legs });
      if (u.arms === 0 && u.legs === 0) { this.kill(u, this.unit(u.lastHitBy || 0)); return; }
    }
  }

  /** Attaque EFFECTIVE : modifiée par les bras restants + l'arme ramassée (duel). */
  effAtk(u) {
    const A = u.F.attack;
    // Sans bras : seule une attaque de crise au corps à corps est possible
    if (u.arms === 0 && A.kind !== 'melee') {
      return {
        kind: 'melee', name: 'Coup de crise', radius: CFG.MELEE_NO_ARM_R,
        arc: 1.2, dmg: Math.round(A.dmg * CFG.MELEE_NO_ARM_DMG), cd: Math.max(0.5, A.cd), range: CFG.MELEE_NO_ARM_R
      };
    }
    const armCd = 1 + CFG.ARM_CD_MULT * (2 - u.arms);           // bras en moins = cadence lente
    const armRng = 1 - CFG.ARM_RANGE_LOSS * (2 - u.arms);       // …et portée courte
    const a = { ...A, cd: A.cd * armCd, range: Math.round(A.range * armRng) };
    if (a.radius) a.radius = Math.round(a.radius * armRng);
    if (u.gun) {
      if (u.gun.kind === 'rapid') a.cd *= 0.55;
      if (u.gun.kind === 'heavy') a.dmg = Math.round(a.dmg * 1.4);
      if (u.gun.kind === 'reach') { a.range = Math.round(a.range * 1.35); if (a.speed) a.speed = Math.round(a.speed * 1.25); }
    }
    return a;
  }

  // ---------------- COMBAT ----------------
  /** Aim assist serveur : magnétisme dans un cône + anticipation du déplacement. */
  assistAim(u) {
    const aim = Math.atan2(u.in.ay, u.in.ax);
    const F = this.effAtk(u);
    let best = null, bestScore = Infinity;
    for (const t of this.units) {
      if (t === u || t.dead) continue;
      if (this.M.teamSize > 1 && t.team === u.team) continue;      // jamais visé : camarade
      const d = dist(u, t);
      if (d > F.range * 1.1) continue;
      if (t.inBush && d > CFG.BUSH_REVEAL_R) continue;      // caché dans un buisson
      if (this.inSmoke(t) && d > 150) continue;             // caché par un fumigène
      const to = Math.atan2(t.y - u.y, t.x - u.x);
      const diff = Math.abs(norm(to - aim));
      if (diff > CFG.ASSIST_CONE) continue;
      if (F.kind !== 'lob' && F.kind !== 'melee' && !losClear(u.x, u.y, t.x, t.y)) continue;
      if (diff < bestScore) { bestScore = diff; best = t; }
    }
    if (!best) return aim;
    const d = dist(u, best);
    // Grenade lobée : la distance de lancer vise la cible
    if (F.kind === 'lob') u.in.ad = clamp01(d / F.range);
    const tof = d / F.speed;
    let px = best.x + Math.max(-CFG.ASSIST_LEAD_MAX, Math.min(CFG.ASSIST_LEAD_MAX, best.vx * tof * CFG.ASSIST_LEAD));
    let py = best.y + Math.max(-CFG.ASSIST_LEAD_MAX, Math.min(CFG.ASSIST_LEAD_MAX, best.vy * tof * CFG.ASSIST_LEAD));
    const want = Math.atan2(py - u.y, px - u.x);
    return aim + Math.max(-CFG.ASSIST_MAX, Math.min(CFG.ASSIST_MAX, norm(want - aim)));
  }

  fire(u) {
    const A = this.effAtk(u);
    const aim = u.isBot ? Math.atan2(u.in.ay, u.in.ax) : this.assistAim(u);
    if (u.inBush) u.revealT = CFG.BUSH_FIRE_REVEAL;              // tirer depuis un buisson révèle
    if (this.mode === 'prophunt' && u.role === 'seeker') {
      if (u.disgT > 0) { u.disgT = 0; this.events.push({ e: 'disg', id: u.id, on: 0 }); }  // tirer casse la transformation
      u.shots = Math.max(0, u.shots - 1);                        // chaque tir coûte une chance
    }
    switch (A.kind) {
      case 'melee': this.meleeFire(u, aim, A); return;
      case 'lob': this.lobFire(u, aim, A); break;
      case 'single':
        u.ammo--; u.cd = A.cd;
        this.pushBullet(u, aim, A);
        break;
      case 'shotgun':
        u.ammo--; u.cd = A.cd;
        for (let i = 0; i < A.pellets; i++) {
          const off = (i / (A.pellets - 1) - 0.5) * 2 * A.spread + rnd(0.015);
          this.pushBullet(u, aim + off, A);
        }
        break;
      case 'darts':
        u.ammo--; u.cd = A.cd;
        for (let i = 0; i < A.pellets; i++) {
          const off = (i / (A.pellets - 1) - 0.5) * 2 * A.spread + rnd(0.02);
          this.pushBullet(u, aim + off, A, 'dart');
        }
        break;
    }
    this.events.push({ e: 'shot', id: u.id, x: Math.round(u.x), y: Math.round(u.y), a: +aim.toFixed(3), k: A.kind });
  }

  /** Attaque de mêlée : arc de choc instantané devant le porteur. */
  meleeFire(u, aim, F) {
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
    const throwD = Math.max(90, Math.min(F.range, clamp01(u.in.ad) * F.range * 1.06));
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

  // ---------------- GRENADES (fumigène · flash · glue · feu) ----------------
  inSmoke(t) {
    for (const s of this.smokes) if (Math.hypot(t.x - s.x, t.y - s.y) < s.r) return true;
    return false;
  }

  /** Lancer d'une grenade du type sélectionné (message WS {t:'n', ax, ay, ad}). */
  throwGrenade(u, ang, ad) {
    if (this.state === 'end' || u.dead || u.downed || u.stunT > 0 || u.dash || u.leap) return;
    if (u.grenCd > 0 || this.mode !== 'duel') return;
    let type = GREN_TYPES.includes(u.grenSel) && u.gren[u.grenSel] > 0 ? u.grenSel : null;
    if (!type) type = GREN_TYPES.find(t => u.gren[t] > 0) || null;
    if (!type) return;
    u.gren[type]--;
    u.grenCd = CFG.GRENADE.cd;
    const G = CFG.GRENADE;
    const throwD = Math.max(120, Math.min(G.range, clamp01(ad || 0.55) * G.range * 1.05));
    this.bullets.push({
      id: this.nextId++,
      x: u.x + Math.cos(ang) * (CFG.UNIT_R + 2), y: u.y + Math.sin(ang) * (CFG.UNIT_R + 2),
      ang, left: throwD, dmg: 0, owner: u.id,
      kind: 'lob', gren: type, speed: G.speed, r: G.r, radius: 0, eff: null
    });
    this.events.push({ e: 'shot', id: u.id, x: Math.round(u.x), y: Math.round(u.y),
      a: +ang.toFixed(3), k: 'gren', g: GREN_IDX[type] });
  }

  /** Sélection du type de grenade (message WS {t:'gsel', k}). */
  selectGrenade(u, k) {
    if (GREN_TYPES.includes(k)) u.grenSel = k;
  }

  grenadeBoom(b) {
    const owner = this.units.find(u => u.id === b.owner);
    const G = CFG.GRENADE;
    const type = b.gren;
    this.events.push({ e: 'boom', x: Math.round(b.x), y: Math.round(b.y), r: 30, gren: GREN_IDX[type] || 0 });
    if (type === 'smoke') {
      this.smokes.push({ id: this.nextId++, x: b.x, y: b.y, r: G.smoke.r, t: G.smoke.t });
      if (this.smokes.length > 3) this.smokes.shift();
      this.events.push({ e: 'smoke', x: Math.round(b.x), y: Math.round(b.y), r: G.smoke.r });
    } else if (type === 'flash') {
      for (const t of this.units) {
        if (t.dead) continue;
        const d = dist(b, t);
        if (d < 120 || (d < G.flash.r && losClear(b.x, b.y, t.x, t.y))) {
          t.blindT = Math.max(t.blindT, G.flash.t);
          this.events.push({ e: 'hit', x: Math.round(t.x), y: Math.round(t.y), d: 0, v: t.id, k: b.owner, f: 1 });
        }
      }
    } else if (type === 'glue') {
      for (const t of this.units) {
        if (t.dead || t === owner) continue;
        if (dist(b, t) < G.glue.r) this.applyEffect(t, { kind: 'slow', pct: G.glue.pct, dur: G.glue.t }, owner);
      }
      this.events.push({ e: 'glue', x: Math.round(b.x), y: Math.round(b.y), r: G.glue.r });
    } else if (type === 'fire') {
      this.fires.push({ id: this.nextId++, x: b.x, y: b.y, r: G.fire.r, t: G.fire.t, dps: G.fire.dps, from: b.owner });
      if (this.fires.length > 3) this.fires.shift();
      this.events.push({ e: 'fire', x: Math.round(b.x), y: Math.round(b.y), r: G.fire.r });
    }
  }

  updateSmokes(dt) {
    for (let i = this.smokes.length - 1; i >= 0; i--) {
      this.smokes[i].t -= dt;
      if (this.smokes[i].t <= 0) this.smokes.splice(i, 1);
    }
  }

  updateFires(dt) {
    for (let i = this.fires.length - 1; i >= 0; i--) {
      const f = this.fires[i];
      f.t -= dt;
      if (f.t <= 0) { this.fires.splice(i, 1); continue; }
      for (const u of this.units) {
        if (u.dead) continue;
        if (Math.hypot(u.x - f.x, u.y - f.y) < f.r) {
          u.hp -= f.dps * dt;
          u.lastDmgT = this.time;
          if (u.arms === 0 && u.legs === 0) { /* déjà amputé au maximum */ }
          this.checkLimbs(u);
          const acc = (this.fireAcc.get(u.id) || 0) + f.dps * dt;
          if (acc >= 60) {
            this.fireAcc.set(u.id, 0);
            this.events.push({ e: 'hit', x: Math.round(u.x), y: Math.round(u.y), d: Math.round(acc),
              v: u.id, k: f.from, p: 2 });
          } else this.fireAcc.set(u.id, acc);
          if (u.hp <= 0) this.kill(u, this.unit(f.from || 0));
        }
      }
    }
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
        u.in.ad = clamp01(u.in.ad);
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
    const throwD = Math.max(90, Math.min(S.range, clamp01(u.in.ad) * S.range * 1.06));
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
    this.checkLimbs(u);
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
    if (this.mode === 'prophunt') return;              // cache-cache : caisses décoratives
    c.hp -= dmg;
    if (c.hp <= 0) {
      this.events.push({ e: 'crate', id: c.id, x: c.x, y: c.y });
      for (let i = 0; i < c.cubes; i++) {
        this.cubes.push({ x: c.x + rnd(28), y: c.y + rnd(28) });
      }
      // Une caisse du duel peut lâcher du loot bonus
      if (this.mode === 'duel' && Math.random() < 0.35 && this.loot.length < CFG.LOOT_MAX + 4) {
        this.loot.push({ id: this.nextId++, x: c.x + rnd(30), y: c.y + rnd(30), kind: weightedKind() });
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

        // Les grenades lobées (et les grenades loot) passent au-dessus de tout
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
          if (b.kind === 'lob') {
            if (b.gren) this.grenadeBoom(b);
            else this.explode(b);
          }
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
      victim.lastHitBy = attacker.id;
      attacker.dmgDealt += Math.min(amount, victim.hp + amount);
      attacker.chg = Math.min(1, attacker.chg + amount / attacker.F.super.charge);
    }
    this.events.push({ e: 'hit', x: Math.round(victim.x), y: Math.round(victim.y), d: amount,
      v: victim.id, k: attacker ? attacker.id : 0 });
    if (victim.hp <= 0) this.kill(victim, attacker);
    else this.checkLimbs(victim);
  }

  /** Cache-cache : le gagnant est forcé (chercheur a trouvé / plus de tirs / temps). */
  winBy(side, reason = '') {
    if (this.state === 'end') return;
    const wid = side === 'seeker' ? this.seekerId : this.hiderId;
    this.forcedWinnerId = wid;
    const w = this.unit(wid);
    this.events.push({ e: 'phwin', side, r: reason, id: wid,
      x: w ? Math.round(w.x) : 0, y: w ? Math.round(w.y) : 0 });
    this.finish(this.alive());
  }

  kill(victim, attacker) {
    if (victim.dead) return;
    // SHOWDOWN (solo/duo/trio) : 1re « mort » → À TERRE (5 s pour être relevé)
    if (DOWNED_MODES.includes(this.mode) && !victim.downed) {
      victim.downed = true;
      victim.downT = CFG.DOWN_TIME_S;
      victim.hp = 1;
      victim.lastHitBy = attacker && attacker !== victim ? attacker.id : (victim.lastHitBy || 0);
      victim.fx = null; victim.slowT = 0; victim.stunT = 0;
      victim.dash = null; victim.leap = null;
      // Lâche ses cubes dès la mise à terre
      for (let i = 0; i < victim.cubes; i++) this.cubes.push({ x: victim.x + rnd(36), y: victim.y + rnd(36) });
      victim.cubes = 0;
      this.events.push({ e: 'down', id: victim.id, x: Math.round(victim.x), y: Math.round(victim.y),
        t: CFG.DOWN_TIME_S });
      return;
    }
    victim.dead = true;
    victim.downed = false;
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
    else if (this.mode === 'duel') this.endRound(this.units.find(u => !u.dead && !u.downed) || null);
    else if (this.mode === 'prophunt') {
      if (victim.id === this.hiderId) this.winBy('seeker', 'CACHÉ TROUVÉ');
      else if (victim.id === this.seekerId) this.winBy('hider', 'CHERCHEUR ÉLIMINÉ');
    }
  }

  /** Relevage : le joueur à terre a survécu 5 s sans être touché. */
  revive(u) {
    u.downed = false;
    u.downT = 0;
    u.hp = Math.max(1, Math.round(u.mhp * CFG.REVIVE_HP_PCT));
    u.safeT = CFG.REVIVE_SAFE_S;
    u.arms = 2; u.legs = 2; u.limbStage = 0;      // relevé : membres récupérés
    this.events.push({ e: 'revive', id: u.id, x: Math.round(u.x), y: Math.round(u.y) });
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
    u.arms = 2; u.legs = 2; u.limbStage = 0;      // membres récupérés au respawn
    u.blindT = 0; u.gun = null; u.downed = false; u.downT = 0;
    u.dead = false; u.respawnT = 0; u.safeT = 1.5;
    u.ang = Math.atan2(this.cy - u.y, this.cx - u.x);
    u.inBush = pointInBush(u.x, u.y);
    this.events.push({ e: 'respawn', id: u.id, x: Math.round(u.x), y: Math.round(u.y) });
  }

  updateZone(dt) {
    const z = this.zone;
    if (this.time > CFG.ZONE_START_S) {
      z.st = 1;
      z.r = Math.max(CFG.ZONE_MIN_R, z.r0 - (this.time - CFG.ZONE_START_S) * CFG.ZONE_SHRINK);
    }
    const prog = Math.max(0, Math.min(1, (z.r0 - z.r) / (z.r0 - CFG.ZONE_MIN_R)));
    const dps = CFG.ZONE_DPS0 + (CFG.ZONE_DPS1 - CFG.ZONE_DPS0) * prog;
    for (const u of this.units) {
      if (u.dead) continue;
      const d = Math.hypot(u.x - z.x, u.y - z.y);
      if (d > z.r) {
        u.hp -= dps * dt;
        u.lastDmgT = this.time;
        this.checkLimbs(u);
        const acc = (this.zoneAcc.get(u.id) || 0) + dps * dt;
        if (acc >= 100) { this.zoneAcc.set(u.id, 0); }
        else this.zoneAcc.set(u.id, acc);
        if (u.hp <= 0) this.kill(u, null);
      }
    }
  }

  // ---------------- DUEL 1v1 (3 manches) ----------------
  pickLoot() {
    for (const u of this.units) {
      if (u.dead || u.downed) continue;
      for (let i = this.loot.length - 1; i >= 0; i--) {
        const l = this.loot[i];
        if ((u.x - l.x) ** 2 + (u.y - l.y) ** 2 < CFG.CUBE_PICK_R ** 2) {
          this.loot.splice(i, 1);
          if (l.kind.startsWith('g_')) {
            const t = l.kind.slice(2);
            u.gren[t] = Math.min(CFG.GRENADE.cap, u.gren[t] + CFG.GRENADE.pickN);
            u.grenSel = t;
          } else {
            u.gun = { kind: l.kind.slice(2), t: CFG.GUN_BUFF_T };
          }
          this.events.push({ e: 'loot', p: u.id, id: l.id, x: l.x, y: l.y, k: l.kind });
        }
      }
    }
  }

  /** Fin de manche : victoire au KO, sinon aux PV restants au temps. */
  endRound(winnerUnit) {
    if (this.state === 'end' || this.roundPause > 0) return;
    let w = winnerUnit;
    if (!w) {
      const live = this.units.filter(u => !u.dead && !u.downed);
      if (live.length === 1) w = live[0];
      else if (live.length === 2) {
        w = (live[0].hp / live[0].mhp) >= (live[1].hp / live[1].mhp) ? live[0] : live[1];
      }
    }
    if (w && w.team < 2) this.roundWins[Math.min(1, w.team)]++;
    this.events.push({ e: 'round', n: this.round, w: w ? w.id : 0, s: [...this.roundWins] });
    this.bullets = [];
    const alive = this.alive();
    if (this.roundWins[0] >= Math.ceil(this.M.rounds / 2) ||
        this.roundWins[1] >= Math.ceil(this.M.rounds / 2)) {
      this.finish(alive);
      return;
    }
    // Manche suivante : gel bref puis reset
    this.round++;
    this.roundT = 0;
    this.roundPause = 2.6;
    for (const u of this.units) { u.stunT = 2.6; u.in.s = 0; u.in.g = 0; }
  }

  /** Nouvelle manche : positions, PV, membres et loot remis à neuf. */
  resetRound() {
    const sp = this.mapDef.spawns;
    let i = 0;
    for (const u of this.units) {
      const [x, y] = sp[(i++ * 5) % sp.length];    // spawns opposés
      u.x = x; u.y = y;
      u.hp = u.mhp; u.ammo = u.F.ammo; u.cd = 0; u.ammoT = 0;
      u.arms = 2; u.legs = 2; u.limbStage = 0;
      u.fx = null; u.slowT = 0; u.stunT = 0; u.blindT = 0;
      u.dead = false; u.downed = false; u.downT = 0; u.safeT = 0.5;
      u.dash = null; u.leap = null; u.gun = null; u.grenCd = 0;
      u.ang = Math.atan2(this.cy - y, this.cx - x);
      u.inBush = pointInBush(x, y);
      u.revealT = 0;
    }
    this.spawnLoot();
    this.events.push({ e: 'roundgo', n: this.round, s: [...this.roundWins] });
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

  /** Cache-cache : transformation du chercheur en bot (pouvoir spécial). */
  disguise(u) {
    if (this.mode !== 'prophunt' || u.role !== 'seeker' || this.state === 'end') return;
    if (u.disgCd > 0 || u.dead || u.downed) return;
    u.disgT = CFG.DISG_T;
    u.disgCd = CFG.DISG_T + CFG.DISG_CD;
    this.events.push({ e: 'disg', id: u.id, on: 1 });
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
    if (this.forcedWinnerId) {
      // Cache-cache : le gagnant imposé est 1er, le reste par kills
      const win = this.units.filter(u => u.id === this.forcedWinnerId);
      const rest = this.units.filter(u => u.id !== this.forcedWinnerId)
        .sort((a, b) => b.kills - a.kills || b.dmgDealt - a.dmgDealt);
      order.push(...win, ...rest);
      order.forEach((u, i) => { u.rank = i + 1; });
    } else if (this.mode === 'duel') {
      // Duel : classement par manches gagnées puis kills
      order.push(...this.units.slice().sort((a, b) =>
        (this.roundWins[Math.min(1, b.team)] - this.roundWins[Math.min(1, a.team)]) ||
        b.kills - a.kills || b.dmgDealt - a.dmgDealt));
      order.forEach((u, i) => { u.rank = i + 1; });
    } else if (this.M.respawn) {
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
      rounds: this.mode === 'duel' ? [...this.roundWins] : undefined,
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
    const blinded = viewer && viewer.blindT > 0;
    const p = [];
    for (const u of this.units) {
      if (u.dead) continue;                                  // jamais de morts dans les lignes
      if (viewer && !this.visibleTo(viewer, u)) continue;    // caché (buisson / fumigène)
      if (blinded && viewer !== u && !(this.M.teamSize > 1 && u.team === viewer.team)) {
        continue;                                            // aveuglé : ne voit presque rien
      }
      const flags = (u.inBush ? FL.BUSH : 0) | (u.chg >= 1 ? FL.READY : 0) |
        (u.fx && u.fx.kind === 'poison' && u.fx.t > 0 ? FL.POISON : 0) |
        (u.fx && u.fx.kind === 'burn' && u.fx.t > 0 ? FL.BURN : 0) |
        (u.slowT > 0 ? FL.SLOW : 0) | (u.stunT > 0 ? FL.STUN : 0) |
        (u.leap ? FL.LEAP : 0) | (u.dash ? FL.DASH : 0) |
        (u.downed ? FL.DOWNED : 0) | (u.blindT > 0 ? FL.BLIND : 0) |
        (u.disgT > 0 ? FL.DISG : 0);
      p.push([
        u.id,
        Math.round(u.x), Math.round(u.y),
        +u.ang.toFixed(2),
        Math.round(u.hp), Math.round(u.mhp),
        flags,
        u.cubes,
        Math.round(u.chg * 100),
        u.ammo, Math.round(u.cd * 100), Math.round(u.ammoT * 100),
        u.kills, u.team,
        u.arms * 4 + u.legs,                  // [14] membres (bras×4 + jambes)
        u.gun ? (GUN_IDX[u.gun.kind] || 0) : 0  // [15] arme ramassée (duel)
      ]);
    }
    const b = this.bullets.map(x => [x.id, Math.round(x.x), Math.round(x.y),
      +x.ang.toFixed(2), KIND_IDX[x.kind] || 0, Math.round(x.speed),
      x.gren ? (GREN_IDX[x.gren] || 0) : 0]);
    const cr = this.crates.map(c => [c.id, Math.max(0, Math.round(c.hp))]);
    const cb = this.cubes.map(c => [Math.round(c.x), Math.round(c.y)]);
    const lw = this.loot.map(l => [l.id, Math.round(l.x), Math.round(l.y), LOOT_KINDS.indexOf(l.kind)]);
    const sm = this.smokes.map(s => [Math.round(s.x), Math.round(s.y), Math.round(s.r), Math.ceil(s.t)]);
    const fr = this.fires.map(f => [Math.round(f.x), Math.round(f.y), Math.round(f.r), Math.ceil(f.t)]);

    const aliveCount = this.alive().length;
    const teamsAlive = this.M.teamSize > 1 && !this.M.respawn
      ? new Set(this.alive().map(u => u.team)).size : undefined;
    let sc;
    if (this.mode === 'duel' && viewer) {
      const my = Math.min(1, Math.max(0, viewer.team));
      sc = my === 0 ? [...this.roundWins] : [this.roundWins[1], this.roundWins[0]];
    } else if (this.mode === 'dm' && viewer) {
      const top = Math.max(0, ...this.units.filter(u => u !== viewer).map(u => u.kills));
      sc = [viewer.kills, Math.max(top, viewer.kills)];
    } else if (this.mode === 'tdm' && viewer) {
      const my = Math.min(1, viewer.team);
      sc = my === 0 ? [this.teamScores[0], this.teamScores[1]] : [this.teamScores[1], this.teamScores[0]];
    }
    const snap = {
      t: 'st', tk: this.tickNo,
      z: [this.cx, this.cy, Math.round(this.zone.r), this.zone.st],
      al: aliveCount, p, b, cr, cb, ev: this.events
    };
    if (teamsAlive !== undefined) snap.ta = teamsAlive;
    if (sc) snap.sc = sc;
    if (this.mode === 'duel') snap.rn = this.round;
    if (this.loot.length) snap.lw = lw;
    if (this.smokes.length) snap.sm = sm;
    if (this.fires.length) snap.fr = fr;
    if (viewer) {
      if (viewer.dead && viewer.respawnT > 0) snap.rs = Math.ceil(viewer.respawnT * 10) / 10;
      if (viewer.downed) snap.dw = Math.ceil(viewer.downT * 10) / 10;
      if (viewer.blindT > 0) snap.bl = Math.ceil(viewer.blindT * 10) / 10;
      if (this.mode === 'duel') {
        snap.gr = [GREN_IDX[viewer.grenSel] || 1, viewer.gren.smoke, viewer.gren.flash,
          viewer.gren.glue, viewer.gren.fire];
        if (viewer.gun) snap.gw = [GUN_IDX[viewer.gun.kind], Math.ceil(viewer.gun.t)];
      }
      if (this.mode === 'prophunt' && viewer.role === 'seeker') {
        snap.sh = viewer.shots;
        if (viewer.disgCd > 0) snap.dc = Math.ceil(viewer.disgCd * 10) / 10;
      }
    }
    snap.ev = evs !== null ? evs : this.takeEvents();
    return snap;
  }
}
