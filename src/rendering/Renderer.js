// src/rendering/Renderer.js — Rendu FORMAT 2, vue TOP-DOWN style AMONG US × bunker.
// OPTIMISÉ :
//  - couches statiques (sols + murs-blocs + murs-lignes) pré-cuits en TEXTURES
//    PAR CHUNK 8×8 tuiles (generateTexture) → 1 sprite par chunk visible au lieu
//    de centaines/milliers de sprites ; maps de taille illimitée supportées ;
//  - brouillard de guerre aussi par chunk, régénéré UNIQUEMENT quand ses tuiles
//    changent (updateFog remonte les chunks sales) ;
//  - culling viewport des entités, barres de vie/noms re-dessinés seulement si
//    la valeur change, performance.now() hissé, sprites/G hors écran ignorés ;
//  - visée souris fournie par un aimProvider (60 Hz fluide, plus de setInterval) ;
//  - HUD perf discret (F3) : fps / entités / chunks / textures.
// Cycle de vie robuste : resize gardé, destroy() propre (listeners + textures),
// perte de contexte WebGL gérée (preventDefault → restauration sans crash).
import { TILE, WALL_H } from './TextureFactory.js';
import { state } from '../ui/state.js';

/** Coordonnée monde (unités tuiles) → pixel monde. */
export function topX(x) { return x * TILE; }

const ENT_SCALE = 1.5;   // sprite 32px → 48px, un peu plus grand qu'une tuile
const WALL_LW = 8;       // épaisseur tracé des murs-lignes (px)
const CHUNK = 8;         // tuiles par chunk (static + fog)
const CHUNK_PX = CHUNK * TILE;
const CHUNK_CACHE_MAX = 96; // textures statiques gardées en mémoire (LRU)

