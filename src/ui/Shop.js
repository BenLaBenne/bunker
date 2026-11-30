// src/ui/Shop.js — Écran BOUTIQUE OXIDE v2 : skins, CHAPEAUX, emotes, tags.
// Achat en pièces, équipement, et ÉDITEUR PIXEL intégré (PixelEditor partagé)
// pour dessiner ses propres skins (24×24) et tags au sol (16×16).
import { api } from '../api.js';
import { sfx } from '../audio.js';
import { PixelEditor, drawingPreview } from './PixelEditor.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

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
        hats: document.getElementById('stb-hats'),
        emotes: document.getElementById('stb-emotes'),
        tags: document.getElementById('stb-tags')
      },
      body: document.getElementById('shop-body')
    };
    this.el.back.addEventListener('click', () => { sfx.play('click'); this.close(); });
    for (const [name, btn] of Object.entries(this.el.tabs)) {
      btn.addEventListener('click', () => { sfx.play('click'); this.tab = name; this.render(); });
    }
    this.el.body.addEventListener('click', (e) => this.click(e));
    this.ed = null;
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
    const kind = this.tab === 'skins' ? 'skin' : this.tab === 'hats' ? 'hat'
      : this.tab === 'emotes' ? 'emote' : 'tag';
    const items = d.catalog[this.tab] || [];
    const customs = kind === 'skin' || kind === 'tag' ? d.drawings.filter(x => x.kind === kind) : [];
    // 5 SLOTS équipables pour les emotes ET les tags (skin / chapeau : un seul).
    const eqList = kind === 'emote' ? (d.equipped.emotes || [])
      : kind === 'tag' ? (d.equipped.tags || (d.equipped.tag ? [d.equipped.tag] : []))
      : null;
    const equipped = kind === 'skin' ? d.equipped.skin
      : kind === 'hat' ? (d.equipped.hat || 'none') : null;
    const slotsInfo = eqList ? `${eqList.length}/5 équipés` : '';
    this.el.body.innerHTML = `
      ${eqList ? `<div class="shop-slots">${kind === 'emote' ? 'EMOTES' : 'TAGS'} : ${slotsInfo}
        <span class="footnote">— ÉQUIPER ajoute · RETIRER enlève · les 5 tournent en jeu</span></div>` : ''}
      <div class="shop-grid">
        ${items.map(it => {
          const owned = it.price === 0 || d.owned.includes(it.id);
          const isEq = eqList ? eqList.includes(it.id) : equipped === it.id;
          return `<div class="shop-item ${isEq ? 'equipped' : ''}" data-item="${esc(it.id)}">
            <div class="shop-art art-${esc(it.id)}"></div>
            <b>${esc(it.name)}</b>
            <span class="shop-price">${owned ? 'POSSÉDÉ' : it.price + ' pièces'}</span>
            ${isEq ? '<em class="eq-badge">ÉQUIPÉ</em>'
              : owned ? `<button class="mini-btn primary" data-act="equip" data-id="${esc(it.id)}">ÉQUIPER</button>`
              : `<button class="mini-btn" data-act="buy" data-id="${esc(it.id)}" data-price="${it.price}">ACHETER</button>`}
            ${isEq && eqList ? `<button class="mini-btn danger" data-act="unequip" data-id="${esc(it.id)}">RETIRER</button>` : ''}
          </div>`;
        }).join('')}
      </div>
      ${(kind === 'skin' || kind === 'tag') ? `
      <h3 class="shop-sub">Mes créations (${customs.length}/${d.customLimit[kind]})</h3>
      <div class="shop-grid">
        ${customs.map(c => {
          const cid = 'c:' + c.id;
          const isEq = eqList ? eqList.includes(cid) : equipped === cid;
          return `<div class="shop-item custom ${isEq ? 'equipped' : ''}" data-drawing="${c.id}">
            <div class="shop-art">${c.data ? drawingPreview(c.data, 64) : '…'}</div>
            <b>${esc(c.name || 'Sans nom')}</b>
            <span class="shop-price">création</span>
            ${isEq ? '<em class="eq-badge">ÉQUIPÉ</em>'
              : `<button class="mini-btn primary" data-act="equip" data-id="${esc(cid)}">ÉQUIPER</button>`}
            ${isEq && eqList ? `<button class="mini-btn danger" data-act="unequip" data-id="${esc(cid)}">RETIRER</button>` : ''}
            <button class="mini-btn danger" data-act="del" data-id="${c.id}">Supprimer</button>
          </div>`;
        }).join('')}
        <div class="shop-item new" data-act="newcustom" title="Dessiner une création">
          <div class="shop-art">＋</div>
          <b>DESSINER</b>
          <span class="shop-price">${d.customCost[kind]} pièces</span>
        </div>
      </div>` : ''}`;
  }

  // ================= ACTIONS =================
  async click(e) {
    const actEl = e.target.closest('[data-act]');
    if (!actEl) return;
    const act = actEl.dataset.act;
    try {
      if (act === 'buy') {
        const kind = this.tab === 'skins' ? 'skin' : this.tab === 'hats' ? 'hat'
          : this.tab === 'emotes' ? 'emote' : 'tag';
        const res = await api.shopBuy(kind, actEl.dataset.id);
        this.data.coins = res.coins;
        this.data.owned = res.owned;
        sfx.play('cube');
        this.cb.toast('Achat effectué !');
        this.render();
      } else if (act === 'equip') {
        const kind = this.tab === 'skins' ? 'skin' : this.tab === 'hats' ? 'hat'
          : this.tab === 'emotes' ? 'emote' : 'tag';
        const res = await api.shopEquip(kind, actEl.dataset.id);
        if (kind === 'skin') this.data.equipped.skin = res.equipped.skin;
        if (kind === 'hat') this.data.equipped.hat = res.equipped.hat;
        if (kind === 'tag') {
          this.data.equipped.tag = res.equipped.tag;
          this.data.equipped.tags = res.equipped.tags;
        }
        if (kind === 'emote') this.data.equipped.emotes = res.equipped.emotes;
        sfx.play('click');
        this.cb.toast(kind === 'hat' ? 'Chapeau équipé !' : 'Équipé ! (5 slots max — tourne en jeu)');
        this.render();
        this.cb.onEquipped && this.cb.onEquipped(this.data.equipped);
      } else if (act === 'unequip') {
        const kind = this.tab === 'emotes' ? 'emote_remove' : 'tag_remove';
        const res = await api.shopEquip(kind, actEl.dataset.id);
        if (kind === 'emote_remove') this.data.equipped.emotes = res.equipped.emotes;
        if (kind === 'tag_remove') {
          this.data.equipped.tag = res.equipped.tag;
          this.data.equipped.tags = res.equipped.tags;
        }
        sfx.play('click');
        this.cb.toast('Retiré');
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
        SLOTS_FULL: '5 équipés max — RETIRE-en un d\u2019abord', ALREADY_EQUIPPED: 'Déjà équipée' };
      this.cb.toast(MSG[er.code] || ('Erreur : ' + (er.code || er.message)));
    }
  }

  // ================= ÉDITEUR PIXEL (composant partagé) =================
  startEditor() {
    const kind = this.tab === 'skins' ? 'skin' : 'tag';
    const s = kind === 'skin' ? 24 : 16;
    this.ed = new PixelEditor({
      w: s, h: s,
      title: kind === 'skin' ? 'DESSINE TON SKIN' : 'DESSINE TON TAG',
      cost: this.data.customCost[kind],
      mount: this.el.root,
      onSave: (d) => this.saveDrawing(kind, d),
      onCancel: () => { this.ed = null; }
    });
  }

  stopEditor() {
    if (this.ed) { this.ed.close(); this.ed = null; }
  }

  async saveDrawing(kind, d) {
    try {
      const res = await api.shopCustom(kind, d.name,
        { s: d.w, pal: d.pal, px: d.px });
      sfx.play('cube');
      this.cb.toast(`Création enregistrée (${res.id}) — équipe-la !`);
      this.stopEditor();
      this.ed = null;
      await this.load();
      this.cb.onEquipped && this.cb.onEquipped(this.data.equipped);
    } catch (er) {
      const MSG = { NOT_ENOUGH: 'Pas assez de pièces !', LIMIT_REACHED: 'Limite atteinte',
        BAD_PIXELS: 'Dessin invalide', BAD_PAL: 'Palette invalide' };
      this.cb.toast(MSG[er.code] || ('Erreur : ' + (er.code || er.message)));
    }
  }
}
