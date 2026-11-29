// src/rendering/Renderer.js — Rendu FORMAT 2, vue TOP-DOWN style AMONG US × bunker :
// sols métal, murs-lignes extrudés (face verticale visible), personnages en haricot,
// ombre de vision circulaire autour du joueur + brouillard LOS, laser de visée
// vers la souris, stations de réparation avec barres de progression.
// Cycle de vie robuste : resize gardé, destroy() propre, perte de contexte
// WebGL gérée (preventDefault → restauration sans crash).
import { TILE, WALL_H, CHAR_W, CHAR_H } from './TextureFactory.js';
import { state } from '../ui/state.js';

/** Coordonnée monde (unités tuiles) → pixel monde. */
export function topX(x) { return x * TILE; }

const ENT_SCALE = 1.5; // sprite 32px → 48px, un peu plus grand qu'une tuile
const WALL_LW = 8;     // épaisseur tracé des murs-lignes (px)

export class Renderer {
  constructor() {
    this.app = null;
    this.map = null;
    this.textures = null;
    this.selfId = null;
    this.mapContainer = null;
    this.entLayer = null;
    this.fxLayer = null;
    this.overlayLayer = null;
    this.entities = new Map();
    this.projectiles = new Map();  // id -> sprite
    this.stationObjs = new Map();  // id -> {sprite, bar, glow}
    this.effects = [];
    this.camera = { x: 0, y: 0, zoom: 1.25 };
    this.fogDirty = true;
    this.hurtFlash = 0;
    this.aim = null;               // {x,y,range,active} en unités tuiles
    this.ctxLost = false;
    this.__onResize = null;
  }

