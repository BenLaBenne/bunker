// server/game/map.js — Cartes de match. La carte « Bunker » par défaut est
// construite ici (miroir 4 quadrants) et sert de seed + de fallback. Les cartes
// créées par l'admin (éditeur de map) sont stockées en BDD, validées par
// finalizeMap() puis activées à chaque match (une seule partie à la fois).
// La grande carte « Colisée » (3200 px) accueille le DUEL 1v1.
// Fournit aussi collisions (cercle/AABB), LOS et pathfinding A* des bots.

import { CFG } from './const.js';

const W = CFG.WORLD;    // monde par défaut (2400 px) — centre/zone à 1200,1200

// ---- Construction symétrique du bunker par défaut ----
const qWalls = [
  // Bâtiment A : grande salle avec 3 portes (quadrant bas-gauche)
  [430, 1650, 150, 30], [700, 1650, 130, 30],      // mur nord + porte
  [430, 1650, 30, 150], [430, 1880, 30, 110],      // mur ouest + porte
  [430, 1960, 400, 30],                            // mur sud
  [800, 1650, 30, 130], [800, 1900, 30, 90],       // mur est + porte
  // B : L de couverture
  [140, 1350, 260, 30], [360, 1350, 30, 180],
  // Poteaux
  [620, 1420, 90, 90], [1050, 1750, 80, 80],
  // Couloirs
  [430, 1230, 30, 240], [1000, 1980, 30, 240]
];

const qBushes = [
  [510, 1750, 180, 150],   // dans la salle A
  [150, 2100, 220, 140],   // coin sud-ouest
  [980, 1420, 160, 120],   // près du poteau
  [820, 2220, 240, 120]    // bord sud
];

const qCrates = [[700, 2050], [340, 1500], [950, 2150]];

function mirrorRect([x, y, w, h], mx, my, world = W) {
  return [mx ? world - x - w : x, my ? world - y - h : y, w, h];
}

/** Carte par défaut (identique au bunker original) — seed BDD + fallback. */
export function buildDefaultMap() {
  const walls = [
    // Bordure
    [0, 0, W, CFG.WALL_T], [0, W - CFG.WALL_T, W, CFG.WALL_T],
    [0, 0, CFG.WALL_T, W], [W - CFG.WALL_T, 0, CFG.WALL_T, W],
    // Bunker central (4 côtés, porte de 120 px sur chaque côté)
    [1040, 1040, 110, 30], [1250, 1040, 110, 30],
    [1040, 1330, 110, 30], [1250, 1330, 110, 30],
    [1040, 1040, 30, 110], [1040, 1250, 30, 110],
    [1330, 1040, 30, 110], [1330, 1250, 30, 110]
  ];
  for (const w of qWalls) for (const [mx, my] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
    const r = mirrorRect(w, mx, my);
    if (!walls.some(v => v[0] === r[0] && v[1] === r[1])) walls.push(r);
  }
  const bushes = [];
  for (const b of qBushes) for (const [mx, my] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
    bushes.push(mirrorRect(b, mx, my));
  }
  const crates = [];
  for (const [x, y] of qCrates) for (const [mx, my] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
    const cx = mx ? W - x : x, cy = my ? W - y : y;
    if (!crates.some(c => c.x === cx && c.y === cy)) crates.push({ x: cx, y: cy, cubes: 1 });
  }
  crates.push({ x: 1200, y: 1200, cubes: 2 });   // trésor central
  return finalizeMap({ world: W, name: 'Bunker', walls, bushes, crates });
}

/**
 * Grande carte du DUEL 1v1 — « Colisée » (3200×3200) : arène ouverte et
 * symétrique, poteaux, couloirs, buissons, caisses et POINTS DE LOOT
 * (grenades + armes) répartis des deux côtés pour rester équitables.
 */
