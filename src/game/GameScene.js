// src/game/GameScene.js — Scène de match côté client : réception des snapshots
// (FILTRÉS PAR VISION côté serveur — buissons façon BrawlStars), prédiction
// locale du déplacement, interpolation des autres joueurs, extrapolation des
// balles, joysticks BrawlStars, visée intuitive, spectateur avec changement de
// joueur observé, MODES (survie / DM / TDM : scores + réapparition), emotes
// et tags au sol.
import { moveCircle, losClear, setCollisionMap, setCrates, rayWall } from './physics.js';
import { sfx } from '../audio.js';

const TAU = Math.PI * 2;
const clamp01 = v => Math.max(0.25, Math.min(1, v));
const AIM_SNAP = 0.26;   // cône d'assistance unifié (affiché = tiré)

// Bits de flags du snapshot (miroir de Match.FL)
const FL_BUSH = 1, FL_READY = 4, FL_POISON = 16, FL_LEAP = 32, FL_DASH = 64,
      FL_BURN = 128, FL_SLOW = 256, FL_STUN = 512;

export class GameScene {
  constructor(app, renderer, fx, hud, controls, net, settings = {}) {
    this.app = app;
    this.rend = renderer;
    this.fx = fx;
    this.hud = hud;
    this.controls = controls;
    this.net = net;
    this.settings = settings;
    this.active = false;
    this.dead = false;
    this.spectateId = null;
    this.inputTimer = null;
    this.aimShowT = 0;
    this.onContinue = null;
    this.leapAnims = new Map();     // id → {x0,y0,x1,y1,t,d}
    this._firePulse = null;
    this._superPulse = null;
    this._autoAd = 0.55;
    this._mx = 0; this._my = 0;

    net.onMsg('st', (m) => this.onSnapshot(m));
    net.onMsg('end', (m) => this.onEnd(m));

    // Spectateur : clic/tap sur un joueur du canvas → l'observer
    controls.onCanvasTap = (sx, sy) => this.spectateClick(sx, sy);
  }

  vibrate(pattern) {
    if (this.settings.vibrate !== false && navigator.vibrate) {
      try { navigator.vibrate(pattern); } catch {}
    }
  }

  start(msg) {
    this.cfg = msg.cfg;
    this.roster = msg.roster;
    this.youId = msg.you.id;
    this.modeInfo = msg.mode || { key: 'solo', label: 'SURVIE SOLO', teamSize: 1,
      respawn: false, killTarget: 0, timeS: 210 };
    this.nameOf = new Map(msg.roster.map(r => [r.id, r.uname]));
    this.colorOf = new Map(msg.roster.map(r => [r.id, msg.colors[r.color % msg.colors.length]]));
    this.teamOf = new Map(msg.roster.map(r => [r.id, r.team || 0]));
    this.myTeam = msg.you.team || 0;
    this.fightersById = new Map((msg.fighters || []).map(f => [f.id, f]));
    this.fighterOfId = new Map(msg.roster.map(r => [r.id, r.fighter || 'ranger']));
    this.myF = this.fightersById.get(msg.you.fighter) || this.fightersById.get('ranger') ||
      { attack: { kind: 'single', spread: 0.05, range: 620, speed: 860, radius: 0 },
        super: { kind: 'barrage', spread: 0.18, range: 640, radius: 0 }, speed: 220 };

    this.crates = msg.map.crates.map(c => ({ id: c.id, x: c.x, y: c.y, hp: 1200 }));
    setCollisionMap(msg.map, this.crates, 26);
    this.map = msg.map;

    this.rend.buildMap(msg.map, msg.cfg);
    this.rend.setRoster(msg.roster, msg.colors, this.youId, this.fightersById);
    this.rend.resize(this.app.renderer.screen.width, this.app.renderer.screen.height);
    this.fx.reset();

    const [sx, sy] = msg.map.spawns[msg.you.spawn] || [1200, 1200];
    this.self = {
      x: sx, y: sy, px: sx, py: sy, ang: 0,
      hp: this.myF.hp, mhp: this.myF.hp, ammo: this.myF.ammo, ammoT: 0, chg: 0, cubes: 0,
      kills: 0
    };
    this.serverSelf = { x: sx, y: sy };

    this.snaps = [];
    this.meta = new Map();          // id → {x,y,vx,vy,...} dernière connue
    this.lastAimTarget = null;
    this.dead = false;
    this.spectateId = null;
    this.active = true;
    this.matchT = 0;
    this.endShown = false;
    this.leapAnims.clear();
    this._firePulse = null;
    this._superPulse = null;
    this._specBannerDone = false;

    this.hud.hideEnd();
    this.hud.spectate(null);
    this.hud.setMode(this.modeInfo);
    this.hud.show();
    this.hud.setControlsMode(this.controls.mode);
    const touch = this.controls.isTouch;
    this.hud.setMobile(touch);
    if (!touch) {
      this.hud.setHint(this.controls.mode === 'mouse'
        ? 'ZQSD déplacer · souris viser · clic maintenu tirer · clic droit / E = SUPER · 1-4 = EMOTE · T = TAG'
        : 'ZQSD déplacer · glisse sur TIR (ou clic droit) pour viser · Espace = tir auto · E = SUPER · T = TAG');
    } else this.hud.setHint('');
    this.hud.setFighter(this.myF);
    this.hud.banner(this.modeInfo.label, this.myF.name + ' — ' + (this.myF.role || ''), 2200);

    clearInterval(this.inputTimer);
    this.inputTimer = setInterval(() => this.sendInput(), 50);
    this.sendInput();
  }

