// server/game/Match.js — Simulation autoritaire d'un match OXIDE v2.
// MODES : 1v1 / 2v2 / 3v3 / 4v4 (+ variantes GRENADES ONLY) — DEUX équipes,
// la dernière debout gagne. SECONDE VIE partout : la 1re « mort » met À TERRE
// (accroupi 5 s) ; touché pendant le compte à rebours = élimination, sinon
// relevé avec 40 % de PV. Zone d'oxyde qui se referme dans tous les modes.
// Chaque unité porte une CAPACITÉ (capacities.js) : tir de base IDENTIQUE pour
// tous + POUVOIR spécial (invisibilité, bouclier…). Loot au sol : GRENADES
// UNIQUEMENT (plus d'armes spéciales — retirées v2.3). En GRENADES ONLY : le
// bouton TIR lance des grenades inépuisables. TOUTES les grenades infligent
// des DÉGÂTS D'IMPACT en plus de leur effet (fumigène, flash, glue, feu).
// SYSTÈME DE MEMBRES : chaque quart de vie perdu coûte un bras (attaque moins
// rapide et moins loin) ou une jambe (déplacement ralenti).
// Buissons façon BrawlStars : chaque joueur ne reçoit que ce qu'il VOIT
// (snapshot filtré par destinataire — buissons + fumigènes + aveuglement).
// SPAWNS PAR ÉQUIPE : îlot compact (équipiers CÔTE À CÔTE), deux îlots opposés.
// Runtime de collision PAR MATCH (MapRuntime) → plusieurs parties simultanées
// sans jamais partager murs/caisses/buissons. Emotes et tags diffusés en events.
// 30 Hz, snapshots JSON compacts 15 Hz.

import { CFG, MODES, TEAM_COLORS, LOOT_KINDS, LOOT_WEIGHTS } from './const.js';
import { CAPACITIES, capacityById, trophiesForRank } from './capacities.js';
import { buildDefaultMap, MapRuntime } from './map.js';
import { Bots } from './Bots.js';

const TAU = Math.PI * 2;
const norm = a => { a %= TAU; if (a > Math.PI) a -= TAU; if (a < -Math.PI) a += TAU; return a; };
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const rnd = (v) => (Math.random() * 2 - 1) * v;
const clamp01 = v => Math.max(0.2, Math.min(1, v));

const KIND_IDX = { p: 0, lob: 1, rail: 2, dart: 3 };   // encodage compact des balles
const GREN_IDX = { smoke: 1, flash: 2, glue: 3, fire: 4 };
const GREN_TYPES = ['smoke', 'flash', 'glue', 'fire'];

