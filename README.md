# BUNKER — Survival showdown 2D (PWA)

Showdown survival multijoueur façon **BrawlStars** : 10 combattants sur une carte
Bunker, une zone de radium qui se referme, des cubes de puissance — **le dernier
debout gagne**. Pas assez de joueurs ? La partie se complète automatiquement
avec des bots. Jouable **PC et mobile** (choix des contrôles dans PARAMS).

## Gameplay

| Élément | Valeur |
|---|---|
| Mode | Showdown solo : 10 combattants (humains + bots) |
| Arme | Fusil à pompe — 5 plombs, 3 munitions, rechargement 1,8 s |
| Toucher | Hitbox généreuse (43 px), **aim assist serveur** (cône 26° + anticipation) et **auto-visée** sur mobile |
| Super | Grenade explosive chargée en infligeant 6 000 dégâts |
| Zone | Radium qui se referme dès 40 s (300 → 900 dégâts/s) |
| Cubes | Caisse cassée = +1 cube (+400 PV max, +8 % dégâts) ; les morts lâchent les leurs |
| Buissons | Se cacher, révélé si un ennemi s'approche à moins de 150 px |
| Régénération | 3 s sans dégâts puis 14 % PV/s |
| Durée | ~1 à 2 min |

## Contrôles

- **PC** : ZQSD/WASD déplacer · souris viser · clic (maintenu) tirer · **E** ou clic droit : SUPER
- **Mobile** : joystick gauche déplacer · tap **TIR** = auto-visée · glisser à droite = viser puis lâcher pour tirer · bouton SUPER
- Le mode est **auto-détecté** et forçable dans PARAMS (Contrôles : Auto / PC / Mobile).

## Architecture

```
server/            Node 20+ autoritaire
  index.js         Express (statique + /api) + WebSocket /ws
  routes.js        Auth HTTP (uname & pword, bcrypt, cookie httpOnly) + /api/settings
  auth.js          Sessions en BDD, attachUser, validation
  db/              PostgreSQL (prod) ou SQLite (dev) — migration auto au boot
  game/
    const.js       Constantes de gameplay
    map.js         Carte « Bunker » symétrique + collisions + A* (bots)
    Match.js       Simulation 30 Hz : tirs, dégâts, zone, cubes, snapshots 15 Hz
    Bots.js        IA : poursuite, strafe, esquive, cubes, survie de zone
    GameServer.js  Matchmaking (file + compte à rebours 5 s), relais WS, gains en BDD
src/               Client (ES modules, PixiJS v8)
  main.js          Boot, écrans, settings
  net.js           WebSocket + reconnexion
  ui/              Menu (auth + JOUER + params), HUD (DOM)
  game/            Renderer (sol pré-cuit), GameScene (prédiction + interpolation),
                   Controls (PC + tactile), fx (particules, dégâts, shake), audio synth
public/            index.html, css, PWA (manifest + service worker), icônes, pixi vendu
scripts/           test_e2e.js, run_e2e_local.sh, sim_match.js (sim headless)
```

## Développement local

```bash
npm install
npm start                    # SQLite locale data/bunker.db, http://localhost:3000
npm run sim                  # simulation headless d'un match complet
npm test                     # e2e (serveur déjà lancé) 
bash scripts/run_e2e_local.sh  # e2e autonome (BDD jetable + serveur :3210)
```

Environnements : voir DEPLOYMENT.md (DATABASE_URL, DB_DRIVER, DB_SSL, SESSION_SECRET…).
Licence MIT.
