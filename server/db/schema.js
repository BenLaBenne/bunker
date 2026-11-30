// server/db/schema.js — Schéma minimal compatible avec la base existante.
// Les tables obsolètes (clans, shop, quests…) déjà présentes dans la BDD de
// production ne sont pas supprimées : elles sont simplement ignorées.
// Migration automatique au démarrage (CREATE TABLE IF NOT EXISTS).

function table(dialect, name, sqliteCols, pgCols) {
  return `CREATE TABLE IF NOT EXISTS ${name} (${dialect === 'sqlite' ? sqliteCols : pgCols});`;
}

export function schemaStatements(dialect) {
  const S = [];
  const T = (name, sq, pg) => S.push(table(dialect, name, sq, pg));

  T('users',
    `id INTEGER PRIMARY KEY AUTOINCREMENT, uname TEXT UNIQUE NOT NULL,
     password_hash TEXT NOT NULL, is_admin INTEGER DEFAULT 0, banned INTEGER DEFAULT 0,
     suspended_until TEXT, created_at TEXT, last_login TEXT,
     level INTEGER DEFAULT 1, xp INTEGER DEFAULT 0, trophies INTEGER DEFAULT 0,
     season_trophies INTEGER DEFAULT 0, wins INTEGER DEFAULT 0, kills INTEGER DEFAULT 0,
     deaths INTEGER DEFAULT 0, matches INTEGER DEFAULT 0,
     coins INTEGER DEFAULT 500, settings TEXT DEFAULT '{}', lang TEXT DEFAULT 'fr'`,
    `id SERIAL PRIMARY KEY, uname VARCHAR(16) UNIQUE NOT NULL,
     password_hash TEXT NOT NULL, is_admin SMALLINT DEFAULT 0, banned SMALLINT DEFAULT 0,
     suspended_until TIMESTAMPTZ, created_at TIMESTAMPTZ, last_login TIMESTAMPTZ,
     level INTEGER DEFAULT 1, xp INTEGER DEFAULT 0, trophies INTEGER DEFAULT 0,
     season_trophies INTEGER DEFAULT 0, wins INTEGER DEFAULT 0, kills INTEGER DEFAULT 0,
     deaths INTEGER DEFAULT 0, matches INTEGER DEFAULT 0,
     coins INTEGER DEFAULT 500, settings TEXT DEFAULT '{}', lang VARCHAR(4) DEFAULT 'fr'`);

  T('sessions',
    `id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, created_at TEXT, expires_at TEXT`,
    `id VARCHAR(64) PRIMARY KEY, user_id INTEGER NOT NULL, created_at TIMESTAMPTZ, expires_at TIMESTAMPTZ`);

  T('matches',
    `id INTEGER PRIMARY KEY AUTOINCREMENT, mode TEXT DEFAULT 'showdown',
     started_at TEXT, ended_at TEXT, winner_id INTEGER, winners TEXT`,
    `id SERIAL PRIMARY KEY, mode VARCHAR(12) DEFAULT 'showdown',
     started_at TIMESTAMPTZ, ended_at TIMESTAMPTZ, winner_id INTEGER, winners TEXT`);

  T('match_players',
    `match_id INTEGER, user_id INTEGER, uname TEXT, is_bot INTEGER DEFAULT 0,
     kills INTEGER DEFAULT 0, deaths INTEGER DEFAULT 0, damage INTEGER DEFAULT 0,
     cubes INTEGER DEFAULT 0, rank INTEGER DEFAULT 0, survived_s INTEGER DEFAULT 0, won INTEGER DEFAULT 0,
     PRIMARY KEY (match_id, user_id)`,
    `match_id INTEGER, user_id INTEGER, uname VARCHAR(16), is_bot SMALLINT DEFAULT 0,
     kills INTEGER DEFAULT 0, deaths INTEGER DEFAULT 0, damage INTEGER DEFAULT 0,
     cubes INTEGER DEFAULT 0, rank INTEGER DEFAULT 0, survived_s INTEGER DEFAULT 0, won SMALLINT DEFAULT 0,
     PRIMARY KEY (match_id, user_id)`);

  T('fighters',
    `id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT DEFAULT '',
     trophies INTEGER DEFAULT 0, color TEXT DEFAULT '#4aa3ff',
     hp INTEGER DEFAULT 3600, speed INTEGER DEFAULT 220, ammo INTEGER DEFAULT 3,
     reload REAL DEFAULT 1.5, scale REAL DEFAULT 1, descr TEXT DEFAULT '',
     attack TEXT DEFAULT '{}', super TEXT DEFAULT '{}', sort INTEGER DEFAULT 0`,
    `id VARCHAR(16) PRIMARY KEY, name VARCHAR(24) NOT NULL, role VARCHAR(24) DEFAULT '',
     trophies INTEGER DEFAULT 0, color VARCHAR(9) DEFAULT '#4aa3ff',
     hp INTEGER DEFAULT 3600, speed INTEGER DEFAULT 220, ammo INTEGER DEFAULT 3,
     reload REAL DEFAULT 1.5, scale REAL DEFAULT 1, descr TEXT DEFAULT '',
     attack TEXT DEFAULT '{}', super TEXT DEFAULT '{}', sort INTEGER DEFAULT 0`);

  T('maps',
    `id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, data TEXT NOT NULL,
     published INTEGER DEFAULT 0, created_at TEXT, updated_at TEXT`,
    `id SERIAL PRIMARY KEY, name VARCHAR(32) NOT NULL, data TEXT NOT NULL,
     published SMALLINT DEFAULT 0, created_at TIMESTAMPTZ, updated_at TIMESTAMPTZ`);

  // ---- Boutique : skins/emotes/tags + dessins personnalisés (éditeur pixel) ----
  T('drawings',
    `id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, kind TEXT NOT NULL,
     name TEXT DEFAULT '', data TEXT NOT NULL, created_at TEXT`,
    `id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL, kind VARCHAR(8) NOT NULL,
     name VARCHAR(24) DEFAULT '', data TEXT NOT NULL, created_at TIMESTAMPTZ`);

  // ---- News (posts admin, notifications pour tous) ----
  T('news',
    `id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, body TEXT DEFAULT '',
     author TEXT DEFAULT '', created_at TEXT`,
    `id SERIAL PRIMARY KEY, title VARCHAR(64) NOT NULL, body TEXT DEFAULT '',
     author VARCHAR(16) DEFAULT '', created_at TIMESTAMPTZ`);

  // ---- Amis (statut : pending = demande émise par user_id, accepted) ----
  T('friends',
    `user_id INTEGER, friend_id INTEGER, status TEXT DEFAULT 'pending', created_at TEXT,
     PRIMARY KEY (user_id, friend_id)`,
    `user_id INTEGER, friend_id INTEGER, status VARCHAR(12) DEFAULT 'pending', created_at TIMESTAMPTZ,
     PRIMARY KEY (user_id, friend_id)`);

  // ---- Textures admin (overrides : teinte + pixel art, clé = id de texture) ----
  T('textures',
    `key TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at TEXT`,
    `key VARCHAR(32) PRIMARY KEY, data TEXT NOT NULL, updated_at TIMESTAMPTZ`);

  S.push('CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);');
  S.push('CREATE INDEX IF NOT EXISTS idx_users_trophies ON users(trophies);');
  S.push('CREATE INDEX IF NOT EXISTS idx_maps_published ON maps(published);');
  S.push('CREATE INDEX IF NOT EXISTS idx_drawings_user ON drawings(user_id);');
  S.push('CREATE INDEX IF NOT EXISTS idx_friends_friend ON friends(friend_id);');
  return S;
}

