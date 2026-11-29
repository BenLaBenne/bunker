// src/game/MapEditor.js — Éditeur de maps FORMAT 2 (un étage, style Among Us) :
//  - Outil MUR-LINE (privilégié) : glisser entre 2 POINTS de la grille pour poser
//    une cloison fine ; les portes sont simplement des trous dans la cloison.
//  - Outil MUR-BLOC : cellules pleines.
//  - Outil SOL : peint le sol (métal / béton / caillebotis / danger / vide).
//    Les murs du périmètre sont générés AUTOMATIQUEMENT autour du sol peint.
//  - Outil STATION (poids normalisés à 100), SPAWN, GOMME.
//  - Taille libre (8..200), zoom/pan, export/import JSON, test contre les bots.
import { h, clear, toast } from '../ui/dom.js';
import { t } from '../ui/i18n.js';
import { audio } from '../audio/AudioManager.js';

const STATION_TYPES = ['reactor', 'cooling', 'security', 'generator', 'fuse', 'ventilation', 'filter', 'pump', 'antenna'];
const FLOOR_OPTS = [
  ['m', '▦ Métal'], ['c', '▤ Béton'], ['g', '☰ Caillebotis'], ['x', '⚠ Danger'], [' ', '◻ Vide']
];
const MIN_Z = 12, MAX_Z = 44;

export class MapEditor {
  /**
   * @param root élément DOM hôte
   * @param opts { load() → {id,name,data}, save(payload) → Promise, onPlay({mapId,test}), onExit() }
   */
  constructor(root, opts) {
    this.root = root;
    this.opts = opts;
    this.tool = 'floor';
    this.floorCh = 'm';
    this.stationType = 'generator';
    this.zoom = 22;
    this.pan = { x: 0, y: 0 };
    this.drag = null;         // {mode, ...}
    this.hover = null;        // {gx,gy}
    this.manualLines = [];    // cloisons dessinées à la main
    this.data = null;
    this.mapId = null;
    this.name = '';
    this.__mouseUpHandler = null;
    this.load();
  }

  async load() {
    const m = await this.opts.load();
    this.mapId = m.id;
    this.name = m.name;
    const d = m.data;
    if (!d || d.format !== 2) {
      toast('Map invalide (format 2 attendu)', 'error');
      return;
    }
    this.data = {
      format: 2, w: d.w, h: d.h, chronoS: d.chronoS || 360,
      floorGrid: (d.floorGrid || []).map(r => String(r)),
      walls: { lines: [], blocks: (d.walls?.blocks || []).map(b => [b[0] | 0, b[1] | 0]) },
      stations: (d.stations || []).map(s => ({ ...s })),
      spawns: (d.spawns || []).map(s => ({ x: s.x | 0, y: s.y | 0 }))
    };
    // cloisons manuelles : celles fournies dans walls.manual, sinon heuristique
    // (arête dont les DEUX cellules adjacentes sont peintes = cloison intérieure)
    let manual = d.walls?.manual;
    if (!Array.isArray(manual)) {
      manual = (d.walls?.lines || []).filter(s => {
        const [x1, y1, x2, y2] = s;
        if (x1 === x2) return this.painted(x1 - 1, Math.min(y1, y2)) && this.painted(x1, Math.min(y1, y2));
        return this.painted(Math.min(x1, x2), y1 - 1) && this.painted(Math.min(x1, x2), y1);
      });
    }
    this.manualLines = manual.map(s => [s[0] | 0, s[1] | 0, s[2] | 0, s[3] | 0]);
    this.render();
    this.fit();
  }

  painted(x, y) {
    const { w, h, floorGrid } = this.data;
    if (x < 0 || y < 0 || x >= w || y >= h) return false;
    return (floorGrid[y]?.[x] ?? ' ') !== ' ';
  }

  /* ---------------- outline automatique ---------------- */

