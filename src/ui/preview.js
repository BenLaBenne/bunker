// src/ui/preview.js — Aperçu du personnage dans le MENU (dock « TOI + alliés »).
// Dessin 2D sur canvas (AUCUN contexte WebGL supplémentaire) : même corps,
// même motif de skin (presets ou dessins personnalisés) et même halo de
// capacité coloré qu'en jeu — via textures.js (SKIN_PATTERNS partagés).

import { skinPatternCanvas, customDrawingCanvas } from '../game/textures.js';

const STEEL = '#c9d2dc';       // corps de base (identique au blanc teinté en jeu)
const STEEL_EDGE = 'rgba(255,255,255,0.35)';

/** Dessine UN personnage au centre du canvas donné.
 *  skin : descripteur autonome du serveur ({k:'none'}|{k:'preset',p}|{k:'custom',d}). */
export function drawCharacter(canvas, { skin = { k: 'none' }, capColor = '#3adcd4' } = {}) {
  const S = canvas.width || 96;
  canvas.height = S;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, S, S);
  const cx = S / 2, cy = S / 2 + S * 0.06;
  const R = S * 0.34;

  // Ombre au sol
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath();
  ctx.ellipse(cx, cy + R * 0.95, R * 0.8, R * 0.28, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Corps (cercle acier + liseré + reflet) — comme T.body en jeu
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.clip();
  ctx.fillStyle = STEEL; ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
  // Motif de skin
  let pat = null;
  if (skin && skin.k === 'preset' && skin.p) pat = skinPatternCanvas(skin.p);
  else if (skin && skin.k === 'custom' && skin.d) pat = customDrawingCanvas(skin.d, 96);
  if (pat) ctx.drawImage(pat, cx - R, cy - R, R * 2, R * 2);
  else {
    // teinte douce par défaut pour ne pas rester tout blanc
    ctx.fillStyle = 'rgba(90,110,130,0.18)';
    ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
  }
  ctx.restore();
  ctx.save();
  ctx.lineWidth = Math.max(2, S * 0.035);
  ctx.strokeStyle = STEEL_EDGE;
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  ctx.beginPath(); ctx.arc(cx - R * 0.4, cy - R * 0.42, R * 0.2, 0, Math.PI * 2); ctx.fill();
  ctx.restore();

  // « Visière » (direction) — comme T.nose
  ctx.save();
  ctx.fillStyle = '#0e1116';
  ctx.beginPath();
  ctx.moveTo(cx + R * 0.55, cy - R * 0.32);
  ctx.lineTo(cx + R * 1.18, cy);
  ctx.lineTo(cx + R * 0.55, cy + R * 0.32);
  ctx.closePath(); ctx.fill();
  ctx.restore();

  // HALO de capacité (cercle au-dessus de la tête, couleur de la capacité)
  const col = typeof capColor === 'number' ? '#' + capColor.toString(16).padStart(6, '0') : String(capColor || '#3adcd4');
  ctx.save();
  ctx.lineWidth = Math.max(3, S * 0.05);
  ctx.strokeStyle = col;
  ctx.globalAlpha = 0.95;
  ctx.beginPath(); ctx.arc(cx, cy - R * 1.18, R * 0.42, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = col;
  ctx.globalAlpha = 0.85;
  ctx.beginPath(); ctx.arc(cx, cy - R * 1.18, R * 0.22, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  return canvas;
}

/** Crée un canvas d'aperçu prêt à insérer dans le DOM. */
export function characterCanvas(size = 96) {
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  c.className = 'char-canvas';
  return c;
}

/** Convertit un id de skin équipé ('rouille' | 'c:12' | 'default') + la liste de
 *  dessins de la boutique en descripteur autonome (miroir de describeCosmetic). */
export function skinDescriptor(equipped, drawings = [], catalog = null) {
  if (!equipped || equipped === 'default' || equipped === 'none') return { k: 'none' };
  const custom = String(equipped).startsWith('c:')
    ? (drawings || []).find(d => 'c:' + d.id === String(equipped))
    : null;
  if (custom && custom.data && Array.isArray(custom.data.px)) {
    return { k: 'custom', d: custom.data };
  }
  const preset = catalog && Array.isArray(catalog.skins)
    ? catalog.skins.find(s => s.id === equipped)
    : null;
  if (preset) return { k: 'preset', id: preset.id, p: preset.pattern || null };
  return { k: 'none' };
}
