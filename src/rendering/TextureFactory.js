// src/rendering/TextureFactory.js — Textures procédurales FORMAT 2 · v3.
// DIRECTION ARTISTIQUE « BUNKER A-7 · RUDE METAL » :
//  - acier bleu-nuit très sombre (panne générale), ambre urgence (#ffb347),
//    vert phosphore radar (#7fff6a), rouge sirène (#ff4444) ;
//  - sols: métal/béton/caillebotis/danger avec usure et taches cuites ;
//  - personnages HARICOT v3 (visière lumineuse, harnais, jambes animées) ;
//  - FX: tracers étirés, flash étoile, halos lumineux, décals sang/scorch,
//    poussière en suspension, vignette de vision renforcée.
// Aucun asset externe : rendu déterministe sur canvas → PIXI.Texture.

export const TILE = 56;       // tuile carrée
export const TILE_W = TILE;
export const TILE_H = TILE;
export const WALL_H = 18;     // extrusion visuelle des murs-lignes (px)
export const CHAR_W = 32;
export const CHAR_H = 32;
export const SHEET_COLS = 4;  // down, left, right, up
export const SHEET_ROWS = 2;  // idle, marche

// RNG déterministe
function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = Math.imul(t ^ (t >>> 7), 61 | t) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  return { c, ctx };
}

function px(ctx, x, y, w, h, color) {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.max(0, Math.min(255, ((n >> 16) & 255) + amt));
  const g = Math.max(0, Math.min(255, ((n >> 8) & 255) + amt));
  const b = Math.max(0, Math.min(255, (n & 255) + amt));
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

function makeTexture(c) {
  const tex = PIXI.Texture.from(c);
  if (tex.source) tex.source.scaleMode = 'nearest';
  return tex;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/* ---------------- Sols bunker (v3 : plus sombres, usure cuite) ---------------- */

function floorSquare(base, painter, seed = 1) {
  const T = TILE;
  const { c, ctx } = canvas(T, T);
  const rnd = mulberry32(seed * 131 + T);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, T, T);
  const grad = ctx.createLinearGradient(0, 0, T, T);
  grad.addColorStop(0, shade(base, 8));
  grad.addColorStop(0.55, base);
  grad.addColorStop(1, shade(base, -12));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, T, T);
  painter?.(ctx, rnd, T);
  // joints sombres (grille lisible en vue large)
  ctx.strokeStyle = 'rgba(0,0,0,0.30)';
  ctx.lineWidth = 2;
  ctx.strokeRect(0.5, 0.5, T - 1, T - 1);
  return makeTexture(c);
}

