// server/game/Match.js — Partie autoritaire FORMAT 2 : simulation à 20 Hz.
// BUT DE LA PARTIE : éliminer tous les autres joueurs/bots sans se faire tuer
// (victoire SOLO) OU réparer le bunker à 100% avant la fin du chrono
// (TOUS les survivants gagnent). Chrono à 0 → le bunker s'effondre, personne
// ne gagne. Déplacement libre, tir vers la souris, armure qui encaisse.
import { SERVER, BOT_DIFFICULTY } from '../config.js';
import { pointVisible, los } from './Vision.js';
import { astarFloor } from './Pathfinding.js';
import { updateBots } from './Bots.js';
import { clamp } from '../util.js';

let MATCH_SEQ = 1;

const DIR_FROM_VEC = (vx, vy) => (Math.abs(vx) > Math.abs(vy) ? (vx > 0 ? 2 : 1) : (vy > 0 ? 0 : 3));

// Personnalité des armes (par fighter) : dispersion du canon (rad) et perte de
// dégâts avec la distance (0 = aucune, 0.3 = -30% à portée max).
const WEAPONS = {
  rust:   { spread: 0.060, falloff: 0.30 },
  brick:  { spread: 0.028, falloff: 0.10 },
  volt:   { spread: 0.020, falloff: 0.15 },
  mole:   { spread: 0.050, falloff: 0.20 },
  wraith: { spread: 0.045, falloff: 0.20 }
};

export class Match {
  /**
   * @param opts { id, map(GameMap), cfg(game config), humans:[{userId,uname,fighter,skin}], fighters:[stats],
   *               difficulty, testMode, gameServer }
   */
  constructor(opts) {
    this.id = opts.id || ('m' + (MATCH_SEQ++));
    this.map = opts.map;
    this.cfg = opts.cfg;
    this.fighters = opts.fighters;       // stats par fighter id
    this.testMode = !!opts.testMode;
    this.gameServer = opts.gameServer;
    this.diff = BOT_DIFFICULTY[opts.difficulty] || BOT_DIFFICULTY.normal;
    this.chronoS = this.map.chronoS || 360;

    this.players = new Map();     // entityId -> player
    this.sockets = new Map();     // userId -> ws
    this.projectiles = [];
    this.stations = new Map();    // stationId -> {id, progress, done, workers}
    for (const st of this.map.stations) {
      this.stations.set(st.id, { id: st.id, progress: 0, done: false, workers: new Set() });
    }
    this.bunkerProgress = 0;
    this.clock = 0;
    this.tickN = 0;
    this.phase = 'playing';       // playing | ended
    this.winnerType = null;
    this.winners = [];
    this.events = [];
    this.snapAccum = 0;
    this.botSeq = 0;
    this.endedAt = 0;
    this.startedAt = Date.now();
    this.persisted = false;
    // Zone de radium qui se referme (force l'action en fin de partie)
    const zx = this.map.w / 2, zy = this.map.h / 2;
    const zr = Math.hypot(Math.max(zx, this.map.w - zx), Math.max(zy, this.map.h - zy));
    this.zone = { cx: zx, cy: zy, r: zr, maxR: zr, announced: false };
    this.nextSabotageAt = SERVER.SABOTAGE_FIRST_S;
    this.regenAccum = 0;

    // Création des entités humaines puis remplissage par des bots
    let spawnIdx = 0;
    const spawns = this.map.spawns.length ? this.map.spawns : [{ x: 1, y: 1 }];
    const nextSpawn = () => spawns[spawnIdx++ % spawns.length];
    let entIdx = 0;
    for (const h of opts.humans) {
      const sp = nextSpawn();
      this.players.set('h' + h.userId, this.makePlayer('h' + h.userId, 'human', h.userId, h.uname, h.fighter, sp, h.skin, entIdx++));
    }
    if (this.cfg.fillBots) {
      const botNames = opts.botNames || [];
      const fighterIds = Object.keys(this.fighters);
      while (this.players.size < this.cfg.maxPlayers) {
        const fid = fighterIds[Math.floor(Math.random() * fighterIds.length)];
        const sp = nextSpawn();
        const id = 'b' + (++this.botSeq);
        const name = botNames[(this.botSeq - 1) % botNames.length] + (this.botSeq > botNames.length ? '-' + this.botSeq : '');
        this.players.set(id, this.makePlayer(id, 'bot', null, name, fid, sp, '', entIdx++));
      }
    }
    this.aliveCount = this.players.size;
    this.interval = setInterval(() => this.safeTick(), SERVER.TICK_MS);
  }