  stop() {
    this.active = false;
    this.controls.spectating = false;
    clearInterval(this.inputTimer);
    this.rend.destroyMap();
    this.hud.hide();
  }

  // ---------- Snapshots ----------
  onSnapshot(s) {
    if (!this.active) return;
    s.recv = performance.now();
    const prev = this.snaps[this.snaps.length - 1];
    this.matchT = s.tk / 30;
    this.snaps.push(s);
    if (this.snaps.length > 3) this.snaps.shift();

    // Vélocités estimées (pour visée + extrapolation)
    if (prev) {
      const dt = Math.max(1, (s.tk - prev.tk) / 30);
      for (const row of s.p) {
        const pr = prev.p.find(r => r[0] === row[0]);
        if (pr) {
          const vx = (row[1] - pr[1]) / dt, vy = (row[2] - pr[2]) / dt;
          const m = this.meta.get(row[0]) || {};
          m.vx = vx; m.vy = vy;
          this.meta.set(row[0], m);
        }
      }
    }
    for (const row of s.p) {
      const m = this.meta.get(row[0]) || {};
      m.x = row[1]; m.y = row[2]; m.ang = row[3]; m.hp = row[4]; m.mhp = row[5];
      m.flags = row[6]; m.cubes = row[7]; m.chg = row[8] / 100;
      m.ammo = row[9]; m.cd = row[10] / 100; m.ammoT = row[11] / 100;
      m.kills = row[12] || 0; m.team = row[13] || 0;
      this.meta.set(row[0], m);
    }

    // Événements → effets
    this.processEvents(s.ev);

    // État monde
    for (const [id, hp] of s.cr) {
      const c = this.crates.find(x => x.id === id);
      if (c) c.hp = hp;
    }
    setCrates(this.crates.filter(c => c.hp > 0));
    this.rend.syncCrates(s.cr);
    this.rend.syncCubes(s.cb);
    this.rend.updateZone(s.z);

    const me = s.p.find(r => r[0] === this.youId);
    if (me) {
      this.serverSelf = { x: me[1], y: me[2] };
      this.self.kills = me[12] || 0;
    }

    // HUD — le serveur filtre les unités cachées : le compte VIVANTS vient du header
    this.hud.setAlive(s.al !== undefined ? s.al : s.p.length);
    if (s.ta !== undefined) this.hud.setTeamsAlive(s.ta);
    if (s.sc) this.hud.setScore(s.sc, this.modeInfo.key);
    // Réapparition (DM / TDM)
    if (s.rs !== undefined) this.hud.respawn(s.rs);
    else this.hud.respawn(null);
    if (this.matchT < (this.cfg.zoneStartS || 0) && this.modeInfo.killTarget === 0) {
      const left = Math.ceil(this.cfg.zoneStartS - this.matchT);
      this.hud.setZone(String(left) + 's', left <= 10);
    } else if (this.modeInfo.killTarget === 0) {
      this.hud.setZone('FERMETURE', true);
    }
  }

