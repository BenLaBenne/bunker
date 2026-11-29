// src/ui/Shop.js — Écran BOUTIQUE : skins, emotes, tags. Achat en pièces,
// équipement, et ÉDITEUR PIXEL intégré pour dessiner ses propres skins (24×24)
// et tags au sol (16×16) — palette, pinceau, seau, gomme, aperçu.
import { api } from '../api.js';
import { sfx } from '../audio.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const PALETTE = ['#ffffff', '#b8c0cc', '#39404d', '#0e1116', '#ff5252', '#ff9d2e',
  '#ffd23e', '#5ede6b', '#3adcd4', '#4aa3ff', '#c46bff', '#ff6ea0', '#8a5a2b',
  '#245234', '#e8ecf2', '#1a4a7a'];

/** Mini aperçu DOM d'un dessin (ou d'un preset via un rendu simple). */
export function drawingPreview(data, size = 64) {
  if (!data || !Array.isArray(data.px)) return '';
  const s = data.s;
  let cells = '';
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const v = data.px[y * s + x] | 0;
      cells += v ? `<i style="background:${data.pal[v - 1] || '#fff'}"></i>` : '<i></i>';
    }
  }
  return `<span class="px-preview" style="width:${size}px;height:${size}px;
    grid-template-columns:repeat(${s},1fr)">${cells}</span>`;
}

export class Shop {
  constructor(cb) {
    this.cb = cb;                       // { toast, onExit }
    this.tab = 'skins';
    this.el = {
      root: document.getElementById('screen-shop'),
      coins: document.getElementById('shop-coins'),
      back: document.getElementById('btn-shop-back'),
      tabs: {
        skins: document.getElementById('stb-skins'),
        emotes: document.getElementById('stb-emotes'),
        tags: document.getElementById('stb-tags')
      },
      body: document.getElementById('shop-body'),
      editor: document.getElementById('shop-editor')
    };
    this.el.back.addEventListener('click', () => { sfx.play('click'); this.close(); });
    for (const [name, btn] of Object.entries(this.el.tabs)) {
      btn.addEventListener('click', () => { sfx.play('click'); this.tab = name; this.render(); });
    }
    this.el.body.addEventListener('click', (e) => this.click(e));
    // État de l'éditeur
    this.ed = null;
    this.el.editor.addEventListener('click', (e) => this.editorClick(e));
  }

  open() {
    for (const id of ['screen-auth', 'screen-main', 'screen-params', 'screen-trophies',
      'screen-queue', 'screen-news', 'screen-friends', 'screen-admin']) {
      const s = document.getElementById(id);
      if (s) s.hidden = true;
    }
    this.el.root.hidden = false;
    this.load();
  }

  close() {
    this.stopEditor();
    this.el.root.hidden = true;
    this.cb.onExit();
  }

  async load() {
    this.el.body.innerHTML = '<div class="footnote">Chargement…</div>';
    try {
      this.data = await api.shop();
      this.render();
    } catch (e) {
      this.el.body.innerHTML = `<div class="err">Erreur : ${esc(e.code || e.message)}</div>`;
    }
  }

  // ================= RENDU =================
  render() {
    if (!this.data) return;
    const d = this.data;
    this.el.coins.textContent = `${d.coins} pièces`;
    for (const [n, btn] of Object.entries(this.el.tabs)) btn.classList.toggle('active', n === this.tab);
    const kind = this.tab === 'skins' ? 'skin' : this.tab === 'emotes' ? 'emote' : 'tag';
    const items = d.catalog[this.tab] || [];
    const customs = d.drawings.filter(x => x.kind === kind);
    const equipped = kind === 'skin' ? d.equipped.skin : kind === 'tag' ? d.equipped.tag : null;
    this.el.body.innerHTML = `
      <div class="shop-grid">
        ${items.map(it => {
          const owned = it.price === 0 || d.owned.includes(it.id);
          const isEq = kind === 'emote' ? d.equipped.emotes.includes(it.id) : equipped === it.id;
          return `<div class="shop-item ${isEq ? 'equipped' : ''}" data-item="${esc(it.id)}">
            <div class="shop-art art-${esc(it.id)}"></div>
            <b>${esc(it.name)}</b>
            <span class="shop-price">${owned ? 'POSSÉDÉ' : it.price + ' pièces'}</span>
            ${isEq ? '<em class="eq-badge">ÉQUIPÉ</em>'
              : owned ? `<button class="mini-btn primary" data-act="equip" data-id="${esc(it.id)}">ÉQUIPER</button>`
              : `<button class="mini-btn" data-act="buy" data-id="${esc(it.id)}" data-price="${it.price}">ACHETER</button>`}
          </div>`;
        }).join('')}
      </div>
      <h3 class="shop-sub">Mes créations (${customs.length}/${d.customLimit[kind]})</h3>
      <div class="shop-grid">
        ${customs.map(c => {
          const cid = 'c:' + c.id;
          const isEq = equipped === cid;
          return `<div class="shop-item custom ${isEq ? 'equipped' : ''}" data-drawing="${c.id}">
            <div class="shop-art">${c.data ? drawingPreview(c.data, 64) : '…'}</div>
            <b>${esc(c.name || 'Sans nom')}</b>
            <span class="shop-price">création</span>
            ${isEq ? '<em class="eq-badge">ÉQUIPÉ</em>'
              : `<button class="mini-btn primary" data-act="equip" data-id="${esc(cid)}">ÉQUIPER</button>`}
            <button class="mini-btn danger" data-act="del" data-id="${c.id}">Supprimer</button>
          </div>`;
        }).join('')}
        <div class="shop-item new" data-act="newcustom">
          <div class="shop-art">＋</div>
          <b>DESSINER</b>
          <span class="shop-price">${d.customCost[kind]} pièces</span>
        </div>
      </div>`;
  }

