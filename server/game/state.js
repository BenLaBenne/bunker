// server/game/state.js — Ponts runtime entre le panneau admin (CRUD fighters /
// cartes) et le serveur de jeu. Les fonctions sont remplacées par GameServer
// au démarrage (évite les imports circulaires).
export const runtime = {
  refreshMaps: () => {}      // assigné par GameServer.startGameServer()
};