/** Vérifie au boot que chaque table « recréable » est UTILISABLE : le SELECT
 *  porte sur ses colonnes clés → détecte une table absente OU à la structure
 *  incompatible (base v2 partielle). La table cassée est reconstruite au
 *  format v3 puis re-remplie par le seed. Ces tables ne portent que des
 *  données recréables — JAMAIS users / fighters / maps (gérées par les
 *  migrations de colonnes / reconstruction maps). */
export async function verifyTables(db) {
  const REBUILDABLE = {
    sessions: ['id', 'user_id', 'expires_at'],
    match_players: ['match_id', 'user_id', 'kills', 'rank'],
    drawings: ['id', 'user_id', 'kind', 'data'],
    news: ['id', 'title', 'body'],
    friends: ['user_id', 'friend_id', 'status'],
    textures: ['key', 'data']
  };
  for (const [t, cols] of Object.entries(REBUILDABLE)) {
    let broken = null;
    try { await db.query(`SELECT ${cols.join(', ')} FROM ${t} LIMIT 1`); }
    catch (e) { broken = `sonde: ${e.code || '?'} ${String(e.message || e).slice(0, 90)}`; }
    if (!broken) continue;
    console.warn(`[db] table « ${t} » inutilisable (${broken}) → reconstruction`);
    try {
      await db.exec(`DROP TABLE IF EXISTS ${t}`);
      const create = schemaStatements(db.dialect)
        .find(sql => sql.startsWith(`CREATE TABLE IF NOT EXISTS ${t} `));
      if (create) await db.exec(create);
      const idx = schemaStatements(db.dialect)
        .find(sql => sql.includes(`ON ${t}(`));
      if (idx) await db.exec(idx);
      console.log(`[db] table « ${t} » reconstruite (v3)`);
    } catch (e) {
      console.warn(`[db] reconstruction ${t} impossible (sera retentée au boot) :`, e.message);
    }
  }
}

