// src/ui/Menu.js — Écrans DOM : authentification (uname & pword), menu principal
// (bouton JOUER), paramètres (contrôles PC/mobile, qualité, sons), file d'attente.
import { sfx } from '../audio.js';

export class Menu {
  constructor(cb) {
    this.cb = cb;
    const $ = (id) => document.getElementById(id);
    this.el = {
      auth: $('screen-auth'), main: $('screen-main'), params: $('screen-params'),
      queue: $('screen-queue'), toast: $('toast'),
      tabLogin: $('tab-login'), tabRegister: $('tab-register'),
      uname: $('auth-uname'), pword: $('auth-pword'), err: $('auth-err'), go: $('auth-go'),
      unameL: $('menu-uname'), trophies: $('menu-trophies'), stats: $('menu-stats'),
      play: $('btn-play'), btnParams: $('btn-params'),
      setControls: $('set-controls'), setQuality: $('set-quality'),
      setSound: $('set-sound'), setVibrate: $('set-vibrate'),
      logout: $('btn-logout'), paramsBack: $('btn-params-back'),
      queueTitle: $('queue-title'), queueCd: $('queue-cd'), queueN: $('queue-n'),
      cancelQueue: $('btn-cancel-queue')
    };

    this.mode = 'login';
    this.el.tabLogin.addEventListener('click', () => this.setMode('login'));
    this.el.tabRegister.addEventListener('click', () => this.setMode('register'));
    this.el.go.addEventListener('click', () => this.submit());
    this.el.pword.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.submit(); });
    this.el.uname.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.el.pword.focus(); });
    this.el.play.addEventListener('click', () => { sfx.init(); sfx.play('click'); this.cb.onPlay(); });
    this.el.btnParams.addEventListener('click', () => { sfx.init(); this.showParams(); });
    this.el.paramsBack.addEventListener('click', () => this.showMain());
    this.el.logout.addEventListener('click', () => this.cb.onLogout());
    this.el.cancelQueue.addEventListener('click', () => this.cb.onCancelQueue());
    [this.el.setControls, this.el.setQuality, this.el.setSound, this.el.setVibrate].forEach(el =>
      el.addEventListener('change', () => this.cb.onSettings(this.readSettings())));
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
    this.el.setControls.value = s.controls || 'auto';
    this.el.setQuality.value = s.quality || 'auto';
    this.el.setSound.checked = s.sound !== false;
    this.el.setVibrate.checked = s.vibrate !== false;
  }

  showAuth(err) {
    this.el.main.hidden = true; this.el.params.hidden = true;
    this.el.queue.hidden = true; this.el.auth.hidden = false;
    if (err) this.showErr(err);
    setTimeout(() => this.el.uname.focus(), 50);
  }

  showMain() {
    this.el.auth.hidden = true; this.el.params.hidden = true;
    this.el.queue.hidden = true; this.el.main.hidden = false;
  }

  showParams() { this.el.main.hidden = true; this.el.params.hidden = false; }

  setUser(user) {
    this.el.unameL.textContent = user.uname;
    this.el.trophies.textContent = `${user.trophies || 0} trophées`;
    const k = user.kills || 0, w = user.wins || 0, m = user.matches || 0;
    this.el.stats.textContent = `${w} victoires · ${k} éliminations · ${m} parties`;
  }

  showQueue(cd, n) {
    this.el.auth.hidden = true; this.el.main.hidden = true; this.el.params.hidden = true;
    this.el.queue.hidden = false;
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
