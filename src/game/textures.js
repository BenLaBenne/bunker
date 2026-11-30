// src/game/textures.js — Textures procédurales OXIDE (une seule génération au boot).
// DIRECTION ARTISTIQUE OXIDE : acier sombre + ROUILLE vive (orange oxydé) +
// patine vert-de-gris — dès qu'on la voit, on sait que c'est OXIDE.
// Armes et projectiles par capacité ; + BOUTIQUE : motifs de skins presets,
// emotes (pixel art), tags au sol, dessins personnalisés (éditeur pixel).
// + TEXTURES ADMIN : overrides appliqués après génération — teinte (toutes) et
//   pixel art (grille définie par texture).

const EMOTE_SIZE = 48;
const TAG_SIZE = 96;

/** Génère une texture depuis les pixels d'un dessin custom ({s, pal, px}). */
export function pixelsToTexture(d) {
  const c = document.createElement('canvas');
  c.width = d.s; c.height = d.s;
  const ctx = c.getContext('2d');
  for (let y = 0; y < d.s; y++) {
    for (let x = 0; x < d.s; x++) {
      const v = d.px[y * d.s + x] | 0;
      if (!v) continue;
      ctx.fillStyle = d.pal[v - 1] || '#ffffff';
      ctx.fillRect(x, y, 1, 1);
    }
  }
  return PIXI.Texture.from(c);
}

/** Taille « monde » (px logiques) des textures redessinables au pixel. */
export const PX_LOGICAL = {
  body: [68, 68], nose: [24, 20],
  gun_single: [36, 12], gun_shotgun: [34, 20], gun_lob: [30, 18],
  gun_melee: [16, 40], gun_darts: [24, 14],
  bullet: [48, 48], bullet_lob: [48, 48], bullet_rail: [88, 40], bullet_dart: [32, 32],
  crate: [56, 56], cube: [40, 40],
  loot_smoke: [48, 48], loot_flash: [48, 48], loot_glue: [48, 48], loot_fire: [48, 48],
  loot_w_rapid: [48, 48], loot_w_heavy: [48, 48], loot_w_reach: [48, 48],
  // Chapeaux (cosmétiques) — redessinables par l'admin (pixel art)
  hat_cap: [44, 30], hat_antenna: [40, 34], hat_bandana: [44, 24], hat_helmet: [44, 30],
  hat_tophat: [44, 34], hat_horns: [48, 26], hat_halo: [44, 22], hat_crown: [44, 26]
};

/** Couleurs « monde » par défaut (Direction Artistique OXIDE). */
export const OX_COLORS = {
  floor: 0x1a1c22, floor_line: 0x33363f, floor_stain: 0x241a12,
  wall: 0x46403a, wall_edge: 0xb56a28, wall_shade: 0x2a2622,
  bush: 0x1f4a3d, bush_leaf: 0x2e6b52, bush_dark: 0x0d2019,
  zone: 0xff5a1e, zone_glow: 0xff8a5e,
  crate_tint: 0xffffff
};

const hexInt = (h) => parseInt(String(h).replace('#', ''), 16);

