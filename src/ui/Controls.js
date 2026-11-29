// src/ui/Controls.js — Commandes v3 : joystick tactile gauche (déplacement),
// zone de visée tactile droite (drag = visée manuelle précise), boutons FIRE /
// compétence / réparer / carte / AUTO (tir auto avec verrouillage) / plein écran.
// Desktop inchangé : souris = visée, clic/espace = tir.
import { h } from './dom.js';
import { t } from './i18n.js';
import { state, isBound, persistSettings } from './state.js';

export class Controls {
  constructor(root, net, { isTouch = false } = {}) {
    this.net = net;
    this.isTouch = isTouch;
    this.root = h('div', { class: 'controls-layer' });
    root.append(this.root);
    this.move = { mx: 0, my: 0 };
    this.attackHeld = false;
    this.interactHeld = false;
    this.aim = { x: 0, y: 1 };        // visée drag tactile (normalisée)
    this.aimActive = false;           // drag de visée en cours
    this.mouse = { x: null, y: null };
    this.onMouseMove = null;
    this.joystickId = null;
    this.joyOrigin = { x: 0, y: 0 };
    this.aimStickId = null;
    this.aimOrigin = { x: 0, y: 0 };
    this.autoFire = isTouch ? (state.settings.autoFire ?? true) : false;
    this.build();
    this.bindKeyboard();
  }