export function buildDuelMap() {
  const D = 3200, C = D / 2;
  const walls = [
    // Bordure
    [0, 0, D, CFG.WALL_T], [0, D - CFG.WALL_T, D, CFG.WALL_T],
    [0, 0, CFG.WALL_T, D], [D - CFG.WALL_T, 0, CFG.WALL_T, D]
  ];
  // Anneau central : 4 murs avec ouvertures larges (le « ring »)
  walls.push(
    [C - 330, C - 330, 190, 30], [C + 140, C - 330, 190, 30],
    [C - 330, C + 300, 190, 30], [C + 140, C + 300, 190, 30],
    [C - 330, C - 140, 30, 190], [C - 330, C + 140, 30, 190],
    [C + 300, C - 140, 30, 190], [C + 300, C + 140, 30, 190]
  );
  // Quadrant bas-gauche (miroité 4×) : couloirs, L et poteaux
  const qWalls = [
    [560, 2260, 300, 30], [560, 2260, 30, 260],        // L de couverture
    [1150, 2600, 30, 280],                              // couloir vertical
    [1700, 2260, 90, 90],                               // poteau médian
    [980, 1850, 220, 30],                               // marches vers le ring
    [420, 1650, 30, 200]                                // écran latéral
  ];
  const qBushes = [
    [600, 2500, 260, 170],     // buisson du coin
    [1250, 2050, 170, 130],    // approche du ring
    [700, 1900, 140, 110]
  ];
  const qCrates = [[880, 2380], [1450, 2650], [500, 1780]];
  for (const w of qWalls) for (const [mx, my] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
    const r = mirrorRect(w, mx, my, D);
    if (!walls.some(v => v[0] === r[0] && v[1] === r[1])) walls.push(r);
  }
  const bushes = [];
  for (const b of qBushes) for (const [mx, my] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
    bushes.push(mirrorRect(b, mx, my, D));
  }
  const crates = [];
  for (const [x, y] of qCrates) for (const [mx, my] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
    const cx = mx ? D - x : x, cy = my ? D - y : y;
    if (!crates.some(c => c.x === cx && c.y === cy)) crates.push({ x: cx, y: cy, cubes: 1 });
  }
  crates.push({ x: C, y: C, cubes: 2 });          // trésor au centre du ring
  // Points de loot symétriques (grenades + armes) — miroités 2× (gauche/droite)
  const lootSpots = [];
  for (const [x, y] of [[520, 1300], [1180, 1560], [980, 2100], [620, 2760]]) {
    lootSpots.push([x, y], [D - x, D - y]);
  }
  lootSpots.push([C - 520, C], [C + 520, C], [C, C - 520], [C, C + 520]);
  return finalizeMap({ world: D, name: 'Colisée', walls, bushes, crates, lootSpots });
}

/** Spawns sur un cercle autour du centre, repoussés hors des murs/caisses. */
function computeSpawns(walls, crates, world, center) {
  const blocked = (x, y) => {
    for (const [wx, wy, ww, wh] of walls) {
      const cx = Math.max(wx, Math.min(x, wx + ww)), cy = Math.max(wy, Math.min(y, wy + wh));
      if ((x - cx) ** 2 + (y - cy) ** 2 < CFG.UNIT_R ** 2) return true;
    }
    for (const c of crates) {
      if ((x - c.x) ** 2 + (y - c.y) ** 2 < (CFG.UNIT_R + CFG.CRATE_R) ** 2) return true;
    }
    return false;
  };
  const spawns = [];
  for (let i = 0; i < CFG.MAX_PLAYERS; i++) {
    const a = (i / CFG.MAX_PLAYERS) * Math.PI * 2;
    let x = center + Math.cos(a) * (world * 0.41), y = center + Math.sin(a) * (world * 0.41);
    for (let guard = 0; guard < 60 && blocked(x, y); guard++) {
      x -= Math.cos(a) * 12; y -= Math.sin(a) * 12;
    }
    spawns.push([Math.round(x), Math.round(y)]);
  }
  return spawns;
}

/**
 * Validation + normalisation d'une carte (BDD admin ou défaut) :
 * murs de bordure forcés, rects bornés au monde, caisses hors des murs,
 * spawns calculés. La taille du monde est bornée (2400 → 3600 px).
 * Idempotent — renvoie {world, center, name, walls, bushes, crates, spawns, lootSpots}.
 */