// ================= MOTIFS DE SKINS (module) =================
// Dessinés en 96×96, partagés par makeTextures (textures Pixi) ET par l'aperçu
// du menu (dock personnage 2D) — même apparence en jeu et dans le menu.
export const SKIN_PATTERNS = {
  // Rouille : taches d'oxyde orange sur acier sombre (signature OXIDE)
  rouille(ctx) {
    ctx.fillStyle = '#4a3524';
    for (const [x, y, r] of [[30, 26, 20], [64, 34, 17], [34, 62, 15], [66, 62, 13], [16, 46, 11]]) {
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
    }
    ctx.fillStyle = '#b35a1e';
    for (const [x, y, r] of [[46, 44, 13], [22, 70, 9], [74, 16, 9], [58, 74, 8]]) {
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
    }
    ctx.fillStyle = '#ff7a1e';
    for (const [x, y, r] of [[48, 40, 6], [26, 30, 5], [70, 60, 5]]) {
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
    }
  },
  // Patine : vert-de-gris oxydé
  patine(ctx) {
    ctx.fillStyle = '#1f4a3d';
    for (const [x, y, r] of [[32, 28, 19], [66, 36, 16], [36, 62, 14], [64, 64, 12]]) {
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
    }
    ctx.fillStyle = '#2e6b52';
    for (const [x, y, r] of [[46, 44, 12], [24, 68, 9], [72, 18, 9]]) {
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
    }
    ctx.fillStyle = '#3adcd4';
    for (const [x, y, r] of [[44, 42, 5], [28, 30, 4], [68, 58, 4]]) {
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
    }
  },
  // Camo jungle
  camo(ctx) {
    ctx.fillStyle = '#2c3a24';
    for (const [x, y, r] of [[30, 26, 18], [66, 34, 16], [34, 62, 14], [64, 62, 12], [16, 46, 10]]) {
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
    }
    ctx.fillStyle = '#3d5230';
    for (const [x, y, r] of [[46, 44, 12], [22, 70, 9], [74, 16, 9]]) {
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
    }
  },
  // Carbone : fibres sombres + liseré rouille
  carbon(ctx) {
    ctx.fillStyle = '#15171c';
    ctx.fillRect(0, 0, 96, 96);
    ctx.strokeStyle = '#242830'; ctx.lineWidth = 4;
    for (let i = -2; i < 8; i++) {
      ctx.beginPath(); ctx.moveTo(-10, i * 16); ctx.lineTo(106, i * 16 - 24); ctx.stroke();
    }
    ctx.strokeStyle = '#ff7a1e'; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.arc(48, 48, 34, 0, 7); ctx.stroke();
  },
  // Hazard : rayures diagonales
  stripes(ctx) {
    ctx.fillStyle = '#ff9d2e';
    for (let i = -4; i <= 4; i++) {
      ctx.save();
      ctx.translate(48 + i * 24, 48);
      ctx.rotate(Math.PI / 4);
      ctx.fillRect(-8, -96, 12, 192);
      ctx.restore();
    }
  },
  // Cyber : circuit cyan
  circuit(ctx) {
    ctx.strokeStyle = '#3adcd4'; ctx.lineWidth = 5; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(10, 30); ctx.lineTo(48, 30); ctx.lineTo(48, 48); ctx.lineTo(86, 48); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(20, 70); ctx.lineTo(70, 70); ctx.stroke();
    ctx.fillStyle = '#9df2ec';
    for (const [x, y] of [[10, 30], [86, 48], [48, 48], [70, 70], [20, 70]]) {
      ctx.beginPath(); ctx.arc(x, y, 6, 0, 7); ctx.fill();
    }
  },
  // Arctique
  arctic(ctx) {
    ctx.fillStyle = 'rgba(234,246,255,0.92)';
    for (const [x, y, r] of [[34, 30, 24], [70, 56, 18], [26, 66, 14]]) {
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
    }
    ctx.fillStyle = 'rgba(215,236,255,0.9)';
    ctx.beginPath(); ctx.arc(60, 22, 12, 0, 7); ctx.fill();
  },
  // Magma
  magma(ctx) {
    ctx.strokeStyle = '#ff5a2e'; ctx.lineWidth = 6; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(20, 18); ctx.lineTo(40, 44); ctx.lineTo(30, 72); ctx.stroke();
    ctx.strokeStyle = '#ff9d2e';
    ctx.beginPath(); ctx.moveTo(64, 14); ctx.lineTo(54, 44); ctx.lineTo(78, 76); ctx.stroke();
    ctx.fillStyle = '#ffd23e';
    ctx.beginPath(); ctx.arc(40, 44, 7, 0, 7); ctx.fill();
  },
  // Doré
  gold(ctx) {
    ctx.fillStyle = 'rgba(255,210,62,0.85)';
    ctx.beginPath(); ctx.moveTo(0, 66); ctx.lineTo(60, 6); ctx.lineTo(84, 30); ctx.lineTo(24, 90); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,243,196,0.7)';
    ctx.beginPath(); ctx.moveTo(28, 92); ctx.lineTo(88, 32); ctx.lineTo(96, 46); ctx.lineTo(42, 96); ctx.closePath(); ctx.fill();
  },
  // Néant
  void(ctx) {
    ctx.fillStyle = 'rgba(26,15,46,0.94)';
    ctx.fillRect(0, 0, 96, 96);
    ctx.fillStyle = '#d9c9ff';
    for (const [x, y, r] of [[26, 28, 3.5], [62, 22, 2.5], [72, 62, 4], [38, 72, 3], [50, 46, 2.2]]) {
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
    }
    ctx.strokeStyle = 'rgba(196,107,255,0.7)'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(48, 48, 16, 0, 7); ctx.stroke();
  }
};

/** Canvas 96×96 d'un motif de skin preset (clip circulaire). null si inconnu. */
export function skinPatternCanvas(id) {
  const draw = SKIN_PATTERNS[String(id || '')];
  if (!draw) return null;
  const c = document.createElement('canvas');
  c.width = 96; c.height = 96;
  const ctx = c.getContext('2d');
  ctx.beginPath(); ctx.arc(48, 48, 46, 0, Math.PI * 2); ctx.clip();
  draw(ctx);
  return c;
}

/** Canvas d'un dessin personnalisé ({s, pal, px}) — aperçu menu, taille libre. */
export function customDrawingCanvas(d, size = 96) {
  if (!d || !Array.isArray(d.px) || !Array.isArray(d.pal) || !d.s) return null;
  const src = document.createElement('canvas');
  src.width = d.s; src.height = d.s;
  const sctx = src.getContext('2d');
  for (let y = 0; y < d.s; y++) {
    for (let x = 0; x < d.s; x++) {
      const v = d.px[y * d.s + x] | 0;
      if (!v) continue;
      sctx.fillStyle = d.pal[v - 1] || '#ffffff';
      sctx.fillRect(x, y, 1, 1);
    }
  }
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const ctx = c.getContext('2d');
  ctx.beginPath(); ctx.arc(size / 2, size / 2, size / 2 - 2, 0, Math.PI * 2); ctx.clip();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(src, 0, 0, size, size);
  return c;
}

/** Génère une texture pixel (grille w×h) mise à l'échelle ×4 pour rester nette. */
function gridTexture(d) {
  const S = 4;
  const c = document.createElement('canvas');
  c.width = d.w * S; c.height = d.h * S;
  const ctx = c.getContext('2d');
  for (let y = 0; y < d.h; y++) {
    for (let x = 0; x < d.w; x++) {
      const v = d.px[y * d.w + x] | 0;
      if (!v) continue;
      ctx.fillStyle = d.pal[v - 1] || '#ffffff';
      ctx.fillRect(x * S, y * S, S, S);
    }
  }
  return PIXI.Texture.from(c);
}

/** Applique les overrides admin (teintes + pixel art) aux textures générées.
 *  T.sizes / T.pxGrid renseignent le renderer pour remettre à l'échelle. */
