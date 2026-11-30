// server/game/capacities.js — Les CAPACITÉS remplacent les fighters (OXIDE v2).
// TOUS les joueurs ont le MÊME combattant de base ; une capacité peut TOUT
// modifier : PV, vitesse, munitions, recharge, échelle, attaque (type, dégâts,
// plombs, dispersion, portée…) et super. Elle a une COULEUR : le joueur porte
// un cercle au-dessus de la tête à la couleur de sa capacité. Déblocage par la
// route des Trophées (seuils croissants), persistance en BDD (table `fighters`
// conservée pour compat production — le concept affiché est « Capacité »).
// Source unique partagée serveur → clients (payload match + /api/capacities).

import { RANK_TROPHIES } from './const.js';

// ---------- Defaults (seed — 6 capacités) ----------
export const DEFAULT_CAPACITIES = [
  {
    id: 'fusion', name: 'FUSION', role: 'Équilibré', trophies: 0, color: 0x3adcd4,
    hp: 3600, speed: 220, ammo: 3, reload: 1.5, scale: 1.0,
    attack: { kind: 'single', name: 'Tir fusional', dmg: 560, pellets: 1, spread: 0.04,
      speed: 880, range: 640, cd: 0.45, r: 12 },
    super: { kind: 'barrage', name: 'PLASMA', dmg: 250, pellets: 7, spread: 0.18,
      speed: 950, range: 660, r: 12, charge: 5600,
      desc: 'Rafale de 7 plombs en cône serré' },
    desc: 'La capacité polyvalente de l\'aciérie. Tir rapide, fiable, efficace à mi-portée.'
  },
  {
    id: 'corrosion', name: 'CORROSION', role: 'Fusil à pompe', trophies: 30, color: 0xff7a1e,
    hp: 4400, speed: 235, ammo: 3, reload: 1.6, scale: 1.08,
    attack: { kind: 'shotgun', name: 'Jet acide', dmg: 300, pellets: 5, spread: 0.21,
      speed: 800, range: 480, cd: 0.55, r: 12 },
    super: { kind: 'charge', name: 'ROUE DE SECOURS', dmg: 900, dist: 420, speed: 1050,
      charge: 6400, desc: 'Dash destructeur qui traverse les caisses' },
    desc: 'Lente à rien : dévastatrice au corps à corps, sa CHARGE fonce à travers tout.'
  },
  {
    id: 'perforante', name: 'PERFORANTE', role: 'Longue portée', trophies: 80, color: 0x8f9bff,
    hp: 2800, speed: 215, ammo: 3, reload: 2.2, scale: 0.96,
    attack: { kind: 'single', name: 'Balle lourde', dmg: 920, pellets: 1, spread: 0.02,
      speed: 1150, range: 900, cd: 0.9, r: 10 },
    super: { kind: 'rail', name: 'RAIL OXYDÉ', dmg: 1500, speed: 1400, range: 1150, r: 14,
      charge: 5200, desc: 'Tir perforant qui traverse tous les ennemis' },
    desc: 'Fragile mais mortelle : une balle lourde à très longue portée. Reste à distance.'
  },
  {
    id: 'dynamite', name: 'DYNAMITE', role: 'Bombardier', trophies: 150, color: 0x5ede6b,
    hp: 3200, speed: 210, ammo: 3, reload: 1.8, scale: 1.02,
    attack: { kind: 'lob', name: 'Chargé d\'oxyde', dmg: 620, radius: 95, speed: 640,
      range: 520, cd: 0.7, r: 13 },
    super: { kind: 'lob', name: 'MÉGA-BOMBE', dmg: 1300, radius: 175, speed: 700,
      range: 720, r: 16, charge: 6000,
      desc: 'Explosion massive par-dessus les murs' },
    desc: 'Bombardier : ses bombes passent au-dessus des murs. Personne n\'est à l\'abri.'
  },
  {
    id: 'colosse', name: 'COLOSSE', role: 'Corps à corps', trophies: 250, color: 0xffd23e,
    hp: 5600, speed: 200, ammo: 4, reload: 1.2, scale: 1.18,
    attack: { kind: 'melee', name: 'Marteau-pilon', dmg: 660, radius: 155, arc: 1.3,
      range: 155, cd: 0.42 },
    super: { kind: 'leap', name: 'SAUT DE CHOC', dmg: 950, radius: 135, dist: 430,
      charge: 7600, desc: 'Bond au-dessus des murs, impact au sol' },
    desc: 'Une montagne d\'acier : énorme PV, pilons courts, SAUT par-dessus les murs.'
  },
  {
    id: 'venin', name: 'VENIN', role: 'Assassin', trophies: 400, color: 0xc46bff,
    hp: 2900, speed: 252, ammo: 3, reload: 1.3, scale: 0.92,
    attack: { kind: 'darts', name: 'Dards rouillés', dmg: 230, pellets: 3, spread: 0.13,
      speed: 840, range: 560, cd: 0.5, r: 9,
      effect: { kind: 'poison', dps: 110, dur: 3 } },
    super: { kind: 'lob', name: 'NUÉE TOXIQUE', dmg: 500, radius: 150, speed: 700,
      range: 640, r: 15, charge: 5600,
      effect: { kind: 'poison', dps: 140, dur: 3 },
      desc: 'Bombe à poison : zone contaminée, dégâts continus' },
    desc: 'L\'assassin la plus rapide du bunker : dards de poison qui rongent la vie.'
  }
];

