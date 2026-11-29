<<<<<<< HEAD
// src/world/GameMap.js — Miroir client FORMAT 2 : sols peints, murs-lignes
// entre les points de la grille + murs-blocs, stations, spawns, collisions,
// LOS DDA pour le brouillard de guerre (même algorithme que le serveur).
=======
// src/world/GameMap.js — Miroir client de la map : grilles, collisions locales,
// LOS pour le fog of war (même algorithme que le serveur, calculé localement).
>>>>>>> 2813e395a151f2426e59f202e939971cf129ee40

const DIRS8 = [[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1],[1,-1]];

export class GameMap {
  constructor(data) {
    this.raw = data;
    this.id = data.id;
<<<<<<< HEAD
    this.name = data.name;
    this.w = data.w;
    this.h = data.h;
    this.chronoS = data.chronoS || 360;
    this.format = 2;
    this.floorGrid = [];
    for (let y = 0; y < this.h; y++) {
      const row = String(data.floorGrid?.[y] ?? '');
      this.floorGrid.push(row.length >= this.w ? row.slice(0, this.w) : row + ' '.repeat(this.w - row.length));
    }
    this.blocks = new Set();
    for (const b of data.walls?.blocks || []) this.blocks.add(`${b[0]},${b[1]}`);
    // segments (rendu + collision) + arêtes (LOS / pathfinding)
    this.segments = [];
    this.vEdges = new Set();   // "X,y" mur entre (X-1,y) et (X,y)
    this.hEdges = new Set();   // "x,Y" mur entre (x,Y-1) et (x,Y)
    this.__segKeys = new Set();
    for (const s of data.walls?.lines || []) {
      const [a, b, c, d] = s.map(Number);
      if (a === c && b !== d) this.addSegment(a, Math.min(b, d), a, Math.max(b, d));
      else if (b === d && a !== c) this.addSegment(Math.min(a, c), b, Math.max(a, c), b);
    }
    this.stations = data.stations || [];
    this.spawns = data.spawns || [];
    // cellules solides à dessiner (adjacentes au sol praticable)
    this.wallBlocks = [];
    for (const k of this.blocks) {
      const [x, y] = k.split(',').map(Number);
      if (this.nearFloor(x, y)) this.wallBlocks.push({ x, y });
    }
    // Mémoire de brouillard : 0 = inconnu, 1 = exploré, 2 = visible
    this.fog = Array.from({ length: this.h }, () => new Uint8Array(this.w));
  }

  addSegment(x1, y1, x2, y2) {
    const key = `${x1},${y1},${x2},${y2}`;
    if (this.__segKeys.has(key)) return;
    this.__segKeys.add(key);
    this.segments.push([x1, y1, x2, y2]);
    if (x1 === x2) { for (let y = y1; y < y2; y++) this.vEdges.add(`${x1},${y}`); }
    else { for (let x = x1; x < x2; x++) this.hEdges.add(`${x},${y1}`); }
  }

  nearFloor(x, y) {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (this.tile(x + dx, y + dy) !== ' ') return true;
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

  edgeBlockedV(X, y) { return this.vEdges.has(`${X},${y}`); }
  edgeBlockedH(x, Y) { return this.hEdges.has(`${x},${Y}`); }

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

  collides(x, y, r) {
    const T = 0.06;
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
      const dx = c - a, dy = d - b;
      const l2 = dx * dx + dy * dy;
      let t = l2 ? ((x - a) * dx + (y - b) * dy) / l2 : 0;
      t = Math.max(0, Math.min(1, t));
      if (Math.hypot(x - (a + t * dx), y - (b + t * dy)) < r + T) return true;
    }
    return false;
  }

  /** LOS DDA avec murs-lignes sur les arêtes (identique serveur). */
  los(x0, y0, x1, y1) {
    let x = Math.floor(x0), y = Math.floor(y0);
    const tx = Math.floor(x1), ty = Math.floor(y1);
    if (this.isSolid(x, y) || this.isSolid(tx, ty)) return false;
    const dx = x1 - x0, dy = y1 - y0;
    const stepX = dx > 0 ? 1 : -1, stepY = dy > 0 ? 1 : -1;
    const tDX = dx !== 0 ? Math.abs(1 / dx) : Infinity;
    const tDY = dy !== 0 ? Math.abs(1 / dy) : Infinity;
    let tMaxX = dx !== 0 ? (stepX > 0 ? (x + 1 - x0) : (x0 - x)) * tDX : Infinity;
    let tMaxY = dy !== 0 ? (stepY > 0 ? (y + 1 - y0) : (y0 - y)) * tDY : Infinity;
    let guard = 512;
    while ((x !== tx || y !== ty) && guard-- > 0) {
      if (tMaxX < tMaxY) {
        if (this.edgeBlockedV(stepX > 0 ? x + 1 : x, y)) return false;
        x += stepX; tMaxX += tDX;
      } else {
        if (this.edgeBlockedH(x, stepY > 0 ? y + 1 : y)) return false;
        y += stepY; tMaxY += tDY;
      }
      if (this.isSolid(x, y)) return false;
    }
    return true;
  }