  makePlayer(id, kind, userId, uname, fighterId, spawn, skin, entIdx = 0) {
    const f = this.fighters[fighterId] || Object.values(this.fighters)[0];
    return {
      id, kind, userId, uname, fighter: fighterId,
      x: spawn.x + 0.5, y: spawn.y + 0.5,
      dir: 0, moving: false,
      hp: f.hp, maxHp: f.hp, armor: this.cfg.startArmor,
      alive: true,
      kills: 0, deaths: 0, tasksDone: 0, damage: 0,
      input: { mx: 0, my: 0, attack: false, interact: false, aimX: 0, aimY: 1 },
      prevInteract: false,
      attackCd: 0, specialCd: 0,
      shieldHp: 0, shieldUntil: 0,
      cloakUntil: 0, dashUntil: 0, stimUntil: 0, boostUntil: 0,
      vx: 0, vy: 0, lastDamagedAt: -99,
      spawnProtectUntil: 2.5,   // invulnérabilité au spawn (annulée au premier tir)
      connected: kind === 'human', disconnectAt: 0, botControlled: kind === 'bot',
      repairTarget: null,
      scanPhase: entIdx % 2,
      // État bot : rôle "hunter" (chasse) ou "fixer" (répare)
      role: Math.random() < 0.45 ? 'hunter' : 'fixer',
      bot: { path: null, pathIdx: 0, goal: null, repathAt: 0, reactAt: 0, targetId: null, wanderUntil: 0, fleeUntil: 0 },
      taskContrib: {},
      coinsPending: 0,
      xpPending: 0,
      survivedS: 0,
      skin: skin || '',
      stats: f
    };
  }

  /* ---------------- réseau ---------------- */

  addSocket(userId, ws) {
    this.sockets.set(userId, ws);
    const p = this.players.get('h' + userId);
    if (p) {
      if (!p.connected) { this.pushEvent({ type: 'reconnect', id: p.id, name: p.uname }); }
      p.connected = true; p.botControlled = false; p.disconnectAt = 0;
      this.sendTo(ws, { t: 'init', self: p.id, map: this.map.toClient(), cfg: this.clientCfg(), fighters: this.fighters, roster: this.roster() });
    }
  }

  removeSocket(userId) {
    this.sockets.delete(userId);
    const p = this.players.get('h' + userId);
    if (p && p.alive) {
      p.connected = false;
      p.disconnectAt = this.clock;
    }
  }

  roster() {
    const out = [];
    for (const p of this.players.values()) {
      out.push({ id: p.id, name: p.uname, kind: p.kind, fighter: p.fighter, skin: p.skin });
    }
    return out;
  }

  clientCfg() {
    return {
      maxPlayers: this.cfg.maxPlayers,
      chronoS: this.chronoS,
      visionRadius: SERVER.VISION_RADIUS,
      attackRangeMax: this.attackRangeMax()
    };
  }

  attackRangeMax() {
    let r = 4;
    for (const f of Object.values(this.fighters)) r = Math.max(r, f.attack_range || 4);
    return r;
  }

  sendTo(ws, msg) {
    try { ws.send(JSON.stringify(msg)); } catch { /* socket fermée */ }
  }

  broadcast(msg, exceptUserId = null) {
    for (const [uid, ws] of this.sockets) {
      if (uid !== exceptUserId) this.sendTo(ws, msg);
    }
  }

  pushEvent(e) {
    if (this.events.length < 200) {
      // attaque / impact / mur = événements locaux (filtrés par spectateur)
      if (e.type === 'attack' || e.type === 'hit' || e.type === 'wallhit') e.vis = 'local';
      this.events.push(e);
    }
  }

  /* ---------------- entrées client ---------------- */

