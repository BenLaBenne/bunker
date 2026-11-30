# OXIDE v5 — Guide de déploiement (Render FREE + Alwaysdata PostgreSQL FREE)

## 1. Mettre à jour le dépôt (IMPORTANT — remplacement complet)

Le commit `b7983fd` actuellement déployé est **cassé** (conflits de fusion non
résolus). La v3 étant une refonte complète, remplacez **tout le contenu** du
dépôt par ce paquet :

```bash
cd bunker                       # votre clone local
git checkout main && git pull
# supprimer tout SAUF .git
find . -mindepth 1 -maxdepth 1 ! -name '.git' -exec rm -rf {} +
# extraire le zip par-dessus
unzip ~/Downloads/oxide.zip -d .
git add -A
git commit -m "v5 OXIDE — duel 1v1 (3 manches + grenades), cache-cache, membres (bras/jambes), à terre/revive"
git push
```

Render redéploie automatiquement. La base existante est **conservée** :
comptes (`uname` + mot de passe bcrypt), sessions, trophées et statistiques
continuent de fonctionner — la migration est automatique au démarrage
(`CREATE TABLE IF NOT EXISTS` + colonnes manquantes ajoutées, dont
`users.fighter` pour le fighter sélectionné). Les anciennes tables de features
retirées (clans, boutique…) restent en place, simplement ignorées.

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
- **Bouton ⚙ ADMIN** dans le menu (visible uniquement des admins) :
  - **UTILISATEURS** : liste complète, bannir/débannir, promouvoir/retirer
    admin, forcer les trophées d'un joueur ;
  - **FIGHTERS** : créer / modifier / supprimer des fighters (PV, vitesse,
    munitions, attaque, super, dégâts, portée, seuil de trophées, couleur…) —
    appliqué aux prochaines parties ;
  - **CARTES** : créer / éditer des cartes avec **éditeur intégré** (murs,
    buissons, caisses), publier (→ rotation des parties) / dépublier / supprimer.
- Migration automatique : tables `fighters` + `maps` (seed du bunker par défaut)
  et colonnes `users.is_admin` / `users.banned` ajoutées au démarrage. Le jeu
  s'appelle OXIDE ; la carte par défaut historique garde le nom « Bunker ».

## 4. Vérifier

1. `https://votre-app.onrender.com` → écran Connexion/Inscription.
2. **Créer un compte** → menu avec **⚙ ADMIN** (si admin), **🏆 TROPHÉES**, **PARAMS**.
3. 🏆 TROPHÉES → route des fighters (RANGER débloqué à 0, BRUTE à 30, SNIPER à 80,
   GRENADIER à 150, TANK à 250, VIPER à 400) — cliquer un fighter débloqué le sélectionne.
4. JOUER → **sélection du mode** (survie solo/duo/trio, DM, TDM, DUEL 1v1,
   CACHE-CACHE) → **sélection du fighter avant le départ** → compte à rebours 5 s →
   la partie se remplit avec des bots (fighters variés).
5. Contrôles « Auto » : PC = souris + clavier **sans joysticks affichés**, mobile =
   joysticks BrawlStars. Glisser sur **TIR** pour viser (la ligne s'arrête aux murs,
   snap sur la cible), relâcher pour tirer · tap = tir auto-visé · maintien = rafale ·
   glisser sur **SUPER** pour la super (clic droit / E en mode souris) ·
   **F** = grenade (duel) · **C** = changer de grenade · **H** = transformation (cache-cache).
6. Showdown : éliminé = **À TERRE 5 s** — touché une fois = mort définitive, sinon
   **relevé** avec 40 % des PV. DM/TDM → Spectateur (◀ ▶ ou clic sur un joueur).
7. Gains par rang : 1er +8 🏆 … 10e −4 (plancher 0) → déblocages persistés en BDD.

## 5. Notes free plan

- L'instance Render s'endort après 15 min sans trafic HTTP : premier
  démarrage ~30-60 s. Un cron ping sur `/api/health` la garde réveillée.
- WebSockets supportés nativement (`wss://…/ws`).
- Toujoursdata : 100 Mo — purger `matches`/`sessions` de temps en temps si besoin.

## 6. Dépannage

| Symptôme | Cause / fix |
|---|---|
| `SyntaxError: Unexpected token '<<'` | Ancien commit avec conflits → appliquer le remplacement complet ci-dessus. |
| `getaddrinfo ENOTFOUND` | Host Alwaysdata erroné — format `postgresql-compte.alwaysdata.net`. |
| Écran reste sur « Connexion… » | Instance en réveil — rechargez après ~60 s. |
| Pas de partie qui démarre | Le compte à rebours exige 1 humain connecté en file ; les bots complètent à 10. |
| Réinitialiser les stats d'un joueur | `UPDATE users SET wins=0, kills=0, deaths=0, matches=0, trophies=0 WHERE uname='…';` |