const FLOOR_PAINTERS = {
  'm': (ctx, rnd, T) => { // plaques de métal : rivets + rayures d'usage
    ctx.strokeStyle = 'rgba(0,0,0,0.38)';
    ctx.lineWidth = 2;
    ctx.strokeRect(4.5, 4.5, T - 9, T - 9);
    ctx.strokeStyle = 'rgba(160,185,200,0.10)';
    ctx.lineWidth = 1;
    ctx.strokeRect(7.5, 7.5, T - 15, T - 15);
    for (const [x, y] of [[10, 10], [T - 14, 10], [10, T - 14], [T - 14, T - 14]]) {
      ctx.fillStyle = '#10161a';
      ctx.beginPath(); ctx.arc(x, y, 2.2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(200,220,230,0.30)';
      ctx.fillRect(x - 1.2, y - 1.2, 1.6, 1.6);
    }
    ctx.strokeStyle = 'rgba(0,0,0,0.22)';
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.moveTo(10 + rnd() * (T - 24), 10 + rnd() * (T - 24));
      ctx.lineTo(16 + rnd() * (T - 30), 16 + rnd() * (T - 30));
      ctx.stroke();
    }
  },
  'c': (ctx, rnd, T) => { // béton : taches, fissures
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.030)' : 'rgba(0,0,0,0.09)';
      ctx.beginPath();
      ctx.ellipse(rnd() * T, rnd() * T, 8 + rnd() * 12, 6 + rnd() * 8, rnd() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(0,0,0,0.20)';
    ctx.lineWidth = 1.4;
    for (let i = 0; i < 2; i++) {
      let x = 8 + rnd() * (T - 16), y = 8 + rnd() * (T - 16);
      ctx.beginPath(); ctx.moveTo(x, y);
      for (let s = 0; s < 3; s++) { x += (rnd() - 0.5) * 14; y += (rnd() - 0.5) * 14; ctx.lineTo(x, y); }
      ctx.stroke();
    }
  },
  'g': (ctx, rnd, T) => { // caillebotis : grille métallique ajourée
    px(ctx, 0, 0, T, T, '#131c21');
    ctx.strokeStyle = '#2e3c44';
    ctx.lineWidth = 3;
    for (let i = 8; i < T; i += 13) {
      ctx.beginPath(); ctx.moveTo(i, 3); ctx.lineTo(i, T - 3); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(3, i); ctx.lineTo(T - 3, i); ctx.stroke();
    }
    ctx.fillStyle = 'rgba(0,0,0,0.40)';
    ctx.fillRect(0, 0, T, 2); ctx.fillRect(0, 0, 2, T);
    ctx.strokeStyle = 'rgba(180,205,220,0.14)';
    ctx.lineWidth = 1;
    ctx.strokeRect(2, 2, T - 4, T - 4);
  },
  'x': (ctx, rnd, T) => { // zone dangereuse : rayures ambre/noir usées
    px(ctx, 0, 0, T, T, '#221e17');
    ctx.save();
    ctx.translate(-T / 2, 0);
    ctx.rotate(Math.PI / 4);
    for (let i = 0; i < 14; i++) {
      ctx.fillStyle = i % 2 ? '#b98e2e' : '#1a1712';
      ctx.fillRect(i * 14, -20, 7, T * 2);
    }
    ctx.restore();
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    for (let i = 0; i < 10; i++) ctx.fillRect((rnd() * T) | 0, (rnd() * T) | 0, 4, 2);
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.lineWidth = 3;
    ctx.strokeRect(1.5, 1.5, T - 3, T - 3);
  }
};

/* ---------------- Blocs de mur (cellules pleines) ---------------- */

function wallBlockTexture(variant) {
  const T = TILE;
  const { c, ctx } = canvas(T, T);
  const rnd = mulberry32(50 + variant);
  const base = variant === 1 ? '#232e35' : variant === 2 ? '#28343c' : '#1f2930';
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, T, T);
  const grad = ctx.createLinearGradient(0, 0, 0, T);
  grad.addColorStop(0, shade(base, 14));
  grad.addColorStop(0.45, base);
  grad.addColorStop(1, shade(base, -20));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, T, T);
  // panneaux
  ctx.strokeStyle = 'rgba(0,0,0,0.55)';
  ctx.lineWidth = 2;
  ctx.strokeRect(2, 2, T - 4, T - 4);
  ctx.beginPath(); ctx.moveTo(T / 2, 2); ctx.lineTo(T / 2, T - 2); ctx.stroke();
  // rivets
  for (const [x, y] of [[8, 8], [T - 12, 8], [8, T - 12], [T - 12, T - 12], [T / 2 - 2, T / 2]]) {
    ctx.fillStyle = '#0b1014';
    ctx.beginPath(); ctx.arc(x, y, 2.4, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(190,210,220,0.28)';
    ctx.fillRect(x - 1.2, y - 1.6, 1.6, 1.6);
  }
  // bande hazard ambre (variante 2) — signature visuelle du bunker
  if (variant === 2) {
    ctx.fillStyle = 'rgba(255,179,71,0.55)';
    ctx.fillRect(4, T - 13, T - 8, 5);
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    for (let i = 0; i < 6; i++) ctx.fillRect(6 + i * 8, T - 13, 4, 5);
  }
  // tuyau horizontal (variante 1)
  if (variant === 1) {
    ctx.fillStyle = '#2c3a42';
    ctx.fillRect(4, 10, T - 8, 5);
    ctx.fillStyle = 'rgba(255,255,255,0.10)';
    ctx.fillRect(4, 10, T - 8, 1.5);
    ctx.fillStyle = '#141c21';
    ctx.fillRect(10, 9, 4, 7); ctx.fillRect(T - 16, 9, 4, 7);
  }
  return makeTexture(c);
}