  processEvents(evs) {
    for (const e of evs) {
      switch (e.e) {
        case 'shot': {
          const mine = e.id === this.youId;
          if (mine || Math.hypot(e.x - this.self.px, e.y - this.self.py) < 1100) {
            this.fx.onShot(e.x, e.y, e.a, mine);
            if (mine) sfx.play('shoot');
          }
          break;
        }
        case 'melee': {
          const mine = e.id === this.youId;
          if (mine || Math.hypot(e.x - this.self.px, e.y - this.self.py) < 1100) {
            this.fx.onMelee(e.x, e.y, e.a, e.r, mine);
            if (mine) sfx.play('shoot');
          }
          break;
        }
        case 'leap': {
          this.leapAnims.set(e.id, { x0: e.x0, y0: e.y0, x1: e.x1, y1: e.y1, t: 0, d: Math.max(0.1, e.d) });
          this.fx.ring(e.x0, e.y0, 70, 0xff9d2e, 0.3);
          if (e.id === this.youId) sfx.play('super');
          break;
        }
        case 'hit': {
          const mineVictim = e.v === this.youId;
          this.rend.flashUnit(e.v);
          // agrégation des plombs par victime (1 seul chiffre lisible)
          const k = e.v;
          const agg = (this._dmgAgg ||= new Map());
          const cur = agg.get(k) || { x: e.x, y: e.y, d: 0, p: false, burn: false };
          cur.d += e.d; cur.x = e.x; cur.y = e.y;
          if (e.p === 1) cur.p = true;
          if (e.p === 2) cur.burn = true;
          agg.set(k, cur);
          if (mineVictim) { sfx.play('hurt'); this.vibrate(35); }
          break;
        }
        case 'kill': {
          const vName = this.nameOf.get(e.v) || '?';
          const kName = this.nameOf.get(e.k) || null;
          const isMe = e.v === this.youId;
          const isMyKill = e.k === this.youId;
          this.hud.killFeed(kName, vName, isMyKill);
          const color = this.colorOf.get(e.v) || 0xffffff;
          if (!isMe) this.fx.onKill(e.x, e.y, color);
          if (isMe) {
            this.dead = true;
            this.controls.spectating = true;      // clic canvas = changer de joueur observé
            this.fx.onDeath(e.x, e.y, this.colorOf.get(this.youId) || 0xffffff);
            sfx.play('hurt');
            if (this.modeInfo.respawn) {
              this.hud.banner('ÉLIMINÉ', 'Réapparition…', 1600);
            } else {
              const rank = this.teamRankOf(this.youId);
              this.hud.banner('ÉLIMINÉ', `Rang #${rank} — ◀ ▶ pour changer de joueur`, 2600);
              // spectateur : suit le tueur sinon le premier vivant
              this.spectateId = e.k && e.k !== this.youId ? e.k : this.firstAliveId();
              this.sendSpec();
            }
          } else if (isMyKill) {
            this.hud.banner('ÉLIMINATION !', vName, 1300);
            this.fx.shake(6);
            this.vibrate([30, 40, 30]);
          }
          break;
        }
        case 'respawn': {
          if (e.id === this.youId) {
            this.dead = false;
            this.controls.spectating = false;
            this.hud.respawn(null);
            this.hud.banner('DE RETOUR AU COMBAT !', '', 1200);
            sfx.play('win');
          }
          break;
        }
        case 'cube': {
          this.fx.onCube(e.x, e.y);
          if (e.p === this.youId) this.hud.banner('+1 CUBE', 'PV et dégâts augmentés', 900);
          break;
        }
        case 'crate': this.fx.onCrate(e.x, e.y); break;
        case 'super': {
          if (e.id === this.youId) sfx.play('super');
          if (e.k === 'charge' || e.k === 'leap') this.fx.ring(e.x, e.y, 90, 0xc46bff, 0.35);
          break;
        }
        case 'boom': {
          const d = Math.hypot(e.x - this.self.px, e.y - this.self.py);
          this.fx.onBoom(e.x, e.y, e.r);
          if (d < 700) this.fx.shake(Math.max(4, 16 - d / 60));
          break;
        }
        case 'wall': {
          if (Math.hypot(e.x - this.self.px, e.y - this.self.py) < 800) {
            this.fx.burst(e.x, e.y, 3, 0x9aa3b2, 130, 5, 0.22);
          }
          break;
        }
        case 'emote': this.rend.showEmote(e.p, e.i); break;
        case 'tag': {
          const r = (this.roster || []).find(x => x.id === e.p);
          if (r) this.rend.addTag(e.x, e.y, r.tag, e.p);
          break;
        }
        case 'end': break;
      }
    }
    // dégâts agrégés → chiffres flottants
    if (this._dmgAgg && this._dmgAgg.size) {
      for (const [v, { x, y, d, p, burn }] of this._dmgAgg) {
        const mineVictim = v === this.youId;
        this.fx.dmg(x, y, d, burn ? 0xff9d5e : p ? 0x8bff6a : mineVictim ? 0xff6a6a : 0xffd23e, d >= 900);
        this.fx.onHit(x, y, mineVictim);
      }
      this._dmgAgg.clear();
    }
  }