  build() {
    // ---- joystick gauche (déplacement) : zone invisible
    this.joyZone = h('div', { class: 'joystick-zone' });
    this.joyBase = h('div', { class: 'joystick-base' });
    this.joyKnob = h('div', { class: 'joystick-knob' });
    this.joyZone.append(this.joyBase, this.joyKnob);
    const restY = () => window.innerHeight - 180;
    this.positionJoy(this.joyBase, 64, restY());
    this.positionJoy(this.joyKnob, 93, restY() + 29);

    const startJoy = (e) => {
      const touch = e.changedTouches ? e.changedTouches[0] : e;
      this.joystickId = touch.identifier ?? 'mouse';
      this.joyOrigin = { x: touch.clientX, y: touch.clientY };
      this.joyZone.classList.add('active');
      this.positionJoy(this.joyBase, this.joyOrigin.x - 55, this.joyOrigin.y - 55);
      this.positionJoy(this.joyKnob, this.joyOrigin.x - 26, this.joyOrigin.y - 26);
      e.preventDefault();
    };
    const moveJoy = (e) => {
      if (this.joystickId === null) return;
      for (const touch of (e.changedTouches || [e])) {
        if ((touch.identifier ?? 'mouse') !== this.joystickId) continue;
        const dx = touch.clientX - this.joyOrigin.x;
        const dy = touch.clientY - this.joyOrigin.y;
        const d = Math.hypot(dx, dy);
        const max = 52;
        const nx = d > max ? dx / d * max : dx;
        const ny = d > max ? dy / d * max : dy;
        this.positionJoy(this.joyKnob, this.joyOrigin.x + nx - 26, this.joyOrigin.y + ny - 26);
        const len = Math.hypot(nx, ny);
        if (len > 8) {
          this.move.mx = nx / max;
          this.move.my = ny / max;
        } else {
          this.move.mx = 0; this.move.my = 0;
        }
        this.push();
        e.preventDefault();
      }
    };
    const endJoy = () => {
      if (this.joystickId === null) return;
      this.joystickId = null;
      this.joyZone.classList.remove('active');
      this.move.mx = 0; this.move.my = 0;
      this.push();
    };
    this.joyZone.addEventListener('touchstart', startJoy, { passive: false });
    this.joyZone.addEventListener('touchmove', moveJoy, { passive: false });
    this.joyZone.addEventListener('touchend', endJoy);
    this.joyZone.addEventListener('touchcancel', endJoy);
    this.joyZone.addEventListener('mousedown', startJoy);
    window.addEventListener('mousemove', moveJoy);
    window.addEventListener('mouseup', endJoy);

    // ---- zone de visée tactile droite (drag = direction de tir)
    if (this.isTouch) {
      this.aimZone = h('div', { class: 'aim-zone' });
      const startAim = (e) => {
        const touch = e.changedTouches[0];
        this.aimStickId = touch.identifier;
        this.aimOrigin = { x: touch.clientX, y: touch.clientY };
        this.aimActive = true;
        e.preventDefault();
      };
      const moveAim = (e) => {
        if (this.aimStickId === null) return;
        for (const touch of e.changedTouches) {
          if (touch.identifier !== this.aimStickId) continue;
          const dx = touch.clientX - this.aimOrigin.x;
          const dy = touch.clientY - this.aimOrigin.y;
          const d = Math.hypot(dx, dy);
          if (d > 12) {
            this.aim.x = dx / d; this.aim.y = dy / d;
          }
          e.preventDefault();
        }
      };
      const endAim = (e) => {
        for (const touch of (e.changedTouches || [])) {
          if (touch.identifier === this.aimStickId) {
            this.aimStickId = null;
            this.aimActive = false; // la direction reste (l'assist reprend la main)
          }
        }
      };
      this.aimZone.addEventListener('touchstart', startAim, { passive: false });
      this.aimZone.addEventListener('touchmove', moveAim, { passive: false });
      this.aimZone.addEventListener('touchend', endAim);
      this.aimZone.addEventListener('touchcancel', endAim);
      this.root.append(this.aimZone);
    }

    // ---- boutons d'action
    this.pad = h('div', { class: 'action-pad' });
    const mkBtn = (label, cls, onPress, onRelease) => {
      const btn = h('button', { class: `abtn ${cls}` }, label);
      const down = (e) => { btn.classList.add('pressed'); onPress?.(); e.preventDefault(); };
      const up = () => { btn.classList.remove('pressed'); onRelease?.(); };
      btn.addEventListener('touchstart', down, { passive: false });
      btn.addEventListener('touchend', up);
      btn.addEventListener('mousedown', down);
      btn.addEventListener('mouseup', up);
      btn.addEventListener('mouseleave', up);
      return btn;
    };
    this.specialBtn = mkBtn('⚡', '', () => this.net.special());
    this.interactBtn = mkBtn('🔧', '', () => {
      this.interactHeld = true; this.push();
    }, () => {
      this.interactHeld = false; this.push();
    });
    this.attackBtn = mkBtn('⚔', 'big', () => {
      this.attackHeld = true; this.push();
    }, () => {
      this.attackHeld = false; this.push();
    });
    this.mapBtn = mkBtn('🗺', '', () => this.onMapToggle?.());
    // AUTO : tir auto quand une cible est verrouillée (tactile uniquement)
    if (this.isTouch) {
      this.autoBtn = h('button', { class: `abtn auto ${this.autoFire ? 'on' : ''}`, title: 'Tir auto' }, 'AUTO');
      this.autoBtn.addEventListener('touchstart', (e) => {
        e.preventDefault();
        this.autoFire = !this.autoFire;
        this.autoBtn.classList.toggle('on', this.autoFire);
        state.settings.autoFire = this.autoFire;
        persistSettings();
      }, { passive: false });
      this.autoBtn.addEventListener('click', () => {
        this.autoFire = !this.autoFire;
        this.autoBtn.classList.toggle('on', this.autoFire);
        state.settings.autoFire = this.autoFire;
        persistSettings();
      });
      // plein écran
      this.fsBtn = h('button', { class: 'abtn small', title: 'Plein écran' }, '⛶');
      this.fsBtn.addEventListener('click', () => {
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
        else document.documentElement.requestFullscreen?.().catch(() => {});
      });
    }
    // grille : special | interact / map | auto | fire
    this.pad.append(this.specialBtn, this.interactBtn, this.mapBtn);
    if (this.isTouch) this.pad.append(this.autoBtn, this.fsBtn);
    this.pad.append(this.attackBtn);

    this.hint = h('div', { class: 'desktop-hint' },
      'ZQSD/WASD déplacer · Souris viser · Clic / Espace tirer · E réparer · F compétence · M carte'
    );

    this.root.append(this.joyZone, this.pad, this.hint);
  }