export function finalizeMap(raw) {
  const world = Math.max(CFG.WORLD_MIN,
    Math.min(CFG.WORLD_MAX, Math.round((Number(raw && raw.world) || CFG.WORLD) / 50) * 50));
  const center = world / 2;
  const name = String((raw && raw.name) || 'Bunker').slice(0, 32);
  const walls = [
    [0, 0, world, CFG.WALL_T], [0, world - CFG.WALL_T, world, CFG.WALL_T],
    [0, 0, CFG.WALL_T, world], [world - CFG.WALL_T, 0, CFG.WALL_T, world]
  ];
  const inWalls = (Array.isArray(raw && raw.walls)) ? raw.walls : [];
  for (const w0 of inWalls) {
    if (!Array.isArray(w0) || w0.length < 4) continue;
    const [x0, y0, w0n, h0n] = w0.map(n => Math.round(Number(n) || 0));
    if (w0n < 12 || h0n < 12) continue;                       // rect dégénéré
    const x = Math.max(0, Math.min(world - w0n, x0));
    const y = Math.max(0, Math.min(world - h0n, y0));
    if (walls.some(v => v[0] === x && v[1] === y && v[2] === w0n && v[3] === h0n)) continue;
    if (walls.length >= 220) break;
    walls.push([x, y, w0n, h0n]);
  }
  const bushes = [];
  const inBushes = (Array.isArray(raw && raw.bushes)) ? raw.bushes : [];
  for (const b0 of inBushes) {
    if (!Array.isArray(b0) || b0.length < 4) continue;
    const [x0, y0, w0n, h0n] = b0.map(n => Math.round(Number(n) || 0));
    if (w0n < 20 || h0n < 20) continue;
    const x = Math.max(0, Math.min(world - w0n, x0));
    const y = Math.max(0, Math.min(world - h0n, y0));
    bushes.push([x, y, w0n, h0n]);
    if (bushes.length >= 80) break;
  }
  const insideWall = (x, y) => walls.some(([wx, wy, ww, wh]) =>
    x >= wx && x <= wx + ww && y >= wy && y <= wy + wh);
  const crates = [];
  const inCrates = (Array.isArray(raw && raw.crates)) ? raw.crates : [];
  for (const c0 of inCrates) {
    const rx = c0 && typeof c0 === 'object' ? c0.x : (Array.isArray(c0) ? c0[0] : NaN);
    const ry = c0 && typeof c0 === 'object' ? c0.y : (Array.isArray(c0) ? c0[1] : NaN);
    const x = Math.max(CFG.CRATE_R + 4, Math.min(world - CFG.CRATE_R - 4, Math.round(Number(rx) || 0)));
    const y = Math.max(CFG.CRATE_R + 4, Math.min(world - CFG.CRATE_R - 4, Math.round(Number(ry) || 0)));
    if (insideWall(x, y)) continue;                            // noyée dans un mur
    if (crates.some(c => Math.hypot(c.x - x, c.y - y) < 44)) continue;
    const cubes = Math.max(1, Math.min(3, Math.round(Number(c0 && c0.cubes) || 1)));
    crates.push({ x, y, cubes });
    if (crates.length >= 60) break;
  }
  // Points de loot (cartes duel) : bornés au monde, pas dans un mur
  const lootSpots = [];
  for (const s0 of (Array.isArray(raw && raw.lootSpots) ? raw.lootSpots : [])) {
    if (!Array.isArray(s0) || s0.length < 2) continue;
    const x = Math.max(60, Math.min(world - 60, Math.round(Number(s0[0]) || 0)));
    const y = Math.max(60, Math.min(world - 60, Math.round(Number(s0[1]) || 0)));
    if (insideWall(x, y)) continue;
    lootSpots.push([x, y]);
    if (lootSpots.length >= CFG.LOOT_MAX) break;
  }
  return { world, center, name, walls, bushes, crates,
    spawns: computeSpawns(walls, crates, world, center), lootSpots };
}

/** Alias explicite pour les données brutes d'une carte admin. */
export const normalizeMapData = finalizeMap;

// ---- RUNTIME DE COLLISION PAR MATCH ----
// PLUS d'état global : chaque Match possède SON MapRuntime (murs, buissons,
// caisses vivantes, grille A*). Plusieurs parties simultanées ne se partagent
// plus la même carte active — c'était la cause des « bugs serveur » : une
// partie écrasait la carte de l'autre (murs fantômes, collisions fausses,
// balles bloquées en plein vol, buissons au mauvais endroit).
export class MapRuntime {
  constructor(walls, bushes, liveCrates, world) {
    this.walls = walls || [];
    this.bushes = bushes || [];
    this.crates = liveCrates || [];
    this.world = world || W;
    this.CELL = 48;
    this.rebuildGrid();
  }

  rebuildGrid() {
    this.gn = Math.max(1, Math.ceil(this.world / this.CELL));
    this.grid = new Uint8Array(this.gn * this.gn);
    for (let gy = 0; gy < this.gn; gy++) for (let gx = 0; gx < this.gn; gx++) {
      const cx = gx * this.CELL + this.CELL / 2, cy = gy * this.CELL + this.CELL / 2;
      this.grid[gy * this.gn + gx] = this.blockedAt(cx, cy, CFG.UNIT_R + 6) ? 1 : 0;
    }
  }