  /** Rang de MON équipe (duo/trio : rang partagé). */
  teamRankOf(id) {
    const s = this.snaps[this.snaps.length - 1];
    if (!s) return 1;
    const myTeam = this.teamOf.get(id);
    const teams = new Set();
    for (const row of s.p) teams.add(this.teamOf.get(row[0]));
    if (!s.ta || !this.modeInfo.respawn) return (s.ta !== undefined ? s.ta : s.p.length) || 1;
    return s.ta + 1;
  }

  aliveCount() {
    const s = this.snaps[this.snaps.length - 1];
    return s ? (s.al !== undefined ? s.al : s.p.length) : 10;
  }

  firstAliveId() {
    const s = this.snaps[this.snaps.length - 1];
    if (!s) return null;
    const row = s.p.find(r => r[0] !== this.youId);
    return row ? row[0] : null;
  }

  // ---------- Spectateur : changer de joueur observé ----------
  spectateList() {
    const s = this.snaps[this.snaps.length - 1];
    if (!s) return [];
    return s.p.filter(r => r[0] !== this.youId && this.teamOf.get(r[0]) !== this.myTeam).map(r => r[0]);
  }

  /** dir = -1 (◀ précédent) ou +1 (▶ suivant) — boucle parmi les vivants. */
  spectateCycle(dir) {
    if (!this.dead || !this.active) return;
    const list = this.spectateList();
    if (!list.length) return;
    let i = list.indexOf(this.spectateId);
    i = i === -1 ? 0 : (i + dir + list.length) % list.length;
    this.spectateId = list[i];
    this.hud.spectate(this.nameOf.get(this.spectateId) || '?');
    this.sendSpec();
  }

  /** Clic/tap canvas (mode spectateur) : observe l'unité vivante la plus proche. */
  spectateClick(sx, sy) {
    if (!this.dead || !this.active) return;
    const s = this.snaps[this.snaps.length - 1];
    if (!s) return;
    const w = this.rend.screenToWorld(sx, sy);
    let best = null, bd = 120;
    for (const row of s.p) {
      if (row[0] === this.youId) continue;
      const d = Math.hypot(row[1] - w.x, row[2] - w.y);
      if (d < bd) { bd = d; best = row[0]; }
    }
    if (best) {
      this.spectateId = best;
      this.hud.spectate(this.nameOf.get(best) || '?');
      this._specBannerDone = true;
      this.sendSpec();
    }
  }

  /** Informe le serveur du joueur observé (sa vision sert au snapshot). */
  sendSpec() {
    if (this.spectateId) this.net.send({ t: 'spec', id: this.spectateId });
  }