  autoLines() {
    const { w, h, floorGrid } = this.data;
    const out = [];
    const p = (x, y) => x >= 0 && y >= 0 && x < w && y < h && (floorGrid[y]?.[x] ?? ' ') !== ' ';
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (!p(x, y)) continue;
      if (!p(x - 1, y)) out.push([x, y, x, y + 1]);
      if (!p(x + 1, y)) out.push([x + 1, y, x + 1, y + 1]);
      if (!p(x, y - 1)) out.push([x, y, x + 1, y]);
      if (!p(x, y + 1)) out.push([x, y + 1, x + 1, y + 1]);
    }
    return this.mergeLines(out);
  }

  mergeLines(segs) {
    const v = new Map(), hh = new Map();
    for (const [x1, y1, x2, y2] of segs) {
      if (x1 === x2) {
        if (!v.has(x1)) v.set(x1, []);
        v.get(x1).push([Math.min(y1, y2), Math.max(y1, y2)]);
      } else {
        if (!hh.has(y1)) hh.set(y1, []);
        hh.get(y1).push([Math.min(x1, x2), Math.max(x1, x2)]);
      }
    }
    const out = [];
    const merge2 = (list) => {
      list.sort((a, b) => a[0] - b[0]);
      const res = [];
      let cur = null;
      for (const r of list) {
        if (cur && r[0] <= cur[1]) cur[1] = Math.max(cur[1], r[1]);
        else { if (cur) res.push(cur); cur = [r[0], r[1]]; }
      }
      if (cur) res.push(cur);
      return res;
    };
    for (const [k, list] of v) for (const r of merge2(list)) out.push([k, r[0], k, r[1]]);
    for (const [k, list] of hh) for (const r of merge2(list)) out.push([r[0], k, r[1], k]);
    return out;
  }

  /** Lignes finales = outline auto + cloisons manuelles (dédupliquées). */
  finalLines() {
    const seen = new Set();
    const out = [];
    for (const s of [...this.autoLines(), ...this.manualLines]) {
      const k = s.join(',');
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(s);
    }
    return out;
  }

  buildExport() {
    return {
      ...this.data,
      walls: { lines: this.finalLines(), manual: this.manualLines, blocks: this.data.walls.blocks }
    };
  }

  /* ---------------- UI ---------------- */

  render() {
    clear(this.root);
    const wrap = h('div', { class: 'scene' });
    const topbar = h('div', { class: 'topbar' },
      h('div', { class: 'logo' }, '🗺 ' + t('my_maps')),
      h('input', {
        type: 'text', value: this.name, maxlength: 40, class: 'ed-name',
        oninput: (e) => { this.name = e.target.value; }
      }),
      h('div', { class: 'spacer' }),
      h('button', { class: 'btn small', onclick: () => this.importJson() }, '⤒ ' + t('import_json')),
      h('button', { class: 'btn small', onclick: () => this.exportJson() }, '⤓ ' + t('export_json')),
      h('button', { class: 'btn small', onclick: () => this.save(false) }, '💾'),
      h('button', { class: 'btn small primary', onclick: () => this.test() }, '▶ ' + t('play_bots')),
      h('button', { class: 'btn small', onclick: () => this.destroy() }, '←')
    );

    const editorWrap = h('div', { class: 'editor-wrap' });
    const side = h('div', { class: 'editor-side' });

    // ---- outils
    const TOOLS = [
      ['floor', '🟫 ' + t('tool_floor')], ['lines', '📏 ' + t('tool_lines')], ['blocks', '⬛ ' + t('tool_blocks')],
      ['station', '🔧 ' + t('tool_station')], ['spawn', '👤 ' + t('tool_spawn')], ['erase', '🧹 ' + t('tool_erase')]
    ];
    this.toolBtns = [];
    const toolRow = h('div', { class: 'col' });
    for (const [id, label] of TOOLS) {
      const btn = h('button', {
        class: `btn small ${this.tool === id ? 'primary' : ''}`,
        onclick: () => { this.tool = id; this.toolBtns.forEach(b => b.classList.remove('primary')); btn.classList.add('primary'); }
      }, label);
      this.toolBtns.push(btn);
      toolRow.append(btn);
    }

    // ---- sols
    const floorRow = h('div', { class: 'col' });
    this.floorBtns = [];
    for (const [ch, label] of FLOOR_OPTS) {
      const btn = h('button', {
        class: `btn small ${this.floorCh === ch ? 'primary' : ''}`,
        onclick: () => { this.floorCh = ch; this.floorBtns.forEach(b => b.classList.remove('primary')); btn.classList.add('primary'); }
      }, label);
      this.floorBtns.push(btn);
      floorRow.append(btn);
    }

    // ---- stations
    const stSel = h('select', {}, STATION_TYPES.map(tp => h('option', { value: tp }, tp)));
    stSel.addEventListener('change', () => { this.stationType = stSel.value; });

    // ---- taille + chrono
    this.wInput = h('input', { type: 'number', value: this.data.w, min: 8, max: 200, style: { width: '58px' } });
    this.hInput = h('input', { type: 'number', value: this.data.h, min: 8, max: 200, style: { width: '58px' } });
    this.chronoInput = h('input', { type: 'number', value: this.data.chronoS, min: 60, max: 1800, step: 30, style: { width: '70px' } });
    const resizeBtn = h('button', { class: 'btn small', onclick: () => this.resize() }, '⤢');

    this.stats = h('div', { class: 'muted', style: { marginTop: '6px' } });

    side.append(
      h('div', { class: 'panel' }, h('h3', {}, '🛠 Outils'), toolRow),
      h('div', { class: 'panel' }, h('h3', {}, t('tool_floor')), floorRow),
      h('div', { class: 'panel' },
        h('h3', {}, '🔧 ' + t('tool_station')),
        stSel,
        h('div', { class: 'muted', style: { marginTop: '4px' } }, t('ed_weight') + ' : ', this.weightSpan = h('span', {}, '—'))),
      h('div', { class: 'panel' },
        h('h3', {}, '⤢ Taille'),
        h('div', { class: 'row' }, this.wInput, this.hInput, resizeBtn),
        h('div', { class: 'row', style: { marginTop: '6px' } },
          h('label', { style: { fontSize: '12px' } }, t('chronos_label')), this.chronoInput)),
      h('div', { class: 'panel' }, h('h3', {}, 'Zoom'),
        h('input', {
          type: 'range', min: MIN_Z, max: MAX_Z, value: this.zoom,
          oninput: (e) => { this.zoom = parseInt(e.target.value, 10); this.draw(); }
        })),
      h('div', { class: 'panel' },
        this.stats,
        h('div', { class: 'muted', style: { fontSize: '12px', lineHeight: 1.5, marginTop: '6px' } }, t('ed_hint')))
    );

    // ---- canvas (dimensionné à son conteneur)
    const canvasWrap = h('div', { class: 'editor-canvas-wrap', style: { overflow: 'hidden', flex: '1' } });
    this.canvas = h('canvas', { width: 1200, height: 700 });
    canvasWrap.append(this.canvas);
    editorWrap.append(side, h('div', { class: 'editor-main' }, canvasWrap));
    wrap.append(topbar, editorWrap);
    this.root.append(wrap);

    // taille réelle du conteneur (2x pour la netteté au devicePixelRatio)
    requestAnimationFrame(() => {
      const r = canvasWrap.getBoundingClientRect();
      if (r.width > 40 && r.height > 40) {
        this.canvas.width = Math.floor(r.width);
        this.canvas.height = Math.floor(r.height);
        this.fit();
      }
    });

    this.bindCanvas();
    this.updateStats();
    this.draw();
  }

  updateStats() {
    const nSt = this.data.stations.length;
    const nSp = this.data.spawns.length;
    const per = nSt ? Math.round(100 / nSt * 10) / 10 : 0;
    if (this.weightSpan) this.weightSpan.textContent = nSt ? `${per}% × ${nSt} = 100` : '—';
    if (this.stats) this.stats.textContent = `🔧 ${nSt} station(s) · 👤 ${nSp} spawn(s) · 📏 ${this.manualLines.length} cloison(s)`;
  }

  destroy() {
    if (this.__mouseUpHandler) {
      window.removeEventListener('mouseup', this.__mouseUpHandler);
      this.__mouseUpHandler = null;
    }
    this.root.innerHTML = '';
    this.opts.onExit?.();
  }

  bindCanvas() {
    const cv = this.canvas;
    const pos = (e) => {
      const r = cv.getBoundingClientRect();
      return { x: (e.clientX - r.left) * (cv.width / r.width), y: (e.clientY - r.top) * (cv.height / r.height) };
    };
    const toCell = (p) => ({
      gx: Math.floor((p.x - this.pan.x) / this.zoom),
      gy: Math.floor((p.y - this.pan.y) / this.zoom)
    });
    const toPoint = (p) => ({
      x: Math.round((p.x - this.pan.x) / this.zoom),
      y: Math.round((p.y - this.pan.y) / this.zoom)
    });

    cv.addEventListener('contextmenu', (e) => e.preventDefault());
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      const dir = e.deltaY > 0 ? -1 : 1;
      const nz = Math.max(MIN_Z, Math.min(MAX_Z, this.zoom + dir * 3));
      const p = pos(e);
      this.pan.x = p.x - (p.x - this.pan.x) * (nz / this.zoom);
      this.pan.y = p.y - (p.y - this.pan.y) * (nz / this.zoom);
      this.zoom = nz;
      this.draw();
    }, { passive: false });

    cv.addEventListener('mousedown', (e) => {
      if (e.button === 1 || e.button === 2 || e.shiftKey) {
        this.drag = { mode: 'pan', sx: e.clientX, sy: e.clientY, px: this.pan.x, py: this.pan.y };
        return;
      }
      const p = pos(e);
      if (this.tool === 'floor') {
        const c = toCell(p);
        this.drag = { mode: 'floor', value: this.floorCh, paintedKeys: new Set() };
        this.paintFloor(c.gx, c.gy);
      } else if (this.tool === 'blocks') {
        const c = toCell(p);
        this.drag = { mode: 'blocks' };
        this.paintBlock(c.gx, c.gy, true);
      } else if (this.tool === 'lines') {
        const pt = toPoint(p);
        this.drag = { mode: 'line', x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y };
      } else if (this.tool === 'station') {
        const c = toCell(p);
        this.toggleStation(c.gx, c.gy);
      } else if (this.tool === 'spawn') {
        const c = toCell(p);
        this.toggleSpawn(c.gx, c.gy);
      } else if (this.tool === 'erase') {
        const c = toCell(p);
        this.drag = { mode: 'erase', value: ' ' };
        this.erase(c.gx, c.gy, p);
      }
      this.draw();
    });
    cv.addEventListener('mousemove', (e) => {
      const p = pos(e);
      const c = toCell(p);
      this.hover = c;
      if (!this.drag) { this.draw(); return; }
      if (this.drag.mode === 'pan') {
        this.pan.x = this.drag.px + (e.clientX - this.drag.sx);
        this.pan.y = this.drag.py + (e.clientY - this.drag.sy);
      } else if (this.drag.mode === 'floor' || this.drag.mode === 'erase') {
        this.paintFloor(c.gx, c.gy);
      } else if (this.drag.mode === 'blocks') {
        this.paintBlock(c.gx, c.gy, true);
      } else if (this.drag.mode === 'line') {
        const pt = toPoint(p);
        if (Math.abs(pt.x - this.drag.x1) >= Math.abs(pt.y - this.drag.y1)) { this.drag.x2 = pt.x; this.drag.y2 = this.drag.y1; }
        else { this.drag.x2 = this.drag.x1; this.drag.y2 = pt.y; }
      }
      this.draw();
    });
    this.__mouseUpHandler = () => {
      if (this.drag?.mode === 'line') {
        const { x1, y1, x2, y2 } = this.drag;
        if ((x1 !== x2 || y1 !== y2) && this.inBounds(x1, y1) && this.inBounds(x2, y2)) {
          this.manualLines.push([x1, y1, x2, y2]);
          this.updateStats();
        }
      }
      if (this.drag) { this.drag = null; this.draw(); }
    };
    window.addEventListener('mouseup', this.__mouseUpHandler);
    cv.addEventListener('mouseleave', () => { this.hover = null; });
  }

  inBounds(x, y) {
    return x >= 0 && y >= 0 && x <= this.data.w && y <= this.data.h;
  }

  paintFloor(gx, gy) {
    const { w, floorGrid } = this.data;
    if (gx < 0 || gy < 0 || gx >= w || gy >= this.data.h) return;
    const key = `${gx},${gy}`;
    if (this.drag?.paintedKeys?.has(key)) return;
    this.drag?.paintedKeys?.add(key);
    const row = String(floorGrid[gy] || '');
    const padded = (row + ' '.repeat(w)).slice(0, w);
    floorGrid[gy] = padded.slice(0, gx) + this.drag.value + padded.slice(gx + 1);
  }

  paintBlock(gx, gy, add) {
    if (!this.inBoundsCell(gx, gy)) return;
    const { walls } = this.data;
    const idx = walls.blocks.findIndex(b => b[0] === gx && b[1] === gy);
    if (add && idx === -1) walls.blocks.push([gx, gy]);
    if (!add && idx !== -1) walls.blocks.splice(idx, 1);
  }

  inBoundsCell(x, y) { return x >= 0 && y >= 0 && x < this.data.w && y < this.data.h; }

  toggleStation(gx, gy) {
    if (!this.painted(gx, gy)) { toast('Placez les stations sur du sol', 'error'); return; }
    const i = this.data.stations.findIndex(s => s.x === gx && s.y === gy);
    if (i !== -1) this.data.stations.splice(i, 1);
    else this.data.stations.push({
      id: `st_${this.stationType}_${Date.now().toString(36)}`, type: this.stationType,
      x: gx, y: gy, duration: 6, weight: 0,
      name: this.stationType, name_en: this.stationType
    });
    this.updateStats();
    audio.play('click');
  }

  toggleSpawn(gx, gy) {
    if (!this.painted(gx, gy)) { toast('Placez les spawns sur du sol', 'error'); return; }
    const i = this.data.spawns.findIndex(s => s.x === gx && s.y === gy);
    if (i !== -1) this.data.spawns.splice(i, 1);
    else this.data.spawns.push({ x: gx, y: gy });
    this.updateStats();
    audio.play('click');
  }

  erase(gx, gy, p) {
    let done = false;
    let i = this.data.stations.findIndex(s => s.x === gx && s.y === gy);
    if (i !== -1) { this.data.stations.splice(i, 1); done = true; }
    i = this.data.spawns.findIndex(s => s.x === gx && s.y === gy);
    if (i !== -1) { this.data.spawns.splice(i, 1); done = true; }
    const z = this.zoom;
    for (let k = this.manualLines.length - 1; k >= 0; k--) {
      const [x1, y1, x2, y2] = this.manualLines[k];
      if (segHit(p.x, p.y, x1 * z + this.pan.x, y1 * z + this.pan.y, x2 * z + this.pan.x, y2 * z + this.pan.y, z * 0.3)) {
        this.manualLines.splice(k, 1); done = true;
      }
    }
    i = this.data.walls.blocks.findIndex(b => b[0] === gx && b[1] === gy);
    if (i !== -1) { this.data.walls.blocks.splice(i, 1); done = true; }
    if (!done) this.paintFloor(gx, gy);
    this.updateStats();
  }

  resize() {
    const nw = Math.max(8, Math.min(200, parseInt(this.wInput.value, 10) || this.data.w));
    const nh = Math.max(8, Math.min(200, parseInt(this.hInput.value, 10) || this.data.h));
    this.data.w = nw; this.data.h = nh;
    this.data.floorGrid = this.data.floorGrid.map(r => (String(r) + ' '.repeat(nw)).slice(0, nw)).slice(0, nh);
    while (this.data.floorGrid.length < nh) this.data.floorGrid.push(' '.repeat(nw));
    this.data.walls.blocks = this.data.walls.blocks.filter(b => b[0] < nw && b[1] < nh);
    this.data.stations = this.data.stations.filter(s => s.x < nw && s.y < nh);
    this.data.spawns = this.data.spawns.filter(s => s.x < nw && s.y < nh);
    this.fit();
  }

  fit() {
    if (!this.data || !this.canvas) return;
    const cw = this.canvas.width, ch = this.canvas.height;
    this.zoom = Math.max(MIN_Z, Math.min(MAX_Z, Math.floor(Math.min(cw / (this.data.w + 2), ch / (this.data.h + 2)))));
    this.pan.x = Math.floor((cw - this.data.w * this.zoom) / 2);
    this.pan.y = Math.floor((ch - this.data.h * this.zoom) / 2);
    this.draw();
  }

  /* ---------------- rendu canvas ---------------- */

  draw() {
    if (!this.data || !this.canvas) return;
    const cv = this.canvas, ctx = cv.getContext('2d');
    const Z = this.zoom, P = this.pan;
    ctx.fillStyle = '#0a0d0f';
    ctx.fillRect(0, 0, cv.width, cv.height);
    const { w, h, floorGrid } = this.data;
    const blocks = new Set(this.data.walls.blocks.map(b => `${b[0]},${b[1]}`));
    const FLOOR_COLORS = { m: '#3a4449', c: '#45433c', g: '#2e383d', x: '#5a5030' };
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const ch = (floorGrid[y] || '')[x] ?? ' ';
        const sx = P.x + x * Z, sy = P.y + y * Z;
        if (ch !== ' ') {
          ctx.fillStyle = FLOOR_COLORS[ch] || '#3a4449';
          ctx.fillRect(sx + 0.5, sy + 0.5, Z - 1, Z - 1);
        }
        if (blocks.has(`${x},${y}`)) {
          ctx.fillStyle = '#20262b';
          ctx.fillRect(sx + 0.5, sy + 0.5, Z - 1, Z - 1);
          ctx.strokeStyle = '#39434b';
          ctx.strokeRect(sx + 2, sy + 2, Z - 4, Z - 4);
        }
      }
    }
    // grille
    ctx.strokeStyle = 'rgba(127,200,255,0.08)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= w; x++) { ctx.beginPath(); ctx.moveTo(P.x + x * Z, P.y); ctx.lineTo(P.x + x * Z, P.y + h * Z); ctx.stroke(); }
    for (let y = 0; y <= h; y++) { ctx.beginPath(); ctx.moveTo(P.x, P.y + y * Z); ctx.lineTo(P.x + w * Z, P.y + y * Z); ctx.stroke(); }
    // murs auto (périmètre) : acier clair
    ctx.lineCap = 'round';
    for (const [x1, y1, x2, y2] of this.autoLines()) {
      ctx.strokeStyle = '#5c6c78';
      ctx.lineWidth = Math.max(3, Z * 0.16);
      ctx.beginPath(); ctx.moveTo(P.x + x1 * Z, P.y + y1 * Z); ctx.lineTo(P.x + x2 * Z, P.y + y2 * Z); ctx.stroke();
    }
    // cloisons manuelles : orange
    for (const [x1, y1, x2, y2] of this.manualLines) {
      ctx.strokeStyle = '#c95a3a';
      ctx.lineWidth = Math.max(3, Z * 0.16);
      ctx.beginPath(); ctx.moveTo(P.x + x1 * Z, P.y + y1 * Z); ctx.lineTo(P.x + x2 * Z, P.y + y2 * Z); ctx.stroke();
    }
    // préviewe de la cloison en cours
    if (this.drag?.mode === 'line') {
      ctx.strokeStyle = '#ffd97a';
      ctx.lineWidth = Math.max(3, Z * 0.16);
      ctx.beginPath();
      ctx.moveTo(P.x + this.drag.x1 * Z, P.y + this.drag.y1 * Z);
      ctx.lineTo(P.x + this.drag.x2 * Z, P.y + this.drag.y2 * Z);
      ctx.stroke();
    }
    // stations
    for (const st of this.data.stations) {
      const sx = P.x + st.x * Z, sy = P.y + st.y * Z;
      ctx.fillStyle = st.type === this.stationType ? '#ffd97a' : '#e07a3d';
      ctx.beginPath(); ctx.arc(sx + Z / 2, sy + Z / 2, Z * 0.34, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#10151a';
      ctx.font = `${Z * 0.42}px sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('🔧', sx + Z / 2, sy + Z / 2 + 1);
    }
    // spawns
    for (const sp of this.data.spawns) {
      const sx = P.x + sp.x * Z, sy = P.y + sp.y * Z;
      ctx.fillStyle = '#7fff6a';
      ctx.beginPath(); ctx.arc(sx + Z / 2, sy + Z / 2, Z * 0.26, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#10151a';
      ctx.font = `${Z * 0.32}px sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('👤', sx + Z / 2, sy + Z / 2 + 1);
    }
    // survol
    if (this.hover && this.hover.gx >= 0 && this.hover.gy >= 0 && this.hover.gx < w && this.hover.gy < h) {
      ctx.strokeStyle = 'rgba(255,255,255,0.5)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(P.x + this.hover.gx * Z, P.y + this.hover.gy * Z, Z, Z);
    }
    // info
    ctx.fillStyle = '#8fa392';
    ctx.font = '12px sans-serif';
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText(`${this.name || this.mapId} — ${w}×${h} — outil: ${this.tool} — zoom ${Z}px`, 10, 8);
  }

  /* ---------------- actions ---------------- */

  normalizeStations() {
    const n = this.data.stations.length;
    if (!n) return;
    const per = Math.round(100 / n);
    this.data.stations.forEach((s, i) => {
      s.weight = i === n - 1 ? 100 - per * (n - 1) : per;
    });
  }

  async save(publish) {
    this.normalizeStations();
    const d = this.buildExport();
    if (!d.stations.length) { toast(t('ed_needs_stations'), 'error'); return; }
    if (d.spawns.length < 2) { toast(t('ed_needs_spawns'), 'error'); return; }
    d.chronoS = Math.max(60, Math.min(1800, parseInt(this.chronoInput.value, 10) || 360));
    try {
      await this.opts.save({ name: this.name || 'Ma map', data: d, publish });
      audio.play('purchase');
      toast(publish ? t('ed_published') : t('ed_saved'));
    } catch (e) {
      toast(e.message || e.code || 'error', 'error');
    }
  }

  async test() {
    await this.save(false);
    this.opts.onPlay?.({ mapId: this.mapId, test: true });
  }

  exportJson() {
    this.normalizeStations();
    const blob = new Blob([JSON.stringify({ id: this.mapId, name: this.name, ...this.buildExport() }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(this.name || 'map').replace(/[^\w-]+/g, '_')}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  importJson() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const d = JSON.parse(String(reader.result));
          if (d.format !== 2) throw new Error('format 2 attendu');
          this.data = {
            format: 2, w: d.w, h: d.h, chronoS: d.chronoS || 360,
            floorGrid: (d.floorGrid || []).map(r => String(r)),
            walls: { lines: [], blocks: (d.walls?.blocks || []).map(b => [b[0] | 0, b[1] | 0]) },
            stations: (d.stations || []).map(s => ({ ...s })),
            spawns: (d.spawns || []).map(s => ({ x: s.x | 0, y: s.y | 0 }))
          };
          this.manualLines = (d.walls?.manual || []).map(s => [s[0] | 0, s[1] | 0, s[2] | 0, s[3] | 0]);
          if (typeof d.name === 'string' && d.name) this.name = d.name;
          this.updateStats();
          this.fit();
          toast('⤒ JSON importé — 💾 pour sauvegarder');
        } catch (e) {
          toast('JSON invalide : ' + e.message, 'error');
        }
      };
      reader.readAsText(file);
    };
    input.click();
  }
}

/** Distance point-segment < r ? */
function segHit(px, py, x1, y1, x2, y2, r) {
  const dx = x2 - x1, dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  let tt = l2 ? ((px - x1) * dx + (py - y1) * dy) / l2 : 0;
  tt = Math.max(0, Math.min(1, tt));
  return Math.hypot(px - (x1 + tt * dx), py - (y1 + tt * dy)) < r;
}
