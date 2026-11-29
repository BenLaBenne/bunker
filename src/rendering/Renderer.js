// src/rendering/Renderer.js — Rendu FORMAT 2 v3 · vue top-down « BUNKER A-7 ».
// PERFORMANCE MOBILE (priorité absolue) :
//  - résolution bornée (mobile ≤1.3, desktop ≤1.75) + powerPreference high-performance ;
//  - couches statiques par chunk 8×8 cuites en textures (LRU) + brouillard incrémental ;
//  - QUALITÉ ADAPTATIVE : mesure FPS → tiers 2/1/0 (particules, décals, halos,
//    textes de vie, poussière) — aucune manipulation manuelle nécessaire ;
//  - pools : particules, décals (ring buffer), flashs — zéro création par frame ;
//  - tracers dans UN SEUL Graphics redessiné ; micro-allocations supprimées ;
//  - culling viewport complet (entités, chunks, décals, stations).
// ART :
//  - couche LUMIÈRE additive (halos entités/stations, flashs de tir, alarme rouge) ;
//  - screen-shake trauma + zoom-punch au kill, flash de dégâts directionnel ;
//  - reticle de visée animé, ombre portée, occlusion ambiante cuite par chunk.
import { TILE, WALL_H } from './TextureFactory.js';
import { state } from '../ui/state.js';

/** Coordonnée monde (unités tuiles) → pixel monde. */
export function topX(x) { return x * TILE; }

const ENT_SCALE = 1.5;   // sprite 32px → 48px
const WALL_LW = 8;       // épaisseur tracé des murs-lignes (px)
const CHUNK = 8;         // tuiles par chunk (static + fog)
const CHUNK_PX = CHUNK * TILE;
const CHUNK_CACHE_MAX = 96; // textures statiques gardées en mémoire (LRU)

// détection mobile (pointeur grossier = tactile)
const IS_TOUCH = (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches)
  || (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0);

// capacités par tier de qualité [desktop 2 → minimal 0]
const TIERS = [
  { particles: 28, decals: 10, dust: 0, halos: 0, hpText: false, muzzleLight: false, shake: 0.5 },
  { particles: 72, decals: 24, dust: 0, halos: 0, hpText: true,  muzzleLight: true,  shake: 0.8 },
  { particles: 150, decals: 48, dust: 22, halos: 1, hpText: true, muzzleLight: true, shake: 1 }
];

export class Renderer {
  constructor() {
    this.app = null;
    this.map = null;
    this.textures = null;
    this.selfId = null;
    this.world = null;
    this.chunkLayer = null;      // chunks statiques (sols/murs)
    this.decalLayer = null;      // décals persistants (sang/scorch)
    this.stationLayer = null;
    this.stationBarLayer = null;
    this.entLayer = null;
    this.fxLayer = null;         // projectiles + tracers + particules
    this.lightLayer = null;      // halos additifs (au-dessus du fog)
    this.fogLayer = null;
    this.overlayLayer = null;
    this.entities = new Map();
    this.projectiles = new Map();  // id -> sprite
    this.stationObjs = new Map();  // id -> {sprite, bar, glow}
    this.effects = [];           // effets à durée (muzzle, popups…)
    this.camera = { x: 0, y: 0, zoom: 1.25 };
    this.aim = null;
    this.aimProvider = null;
    this.chunkTex = new Map();
    this.chunkSprites = new Map();
    this.fogTex = new Map();
    this.fogSprites = new Map();
    this.fogPending = new Set();
    // perf / qualité adaptative
    this.perf = { fps: 60, frames: 0, t0: performance.now(), ema: 60, lowStreak: 0, highStreak: 0, lastTierChange: 0 };
    this.perfEl = null;
    this.tier = IS_TOUCH ? 1 : 2;
    this.maxTier = this.tier;
    this.isTouch = IS_TOUCH;
    // juice
    this.trauma = 0;          // 0..1 → shake = trauma²
    this.zoomPunch = 0;
    this.hurtFlash = 0;
    this.alarm = false;       // phase alarme (≤45s) — pulsations rouges
    this.tracerGfx = null;
    this.tracers = [];        // {x1,y1,x2,y2,life,max}
    this.particles = [];      // pool réutilisé
    this.decals = [];         // ring buffer
    this.decalIdx = 0;
    this.dustMotes = [];      // pool
    this.muzzles = [];        // pool de sprites flash
    this.hurtDir = null;      // {angle, until} — chevron dégâts
    this.ctxLost = false;
    this.__onResize = null;
    this.__onKey = null;
    // gameplay feel : zone radium, cible verrouillée, résolution dynamique
    this.zone = null;         // {cx, cy, r} en tuiles (anneau rouge)
    this.assistId = null;     // entité pointée par l'aim assist (brackets)
    this.fitZoom = 0;         // zoom max tactile pour garder ~9 tuiles visibles
    this.__res = 0;           // résolution courante (DRS)
    this.__initRes = 0;       // résolution initiale
  }

  get tierCfg() { return TIERS[this.tier]; }

