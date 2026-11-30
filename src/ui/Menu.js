// src/ui/Menu.js — Écrans DOM OXIDE v2 : authentification (uname & pword),
// menu principal (choix du MODE + JOUER), ROUTE DES TROPHÉES en droite à
// traits (ce qui se débloque à X trs), sélection de la CAPACITÉ avant le
// départ, paramètres, boutique/news/amis (badges, pièces).
import { sfx } from '../audio.js';
import { drawCharacter, characterCanvas } from './preview.js';

const hex = (c) => '#' + Number(c || 0x3adcd4).toString(16).padStart(6, '0');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const MODES_UI = [
  ['1v1', '1v1', 'duel en colisée'],
  ['2v2', '2v2', 'équipes de 2'],
  ['3v3', '3v3', 'équipes de 3'],
  ['4v4', '4v4', 'équipes de 4'],
  ['1v1g', '1v1 GRENADES', 'grenades infinies'],
  ['2v2g', '2v2 GRENADES', '2×2 · grenades infinies'],
  ['3v3g', '3v3 GRENADES', '3×3 · grenades infinies'],
  ['4v4g', '4v4 GRENADES', '4×4 · grenades infinies']
];

export class Menu {
  constructor(cb) {
    this.cb = cb;
    const $ = (id) => document.getElementById(id);
    this.el = {
      auth: $('screen-auth'), main: $('screen-main'), params: $('screen-params'),
      trophies: $('screen-trophies'), queue: $('screen-queue'), toast: $('toast'),
      tabLogin: $('tab-login'), tabRegister: $('tab-register'),
      uname: $('auth-uname'), pword: $('auth-pword'), err: $('auth-err'), go: $('auth-go'),
      unameL: $('menu-uname'), menuTrophies: $('menu-trophies'), stats: $('menu-stats'),
      menuCoins: $('menu-coins'),
      play: $('btn-play'), btnParams: $('btn-params'), btnTrophies: $('btn-trophies'),
      btnAdmin: $('btn-admin'), admin: $('screen-admin'),
      btnShop: $('btn-shop'), btnNews: $('btn-news'), newsBadge: $('news-badge'),
      btnFriends: $('btn-friends'),
      modePicker: $('mode-picker'),
      trTotal: $('tr-total'), trRoad: $('tr-road'), trNext: $('tr-next'),
      btnTrophiesBack: $('btn-trophies-back'),
      setControls: $('set-controls'), setQuality: $('set-quality'),
      setSound: $('set-sound'), setVibrate: $('set-vibrate'),
      logout: $('btn-logout'), paramsBack: $('btn-params-back'),
      queueTitle: $('queue-title'), queueCd: $('queue-cd'), queueN: $('queue-n'),
      queueMode: $('queue-mode'),
      queueCaps: $('queue-caps'), queueCapName: $('queue-cap-name'),
      cancelQueue: $('btn-cancel-queue'),
      charDock: $('char-dock')
    };

    this.mode = 'login';
    this.capsData = null;
    this.selectedCap = 'fusion';
    this.selfInfo = null;            // aperçu du dock : {uname, capColor, skinDesc}
    this.partyMembers = [];          // alliés en party (descripteurs serveur)
    this.selectedMode = localStorage.getItem('bk_mode') || '1v1';
    if (!MODES_UI.some(m => m[0] === this.selectedMode)) this.selectedMode = '1v1';
    this.el.tabLogin.addEventListener('click', () => this.setMode('login'));
    this.el.tabRegister.addEventListener('click', () => this.setMode('register'));
    this.el.go.addEventListener('click', () => this.submit());
    this.el.pword.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.submit(); });
    this.el.uname.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.el.pword.focus(); });
    this.el.play.addEventListener('click', () => { sfx.init(); sfx.play('click'); this.cb.onPlay(this.selectedMode); });
    this.el.btnParams.addEventListener('click', () => { sfx.init(); this.showParams(); });
    this.el.paramsBack.addEventListener('click', () => this.showMain());
    if (this.el.btnAdmin) this.el.btnAdmin.addEventListener('click', () => { sfx.init(); sfx.play('click'); this.cb.onAdmin(); });
    this.el.btnTrophies.addEventListener('click', () => { sfx.init(); sfx.play('click'); this.cb.onTrophies(); });
    this.el.btnTrophiesBack.addEventListener('click', () => this.showMain());
    this.el.logout.addEventListener('click', () => this.cb.onLogout());
    this.el.cancelQueue.addEventListener('click', () => this.cb.onCancelQueue());
    if (this.el.btnShop) this.el.btnShop.addEventListener('click', () => { sfx.init(); sfx.play('click'); this.cb.onShop(); });
    if (this.el.btnNews) this.el.btnNews.addEventListener('click', () => { sfx.init(); sfx.play('click'); this.cb.onNews(); });
    if (this.el.btnFriends) this.el.btnFriends.addEventListener('click', () => { sfx.init(); sfx.play('click'); this.cb.onFriends(); });
    // Sélecteur de MODE
    if (this.el.modePicker) {
      this.renderModePicker();
      this.el.modePicker.addEventListener('click', (e) => {
        const b = e.target.closest('[data-mode]');
        if (!b) return;
        sfx.play('click');
        this.selectedMode = b.dataset.mode;
        localStorage.setItem('bk_mode', this.selectedMode);
        this.renderModePicker();
      });
    }
    [this.el.setControls, this.el.setQuality, this.el.setSound, this.el.setVibrate].forEach(el =>
      el.addEventListener('change', () => this.cb.onSettings(this.readSettings())));

    // Sélection de capacité (route des trophées + file d'attente) : délégation
    const pickHandler = (e) => {
      const node = e.target.closest('[data-cap]');
      if (!node || node.classList.contains('locked')) return;
      sfx.play('click');
      this.selectCap(node.dataset.cap);
    };
    this.el.trRoad.addEventListener('click', pickHandler);
    this.el.queueCaps.addEventListener('click', pickHandler);
  }

  setMode(m) {
    this.mode = m;
    this.el.tabLogin.classList.toggle('active', m === 'login');
    this.el.tabRegister.classList.toggle('active', m === 'register');
    this.el.go.textContent = m === 'login' ? 'SE CONNECTER' : 'CRÉER MON COMPTE';
    this.hideErr();
  }

  async submit() {
    sfx.init(); sfx.play('click');
    this.hideErr();
    try {
      await this.cb.onSubmit(this.mode, this.el.uname.value.trim(), this.el.pword.value);
    } catch (e) {
      this.showErr(e.code || 'NETWORK');
    }
  }

  readSettings() {
    return {
      controls: this.el.setControls.value,
      quality: this.el.setQuality.value,
      sound: this.el.setSound.checked,
      vibrate: this.el.setVibrate.checked
    };
  }

  applySettings(s) {
    // compat ancienne valeur 'mobile' → 'joystick'
    const c = s.controls === 'mobile' ? 'joystick' : (s.controls || 'auto');
    this.el.setControls.value = ['auto', 'joystick', 'pc'].includes(c) ? c : 'auto';
    this.el.setQuality.value = s.quality || 'auto';
    this.el.setSound.checked = s.sound !== false;
    this.el.setVibrate.checked = s.vibrate !== false;
  }

  showAuth(err) {
    this.hideAll();
    this.el.auth.hidden = false;
    if (err) this.showErr(err);
    setTimeout(() => this.el.uname.focus(), 50);
  }

  showMain() {
    this.hideAll();
    this.el.main.hidden = false;
  }

  showParams() { this.hideAll(); this.el.params.hidden = false; }

  showTrophies() { this.hideAll(); this.el.trophies.hidden = false; }

  /** Masque tous les écrans menu (y compris panneau admin, boutique, news, amis). */
  hideAll() {
    this.el.auth.hidden = true; this.el.params.hidden = true;
    this.el.queue.hidden = true; this.el.trophies.hidden = true; this.el.main.hidden = true;
    if (this.el.admin) this.el.admin.hidden = true;
    for (const id of ['screen-shop', 'screen-news', 'screen-friends']) {
      const s = document.getElementById(id);
      if (s) s.hidden = true;
    }
  }

  setUser(user) {
    this.el.unameL.textContent = user.uname;
    this.el.menuTrophies.textContent = `${user.trophies || 0} trophées`;
    if (this.el.menuCoins) this.el.menuCoins.textContent = `${user.coins || 0} pièces`;
    const k = user.kills || 0, w = user.wins || 0, m = user.matches || 0;
    this.el.stats.textContent = `${w} victoires · ${k} éliminations · ${m} parties`;
    if (user.cap) this.selectedCap = user.cap;
    else if (user.fighter) this.selectedCap = user.fighter;
    // Bouton ADMIN uniquement pour is_admin = 1
    if (this.el.btnAdmin) this.el.btnAdmin.hidden = !user.is_admin;
  }

  // ---------- Choix du MODE ----------
  renderModePicker() {
    this.el.modePicker.innerHTML = MODES_UI.map(([key, label, sub], i) => `
      <button class="mode-btn ${this.selectedMode === key ? 'selected' : ''} ${key.endsWith('g') ? 'gren' : ''}"
              data-mode="${key}">
        <b>${label}</b><span>${sub}</span>
      </button>`).join('');
  }

  /** Badge de news non lues. */
  setNewsBadge(n) {
    if (!this.el.newsBadge) return;
    this.el.newsBadge.hidden = !n;
    this.el.newsBadge.textContent = n > 9 ? '9+' : n;
  }

  // ================= DOCK PERSONNAGE (TOI + alliés) =================
  /** Aperçu de SON personnage dans le menu, avec les cosmétiques équipés
   *  (skin preset OU dessin personnalisé), le CHAPEAU et le halo de la capacité. */
  setSelf(info) {
    this.selfInfo = info || null;
    this.renderDock();
  }
  /** Alliés en party — descripteurs autonomes du serveur :
   *  {uname, cap, capColor, skin:{…}, hat:{…}, tags:[…]} — chapeau inclus. */
  setParty(members) {
    this.partyMembers = Array.isArray(members) ? members : [];
    this.renderDock();
  }
  renderDock() {
    const dock = this.el.charDock;
    if (!dock) return;
    const rows = [];
    if (this.selfInfo) rows.push({ ...this.selfInfo, you: true });
    for (const m of this.partyMembers) {
      if (!m || !m.uname) continue;
      if (this.selfInfo && m.uname === this.selfInfo.uname) continue;
      rows.push({ uname: m.uname, capColor: m.capColor, skinDesc: m.skin || { k: 'none' },
        hatDesc: m.hat || { k: 'none' }, you: false });
    }
    dock.hidden = !rows.length;
    if (!rows.length) { dock.innerHTML = ''; return; }
    dock.innerHTML = rows.map((r, i) => `
      <div class="char-card ${r.you ? 'you' : ''}" style="--fc:${hex(r.capColor)}">
        <span class="char-canvas-slot" data-ci="${i}"></span>
        <b>${esc(r.uname || 'TOI')}</b>
        <em>${r.you ? 'TOI' : 'ALLIÉ'}</em>
      </div>`).join('');
    dock.querySelectorAll('.char-canvas-slot').forEach((slot, i) => {
      const c = characterCanvas(84);
      drawCharacter(c, { skin: rows[i].skinDesc, capColor: rows[i].capColor, hat: rows[i].hatDesc });
      slot.appendChild(c);
    });
  }

  // ================= ROUTE DES TROPHÉES =================
  setCaps(data) {
    this.capsData = data;
    if (data && data.selected) this.selectedCap = data.selected;
  }

  /** ROUTE DES TROPHÉES : une DROITE avec des TRAITS — chaque trait marque un
   *  déblocage « à X trs », positionné proportionnellement au total. Le
   *  curseur du joueur glisse sur la ligne. Chaque nœud est cliquable. */
  renderTrophies() {
    const data = this.capsData;
    if (!data) return;
    this.el.trTotal.textContent = data.trophies;
    const caps = data.capacities.slice().sort((a, b) => a.trophies - b.trophies);
    const maxTr = Math.max(...caps.map(c => c.trophies), data.trophies, 100);
    const pct = (v) => Math.max(0, Math.min(100, (v / maxTr) * 100));
    // Les nœuds sont ramenés dans 4%..96% : aucune carte coupée aux bords.
    const pos = (v) => 4 + pct(v) * 0.92;

    const next = caps.find(c => !c.unlocked);
    if (next) {
      const prevT = Math.max(0, ...caps.filter(c => c.unlocked).map(c => c.trophies));
      const span = Math.max(1, next.trophies - prevT);
      const p = Math.max(0, Math.min(100, ((data.trophies - prevT) / span) * 100));
      this.el.trNext.innerHTML =
        `Prochaine capacité : <b style="color:${hex(next.color)}">${next.name}</b> à ${next.trophies} trs
         <div class="bar"><i style="width:${p.toFixed(1)}%"></i><em>${data.trophies} / ${next.trophies}</em></div>`;
    } else {
      this.el.trNext.innerHTML = "Toutes les capacités sont débloquées. Légende d'OXIDE !";
    }

    // Nœuds posés sur la droite (traits verticaux + carte au survol/clic)
    // Les cartes alternent AU-DESSUS / EN-DESSOUS de la ligne : jamais de
    // chevauchement, même quand deux seuils sont proches.
    const nodes = caps.map((c, i) => {
      const sel = c.id === this.selectedCap;
      const left = pos(c.trophies);
      return `
      <div class="tr-node ${c.unlocked ? 'unlocked' : 'locked'} ${sel ? 'selected' : ''}"
           data-cap="${c.id}" style="--fc:${hex(c.color)}; left:${left}%">
        <i class="tr-tick"></i>
        <div class="tr-card ${i % 2 ? 'tr-below' : ''}">
          <b>${c.name}</b>
          <span>${c.role}</span>
          <span class="tr-power">${c.power ? '⚡ ' + c.power.name : ''}</span>
          <em class="tr-thresh">${c.trophies} trs</em>
          ${sel ? '<em class="fc-badge">CHOISI</em>' : ''}
          ${c.unlocked ? '' : `<em class="tr-lock">🔒</em>`}
        </div>
      </div>`;
    }).join('');
    // Curseur « toi » sur la droite
    const you = `<div class="tr-you" style="left:${pos(data.trophies)}%"><i></i><span>${data.trophies} trs</span></div>`;
    this.el.trRoad.innerHTML = `
      <div class="tr-line"><i class="tr-line-fill" style="width:${pct(data.trophies)}%"></i></div>
      ${nodes}${you}`;
  }

  // ---------- Sélection de la capacité (avant le départ de la partie) ----------
  renderQueueCaps() {
    const data = this.capsData;
    if (!data) return;
    this.el.queueCaps.innerHTML = data.capacities.map(c => {
      const sel = c.id === this.selectedCap;
      return `
      <button class="fighter-mini ${c.unlocked ? '' : 'locked'} ${sel ? 'selected' : ''}"
              data-cap="${c.id}" style="--fc:${hex(c.color)}" ${c.unlocked ? '' : 'disabled'}>
        <b>${c.name}</b>
        <span>${c.power ? '⚡ ' + c.power.name : 'POUVOIR'} · ${c.hp} PV</span>
        ${c.unlocked ? '' : `<em>🔒 ${c.trophies}</em>`}
      </button>`;
    }).join('');
    const cur = data.capacities.find(c => c.id === this.selectedCap);
    this.el.queueCapName.textContent = cur ? cur.name : 'FUSION';
    this.el.queueCapName.style.color = cur ? hex(cur.color) : '#3adcd4';
  }

  selectCap(id) {
    if (!this.capsData) return;
    const c = this.capsData.capacities.find(x => x.id === id);
    if (!c || !c.unlocked) { this.cb.onCapLocked && this.cb.onCapLocked(c); return; }
    this.selectedCap = id;
    this.renderTrophies();
    this.renderQueueCaps();
    this.cb.onCapPick(id);
  }

  showQueue(cd, n) {
    this.hideAll();
    this.el.queue.hidden = false;
    if (this.el.queueMode) {
      const m = MODES_UI.find(x => x[0] === this.selectedMode);
      this.el.queueMode.textContent = m ? m[1] : '1V1';
    }
    this.renderQueueCaps();
    this.updateQueue(cd, n);
  }
  updateQueue(cd, n) {
    if (cd > 0) {
      this.el.queueTitle.textContent = 'Départ imminent';
      this.el.queueCd.textContent = '0:0' + cd;
    } else {
      this.el.queueTitle.textContent = 'Recherche de joueurs…';
      this.el.queueCd.textContent = '—';
    }
    this.el.queueN.textContent = `${n} joueur${n > 1 ? 's' : ''} en file — les bots complètent les équipes`;
  }
  hideQueue() { this.el.queue.hidden = true; }

  showErr(code) {
    const msgs = {
      BAD_UNAME: 'Pseudo : 3-16 caractères (lettres, chiffres, _ . -)',
      BAD_PWORD: 'Mot de passe : 4 caractères minimum',
      UNAME_TAKEN: 'Ce pseudo est déjà pris',
      BAD_CREDENTIALS: 'Pseudo ou mot de passe incorrect',
      BANNED: 'Ce compte est banni',
      RATE_LIMITED: 'Trop de tentatives, patiente un peu',
      SERVER_ERROR: 'Erreur serveur, réessaie',
      NETWORK: 'Serveur injoignable (réveil possible) — réessaie dans ~30 s'
    };
    this.el.err.textContent = msgs[code] || code || 'Erreur';
    this.el.err.hidden = false;
  }
  hideErr() { this.el.err.hidden = true; }

  toast(msg, dur = 2600) {
    this.el.toast.textContent = msg;
    this.el.toast.hidden = false;
    clearTimeout(this._toastT);
    this._toastT = setTimeout(() => { this.el.toast.hidden = true; }, dur);
  }
}
