# BUNKER v3 — Guide de déploiement (Render FREE + Alwaysdata PostgreSQL FREE)

## 1. Mettre à jour le dépôt (IMPORTANT — remplacement complet)

Le commit `b7983fd` actuellement déployé est **cassé** (conflits de fusion non
résolus). La v3 étant une refonte complète, remplacez **tout le contenu** du
dépôt par ce paquet :

```bash
cd bunker                       # votre clone local
git checkout main && git pull
# supprimer tout SAUF .git
find . -mindepth 1 -maxdepth 1 ! -name '.git' -exec rm -rf {} +
# extraire le zip v4 par-dessus
unzip ~/Downloads/bunker.zip -d .
git add -A
git commit -m "v4 — joysticks BrawlStars (PC+mobile) + route des Trophées + 6 fighters uniques"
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

Build `npm install`, start `npm start`, health check `/api/health`.

## 3. Vérifier

1. `https://votre-app.onrender.com` → écran Connexion/Inscription.
2. **Créer un compte** → menu avec **JOUER**, **🏆 TROPHÉES**, **PARAMS**.
3. 🏆 TROPHÉES → route des fighters (RANGER débloqué à 0, BRUTE à 30, SNIPER à 80,
   GRENADIER à 150, TANK à 250, VIPER à 400) — cliquer un fighter débloqué le sélectionne.
4. JOUER → **sélection du fighter avant le départ** → compte à rebours 5 s →
   la partie se remplit avec 9 bots (fighters variés).
5. Joysticks BrawlStars PC & mobile : glisser sur **TIR** pour viser, relâcher pour
   tirer · tap = tir auto-visé · maintien = rafale · glisser sur **SUPER** pour la super.
6. Gains par rang : 1er +8 🏆 … 10e −4 (plancher 0) → déblocages persistés en BDD.

## 4. Notes free plan

- L'instance Render s'endort après 15 min sans trafic HTTP : premier
  démarrage ~30-60 s. Un cron ping sur `/api/health` la garde réveillée.
- WebSockets supportés nativement (`wss://…/ws`).
- Toujoursdata : 100 Mo — purger `matches`/`sessions` de temps en temps si besoin.

## 5. Dépannage

| Symptôme | Cause / fix |
|---|---|
| `SyntaxError: Unexpected token '<<'` | Ancien commit avec conflits → appliquer le remplacement complet ci-dessus. |
| `getaddrinfo ENOTFOUND` | Host Alwaysdata erroné — format `postgresql-compte.alwaysdata.net`. |
| Écran reste sur « Connexion… » | Instance en réveil — rechargez après ~60 s. |
| Pas de partie qui démarre | Le compte à rebours exige 1 humain connecté en file ; les bots complètent à 10. |
| Réinitialiser les stats d'un joueur | `UPDATE users SET wins=0, kills=0, deaths=0, matches=0, trophies=0 WHERE uname='…';` |
