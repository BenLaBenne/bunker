<<<<<<< HEAD
// src/ui/TaskMap.js — Carte des stations façon Among Us : bunker vu de dessus,
// emplacements des stations de réparation (état + progression), murs,
// position du joueur, progression globale.
import { h, clear } from './dom.js';
import { t } from './i18n.js';

=======
// src/ui/TaskMap.js — Carte des tâches façon Among Us : map vue de dessus par
// étage, emplacements des tâches (état + progression), escaliers, zone d'évac,
// position du joueur, progression globale du bunker.
import { h, clear } from './dom.js';
import { t } from './i18n.js';

const TILE_COLORS = {
  '#': '#8a3f2b', ' ': '#140e0a', '.': '#c98e57', 'p': '#9c6b4f', 'g': '#b98f3c',
  'h': '#5a5030', 'd': '#5a666e', 'e': '#2c6a36'
};

>>>>>>> 2813e395a151f2426e59f202e939971cf129ee40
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
<<<<<<< HEAD
=======
    this.floor = 0;
>>>>>>> 2813e395a151f2426e59f202e939971cf129ee40
    this.map = null;
    this.build();
  }

  build() {
    const head = h('div', { class: 'tm-head' },
<<<<<<< HEAD
      h('h2', {}, '🔧 ', t('stations_label')),
=======
      h('h2', {}, '🗺 ', t('tasks_label')),
      this.floorTabs = h('div', { class: 'tm-floor-tabs' }),
>>>>>>> 2813e395a151f2426e59f202e939971cf129ee40
      h('div', { class: 'grow' }),
      h('div', { class: 'col' },
        h('div', { class: 'hud-progress-label' }, 'BUNKER'),
        this.globalProgress = h('div', { class: 'progressbar', style: { width: '160px' } }, this.progressFill = h('div'))
      ),
      h('button', { class: 'btn small', onclick: () => this.hide() }, '✕ ', t('close'))
    );
    const body = h('div', { class: 'tm-body' },
<<<<<<< HEAD
      h('div', { class: 'tm-canvas-wrap' }, this.canvas = h('canvas', { width: 720, height: 520 })),
      this.taskList = h('div', { class: 'tm-list' })
    );
    const legend = h('div', { class: 'tm-legend' },
      h('span', { style: { color: '#ff5d5d' } }, t('stations_label')),
      h('span', { style: { color: '#ffd97a' } }, t('in_progress')),
      h('span', { style: { color: '#3e7a35' } }, t('done'))
=======
      h('div', { class: 'tm-canvas-wrap' }, this.canvas = h('canvas', { width: 640, height: 460 })),
      this.taskList = h('div', { class: 'tm-list' })
    );
    const legend = h('div', { class: 'tm-legend' },
      h('span', { style: { color: '#ff5d5d' } }, t('tasks_label')),
      h('span', { style: { color: '#7fff6a' } }, t('evac_label')),
      h('span', { style: { color: '#6ad9ff' } }, t('stairs_label')),
      h('span', { style: { color: '#ffd97a' } }, 'En cours')
>>>>>>> 2813e395a151f2426e59f202e939971cf129ee40
    );
    this.root.append(head, body, legend);
    this.canvas.addEventListener('click', (e) => this.onCanvasClick(e));
  }

  show() { this.root.classList.remove('hidden'); this.draw(); }
  hide() { this.root.classList.add('hidden'); this.cb.onClose?.(); }
  get isOpen() { return !this.root.classList.contains('hidden'); }

  setMap(map) {
    this.map = map;
<<<<<<< HEAD
=======
    this.floor = 0;
    this.rebuildTabs();
  }

  rebuildTabs() {
    clear(this.floorTabs);
    this.map.floors.forEach((f, i) => {
      const label = (this.lang === 'en' ? f.name_en : f.name) || `E${i}`;
      this.floorTabs.append(h('button', {
        class: `btn small ${i === this.floor ? 'primary' : ''}`,
        onclick: () => { this.floor = i; this.rebuildTabs(); this.draw(); }
      }, label));
    });
>>>>>>> 2813e395a151f2426e59f202e939971cf129ee40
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
<<<<<<< HEAD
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
=======
    ctx.fillStyle = '#140e0a';
    ctx.fillRect(0, 0, W, H);
    const fog = map.fog;
    for (let y = 0; y < map.h; y++) {
      for (let x = 0; x < map.w; x++) {
        const state = fog[this.floor]?.[y]?.[x] ?? 0;
        if (state === 0) continue;
        const ch = map.tile(this.floor, x, y);
        let color = TILE_COLORS[ch] || '#c98e57';
        if (state === 1) color = dimHex(color);
        ctx.fillStyle = color;
        ctx.fillRect(x * sx, y * sy, Math.ceil(sx), Math.ceil(sy));
        // escaliers
        if (state === 2) {
          const st = map.stairAt(this.floor, x, y);
          if (st) {
            ctx.fillStyle = st.dir === 'up' ? '#6ad9ff' : '#3a8fb0';
            ctx.fillRect(x * sx + 2, y * sy + 2, sx - 4, sy - 4);
            ctx.fillStyle = '#050705';
            ctx.font = `${Math.min(sx, sy) * 0.8}px sans-serif`;
            ctx.textAlign = 'center';
            ctx.fillText(st.dir === 'up' ? '▲' : '▼', x * sx + sx / 2, y * sy + sy / 2 + 3);
          }
        }
      }
    }
    // tâches (visibles si explorées)
    for (const task of map.tasks) {
      if (task.floor !== this.floor) continue;
      const state = fog[task.floor]?.[task.y]?.[task.x] ?? 0;
      if (state === 0) continue;
      const snapTask = this.lastSnap?.tasks?.find(tk => tk.id === task.id);
      const done = snapTask?.done;
      const inProgress = (snapTask?.progress || 0) > 0 && !done;
      const color = done ? '#3e7a35' : inProgress ? '#ffd97a' : '#ff5d5d';
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(task.x * sx + sx / 2, task.y * sy + sy / 2, Math.min(sx, sy) * 0.42, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#050705';
      ctx.stroke();
      if (inProgress) {
        ctx.strokeStyle = '#050705';
        ctx.beginPath();
        ctx.arc(task.x * sx + sx / 2, task.y * sy + sy / 2, Math.min(sx, sy) * 0.3, -Math.PI / 2, -Math.PI / 2 + (snapTask.progress || 0) * Math.PI * 2);
        ctx.strokeStyle = '#050705';
>>>>>>> 2813e395a151f2426e59f202e939971cf129ee40
        ctx.stroke();
      }
    }
    // joueur
<<<<<<< HEAD
    if (this.selfPos) {
=======
    if (this.selfPos && this.selfPos.floor === this.floor) {
>>>>>>> 2813e395a151f2426e59f202e939971cf129ee40
      ctx.fillStyle = '#7fff6a';
      ctx.beginPath();
      ctx.arc(this.selfPos.x * sx, this.selfPos.y * sy, 5, 0, Math.PI * 2);
      ctx.fill();
<<<<<<< HEAD
      ctx.strokeStyle = '#07090b';
=======
      ctx.strokeStyle = '#050705';
>>>>>>> 2813e395a151f2426e59f202e939971cf129ee40
      ctx.stroke();
    }
    this.drawTaskList();
  }

  drawTaskList() {
    clear(this.taskList);
    if (!this.map) return;
<<<<<<< HEAD
    for (const st of this.map.stations) {
      const snapSt = this.lastSnap?.stations?.find(s => s.id === st.id);
      const name = this.lang === 'en' ? st.name_en : (st.name || st.id);
      const el = h('div', { class: `tm-task ${snapSt?.done ? 'done' : ''}`, onclick: () => this.cb.onTaskClick?.(st) },
        h('div', {}, snapSt?.done ? '✅' : (snapSt?.progress > 0 ? '🔧' : '🎯')),
        h('div', { class: 'grow' },
          h('div', { style: { fontWeight: 700, fontSize: '13px' } }, `${name} (${st.weight}%)`),
          h('div', { class: 'muted' }, `${st.x},${st.y} · ${Math.round((snapSt?.progress || 0) * 100)}%`),
          h('div', { class: 'tm-bar' }, h('div', { style: { width: `${(snapSt?.progress || 0) * 100}%`, height: '100%', background: '#7fff6a' } }))
=======
    for (const task of this.map.tasks) {
      const snapTask = this.lastSnap?.tasks?.find(tk => tk.id === task.id);
      if (!snapTask) continue;
      const name = this.lang === 'en' ? task.name_en : (task.name || task.id);
      const el = h('div', { class: `tm-task ${snapTask.done ? 'done' : ''}`, onclick: () => this.cb.onTaskClick?.(task) },
        h('div', {}, snapTask.done ? '✅' : task.floor === this.selfPos?.floor ? '🎯' : '⬆'),
        h('div', { class: 'grow' },
          h('div', { style: { fontWeight: 700, fontSize: '13px' } }, name),
          h('div', { class: 'muted' }, `E${task.floor} · ${task.x},${task.y}`),
          h('div', { class: 'tm-bar' }, h('div', { style: { width: `${(snapTask.progress || 0) * 100}%`, height: '100%', background: '#7fff6a' } }))
>>>>>>> 2813e395a151f2426e59f202e939971cf129ee40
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
<<<<<<< HEAD
    const st = this.map.stations.find(s => Math.abs(s.x - gx) <= 1 && Math.abs(s.y - gy) <= 1);
    if (st) this.cb.onTaskClick?.(st);
=======
    const task = this.map.tasks.find(tk => tk.floor === this.floor && Math.abs(tk.x - gx) <= 1 && Math.abs(tk.y - gy) <= 1);
    if (task) this.cb.onTaskClick?.(task);
>>>>>>> 2813e395a151f2426e59f202e939971cf129ee40
  }
}
