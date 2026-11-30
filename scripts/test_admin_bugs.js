// scripts/test_admin_bugs.js — Vérifie les 2 correctifs admin :
//   1. Table maps v2 (PK `id TEXT/ VARCHAR` SANS défaut, comme en production PG)
//      → reconstruite au boot → INSERT/UPDATE/DELETE/PUBLISH du panneau admin OK.
//   2. Fighter : ID slugifié côté serveur (« Gunner-2 », « le tank », « É-clair »
//      acceptés) + codes d'erreur granulaires (BAD_ID / BAD_NAME / BAD_ATTACK / BAD_SUPER).
import { DatabaseSync } from 'node:sqlite';
import { createDb, db } from '../server/db/index.js';
import { runMigrations } from '../server/db/schema.js';
import { upsertCapacity, loadCapacities } from '../server/game/capacities.js';
import { finalizeMap } from '../server/game/map.js';
import { runtime } from '../server/game/state.js';

const FILE = '/tmp/bunker_adminbug.db';
for (const s of ['', '-wal', '-shm']) { try { (await import('node:fs')).unlinkSync(FILE + s); } catch {} }

// ---- Table maps EXACTEMENT comme la v2 de production (PK texte, PAS de défaut) ----
const pre = new DatabaseSync(FILE);
pre.exec(`
CREATE TABLE maps (
  id TEXT PRIMARY KEY NOT NULL, name TEXT, name_en TEXT, description TEXT, description_en TEXT,
  data TEXT, published INTEGER DEFAULT 0, created_at TEXT, updated_at TEXT
);
INSERT INTO maps (id, name, data, published, created_at, updated_at)
  VALUES ('bunker_a7', 'Bunker A-7', '{}', 1, '2026-01-01', '2026-01-01');
`);
pre.close();

process.env.DB_DRIVER = 'sqlite';
process.env.SQLITE_FILE = FILE;
await createDb();
await runMigrations(db);
{ const { seed } = await import('../server/db/seed.js'); await seed(db); }

let fails = 0;
const check = (label, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${extra ? ' — ' + extra : ''}`);
  if (!cond) fails++;
};

console.log('=== FIX 1 : POST map sur l\'ancienne table v2 ===');
const cols = await db.query('PRAGMA table_info(maps)');
const idType = String((cols.find(c => c.name === 'id') || {}).type || '');
check('maps.id reconstruit en INTEGER', idType.toUpperCase() === 'INTEGER', 'type=' + idType);

const saveMap = async (name, id) => {
  const norm = finalizeMap({ name, walls: [[500, 500, 120, 30]], bushes: [[700, 700, 120, 90]], crates: [{ x: 900, y: 900, cubes: 1 }] });
  const json = JSON.stringify({ world: norm.world, walls: norm.walls, bushes: norm.bushes, crates: norm.crates });
  const nowIso = new Date().toISOString();
  if (id) {
    await db.query('UPDATE maps SET name = ?, data = ?, updated_at = ? WHERE id = ?', [name, json, nowIso, id]);
  } else {
    await db.query('INSERT INTO maps (name, data, published, created_at, updated_at) VALUES (?,?,0,?,?)', [name, json, nowIso, nowIso]);
  }
};
try { await saveMap('TestMap'); check('INSERT map sans id (nouvelle carte)', true); }
catch (err) { check('INSERT map sans id (nouvelle carte)', false, err.message); }

const rows = await db.query('SELECT id, name, data FROM maps ORDER BY id');
check('carte « Bunker A-7 » v2 écartée, nouvelle carte présente', rows.length >= 1 && !rows.some(r => r.name === 'Bunker A-7'),
  rows.map(r => `${r.id}:${r.name}`).join(', '));
const newMap = rows.find(r => r.name === 'TestMap');
if (newMap) {
  try { await saveMap('TestMapRenommee', newMap.id); check('UPDATE map par id', true); }
  catch (err) { check('UPDATE map par id', false, err.message); }
  try {
    await db.query('UPDATE maps SET published = 1, updated_at = ? WHERE id = ?', [new Date().toISOString(), newMap.id]);
    check('PUBLISH map par id', true);
  } catch (err) { check('PUBLISH map par id', false, err.message); }
  try {
    await db.query('DELETE FROM maps WHERE id = ?', [newMap.id]);
    check('DELETE map par id', true);
  } catch (err) { check('DELETE map par id', false, err.message); }
} else check('carte de test trouvée pour UPDATE/PUBLISH/DELETE', false);

console.log('=== FIX 2 : POST capacité (ids réels saisis par un admin) ===');
const payload = (id) => ({
  id, name: 'GUNNER', role: 'Test', trophies: 0, color: '#ff6ea0',
  hp: 3400, speed: 220, ammo: 3, reload: 1.5, scale: 1, descr: 'test',
  attack: { kind: 'single', name: 'Attaque', dmg: 520, pellets: 1, spread: 0.05, speed: 860, range: 620, cd: 0.45, r: 12, radius: 95, arc: 1.3 },
  super: { kind: 'barrage', name: 'SUPER', dmg: 500, pellets: 7, spread: 0.18, speed: 950, range: 660, r: 12, dist: 420, radius: 160, charge: 6000, descr: '' }
});
for (const [id, expected] of [['gunner_2', 'gunner_2'], ['Gunner-2', 'gunner_2'], ['le tank', 'le_tank'],
                              ['É-clair', 'e_clair'], ['  SNIPER  ', 'sniper']]) {
  const out = await upsertCapacity(db, payload(id));
  const got = out.capacity ? out.capacity.id : out.error;
  check(`id="${id}" → ${expected}`, got === expected, 'reçu : ' + got);
}
const bad = await upsertCapacity(db, payload(''));
check('id vide → BAD_ID (code précis)', bad.error === 'BAD_ID', bad.error);
const noAtk = await upsertCapacity(db, { ...payload('x2'), name: 'XY', attack: { kind: 'wrong' } });
check('attack invalide → BAD_ATTACK', noAtk.error === 'BAD_ATTACK', noAtk.error);

const roster = await loadCapacities(db);
check('roster rechargé avec les ajouts (6 seed + 4 ajouts)', roster.length === 10,
  roster.map(f => f.id).join(', '));

console.log(fails === 0 ? '\nTOUS LES CORRECTIFS VERIFIES' : `\n${fails} ÉCHEC(S)`);
process.exit(fails === 0 ? 0 : 1);