// Bits de flags du snapshot (états visibles par le client)
export const FL = {
  BUSH: 1, DEAD: 2, READY: 4, POISON: 16, LEAP: 32, DASH: 64,
  BURN: 128, SLOW: 256, STUN: 512,
  DOWNED: 1024,     // à terre (seconde vie) : survis 5 s ou tu meurs
  BLIND: 2048,      // aveuglé (grenade flash)
  INVISIBLE: 4096,  // CAMOUFLAGE actif (rendu translucide pour soi/alliés)
  SHIELD: 8192      // BOUCLIER actif (anneau doré)
};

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
  /** humans : [{userId, uname, human, isBot:false, cap, party (id d'équipe
   *  entre amis ou null), skin, tag, emotes}] — mapDef : carte validée. */
  constructor(id, humans, mapDef = null, mode = '1v1') {
    this.id = id;
    this.mode = MODES[mode] ? mode : '1v1';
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
    // Caisses vivantes de CE match — chaque match possède son runtime de
    // collision (MapRuntime ci-dessous), PLUS d'état global partagé.
    this.crates = this.mapDef.crates.map((c, i) => ({ id: i, x: c.x, y: c.y, hp: CFG.CRATE_HP, cubes: c.cubes || 1 }));
    this.events = [];
    const r0 = this.cx - CFG.WALL_T;
    this.zone = { x: this.cx, y: this.cy, r: r0, r0, st: 0 };
    this.results = null;
    this.nextId = 1;
    this.tickNo = 0;
    this.zoneAcc = new Map();
    this.fireAcc = new Map();
    this.teamScores = [0, 0];          // éliminations par équipe (0 = bleu, 1 = rouille)

    // Grenades (fumigènes / feux actifs) + loot au sol
    this.smokes = [];
    this.fires = [];
    this.loot = [];

    // RUNTIME DE COLLISION DE CE match (murs + buissons + caisses vivantes) :
    // plusieurs parties simultanées ne partagent plus aucune carte.
    this.mrt = new MapRuntime(this.mapDef.walls, this.mapDef.bushes || [],
      this.crates, this.mapDef.world);
    // Positions de spawn PAR ÉQUIPE (îlots compacts opposés) — indexées par
    // l'ordre d'ajout des unités (équipe 0 puis équipe 1).
    this.spawnPos = [];

    this.buildTeams(humans);
    if (!this.M.grenOnly) this.spawnLoot();
  }

  /** Répartit humains (amis regroupés) + bots en DEUX équipes équilibrées.
   *  Les parties (friends) restent ensemble ; les bots complètent chaque côté. */
  buildTeams(humans) {
    const M = this.M;
    const base = M.teamSize;
    // Taille par équipe : au moins base, agrandie si plus d'humains que prévu
    const perTeam = Math.max(base, Math.ceil(humans.length / 2));

    const teams = [[], []];
    const emptier = () => teams[0].length <= teams[1].length ? 0 : 1;
    const place = (h) => teams[emptier()].push(h);

    // 1) Les amis (party) forment un bloc, posé dans l'équipe la plus vide
    const singles = [];
    if (M.teamSize > 1) {
      const parties = new Map();
      for (const h of humans) {
        if (h.party) {
          if (!parties.has(h.party)) parties.set(h.party, []);
          parties.get(h.party).push(h);
        } else singles.push(h);
      }
      for (const [, members] of parties) {
        const t = emptier();
        const fit = Math.min(members.length, Math.max(0, perTeam - teams[t].length));
        teams[t].push(...members.slice(0, fit));
        for (const h of members.slice(fit)) place(h);      // débordement individuel
      }
    } else {
      singles.push(...humans);
    }
    // 2) Humains sans équipe : l'un après l'autre dans l'équipe la plus vide
    for (const h of singles) place(h);

    // 3) Bots : complète chaque équipe jusqu'à perTeam
    const specs = [];
    let colorIdx = 0;
    const pushUnit = (spec, team) => {
      specs.push({ ...spec, team, colorIdx: colorIdx % 10 });
      colorIdx++;
    };
    const nextBot = () => ({ userId: null, uname: '', isBot: true, human: null,
      cap: CAPACITIES[Math.floor(Math.random() * CAPACITIES.length)].id });
    for (let t = 0; t < 2; t++) {
      for (const h of teams[t]) pushUnit(h, t);
      for (let k = teams[t].length; k < perTeam; k++) pushUnit(nextBot(), t);
    }

    // SPAWNS PAR ÉQUIPE : chaque équipe obtient un ÎLOT COMPACT (équipiers
    // côte à côte), les deux îlots étant OPPOSÉS (nord / sud). Avant, les
    // spawns étaient répartis à 36° sur un cercle → les équipiers apparaissaient
    // à ~600 px les uns des autres (« on ne voit pas nos coéquipiers »).
    const perTeamN = [0, 0];
    for (const s of specs) perTeamN[s.team]++;
    const kOf = [0, 0];
    this.spawnPos = [];
    for (const spec of specs) {
      spec.spawn = this.spawnPos.length;
      this.spawnPos.push(this.teamSpawnPos(spec.team, kOf[spec.team]++, perTeamN[spec.team]));
    }
    for (const spec of specs) this.addUnit(spec, spec.spawn);
  }

  /** Position de spawn d'un membre d'équipe : îlot compact autour du pôle de
   *  l'équipe (0 = nord, 1 = sud), espacés de 58 px, hors murs/caisses. */
  teamSpawnPos(team, k, n) {
    const base = team === 0 ? -Math.PI / 2 : Math.PI / 2;   // nord / sud
    const R = (this.mapDef.world || CFG.WORLD) * 0.36;
    const off = (k - (n - 1) / 2) * 58;
    const bx = this.cx + Math.cos(base) * R;
    const by = this.cy + Math.sin(base) * R;
    // Décalage le long de la tangente (ligne de spawn perpendiculaire au pôle)
    const x = bx + Math.cos(base + Math.PI / 2) * off;
    const y = by + Math.sin(base + Math.PI / 2) * off;
    const [fx, fy] = this.freeSpotNear(x, y);
    // Sécurité : jamais deux spawns identiques superposés
    for (const [px, py] of this.spawnPos) {
      if (Math.hypot(px - fx, py - fy) < 40) {
        const a = Math.atan2(fy - this.cy, fx - this.cx) + 0.09;
        return this.freeSpotNear(this.cx + Math.cos(a) * R, this.cy + Math.sin(a) * R);
      }
    }
    return [Math.round(fx), Math.round(fy)];
  }

  /** Installe le loot (grenades + armes) sur les spots de la carte. */
  spawnLoot() {
    const spots = (this.mapDef.lootSpots && this.mapDef.lootSpots.length)
      ? this.mapDef.lootSpots
      : [[this.cx - 500, this.cy], [this.cx + 500, this.cy], [this.cx, this.cy - 500], [this.cx, this.cy + 500]];
    this.loot = spots.slice(0, CFG.LOOT_MAX).map(([x, y], i) => ({
      id: 1000 + i, x, y, kind: weightedKind()
    }));
  }

  addUnit(spec, spawnIdx) {
    const C = capacityById(spec.cap || 'fusion');
    const [x, y] = (this.spawnPos && this.spawnPos[spawnIdx])
      ? this.spawnPos[spawnIdx]
      : (this.mapDef.spawns[spawnIdx % this.mapDef.spawns.length] || [this.cx, this.cy]);
    const u = {
      id: this.nextId++,
      uname: spec.uname || ('Bot-' + this.nextId),
      userId: spec.userId || null,
      human: spec.human || null,
      isBot: !!spec.isBot,
      cap: C.id, C,
      team: spec.team || 0,
      colorIdx: spec.colorIdx || 0,
      skin: spec.skin || null, tag: spec.tag || null, tags: spec.tags || [], emotes: spec.emotes || [],
      hat: spec.hat || null,
      x, y, ang: Math.atan2(this.cy - y, this.cx - x),
      vx: 0, vy: 0,
      hp: C.hp, mhp: C.hp, dmgMult: 1,
      ammo: C.ammo, ammoT: 0, cd: 0, chg: 0, cubes: 0,
      // --- POUVOIR de capacité (remplace la super : cooldown + états) ---
      pwCd: 1.2,                        // petit délai au spawn avant le 1er usage
      invisT: 0,                        // invisibilité active (CAMOUFLAGE)
      shield: 0, shieldT: 0,            // bouclier : points absorbés + durée
      sprintT: 0, sprintMult: 1,        // turbo
      rageT: 0, rageDmg: 1, rageCd: 1,  // surchauffe
      fx: null,                         // effet en cours {kind, dps, t, from, acc}
      slowT: 0, slowPct: 0, stunT: 0,
      revealT: 0,                       // révélation forcée (tir dans un buisson)
      blindT: 0,                        // aveuglé (grenade flash)
      safeT: 0,                         // protection après relevage
      respawnT: 0,
      // --- Membres (2 bras + 2 jambes) ---
      arms: 2, legs: 2, limbStage: 0,
      // --- À terre / seconde vie ---
      downed: false, downT: 0,
      // --- Grenades + arme ramassée ---
      gren: { smoke: 0, flash: 0, glue: 0, fire: 0 },
      grenSel: 'smoke', grenCd: 0,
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
    if (this.tickNo % 2 === 0) for (const u of this.units) if (u.isBot && !u.dead && !u.downed) Bots.think(this, u, dt * 2);

    // 2) Mouvement + supers de déplacement (dash / saut) + séparation des unités
    for (const u of this.units) {
      if (u.dead) continue;
      u.revealT = Math.max(0, u.revealT - dt);
      u.safeT = Math.max(0, u.safeT - dt);
      u.slowT = Math.max(0, u.slowT - dt);
      u.blindT = Math.max(0, u.blindT - dt);
      u.grenCd = Math.max(0, u.grenCd - dt);
      // POUVOIRS : cooldown + états temporaires
      u.pwCd = Math.max(0, u.pwCd - dt);
      u.invisT = Math.max(0, u.invisT - dt);
      u.sprintT = Math.max(0, u.sprintT - dt);
      u.rageT = Math.max(0, u.rageT - dt);
      if (u.shieldT > 0) { u.shieldT -= dt; if (u.shieldT <= 0) u.shield = 0; }
      if (u.downed) {                         // à terre : immobile, compte à rebours
        u.downT -= dt;
        if (u.downT <= 0.02) this.revive(u);   // epsilon anti-dérive flottante
        continue;
      }
      if (u.stunT > 0) {                       // étourdi : ne bouge pas
        u.stunT = Math.max(0, u.stunT - dt);
        u.vx = 0; u.vy = 0; u.moved = false;
        u.inBush = this.mrt.pointInBush(u.x, u.y);
        continue;
      }
      const m = Math.hypot(u.in.mx, u.in.my);
      let dx = 0, dy = 0;
      if (m > 0.05 && u.legs > 0) {            // sans jambes : immobile
        const spd = u.C.speed * this.legMult(u) * (u.slowT > 0 ? (1 - u.slowPct) : 1) *   // ralenti + jambes
          (u.sprintT > 0 ? u.sprintMult : 1);                                               // TURBO
        const s = Math.min(1, m) * spd * dt / m;
        dx = u.in.mx * s; dy = u.in.my * s;
        const [nx, ny] = this.mrt.moveCircle(u.x, u.y, dx, dy, CFG.UNIT_R);
        u.vx = (nx - u.x) / dt; u.vy = (ny - u.y) / dt;
        u.x = nx; u.y = ny;
        u.moved = true;
      } else { u.vx = 0; u.vy = 0; u.moved = false; }
      u.inBush = this.mrt.pointInBush(u.x, u.y);
    }
    this.separateUnits();

    // 3) Orientation = visée, puis tir / rechargement / super
    for (const u of this.units) {
      if (u.dead || u.downed) continue;
      if (u.in.ax || u.in.ay) u.ang = Math.atan2(u.in.ay, u.in.ax);
      u.cd = Math.max(0, u.cd - dt);
      if (u.ammo < u.C.ammo) {
        u.ammoT += dt;
        if (u.ammoT >= u.C.reload) { u.ammo++; u.ammoT = 0; }
      } else u.ammoT = 0;
      if (u.stunT > 0) continue;                        // étourdi : ni tir ni pouvoir
      if (this.M.grenOnly) {
        // GRENADES ONLY : le bouton TIR lance des grenades (cadence propre)
        if (u.in.s && u.grenCd <= 0) this.throwGrenade(u, Math.atan2(u.in.ay, u.in.ax), u.in.ad);
        if (u.in.g && u.pwCd <= 0) { u.in.g = 0; this.usePower(u); }
        else if (u.in.g) u.in.g = 0;
        continue;
      }
      if (u.in.s && u.cd <= 0 && u.ammo >= 1) this.fire(u);
      if (u.in.g && u.pwCd <= 0) { u.in.g = 0; this.usePower(u); }
      else if (u.in.g) u.in.g = 0;   // consommé même si pas prêt
    }

    // 4) Balles
    this.updateBullets(dt);

    // 5) Zone d'oxyde (tous les modes)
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

    // 8) Ramassage des cubes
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

    // 9) Ramassage du LOOT (grenades + armes — pas en GRENADES ONLY)
    if (!this.M.grenOnly) this.pickLoot();

    // 10) À terre : compte à rebours déjà géré au mouvement

    // 11) Fin de match
    this.checkEnd();
  }

  checkEnd() {
    const alive = this.alive();
    if (alive.length <= 1 || this.time >= this.M.timeS) this.finish(alive);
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
        const [ax, ay] = this.mrt.moveCircle(a.x, a.y, -dx * push, -dy * push, CFG.UNIT_R);
        const [bx, by] = this.mrt.moveCircle(b.x, b.y, dx * push, dy * push, CFG.UNIT_R);
        a.x = ax; a.y = ay; b.x = bx; b.y = by;
      }
    }
  }

  // ---------------- VISION (buissons + fumigènes + invisibilité façon BrawlStars) ----------------
  /** u est-il visible depuis v ? (camarades toujours ; caché révélé à proximité
   *  ou s'il a tiré récemment ; un fumigène masque la vision à distance ;
   *  CAMOUFLAGE (invisT) rend invisible aux ennemis — très proche ou tirant = révélé) */
  visibleTo(v, u) {
    if (u === v) return true;
    if (this.M.teamSize > 1 && u.team === v.team) return true;
    if (u.invisT > 0) {
      if (u.revealT > 0) return true;                 // a tiré → révélé
      return dist(u, v) <= 120;                       // sinon : visible à bout portant
    }
    for (const s of this.smokes) {
      if (Math.hypot(u.x - s.x, u.y - s.y) < s.r && dist(u, v) > 150) return false;
    }
    if (!this.mrt.pointInBush(u.x, u.y)) return true;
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

  /** Attaque EFFECTIVE : modifiée par SURCHAUFFE et les bras restants.
   *  (Plus d'« arme spéciale » ramassée : le tir de base est le même pour tous.) */
  effAtk(u) {
    const A = u.C.attack;
    // Sans bras : seule une attaque de crise au corps à corps est possible
    if (u.arms === 0 && A.kind !== 'melee') {
      return {
        kind: 'melee', name: 'Coup de crise', radius: CFG.MELEE_NO_ARM_R,
        arc: 1.2, dmg: Math.round(A.dmg * CFG.MELEE_NO_ARM_DMG), cd: Math.max(0.5, A.cd), range: CFG.MELEE_NO_ARM_R
      };
    }
    const rage = u.rageT > 0;
    const armCd = (1 + CFG.ARM_CD_MULT * (2 - u.arms)) * (rage ? u.rageCd : 1);  // bras en moins = cadence lente · surchauffe = rapide
    const armRng = 1 - CFG.ARM_RANGE_LOSS * (2 - u.arms);       // …et portée courte
    const a = { ...A, cd: A.cd * armCd, range: Math.round(A.range * armRng),
      dmg: rage ? Math.round(A.dmg * u.rageDmg) : A.dmg };
    if (a.radius) a.radius = Math.round(a.radius * armRng);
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
      if (!this.visibleTo(u, t)) continue;                  // caché : buisson / fumigène / camouflage
      const to = Math.atan2(t.y - u.y, t.x - u.x);
      const diff = Math.abs(norm(to - aim));
      if (diff > CFG.ASSIST_CONE) continue;
      if (F.kind !== 'lob' && F.kind !== 'melee' && !this.mrt.losClear(u.x, u.y, t.x, t.y)) continue;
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
    if (this.M.grenOnly) { this.throwGrenade(u, Math.atan2(u.in.ay, u.in.ax), u.in.ad); return; }
    const A = this.effAtk(u);
    const aim = u.isBot ? Math.atan2(u.in.ay, u.in.ax) : this.assistAim(u);
    if (u.inBush) u.revealT = CFG.BUSH_FIRE_REVEAL;              // tirer depuis un buisson révèle
    if (u.invisT > 0) { u.invisT = 0; this.events.push({ e: 'unhide', id: u.id, x: Math.round(u.x), y: Math.round(u.y) }); }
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
      if (!this.mrt.losClear(u.x, u.y, t.x, t.y)) continue;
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

  /** Lancer d'une grenade du type sélectionné (message WS {t:'n', ax, ay, ad}).
   *  Tous les modes : stock issu du loot. GRENADES ONLY : stock infini.
   *  TOUTES les grenades font des DÉGÂTS D'IMPACT (CFG.GRENADE.dmg[type])
   *  en plus de leur rôle (fumigène masque, flash aveugle, glue ralentit,
   *  feu brûle). */
  throwGrenade(u, ang, ad) {
    if (this.state === 'end' || u.dead || u.downed || u.stunT > 0 || u.dash || u.leap) return;
    if (u.grenCd > 0) return;
    let type = GREN_TYPES.includes(u.grenSel) ? u.grenSel : 'smoke';
    if (!this.M.grenOnly) {
      if (!(u.gren[type] > 0)) type = GREN_TYPES.find(t => u.gren[t] > 0) || null;
      if (!type) return;
      u.gren[type]--;
    } else {
      // Cycle automatique du type si le type courant n'existe pas (infini)
    }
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
    // RAYON D'IMPACT commun (dégâts) — la zone d'effet propre au type vient ensuite
    const IR = CFG.GRENADE.impactR;
    this.events.push({ e: 'boom', x: Math.round(b.x), y: Math.round(b.y), r: IR, gren: GREN_IDX[type] || 0 });
    // ---- DÉGÂTS D'IMPACT pour TOUTES les grenades (demande v2.3) ----
    const impact = (G.dmg && G.dmg[type]) || 0;
    if (impact > 0) {
      for (const t of this.units) {
        if (t.dead || t === owner || t.leap) continue;
        const d = dist(b, t);
        if (d < IR + CFG.HIT_R) {
          const fall = 1 - 0.4 * (d / (IR + CFG.HIT_R));
          this.damage(t, Math.round(impact * fall * (owner ? owner.dmgMult : 1)), owner);
        }
      }
      // Les grenades cassent aussi les caisses
      for (const c of this.crates) {
        if (c.hp > 0 && Math.hypot(c.x - b.x, c.y - b.y) < IR + CFG.CRATE_R) {
          this.hitCrate(c, impact * (owner ? owner.dmgMult : 1), owner);
        }
      }
    }
    // ---- RÔLE propre au type (en PLUS des dégâts) ----
    if (type === 'smoke') {
      this.smokes.push({ id: this.nextId++, x: b.x, y: b.y, r: G.smoke.r, t: G.smoke.t });
      if (this.smokes.length > 3) this.smokes.shift();
      this.events.push({ e: 'smoke', x: Math.round(b.x), y: Math.round(b.y), r: G.smoke.r });
    } else if (type === 'flash') {
      for (const t of this.units) {
        if (t.dead || t === owner) continue;
        const d = dist(b, t);
        if (d < 120 || (d < G.flash.r && this.mrt.losClear(b.x, b.y, t.x, t.y))) {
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

  // ---------------- POUVOIRS (capacités — remplacent les supers) ----------------
  /** Active le POUVOIR de la capacité si son cooldown est prêt.
   *  heal : réparation · shield : bouclier · invis : camouflage ·
   *  sprint : turbo · rage : surchauffe · blink : téléportation. */
  usePower(u) {
    const P = u.C.power;
    if (!P || u.pwCd > 0 || u.downed) return;
    const aim = u.isBot ? Math.atan2(u.in.ay, u.in.ax) : this.assistAim(u);
    u.pwCd = P.cd;
    const x0 = Math.round(u.x), y0 = Math.round(u.y);
    switch (P.kind) {
      case 'heal': {
        const healed = Math.max(0, Math.round(Math.min(P.amount, u.mhp - u.hp)));
        u.hp = Math.min(u.mhp, u.hp + P.amount);
        this.events.push({ e: 'power', id: u.id, k: 'heal', x: x0, y: y0, n: healed });
        break;
      }
      case 'shield':
        u.shield = P.amount; u.shieldT = P.dur;
        this.events.push({ e: 'power', id: u.id, k: 'shield', x: x0, y: y0, n: P.amount, t: P.dur });
        break;
      case 'invis':
        u.invisT = P.dur;
        this.events.push({ e: 'power', id: u.id, k: 'invis', x: x0, y: y0, t: P.dur });
        break;
      case 'sprint':
        u.sprintT = P.dur; u.sprintMult = P.mult;
        this.events.push({ e: 'power', id: u.id, k: 'sprint', x: x0, y: y0, t: P.dur });
        break;
      case 'rage':
        u.rageT = P.dur; u.rageDmg = P.dmgMult; u.rageCd = P.cdMult;
        this.events.push({ e: 'power', id: u.id, k: 'rage', x: x0, y: y0, t: P.dur });
        break;
      case 'blink': {
        const [bx, by] = this.freeSpotNear(u.x + Math.cos(aim) * P.dist, u.y + Math.sin(aim) * P.dist);
        u.x = bx; u.y = by;
        u.vx = 0; u.vy = 0;
        u.inBush = this.mrt.pointInBush(u.x, u.y);
        this.events.push({ e: 'power', id: u.id, k: 'blink', x: x0, y: y0,
          x1: Math.round(bx), y1: Math.round(by) });
        break;
      }
    }
  }

  /** Trouve une position libre proche (atterrissage du saut / spawn). */
  freeSpotNear(x, y) {
    if (!this.mrt.blockedAt(x, y, CFG.UNIT_R)) return [x, y];
    for (let r = 30; r <= 150; r += 30) {
      for (let a = 0; a < TAU; a += TAU / 8) {
        const nx = x + Math.cos(a) * r, ny = y + Math.sin(a) * r;
        if (!this.mrt.blockedAt(nx, ny, CFG.UNIT_R)) return [nx, ny];
      }
    }
    return [x, y];
  }

  /** Téléportation du pouvoir BLINK : réapparition instantanée (pas de vol). */

  // ---------------- EFFETS SPÉCIAUX (poison / brûlure / ralenti / étourdi) ----------------
  applyEffect(victim, eff, attacker) {
    if (!eff || victim.dead || this.state === 'end') return;
    if (victim.safeT > 0) return;                       // protégé après relevage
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
      // Une caisse détruite peut lâcher du loot bonus (pas en GRENADES ONLY)
      if (!this.M.grenOnly && Math.random() < 0.25 && this.loot.length < CFG.LOOT_MAX + 4) {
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

        // Les grenades lobées passent au-dessus de tout
        if (b.kind !== 'lob') {
          const wd = this.mrt.rayWall(b.x, b.y, b.ang, sub + 4);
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
    if (victim.safeT > 0) return;                       // protection après relevage
    // Jamais de dégâts entre camarades
    if (attacker && attacker !== victim && this.M.teamSize > 1 && attacker.team === victim.team) return;
    // BOUCLIER : absorbe d'abord (affiché comme hit normal, PV intacts)
    if (victim.shield > 0) {
      const absorbed = Math.min(victim.shield, amount);
      victim.shield -= absorbed;
      amount -= absorbed;
      if (amount <= 0) {
        this.events.push({ e: 'hit', x: Math.round(victim.x), y: Math.round(victim.y), d: Math.min(9999, absorbed),
          v: victim.id, k: attacker ? attacker.id : 0, sh: 1 });
        return;
      }
      this.events.push({ e: 'hit', x: Math.round(victim.x), y: Math.round(victim.y), d: Math.min(9999, absorbed),
        v: victim.id, k: attacker ? attacker.id : 0, sh: 1 });
    }
    victim.hp -= amount;
    victim.lastDmgT = this.time;
    victim.lastHitBy = attacker ? attacker.id : victim.lastHitBy;
    if (attacker && attacker !== victim && !attacker.dead) {
      victim.lastHitBy = attacker.id;
      attacker.dmgDealt += Math.min(amount, victim.hp + amount);
    }
    this.events.push({ e: 'hit', x: Math.round(victim.x), y: Math.round(victim.y), d: amount,
      v: victim.id, k: attacker ? attacker.id : 0 });
    if (victim.hp <= 0) this.kill(victim, attacker);
    else this.checkLimbs(victim);
  }

  kill(victim, attacker) {
    if (victim.dead) return;
    // SECONDE VIE : 1re « mort » → À TERRE (5 s pour être relevé)
    if (!victim.downed) {
      victim.downed = true;
      victim.downT = CFG.DOWN_TIME_S;
      victim.hp = 1;
      victim.lastHitBy = attacker && attacker !== victim ? attacker.id : (victim.lastHitBy || 0);
      victim.fx = null; victim.slowT = 0; victim.stunT = 0;
      victim.dash = null; victim.leap = null;
      // POUVOIRS : tous les états actifs tombent à terre
      victim.invisT = 0; victim.shield = 0; victim.shieldT = 0;
      victim.sprintT = 0; victim.sprintMult = 1; victim.rageT = 0;
      victim.rageDmg = 1; victim.rageCd = 1;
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
      this.teamScores[Math.min(1, attacker.team)]++;
    }
    this.events.push({ e: 'kill', k: attacker ? attacker.id : 0, v: victim.id,
      x: Math.round(victim.x), y: Math.round(victim.y) });
  }

  /** Relevage : le joueur à terre a survécu 5 s sans être touché. */
  revive(u) {
    u.downed = false;
    u.downT = 0;
    u.hp = Math.max(1, Math.round(u.mhp * CFG.REVIVE_HP_PCT));
    u.safeT = CFG.REVIVE_SAFE_S;
    u.arms = 2; u.legs = 2; u.limbStage = 0;      // relevé : membres récupérés
    u.pwCd = 0;                                   // pouvoir re-prêt au relevage
    this.events.push({ e: 'revive', id: u.id, x: Math.round(u.x), y: Math.round(u.y) });
  }

  updateZone(dt) {
    const z = this.zone;
    if (this.time > CFG.ZONE_START_S) {
      z.st = 1;
      z.r = Math.max(CFG.ZONE_MIN_R, z.r0 - (this.time - CFG.ZONE_START_S) * CFG.ZONE_SHRINK);
    }
    // Avant l'ouverture (compte à rebours), la zone n'inflige AUCUN dégât :
    // tout le monde peut se positionner. Les dégâts commencent à la fermeture.
    if (z.st !== 1) return;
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

  // ---------------- LOOT (GRENADES uniquement — armes spéciales retirées) ----------------
  pickLoot() {
    for (const u of this.units) {
      if (u.dead || u.downed) continue;
      for (let i = this.loot.length - 1; i >= 0; i--) {
        const l = this.loot[i];
        if ((u.x - l.x) ** 2 + (u.y - l.y) ** 2 < CFG.CUBE_PICK_R ** 2) {
          this.loot.splice(i, 1);
          const t = l.kind.startsWith('g_') ? l.kind.slice(2) : 'smoke';
          if (GREN_TYPES.includes(t)) {
            u.gren[t] = Math.min(CFG.GRENADE.cap, u.gren[t] + CFG.GRENADE.pickN);
            u.grenSel = t;
          }
          this.events.push({ e: 'loot', p: u.id, id: l.id, x: l.x, y: l.y, k: l.kind });
        }
      }
    }
  }

  // ---------------- EMOTES & TAGS ----------------
  pushEmote(u, i) {
    if (this.state === 'end') return;
    const idx = (Number(i) | 0);
    if (!Array.isArray(u.emotes) || idx < 0 || idx >= Math.min(5, u.emotes.length)) return;
    if (this.time - u.lastEmoteT < CFG.EMOTE_CD) return;
    u.lastEmoteT = this.time;
    this.events.push({ e: 'emote', p: u.id, i: idx });
  }

  /** Tag au sol : fait tourner les 5 tags équipés (un différent à chaque fois). */
  pushTag(u) {
    if (this.state === 'end') return;
    if (!Array.isArray(u.tags) || !u.tags.length) return;
    if (this.time - u.lastTagT < CFG.TAG_CD) return;
    u.lastTagT = this.time;
    u.tagIdx = ((u.tagIdx || 0) + 1) % u.tags.length;
    this.events.push({ e: 'tag', p: u.id, i: u.tagIdx, x: Math.round(u.x), y: Math.round(u.y) });
  }

  // ---------------- FIN DE MATCH ----------------
  finish(alive) {
    this.state = 'end';
    this.endT = this.time;
    // Rang PAR ÉQUIPE : la (les) équipe(s) avec des membres debout gagnent ;
    // à égalité de temps écoulé, le plus de PV totaux l'emporte.
    const byTeam = new Map();
    for (const u of this.units) {
      if (!byTeam.has(u.team)) byTeam.set(u.team, []);
      byTeam.get(u.team).push(u);
    }
    const infos = [...byTeam.entries()].map(([ti, mem]) => ({
      ti, mem,
      alive: mem.filter(u => !u.dead).length,
      hp: mem.reduce((s, u) => s + Math.max(0, u.hp), 0)
    }));
    infos.sort((a, b) => b.alive - a.alive || b.hp - a.hp);
    infos.forEach((info, i) => { for (const u of info.mem) u.rank = i + 1; });
    const order = this.units.slice().sort((a, b) => a.rank - b.rank || b.kills - a.kills || b.dmgDealt - a.dmgDealt);
    const winner = order[0];
    this.results = {
      mode: this.mode,
      winnerId: winner ? winner.id : 0,
      teams: infos.map(info => ({
        team: info.ti, rank: info.mem[0] ? info.mem[0].rank : 0,
        alive: info.alive, kills: this.teamScores[Math.min(1, info.ti)] || 0,
        unames: info.mem.map(u => u.uname)
      })),
      ranking: order.map(u => ({
        id: u.id, userId: u.userId, uname: u.uname, bot: u.isBot, cap: u.cap,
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

  /** Multiplicateur de vitesse effectif d'une unité (jambes × ralenti × turbo).
   *  Partagé avec le client ([18] du snapshot) pour une prédiction exacte. */
  effSpeedMult(u) {
    if (u.legs <= 0) return 0;
    return this.legMult(u) *
      (u.slowT > 0 ? (1 - u.slowPct) : 1) *
      (u.sprintT > 0 ? u.sprintMult : 1);
  }

  // ---------------- SNAPSHOT (filtré par destinataire) ----------------
  /** Consomme la file d'events (diffusée à TOUS les destinataires du tick). */
  takeEvents() { const e = this.events; this.events = []; return e; }

  /** viewer : unité du destinataire (ou celle qu'il regarde en spectateur).
   *  evs : events déjà consommés par takeEvents() — partagés entre destins.
   *  spectating : true si le destinataire est éliminé (vision omnisciente). */
  snapshotFor(viewer, evs = null, spectating = false) {
    const blinded = viewer && viewer.blindT > 0 && !viewer.dead;
    // Spectateur éliminé : vision OMNISCIENTE (il regarde la partie, pas le brouillard)
    const omni = !viewer || viewer.dead || spectating;
    const p = [];
    for (const u of this.units) {
      if (u.dead) continue;                                  // jamais de morts dans les lignes
      if (!omni && viewer && !this.visibleTo(viewer, u)) continue;   // caché (buisson / fumigène)
      if (blinded && viewer !== u && !(this.M.teamSize > 1 && u.team === viewer.team)) {
        continue;                                            // aveuglé : ne voit presque rien
      }
      const flags = (u.inBush ? FL.BUSH : 0) |
        (u.pwCd <= 0 ? FL.READY : 0) |
        (u.fx && u.fx.kind === 'poison' && u.fx.t > 0 ? FL.POISON : 0) |
        (u.fx && u.fx.kind === 'burn' && u.fx.t > 0 ? FL.BURN : 0) |
        (u.slowT > 0 ? FL.SLOW : 0) | (u.stunT > 0 ? FL.STUN : 0) |
        (u.leap ? FL.LEAP : 0) | (u.dash ? FL.DASH : 0) |
        (u.downed ? FL.DOWNED : 0) | (u.blindT > 0 ? FL.BLIND : 0) |
        (u.invisT > 0 ? FL.INVISIBLE : 0) | (u.shield > 0 ? FL.SHIELD : 0);
      p.push([
        u.id,
        Math.round(u.x), Math.round(u.y),
        +u.ang.toFixed(2),
        Math.round(u.hp), Math.round(u.mhp),
        flags,
        u.cubes,
        // [8] progression du POUVOIR : 100 = prêt (0..100)
        Math.round(u.pwCd <= 0 ? 100 : Math.max(0, Math.min(99, 100 * (1 - u.pwCd / Math.max(0.1, u.C.power ? u.C.power.cd : 1))))),
        u.ammo, Math.round(u.cd * 100), Math.round(u.ammoT * 100),
        u.kills, u.team,
        u.arms * 4 + u.legs,                  // [14] membres (bras×4 + jambes)
        0,                                    // [15] OBSOLETE (armes spéciales retirées)
        u.downed ? Math.ceil(u.downT * 10) / 10 : 0, // [16] chrono à terre
        u.shield > 0 ? Math.round(u.shield) : 0,     // [17] bouclier restant
        // [18] multiplicateur de VITESSE effectif (jambes × ralenti × turbo)
        // → le client prédit le déplacement EXACTEMENT comme le serveur
        //   (fin du rubber-banding quand turbo/ralenti/jambes actifs)
        Math.round(this.effSpeedMult(u) * 100)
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
    const teamsAlive = new Set(this.alive().map(u => u.team)).size;
    // Score = éliminations par équipe, du point de vue du destinataire
    let sc;
    if (viewer) {
      const my = Math.min(1, Math.max(0, viewer.team));
      sc = my === 0 ? [this.teamScores[0], this.teamScores[1]] : [this.teamScores[1], this.teamScores[0]];
    }
    const snap = {
      t: 'st', tk: this.tickNo,
      z: [this.cx, this.cy, Math.round(this.zone.r), this.zone.st],
      al: aliveCount, ta: teamsAlive, p, b, cr, cb
    };
    if (sc) snap.sc = sc;
    if (this.loot.length) snap.lw = lw;
    if (this.smokes.length) snap.sm = sm;
    if (this.fires.length) snap.fr = fr;
    if (viewer) {
      if (viewer.downed) snap.dw = Math.ceil(viewer.downT * 10) / 10;
      if (viewer.blindT > 0) snap.bl = Math.ceil(viewer.blindT * 10) / 10;
      // Grenades : stock réel, ou [-1 → ∞] en GRENADES ONLY
      snap.gr = this.M.grenOnly
        ? [GREN_IDX[viewer.grenSel] || 1, -1, -1, -1, -1]
        : [GREN_IDX[viewer.grenSel] || 1, viewer.gren.smoke, viewer.gren.flash, viewer.gren.glue, viewer.gren.fire];
    }
    snap.ev = evs !== null ? evs : this.takeEvents();
    return snap;
  }
}