// ---------- Roster actif (rechargé depuis la BDD au boot + après CRUD admin) ----------
export let CAPACITIES = DEFAULT_CAPACITIES.slice();

const ATK_KINDS = ['single', 'shotgun', 'darts', 'lob', 'melee'];
const SUP_KINDS = ['barrage', 'charge', 'rail', 'lob', 'leap'];
/** Effets spéciaux applicables aux attaques ET aux supers (panneau admin). */
export const EFFECT_KINDS = ['poison', 'burn', 'slow', 'stun'];
const clampN = (v, lo, hi, dflt) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : dflt;
};
const clampI = (v, lo, hi, dflt) => Math.round(clampN(v, lo, hi, dflt));

/** Normalise un effet spécial (`effect` du panneau admin).
 *  poison/brûlure : dps + durée · ralenti : % + durée · étourdi : durée. */
function normalizeEffect(raw) {
  const e = raw && typeof raw === 'object' ? raw : null;
  if (!e) return null;
  const kind = String(e.kind || '').toLowerCase();
  if (!EFFECT_KINDS.includes(kind)) return null;
  const eff = { kind };
  if (kind === 'poison' || kind === 'burn') {
    eff.dps = clampI(e.dps, 10, 400, 110);
    eff.dur = clampN(e.dur, 1, 6, 3);
  } else if (kind === 'slow') {
    eff.pct = clampN(e.pct, 0.1, 0.6, 0.4);
    eff.dur = clampN(e.dur, 0.5, 5, 2);
  } else if (kind === 'stun') {
    eff.dur = clampN(e.dur, 0.3, 1.5, 0.7);
  }
  return eff;
}

/** Couleur en hex `#rrggbb` (accepte int 0x… ou string). */
export function colorHex(c) {
  if (typeof c === 'number' && Number.isFinite(c)) return '#' + c.toString(16).padStart(6, '0');
  const s = String(c || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
  if (/^[0-9a-fA-F]{6}$/.test(s)) return '#' + s.toLowerCase();
  return '#3adcd4';
}
const colorInt = (c) => parseInt(colorHex(c).slice(1), 16);

/** ID « slug » : minuscules, accents supprimés (é→e), espaces/tirets/apostrophes
 *  → '_', autres caractères invalides → '_', borné à 2-16 caractères. null si
 *  rien d'exploitable. Rend le champ ID du panneau admin tolérant. */
function slugId(v) {
  const id = String(v || '').trim().toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 16);
  return /^[a-z0-9_]{2,16}$/.test(id) ? id : null;
}

function safeJson(s, dflt) {
  try {
    const v = typeof s === 'string' ? JSON.parse(s) : s;
    return v && typeof v === 'object' && !Array.isArray(v) ? v : dflt;
  } catch { return dflt; }
}

const parseJson = (s) => { try { return typeof s === 'string' ? JSON.parse(s) : s; } catch { return null; } };

/** Une ligne BDD est jouable si attack & super portent un `kind` connu.
 *  Les vieilles lignes (sans attack/super, ou '{}') sont rejetées puis
 *  nettoyées au boot par le seed — sinon normalizeCapacity les transformerait
 *  en capacités fantômes avec des stats par défaut. */
export function capacityRowPlayable(raw) {
  const a = parseJson(raw && raw.attack), s = parseJson(raw && raw.super);
  return !!(a && ATK_KINDS.includes(String(a.kind)) && s && SUP_KINDS.includes(String(s.kind)));
}