  handleInput(userId, m) {
    const p = this.players.get('h' + userId);
    if (!p || !p.alive) return;
    if (typeof m.mx === 'number' && typeof m.my === 'number') {
      const len = Math.hypot(m.mx, m.my);
      p.input.mx = len > 1 ? m.mx / len : (len > 0.01 ? m.mx : 0);
      p.input.my = len > 1 ? m.my / len : (len > 0.01 ? m.my : 0);
    }
    if (typeof m.attack === 'boolean') p.input.attack = m.attack;
    if (typeof m.interact === 'boolean') p.input.interact = m.interact;
    if (typeof m.aimX === 'number' && typeof m.aimY === 'number') {
      const l = Math.hypot(m.aimX, m.aimY) || 1;
      p.input.aimX = m.aimX / l; p.input.aimY = m.aimY / l;
    }
    if (m.special === true) this.useSpecial(p);
    if (m.emote) {
      const emote = String(m.emote).slice(0, 24);
      p.emoteUntil = this.clock + 3;
      p.emoteText = emote;
      this.pushEvent({ type: 'emote', id: p.id, text: emote });
    }
  }

  /* ---------------- simulation ---------------- */

  safeTick() {
    try { this.tick(); } catch (err) {
      console.error(`[match ${this.id}] tick error:`, err);
    }
  }

  tick() {
    if (this.phase === 'ended') {
      if (Date.now() - this.endedAt > 12000) this.gameServer.closeMatch(this.id);
      return;
    }
    const dt = SERVER.TICK_MS / 1000;
    this.clock += dt;
    this.tickN++;

    for (const p of this.players.values()) {
      if (!p.alive) continue;
      if (p.kind === 'bot' || p.botControlled) { /* géré par updateBots */ }
      else if (p.connected) this.updatePlayer(p, dt);
      else if (this.clock - p.disconnectAt > SERVER.DISCONNECT_GRACE_S) {
        p.botControlled = true;
      }
      p.survivedS += dt;
    }
    updateBots(this, dt);
    this.updateProjectiles(dt);
    this.updateHazards(dt);
    this.updateRegen(dt);
    this.updateZone(dt);
    this.updateSabotage();
    this.checkWinConditions();
    this.snapAccum += dt;
    if (this.snapAccum >= 1 / SERVER.SNAPSHOT_HZ) {
      this.snapAccum = 0;
      this.sendSnapshots();
    }
  }

  moveEntity(p, mx, my, speed, dt) {
    if (mx || my) {
      p.dir = DIR_FROM_VEC(mx, my);
      p.moving = true;
    } else p.moving = false;
    const px = p.x, py = p.y;
    const step = speed * dt;
    // axe X puis axe Y (glissement le long des murs)
    if (mx) {
      const nx = p.x + mx * step;
      if (!this.map.collides(nx, p.y, SERVER.PLAYER_RADIUS)) p.x = nx;
    }
    if (my) {
      const ny = p.y + my * step;
      if (!this.map.collides(p.x, ny, SERVER.PLAYER_RADIUS)) p.y = ny;
    }
    p.x = clamp(p.x, 0.4, this.map.w - 0.4);
    p.y = clamp(p.y, 0.4, this.map.h - 0.4);
    // vitesse réelle (pour l'anticipation des balles : aim assist + bots)
    p.vx = (p.x - px) / dt; p.vy = (p.y - py) / dt;
  }

  speedOf(p) {
    let s = p.stats.speed;
    if (this.clock < p.dashUntil) s *= 2.5;
    if (this.clock < p.stimUntil) s *= 1.2;
    if (this.clock < p.boostUntil) s *= SERVER.KILL_BOOST_MULT; // adrénaline au kill
    return s;
  }

  updatePlayer(p, dt) {
    this.moveEntity(p, p.input.mx, p.input.my, this.speedOf(p), dt);
    p.attackCd = Math.max(0, p.attackCd - dt);
    p.specialCd = Math.max(0, p.specialCd - dt);
    if (p.shieldUntil && this.clock > p.shieldUntil) { p.shieldHp = 0; p.shieldUntil = 0; }
    if (p.input.attack) this.tryAttack(p, p.input.aimX, p.input.aimY);
    // interaction : maintenir E près d'une station pour réparer
    const station = this.stationInRange(p);
    if (p.input.interact && station) {
      this.repairTick(p, station, dt);
    } else if (p.repairTarget) {
      p.repairTarget.workers.delete(p.id);
      p.repairTarget = null;
    }
    p.prevInteract = p.input.interact;
  }

  stationInRange(p) {
    let best = null, bestD = 1e9;
    for (const st of this.map.stations) {
      const state = this.stations.get(st.id);
      if (!state || state.done) continue;
      const d = Math.hypot(st.x + 0.5 - p.x, st.y + 0.5 - p.y);
      if (d < SERVER.INTERACT_RANGE && d < bestD) { best = state; bestD = d; }
    }
    return best;
  }

