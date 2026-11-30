# OXIDE — Survival showdown 2D (PWA)

Showdown survival multijoueur façon **BrawlStars** : 10 combattants, une zone de
radium qui se referme, des cubes de puissance — **le dernier debout gagne**.
Pas assez de joueurs ? La partie se complète automatiquement avec des bots.
Jouable **PC et mobile** (choix des contrôles dans PARAMS).

## Les 7 modes

| Mode | Principe |
|---|---|
| **SURVIE SOLO / DUO / TRIO** | Zone de radium, un seul survivant par équipe |
| **DM** | Chaque joueur pour soi, réapparition, victoire au score de kills |
| **TDM** | 5 contre 5, réapparition, victoire au score d'équipe |
| **DUEL 1v1** | 2 joueurs, **3 manches** (premier à 2), grande carte « Colisée » (3200 px), **LOOT** au sol : armes améliorées (mitraillette / canon lourd / fusil long) et **grenades** |
| **CACHE-CACHE** | Un **chercheur** traque le joueur caché parmi les bots « props » (tous identiques). **8 tirs** seulement, transformation en bot possible (H / bouton). Le caché gagne s'il survit au chrono |

## Mécaniques

| Élément | Valeur |
|---|---|
| Fighters | **6 fighters uniques** (RANGER, BRUTE, SNIPER, GRENADIER, TANK, VIPER) — PV, vitesse, attaque et super différents, modifiables par l'admin |
| Route des Trophées | Rang 1 → +8 🏆 … rang 10 → −4 (plancher 0) ; paliers 0 / 30 / 80 / 150 / 250 / 400 |
| **MEMBRES (bras / jambes)** | Chaque **quart de vie perdu coûte un membre** : bras → attaque plus lente et plus courte, jambe → déplacement ralenti ; **2 jambes perdues = immobile**, **2 bras perdus = corps à corps uniquement**. Membres restaurés au respawn / relevage |
| **À TERRE (showdown)** | Éliminé = accroupi 5 s : **touché → mort définitive, intouché → relevé** (40 % PV + protection) |
| **Grenades (duel)** | **Fumigène** (bloque la vision), **flash** (aveugle), **glue** (ralenti fort), **feu** (flaque brûlante) |
| Supers | Barrage · Charge (dash) · Railgun (perce tout) · Méga-bombe · Saut de choc · Nuée toxique (poison) |
| Effets spéciaux | Poison · brûlure · ralenti · étourdi (attaques et supers) |
| Buissons | Se cacher, révélé à moins de 150 px ou après un tir |
| Fumigènes | Masquent la vision (serveur : snapshot filtré) |
| Zone | Radium dès 40 s (300 → 900 dégâts/s) — survie uniquement |
| Cubes | Caisse cassée = +400 PV max et +8 % dégâts |
| Régénération | 3 s sans dégâts puis 14 % PV/s |

## Contrôles — joysticks façon BrawlStars, identiques PC & mobile

- **Déplacer** : moitié gauche de l'écran (joystick) ou ZQSD/WASD/flèches
- **TIR** : *tap* = tir auto-visé · *maintenir* = rafale · *glisser* = viser puis relâcher
- **SUPER** : idem, glisser pour viser (clic droit / E en PC)
- **GRENADE** (duel) : bouton dédié ou touche **F** · **C** change le type (fumigène/flash/glue/feu)
- **TRANSFO** (cache-cache, chercheur) : touche **H** ou bouton — 7 s déguisé, recharge 14 s ; tirer casse la transformation
- **EMOTES** 1-4 · **TAG au sol** T
- PARAMS → Contrôles : Auto / Joysticks / Souris + clavier

## Social

- **NEWS** : annonces de l'admin, notification en direct
- **AMIS** : demandes, invitations **party** (même match, même équipe en duo/trio)
- **BOUTIQUE** : skins presets + **skins dessinables** (éditeur pixel 24×24), tags, emotes
- **PANNEAU ADMIN** : utilisateurs (ban, trophées), CRUD fighters, **éditeur de cartes** (symétrie, annuler, modèle), news

## Architecture

```
server/            Node 20+ autoritaire (30 Hz)
  index.js         Express (statique + /api) + WebSocket /ws
  routes.js        Auth HTTP (uname & pword, bcrypt) + shop + news + amis
  admin.js         Routes admin (users, fighters CRUD, cartes, news)
  db/              PostgreSQL (prod) ou SQLite (dev) — migration auto au boot
  game/
    const.js       Constantes : modes (7), grenades, membres, à terre
    fighters.js    Roster + trophées par rang (source unique)
    map.js         Cartes (Bunker 2400 / Colisée 3200) + collisions + A*
    Match.js       Simulation : membres, à terre/revive, manches duel,
                   grenades (smoke/flash/glue/fire), loot, cache-cache
    Bots.js        IA : combat, esquive, grenades, loot, props & chercheur
    GameServer.js  Matchmaking par mode, roster anonymisé (cache-cache), gains
src/               Client (ES modules, PixiJS v8)
  main.js          Boot, écrans, settings
  net.js           WebSocket (input, grenade, transformation)
  ui/              Menu (7 modes), HUD (grenades, membres, à terre…), Shop,
                   Social (news + amis), Admin (éditeur de cartes)
  game/            Renderer (loot, fumigènes, feux), GameScene, Controls,
                   fx, audio synth
public/            index.html, css, PWA (manifest + service worker), icônes
scripts/           test_v5_core.js, test_e2e.js, run_e2e_local.sh, sim_match.js
```

## Développement local

```bash
npm install
npm start                          # SQLite locale data/bunker.db, http://localhost:3000
node scripts/test_v5_core.js       # mécaniques v5 (membres, duel, grenades…)
npm run sim                        # simulation headless d'un match
bash scripts/run_e2e_local.sh      # e2e autonome (BDD jetable + serveur :3210)
```

Environnements : voir DEPLOYMENT.md (DATABASE_URL, DB_DRIVER, DB_SSL, SESSION_SECRET,
ADMIN_USERNAME / ADMIN_PASSWORD…).
Licence MIT.
