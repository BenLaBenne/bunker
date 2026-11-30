// scripts/test_migration_v2.js — Reproduit l'état EXACT de la base v2 de
// production (ancienne table `fighters` sans role/attack/super, ancienne table
// `maps` au format 2, users sans colonne `fighter`) puis exécute le boot
// OXIDE v2 (migrations + seed + roster de CAPACITÉS) et vérifie la montée.
import { DatabaseSync } from 'node:sqlite';

const FILE = process.argv[2] || '/tmp/bunker_v2_sim.db';
for (const suffix of ['', '-wal', '-shm']) {
  try { await import('node:fs').then(fs => fs.unlinkSync(FILE + suffix)); } catch {}
}

// ---- Reconstruction de la base v2 (structure + lignes d'époque) ----
const v2 = new DatabaseSync(FILE);
v2.exec('PRAGMA journal_mode = WAL;');
v2.exec(`
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT, uname TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL, is_admin INTEGER DEFAULT 0, banned INTEGER DEFAULT 0,
  suspended_until TEXT, created_at TEXT, last_login TEXT,
  level INTEGER DEFAULT 1, xp INTEGER DEFAULT 0, trophies INTEGER DEFAULT 0,
  season_trophies INTEGER DEFAULT 0, wins INTEGER DEFAULT 0, kills INTEGER DEFAULT 0,
  deaths INTEGER DEFAULT 0, matches INTEGER DEFAULT 0,
  coins INTEGER DEFAULT 500, settings TEXT DEFAULT '{}', lang TEXT DEFAULT 'fr'
);
CREATE TABLE sessions (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, created_at TEXT, expires_at TEXT);
CREATE TABLE matches (id INTEGER PRIMARY KEY AUTOINCREMENT, mode TEXT DEFAULT 'showdown',
  started_at TEXT, ended_at TEXT, winner_id INTEGER, winners TEXT);
CREATE TABLE match_players (match_id INTEGER, user_id INTEGER, uname TEXT, is_bot INTEGER DEFAULT 0,
  kills INTEGER DEFAULT 0, deaths INTEGER DEFAULT 0, damage INTEGER DEFAULT 0,
  cubes INTEGER DEFAULT 0, rank INTEGER DEFAULT 0, survived_s INTEGER DEFAULT 0, won INTEGER DEFAULT 0,
  PRIMARY KEY (match_id, user_id));
CREATE TABLE fighters (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, name_en TEXT, description TEXT, description_en TEXT,
  rarity TEXT DEFAULT 'commun', price INTEGER DEFAULT 0, currency TEXT DEFAULT 'coins',
  hp INTEGER DEFAULT 100, speed REAL DEFAULT 4, damage INTEGER DEFAULT 12,
  attack_type TEXT DEFAULT 'ranged', attack_range REAL DEFAULT 4, attack_cooldown REAL DEFAULT 0.6,
  special TEXT DEFAULT '', special_cd REAL DEFAULT 8, repair_mult REAL DEFAULT 1,
  published INTEGER DEFAULT 1, sort INTEGER DEFAULT 0
);
CREATE TABLE maps (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, name_en TEXT, description TEXT, description_en TEXT,
  data TEXT NOT NULL, published INTEGER DEFAULT 1, created_at TEXT, updated_at TEXT
);
CREATE TABLE shop_items (id TEXT PRIMARY KEY, name TEXT);
CREATE TABLE clans (id INTEGER PRIMARY KEY, name TEXT);
`);

const bcrypt = (await import('bcryptjs')).default;
const hash = await bcrypt.hash('pass1234', 10);
v2.prepare(`INSERT INTO users (uname, password_hash, is_admin, created_at, trophies, wins)
            VALUES (?,?,1,?,?,?)`).run('V2Admin', hash, '2026-01-01', 120, 7);
v2.prepare(`INSERT INTO users (uname, password_hash, created_at, trophies)
            VALUES (?,?,?,?)`).run('JoueurV2', hash, '2026-01-02', 42);