  async init(container) {
    if (this.app) return;
    this.app = new PIXI.Application();
    await this.app.init({
      background: 0x07090b,
      resizeTo: container,
      antialias: false,
      resolution: Math.min(2, window.devicePixelRatio || 1),
      autoDensity: true
    });
    container.innerHTML = '';
    container.appendChild(this.app.canvas);

    this.world = new PIXI.Container();
    this.app.stage.addChild(this.world);
    // carte (sols, murs, stations) → entités → effets → overlays (espace monde)
    this.mapContainer = new PIXI.Container();
    this.entLayer = new PIXI.Container();
    this.entLayer.sortableChildren = true;
    this.fxLayer = new PIXI.Container();
    this.overlayLayer = new PIXI.Container();
    this.world.addChild(this.mapContainer, this.entLayer, this.fxLayer, this.overlayLayer);

    this.aimGfx = new PIXI.Graphics();
    this.overlayLayer.addChild(this.aimGfx);
    this.vignette = new PIXI.Sprite(PIXI.Texture.WHITE);
    this.vignette.anchor.set(0.5, 0.5);
    this.overlayLayer.addChild(this.vignette);
    this.hurtOverlay = new PIXI.Graphics();
    this.app.stage.addChild(this.hurtOverlay); // flash écran plein

    this.app.ticker.add(() => this.tick(this.app.ticker.deltaMS / 1000));
    // resize : listener nommé (retiré dans destroy) + garde-fou anti-null
    this.__onResize = () => this.resize();
    window.addEventListener('resize', this.__onResize);
    // perte de contexte WebGL : preventDefault = restauration possible
    this.app.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.ctxLost = true;
    }, false);
    this.app.canvas.addEventListener('webglcontextrestored', () => {
      this.ctxLost = false;
    }, false);
  }

  resize() {
    if (this.app && this.app.renderer) this.app.renderer.resize(window.innerWidth, window.innerHeight);
  }

  /** Détruit proprement le canvas et tous les listeners. */
  destroy() {
    if (this.__onResize) {
      window.removeEventListener('resize', this.__onResize);
      this.__onResize = null;
    }
    if (this.app) {
      try { this.app.destroy(true, { children: true }); } catch { /* déjà détruit */ }
      this.app = null;
    }
    this.entities.clear();
    this.projectiles.clear();
    this.stationObjs.clear();
    this.effects.length = 0;
    this.mapContainer = null;
    this.map = null;
  }

  /** Conversion écran (px) → monde (unités tuiles) — pour la visée souris. */
  screenToWorldTiles(sx, sy) {
    const z = this.camera.zoom || 1;
    const wx = (sx - this.app.screen.width / 2) / z + this.camera.x;
    const wy = (sy - this.app.screen.height / 2) / z + this.camera.y;
    return { x: wx / TILE, y: wy / TILE };
  }

  /* ---------------- construction de la map ---------------- */

  setMap(map, textures, selfId) {
    this.map = map;
    this.textures = textures;
    this.selfId = selfId;
    this.vignette.texture = textures.vignette;
    this.mapContainer.removeChildren();
    this.entLayer.removeChildren();
    this.fxLayer.removeChildren();
    this.overlayLayer.removeChildren();
    this.overlayLayer.addChild(this.aimGfx, this.vignette);
    this.entities.clear();
    this.projectiles.clear();
    this.stationObjs.clear();
    this.fogDirty = true;

    // 1) sols
    const floorLayer = new PIXI.Container();
    for (let y = 0; y < map.h; y++) {
      for (let x = 0; x < map.w; x++) {
        const ch = map.tile(x, y);
        if (ch === ' ') continue;
        const tex = textures.floors[ch] || textures.floors['m'];
        const s = new PIXI.Sprite(tex);
        s.x = x * TILE; s.y = y * TILE;
        floorLayer.addChild(s);
      }
    }
    // 2) stations (sous les entités)
    const stationLayer = new PIXI.Container();
    this.stationBarLayer = new PIXI.Container();
    for (const st of map.stations) {
      const tex = textures.tasks[st.type] || textures.tasks.generator;
      const s = new PIXI.Sprite(tex);
      s.x = st.x * TILE; s.y = st.y * TILE;
      stationLayer.addChild(s);
      const bar = new PIXI.Graphics();
      bar.visible = false;
      this.stationBarLayer.addChild(bar);
      const glow = new PIXI.Sprite(textures.glowGreen);
      glow.anchor.set(0.5, 0.5);
      glow.x = st.x * TILE + TILE / 2; glow.y = st.y * TILE + TILE / 2;
      glow.scale.set(1.5); glow.alpha = 0.5; glow.visible = false;
      stationLayer.addChild(glow);
      this.stationObjs.set(st.id, { sprite: s, bar, glow });
    }
    // 3) murs-blocs (cellules solides adjacentes au sol)
    const blockLayer = new PIXI.Container();
    for (const wb of map.wallBlocks || []) {
      const variant = ((wb.x * 7 + wb.y * 13) % 3);
      const s = new PIXI.Sprite(textures.wallBlocks[variant]);
      s.x = wb.x * TILE; s.y = wb.y * TILE;
      blockLayer.addChild(s);
    }
    // 4) murs-lignes : tracé acier + face extrudée vers le bas
    const lineWalls = new PIXI.Graphics();
    const lw = WALL_LW;
    for (const [x1, y1, x2, y2] of map.segments) {
      const px1 = x1 * TILE, py1 = y1 * TILE, px2 = x2 * TILE, py2 = y2 * TILE;
      const horizontal = y1 === y2;
      if (horizontal) {
        // face verticale sous le mur si du sol se trouve en dessous
        for (let x = x1; x < x2; x++) {
          if (map.tile(x, y1) !== ' ') {
            lineWalls.rect(x * TILE + 1, py1 + lw / 2 - 1, TILE - 1, WALL_H)
              .fill({ color: 0x171d22, alpha: 1 });
            lineWalls.rect(x * TILE + 1, py1 + lw / 2 + WALL_H - 3, TILE - 1, 3)
              .fill({ color: 0x0c1013, alpha: 1 });
          }
        }
      }
    }
    for (const [x1, y1, x2, y2] of map.segments) {
      const px1 = x1 * TILE, py1 = y1 * TILE, px2 = x2 * TILE, py2 = y2 * TILE;
      lineWalls.moveTo(px1, py1).lineTo(px2, py2)
        .stroke({ color: 0x2a333a, width: lw, cap: 'round' });
      lineWalls.moveTo(px1, py1).lineTo(px2, py2)
        .stroke({ color: 0x4d5c66, width: 3, cap: 'round' });
    }
    // 5) brouillard de guerre + barres de stations + entités
    this.fog = new PIXI.Graphics();
    this.mapContainer.addChild(floorLayer, stationLayer, blockLayer, lineWalls, this.stationBarLayer, this.entLayer, this.fog);
    this.camera.x = (map.spawns[0]?.x || map.w / 2) * TILE;
    this.camera.y = (map.spawns[0]?.y || map.h / 2) * TILE;
    this.resize();
  }

  /* ---------------- stations ---------------- */

  updateStations(list) {
    if (!this.map) return;
    for (const st of list || []) {
      const obj = this.stationObjs.get(st.id);
      if (!obj) continue;
      const def = this.map.stations.find(s => s.id === st.id);
      const wx = def ? def.x * TILE : 0;
      const wy = def ? def.y * TILE : 0;
      if (st.done) {
        obj.glow.visible = true;
        obj.glow.alpha = 0.3 + Math.sin(performance.now() / 300) * 0.12;
        obj.bar.visible = false;
        obj.sprite.tint = 0x9fffb0;
      } else if (st.progress > 0) {
        obj.glow.visible = false;
        obj.sprite.tint = 0xffffff;
        obj.bar.visible = true;
        const bw = TILE - 8, bx = wx + 4, by = wy - 7;
        obj.bar.clear();
        obj.bar.rect(bx - 1, by - 1, bw + 2, 6).fill({ color: 0x000000, alpha: 0.85 });
        obj.bar.rect(bx, by, bw, 4).fill({ color: 0x2a3238 });
        obj.bar.rect(bx, by, bw * Math.min(1, st.progress), 4).fill({ color: 0xffd97a });
      } else {
        obj.glow.visible = false;
        obj.sprite.tint = 0xffffff;
        obj.bar.visible = false;
      }
    }
  }

  /* ---------------- entités ---------------- */

  ensureEntity(id, name, fighterId, skinId) {
    if (this.entities.has(id)) return this.entities.get(id);
    const sheet = this.textures.sheetFor(fighterId, skinId);
    const isSelf = id === this.selfId;
    // ombre douce
    const shadow = new PIXI.Sprite(this.textures.shadow);
    shadow.anchor.set(0.5, 0.5);
    shadow.scale.set(0.9);
    shadow.zIndex = 2;
    // corps haricot
    const sprite = new PIXI.Sprite(this.textures.frame(sheet, 0, 0));
    sprite.anchor.set(0.5, 0.62);
    sprite.scale.set(ENT_SCALE);
    sprite.zIndex = 3;
    // liseré vert sous soi (repérage)
    let ring = null;
    if (isSelf) {
      ring = new PIXI.Sprite(this.textures.ringGreen);
      ring.anchor.set(0.5, 0.5);
      ring.scale.set(0.85);
      ring.alpha = 0.8;
      ring.zIndex = 1;
    }
    // barre de vie + nom
    const hpBar = new PIXI.Graphics();
    hpBar.zIndex = 90001;
    const hpText = new PIXI.Text({
      text: '',
      style: new PIXI.TextStyle({
        fontFamily: 'Segoe UI, sans-serif', fontSize: 9, fontWeight: '800',
        fill: 0xffffff, stroke: { color: 0x000000, width: 2.5 }
      })
    });
    hpText.anchor.set(0.5, 0.5);
    hpText.zIndex = 90002;
    let nameTag = null;
    if (name) {
      nameTag = new PIXI.Text({ text: name, style: new PIXI.TextStyle({
        fontFamily: 'Segoe UI, sans-serif', fontSize: 12, fontWeight: '800',
        fill: isSelf ? 0xc9ffcf : 0xffffff, stroke: { color: 0x000000, width: 3 }
      }) });
      nameTag.anchor.set(0.5, 1);
      nameTag.zIndex = 90003;
    }
    const emoteTag = new PIXI.Text({ text: '', style: new PIXI.TextStyle({
      fontFamily: 'Segoe UI, sans-serif', fontSize: 13, fontWeight: '700', fill: 0xffd97a,
      stroke: { color: 0x000000, width: 3 }
    }) });
    emoteTag.anchor.set(0.5, 1);
    emoteTag.visible = false;
    emoteTag.zIndex = 90004;
    const repairBar = new PIXI.Graphics();
    repairBar.visible = false;
    repairBar.zIndex = 90005;
    this.entLayer.addChild(shadow, sprite, ...(ring ? [ring] : []), hpBar, hpText, emoteTag, repairBar, ...(nameTag ? [nameTag] : []));
    const ent = { shadow, sprite, ring, hpBar, hpText, nameTag, emoteTag, repairBar, sheet,
      fighterId, x: 0, y: 0, targetX: 0, targetY: 0, dir: 0, animT: 0, row: 0, name };
    this.entities.set(id, ent);
    return ent;
  }

  updateEntity(id, d, isSelf) {
    const ent = this.ensureEntity(id, d.name, d.fighter, d.skin);
    ent.targetX = d.x; ent.targetY = d.y; ent.dir = d.dir;
    if (d.fighter) ent.fighterId = d.fighter;
    if (isSelf && d.hp !== undefined) {
      ent.hpAbs = d.hp;
      ent.hpMax = d.maxHp || ent.hpMax || 100;
    } else if (d.hp !== undefined) {
      const maxHp = this.textures.fighterHp?.[ent.fighterId] || 100;
      ent.hpAbs = Math.round(d.hp / 100 * maxHp);
      ent.hpMax = maxHp;
    }
    ent.cloak = d.cloak; ent.shield = d.shield; ent.moving = d.moving;
    ent.repairing = isSelf ? d.repairing : false;
    // téléport si loin (spawn)
    if (Math.hypot(ent.targetX - ent.x, ent.targetY - ent.y) > 3.5) {
      ent.x = ent.targetX; ent.y = ent.targetY;
    }
    // visibilité selon le fog
    const fog = this.map.fogState(Math.floor(d.x), Math.floor(d.y));
    ent.sprite.visible = fog === 2 || isSelf;
  }

  setSelfEntity(d) {
    this.updateEntity(this.selfId, { ...d, name: null, fighter: d.fighter, skin: d.skin }, true);
  }

  removeEntity(id) {
    const ent = this.entities.get(id);
    if (!ent) return;
    ent.shadow.destroy();
    ent.sprite.destroy();
    ent.ring?.destroy();
    ent.hpBar.destroy();
    ent.hpText.destroy();
    ent.nameTag?.destroy();
    ent.emoteTag?.destroy();
    ent.repairBar.destroy();
    ent.__shieldSprite?.destroy();
    this.entities.delete(id);
  }

  showEmote(id, text) {
    const ent = this.entities.get(id);
    if (!ent) return;
    ent.emoteTag.text = text.slice(0, 24);
    ent.emoteTag.visible = true;
    ent.emoteUntil = performance.now() + 2600;
  }

  spawnKillFx(_floor, x, y) {
    const s = new PIXI.Sprite(this.textures.glowRed);
    s.anchor.set(0.5, 0.5);
    s.x = topX(x); s.y = topX(y);
    s.scale.set(1.4);
    s.blendMode = 'add';
    this.entLayer.addChild(s);
    this.effects.push({ sprite: s, life: 0.7, update(dt, self) {
      self.life -= dt;
      s.alpha = Math.max(0, self.life / 0.7);
      s.scale.set(1.4 + (0.7 - self.life) * 2.4);
    } });
  }

  spawnHitFx(_floor, x, y) {
    const s = new PIXI.Sprite(this.textures.glowAmber);
    s.anchor.set(0.5, 0.5);
    s.x = topX(x); s.y = topX(y);
    s.blendMode = 'add';
    this.entLayer.addChild(s);
    this.effects.push({ sprite: s, life: 0.25, update(dt, self) {
      self.life -= dt;
      s.alpha = Math.max(0, self.life / 0.25);
    } });
  }

  updateProjectile(id, d) {
    let s = this.projectiles.get(id);
    if (!s) {
      s = new PIXI.Sprite(this.textures.projectileAmber);
      s.anchor.set(0.5, 0.5);
      s.scale.set(1.3);
      s.blendMode = 'add';
      this.fxLayer.addChild(s);
      this.projectiles.set(id, s);
    }
    s.x = topX(d.x);
    s.y = topX(d.y);
  }

  removeProjectile(id) {
    const s = this.projectiles.get(id);
    if (s) { s.destroy(); this.projectiles.delete(id); }
  }

  /** Changement d'étage : plus rien à faire (maps à un seul étage). */
  switchFloor() { /* no-op, compat */ }

  /* ---------------- brouillard ---------------- */

  redrawFog() {
    const map = this.map;
    if (!this.fog) return;
    this.fog.clear();
    for (let y = 0; y < map.h; y++) {
      for (let x = 0; x < map.w; x++) {
        const st = map.fogState(x, y);
        if (st === 2) continue;
        this.fog.rect(x * TILE, y * TILE, TILE, TILE)
          .fill({ color: 0x040608, alpha: st === 1 ? 0.55 : 0.97 });
      }
    }
    this.fogDirty = false;
  }

  /* ---------------- boucle ---------------- */

  tick(dt) {
    if (!this.map || !this.app) return;
    const self = this.entities.get(this.selfId);
    const zoom = Math.max(0.7, Math.min(1.8, state.settings.zoom || 1.25));
    this.camera.zoom = zoom;
    if (self) {
      const tx = topX(self.x);
      const ty = topX(self.y) - 8;
      this.camera.x += (tx - this.camera.x) * Math.min(1, dt * 8);
      this.camera.y += (ty - this.camera.y) * Math.min(1, dt * 8);
    }
    this.world.scale.set(zoom);
    this.world.x = this.app.screen.width / 2 - this.camera.x * zoom;
    this.world.y = this.app.screen.height / 2 - this.camera.y * zoom;

    // interpolation des entités + animation
    for (const [id, ent] of this.entities) {
      ent.x += (ent.targetX - ent.x) * Math.min(1, dt * 12);
      ent.y += (ent.targetY - ent.y) * Math.min(1, dt * 12);
      const wx = topX(ent.x), wy = topX(ent.y);
      ent.sprite.x = wx;
      ent.sprite.y = wy;
      ent.shadow.x = wx; ent.shadow.y = wy + 4;
      ent.shadow.visible = ent.sprite.visible;
      if (ent.ring) { ent.ring.x = wx; ent.ring.y = wy + 10; ent.ring.visible = ent.sprite.visible; }
      ent.sprite.zIndex = wy + 3;
      ent.shadow.zIndex = wy + 2;
      if (ent.ring) ent.ring.zIndex = wy + 1;
      ent.animT += dt;
      const speed = ent.moving ? 7 : 2.4;
      ent.row = Math.floor(ent.animT * speed) % 2;
      if (!ent.moving && ent.row === 1) ent.row = 0;
      ent.sprite.texture = this.textures.frame(ent.sheet, ent.dir, ent.row);
      if (ent.cloak && id !== this.selfId) ent.sprite.alpha = 0.25;
      else if (ent.cloak) ent.sprite.alpha = 0.55;
      else ent.sprite.alpha = 1;
      // barre de vie + valeur
      if (ent.hpMax !== undefined && ent.sprite.visible) {
        const ratio = Math.max(0, Math.min(1, (ent.hpAbs ?? 1) / ent.hpMax));
        const bw = 46, bh = 7, bx = wx - bw / 2, by = wy - 36;
        ent.hpBar.visible = true;
        ent.hpBar.clear();
        ent.hpBar.rect(bx - 1, by - 1, bw + 2, bh + 2).fill({ color: 0x000000, alpha: 0.85 });
        ent.hpBar.rect(bx, by, bw, bh).fill({ color: 0x1c2429, alpha: 0.95 });
        ent.hpBar.rect(bx, by, bw * ratio, bh).fill({ color: ratio > 0.35 ? 0x58d95b : 0xff5d5d });
        ent.hpText.visible = true;
        ent.hpText.text = `${ent.hpAbs ?? 0}/${ent.hpMax}`;
        ent.hpText.x = wx; ent.hpText.y = by + bh / 2 + 0.5;
      } else {
        ent.hpBar.visible = false;
        ent.hpText.visible = false;
      }
      if (ent.nameTag) {
        ent.nameTag.x = wx;
        ent.nameTag.y = wy - 42;
        ent.nameTag.visible = ent.sprite.visible;
      }
      if (ent.emoteTag) {
        if (ent.emoteUntil && performance.now() > ent.emoteUntil) { ent.emoteTag.visible = false; ent.emoteUntil = 0; }
        if (ent.emoteTag.visible) {
          ent.emoteTag.x = wx;
          ent.emoteTag.y = wy - 54;
        }
      }
      if (ent.repairing) {
        ent.repairBar.visible = true;
        ent.repairBar.clear();
        const by = wy - 26;
        const w = 34, p = (Math.sin(performance.now() / 120) + 1) / 2;
        ent.repairBar.rect(wx - w / 2, by, w, 5).fill({ color: 0x000000, alpha: 0.8 });
        ent.repairBar.rect(wx - w / 2, by, w * p, 5).fill({ color: 0xffd97a });
      } else {
        ent.repairBar.visible = false;
      }
    }

    // bouclier visuel
    for (const [id, ent] of this.entities) {
      if (ent.shield && !ent.__shieldSprite) {
        const s = new PIXI.Sprite(this.textures.glowCyan || this.textures.glowGreen);
        s.anchor.set(0.5, 0.5);
        s.alpha = 0.5;
        s.blendMode = 'add';
        this.entLayer.addChild(s);
        ent.__shieldSprite = s;
      }
      if (ent.__shieldSprite) {
        if (!ent.shield) { ent.__shieldSprite.destroy(); ent.__shieldSprite = null; }
        else {
          ent.__shieldSprite.x = topX(ent.x);
          ent.__shieldSprite.y = topX(ent.y) - 10;
          ent.__shieldSprite.zIndex = topX(ent.y) + 4;
          ent.__shieldSprite.alpha = 0.3 + Math.sin(performance.now() / 180) * 0.12;
        }
      }
    }

    // laser de visée (direction de la souris)
    this.aimGfx.clear();
    if (self && this.aim && this.aim.active && this.map) {
      const ax = this.aim.x, ay = this.aim.y;
      const len = (this.aim.range || 4) * TILE;
      const sx = topX(self.x) + ax * 26, sy = topX(self.y) + ay * 26;
      const ex = topX(self.x) + ax * len, ey = topX(self.y) + ay * len;
      const pulse = 0.55 + Math.sin(performance.now() / 150) * 0.2;
      this.aimGfx.moveTo(sx, sy).lineTo(ex, ey)
        .stroke({ color: 0xff6a4a, width: 2.5, alpha: pulse * 0.85, cap: 'round' });
      this.aimGfx.circle(ex, ey, 7).stroke({ color: 0xff8d6a, width: 2, alpha: pulse });
      this.aimGfx.circle(ex, ey, 2).fill({ color: 0xffd0b0, alpha: pulse });
    }

    // halo du joueur supprimé (la vignette de vision suffit, style Among Us)

    // vignette de vision (au-dessus de tout le monde)
    if (self) {
      const vr = (state.meta?.config?.visionRadius) || 8;
      const R = vr * TILE * 1.5 / 128;
      this.vignette.x = topX(self.x);
      this.vignette.y = topX(self.y);
      this.vignette.scale.set(R);
      this.vignette.visible = true;
    }

    // flash de dégâts
    if (this.hurtFlash > 0) {
      this.hurtFlash -= dt;
      this.hurtOverlay.clear();
      this.hurtOverlay.rect(0, 0, this.app.screen.width, this.app.screen.height)
        .fill({ color: 0xff2020, alpha: Math.min(0.16, this.hurtFlash * 0.8) });
    } else if (this.hurtOverlay) this.hurtOverlay.clear();

    // effets temporaires
    for (let i = this.effects.length - 1; i >= 0; i--) {
      const fx = this.effects[i];
      fx.update(dt, fx);
      if (fx.life <= 0) {
        fx.sprite.destroy();
        this.effects.splice(i, 1);
      }
    }

    if (this.fogDirty) this.redrawFog();
  }
}
