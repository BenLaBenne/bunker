// server/game/Vision.js — Vision & ligne de vue pour maps FORMAT 2.
// Le raycast suit la grille cellule par cellule (DDA/Amanatides-Woo) et teste
// les murs-lignes posés exactement SUR les arêtes de la grille : occlusion précise.
// Une cellule solide (hors bunker, mur-bloc) bloque la vue.

/**
 * Ligne de vue entre deux points (coordonnées flottantes en cases).
 * Retourne false si un mur-ligne ou une cellule solide coupe le trajet.
 */
export function los(map, x0, y0, x1, y1) {
  let x = Math.floor(x0), y = Math.floor(y0);
  const tx = Math.floor(x1), ty = Math.floor(y1);
  if (map.isSolid(x, y) || map.isSolid(tx, ty)) return false;
  const dx = x1 - x0, dy = y1 - y0;
  const stepX = dx > 0 ? 1 : -1, stepY = dy > 0 ? 1 : -1;
  const tDX = dx !== 0 ? Math.abs(1 / dx) : Infinity;
  const tDY = dy !== 0 ? Math.abs(1 / dy) : Infinity;
  let tMaxX = dx !== 0 ? (stepX > 0 ? (x + 1 - x0) : (x0 - x)) * tDX : Infinity;
  let tMaxY = dy !== 0 ? (stepY > 0 ? (y + 1 - y0) : (y0 - y)) * tDY : Infinity;
  let guard = 512;
  while ((x !== tx || y !== ty) && guard-- > 0) {
    if (tMaxX < tMaxY) {
      const edgeX = stepX > 0 ? x + 1 : x;      // mur entre (edgeX-1,y) et (edgeX,y)
      if (map.edgeBlockedV(edgeX, y)) return false;
      x += stepX; tMaxX += tDX;
    } else {
      const edgeY = stepY > 0 ? y + 1 : y;      // mur entre (x,edgeY-1) et (x,edgeY)
      if (map.edgeBlockedH(x, edgeY)) return false;
      y += stepY; tMaxY += tDY;
    }
    if (map.isSolid(x, y)) return false;
  }
  return true;
}

/** Ensemble des tuiles visibles "x,y" depuis (px,py) : rayon + occlusion,
 *  murs adjacents ajoutés pour la lisibilité des cloisons. */
export function visibleTiles(map, px, py, radius) {
  const visible = new Set();
  const cx = Math.floor(px), cy = Math.floor(py);
  const R = Math.ceil(radius);
  for (let dy = -R; dy <= R; dy++) {
    for (let dx = -R; dx <= R; dx++) {
      const tx = cx + dx, ty = cy + dy;
      if (tx < 0 || ty < 0 || tx >= map.w || ty >= map.h) continue;
      if (dx * dx + dy * dy > radius * radius) continue;
      if (los(map, px, py, tx + 0.5, ty + 0.5)) visible.add(`${tx},${ty}`);
    }
  }
  // murs (cellules solides) touchant une tuile visible → visibles pour le rendu
  const walls = new Set();
  for (const k of visible) {
    const [x, y] = k.split(',').map(Number);
    for (let ddy = -1; ddy <= 1; ddy++) for (let ddx = -1; ddx <= 1; ddx++) {
      const wx = x + ddx, wy = y + ddy;
      if (map.isSolid(wx, wy)) walls.add(`${wx},${wy}`);
    }
  }
  for (const w of walls) visible.add(w);
  return visible;
}

/** Un point (entité) est-il visible depuis (px,py) ? */
export function pointVisible(map, px, py, tx, ty, radius) {
  const d = Math.hypot(tx - px, ty - py);
  if (d > radius) return false;
  if (d < 1.1) return true; // à bout portant
  return los(map, px, py, tx, ty);
}
