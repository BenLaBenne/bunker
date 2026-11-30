# OXIDE — Showdown 2D « rouille & acier » (PWA)

OXIDE est un showdown multijoueur façon **BrawlStars** avec une direction
artistique unique — **acier sombre, rouille vive, patine vert-de-gris** :
dès qu'on la voit, on sait que c'est OXIDE. Deux équipes s'affrontent, une
zone d'oxyde se referme, des cubes de puissance tombent des caisses — **la
dernière équipe debout gagne**. Pas assez de joueurs ? Les bots complètent
les équipes. Jouable **PC et mobile** (choix des contrôles dans PARAMS).

## Les 8 modes (OXIDE v2)

| Mode | Principe |
|---|---|
| **1v1** | Duel dans la grande carte « Colisée » (3200 px) |
| **2v2 / 3v3 / 4v4** | Équipes de 2 / 3 / 4 — amis regroupés (party), bots complètent |
| **1v1g / 2v2g / 3v3g / 4v4g** | Les MÊMES modes en **GRENADES ONLY** : le bouton TIR lance des grenades **infinies** (fumigène / flash / glue / feu au choix) |

Dans **tous** les modes : **SECONDE VIE** — la première « mort » met À TERRE
(accroupi 5 s) : touché pendant le compte à rebours = élimination définitive,
sinon relevé avec 40 % des PV et une brève protection.

## Mécaniques

