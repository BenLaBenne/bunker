# BUNKER — Survival showdown 2D (PWA)

Showdown survival multijoueur façon **BrawlStars** : 10 combattants sur une carte
Bunker, une zone de radium qui se referme, des cubes de puissance — **le dernier
debout gagne**. Pas assez de joueurs ? La partie se complète automatiquement
avec des bots. Jouable **PC et mobile** (choix des contrôles dans PARAMS).

## Gameplay

| Élément | Valeur |
|---|---|
| Mode | Showdown solo : 10 combattants (humains + bots) |
| Fighters | **6 fighters uniques** (RANGER, BRUTE, SNIPER, GRENADIER, TANK, VIPER) — PV, vitesse, attaque et super différents pour chacun |
| Route des Trophées | Rang 1 → +8 🏆 … rang 10 → −4 (plancher à 0) ; paliers 0 / 30 / 80 / 150 / 250 / 400 🏆 débloquent les fighters |
| Toucher | Hitbox généreuse (43 px), **aim assist serveur** (cône ≈29° + anticipation) et **auto-visée** |
| Supers | Barrage · Charge (dash) · Railgun (perce tout) · Méga-bombe · Saut de choc · Nuée toxique (poison) |
| Zone | Radium qui se referme dès 40 s (300 → 900 dégâts/s) |
| Cubes | Caisse cassée = +1 cube (+400 PV max, +8 % dégâts) ; les morts lâchent les leurs |
| Buissons | Se cacher, révélé si un ennemi s'approche à moins de 150 px |
| Régénération | 3 s sans dégâts puis 14 % PV/s |
| Durée | ~1 à 2 min |

## Contrôles — joysticks façon BrawlStars, identiques PC & mobile

- **Déplacer** : moitié gauche de l'écran (joystick) ou ZQSD/WASD/flèches
- **TIR** : *tap* = tir auto-visé · *maintenir* = rafale auto-visée · *glisser* = viser (ligne de visée affichée) puis **relâcher** pour tirer
- **SUPER** : idem, glisser pour viser la super (indicateur violet)
- **PC** en plus : clic gauche moitié droite = joystick TIR flottant · clic droit = SUPER · Espace = tir auto · E = SUPER auto-visée
- PARAMS → Contrôles : **Auto (joysticks BrawlStars)** / Joysticks / Souris + clavier (PC classique)

## Route des Trophées & fighters

- Écran **🏆 TROPHÉES** : paliers, stats détaillées de chaque fighter (PV, vitesse, dégâts, portée, munitions, super)
- **Sélection du fighter avant le départ de la partie** (écran de file d'attente), mémorisée en BDD (`users.fighter`, migration automatique)
- Les **bots** jouent aussi des fighters variés

## Architecture

```
server/            Node 20+ autoritaire
  index.js         Express (statique + /api) + WebSocket /ws
  routes.js        Auth HTTP (uname & pword, bcrypt, cookie httpOnly) + /api/settings
  auth.js          Sessions en BDD, attachUser, validation
  db/              PostgreSQL (prod) ou SQLite (dev) — migration auto au boot
  game/
    const.js       Constantes de gameplay
    fighters.js    Roster des 6 fighters + trophées par rang (source unique)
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
