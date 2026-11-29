// src/ui/HUD.js — Interface de jeu : vie, armure, chrono, progression BUNKER,
// vivants, mini-carte, kill feed, overlay mort. 100% DOM (lisibilité mobile).
// OPTIMISÉ : écritures DOM seulement quand la valeur change ; mini-carte en 3
// calques (base cuite 1× + fog incrémental + dynamique) → coût O(1) par refresh
// même sur des maps immenses.
import { h } from './dom.js';
import { t } from './i18n.js';

export class HUD {
  constructor(root, callbacks) {
    this.root = h('div', { class: 'hud hidden' });
    root.append(this.root);
    this.cb = callbacks;
    this.build();
    this.minimapCtx = null;
    this.lastHurt = 0;
    // caches anti-reflow DOM
    this.c = { hp: -1, armor: -1, alive: -1, progress: -1, timer: '', status: '', dead: null };
    this.map = null;
    this.baseCv = null;   // carte cuite (sols + murs) 1px/tuile
    this.fogCv = null;    // overlay brouillard incrémental 1px/tuile
    this.lastFog = null;  // snapshot de l'état fog peint sur fogCv
  }

  build() {
    // ---- gauche : vie / armure / statuts
    this.hudLeft = h('div', { class: 'hud-left' },
      h('div', { class: 'hud-bars' },
        h('div', { class: 'bar hp' }, this.hpFill = h('div', { class: 'fill', id: 'hp-fill' }), h('div', { class: 'bar-label' }, 'HP')),
        h('div', { class: 'bar armor' }, this.armorFill = h('div', { class: 'fill', id: 'armor-fill' }), h('div', { class: 'bar-label' }, '🛡 ARMURE'))
      ),
      this.status = h('div', { class: 'hud-status', id: 'hud-status' }, '')
    );
    // ---- haut : chrono + progression + vivants
    this.hudTop = h('div', { class: 'hud-top' },
      this.timer = h('div', { class: 'timer', id: 'hud-timer' }, '--:--'),
      h('div', { class: 'col' },
        h('div', { class: 'hud-progress-label' }, 'BUNKER'),
        h('div', { class: 'progressbar' }, this.progressFill = h('div'))
      ),
      h('div', { class: 'alive-chip' }, '👤 ', this.alive = h('span'), ` ${t('alive')}`)
    );
    // ---- droite : mini-carte
    this.minimapWrap = h('div', { class: 'hud-minimap' });
    this.minimapCanvas = h('canvas', { width: 150, height: 110 });
    this.minimapWrap.append(this.minimapCanvas);
    this.minimapWrap.addEventListener('click', () => this.cb.onMinimapClick?.());
    // ---- kill feed
    this.killfeed = h('div', { class: 'killfeed' });
    // ---- overlay mort
    this.deadOverlay = h('div', { class: 'center-overlay hidden' },
      h('div', { class: 'overlay-card', style: { textAlign: 'center' } },
        h('h2', { style: { color: '#ff5d5d' } }, t('you_died')),
        h('div', { class: 'muted' }, t('spectate'))
      )
    );
    this.root.append(this.hudLeft, this.hudTop, this.minimapWrap, this.killfeed, this.deadOverlay);
  }

  show() { this.root.classList.remove('hidden'); }
  hide() { this.root.classList.add('hidden'); }

  /** Cuit la base de la mini-carte (sols + murs-lignes) — 1px par tuile. */
  setMap(map) {
    this.map = map;
    this.c = { hp: -1, armor: -1, alive: -1, progress: -1, timer: '', status: '', dead: null };
    const cv = this.baseCv = document.createElement('canvas');
    cv.width = map.w; cv.height = map.h;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#07090b';
    ctx.fillRect(0, 0, map.w, map.h);
    for (let y = 0; y < map.h; y++) {
      const row = map.floorGrid[y];
      for (let x = 0; x < map.w; x++) {
        const ch = row[x];
        if (ch === ' ') continue;
        ctx.fillStyle = ch === 'c' ? '#45433c' : ch === 'g' ? '#2e383d' : ch === 'x' ? '#5a5030' : '#3a4449';
        ctx.fillRect(x, y, 1, 1);
      }
    }
    ctx.strokeStyle = 'rgba(210,225,235,0.55)';
    ctx.lineWidth = 1;
    for (const [x1, y1, x2, y2] of map.segments) {
      ctx.beginPath(); ctx.moveTo(x1 + 0.5, y1 + 0.5); ctx.lineTo(x2 + 0.5, y2 + 0.5); ctx.stroke();
    }
    // overlay fog : transparent au départ, peint au fur et à mesure de l'exploration
    const fv = this.fogCv = document.createElement('canvas');
    fv.width = map.w; fv.height = map.h;
    this.lastFog = new Uint8Array(map.w * map.h);
  }

