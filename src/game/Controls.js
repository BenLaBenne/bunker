// src/game/Controls.js — Contrôles façon BrawlStars, IDENTIQUES sur PC et mobile :
//  · joystick gauche (moitié gauche de l'écran / ZQSD-WASD) = déplacement ;
//  · bouton TIR : tap = tir auto-visé · MAINTENIR = rafale auto-visée ·
//    GLISSER = viser (ligne de visée affichée) puis RELÂCHER = tirer ;
//  · bouton SUPER : idem, glisser pour viser la super ;
//  · bouton GRENADE (duel) : idem, glisser pour viser le lancer ;
//  · PC : clic gauche moitié droite = joystick TIR flottant · clic droit = SUPER ·
//    Espace = tir auto-visé maintenu · E = SUPER auto-visée ·
//    F = grenade auto-visée · C = changer de grenade · H = transformation (cache-cache).
// Option PC classique (param « Souris + clavier ») : visée curseur, clic = tir.

const JOY_R = 64;          // rayon max du joystick (px écran)
const TAP_MS = 260;        // durée max d'un « tap » (tir auto-visé au relâcher)
const DRAG_PX = 16;        // déplacement min pour considérer une visée

export class Controls {
  constructor() {
    this.mode = 'joystick';            // 'joystick' (BrawlStars) | 'mouse' (PC classique)
    this.isTouch = false;
    this.move = { x: 0, y: 0 };

    // Joysticks actifs (pointerId → état)
    this.moveJoy = null;               // {id, ox, oy, dx, dy}
    this.attackJoy = null;             // {id, ox, oy, dx, dy, t0, dragged, btn}
    this.superJoy = null;              // idem
    this.grenJoy = null;               // idem (bouton GRENADE, duel)

    // Sorties de visée
    this.aimAng = 0;
    this.aimDist = 0.55;               // 0..1 (distance normalisée : grenades / saut)
    this.aiming = null;                // 'attack' | 'super' | null
    this.autoFire = false;             // tir continu auto-visé (maintien TIR / Espace)

    // Tir unitaire à consommer par la scène : {kind:'attack'|'super', ang|null, dist}
    this.pulses = [];

    // Mode souris
    this.mouse = null;
    this.mouseDown = false;

    this.keys = new Set();
    this._ctx = (e) => e.preventDefault();

    // Emotes / tags / grenade / transformation (clavier PC) — branchés par main.js
    this.onEmote = null;
    this.onTag = null;
    this.onGrenadeCycle = null;   // touche C : changer de grenade
    this.onDisguise = null;       // touche H : transformation (cache-cache)

    // Spectateur : tap/clic sur le canvas → observer le joueur visé
    this.spectating = false;
    this.onCanvasTap = null;
  }

  setMode(mode, isTouch) { this.mode = mode === 'mouse' ? 'mouse' : 'joystick'; this.isTouch = !!isTouch; }

  bind(canvas) {
    // ---- Clavier (e.code = position physique → ZQSD marche en AZERTY) ----
    this._kd = (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      if (e.code === 'KeyE' || e.code === 'ShiftLeft') this.pulses.push({ kind: 'super', ang: null, dist: 0.55 });
      if (e.code === 'KeyF') this.pulses.push({ kind: 'gren', ang: null, dist: 0.55 });
      if (e.code === 'Space') e.preventDefault();
      // Emotes : touches 1-4 · Tag au sol : T · Grenade : F · Transformation : H
      if (/^Digit[1-4]$/.test(e.code) && this.onEmote) this.onEmote(Number(e.code.slice(5)) - 1);
      if (e.code === 'KeyT' && this.onTag) this.onTag();
      if (e.code === 'KeyC' && this.onGrenadeCycle) this.onGrenadeCycle();
      if (e.code === 'KeyH' && this.onDisguise) this.onDisguise();
    };
    this._ku = (e) => this.keys.delete(e.code);
    window.addEventListener('keydown', this._kd);
    window.addEventListener('keyup', this._ku);

    // ---- Pointeurs (souris + tactile unifiés) ----
    this._pd = (e) => this.onDown(e);
    this._pm = (e) => this.onMove(e);
    this._pu = (e) => this.onUp(e);
    canvas.addEventListener('pointerdown', this._pd);
    window.addEventListener('pointermove', this._pm);
    window.addEventListener('pointerup', this._pu);
    window.addEventListener('pointercancel', this._pu);
    window.addEventListener('contextmenu', this._ctx);

    // Mode souris : suivi du curseur + clic maintenu = tir continu
    this._mm = (e) => { this.mouse = { x: e.clientX, y: e.clientY }; };
    this._md = (e) => { if (e.button === 0) this.mouseDown = true; };
    this._mu = (e) => { if (e.button === 0) this.mouseDown = false; };
    window.addEventListener('mousemove', this._mm);
    window.addEventListener('mousedown', this._md);
    window.addEventListener('mouseup', this._mu);
    this._canvas = canvas;
  }