  repairTick(p, state, dt) {
    const def = this.map.stations.find(s => s.id === state.id);
    if (!def) return;
    if (p.repairTarget !== state) {
      p.repairTarget = state;
      state.workers.add(p.id);
    }
    const rate = (p.stats.repair_mult || 1) * (this.clock < p.stimUntil ? 1.5 : 1);
    const dp = dt / def.duration * rate;
    state.progress = Math.min(1, state.progress + dp);
    p.taskContrib[state.id] = (p.taskContrib[state.id] || 0) + dp;
    if (state.progress >= 1 && !state.done) {
      state.done = true;
      this.bunkerProgress = Math.min(100, this.bunkerProgress + def.weight);
      for (const wId of state.workers) {
        const w = this.players.get(wId);
        if (!w) continue;
        w.tasksDone += 1;
        w.armor = Math.min(this.cfg.armorMax, w.armor + this.cfg.taskArmorBonus);
        w.coinsPending += this.cfg.taskCoins;
        w.xpPending += this.cfg.xpTask;
      }
      this.pushEvent({ type: 'station_done', id: state.id, name: def.name || state.id, progress: this.bunkerProgress, by: [...state.workers] });
      state.workers.clear();
      for (const q of this.players.values()) if (q.repairTarget === state) q.repairTarget = null;
      // Bunker entièrement réparé → TOUS les survivants gagnent
      if (this.bunkerProgress >= 100) {
        const alive = [...this.players.values()].filter(q => q.alive);
        this.endMatch('repair', alive);
      }
    }
  }

  /**
   * Aim assist AUTORITAIRE : cherche la meilleure cible dans un cône autour de
   * la visée et corrige légèrement l'angle vers sa position ANTICIPÉE
   * (position + vélocité × temps de vol). C'est ce qui rend le combat
   * accessible façon Brawl Stars sans supprimer l'esquive.
   */
  assistAim(p, dx, dy) {
    let best = null, bestErr = Infinity;
    const aimAng = Math.atan2(dy, dx);
    const speed = SERVER.PROJECTILE_SPEED;
    for (const q of this.players.values()) {
      if (q === p || !q.alive) continue;
      if (this.clock < q.cloakUntil) continue;
      if (this.clock < q.spawnProtectUntil) continue;
      const ex = q.x - p.x, ey = q.y - p.y;
      const d = Math.hypot(ex, ey);
      if (d > p.stats.attack_range * 1.2 || d < 0.4) continue;
      const ang = Math.atan2(ey, ex);
      let err = ang - aimAng;
      while (err > Math.PI) err -= 2 * Math.PI;
      while (err < -Math.PI) err += 2 * Math.PI;
      if (Math.abs(err) > SERVER.ASSIST_CONE) continue;
      if (!los(this.map, p.x, p.y, q.x, q.y)) continue;
      // anticipation : position future de la cible pendant le vol de la balle
      const lead = Math.min(SERVER.ASSIST_LEAD * d / speed, SERVER.ASSIST_LEAD_MAX);
      const px = q.x + clamp(q.vx * lead, -SERVER.ASSIST_LEAD_MAX, SERVER.ASSIST_LEAD_MAX);
      const py = q.y + clamp(q.vy * lead, -SERVER.ASSIST_LEAD_MAX, SERVER.ASSIST_LEAD_MAX);
      const pAng = Math.atan2(py - p.y, px - p.x);
      let pErr = pAng - aimAng;
      while (pErr > Math.PI) pErr -= 2 * Math.PI;
      while (pErr < -Math.PI) pErr += 2 * Math.PI;
      const score = Math.abs(pErr) + d * 0.02; // précision d'abord, proximité ensuite
      if (score < bestErr) { bestErr = score; best = pErr; }
    }
    if (best === null) return { dx, dy };
    const corr = clamp(best, -SERVER.ASSIST_CORRECT, SERVER.ASSIST_CORRECT);
    const ang2 = aimAng + corr;
    return { dx: Math.cos(ang2), dy: Math.sin(ang2) };
  }

