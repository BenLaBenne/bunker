// server/db/seed.js — Seed idempotent au boot : fighters par défaut (table
// `fighters`), carte « Bunker » publiée (table `maps`), compte admin depuis
// les variables d'environnement (ADMIN_USERNAME & ADMIN_PASSWORD).
// La base de production contient encore des tables v2 : les lignes au format
// obsolète (fighters sans attack/super, maps sans walls/crates) sont nettoyées
// AVANT le seed — jamais supprimées si elles sont déjà au format v3.
import { db } from './index.js';
import { DEFAULT_FIGHTERS, colorHex, fighterRowPlayable } from '../game/fighters.js';
import { buildDefaultMap } from '../game/map.js';

const nowIso = () => new Date().toISOString();

/** Signature v3 d'une carte : objet avec `walls` ET `crates` (tableaux).
 *  Les données v2 (map_tiles / format 2) n'ont pas cette forme. */
function mapDataV3(data) {
  try {
    const raw = typeof data === 'string' ? JSON.parse(data) : data;
    return raw && typeof raw === 'object' &&
      Array.isArray(raw.walls) && raw.walls.length > 0 &&
      Array.isArray(raw.crates);
  } catch { return false; }
}

export async function seed() {
  // ---- 1) Nettoyage des lignes obsolètes (base v2) ----
  try {
    const old = await db.query('SELECT id, attack, super FROM fighters');
    for (const r of old) {
      if (!fighterRowPlayable(r)) {
        await db.query('DELETE FROM fighters WHERE id = ?', [r.id]);
        console.log('[seed] fighter v2 obsolète supprimé :', r.id);
      }
    }
  } catch (err) { console.warn('[seed] nettoyage fighters :', err.message); }

  try {
    const maps = await db.query('SELECT id, name, data FROM maps');
    for (const m of maps) {
      if (!mapDataV3(m.data)) {
        await db.query('DELETE FROM maps WHERE id = ?', [m.id]);
        console.log('[seed] carte v2 obsolète supprimée :', m.name);
      }
    }
  } catch (err) { console.warn('[seed] nettoyage maps :', err.message); }

  // ---- 2) Fighters par défaut (insertion si absente — ne touche pas aux modifs admin) ----
  for (let i = 0; i < DEFAULT_FIGHTERS.length; i++) {
    const f = DEFAULT_FIGHTERS[i];
    try {
      await db.query(
        `INSERT INTO fighters (id, name, role, trophies, color, hp, speed, ammo, reload, scale, descr, attack, super, sort)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT (id) DO NOTHING`,
        [f.id, f.name, f.role, f.trophies, colorHex(f.color), f.hp, f.speed, f.ammo, f.reload,
         f.scale, f.desc, JSON.stringify(f.attack), JSON.stringify(f.super), i]);
    } catch (err) { console.warn(`[seed] fighter « ${f.id} » :`, err.message); }
  }

  // ---- 3) Carte « Bunker » par défaut : insérée si AUCUNE carte v3 valide en BDD ----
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
        ['Bienvenue dans le bunker !',
         'Nouvelle saison : 5 modes de jeu (survie solo, duo, trio, DM, TDM), boutique avec skins personnalisables, emotes, tags au sol, news et système d\u2019amis. Bonnes parties !',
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

  console.log('[seed] Base prête (fighters + carte).');
}