  // ================= ACTIONS =================
  async click(e) {
    const actEl = e.target.closest('[data-act]');
    const item = e.target.closest('[data-item]');
    if (!actEl) return;
    const act = actEl.dataset.act;
    try {
      if (act === 'buy') {
        const kind = this.tab === 'skins' ? 'skin' : this.tab === 'emotes' ? 'emote' : 'tag';
        const res = await api.shopBuy(kind, actEl.dataset.id);
        this.data.coins = res.coins;
        this.data.owned = res.owned;
        sfx.play('cube');
        this.cb.toast('Achat effectué !');
        this.render();
      } else if (act === 'equip') {
        const kind = this.tab === 'skins' ? 'skin' : this.tab === 'emotes' ? 'emote' : 'tag';
        const res = await api.shopEquip(kind, actEl.dataset.id);
        if (kind === 'skin') this.data.equipped.skin = res.equipped.skin;
        if (kind === 'tag') this.data.equipped.tag = res.equipped.tag;
        if (kind === 'emote') this.data.equipped.emotes = res.equipped.emotes;
        sfx.play('click');
        this.cb.toast('Équipé !');
        this.render();
        this.cb.onEquipped && this.cb.onEquipped(this.data.equipped);
      } else if (act === 'del') {
        if (!confirm('Supprimer cette création ?')) return;
        await api.shopDeleteDrawing(Number(actEl.dataset.id));
        this.cb.toast('Création supprimée');
        this.load();
      } else if (act === 'newcustom') {
        this.startEditor();
      }
    } catch (er) {
      const MSG = { NOT_ENOUGH: 'Pas assez de pièces !', ALREADY_OWNED: 'Déjà possédé',
        LIMIT_REACHED: 'Limite de créations atteinte', BAD_ITEM: 'Article inconnu',
        SLOTS_FULL: '4 emotes max — retire-en une', ALREADY_EQUIPPED: 'Déjà équipée' };
      this.cb.toast(MSG[er.code] || ('Erreur : ' + (er.code || er.message)));
    }
  }

  // ================= ÉDITEUR PIXEL =================
  startEditor() {
    const kind = this.tab === 'skins' ? 'skin' : 'tag';
    const s = kind === 'skin' ? 24 : 16;
    this.ed = {
      kind, s,
      pal: PALETTE.slice(),
      px: new Array(s * s).fill(0),
      color: 1,               // indice de palette actif
      drawing: false,
      cost: this.data.customCost[kind]
    };
    this.el.editor.hidden = false;
    this.el.editor.innerHTML = `
      <div class="editor-card card">
        <b>DESSINE TON ${kind === 'skin' ? 'SKIN (24×24)' : 'TAG (16×16)'}</b>
        <div class="editor-main">
          <canvas id="ed-canvas" width="${s * 16}" height="${s * 16}"></canvas>
          <div class="editor-side">
            <div class="editor-pal" id="ed-pal"></div>
            <div class="editor-tools">
              <button class="mini-btn active" data-ed="pen">PINCEAU</button>
              <button class="mini-btn" data-ed="bucket">SEAU</button>
              <button class="mini-btn" data-ed="clear">EFFACER</button>
            </div>
            <input id="ed-name" class="mini-input wide" maxlength="24" placeholder="Nom de la création">
            <button class="mini-btn primary" data-ed="save">ENREGISTRER (${this.ed.cost} pièces)</button>
            <button class="mini-btn" data-ed="cancel">ANNULER</button>
          </div>
        </div>
      </div>`;
    this.cv = this.el.editor.querySelector('#ed-canvas');
    this.renderPal();
    this.draw();
    // Pointeurs
    this._edDown = (e) => {
      e.preventDefault();
      this.ed.drawing = true;
      this.paint(e);
    };
    this._edMove = (e) => { if (this.ed.drawing) this.paint(e); };
    this._edUp = () => { this.ed.drawing = false; };
    this.cv.addEventListener('pointerdown', this._edDown);
    window.addEventListener('pointermove', this._edMove);
    window.addEventListener('pointerup', this._edUp);
  }

