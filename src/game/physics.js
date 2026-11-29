// src/game/physics.js — Collisions côté client (identiques au serveur) pour la
// prédiction locale du déplacement. Murs = AABB, caisses vivantes = cercles.
// moveCircle : sous-pas de 8 px + glissement axe par axe + affinage dichotomie
// (même algorithme que server/game/map.js → prédiction serveur exacte).

let walls = [], crates = [], crateR = 26;

export function setCollisionMap(map, crateList, rCrate) {
  walls = map.walls || [];
  crates = crateList || [];
  if (rCrate) crateR = rCrate;
}

export function setCrates(crateList) { crates = crateList; }

export function blockedAt(x, y, r) {
  for (let i = 0; i < walls.length; i++) {
    const w = walls[i];
    const cx = Math.max(w[0], Math.min(x, w[0] + w[2])), cy = Math.max(w[1], Math.min(y, w[1] + w[3]));
    if ((x - cx) * (x - cx) + (y - cy) * (y - cy) < r * r) return true;
  }
  for (let i = 0; i < crates.length; i++) {
    const c = crates[i];
    if (c.hp > 0 && (x - c.x) * (x - c.x) + (y - c.y) * (y - c.y) < (r + crateR) * (r + crateR)) return true;
  }
  return false;
}

/** Déplacement avec glissement le long des murs (sous-pas + dichotomie). */
export function moveCircle(x, y, dx, dy, r) {
  const total = Math.hypot(dx, dy);
  const steps = Math.max(1, Math.ceil(total / 8));
  let cx = x, cy = y;
  for (let i = 0; i < steps; i++) {
    const sx = dx / steps, sy = dy / steps;
    let nx = cx + sx, ny = cy + sy;
    if (!blockedAt(nx, ny, r)) { cx = nx; cy = ny; continue; }
    nx = cx + sx;
    if (blockedAt(nx, cy, r)) {
      nx = cx;
      for (let s = sx; Math.abs(s) > 0.5; s *= 0.5) {
        if (!blockedAt(cx + s, cy, r)) { nx = cx + s; break; }
      }
    }
    ny = cy + sy;
    if (blockedAt(nx, ny, r)) {
      ny = cy;
      for (let s = sy; Math.abs(s) > 0.5; s *= 0.5) {
        if (!blockedAt(nx, cy + s, r)) { ny = cy + s; break; }
      }
    }
    if (nx === cx && ny === cy) break;
    cx = nx; cy = ny;
  }
  return [cx, cy];
}

/** Rayon contre murs + caisses : distance d'impact ou maxDist. */
export function rayWall(x, y, ang, maxDist) {
  const dx = Math.cos(ang), dy = Math.sin(ang);
  let best = maxDist;
  for (let i = 0; i < walls.length; i++) {
    const w = walls[i];
    let t0 = 0, t1 = best, ok = true;
    for (let axis = 0; axis < 2 && ok; axis++) {
      const o = axis === 0 ? x : y, d = axis === 0 ? dx : dy;
      const lo = axis === 0 ? w[0] : w[1], hi = axis === 0 ? w[0] + w[2] : w[1] + w[3];
      if (Math.abs(d) < 1e-9) { if (o < lo || o > hi) ok = false; continue; }
      let ta = (lo - o) / d, tb = (hi - o) / d;
      if (ta > tb) { const s = ta; ta = tb; tb = s; }
      t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
      if (t0 > t1) ok = false;
    }
    if (ok && t0 < best && t0 > 0) best = t0;
  }
  for (let i = 0; i < crates.length; i++) {
    const c = crates[i];
    if (c.hp <= 0) continue;
    const fx = x - c.x, fy = y - c.y;
    const b = fx * dx + fy * dy;
    const cc = fx * fx + fy * fy - crateR * crateR;
    const disc = b * b - cc;
    if (disc < 0) continue;
    const t = -b - Math.sqrt(disc);
    if (t > 0 && t < best) best = t;
  }
  return best;
}

export function losClear(x0, y0, x1, y1) {
  const d = Math.hypot(x1 - x0, y1 - y0);
  if (d < 1) return true;
  return rayWall(x0, y0, Math.atan2(y1 - y0, x1 - x0), d) >= d - 1;
}

export function pointInBush(bushes, x, y) {
  for (let i = 0; i < bushes.length; i++) {
    const b = bushes[i];
    if (x >= b[0] && x <= b[0] + b[2] && y >= b[1] && y <= b[1] + b[3]) return true;
  }
  return false;
}