  blockedAt(x, y, r) {
    for (let i = 0; i < this.walls.length; i++) {
      const [rx, ry, rw, rh] = this.walls[i];
      const cx = Math.max(rx, Math.min(x, rx + rw)), cy = Math.max(ry, Math.min(y, ry + rh));
      if ((x - cx) ** 2 + (y - cy) ** 2 < r * r) return true;
    }
    for (let i = 0; i < this.crates.length; i++) {
      const c = this.crates[i];
      if (c.hp > 0 && (x - c.x) ** 2 + (y - c.y) ** 2 < (r + CFG.CRATE_R) ** 2) return true;
    }
    return false;
  }

  /** Déplace un cercle avec glissement le long des murs — sous-pas de 8 px
   *  (aucun tunneling), essai du mouvement complet puis axe par axe,
   *  affinage par dichotomie. Même algorithme côté client (physics.js). */
  moveCircle(x, y, dx, dy, r) {
    const total = Math.hypot(dx, dy);
    const steps = Math.max(1, Math.ceil(total / 8));
    let cx = x, cy = y;
    for (let i = 0; i < steps; i++) {
      const sx = dx / steps, sy = dy / steps;
      let nx = cx + sx, ny = cy + sy;
      if (!this.blockedAt(nx, ny, r)) { cx = nx; cy = ny; continue; }
      nx = cx + sx;
      if (this.blockedAt(nx, cy, r)) {
        nx = cx;
        for (let s = sx; Math.abs(s) > 0.5; s *= 0.5) {
          if (!this.blockedAt(cx + s, cy, r)) { nx = cx + s; break; }
        }
      }
      ny = cy + sy;
      if (this.blockedAt(nx, ny, r)) {
        ny = cy;
        for (let s = sy; Math.abs(s) > 0.5; s *= 0.5) {
          if (!this.blockedAt(nx, cy + s, r)) { ny = cy + s; break; }
        }
      }
      if (nx === cx && ny === cy) break;
      cx = nx; cy = ny;
    }
    return [cx, cy];
  }

  pointInBush(x, y) {
    for (let i = 0; i < this.bushes.length; i++) {
      const [rx, ry, rw, rh] = this.bushes[i];
      if (x >= rx && x <= rx + rw && y >= ry && y <= ry + rh) return true;
    }
    return false;
  }

  /** Rayon contre murs + caisses : renvoie la distance d'impact ou maxDist. */
  rayWall(x, y, ang, maxDist) {
    const dx = Math.cos(ang), dy = Math.sin(ang);
    let best = maxDist;
    for (const [rx, ry, rw, rh] of this.walls) {
      // slab method — avec FLAG de rejet : sans lui, un mur rejeté sur un axe
      // laisse t0 périmé et crée des impacts fantômes (balles qui meurent en l'air).
      let t0 = 0, t1 = best, miss = false;
      for (let axis = 0; axis < 2; axis++) {
        const o = axis === 0 ? x : y, d = axis === 0 ? dx : dy;
        const lo = axis === 0 ? rx : ry, hi = axis === 0 ? rx + rw : ry + rh;
        if (Math.abs(d) < 1e-9) { if (o < lo || o > hi) { miss = true; break; } continue; }
        let ta = (lo - o) / d, tb = (hi - o) / d;
        if (ta > tb) [ta, tb] = [tb, ta];
        t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
        if (t0 > t1) { miss = true; break; }
      }
      if (!miss && t0 < best && t0 > 0) best = t0;
    }
    for (const c of this.crates) {
      if (c.hp <= 0) continue;
      const fx = x - c.x, fy = y - c.y;
      const b = fx * dx + fy * dy;
      const cc = fx * fx + fy * fy - CFG.CRATE_R * CFG.CRATE_R;
      const disc = b * b - cc;
      if (disc < 0) continue;
      const t = -b - Math.sqrt(disc);
      if (t > 0 && t < best) best = t;
    }
    return best;
  }

  /** Ligne de vue dégagée entre deux points. */
  losClear(x0, y0, x1, y1) {
    const d = Math.hypot(x1 - x0, y1 - y0);
    if (d < 1) return true;
    return this.rayWall(x0, y0, Math.atan2(y1 - y0, x1 - x0), d) >= d - 1;
  }

