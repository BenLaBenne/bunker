// src/gameplay/GameScene.js — Scène de jeu FORMAT 2 v3 : connecte le réseau, le
// rendu PixiJS (lumière, juice, qualité adaptative), le HUD, les contrôles ;
// applique les snapshots autoritaires, calcule la visée (souris ou ASSIST
// tactile : verrouillage + tir auto), gère les fins de partie.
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
    this.kills = 0;
    this.aimDir = { x: 0, y: 1 };   // dernière direction de visée (assist)
    this.lockTarget = null;          // cible verrouillée (assist tactile)
    this.__lastLockId = null;        // blip sonore seulement au changement de lock
    this.regenT = 0; this.heartT = 0; // throttles (frames snapshot)
    this.alarmOn = false;
    // ensembles réutilisés (aucune allocation par snapshot)
    this._seen = new Set();
    this._seenPj = new Set();
    this._stale = [];
    this.build();
  }

  build() {
    this.pixiHolder = h('div', { id: 'pixi-holder' });
    this.root.append(this.pixiHolder);
    this.loading = h('div', { class: 'center-overlay' },
      h('div', { class: 'overlay-card', style: { textAlign: 'center', width: '300px' } },
        h('div', { style: { fontSize: '34px', marginBottom: '8px' } }, '☣'),
        h('div', {}, t('loading_map'))
      )
    );
    this.root.append(this.loading);
  }

  async start() {
    this.renderer = new Renderer();
    await this.renderer.init(this.pixiHolder);
    this.hud = new HUD(this.root, { onMinimapClick: () => this.taskMap.show(), onQuit: () => this.exit() });
    this.controls = new Controls(this.root, this.net, { isTouch: this.renderer.isTouch });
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

    this.net.on('message', (msg) => this.handleMessage(msg));
    if (!this.net.connected) this.net.connect();
    if (this.testMap) {
      this.net.send({ t: 'queue', mapId: this.testMap.id, test: true }, { queue: true });
    } else {
      this.net.queue(this.mapId, this.roomCode);
    }
    // visée souris : calculée à CHAQUE FRAME par le ticker du renderer (60 Hz)
    this.renderer.aimProvider = () => this.computeAim();
    // exposition QA / tests : fenêtre.__scene.fps()
    window.__scene = this;
  }

  /** FPS courant (tests/perf). */
  fps() { return this.renderer?.perf?.fps || 0; }

  /** Visée : souris (desktop) ou assist tactile (verrouillage cône + tir auto).
   *  L'aim assist marque la cible (brackets) dans LES DEUX modes : le serveur
   *  corrige la trajectoire dans un cône — toucher devient naturel. */
  computeAim() {
    if (!this.renderer?.map || !this.snap || this.ended) return { active: false };
    const self = this.snap.me;
    if (!self.alive) {
      if (this.renderer.assistId) this.renderer.setAssist(null);
      return { active: false };
    }
    let aimX = null, aimY = null;
    let lockedP = null;
    const touchActive = this.renderer.isTouch && this.controls.joystickId !== null;
    if (this.controls.mouse.x !== null && !touchActive) {
      const w = this.renderer.screenToWorldTiles(this.controls.mouse.x, this.controls.mouse.y);
      const dx = w.x - self.x, dy = w.y - self.y;
      const len = Math.hypot(dx, dy) || 1;
      if (len > 0.3) {
        aimX = dx / len; aimY = dy / len;
        // indicateur de lock desktop : la cible que l'assist va corriger
        lockedP = this.pickTarget(self, aimX, aimY);
      }
    } else if (this.renderer.isTouch) {
      // ASSIST tactile : verrouillage du meilleur ennemi visible dans un cône
      lockedP = this.pickTarget(self, this.aimDir.x, this.aimDir.y);
      if (lockedP) {
        // lissage : la visée glisse vers la cible (pas de snap téléporté)
        const dx = lockedP.x - self.x, dy = lockedP.y - self.y;
        const len = Math.hypot(dx, dy) || 1;
        const k = 0.35;
        this.aimDir.x += (dx / len - this.aimDir.x) * k;
        this.aimDir.y += (dy / len - this.aimDir.y) * k;
        const l2 = Math.hypot(this.aimDir.x, this.aimDir.y) || 1;
        aimX = this.aimDir.x / l2; aimY = this.aimDir.y / l2;
      } else if (this.controls.move.mx || this.controls.move.my) {
        const len = Math.hypot(this.controls.move.mx, this.controls.move.my) || 1;
        this.aimDir.x = this.controls.move.mx / len; this.aimDir.y = this.controls.move.my / len;
        aimX = this.aimDir.x; aimY = this.aimDir.y;
      } else {
        aimX = this.aimDir.x; aimY = this.aimDir.y;
      }
    } else if (this.controls.move.mx || this.controls.move.my) {
      const len = Math.hypot(this.controls.move.mx, this.controls.move.my) || 1;
      aimX = this.controls.move.mx / len; aimY = this.controls.move.my / len;
    }
    if (aimX !== null) {
      // blip sonore uniquement quand la cible verrouillée CHANGE
      const lid = lockedP ? lockedP.id : null;
      if (lid !== this.__lastLockId) {
        this.__lastLockId = lid;
        if (lid) audio.play('lock');
      }
      this.renderer.setAssist(lid);
      // tir auto tactile : bouton FIRE maintenu OU mode AUTO + cible verrouillée
      const autoFire = this.renderer.isTouch && this.controls.autoFire
        && this.lockTarget && this.lockTarget.d <= this.attackRange + 0.5;
      this.net.setInput({ aimX, aimY, attack: this.controls.attackHeld || !!autoFire });
      return { x: aimX, y: aimY, range: this.attackRange, active: true };
    }
    return { active: false };
  }

  /** Meilleure cible visible dans un cône de 60° autour de la direction donnée.
   *  Maintient this.lockTarget ({p, d}) — utilisée par l'assist et le tir auto. */
  pickTarget(self, ax, ay) {
    const players = this.snap.players || [];
    let best = null, bestScore = -1;
    for (const p of players) {
      const fog = this.map.fogState(Math.floor(p.x), Math.floor(p.y));
      if (fog !== 2) continue; // pas visible par moi → pas lockable
      const dx = p.x - self.x, dy = p.y - self.y;
      const d = Math.hypot(dx, dy);
      if (d > this.attackRange + 1.2 || d < 0.3) continue;
      const nx = dx / d, ny = dy / d;
      const dot = nx * ax + ny * ay;
      if (dot < 0.5 && d > 1.6) continue; // hors cône (sauf très proche)
      const score = dot * 2 - d * 0.1;    // privilégie l'axe de visée, puis la proximité
      if (score > bestScore) { bestScore = score; best = p; }
    }
    this.lockTarget = best ? { p: best, d: Math.hypot(best.x - self.x, best.y - self.y) } : null;
    return best;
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
    this.lastHp = null;
    this.kills = 0;
    audio.resume();
    audio.startAmbience();
    toast(`☣ ${t('play_solo')} — ${msg.map.name}`);
  }

  onSnap(snap) {
    this.snap = snap;
    const meRoster = this.rosterById.get(this.selfId);
    const selfData = { ...snap.me, fighter: meRoster?.fighter || 'rust', skin: meRoster?.skin || '', name: null };
    this.renderer.setSelfEntity(selfData);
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
    const seenPj = this._seenPj; seenPj.clear();
    for (const pj of snap.projectiles) { seenPj.add(pj.id); this.renderer.updateProjectile(pj.id, pj); }
    stale.length = 0;
    for (const id of this.renderer.projectiles.keys()) {
      if (!seenPj.has(id)) stale.push(id);
    }
    for (const id of stale) this.renderer.removeProjectile(id);
    this.renderer.updateStations(snap.stations);
    this.hud.updateSnap(snap, this.cfg, state.user?.lang || 'fr');
    this.controls.setSpecialCooldown(snap.me.specialCd);
    // zone radium (le serveur la referme → anneau client + teinte hors zone)
    this.renderer.setZone(snap.zone);
    // dégâts subis → flash + son + shake
    if (this.lastHp !== null && snap.me.hp < this.lastHp && snap.me.alive) {
      this.renderer.hurtFlash = 0.4;
      this.renderer.addTrauma(0.3);
      audio.play('hit');
    }
    // régénération visible : PV remontent → pulses verts (throttle ≈0.4 s)
    if (this.lastHp !== null && snap.me.alive && snap.me.hp > this.lastHp
      && snap.me.hp < snap.me.maxHp) {
      if (--this.regenT <= 0) { this.regenT = 6; this.renderer.regenPulse(); }
    }
    // battement de cœur quand la vie est critique
    if (snap.me.alive && snap.me.hp < snap.me.maxHp * 0.3) {
      if (--this.heartT <= 0) { this.heartT = 16; audio.play('heart'); }
    }
    this.lastHp = snap.me.hp;
    // événements
    for (const ev of snap.events || []) this.onEvent(ev);
    // alarme (≤45 s)
    const alarm = snap.remain <= 45 && snap.remain > 0 && snap.phase === 'playing';
    if (alarm !== this.alarmOn) {
      this.alarmOn = alarm;
      this.renderer.alarm = alarm;
      if (alarm) { audio.play('alarm'); toast('🚨 ' + t('alarm_warning'), 'error'); }
    }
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
    this.minimapTimer -= 1;
    if (this.minimapTimer <= 0) {
      this.minimapTimer = 20;
      this.hud.drawMinimap(this.map, { x: snap.me.x, y: snap.me.y }, this.map.stations, snap);
      this.taskMap.updateSnap(this.map, snap, { x: snap.me.x, y: snap.me.y }, state.user?.lang || 'fr');
    }
    this.net.flushInput(performance.now());
  }

  onEvent(ev) {
    const R = this.renderer;
    switch (ev.type) {
      case 'kill': {
        R.spawnKillFx(0, ev.x, ev.y);
        R.addTrauma(ev.killer === this.selfId || ev.victim === this.selfId ? 0.5 : 0.15);
        R.addPunch(0.22);
        if (ev.killer === this.selfId) {
          this.kills++;
          R.spawnPopup(ev.x, ev.y - 1.2, '+1 ⚔', '#ffd97a');
          this.hud.setKills(this.kills);
        }
        const text = ev.killerName
          ? `${ev.killerName} ⚔ ${ev.victimName}`
          : `${ev.victimName} ☠`;
        this.hud.pushKill(text);
        audio.play('kill');
        break;
      }
      case 'attack': {
        // flash au canon + recul (visible uniquement si dans le champ de vision)
        const shooter = R.entities.get(ev.id);
        if (shooter && !shooter.culled) {
          const dx = ev.dx ?? 1, dy = ev.dy ?? 0;
          const mx = ev.x + dx * 0.55, my = ev.y + dy * 0.55;
          R.spawnMuzzle(mx * 56, my * 56, Math.atan2(dy, dx));
          shooter.recoil = 1;
          if (ev.id === this.selfId) R.addTrauma(0.08);
        }
        if (ev.id === this.selfId) audio.play('attack');
        else {
          const fog = this.map.fogState(Math.floor(ev.x), Math.floor(ev.y));
          if (fog === 2) audio.play('attack', { dur: 0.07, vol: 0.25 });
        }
        break;
      }
      case 'hit': {
        R.spawnHitFx(0, ev.x, ev.y, true);
        if (ev.victim === this.selfId) {
          R.addTrauma(0.25);
          if (ev.ax != null && this.snap) {
            const me = this.snap.me;
            R.showHurtDir(Math.atan2(ev.ay - me.y, ev.ax - me.x));
          }
        } else if (ev.attacker === this.selfId) {
          R.spawnPopup(ev.x, ev.y - 0.8, `-${ev.dmg}`, '#ff8d7a');
          audio.play('hit', { dur: 0.09, vol: 0.3 });
        }
        break;
      }
      case 'wallhit': {
        R.spawnWallHit(ev.x, ev.y);
        break;
      }
      case 'station_done': {
        toast(`🔧 ${ev.name} — ${ev.progress}%`);
        audio.play('repair');
        break;
      }
      case 'breach': {
        // sabotage façon Among Us : une station perd sa progression, klaxon
        this.renderer.spawnBreachFx(ev.id);
        this.renderer.addTrauma(0.25);
        audio.play('sabotage');
        toast(`🚨 ${t('sabotage_alert')}`, 'error');
        break;
      }
      case 'zone_start': {
        audio.play('zone');
        toast(t('zone_alert'), 'error');
        break;
      }
      case 'match_over':
        break;
      case 'reconnect':
        this.hud.pushKill(`🔌 ${ev.name} ${t('reconnected')}`);
        break;
      case 'emote':
        R.showEmote(ev.id, ev.text);
        break;
      case 'heal':
        audio.play('reward');
        break;
      case 'special': {
        const ent = R.entities.get(ev.id);
        if (ent && !ent.culled) {
          const s = ev.sp === 'cloak' ? 'glowCyan' : ev.sp === 'shield' ? 'glowCyan'
            : ev.sp === 'dash' ? 'glowWhite' : ev.sp === 'overcharge' ? 'glowAmber' : 'glowGreen';
          R.spawnParticle(ent.x * 56, ent.y * 56 - 10, 0, 0, 0.45, R.textures[s], 2.2);
        }
        if (ev.id === this.selfId) audio.play('click');
        break;
      }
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
    window.__scene = null;
    this.renderer?.destroy();
    this.renderer = null;
    this.root.remove();
  }

  exit() {
    this.destroy();
    this.onExit?.();
  }
}