function normalizeAttack(a) {
  a = a && typeof a === 'object' ? a : {};
  const kind = String(a.kind || 'single');
  if (!ATK_KINDS.includes(kind)) return null;
  const atk = {
    kind,
    name: String(a.name || 'Attaque').slice(0, 24),
    dmg: clampI(a.dmg, 20, 3000, 500),
    speed: clampI(a.speed, 300, 1600, 850),
    range: clampI(a.range, 90, 1400, 600),
    cd: clampN(a.cd, 0.15, 3, 0.5)
  };
  if (kind === 'single') {
    atk.spread = clampN(a.spread, 0, 0.3, 0.04);
    atk.r = clampI(a.r, 6, 20, 12);
  }
  if (kind === 'shotgun' || kind === 'darts') {
    atk.pellets = clampI(a.pellets, 2, 12, 5);
    atk.spread = clampN(a.spread, 0.02, 0.6, 0.2);
    atk.r = clampI(a.r, 6, 20, 12);
  }
  if (kind === 'darts' && a.poison && typeof a.poison === 'object') {
    atk.effect = { kind: 'poison', dps: clampI(a.poison.dps, 10, 400, 110), dur: clampN(a.poison.dur, 1, 6, 3) };
  }
  if (a.effect && typeof a.effect === 'object') {
    const eff = normalizeEffect(a.effect);
    if (eff) atk.effect = eff;
  }
  if (kind === 'lob') {
    atk.radius = clampI(a.radius, 60, 260, 95);
    atk.r = clampI(a.r, 8, 20, 13);
  }
  if (kind === 'melee') {
    atk.radius = clampI(a.radius, 90, 260, 155);
    atk.arc = clampN(a.arc, 0.6, 3, 1.3);
  }
  return atk;
}

function normalizeSuper(s) {
  s = s && typeof s === 'object' ? s : {};
  const kind = String(s.kind || 'barrage');
  if (!SUP_KINDS.includes(kind)) return null;
  const sup = {
    kind,
    name: String(s.name || 'SUPER').slice(0, 24),
    desc: String(s.desc || '').slice(0, 120),
    dmg: clampI(s.dmg, 20, 4000, 600),
    charge: clampI(s.charge, 1000, 20000, 6000)
  };
  if (kind === 'barrage') {
    sup.pellets = clampI(s.pellets, 2, 14, 7);
    sup.spread = clampN(s.spread, 0.02, 0.6, 0.18);
    sup.speed = clampI(s.speed, 300, 1600, 950);
    sup.range = clampI(s.range, 90, 1400, 660);
    sup.r = clampI(s.r, 6, 20, 12);
  }
  if (kind === 'charge') {
    sup.dist = clampI(s.dist, 120, 900, 420);
    sup.speed = clampI(s.speed, 500, 1600, 1050);
  }
  if (kind === 'rail') {
    sup.speed = clampI(s.speed, 500, 2000, 1400);
    sup.range = clampI(s.range, 200, 1600, 1150);
    sup.r = clampI(s.r, 8, 22, 14);
  }
  if (kind === 'lob') {
    sup.radius = clampI(s.radius, 70, 300, 175);
    sup.speed = clampI(s.speed, 300, 1200, 700);
    sup.range = clampI(s.range, 120, 1400, 720);
    sup.r = clampI(s.r, 8, 22, 16);
    if (s.poison && typeof s.poison === 'object') {
      sup.effect = { kind: 'poison', dps: clampI(s.poison.dps, 10, 400, 140), dur: clampN(s.poison.dur, 1, 6, 3) };
    }
  }
  if (s.effect && typeof s.effect === 'object') {
    const eff = normalizeEffect(s.effect);
    if (eff) sup.effect = eff;
  }
  if (kind === 'leap') {
    sup.dist = clampI(s.dist, 150, 900, 430);
    sup.radius = clampI(s.radius, 70, 300, 135);
  }
  return sup;
}

/** Normalise une ligne BDD (ou un input admin) en capacité jouable. null si invalide. */
export function normalizeCapacity(raw) {
  const id = slugId(raw && raw.id);
  if (!id) return null;
  const name = String(raw.name || '').trim().toUpperCase().slice(0, 14);
  if (!name) return null;
  const atk = normalizeAttack(safeJson(raw.attack, null));
  const sup = normalizeSuper(safeJson(raw.super, null));
  if (!atk || !sup) return null;
  return {
    id, name,
    role: String(raw.role || 'Capacité').slice(0, 24),
    trophies: clampI(raw.trophies, 0, 1000000, 0),
    color: colorInt(raw.color),
    hp: clampI(raw.hp, 800, 12000, 3600),
    speed: clampI(raw.speed, 140, 320, 220),
    ammo: clampI(raw.ammo, 1, 6, 3),
    reload: clampN(raw.reload, 0.4, 4, 1.5),
    scale: clampN(raw.scale, 0.8, 1.4, 1),
    attack: atk, super: sup,
    desc: String(raw.desc || raw.descr || '').slice(0, 200)
  };
}

