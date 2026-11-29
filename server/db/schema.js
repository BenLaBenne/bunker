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

  S.push('CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);');
  S.push('CREATE INDEX IF NOT EXISTS idx_users_trophies ON users(trophies);');
  return S;
}

/** Migrations idempotentes : colonnes ajoutées après coup sur une base existante. */
export async function migrateColumns(db) {
  const has = async (table, col) => {
    if (db.dialect === 'postgres') {
      const rows = await db.query(
        `SELECT column_name FROM information_schema.columns WHERE table_name = ? AND column_name = ?`,
        [table, col]);
      return rows.length > 0;
    }
    const cols = await db.query(`PRAGMA table_info(${table})`);
    return cols.some(c => c.name === col);
  };
  const add = async (table, col, pgType, sqType) => {
    if (await has(table, col)) return;
    const sql = db.dialect === 'postgres'
      ? `ALTER TABLE ${table} ADD COLUMN ${col} ${pgType}`
      : `ALTER TABLE ${table} ADD COLUMN ${col} ${sqType}`;
    await db.exec(sql);
    console.log(`[db] migration : ${table}.${col} ajouté`);
  };
  // Base v2 existante → colonnes utilisées par la v3
  await add('matches', 'winner_id', 'INTEGER', 'INTEGER');
  await add('match_players', 'cubes', 'INTEGER DEFAULT 0', 'INTEGER DEFAULT 0');
  await add('match_players', 'rank', 'INTEGER DEFAULT 0', 'INTEGER DEFAULT 0');
  await add('users', 'season_trophies', 'INTEGER DEFAULT 0', 'INTEGER DEFAULT 0');
  await add('users', 'matches', 'INTEGER DEFAULT 0', 'INTEGER DEFAULT 0');
  // Route des Trophées : fighter sélectionné (persisté entre les sessions)
  await add('users', 'fighter', "TEXT DEFAULT 'ranger'", "TEXT DEFAULT 'ranger'");
}

/** Sauvegarde complète au boot. */
export async function runMigrations(db) {
  for (const sql of schemaStatements(db.dialect)) await db.exec(sql);
  await migrateColumns(db);
  console.log(`[db] Schéma prêt (${db.dialect})`);
}
