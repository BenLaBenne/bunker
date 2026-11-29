// server/game/GameMap.js — Map runtime FORMAT 2 (v2) : UN SEUL étage,
// murs en LIGNES entre les points d'une grille (style Among Us) OU murs-blocs,
// sols peints par grille de caractères, stations de réparation, spawns,
// zones dangereuses. Les anciennes maps (format 1, tuiles '#' multi-étages)
// sont converties automatiquement pour rester jouables.

export const FLOOR_CHARS = new Set(['m', 'c', 'g', 'x', ' ']); // m=métal, c=béton, g=caillebotis, x=danger, ' '=vide (solide)

export class GameMap {
  constructor(data) {
    const v2 = data && data.format === 2 ? data : legacyToV2(data);
    this.raw = v2;
    this.id = v2.id;
    this.name = v2.name;
    this.name_en = v2.name_en;
    this.description = v2.description || '';
    this.description_en = v2.description_en || '';
    this.theme = 'bunker';
    this.format = 2;
    this.w = v2.w;
    this.h = v2.h;
    this.chronoS = clampNum(v2.chronoS, 60, 1800, 360);

    // Sols peints : grille de caractères (' ' = hors bunker → solide)
    this.floorGrid = [];
    for (let y = 0; y < this.h; y++) {
      const row = String(v2.floorGrid?.[y] ?? '');
      this.floorGrid.push(row.length >= this.w ? row.slice(0, this.w) : row + ' '.repeat(this.w - row.length));
    }

    // Murs-blocs (cellules pleines)
    this.blocks = new Set();
    for (const b of v2.walls?.blocks || []) {
      if (Array.isArray(b) && Number.isInteger(b[0]) && Number.isInteger(b[1])) {
        this.blocks.add(`${b[0]},${b[1]}`);
      }
    }

    // Murs-lignes : segments axis-alignés ENTRE LES POINTS de la grille.
    // Segment vertical [x, y1, x, y2] avec x point-colonne, y1<y2 : sépare les cellules (x-1,·) et (x,·) sur les rangées y1..y2-1.
    // Segment horizontal [x1, y, x2, y] : sépare les cellules (·, y-1) et (·, y) sur les colonnes x1..x2-1.
    this.segments = [];          // [[x1,y1,x2,y2], ...] normalisés (pour le rendu client)
    this.vEdges = new Set();     // "X,y" = mur entre (X-1,y) et (X,y)
    this.hEdges = new Set();     // "x,Y" = mur entre (x,Y-1) et (x,Y)
    for (const s of v2.walls?.lines || []) {
      if (!Array.isArray(s) || s.length < 4) continue;
      const [a, b, c, d] = s.map(n => Math.round(Number(n)));
      if (![a, b, c, d].every(Number.isFinite)) continue;
      let seg;
      if (a === c && b !== d) seg = [a, Math.min(b, d), a, Math.max(b, d)];
      else if (b === d && a !== c) seg = [Math.min(a, c), b, Math.max(a, c), b];
      else continue;
      this.addSegment(seg[0], seg[1], seg[2], seg[3]);
    }

    // Stations de réparation
    this.stations = (v2.stations || []).map((t, i) => ({
      id: String(t.id || `st${i}`), type: String(t.type || 'generator'),
      x: t.x | 0, y: t.y | 0,
      duration: clampNum(t.duration, 1, 60, 6),
      weight: clampNum(t.weight, 0, 100, Math.round(100 / Math.max(1, (v2.stations || []).length))),
      name: t.name || t.type || 'Station', name_en: t.name_en || t.name_en || t.name || 'Station'
    }));

    // Spawns
    this.spawns = (v2.spawns || []).map(s => ({ x: s.x | 0, y: s.y | 0 }));

    // Cache : cellules solides adjacentes au sol praticable (rendu), zones dangereuses
    this.hazardSet = new Set();
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) {
      if (this.floorGrid[y][x] === 'x') this.hazardSet.add(`${x},${y}`);
    }
    this.wallBlocks = [];       // blocs à dessiner (adjacents au sol praticable)
    for (const k of this.blocks) {
      const [x, y] = k.split(',').map(Number);
      if (this.nearFloor(x, y)) this.wallBlocks.push({ x, y });
    }
  }

  addSegment(x1, y1, x2, y2) {
    const key = `${x1},${y1},${x2},${y2}`;
    if (this.__segKeys?.has(key)) return;
    (this.__segKeys ||= new Set()).add(key);
    this.segments.push([x1, y1, x2, y2]);
    if (x1 === x2) { // vertical : X=x1 sépare (x1-1,·) / (x1,·) sur rangées y1..y2-1
      for (let y = y1; y < y2; y++) this.vEdges.add(`${x1},${y}`);
    } else {          // horizontal : Y=y1 sépare (·,y1-1) / (·,y1) sur colonnes x1..x2-1
      for (let x = x1; x < x2; x++) this.hEdges.add(`${x},${y1}`);
    }
  }

  nearFloor(x, y) {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const ch = this.tile(x + dx, y + dy);
      if (ch !== ' ') return true;
    }
    return false;
  }

  tile(x, y) {
    if (y < 0 || y >= this.h || x < 0 || x >= this.w) return ' ';
    return this.floorGrid[y][x];
  }

  isSolid(x, y) {
    if (y < 0 || y >= this.h || x < 0 || x >= this.w) return true;
    return this.floorGrid[y][x] === ' ' || this.blocks.has(`${x},${y}`);
  }

  edgeBlockedV(X, y) { return this.vEdges.has(`${X},${y}`); }   // entre (X-1,y) et (X,y)
  edgeBlockedH(x, Y) { return this.hEdges.has(`${x},${Y}`); }   // entre (x,Y-1) et (x,Y)

  /** Segments proches d'une cellule (collision cercle/segment). */
  segmentsNear(x, y) {
    const out = [];
    const X0 = x - 1, X1 = x + 2, Y0 = y - 1, Y1 = y + 2;
    for (const s of this.segments) {
      const [a, b, c, d] = s;
      if (a === c) { if (a >= X0 && a <= X1 && d > Y0 && b < Y1) out.push(s); }
      else { if (b >= Y0 && b <= Y1 && c > X0 && a < X1) out.push(s); }
    }
    return out;
  }

  /** Collision cercle (entité) : cellules solides + murs-lignes (épaisseur ~0.12). */
  collides(x, y, r) {
    const T = 0.06; // demi-épaisseur d'un mur-ligne
    const x0 = Math.floor(x - r), x1 = Math.floor(x + r);
    const y0 = Math.floor(y - r), y1 = Math.floor(y + r);
    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) {
        if (!this.isSolid(tx, ty)) continue;
        const cx = Math.max(tx, Math.min(x, tx + 1));
        const cy = Math.max(ty, Math.min(y, ty + 1));
        if ((x - cx) ** 2 + (y - cy) ** 2 < r * r) return true;
      }
    }
    for (const [a, b, c, d] of this.segmentsNear(Math.floor(x), Math.floor(y))) {
      if (distPointSeg(x, y, a, b, c, d) < r + T) return true;
    }
    return false;
  }

  isHazard(x, y) { return this.hazardSet.has(`${x | 0},${y | 0}`); }

  isPassable(x, y) { return !this.isSolid(x, y); }

  toClient() {
    return {
      id: this.id, name: this.name, name_en: this.name_en,
      description: this.description, description_en: this.description_en,
      format: 2, theme: 'bunker', w: this.w, h: this.h, chronoS: this.chronoS,
      floorGrid: this.floorGrid,
      walls: { blocks: [...this.blocks].map(k => k.split(',').map(Number)), lines: this.segments },
      stations: this.stations, spawns: this.spawns
    };
  }
}

