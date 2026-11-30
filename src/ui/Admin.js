// src/ui/Admin.js — Panneau ADMIN (visible uniquement pour is_admin = 1) OXIDE v2 :
//  · Onglet UTILISATEURS : liste, ban/unban, promotion/retrait admin, trophées ;
//  · Onglet CAPACITÉS : création / modification / suppression (TOUT est
//    modifiable : PV, vitesse, attaque, super, effets spéciaux…) ;
//  · Onglet CARTES : liste, publication, suppression + éditeur de map intégré
//    (murs, buissons, caisses — SYMÉTRIE 4 voies, ANNULER, modèle Bunker) ;
//  · Onglet TEXTURES : TOUTES les textures modifiables — teinte (color picker)
//    et pixel art complet (éditeur) pour chaque texture du jeu ;
//  · Onglet NEWS : publication d'annonces visibles par tous les joueurs.
// Les modifications capacités/cartes/textures s'appliquent aux prochaines
// parties (roster + pool de cartes rechargés, textures poussées en direct).
import { api } from '../api.js';
import { sfx } from '../audio.js';
import { PixelEditor, drawingPreview } from './PixelEditor.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const WORLD = 2400;

const ATK_KINDS = [
  ['single', 'Tir simple'], ['shotgun', 'Fusil à pompe'], ['darts', 'Dards'],
  ['lob', 'Grenade lobée'], ['melee', 'Mêlée']
];
const SUP_KINDS = [
  ['barrage', 'Barrage'], ['charge', 'Charge (dash)'], ['rail', 'Railgun'],
  ['lob', 'Bombe lobée'], ['leap', 'Saut de choc']
];
const FX_KINDS = [
  ['', 'Aucun effet'], ['poison', 'Poison (dps)'], ['burn', 'Brûlure (dps)'],
  ['slow', 'Ralentissement (%)'], ['stun', 'Étourdissement']
];

export class Admin {
  constructor(cb) {
    this.cb = cb;                        // { toast, onExit }
    this.tab = 'users';
    this.el = {
      root: document.getElementById('screen-admin'),
      who: document.getElementById('admin-who'),
      back: document.getElementById('btn-admin-back'),
      tabs: {
        users: document.getElementById('atab-users'),
        caps: document.getElementById('atab-caps'),
        maps: document.getElementById('atab-maps'),
        textures: document.getElementById('atab-textures'),
        news: document.getElementById('atab-news')
      },
      users: document.getElementById('admin-users'),
      caps: document.getElementById('admin-caps'),
      maps: document.getElementById('admin-maps'),
      textures: document.getElementById('admin-textures'),
      news: document.getElementById('admin-news')
    };

    this.el.back.addEventListener('click', () => { sfx.play('click'); this.close(); });
    for (const [name, btn] of Object.entries(this.el.tabs)) {
      btn.addEventListener('click', () => { sfx.play('click'); this.showTab(name); });
    }

    // Délégation de clics (rows + formulaires)
    this.el.users.addEventListener('click', (e) => this.usersClick(e));
    this.el.caps.addEventListener('click', (e) => this.capsClick(e));
    this.el.caps.addEventListener('submit', (e) => { if (e.target.id === 'af-form') { e.preventDefault(); this.saveCapacity(); } });
    this.el.maps.addEventListener('click', (e) => this.mapsClick(e));
    this.el.textures.addEventListener('click', (e) => this.texturesClick(e));
    this.el.textures.addEventListener('input', (e) => this.texturesInput(e));
    this.el.textures.addEventListener('change', (e) => this.texturesInput(e));
    this.el.news.addEventListener('click', (e) => this.newsClick(e));

    // ---- Éditeur de map (canvas 2D) ----
    this.tool = 'wall';
    this.drag = null;
    this.canvas = null;
    this._bindCanvas = null;
  }

  // ---------- Navigation ----------
  open() {
    for (const id of ['screen-auth', 'screen-main', 'screen-params', 'screen-trophies', 'screen-queue',
      'screen-shop', 'screen-news', 'screen-friends']) {
      const s = document.getElementById(id);
      if (s) s.hidden = true;
    }
    this.el.root.hidden = false;
    this.showTab('users');
  }

  close() {
    this.stopEditor();
    this.stopTexEditor();
    this.el.root.hidden = true;
    this.cb.onExit();
  }

  showTab(name) {
    this.tab = name;
    for (const [n, btn] of Object.entries(this.el.tabs)) btn.classList.toggle('active', n === name);
    this.el.users.hidden = name !== 'users';
    this.el.caps.hidden = name !== 'caps';
    this.el.maps.hidden = name !== 'maps';
    this.el.textures.hidden = name !== 'textures';
    this.el.news.hidden = name !== 'news';
    if (name === 'users') this.renderUsers();
    if (name === 'caps') { this.formOpen = null; this.renderCaps(); }
    if (name === 'maps') { this.stopEditor(); this.renderMaps(); }
    if (name === 'textures') { this.stopTexEditor(); this.renderTextures(); }
    if (name === 'news') this.renderNews();
  }

  err(box, e) {
    box.innerHTML = `<div class="err">Erreur : ${esc(e.code || e.message || 'SERVER_ERROR')}</div>`;
  }