/** Migrations idempotentes : chaque table passe à la forme v3 quelle que soit sa
 *  structure de départ (base v2 avec l'ancienne table `fighters`, déploiement
 *  partiel…). Une colonne déjà présente n'est jamais touchée ; une erreur sur
 *  une colonne n'arrête jamais le démarrage. */
export async function migrateColumns(db) {
  const has = async (table, col) => {
    if (db.dialect === 'postgres') {
      const rows = await db.query(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = current_schema() AND table_name = ? AND column_name = ?`,
        [table, col]);
      return rows.length > 0;
    }
    const cols = await db.query(`PRAGMA table_info(${table})`);
    return cols.some(c => c.name === col);
  };
  // Forme v3 COMPLÈTE de chaque table : [table, colonne, type PG, type SQLite].
  // La base v2 de production possède déjà users/sessions/matches/match_players/
  // fighters/maps avec des structures anciennes → chaque colonne manquante est
  // ajoutée ici au boot (ALTER TABLE ADD COLUMN), sans jamais supprimer de données.
  const COLS = [
    // users (base v2 déjà riche ; `fighter` = sélection persistée, route des Trophées)
    ['users', 'fighter', "TEXT DEFAULT 'fusion'", "TEXT DEFAULT 'fusion'"],
    ['users', 'is_admin', 'SMALLINT DEFAULT 0', 'INTEGER DEFAULT 0'],
    ['users', 'banned', 'SMALLINT DEFAULT 0', 'INTEGER DEFAULT 0'],
    ['users', 'suspended_until', 'TIMESTAMPTZ', 'TEXT'],
    ['users', 'created_at', 'TIMESTAMPTZ', 'TEXT'],
    ['users', 'last_login', 'TIMESTAMPTZ', 'TEXT'],
    ['users', 'level', 'INTEGER DEFAULT 1', 'INTEGER DEFAULT 1'],
    ['users', 'xp', 'INTEGER DEFAULT 0', 'INTEGER DEFAULT 0'],
    ['users', 'trophies', 'INTEGER DEFAULT 0', 'INTEGER DEFAULT 0'],
    ['users', 'season_trophies', 'INTEGER DEFAULT 0', 'INTEGER DEFAULT 0'],
    ['users', 'wins', 'INTEGER DEFAULT 0', 'INTEGER DEFAULT 0'],
    ['users', 'kills', 'INTEGER DEFAULT 0', 'INTEGER DEFAULT 0'],
    ['users', 'deaths', 'INTEGER DEFAULT 0', 'INTEGER DEFAULT 0'],
    ['users', 'matches', 'INTEGER DEFAULT 0', 'INTEGER DEFAULT 0'],
    ['users', 'coins', 'INTEGER DEFAULT 500', 'INTEGER DEFAULT 500'],
    ['users', 'settings', "TEXT DEFAULT '{}'", "TEXT DEFAULT '{}'"],
    ['users', 'lang', "VARCHAR(4) DEFAULT 'fr'", "TEXT DEFAULT 'fr'"],
    // users — cosmétiques boutique (skin équipé, chapeau, tags au sol, emotes, inventaire)
    ['users', 'skin', "VARCHAR(32) DEFAULT 'default'", "TEXT DEFAULT 'default'"],
    ['users', 'hat', "VARCHAR(32) DEFAULT 'none'", "TEXT DEFAULT 'none'"],
    ['users', 'tag', "VARCHAR(32) DEFAULT ''", "TEXT DEFAULT ''"],
    ['users', 'tags', "TEXT DEFAULT '[]'", "TEXT DEFAULT '[]'"],
    ['users', 'emotes', "TEXT DEFAULT '[]'", "TEXT DEFAULT '[]'"],
    ['users', 'inventory', "TEXT DEFAULT '[]'", "TEXT DEFAULT '[]'"],
    // sessions
    ['sessions', 'created_at', 'TIMESTAMPTZ', 'TEXT'],
    ['sessions', 'expires_at', 'TIMESTAMPTZ', 'TEXT'],
    // matches
    ['matches', 'mode', "VARCHAR(12) DEFAULT 'showdown'", "TEXT DEFAULT 'showdown'"],
    ['matches', 'started_at', 'TIMESTAMPTZ', 'TEXT'],
    ['matches', 'ended_at', 'TIMESTAMPTZ', 'TEXT'],
    ['matches', 'winner_id', 'INTEGER', 'INTEGER'],
    ['matches', 'winners', 'TEXT', 'TEXT'],
    // match_players
    ['match_players', 'uname', 'VARCHAR(16)', 'TEXT'],
    ['match_players', 'is_bot', 'SMALLINT DEFAULT 0', 'INTEGER DEFAULT 0'],
    ['match_players', 'kills', 'INTEGER DEFAULT 0', 'INTEGER DEFAULT 0'],
    ['match_players', 'deaths', 'INTEGER DEFAULT 0', 'INTEGER DEFAULT 0'],
    ['match_players', 'damage', 'INTEGER DEFAULT 0', 'INTEGER DEFAULT 0'],
    ['match_players', 'cubes', 'INTEGER DEFAULT 0', 'INTEGER DEFAULT 0'],
    ['match_players', 'rank', 'INTEGER DEFAULT 0', 'INTEGER DEFAULT 0'],
    ['match_players', 'survived_s', 'INTEGER DEFAULT 0', 'INTEGER DEFAULT 0'],
    ['match_players', 'won', 'SMALLINT DEFAULT 0', 'INTEGER DEFAULT 0'],
    // fighters — la table v2 (rust/brick/volt…) n'a AUCUNE de ces colonnes v3
    ['fighters', 'name', "VARCHAR(24) DEFAULT 'Fighter'", "TEXT DEFAULT 'Fighter'"],
    ['fighters', 'role', "VARCHAR(24) DEFAULT ''", "TEXT DEFAULT ''"],
    ['fighters', 'trophies', 'INTEGER DEFAULT 0', 'INTEGER DEFAULT 0'],
    ['fighters', 'color', "VARCHAR(9) DEFAULT '#4aa3ff'", "TEXT DEFAULT '#4aa3ff'"],
    ['fighters', 'hp', 'INTEGER DEFAULT 3600', 'INTEGER DEFAULT 3600'],
    ['fighters', 'speed', 'INTEGER DEFAULT 220', 'INTEGER DEFAULT 220'],
    ['fighters', 'ammo', 'INTEGER DEFAULT 3', 'INTEGER DEFAULT 3'],
    ['fighters', 'reload', 'REAL DEFAULT 1.5', 'REAL DEFAULT 1.5'],
    ['fighters', 'scale', 'REAL DEFAULT 1', 'REAL DEFAULT 1'],
    ['fighters', 'descr', "TEXT DEFAULT ''", "TEXT DEFAULT ''"],
    ['fighters', 'attack', "TEXT DEFAULT '{}'", "TEXT DEFAULT '{}'"],
    ['fighters', 'super', "TEXT DEFAULT '{}'", "TEXT DEFAULT '{}'"],
    ['fighters', 'power', "TEXT DEFAULT '{}'", "TEXT DEFAULT '{}'"],
    ['fighters', 'sort', 'INTEGER DEFAULT 0', 'INTEGER DEFAULT 0'],
    // maps
    ['maps', 'name', 'VARCHAR(32)', 'TEXT'],
    ['maps', 'data', 'TEXT', 'TEXT'],
    ['maps', 'published', 'SMALLINT DEFAULT 0', 'INTEGER DEFAULT 0'],
    ['maps', 'created_at', 'TIMESTAMPTZ', 'TEXT'],
    ['maps', 'updated_at', 'TIMESTAMPTZ', 'TEXT'],
    // drawings (boutique : skins/tags dessinés par les joueurs)
    ['drawings', 'name', "VARCHAR(24) DEFAULT ''", "TEXT DEFAULT ''"],
    ['drawings', 'data', 'TEXT', 'TEXT'],
    ['drawings', 'created_at', 'TIMESTAMPTZ', 'TEXT']
  ];
  for (const [t, c, pg, sq] of COLS) {
    try {
      if (await has(t, c)) continue;
      await db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${db.dialect === 'postgres' ? pg : sq}`);
      console.log(`[db] migration : ${t}.${c} ajouté`);
    } catch (err) {
      // 42701 = duplicate column (déploiements concurrents) — sinon on logue et on continue
      if (err && err.code !== '42701') console.warn(`[db] migration ${t}.${c} ignorée :`, err.message);
    }
  }
}

