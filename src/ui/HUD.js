// src/ui/HUD.js — Interface de jeu en DOM (au-dessus du canvas) : barre de vie,
// munitions, cubes, super, compte à rebours zone, kill feed, bannières, écran de fin.
export class HUD {
  constructor(root, cb) {
    this.cb = cb;
    this.root = root;
    root.innerHTML = `
      <div id="hud-top">
        <div class="hud-chip" id="alive-badge"><b id="alive-n">10</b><span>VIVANTS</span></div>
        <div class="hud-chip" id="zone-chip"><b id="zone-txt">—</b><span id="zone-lbl">ZONE</span></div>
      </div>
      <div id="killfeed"></div>
      <div id="hud-bottom">
        <div id="self-bar">
          <div id="hp-wrap"><div id="hp-fill"></div><span id="hp-text">3600</span></div>
          <div id="ammo-pips"></div>
          <div id="cubes-chip"><b id="cube-n">0</b><span>CUBES</span></div>
        </div>
      </div>
      <div id="pc-hint">ZQSD déplacer · souris viser · clic tirer · <b>E</b> SUPER</div>
      <button id="super-btn"><i id="super-fill"></i><span>SUPER</span></button>
      <button id="fire-btn"><span>TIR</span></button>
      <div id="joy-base"><div id="joy-knob"></div></div>
      <div id="banner"><b id="banner-txt"></b><span id="banner-sub"></span></div>
      <div id="spec-bar" hidden>Spectateur : <b id="spec-name">—</b>
        <button id="btn-quit-match">Quitter</button></div>
      <div id="end-screen" hidden>
        <div id="end-card">
          <b id="end-title">VICTOIRE</b>
          <div id="end-rank"></div>
          <div id="end-gains"></div>
          <ol id="end-list"></ol>
          <button id="btn-continue">CONTINUER</button>
        </div>
      </div>
      <div id="mobile-hint" hidden>Tourne ton téléphone pour mieux voir</div>
    `;
    const $ = (id) => root.querySelector('#' + id);
    this.el = {
      aliveN: $('alive-n'), zoneTxt: $('zone-txt'), zoneLbl: $('zone-lbl'),
      hpFill: $('hp-fill'), hpText: $('hp-text'), ammo: $('ammo-pips'),
      cubeN: $('cube-n'), superBtn: $('super-btn'), superFill: $('super-fill'),
      fireBtn: $('fire-btn'), joyBase: $('joy-base'), joyKnob: $('joy-knob'),
      banner: $('banner'), bannerTxt: $('banner-txt'), bannerSub: $('banner-sub'),
      killfeed: $('killfeed'), specBar: $('spec-bar'), specName: $('spec-name'),
      endScreen: $('end-screen'), endTitle: $('end-title'), endRank: $('end-rank'),
      endGains: $('end-gains'), endList: $('end-list'), quitBtn: $('btn-quit-match'),
      contBtn: $('btn-continue'), mobileHint: $('mobile-hint')
    };
    this.bannerT = 0;
    this._bannerTimer = null;
    this._feedTimers = [];

    // Boutons tactiles
    const bindHold = (el, down, up) => {
      el.addEventListener('touchstart', (e) => { e.preventDefault(); down(); }, { passive: false });
      el.addEventListener('touchend', (e) => { e.preventDefault(); if (up) up(); }, { passive: false });
      el.addEventListener('touchcancel', () => up && up());
      el.addEventListener('mousedown', (e) => { e.preventDefault(); down(); });
      el.addEventListener('mouseup', () => up && up());
      el.addEventListener('mouseleave', () => up && up());
    };
    bindHold(this.el.fireBtn, () => cb.onFire(true), () => cb.onFire(false));
    bindHold(this.el.superBtn, () => cb.onSuper(), () => {});
    this.el.quitBtn.addEventListener('click', () => cb.onQuit());
    this.el.contBtn.addEventListener('click', () => cb.onContinue());
  }

  show() { this.root.hidden = false; }
  hide() { this.root.hidden = true; }
  setMobile(m) { this.root.classList.toggle('hud--mobile', !!m); }

  setAlive(n) { this.el.aliveN.textContent = n; }

