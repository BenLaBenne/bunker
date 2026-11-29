// src/game/Controls.js — Entrées PC (ZQSD/WASD + souris) et mobile (joystick
// virtuel + bouton TIR auto-visée + glisser pour viser + bouton SUPER).
export class Controls {
  constructor() {
    this.move = { x: 0, y: 0 };
    this.aimAng = 0;            // direction de visée (rad)
    this.aimWorld = null;       // point visé (souris)
    this.shoot = false;
    this.superTapped = false;   // consommé par la scène
    this.mobile = false;
    this.aimDrag = null;        // {ang} pendant le glisser-viser mobile
    this.keys = new Set();
    this.mouseDown = false;
    this.joyId = null, this.joyOX = 0, this.joyOY = 0, this.joyDX = 0, this.joyDY = 0;
    this.fireId = null, this.fireOX = 0, this.fireOY = 0, this.fireDrag = false;
    this._pulse = 0;            // tir unitaire (release du drag-aim)
    this.onChange = null;
  }

  setMobile(m) { this.mobile = m; }

  bind(canvas) {
    // ---- Clavier (e.code = position physique → ZQSD marche en AZERTY) ----
    this._kd = (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      if (e.code === 'KeyE' || e.code === 'ShiftLeft') this.superTapped = true;
      if (e.code === 'Space') e.preventDefault();
    };
    this._ku = (e) => this.keys.delete(e.code);
    window.addEventListener('keydown', this._kd);
    window.addEventListener('keyup', this._ku);

    // ---- Souris ----
    this._mm = (e) => { this.mouse = { x: e.clientX, y: e.clientY }; };
    this._md = (e) => {
      if (e.button === 0) this.mouseDown = true;
      if (e.button === 2) this.superTapped = true;
    };
    this._mu = (e) => { if (e.button === 0) this.mouseDown = false; };
    this._ctx = (e) => e.preventDefault();
    window.addEventListener('mousemove', this._mm);
    canvas.addEventListener('mousedown', this._md);
    window.addEventListener('mouseup', this._mu);
    canvas.addEventListener('contextmenu', this._ctx);

    // ---- Tactile : joystick gauche + zone de tir droite ----
    this._ts = (e) => {
      for (const t of e.changedTouches) {
        const el = document.elementFromPoint(t.clientX, t.clientY);
        if (el && (el.closest('#fire-btn') || el.closest('#super-btn'))) continue; // géré par les boutons
        if (t.clientX < window.innerWidth * 0.45 && this.joyId === null) {
          this.joyId = t.identifier;
          this.joyOX = t.clientX; this.joyOY = t.clientY;
          this.joyDX = 0; this.joyDY = 0;
        } else if (this.fireId === null) {
          // glisser-viser n'importe où à droite (hors boutons)
          this.fireId = t.identifier;
          this.fireOX = t.clientX; this.fireOY = t.clientY;
          this.fireDrag = false;
        }
      }
      if (e.cancelable) e.preventDefault();
    };
    this._tm = (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier === this.joyId) {
          let dx = t.clientX - this.joyOX, dy = t.clientY - this.joyOY;
          const d = Math.hypot(dx, dy);
          const max = 64;
          if (d > max) { dx = dx / d * max; dy = dy / d * max; }
          this.joyDX = dx; this.joyDY = dy;
        } else if (t.identifier === this.fireId) {
          const dx = t.clientX - this.fireOX, dy = t.clientY - this.fireOY;
          if (Math.hypot(dx, dy) > 26) this.fireDrag = true;
          if (this.fireDrag) this.aimDrag = { ang: Math.atan2(dy, dx) };
        }
      }
      if (e.cancelable) e.preventDefault();
    };
    this._te = (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier === this.joyId) {
          this.joyId = null; this.joyDX = 0; this.joyDY = 0;
        } else if (t.identifier === this.fireId) {
          if (this.fireDrag) this._pulse = 3;      // tire au relâchement (3 messages ≈ 150 ms)
          else this._pulseAuto = 3;                // simple tap à droite = tir auto-visée
          this.fireId = null; this.fireDrag = false; this.aimDrag = null;
        }
      }
      if (e.cancelable) e.preventDefault();
    };
    canvas.addEventListener('touchstart', this._ts, { passive: false });
    canvas.addEventListener('touchmove', this._tm, { passive: false });
    canvas.addEventListener('touchend', this._te, { passive: false });
    canvas.addEventListener('touchcancel', this._te, { passive: false });
  }

  unbind() {
    window.removeEventListener('keydown', this._kd);
    window.removeEventListener('keyup', this._ku);
    window.removeEventListener('mousemove', this._mm);
    window.removeEventListener('mouseup', this._mu);
  }

  /** Bouton TIR (auto-visée) — appelé par le HUD. */
  fireButton(down) {
    this._fireBtn = down;
    if (down) this._pulse = 0;
  }
  superButton() { this.superTapped = true; }

  /** Recalcule état d'entrée ; selfPos fourni par la scène pour la visée souris. */
  update(selfPos, screenToWorld) {
    // Déplacement
    let mx = 0, my = 0;
    const k = this.keys;
    if (k.has('KeyW') || k.has('ArrowUp')) my -= 1;
    if (k.has('KeyS') || k.has('ArrowDown')) my += 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) mx -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) mx += 1;
    if (this.mobile && this.joyId !== null) {
      const d = Math.hypot(this.joyDX, this.joyDY);
      if (d > 6) { mx = this.joyDX / 64; my = this.joyDY / 64; }
    }
    const ml = Math.hypot(mx, my);
    if (ml > 1) { mx /= ml; my /= ml; }
    this.move.x = mx; this.move.y = my;

    // Visée
    let shooting = false;
    if (this._pulseAuto > 0) { this._pulseAuto--; shooting = true; }
    if (this.mobile) {
      if (this.aimDrag) {
        this.aimAng = this.aimDrag.ang;
      } else if (this._fireBtn || this._pulseAuto > 0) {
        shooting = true;   // auto-visée gérée par la scène
      }
      if (this.fireId !== null && !this.fireDrag) shooting = false;
    } else {
      if (selfPos && this.mouse) {
        const w = screenToWorld(this.mouse.x, this.mouse.y);
        this.aimWorld = w;
        this.aimAng = Math.atan2(w.y - selfPos.y, w.x - selfPos.x);
      }
      shooting = this.mouseDown || k.has('Space');
    }
    if (this._pulse > 0) { shooting = true; this._pulse--; }
    this.shoot = shooting;
    return this;
  }

  /** Vrai une fois après un appui SUPER (le consomme). */
  takeSuperTap() {
    if (this.superTapped) { this.superTapped = false; return true; }
    return false;
  }

  /** Tir unitaire (drag-aim release) — la scène le consomme. */
  takePulse() {
    const p = this.shoot && this._pulse > 0;
    return this.shoot;
  }
}
