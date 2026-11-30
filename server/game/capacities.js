// server/game/capacities.js — Les CAPACITÉS remplacent les fighters (OXIDE v2).
// TOUS les joueurs ont le MÊME combattant (même attaque de base) ; une capacité
// ne définit JAMAIS d'attaque ni de super : elle apporte un POUVOIR SPÉCIAL
// activable (devenir invisible, bouclier, réparation, turbo, surchauffe,
// téléportation…) + peut modifier les stats du combattant (PV, vitesse,
// munitions, recharge, échelle). Elle a une COULEUR : le joueur porte un
// cercle au-dessus de la tête à la couleur de sa capacité. Déblocage par la
// route des Trophées (seuils croissants), persistance en BDD (table `fighters`
// conservée pour compat production — le concept affiché est « Capacité »).
// Source unique partagée serveur → clients (payload match + /api/capacities).

import { RANK_TROPHIES } from './const.js';

// ---------- Attaque de base : IDENTIQUE POUR TOUS (une capacité ne change
// que ses DÉGÂTS — champ `dmg` modifiable dans le panneau admin) ----------
export const BASE_ATTACK = {
  kind: 'single', name: 'Tir standard', dmg: 560, pellets: 1, spread: 0.04,
  speed: 880, range: 640, cd: 0.45, r: 12
};

// ---------- POUVOIRS SPÉCIAUX (à la place des supers) ----------
// heal   : réparation instantanée (amount PV)
// shield : bouclier qui absorbe `amount` dégâts pendant `dur` s
// invis  : invisible aux ennemis pendant `dur` s (tirer ou être très proche révèle)
// sprint : turbo, vitesse × mult pendant `dur` s
// rage   : surchauffe — dégâts × dmgMult, cadence × cdMult pendant `dur` s
// blink  : téléportation instantanée de `dist` px dans la visée
export const POWER_KINDS = ['heal', 'shield', 'invis', 'sprint', 'rage', 'blink'];

export const POWER_LABELS = {
  heal: 'RÉPARATION', shield: 'BOUCLIER', invis: 'INVISIBILITÉ',
  sprint: 'TURBO', rage: 'SURCHAUFFE', blink: 'TÉLÉPORTATION'
};

// ---------- Roster par défaut (seed — 7 capacités) ----------
// Chaque entrée passe par normalizeCapacity() : attaque de base partagée,
// power normalisé — la liste exportée est directement jouable en mémoire.
const RAW_DEFAULT_CAPACITIES = [
  {
    id: 'fusion', name: 'FUSION', role: 'Polyvalent', trophies: 0, color: 0x3adcd4,
    hp: 3600, speed: 220, ammo: 3, reload: 1.5, scale: 1.0,
    power: { kind: 'heal', name: 'SOUDURE', cd: 14, amount: 1800,
      desc: 'Répare 1800 PV instantanément' },
    desc: 'La capacité de départ de l\u2019aciérie. SOUDURE répare le combattant en plein combat.'
  },
  {
    id: 'fantome', name: 'FANTÔME', role: 'Infiltration', trophies: 30, color: 0x8f9bff,
    hp: 3100, speed: 234, ammo: 3, reload: 1.4, scale: 0.96,
    power: { kind: 'invis', name: 'CAMOUFLAGE', cd: 16, dur: 4,
      desc: 'Invisible 4 s — tirer ou foncer révèle' },
    desc: 'Disparaît aux yeux des ennemis. Frappe au bon moment, disparaît ensuite.'
  },
  {
    id: 'rempart', name: 'REMPART', role: 'Forteresse', trophies: 80, color: 0xffd23e,
    hp: 4600, speed: 206, ammo: 3, reload: 1.6, scale: 1.12,
    power: { kind: 'shield', name: 'BOUCLIER', cd: 15, amount: 2600, dur: 5,
      desc: 'Absorbe 2600 dégâts pendant 5 s' },
    desc: 'Une muraille d\u2019acier : énorme PV et un bouclier qui encaisse tout.'
  },
  {
    id: 'eclair', name: 'ÉCLAIR', role: 'Vitesse', trophies: 150, color: 0x5ede6b,
    hp: 3000, speed: 246, ammo: 3, reload: 1.3, scale: 0.94,
    power: { kind: 'sprint', name: 'TURBO', cd: 12, mult: 1.55, dur: 3.5,
      desc: 'Vitesse ×1.55 pendant 3.5 s' },
    desc: 'La plus rapide de l\u2019aciérie : TURBO pour fondre sur l\u2019ennemi ou fuir la zone.'
  },
  {
    id: 'braise', name: 'BRAISE', role: 'Furie', trophies: 250, color: 0xff7a1e,
    hp: 3300, speed: 226, ammo: 3, reload: 1.35, scale: 1.02,
    power: { kind: 'rage', name: 'SURCHAUFFE', cd: 16, dur: 4, dmgMult: 1.45, cdMult: 0.6,
      desc: 'Dégâts ×1.45, cadence ×1.65 pendant 4 s' },
    desc: 'La fournaise : SURCHAUFFE déchaîne une cadence et des dégâts dévastateurs.'
  },
  {
    id: 'fulgur', name: 'FULGUR', role: 'Téléport', trophies: 400, color: 0xc46bff,
    hp: 2900, speed: 228, ammo: 3, reload: 1.45, scale: 0.94,
    power: { kind: 'blink', name: 'SAUT D\u2019OXIDE', cd: 10, dist: 380,
      desc: 'Téléporte à 380 px dans la visée' },
    desc: 'Traverse l\u2019espace : apparais derrière les murs, derrière l\u2019ennemi.'
  },
  {
    id: 'medico', name: 'MÉDICO', role: 'Soutien', trophies: 600, color: 0xff6ea0,
    hp: 3400, speed: 218, ammo: 3, reload: 1.4, scale: 1.0,
    power: { kind: 'heal', name: 'KIT COMPLET', cd: 18, amount: 3600,
      desc: 'Répare 3600 PV (une vie entière)' },
    desc: 'Le soutien ultime : son kit remonte une vie complète. Impossible à tuer deux fois.'
  }
];

