// server/game/Pathfinding.js — A* sur la grille (UN étage, maps FORMAT 2).
// Les voisins sont praticables si la cellule cible n'est pas solide ET si
// aucun mur-ligne ne bloque l'arête entre les deux cellules.

const DIRS = [
  [1, 0, 'v', 1], [-1, 0, 'v', 0], [0, 1, 'h', 1], [0, -1, 'h', 0]
];

/**
 * A* : retourne une liste de {x, y} (cellules) ou null.
 * @param {import('./GameMap.js').GameMap} map
 */
export function astarFloor(map, sx, sy, tx, ty, maxNodes = 9000) {
  if (map.isSolid(tx, ty)) return null;
  if (sx === tx && sy === ty) return [{ x: sx, y: sy }];
  const key = (x, y) => y * map.w + x;
  const open = [{ x: sx, y: sy, g: 0, f: Math.abs(tx - sx) + Math.abs(ty - sy), parent: null }];
  const best = new Map([[key(sx, sy), 0]]);
  let nodes = 0;
  while (open.length) {
    // extraction du min (grilles moyennes → scan simple suffisant)
    let mi = 0;
    for (let i = 1; i < open.length; i++) if (open[i].f < open[mi].f) mi = i;
    const cur = open.splice(mi, 1)[0];
    if (cur.x === tx && cur.y === ty) {
      const path = [];
      let n = cur;
      while (n) { path.push({ x: n.x, y: n.y }); n = n.parent; }
      path.reverse();
      return path;
    }
    if (++nodes > maxNodes) return null;
    for (const [dx, dy, kind, side] of DIRS) {
      const nx = cur.x + dx, ny = cur.y + dy;
      if (nx < 0 || ny < 0 || nx >= map.w || ny >= map.h) continue;
      if (map.isSolid(nx, ny)) continue;
      // mur-ligne entre (cur) et (nx,ny) ?
      if (kind === 'v') {
        const X = side === 1 ? cur.x + 1 : cur.x;
        if (map.edgeBlockedV(X, cur.y)) continue;
      } else {
        const Y = side === 1 ? cur.y + 1 : cur.y;
        if (map.edgeBlockedH(cur.x, Y)) continue;
      }
      const g = cur.g + 1;
      const k = key(nx, ny);
      if (best.has(k) && best.get(k) <= g) continue;
      best.set(k, g);
      open.push({ x: nx, y: ny, g, f: g + Math.abs(tx - nx) + Math.abs(ty - ny), parent: cur });
    }
  }
  return null;
}