  unbind() {
    window.removeEventListener('keydown', this._kd);
    window.removeEventListener('keyup', this._ku);
    this._canvas && this._canvas.removeEventListener('pointerdown', this._pd);
    window.removeEventListener('pointermove', this._pm);
    window.removeEventListener('pointerup', this._pu);
    window.removeEventListener('pointercancel', this._pu);
    window.removeEventListener('contextmenu', this._ctx);
    window.removeEventListener('mousemove', this._mm);
    window.removeEventListener('mousedown', this._md);
    window.removeEventListener('mouseup', this._mu);
  }

  attachButton(el, kind) {
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const joy = { id: e.pointerId, ox: r.left + r.width / 2, oy: r.top + r.height / 2,
        dx: 0, dy: 0, t0: performance.now(), dragged: false, btn: el };
      if (kind === 'attack') this.attackJoy = joy;
      else if (kind === 'super') this.superJoy = joy;
      else if (kind === 'gren') this.grenJoy = joy;
      try { el.setPointerCapture(e.pointerId); } catch {}
      el.classList.add('pressed');
    });
    const release = (e) => {
      const joy = kind === 'attack' ? this.attackJoy : kind === 'super' ? this.superJoy : this.grenJoy;
      if (!joy || joy.id !== e.pointerId) return;
      el.classList.remove('pressed');
      this.resolveAimJoy(joy, kind);
    };
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
    el.addEventListener('lostpointercapture', (e) => release(e));
  }

  // ---------- Pointeurs canvas ----------
  onDown(e) {
    if (this.spectating) {
      if (this.onCanvasTap) this.onCanvasTap(e.clientX, e.clientY);
      return;
    }
    if (this.mode === 'mouse') return;             // la souris classique n'utilise pas de joysticks
    if (e.pointerType !== 'mouse' && e.cancelable) e.preventDefault();
    const W = window.innerWidth;
    const isMouse = e.pointerType === 'mouse';
    // Moitié gauche → joystick de déplacement (tactile ; souris possible aussi)
    if (e.clientX < W * 0.45 && !isMouse && this.moveJoy === null) {
      this.moveJoy = { id: e.pointerId, ox: e.clientX, oy: e.clientY, dx: 0, dy: 0 };
      return;
    }
    // Moitié droite → joysticks d'attaque flottants
    if (e.clientX >= W * 0.45 || isMouse) {
      if (isMouse && e.button === 2 && this.superJoy === null) {
        this.superJoy = { id: e.pointerId, ox: e.clientX, oy: e.clientY, dx: 0, dy: 0,
          t0: performance.now(), dragged: false };
      } else if ((!isMouse || e.button === 0) && this.attackJoy === null) {
        this.attackJoy = { id: e.pointerId, ox: e.clientX, oy: e.clientY, dx: 0, dy: 0,
          t0: performance.now(), dragged: false };
      }
    }
  }

  onMove(e) {
    for (const joy of [this.moveJoy, this.attackJoy, this.superJoy, this.grenJoy]) {
      if (!joy || joy.id !== e.pointerId) continue;
      let dx = e.clientX - joy.ox, dy = e.clientY - joy.oy;
      const d = Math.hypot(dx, dy);
      if (d > JOY_R) { dx = dx / d * JOY_R; dy = dy / d * JOY_R; }
      joy.dx = dx; joy.dy = dy;
      if (d > DRAG_PX) joy.dragged = true;
    }
  }

  onUp(e) {
    if (this.moveJoy && this.moveJoy.id === e.pointerId) {
      this.moveJoy = null;
      return;
    }
    if (this.attackJoy && this.attackJoy.id === e.pointerId) {
      this.resolveAimJoy(this.attackJoy, 'attack');
      return;
    }
    if (this.superJoy && this.superJoy.id === e.pointerId) {
      this.resolveAimJoy(this.superJoy, 'super');
      return;
    }
    if (this.grenJoy && this.grenJoy.id === e.pointerId) {
      this.resolveAimJoy(this.grenJoy, 'gren');
    }
  }

  /** Au relâchement d'un joystick de tir : tap → auto-visée · drag → tir visé. */
  resolveAimJoy(joy, kind) {
    if (this.attackJoy === joy) this.attackJoy = null;
    if (this.superJoy === joy) this.superJoy = null;
    if (this.grenJoy === joy) this.grenJoy = null;
    joy.btn && joy.btn.classList.remove('pressed');
    const len = Math.hypot(joy.dx, joy.dy);
    const held = performance.now() - joy.t0;
    if (joy.dragged && len > DRAG_PX) {
      this.pulses.push({ kind, ang: Math.atan2(joy.dy, joy.dx), dist: Math.max(0.25, Math.min(1, len / JOY_R)) });
    } else if (held < TAP_MS) {
      this.pulses.push({ kind, ang: null, dist: 0.55 });   // tap = auto-visé (tir / super / grenade)
    }
    // maintien sans drag : l'autoFire continu était actif → il s'arrête simplement
    this.autoFire = false;
  }

  takePulses() {
    if (!this.pulses.length) return [];
    const p = this.pulses;
    this.pulses = [];
    return p;
  }

  /** Recalcule l'état d'entrée ; selfPos + screenToWorld fournis par la scène. */
  update(selfPos, screenToWorld) {
    // ---- Déplacement ----
    let mx = 0, my = 0;
    const k = this.keys;
    if (k.has('KeyW') || k.has('ArrowUp')) my -= 1;
    if (k.has('KeyS') || k.has('ArrowDown')) my += 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) mx -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) mx += 1;
    if (this.moveJoy) {
      const d = Math.hypot(this.moveJoy.dx, this.moveJoy.dy);
      if (d > 6) { mx = this.moveJoy.dx / JOY_R; my = this.moveJoy.dy / JOY_R; }
    }
    const ml = Math.hypot(mx, my);
    if (ml > 1) { mx /= ml; my /= ml; }
    this.move.x = mx; this.move.y = my;

    // ---- Auto-fire : maintien du bouton TIR sans viser, ou Espace ----
    this.autoFire = (this.attackJoy && !this.attackJoy.dragged &&
        performance.now() - this.attackJoy.t0 > TAP_MS) || k.has('Space');

    // ---- Visée ----
    this.aiming = null;
    if (this.mode === 'mouse') {
      if (selfPos && this.mouse) {
        const w = screenToWorld(this.mouse.x, this.mouse.y);
        this.aimAng = Math.atan2(w.y - selfPos.y, w.x - selfPos.x);
        const d = Math.hypot(w.x - selfPos.x, w.y - selfPos.y);
        this.aimDist = Math.max(0.25, Math.min(1, d / 600));
      }
    } else if (this.attackJoy && this.attackJoy.dragged) {
      this.aiming = 'attack';
      this.aimAng = Math.atan2(this.attackJoy.dy, this.attackJoy.dx);
      this.aimDist = Math.max(0.25, Math.min(1, Math.hypot(this.attackJoy.dx, this.attackJoy.dy) / JOY_R));
    } else if (this.superJoy && this.superJoy.dragged) {
      this.aiming = 'super';
      this.aimAng = Math.atan2(this.superJoy.dy, this.superJoy.dx);
      this.aimDist = Math.max(0.25, Math.min(1, Math.hypot(this.superJoy.dx, this.superJoy.dy) / JOY_R));
    } else if (this.grenJoy && this.grenJoy.dragged) {
      this.aiming = 'gren';
      this.aimAng = Math.atan2(this.grenJoy.dy, this.grenJoy.dx);
      this.aimDist = Math.max(0.25, Math.min(1, Math.hypot(this.grenJoy.dx, this.grenJoy.dy) / JOY_R));
    }
    return this;
  }

  /** État du joystick de déplacement pour le HUD (base + knob). */
  moveJoyState() {
    if (!this.moveJoy) return null;
    return { x: this.moveJoy.ox - 70, y: this.moveJoy.oy - 70, dx: this.moveJoy.dx, dy: this.moveJoy.dy };
  }

  /** État du joystick de tir ancré sur un bouton (knob dans le bouton). */
  btnJoyState(kind) {
    const joy = kind === 'attack' ? this.attackJoy : kind === 'super' ? this.superJoy : this.grenJoy;
    if (!joy || !joy.btn) return null;
    return { dx: joy.dx, dy: joy.dy, dragged: joy.dragged };
  }
}
