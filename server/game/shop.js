// server/game/shop.js — Catalogue de la BOUTIQUE : skins (apparence du perso),
// emotes (bulles de taunt en match) et tags (spray au sol). Les prix sont en
// pièces gagnées en match. Chaque joueur peut en plus DESSINER ses propres
// skins et tags (éditeur pixel, table `drawings` en BDD).
// Les définitions graphiques des presets vivent côté client (textures.js) :
// le serveur ne valide que les identifiants et les prix.

export const SKINS = [
  { id: 'default', name: 'Standard',    price: 0,   pattern: null },
  { id: 'camo',    name: 'Camo Jungle', price: 300, pattern: 'camo' },
  { id: 'hazard',  name: 'Hazard',      price: 350, pattern: 'stripes' },
  { id: 'cyber',   name: 'Cyber',       price: 400, pattern: 'circuit' },
  { id: 'arctique', name: 'Arctique',   price: 450, pattern: 'arctic' },
  { id: 'magma',   name: 'Magma',       price: 500, pattern: 'magma' },
  { id: 'gold',    name: 'Doré',        price: 800, pattern: 'gold' },
  { id: 'void',    name: 'Néant',       price: 900, pattern: 'void' }
];

export const EMOTES = [
  { id: 'thumb',  name: 'Pouce levé',    price: 100 },
  { id: 'laugh',  name: 'Mort de rire',  price: 150 },
  { id: 'gg',     name: 'GG',            price: 150 },
  { id: 'angry',  name: 'En colère',     price: 200 },
  { id: 'cry',    name: 'Pleure',        price: 200 },
  { id: 'heart',  name: 'Cœur',          price: 250 },
  { id: 'zzz',    name: 'Somnole',       price: 250 },
  { id: 'hi',     name: 'Salut',         price: 300 }
];

export const TAGS = [
  { id: 'skull',  name: 'Tête de mort',  price: 150 },
  { id: 'arrow',  name: 'Flèche',        price: 150 },
  { id: 'target', name: 'Cible',         price: 200 },
  { id: 'hazard', name: 'Rayures danger', price: 250 },
  { id: 'paint',  name: 'Graffiti',      price: 300 },
  { id: 'crown',  name: 'Couronne',      price: 400 }
];

export const CATALOG = { skins: SKINS, emotes: EMOTES, tags: TAGS };

/** Prix d'un dessin personnalisé (skin / tag). */
export const CUSTOM_COST = { skin: 200, tag: 100 };
export const CUSTOM_LIMIT = { skin: 4, tag: 4 };

export const itemById = (kind, id) =>
  (kind === 'skin' ? SKINS : kind === 'emote' ? EMOTES : TAGS).find(i => i.id === id) || null;

const HEX = /^#[0-9a-fA-F]{6}$/;

/** Valide un dessin pixel envoyé par l'éditeur client.
 *  data = { s: taille (24 skin / 16 tag), pal: ['#hex',… ≤16], px: [indices 0..pal.len] }
 *  (0 = transparent). Renvoie {ok:true, data} ou {ok:false, error}. */
export function validateDrawing(kind, data) {
  const s = kind === 'skin' ? 24 : 16;
  if (!data || typeof data !== 'object') return { ok: false, error: 'BAD_DRAWING' };
  const pal = Array.isArray(data.pal) ? data.pal : [];
  if (!pal.length || pal.length > 16 || !pal.every(c => typeof c === 'string' && HEX.test(c))) {
    return { ok: false, error: 'BAD_PAL' };
  }
  const px = Array.isArray(data.px) ? data.px : [];
  if (px.length !== s * s) return { ok: false, error: 'BAD_PIXELS' };
  for (const v of px) {
    const n = Number(v) | 0;
    if (!Number.isFinite(n) || n < 0 || n > pal.length) return { ok: false, error: 'BAD_PIXELS' };
  }
  return { ok: true, data: { s, pal: pal.map(c => c.toLowerCase()), px: px.map(v => Number(v) | 0) } };
}

/** Décrit l'apparence d'un joueur pour le payload de match.
 *  skin/tag : 'default' | id de preset | 'c:<drawingId>' ; renvoie un descripteur
 *  autonome : {k:'none'} | {k:'preset', id, p} | {k:'custom', d:{s,pal,px}}. */
export function describeCosmetic(kind, equipped, drawings) {
  const list = kind === 'skin' ? SKINS : TAGS;
  if (!equipped || equipped === 'default' || equipped === 'none') return { k: 'none' };
  const preset = list.find(i => i.id === equipped);
  if (preset) return kind === 'skin'
    ? { k: 'preset', id: preset.id, p: preset.pattern }
    : { k: 'preset', id: preset.id };
  const custom = String(equipped).startsWith('c:')
    ? (drawings || []).find(d => d.id === Number(equipped.slice(2)))
    : null;
  if (custom) {
    let d = custom.data;
    try { d = typeof d === 'string' ? JSON.parse(d) : d; } catch { d = null; }
    if (d && Array.isArray(d.px)) return { k: 'custom', d };
  }
  return { k: 'none' };
}