  /** Met à jour le fog autour d'une position. Retourne true si changé. */
  updateFog(px, py, radius) {
    const grid = this.fog;
    let changed = false;
    const visible = new Set();
    const cx = Math.floor(px), cy = Math.floor(py);
    const R = Math.ceil(radius);
=======
    this.w = data.w;
    this.h = data.h;
    this.floors = data.floors.map(f => ({
      name: f.name, name_en: f.name_en,
      grid: f.grid.map(r => r.split(''))
    }));
    this.stairs = data.stairs || [];
    this.tasks = data.tasks || [];
    this.spawns = data.spawns || [];
    this.evacTiles = data.evac || [];
    this.hazardTiles = data.hazardTiles || [];
    this.stairByTile = new Map();
    for (const s of this.stairs) {
      this.stairByTile.set(`${s.floor}:${s.x},${s.y}`, s);
    }
    // Mémoire de brouillard : 0 = inconnu, 1 = exploré, 2 = visible
    this.fog = this.floors.map(() => Array.from({ length: this.h }, () => new Uint8Array(this.w)));
    this.floorCount = this.floors.length;
  }

  tile(floor, x, y) {
    const f = this.floors[floor];
    if (!f || y < 0 || y >= this.h || x < 0 || x >= this.w) return ' ';
    return f.grid[y][x];
  }

  isSolid(floor, x, y) {
    const t = this.tile(floor, x, y);
    return t === '#' || t === ' ' || t === undefined;
  }

  isOpaque(floor, x, y) {
    const t = this.tile(floor, x, y);
    return t === '#' || t === ' ' || t === undefined;
  }

  stairAt(floor, x, y) {
    return this.stairByTile.get(`${floor}:${x},${y}`) || null;
  }

  isEvacTile(floor, x, y) {
    return this.tile(floor, x, y) === 'e';
  }

  los(x0, y0, x1, y1, floor) {
    let dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0);
    let sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx - dy;
    let x = x0, y = y0;
    while (true) {
      if (x === x1 && y === y1) return true;
      const e2 = 2 * err;
      if (e2 > -dy) { err -= dy; x += sx; }
      if (e2 < dx) { err += dx; y += sy; }
      if ((x !== x1 || y !== y1) && this.isOpaque(floor, x, y)) return false;
    }
  }

  /** Met à jour le fog autour d'une position. Retourne true si le fog a changé. */
  updateFog(floor, px, py, radius) {
    const grid = this.fog[floor];
    const cx = Math.floor(px), cy = Math.floor(py);
    let changed = false;
    const R = Math.ceil(radius);
    const visible = new Set();
>>>>>>> 2813e395a151f2426e59f202e939971cf129ee40
    for (let dy = -R; dy <= R; dy++) {
      for (let dx = -R; dx <= R; dx++) {
        const tx = cx + dx, ty = cy + dy;
        if (tx < 0 || ty < 0 || tx >= this.w || ty >= this.h) continue;
        if (dx * dx + dy * dy > radius * radius) continue;
<<<<<<< HEAD
        if (this.los(px, py, tx + 0.5, ty + 0.5)) visible.add(ty * this.w + tx);
      }
    }
    // murs adjacents (lisibilité des cloisons)
=======
        const t = this.tile(floor, tx, ty);
        if (t === ' ') continue;
        if (this.los(cx, cy, tx, ty, floor)) visible.add(ty * this.w + tx);
      }
    }
    // murs adjacents au sol visible
>>>>>>> 2813e395a151f2426e59f202e939971cf129ee40
    const wallAdd = [];
    for (const idx of visible) {
      const x = idx % this.w, y = (idx / this.w) | 0;
      for (const [ddx, ddy] of DIRS8) {
        const wx = x + ddx, wy = y + ddy;
<<<<<<< HEAD
        if (this.isSolid(wx, wy)) wallAdd.push(wy * this.w + wx);
=======
        if (this.tile(floor, wx, wy) === '#') wallAdd.push(wy * this.w + wx);
>>>>>>> 2813e395a151f2426e59f202e939971cf129ee40
      }
    }
    for (const w of wallAdd) visible.add(w);
    for (const idx of visible) {
      const x = idx % this.w, y = (idx / this.w) | 0;
      if (grid[y][x] !== 2) { grid[y][x] = 2; changed = true; }
    }
<<<<<<< HEAD
    if (this.prevVisible) {
=======
    // les tuiles visibles au tick précédent deviennent "explorées"
    if (this.prevVisible && this.prevVisibleFloor === floor) {
>>>>>>> 2813e395a151f2426e59f202e939971cf129ee40
      for (const idx of this.prevVisible) {
        const x = idx % this.w, y = (idx / this.w) | 0;
        if (grid[y][x] === 2 && !visible.has(idx)) { grid[y][x] = 1; changed = true; }
      }
    }
    this.prevVisible = visible;
<<<<<<< HEAD
    return changed;
  }

  fogState(x, y) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return 0;
    return this.fog[y]?.[x] ?? 0;
=======
    this.prevVisibleFloor = floor;
    return changed;
  }

  fogState(floor, x, y) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return 0;
    return this.fog[floor]?.[y]?.[x] ?? 0;
>>>>>>> 2813e395a151f2426e59f202e939971cf129ee40
  }
}