/** Premier motif de rejet d'une capacité (pour un message d'erreur précis côté admin). */
export function capacityValidationError(raw) {
  raw = raw && typeof raw === 'object' ? raw : {};
  if (!slugId(raw.id)) return 'BAD_ID';
  if (!String(raw.name || '').trim()) return 'BAD_NAME';
  if (!normalizeAttack(safeJson(raw.attack, null))) return 'BAD_ATTACK';
  if (!normalizeSuper(safeJson(raw.super, null))) return 'BAD_SUPER';
  return 'BAD_CAPACITY';
}

/** Remplace le roster actif. */
export function setCapacities(list) {
  if (Array.isArray(list) && list.length) CAPACITIES = list;
}

/** Charge le roster depuis la BDD (fallback : defaults si table vide/invalide). */
export async function loadCapacities(db) {
  const rows = await db.query('SELECT * FROM fighters ORDER BY sort, id');
  const list = [];
  for (const r of rows) {
    if (!capacityRowPlayable(r)) {
      console.warn('[capacities] ligne BDD obsolète ignorée :', r && r.id);
      continue;
    }
    const c = normalizeCapacity(r);
    if (c) list.push(c);
    else console.warn('[capacities] ligne BDD invalide ignorée :', r && r.id);
  }
  CAPACITIES = list.length ? list : DEFAULT_CAPACITIES.slice();
  return CAPACITIES;
}

/** Création / mise à jour d'une capacité (panneau admin) + rechargement. */
export async function upsertCapacity(db, input) {
  const c = normalizeCapacity(input || {});
  if (!c) return { error: capacityValidationError(input) };
  const sort = clampI(input.sort, 0, 999, 99);
  const existing = await db.query('SELECT id FROM fighters WHERE id = ?', [c.id]);
  if (existing.length) {
    await db.query(
      `UPDATE fighters SET name=?, role=?, trophies=?, color=?, hp=?, speed=?, ammo=?,
       reload=?, scale=?, descr=?, attack=?, super=?, sort=? WHERE id=?`,
      [c.name, c.role, c.trophies, colorHex(c.color), c.hp, c.speed, c.ammo,
       c.reload, c.scale, c.desc, JSON.stringify(c.attack), JSON.stringify(c.super), sort, c.id]);
  } else {
    await db.query(
      `INSERT INTO fighters (id, name, role, trophies, color, hp, speed, ammo, reload, scale, descr, attack, super, sort)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [c.id, c.name, c.role, c.trophies, colorHex(c.color), c.hp, c.speed, c.ammo,
       c.reload, c.scale, c.desc, JSON.stringify(c.attack), JSON.stringify(c.super), sort]);
  }
  await loadCapacities(db);
  return { capacity: c };
}

/** Suppression d'une capacité — les joueurs qui l'avaient choisie repassent
 *  à la première capacité du roster. */
export async function removeCapacity(db, id) {
  const rows = await db.query('SELECT id FROM fighters WHERE id = ?', [String(id || '')]);
  if (!rows.length) return { error: 'NOT_FOUND' };
  await db.query('DELETE FROM fighters WHERE id = ?', [String(id)]);
  const fallback = CAPACITIES.find(c => c.id !== id) || CAPACITIES[0];
  await db.query('UPDATE users SET fighter = ? WHERE fighter = ?', [fallback ? fallback.id : 'fusion', String(id)]);
  await loadCapacities(db);
  return { ok: true };
}

export const capacityById = (id) =>
  CAPACITIES.find(c => c.id === id) || CAPACITIES.find(c => c.id === 'fusion') || CAPACITIES[0];

/** IDs des capacités débloquées pour un total de trophées. */
export function unlockedIds(trophies) {
  return CAPACITIES.filter(c => trophies >= c.trophies).map(c => c.id);
}

/** Gains de trophées selon le rang final (matches à 2 équipes : 1 = vainqueur,
 *  2 = vaincu). Voir RANK_TROPHIES dans const.js. */
export const trophiesForRank = (rank) => RANK_TROPHIES[rank - 1] ?? 0;
