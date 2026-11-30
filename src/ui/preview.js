// src/ui/preview.js — Aperçu du personnage dans le MENU (dock « TOI + alliés »).
// Dessin 2D sur canvas (AUCUN contexte WebGL supplémentaire) : même corps,
// même motif de skin (presets ou dessins personnalisés) et même halo de
// capacité coloré qu'en jeu — via textures.js (SKIN_PATTERNS partagés).

import { skinPatternCanvas, customDrawingCanvas } from '../game/textures.js';

const STEEL = '#c9d2dc';       // corps de base (identique au blanc teinté en jeu)
const STEEL_EDGE = 'rgba(255,255,255,0.35)';

/** Dessine UN chapeau (cosmétique) sur la tête du perso — mêmes formes que les
 *  textures en jeu (voir textures.js, section CHAPEAUX). */
function drawHat(ctx, cx, cy, R, hatId) {
  ctx.save();
  ctx.lineWidth = Math.max(1.5, R * 0.09);
  ctx.strokeStyle = '#0e1116';
  switch (hatId) {
    case 'cap': {           // casquette acier + visière rouille
      ctx.fillStyle = '#5a6577';
      ctx.beginPath(); ctx.arc(cx, cy - R * 0.98, R * 0.5, Math.PI, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#ff7a1e';
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(cx + R * 0.1, cy - R * 1.08, R * 0.85, R * 0.3, R * 0.12)
        : ctx.rect(cx + R * 0.1, cy - R * 1.08, R * 0.85, R * 0.3);
      ctx.fill(); ctx.stroke();
      break;
    }
    case 'antenna': {       // dôme + tige + boule
      ctx.fillStyle = '#5a6577';
      ctx.beginPath(); ctx.arc(cx, cy - R * 0.94, R * 0.4, Math.PI, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = '#8a94a3';
      ctx.beginPath(); ctx.moveTo(cx, cy - R * 1.3); ctx.lineTo(cx, cy - R * 1.75); ctx.stroke();
      ctx.fillStyle = '#3adcd4';
      ctx.beginPath(); ctx.arc(cx, cy - R * 1.85, R * 0.18, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      break;
    }
    case 'bandana': {       // bande rouille
      ctx.fillStyle = '#ff5a3c';
      ctx.fillRect(cx - R * 0.78, cy - R * 1.18, R * 1.56, R * 0.34);
      ctx.strokeRect(cx - R * 0.78, cy - R * 1.18, R * 1.56, R * 0.34);
      ctx.fillStyle = '#ff7a1e';
      ctx.beginPath(); ctx.moveTo(cx - R * 0.78, cy - R * 1.05); ctx.lineTo(cx - R * 1.2, cy - R * 1.25);
      ctx.lineTo(cx - R * 0.95, cy - R * 0.92); ctx.closePath(); ctx.fill();
      break;
    }
    case 'helmet': {        // casque soudé + rivets
      ctx.fillStyle = '#515a6b';
      ctx.beginPath(); ctx.arc(cx, cy - R * 0.98, R * 0.58, Math.PI * 1.05, Math.PI * 1.95); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#ff9d2e';
      for (const [dx, dy] of [[-0.42, -1.12], [0, -1.42], [0.42, -1.12]]) {
        ctx.beginPath(); ctx.arc(cx + R * dx, cy + R * dy, R * 0.09, 0, Math.PI * 2); ctx.fill();
      }
      break;
    }
    case 'tophat': {        // haut de forme noir, bande rouille
      ctx.fillStyle = '#14161c';
      ctx.fillRect(cx - R * 0.62, cy - R * 1.95, R * 1.24, R * 0.18);
      ctx.fillRect(cx - R * 0.46, cy - R * 1.92, R * 0.92, R * 0.82);
      ctx.strokeRect(cx - R * 0.46, cy - R * 1.92, R * 0.92, R * 0.82);
      ctx.fillStyle = '#ff7a1e';
      ctx.fillRect(cx - R * 0.46, cy - R * 1.34, R * 0.92, R * 0.2);
      break;
    }
    case 'horns': {         // deux cornes os
      ctx.fillStyle = '#e8ecf2';
      for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(cx + s * R * 0.42, cy - R * 1.02);
        ctx.lineTo(cx + s * R * 0.82, cy - R * 1.72);
        ctx.lineTo(cx + s * R * 0.5, cy - R * 1.35);
        ctx.closePath(); ctx.fill(); ctx.stroke();
      }
      ctx.fillStyle = '#2a2f38';
      ctx.fillRect(cx - R * 0.5, cy - R * 1.06, R, R * 0.2);
      break;
    }
    case 'halo': {          // anneau doré flottant
      ctx.strokeStyle = '#ffd23e';
      ctx.lineWidth = Math.max(2.5, R * 0.16);
      ctx.beginPath(); ctx.ellipse(cx, cy - R * 1.62, R * 0.52, R * 0.16, 0, 0, Math.PI * 2); ctx.stroke();
      break;
    }
    case 'crown': {         // couronne dorée + gemmes
      ctx.fillStyle = '#ffd23e';
      ctx.beginPath();
      ctx.moveTo(cx - R * 0.56, cy - R * 0.92);
      ctx.lineTo(cx - R * 0.56, cy - R * 1.5);
      ctx.lineTo(cx - R * 0.24, cy - R * 1.2);
      ctx.lineTo(cx, cy - R * 1.68);
      ctx.lineTo(cx + R * 0.24, cy - R * 1.2);
      ctx.lineTo(cx + R * 0.56, cy - R * 1.5);
      ctx.lineTo(cx + R * 0.56, cy - R * 0.92);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#ff5a7a';
      ctx.beginPath(); ctx.arc(cx, cy - R * 1.0, R * 0.09, 0, Math.PI * 2); ctx.fill();
      break;
    }
  }
  ctx.restore();
}

/** Dessine UN personnage au centre du canvas donné.
 *  skin : descripteur autonome du serveur ({k:'none'}|{k:'preset',p}|{k:'custom',d}).
 *  hat  : descripteur du chapeau ({k:'none'}|{k:'preset',id}). */
export function drawCharacter(canvas, { skin = { k: 'none' }, capColor = '#3adcd4', hat = { k: 'none' } } = {}) {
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

  // CHAPEAU (cosmétique) — posé sur le dessus du corps, avant le halo
  if (hat && hat.k === 'preset' && hat.id) drawHat(ctx, cx, cy, R, hat.id);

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

/** Convertit un id de chapeau équipé ('crown' | 'none') + le catalogue boutique
 *  en descripteur autonome (miroir de describeCosmetic côté serveur). */
export function hatDescriptor(equipped, catalog = null) {
  if (!equipped || equipped === 'none' || equipped === 'default') return { k: 'none' };
  const preset = catalog && Array.isArray(catalog.hats)
    ? catalog.hats.find(h => h.id === equipped) : null;
  return preset ? { k: 'preset', id: preset.id } : { k: 'none' };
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