  // ---------- Emotes & tags ----------
  sendEmote(i) {
    if (!this.active) return;
    this.net.send({ t: 'emote', i });
  }
  sendTag() {
    if (!this.active || this.dead) return;
    this.net.send({ t: 'tag' });
  }

  onEnd(m) {
    if (!this.active || this.endShown) return;
    this.endShown = true;
    clearInterval(this.inputTimer);
    this.dead = true;
    this.controls.spectating = false;
    const win = m.you && m.you.rank === 1;
    sfx.play(win ? 'win' : 'lose');
    this.hud.spectate(null);
    this.endUnlocked = (m.you && m.you.unlocked) || null;
    setTimeout(() => this.hud.showEnd(m.results, m.you.id, m.you.gains, m.you.trophies), win ? 600 : 400);
  }

  // ---------- Boucle ----------
  tick(dt) {
    if (!this.active) return;
    const c = this.controls.update(
      { x: this.self.px, y: this.self.py },
      (x, y) => this.rend.screenToWorld(x, y)
    );
    this._mx = c.move.x; this._my = c.move.y;
    const s = this.snaps[this.snaps.length - 1];
    if (!s) return;

    // ---- Progression des animations de saut ----
    for (const [id, a] of this.leapAnims) {
      a.t += dt;
      if (a.t >= a.d) this.leapAnims.delete(id);
    }

    // ---- Pulses de tir / super (BrawlStars : tap ou relâchement de drag) ----
    this.consumePulses(c);

    // ---- Visée + assistance ----
    let aim = this.self.ang;
    this.lastAimTarget = null;
    let aimingSuper = false;
    if (this.dead) {
      // spectateur : pas de visée
    } else if (c.mode === 'mouse') {
      aim = c.aimAng;
      const t = this.coneAssist(aim, AIM_SNAP);
      if (t) { aim = t.aim; this.lastAimTarget = t; }
    } else if (this._firePulse) {
      aim = this._firePulse.ang;
    } else if (c.autoFire) {
      const t = this.autoTarget();
      aim = t ? t.aim : this.self.ang;
      if (t) this.lastAimTarget = t;
    } else if (c.aiming === 'super') {
      aim = c.aimAng; aimingSuper = true;
    } else if (c.aiming === 'attack') {
      aim = c.aimAng;
      const t = this.coneAssist(aim, AIM_SNAP);
      if (t) { aim = t.aim; this.lastAimTarget = t; }
    } else if (c.move.x || c.move.y) {
      aim = Math.atan2(c.move.y, c.move.x);   // par défaut : face à la direction
    }
    this.self.ang = aim;

    // ---- Prédiction locale du déplacement ----
    const meRow = s.p.find(r => r[0] === this.youId);
    const selfLeaping = this.leapAnims.has(this.youId);
    const selfDashing = meRow && (meRow[6] & FL_DASH);
    const selfStunned = meRow && (meRow[6] & FL_STUN);
    if (!this.dead && !selfLeaping && !selfDashing && !selfStunned) {
      const sp = (this.myF.speed || this.cfg.speed || 220) * dt;
      const [nx, ny] = moveCircle(this.self.x, this.self.y, c.move.x * sp, c.move.y * sp, 24);
      this.self.x = nx; this.self.y = ny;
      // correction douce vers la position serveur
      const dx = this.serverSelf.x - this.self.x, dy = this.serverSelf.y - this.self.y;
      const err = Math.hypot(dx, dy);
      if (err > 120) { this.self.x = this.serverSelf.x; this.self.y = this.serverSelf.y; }
      else if (err > 1) {
        const k = Math.min(1, dt * 3);
        this.self.x += dx * k; this.self.y += dy * k;
      }
      this.self.px = this.self.x; this.self.py = this.self.y;
    } else if (meRow) {
      // étourdi / saut / dash : suit la position serveur
      if (selfStunned && !selfLeaping) {
        this.self.x = meRow[1]; this.self.y = meRow[2];
        this.self.px = this.self.x; this.self.py = this.self.y;
      }
    }

    // ---- Rendu des unités (interpolation des autres + saut) ----
    const states = this.buildStates(s, dt);
    this.rend.updateUnits(states, dt);

    // ---- Balles (extrapolation exacte à vitesse constante) ----
    const now = performance.now();
    const bl = s.b.map(([id, x, y, ang, kind, spd]) => {
      const speed = spd || this.bulletSpeedFallback();
      const tAhead = Math.min(0.25, (now - s.recv) / 1000);
      return { id, x: x + Math.cos(ang) * speed * tAhead, y: y + Math.sin(ang) * speed * tAhead, ang, kind };
    });
    this.rend.updateBullets(bl, dt);

    // ---- Indicateur de visée ----
    this.aimShowT = Math.max(0, this.aimShowT - dt);
    this.updateAimIndicator(c, aim, aimingSuper);

    // ---- Caméra ----
    let cam = { x: this.self.px, y: this.self.py };
    if (this.dead) {
      const m = this.meta.get(this.spectateId);
      if (m) cam = { x: m.x, y: m.y };
      const nm = this.nameOf.get(this.spectateId);
      this.hud.spectate(nm);
    }
    this.rend.update(dt, cam);
    this.fx.update(dt);

    // ---- HUD ----
    if (meRow) {
      this.self.hp = meRow[4]; this.self.mhp = meRow[5];
      this.self.ammo = meRow[9]; this.self.ammoT = meRow[11] / 100;
      this.self.chg = meRow[8] / 100; this.self.cubes = meRow[7];
    }
    this.hud.setSelf(this.self.hp, this.self.mhp, this.self.ammo, this.self.ammoT,
      this.myF.reload || 1.5, this.self.cubes, this.self.chg, this.myF.ammo || 3);
    this.hud.setKills(this.self.kills);
    this.hud.joystick(c.moveJoyState());
    this.hud.aimKnob('attack', c.btnJoyState('attack'));
    this.hud.aimKnob('super', c.btnJoyState('super'));

    if (this.dead && !this.endShown && !this._specBannerDone && !this.modeInfo.respawn) {
      this._specBannerDone = true;
      this.hud.spectate(this.nameOf.get(this.spectateId));
    }
  }