  // ================= UTILISATEURS =================
  async renderUsers() {
    const box = this.el.users;
    box.innerHTML = '<div class="footnote">Chargement…</div>';
    try {
      const { users } = await api.adminUsers();
      if (this.el.who) this.el.who.textContent = `${users.length} comptes`;
      box.innerHTML = users.map(u => `
        <div class="admin-row" data-id="${u.id}">
          <b class="uname">${esc(u.uname)}</b>
          <span class="badge ${u.is_admin ? 'admin' : 'ok'}">${u.is_admin ? 'ADMIN' : 'JOUEUR'}</span>
          <span class="badge ${u.banned ? 'banned' : 'ok'}">${u.banned ? 'BANNI' : 'ACTIF'}</span>
          <span class="grow">🏆 ${u.trophies || 0} · ${u.wins || 0} vict. · ${u.kills || 0} él. · ${u.matches || 0} parties</span>
          <input class="mini-input" data-tr type="number" min="0" max="999999" value="${u.trophies || 0}" title="Trophées">
          <button class="mini-btn" data-act="tr">OK 🏆</button>
          <button class="mini-btn ${u.banned ? '' : 'warn'}" data-act="ban">${u.banned ? 'Débannir' : 'Bannir'}</button>
          <button class="mini-btn ${u.is_admin ? '' : 'warn'}" data-act="adm">${u.is_admin ? 'Retirer admin' : 'Promouvoir'}</button>
        </div>`).join('') ||
        '<div class="footnote">Aucun compte.</div>';
    } catch (e) { this.err(box, e); }
  }

  async usersClick(e) {
    const row = e.target.closest('.admin-row');
    const btn = e.target.closest('[data-act]');
    if (!row || !btn) return;
    const id = Number(row.dataset.id);
    const act = btn.dataset.act;
    try {
      if (act === 'tr') {
        const v = Number(row.querySelector('[data-tr]').value || 0);
        await api.adminSetTrophies(id, v);
        this.cb.toast(`Trophées mis à jour : ${v}`);
      } else if (act === 'ban') {
        const banned = btn.textContent.trim().startsWith('Bannir');
        await api.adminSetBan(id, banned);
        this.cb.toast(banned ? 'Compte banni' : 'Compte débanni');
      } else if (act === 'adm') {
        const admin = btn.textContent.trim().startsWith('Promouvoir');
        await api.adminSetAdmin(id, admin);
        this.cb.toast(admin ? 'Admin promu' : 'Admin retiré');
      }
      this.renderUsers();
    } catch (er) { this.cb.toast('Erreur : ' + (er.code || er.message)); }
  }

  // ================= CAPACITÉS =================
  async renderCaps() {
    const box = this.el.caps;
    if (this.formOpen !== null && this.formOpen !== undefined) { this.renderCapForm(); return; }
    box.innerHTML = '<div class="footnote">Chargement…</div>';
    try {
      const { capacities } = await api.adminCapacities();
      this.caps = capacities;
      box.innerHTML = `
        <div class="admin-actions"><button class="mini-btn primary" data-act="new">+ NOUVELLE CAPACITÉ</button>
        <span class="footnote">Une capacité peut TOUT modifier — appliqué aux prochaines parties.</span></div>
        ${capacities.map(c => `
        <div class="fighter-card unlocked" style="--fc:${esc(c.color || '#3adcd4')}" data-id="${esc(c.id)}">
          <div class="fc-head"><i class="fc-dot"></i><b>${esc(c.name)}</b>
            <span class="fc-role">${esc(c.role || '')} · id: ${esc(c.id)}</span>
            <span class="grow"></span>
            <button class="mini-btn" data-act="edit" data-id="${esc(c.id)}">Modifier</button>
            <button class="mini-btn danger" data-act="del" data-id="${esc(c.id)}">Supprimer</button>
          </div>
          <div class="fc-stats">
            <div><span>PV</span><b>${c.hp}</b></div>
            <div><span>VITESSE</span><b>${c.speed}</b></div>
            <div><span>MUNITIONS</span><b>${c.ammo}</b></div>
            <div><span>ATTAQUE</span><b>${esc(c.attack?.kind || '?')} ${c.attack?.dmg || 0}</b></div>
            <div><span>SUPER</span><b>${esc(c.super?.kind || '?')}</b></div>
            <div><span>DÉBLOCAGE</span><b>${c.trophies} 🏆</b></div>
          </div>
        </div>`).join('')}`;
    } catch (e) { this.err(box, e); }
  }