v2.prepare(`INSERT INTO fighters (id, name, name_en, description, description_en, rarity, price,
            currency, hp, speed, damage, attack_type, attack_range, attack_cooldown, special,
            special_cd, repair_mult, published, sort)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
  .run('rust', 'Rust', 'Rust', 'Éclaireur', 'Scout', 'commun', 0, 'coins', 90, 4.2, 12,
       'ranged', 4.2, 0.55, 'dash', 7, 1, 1, 1);
v2.prepare(`INSERT INTO fighters (id, name, name_en, description, description_en, rarity, price,
            currency, hp, speed, damage, attack_type, attack_range, attack_cooldown, special,
            special_cd, repair_mult, published, sort)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
  .run('brick', 'Brick', 'Brick', 'Maçon', 'Mason', 'commun', 0, 'coins', 130, 3.2, 24,
       'ranged', 3.6, 0.9, 'shield', 12, 1, 1, 2);
v2.prepare(`INSERT INTO maps (id, name, name_en, description, description_en, data, published,
            created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)`)
  .run('bunker_a7', 'Bunker A-7', 'Bunker A-7', 'Carte v2', 'v2 map',
       JSON.stringify({ format: 2, width: 40, height: 40, floor: 1, wallsLines: [[2, 2, 10, 1]] }),
       1, '2026-01-01', '2026-01-01');
v2.close();
console.log('[sim] base v2 reconstruite :', FILE);

// ---- Boot OXIDE v2 complet contre cette base ----
process.env.DB_DRIVER = 'sqlite';
process.env.SQLITE_FILE = FILE;
process.env.ADMIN_USERNAME = 'V2Admin';
process.env.ADMIN_PASSWORD = 'pass1234';
const { createDb, db } = await import('../server/db/index.js');
const { runMigrations } = await import('../server/db/schema.js');
const { seed } = await import('../server/db/seed.js');
const { loadCapacities, CAPACITIES, DEFAULT_CAPACITIES } = await import('../server/game/capacities.js');

await createDb();
await runMigrations(db);
await seed(db);
const roster = await loadCapacities(db);

let fails = 0;
const check = (label, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${extra ? ' — ' + extra : ''}`);
  if (!cond) fails++;
};

// users : colonne fighter ajoutée, comptes v2 conservés, réaffectés à « fusion »
const users = await db.query('SELECT uname, is_admin, fighter, trophies FROM users ORDER BY id');
check('users conservés (2)', users.length === 2, users.map(u => u.uname).join(', '));
check('users.fighter réaffecté à fusion', users.every(u => (u.fighter || '') === 'fusion'));
check('V2Admin toujours admin', users.some(u => u.uname === 'V2Admin' && Number(u.is_admin) === 1));

// fighters (capacités) : lignes v2 remplacées par le roster OXIDE v2
const frows = await db.query('SELECT id FROM fighters ORDER BY sort, id');
check('capacités = 7 defaults v2', frows.length === 7,
  frows.map(f => f.id).join(', '));
check('lignes v2 supprimées', !frows.some(f => ['rust', 'brick', 'volt', 'mole', 'wraith'].includes(f.id)));
check('roster chargé = 7', roster.length === 7 && CAPACITIES.length === 7);
check('roster : ids + stats uniques (pouvoirs)',
  roster.every(c => c.attack && c.power && !c.super && c.hp >= 800 && c.speed >= 140) &&
  new Set(roster.map(c => c.id)).size === 7);
check('set par défaut présent', DEFAULT_CAPACITIES.every(c => frows.some(f => f.id === c.id)),
  DEFAULT_CAPACITIES.map(c => c.id).join(', '));
check('admin env promu (pas de doublon)', frows.length === 7 && users.length === 2);

// maps : ligne v2 supprimée, Bunker seedé et publiée
const mrows = await db.query('SELECT name, data, published FROM maps');
const dataOk = mrows.length === 1 && mrows[0].name === 'Bunker' && Number(mrows[0].published) === 1;
const parsed = dataOk ? JSON.parse(mrows[0].data) : null;
check('maps = 1 carte « Bunker » publiée', dataOk, mrows.map(m => m.name).join(', '));
check('carte v2 : murs intérieurs + caisses',
  !!parsed && parsed.walls.length > 4 && parsed.crates.length > 0,
  parsed ? `${parsed.walls.length} murs / ${parsed.crates.length} caisses` : '');
check('carte v2 « Bunker A-7 » supprimée', mrows.length === 1 && mrows[0].name === 'Bunker');

// table textures (admin) : créée par migration
const trows = await db.query(`SELECT name FROM sqlite_master WHERE type='table' AND name='textures'`);
check('table textures créée', trows.length === 1);

// ré-idempotence : second boot sans dégât
await seed(db);
const frows2 = await db.query('SELECT id FROM fighters');
const mrows2 = await db.query('SELECT id FROM maps');
check('seed ré-idempotent (7 capacités / 1 map)', frows2.length === 7 && mrows2.length === 1);

console.log(fails === 0 ? '\n[sim] TOUS LES TESTS PASSENT' : `\n[sim] ${fails} ÉCHEC(S)`);
process.exit(fails === 0 ? 0 : 1);
