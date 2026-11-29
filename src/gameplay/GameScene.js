// src/gameplay/GameScene.js — Scène de jeu FORMAT 2 : connecte le réseau, le
// rendu PixiJS (vue Among Us), le HUD, les contrôles ; applique les snapshots
// autoritaires, calcule la visée souris, gère les fins de partie
// (élimination totale OU bunker réparé OU chrono écoulé).
import { Renderer } from '../rendering/Renderer.js';
import { TextureFactory } from '../rendering/TextureFactory.js';
import { GameMap } from '../world/GameMap.js';
import { HUD } from '../ui/HUD.js';
import { Controls } from '../ui/Controls.js';
import { TaskMap } from '../ui/TaskMap.js';
import { h, toast } from '../ui/dom.js';
import { t } from '../ui/i18n.js';
import { audio } from '../audio/AudioManager.js';
import { state, refreshUser } from '../ui/state.js';

export class GameScene {
  constructor(root, net, { mapId, roomCode, testMap, onExit }) {
    this.root = h('div', { class: 'scene', id: 'game-scene' });
    root.append(this.root);
    this.net = net;
    this.onExit = onExit;
    this.mapId = mapId;
    this.roomCode = roomCode;
    this.testMap = testMap;
    this.snap = null;
    this.cfg = null;
    this.roster = [];
    this.rosterById = new Map();
    this.attackRange = 4;
    this.ended = false;
    this.fogTimer = 0;
    this.minimapTimer = 0;
    this.lastHp = null;
    this.emoteSeq = 0;
    this.ownedEmotes = [];
    this.crosshair = h('div', { class: 'crosshair hidden' }, '+');
    // ensembles réutilisés (aucune allocation par snapshot)
    this._seen = new Set();
    this._seenPj = new Set();
    this._stale = [];
    this.build();
  }

  build() {
    this.pixiHolder = h('div', { id: 'pixi-holder' });
    this.root.append(this.pixiHolder);
    // écran de chargement
    this.loading = h('div', { class: 'center-overlay' },
      h('div', { class: 'overlay-card', style: { textAlign: 'center', width: '300px' } },
        h('div', { style: { fontSize: '34px', marginBottom: '8px' } }, '☣'),
        h('div', {}, t('loading_map'))
      )
    );
    this.root.append(this.loading);
    document.body.append(this.crosshair);
  }

  async start() {
    this.renderer = new Renderer();
    await this.renderer.init(this.pixiHolder);
    this.hud = new HUD(this.root, { onMinimapClick: () => this.taskMap.show() });
    this.controls = new Controls(this.root, this.net);
    this.controls.onMapToggle = () => {
      if (!this.ended) this.taskMap.isOpen ? this.taskMap.hide() : this.taskMap.show();
    };
    this.controls.onEmote = () => this.cycleEmote();
    this.controls.onMouseMove = () => { /* visée calculée chaque frame dans tick */ };
    this.taskMap = new TaskMap(this.root, {
      onClose: () => {},
      onTaskClick: (st) => {
        this.taskMap.hide();
        this.targetStation = st;
        toast(`🎯 ${(state.user?.lang === 'en' ? st.name_en : st.name) || st.id}`);
      }
    });

    // Réseau
    this.net.on('message', (msg) => this.handleMessage(msg));
    if (!this.net.connected) this.net.connect();
    // file d'attente — flag {queue:true} : rejoué automatiquement à l'ouverture du WS
    if (this.testMap) {
      // mode test éditeur : partie bot-only via le serveur
      this.net.send({ t: 'queue', mapId: this.testMap.id, test: true }, { queue: true });
    } else {
      this.net.queue(this.mapId, this.roomCode);
    }
    // visée souris : calculée à CHAQUE FRAME par le ticker du renderer (60 Hz)
    // via ce provider — plus de setInterval séparé, visée parfaitement fluide.
    this.renderer.aimProvider = () => this.computeAim();
  }

  /** Visée souris : convertit le curseur en coordonnées monde et oriente le tir.
   *  Appelé chaque frame par le renderer ; renvoie l'état du laser de visée. */
  computeAim() {
    if (!this.renderer?.map || !this.snap || this.ended) return { active: false };
    const self = this.snap.me;
    if (!self.alive) return { active: false };
    let aimX = null, aimY = null;
    if (this.controls.mouse.x !== null && !('ontouchstart' in window && this.controls.joystickId !== null)) {
      const w = this.renderer.screenToWorldTiles(this.controls.mouse.x, this.controls.mouse.y);
      const dx = w.x - self.x, dy = w.y - self.y;
      const len = Math.hypot(dx, dy) || 1;
      if (len > 0.3) { aimX = dx / len; aimY = dy / len; }
    } else if (this.controls.move.mx || this.controls.move.my) {
      const len = Math.hypot(this.controls.move.mx, this.controls.move.my) || 1;
      aimX = this.controls.move.mx / len; aimY = this.controls.move.my / len;
    }
    if (aimX !== null) {
      this.net.setInput({ aimX, aimY });
      return { x: aimX, y: aimY, range: this.attackRange, active: true };
    }
    return { active: false };
  }