  // ---- Pathfinding A* sur grille grossière (48 px), reconstruite par carte ----
  cellOf(x, y) {
    return Math.min(this.gn - 1, Math.max(0, Math.floor(y / this.CELL))) * this.gn +
      Math.min(this.gn - 1, Math.max(0, Math.floor(x / this.CELL)));
  }
  centerOf(c) {
    const gy = Math.floor(c / this.gn);
    return [(c % this.gn) * this.CELL + this.CELL / 2, gy * this.CELL + this.CELL / 2];
  }
  nearestFree(c) {
    const gy = Math.floor(c / this.gn), gx = c % this.gn;
    for (let r = 1; r < 5; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const nx = gx + dx, ny = gy + dy;
      if (nx >= 0 && ny >= 0 && nx < this.gn && ny < this.gn && !this.grid[ny * this.gn + nx]) return ny * this.gn + nx;
    }
    return -1;
  }

  /** Chemin A* de (x0,y0) → (x1,y1) en coordonnées monde. Renvoie [] si aucun. */
  findPath(x0, y0, x1, y1) {
    const h = (a, b) => { const [ax, ay] = this.centerOf(a), [bx, by] = this.centerOf(b); return Math.hypot(ax - bx, ay - by); };
    let sg = this.cellOf(x0, y0), tg = this.cellOf(x1, y1);
    if (this.grid[tg]) { tg = this.nearestFree(tg); if (tg < 0) return []; }
    if (this.grid[sg]) { sg = this.nearestFree(sg); if (sg < 0) return []; }
    if (sg === tg) return [[x1, y1]];
    const DIRS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.42], [1, -1, 1.42], [-1, 1, 1.42], [-1, -1, 1.42]];
    const open = [sg], came = new Map(), g = new Map([[sg, 0]]), f = new Map([[sg, h(sg, tg)]]);
    const inOpen = new Set([sg]);
    let guard = 0;
    while (open.length && guard++ < 4000) {
      let bi = 0;
      for (let i = 1; i < open.length; i++) if ((f.get(open[i]) || 1e9) < (f.get(open[bi]) || 1e9)) bi = i;
      const cur = open.splice(bi, 1)[0];
      inOpen.delete(cur);
      if (cur === tg) {
        const path = [];
        let n = cur;
        while (n !== undefined) { const [cx, cy] = this.centerOf(n); path.push([cx, cy]); n = came.get(n); }
        path.reverse();
        path.push([x1, y1]);
        return path;
      }
      const [cx, cy] = this.centerOf(cur);
      for (const [dx, dy, cost] of DIRS) {
        const nx = cx + dx * this.CELL, ny = cy + dy * this.CELL;
        if (nx < 0 || ny < 0 || nx >= this.world || ny >= this.world) continue;
        const ng = this.cellOf(nx, ny);
        if (this.grid[ng]) continue;
        if (dx && dy && (this.grid[this.cellOf(cx + dx * this.CELL, cy)] || this.grid[this.cellOf(cx, cy + dy * this.CELL)])) continue;
        const t = (g.get(cur) || 0) + cost * this.CELL;
        if (t < (g.get(ng) ?? 1e9)) {
          came.set(ng, cur); g.set(ng, t); f.set(ng, t + h(ng, tg));
          if (!inOpen.has(ng)) { open.push(ng); inOpen.add(ng); }
        }
      }
    }
    return [];
  }
}

// Compat : un runtime global par défaut (utilisé par les anciens tests et le
// module lui-même) — les MATCHS créent le LEUR et ne l'utilisent plus.
const _defaultRt = new MapRuntime(buildDefaultMap().walls, buildDefaultMap().bushes,
  buildDefaultMap().crates.map(c => ({ ...c, hp: 1 })), buildDefaultMap().world);

/** OBSOLETE — conservé pour compat des anciens tests : remplace la carte du
 *  runtime global. Les matchs ne passent PLUS par ici (MapRuntime par match). */
export function activateMap(map, liveCrates) {
  _defaultRt.walls = map.walls;
  _defaultRt.bushes = map.bushes || [];
  _defaultRt.crates = liveCrates || map.crates.map(c => ({ x: c.x, y: c.y, hp: 1 }));
  _defaultRt.world = map.world || W;
  _defaultRt.rebuildGrid();
}

export const blockedAt = (x, y, r) => _defaultRt.blockedAt(x, y, r);
export const moveCircle = (x, y, dx, dy, r) => _defaultRt.moveCircle(x, y, dx, dy, r);
export const pointInBush = (x, y) => _defaultRt.pointInBush(x, y);
export const rayWall = (x, y, ang, maxDist) => _defaultRt.rayWall(x, y, ang, maxDist);
export const losClear = (x0, y0, x1, y1) => _defaultRt.losClear(x0, y0, x1, y1);
export const findPath = (x0, y0, x1, y1) => _defaultRt.findPath(x0, y0, x1, y1);
