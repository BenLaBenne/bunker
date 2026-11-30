// src/ui/PixelEditor.js — Éditeur pixel partagé (boutique + admin) : grille
// w×h, palette, pinceau, seau, gomme, aperçu, callback de sauvegarde.
export const PALETTE = ['#ffffff', '#b8c0cc', '#39404d', '#0e1116', '#ff5252', '#ff9d2e',
  '#ff7a1e', '#ffd23e', '#5ede6b', '#3adcd4', '#4aa3ff', '#c46bff', '#ff6ea0', '#8a5a2b',
  '#245234', '#e8ecf2'];

export class PixelEditor {
  /** opts : {w, h, title, cost?, pal?, onSave({w,h,pal,px}), onCancel()} */
  constructor(opts) {
    this.opts = opts;
    this.w = opts.w; this.h = opts.h;
    this.pal = (opts.pal || PALETTE).slice();
    this.px = new Array(this.w * this.h).fill(0);
    this.color = 1;
    this.tool = 'pen';
    this.drawing = false;
    // Racine DOM (insertion dans le conteneur fourni ou en overlay)
    this.root = document.createElement('div');
    this.root.className = 'editor-overlay';
    this.root.innerHTML = `
      <div class="editor-card card">
        <b>${opts.title || 'DESSIN'} (${this.w}×${this.h})</b>
        <div class="editor-main">
          <canvas id="pe-canvas" width="${this.w * 16}" height="${this.h * 16}"></canvas>
          <div class="editor-side">
            <div class="editor-pal" id="pe-pal"></div>
            <div class="editor-tools">
              <button class="mini-btn active" data-pe="pen">PINCEAU</button>
              <button class="mini-btn" data-pe="bucket">SEAU</button>
              <button class="mini-btn" data-pe="clear">EFFACER</button>
            </div>
            ${opts.tint ? `
            <label class="frow"><span>Teinte</span>
              <input id="pe-tint" type="color" value="#ffffff"></label>` : ''}
            <input id="pe-name" class="mini-input wide" maxlength="24" placeholder="Nom (optionnel)">
            <button class="mini-btn primary" data-pe="save">${opts.cost ? `ENREGISTRER (${opts.cost} pièces)` : 'ENREGISTRER'}</button>
            <button class="mini-btn" data-pe="cancel">ANNULER</button>
          </div>
        </div>
      </div>`;
    this.cv = this.root.querySelector('#pe-canvas');
    this.renderPal();
    this.draw();
    this.root.addEventListener('click', (e) => this.click(e));
    // Pointeurs
    this._down = (e) => { e.preventDefault(); this.drawing = true; this.paint(e); };
    this._move = (e) => { if (this.drawing) this.paint(e); };
    this._up = () => { this.drawing = false; };
    this.cv.addEventListener('pointerdown', this._down);
    window.addEventListener('pointermove', this._move);
    window.addEventListener('pointerup', this._up);
    (opts.mount || document.body).appendChild(this.root);
  }

  close() {
    this.cv.removeEventListener('pointerdown', this._down);
    window.removeEventListener('pointermove', this._move);
    window.removeEventListener('pointerup', this._up);
    this.root.remove();
  }

  paint(e) {
    const r = this.cv.getBoundingClientRect();
    const x = Math.floor((e.clientX - r.left) / r.width * this.w);
    const y = Math.floor((e.clientY - r.top) / r.height * this.h);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    if (this.tool === 'bucket') this.fill(x, y, this.color);
    else this.px[y * this.w + x] = this.color;
    this.draw();
  }

  fill(x, y, color) {
    const { w, h, px } = this;
    const target = px[y * w + x];
    if (target === color) return;
    const stack = [[x, y]];
    while (stack.length) {
      const [cx, cy] = stack.pop();
      if (cx < 0 || cy < 0 || cx >= w || cy >= h) continue;
      if (px[cy * w + cx] !== target) continue;
      px[cy * w + cx] = color;
      stack.push([cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]);
    }
  }

  renderPal() {
    const pal = this.root.querySelector('#pe-pal');
    pal.innerHTML = this.pal.map((c, i) =>
      `<button class="pal-swatch ${i === this.color ? 'active' : ''}" data-c="${i}"
        style="background:${c}"></button>`).join('');
  }

  draw() {
    const ctx = this.cv.getContext('2d');
    const cellPx = this.cv.width / this.w;
    ctx.fillStyle = '#161a21';
    ctx.fillRect(0, 0, this.cv.width, this.cv.height);
    ctx.strokeStyle = 'rgba(255,255,255,0.07)';
    for (let i = 0; i <= this.w; i++) {
      ctx.beginPath(); ctx.moveTo(i * cellPx, 0); ctx.lineTo(i * cellPx, this.cv.height); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i * cellPx); ctx.lineTo(this.cv.width, i * cellPx); ctx.stroke();
    }
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        const v = this.px[y * this.w + x];
        if (!v) continue;
        ctx.fillStyle = this.pal[v - 1] || '#fff';
        ctx.fillRect(x * cellPx, y * cellPx, cellPx, cellPx);
      }
    }
  }

  click(e) {
    const sw = e.target.closest('.pal-swatch');
    if (sw) {
      this.color = Number(sw.dataset.c);
      this.renderPal();
      return;
    }
    const btn = e.target.closest('[data-pe]');
    if (!btn) return;
    const act = btn.dataset.pe;
    if (act === 'pen' || act === 'bucket') {
      this.tool = act;
      for (const b of this.root.querySelectorAll('[data-pe]')) {
        if (['pen', 'bucket'].includes(b.dataset.pe)) b.classList.toggle('active', b.dataset.pe === act);
      }
    } else if (act === 'clear') {
      this.px.fill(0);
      this.draw();
    } else if (act === 'cancel') {
      this.close();
      this.opts.onCancel && this.opts.onCancel();
    } else if (act === 'save') {
      const name = String(this.root.querySelector('#pe-name').value || '').trim();
      const tintEl = this.root.querySelector('#pe-tint');
      this.opts.onSave({
        w: this.w, h: this.h, pal: this.pal, px: this.px.slice(),
        name,
        tint: tintEl ? tintEl.value : null
      });
    }
  }
}

/** Mini aperçu DOM d'un dessin (grille {w|s, pal, px}). */
export function drawingPreview(data, size = 64) {
  if (!data || !Array.isArray(data.px)) return '';
  const w = data.w || data.s;
  const h = data.h || data.s;
  let cells = '';
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = data.px[y * w + x] | 0;
      cells += v ? `<i style="background:${data.pal[v - 1] || '#fff'}"></i>` : '<i></i>';
    }
  }
  return `<span class="px-preview" style="width:${size}px;height:${size}px;
    grid-template-columns:repeat(${w},1fr)">${cells}</span>`;
}