  handleMessage(msg) {
    switch (msg.t) {
      case 'init': this.onInit(msg); break;
      case 'snap': this.onSnap(msg); break;
      case 'match_end': this.onMatchEnd(msg); break;
      case 'error': toast(msg.code || t('server_error'), 'error'); this.exit(); break;
      case 'hello': break;
      default: break;
    }
  }

  async onInit(msg) {
    this.selfId = msg.self;
    this.cfg = msg.cfg;
    this.roster = msg.roster || [];
    this.rosterById.clear();
    for (const r of this.roster) this.rosterById.set(r.id, r);
    // portée d'attaque du fighter sélectionné (cache — plus de find par frame)
    const meR = this.rosterById.get(this.selfId);
    const fighter = state.meta?.fighters?.find(f => f.id === meR?.fighter);
    this.attackRange = fighter?.attack_range || 4;
    const map = new GameMap(msg.map);
    this.map = map;
    this.renderer.setMap(map, this.textures || (this.textures = new TextureFactory(state.meta?.fighters || [], {})), this.selfId);
    this.hud.setMap(map);
    this.taskMap.setMap(map);
    this.taskMap.lang = state.user?.lang || 'fr';
    this.hud.show();
    this.controls.show();
    this.loading.remove();
    this.crosshair.classList.remove('hidden');
    this.lastHp = null;
    audio.resume();
    audio.startAmbience();
    toast(`☣ ${t('play_solo')} — ${msg.map.name}`);
  }

  onSnap(snap) {
    this.snap = snap;
    // self
    const meRoster = this.rosterById.get(this.selfId);
    const selfData = { ...snap.me, fighter: meRoster?.fighter || 'rust', skin: meRoster?.skin || '', name: null };
    this.renderer.setSelfEntity(selfData);
    // entités (ensembles réutilisés)
    const seen = this._seen; seen.clear(); seen.add(this.selfId);
    for (const p of snap.players) {
      seen.add(p.id);
      this.renderer.updateEntity(p.id, p, false);
    }
    const stale = this._stale; stale.length = 0;
    for (const id of this.renderer.entities.keys()) {
      if (!seen.has(id)) stale.push(id);
    }
    for (const id of stale) this.renderer.removeEntity(id);
    // projectiles
    const seenPj = this._seenPj; seenPj.clear();
    for (const pj of snap.projectiles) { seenPj.add(pj.id); this.renderer.updateProjectile(pj.id, pj); }
    stale.length = 0;
    for (const id of this.renderer.projectiles.keys()) {
      if (!seenPj.has(id)) stale.push(id);
    }
    for (const id of stale) this.renderer.removeProjectile(id);
    // stations
    this.renderer.updateStations(snap.stations);
    // état
    this.hud.updateSnap(snap, this.cfg, state.user?.lang || 'fr');
    this.controls.setSpecialCooldown(snap.me.specialCd);
    // dégâts subis → flash + son
    if (this.lastHp !== null && snap.me.hp < this.lastHp && snap.me.alive) {
      this.renderer.hurtFlash = 0.4;
      audio.play('hit');
    }
    this.lastHp = snap.me.hp;
    // événements
    for (const ev of snap.events || []) this.onEvent(ev);
    // fog local — chunks sales remontés au renderer (régénération incrémentale)
    this.fogTimer -= 1;
    if (this.fogTimer <= 0) {
      this.fogTimer = 12;
      const res = this.map.updateFog(snap.me.x, snap.me.y, this.cfg.visionRadius || 8);
      if (res.chunks.size) {
        this.renderer.markFogDirty(res.chunks);
        this.hud.updateFogTiles(this.map, res.tiles);
      }
    }
    // minimap
    this.minimapTimer -= 1;
    if (this.minimapTimer <= 0) {
      this.minimapTimer = 20;
      this.hud.drawMinimap(this.map, { x: snap.me.x, y: snap.me.y }, this.map.stations, snap);
      this.taskMap.updateSnap(this.map, snap, { x: snap.me.x, y: snap.me.y }, state.user?.lang || 'fr');
    }
    // envoi de l'input
    this.net.flushInput(performance.now());
  }