/* ---------------- helpers ---------------- */

function clampNum(v, min, max, def) {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
}

function distPointSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  if (l2 === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

/** Conversion d'une map LEGACY (format 1 : grilles de tuiles multi-étages) vers v2. */
export function legacyToV2(data) {
  const floors = Array.isArray(data?.floors) ? data.floors : [];
  const f0 = floors[0]?.grid || [];
  const h = f0.length || data?.h || 20;
  const w = (f0[0] || '').length || data?.w || 28;
  const LEGACY_FLOOR = { '.': 'c', 'p': 'm', 'g': 'g', 'd': 'm', 'e': 'c', 'h': 'x' };
  const floorGrid = [];
  for (let y = 0; y < h; y++) {
    let row = '';
    const src = String(f0[y] ?? '');
    for (let x = 0; x < w; x++) {
      const ch = src[x] ?? ' ';
      row += LEGACY_FLOOR[ch] || ' ';
    }
    floorGrid.push(row);
  }
  const tasks = (data.tasks || []).filter(t => (t.floor | 0) === 0);
  return {
    id: data.id, name: data.name, name_en: data.name_en,
    description: data.description, description_en: data.description_en,
    format: 2, w, h,
    chronoS: data.radiation?.repairTimeS || 360,
    floorGrid,
    walls: { blocks: [], lines: [] },
    stations: tasks.map((t, i) => ({
      id: t.id || `st${i}`, type: t.type || 'generator', x: t.x | 0, y: t.y | 0,
      duration: t.duration || 5, weight: t.weight || 10, name: t.name, name_en: t.name_en
    })),
    spawns: (data.spawns || []).filter(s => (s.floor | 0) === 0).map(s => ({ x: s.x | 0, y: s.y | 0 }))
  };
}