  tryAttack(p, aimX, aimY) {
    if (p.attackCd > 0) return;
    const st = p.stats;
    p.attackCd = st.attack_cooldown;
    p.spawnProtectUntil = 0; // tirer casse la protection de spawn
    const ax = aimX || (p.input.mx || 0), ay = aimY || (p.input.my || 0.0001);
    const len = Math.hypot(ax, ay) || 1;
    const aim = st.attack_type === 'melee' ? { dx: ax / len, dy: ay / len } : this.assistAim(p, ax / len, ay / len);
    const dx = aim.dx, dy = aim.dy;
    p.dir = DIR_FROM_VEC(dx, dy);
    if (st.attack_type === 'melee') {
      let hitSomething = false;
      for (const q of this.players.values()) {
        if (q === p || !q.alive) continue;
        if (this.clock < q.cloakUntil) continue;
        if (this.clock < q.spawnProtectUntil) continue;
        const d = Math.hypot(q.x - p.x, q.y - p.y);
        if (d > st.attack_range + 0.35) continue;
        const dot = ((q.x - p.x) * dx + (q.y - p.y) * dy) / (d || 1);
        if (dot < 0.2) continue;
        if (!los(this.map, p.x, p.y, q.x, q.y)) continue;
        this.applyDamage(q, st.damage, p);
        hitSomething = true;
      }
      this.pushEvent({ type: 'attack', id: p.id, kind: 'melee', x: p.x, y: p.y, dx, dy });
    } else {
      const w = WEAPONS[p.fighter] || { spread: 0.05, falloff: 0.25 };
      const pierce = p.overchargeUntil && this.clock < p.overchargeUntil;
      const dmg = st.damage * (pierce ? 2 : 1);
      const speed = SERVER.PROJECTILE_SPEED;
      // dispersion du canon : chaque balle part avec un léger angle aléatoire
      const ang = Math.atan2(dy, dx) + (Math.random() - 0.5) * 2 * w.spread;
      const dxc = Math.cos(ang), dyc = Math.sin(ang);
      this.projectiles.push({
        id: 'pj' + Math.random().toString(36).slice(2, 8),
        x: p.x + dxc * 0.5, y: p.y + dyc * 0.5,
        ox: p.x, oy: p.y,
        vx: dxc * speed, vy: dyc * speed, owner: p.id, dmg,
        fall: w.falloff, range: st.attack_range,
        ttl: st.attack_range / speed, pierce: !!pierce, hitIds: new Set()
      });
      if (pierce) p.overchargeUntil = 0;
      this.pushEvent({ type: 'attack', id: p.id, kind: 'ranged', x: p.x, y: p.y, dx: dxc, dy: dyc });
    }
  }

  useSpecial(p) {
    if (p.specialCd > 0 || !p.alive) return;
    const sp = p.stats.special;
    if (!sp) return;
    p.specialCd = p.stats.special_cd;
    switch (sp) {
      case 'dash': p.dashUntil = this.clock + 1.2; break;
      case 'shield': p.shieldHp = 25; p.shieldUntil = this.clock + 5; break;
      case 'overcharge': p.overchargeUntil = this.clock + 4; break;
      case 'medkit': p.hp = Math.min(p.maxHp, p.hp + 30); this.pushEvent({ type: 'heal', id: p.id }); break;
      case 'cloak': p.cloakUntil = this.clock + 3; break;
    }
    this.pushEvent({ type: 'special', id: p.id, sp });
  }

