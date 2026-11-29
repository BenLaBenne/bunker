# ☣ BUNKER

**BUNKER** is a 2D top-down multiplayer action game (Among Us-style view, bunker theme) delivered as a PWA. 10 players (or bots) are locked in an underground bunker: **eliminate everyone else without being killed** (solo victory) **OR repair the bunker to 100%** before the end of the timer (all survivors win together). When the timer runs out, the bunker collapses and nobody wins.

Pure vanilla JavaScript (ES modules, zero build step) on both client and server.

---

## Gameplay (mode Survival — format 2)

| Rule | Detail |
|---|---|
| Players | 10 per match — human players are auto-completed with AI bots (solo: match starts in ~4 s) |
| Map | Single floor, thin **wall lines drawn between grid points** (Among Us style) or wall blocks |
| Objective — killers | Hunt and eliminate every other player/bot without dying → **solo victory** |
| Objective — fixers | Repair the stations (hold `E` next to a machine) → at 100% **ALL survivors win** |
| Timer | Chrono (default 6 min, per-map). At 0 without full repair → bunker collapses, nobody wins |
| Combat | Mouse-aimed shooting (laser indicator + crosshair), click or Space to fire |
| Movement | Free 8-direction (WASD/ZQSD/arrows + virtual joystick on mobile), wall-sliding collisions |
| Armor | Damage pool that absorbs part of each hit; kills and repairs refill it |
| Bots | Two emerging personalities: **hunters** chase players, **fixers** rush repairs and flee |
| Vision | Among Us-style circular shadow + line-of-sight occlusion + 3-state fog of war |
| Special skills | Dash, shield, overcharge, medkit, cloak (per fighter) — all fighters shoot |

## Map editor (lobby → Maps tab)

Available to **every player**, not just admins:

- **Floor tool**: paint metal / concrete / grating / hazard / void — the perimeter walls are **generated automatically** around painted floor
- **Wall line tool** (preferred): drag between two grid points to draw thin partitions; a door is simply a gap in the wall
- **Wall block tool**: full solid cells
- **Station tool**: repair machines (9 bunker-flavoured types), weights auto-normalised to 100%
- **Spawn tool**: spawn points (≥ 2 required)
- **Eraser**, free grid size (8–200), zoom/pan, timer per map
- **Export / Import JSON**, save as draft, publish, and **instantly play it against bots** (results not counted)

Map JSON format (v2): `{ format: 2, w, h, chronoS, floorGrid: ["mmmm…", …], walls: { lines: [[x1,y1,x2,y2], …], blocks: [[x,y], …] }, stations: […], spawns: […] }`. Old 3-floor tile maps are still playable (auto-converted).

## Feature list

- **Accounts**: username/password, bcrypt hashing, httpOnly cookie sessions
- **Admin panel**: first registered account becomes admin (or `ADMIN_USERNAME`/`ADMIN_PASSWORD` env) — full CRUD over fighters, shop, skins, maps, quests, pass, news, notifications, gifts, clans, sounds, config + operation logs
- **Fighters**: 5 playable fighters with unique stats and special skill
- **Shop & inventory**: coins/gems economy, purchases persisted
- **Skins & skin editor**: pixel-art canvas editor (128×64, 4 directions × 2 walk frames), undo/redo, flood fill, mirror, export
- **Progression**: XP levels, 50-level Battle Pass, daily quests with stat tracking
- **Social**: friends, clans with chat, leaderboard, news, notifications, gifts
- **Match results**: persisted (kills, damage, repairs, survival time), quests/pass/notifications updated server-side
- **Audio**: WebAudio synthesized SFX (per-admin toggle synth/file modes), no audio assets required
- **PWA**: installable, offline shell (service worker cache-first), landscape-first responsive UI with virtual joystick
- **i18n**: French + English, switchable in settings

## Tech stack

| Layer | Technology |
|---|---|
| Client | Vanilla JS ES modules, PixiJS v8 (WebGL), HTML5/CSS3 |
| Server | Node.js ≥ 20, Express 4, `ws` (authoritative WebSocket, 20 Hz tick / 10 Hz snapshots) |
| Database | PostgreSQL (production) / SQLite (local dev), same SQL layer, auto-detected |
| Auth | bcryptjs + httpOnly cookie sessions |
| Assets | 100 % procedural (textures, sprites, sounds) — no binary assets in the repo |

## Quick start (local development)

```bash
npm install
npm start          # → http://localhost:3000
```

With no configuration, the server runs on **SQLite** (`data/bunker.db`, created and seeded automatically). The first account you register becomes **admin**.

Environment file `.env` (optional, same syntax as dotenv) or plain env vars:

```bash
PORT=3000
NODE_ENV=development
DB_DRIVER=sqlite            # or "postgres"
DATABASE_URL=postgres://user:pass@host:5432/dbname   # or DB_HOST/DB_PORT/DB_NAME/DB_USER/DB_PASSWORD
DB_SSL=true                 # required by some hosts (Alwaysdata: optional, Render PG: true)
SESSION_SECRET=change-me    # cookie signing secret
SESSION_DAYS=30
ADMIN_USERNAME=owner        # optional: seeds an admin at boot if the name is free
ADMIN_PASSWORD=strong-pass
```

## Scripts

```bash
npm start          # run the server
npm run dev        # run with --watch (auto restart)
npm test           # end-to-end test suite (13 sections, HTTP + WebSocket, no browser needed)
npm run validate:map   # connectivity + weights validation of the default map
npm run icons      # regenerate the PWA icons (requires python3 + Pillow)
```

Dev helpers: `node scripts/smoke_map.js` (LOS/collision checks), `node scripts/sim10.js` (10-bot match simulation), `scripts/browser_test.sh` (headless browser walkthrough).

## Controls

| Action | Desktop | Mobile |
|---|---|---|
| Move | WASD / ZQSD / arrows | virtual joystick (left) |
| Aim | mouse (laser indicator) | joystick direction |
| Shoot | click or Space | ⚔ button |
| Repair | hold E near a station | 🔧 button (hold) |
| Special skill | F | ⚡ button |
| Map overlay | M or Tab | 🗺 button |
| Emote | B | 💬 button |

## Project layout

```
server/            authoritative Node server (Express + ws + DB)
  game/            Match, GameMap (format 2), Bots, Vision, Pathfinding
  routes/          api (auth, shop, maps/mine), meta, admin
  data/            default map (Bunker A-7, format 2)
src/               client ES modules
  gameplay/        GameScene (network ↔ renderer glue, mouse aim)
  rendering/       PixiJS renderer + procedural TextureFactory (Among Us style)
  game/            MapEditor (lobby maps tab)
  ui/              HUD, Controls, Screens, TaskMap, i18n
public/            index.html, CSS, service worker, PixiJS vendor
scripts/           e2e tests, validators, simulations
```

See **DEPLOYMENT.md** for the free-hosting guide (Render + Alwaysdata).
