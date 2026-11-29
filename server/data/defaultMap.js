// server/data/defaultMap.js — Map par défaut "Bunker A-7" FORMAT 2 :
// UN SEUL étage, murs en LIGNES entre les points de la grille (style Among Us),
// 9 stations de réparation (poids total 100), chrono de 6 minutes.
// Toutes les pièces et couloirs sont du sol peint ; les murs sont des segments
// fins posés sur les arêtes de la grille, avec des portes = segments absents.
// Validé par scripts/validate_map.js (connectivité, poids, spawns).

const W = 46, H = 34;
const grid = Array.from({ length: H }, () => Array.from({ length: W }, () => ' '));
const lines = [];

/** Peint un rect de sol (x,y = coin haut-gauche, w,h en cellules). */
function paint(x, y, w, h, ch = 'm') {
  for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) {
    if (xx >= 0 && xx < W && yy >= 0 && yy < H) grid[yy][xx] = ch;
  }
}

/** Segment horizontal au point-y Y, de x1 à x2, SANS les portes (gaps de 2 cellules). */
function wallH(x1, x2, Y, gaps = []) {
  let start = x1;
  const stops = gaps.slice().sort((a, b) => a - b);
  for (const g of stops) {
    if (g > start) lines.push([start, Y, Math.min(g, x2), Y]);
    start = Math.max(start, g + 2);
  }
  if (start < x2) lines.push([start, Y, x2, Y]);
}

/** Segment vertical au point-x X, de y1 à y2, SANS les portes. */
function wallV(X, y1, y2, gaps = []) {
  let start = y1;
  const stops = gaps.slice().sort((a, b) => a - b);
  for (const g of stops) {
    if (g > start) lines.push([X, start, X, Math.min(g, y2)]);
    start = Math.max(start, g + 2);
  }
  if (start < y2) lines.push([X, start, X, y2]);
}

/* ---------------- pièces ---------------- */
// Rangée haute (y 2..9)
paint(2, 2, 10, 8, 'm');    // Réacteur x2..11
paint(12, 2, 8, 8, 'm');    // Refroidissement x12..19
paint(21, 2, 7, 8, 'm');    // Sécurité x21..27
paint(29, 2, 14, 8, 'm');   // Électrique x29..42
// Couloir haut (y 10..12)
paint(2, 10, 41, 3, 'c');
// Rangée centrale (y 13..20)
paint(2, 13, 10, 8, 'c');   // Dortoirs x2..11
paint(12, 13, 13, 8, 'c');  // Cafétéria x12..24
paint(26, 13, 8, 8, 'g');   // Ventilation x26..33
paint(35, 13, 8, 11, 'c');  // Fosse droite x35..42 (ouvert y13..23)
// Couloir bas (y 21..23)
paint(2, 21, 33, 3, 'c');
// Rangée basse (y 24..31)
paint(2, 24, 10, 8, 'm');   // Filtration x2..11
paint(13, 24, 8, 8, 'm');   // Pompage x13..20
paint(22, 24, 9, 8, 'c');   // Antenne x22..30
paint(32, 24, 11, 8, 'g');  // Stockage x32..42

// Zones dangereuses (fuites du réacteur / produits chimiques)
paint(3, 8, 2, 2, 'x');
paint(40, 14, 2, 2, 'x');

/* ---------------- cloisons (murs-lignes + portes = trous) ---------------- */
// Séparations rangée haute
wallV(12, 2, 10, [5]);          // réacteur | refroidissement (porte y5-6)
wallV(20, 2, 10, [6]);          // refroidissement | sécurité (porte y6-7)
wallV(28, 2, 10, [5]);          // sécurité | électrique (porte y5-6)
// Rangée haute ↔ couloir haut
wallH(2, 43, 10, [5, 14, 24, 34]); // portes vers réacteur, refroid, sécurité, élec
// Couloir haut ↔ rangée centrale
wallH(2, 43, 13, [5, 17, 29, 38]);
// Séparations rangée centrale
wallV(12, 13, 21, [16]);        // dortoirs | cafétéria
wallV(25, 13, 21, [16]);        // cafétéria | ventilation
wallV(34, 13, 21, [17]);        // ventilation | fosse droite
// Rangée centrale ↔ couloir bas
wallH(2, 35, 21, [5, 18, 29]);
// Couloir bas ↔ rangée basse
wallH(2, 43, 24, [5, 16, 26, 36]);
// Séparations rangée basse
wallV(12, 24, 32, [27]);        // filtration | pompage
wallV(21, 24, 32, [28]);        // pompage | antenne
wallV(31, 24, 32, [27]);        // antenne | stockage