  updateProjectiles(dt) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pj = this.projectiles[i];
      pj.ttl -= dt;
      const steps = 2; // sous-pas pour ne pas traverser les murs
      let dead = pj.ttl <= 0;
      for (let s = 0; s < steps && !dead; s++) {
        pj.x += (pj.vx * dt) / steps;
        pj.y += (pj.vy * dt) / steps;
        if (this.map.collides(pj.x, pj.y, 0.05)) {
          this.pushEvent({ type: 'wallhit', x: pj.x, y: pj.y });
          dead = true; break;
        }
        for (const q of this.players.values()) {
          if (q.id === pj.owner || !q.alive) continue;
          if (this.clock < q.cloakUntil) continue;
          if (this.clock < q.spawnProtectUntil) continue;
          if (pj.hitIds.has(q.id)) continue;
          if (Math.hypot(q.x - pj.x, q.y - pj.y) < SERVER.HIT_RADIUS) {
            // perte de dégâts avec la distance parcourue
            const trav = Math.hypot(pj.x - pj.ox, pj.y - pj.oy);
            const k = 1 - (pj.fall || 0) * Math.min(1, trav / (pj.range || 1));
            const dealt = pj.dmg * k;
            this.applyDamage(q, dealt, this.players.get(pj.owner));
            this.pushEvent({ type: 'hit', x: q.x, y: q.y,
              ax: pj.ox, ay: pj.oy, victim: q.id,
              attacker: pj.owner, dmg: Math.round(dealt) });
            pj.hitIds.add(q.id);
            if (!pj.pierce) { dead = true; break; }
          }
        }
      }
      if (dead) this.projectiles.splice(i, 1);
    }
  }

  applyDamage(victim, dmg, attacker) {
    if (!victim.alive) return;
    if (this.clock < victim.spawnProtectUntil) return; // protection de spawn
    let d = dmg;
    if (victim.shieldHp > 0) {
      const absorbed = Math.min(victim.shieldHp, d);
      victim.shieldHp -= absorbed;
      d -= absorbed;
      if (victim.shieldHp <= 0) victim.shieldUntil = 0;
    }
    // l'armure encaisse d'abord (pool de dégâts)
    if (d > 0 && victim.armor > 0) {
      const a = Math.min(victim.armor, d * 0.6);
      victim.armor -= a;
      d -= a;
    }
    if (d <= 0) { if (attacker) attacker.damage += Math.round(dmg); return; }
    victim.hp -= d;
    victim.lastHitAt = this.clock; // les bots ripostent vers l'agresseur
    victim.lastDamagedAt = this.clock; // coupe la régénération hors combat
    if (attacker) {
      attacker.damage += Math.round(Math.min(dmg, 50));
      victim.lastHitBy = attacker.id;
    }
    if (victim.hp <= 0) this.killPlayer(victim, attacker);
  }

  /** Régénération hors combat (façon Brawl Stars) : après REGEN_DELAY_S sans
   *  dégâts, +REGEN_PCT% des PV max par seconde. Pass sur toutes les entités. */
  updateRegen(dt) {
    const heal = dt * SERVER.REGEN_PCT;
    for (const p of this.players.values()) {
      if (!p.alive || p.hp >= p.maxHp) continue;
      if (this.clock - p.lastDamagedAt < SERVER.REGEN_DELAY_S) continue;
      p.hp = Math.min(p.maxHp, p.hp + p.maxHp * heal);
    }
  }

  killPlayer(victim, attacker) {
    victim.hp = 0;
    victim.alive = false;
    victim.deaths += 1;
    if (victim.repairTarget) { victim.repairTarget.workers.delete(victim.id); victim.repairTarget = null; }
    let killer = null;
    if (attacker && attacker.alive && attacker.id !== victim.id) {
      killer = attacker;
      attacker.kills += 1;
      attacker.armor = Math.min(this.cfg.armorMax, attacker.armor + this.cfg.killArmorBonus);
      attacker.coinsPending += this.cfg.killCoins;
      attacker.xpPending += this.cfg.xpKill;
      // récompense façon Brawl Stars : soin + adrénaline (le tueur reste agressif)
      attacker.hp = Math.min(attacker.maxHp, attacker.hp + SERVER.KILL_HEAL);
      attacker.boostUntil = this.clock + SERVER.KILL_BOOST_S;
      attacker.lastDamagedAt = -99; // ne casse pas sa régén
    }
    this.pushEvent({
      type: 'kill', victim: victim.id, victimName: victim.uname,
      killer: killer ? killer.id : null, killerName: killer ? killer.uname : null,
      x: victim.x, y: victim.y
    });
    this.aliveCount--;
  }

  /* ---------------- zones dangereuses ---------------- */

  updateHazards(dt) {
    // phase d'alarme (≤45 s) : les zones dangereuses chauffent deux fois plus
    const alarm = this.chronoS - this.clock <= 45;
    const dps = SERVER.HAZARD_DPS * (alarm ? 2 : 1);
    // progression de la fermeture (0 → 1) pour le dosage des dégâts hors zone
    const closeP = Math.min(1, this.zone.maxR > 0
      ? (this.zone.maxR - this.zone.r) / Math.max(1, this.zone.maxR - SERVER.ZONE_MIN_R) : 0);
    const zoneDps = SERVER.ZONE_DPS_BASE + (SERVER.ZONE_DPS_MAX - SERVER.ZONE_DPS_BASE) * closeP;
    for (const p of this.players.values()) {
      if (!p.alive) continue;
      if (this.map.isHazard(Math.floor(p.x), Math.floor(p.y))) {
        this.applyDamage(p, dps * dt, null);
      } else if (this.zone.r < this.zone.maxR - 0.01) {
        const dz = Math.hypot(p.x - this.zone.cx, p.y - this.zone.cy);
        if (dz > this.zone.r) this.applyDamage(p, zoneDps * dt, null); // radium
      }
    }
  }

  /** Zone de radium : après ZONE_DELAY_S le rayon sûr rétrécit jusqu'à
   *  ZONE_MIN_R. Annoncée une fois aux clients (overlay + toast). */
  updateZone(dt) {
    if (this.clock < SERVER.ZONE_DELAY_S) return;
    const z = this.zone;
    if (!z.announced) {
      z.announced = true;
      this.pushEvent({ type: 'zone_start', cx: z.cx, cy: z.cy, r: Math.round(z.r * 10) / 10 });
    }
    if (z.r > SERVER.ZONE_MIN_R) {
      z.r = Math.max(SERVER.ZONE_MIN_R, z.r - SERVER.ZONE_SHRINK * dt);
    }
  }

  /** Sabotage façon Among Us : périodiquement une station en cours perd une
   *  grosse part de sa progression (brèche). Événement global + klaxon. */
  updateSabotage() {
    if (this.clock < this.nextSabotageAt) return;
    this.nextSabotageAt = this.clock + SERVER.SABOTAGE_INTERVAL_S + Math.random() * 10;
    const cands = [];
    for (const st of this.stations.values()) {
      if (!st.done && st.progress > 0.03) cands.push(st);
    }
    if (!cands.length) return;
    const st = cands[Math.floor(Math.random() * cands.length)];
    st.progress = Math.max(0, st.progress - SERVER.SABOTAGE_DRAIN);
    const def = this.map.stations.find(s => s.id === st.id);
    this.pushEvent({
      type: 'breach', id: st.id,
      name: (def && def.name) || st.id,
      progress: Math.round(this.bunkerProgress)
    });
  }

  /* ---------------- victoire ---------------- */

  checkWinConditions() {
    if (this.phase === 'ended') return;
    // aliveCount est maintenu incrémentalement (killPlayer / endMatch)
    if (this.players.size > 1 && this.aliveCount === 1) {
      let last = null;
      for (const p of this.players.values()) if (p.alive) { last = p; break; }
      if (last) this.endMatch('killer', [last]);
    } else if (this.aliveCount === 0) {
      this.endMatch('collapse', []);
    } else if (this.clock >= this.chronoS) {
      // chrono écoulé sans réparation complète → le bunker s'effondre
      this.endMatch('collapse', []);
    }
  }

  endMatch(winnerType = 'collapse', winnerPlayers = []) {
    if (this.phase === 'ended') return;
    this.phase = 'ended';
    this.endedAt = Date.now();
    clearInterval(this.interval);
    this.winnerType = winnerType;
    this.winners = winnerPlayers.map(p => p.id);
    const results = this.buildResults();
    this.pushEvent({ type: 'match_over', winnerType, winners: this.winners });
    for (const [, ws] of this.sockets) {
      this.sendTo(ws, { t: 'match_end', winnerType, winners: this.winners, results });
    }
    if (!this.testMode) {
      import('./results.js').then(({ persistResults }) => persistResults(this, results)).catch(err => {
        console.error('[match] persist error:', err);
      });
    }
    if (this.gameServer) this.gameServer.onMatchEnded(this.id);
  }

  buildResults() {
    const players = [...this.players.values()].map(p => {
      const won = this.winners.includes(p.id);
      let trophies = 0;
      if (won) trophies = this.cfg.trophiesWin;
      else if (this.winnerType === 'killer' || this.winnerType === 'repair') trophies = -this.cfg.trophiesLose;
      return {
        id: p.id, userId: p.userId, uname: p.uname, kind: p.kind, fighter: p.fighter,
        kills: p.kills, deaths: p.deaths, tasksDone: p.tasksDone, damage: Math.round(p.damage),
        survivedS: Math.round(p.survivedS), won,
        xp: Math.round(p.xpPending + (won ? this.cfg.xpWin : 0) + this.cfg.xpBase),
        coins: Math.round(p.coinsPending + (won ? this.cfg.winCoins : this.cfg.loseCoins)),
        trophies, taskContrib: p.taskContrib
      };
    });
    return { matchId: this.id, mapId: this.map.id, winnerType: this.winnerType, winners: this.winners, players };
  }

  /* ---------------- vision ----------------
   * La visibilité des entités est calculée à la demande via entityVisibleTo()
   * (pointVisible/los — DDA O(rayon)). Aucun calcul de tuiles visibles par
   * tick : le filtrage par entité suffit et coûte bien moins cher.
   */

  entityVisibleTo(viewer, target) {
    if (!target.alive) return false;
    if (this.clock < target.cloakUntil && target.id !== viewer.id) return false;
    if (target.id === viewer.id) return true;
    return pointVisible(this.map, viewer.x, viewer.y, target.x, target.y, SERVER.VISION_RADIUS);
  }

  /* ---------------- snapshots ----------------
   * Événements GLOBAUX (kill, station_done, emote…) → tout le monde.
   * Événements LOCAUX (attack, hit, wallhit) → seulement les spectateurs qui
   * voient la position : moins de réseau, et pas de fuite de position. */

  sendSnapshots() {
    const events = this.events;
    this.events = [];
    const stations = this.stationsForClient(); // 1× par cycle (pas par viewer)
    let hasLocal = false;
    for (const ev of events) if (ev.vis === 'local') { hasLocal = true; break; }
    for (const [userId, ws] of this.sockets) {
      const viewer = this.players.get('h' + userId);
      if (!viewer) continue;
      // filtre des événements locaux selon le point de vue (globaux toujours envoyés)
      let visEvents = events;
      if (hasLocal) {
        visEvents = [];
        for (const ev of events) {
          if (ev.vis !== 'local') { visEvents.push(ev); continue; }
          if (pointVisible(this.map, viewer.x, viewer.y, ev.x, ev.y, SERVER.VISION_RADIUS + 2)) {
            visEvents.push(ev);
          }
        }
      }
      this.sendTo(ws, this.snapshotFor(viewer, visEvents, stations));
    }
  }

  snapshotFor(viewer, events, stations) {
    const players = [];
    for (const p of this.players.values()) {
      if (p.id === viewer.id) continue;
      if (!this.entityVisibleTo(viewer, p)) continue;
      players.push({
        id: p.id, name: p.uname, fighter: p.fighter, skin: p.skin,
        x: +p.x.toFixed(2), y: +p.y.toFixed(2), dir: p.dir,
        hp: Math.round(p.hp / p.maxHp * 100), cloak: this.clock < p.cloakUntil,
        shield: p.shieldHp > 0, moving: p.moving,
        prot: this.clock < p.spawnProtectUntil
      });
    }
    const projectiles = this.projectiles.map(pj => ({
      id: pj.id, x: +pj.x.toFixed(2), y: +pj.y.toFixed(2),
      vx: +pj.vx.toFixed(1), vy: +pj.vy.toFixed(1), owner: pj.owner
    }));
    return {
      t: 'snap',
      clock: Math.round(this.clock * 10) / 10,
      remain: Math.max(0, Math.round(this.chronoS - this.clock)),
      phase: this.phase,
      progress: Math.round(this.bunkerProgress),
      alive: this.aliveCount,
      zone: this.zone.r < this.zone.maxR - 0.01
        ? { cx: Math.round(this.zone.cx * 10) / 10, cy: Math.round(this.zone.cy * 10) / 10, r: Math.round(this.zone.r * 10) / 10 }
        : null,
      me: {
        id: viewer.id, x: +viewer.x.toFixed(2), y: +viewer.y.toFixed(2),
        dir: viewer.dir, hp: Math.max(0, Math.round(viewer.hp)), maxHp: viewer.maxHp,
        armor: Math.round(viewer.armor), alive: viewer.alive,
        attackCd: +viewer.attackCd.toFixed(2), specialCd: +viewer.specialCd.toFixed(2),
        cloak: this.clock < viewer.cloakUntil, shield: viewer.shieldHp > 0,
        prot: this.clock < viewer.spawnProtectUntil,
        repairing: !!viewer.repairTarget
      },
      players, projectiles, stations: stations || this.stationsForClient(), events
    };
  }

  stationsForClient() {
    const out = [];
    for (const st of this.stations.values()) {
      out.push({ id: st.id, progress: +st.progress.toFixed(2), done: st.done, workers: st.workers.size });
    }
    return out;
  }
}
