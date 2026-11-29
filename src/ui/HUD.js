// src/ui/HUD.js — Interface de jeu en DOM (au-dessus du canvas) : barre de vie,
// munitions, cubes, super, compte à rebours zone, kill feed, bannières, écran de
// fin, SCORES selon le mode (DM / TDM), réapparition, EMOTES et TAG au sol.
// Boutons TIR / SUPER = joysticks façon BrawlStars (knob qui suit le doigt/souris).
export class HUD {
  constructor(root, cb) {
    this.cb = cb;
    this.root = root;
    root.innerHTML = `
      <div id="hud-top">
        <div class="hud-chip" id="alive-badge"><b id="alive-n">10</b><span>VIVANTS</span></div>
        <div class="hud-chip score-chip" id="score-chip" hidden><b id="score-mine">0</b><span id="score-lbl">KILLS</span><b id="score-their">0</b></div>
        <div class="hud-chip" id="zone-chip"><b id="zone-txt">—</b><span id="zone-lbl">ZONE</span></div>
        <div class="hud-chip kills-chip" id="kills-chip" hidden><b id="kills-n">0</b><span>KILLS</span></div>
      </div>
      <div id="killfeed"></div>
      <div id="hud-bottom">
        <div id="self-bar">
          <div id="fighter-chip"><i id="fighter-dot"></i><b id="fighter-name">—</b></div>
          <div id="hp-wrap"><div id="hp-fill"></div><span id="hp-text">3600</span></div>
          <div id="ammo-pips"></div>
          <div id="cubes-chip"><b id="cube-n">0</b><span>CUBES</span></div>
        </div>
      </div>
      <div id="respawn-banner" hidden><b>RÉAPPARITION DANS</b><span id="respawn-s">3</span></div>
      <div id="emote-bar" hidden>
        <button class="emote-btn" data-em="0"><i></i></button>
        <button class="emote-btn" data-em="1"><i></i></button>
        <button class="emote-btn" data-em="2"><i></i></button>
        <button class="emote-btn" data-em="3"><i></i></button>
        <button id="tag-btn" title="Tag au sol (T)"><span>TAG</span></button>
      </div>
      <div id="pc-hint"></div>
      <button id="super-btn"><i id="super-fill"></i><span>SUPER</span><i id="super-knob"></i></button>
      <button id="fire-btn"><span>TIR</span><i id="fire-knob"></i></button>
      <div id="joy-base"><div id="joy-knob"></div></div>
      <div id="banner"><b id="banner-txt"></b><span id="banner-sub"></span></div>
      <div id="spec-bar" hidden>Spectateur : <b id="spec-name">—</b>
        <button id="spec-prev" class="spec-btn" title="Joueur précédent">◀</button>
        <button id="spec-next" class="spec-btn" title="Joueur suivant">▶</button>
        <span class="spec-tip">(ou clique sur un joueur)</span>
        <button id="btn-quit-match">Quitter</button></div>
      <div id="end-screen" hidden>
        <div id="end-card">
          <b id="end-title">VICTOIRE</b>
          <div id="end-rank"></div>
          <div id="end-gains"></div>
          <div id="end-unlock" hidden></div>
          <ol id="end-list"></ol>
          <button id="btn-continue">CONTINUER</button>
        </div>
      </div>
      <div id="mobile-hint" hidden>Tourne ton téléphone pour mieux voir</div>
    `;
    const $ = (id) => root.querySelector('#' + id);
    this.el = {
      aliveN: $('alive-n'), zoneTxt: $('zone-txt'), zoneLbl: $('zone-lbl'),
      scoreChip: $('score-chip'), scoreMine: $('score-mine'), scoreLbl: $('score-lbl'),
      scoreTheir: $('score-their'), killsChip: $('kills-chip'), killsN: $('kills-n'),
      hpFill: $('hp-fill'), hpText: $('hp-text'), ammo: $('ammo-pips'),
      cubeN: $('cube-n'), superBtn: $('super-btn'), superFill: $('super-fill'),
      fireBtn: $('fire-btn'), fireKnob: $('fire-knob'), superKnob: $('super-knob'),
      joyBase: $('joy-base'), joyKnob: $('joy-knob'),
      fighterName: $('fighter-name'), fighterDot: $('fighter-dot'),
      banner: $('banner'), bannerTxt: $('banner-txt'), bannerSub: $('banner-sub'),
      killfeed: $('killfeed'), specBar: $('spec-bar'), specName: $('spec-name'),
      specPrev: $('spec-prev'), specNext: $('spec-next'),
      respawnBanner: $('respawn-banner'), respawnS: $('respawn-s'),
      emoteBar: $('emote-bar'), tagBtn: $('tag-btn'),
      endScreen: $('end-screen'), endTitle: $('end-title'), endRank: $('end-rank'),
      endGains: $('end-gains'), endUnlock: $('end-unlock'), endList: $('end-list'),
      quitBtn: $('btn-quit-match'), contBtn: $('btn-continue'),
      mobileHint: $('mobile-hint'), pcHint: $('pc-hint')
    };
    this.bannerT = 0;
    this._bannerTimer = null;
    this._feedTimers = [];
    this._ammoN = 0;
    this._ammoV = '';
    this._fighterId = '';
    this._modeKey = 'solo';

    // Boutons tactiles/souris : la logique joystick est gérée par Controls.attachButton
    this.el.quitBtn.addEventListener('click', () => cb.onQuit());
    this.el.contBtn.addEventListener('click', () => cb.onContinue());
    if (this.el.specPrev) this.el.specPrev.addEventListener('click', () => cb.onSpecPrev && cb.onSpecPrev());
    if (this.el.specNext) this.el.specNext.addEventListener('click', () => cb.onSpecNext && cb.onSpecNext());
    // Emotes (barre) + tag
    for (const btn of root.querySelectorAll('.emote-btn')) {
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        cb.onEmote && cb.onEmote(Number(btn.dataset.em));
      });
    }
    this.el.tagBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      cb.onTag && cb.onTag();
    });
  }

  /** Connecte les boutons TIR / SUPER au système de joysticks. */
  attachControls(controls) {
    controls.attachButton(this.el.fireBtn, 'attack');
    controls.attachButton(this.el.superBtn, 'super');
  }

  show() { this.root.hidden = false; }
  hide() { this.root.hidden = true; }
  setMobile(m) { this.root.classList.toggle('hud--mobile', !!m); }

  /** N'affiche que ce qu'il faut : en mode souris (PC) aucun joystick/bouton TIR. */
  setControlsMode(mode) {
    this.root.classList.toggle('hud--mouse', mode === 'mouse');
  }

  setHint(txt) { this.el.pcHint.textContent = txt || ''; this.el.pcHint.hidden = !txt; }

  /** Configure les chips selon le mode (scores DM/TDM, équipes duo/trio…). */
  setMode(mode) {
    this._modeKey = mode.key;
    const isDm = mode.key === 'dm';
    const isTdm = mode.key === 'tdm';
    this.el.scoreChip.hidden = !isDm && !isTdm;
    this.el.scoreLbl.textContent = isDm ? 'KILLS' : (isTdm ? 'ÉQUIPE' : 'KILLS');
    this.el.killsChip.hidden = !isDm;
    this.el.emoteBar.hidden = false;
  }

  /** Emotes équipées : noms affichés dans les 4 slots (+ TAG). */
  setEmotes(list) {
    const NAMES = { thumb: 'Pouce', laugh: 'LOL', gg: 'GG', angry: 'Grr',
      cry: 'Snif', heart: 'Coeur', zzz: 'Zzz', hi: 'Salut' };
    const btns = this.root.querySelectorAll('.emote-btn');
    btns.forEach((btn, i) => {
      const id = list && list[i];
      btn.classList.toggle('empty', !id);
      btn.innerHTML = id ? (NAMES[id] || id) : '—';
      btn.disabled = !id;
    });
  }

  setFighter(F) {
    if (!F || this._fighterId === F.id) return;
    this._fighterId = F.id;
    this.el.fighterName.textContent = F.name;
    this.el.fighterDot.style.background = '#' + (F.color || 0x4aa3ff).toString(16).padStart(6, '0');
    this.el.superBtn.querySelector('span').textContent = F.super ? F.super.name : 'SUPER';
    this._ammoN = 0; this._ammoV = '';   // force re-render des pips
  }

  setAlive(n) { this.el.aliveN.textContent = n; }
  setTeamsAlive(n) { this.el.aliveN.textContent = n; }

  /** Scores DM ([mesKills, meilleur]) / TDM ([mon équipe, adverse]). */
  setScore(sc, mode) {
    this.el.scoreMine.textContent = sc[0];
    this.el.scoreTheir.textContent = sc[1];
    this.el.scoreMine.classList.toggle('lead', sc[0] >= sc[1]);
    if (mode === 'tdm' && sc[0] >= 20) this.el.scoreMine.classList.add('win-close');
    if (mode === 'dm') this.el.killsN.textContent = sc[0];
  }

  setKills(n) { if (this._modeKey !== 'dm') this.el.killsN.textContent = n; }

  setZone(txt, urgent) {
    this.el.zoneTxt.textContent = txt;
    this.el.zoneLbl.textContent = urgent ? 'RADIUM !' : 'ZONE';
    this.el.zoneTxt.classList.toggle('urgent', !!urgent);
  }

  /** Bandeau de réapparition (DM / TDM). null → caché. */
  respawn(sec) {
    this.el.respawnBanner.hidden = sec === null || sec === undefined;
    if (sec !== null && sec !== undefined) {
      this.el.respawnS.textContent = (Math.round(sec * 10) / 10).toFixed(1);
    }
  }

  setSelf(hp, mhp, ammo, ammoT, reloadS, cubes, chg, ammoMax = 3) {
    const pct = Math.max(0, Math.min(100, (hp / mhp) * 100));
    this.el.hpFill.style.width = pct + '%';
    this.el.hpFill.style.background = pct > 50 ? '#5ede6b' : pct > 25 ? '#ffd23e' : '#ff5252';
    this.el.hpText.textContent = Math.max(0, Math.round(hp));
    const ammoKey = ammoMax + ':' + ammo + ':' + ammoT.toFixed(1);
    if (this._ammoN !== ammoMax || this._ammoV !== ammoKey) {
      this._ammoN = ammoMax; this._ammoV = ammoKey;
      let html = '';
      for (let i = 0; i < ammoMax; i++) {
        const state = i < ammo ? 'full' : (i === ammo && ammoT > 0 ? 'loading' : 'empty');
        const pctLoad = state === 'loading' ? Math.round((ammoT / reloadS) * 100) : 0;
        html += `<i class="${state}" style="--p:${pctLoad}%"></i>`;
      }
      this.el.ammo.innerHTML = html;
    }
    this.el.cubeN.textContent = cubes;
    this.el.superFill.style.setProperty('--p', Math.round(chg * 100) + '%');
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

  showEnd(results, youId, gains, newTrophies) {
    const me = results.find(r => r.id === youId);
    const win = me && me.rank === 1;
    this.el.endTitle.textContent = win ? 'VICTOIRE !' : 'DÉFAITE';
    this.el.endTitle.className = win ? 'win' : 'lose';
    this.el.endRank.textContent = me ? `Rang #${me.rank} sur ${results.length}` : '';
    this.el.endRank.className = win ? 'win' : 'lose';
    this.el.endGains.textContent = gains
      ? `${gains.trophies >= 0 ? '+' : ''}${gains.trophies} trophées   +${gains.coins} pièces   +${gains.xp} xp` : '';
    if (typeof newTrophies === 'number') {
      this.el.endGains.textContent += `   ·  total : ${newTrophies} trophées`;
    }
    this.el.endList.innerHTML = results.map(r => {
      const mine = r.id === youId;
      return `<li class="${mine ? 'me' : ''} ${r.rank === 1 ? 'first' : ''}">
        <span class="rk">${r.rank}</span><span class="nm">${esc(r.uname)}</span>
        <span class="st">${r.kills} élim.</span></li>`;
    }).join('');
    this.el.endUnlock.hidden = true;
    this.el.endScreen.hidden = false;
    if (win) this.el.endTitle.animate([{ transform: 'scale(0.6)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }],
      { duration: 350, easing: 'cubic-bezier(.2,1.6,.4,1)' });
  }

  /** Affiche « Nouveau fighter débloqué » sur l'écran de fin. */
  showUnlock(names) {
    if (!names || !names.length) return;
    this.el.endUnlock.textContent = 'NOUVEAU FIGHTER DÉBLOQUÉ : ' + names.join(' · ');
    this.el.endUnlock.hidden = false;
  }

  hideEnd() { this.el.endScreen.hidden = true; }

  setMobileHint(show) { this.el.mobileHint.hidden = !show; }

  /** Visuel du joystick de déplacement (appelé chaque frame). */
  joystick(state) {
    if (!state) { this.el.joyBase.style.display = 'none'; return; }
    this.el.joyBase.style.display = 'block';
    this.el.joyBase.style.left = state.x + 'px';
    this.el.joyBase.style.top = state.y + 'px';
    this.el.joyKnob.style.transform = `translate(${state.dx}px, ${state.dy}px)`;
  }

  /** Knob du joystick de tir/super dans son bouton (appelé chaque frame). */
  aimKnob(kind, st) {
    const knob = kind === 'attack' ? this.el.fireKnob : this.el.superKnob;
    const btn = kind === 'attack' ? this.el.fireBtn : this.el.superBtn;
    if (!st) { knob.style.transform = 'translate(0, 0)'; btn.classList.remove('dragging'); return; }
    knob.style.transform = `translate(${st.dx}px, ${st.dy}px)`;
    btn.classList.toggle('dragging', !!st.dragged);
  }
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
