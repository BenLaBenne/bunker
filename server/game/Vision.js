// server/game/Vision.js — Vision & ligne de vue pour maps FORMAT 2.
// Le raycast suit la grille cellule par cellule (DDA/Amanatides-Woo) et teste
// les murs-lignes posés exactement SUR les arêtes de la grille : occlusion précise.
// Une cellule solide (hors bunker, mur-bloc) bloque la vue.
// Optimisé : arêtes/solides = tableaux typés (voir GameMap), zéro string alloc.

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

/** Ensemble des tuiles visibles (indices numériques y*w+x) depuis (px,py) :
 *  rayon + occlusion, murs adjacents ajoutés pour la lisibilité des cloisons. */
export function visibleTiles(map, px, py, radius) {
  const visible = new Set();
  const cx = Math.floor(px), cy = Math.floor(py);
  const R = Math.ceil(radius);
  const { w, h } = map;
  for (let dy = -R; dy <= R; dy++) {
    for (let dx = -R; dx <= R; dx++) {
      const tx = cx + dx, ty = cy + dy;
      if (tx < 0 || ty < 0 || tx >= w || ty >= h) continue;
      if (dx * dx + dy * dy > radius * radius) continue;
      if (los(map, px, py, tx + 0.5, ty + 0.5)) visible.add(ty * w + tx);
    }
  }
  // murs (cellules solides) touchant une tuile visible → visibles pour le rendu
  const walls = [];
  for (const idx of visible) {
    const x = idx % w, y = (idx / w) | 0;
    for (let ddy = -1; ddy <= 1; ddy++) for (let ddx = -1; ddx <= 1; ddx++) {
      const wx = x + ddx, wy = y + ddy;
      if (map.isSolid(wx, wy)) walls.push(wy * w + wx);
    }
  }
  for (const idx of walls) visible.add(idx);
  return visible;
}

/** Un point (entité) est-il visible depuis (px,py) ? */
export function pointVisible(map, px, py, tx, ty, radius) {
  const dx = tx - px, dy = ty - py;
  const d2 = dx * dx + dy * dy;
  if (d2 > radius * radius) return false;
  if (d2 < 1.21) return true; // à bout portant (~1.1)
  return los(map, px, py, tx, ty);
}