export class Renderer {
  constructor() {
    this.app = null;
    this.map = null;
    this.textures = null;
    this.selfId = null;
    this.world = null;
    this.chunkLayer = null;      // chunks statiques (sols/murs)
    this.stationLayer = null;
    this.stationBarLayer = null;
    this.entLayer = null;
    this.fxLayer = null;
    this.fogLayer = null;
    this.overlayLayer = null;
    this.entities = new Map();
    this.projectiles = new Map();  // id -> sprite
    this.stationObjs = new Map();  // id -> {sprite, bar, glow}
    this.effects = [];
    this.camera = { x: 0, y: 0, zoom: 1.25 };
    this.aim = null;               // {x,y,range,active} en unités tuiles
    this.aimProvider = null;       // () => aim — fourni par la GameScene
    this.chunkTex = new Map();     // "cx,cy" -> PIXI.RenderTexture (statique)
    this.chunkSprites = new Map(); // "cx,cy" -> Sprite (pools, visible on/off)
    this.fogTex = new Map();       // "cx,cy" -> RenderTexture
    this.fogSprites = new Map();   // "cx,cy" -> Sprite | null (null = chunk sans fog)
    this.fogPending = new Set();   // chunks à régénérer
    this.perf = { fps: 0, frames: 0, t0: 0 };
    this.perfEl = null;
    this.ctxLost = false;
    this.__onResize = null;
    this.__onKey = null;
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
    // chunks statiques → stations → entités → effets → fog → overlays (espace monde)
    this.chunkLayer = new PIXI.Container();
    this.stationLayer = new PIXI.Container();
    this.stationBarLayer = new PIXI.Container();
    this.entLayer = new PIXI.Container();
    this.entLayer.sortableChildren = true;
    this.fxLayer = new PIXI.Container();
    this.fogLayer = new PIXI.Container();
    this.overlayLayer = new PIXI.Container();
    this.world.addChild(this.chunkLayer, this.stationLayer, this.stationBarLayer,
      this.entLayer, this.fxLayer, this.fogLayer, this.overlayLayer);

    this.aimGfx = new PIXI.Graphics();
    this.overlayLayer.addChild(this.aimGfx);
    this.vignette = new PIXI.Sprite(PIXI.Texture.WHITE);
    this.vignette.anchor.set(0.5, 0.5);
    this.overlayLayer.addChild(this.vignette);
    this.hurtOverlay = new PIXI.Graphics();
    this.app.stage.addChild(this.hurtOverlay); // flash écran plein

    this.app.ticker.add(() => this.tick(this.app.ticker.deltaMS / 1000));
    // HUD perf (F3)
    this.__onKey = (e) => {
      if (e.code === 'F3') {
        e.preventDefault();
        if (!this.perfEl) {
          this.perfEl = document.createElement('div');
          this.perfEl.className = 'perf-chip';
          document.body.append(this.perfEl);
        }
        this.perfEl.classList.toggle('hidden');
      }
    };
    window.addEventListener('keydown', this.__onKey);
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

  /** Détruit proprement le canvas et tous les listeners / textures cuisées. */
  destroy() {
    if (this.__onResize) { window.removeEventListener('resize', this.__onResize); this.__onResize = null; }
    if (this.__onKey) { window.removeEventListener('keydown', this.__onKey); this.__onKey = null; }
    this.perfEl?.remove(); this.perfEl = null;
    this.freeBakedTextures();
    if (this.app) {
      try { this.app.destroy(true, { children: true }); } catch { /* déjà détruit */ }
      this.app = null;
    }
    this.entities.clear();
    this.projectiles.clear();
    this.stationObjs.clear();
    this.effects.length = 0;
    this.chunkLayer = this.entLayer = null;
    this.map = null;
  }

  freeBakedTextures() {
    for (const t of this.chunkTex.values()) t.destroy(true);
    for (const t of this.fogTex.values()) t.destroy(true);
    this.chunkTex.clear(); this.chunkSprites.clear();
    this.fogTex.clear(); this.fogSprites.clear();
    this.fogPending.clear();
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
    this.freeBakedTextures();
    this.chunkLayer.removeChildren();
    this.stationLayer.removeChildren();
    this.stationBarLayer.removeChildren();
    this.entLayer.removeChildren();
    this.fxLayer.removeChildren();
    this.fogLayer.removeChildren();
    this.overlayLayer.removeChildren();
    this.overlayLayer.addChild(this.aimGfx, this.vignette);
    this.entities.clear();
    this.projectiles.clear();
    this.stationObjs.clear();
    this.markFogDirtyAll();

    // stations (dynamiques : teinte + glow + barre de progression)
    for (const st of map.stations) {
      const tex = textures.tasks[st.type] || textures.tasks.generator;
      const s = new PIXI.Sprite(tex);
      s.x = st.x * TILE; s.y = st.y * TILE;
      this.stationLayer.addChild(s);
      const bar = new PIXI.Graphics();
      bar.visible = false;
      this.stationBarLayer.addChild(bar);
      const glow = new PIXI.Sprite(textures.glowGreen);
      glow.anchor.set(0.5, 0.5);
      glow.x = st.x * TILE + TILE / 2; glow.y = st.y * TILE + TILE / 2;
      glow.scale.set(1.5); glow.alpha = 0.5; glow.visible = false;
      this.stationLayer.addChild(glow);
      this.stationObjs.set(st.id, { sprite: s, bar, glow });
    }

    this.camera.x = (map.spawns[0]?.x || map.w / 2) * TILE;
    this.camera.y = (map.spawns[0]?.y || map.h / 2) * TILE;
    this.resize();
  }

  markFogDirtyAll() {
    if (!this.map) return;
    const cxN = Math.ceil(this.map.w / CHUNK), cyN = Math.ceil(this.map.h / CHUNK);
    for (let cy = 0; cy < cyN; cy++) for (let cx = 0; cx < cxN; cx++) this.fogPending.add(cx + ',' + cy);
  }

  /** Chunks de fog à régénérer (remonté par GameScene via GameMap.updateFog). */
  markFogDirty(chunks) {
    for (const k of chunks) this.fogPending.add(k);
  }

  /* ---------------- cuisson des chunks statiques ---------------- */

  /** Construit (ou retrouve) la texture statique d'un chunk 8×8 tuiles. */
  getChunkTex(cx, cy) {
    const key = cx + ',' + cy;
    let tex = this.chunkTex.get(key);
    if (tex) return tex;
    const map = this.map;
    const x0 = cx * CHUNK, y0 = cy * CHUNK;
    const bake = new PIXI.Container();
    // 1) sols
    const floors = new PIXI.Container();
    for (let y = y0; y < Math.min(y0 + CHUNK, map.h); y++) {
      const row = map.floorGrid[y];
      for (let x = x0; x < Math.min(x0 + CHUNK, map.w); x++) {
        const ch = row[x];
        if (ch === ' ') continue;
        const t = this.textures.floors[ch] || this.textures.floors['m'];
        const s = new PIXI.Sprite(t);
        s.x = x * TILE - x0 * TILE;
        s.y = y * TILE - y0 * TILE;
        floors.addChild(s);
      }
    }
    bake.addChild(floors);
    // 2) murs-blocs (cellules pleines adjacentes au sol)
    const blocks = new PIXI.Container();
    for (const wb of map.wallBlocks) {
      if (wb.x < x0 || wb.x >= x0 + CHUNK || wb.y < y0 || wb.y >= y0 + CHUNK) continue;
      const variant = ((wb.x * 7 + wb.y * 13) % 3);
      const s = new PIXI.Sprite(this.textures.wallBlocks[variant]);
      s.x = wb.x * TILE - x0 * TILE;
      s.y = wb.y * TILE - y0 * TILE;
      blocks.addChild(s);
    }
    bake.addChild(blocks);
    // 3) murs-lignes : faces extrudées puis tracés acier (portion clippée au chunk)
    const lw = WALL_LW;
    const g = new PIXI.Graphics();
    const cx0 = x0, cx1 = x0 + CHUNK, cy0 = y0, cy1 = y0 + CHUNK;
    const ox = x0 * TILE, oy = y0 * TILE;
    for (const [a, b, c, d] of map.segments) {
      if (b === d) { // horizontal [a..c] @ b
        const Y = b;
        if (Y < cy0 || Y > cy1) continue;
        const sx0 = Math.max(a, cx0), sx1 = Math.min(c, cx1);
        if (sx0 >= sx1) continue;
        // face verticale sous le mur si du sol se trouve en dessous
        for (let x = sx0; x < sx1; x++) {
          if (map.tile(x, Y) !== ' ') {
            g.rect(x * TILE + 1 - ox, Y * TILE + lw / 2 - 1 - oy, TILE - 1, WALL_H)
              .fill({ color: 0x171d22, alpha: 1 });
            g.rect(x * TILE + 1 - ox, Y * TILE + lw / 2 + WALL_H - 3 - oy, TILE - 1, 3)
              .fill({ color: 0x0c1013, alpha: 1 });
          }
        }
      }
    }
    for (const [a, b, c, d] of map.segments) {
      let px1, py1, px2, py2;
      if (b === d) { // horizontal
        if (b < cy0 || b > cy1) continue;
        const sx0 = Math.max(a, cx0), sx1 = Math.min(c, cx1);
        if (sx0 >= sx1) continue;
        px1 = sx0 * TILE - ox; py1 = b * TILE - oy;
        px2 = sx1 * TILE - ox; py2 = py1;
      } else {       // vertical [a] @ [b..d]
        if (a < cx0 || a > cx1) continue;
        const sy0 = Math.max(b, cy0), sy1 = Math.min(d, cy1);
        if (sy0 >= sy1) continue;
        px1 = a * TILE - ox; py1 = sy0 * TILE - oy;
        px2 = px1; py2 = sy1 * TILE - oy;
      }
      g.moveTo(px1, py1).lineTo(px2, py2)
        .stroke({ color: 0x2a333a, width: lw, cap: 'butt' });
      g.moveTo(px1, py1).lineTo(px2, py2)
        .stroke({ color: 0x4d5c66, width: 3, cap: 'butt' });
    }
    bake.addChild(g);
    tex = this.app.renderer.generateTexture({ target: bake, resolution: 1, antialias: false });
    bake.destroy({ children: true });
    // LRU : éviction des textures les plus anciennes si le cache déborde
    if (this.chunkTex.size >= CHUNK_CACHE_MAX) {
      const firstKey = this.chunkTex.keys().next().value;
      this.chunkTex.get(firstKey)?.destroy(true);
      this.chunkTex.delete(firstKey);
      const sp = this.chunkSprites.get(firstKey);
      if (sp) { sp.destroy(); this.chunkSprites.delete(firstKey); }
    }
    this.chunkTex.set(key, tex);
    return tex;
  }

  /** Construit (ou retrouve) la texture de fog d'un chunk — régénéré si sale. */
  getFogTex(cx, cy) {
    const key = cx + ',' + cy;
    const map = this.map;
    const x0 = cx * CHUNK, y0 = cy * CHUNK;
    const x1 = Math.min(x0 + CHUNK, map.w), y1 = Math.min(y0 + CHUNK, map.h);
    const g = new PIXI.Graphics();
    let any = false;
    for (let y = y0; y < y1; y++) {
      const row = map.fog[y];
      for (let x = x0; x < x1; x++) {
        const st = row[x];
        if (st === 2) continue;
        any = true;
        g.rect(x * TILE - x0 * TILE, y * TILE - y0 * TILE, TILE, TILE)
          .fill({ color: 0x040608, alpha: st === 1 ? 0.55 : 0.97 });
      }
    }
    if (!any) return null;
    return this.app.renderer.generateTexture({ target: g, resolution: 1, antialias: false });
  }

  /** Garde à jour les sprites de chunks visibles selon la caméra. */
  updateChunkVisibility() {
    const map = this.map;
    if (!map || !this.app) return;
    const z = this.camera.zoom || 1;
    const halfW = this.app.screen.width / (2 * z), halfH = this.app.screen.height / (2 * z);
    const cx0 = Math.max(0, Math.floor((this.camera.x - halfW) / CHUNK_PX));
    const cx1 = Math.floor((this.camera.x + halfW) / CHUNK_PX);
    const cy0 = Math.max(0, Math.floor((this.camera.y - halfH) / CHUNK_PX));
    const cy1 = Math.floor((this.camera.y + halfH) / CHUNK_PX);
    const cxN = Math.ceil(map.w / CHUNK), cyN = Math.ceil(map.h / CHUNK);
    // statique
    for (let cy = cy0; cy <= cy1; cy++) {
      if (cy >= cyN) continue;
      for (let cx = cx0; cx <= cx1; cx++) {
        if (cx >= cxN) continue;
        const key = cx + ',' + cy;
        let sp = this.chunkSprites.get(key);
        if (!sp) {
          sp = new PIXI.Sprite(this.getChunkTex(cx, cy));
          sp.x = cx * CHUNK_PX; sp.y = cy * CHUNK_PX;
          this.chunkLayer.addChild(sp);
          this.chunkSprites.set(key, sp);
        } else {
          sp.visible = true;
        }
      }
    }
    for (const [key, sp] of this.chunkSprites) {
      if (sp.visible) {
        const [cx, cy] = key.split(',').map(Number);
        if (cx < cx0 || cx > cx1 || cy < cy0 || cy > cy1) sp.visible = false;
      }
    }
    // fog : régénère les chunks sales — seulement ceux dans la vue (budget 6/frame)
    // les chunks hors vue restent en attente et seront régénérés à l'entrée en vue
    let budget = 6;
    for (const key of this.fogPending) {
      if (budget <= 0) break;
      const [cx, cy] = key.split(',').map(Number);
      if (cx < cx0 || cx > cx1 || cy < cy0 || cy > cy1 || cx >= cxN || cy >= cyN) continue;
      budget--;
      this.fogPending.delete(key);
      const oldTex = this.fogTex.get(key);
      const newTex = this.getFogTex(cx, cy);
      let sp = this.fogSprites.get(key);
      if (oldTex) oldTex.destroy(true);
      if (newTex) {
        this.fogTex.set(key, newTex);
        if (!sp) {
          sp = new PIXI.Sprite(newTex);
          sp.x = cx * CHUNK_PX; sp.y = cy * CHUNK_PX;
          this.fogLayer.addChild(sp);
          this.fogSprites.set(key, sp);
        } else {
          sp.texture = newTex;
          sp.visible = true;
        }
      } else {
        this.fogTex.delete(key);
        if (sp) { sp.visible = false; }
      }
    }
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
        if (obj.__lastProg === undefined || Math.abs(obj.__lastProg - st.progress) > 0.004) {
          obj.__lastProg = st.progress;
          const bw = TILE - 8, bx = wx + 4, by = wy - 7;
          obj.bar.clear();
          obj.bar.rect(bx - 1, by - 1, bw + 2, 6).fill({ color: 0x000000, alpha: 0.85 });
          obj.bar.rect(bx, by, bw, 4).fill({ color: 0x2a3238 });
          obj.bar.rect(bx, by, bw * Math.min(1, st.progress), 4).fill({ color: 0xffd97a });
        }
      } else {
        obj.glow.visible = false;
        obj.sprite.tint = 0xffffff;
        obj.bar.visible = false;
        obj.__lastProg = undefined;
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
      fighterId, x: 0, y: 0, targetX: 0, targetY: 0, dir: 0, animT: 0, row: 0, name,
      __hpStr: null, __hpRatio: -1, culled: true };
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

  /* ---------------- boucle ---------------- */

  tick(dt) {
    if (!this.map || !this.app) return;
    const now = performance.now();
    const screen = this.app.screen;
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
    this.world.x = screen.width / 2 - this.camera.x * zoom;
    this.world.y = screen.height / 2 - this.camera.y * zoom;

    // chunks visibles (statique + fog incrémental)
    this.updateChunkVisibility();

    // visée souris — fournie par la scène (une seule boucle, 60 Hz)
    if (this.aimProvider) this.aim = this.aimProvider();

    // rect de vue en px monde (culling entités) avec marge
    const viewX0 = this.camera.x - screen.width / (2 * zoom) - 96;
    const viewX1 = this.camera.x + screen.width / (2 * zoom) + 96;
    const viewY0 = this.camera.y - screen.height / (2 * zoom) - 96;
    const viewY1 = this.camera.y + screen.height / (2 * zoom) + 96;

    // interpolation des entités + animation
    for (const [id, ent] of this.entities) {
      ent.x += (ent.targetX - ent.x) * Math.min(1, dt * 12);
      ent.y += (ent.targetY - ent.y) * Math.min(1, dt * 12);
      const wx = topX(ent.x), wy = topX(ent.y);
      const inView = wx >= viewX0 && wx <= viewX1 && wy >= viewY0 && wy <= viewY1;
      if (!inView) {
        if (!ent.culled) {
          ent.culled = true;
          ent.sprite.visible = false;
          ent.shadow.visible = false;
          if (ent.ring) ent.ring.visible = false;
          ent.hpBar.visible = false; ent.hpText.visible = false;
          if (ent.nameTag) ent.nameTag.visible = false;
          ent.emoteTag.visible = false;
          ent.repairBar.visible = false;
          if (ent.__shieldSprite) ent.__shieldSprite.visible = false;
          ent.__hpRatio = -1; ent.__hpStr = null;
        }
        continue;
      }
      ent.culled = false;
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
      const targetRow = ent.moving ? Math.floor(ent.animT * speed) % 2 : 0;
      if (targetRow !== ent.row) {
        ent.row = targetRow;
        ent.sprite.texture = this.textures.frame(ent.sheet, ent.dir, ent.row);
      }
      if (ent.cloak && id !== this.selfId) ent.sprite.alpha = 0.25;
      else if (ent.cloak) ent.sprite.alpha = 0.55;
      else ent.sprite.alpha = 1;
      // barre de vie + valeur — coords locales, redessin seulement si la valeur change
      if (ent.hpMax !== undefined && ent.sprite.visible) {
        const ratio = Math.max(0, Math.min(1, (ent.hpAbs ?? 1) / ent.hpMax));
        if (ratio !== ent.__hpRatio) {
          ent.__hpRatio = ratio;
          const bw = 46, bh = 7;
          ent.hpBar.clear();
          ent.hpBar.rect(-1, -1, bw + 2, bh + 2).fill({ color: 0x000000, alpha: 0.85 });
          ent.hpBar.rect(0, 0, bw, bh).fill({ color: 0x1c2429, alpha: 0.95 });
          ent.hpBar.rect(0, 0, bw * ratio, bh).fill({ color: ratio > 0.35 ? 0x58d95b : 0xff5d5d });
          const str = `${ent.hpAbs ?? 0}/${ent.hpMax}`;
          if (str !== ent.__hpStr) {
            ent.__hpStr = str;
            ent.hpText.text = str;
          }
        }
        ent.hpBar.visible = true;
        ent.hpText.visible = true;
        ent.hpBar.x = wx - 23; ent.hpBar.y = wy - 36;
        ent.hpText.x = wx; ent.hpText.y = wy - 32.5;
      } else {
        ent.hpBar.visible = false;
        ent.hpText.visible = false;
        ent.__hpRatio = -1;
      }
      if (ent.nameTag) {
        ent.nameTag.x = wx;
        ent.nameTag.y = wy - 42;
        ent.nameTag.visible = ent.sprite.visible;
      }
      if (ent.emoteTag) {
        if (ent.emoteUntil && now > ent.emoteUntil) { ent.emoteTag.visible = false; ent.emoteUntil = 0; }
        if (ent.emoteTag.visible) {
          ent.emoteTag.x = wx;
          ent.emoteTag.y = wy - 54;
        }
      }
      if (ent.repairing) {
        ent.repairBar.visible = true;
        ent.repairBar.clear();
        const w = 34, p = (Math.sin(now / 120) + 1) / 2;
        ent.repairBar.rect(-w / 2, 0, w, 5).fill({ color: 0x000000, alpha: 0.8 });
        ent.repairBar.rect(-w / 2, 0, w * p, 5).fill({ color: 0xffd97a });
        ent.repairBar.x = wx; ent.repairBar.y = wy - 26;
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
        else if (!ent.culled) {
          const wx = topX(ent.x), wy = topX(ent.y);
          ent.__shieldSprite.x = wx;
          ent.__shieldSprite.y = wy - 10;
          ent.__shieldSprite.zIndex = wy + 4;
          ent.__shieldSprite.alpha = 0.3 + Math.sin(now / 180) * 0.12;
          ent.__shieldSprite.visible = true;
        } else {
          ent.__shieldSprite.visible = false;
        }
      }
    }

    // laser de visée (direction de la souris)
    this.aimGfx.clear();
    if (self && this.aim && this.aim.active && !self.culled) {
      const ax = this.aim.x, ay = this.aim.y;
      const len = (this.aim.range || 4) * TILE;
      const sx = topX(self.x) + ax * 26, sy = topX(self.y) + ay * 26;
      const ex = topX(self.x) + ax * len, ey = topX(self.y) + ay * len;
      const pulse = 0.55 + Math.sin(now / 150) * 0.2;
      this.aimGfx.moveTo(sx, sy).lineTo(ex, ey)
        .stroke({ color: 0xff6a4a, width: 2.5, alpha: pulse * 0.85, cap: 'round' });
      this.aimGfx.circle(ex, ey, 7).stroke({ color: 0xff8d6a, width: 2, alpha: pulse });
      this.aimGfx.circle(ex, ey, 2).fill({ color: 0xffd0b0, alpha: pulse });
    }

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
      this.hurtOverlay.rect(0, 0, screen.width, screen.height)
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

    // compteur perf (F3)
    this.perf.frames++;
    if (now - this.perf.t0 > 500) {
      this.perf.fps = Math.round(this.perf.frames * 1000 / (now - this.perf.t0));
      this.perf.frames = 0; this.perf.t0 = now;
      if (this.perfEl && !this.perfEl.classList.contains('hidden')) {
        this.perfEl.textContent = `FPS ${this.perf.fps} · entités ${this.entities.size} · chunks ${this.chunkSprites.size} · fx ${this.effects.length}`;
      }
    }
  }
}
