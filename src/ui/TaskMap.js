// src/ui/TaskMap.js — Carte des stations façon Among Us : bunker vu de dessus,
// emplacements des stations de réparation (état + progression), murs,
// position du joueur, progression globale.
import { h, clear } from './dom.js';
import { t } from './i18n.js';

function dimHex(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.round(((n >> 16) & 255) * 0.42), g = Math.round(((n >> 8) & 255) * 0.42), b = Math.round((n & 255) * 0.42);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

export class TaskMap {
  constructor(root, callbacks) {
    this.root = h('div', { class: 'taskmap-overlay hidden' });
    root.append(this.root);
    this.cb = callbacks;
    this.map = null;
    this.build();
  }

  build() {
    const head = h('div', { class: 'tm-head' },
      h('h2', {}, '🔧 ', t('stations_label')),
      h('div', { class: 'grow' }),
      h('div', { class: 'col' },
        h('div', { class: 'hud-progress-label' }, 'BUNKER'),
        this.globalProgress = h('div', { class: 'progressbar', style: { width: '160px' } }, this.progressFill = h('div'))
      ),
      h('button', { class: 'btn small', onclick: () => this.hide() }, '✕ ', t('close'))
    );
    const body = h('div', { class: 'tm-body' },
      h('div', { class: 'tm-canvas-wrap' }, this.canvas = h('canvas', { width: 720, height: 520 })),
      this.taskList = h('div', { class: 'tm-list' })
    );
    const legend = h('div', { class: 'tm-legend' },
      h('span', { style: { color: '#ff5d5d' } }, t('stations_label')),
      h('span', { style: { color: '#ffd97a' } }, t('in_progress')),
      h('span', { style: { color: '#3e7a35' } }, t('done'))
    );
    this.root.append(head, body, legend);
    this.canvas.addEventListener('click', (e) => this.onCanvasClick(e));
  }

  show() { this.root.classList.remove('hidden'); this.draw(); }
  hide() { this.root.classList.add('hidden'); this.cb.onClose?.(); }
  get isOpen() { return !this.root.classList.contains('hidden'); }

  setMap(map) {
    this.map = map;
  }

  updateSnap(map, snap, selfPos, lang) {
    this.map = map;
    this.lang = lang;
    if (snap) {
      this.progressFill.style.width = `${snap.progress}%`;
      this.lastSnap = snap;
      this.selfPos = selfPos;
    }
    if (this.isOpen) this.draw();
  }

  draw() {
    const map = this.map;
    if (!map) return;
    const ctx = this.canvas.getContext('2d');
    const W = this.canvas.width, H = this.canvas.height;
    const sx = W / map.w, sy = H / map.h;
    ctx.fillStyle = '#07090b';
    ctx.fillRect(0, 0, W, H);
    // sols
    for (let y = 0; y < map.h; y++) {
      for (let x = 0; x < map.w; x++) {
        const fstate = map.fogState(x, y);
        if (fstate === 0) continue;
        const ch = map.tile(x, y);
        let color = '#3a4449';
        if (ch === 'c') color = '#45433c';
        else if (ch === 'g') color = '#2e383d';
        else if (ch === 'x') color = '#5a5030';
        if (fstate === 1) color = dimHex(color);
        ctx.fillStyle = color;
        ctx.fillRect(x * sx, y * sy, Math.ceil(sx), Math.ceil(sy));
      }
    }
    // murs-lignes
    ctx.strokeStyle = 'rgba(210,225,235,0.6)';
    ctx.lineWidth = Math.max(1.5, Math.min(sx, sy) * 0.22);
    for (const [x1, y1, x2, y2] of map.segments) {
      ctx.beginPath();
      ctx.moveTo(x1 * sx, y1 * sy);
      ctx.lineTo(x2 * sx, y2 * sy);
      ctx.stroke();
    }
    // stations
    for (const st of map.stations) {
      const fstate = map.fogState(st.x, st.y);
      if (fstate === 0) continue;
      const snapSt = this.lastSnap?.stations?.find(s => s.id === st.id);
      const done = snapSt?.done;
      const inProgress = (snapSt?.progress || 0) > 0 && !done;
      const color = done ? '#3e7a35' : inProgress ? '#ffd97a' : '#ff5d5d';
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(st.x * sx + sx / 2, st.y * sy + sy / 2, Math.min(sx, sy) * 0.42, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#07090b';
      ctx.lineWidth = 2;
      ctx.stroke();
      if (inProgress) {
        ctx.beginPath();
        ctx.arc(st.x * sx + sx / 2, st.y * sy + sy / 2, Math.min(sx, sy) * 0.62,
          -Math.PI / 2, -Math.PI / 2 + (snapSt.progress || 0) * Math.PI * 2);
        ctx.strokeStyle = '#ffd97a';
        ctx.stroke();
      }
    }
    // joueur
    if (this.selfPos) {
      ctx.fillStyle = '#7fff6a';
      ctx.beginPath();
      ctx.arc(this.selfPos.x * sx, this.selfPos.y * sy, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#07090b';
      ctx.stroke();
    }
    this.drawTaskList();
  }

  drawTaskList() {
    clear(this.taskList);
    if (!this.map) return;
    for (const st of this.map.stations) {
      const snapSt = this.lastSnap?.stations?.find(s => s.id === st.id);
      const name = this.lang === 'en' ? st.name_en : (st.name || st.id);
      const el = h('div', { class: `tm-task ${snapSt?.done ? 'done' : ''}`, onclick: () => this.cb.onTaskClick?.(st) },
        h('div', {}, snapSt?.done ? '✅' : (snapSt?.progress > 0 ? '🔧' : '🎯')),
        h('div', { class: 'grow' },
          h('div', { style: { fontWeight: 700, fontSize: '13px' } }, `${name} (${st.weight}%)`),
          h('div', { class: 'muted' }, `${st.x},${st.y} · ${Math.round((snapSt?.progress || 0) * 100)}%`),
          h('div', { class: 'tm-bar' }, h('div', { style: { width: `${(snapSt?.progress || 0) * 100}%`, height: '100%', background: '#7fff6a' } }))
        )
      );
      this.taskList.append(el);
    }
  }

  onCanvasClick(e) {
    if (!this.map) return;
    const rect = this.canvas.getBoundingClientRect();
    const scale = this.canvas.width / rect.width;
    const cx = (e.clientX - rect.left) * scale;
    const cy = (e.clientY - rect.top) * scale;
    const sx = this.canvas.width / this.map.w, sy = this.canvas.height / this.map.h;
    const gx = Math.floor(cx / sx), gy = Math.floor(cy / sy);
    const st = this.map.stations.find(s => Math.abs(s.x - gx) <= 1 && Math.abs(s.y - gy) <= 1);
    if (st) this.cb.onTaskClick?.(st);
  }
}