  stopEditor() {
    if (this.cv && this._edDown) {
      this.cv.removeEventListener('pointerdown', this._edDown);
      window.removeEventListener('pointermove', this._edMove);
      window.removeEventListener('pointerup', this._edUp);
    }
    this._edDown = null;
    this.cv = null;
    this.ed = null;
    if (this.el.editor) { this.el.editor.hidden = true; this.el.editor.innerHTML = ''; }
  }

  paint(e) {
    if (!this.ed || !this.cv) return;
    const r = this.cv.getBoundingClientRect();
    const x = Math.floor((e.clientX - r.left) / r.width * this.ed.s);
    const y = Math.floor((e.clientY - r.top) / r.height * this.ed.s);
    if (x < 0 || y < 0 || x >= this.ed.s || y >= this.ed.s) return;
    if (this.ed.tool === 'bucket') this.fill(x, y, this.ed.color);
    else this.ed.px[y * this.ed.s + x] = this.ed.color;
    this.draw();
  }

  fill(x, y, color) {
    const { s, px } = this.ed;
    const target = px[y * s + x];
    if (target === color) return;
    const stack = [[x, y]];
    while (stack.length) {
      const [cx, cy] = stack.pop();
      if (cx < 0 || cy < 0 || cx >= s || cy >= s) continue;
      if (px[cy * s + cx] !== target) continue;
      px[cy * s + cx] = color;
      stack.push([cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]);
    }
  }

  renderPal() {
    const pal = this.el.editor.querySelector('#ed-pal');
    pal.innerHTML = this.ed.pal.map((c, i) =>
      `<button class="pal-swatch ${i === this.ed.color ? 'active' : ''}" data-c="${i}"
        style="background:${c}"></button>`).join('');
  }

  draw() {
    if (!this.cv || !this.ed) return;
    const ctx = this.cv.getContext('2d');
    const cellPx = this.cv.width / this.ed.s;
    ctx.fillStyle = '#161a21';
    ctx.fillRect(0, 0, this.cv.width, this.cv.height);
    // grille
    ctx.strokeStyle = 'rgba(255,255,255,0.07)';
    for (let i = 0; i <= this.ed.s; i++) {
      ctx.beginPath(); ctx.moveTo(i * cellPx, 0); ctx.lineTo(i * cellPx, this.cv.height); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i * cellPx); ctx.lineTo(this.cv.width, i * cellPx); ctx.stroke();
    }
    for (let y = 0; y < this.ed.s; y++) {
      for (let x = 0; x < this.ed.s; x++) {
        const v = this.ed.px[y * this.ed.s + x];
        if (!v) continue;
        ctx.fillStyle = this.ed.pal[v - 1] || '#fff';
        ctx.fillRect(x * cellPx, y * cellPx, cellPx, cellPx);
      }
    }
  }

  editorClick(e) {
    const sw = e.target.closest('.pal-swatch');
    if (sw) {
      this.ed.color = Number(sw.dataset.c);      // garde l'outil actif (pinceau/seau)
      this.renderPal();
      return;
    }
    const tool = e.target.closest('[data-ed]');
    if (!tool) return;
    const act = tool.dataset.ed;
    if (act === 'pen' || act === 'bucket') {
      this.ed.tool = act;
      for (const b of this.el.editor.querySelectorAll('[data-ed]')) {
        if (['pen', 'bucket'].includes(b.dataset.ed)) b.classList.toggle('active', b.dataset.ed === act);
      }
    } else if (act === 'clear') {
      this.ed.px.fill(0);
      this.draw();
    } else if (act === 'cancel') {
      this.stopEditor();
    } else if (act === 'save') {
      this.saveDrawing();
    }
  }

  async saveDrawing() {
    if (!this.ed) return;
    const name = String(this.el.editor.querySelector('#ed-name').value || '').trim();
    try {
      const res = await api.shopCustom(this.ed.kind, name,
        { s: this.ed.s, pal: this.ed.pal, px: this.ed.px });
      sfx.play('cube');
      this.cb.toast(`Création enregistrée (${res.id}) — équipe-la !`);
      this.stopEditor();
      await this.load();
      this.cb.onEquipped && this.cb.onEquipped(this.data.equipped);
    } catch (er) {
      const MSG = { NOT_ENOUGH: 'Pas assez de pièces !', LIMIT_REACHED: 'Limite atteinte',
        BAD_PIXELS: 'Dessin invalide', BAD_PAL: 'Palette invalide' };
      this.cb.toast(MSG[er.code] || ('Erreur : ' + (er.code || er.message)));
    }
  }
}
