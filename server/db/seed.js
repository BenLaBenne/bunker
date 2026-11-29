// server/db/seed.js — Seed idempotent au boot : fighters par défaut (table
// `fighters`), carte « Bunker » publiée (table `maps`), compte admin depuis
// les variables d'environnement (ADMIN_USERNAME & ADMIN_PASSWORD).
import { db } from './index.js';
import { DEFAULT_FIGHTERS, colorHex } from '../game/fighters.js';
import { buildDefaultMap } from '../game/map.js';

const nowIso = () => new Date().toISOString();

export async function seed() {
  // ---- Fighters par défaut (insertion si absente — ne touche pas aux modifs admin) ----
  for (let i = 0; i < DEFAULT_FIGHTERS.length; i++) {
    const f = DEFAULT_FIGHTERS[i];
    await db.query(
      `INSERT INTO fighters (id, name, role, trophies, color, hp, speed, ammo, reload, scale, descr, attack, super, sort)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT (id) DO NOTHING`,
      [f.id, f.name, f.role, f.trophies, colorHex(f.color), f.hp, f.speed, f.ammo, f.reload,
       f.scale, f.desc, JSON.stringify(f.attack), JSON.stringify(f.super), i]);
  }

  // ---- Carte par défaut publiée (une seule fois ; l'admin peut l'éditer) ----
  const maps = await db.query('SELECT id FROM maps LIMIT 1');
  if (!maps.length) {
    const m = buildDefaultMap();
    await db.query(
      `INSERT INTO maps (name, data, published, created_at, updated_at) VALUES (?,?,1,?,?)`,
      [m.name, JSON.stringify({ world: m.world, walls: m.walls, bushes: m.bushes, crates: m.crates }),
       nowIso(), nowIso()]);
    console.log('[seed] carte « ' + m.name + ' » créée et publiée');
  }

  // ---- Compte admin via variables d'environnement (optionnel) ----
  if (process.env.ADMIN_USERNAME && process.env.ADMIN_PASSWORD) {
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
  }

  console.log('[seed] Base prête (fighters + carte).');
}