// ---------- Roster actif (rechargé depuis la BDD au boot + après CRUD admin) ----------
// DEFAULT_CAPACITIES / CAPACITIES sont normalisés EN BAS DE FICHIER (après les
// helpers normalizePower / normalizeCapacity — évite tout TDZ à l'initialisation).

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

const clampN = (v, lo, hi, dflt) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : dflt;
};
const clampI = (v, lo, hi, dflt) => Math.round(clampN(v, lo, hi, dflt));

/** Normalise un POUVOIR (panneau admin + BDD). null si le kind est inconnu. */
export function normalizePower(raw) {
  const p = raw && typeof raw === 'object' ? raw : null;
  if (!p) return null;
  const kind = String(p.kind || '').toLowerCase();
  if (!POWER_KINDS.includes(kind)) return null;
  const pw = {
    kind,
    name: String(p.name || POWER_LABELS[kind]).slice(0, 24),
    desc: String(p.desc || '').slice(0, 140),
    cd: clampN(p.cd, 4, 40, 14)
  };
  if (kind === 'heal') pw.amount = clampI(p.amount, 200, 9000, 1800);
  if (kind === 'shield') {
    pw.amount = clampI(p.amount, 400, 9999, 2600);
    pw.dur = clampN(p.dur, 1, 10, 5);
  }
  if (kind === 'invis') pw.dur = clampN(p.dur, 1, 8, 4);
  if (kind === 'sprint') {
    pw.mult = clampN(p.mult, 1.1, 2.2, 1.55);
    pw.dur = clampN(p.dur, 1, 8, 3.5);
  }
  if (kind === 'rage') {
    pw.dmgMult = clampN(p.dmgMult, 1.1, 2.5, 1.45);
    pw.cdMult = clampN(p.cdMult, 0.3, 0.9, 0.6);
    pw.dur = clampN(p.dur, 1, 8, 4);
  }
  if (kind === 'blink') pw.dist = clampI(p.dist, 120, 900, 380);
  return pw;
}

/** Une ligne BDD est jouable si son `power` porte un kind connu.
 *  Les vieilles lignes (attack/super des itérations précédentes, ou '{}')
 *  sont rejetées puis nettoyées au boot par le seed. */
export function capacityRowPlayable(raw) {
  const pw = safeJson(raw && raw.power, null);
  return !!(pw && POWER_KINDS.includes(String(pw.kind)));
}

/** Normalise une ligne BDD (ou un input admin) en capacité jouable. null si invalide.
 *  L'attaque reste partagée (kind/speed/range…) mais les DÉGÂTS sont réglables
 *  par capacité via `dmg` (panneau admin → « Dégâts »). */
export function normalizeCapacity(raw) {
  const id = slugId(raw && raw.id);
  if (!id) return null;
  const name = String(raw.name || '').trim().toUpperCase().slice(0, 14);
  if (!name) return null;
  const pw = normalizePower(safeJson(raw.power, null) || safeJson(raw && raw.super, null));
  if (!pw) return null;
  // Dégâts : champ `dmg` direct, ou hérité de l'attaque stockée (reload BDD).
  const atkRow = safeJson(raw && raw.attack, {});
  const dmg = clampI(raw.dmg ?? atkRow.dmg, 50, 3000, BASE_ATTACK.dmg);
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
    dmg,
    attack: { ...BASE_ATTACK, dmg },     // même tir pour tous, dégâts par capacité
    super: null,                       // plus de super — remplacée par le pouvoir
    power: pw,
    desc: String(raw.desc || raw.descr || '').slice(0, 200)
  };
}

/** Premier motif de rejet d'une capacité (pour un message d'erreur précis côté admin). */
export function capacityValidationError(raw) {
  raw = raw && typeof raw === 'object' ? raw : {};
  if (!slugId(raw.id)) return 'BAD_ID';
  if (!String(raw.name || '').trim()) return 'BAD_NAME';
  if (!normalizePower(safeJson(raw.power, null) || safeJson(raw.super, null))) return 'BAD_POWER';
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
       reload=?, scale=?, descr=?, attack=?, super=?, power=?, sort=? WHERE id=?`,
      [c.name, c.role, c.trophies, colorHex(c.color), c.hp, c.speed, c.ammo,
       c.reload, c.scale, c.desc, JSON.stringify(c.attack), '{}',
       JSON.stringify(c.power), sort, c.id]);
  } else {
    await db.query(
      `INSERT INTO fighters (id, name, role, trophies, color, hp, speed, ammo, reload, scale, descr, attack, super, power, sort)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [c.id, c.name, c.role, c.trophies, colorHex(c.color), c.hp, c.speed, c.ammo,
       c.reload, c.scale, c.desc, JSON.stringify(c.attack), '{}',
       JSON.stringify(c.power), sort]);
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

// ---------- Normalisation du roster par défaut (une seule fois au chargement) ----------
/** Attaque de base partagée + power normalisé : la liste est jouable en mémoire. */
export const DEFAULT_CAPACITIES = RAW_DEFAULT_CAPACITIES
  .map(c => normalizeCapacity(c))
  .filter(Boolean);

export let CAPACITIES = DEFAULT_CAPACITIES.slice();