function applyOverrides(T, overrides) {
  T.tints = {};
  T.pxGrid = {};
  if (!overrides || typeof overrides !== 'object') return;
  for (const [key, o] of Object.entries(overrides)) {
    if (!o || typeof o !== 'object') continue;
    if (o.tint && /^#[0-9a-fA-F]{6}$/.test(o.tint)) {
      const v = hexInt(o.tint);
      T.tints[key] = v;
      // Teinte directe des sprites simples (art procédural monochrome-ish)
      if (T[key] && (key === 'crate' || key === 'cube' || key === 'ring')) {
        T[key] = T[key];                    // la teinte est appliquée par le renderer
      }
    }
    if (Array.isArray(o.px) && Array.isArray(o.pal) && o.w && o.h && PX_LOGICAL[key]) {
      try {
        const tex = gridTexture({ w: o.w, h: o.h, pal: o.pal, px: o.px });
        T[key] = tex;
        const [lw, lh] = PX_LOGICAL[key];
        T.pxGrid[key] = { w: o.w, h: o.h, lw, lh };
      } catch (e) { console.warn('[textures] override pixel illisible :', key); }
    }
  }
}

export function makeTextures(app, overrides = null) {
  const gen = (g, res = 2) => app.renderer.generateTexture({ target: g, resolution: res });
  const T = {};

  // Corps de personnage : cercle blanc à liseré (teinté par couleur d'équipe)
  {
    const g = new PIXI.Graphics();
    g.circle(34, 34, 27).fill({ color: 0xffffff, alpha: 0.14 });
    g.circle(34, 34, 24).fill(0xffffff);
    g.circle(34, 34, 24).stroke({ width: 4, color: 0xffffff, alpha: 0.35 });
    g.circle(24, 26, 9).fill({ color: 0xffffff, alpha: 0.5 }); // reflet
    T.body = gen(g);
  }
  // « Visière » / nez : indique la direction
  {
    const g = new PIXI.Graphics();
    g.moveTo(0, -9).lineTo(20, 0).lineTo(0, 9).closePath().fill(0x0e1116);
    T.nose = gen(g);
  }
  // HALO de capacité : cercle au-dessus de la tête (teinté par la couleur de la capacité)
  {
    const g = new PIXI.Graphics();
    g.circle(32, 32, 26).stroke({ width: 6, color: 0xffffff, alpha: 0.95 });
    g.circle(32, 32, 15).fill({ color: 0xffffff, alpha: 0.85 });
    T.halo = gen(g);
  }

  // ---- Armes par TYPE d'attaque (toutes les capacités) ----
  {
    const g = new PIXI.Graphics();
    g.roundRect(0, -5, 34, 10, 4).fill(0x1b202a);
    g.roundRect(0, -5, 34, 10, 4).stroke({ width: 2, color: 0x465062 });
    T.gun_single = gen(g);
  }
  {
    const g = new PIXI.Graphics();
    g.roundRect(0, -9, 30, 7, 3).fill(0x2a2320);
    g.roundRect(0, 2, 30, 7, 3).fill(0x2a2320);
    g.roundRect(0, -9, 30, 18, 4).stroke({ width: 2, color: 0x6b5344 });
    g.roundRect(26, -9, 6, 18, 2).fill(0xff9d2e);
    T.gun_shotgun = gen(g);
  }
  {
    const g = new PIXI.Graphics();
    g.roundRect(0, -7, 26, 14, 7).fill(0x1d2b1d);
    g.roundRect(0, -7, 26, 14, 7).stroke({ width: 2, color: 0x3d6640 });
    g.circle(26, 0, 8).fill(0x5ede6b);
    g.circle(26, 0, 4).fill(0x1d2b1d);
    T.gun_lob = gen(g);
  }
  {
    const g = new PIXI.Graphics();
    g.circle(6, -10, 9).fill(0x8a5a2b);
    g.circle(6, 10, 9).fill(0x8a5a2b);
    g.circle(6, -10, 9).stroke({ width: 2, color: 0xff9d2e });
    g.circle(6, 10, 9).stroke({ width: 2, color: 0xff9d2e });
    T.gun_melee = gen(g);
  }
  {
    const g = new PIXI.Graphics();
    g.moveTo(0, -6).lineTo(22, -4).lineTo(0, -1).closePath().fill(0xc46bff);
    g.moveTo(0, 1).lineTo(22, 4).lineTo(0, 6).closePath().fill(0xc46bff);
    T.gun_darts = gen(g);
  }

  // Balle standard : cœur chaud rouille + halo
  {
    const g = new PIXI.Graphics();
    g.circle(24, 24, 20).fill({ color: 0xff7a1e, alpha: 0.22 });
    g.circle(24, 24, 12).fill({ color: 0xffa75e, alpha: 0.6 });
    g.circle(24, 24, 6.5).fill(0xffe9c4);
    T.bullet = gen(g);
  }
  // Grenade lobée : orbe verte (passe au-dessus des murs)
  {
    const g = new PIXI.Graphics();
    g.circle(24, 24, 20).fill({ color: 0x5ede6b, alpha: 0.20 });
    g.circle(24, 24, 12).fill({ color: 0x38c94f, alpha: 0.85 });
    g.circle(21, 21, 5).fill(0xd9ffe2);
    T.bullet_lob = gen(g);
  }
  // Rail : capsule cyan allongée
  {
    const g = new PIXI.Graphics();
    g.roundRect(0, 14, 88, 20, 10).fill({ color: 0x3adcd4, alpha: 0.28 });
    g.roundRect(8, 19, 72, 10, 5).fill({ color: 0x9df2ec, alpha: 0.9 });
    T.bullet_rail = gen(g);
  }
  // Dard poison : petit losange violet
  {
    const g = new PIXI.Graphics();
    g.circle(16, 16, 12).fill({ color: 0xc46bff, alpha: 0.22 });
    g.moveTo(4, 16).lineTo(22, 10).lineTo(28, 16).lineTo(22, 22).closePath().fill(0xd9a9ff);
    T.bullet_dart = gen(g);
  }
  // Caisse métallique rouillée (barre de risque OXIDE)
  {
    const g = new PIXI.Graphics();
    g.roundRect(3, 3, 50, 50, 6).fill({ color: 0x000000, alpha: 0.4 });
    g.roundRect(0, 0, 50, 50, 6).fill(0x5a4636);
    g.roundRect(4, 4, 42, 42, 4).fill(0x453527);
    g.roundRect(4, 4, 42, 42, 4).stroke({ width: 3, color: 0x8a6a44 });
    g.moveTo(4, 4).lineTo(46, 46).stroke({ width: 6, color: 0xff7a1e, alpha: 0.4 });
    g.moveTo(46, 4).lineTo(4, 46).stroke({ width: 6, color: 0xff7a1e, alpha: 0.4 });
    T.crate = gen(g);
  }
  // Cube de puissance : diamant vert patine
  {
    const g = new PIXI.Graphics();
    g.circle(20, 20, 18).fill({ color: 0x3adcd4, alpha: 0.2 });
    g.moveTo(20, 4).lineTo(34, 20).lineTo(20, 36).lineTo(6, 20).closePath().fill(0x2bc48d);
    g.moveTo(20, 4).lineTo(34, 20).lineTo(20, 36).lineTo(6, 20).closePath()
      .stroke({ width: 3, color: 0xb9ffe8 });
    g.moveTo(20, 10).lineTo(28, 20).lineTo(20, 30).closePath().fill({ color: 0xd9ffe2, alpha: 0.8 });
    T.cube = gen(g);
  }
  // Particule (rond blanc teintable)
  {
    const g = new PIXI.Graphics();
    g.circle(8, 8, 7).fill(0xffffff);
    T.spark = gen(g);
  }
  // Anneau (explosions, super prête, mort)
  {
    const g = new PIXI.Graphics();
    g.circle(64, 64, 56).stroke({ width: 8, color: 0xffffff });
    T.ring = gen(g);
  }
  // Flash blanc (impact sur perso)
  {
    const g = new PIXI.Graphics();
    g.circle(32, 32, 26).fill(0xffffff);
    T.flash = gen(g);
  }
  // Ombre
  {
    const g = new PIXI.Graphics();
    g.ellipse(32, 32, 26, 14).fill({ color: 0x000000, alpha: 0.4 });
    T.shadow = gen(g);
  }
  // Étincelle de tir (muzzle)
  {
    const g = new PIXI.Graphics();
    g.circle(20, 20, 16).fill({ color: 0xffcf7a, alpha: 0.5 });
    g.circle(20, 20, 8).fill(0xfff3d6);
    T.muzzle = gen(g);
  }
  // Bulle d'effet (poison / brûlure — teintée par le renderer)
  {
    const g = new PIXI.Graphics();
    g.circle(16, 16, 12).fill({ color: 0xffffff, alpha: 0.55 });
    g.circle(12, 12, 4).fill({ color: 0xffffff, alpha: 0.8 });
    T.poison = gen(g);
  }

  // ================= BOUTIQUE : motifs de skins presets =================
  // Dessinés sur canvas 96×96 (2×) avec CLIP circulaire → se posent exactement
  // sur le corps (le corps fait 48 px logiques, ancré au centre). Les fonctions
  // de dessin vivent dans SKIN_PATTERNS (module) : partagées avec l'aperçu menu.
  const patternTex = (id) => {
    const c = skinPatternCanvas(id);
    return c ? PIXI.Texture.from(c) : null;
  };
  T.pattern_rouille = patternTex('rouille');
  T.pattern_patine = patternTex('patine');
  T.pattern_camo = patternTex('camo');
  T.pattern_carbon = patternTex('carbon');
  T.pattern_stripes = patternTex('stripes');
  T.pattern_circuit = patternTex('circuit');
  T.pattern_arctic = patternTex('arctic');
  T.pattern_magma = patternTex('magma');
  T.pattern_gold = patternTex('gold');
  T.pattern_void = patternTex('void');

  // ================= EMOTES (pixel-art procedural) =================
  const E = (id, draw) => {
    const g = new PIXI.Graphics();
    draw(g);
    T['emote_' + id] = gen(g);
  };
  E('thumb', (g) => {
    g.roundRect(10, 24, 20, 16, 4).fill(0xffcf7a);
    g.roundRect(16, 8, 9, 18, 4).fill(0xffcf7a);
    g.roundRect(10, 24, 20, 16, 4).stroke({ width: 2, color: 0x8a5a2b });
    g.roundRect(16, 8, 9, 18, 4).stroke({ width: 2, color: 0x8a5a2b });
    g.roundRect(26, 26, 14, 12, 3).fill(0x2a2f38);
  });
  E('laugh', (g) => {
    g.circle(24, 24, 18).fill(0xffd23e);
    g.circle(24, 24, 18).stroke({ width: 2.5, color: 0x8a6a00 });
    g.moveTo(14, 17).lineTo(20, 21).stroke({ width: 3, color: 0x5a4200 });
    g.moveTo(34, 17).lineTo(28, 21).stroke({ width: 3, color: 0x5a4200 });
    g.ellipse(24, 31, 8, 6).fill(0x5a4200);
    g.circle(10, 28, 3.5).fill({ color: 0x3adcd4, alpha: 0.95 });
    g.circle(38, 28, 3.5).fill({ color: 0x3adcd4, alpha: 0.95 });
  });
  E('gg', (g) => {
    g.circle(24, 24, 19).fill(0x151a22);
    g.circle(24, 24, 19).stroke({ width: 3, color: 0x5ede6b });
    const t = new PIXI.Text({ text: 'GG', style: { fontFamily: 'Arial', fontSize: 20,
      fontWeight: '900', fill: 0x5ede6b } });
    t.anchor.set(0.5); t.position.set(24, 24); g.addChild(t);
  });
  E('angry', (g) => {
    g.circle(24, 24, 18).fill(0xff5252);
    g.circle(24, 24, 18).stroke({ width: 2.5, color: 0x7a1414 });
    g.moveTo(13, 15).lineTo(21, 19).stroke({ width: 3.5, color: 0x3a0000 });
    g.moveTo(35, 15).lineTo(27, 19).stroke({ width: 3.5, color: 0x3a0000 });
    g.circle(18, 24, 3).fill(0x3a0000);
    g.circle(30, 24, 3).fill(0x3a0000);
    g.moveTo(16, 35).lineTo(24, 31).lineTo(32, 35).stroke({ width: 3, color: 0x3a0000 });
  });
  E('cry', (g) => {
    g.circle(24, 24, 18).fill(0x4aa3ff);
    g.circle(24, 24, 18).stroke({ width: 2.5, color: 0x1a4a7a });
    g.circle(18, 22, 3).fill(0x0e2233);
    g.circle(30, 22, 3).fill(0x0e2233);
    g.moveTo(18, 28).lineTo(18, 38).stroke({ width: 3.5, color: 0x9df2ec });
    g.moveTo(30, 28).lineTo(30, 38).stroke({ width: 3.5, color: 0x9df2ec });
    g.moveTo(17, 34).lineTo(31, 34).stroke({ width: 2.5, color: 0x0e2233 });
  });
  E('heart', (g) => {
    g.circle(17, 18, 9).fill(0xff5a7a);
    g.circle(31, 18, 9).fill(0xff5a7a);
    g.moveTo(9, 21).lineTo(24, 40).lineTo(39, 21).closePath().fill(0xff5a7a);
    g.circle(20, 16, 3).fill({ color: 0xffffff, alpha: 0.75 });
  });
  E('zzz', (g) => {
    g.circle(24, 24, 18).fill(0x39404d);
    g.circle(24, 24, 18).stroke({ width: 2.5, color: 0x5c6679 });
    g.moveTo(14, 22).lineTo(20, 22).stroke({ width: 3, color: 0x0e1116 });
    g.moveTo(28, 22).lineTo(34, 22).stroke({ width: 3, color: 0x0e1116 });
    g.ellipse(24, 32, 5, 4).fill(0x0e1116);
    const z = new PIXI.Text({ text: 'z', style: { fontFamily: 'Arial', fontSize: 14,
      fontWeight: '900', fill: 0x9df2ec } });
    z.anchor.set(0.5); z.position.set(40, 12); g.addChild(z);
    const z2 = new PIXI.Text({ text: 'z', style: { fontFamily: 'Arial', fontSize: 10,
      fontWeight: '900', fill: 0x3adcd4 } });
    z2.anchor.set(0.5); z2.position.set(45, 6); g.addChild(z2);
  });
  E('hi', (g) => {
    g.circle(22, 26, 12).fill(0xffcf7a);
    g.circle(22, 26, 12).stroke({ width: 2, color: 0x8a5a2b });
    g.roundRect(34, 8, 8, 16, 4).fill(0xffcf7a);
    g.roundRect(34, 8, 8, 16, 4).stroke({ width: 2, color: 0x8a5a2b });
    g.moveTo(32, 22).lineTo(36, 16).stroke({ width: 5, color: 0xffcf7a });
    g.circle(18, 24, 2.2).fill(0x3a2a10);
    g.circle(26, 24, 2.2).fill(0x3a2a10);
    g.moveTo(17, 31).lineTo(27, 31).stroke({ width: 2, color: 0x3a2a10 });
  });
  E('skull', (g) => {
    g.circle(24, 22, 16).fill(0xe8ecf2);
    g.roundRect(16, 32, 16, 10, 4).fill(0xe8ecf2);
    g.circle(18, 20, 5).fill(0x0e1116);
    g.circle(30, 20, 5).fill(0x0e1116);
    g.moveTo(24, 26).lineTo(21, 30).lineTo(27, 30).closePath().fill(0x0e1116);
    for (let i = 0; i < 3; i++) g.rect(18 + i * 5, 34, 3, 7).fill(0x0e1116);
  });
  E('rage', (g) => {
    g.circle(24, 24, 18).fill(0xff5a1e);
    g.circle(24, 24, 18).stroke({ width: 3, color: 0x7a2400 });
    g.moveTo(12, 16).lineTo(21, 20).stroke({ width: 4, color: 0x3a0e00 });
    g.moveTo(36, 16).lineTo(27, 20).stroke({ width: 4, color: 0x3a0e00 });
    g.circle(18, 25, 3.4).fill(0x3a0e00);
    g.circle(30, 25, 3.4).fill(0x3a0e00);
    g.ellipse(24, 34, 6, 4).fill(0x3a0e00);
    for (const [x0, y0, x1, y1] of [[6, 6, 12, 12], [42, 6, 36, 12], [5, 26, 11, 26], [43, 26, 37, 26]]) {
      g.moveTo(x0, y0).lineTo(x1, y1).stroke({ width: 3, color: 0xffd23e });
    }
  });
  E('ghost', (g) => {
    g.circle(24, 20, 13).fill({ color: 0xe8ecf2, alpha: 0.95 });
    g.roundRect(11, 20, 26, 20, 8).fill({ color: 0xe8ecf2, alpha: 0.95 });
    for (let i = 0; i < 3; i++) g.circle(15 + i * 9, 40, 4.5).fill({ color: 0xe8ecf2, alpha: 0.95 });
    g.circle(19, 20, 3.4).fill(0x2a3550);
    g.circle(29, 20, 3.4).fill(0x2a3550);
    g.ellipse(24, 27, 4, 3).fill(0x2a3550);
  });
  E('flame', (g) => {
    g.moveTo(24, 4).lineTo(36, 22).lineTo(33, 34).lineTo(30, 28).lineTo(26, 38)
      .lineTo(20, 30).lineTo(14, 36).lineTo(12, 22).closePath().fill(0xff7a1e);
    g.moveTo(24, 14).lineTo(30, 24).lineTo(24, 32).lineTo(18, 24).closePath().fill(0xffd23e);
  });
  E('cool', (g) => {
    g.circle(24, 24, 18).fill(0x3adcd4);
    g.circle(24, 24, 18).stroke({ width: 2.5, color: 0x0e5a55 });
    g.roundRect(9, 18, 14, 7, 3).fill(0x0e1116);
    g.roundRect(25, 18, 14, 7, 3).fill(0x0e1116);
    g.rect(22, 20, 4, 3).fill(0x0e1116);
    g.moveTo(9, 18).lineTo(2, 15).stroke({ width: 3, color: 0x0e1116 });
    g.moveTo(39, 18).lineTo(46, 15).stroke({ width: 3, color: 0x0e1116 });
    g.moveTo(18, 32).lineTo(30, 32).stroke({ width: 3, color: 0x0e1116 });
  });
  E('ggwp', (g) => {
    g.circle(24, 24, 19).fill(0x151a22);
    g.circle(24, 24, 19).stroke({ width: 3, color: 0xff7a1e });
    const t = new PIXI.Text({ text: 'GG WP', style: { fontFamily: 'Arial', fontSize: 13,
      fontWeight: '900', fill: 0xff7a1e } });
    t.anchor.set(0.5); t.position.set(24, 24); g.addChild(t);
  });

  // ================= TAGS (spray au sol) =================
  const G9 = (id, draw) => {
    const g = new PIXI.Graphics();
    draw(g);
    T['tag_' + id] = gen(g);
  };
  G9('skull', (g) => {
    g.circle(48, 40, 26).fill({ color: 0xe8ecf2, alpha: 0.9 });
    g.roundRect(36, 58, 24, 18, 6).fill({ color: 0xe8ecf2, alpha: 0.9 });
    g.circle(38, 38, 7).fill(0x0e1116);
    g.circle(58, 38, 7).fill(0x0e1116);
    g.moveTo(48, 48).lineTo(44, 54).lineTo(52, 54).closePath().fill(0x0e1116);
    for (let i = 0; i < 4; i++) g.rect(40 + i * 5, 62, 3, 10).fill(0x0e1116);
  });
  G9('arrow', (g) => {
    g.moveTo(20, 48).lineTo(62, 48).stroke({ width: 12, color: 0xffd23e });
    g.moveTo(56, 30).lineTo(80, 48).lineTo(56, 66).closePath().fill(0xffd23e);
    g.circle(24, 48, 8).fill(0xff9d2e);
  });
  G9('target', (g) => {
    g.circle(48, 48, 34).stroke({ width: 7, color: 0xff5a3c });
    g.circle(48, 48, 20).stroke({ width: 6, color: 0xff5a3c });
    g.circle(48, 48, 8).fill(0xff5a3c);
    g.moveTo(48, 6).lineTo(48, 20).stroke({ width: 4, color: 0xff5a3c });
    g.moveTo(48, 76).lineTo(48, 90).stroke({ width: 4, color: 0xff5a3c });
    g.moveTo(6, 48).lineTo(20, 48).stroke({ width: 4, color: 0xff5a3c });
    g.moveTo(76, 48).lineTo(90, 48).stroke({ width: 4, color: 0xff5a3c });
  });
  G9('hazard', (g) => {
    for (let i = -2; i <= 6; i++) {
      g.moveTo(i * 24, 96).lineTo(i * 24 + 48, 0)
        .lineTo(i * 24 + 62, 0).lineTo(i * 24 + 14, 96).closePath()
        .fill({ color: 0xff9d2e, alpha: 0.85 });
    }
    g.rect(0, 0, 96, 96).stroke({ width: 5, color: 0xffd23e });
  });
  G9('paint', (g) => {
    g.circle(46, 50, 26).fill({ color: 0xc46bff, alpha: 0.9 });
    g.circle(24, 30, 9).fill({ color: 0xc46bff, alpha: 0.8 });
    g.circle(72, 66, 7).fill({ color: 0x9df2ec, alpha: 0.8 });
    g.circle(66, 24, 6).fill({ color: 0x5ede6b, alpha: 0.8 });
    g.circle(30, 72, 5).fill({ color: 0xffd23e, alpha: 0.85 });
    g.circle(50, 50, 10).fill({ color: 0xffffff, alpha: 0.5 });
  });
  G9('crown', (g) => {
    g.moveTo(20, 70).lineTo(20, 34).lineTo(36, 52).lineTo(48, 24).lineTo(60, 52)
      .lineTo(76, 34).lineTo(76, 70).closePath().fill(0xffd23e);
    g.rect(20, 70, 56, 10).fill(0xff9d2e);
    g.circle(48, 20, 4).fill(0xff5a7a);
    g.circle(22, 32, 3.5).fill(0x3adcd4);
    g.circle(74, 32, 3.5).fill(0x5ede6b);
  });
  G9('bolt', (g) => {
    g.moveTo(54, 8).lineTo(28, 50).lineTo(46, 50).lineTo(38, 88)
      .stroke({ width: 11, color: 0xffd23e });
    g.moveTo(54, 8).lineTo(28, 50).lineTo(46, 50).lineTo(38, 88)
      .stroke({ width: 4, color: 0xfff3d6 });
  });
  G9('rad', (g) => {
    g.circle(48, 48, 38).stroke({ width: 6, color: 0xff7a1e });
    g.circle(48, 48, 7).fill(0xff7a1e);
    for (let i = 0; i < 3; i++) {
      const a = i * (Math.PI * 2 / 3) - Math.PI / 2;
      g.moveTo(48, 48).lineTo(48 + Math.cos(a - 0.4) * 32, 48 + Math.sin(a - 0.4) * 32)
        .lineTo(48 + Math.cos(a + 0.4) * 32, 48 + Math.sin(a + 0.4) * 32).closePath()
        .fill({ color: 0xff7a1e, alpha: 0.85 });
    }
  });
  G9('star', (g) => {
    const pts = [];
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + i * Math.PI / 5;
      const r = i % 2 === 0 ? 40 : 17;
      pts.push([48 + Math.cos(a) * r, 48 + Math.sin(a) * r]);
    }
    g.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
    g.closePath().fill(0xffd23e);
    g.circle(48, 48, 6).fill({ color: 0xffffff, alpha: 0.7 });
  });
  G9('shield', (g) => {
    g.moveTo(48, 6).lineTo(82, 20).lineTo(76, 58).lineTo(48, 90).lineTo(20, 58)
      .lineTo(14, 20).closePath().fill(0x3d8bff);
    g.moveTo(48, 16).lineTo(72, 26).lineTo(67, 54).lineTo(48, 78).closePath()
      .fill({ color: 0x9dc9ff, alpha: 0.55 });
    g.moveTo(48, 26).lineTo(48, 68).stroke({ width: 5, color: 0xe8ecf2 });
    g.moveTo(34, 40).lineTo(62, 40).stroke({ width: 5, color: 0xe8ecf2 });
  });

  // Bulle d'emote (fond) — l'emote est posée dessus
  {
    const g = new PIXI.Graphics();
    g.roundRect(2, 2, 52, 52, 14).fill({ color: 0x0e1116, alpha: 0.85 });
    g.roundRect(2, 2, 52, 52, 14).stroke({ width: 2.5, color: 0xff7a1e });
    g.moveTo(20, 54).lineTo(14, 66).lineTo(30, 54).closePath().fill({ color: 0x0e1116, alpha: 0.85 });
    T.emote_bubble = gen(g);
  }

  // ================= CHAPEAUX (cosmétiques portés sur la tête) =================
  // Dessinés centrés (24,24) — le renderer les pose AU-DESSUS du corps, entre
  // la tête et le halo de capacité. Visibles en jeu ET dans le dock du menu
  // (aperçu 2D reproduit les mêmes formes — voir ui/preview.js).
  const hatTex = (id, draw) => {
    const g = new PIXI.Graphics();
    draw(g);
    T['hat_' + id] = gen(g);
  };
  // Casquette : dôme acier + visière rouille tournée vers la droite
  hatTex('cap', (g) => {
    g.circle(24, 22, 13).fill({ color: 0x465062, alpha: 0.9 });
    g.circle(24, 20, 12).fill(0x5a6577);
    g.roundRect(22, 24, 20, 7, 3).fill(0xff7a1e);
    g.roundRect(22, 24, 20, 7, 3).stroke({ width: 2, color: 0x0e1116 });
    g.circle(24, 12, 3.5).fill(0xff9d2e);
  });
  // Antenne : dôme + tige + boule clignotante
  hatTex('antenna', (g) => {
    g.circle(24, 28, 11).fill(0x465062);
    g.circle(24, 27, 9).fill(0x5a6577);
    g.moveTo(24, 18).lineTo(24, 4).stroke({ width: 3, color: 0x8a94a3 });
    g.circle(24, 4, 5).fill(0x3adcd4);
    g.circle(24, 4, 5).stroke({ width: 2, color: 0x0e1116 });
    g.circle(22, 2.5, 2).fill(0x9df2ec);
  });
  // Bandana : bande rouille + nœuds
  hatTex('bandana', (g) => {
    g.roundRect(11, 16, 26, 10, 4).fill(0xff5a3c);
    g.roundRect(11, 16, 26, 10, 4).stroke({ width: 2, color: 0x0e1116 });
    g.moveTo(11, 20).lineTo(2, 14).lineTo(5, 22).closePath().fill(0xff5a3c);
    g.moveTo(11, 23).lineTo(3, 27).lineTo(8, 29).closePath().fill(0xff7a1e);
    for (const [x, y] of [[16, 21], [24, 21], [32, 21]]) g.circle(x, y, 1.6).fill(0xffd23e);
  });
  // Casque soudé : dôme épais + fente de visière + rivets
  hatTex('helmet', (g) => {
    g.circle(24, 22, 14).fill(0x39404e);
    g.circle(24, 21, 12).fill(0x515a6b);
    g.roundRect(16, 22, 16, 5, 2).fill(0x0e1116);
    for (const [x, y] of [[13, 15], [35, 15], [24, 10]]) g.circle(x, y, 2).fill(0xff9d2e);
    g.circle(24, 22, 14).stroke({ width: 2, color: 0x0e1116 });
  });
  // Haut de forme : cylindre noir + bande rouille + rebord
  hatTex('tophat', (g) => {
    g.roundRect(12, 28, 24, 4, 2).fill(0x14161c);
    g.roundRect(15, 6, 18, 23, 2).fill(0x1d2028);
    g.rect(15, 20, 18, 5).fill(0xff7a1e);
    g.roundRect(15, 6, 18, 23, 2).stroke({ width: 2, color: 0x39404e });
    g.roundRect(12, 28, 24, 4, 2).stroke({ width: 2, color: 0x0e1116 });
  });
  // Cornes : deux crochets os sur un petit bandeau
  hatTex('horns', (g) => {
    g.roundRect(14, 26, 20, 6, 3).fill(0x2a2f38);
    g.moveTo(16, 26).lineTo(8, 10).lineTo(16, 16).closePath().fill(0xe8ecf2);
    g.moveTo(32, 26).lineTo(40, 10).lineTo(32, 16).closePath().fill(0xe8ecf2);
    g.moveTo(16, 26).lineTo(8, 10).stroke({ width: 2, color: 0x8a94a3 });
    g.moveTo(32, 26).lineTo(40, 10).stroke({ width: 2, color: 0x8a94a3 });
  });
  // Halo d'acier : anneau doré flottant (comme le halo de capacité, en or)
  hatTex('halo', (g) => {
    g.circle(24, 16, 13).stroke({ width: 5, color: 0xffd23e });
    g.circle(24, 16, 13).stroke({ width: 2, color: 0xfff3d6 });
  });
  // Couronne : 3 pointes + gemmes (comme le tag crown, en miniature)
  hatTex('crown', (g) => {
    g.moveTo(12, 30).lineTo(12, 14).lineTo(20, 22).lineTo(24, 10).lineTo(28, 22)
      .lineTo(36, 14).lineTo(36, 30).closePath().fill(0xffd23e);
    g.rect(12, 28, 24, 5).fill(0xff9d2e);
    g.circle(24, 12, 2.5).fill(0xff5a7a);
    g.circle(13, 15, 2).fill(0x3adcd4);
    g.circle(35, 15, 2).fill(0x5ede6b);
    g.moveTo(12, 30).lineTo(12, 14).lineTo(20, 22).lineTo(24, 10).lineTo(28, 22)
      .lineTo(36, 14).lineTo(36, 30).closePath().stroke({ width: 2, color: 0x0e1116 });
  });

  // ================= LOOT (grenades + armes au sol) =================
  const lootGren = (id, bodyColor, glowColor, mark) => {
    const g = new PIXI.Graphics();
    g.circle(24, 26, 21).fill({ color: glowColor, alpha: 0.22 });
    g.roundRect(15, 14, 18, 24, 8).fill(bodyColor);
    g.roundRect(15, 14, 18, 24, 8).stroke({ width: 2.5, color: 0x0e1116 });
    g.roundRect(18, 8, 12, 8, 3).fill(0x39404e);
    if (mark === 'cloud') g.circle(24, 24, 5).fill(0xe8ecf2);
    if (mark === 'bolt') { g.moveTo(27, 17).lineTo(21, 25).lineTo(25, 25).lineTo(21, 33)
      .stroke({ width: 2.5, color: 0xfff3d6 }); }
    if (mark === 'drop') { g.circle(21, 26, 3).fill(0x9df2ec); g.circle(27, 22, 2.4).fill(0x9df2ec); }
    if (mark === 'flame') { g.moveTo(24, 18).lineTo(29, 26).lineTo(24, 32).lineTo(20, 25)
      .closePath().fill(0xffd23e); }
    T['loot_g_' + id] = gen(g);
  };
  lootGren('smoke', 0x8a94a3, 0xaab2c0, 'cloud');
  lootGren('flash', 0xffd23e, 0xfff3b0, 'bolt');
  lootGren('glue', 0x3adcd4, 0x9df2ec, 'drop');
  lootGren('fire', 0xff7a3c, 0xffb75e, 'flame');
  T.loot_smoke = T.loot_g_smoke; T.loot_flash = T.loot_g_flash;
  T.loot_glue = T.loot_g_glue; T.loot_fire = T.loot_g_fire;
  // Armes améliorées : étui doré avec éclair
  const lootGun = (id, tint) => {
    const g = new PIXI.Graphics();
    g.circle(24, 26, 21).fill({ color: tint, alpha: 0.24 });
    g.roundRect(10, 20, 28, 12, 5).fill(0x2a2f38);
    g.roundRect(10, 20, 28, 12, 5).stroke({ width: 2.5, color: tint });
    g.roundRect(4, 23, 8, 6, 2).fill(tint);
    g.moveTo(24, 8).lineTo(19, 18).lineTo(24, 18).lineTo(20, 27)
      .stroke({ width: 3, color: 0xfff3d6 });
    T['loot_w_' + id] = gen(g);
  };
  lootGun('rapid', 0xffd23e);
  lootGun('heavy', 0xff5252);
  lootGun('reach', 0x3adcd4);

  // ---- Overrides admin (teintes + pixel art) ----
  applyOverrides(T, overrides);
  T.colors = { ...OX_COLORS, ...(T.tints || {}) };
  return T;
}