/* ---------------- Machines (stations de réparation) ---------------- */

function machineTexture(type) {
  const T = TILE;
  const { c, ctx } = canvas(T, T);
  const rnd = mulberry32(41);
  const metal = '#313d45', metal2 = '#3a4a54';

  const cabinet = (pad, color) => {
    roundRect(ctx, pad, pad, T - pad * 2, T - pad * 2, 8);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = '#0e1417';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    for (const [x, y] of [[pad + 6, pad + 6], [T - pad - 6, pad + 6], [pad + 6, T - pad - 6], [T - pad - 6, T - pad - 6]]) {
      ctx.fillStyle = '#54646e';
      ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
    }
  };
  const glow = (cx, cy, r, color) => {
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
  };

  switch (type) {
    case 'reactor': {
      cabinet(3, metal);
      glow(T / 2, T / 2, 15, '#0f2a18');
      glow(T / 2, T / 2, 10, '#48c95e');
      glow(T / 2 - 3, T / 2 - 3, 3, '#c9ffcf');
      ctx.strokeStyle = '#52626c';
      ctx.lineWidth = 3;
      for (const [x, y] of [[12, 12], [T - 12, 12], [12, T - 12], [T - 12, T - 12]]) {
        ctx.beginPath(); ctx.arc(x, y, 5.5, 0, Math.PI * 2); ctx.stroke();
      }
      break;
    }
    case 'cooling': {
      cabinet(3, metal2);
      glow(T / 2, T / 2, 16, '#12222b');
      ctx.strokeStyle = '#5db8dc';
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      for (let i = 0; i < 3; i++) {
        const a = i * Math.PI * 2 / 3;
        ctx.beginPath();
        ctx.moveTo(T / 2, T / 2);
        ctx.lineTo(T / 2 + Math.cos(a) * 12, T / 2 + Math.sin(a) * 12);
        ctx.stroke();
      }
      glow(T / 2, T / 2, 3.5, '#bfe9ff');
      break;
    }
    case 'security': {
      cabinet(3, metal2);
      px(ctx, 9, 12, 17, 13, '#0c110d');
      px(ctx, T - 26, 12, 17, 13, '#0c110d');
      px(ctx, 11, 14, 13, 9, '#e8b04a');
      px(ctx, T - 24, 14, 13, 9, '#e8b04a');
      px(ctx, 12, 15, 5, 3, '#ffe9b0');
      px(ctx, T - 23, 15, 5, 3, '#ffe9b0');
      px(ctx, 9, 32, T - 18, 10, '#12181a');
      px(ctx, 12, 35, T - 26, 2, 'rgba(232,176,74,0.7)');
      px(ctx, 12, 38, T - 34, 2, 'rgba(232,176,74,0.4)');
      break;
    }
    case 'generator': {
      cabinet(3, '#3d4536');
      for (let i = 0; i < 3; i++) {
        ctx.strokeStyle = i === 1 ? '#8a9455' : '#67703f';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(T / 2, T / 2, 5 + i * 5, 0, Math.PI * 2);
        ctx.stroke();
      }
      glow(T / 2, T / 2, 6, '#ffd97a');
      glow(T / 2, T / 2, 2.5, '#fff3b0');
      break;
    }
    case 'fuse': {
      cabinet(7, '#4e3d35');
      ctx.fillStyle = '#170f13';
      ctx.fillRect(12, 12, T - 24, T - 24);
      for (let i = 0; i < 3; i++) {
        ctx.fillStyle = ['#ff5d5d', '#ffd97a', '#7fff6a'][i];
        ctx.fillRect(16, 15 + i * 10, 8, 5);
        ctx.strokeStyle = '#2a2126';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(16, 15 + i * 10, 8, 5);
        ctx.strokeStyle = '#6a5a5e';
        ctx.beginPath(); ctx.moveTo(28, 17.5 + i * 10); ctx.lineTo(T - 16, 17.5 + i * 10); ctx.stroke();
      }
      glow(T - 14, 14, 3, '#ff7d5a');
      break;
    }
    case 'filter': {
      cabinet(3, metal);
      ctx.fillStyle = '#10160f';
      for (let i = 0; i < 4; i++) px(ctx, 12, 10 + i * 9, T - 24, 5, '#10160f');
      glow(T / 2, T - 14, 7, '#2f5a38');
      glow(T / 2, T - 14, 4, '#7fff6a');
      break;
    }
    case 'ventilation': {
      cabinet(3, metal);
      glow(T / 2, T / 2, 17, '#0e1414');
      ctx.strokeStyle = '#4f93ba';
      ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      for (let i = 0; i < 4; i++) {
        const a = i * Math.PI / 2 + 0.6;
        ctx.beginPath();
        ctx.moveTo(T / 2, T / 2);
        ctx.lineTo(T / 2 + Math.cos(a) * 13, T / 2 + Math.sin(a) * 13);
        ctx.stroke();
      }
      glow(T / 2, T / 2, 4, '#7fc6e8');
      break;
    }
    case 'pump': {
      cabinet(3, '#35414c');
      glow(T / 2, T / 2, 13, '#16232e');
      ctx.strokeStyle = '#7f95a8';
      ctx.lineWidth = 6;
      ctx.beginPath(); ctx.arc(T / 2, T / 2, 9, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = '#4a5a66';
      ctx.lineWidth = 5;
      ctx.beginPath(); ctx.moveTo(4, T / 2); ctx.lineTo(T - 4, T / 2); ctx.stroke();
      glow(T / 2, T / 2, 4, '#8fd6ff');
      break;
    }
    case 'antenna': {
      cabinet(6, '#313d45');
      ctx.strokeStyle = 'rgba(127,255,106,0.55)';
      ctx.lineWidth = 2;
      for (const r of [11, 16]) {
        ctx.beginPath(); ctx.arc(T / 2, T / 2, r, 0, Math.PI * 2); ctx.stroke();
      }
      glow(T / 2, T / 2, 8, '#7fff6a');
      glow(T / 2, T / 2, 4, '#e2ffe0');
      break;
    }
    default: {
      cabinet(3, metal);
      glow(T / 2, T / 2, 10, '#48c95e');
    }
  }
  return makeTexture(c);
}

/* ---------------- Personnages "haricot" v3 (feuilles 128x32x2) ----------------
 * Frame 32x32 : corps capsule + visière lumineuse + harnais + sac + jambes.
 * 4 directions : 0=bas, 1=gauche, 2=droite, 3=haut.
 */

function charSheet(palette, seed = 1) {
  const { c, ctx } = canvas(CHAR_W * SHEET_COLS, CHAR_H * SHEET_ROWS);
  const body = palette.body || '#4a5a50';
  const dark = shade(body, -36);
  const light = shade(body, 22);
  const outline = shade(body, -58);
  const visor = palette.visor || '#9fefff';
  const visorDark = shade(visor.startsWith('#') ? visor : '#9fefff', -60);
  const strap = 'rgba(0,0,0,0.35)';

  function bean(cx, cy, dir, walk) {
    const bob = walk ? 1 : 0;
    const fOff = walk ? (seed % 2 ? 1.6 : -1.6) : 0;
    // --- jambes (2 petits pieds, animés)
    ctx.fillStyle = dark;
    const legW = 4.6, legH = 5;
    if (dir === 1) {
      roundRect(ctx, cx - 5.5, cy + 6 + fOff * 0.6, legW, legH, 2); ctx.fill();
      roundRect(ctx, cx + 0.5, cy + 6 - fOff * 0.6, legW, legH, 2); ctx.fill();
    } else if (dir === 2) {
      roundRect(ctx, cx - 5, cy + 6 - fOff * 0.6, legW, legH, 2); ctx.fill();
      roundRect(ctx, cx + 1, cy + 6 + fOff * 0.6, legW, legH, 2); ctx.fill();
    } else {
      roundRect(ctx, cx - 6, cy + 6 + (dir === 0 ? fOff : 0), legW, legH, 2); ctx.fill();
      roundRect(ctx, cx + 1.4, cy + 6 - (dir === 0 ? fOff : 0), legW, legH, 2); ctx.fill();
    }
    // --- sac à dos (derrière)
    const bpY = cy - 9 + bob * 0.4;
    ctx.fillStyle = shade(body, -18);
    if (dir === 3) { roundRect(ctx, cx - 5.5, bpY + 2, 11, 12, 4); ctx.fill(); }
    else if (dir === 1) { roundRect(ctx, cx + 3, bpY + 2, 8, 13, 3.5); ctx.fill(); }
    else if (dir === 2) { roundRect(ctx, cx - 11, bpY + 2, 8, 13, 3.5); ctx.fill(); }
    else { roundRect(ctx, cx - 10, bpY + 3, 4, 11, 2); ctx.fill(); roundRect(ctx, cx + 6, bpY + 3, 4, 11, 2); ctx.fill(); }
    // --- corps capsule
    const bodyTop = cy - 10 + bob * 0.4;
    roundRect(ctx, cx - 8, bodyTop, 16, 19, 7.5);
    ctx.fillStyle = body;
    ctx.fill();
    ctx.strokeStyle = outline;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    // harnais (sangle) — signature « équipage »
    ctx.save();
    roundRect(ctx, cx - 8, bodyTop, 16, 19, 7.5); ctx.clip();
    ctx.strokeStyle = strap; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(cx - 8, bodyTop + 12); ctx.lineTo(cx + 8, bodyTop + 14); ctx.stroke();
    // reflet latéral
    ctx.fillStyle = 'rgba(255,255,255,0.15)';
    roundRect(ctx, cx - 6.5, bodyTop + 1.5, 5, 16, 3); ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.16)';
    roundRect(ctx, cx + 3, bodyTop + 1.5, 4, 16, 3); ctx.fill();
    ctx.restore();
    // éclat du harnais
    ctx.fillStyle = 'rgba(255,179,71,0.5)';
    ctx.fillRect(cx - 2, bodyTop + 12, 4, 3);
    // --- visière lumineuse
    if (dir === 0) {
      roundRect(ctx, cx - 6, bodyTop + 2.5, 12, 7, 3.4);
      ctx.fillStyle = visor; ctx.fill();
      ctx.strokeStyle = outline; ctx.lineWidth = 1.2; ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      roundRect(ctx, cx - 3.6, bodyTop + 4, 3.4, 2.2, 1.1); ctx.fill();
    } else if (dir === 1) {
      roundRect(ctx, cx - 7.5, bodyTop + 2.5, 6.5, 7, 3);
      ctx.fillStyle = visor; ctx.fill();
      ctx.strokeStyle = outline; ctx.lineWidth = 1.2; ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      roundRect(ctx, cx - 6.2, bodyTop + 4, 2.4, 2, 1); ctx.fill();
    } else if (dir === 2) {
      roundRect(ctx, cx + 1, bodyTop + 2.5, 6.5, 7, 3);
      ctx.fillStyle = visor; ctx.fill();
      ctx.strokeStyle = outline; ctx.lineWidth = 1.2; ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      roundRect(ctx, cx + 3.4, bodyTop + 4, 2.4, 2, 1); ctx.fill();
    } else {
      roundRect(ctx, cx - 5, bodyTop + 2.5, 10, 6, 3);
      ctx.fillStyle = visorDark; ctx.fill();
      ctx.strokeStyle = outline; ctx.lineWidth = 1.2; ctx.stroke();
    }
  }

  for (let dir = 0; dir < SHEET_COLS; dir++) {
    bean(dir * CHAR_W + CHAR_W / 2, CHAR_H / 2 - 1, dir, false);
    bean(dir * CHAR_W + CHAR_W / 2, CHAR_H / 2 - 1, dir, true);
  }
  return makeTexture(c);
}

