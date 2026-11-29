<<<<<<< HEAD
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
=======
// server/data/defaultMap.js — Map par défaut "Bunker A-7" : 3 étages, 9 tâches,
// 4 paires d'escaliers, zone d'évacuation. Construite programmatiquement puis
// validée par scripts/validate_map.js (connectivité, paires d'escaliers, poids).

// Légende tuiles : '#'=mur, ' '=vide (roche), '.'=sol béton, 'p'=plaques métal,
// 'g'=caillebotis, 'h'=zone dangereuse, 'd'=porte, 'e'=zone d'évacuation
const W = 28, H = 20;

function makeGrid() {
  return Array.from({ length: H }, () => Array.from({ length: W }, () => ' '));
}
function carve(grid, x1, y1, x2, y2, t) {
  for (let y = y1; y <= y2; y++) for (let x = x1; x <= x2; x++) {
    if (x >= 0 && x < W && y >= 0 && y < H) grid[y][x] = t;
  }
}
function set(grid, x, y, t) {
  if (x >= 0 && x < W && y >= 0 && y < H) grid[y][x] = t;
}

function buildFloor0() {
  const g = makeGrid();
  carve(g, 1, 1, 7, 7, 'p');                       // Salle réacteur
  for (const [x, y] of [[3,3],[4,3],[5,3],[3,4],[5,4],[3,5],[4,5],[5,5]]) set(g, x, y, 'h');
  carve(g, 10, 1, 16, 6, 'p');                     // Refroidissement
  carve(g, 19, 1, 26, 8, 'p');                     // Générateur
  carve(g, 1, 9, 26, 10, 'g');                     // Couloir principal
  carve(g, 1, 12, 6, 18, '.');                     // Filtration d'air
  carve(g, 9, 12, 18, 18, '.');                    // Hall des spawns
  carve(g, 21, 12, 26, 18, '.');                   // Sécurité
  set(g, 4, 8, 'd'); set(g, 13, 7, 'd'); set(g, 13, 8, 'd'); set(g, 23, 9, 'd');
  set(g, 4, 11, 'd'); set(g, 13, 11, 'd'); set(g, 24, 11, 'd');
  return g;
}

function buildFloor1() {
  const g = makeGrid();
  carve(g, 1, 1, 8, 7, '.');                       // Dortoir
  carve(g, 10, 1, 16, 6, '.');                     // Réfectoire
  carve(g, 19, 1, 26, 8, 'p');                     // Portes de confinement
  carve(g, 1, 9, 26, 10, 'g');                     // Couloir
  carve(g, 1, 12, 6, 18, '.');                     // Éclairage
  carve(g, 9, 12, 18, 18, '.');                    // Réserve
  carve(g, 21, 12, 26, 18, '.');                   // Ventilation
  set(g, 4, 8, 'd'); set(g, 13, 7, 'd'); set(g, 13, 8, 'd'); set(g, 23, 9, 'd');
  set(g, 4, 11, 'd'); set(g, 13, 11, 'd'); set(g, 24, 11, 'd');
  return g;
}

function buildFloor2() {
  const g = makeGrid();
  carve(g, 2, 2, 8, 7, 'p');                       // Annexe ventilation
  carve(g, 11, 1, 17, 6, 'p');                     // Poste de contrôle
  carve(g, 1, 9, 26, 10, 'g');                     // Couloir de surface
  carve(g, 12, 12, 18, 16, 'e');                   // Zone d'évacuation
  for (const [x, y] of [[10,13],[20,13],[12,17],[18,17]]) set(g, x, y, 'h');
  set(g, 5, 8, 'd'); set(g, 14, 7, 'd'); set(g, 14, 8, 'd');
  set(g, 8, 11, 'd'); set(g, 24, 11, 'd'); set(g, 15, 11, 'd');
  return g;
>>>>>>> 2813e395a151f2426e59f202e939971cf129ee40
}