  setZone(txt, urgent) {
    this.el.zoneTxt.textContent = txt;
    this.el.zoneLbl.textContent = urgent ? 'RADIUM !' : 'ZONE';
    this.el.zoneTxt.classList.toggle('urgent', !!urgent);
  }

  setSelf(hp, mhp, ammo, ammoT, reloadS, cubes, chg) {
    const pct = Math.max(0, Math.min(100, (hp / mhp) * 100));
    this.el.hpFill.style.width = pct + '%';
    this.el.hpFill.style.background = pct > 50 ? '#5ede6b' : pct > 25 ? '#ffd23e' : '#ff5252';
    this.el.hpText.textContent = Math.max(0, Math.round(hp));
    if (this._ammoN !== 3 || this._ammoV !== ammo + ':' + ammoT.toFixed(1)) {
      this._ammoN = 3; this._ammoV = ammo + ':' + ammoT.toFixed(1);
      let html = '';
      for (let i = 0; i < 3; i++) {
        const state = i < ammo ? 'full' : (i === ammo && ammoT > 0 ? 'loading' : 'empty');
        const pctLoad = state === 'loading' ? Math.round((ammoT / reloadS) * 100) : 0;
        html += `<i class="${state}" style="--p:${pctLoad}%"></i>`;
      }
      this.el.ammo.innerHTML = html;
    }
    this.el.cubeN.textContent = cubes;
    this.el.superFill.style.width = Math.round(chg * 100) + '%';
    this.el.superBtn.classList.toggle('ready', chg >= 1);
  }

  killFeed(killer, victim, mine) {
    const row = document.createElement('div');
    row.className = 'feed-row' + (mine ? ' mine' : '');
    row.innerHTML = killer
      ? `<b>${esc(killer)}</b><i>✕</i><b>${esc(victim)}</b>`
      : `<b>${esc(victim)}</b><i>☢</i>`;
    this.el.killfeed.appendChild(row);
    while (this.el.killfeed.children.length > 4) this.el.killfeed.firstChild.remove();
    const to = setTimeout(() => row.remove(), 4200);
    this._feedTimers.push(to);
  }

  banner(txt, sub = '', dur = 1600) {
    this.el.bannerTxt.textContent = txt;
    this.el.bannerSub.textContent = sub;
    this.el.banner.classList.add('show');
    clearTimeout(this._bannerTimer);
    this._bannerTimer = setTimeout(() => this.el.banner.classList.remove('show'), dur);
  }

  spectate(name) {
    this.el.specBar.hidden = !name;
    this.el.specName.textContent = name || '—';
  }

  showEnd(results, youId, gains) {
    const me = results.find(r => r.id === youId);
    const win = me && me.rank === 1;
    this.el.endTitle.textContent = win ? 'VICTOIRE !' : 'ÉLIMINÉ';
    this.el.endTitle.className = win ? 'win' : 'lose';
    this.el.endRank.textContent = me ? `Rang #${me.rank} sur ${results.length}` : '';
    this.el.endRank.className = win ? 'win' : 'lose';
    this.el.endGains.textContent = gains
      ? `+${gains.trophies} trophées   +${gains.coins} pièces   +${gains.xp} xp` : '';
    this.el.endList.innerHTML = results.map(r => {
      const mine = r.id === youId;
      return `<li class="${mine ? 'me' : ''} ${r.rank === 1 ? 'first' : ''}">
        <span class="rk">${r.rank}</span><span class="nm">${esc(r.uname)}${r.bot ? '' : ''}</span>
        <span class="st">${r.kills} élim.</span></li>`;
    }).join('');
    this.el.endScreen.hidden = false;
    if (win) this.el.endTitle.animate([{ transform: 'scale(0.6)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }],
      { duration: 350, easing: 'cubic-bezier(.2,1.6,.4,1)' });
  }

  hideEnd() { this.el.endScreen.hidden = true; }

  setMobileHint(show) { this.el.mobileHint.hidden = !show; }

  /** Visuel du joystick (appelé chaque frame). */
  joystick(state) {
    if (!state) { this.el.joyBase.style.display = 'none'; return; }
    this.el.joyBase.style.display = 'block';
    this.el.joyBase.style.left = state.x + 'px';
    this.el.joyBase.style.top = state.y + 'px';
    this.el.joyKnob.style.transform = `translate(${state.dx}px, ${state.dy}px)`;
  }
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