  /** Consomme les pulses TIR / SUPER des joysticks façon BrawlStars. */
  consumePulses(c) {
    for (const p of c.takePulses()) {
      if (this.dead) break;
      const A = this.myF.attack, S = this.myF.super;
      if (p.kind === 'attack') {
        let ang = p.ang, ad = p.dist;
        if (ang === null) {
          const t = this.autoTarget();
          if (t) {
            ang = t.aim;
            this.lastAimTarget = t;
            ad = A.kind === 'lob' ? clamp01(Math.hypot(t.x - this.self.px, t.y - this.self.py) / A.range) : ad;
          } else ang = this.self.ang;
        } else {
          const t = this.coneAssist(ang, AIM_SNAP);
          if (t) { ang = t.aim; this.lastAimTarget = t; }
        }
        this._firePulse = { left: 3, ang, ad: clamp01(ad ?? 0.55) };
        this.aimShowT = 0.3;
      } else {
        if (this.self.chg < 1) continue;
        let ang = p.ang, ad = p.dist;
        if (ang === null) {
          const t = this.autoTarget();
          if (t) {
            ang = t.aim;
            const rr = S.range || S.dist || 400;
            ad = (S.kind === 'lob' || S.kind === 'leap')
              ? clamp01(Math.hypot(t.x - this.self.px, t.y - this.self.py) / rr) : ad;
          } else ang = this.self.ang;
        } else {
          const t = this.coneAssist(ang, AIM_SNAP);
          if (t) ang = t.aim;
        }
        this._superPulse = { ang, ad: clamp01(ad ?? 0.55) };
        this.aimShowT = 0.3;
      }
    }
  }

