// src/world/GameMap.js — Miroir client FORMAT 2 : sols peints, murs-lignes
// entre les points de la grille + murs-blocs, stations, spawns, collisions,
// LOS DDA pour le brouillard de guerre (même algorithme que le serveur).
// Optimisé : grilles typées (solides/arêtes), index de segments par cellule,
// suivi des changements de brouillard par tuile ET par chunk 8×8 (rendu incrémental).

export const FOG_CHUNK = 8; // taille des chunks de brouillard (tuiles)

const DIRS8 = [[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1],[1,-1]];

export class GameMap {
  constructor(data) {
    this.raw = data;
    this.id = data.id;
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

    // ---- Grilles typées (zéro allocation dans les boucles chaudes) ----
    this.solidGrid = new Uint8Array(this.w * this.h);
    for (let y = 0; y < this.h; y++) {
      const row = this.floorGrid[y];
      for (let x = 0; x < this.w; x++) {
        if (row.charCodeAt(x) === 32) this.solidGrid[y * this.w + x] = 1;
      }
    }
    for (const k of this.blocks) {
      const [bx, by] = k.split(',').map(Number);
      if (bx >= 0 && by >= 0 && bx < this.w && by < this.h) this.solidGrid[by * this.w + bx] = 1;
    }

    // segments (rendu + collision) + arêtes typées (LOS / pathfinding)
    this.vEdges = new Uint8Array((this.w + 1) * this.h);
    this.hEdges = new Uint8Array(this.w * (this.h + 1));
    this.segCells = new Array(this.w * this.h);
    this.segments = [];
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
    const seg = [x1, y1, x2, y2];
    this.segments.push(seg);
    if (x1 === x2) {
      for (let y = y1; y < y2; y++) {
        this.vEdges[x1 * this.h + y] = 1;
        this.__regSeg(x1 - 1, y, seg); this.__regSeg(x1, y, seg);
      }
    } else {
      for (let x = x1; x < x2; x++) {
        this.hEdges[x * (this.h + 1) + y1] = 1;
        this.__regSeg(x, y1 - 1, seg); this.__regSeg(x, y1, seg);
      }
    }
  }

  __regSeg(x, y, seg) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = y * this.w + x;
    (this.segCells[i] ||= []).push(seg);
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
    return this.solidGrid[y * this.w + x] === 1;
  }

  edgeBlockedV(X, y) {
    if (X < 0 || X > this.w || y < 0 || y >= this.h) return false;
    return this.vEdges[X * this.h + y] === 1;
  }
  edgeBlockedH(x, Y) {
    if (x < 0 || x >= this.w || Y < 0 || Y > this.h) return false;
    return this.hEdges[x * (this.h + 1) + Y] === 1;
  }

  /** Segments proches d'une cellule : index par cellule (dédoublonnage par stamp). */
  segmentsNear(x, y) {
    const out = [];
    this.__qStamp = (this.__qStamp || 0) + 1;
    const stamp = this.__qStamp;
    const x0 = x - 1, x1 = x + 2, y0 = y - 1, y1 = y + 2;
    for (let cy = y0; cy <= y1; cy++) {
      if (cy < 0 || cy >= this.h) continue;
      for (let cx = x0; cx <= x1; cx++) {
        if (cx < 0 || cx >= this.w) continue;
        const cell = this.segCells[cy * this.w + cx];
        if (!cell) continue;
        for (const s of cell) {
          if (s.__stamp === stamp) continue;
          s.__stamp = stamp;
          out.push(s);
        }
      }
    }
    return out;
  }

  collides(x, y, r) {
    const T = 0.06;
    const x0 = Math.floor(x - r), x1 = Math.floor(x + r);
    const y0 = Math.floor(y - r), y1 = Math.floor(y + r);
    for (let ty = y0; ty <= y1; ty++) {
      if (ty < 0 || ty >= this.h) continue;
      for (let tx = x0; tx <= x1; tx++) {
        if (tx < 0 || tx >= this.w || !this.solidGrid[ty * this.w + tx]) continue;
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

  /**
   * Met à jour le fog autour d'une position.
   * Retourne { chunks:Set<string "cx,cy">, tiles:number[] idx } — vide si rien n'a changé.
   */
  updateFog(px, py, radius) {
    const grid = this.fog;
    const changedTiles = [];
    const dirtyChunks = new Set();
    const CS = FOG_CHUNK;
    const markChunk = (x, y) => {
      dirtyChunks.add(((x / CS) | 0) + ',' + ((y / CS) | 0));
    };
    const visible = new Set();
    const cx = Math.floor(px), cy = Math.floor(py);
    const R = Math.ceil(radius);
    const { w, h } = this;
    for (let dy = -R; dy <= R; dy++) {
      for (let dx = -R; dx <= R; dx++) {
        const tx = cx + dx, ty = cy + dy;
        if (tx < 0 || ty < 0 || tx >= w || ty >= h) continue;
        if (dx * dx + dy * dy > radius * radius) continue;
        if (this.los(px, py, tx + 0.5, ty + 0.5)) visible.add(ty * w + tx);
      }
    }
    // murs adjacents (lisibilité des cloisons)
    const wallAdd = [];
    for (const idx of visible) {
      const x = idx % w, y = (idx / w) | 0;
      for (const [ddx, ddy] of DIRS8) {
        const wx = x + ddx, wy = y + ddy;
        if (this.isSolid(wx, wy)) wallAdd.push(wy * w + wx);
      }
    }
    for (const idx of wallAdd) visible.add(idx);
    for (const idx of visible) {
      const x = idx % w, y = (idx / w) | 0;
      if (grid[y][x] !== 2) {
        grid[y][x] = 2;
        changedTiles.push(idx);
        markChunk(x, y);
      }
    }
    if (this.prevVisible) {
      for (const idx of this.prevVisible) {
        const x = idx % w, y = (idx / w) | 0;
        if (grid[y][x] === 2 && !visible.has(idx)) {
          grid[y][x] = 1;
          changedTiles.push(idx);
          markChunk(x, y);
        }
      }
    }
    this.prevVisible = visible;
    return { chunks: dirtyChunks, tiles: changedTiles };
  }

  fogState(x, y) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return 0;
    return this.fog[y]?.[x] ?? 0;
  }
}