  async capsClick(e) {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'new') {
      this.formOpen = { id: '', name: 'NOUVELLE', role: 'Personnalisée', trophies: 0, color: '#ff7a1e',
        hp: 3400, speed: 220, ammo: 3, reload: 1.5, scale: 1, descr: '',
        attack: { kind: 'single', name: 'Attaque', dmg: 520, pellets: 1, spread: 0.05, speed: 860, range: 620, cd: 0.45, r: 12, radius: 95, arc: 1.3 },
        super: { kind: 'barrage', name: 'SUPER', dmg: 500, pellets: 7, spread: 0.18, speed: 950, range: 660, r: 12, dist: 420, radius: 160, charge: 6000, descr: '' } };
      this.renderCapForm();
    } else if (act === 'edit') {
      const c = (this.caps || []).find(x => x.id === btn.dataset.id);
      if (!c) return;
      this.formOpen = { ...c, descr: c.descr || c.desc || '', attack: { ...c.attack }, super: { ...c.super } };
      this.renderCapForm();
    } else if (act === 'del') {
      if (!confirm(`Supprimer la capacité « ${btn.dataset.id} » ? Les joueurs qui l'avaient choisie repasseront à la première capacité.`)) return;
      try {
        await api.adminDeleteCapacity(btn.dataset.id);
        this.cb.toast('Capacité supprimée');
        this.renderCaps();
      } catch (er) { this.cb.toast('Erreur : ' + (er.code || er.message)); }
    } else if (act === 'cancel') {
      this.formOpen = null;
      this.renderCaps();
    }
  }

  field(label, id, value, type = 'number', step = '1') {
    return `<label class="frow"><span>${esc(label)}</span>
      <input id="${id}" type="${type}" value="${esc(value)}" step="${step}"></label>`;
  }

  /** Bloc EFFET SPÉCIAL (poison / brûlure / ralenti / étourdi) pour l'attaque
   *  ou la super. p = préfixe d'id ('a' attaque, 's' super). */
  effectFields(p, eff) {
    const kind = eff ? String(eff.kind || '') : '';
    return `
      <h3>EFFET SPÉCIAL ${p === 'a' ? 'ATTAQUE' : 'SUPER'}</h3>
      <div class="fgrid">
        <label class="frow"><span>Type d'effet</span>
          <select id="af-${p}-fx">${FX_KINDS.map(([v, l]) => `<option value="${v}" ${kind === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        ${this.field('Dégâts/s (poison, brûlure)', `af-${p}-fxdps`, eff && eff.dps != null ? eff.dps : 110)}
        ${this.field('Puissance % (ralenti)', `af-${p}-fxpct`, eff && eff.pct != null ? eff.pct : 0.4, 'number', '0.05')}
        ${this.field('Durée (s)', `af-${p}-fxdur`, eff && eff.dur != null ? eff.dur : 3, 'number', '0.5')}
      </div>`;
  }

  collectEffect(p) {
    const kind = document.getElementById(`af-${p}-fx`).value;
    if (!kind) return null;
    const eff = { kind };
    if (kind === 'poison' || kind === 'burn') {
      eff.dps = this.num(`af-${p}-fxdps`, 110);
      eff.dur = this.num(`af-${p}-fxdur`, 3);
    } else if (kind === 'slow') {
      eff.pct = this.num(`af-${p}-fxpct`, 0.4);
      eff.dur = this.num(`af-${p}-fxdur`, 2);
    } else if (kind === 'stun') {
      eff.dur = this.num(`af-${p}-fxdur`, 0.7);
    }
    return eff;
  }

  renderCapForm() {
    const f = this.formOpen;
    const box = this.el.caps;
    const A = f.attack, S = f.super;
    box.innerHTML = `
      <form id="af-form" class="card admin-form">
        <h2>${f.id ? 'MODIFIER : ' + esc(f.name) : 'NOUVELLE CAPACITÉ'}</h2>
        <div class="fgrid">
          ${f.id
            ? `<label class="frow"><span>ID (fixe)</span><input id="af-id" type="text" value="${esc(f.id)}" readonly></label>`
            : this.field('ID (auto depuis le nom)', 'af-id', f.id, 'text')}
          ${this.field('Nom', 'af-name', f.name, 'text')}
          ${this.field('Rôle', 'af-role', f.role, 'text')}
          ${this.field('Trophées requis', 'af-trophies', f.trophies)}
          <label class="frow"><span>Couleur du cercle</span><input id="af-color" type="color" value="${esc(f.color || '#3adcd4')}"></label>
          ${this.field('PV', 'af-hp', f.hp)}
          ${this.field('Vitesse', 'af-speed', f.speed)}
          ${this.field('Munitions', 'af-ammo', f.ammo)}
          ${this.field('Recharge (s)', 'af-reload', f.reload, 'number', '0.1')}
          ${this.field('Échelle', 'af-scale', f.scale, 'number', '0.02')}
        </div>
        <label class="frow wide"><span>Description</span>
          <textarea id="af-descr" rows="2">${esc(f.descr || '')}</textarea></label>
        <h3>ATTAQUE</h3>
        <div class="fgrid">
          <label class="frow"><span>Type</span>
            <select id="af-akind">${ATK_KINDS.map(([v, l]) => `<option value="${v}" ${A.kind === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          ${this.field('Nom', 'af-aname', A.name, 'text')}
          ${this.field('Dégâts', 'af-admg', A.dmg)}
          ${this.field('Plombs', 'af-apellets', A.pellets ?? 1)}
          ${this.field('Dispersion', 'af-aspread', A.spread ?? 0.05, 'number', '0.01')}
          ${this.field('Vitesse balle', 'af-aspeed', A.speed)}
          ${this.field('Portée', 'af-arange', A.range)}
          ${this.field('Cadence (s)', 'af-acd', A.cd, 'number', '0.05')}
          ${this.field('Rayon balle', 'af-ar', A.r ?? 12)}
          ${this.field('Rayon zone (lob/mêlée)', 'af-aradius', A.radius ?? 95)}
          ${this.field('Arc (mêlée, rad)', 'af-aarc', A.arc ?? 1.3, 'number', '0.1')}
        </div>
        ${this.effectFields('a', A.effect || null)}
        <h3>SUPER</h3>
        <div class="fgrid">
          <label class="frow"><span>Type</span>
            <select id="af-skind">${SUP_KINDS.map(([v, l]) => `<option value="${v}" ${S.kind === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          ${this.field('Nom', 'af-sname', S.name, 'text')}
          ${this.field('Dégâts', 'af-sdmg', S.dmg)}
          ${this.field('Plombs', 'af-spellets', S.pellets ?? 7)}
          ${this.field('Dispersion', 'af-sspread', S.spread ?? 0.18, 'number', '0.01')}
          ${this.field('Vitesse', 'af-sspeed', S.speed)}
          ${this.field('Portée', 'af-srange', S.range)}
          ${this.field('Rayon balle', 'af-sr', S.r ?? 12)}
          ${this.field('Distance (charge/saut)', 'af-sdist', S.dist ?? 420)}
          ${this.field('Rayon zone (lob/saut)', 'af-sradius', S.radius ?? 160)}
          ${this.field('Charge requise (dégâts)', 'af-scharge', S.charge)}
        </div>
        ${this.effectFields('s', S.effect || null)}
        <label class="frow wide"><span>Description de la super</span>
          <textarea id="af-sdescr" rows="2">${esc(S.descr || S.desc || '')}</textarea></label>
        <div class="admin-actions">
          <button type="submit" class="mini-btn primary">ENREGISTRER</button>
          <button type="button" class="mini-btn" data-act="cancel">ANNULER</button>
        </div>
      </form>`;
    // Nouvelle capacité : l'ID se génère automatiquement depuis le nom (modifiable).
    if (!f.id) {
      const nameEl = box.querySelector('#af-name'), idEl = box.querySelector('#af-id');
      if (nameEl && idEl) {
        const slug = (v) => String(v || '').trim().toLowerCase().normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9_]+/g, '_')
          .replace(/^_+|_+$/g, '').slice(0, 16);
        nameEl.addEventListener('input', () => { idEl.value = slug(nameEl.value); });
      }
    }
    box.scrollTop = 0;
  }

  num(id, dflt) {
    const el = document.getElementById(id);
    const n = Number(el && el.value);
    return Number.isFinite(n) ? n : dflt;
  }

  async saveCapacity() {
    const f = {
      id: String(document.getElementById('af-id').value || '').trim(),
      name: document.getElementById('af-name').value,
      role: document.getElementById('af-role').value,
      trophies: this.num('af-trophies', 0),
      color: document.getElementById('af-color').value,
      hp: this.num('af-hp', 3600),
      speed: this.num('af-speed', 220),
      ammo: this.num('af-ammo', 3),
      reload: this.num('af-reload', 1.5),
      scale: this.num('af-scale', 1),
      descr: document.getElementById('af-descr').value,
      attack: {
        kind: document.getElementById('af-akind').value,
        name: document.getElementById('af-aname').value,
        dmg: this.num('af-admg', 500),
        pellets: this.num('af-apellets', 1),
        spread: this.num('af-aspread', 0.05),
        speed: this.num('af-aspeed', 860),
        range: this.num('af-arange', 620),
        cd: this.num('af-acd', 0.45),
        r: this.num('af-ar', 12),
        radius: this.num('af-aradius', 95),
        arc: this.num('af-aarc', 1.3),
        effect: this.collectEffect('a')
      },
      super: {
        kind: document.getElementById('af-skind').value,
        name: document.getElementById('af-sname').value,
        dmg: this.num('af-sdmg', 600),
        pellets: this.num('af-spellets', 7),
        spread: this.num('af-sspread', 0.18),
        speed: this.num('af-sspeed', 950),
        range: this.num('af-srange', 660),
        r: this.num('af-sr', 12),
        dist: this.num('af-sdist', 420),
        radius: this.num('af-sradius', 160),
        charge: this.num('af-scharge', 6000),
        descr: document.getElementById('af-sdescr').value,
        effect: this.collectEffect('s')
      }
    };
    // Même slugification que le serveur (accents → nuls, espaces/tirets → '_')
    f.id = f.id.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 16);
    if (!/^[a-z0-9_]{2,16}$/.test(f.id)) {
      this.cb.toast('ID invalide : 2 à 16 caractères (lettres, chiffres, _)');
      return;
    }
    if (!String(f.name).trim()) { this.cb.toast('Nom de la capacité requis'); return; }
    const MSG = {
      BAD_ID: 'ID invalide : 2 à 16 caractères (lettres, chiffres, _)',
      BAD_NAME: 'Nom de la capacité requis',
      BAD_ATTACK: 'Attaque invalide — vérifie son type',
      BAD_SUPER: 'Super invalide — vérifie son type',
      BAD_CAPACITY: 'Capacité incomplète — vérifie les champs'
    };
    try {
      await api.adminSaveCapacity(f);
      this.cb.toast('Capacité enregistrée — active à la prochaine partie');
      this.formOpen = null;
      this.renderCaps();
    } catch (er) { this.cb.toast('Erreur : ' + (MSG[er.code] || er.code || er.message || 'SERVER_ERROR')); }
  }

  // ================= NEWS =================
  async renderNews() {
    const box = this.el.news;
    box.innerHTML = '<div class="footnote">Chargement…</div>';
    try {
      const { news } = await api.adminNews();
      box.innerHTML = `
        <div class="card admin-form">
          <h2>POSTER UNE NEWS</h2>
          <label class="frow"><span>Titre</span>
            <input id="an-title" type="text" maxlength="64" placeholder="Nouvelle mise à jour…"></label>
          <label class="frow wide"><span>Message</span>
            <textarea id="an-body" rows="3" placeholder="Contenu visible par tous les joueurs"></textarea></label>
          <div class="admin-actions"><button class="mini-btn primary" data-act="postnews">PUBLIER (notifie tout le monde)</button></div>
        </div>
        <h3>DERNIÈRES NEWS (${news.length})</h3>
        ${news.map(n => `
        <div class="admin-row" data-id="${n.id}">
          <b class="uname">${esc(n.title)}</b>
          <span class="grow">${esc(String(n.body || '').slice(0, 60))}</span>
          <button class="mini-btn danger" data-act="delnews">Supprimer</button>
        </div>`).join('') || '<div class="footnote">Aucune news.</div>'}`;
    } catch (e) { this.err(box, e); }
  }

  async newsClick(e) {
    if (e.target.closest('[data-act="postnews"]')) { this.postNews(); return; }
    const btn = e.target.closest('[data-act="delnews"]');
    if (!btn) return;
    const row = btn.closest('.admin-row');
    if (!row || !confirm('Supprimer cette news ?')) return;
    try {
      await api.adminDeleteNews(Number(row.dataset.id));
      this.cb.toast('News supprimée');
      this.renderNews();
    } catch (er) { this.cb.toast('Erreur : ' + (er.code || er.message)); }
  }

  async postNews() {
    const title = document.getElementById('an-title').value.trim();
    const body = document.getElementById('an-body').value.trim();
    if (!title) { this.cb.toast('Titre requis'); return; }
    try {
      await api.adminPostNews(title, body);
      document.getElementById('an-title').value = '';
      document.getElementById('an-body').value = '';
      sfx.play('cube');
      this.cb.toast('News publiée — notification envoyée à tous les joueurs connectés');
      this.renderNews();
    } catch (er) { this.cb.toast('Erreur : ' + (er.code || er.message)); }
  }

  // ================= TEXTURES (TOUTES modifiables) =================
  async renderTextures() {
    const box = this.el.textures;
    box.innerHTML = '<div class="footnote">Chargement…</div>';
    try {
      const { textures, defs } = await api.adminTextures();
      this.texDefs = defs || [];
      this.texOverrides = {};
      for (const t of textures) {
        if (t && t.key && t.data) this.texOverrides[t.key] = t.data;
      }
      box.innerHTML = `
        <div class="admin-actions">
          <span class="footnote">TOUTES les textures : choisis une TEINTE (toutes) et/ou
          redessine au PIXEL (grilles marquées). Appliqué aux nouveaux clients en direct.</span>
          <button class="mini-btn danger" data-act="resetall">TOUT RÉINITIALISER</button>
        </div>
        ${this.renderTexGroups()}`;
    } catch (e) { this.err(box, e); }
  }

  renderTexGroups() {
    const groups = new Map();
    for (const d of this.texDefs) {
      if (!groups.has(d.cat)) groups.set(d.cat, []);
      groups.get(d.cat).push(d);
    }
    let html = '';
    for (const [cat, defs] of groups) {
      html += `<h3>${esc(cat)}</h3><div class="tex-grid">`;
      for (const d of defs) {
        const o = this.texOverrides[d.key] || {};
        const tint = o.tint || '#ffffff';
        html += `
        <div class="tex-item" data-key="${esc(d.key)}">
          <b>${esc(d.label)}</b>
          <span class="tex-key">${esc(d.key)}${d.px ? ' · pixel' : ''}</span>
          <div class="tex-preview">${this.texPreview(d, o)}</div>
          <label class="tex-tint" title="Teinte">🎨
            <input type="color" data-tintkey="${esc(d.key)}" value="${esc(tint)}"></label>
          <div class="tex-actions">
            ${d.px ? `<button class="mini-btn" data-act="pixel" data-key="${esc(d.key)}">PIXEL</button>` : ''}
            <button class="mini-btn warn" data-act="savetex" data-key="${esc(d.key)}">APPLIQUER</button>
            <button class="mini-btn danger" data-act="resettex" data-key="${esc(d.key)}">RESET</button>
          </div>
        </div>`;
      }
      html += '</div>';
    }
    return html;
  }

  /** Aperçu : pixel art override si présent, sinon pastille de teinte. */
  texPreview(def, o) {
    if (o && Array.isArray(o.px)) return drawingPreview(o, 56);
    const tint = (o && o.tint) || '#ffffff';
    return `<span class="tex-swatch" style="background:${tint}"></span>`;
  }

  texturesInput(e) {
    // Le color picker met à jour l'override local en direct (pas encore sauvé)
    const t = e.target.closest('[data-tintkey]');
    if (!t) return;
    const key = t.dataset.tintkey;
    const o = this.texOverrides[key] || {};
    o.tint = t.value;
    this.texOverrides[key] = o;
    const item = t.closest('.tex-item');
    if (item) item.querySelector('.tex-preview').innerHTML = this.texPreview(
      this.texDefs.find(d => d.key === key) || {}, o);
  }

  async texturesClick(e) {
    if (this.texEd && this.texEd.root.contains(e.target)) return;   // géré par l'éditeur
    const actEl = e.target.closest('[data-act]');
    if (!actEl) return;
    const act = actEl.dataset.act;
    try {
      if (act === 'pixel') {
        const key = actEl.dataset.key;
        const def = this.texDefs.find(d => d.key === key);
        if (!def || !def.px) return;
        this.startTexEditor(def);
      } else if (act === 'savetex') {
        const key = actEl.dataset.key;
        const o = this.texOverrides[key] || {};
        const payload = {};
        if (o.tint) payload.tint = o.tint;
        if (o.px) { payload.px = o.px; payload.pal = o.pal; }
        if (!Object.keys(payload).length) { this.cb.toast('Rien à appliquer — choisis une teinte'); return; }
        await api.adminSaveTexture(key, payload);
        this.cb.toast(`Texture « ${key} » appliquée`);
        this.renderTextures();
      } else if (act === 'resettex') {
        const key = actEl.dataset.key;
        await api.adminResetTexture(key);
        delete this.texOverrides[key];
        this.cb.toast(`Texture « ${key} » réinitialisée`);
        this.renderTextures();
      } else if (act === 'resetall') {
        if (!confirm('Réinitialiser TOUTES les textures ?')) return;
        for (const key of Object.keys(this.texOverrides)) {
          await api.adminResetTexture(key);
        }
        this.texOverrides = {};
        this.cb.toast('Toutes les textures réinitialisées');
        this.renderTextures();
      }
    } catch (er) { this.cb.toast('Erreur : ' + (er.code || er.message)); }
  }

  startTexEditor(def) {
    this.stopTexEditor();
    const cur = this.texOverrides[def.key] || {};
    this.texEd = new PixelEditor({
      w: def.px.w, h: def.px.h,
      title: 'TEXTE : ' + def.label,
      mount: this.el.textures,
      onSave: async (d) => {
        try {
          const payload = { px: d.px, pal: d.pal };
          if (cur.tint) payload.tint = cur.tint;
          await api.adminSaveTexture(def.key, payload);
          this.texOverrides[def.key] = { ...(this.texOverrides[def.key] || {}), px: d.px, pal: d.pal, w: def.px.w, h: def.px.h };
          this.cb.toast(`Texture « ${def.key} » redessinée`);
          this.stopTexEditor();
          this.renderTextures();
        } catch (er) { this.cb.toast('Erreur : ' + (er.code || er.message)); }
      },
      onCancel: () => { this.texEd = null; }
    });
  }

  stopTexEditor() {
    if (this.texEd) { this.texEd.close(); this.texEd = null; }
  }

  // ================= CARTES =================
  async renderMaps() {
    const box = this.el.maps;
    box.innerHTML = '<div class="footnote">Chargement…</div>';
    try {
      const { maps } = await api.adminMaps();
      box.innerHTML = `
        <div class="admin-actions"><button class="mini-btn primary" data-act="newmap">+ NOUVELLE CARTE</button>
        <span class="footnote">Les cartes publiées entrent dans la rotation des parties (1v1 garde le Colisée).</span></div>
        ${maps.map(m => `
        <div class="admin-row" data-id="${m.id}">
          <b class="uname">${esc(m.name)}</b>
          <span class="badge ${m.published ? 'pub' : 'nopub'}">${m.published ? 'PUBLIÉE' : 'BROUILLON'}</span>
          <span class="grow">${esc(String(m.updated_at || '').slice(0, 19).replace('T', ' '))}</span>
          <button class="mini-btn" data-act="edit" data-id="${m.id}">Éditer</button>
          <button class="mini-btn ${m.published ? 'warn' : ''}" data-act="pub" data-id="${m.id}"
            data-pub="${m.published ? 1 : 0}">${m.published ? 'Dépublier' : 'Publier'}</button>
          <button class="mini-btn danger" data-act="del" data-id="${m.id}">Supprimer</button>
        </div>`).join('') || '<div class="footnote">Aucune carte — la carte par défaut reste utilisée.</div>'}`;
    } catch (e) { this.err(box, e); }
  }

  async mapsClick(e) {
    // Boutons de l'éditeur (outils + enregistrement) d'abord
    if (this.editing && this.editorClick(e)) return;
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    try {
      if (act === 'newmap') {
        this.startEditor(null);
      } else if (act === 'edit') {
        const { map } = await api.adminMap(btn.dataset.id);
        this.startEditor(map);
      } else if (act === 'pub') {
        await api.adminPublishMap(Number(btn.dataset.id), btn.dataset.pub !== '1');
        this.cb.toast(btn.dataset.pub === '1' ? 'Carte dépubliée' : 'Carte publiée — ajoutée à la rotation');
        this.renderMaps();
      } else if (act === 'del') {
        if (!confirm('Supprimer cette carte ?')) return;
        await api.adminDeleteMap(Number(btn.dataset.id));
        this.cb.toast('Carte supprimée');
        this.renderMaps();
      }
    } catch (er) { this.cb.toast('Erreur : ' + (er.code || er.message)); }
  }

  // ---------- Éditeur de map ----------
  startEditor(map) {
    this.editing = {
      id: map && map.id ? map.id : null,
      name: (map && map.name) || 'Nouvelle carte',
      data: {
        walls: map && map.data && Array.isArray(map.data.walls) ? map.data.walls.map(w => w.slice()) : [],
        bushes: map && map.data && Array.isArray(map.data.bushes) ? map.data.bushes.map(b => b.slice()) : [],
        crates: map && map.data && Array.isArray(map.data.crates) ? map.data.crates.map(c => ({ x: c.x, y: c.y, cubes: c.cubes || 1 })) : []
      }
    };
    this.sym = true;          // symétrie 4 quadrants par défaut
    this.undoStack = [];
    this.el.maps.innerHTML = `
      <div class="admin-actions">
        <button class="mini-btn" data-act="backlist">← LISTE</button>
        <input id="me-name" class="mini-input wide" type="text" value="${esc(this.editing.name)}" maxlength="32" placeholder="Nom de la carte">
        <button class="mini-btn primary" data-act="savemap">ENREGISTRER</button>
        ${this.editing.id ? `<button class="mini-btn" data-act="savepub">ENREGISTRER + PUBLIER</button>` : ''}
      </div>
      <div class="tools" id="me-tools">
        <button class="mini-btn ${this.tool === 'wall' ? 'active' : ''}" data-tool="wall">MUR</button>
        <button class="mini-btn ${this.tool === 'bush' ? 'active' : ''}" data-tool="bush">BUISSON</button>
        <button class="mini-btn ${this.tool === 'crate' ? 'active' : ''}" data-tool="crate">CAISSE</button>
        <button class="mini-btn ${this.tool === 'erase' ? 'active' : ''}" data-tool="erase">GOMME</button>
        <button class="mini-btn ${this.sym ? 'active' : ''}" data-act="sym">SYMÉTRIE 4×</button>
        <button class="mini-btn" data-act="undo">ANNULER</button>
        <button class="mini-btn" data-act="template">MODÈLE BUNKER</button>
        <button class="mini-btn danger" data-act="clearall">TOUT EFFACER</button>
      </div>
      <canvas id="mapedit-canvas" width="640" height="640"></canvas>
      <div class="footnote">Murs/buissons : glisser pour dessiner un rectangle · caisse : cliquer · gomme : cliquer sur l'élément · symétrie : chaque tracé est reflété aux 4 quadrants</div>`;
    this.canvas = document.getElementById('mapedit-canvas');
    this.bindEditor();
    this.drawEditor();
  }

  stopEditor() {
    this.editing = null;
    this.drag = null;
    if (this.canvas && this._bindCanvas) {
      this.canvas.removeEventListener('pointerdown', this._bindCanvas.down);
      window.removeEventListener('pointermove', this._bindCanvas.move);
      window.removeEventListener('pointerup', this._bindCanvas.up);
      this._bindCanvas = null;
    }
    this.canvas = null;
  }

  bindEditor() {
    const cv = this.canvas;
    const toWorld = (e) => {
      const r = cv.getBoundingClientRect();
      return {
        x: Math.max(0, Math.min(WORLD, (e.clientX - r.left) / r.width * WORLD)),
        y: Math.max(0, Math.min(WORLD, (e.clientY - r.top) / r.height * WORLD))
      };
    };
    const snap = (v) => Math.round(v / 10) * 10;
    const down = (e) => {
      e.preventDefault();
      const p = toWorld(e);
      const d = this.editing && this.editing.data;
      if (!d) return;
      this.pushUndo();
      if (this.tool === 'wall' || this.tool === 'bush') {
        this.drag = { x0: snap(p.x), y0: snap(p.y), x1: snap(p.x), y1: snap(p.y) };
      } else if (this.tool === 'crate') {
        this.placeMirrored('crates', snap(p.x), snap(p.y), null);
        this.drawEditor();
      } else if (this.tool === 'erase') {
        this.eraseAt(p);
        this.drawEditor();
      }
    };
    const move = (e) => {
      if (!this.drag) return;
      const p = toWorld(e);
      this.drag.x1 = snap(p.x); this.drag.y1 = snap(p.y);
      this.drawEditor();
    };
    const up = () => {
      if (!this.drag) return;
      const d = this.editing.data;
      const x = Math.min(this.drag.x0, this.drag.x1), y = Math.min(this.drag.y0, this.drag.y1);
      const w = Math.abs(this.drag.x1 - this.drag.x0), h = Math.abs(this.drag.y1 - this.drag.y0);
      if (w >= 12 && h >= 12) {
        this.placeMirrored(this.tool === 'wall' ? 'walls' : 'bushes', x, y, [w, h]);
      }
      this.drag = null;
      this.drawEditor();
    };
    cv.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    this._bindCanvas = { down, move, up };
  }

  /** Placement avec SYMÉTRIE 4 quadrants (miroir horizontal/vertical autour du centre). */
  placeMirrored(list, x, y, wh) {
    const d = this.editing.data;
    const add = (qx, qy) => {
      if (list === 'crates') {
        if (!d.walls.some(([wx, wy, ww, wh]) => qx >= wx && qx <= wx + ww && qy >= wy && qy <= wy + wh) &&
            !d.crates.some(c => Math.hypot(c.x - qx, c.y - qy) < 44)) {
          d.crates.push({ x: qx, y: qy, cubes: 1 });
        }
      } else {
        if (!d[list].some(([vx, vy, vw, vh]) => vx === qx && vy === qy && vw === wh[0] && vh === wh[1])) {
          d[list].push([qx, qy, wh[0], wh[1]]);
        }
      }
    };
    if (this.sym) {
      const mx = WORLD - x - (wh ? wh[0] : 0), my = WORLD - y - (wh ? wh[1] : 0);
      add(x, y);
      if (mx !== x) add(mx, y);
      if (my !== y) add(x, my);
      if (mx !== x && my !== y) add(mx, my);
    } else add(x, y);
  }

  pushUndo() {
    if (!this.editing) return;
    this.undoStack.push(JSON.stringify(this.editing.data));
    if (this.undoStack.length > 40) this.undoStack.shift();
  }

  eraseAt(p) {
    const d = this.editing.data;
    for (let i = d.crates.length - 1; i >= 0; i--) {
      if (Math.hypot(d.crates[i].x - p.x, d.crates[i].y - p.y) < 34) { d.crates.splice(i, 1); return; }
    }
    for (let i = d.walls.length - 1; i >= 0; i--) {
      const [x, y, w, h] = d.walls[i];
      if (p.x >= x && p.x <= x + w && p.y >= y && p.y <= y + h) { d.walls.splice(i, 1); return; }
    }
    for (let i = d.bushes.length - 1; i >= 0; i--) {
      const [x, y, w, h] = d.bushes[i];
      if (p.x >= x && p.x <= x + w && p.y >= y && p.y <= y + h) { d.bushes.splice(i, 1); return; }
    }
  }

  drawEditor() {
    const cv = this.canvas;
    if (!cv || !this.editing) return;
    const ctx = cv.getContext('2d');
    const k = cv.width / WORLD;
    const d = this.editing.data;
    ctx.fillStyle = '#221d18';
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= WORLD; i += 300) {
      ctx.beginPath(); ctx.moveTo(i * k, 0); ctx.lineTo(i * k, cv.height); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i * k); ctx.lineTo(cv.width, i * k); ctx.stroke();
    }
    ctx.fillStyle = '#2e6b52';
    for (const [x, y, w, h] of d.bushes) ctx.fillRect(x * k, y * k, w * k, h * k);
    ctx.fillStyle = '#46403a';
    ctx.strokeStyle = '#b56a28';
    for (const [x, y, w, h] of d.walls) {
      ctx.fillRect(x * k, y * k, Math.max(2, w * k), Math.max(2, h * k));
      ctx.strokeRect(x * k, y * k, Math.max(2, w * k), Math.max(2, h * k));
    }
    ctx.fillStyle = '#ff7a1e';
    for (const c of d.crates) ctx.fillRect(c.x * k - 4, c.y * k - 4, 8, 8);
    // aperçu des spawns (cercle automatique autour du centre)
    ctx.fillStyle = '#3adcd4';
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(cv.width / 2 + Math.cos(a) * 980 * k, cv.height / 2 + Math.sin(a) * 980 * k, 2.5, 0, 7);
      ctx.fill();
    }
    if (this.drag) {
      const x = Math.min(this.drag.x0, this.drag.x1), y = Math.min(this.drag.y0, this.drag.y1);
      const w = Math.abs(this.drag.x1 - this.drag.x0), h = Math.abs(this.drag.y1 - this.drag.y0);
      ctx.strokeStyle = this.tool === 'wall' ? '#ffd23e' : '#5ede6b';
      ctx.lineWidth = 2;
      ctx.strokeRect(x * k, y * k, w * k, h * k);
    }
    const stats = document.getElementById('me-stats') || (() => {
      const el = document.createElement('div');
      el.className = 'footnote'; el.id = 'me-stats';
      cv.after(el);
      return el;
    })();
    stats.textContent = `${d.walls.length} murs · ${d.bushes.length} buissons · ${d.crates.length} caisses — spawns automatiques (points cyan) · symétrie ${this.sym ? 'ON' : 'OFF'}`;
  }

  async saveEditing(publish) {
    if (!this.editing) return;
    const name = String(document.getElementById('me-name').value || '').trim() || 'Carte';
    try {
      const res = await api.adminSaveMap({ id: this.editing.id, name, data: this.editing.data });
      this.cb.toast(`Carte enregistrée (${res.walls ?? '?'} murs)${publish ? ' et publiée' : ''}`);
      if (publish && this.editing.id) {
        await api.adminPublishMap(this.editing.id, true);
      } else if (publish) {
        // création : récupérer l'id généré puis publier
        const { maps } = await api.adminMaps();
        const mine = maps.filter(m => m.name === name).sort((a, b) => b.id - a.id)[0];
        if (mine) await api.adminPublishMap(mine.id, true);
      }
      this.stopEditor();
      this.renderMaps();
    } catch (er) { this.cb.toast('Erreur : ' + (er.code || er.message)); }
  }

  // Délégation propre à l'éditeur (boutons tools + save) — branché dans mapsClick
  editorClick(e) {
    const toolBtn = e.target.closest('[data-tool]');
    if (toolBtn) {
      this.tool = toolBtn.dataset.tool;
      for (const b of document.querySelectorAll('#me-tools [data-tool]')) {
        b.classList.toggle('active', b.dataset.tool === this.tool);
      }
      return true;
    }
    const act = e.target.closest('[data-act]');
    if (act && ['backlist', 'savemap', 'savepub', 'sym', 'undo', 'template', 'clearall'].includes(act.dataset.act)) {
      const a = act.dataset.act;
      if (a === 'backlist') { this.stopEditor(); this.renderMaps(); }
      if (a === 'savemap') this.saveEditing(false);
      if (a === 'savepub') this.saveEditing(true);
      if (a === 'sym') {
        this.sym = !this.sym;
        act.classList.toggle('active', this.sym);
        this.cb.toast(this.sym ? 'Symétrie 4× activée' : 'Symétrie désactivée');
      }
      if (a === 'undo') {
        const prev = this.undoStack && this.undoStack.pop();
        if (prev && this.editing) {
          this.editing.data = JSON.parse(prev);
          this.drawEditor();
          this.cb.toast('Annulé');
        }
      }
      if (a === 'template') this.loadTemplate();
      if (a === 'clearall') {
        if (!this.editing) return true;
        this.pushUndo();
        this.editing.data = { walls: [], bushes: [], crates: [] };
        this.drawEditor();
        this.cb.toast('Carte vidée');
      }
      return true;
    }
    return false;
  }

  /** Charge le modèle Bunker par défaut comme point de départ. */
  async loadTemplate() {
    try {
      const { map } = await api.adminDefaultMap();
      this.pushUndo();
      this.editing.data = {
        walls: (map.data.walls || []).map(w => [w[0], w[1], w[2], w[3]]),
        bushes: (map.data.bushes || []).map(b => [b[0], b[1], b[2], b[3]]),
        crates: (map.data.crates || []).map(c => ({ x: c.x, y: c.y, cubes: c.cubes || 1 }))
      };
      if (!this.editing.id) this.editing.name = 'Bunker variante';
      const nameEl = document.getElementById('me-name');
      if (nameEl && !this.editing.id) nameEl.value = this.editing.name;
      this.drawEditor();
      this.cb.toast('Modèle Bunker chargé');
    } catch (er) { this.cb.toast('Erreur : ' + (er.code || er.message)); }
  }
}
