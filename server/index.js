// server/index.js — Point d'entrée : Express (statique + API auth) + WebSocket (jeu).
import path from 'node:path';
import express from 'express';
import { env } from './env.js';
import { createDb, db } from './db/index.js';
import { runMigrations } from './db/schema.js';
import { seed } from './db/seed.js';
import { attachUser } from './auth.js';
import { apiRoutes } from './routes.js';
import { adminRoutes } from './admin.js';
import { loadCapacities } from './game/capacities.js';
import { startGameServer } from './game/GameServer.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

async function main() {
  await createDb();
  await runMigrations(db);
  // Seed & roster : jamais fatals — le jeu démarre toujours avec les defaults
  // (DEFAULT_CAPACITIES / carte Bunker) même si la BDD est dans un état inattendu.
  try { await seed(db); }
  catch (err) { console.warn('[oxide] seed en échec (défauts utilisés) :', err.message); }
  try { await loadCapacities(db); }
  catch (err) { console.warn('[oxide] roster BDD illisible (defaults utilisés) :', err.message); }

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '256kb' }));
  app.use(attachUser);

  app.use('/api/admin', adminRoutes());
  app.use('/api', apiRoutes());

  // Fichiers statiques du client (PWA) : public/ à la racine + modules /src
  app.use('/src', express.static(path.join(ROOT, 'src'), { maxAge: 0 }));
  app.use(express.static(path.join(ROOT, 'public'), { maxAge: env.IS_PROD ? '1h' : 0 }));

  const httpServer = app.listen(env.PORT, () => {
    console.log(`[oxide] Serveur prêt sur :${env.PORT} (${env.DB_DRIVER})`);
  });

  startGameServer(httpServer);
}

main().catch(err => {
  console.error('[oxide] Fatal au démarrage :', err);
  process.exit(1);
});