  async init(container) {
    if (this.app) return;
    const dpr = window.devicePixelRatio || 1;
    const resolution = this.isTouch ? Math.min(dpr, 1.3) : Math.min(dpr, 1.75);
    this.__res = resolution; this.__initRes = resolution;
    this.app = new PIXI.Application();
    await this.app.init({
      background: 0x05070a,
      resizeTo: container,
      antialias: false,
      resolution,
      autoDensity: true,
      powerPreference: 'high-performance'
    });
    container.innerHTML = '';
    container.appendChild(this.app.canvas);
    // tactile : aucun geste parasite sur le canvas
    this.app.canvas.style.touchAction = 'none';

    this.world = new PIXI.Container();
    this.app.stage.addChild(this.world);
    // chunks → décals → stations → entités → fx → fog → lumière → overlays
    this.chunkLayer = new PIXI.Container();
    this.decalLayer = new PIXI.Container();
    this.stationLayer = new PIXI.Container();
    this.stationBarLayer = new PIXI.Container();
    this.entLayer = new PIXI.Container();
    this.entLayer.sortableChildren = true;
    this.fxLayer = new PIXI.Container();
    this.fogLayer = new PIXI.Container();
    this.lightLayer = new PIXI.Container();
    this.lightLayer.blendMode = 'add';
    this.overlayLayer = new PIXI.Container();
    this.world.addChild(this.chunkLayer, this.decalLayer, this.stationLayer, this.stationBarLayer,
      this.entLayer, this.fxLayer, this.fogLayer, this.lightLayer, this.overlayLayer);

    this.tracerGfx = new PIXI.Graphics();
    this.tracerGfx.blendMode = 'add';
    this.fxLayer.addChild(this.tracerGfx);

    this.aimGfx = new PIXI.Graphics();
    this.overlayLayer.addChild(this.aimGfx);
    // anneau de la zone radium (coordonnées monde) + teinte écran hors zone
    this.zoneGfx = new PIXI.Graphics();
    this.overlayLayer.addChild(this.zoneGfx);
    this.zoneTint = new PIXI.Graphics();
    this.app.stage.addChild(this.zoneTint);
    this.vignette = new PIXI.Sprite(PIXI.Texture.WHITE);
    this.vignette.anchor.set(0.5, 0.5);
    this.overlayLayer.addChild(this.vignette);
    this.alarmGfx = new PIXI.Graphics();
    this.overlayLayer.addChild(this.alarmGfx);
    this.hurtOverlay = new PIXI.Graphics();
    this.app.stage.addChild(this.hurtOverlay); // flash écran plein
    this.applyTier();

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
    this.__onResize = () => this.resize();
    window.addEventListener('resize', this.__onResize);
    this.app.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.ctxLost = true;
    }, false);
    this.app.canvas.addEventListener('webglcontextrestored', () => {
      this.ctxLost = false;
    }, false);
  }

  resize() {
    if (this.app && this.app.renderer) {
      if (this.__res > 0) this.app.renderer.resize(window.innerWidth, window.innerHeight, this.__res);
      else this.app.renderer.resize(window.innerWidth, window.innerHeight);
    }
    // tactile portrait/petit écran : dézoom pour garder ~9 tuiles de visibilité
    if (this.isTouch) {
      const m = Math.min(window.innerWidth, window.innerHeight);
      this.fitZoom = Math.max(0.5, Math.min(1.0, m / (9.5 * TILE)));
    }
  }

  /** Résolution dynamique (DRS) : garde le FPS haut sur mobiles modestes. */
  setResolution(r) {
    if (!this.app || !this.app.renderer) return;
    this.__res = r;
    this.app.renderer.resize(window.innerWidth, window.innerHeight, r);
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
    this.particles.length = 0;
    this.decals.length = 0;
    this.tracers.length = 0;
    this.muzzles.length = 0;
    this.dustMotes.length = 0;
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

  /* ---------------- qualité adaptative ---------------- */

  /** Applique les capacités du tier courant (particules/décals/halos/…). */
  applyTier() {
    const cfg = this.tierCfg;
    for (const p of this.particles) if (p.idx >= cfg.particles) p.sprite.visible = false;
    this.decals.forEach((d, i) => { if (i >= cfg.decals) d.sprite.visible = false; });
    for (const m of this.dustMotes) m.sprite.visible = cfg.dust > 0;
    for (const ent of this.entities.values()) {
      if (ent.hpText) ent.hpText.visible = cfg.hpText && !ent.culled;
    }
  }

  setTier(t) {
    if (t === this.tier) return;
    this.tier = Math.max(0, Math.min(this.maxTier, t));
    this.applyTier();
  }

  /** Ajoute un trauma de shake (borné). */
  addTrauma(v) { this.trauma = Math.min(1, this.trauma + v * this.tierCfg.shake); }

  /** Zoom-punch au kill. */
  addPunch(v) { this.zoomPunch = Math.min(0.5, this.zoomPunch + v); }

  /** Indicateur directionnel de dégâts (angle vers l'attaquant). */
  showHurtDir(angle) {
    this.hurtDir = { angle, until: performance.now() + 900 };
  }

  /* ---------------- poussière ambiante (pool) ---------------- */

  initDust() {
    const n = TIERS[2].dust;
    for (let i = 0; i < n; i++) {
      const s = new PIXI.Sprite(this.textures?.dust || PIXI.Texture.WHITE);
      s.anchor.set(0.5, 0.5);
      s.alpha = 0;
      s.blendMode = 'add';
      this.fxLayer.addChild(s);
      this.dustMotes.push({ sprite: s, vx: 0, vy: 0, a: 0, x: 0, y: 0 });
    }
  }

  /* ---------------- conversion écran→monde ---------------- */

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
    this.zone = null; this.assistId = null;
    this.freeBakedTextures();
    this.chunkLayer.removeChildren();
    this.decalLayer.removeChildren();
    this.stationLayer.removeChildren();
    this.stationBarLayer.removeChildren();
    this.entLayer.removeChildren();
    this.fxLayer.removeChildren();
    this.fogLayer.removeChildren();
    this.lightLayer.removeChildren();
    this.overlayLayer.removeChildren();
    this.tracerGfx = new PIXI.Graphics();
    this.tracerGfx.blendMode = 'add';
    this.fxLayer.addChild(this.tracerGfx);
    // chevron directionnel des dégâts (au-dessus du fog, sous la vignette)
    this.hurtDirSprite = new PIXI.Sprite(textures.chevron);
    this.hurtDirSprite.anchor.set(0.5, 0.5);
    this.hurtDirSprite.visible = false;
    this.overlayLayer.addChild(this.hurtDirSprite);
    this.overlayLayer.addChild(this.aimGfx, this.zoneGfx, this.vignette, this.alarmGfx);
    this.entities.clear();
    this.projectiles.clear();
    this.stationObjs.clear();
    this.decals.length = 0; this.decalIdx = 0;
    this.particles.length = 0;
    this.tracers.length = 0;
    this.muzzles.length = 0;
    this.dustMotes.length = 0;
    this.initDust();
    this.applyTier();
    this.markFogDirtyAll();

    // stations (dynamiques : teinte + glow + barre de progression) + halo lumineux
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
      // halo lumière permanent (cuit une fois, alpha faible)
      const halo = new PIXI.Sprite(textures.light);
      halo.anchor.set(0.5, 0.5);
      halo.x = st.x * TILE + TILE / 2; halo.y = st.y * TILE + TILE / 2;
      halo.scale.set(1.3);
      halo.alpha = 0.9;
      this.lightLayer.addChild(halo);
      this.stationObjs.set(st.id, { sprite: s, bar, glow, halo });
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

  markFogDirty(chunks) {
    for (const k of chunks) this.fogPending.add(k);
  }

  /* ---------------- cuisson des chunks statiques (+ AO cuite) ---------------- */

  getChunkTex(cx, cy) {
    const key = cx + ',' + cy;
    let tex = this.chunkTex.get(key);
    if (tex) return tex;
    const map = this.map;
    const x0 = cx * CHUNK, y0 = cy * CHUNK;
    const bake = new PIXI.Container();
    // 1) sols + occlusion ambiante cuite (bord sombre contre les cellules solides)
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
        // AO : assombrissement contre chaque mur adjacent (0.22 / 0.12 coins)
        const solid = map.isSolid.bind(map);
        const px = x * TILE - x0 * TILE, py = y * TILE - y0 * TILE;
        if (solid(x, y - 1)) gRect(floors, px, py, TILE, 7, 0.26);
        if (solid(x, y + 1)) gRect(floors, px, py + TILE - 5, TILE, 5, 0.22);
        if (solid(x - 1, y)) gRect(floors, px, py, 6, TILE, 0.26);
        if (solid(x + 1, y)) gRect(floors, px + TILE - 6, py, 6, TILE, 0.22);
        if (solid(x - 1, y - 1) && !solid(x, y - 1) && !solid(x - 1, y)) gRect(floors, px, py, 8, 8, 0.15);
        if (solid(x + 1, y - 1) && !solid(x, y - 1) && !solid(x + 1, y)) gRect(floors, px + TILE - 8, py, 8, 8, 0.15);
        if (solid(x - 1, y + 1) && !solid(x, y + 1) && !solid(x - 1, y)) gRect(floors, px, py + TILE - 8, 8, 8, 0.15);
        if (solid(x + 1, y + 1) && !solid(x, y + 1) && !solid(x + 1, y)) gRect(floors, px + TILE - 8, py + TILE - 8, 8, 8, 0.15);
      }
    }
    bake.addChild(floors);
    // 2) murs-blocs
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
    // 3) murs-lignes : faces extrudées + tracés acier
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
        for (let x = sx0; x < sx1; x++) {
          if (map.tile(x, Y) !== ' ') {
            g.rect(x * TILE + 1 - ox, Y * TILE + lw / 2 - 1 - oy, TILE - 1, WALL_H)
              .fill({ color: 0x141b21, alpha: 1 });
            g.rect(x * TILE + 1 - ox, Y * TILE + lw / 2 + WALL_H - 3 - oy, TILE - 1, 3)
              .fill({ color: 0x0a0f13, alpha: 1 });
          }
        }
      }
    }
    for (const [a, b, c, d] of map.segments) {
      let px1, py1, px2, py2;
      if (b === d) {
        if (b < cy0 || b > cy1) continue;
        const sx0 = Math.max(a, cx0), sx1 = Math.min(c, cx1);
        if (sx0 >= sx1) continue;
        px1 = sx0 * TILE - ox; py1 = b * TILE - oy;
        px2 = sx1 * TILE - ox; py2 = py1;
      } else {
        if (a < cx0 || a > cx1) continue;
        const sy0 = Math.max(b, cy0), sy1 = Math.min(d, cy1);
        if (sy0 >= sy1) continue;
        px1 = a * TILE - ox; py1 = sy0 * TILE - oy;
        px2 = px1; py2 = sy1 * TILE - oy;
      }
      g.moveTo(px1, py1).lineTo(px2, py2)
        .stroke({ color: 0x27313a, width: lw, cap: 'butt' });
      g.moveTo(px1, py1).lineTo(px2, py2)
        .stroke({ color: 0x49585f, width: 3, cap: 'butt' });
    }
    bake.addChild(g);
    tex = this.app.renderer.generateTexture({ target: bake, resolution: 1, antialias: false });
    bake.destroy({ children: true });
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

  /* ---------------- fog ---------------- */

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
          .fill({ color: 0x030507, alpha: st === 1 ? 0.55 : 0.97 });
      }
    }
    if (!any) return null;
    return this.app.renderer.generateTexture({ target: g, resolution: 1, antialias: false });
  }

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
    for (let cy = cy0; cy <= cy1; cy++) {
      if (cy >= cyN) continue;
      for (let cx = cx0; cx <= cx1; cx++) {
        if (cx >= cxN) continue;
        const key = cx + ',' + cy;
        let sp = this.chunkSprites.get(key);
        if (!sp) {
          sp = new PIXI.Sprite(this.getChunkTex(cx, cy));
          sp.x = cx * CHUNK_PX; sp.y = cy * CHUNK_PX;
          sp.__cx = cx; sp.__cy = cy;
          this.chunkLayer.addChild(sp);
          this.chunkSprites.set(key, sp);
        } else {
          sp.visible = true;
        }
      }
    }
    for (const sp of this.chunkSprites.values()) {
      if (sp.visible && (sp.__cx < cx0 || sp.__cx > cx1 || sp.__cy < cy0 || sp.__cy > cy1)) {
        sp.visible = false;
      }
    }
    // fog : régénère les chunks sales dans la vue (budget selon tier)
    const budget = this.tier === 0 ? 3 : 6;
    let b = budget;
    for (const key of this.fogPending) {
      if (b <= 0) break;
      const sp0 = this.fogSprites.get(key);
      if (sp0 && sp0.visible === false && sp0.__built) { this.fogPending.delete(key); continue; }
      const [cx, cy] = key.split(',').map(Number);
      if (cx < cx0 || cx > cx1 || cy < cy0 || cy > cy1 || cx >= cxN || cy >= cyN) continue;
      b--;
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
          sp.__built = true;
          this.fogLayer.addChild(sp);
          this.fogSprites.set(key, sp);
        } else {
          sp.texture = newTex;
          sp.visible = true;
          sp.__built = true;
        }
      } else {
        this.fogTex.delete(key);
        if (sp) { sp.visible = false; }
      }
    }
  }

  /* ---------------- décals (ring buffer, zéro alloc après amorçage) ---------------- */

  addDecal(x, y, tex, scale = 1, alpha = 0.75) {
    const cap = this.tierCfg.decals;
    if (cap <= 0) return;
    let d = this.decals[this.decalIdx];
    if (!d) {
      const s = new PIXI.Sprite(tex);
      s.anchor.set(0.5, 0.5);
      this.decalLayer.addChild(s);
      d = { sprite: s };
      this.decals.push(d);
    }
    d.sprite.texture = tex;
    d.sprite.x = x; d.sprite.y = y;
    d.sprite.scale.set(scale);
    d.sprite.alpha = alpha;
    d.sprite.rotation = Math.random() * Math.PI * 2;
    d.sprite.visible = true;
    this.decalIdx = (this.decalIdx + 1) % cap;
  }

  /* ---------------- particules (pool) ---------------- */

  spawnParticle(x, y, vx, vy, life, tex, size = 1, tint = null) {
    const cap = this.tierCfg.particles;
    if (cap <= 0) return;
    let p = null;
    for (const cand of this.particles) {
      if (cand.life <= 0) { p = cand; break; }
    }
    if (!p) {
      if (this.particles.length >= cap) {
        // recycle la plus vieille
        p = this.particles[0];
      } else {
        const s = new PIXI.Sprite(tex);
        s.anchor.set(0.5, 0.5);
        s.blendMode = 'add';
        this.fxLayer.addChild(s);
        p = { sprite: s, life: 0, max: 1, vx: 0, vy: 0, size: 1, idx: this.particles.length };
        this.particles.push(p);
      }
    }
    p.sprite.texture = tex;
    if (tint !== null) p.sprite.tint = tint;
    p.sprite.x = x; p.sprite.y = y;
    p.sprite.visible = true;
    p.vx = vx; p.vy = vy;
    p.life = life; p.max = life;
    p.size = size;
    p.sprite.scale.set(size);
    p.sprite.alpha = 1;
  }

  /* ---------------- flashs de tir (pool) ---------------- */

  spawnMuzzle(x, y, angle, big = false) {
    const cfg = this.tierCfg;
    let m = null;
    for (const cand of this.muzzles) {
      if (cand.life <= 0) { m = cand; break; }
    }
    if (!m) {
      if (this.muzzles.length >= (cfg.muzzleLight ? 6 : 3)) {
        m = this.muzzles[0];
      } else {
        const s = new PIXI.Sprite(this.textures.muzzle);
        s.anchor.set(0.5, 0.5);
        s.blendMode = 'add';
        this.fxLayer.addChild(s);
        m = { sprite: s, life: 0 };
        this.muzzles.push(m);
      }
    }
    m.sprite.visible = true;
    m.sprite.x = x; m.sprite.y = y;
    m.sprite.rotation = angle;
    const s0 = big ? 1.6 : 1.0;
    m.sprite.scale.set(s0);
    m.life = 0.12;
    // halo lumière du tir
    if (cfg.muzzleLight) {
      this.spawnParticle(x, y, 0, 0, 0.14, this.textures.glowAmber, big ? 2.4 : 1.6, 0xffb347);
    }
  }

  /* ---------------- tracers ---------------- */

  addTracer(x1, y1, x2, y2, life = 0.16) {
    if (this.tracers.length > 24) this.tracers.shift();
    this.tracers.push({ x1, y1, x2, y2, life, max: life });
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
        obj.halo.alpha = 0.8;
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
          obj.bar.rect(bx, by, bw * Math.min(1, st.progress), 4).fill({ color: 0xffb347 });
        }
        obj.halo.alpha = 0.55 + Math.sin(performance.now() / 160) * 0.14;
        // étincelles de réparation
        if (Math.random() < 0.14) {
          this.spawnParticle(wx + Math.random() * TILE, wy + TILE * 0.5 + Math.random() * 10,
            (Math.random() - 0.5) * 26, -Math.random() * 34, 0.3, this.textures.glowAmber, 0.28, 0xffd97a);
        }
      } else {
        obj.glow.visible = false;
        obj.sprite.tint = 0xffffff;
        obj.bar.visible = false;
        obj.__lastProg = undefined;
        obj.halo.alpha = 0.45;
      }
    }
  }

  /* ---------------- entités ---------------- */

  ensureEntity(id, name, fighterId, skinId) {
    if (this.entities.has(id)) return this.entities.get(id);
    const sheet = this.textures.sheetFor(fighterId, skinId);
    const isSelf = id === this.selfId;
    const shadow = new PIXI.Sprite(this.textures.shadow);
    shadow.anchor.set(0.5, 0.5);
    shadow.scale.set(0.9);
    shadow.zIndex = 2;
    const sprite = new PIXI.Sprite(this.textures.frame(sheet, 0, 0));
    sprite.anchor.set(0.5, 0.62);
    sprite.scale.set(ENT_SCALE);
    sprite.zIndex = 3;
    let ring = null;
    if (isSelf) {
      ring = new PIXI.Sprite(this.textures.ringGreen);
      ring.anchor.set(0.5, 0.5);
      ring.scale.set(0.85);
      ring.alpha = 0.8;
      ring.zIndex = 1;
    }
    // halo lumière attaché à l'entité (additif, au-dessus du fog)
    const halo = new PIXI.Sprite(this.textures[isSelf ? 'lightGreen' : 'lightWarm']);
    halo.anchor.set(0.5, 0.5);
    halo.alpha = isSelf ? 0.7 : 0.34;
    halo.scale.set(isSelf ? 0.9 : 0.55);
    this.lightLayer.addChild(halo);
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
    const ent = { shadow, sprite, ring, halo, hpBar, hpText, nameTag, emoteTag, repairBar, sheet,
      fighterId, x: 0, y: 0, targetX: 0, targetY: 0, dir: 0, animT: 0, row: 0, name,
      __hpStr: null, __hpRatio: -1, culled: true, recoil: 0 };
    this.entities.set(id, ent);
    return ent;
  }

  updateEntity(id, d, isSelf) {
    const ent = this.ensureEntity(id, d.name, d.fighter, d.skin);
    // vélocité perçue entre snapshots → extrapolation fluide (viser juste)
    const nowMs = performance.now();
    if (ent.__snapT && (d.x !== ent.targetX || d.y !== ent.targetY)) {
      const dtS = Math.min(0.2, Math.max(1 / 30, (nowMs - ent.__snapT) / 1000));
      ent.velX = (d.x - ent.targetX) / dtS;
      ent.velY = (d.y - ent.targetY) / dtS;
    }
    ent.__snapT = nowMs;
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
    ent.prot = d.prot; ent.repairing = isSelf ? d.repairing : false;
    if (Math.hypot(ent.targetX - ent.x, ent.targetY - ent.y) > 3.5) {
      ent.x = ent.targetX; ent.y = ent.targetY;
    }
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
    ent.halo.destroy();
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

  /** Cible pointée par l'aim assist (brackets rouges pulsés). */
  setAssist(id) { this.assistId = id || null; }

  /** Zone radium envoyée par le serveur (null = pas encore fermée). */
  setZone(z) {
    this.zone = z ? { cx: z.cx, cy: z.cy, r: z.r } : null;
    if (!this.zone && this.zoneGfx) this.zoneGfx.clear();
    if (!this.zone && this.zoneTint) this.zoneTint.clear();
  }

  /** Pulses verts de régénération sur soi (PV remontent). */
  regenPulse() {
    const self = this.entities.get(this.selfId);
    if (!self || self.culled) return;
    this.spawnParticle(topX(self.x) + (Math.random() - 0.5) * 22, topX(self.y) + 8,
      (Math.random() - 0.5) * 8, -26, 0.5, this.textures.glowGreen, 0.28, 0x7fff6a);
  }

  /** Explosion rouge + étincelles sur une station sabotée (brèche). */
  spawnBreachFx(stationId) {
    const def = this.map?.stations.find(s => s.id === stationId);
    if (!def) return;
    const wx = def.x * TILE + TILE / 2, wy = def.y * TILE + TILE / 2;
    const s = new PIXI.Sprite(this.textures.glowRed);
    s.anchor.set(0.5, 0.5); s.x = wx; s.y = wy; s.scale.set(1.6); s.blendMode = 'add';
    this.entLayer.addChild(s);
    this.effects.push({ sprite: s, life: 0.8, update(dt, self) {
      self.life -= dt;
      s.alpha = Math.max(0, self.life / 0.8) * 0.8;
      s.scale.set(1.6 + (0.8 - self.life) * 3);
    } });
    for (let i = 0; i < 9; i++) {
      const a = Math.random() * Math.PI * 2, sp = 30 + Math.random() * 80;
      this.spawnParticle(wx, wy, Math.cos(a) * sp, Math.sin(a) * sp, 0.4,
        this.textures.glowAmber, 0.22, 0xff7a50);
    }
  }

  /** Texte flottant (popup dégâts / kills) — un PIXI.Text par popup, courte vie. */
  spawnPopup(x, y, text, color = '#ffd97a') {
    const t = new PIXI.Text({ text, style: new PIXI.TextStyle({
      fontFamily: 'Segoe UI, sans-serif', fontSize: 15, fontWeight: '900',
      fill: color, stroke: { color: 0x000000, width: 3 }
    }) });
    t.anchor.set(0.5, 0.5);
    t.x = topX(x); t.y = topX(y);
    t.zIndex = 99999;
    this.entLayer.addChild(t);
    this.effects.push({ sprite: t, life: 0.9, max: 0.9, update(dt, self) {
      self.life -= dt;
      t.y -= dt * 34;
      t.alpha = Math.max(0, self.life / self.max);
    } });
  }

  spawnKillFx(_floor, x, y) {
    // bouffée rouge + décals de sang + particules écarlates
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
    const bx = topX(x), by = topX(y);
    this.addDecal(bx, by + 6, this.textures.decalsBlood[Math.random() * 3 | 0], 1.0, 0.85);
    for (let i = 0; i < 10; i++) {
      const a = Math.random() * Math.PI * 2, sp = 40 + Math.random() * 90;
      this.spawnParticle(bx, by, Math.cos(a) * sp, Math.sin(a) * sp, 0.35 + Math.random() * 0.25,
        this.textures.glowRed, 0.3 + Math.random() * 0.25, 0xff5d5d);
    }
  }

  spawnHitFx(_floor, x, y, blood = false) {
    const bx = topX(x), by = topX(y);
    const s = new PIXI.Sprite(blood ? this.textures.glowRed : this.textures.glowAmber);
    s.anchor.set(0.5, 0.5);
    s.x = bx; s.y = by;
    s.blendMode = 'add';
    this.entLayer.addChild(s);
    this.effects.push({ sprite: s, life: 0.25, update(dt, self) {
      self.life -= dt;
      s.alpha = Math.max(0, self.life / 0.25);
    } });
    if (blood) {
      this.addDecal(bx + (Math.random() - 0.5) * 10, by + (Math.random() - 0.5) * 10,
        this.textures.decalsBlood[Math.random() * 3 | 0], 0.5, 0.6);
      for (let i = 0; i < 5; i++) {
        const a = Math.random() * Math.PI * 2, sp = 30 + Math.random() * 60;
        this.spawnParticle(bx, by, Math.cos(a) * sp, Math.sin(a) * sp, 0.28,
          this.textures.glowRed, 0.22, 0xff4444);
      }
    }
  }

  /** Étincelles d'impact mur. */
  spawnWallHit(x, y) {
    const bx = topX(x), by = topX(y);
    this.addDecal(bx, by, this.textures.decalScorch, 0.5, 0.5);
    for (let i = 0; i < 6; i++) {
      const a = Math.random() * Math.PI * 2, sp = 40 + Math.random() * 80;
      this.spawnParticle(bx, by, Math.cos(a) * sp, Math.sin(a) * sp, 0.22 + Math.random() * 0.12,
        this.textures.glowAmber, 0.18, 0xffd97a);
    }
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
    const px = topX(d.x), py = topX(d.y);
    const ox = s.x || px, oy = s.y || py;
    s.x = px; s.y = py;
    if (d.vx || d.vy) {
      const len = Math.hypot(d.vx, d.vy) || 1;
      const nx = d.vx / len, ny = d.vy / len;
      s.rotation = Math.atan2(ny, nx);
      s.scale.set(1.3);
      // traînée : segment depuis la position précédente
      const t = Math.min(0.09, 26 / (len * TILE) + 0.02);
      this.addTracer(ox, oy, px - nx * 8, py - ny * 8, t);
    }
  }

  removeProjectile(id) {
    const s = this.projectiles.get(id);
    if (s) { s.destroy(); this.projectiles.delete(id); }
  }

  /** Changement d'étage : no-op (maps à un seul étage). */
  switchFloor() { /* compat */ }

  /* ---------------- boucle ---------------- */

  tick(dt) {
    if (!this.map || !this.app || this.ctxLost) return;
    const now = performance.now();
    const screen = this.app.screen;
    const self = this.entities.get(this.selfId);
    const zoomBase = Math.max(0.7, Math.min(1.8, state.settings.zoom || 1.25));
    this.zoomPunch = Math.max(0, this.zoomPunch - dt * 2.2);
    let zoom = zoomBase * (1 + this.zoomPunch * 0.07);
    // tactile : ne jamais zoomer plus que fitZoom (≈9 tuiles visibles en portrait)
    if (this.isTouch && this.fitZoom) zoom = Math.min(zoom, this.fitZoom * (1 + this.zoomPunch * 0.07));
    this.camera.zoom = zoom;
    const z = this.camera.zoom;
    if (self) {
      const tx = topX(self.x);
      const ty = topX(self.y) - 8;
      this.camera.x += (tx - this.camera.x) * Math.min(1, dt * 8);
      this.camera.y += (ty - this.camera.y) * Math.min(1, dt * 8);
    }
    // shake (trauma², offsets aléatoires lissés)
    this.trauma = Math.max(0, this.trauma - dt * 1.5);
    const sh = this.trauma * this.trauma;
    const shx = sh * (Math.random() - 0.5) * 22;
    const shy = sh * (Math.random() - 0.5) * 22;
    this.world.scale.set(z);
    this.world.x = screen.width / 2 - (this.camera.x + shx) * z;
    this.world.y = screen.height / 2 - (this.camera.y + shy) * z;

    this.updateChunkVisibility();

    if (this.aimProvider) this.aim = this.aimProvider();

    // rect de vue (culling) avec marge
    const viewX0 = this.camera.x - screen.width / (2 * z) - 96;
    const viewX1 = this.camera.x + screen.width / (2 * z) + 96;
    const viewY0 = this.camera.y - screen.height / (2 * z) - 96;
    const viewY1 = this.camera.y + screen.height / (2 * z) + 96;
    const fogVisible = this.map.fogState.bind(this.map);

    // interpolation des entités + animation + halos
    const cfg = this.tierCfg;
    for (const ent of this.entities.values()) {
      // extrapolation courte (60 ms) vers l'avant : compense la latence des
      // snapshots — la position rendue correspond à la position serveur réelle
      let lx = ent.targetX, ly = ent.targetY;
      if (ent.velX || ent.velY) {
        lx = ent.targetX + Math.max(-0.35, Math.min(0.35, ent.velX * 0.06));
        ly = ent.targetY + Math.max(-0.35, Math.min(0.35, ent.velY * 0.06));
      }
      ent.x += (lx - ent.x) * Math.min(1, dt * 15);
      ent.y += (ly - ent.y) * Math.min(1, dt * 15);
      const wx = topX(ent.x), wy = topX(ent.y);
      const inView = wx >= viewX0 && wx <= viewX1 && wy >= viewY0 && wy <= viewY1;
      if (!inView) {
        if (!ent.culled) {
          ent.culled = true;
          ent.sprite.visible = false;
          ent.shadow.visible = false;
          ent.halo.visible = false;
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
      // recul visuel au tir (offset opposé à la visée)
      ent.recoil = Math.max(0, ent.recoil - dt * 6);
      const rec = ent.recoil;
      ent.sprite.x = wx; ent.sprite.y = wy - rec * 3;
      ent.shadow.x = wx; ent.shadow.y = wy + 4;
      ent.shadow.visible = ent.sprite.visible;
      if (ent.ring) { ent.ring.x = wx; ent.ring.y = wy + 10; ent.ring.visible = ent.sprite.visible; }
      // halo lumière (suit l'entité ; coupé en tier 0 sauf soi)
      if (cfg.halos || ent === self) {
        ent.halo.visible = ent.sprite.visible;
        ent.halo.x = wx; ent.halo.y = wy - 6;
      } else {
        ent.halo.visible = false;
      }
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
      if (ent.cloak && ent !== self) ent.sprite.alpha = 0.25;
      else if (ent.cloak) ent.sprite.alpha = 0.55;
      else ent.sprite.alpha = 1;
      // barre de vie + valeur
      if (ent.hpMax !== undefined && ent.sprite.visible) {
        const ratio = Math.max(0, Math.min(1, (ent.hpAbs ?? 1) / ent.hpMax));
        if (ratio !== ent.__hpRatio) {
          ent.__hpRatio = ratio;
          const bw = 46, bh = 7;
          ent.hpBar.clear();
          ent.hpBar.rect(-1, -1, bw + 2, bh + 2).fill({ color: 0x000000, alpha: 0.85 });
          ent.hpBar.rect(0, 0, bw, bh).fill({ color: 0x1c2429, alpha: 0.95 });
          ent.hpBar.rect(0, 0, bw * ratio, bh).fill({ color: ratio > 0.35 ? 0x58d95b : 0xff5d5d });
          if (cfg.hpText) {
            const str = `${ent.hpAbs ?? 0}/${ent.hpMax}`;
            if (str !== ent.__hpStr) {
              ent.__hpStr = str;
              ent.hpText.text = str;
            }
          }
        }
        ent.hpBar.visible = true;
        ent.hpText.visible = cfg.hpText;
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
        ent.repairBar.rect(-w / 2, 0, w * p, 5).fill({ color: 0xffb347 });
        ent.repairBar.x = wx; ent.repairBar.y = wy - 26;
      } else {
        ent.repairBar.visible = false;
      }
    }

    // bouclier visuel + halo bleu de protection au spawn
    for (const ent of this.entities.values()) {
      const wantShield = ent.shield || ent.prot;
      if (wantShield && !ent.__shieldSprite) {
        const s = new PIXI.Sprite(this.textures.glowCyan || this.textures.glowGreen);
        s.anchor.set(0.5, 0.5);
        s.alpha = 0.5;
        s.blendMode = 'add';
        this.entLayer.addChild(s);
        ent.__shieldSprite = s;
      }
      if (ent.__shieldSprite) {
        if (!wantShield) { ent.__shieldSprite.destroy(); ent.__shieldSprite = null; }
        else if (!ent.culled) {
          const wx = topX(ent.x), wy = topX(ent.y);
          ent.__shieldSprite.x = wx;
          ent.__shieldSprite.y = wy - 10;
          ent.__shieldSprite.zIndex = wy + 4;
          ent.__shieldSprite.alpha = 0.3 + Math.sin(now / (ent.shield ? 180 : 90)) * (ent.shield ? 0.12 : 0.2);
          ent.__shieldSprite.visible = true;
        } else {
          ent.__shieldSprite.visible = false;
        }
      }
    }

    // visée : laser discret + reticle animé
    this.aimGfx.clear();
    if (self && this.aim && this.aim.active && !self.culled) {
      const ax = this.aim.x, ay = this.aim.y;
      const len = (this.aim.range || 4) * TILE;
      const sx = topX(self.x) + ax * 24, sy = topX(self.y) + ay * 24;
      const ex = topX(self.x) + ax * len, ey = topX(self.y) + ay * len;
      const pulse = 0.55 + Math.sin(now / 150) * 0.2;
      this.aimGfx.moveTo(sx, sy).lineTo(ex, ey)
        .stroke({ color: 0xffb347, width: 1.6, alpha: pulse * 0.7, cap: 'round' });
      // reticle : cercle + 4 crans tournant lentement
      const rot = now / 900;
      this.aimGfx.circle(ex, ey, 8).stroke({ color: 0xffd97a, width: 2, alpha: pulse });
      for (let i = 0; i < 4; i++) {
        const a = rot + i * Math.PI / 2;
        const c = Math.cos(a), s2 = Math.sin(a);
        this.aimGfx.moveTo(ex + c * 10, ey + s2 * 10).lineTo(ex + c * 15, ey + s2 * 15)
          .stroke({ color: 0xffb347, width: 2, alpha: pulse * 0.9, cap: 'round' });
      }
      this.aimGfx.circle(ex, ey, 1.6).fill({ color: 0xffe9c0, alpha: pulse });
      // brackets de lock : la cible que l'aim assist va toucher (desktop + tactile)
      if (this.assistId) {
        const a = this.entities.get(this.assistId);
        if (a && !a.culled) {
          const wx = topX(a.x), wy = topX(a.y);
          const r0 = 24, r1 = 11;
          const lockPulse = 0.75 + Math.sin(now / 110) * 0.25;
          for (let i = 0; i < 4; i++) {
            const ca = Math.cos(Math.PI / 4 + i * Math.PI / 2);
            const sa = Math.sin(Math.PI / 4 + i * Math.PI / 2);
            this.aimGfx.moveTo(wx + ca * r0, wy + sa * r0).lineTo(wx + ca * r1, wy + sa * r1)
              .stroke({ color: 0xff5d5d, width: 2.4, alpha: lockPulse, cap: 'round' });
          }
        }
      }
    }

    // zone radium : anneau rouge monde + teinte écran quand on est dehors
    if (this.zone && self) {
      this.zoneGfx.clear();
      const zx = this.zone.cx * TILE, zy = this.zone.cy * TILE, zr = this.zone.r * TILE;
      this.zoneGfx.circle(zx, zy, zr).stroke({ color: 0xff2020, width: 9, alpha: 0.16 });
      this.zoneGfx.circle(zx, zy, zr).stroke({ color: 0xff4040, width: 2.5, alpha: 0.6 + Math.sin(now / 300) * 0.2 });
      const outside = Math.hypot(topX(self.x) - zx, topX(self.y) - zy) > zr;
      this.zoneTint.clear();
      if (outside) {
        this.zoneTint.rect(0, 0, screen.width, screen.height)
          .fill({ color: 0xff1a1a, alpha: 0.09 + Math.sin(now / 220) * 0.05 });
      }
    } else if (this.zoneGfx) {
      this.zoneGfx.clear();
      this.zoneTint?.clear();
    }

    // tracers (un seul Graphics)
    this.tracerGfx.clear();
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const tr = this.tracers[i];
      tr.life -= dt;
      if (tr.life <= 0) { this.tracers.splice(i, 1); continue; }
      const a = (tr.life / tr.max) * 0.75;
      this.tracerGfx.moveTo(tr.x1, tr.y1).lineTo(tr.x2, tr.y2)
        .stroke({ color: 0xffc873, width: 2.4, alpha: a, cap: 'round' });
    }

    // particules (pool)
    for (const p of this.particles) {
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) { p.sprite.visible = false; continue; }
      p.sprite.x += p.vx * dt;
      p.sprite.y += p.vy * dt;
      p.vy += 60 * dt; // gravité légère
      const k = p.life / p.max;
      p.sprite.alpha = k;
      if (p.size > 0.5) p.sprite.scale.set(p.size * (0.6 + k * 0.6));
    }

    // flashs de tir (pool)
    for (const m of this.muzzles) {
      if (m.life <= 0) continue;
      m.life -= dt;
      if (m.life <= 0) { m.sprite.visible = false; continue; }
      m.sprite.alpha = m.life / 0.12;
      m.sprite.scale.set(m.sprite.scale.x + dt * 6);
    }

    // poussière en suspension (tier 2 uniquement) — dérive lente près du joueur
    if (cfg.dust > 0 && self) {
      const cx0 = this.camera.x, cy0 = this.camera.y;
      for (const m of this.dustMotes) {
        if (m.a <= 0) {
          if (Math.random() < 0.02) {
            m.x = cx0 + (Math.random() - 0.5) * screen.width / z;
            m.y = cy0 + (Math.random() - 0.5) * screen.height / z;
            m.vx = (Math.random() - 0.5) * 8;
            m.vy = (Math.random() - 0.5) * 6 - 3;
            m.a = 0.2 + Math.random() * 0.3;
            m.sprite.visible = fogVisible(Math.floor(m.x / TILE), Math.floor(m.y / TILE)) === 2;
          }
        } else {
          m.a -= dt * 0.12;
          m.x += m.vx * dt; m.y += m.vy * dt;
          if (m.a <= 0) { m.sprite.visible = false; m.a = 0; continue; }
          m.sprite.x = m.x; m.sprite.y = m.y;
          m.sprite.alpha = Math.sin(m.a * Math.PI * 5) * 0.35;
        }
      }
    }

    // effets temporaires (popups, bouffées)
    for (let i = this.effects.length - 1; i >= 0; i--) {
      const fx = this.effects[i];
      fx.update(dt, fx);
      if (fx.life <= 0) {
        fx.sprite.destroy();
        this.effects.splice(i, 1);
      }
    }

    // vignette de vision
    if (self) {
      const vr = (state.meta?.config?.visionRadius) || 8;
      const R = vr * TILE * 1.5 / 128;
      this.vignette.x = topX(self.x);
      this.vignette.y = topX(self.y);
      this.vignette.scale.set(R);
      this.vignette.visible = true;
    }

    // alarme (≤45 s) : pulsation rouge sur les bords
    if (this.alarm) {
      const a = 0.10 + Math.sin(now / 260) * 0.08;
      this.alarmGfx.clear();
      const w = screen.width, h = screen.height;
      // cadre épais semi-transparent (4 bandes — remplissage une frame sur 3)
      if ((now / 80 | 0) % 3 !== 0) {
        this.alarmGfx.rect(0, 0, w, h * 0.07).fill({ color: 0xff2222, alpha: a });
        this.alarmGfx.rect(0, h - h * 0.07, w, h * 0.07).fill({ color: 0xff2222, alpha: a });
        this.alarmGfx.rect(0, 0, w * 0.05, h).fill({ color: 0xff2222, alpha: a });
        this.alarmGfx.rect(w - w * 0.05, 0, w * 0.05, h).fill({ color: 0xff2222, alpha: a });
      }
    } else if (this.alarmGfx) this.alarmGfx.clear();

    // flash de dégâts (plus sobre) / battement low-HP / chevron directionnel
    const lowHp = self && self.hpMax && self.sprite.visible
      && (self.hpAbs ?? 1) / self.hpMax < 0.3;
    if (this.hurtFlash > 0) {
      this.hurtFlash -= dt;
      this.hurtOverlay.clear();
      this.hurtOverlay.rect(0, 0, screen.width, screen.height)
        .fill({ color: 0xff2020, alpha: Math.min(0.12, this.hurtFlash * 0.5) });
    } else if (lowHp) {
      this.hurtOverlay.clear();
      this.hurtOverlay.rect(0, 0, screen.width, screen.height)
        .fill({ color: 0xd01414, alpha: 0.045 + Math.abs(Math.sin(now / 640)) * 0.05 });
    } else if (this.hurtOverlay) this.hurtOverlay.clear();
    if (this.hurtDirSprite) {
      if (this.hurtDir && now < this.hurtDir.until && self && !self.culled) {
        this.hurtDirSprite.visible = true;
        this.hurtDirSprite.x = topX(self.x) + Math.cos(this.hurtDir.angle) * 52;
        this.hurtDirSprite.y = topX(self.y) + Math.sin(this.hurtDir.angle) * 52;
        this.hurtDirSprite.rotation = this.hurtDir.angle + Math.PI / 2;
        this.hurtDirSprite.alpha = Math.min(1, (this.hurtDir.until - now) / 400) * 0.95;
      } else {
        this.hurtDirSprite.visible = false;
      }
    }

    // qualité adaptative : EMA du FPS → montée/descente de tier
    this.perf.frames++;
    if (now - this.perf.t0 > 500) {
      const fps = Math.round(this.perf.frames * 1000 / (now - this.perf.t0));
      this.perf.frames = 0; this.perf.t0 = now;
      this.perf.ema = this.perf.ema * 0.7 + fps * 0.3;
      if (now - this.perf.lastTierChange > 4000) {
        if (this.perf.ema < 42 && this.tier > 0) {
          if (++this.perf.lowStreak >= 4) {
            this.setTier(this.tier - 1);
            this.perf.lowStreak = 0;
            this.perf.lastTierChange = now;
            if (this.perfEl) this.perfEl.dataset.tier = this.tier;
          }
        } else {
          this.perf.lowStreak = 0;
          if (this.perf.ema > 57 && this.tier < this.maxTier) {
            if (++this.perf.highStreak >= 12) {
              this.setTier(this.tier + 1);
              this.perf.highStreak = 0;
              this.perf.lastTierChange = now;
            }
          } else this.perf.highStreak = 0;
        }
      }
      this.perf.fps = Math.round(this.perf.ema);
      // résolution dynamique (DRS) : baisse si FPS bas, remonte si ça respire
      if (now - (this.__lastResChange || 0) > 3000) {
        const r = this.app.renderer.resolution || this.__res;
        if (this.perf.ema < 40 && r > 0.75) {
          this.__lastResChange = now;
          this.setResolution(Math.max(0.75, r - 0.15));
        } else if (this.perf.ema > 57 && this.__initRes && r < this.__initRes - 0.01) {
          this.__lastResChange = now;
          this.setResolution(Math.min(this.__initRes, r + 0.15));
        }
      }
      if (this.perfEl && !this.perfEl.classList.contains('hidden')) {
        this.perfEl.textContent = `FPS ${this.perf.fps} · T${this.tier} · res ${(this.app.renderer.resolution || 0).toFixed(2)} · entités ${this.entities.size} · parts ${this.particles.length} · chunks ${this.chunkSprites.size} · décals ${this.decals.length}`;
      }
    }
  }
}

/** Petite aide : rect semi-transparent (occlusion ambiante cuite). */
function gRect(container, x, y, w, h, alpha) {
  const g = new PIXI.Graphics();
  g.rect(x, y, w, h).fill({ color: 0x000000, alpha });
  container.addChild(g);
}