  /** Forme de l'indicateur selon le fighter + l'état (attaque ou super). */
  aimOpts(superMode, dist) {
    const F = this.myF;
    const W = superMode ? F.super : F.attack;
    const kind = W.kind || 'single';
    switch (kind) {
      case 'lob':
        return { shape: 'circle', spread: 0, range: W.range, dist, radius: W.radius || 95 };
      case 'melee':
        return { shape: 'arc', spread: (W.arc || 1.3) / 2, range: W.radius || 155, dist: 1 };
      case 'shotgun':
      case 'darts':
        return { shape: 'cone', spread: (W.spread || 0.2) * 1.35, range: W.range, dist };
      case 'rail':
        return { shape: 'line', spread: 0.015, range: W.range, dist: 1 };
      default:
        return { shape: 'line', spread: Math.max(0.02, (W.spread || 0.05) * 1.6), range: W.range, dist };
    }
  }

  updateAimIndicator(c, aim, aimingSuper) {
    const show = !this.dead && (
      c.aiming || c.autoFire || (c.mode === 'mouse') || this.aimShowT > 0);
    if (!show) { this.rend.setAim(false); return; }
    const superMode = aimingSuper || (c.aiming === 'super');
    const opts = this.aimOpts(superMode,
      c.aiming ? c.aimDist : (this.lastAimTarget && this.myF.attack.kind === 'lob'
        ? clamp01(Math.hypot(this.lastAimTarget.x - this.self.px, this.lastAimTarget.y - this.self.py)
            / this.myF.attack.range)
        : c.autoFire ? this._autoAd : 1));
    // Visée intuitive : la ligne/traité s'arrête au PREMIER mur (comme le tir
    // réel) — sauf les grenades lobées qui passent au-dessus.
    if (opts.shape === 'line' || opts.shape === 'cone') {
      opts.wallDist = rayWall(this.self.px, this.self.py, aim, opts.range * 1.07);
    }
    this.rend.setAim(true, this.self.px, this.self.py, aim, { ...opts, superMode });
    if (this.lastAimTarget) this.rend.highlightTarget(this.lastAimTarget.x, this.lastAimTarget.y, superMode);
  }

  bulletSpeedFallback() {
    return (this.myF && this.myF.attack && this.myF.attack.speed) || 800;
  }

  /** États interpolés pour le renderer (+ animation de saut). */
  buildStates(cur, dt) {
    const prev = this.snaps[this.snaps.length - 2];
    const now = performance.now();
    const span = prev ? Math.max(16, cur.recv - prev.recv) : 66;
    const alpha = prev ? Math.min(1.2, Math.max(0, (now - prev.recv) / span)) : 1;
    const states = [];
    for (const row of cur.p) {
      const id = row[0];
      let x = row[1], y = row[2];
      if (prev) {
        const pr = prev.p.find(r => r[0] === id);
        if (pr) { x = pr[1] + (row[1] - pr[1]) * alpha; y = pr[2] + (row[2] - pr[2]) * alpha; }
      }
      let leapH = 0;
      const anim = this.leapAnims.get(id);
      if (anim) {
        const p = Math.min(1, anim.t / anim.d);
        x = anim.x0 + (anim.x1 - anim.x0) * p;
        y = anim.y0 + (anim.y1 - anim.y0) * p;
        leapH = Math.sin(Math.PI * p);
        if (id === this.youId) { this.self.x = x; this.self.y = y; this.self.px = x; this.self.py = y; }
      }
      if (id === this.youId && !anim) { x = this.self.px; y = this.self.py; }
      states.push({
        id, x, y, ang: row[3], hp: row[4], mhp: row[5], team: row[13] || 0,
        bush: !!(row[6] & FL_BUSH), chg: row[8] / 100,
        poisoned: !!(row[6] & FL_POISON), burned: !!(row[6] & FL_BURN),
        slowed: !!(row[6] & FL_SLOW), stun: !!(row[6] & FL_STUN),
        leapH, kills: row[12] || 0
      });
    }
    return states;
  }

