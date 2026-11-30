# OXIDE v2 — Guide de déploiement (Render FREE + Alwaysdata PostgreSQL FREE)

## 1. Mettre à jour le dépôt (replacement complet recommandé)

OXIDE v2 est une refonte des modes et de la progression. Pour remplacer tout le
contenu du dépôt par ce paquet :

```bash
cd bunker                       # votre clone local
git checkout main && git pull
# supprimer tout SAUF .git
find . -mindepth 1 -maxdepth 1 ! -name '.git' -exec rm -rf {} +
# extraire le zip par-dessus
unzip ~/Downloads/oxide.zip -d .
git add -A
git commit -m "OXIDE v2 — modes 1v1/2v2/3v3/4v4 + Grenades Only, capacités (cercle coloré), seconde vie, route des trophées, textures admin, amis corrigés, DA rouille"
git push
```

Render redéploie automatiquement. La base existante est **conservée** :
comptes (`uname` + mot de passe bcrypt), sessions, trophées et statistiques
continuent de fonctionner — la migration est automatique au démarrage
(`CREATE TABLE IF NOT EXISTS` + colonnes manquantes + nouvelle table
`textures` pour les overrides admin). Le roster `fighters` est **réensemencé**
avec les 6 CAPACITÉS v2 (fusion, corrosion, perforante, dynamite, colosse,
venin) ; les anciennes lignes fighters sont remplacées et les joueurs
réaffectés à `fusion`. Les anciennes tables retirées (clans, boutique…)
restent en place, simplement ignorées.

## 2. Variables d'environnement Render (inchangées)

| Clé | Valeur |
|---|---|
| `DATABASE_URL` | `postgres://user:pass@postgresql-compte.alwaysdata.net:5432/compte_bunker` |
| `DB_SSL` | `true` |
| `SESSION_SECRET` | chaîne aléatoire longue (`openssl rand -hex 32`) |
| `NODE_ENV` | `production` |
| `DB_DRIVER` | `postgres` (optionnel, déduit de l'URL) |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | optionnel — crée (ou promeut) ce compte admin au démarrage |

Build `npm install`, start `npm start`, health check `/api/health`.

## 3. Panneau ADMIN (is_admin = 1)

- **Qui est admin ?** Le **premier compte créé** sur une base neuve, tout compte
  promu depuis le panneau, et le compte `ADMIN_USERNAME` (créé/promu au boot si
  les deux variables sont définies).
- **Bouton ADMIN** dans le menu (visible uniquement des admins) :
  - **UTILISATEURS** : liste complète, bannir/débannir, promouvoir/retirer
    admin, forcer les trophées d'un joueur ;
  - **CAPACITÉS** : créer / modifier / supprimer des capacités — une capacité
    peut TOUT modifier (PV, vitesse, munitions, recharge, échelle, type
    d'attaque + effets poison/brûlure/ralenti/étourdi, super, seuil de
    trophées, COULEUR du cercle au-dessus de la tête) ;
  - **CARTES** : éditeur intégré (murs, buissons, caisses — symétrie 4
    quadrants, annuler, modèle Bunker), publication dans la rotation (le 1v1
    garde la grande carte « Colisée ») ;
  - **TEXTURES** : TOUTES les textures modifiables — TEINTE (color picker)
    pour chaque texture du jeu et PIXEL ART complet (éditeur 4×) pour les
    grilles marquées (corps, armes, balles, caisses, cubes, loot…). Les
    couleurs du monde (sol, murs, buissons, zone) aussi. Appliqué aux
    clients en direct via WebSocket ;
  - **NEWS** : annonces notifiées à tous les joueurs connectés.

## 4. Modes de jeu (OXIDE v2)

| Mode | Principe |
|---|---|
| **1v1 / 2v2 / 3v3 / 4v4** | Deux équipes, dernière debout gagne. SECONDE VIE : la 1re « mort » met À TERRE (accroupi 5 s) — touché pendant le compte à rebours = élimination, sinon relevé à 40 % PV. Zone d'oxyde qui se referme. Loot au sol (armes + grenades) |
| **1v1g / 2v2g / 3v3g / 4v4g** | Les MÊMES modes mais GRENADES ONLY : le bouton TIR lance des grenades INFINIES (fumigène / flash / glue / feu au choix). Pas de loot d'armes |

Gains : victoire **+8 trophées**, défaite **−3** (plancher à 0) + pièces/xp.

## 5. CAPACITÉS (remplacent les fighters)

TOUS les joueurs ont le MÊME combattant ; la capacité choisie se voit par un
**cercle au-dessus de la tête** à sa couleur. Route des Trophées : droite à
traits, un trait par déblocage — FUSION 0 · CORROSION 30 · PERFORANTE 80 ·
DYNAMITE 150 · COLOSSE 250 · VENIN 400 trophées.

## 6. Parcours joueur

1. Connexion / inscription (`uname` + `pword`) — premier compte = admin.
2. BOUTIQUE (skins, emotes, tags — dessins personnalisés possibles),
   AMIS (demandes, présence en ligne, party de 4 → même équipe),
   NEWS, TROPHÉES (la droite des déblocages).
3. JOUER → choix du MODE (8 plaques) → sélection de la CAPACITÉ → partie.
4. En partie : ZQSD + souris (PC) ou joysticks BrawlStars (mobile) ·
   glisser sur **TIR** pour viser · clic droit / **E** pour la SUPER ·
   **F** grenade visée · **C** changer de grenade · **1-4** emotes · **T** tag.

## 7. Déploiement local (tests)

```bash
npm install
bash scripts/run_e2e_local.sh     # chaîne complète : migrations + mécaniques + WS + e2e
bash scripts/smoke_browser.sh pc  # parcours UI (navigateur headless)
bash scripts/smoke_ingame.sh pc   # partie réelle + spectateur
bash scripts/final_zip_sanity.sh  # le zip se déploie et démarre
```