  positionJoy(el, x, y) {
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
  }

  push() {
    this.net.setInput({
      mx: this.move.mx, my: this.move.my,
      attack: this.attackHeld,
      interact: this.interactHeld,
      aimX: this.aim.x, aimY: this.aim.y
    });
  }

  bindKeyboard() {
    this.keysDown = new Set();
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      const code = e.code;
      this.keysDown.add(code);
      if (isBound('attack', code)) { this.attackHeld = true; this.push(); e.preventDefault(); }
      if (isBound('interact', code)) { this.interactHeld = true; this.push(); }
      if (isBound('special', code)) this.net.special();
      if (isBound('map', code)) { e.preventDefault(); this.onMapToggle?.(); }
      if (isBound('emote', code)) this.onEmote?.();
      this.applyKeys();
    });
    window.addEventListener('keyup', (e) => {
      const code = e.code;
      this.keysDown.delete(code);
      if (isBound('attack', code)) { this.attackHeld = false; this.push(); }
      if (isBound('interact', code)) { this.interactHeld = false; this.push(); }
      this.applyKeys();
    });
    // Visée souris (desktop)
    window.addEventListener('mousemove', (e) => {
      if (this.joystickId !== null) return;
      this.mouse.x = e.clientX; this.mouse.y = e.clientY;
      this.onMouseMove?.(e);
    });
    window.addEventListener('mousedown', (e) => {
      if (e.target.closest('button, input, select, textarea, .sidenav, .content, .modal, .taskmap-overlay, .hud, .center-overlay, .action-pad')) return;
      this.attackHeld = true; this.push();
    });
    window.addEventListener('mouseup', (e) => {
      if (e.target.closest('button, input, select, textarea, .sidenav, .content, .modal, .taskmap-overlay, .hud, .center-overlay, .action-pad')) return;
      this.attackHeld = false; this.push();
    });
  }

  applyKeys() {
    let mx = 0, my = 0;
    if (this.keysDownIntersection(['KeyW', 'KeyZ', 'ArrowUp']) || this.keysDownHas('up')) my -= 1;
    if (this.keysDownIntersection(['KeyS', 'ArrowDown']) || this.keysDownHas('down')) my += 1;
    if (this.keysDownIntersection(['KeyA', 'KeyQ', 'ArrowLeft']) || this.keysDownHas('left')) mx -= 1;
    if (this.keysDownIntersection(['KeyD', 'ArrowRight']) || this.keysDownHas('right')) mx += 1;
    const len = Math.hypot(mx, my) || 1;
    this.move.mx = mx / len; this.move.my = my / len;
    this.push();
  }

  keysDownHas(action) {
    return (state.keybinds[action] || []).some(code => this.keysDown.has(code));
  }
  keysDownIntersection(codes) {
    return codes.some(code => this.keysDown.has(code));
  }

  setSpecialCooldown(remain) {
    const ceil = Math.ceil(remain);
    if (ceil === this.__lastCd) return;
    this.__lastCd = ceil;
    // prêt → pulsation lumineuse du bouton (feedback Brawl Stars)
    this.specialBtn.classList.toggle('ready', remain <= 0);
    let overlay = this.specialBtn.querySelector('.cd-overlay');
    if (remain > 0) {
      if (!overlay) {
        overlay = h('div', { class: 'cd-overlay' });
        this.specialBtn.append(overlay);
      }
      overlay.textContent = ceil;
    } else if (overlay) overlay.remove();
  }

  show() { this.root.classList.remove('hidden'); }
  hide() { this.root.classList.add('hidden'); }

  destroy() {
    this.root.remove();
  }
}