const defaultMap = {
  id: 'bunker_a7',
  name: 'Bunker A-7',
  name_en: 'Bunker A-7',
<<<<<<< HEAD
  description: 'Bunker souterrain : réacteur, dortoirs, filtration. Réparez-le à 100 % ou éliminez tout le monde !',
  description_en: 'Underground bunker: reactor, dorms, filtration. Repair it to 100% or eliminate everyone!',
  format: 2,
  theme: 'bunker',
  w: W, h: H,
  chronoS: 360,
  floorGrid: grid.map(r => r.join('')),
  walls: { blocks: [], lines: mergeSegments(lines) },
  stations: [
    { id: 'st_reactor',  type: 'reactor',     x: 6,  y: 5,  duration: 9, weight: 15, name: 'Cœur du réacteur',      name_en: 'Reactor core' },
    { id: 'st_cooling',  type: 'cooling',     x: 15, y: 5,  duration: 6, weight: 10, name: 'Refroidissement',       name_en: 'Cooling system' },
    { id: 'st_security', type: 'security',    x: 24, y: 5,  duration: 6, weight: 10, name: 'Système de sécurité',   name_en: 'Security system' },
    { id: 'st_generator',type: 'generator',   x: 33, y: 5,  duration: 6, weight: 10, name: 'Générateur',            name_en: 'Generator' },
    { id: 'st_fuse',     type: 'fuse',        x: 39, y: 5,  duration: 5, weight: 10, name: 'Boîte à fusibles',      name_en: 'Fuse box' },
    { id: 'st_vent',     type: 'ventilation', x: 29, y: 16, duration: 6, weight: 10, name: 'Ventilation',           name_en: 'Ventilation' },
    { id: 'st_filter',   type: 'filter',      x: 6,  y: 27, duration: 6, weight: 10, name: 'Filtration de l’air',   name_en: 'Air filtration' },
    { id: 'st_pump',     type: 'pump',        x: 16, y: 27, duration: 6, weight: 10, name: 'Pompe à eau',           name_en: 'Water pump' },
    { id: 'st_antenna',  type: 'antenna',     x: 26, y: 27, duration: 8, weight: 15, name: 'Antenne de détresse',   name_en: 'Distress antenna' }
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
=======
  description: 'Bunker nucléaire sur 3 niveaux : réacteur, habitation et surface.',
  description_en: 'A 3-level nuclear bunker: reactor, living quarters and surface.',
  theme: 'bunker',
  w: W, h: H,
  // Paramètres d'intoxication propres à la map (surchargent la config globale)
  radiation: {
    repairTimeS: 360,
    graceS: 90,
    armorDrain: 3.5,
    damage: 5,
    maxSurviveS: 240
  },
  floors: [
    { name: 'Réacteur', name_en: 'Reactor', grid: buildFloor0().map(r => r.join('')) },
    { name: 'Habitation', name_en: 'Living quarters', grid: buildFloor1().map(r => r.join('')) },
    { name: 'Surface', name_en: 'Surface', grid: buildFloor2().map(r => r.join('')) }
  ],
  stairs: [
    { id: 's1', floor: 0, x: 2, y: 10, dir: 'up', to: { floor: 1, x: 2, y: 10 } },
    { id: 's1d', floor: 1, x: 2, y: 10, dir: 'down', to: { floor: 0, x: 2, y: 10 } },
    { id: 's2', floor: 0, x: 17, y: 10, dir: 'up', to: { floor: 1, x: 17, y: 10 } },
    { id: 's2d', floor: 1, x: 17, y: 10, dir: 'down', to: { floor: 0, x: 17, y: 10 } },
    { id: 's3', floor: 1, x: 8, y: 10, dir: 'up', to: { floor: 2, x: 8, y: 10 } },
    { id: 's3d', floor: 2, x: 8, y: 10, dir: 'down', to: { floor: 1, x: 8, y: 10 } },
    { id: 's4', floor: 1, x: 24, y: 10, dir: 'up', to: { floor: 2, x: 24, y: 10 } },
    { id: 's4d', floor: 2, x: 24, y: 10, dir: 'down', to: { floor: 1, x: 24, y: 10 } }
  ],
  tasks: [
    { id: 't_reactor',    type: 'reactor',    floor: 0, x: 4,  y: 4,  duration: 8, weight: 15, name: 'Réacteur nucléaire',      name_en: 'Nuclear reactor' },
    { id: 't_cooling',    type: 'cooling',    floor: 0, x: 13, y: 3,  duration: 5, weight: 10, name: 'Refroidissement',         name_en: 'Cooling system' },
    { id: 't_generator',  type: 'generator',  floor: 0, x: 23, y: 4,  duration: 6, weight: 10, name: 'Générateur électrique',   name_en: 'Electric generator' },
    { id: 't_filter',     type: 'filter',     floor: 0, x: 3,  y: 15, duration: 5, weight: 10, name: 'Filtration de l’air',     name_en: 'Air filtration' },
    { id: 't_security',   type: 'security',   floor: 0, x: 24, y: 15, duration: 5, weight: 10, name: 'Système de sécurité',     name_en: 'Security system' },
    { id: 't_containment',type: 'containment',floor: 1, x: 23, y: 3,  duration: 6, weight: 12, name: 'Portes de confinement',   name_en: 'Containment doors' },
    { id: 't_lights',     type: 'lights',     floor: 1, x: 3,  y: 14, duration: 4, weight: 8,  name: 'Éclairage',               name_en: 'Lighting' },
    { id: 't_ventilation',type: 'ventilation',floor: 1, x: 24, y: 15, duration: 5, weight: 10, name: 'Ventilation',             name_en: 'Ventilation' },
    { id: 't_beacon',     type: 'beacon',     floor: 2, x: 15, y: 14, duration: 5, weight: 15, name: 'Balisage d’évacuation',   name_en: 'Evac beacon' }
  ],
  spawns: [
    { floor: 0, x: 11, y: 14 }, { floor: 0, x: 13, y: 14 }, { floor: 0, x: 15, y: 14 },
    { floor: 0, x: 11, y: 16 }, { floor: 0, x: 13, y: 16 }, { floor: 0, x: 15, y: 16 },
    { floor: 0, x: 12, y: 15 }, { floor: 0, x: 14, y: 15 }, { floor: 0, x: 16, y: 15 },
    { floor: 0, x: 12, y: 13 }
  ],
  evac: [], // dérivé des tuiles 'e' du sol de la map (zone d'évacuation)
  hazardTiles: [] // dérivé des tuiles 'h'
>>>>>>> 2813e395a151f2426e59f202e939971cf129ee40
};

export { defaultMap };
