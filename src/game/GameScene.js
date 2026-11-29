// src/game/GameScene.js — Scène de match côté client : réception des snapshots,
// prédiction locale du déplacement, interpolation des autres joueurs, extrapolation
// des balles, auto-visée (mobile + assistance PC), spectateur après élimination.
import { moveCircle, losClear, setCollisionMap, setCrates } from './physics.js';
import { sfx } from '../audio.js';

const TAU = Math.PI * 2;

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

    net.onMsg('st', (m) => this.onSnapshot(m));
    net.onMsg('end', (m) => this.onEnd(m));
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
    this.nameOf = new Map(msg.roster.map(r => [r.id, r.uname]));
    this.colorOf = new Map(msg.roster.map(r => [r.id, msg.colors[r.color % msg.colors.length]]));

    this.crates = msg.map.crates.map(c => ({ id: c.id, x: c.x, y: c.y, hp: 1200 }));
    setCollisionMap(msg.map, this.crates, 26);
    this.map = msg.map;

    this.rend.buildMap(msg.map, msg.cfg);
    this.rend.setRoster(msg.roster, msg.colors, this.youId);
    this.rend.resize(this.app.renderer.screen.width, this.app.renderer.screen.height);
    this.fx.reset();

    const [sx, sy] = msg.map.spawns[msg.you.spawn] || [1200, 1200];
    this.self = {
      x: sx, y: sy, px: sx, py: sy, ang: 0,
      hp: msg.cfg.hp, mhp: msg.cfg.hp, ammo: msg.cfg.ammo, ammoT: 0, chg: 0, cubes: 0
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

    this.hud.hideEnd();
    this.hud.spectate(null);
    this.hud.show();
    this.hud.setMobile(this.controls.mobile);

    clearInterval(this.inputTimer);
    this.inputTimer = setInterval(() => this.sendInput(), 50);
    this.sendInput();
  }

  stop() {
    this.active = false;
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
    if (me) this.serverSelf = { x: me[1], y: me[2] };

    // HUD
    const alive = s.p.filter(r => !(r[6] & 2)).length;
    this.hud.setAlive(alive);
    if (this.matchT < this.cfg.zoneStartS) {
      const left = Math.ceil(this.cfg.zoneStartS - this.matchT);
      this.hud.setZone(String(left) + 's', left <= 10);
    } else {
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
        case 'hit': {
          const mineVictim = e.v === this.youId;
          this.rend.flashUnit(e.v);
          // agrégation des plombs par victime (1 seul chiffre lisible)
          const k = e.v;
          const agg = (this._dmgAgg ||= new Map());
          const cur = agg.get(k) || { x: e.x, y: e.y, d: 0 };
          cur.d += e.d; cur.x = e.x; cur.y = e.y;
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
            this.fx.onDeath(e.x, e.y, this.colorOf.get(this.youId) || 0xffffff);
            sfx.play('hurt');
            const rank = this.aliveCount() + 1;
            this.hud.banner('ÉLIMINÉ', `Rang #${rank}`, 2200);
            this.hud.setMobile(false);
            // spectateur : suit le tueur sinon le premier vivant
            this.spectateId = e.k && e.k !== this.youId ? e.k : this.firstAliveId();
          } else if (isMyKill) {
            this.hud.banner('ÉLIMINATION !', vName, 1300);
            this.fx.shake(6);
            this.vibrate([30, 40, 30]);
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
        case 'end': break;
      }
    }
    // dégâts agrégés → chiffres flottants
    if (this._dmgAgg && this._dmgAgg.size) {
      for (const [v, { x, y, d }] of this._dmgAgg) {
        const mineVictim = v === this.youId;
        const myKill = false;
        const dealt = false;
        this.fx.dmg(x, y, d, mineVictim ? 0xff6a6a : 0xffd23e, d >= 900);
        this.fx.onHit(x, y, mineVictim);
      }
      this._dmgAgg.clear();
    }
  }

  aliveCount() {
    const s = this.snaps[this.snaps.length - 1];
    return s ? s.p.filter(r => !(r[6] & 2)).length : 10;
  }

  firstAliveId() {
    const s = this.snaps[this.snaps.length - 1];
    if (!s) return null;
    const row = s.p.find(r => !(r[6] & 2) && r[0] !== this.youId);
    return row ? row[0] : null;
  }

  onEnd(m) {
    if (!this.active || this.endShown) return;
    this.endShown = true;
    clearInterval(this.inputTimer);
    this.dead = true;
    const win = m.you && m.you.rank === 1;
    sfx.play(win ? 'win' : 'lose');
    this.hud.spectate(null);
    setTimeout(() => this.hud.showEnd(m.results, m.you.id, m.you.gains), win ? 600 : 400);
  }

  // ---------- Boucle ----------
  tick(dt) {
    if (!this.active) return;
    const c = this.controls.update(
      { x: this.self.px, y: this.self.py },
      (x, y) => this.rend.screenToWorld(x, y)
    );
    const s = this.snaps[this.snaps.length - 1];
    if (!s) return;

    // ---- Visée + assistance ----
    let aim = c.aimAng;
    this.lastAimTarget = null;
    if (c.mobile) {
      if (c._fireBtn || c._pulseAuto > 0) {
        const t = this.autoTarget();
        if (t) { aim = t.aim; this.lastAimTarget = t; }
      } else if (c.aimDrag) {
        aim = c.aimDrag.ang;
      } else if (c.move.x || c.move.y) {
        aim = Math.atan2(c.move.y, c.move.x);   // par défaut : face à la direction
      }
    } else {
      const t = this.coneAssist(aim);
      if (t) { aim = t.aim; this.lastAimTarget = t; }
    }
    this.self.ang = aim;

    // ---- Prédiction locale du déplacement ----
    if (!this.dead) {
      const sp = this.cfg.speed * dt;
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
    }

    // ---- Super ----
    if (c.takeSuperTap() && !this.dead && this.self.chg >= 1) {
      this.net.superReq();
      sfx.play('super');
    }

    // ---- Rendu des unités (interpolation des autres) ----
    const states = this.buildStates(s);
    this.rend.updateUnits(states, dt);

    // ---- Balles (extrapolation exacte à vitesse constante) ----
    const now = performance.now();
    const bl = s.b.map(([id, x, y, ang, kind]) => {
      const spd = kind === 1 ? this.cfg.superSpeed : this.cfg.bulletSpeed;
      const tAhead = Math.min(0.25, (now - s.recv) / 1000);
      return { id, x: x + Math.cos(ang) * spd * tAhead, y: y + Math.sin(ang) * spd * tAhead, ang, kind };
    });
    this.rend.updateBullets(bl, dt);

    // ---- Indicateur de visée ----
    this.aimShowT = Math.max(0, this.aimShowT - dt);
    const showAim = !this.dead && (!c.mobile || c.aimDrag || c._fireBtn || c._pulseAuto > 0 || this.aimShowT > 0);
    this.rend.setAim(showAim, this.self.px, this.self.py, aim, this.cfg.spread * 1.35, this.cfg.range);
    if (this.lastAimTarget) this.rend.highlightTarget(this.lastAimTarget.x, this.lastAimTarget.y);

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
    const me = s.p.find(r => r[0] === this.youId);
    if (me) {
      this.self.hp = me[4]; this.self.mhp = me[5];
      this.self.ammo = me[9]; this.self.ammoT = me[11] / 100;
      this.self.chg = me[8] / 100; this.self.cubes = me[7];
    }
    this.hud.setSelf(this.self.hp, this.self.mhp, this.self.ammo, this.self.ammoT,
      this.cfg.reload, this.self.cubes, this.self.chg);
    this.hud.joystick(c.mobile && c.joyId !== null
      ? { x: c.joyOX - 70, y: c.joyOY - 70, dx: c.joyDX, dy: c.joyDY } : null);

    if (this.dead && !this.endShown && !this._specBannerDone) {
      this._specBannerDone = true;
      this.hud.spectate(this.nameOf.get(this.spectateId));
    }
  }

  /** États interpolés pour le renderer. */
  buildStates(cur) {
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
      if (id === this.youId) { x = this.self.px; y = this.self.py; }
      states.push({
        id, x, y, ang: row[3], hp: row[4], mhp: row[5],
        bush: !!(row[6] & 1), dead: !!(row[6] & 2), chg: row[8] / 100
      });
    }
    return states;
  }

  /** Auto-visée mobile : cible vivante la plus proche, dégagée, prédictive. */
  autoTarget() {
    const s = this.snaps[this.snaps.length - 1];
    if (!s) return null;
    let best = null, bd = Infinity, bestAim = 0;
    for (const row of s.p) {
      const id = row[0];
      if (id === this.youId || (row[6] & 2)) continue;
      const hidden = (row[6] & 1);
      const d = Math.hypot(row[1] - this.self.px, row[2] - this.self.py);
      if (d > this.cfg.range * 1.08) continue;
      if (hidden && d > this.cfg.bushRevealR) continue;
      if (!losClear(this.self.px, this.self.py, row[1], row[2])) continue;
      if (d < bd) {
        bd = d;
        const m = this.meta.get(id) || {};
        const tof = d / this.cfg.bulletSpeed;
        const px = row[1] + Math.max(-90, Math.min(90, (m.vx || 0) * tof));
        const py = row[2] + Math.max(-90, Math.min(90, (m.vy || 0) * tof));
        bestAim = Math.atan2(py - this.self.py, px - this.self.px);
        best = { x: row[1], y: row[2] };
      }
    }
    return best ? { aim: bestAim, x: best.x, y: best.y } : null;
  }

  /** Assistance PC : aimante la visée vers une cible dans un cône de 14°. */
  coneAssist(aim) {
    const s = this.snaps[this.snaps.length - 1];
    if (!s) return null;
    let best = null, bestDiff = 0.25;
    for (const row of s.p) {
      const id = row[0];
      if (id === this.youId || (row[6] & 2)) continue;
      const hidden = (row[6] & 1);
      const d = Math.hypot(row[1] - this.self.px, row[2] - this.self.py);
      if (d > this.cfg.range * 1.08) continue;
      if (hidden && d > this.cfg.bushRevealR) continue;
      const to = Math.atan2(row[2] - this.self.py, row[1] - this.self.px);
      let diff = Math.atan2(Math.sin(to - aim), Math.cos(to - aim));
      if (Math.abs(diff) < bestDiff && losClear(this.self.px, this.self.py, row[1], row[2])) {
        bestDiff = Math.abs(diff);
        const m = this.meta.get(id) || {};
        const tof = d / this.cfg.bulletSpeed;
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
    this.net.input(c.move.x, c.move.y, Math.cos(this.self.ang), Math.sin(this.self.ang), c.shoot);
  }

  /** Appelé quand le joueur presse TIR (mobile) : bref indicateur de visée. */
  flashAim() { this.aimShowT = 0.25; }
}