  /** Peint les transitions de brouillard (appelé avec les tuiles changées). */
  updateFogTiles(map, tiles) {
    if (!this.fogCv || !tiles?.length) return;
    const ctx = this.fogCv.getContext('2d');
    const w = map.w;
    for (const idx of tiles) {
      const st = map.fog[(idx / w) | 0][idx % w];
      const last = this.lastFog[idx];
      if (st === last) continue;
      const x = idx % w, y = (idx / w) | 0;
      if (st === 2) {
        ctx.clearRect(x, y, 1, 1);
      } else { // 1 = exploré (assombri), 0 = inconnu (opaque)
        ctx.fillStyle = st === 1 ? 'rgba(4,6,8,0.78)' : 'rgba(4,6,8,0.97)';
        ctx.fillRect(x, y, 1, 1);
      }
      this.lastFog[idx] = st;
    }
  }

  updateSelf(me) {
    const hp = Math.max(0, me.hp / me.maxHp * 100);
    if (Math.abs(hp - this.c.hp) > 0.4) {
      this.c.hp = hp;
      this.hpFill.style.width = `${hp}%`;
    }
    const armor = Math.max(0, me.armor);
    if (armor !== this.c.armor) {
      this.c.armor = armor;
      this.armorFill.style.width = `${armor}%`;
    }
    if (this.c.dead !== me.alive) {
      this.c.dead = me.alive;
      this.deadOverlay.classList.toggle('hidden', !!me.alive);
    }
    const status = me.repairing ? '🔧 ' + t('interact_repair') + '…' : '';
    if (status !== this.c.status) {
      this.c.status = status;
      this.status.textContent = status;
      this.status.className = status ? 'hud-status evac' : 'hud-status';
    }
  }

  updateSnap(snap, cfg, lang) {
    const me = snap.me;
    this.updateSelf(me);
    if (snap.alive !== this.c.alive) {
      this.c.alive = snap.alive;
      this.alive.textContent = snap.alive;
    }
    if (snap.progress !== this.c.progress) {
      this.c.progress = snap.progress;
      this.progressFill.style.width = `${snap.progress}%`;
    }
    // chrono de la partie (string cachée)
    const left = Math.max(0, snap.remain ?? 0);
    const str = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    if (str !== this.c.timer) {
      this.c.timer = str;
      this.timer.textContent = str;
      this.timer.classList.toggle('danger', left <= 30);
    }
    const lastAlive = snap.me.alive && snap.alive <= 2 ? '⚔ ' + t('last_alive_hint') : '';
    if (lastAlive !== this.c.status) {
      this.c.status = lastAlive;
      this.status.textContent = lastAlive;
      this.status.className = lastAlive ? 'hud-status rad-warn' : 'hud-status';
    }
  }

  pushKill(text) {
    const el = h('div', { class: 'kf' }, text);
    this.killfeed.append(el);
    setTimeout(() => el.remove(), 5200);
    while (this.killfeed.children.length > 5) this.killfeed.firstChild.remove();
  }

  /** Mini-carte : compose base cuite + fog incrémental + stations + joueur. */
  drawMinimap(map, selfPos, stations, snap) {
    if (!this.baseCv) this.setMap(map);
    const ctx = this.minimapCtx || (this.minimapCtx = this.minimapCanvas.getContext('2d'));
    const w = this.minimapCanvas.width, hgt = this.minimapCanvas.height;
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#07090b';
    ctx.fillRect(0, 0, w, hgt);
    ctx.drawImage(this.baseCv, 0, 0, w, hgt);
    ctx.drawImage(this.fogCv, 0, 0, w, hgt);
    const sx = w / map.w, sy = hgt / map.h;
    // stations connues (peu nombreuses → boucle directe)
    for (const st of stations) {
      const fstate = map.fogState(st.x, st.y);
      if (fstate === 0) continue;
      const snapSt = snap?.stations?.find(s => s.id === st.id);
      ctx.fillStyle = snapSt?.done ? '#3e7a35' : (snapSt?.progress > 0 ? '#ffd97a' : '#ff5d5d');
      ctx.fillRect(st.x * sx - 1.5, st.y * sy - 1.5, 4, 4);
    }
    // joueur
    if (selfPos) {
      ctx.fillStyle = '#7fff6a';
      ctx.fillRect(selfPos.x * sx - 2, selfPos.y * sy - 2, 5, 5);
    }
  }
}