/** Feuille de skin personnalisé : pixels épars { "x,y": "#hex" } sur 128x64. */
function skinSheet(skinData) {
  const { c, ctx } = canvas(CHAR_W * SHEET_COLS, CHAR_H * SHEET_ROWS);
  const pixels = skinData?.pixels || {};
  for (const [key, color] of Object.entries(pixels)) {
    const [x, y] = key.split(',').map(Number);
    px(ctx, x, y, 1, 1, color);
  }
  return makeTexture(c);
}

/* ---------------- FX : halos, tracers, flashs, décals, poussière ---------------- */

function lightTexture(rgb, strength) {
  const S = 256;
  const { c, ctx } = canvas(S, S);
  const g = ctx.createRadialGradient(S / 2, S / 2, 8, S / 2, S / 2, S / 2);
  g.addColorStop(0, `rgba(${rgb},${strength})`);
  g.addColorStop(0.45, `rgba(${rgb},${strength * 0.35})`);
  g.addColorStop(1, `rgba(${rgb},0)`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  return makeTexture(c);
}

/** Vignette de vision (style Among Us) : centre transparent → bords sombres bleu-nuit. */
function vignetteTexture() {
  const S = 256;
  const { c, ctx } = canvas(S, S);
  const g = ctx.createRadialGradient(S / 2, S / 2, S * 0.16, S / 2, S / 2, S * 0.5);
  g.addColorStop(0, 'rgba(3,5,8,0)');
  g.addColorStop(0.55, 'rgba(3,5,8,0.08)');
  g.addColorStop(0.80, 'rgba(3,5,8,0.62)');
  g.addColorStop(0.93, 'rgba(3,5,8,0.92)');
  g.addColorStop(1, 'rgba(3,5,8,0.98)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  return makeTexture(c);
}

function glowTexture(color) {
  const S = 64;
  const { c, ctx } = canvas(S, S);
  const g = ctx.createRadialGradient(S / 2, S / 2, 2, S / 2, S / 2, S / 2);
  g.addColorStop(0, color);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  return makeTexture(c);
}

/** Liseré sous le personnage (soi-même uniquement). */
function ringTexture(color) {
  const S = 64;
  const { c, ctx } = canvas(S, S);
  ctx.strokeStyle = color;
  ctx.lineWidth = 4;
  ctx.beginPath(); ctx.arc(S / 2, S / 2, 24, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.3)';
  ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.arc(S / 2, S / 2, 26.5, 0, Math.PI * 2); ctx.stroke();
  return makeTexture(c);
}

function shadowTexture() {
  const W = 64, H = 40;
  const { c, ctx } = canvas(W, H);
  const g = ctx.createRadialGradient(W / 2, H / 2, 4, W / 2, H / 2, W / 2);
  g.addColorStop(0, 'rgba(0,0,0,0.45)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.scale(1, H / W);
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(0, 0, W / 2, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  return makeTexture(c);
}

function projectileTexture(color) {
  const { c, ctx } = canvas(14, 14);
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.arc(7, 7, 4.5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.beginPath(); ctx.arc(6, 6, 2, 0, Math.PI * 2); ctx.fill();
  return makeTexture(c);
}

/** Tracer : trait horizontal étiré, tête brillante → queue fade (rotaté selon la vélocité). */
function tracerTexture() {
  const W = 48, H = 8;
  const { c, ctx } = canvas(W, H);
  const g = ctx.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0, 'rgba(255,179,71,0)');
  g.addColorStop(0.55, 'rgba(255,179,71,0.5)');
  g.addColorStop(0.9, 'rgba(255,224,160,0.9)');
  g.addColorStop(1, 'rgba(255,244,214,1)');
  ctx.fillStyle = g;
  ctx.fillRect(0, H / 2 - 1.5, W, 3);
  ctx.fillStyle = 'rgba(255,244,214,0.5)';
  ctx.fillRect(0, H / 2 - 3, W * 0.8, 1);
  ctx.fillRect(0, H / 2 + 2, W * 0.8, 1);
  return makeTexture(c);
}

/** Flash de tir : étoile 4 branches ambre. */
function muzzleTexture() {
  const S = 64;
  const { c, ctx } = canvas(S, S);
  ctx.translate(S / 2, S / 2);
  const g = ctx.createRadialGradient(0, 0, 1, 0, 0, S / 2);
  g.addColorStop(0, 'rgba(255,244,214,1)');
  g.addColorStop(0.25, 'rgba(255,179,71,0.8)');
  g.addColorStop(1, 'rgba(255,120,40,0)');
  ctx.fillStyle = g;
  for (let i = 0; i < 4; i++) {
    ctx.rotate(Math.PI / 2);
    ctx.beginPath();
    ctx.moveTo(0, -3);
    ctx.quadraticCurveTo(S * 0.34, 0, 0, 3);
    ctx.fill();
  }
  ctx.beginPath(); ctx.arc(0, 0, 5, 0, Math.PI * 2); ctx.fill();
  return makeTexture(c);
}

/** Poussière en suspension : point doux quasi blanc. */
function dustTexture() {
  const { c, ctx } = canvas(10, 10);
  const g = ctx.createRadialGradient(5, 5, 0.5, 5, 5, 5);
  g.addColorStop(0, 'rgba(210,225,235,0.5)');
  g.addColorStop(1, 'rgba(210,225,235,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 10, 10);
  return makeTexture(c);
}

/** Décals : éclaboussure de sang (3 variantes) et brûlure de tir. */
function decalBloodTexture(variant) {
  const S = 48;
  const { c, ctx } = canvas(S, S);
  const rnd = mulberry32(900 + variant * 31);
  ctx.translate(S / 2, S / 2);
  const main = variant === 0 ? 'rgba(96,16,20,0.85)' : variant === 1 ? 'rgba(120,22,22,0.8)' : 'rgba(72,12,16,0.85)';
  for (let i = 0; i < 9; i++) {
    const a = rnd() * Math.PI * 2, d = rnd() * 14;
    const r = 2 + rnd() * (i === 0 ? 9 : 4.5);
    ctx.fillStyle = i === 0 ? main : `rgba(${96 + rnd() * 40 | 0},14,16,${0.35 + rnd() * 0.4})`;
    ctx.beginPath();
    ctx.arc(Math.cos(a) * d, Math.sin(a) * d, r, 0, Math.PI * 2);
    ctx.fill();
  }
  return makeTexture(c);
}

function decalScorchTexture() {
  const S = 48;
  const { c, ctx } = canvas(S, S);
  const g = ctx.createRadialGradient(S / 2, S / 2, 1, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(10,10,10,0.85)');
  g.addColorStop(0.4, 'rgba(24,20,16,0.5)');
  g.addColorStop(0.75, 'rgba(60,44,24,0.22)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  return makeTexture(c);
}

/** Chevron directionnel rouge : indique d'où viennent les dégâts (pointe vers le HAUT). */
function chevronTexture() {
  const S = 36;
  const { c, ctx } = canvas(S, S);
  ctx.translate(S / 2, S / 2);
  ctx.fillStyle = 'rgba(255,70,60,0.95)';
  ctx.beginPath();
  ctx.moveTo(0, -13); ctx.lineTo(9, 4); ctx.lineTo(0, 0); ctx.lineTo(-9, 4);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.6)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  return makeTexture(c);
}

/* ---------------- Fabrique ---------------- */

export class TextureFactory {
  constructor(fighters, skinsById = {}) {
    const FLOOR_BASE = {
      'm': '#303a41', // métal bleu-nuit
      'c': '#393731', // béton chaud
      'g': '#263137', // caillebotis
      'x': '#332d24'  // danger
    };
    this.floors = {};
    let fseed = 1;
    for (const [ch, color] of Object.entries(FLOOR_BASE)) {
      this.floors[ch] = floorSquare(color, FLOOR_PAINTERS[ch], fseed++);
    }
    this.wallBlocks = [wallBlockTexture(1), wallBlockTexture(2), wallBlockTexture(3)];
    // stations : types v2 + alias legacy
    const stationTypes = ['reactor', 'cooling', 'security', 'generator', 'fuse', 'ventilation', 'filter', 'pump', 'antenna'];
    const legacyAlias = { containment: 'security', lights: 'generator', beacon: 'antenna' };
    this.tasks = {};
    for (const type of stationTypes) this.tasks[type] = machineTexture(type);
    for (const [from, to] of Object.entries(legacyAlias)) this.tasks[from] = this.tasks[to];
    this.light = lightTexture('255,215,150', 0.13);
    this.vignette = vignetteTexture();
    this.ringGreen = ringTexture('rgba(110,240,120,0.9)');
    this.shadow = shadowTexture();
    this.glowGreen = glowTexture('rgba(127,255,106,0.5)');
    this.glowAmber = glowTexture('rgba(255,179,71,0.5)');
    this.glowRed = glowTexture('rgba(255,93,93,0.5)');
    this.glowCyan = glowTexture('rgba(127,198,232,0.5)');
    this.glowWhite = glowTexture('rgba(230,240,245,0.6)');
    // halos d'éclairage dynamique (couche additive)
    this.lightWarm = lightTexture('255,190,110', 0.22);
    this.lightGreen = lightTexture('140,255,150', 0.24);
    this.lightRed = lightTexture('255,90,80', 0.20);
    this.lightCyan = lightTexture('120,220,255', 0.16);
    // projectiles & tracers
    this.projectileGreen = projectileTexture('#aaff9d');
    this.projectileAmber = projectileTexture('#ffd97a');
    this.projectileCyan = projectileTexture('#8fd6ff');
    this.projectileRed = projectileTexture('#ff8d7a');
    this.tracer = tracerTexture();
    this.muzzle = muzzleTexture();
    this.dust = dustTexture();
    this.decalsBlood = [decalBloodTexture(0), decalBloodTexture(1), decalBloodTexture(2)];
    this.decalScorch = decalScorchTexture();
    this.chevron = chevronTexture();
    // pv max par fighter (affichage "87/130" des autres joueurs)
    this.fighterHp = {};
    for (const f of fighters || []) this.fighterHp[f.id] = f.hp || 100;
    // feuilles de personnages — palettes identité
    this.charSheets = {};
    this.charCanvases = {};
    const palettes = {
      rust: { body: '#c65b3a', visor: '#ffd9a0' },    // orange rouille · visière ambre
      brick: { body: '#8c4a3c', visor: '#ffd9c0' },   // brun béton
      volt: { body: '#3e6a9c', visor: '#bfe9ff' },    // bleu acier
      mole: { body: '#d8a028', visor: '#fff3b0' },    // jaune chantier
      wraith: { body: '#5b4a78', visor: '#e2d5ff' }   // violet ombre
    };
    for (const f of fighters || []) {
      const built = charSheet(palettes[f.id] || palettes.rust, f.id.length + 3);
      this.charSheets[f.id] = built;
      this.charCanvases[f.id] = built.source?.resource || built.source;
    }
    this.skinSheets = {};
    for (const [id, data] of Object.entries(skinsById)) {
      if (data?.pixels && Object.keys(data.pixels).length) this.skinSheets[id] = skinSheet(data);
    }
  }

  sheetFor(fighterId, skinId) {
    if (skinId && this.skinSheets[skinId]) return this.skinSheets[skinId];
    return this.charSheets[fighterId] || this.charSheets.rust;
  }

  frame(sheet, dir, row) {
    sheet.__frames = sheet.__frames || {};
    const key = `${dir}_${row}`;
    if (!sheet.__frames[key]) {
      sheet.__frames[key] = new PIXI.Texture({
        source: sheet.source,
        frame: new PIXI.Rectangle(dir * CHAR_W, row * CHAR_H, CHAR_W, CHAR_H)
      });
    }
    return sheet.__frames[key];
  }
}