/* ---------------- périmètre automatique ---------------- */
// Contour du sol peint : segment sur chaque arête séparant sol et vide.
const isPainted = (x, y) => x >= 0 && y >= 0 && x < W && y < H && grid[y][x] !== ' ';
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    if (isPainted(x, y)) {
      if (!isPainted(x - 1, y)) lines.push([x, y, x, y + 1]);       // gauche
      if (!isPainted(x + 1, y)) lines.push([x + 1, y, x + 1, y + 1]); // droite
      if (!isPainted(x, y - 1)) lines.push([x, y, x + 1, y]);       // haut
      if (!isPainted(x, y + 1)) lines.push([x, y + 1, x + 1, y + 1]); // bas
    }
  }
}
// Fusion des segments collinéaires contigus (JSON compact)
function mergeSegments(segs) {
  const vMap = new Map(), hMap = new Map();
  for (const [x1, y1, x2, y2] of segs) {
    if (x1 === x2) {
      const k = x1, list = vMap.get(k) || [];
      list.push([Math.min(y1, y2), Math.max(y1, y2)]);
      vMap.set(k, list);
    } else {
      const k = y1, list = hMap.get(k) || [];
      list.push([Math.min(x1, x2), Math.max(x1, x2)]);
      hMap.set(k, list);
    }
  }
  const out = [];
  const merge = (ranges) => {
    ranges.sort((a, b) => a[0] - b[0]);
    let cur = null;
    for (const r of ranges) {
      if (cur && r[0] <= cur[1]) cur[1] = Math.max(cur[1], r[1]);
      else { if (cur) out.push(cur); cur = [r[0], r[1]]; }
    }
    if (cur) out.push(cur);
  };
  for (const [k, list] of vMap) for (const r of merge2(list)) out.push([k, r[0], k, r[1]]);
  for (const [k, list] of hMap) for (const r of merge2(list)) out.push([r[0], k, r[1], k]);
  function merge2(list) {
    list.sort((a, b) => a[0] - b[0]);
    const res = [];
    let cur = null;
    for (const r of list) {
      if (cur && r[0] <= cur[1]) cur[1] = Math.max(cur[1], r[1]);
      else { if (cur) res.push(cur); cur = [r[0], r[1]]; }
    }
    if (cur) res.push(cur);
    return res;
  }
  return out;
}

const defaultMap = {
  id: 'bunker_a7',
  name: 'Bunker A-7',
  name_en: 'Bunker A-7',
  description: 'Bunker souterrain : réacteur, dortoirs, filtration. Réparez-le à 100 % ou éliminez tout le monde !',
  description_en: 'Underground bunker: reactor, dorms, filtration. Repair it to 100% or eliminate everyone!',
  format: 2,
  theme: 'bunker',
  w: W, h: H,
  chronoS: 360,
  floorGrid: grid.map(r => r.join('')),
  walls: { blocks: [], lines: mergeSegments(lines) },
  stations: [
    { id: 'st_reactor',  type: 'reactor',     x: 6,  y: 5,  duration: 22, weight: 15, name: 'Cœur du réacteur',      name_en: 'Reactor core' },
    { id: 'st_cooling',  type: 'cooling',     x: 15, y: 5,  duration: 15, weight: 10, name: 'Refroidissement',       name_en: 'Cooling system' },
    { id: 'st_security', type: 'security',    x: 24, y: 5,  duration: 15, weight: 10, name: 'Système de sécurité',   name_en: 'Security system' },
    { id: 'st_generator',type: 'generator',   x: 33, y: 5,  duration: 15, weight: 10, name: 'Générateur',            name_en: 'Generator' },
    { id: 'st_fuse',     type: 'fuse',        x: 39, y: 5,  duration: 12, weight: 10, name: 'Boîte à fusibles',      name_en: 'Fuse box' },
    { id: 'st_vent',     type: 'ventilation', x: 29, y: 16, duration: 15, weight: 10, name: 'Ventilation',           name_en: 'Ventilation' },
    { id: 'st_filter',   type: 'filter',      x: 6,  y: 27, duration: 15, weight: 10, name: 'Filtration de l’air',   name_en: 'Air filtration' },
    { id: 'st_pump',     type: 'pump',        x: 16, y: 27, duration: 15, weight: 10, name: 'Pompe à eau',           name_en: 'Water pump' },
    { id: 'st_antenna',  type: 'antenna',     x: 26, y: 27, duration: 20, weight: 15, name: 'Antenne de détresse',   name_en: 'Distress antenna' }
  ],
  spawns: [
    { x: 14, y: 15 }, { x: 20, y: 17 },   // Cafétéria
    { x: 5,  y: 15 }, { x: 8,  y: 18 },   // Dortoirs
    { x: 4,  y: 4 },                      // Réacteur
    { x: 15, y: 3 },                      // Refroidissement
    { x: 24, y: 4 },                      // Sécurité
    { x: 34, y: 7 }, { x: 40, y: 3 },     // Électrique
    { x: 30, y: 18 },                     // Ventilation
    { x: 27, y: 29 }, { x: 36, y: 29 }    // Antenne, Stockage
  ]
};

export { defaultMap };