  onEvent(ev) {
    switch (ev.type) {
      case 'kill': {
        this.renderer.spawnKillFx(0, ev.x, ev.y);
        const text = ev.killerName
          ? `${ev.killerName} ⚔ ${ev.victimName}`
          : `${ev.victimName} ☠`;
        this.hud.pushKill(text);
        audio.play('kill');
        break;
      }
      case 'attack': {
        this.renderer.spawnHitFx(0, ev.x, ev.y);
        audio.play('attack');
        break;
      }
      case 'station_done': {
        toast(`🔧 ${ev.name} — ${ev.progress}%`);
        audio.play('repair');
        break;
      }
      case 'match_over':
        break;
      case 'reconnect':
        this.hud.pushKill(`🔌 ${ev.name} ${t('reconnected')}`);
        break;
      case 'emote':
        this.renderer.showEmote(ev.id, ev.text);
        break;
      case 'heal':
        audio.play('reward');
        break;
      default: break;
    }
  }

  cycleEmote() {
    if (!this.ownedEmotes.length) {
      this.ownedEmotes = (state.inventory?.items || []).filter(i => i.type === 'emote').map(i => i.id);
    }
    if (!this.ownedEmotes.length) { toast('💬 ' + t('none')); return; }
    const ids = this.ownedEmotes;
    const item = ids[this.emoteSeq % ids.length];
    this.emoteSeq++;
    const shopItem = state.meta?.shop?.find(s => s.id === item);
    const text = shopItem?.payload?.text || 'GG !';
    this.net.emote(text);
    audio.play('click');
  }

  onMatchEnd(msg) {
    if (this.ended) return;
    this.ended = true;
    audio.stopAmbience();
    this.crosshair.classList.add('hidden');
    const isWinner = msg.winners.includes(this.selfId);
    if (msg.winnerType === 'killer') audio.play(isWinner ? 'victory' : 'defeat');
    else if (msg.winnerType === 'repair') audio.play(isWinner ? 'victory' : 'defeat');
    else audio.play('defeat');
    const my = msg.results?.players?.find(p => p.id === this.selfId);
    const titleKey = msg.winnerType === 'killer' ? 'victory_killer'
      : msg.winnerType === 'repair' ? 'victory_bunker' : 'collapse_none';
    const subtitle = msg.winnerType === 'killer' ? ''
      : msg.winnerType === 'repair' ? t('repair_all_win') : t('collapse_desc');
    const overlay = h('div', { class: 'center-overlay' },
      h('div', { class: 'overlay-card' },
        h('h2', { style: { color: isWinner ? '#7fff6a' : '#ff5d5d' } }, t(titleKey)),
        h('div', { style: { fontSize: '15px', marginBottom: '10px' } },
          isWinner ? '🏆 ' + t('you_win') : subtitle),
        my ? h('div', { class: 'rewards-row' },
          h('div', { class: 'reward-chip' }, `+${my.xp} ${t('rew_xp')}`),
          h('div', { class: 'reward-chip' }, `+${my.coins} 🔩`),
          h('div', { class: 'reward-chip' }, `${my.trophies >= 0 ? '+' : ''}${my.trophies} 🏆`)
        ) : null,
        this.buildResultsTable(msg.results),
        h('div', { class: 'row', style: { marginTop: '14px', justifyContent: 'center' } },
          h('button', { class: 'btn primary large', onclick: () => this.exit() }, t('back_lobby'))
        )
      )
    );
    this.root.append(overlay);
    refreshUser();
  }

  buildResultsTable(results) {
    if (!results?.players) return h('div');
    const rows = results.players
      .slice()
      .sort((a, b) => (b.won - a.won) || (b.kills - a.kills) || (b.tasksDone - a.tasksDone));
    const tbl = h('table', { class: 'results-table tbl' },
      h('thead', {}, h('tr', {},
        h('th', {}, '#'), h('th', {}, t('player_profile')), h('th', {}, t('kills')),
        h('th', {}, t('tasks_label')), h('th', {}, 'DPS'), h('th', {}, t('rew_xp'))
      )),
      h('tbody', {}, rows.map((p, i) => h('tr', {},
        h('td', { class: p.won ? 'lb-top3' : '' }, p.won ? '🏆' : i + 1),
        h('td', {}, p.uname + (p.kind === 'bot' ? ' 🤖' : '')),
        h('td', {}, String(p.kills)),
        h('td', {}, String(p.tasksDone)),
        h('td', {}, String(p.damage)),
        h('td', {}, String(p.xp))
      )))
    );
    return h('div', { class: 'tbl-wrap' }, tbl);
  }

  /** Détruit la scène : réseau, audio, canvas Pixi (contexte WebGL libéré). */
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.ended = true;
    this.net.leaveMatch();
    this.net.off('message');
    audio.stopAmbience();
    this.controls?.destroy?.();
    this.crosshair.remove();
    this.renderer?.destroy(); // retire aussi le listener resize (évite "renderer is null")
    this.renderer = null;
    this.root.remove();
  }

  exit() {
    this.destroy();
    this.onExit?.();
  }
}