| Élément | Valeur |
|---|---|
| **CAPACITÉS** | Les fighters sont remplacés par les **capacités** : TOUS les joueurs ont le **même combattant** (même attaque), et la capacité choisie modifie les **stats** (PV, vitesse, munitions, recharge, échelle) et apporte un **POUVOIR SPÉCIAL** activable — le tout visible par un **cercle au-dessus de la tête** à sa couleur |
| **CHAPEAUX (v2.3)** | 8 cosmétiques portés sur la tête (casquette, antenne, bandana, casque soudé, haut de forme, cornes, halo d'acier, couronne) — **visibles en jeu ET dans le dock du menu** (sur soi et sur les alliés). Onglet CHAPEAUX de la boutique |
| **SPAWNS PAR ÉQUIPE (v2.3)** | Chaque équipe apparaît en **îlot compact côte à côte** (~58 px entre équipiers), les deux îlots étant **opposés** (nord/sud) — on voit enfin ses coéquipiers à côté de son joueur dès le départ |
| **MULTI-PARTIES FIABLES (v2.3)** | Runtime de collision **PAR match** (murs, buissons, caisses, A*) : plusieurs parties simultanées ne partagent plus aucune carte — fini les murs fantômes et les collisions fausses |
| **MULTI-PARTIES FIABLE (v2.3)** | Runtime de collision **PAR match** (murs, buissons, caisses, A*) : plusieurs parties simultanées ne partagent plus aucune carte — fini les murs fantômes et les collisions fausses quand deux matchs tournent en même temps |
| Route des Trophées | Une **droite à traits** (cartes alternées dessus/dessous) : chaque trait marque un déblocage — FUSION 0 · FANTÔME 30 · REMPART 80 · ÉCLAIR 150 · BRAISE 250 · FULGUR 400 · MÉDICO 600 🏆. Victoire +8, défaite −3 (plancher 0) |
| **MEMBRES (bras / jambes)** | Chaque **quart de vie perdu coûte un membre** : bras → attaque plus lente et plus courte, jambe → déplacement ralenti ; **2 jambes perdues = immobile**, **2 bras perdus = corps à corps uniquement**. Membres restaurés au relevage |
| **Grenades (loot)** | **Fumigène** (masque la vision **+ 180 dmg d'impact**), **flash** (aveugle **+ 260 dmg**), **glue** (ralenti fort **+ 220 dmg**), **feu** (flaque brûlante **+ 240 dmg**) — v2.3 : **TOUTES les grenades infligent des DÉGÂTS D'IMPACT** en plus de leur rôle, et cassent les caisses. Les ARMES SPÉCIALES (mitraillette / canon lourd / fusil long) sont **RETIRÉES du jeu** — tout le monde a le même tir de base |
| Supers → POUVOIRS | **SOUDURE** (répare) · **CAMOUFLAGE** (invisible 4 s) · **BOUCLIER** (absorbe 2600 dégâts) · **TURBO** (vitesse ×1.55) · **SURCHAUFFE** (dégâts ×1.45, cadence ×1.65) · **SAUT D'OXIDE** (téléport 380 px) · **KIT COMPLET** (vie entière) — bouton jaune, **cooldown** au lieu de charge |
| Effets spéciaux | Poison · brûlure · ralenti · étourdi (grenades loot) |
| Buissons | Se cacher (patine verte OXIDE), révélé à moins de 150 px ou après un tir |
| Fumigènes | Masquent la vision (serveur : snapshot filtré par destinataire) |
| Zone d'oxyde | Compte à rebours de 40 s puis fermeture (300 → 900 dégâts/s) — avant l'ouverture, personne ne prend de dégâts |
| Cubes | Caisse rouillée cassée = +400 PV max et +8 % dégâts |
| Régénération | 3 s sans dégâts puis 14 % PV/s |

## Contrôles — joysticks façon BrawlStars, identiques PC & mobile

- **Déplacer** : moitié gauche de l'écran (joystick) ou ZQSD/WASD/flèches
- **TIR** : *tap* = tir auto-visé · *maintenir* = rafale · *glisser* = viser puis relâcher (en GRENADES ONLY : lance des grenades)
- **POUVOIR** : activation directe (la visée sert à la TÉLÉPORTATION) — cooldown visible sur le bouton (clic droit / E en PC)
- **GRENADE** : bouton dédié ou touche **F** · **C** change le type (fumigène/flash/glue/feu)
- **EMOTES** 1-4 · **TAG au sol** T · **Spectateur** ◀ ▶ (vision omnisciente)
- PARAMS → Contrôles : Auto / Joysticks / Souris + clavier

## Social

- **NEWS** : annonces de l'admin, notification en direct
- **AMIS** : demandes, présence en ligne, invitations **party** (même match,
  même équipe — jusqu'à 4 pour le 4v4). v2.3 : le WebSocket est connecté **dès
  le menu** et le panneau d'invitation est visible sur **tous les écrans** —
  les invitations arrivent vraiment, même quand on ne joue pas
- **BOUTIQUE** : 11 skins presets + skins dessinables (éditeur pixel 24×24),
  **8 chapeaux** portés en jeu, 10 tags au sol (5 équipables), 14 emotes (5 équipables)
- **PANNEAU ADMIN** : utilisateurs (ban, trophées), CRUD **capacités** (stats + pouvoir), **éditeur de cartes** (symétrie, annuler, modèle),
  **TEXTURES** (teinte + pixel art de TOUTES les textures, appliqué en
  direct), news

## Architecture

```
server/            Node 20+ autoritaire (30 Hz)
  index.js         Express (statique + /api) + WebSocket /ws
  routes.js        Auth HTTP (uname & pword, bcrypt) + capacités + shop +
                   textures publiques + news + amis (sans doublons, présence)
  admin.js         Routes admin (users, capacités CRUD, cartes, textures, news)
  db/              PostgreSQL (prod) ou SQLite (dev) — migration + AUTO-RÉPARATION
                   des tables recréables cassées au boot (amis, textures, news…)
  game/
    const.js       Constantes : modes (8), grenades, membres, seconde vie
    capacities.js  Roster des capacités (POUVOIRS) + trophées (source unique)
    textures-def.js Registre des textures admin-editables (tint + pixel)
    map.js         Cartes (Bunker 2400 / Colisée 3200) + collisions + A*
    Match.js       Simulation : équipes X vs X, seconde vie, membres,
                   grenades (smoke/flash/glue/fire), loot, zone, gains
    Bots.js        IA : combat, esquive, grenades (loot + grenOnly), loot
    GameServer.js  Matchmaking par mode, party entre amis, gains, textures push
src/               Client (ES modules, PixiJS v8)
  main.js          Boot, écrans, settings, textures admin
  net.js           WebSocket (input, grenade, gsel, party)
  ui/              Menu (8 modes + route à traits), HUD (grenades, membres,
                   à terre…), Shop, Social (news + amis), Admin (capacités,
                   cartes, textures, news), PixelEditor partagé
  game/            Renderer (halo de capacité, DA rouille), GameScene,
                   Controls, fx, audio synth
public/            index.html, css (DA OXIDE), PWA (manifest + SW), icônes
scripts/           test_v6_core.js, test_v6_ws.js, test_capacities.js,
                   test_e2e.js, run_e2e_local.sh, sim_match.js, smoke_*.sh,
                   test_multi_match.js (parties simultanées),
                   test_admin_dmg.js (dégâts éditables)
```

## Développement local

```bash
npm install
npm start                          # SQLite locale data/bunker.db, http://localhost:3000
node scripts/test_capacities.js    # les 7 capacités (POUVOIRS spéciaux)
node scripts/test_v6_core.js       # équipes, seconde vie, grenades, vision
node scripts/test_v6_ws.js         # party 2v2 + grenades only (WS)
node scripts/test_multi_match.js   # 2 parties SIMULTANÉES (le JOUER n'attend plus)
node scripts/test_admin_dmg.js     # dégâts d'une capacité modifiables (admin)
npm run sim                        # simulation headless d'un 4v4
bash scripts/run_e2e_local.sh      # chaîne complète (BDD jetable + serveur :3210)
```

Environnements : voir DEPLOYMENT.md (DATABASE_URL, DB_DRIVER, DB_SSL,
SESSION_SECRET, ADMIN_USERNAME / ADMIN_PASSWORD…).
Licence MIT.
