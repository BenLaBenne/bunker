// src/ui/Menu.js — Écrans DOM : authentification (uname & pword), menu principal
// (JOUER), route des Trophées (fighters à débloquer), sélection du fighter avant
// le départ de la partie, paramètres (contrôles PC/mobile, qualité, sons).
import { sfx } from '../audio.js';

const hex = (c) => '#' + (c || 0x4aa3ff).toString(16).padStart(6, '0');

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
      play: $('btn-play'), btnParams: $('btn-params'), btnTrophies: $('btn-trophies'),
      btnAdmin: $('btn-admin'), admin: $('screen-admin'),
      trTotal: $('tr-total'), trProgress: $('tr-progress'), trRoad: $('tr-road'),
      btnTrophiesBack: $('btn-trophies-back'),
      setControls: $('set-controls'), setQuality: $('set-quality'),
      setSound: $('set-sound'), setVibrate: $('set-vibrate'),
      logout: $('btn-logout'), paramsBack: $('btn-params-back'),
      queueTitle: $('queue-title'), queueCd: $('queue-cd'), queueN: $('queue-n'),
      queueFighters: $('queue-fighters'), queueFighterName: $('queue-fighter-name'),
      cancelQueue: $('btn-cancel-queue')
    };

    this.mode = 'login';
    this.fightersData = null;
    this.selectedFighter = 'ranger';
    this.el.tabLogin.addEventListener('click', () => this.setMode('login'));
    this.el.tabRegister.addEventListener('click', () => this.setMode('register'));
    this.el.go.addEventListener('click', () => this.submit());
    this.el.pword.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.submit(); });
    this.el.uname.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.el.pword.focus(); });
    this.el.play.addEventListener('click', () => { sfx.init(); sfx.play('click'); this.cb.onPlay(); });
    this.el.btnParams.addEventListener('click', () => { sfx.init(); this.showParams(); });
    this.el.paramsBack.addEventListener('click', () => this.showMain());
    if (this.el.btnAdmin) this.el.btnAdmin.addEventListener('click', () => { sfx.init(); sfx.play('click'); this.cb.onAdmin(); });
    this.el.btnTrophies.addEventListener('click', () => { sfx.init(); sfx.play('click'); this.cb.onTrophies(); });
    this.el.btnTrophiesBack.addEventListener('click', () => this.showMain());
    this.el.logout.addEventListener('click', () => this.cb.onLogout());
    this.el.cancelQueue.addEventListener('click', () => this.cb.onCancelQueue());
    [this.el.setControls, this.el.setQuality, this.el.setSound, this.el.setVibrate].forEach(el =>
      el.addEventListener('change', () => this.cb.onSettings(this.readSettings())));

    // Sélection de fighter (écran trophées + file d'attente) : délégation de clic
    const pickHandler = (e) => {
      const card = e.target.closest('[data-fighter]');
      if (!card || card.classList.contains('locked')) return;
      sfx.play('click');
      this.selectFighter(card.dataset.fighter);
    };
    this.el.trRoad.addEventListener('click', pickHandler);
    this.el.queueFighters.addEventListener('click', pickHandler);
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

  /** Masque tous les écrans menu (y compris le panneau admin). */
  hideAll() {
    this.el.auth.hidden = true; this.el.params.hidden = true;
    this.el.queue.hidden = true; this.el.trophies.hidden = true; this.el.main.hidden = true;
    if (this.el.admin) this.el.admin.hidden = true;
  }

  setUser(user) {
    this.el.unameL.textContent = user.uname;
    this.el.menuTrophies.textContent = `${user.trophies || 0} trophées`;
    const k = user.kills || 0, w = user.wins || 0, m = user.matches || 0;
    this.el.stats.textContent = `${w} victoires · ${k} éliminations · ${m} parties`;
    if (user.fighter) this.selectedFighter = user.fighter;
    // Bouton ADMIN uniquement pour is_admin = 1
    if (this.el.btnAdmin) this.el.btnAdmin.hidden = !user.is_admin;
  }

  // ---------- Route des Trophées ----------
  setFighters(data) {
    this.fightersData = data;
    if (data && data.selected) this.selectedFighter = data.selected;
  }

  renderTrophies() {
    const data = this.fightersData;
    if (!data) return;
    this.el.trTotal.textContent = data.trophies;
    // progression vers le prochain déblocage
    const locked = data.fighters.filter(f => !f.unlocked).sort((a, b) => a.trophies - b.trophies);
    const next = locked[0];
    if (next) {
      const prevT = Math.max(0, ...data.fighters.filter(f => f.unlocked).map(f => f.trophies));
      const span = Math.max(1, next.trophies - prevT);
      const pct = Math.max(0, Math.min(100, ((data.trophies - prevT) / span) * 100));
      this.el.trProgress.innerHTML =
        `Prochain fighter : <b style="color:${hex(next.color)}">${next.name}</b> — ${next.trophies} trophées requis
         <div class="bar"><i style="width:${pct.toFixed(1)}%"></i><em>${data.trophies} / ${next.trophies}</em></div>`;
    } else {
      this.el.trProgress.innerHTML = 'Tous les fighters sont débloqués. Légende du bunker !';
    }
    this.el.trRoad.innerHTML = data.fighters.map(f => {
      const sel = f.id === this.selectedFighter;
      return `
      <div class="fighter-card ${f.unlocked ? 'unlocked' : 'locked'} ${sel ? 'selected' : ''}"
           data-fighter="${f.id}" style="--fc:${hex(f.color)}">
        <div class="fc-head">
          <i class="fc-dot"></i>
          <b>${f.name}</b>
          <span class="fc-role">${f.role}</span>
          ${sel ? '<em class="fc-badge">CHOISI</em>' : ''}
        </div>
        <div class="fc-stats">
          <div><span>PV</span><b>${f.hp}</b></div>
          <div><span>VITESSE</span><b>${f.speed}</b></div>
          <div><span>DÉGÂTS</span><b>${f.attack.dmg}${f.attack.pellets > 1 ? '×' + f.attack.pellets : ''}</b></div>
          <div><span>PORTÉE</span><b>${f.attack.range}</b></div>
          <div><span>MUNITIONS</span><b>${f.ammo}</b></div>
        </div>
        <div class="fc-desc"><b>${f.attack.name}</b> — ${f.desc}</div>
        <div class="fc-super"><b>SUPER : ${f.super.name}</b> — ${f.super.desc}</div>
        ${f.unlocked ? '' : `<div class="fc-lock">🔒 ${f.trophies} trophées pour débloquer</div>`}
      </div>`;
    }).join('');
  }

  // ---------- Sélection du fighter (avant le départ de la partie) ----------
  renderQueueFighters() {
    const data = this.fightersData;
    if (!data) return;
    this.el.queueFighters.innerHTML = data.fighters.map(f => {
      const sel = f.id === this.selectedFighter;
      return `
      <button class="fighter-mini ${f.unlocked ? '' : 'locked'} ${sel ? 'selected' : ''}"
              data-fighter="${f.id}" style="--fc:${hex(f.color)}" ${f.unlocked ? '' : 'disabled'}>
        <b>${f.name}</b>
        <span>${f.attack.kind === 'melee' ? 'MÊLÉE' : f.attack.kind === 'lob' ? 'LOB' : 'TIR'} · ${f.hp} PV</span>
        ${f.unlocked ? '' : `<em>🔒 ${f.trophies}</em>`}
      </button>`;
    }).join('');
    const cur = data.fighters.find(f => f.id === this.selectedFighter);
    this.el.queueFighterName.textContent = cur ? cur.name : 'RANGER';
    this.el.queueFighterName.style.color = cur ? hex(cur.color) : '#4aa3ff';
  }

  selectFighter(id) {
    if (!this.fightersData) return;
    const f = this.fightersData.fighters.find(x => x.id === id);
    if (!f || !f.unlocked) return;
    this.selectedFighter = id;
    this.renderTrophies();
    this.renderQueueFighters();
    this.cb.onFighterPick(id);
  }

  showQueue(cd, n) {
    this.hideAll();
    this.el.queue.hidden = false;
    this.renderQueueFighters();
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
    this.el.queueN.textContent = `${n} joueur${n > 1 ? 's' : ''} en file — les bots complètent la partie`;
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
