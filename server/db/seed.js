// server/db/seed.js — Seed idempotent au boot : CAPACITÉS par défaut (table
// `fighters` — nom interne conservé pour compat production), carte « Bunker »
// publiée (table `maps`), compte admin depuis les variables d'environnement
// (ADMIN_USERNAME & ADMIN_PASSWORD).
// Les lignes au format obsolète (capacités sans attack/super, maps sans
// walls/crates) sont nettoyées AVANT le seed. Le roster OXIDE v2 remplace les
// anciennes lignes fighters qui ne font pas partie du set par défaut.
import { db } from './index.js';
import { DEFAULT_CAPACITIES, colorHex, capacityRowPlayable } from '../game/capacities.js';
import { buildDefaultMap } from '../game/map.js';

const nowIso = () => new Date().toISOString();

/** Signature d'une carte valide : objet avec `walls` ET `crates` (tableaux). */
function mapDataV3(data) {
  try {
    const raw = typeof data === 'string' ? JSON.parse(data) : data;
    return raw && typeof raw === 'object' &&
      Array.isArray(raw.walls) && raw.walls.length > 0 &&
      Array.isArray(raw.crates);
  } catch { return false; }
}

export async function seed() {
  // ---- 1) Nettoyage des lignes obsolètes (une capacité valide a un `power`) ----
  try {
    const old = await db.query('SELECT id, power FROM fighters');
    for (const r of old) {
      if (!capacityRowPlayable(r)) {
        await db.query('DELETE FROM fighters WHERE id = ?', [r.id]);
        console.log('[seed] capacité obsolète supprimée :', r.id);
      }
    }
  } catch (err) { console.warn('[seed] nettoyage capacités :', err.message); }

  try {
    const maps = await db.query('SELECT id, name, data FROM maps');
    for (const m of maps) {
      if (!mapDataV3(m.data)) {
        await db.query('DELETE FROM maps WHERE id = ?', [m.id]);
        console.log('[seed] carte obsolète supprimée :', m.name);
      }
    }
  } catch (err) { console.warn('[seed] nettoyage maps :', err.message); }

  // ---- 2) Roster OXIDE v2 : les capacités par défaut remplacent les anciennes
  // lignes (les capacités admin personnalisées hors set par défaut sont gardées) ----
  const defaultIds = DEFAULT_CAPACITIES.map(c => c.id);
  try {
    const rows = await db.query('SELECT id FROM fighters');
    for (const r of rows) {
      if (!defaultIds.includes(String(r.id))) {
        await db.query('DELETE FROM fighters WHERE id = ?', [r.id]);
        console.log('[seed] ancienne ligne fighters supprimée :', r.id);
      }
    }
  } catch (err) { console.warn('[seed] purge roster :', err.message); }
  for (let i = 0; i < DEFAULT_CAPACITIES.length; i++) {
    const c = DEFAULT_CAPACITIES[i];
    try {
      await db.query(
        `INSERT INTO fighters (id, name, role, trophies, color, hp, speed, ammo, reload, scale, descr, attack, super, power, sort)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT (id) DO UPDATE SET name = excluded.name, role = excluded.role,
           trophies = excluded.trophies, color = excluded.color, hp = excluded.hp,
           speed = excluded.speed, ammo = excluded.ammo, reload = excluded.reload,
           scale = excluded.scale, descr = excluded.descr, attack = excluded.attack,
           super = excluded.super, power = excluded.power, sort = excluded.sort`,
        [c.id, c.name, c.role, c.trophies, colorHex(c.color), c.hp, c.speed, c.ammo, c.reload,
         c.scale, c.desc, JSON.stringify(c.attack), '{}', JSON.stringify(c.power), i]);
    } catch (err) { console.warn(`[seed] capacité « ${c.id} » :`, err.message); }
  }
  // Les joueurs qui portaient une capacité supprimée repassent sur FUSION
  try {
    await db.query('UPDATE users SET fighter = \'fusion\' WHERE fighter NOT IN (SELECT id FROM fighters)');
  } catch (err) { console.warn('[seed] réaffectation capacités :', err.message); }

  // ---- 3) Carte « Bunker » par défaut : insérée si AUCUNE carte valide en BDD ----
  try {
    const maps = await db.query('SELECT id, data FROM maps');
    const hasValid = maps.some(m => mapDataV3(m.data));
    if (!hasValid) {
      const m = buildDefaultMap();
      await db.query(
        `INSERT INTO maps (name, data, published, created_at, updated_at) VALUES (?,?,1,?,?)`,
        [m.name, JSON.stringify({ world: m.world, walls: m.walls, bushes: m.bushes, crates: m.crates }),
         nowIso(), nowIso()]);
      console.log('[seed] carte « ' + m.name + ' » créée et publiée');
    }
  } catch (err) { console.warn('[seed] carte par défaut :', err.message); }

  // ---- 4) News de bienvenue (une seule fois) ----
  try {
    const newsRows = await db.query('SELECT COUNT(*) AS c FROM news');
    if (Number(newsRows[0].c) === 0) {
      await db.query(
        'INSERT INTO news (title, body, author, created_at) VALUES (?,?,?,?)',
        ['Bienvenue dans OXIDE v2 !',
         'La rouille a tout emporté : uniquement 1v1, 2v2, 3v3, 4v4 et leurs variantes GRENADES ONLY. Les fighters sont remplacés par les CAPACITÉS (cercle coloré au-dessus de la tête), seconde vie dans tous les modes, boutique élargie (skins, emotes, tags) et route des Trophées réinventée. Bonnes parties !',
         'admin', nowIso()]);
      console.log('[seed] news de bienvenue créée');
    }
  } catch (err) { console.warn('[seed] news :', err.message); }

  // ---- 5) Compte admin via variables d'environnement (optionnel) ----
  if (process.env.ADMIN_USERNAME && process.env.ADMIN_PASSWORD) {
    try {
      const uname = process.env.ADMIN_USERNAME;
      const bcrypt = (await import('bcryptjs')).default;
      const existing = await db.query('SELECT id, is_admin FROM users WHERE uname = ?', [uname]);
      if (!existing.length) {
        const hash = await bcrypt.hash(process.env.ADMIN_PASSWORD, 10);
        await db.query(
          `INSERT INTO users (uname, password_hash, is_admin, created_at, last_login) VALUES (?,?,1,?,?)`,
          [uname, hash, nowIso(), nowIso()]);
        console.log(`[seed] admin créé depuis l'environnement : ${uname}`);
      } else if (!existing[0].is_admin) {
        await db.query('UPDATE users SET is_admin = 1 WHERE id = ?', [existing[0].id]);
        console.log(`[seed] ${uname} promu admin`);
      }
    } catch (err) { console.warn('[seed] compte admin :', err.message); }
  }

  console.log('[seed] Base prête (capacités + carte).');
}