  /** Auto-visée : cible vivante la plus proche, dégagée, prédictive. */
  autoTarget() {
    const s = this.snaps[this.snaps.length - 1];
    if (!s) return null;
    const range = (this.myF.attack.range || 600) * 1.08;
    let best = null, bd = Infinity, bestAim = 0;
    for (const row of s.p) {
      const id = row[0];
      if (id === this.youId) continue;
      if (this.modeInfo.teamSize > 1 && this.teamOf.get(id) === this.myTeam) continue;  // camarade
      const hidden = (row[6] & FL_BUSH);
      const d = Math.hypot(row[1] - this.self.px, row[2] - this.self.py);
      if (d > range) continue;
      if (hidden && d > this.cfg.bushRevealR) continue;
      if (this.myF.attack.kind !== 'lob' && !losClear(this.self.px, this.self.py, row[1], row[2])) continue;
      if (d < bd) {
        bd = d;
        const m = this.meta.get(id) || {};
        const tof = d / (this.myF.attack.speed || 800);
        const px = row[1] + Math.max(-90, Math.min(90, (m.vx || 0) * tof));
        const py = row[2] + Math.max(-90, Math.min(90, (m.vy || 0) * tof));
        bestAim = Math.atan2(py - this.self.py, px - this.self.px);
        best = { x: row[1], y: row[2] };
      }
    }
    return best ? { aim: bestAim, x: best.x, y: best.y } : null;
  }

  /** Assistance : aimante la visée vers une cible dans un cône (maxDiff rad). */
  coneAssist(aim, maxDiff = 0.22) {
    const s = this.snaps[this.snaps.length - 1];
    if (!s) return null;
    const range = (this.myF.attack.range || 600) * 1.08;
    let best = null, bestDiff = maxDiff;
    for (const row of s.p) {
      const id = row[0];
      if (id === this.youId) continue;
      if (this.modeInfo.teamSize > 1 && this.teamOf.get(id) === this.myTeam) continue;  // camarade
      const hidden = (row[6] & FL_BUSH);
      const d = Math.hypot(row[1] - this.self.px, row[2] - this.self.py);
      if (d > range) continue;
      if (hidden && d > this.cfg.bushRevealR) continue;
      const to = Math.atan2(row[2] - this.self.py, row[1] - this.self.px);
      let diff = Math.atan2(Math.sin(to - aim), Math.cos(to - aim));
      if (Math.abs(diff) < bestDiff && losClear(this.self.px, this.self.py, row[1], row[2])) {
        bestDiff = Math.abs(diff);
        const m = this.meta.get(id) || {};
        const tof = d / (this.myF.attack.speed || 800);
        const px = row[1] + Math.max(-90, Math.min(90, (m.vx || 0) * tof));
        const py = row[2] + Math.max(-90, Math.min(90, (m.vy || 0) * tof));
        best = { aim: Math.atan2(py - this.self.py, px - this.self.px), x: row[1], y: row[2] };
      }
    }
    return best;
  }

  sendInput() {
    if (!this.active || this.dead) return;
    const c = this.controls;
    // 1) Super demandée : viser puis activer (2 messages, ordre garanti)
    if (this._superPulse) {
      const { ang, ad } = this._superPulse;
      this.net.input(this._mx, this._my, Math.cos(ang), Math.sin(ang), 0, ad);
      this.net.superReq();
      this._superPulse = null;
      return;
    }
    // 2) Pulse de tir (visé ou auto) : s=1 pendant ~150 ms
    if (this._firePulse && this._firePulse.left > 0) {
      this._firePulse.left--;
      this.net.input(this._mx, this._my, Math.cos(this._firePulse.ang), Math.sin(this._firePulse.ang),
        1, this._firePulse.ad);
      if (this._firePulse.left <= 0) this._firePulse = null;
      return;
    }
    // 3) Flux continu : auto-fire (maintien / Espace) ou mode souris
    const shooting = c.autoFire || (c.mode === 'mouse' && c.mouseDown);
    if (shooting && c.mode !== 'mouse') {
      const t = this.autoTarget();
      if (t) {
        this.self.ang = t.aim;
        this.lastAimTarget = t;
        this._autoAd = this.myF.attack.kind === 'lob'
          ? clamp01(Math.hypot(t.x - this.self.px, t.y - this.self.py) / this.myF.attack.range)
          : this._autoAd;
      }
    }
    this.net.input(this._mx, this._my, Math.cos(this.self.ang), Math.sin(this.self.ang),
      shooting, this._autoAd);
  }

  /** Appelé quand le joueur presse TIR : bref indicateur de visée. */
  flashAim() { this.aimShowT = 0.25; }
}