/** La table `maps` v2 de production a une PK `id VARCHAR(32)` SANS valeur par
 *  défaut : tout INSERT v3 (id omis) échoue avec une violation NOT NULL →
 *  SERVER_ERROR dans le panneau admin. Si le type d'id n'est pas entier, on
 *  reconstruit la table au format v3 en une seule transaction (les lignes au
 *  format v3 sont conservées ; les lignes v2 seront nettoyées par le seed). */
async function rebuildMapsIfLegacy(db) {
  let legacy = false;
  try {
    if (db.dialect === 'postgres') {
      const rows = await db.query(
        `SELECT data_type FROM information_schema.columns
         WHERE table_schema = current_schema() AND table_name = 'maps' AND column_name = 'id'`);
      legacy = rows.length > 0 && String(rows[0].data_type).toLowerCase() !== 'integer';
    } else {
      const cols = await db.query('PRAGMA table_info(maps)');
      const idCol = cols.find(c => c.name === 'id');
      legacy = !!idCol && String(idCol.type || '').toUpperCase() !== 'INTEGER';
    }
  } catch (err) { console.warn('[db] inspection maps.id :', err.message); return; }
  if (!legacy) return;
  try {
    const before = await db.query('SELECT COUNT(*) AS c FROM maps');
    const n = Number(before[0] && before[0].c) || 0;
    if (db.dialect === 'postgres') {
      await db.exec(`
        DROP TABLE IF EXISTS maps_rebuild;
        CREATE TABLE maps_rebuild (
          id SERIAL PRIMARY KEY, name VARCHAR(32) NOT NULL, data TEXT NOT NULL,
          published SMALLINT DEFAULT 0, created_at TIMESTAMPTZ, updated_at TIMESTAMPTZ);
        INSERT INTO maps_rebuild (name, data, published, created_at, updated_at)
          SELECT name, data, published, created_at, updated_at FROM maps
          WHERE id ~ '^[0-9]+$' AND name IS NOT NULL AND data IS NOT NULL;
        DROP TABLE maps;
        ALTER TABLE maps_rebuild RENAME TO maps;
        CREATE INDEX IF NOT EXISTS idx_maps_published ON maps(published);`);
    } else {
      await db.exec(`
        DROP TABLE IF EXISTS maps_rebuild;
        CREATE TABLE maps_rebuild (
          id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, data TEXT NOT NULL,
          published INTEGER DEFAULT 0, created_at TEXT, updated_at TEXT);
        INSERT INTO maps_rebuild (name, data, published, created_at, updated_at)
          SELECT name, data, published, created_at, updated_at FROM maps
          WHERE id GLOB '[0-9]*' AND name IS NOT NULL AND data IS NOT NULL;
        DROP TABLE maps;
        ALTER TABLE maps_rebuild RENAME TO maps;
        CREATE INDEX IF NOT EXISTS idx_maps_published ON maps(published);`);
    }
    console.log(`[db] migration : table « maps » reconstruite (id ${db.dialect === 'postgres' ? 'SERIAL' : 'AUTOINCREMENT'}, ${n} ligne(s) avant)`);
  } catch (err) { console.warn('[db] reconstruction maps impossible (table conservée) :', err.message); }
}

/** Sauvegarde complète au boot. Chaque instruction est tolérante aux pannes :
 *  une instruction qui échoue (table cassée à réparer, déploiement concurrent…)
 *  n'interrompt JAMAIS le démarrage — verifyTables() répare juste après. */
export async function runMigrations(db) {
  for (const sql of schemaStatements(db.dialect)) {
    try { await db.exec(sql); }
    catch (err) { console.warn('[db] schéma (ignoré) :', String(err.message || err).slice(0, 110)); }
  }
  await rebuildMapsIfLegacy(db);
  await migrateColumns(db);
  // Réparation : une table recréable cassée/absente est reconstruite AVANT le
  // seed (le seed re-remplit news de bienvenue / capacités si nécessaire).
  await verifyTables(db);
  console.log(`[db] Schéma prêt (${db.dialect})`);
}
