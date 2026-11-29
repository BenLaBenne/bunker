// server/game/Pathfinding.js — A* sur la grille (UN étage, maps FORMAT 2).
// Les voisins sont praticables si la cellule cible n'est pas solide ET si
// aucun mur-ligne ne bloque l'arête entre les deux cellules.
// Optimisé : tas binaire + tableaux typés réutilisés + stamps de génération
// (zéro allocation par nœud visité, aucune Map/Set).

const DIRS = [
  [1, 0, 'v', 1], [-1, 0, 'v', 0], [0, 1, 'h', 1], [0, -1, 'h', 0]
];

// Scratch réutilisés entre les appels (redimensionnés si la map change)
let S = null;
let GEN = 0;

function scratch(w, h) {
  const n = w * h;
  if (!S || S.w !== w || S.h !== h) {
    S = {
      w, h,
      g: new Float32Array(n),      // coût depuis le départ
      f: new Float32Array(n),      // g + heuristique
      parent: new Int32Array(n),
      stamp: new Uint32Array(n),   // stamp[idx] === GEN → visité cette recherche
      heap: new Int32Array(n + 1), // tas binaire : indices de cellules, heap[0] = taille
      heapPos: new Int32Array(n)   // position dans le tas (0 = absent)
    };
    GEN = 0;
  }
  return S;
}

/** Tas binaire min sur s.f[] — push d'un indice de cellule. */
function heapPush(s, idx) {
  const heap = s.heap;
  let i = ++heap[0];
  heap[i] = idx;
  s.heapPos[idx] = i;
  const fi = s.f[idx];
  while (i > 1) {
    const p = i >> 1;
    if (s.f[heap[p]] <= fi) break;
    heap[i] = heap[p];
    s.heapPos[heap[i]] = i;
    i = p;
  }
  heap[i] = idx;
  s.heapPos[idx] = i;
}

/** Retire et retourne l'indice de cellule de f[] minimal. */
function heapPop(s) {
  const heap = s.heap;
  const top = heap[1];
  s.heapPos[top] = 0;
  const last = heap[heap[0]--];
  if (heap[0] === 0) return top;
  // rééquilibrage : remonte le dernier élément à la racine puis sift-down
  const fLast = s.f[last];
  let i = 1;
  const n = heap[0];
  while (true) {
    const l = i << 1;
    if (l > n) break;
    const r = l + 1;
    let m = (r <= n && s.f[heap[r]] < s.f[heap[l]]) ? r : l;
    if (s.f[heap[m]] >= fLast) break;
    heap[i] = heap[m];
    s.heapPos[heap[i]] = i;
    i = m;
  }
  heap[i] = last;
  s.heapPos[last] = i;
  return top;
}

/** Sift-up générique (decrease-key après relâchement d'arc). */
function heapSiftUp(s, idx) {
  const heap = s.heap;
  let i = s.heapPos[idx];
  if (i <= 0) return;
  const fi = s.f[idx];
  while (i > 1) {
    const p = i >> 1;
    if (s.f[heap[p]] <= fi) break;
    heap[i] = heap[p];
    s.heapPos[heap[i]] = i;
    i = p;
  }
  heap[i] = idx;
  s.heapPos[idx] = i;
}

/**
 * A* : retourne une liste de {x, y} (cellules) ou null.
 * @param {import('./GameMap.js').GameMap} map
 */
export function astarFloor(map, sx, sy, tx, ty, maxNodes = 6000) {
  const { w, h } = map;
  if (sx < 0 || sy < 0 || sx >= w || sy >= h) return null;
  if (ty < 0 || tx < 0 || tx >= w || ty >= h) return null;
  if (map.isSolid(tx, ty) || map.isSolid(sx, sy)) return null;
  if (sx === tx && sy === ty) return [{ x: sx, y: sy }];

  const s = scratch(w, h);
  GEN++;
  const start = sy * w + sx, goal = ty * w + tx;
  s.g[start] = 0;
  s.f[start] = Math.abs(tx - sx) + Math.abs(ty - sy);
  s.stamp[start] = GEN;
  s.parent[start] = -1;
  s.heap[0] = 0;
  s.heapPos[start] = -1;
  heapPush(s, start);
  let nodes = 0;
  while (s.heap[0] > 0) {
    const cur = heapPop(s);
    if (cur === goal) {
      const path = [];
      let n = cur;
      while (n !== -1) {
        path.push({ x: n % w, y: (n / w) | 0 });
        n = s.parent[n];
      }
      path.reverse();
      return path;
    }
    if (++nodes > maxNodes) return null;
    const cx = cur % w, cy = (cur / w) | 0;
    const gCur = s.g[cur];
    for (let d = 0; d < 4; d++) {
      const nx = cx + DIRS[d][0], ny = cy + DIRS[d][1];
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      if (map.isSolid(nx, ny)) continue;
      // mur-ligne entre (cur) et (nx,ny) ?
      if (DIRS[d][2] === 'v') {
        const X = DIRS[d][3] === 1 ? cx + 1 : cx;
        if (map.edgeBlockedV(X, cy)) continue;
      } else {
        const Y = DIRS[d][3] === 1 ? cy + 1 : cy;
        if (map.edgeBlockedH(cx, Y)) continue;
      }
      const nIdx = ny * w + nx;
      const g = gCur + 1;
      const visited = s.stamp[nIdx] === GEN;
      if (visited && s.g[nIdx] <= g) continue;
      s.g[nIdx] = g;
      s.f[nIdx] = g + Math.abs(tx - nx) + Math.abs(ty - ny);
      s.parent[nIdx] = cur;
      if (visited) {
        heapSiftUp(s, nIdx);
      } else {
        s.stamp[nIdx] = GEN;
        heapPush(s, nIdx);
      }
    }
  }
  return null;
}
