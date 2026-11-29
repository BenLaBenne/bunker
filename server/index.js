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
import { loadFighters } from './game/fighters.js';
import { startGameServer } from './game/GameServer.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

async function main() {
  await createDb();
  await runMigrations(db);
  await seed(db);            // fighters + carte par défaut + admin env (idempotent)
  await loadFighters(db);    // roster actif depuis la BDD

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
    console.log(`[bunker] Serveur prêt sur :${env.PORT} (${env.DB_DRIVER})`);
  });

  startGameServer(httpServer);
}

main().catch(err => {
  console.error('[bunker] Fatal au démarrage :', err);
  process.exit(1);
});
