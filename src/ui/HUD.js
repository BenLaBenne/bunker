// src/ui/HUD.js — Interface de jeu en DOM (au-dessus du canvas) : barre de vie,
// munitions, cubes, super, GRENADES (fumigène/flash/glue/feu), MEMBRES
// (bras/jambes), arme ramassée, compte à rebours zone, kill feed, bannières,
// écran de fin, SCORES selon le mode (DM / TDM / DUEL), réapparition, À TERRE
// (showdown : survis 5 s), flash blanc (grenade flash), CACHE-CACHE (tirs du
// chercheur, transformation, chrono du caché), EMOTES et TAG au sol.
// Boutons TIR / SUPER / GRENADE = joysticks façon BrawlStars (knob qui suit le
// doigt/souris).
export class HUD {
  constructor(root, cb) {
    this.cb = cb;
    this.root = root;
    root.innerHTML = `
      <div id="flash-overlay" hidden></div>
      <div id="hud-top">
        <div class="hud-chip" id="alive-badge"><b id="alive-n">10</b><span>VIVANTS</span></div>
        <div class="hud-chip score-chip" id="score-chip" hidden><b id="score-mine">0</b><span id="score-lbl">KILLS</span><b id="score-their">0</b></div>
        <div class="hud-chip" id="round-chip" hidden><b id="round-n">1</b><span>MANCHE</span></div>
        <div class="hud-chip" id="zone-chip"><b id="zone-txt">—</b><span id="zone-lbl">ZONE</span></div>
        <div class="hud-chip kills-chip" id="kills-chip" hidden><b id="kills-n">0</b><span>KILLS</span></div>
        <div class="hud-chip" id="shots-chip" hidden><b id="shots-n">8</b><span>TIRS</span></div>
        <div class="hud-chip" id="survive-chip" hidden><b id="survive-t">—</b><span>SURVIS</span></div>
      </div>
      <div id="killfeed"></div>
      <div id="hud-bottom">
        <div id="self-bar">
          <div id="fighter-chip"><i id="fighter-dot"></i><b id="fighter-name">—</b></div>
          <div id="limb-bar" hidden>
            <i class="limb arm" id="limb-a1" title="Bras"></i><i class="limb arm" id="limb-a2" title="Bras"></i>
            <i class="limb leg" id="limb-l1" title="Jambe"></i><i class="limb leg" id="limb-l2" title="Jambe"></i>
          </div>
          <div id="weapon-chip" hidden><b id="weapon-name">—</b><span id="weapon-t"></span></div>
          <div id="hp-wrap"><div id="hp-fill"></div><span id="hp-text">3600</span></div>
          <div id="ammo-pips"></div>
          <div id="cubes-chip"><b id="cube-n">0</b><span>CUBES</span></div>
        </div>
        <div id="gren-bar" hidden>
          <button class="gren-chip sel" data-g="smoke" title="Fumigène (C pour changer)"><i></i><b>0</b></button>
          <button class="gren-chip" data-g="flash" title="Flash"><i></i><b>0</b></button>
          <button class="gren-chip" data-g="glue" title="Glue"><i></i><b>0</b></button>
          <button class="gren-chip" data-g="fire" title="Feu"><i></i><b>0</b></button>
        </div>
      </div>
      <div id="respawn-banner" hidden><b id="respawn-title">RÉAPPARITION DANS</b><span id="respawn-s">3</span></div>
      <div id="emote-bar" hidden>
        <button class="emote-btn" data-em="0"><i></i></button>
        <button class="emote-btn" data-em="1"><i></i></button>
        <button class="emote-btn" data-em="2"><i></i></button>
        <button class="emote-btn" data-em="3"><i></i></button>
        <button id="tag-btn" title="Tag au sol (T)"><span>TAG</span></button>
      </div>
      <div id="pc-hint"></div>
      <button id="super-btn"><i id="super-fill"></i><span>SUPER</span><i id="super-knob"></i></button>
      <button id="gren-btn" hidden><i id="gren-fill"></i><span>GREN</span><i id="gren-knob"></i></button>
      <button id="disg-btn" hidden><span>TRANSFO</span><i id="disg-cd"></i></button>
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
      aliveN: $('alive-n'), zoneTxt: $('zone-txt'), zoneLbl: $('zone-lbl'), zoneChip: $('zone-chip'),
      scoreChip: $('score-chip'), scoreMine: $('score-mine'), scoreLbl: $('score-lbl'),
      scoreTheir: $('score-their'), killsChip: $('kills-chip'), killsN: $('kills-n'),
      roundChip: $('round-chip'), roundN: $('round-n'),
      shotsChip: $('shots-chip'), shotsN: $('shots-n'),
      surviveChip: $('survive-chip'), surviveT: $('survive-t'),
      hpFill: $('hp-fill'), hpText: $('hp-text'), ammo: $('ammo-pips'),
      cubeN: $('cube-n'), superBtn: $('super-btn'), superFill: $('super-fill'),
      fireBtn: $('fire-btn'), fireKnob: $('fire-knob'), superKnob: $('super-knob'),
      grenBtn: $('gren-btn'), grenFill: $('gren-fill'), grenKnob: $('gren-knob'),
      grenBar: $('gren-bar'), disgBtn: $('disg-btn'), disgCd: $('disg-cd'),
      limbBar: $('limb-bar'), limbs: {
        a1: $('limb-a1'), a2: $('limb-a2'), l1: $('limb-l1'), l2: $('limb-l2')
      },
      weaponChip: $('weapon-chip'), weaponName: $('weapon-name'), weaponT: $('weapon-t'),
      flashOverlay: $('flash-overlay'),
      joyBase: $('joy-base'), joyKnob: $('joy-knob'),
      fighterName: $('fighter-name'), fighterDot: $('fighter-dot'),
      banner: $('banner'), bannerTxt: $('banner-txt'), bannerSub: $('banner-sub'),
      killfeed: $('killfeed'), specBar: $('spec-bar'), specName: $('spec-name'),
      specPrev: $('spec-prev'), specNext: $('spec-next'),
      respawnBanner: $('respawn-banner'), respawnTitle: $('respawn-title'), respawnS: $('respawn-s'),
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
    this._role = '';
    this._grenV = '';
    this._limbV = '';
    this._weaponV = '';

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
    // Sélection d'une grenade (chip) → serveur
    for (const chip of root.querySelectorAll('.gren-chip')) {
      chip.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.selectGrenade(chip.dataset.g);
      });
    }
    // Transformation (cache-cache)
    if (this.el.disgBtn) this.el.disgBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      cb.onDisguise && cb.onDisguise();
    });
  }

  /** Connecte les boutons TIR / SUPER / GRENADE au système de joysticks. */
  attachControls(controls) {
    controls.attachButton(this.el.fireBtn, 'attack');
    controls.attachButton(this.el.superBtn, 'super');
    controls.attachButton(this.el.grenBtn, 'gren');
  }

  show() { this.root.hidden = false; }
  hide() { this.root.hidden = true; }
  setMobile(m) { this.root.classList.toggle('hud--mobile', !!m); }

  /** N'affiche que ce qu'il faut : en mode souris (PC) aucun joystick/bouton TIR. */
  setControlsMode(mode) {
    this.root.classList.toggle('hud--mouse', mode === 'mouse');
  }

  setHint(txt) { this.el.pcHint.textContent = txt || ''; this.el.pcHint.hidden = !txt; }

  /** Configure les chips selon le mode (scores DM/TDM/duel, cache-cache…). */
  setMode(mode) {
    this._modeKey = mode.key;
    const isDm = mode.key === 'dm';
    const isTdm = mode.key === 'tdm';
    const isDuel = mode.key === 'duel';
    const isPh = mode.key === 'prophunt';
    this.el.scoreChip.hidden = !isDm && !isTdm && !isDuel;
    this.el.scoreLbl.textContent = isDuel ? 'MANCHES' : (isTdm ? 'ÉQUIPE' : 'KILLS');
    this.el.killsChip.hidden = !isDm;
    this.el.roundChip.hidden = !isDuel;
    this.el.zoneChip.hidden = isDuel || isPh;
    this.el.grenBar.hidden = !isDuel;
    this.el.grenBtn.hidden = !isDuel;
    this.el.limbBar.hidden = false;
    this.el.emoteBar.hidden = false;
    // Cache-cache : chips par rôle (définis par setRole)
    if (!isPh) { this.el.shotsChip.hidden = true; this.el.surviveChip.hidden = true; this.el.disgBtn.hidden = true; }
  }

  /** Cache-cache : rôle du joueur (seeker / hider / prop). */
  setRole(role) {
    this._role = role || '';
    const isPh = this._modeKey === 'prophunt';
    this.el.shotsChip.hidden = !(isPh && this._role === 'seeker');
    this.el.disgBtn.hidden = !(isPh && this._role === 'seeker');
    this.el.surviveChip.hidden = !(isPh && this._role === 'hider');
  }

  /** Tirs restants du chercheur + recharge de la transformation. */
  setShots(n, disgCd = 0) {
    if (this._modeKey !== 'prophunt' || this._role !== 'seeker') return;
    this.el.shotsN.textContent = n;
    this.el.shotsChip.classList.toggle('urgent', n <= 2);
    this.el.disgCd.textContent = disgCd > 0 ? `${disgCd}s` : 'PRÊT';
    this.el.disgBtn.classList.toggle('ready', disgCd <= 0);
  }

  /** Chrono du joueur caché. */
  setSurvive(secLeft) {
    if (this._modeKey !== 'prophunt' || this._role !== 'hider') return;
    const s = Math.max(0, Math.round(secLeft));
    this.el.surviveT.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  /** Numéro de manche (duel). */
  setRound(n) { if (this._modeKey === 'duel') this.el.roundN.textContent = n; }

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

  /** Scores DM ([mesKills, meilleur]) / TDM / DUEL ([mes manches, adversaire]). */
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

  /** Bandeau de réapparition (DM / TDM) ou À TERRE (showdown). null → caché. */
  respawn(sec, downed = false) {
    this.el.respawnBanner.hidden = sec === null || sec === undefined;
    if (sec !== null && sec !== undefined) {
      this.el.respawnTitle.textContent = downed ? 'À TERRE — SURVIS !' : 'RÉAPPARITION DANS';
      this.el.respawnBanner.classList.toggle('downed', !!downed);
      this.el.respawnS.textContent = (Math.round(sec * 10) / 10).toFixed(1);
    }
  }

  /** Voile blanc de l'aveuglement (grenade flash). 0 → invisible. */
  setFlash(intensity) {
    const v = Math.max(0, Math.min(1, intensity || 0));
    this.el.flashOverlay.hidden = v <= 0.02;
    this.el.flashOverlay.style.opacity = v.toFixed(2);
  }

  /** Icônes MEMBRES : 2 bras + 2 jambes (perdus = éteints). */
  setLimbs(arms, legs) {
    const key = arms + ':' + legs;
    if (this._limbV === key) return;
    this._limbV = key;
    this.el.limbs.a1.classList.toggle('lost', arms < 1);
    this.el.limbs.a2.classList.toggle('lost', arms < 2);
    this.el.limbs.l1.classList.toggle('lost', legs < 1);
    this.el.limbs.l2.classList.toggle('lost', legs < 2);
    this.el.limbBar.classList.toggle('hurt', arms < 2 || legs < 2);
  }

  /** Arme ramassée (duel) : nom + temps restant. */
  setWeapon(gunIdx, t) {
    const NAMES = ['', 'MITRAILLETTE', 'CANON LOURD', 'FUSIL LONG'];
    const key = gunIdx + ':' + Math.ceil(t || 0);
    if (this._weaponV === key) return;
    this._weaponV = key;
    this.el.weaponChip.hidden = !gunIdx;
    if (gunIdx) {
      this.el.weaponName.textContent = NAMES[gunIdx] || 'ARME';
      this.el.weaponT.textContent = t ? `${Math.ceil(t)}s` : '';
    }
  }

  /** Barre de GRENADES (duel) : counts + type sélectionné. */
  setGrenades(gr) {
    // gr = [selIdx, smoke, flash, glue, fire]
    if (!gr) return;
    const key = gr.join(',');
    if (this._grenV === key) return;
    this._grenV = key;
    const SEL = ['', 'smoke', 'flash', 'glue', 'fire'];
    const selKey = SEL[gr[0]] || 'smoke';
    for (const chip of this.root.querySelectorAll('.gren-chip')) {
      const type = chip.dataset.g;
      const n = gr[SEL.indexOf(type)] || 0;
      chip.querySelector('b').textContent = n;
      chip.classList.toggle('sel', type === selKey);
      chip.classList.toggle('empty', n <= 0);
    }
  }

  selectGrenade(type) {
    for (const chip of this.root.querySelectorAll('.gren-chip')) {
      chip.classList.toggle('sel', chip.dataset.g === type);
    }
    this.cb.onGrenSel && this.cb.onGrenSel(type);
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

  showEnd(results, youId, gains, newTrophies, extra = '') {
    const me = results.find(r => r.id === youId);
    const win = me && me.rank === 1;
    this.el.endTitle.textContent = win ? 'VICTOIRE !' : 'DÉFAITE';
    this.el.endTitle.className = win ? 'win' : 'lose';
    this.el.endRank.textContent = (me ? `Rang #${me.rank} sur ${results.length}` : '') + (extra ? ` · ${extra}` : '');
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

  /** Knob du joystick de tir/super/grenade dans son bouton (appelé chaque frame). */
  aimKnob(kind, st) {
    const knob = kind === 'attack' ? this.el.fireKnob
      : kind === 'gren' ? this.el.grenKnob : this.el.superKnob;
    const btn = kind === 'attack' ? this.el.fireBtn
      : kind === 'gren' ? this.el.grenBtn : this.el.superBtn;
    if (!knob || !btn) return;
    if (!st) { knob.style.transform = 'translate(0, 0)'; btn.classList.remove('dragging'); return; }
    knob.style.transform = `translate(${st.dx}px, ${st.dy}px)`;
    btn.classList.toggle('dragging', !!st.dragged);
  }
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
