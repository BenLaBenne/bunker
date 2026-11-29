// server/validate.js — Validation côté serveur de toutes les entrées client.
import { cleanStr } from './util.js';

export const UNAME_RE = /^[A-Za-z0-9_-]{3,16}$/;

export function validateUname(uname) {
  if (typeof uname !== 'string' || !UNAME_RE.test(uname)) return false;
  return true;
}

export function validatePassword(pword) {
  if (typeof pword !== 'string' || pword.length < 8 || pword.length > 72) return false;
  if (!/[A-Za-z]/.test(pword) || !/[0-9]/.test(pword)) return false;
  return true;
}

export function intOf(v, def = 0, min = -Infinity, max = Infinity) {
  const n = parseInt(v, 10);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
}

export function num(v, def = 0, min = -Infinity, max = Infinity) {
  const n = typeof v === 'number' ? v : parseFloat(v);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
}

/** Normalise un objet de réglages client (clés connues uniquement). */
export function validateSettings(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  const known = ['music', 'sfx', 'master', 'zoom', 'joystickLeft', 'showFps', 'emote'];
  for (const k of known) {
    if (k in raw) {
      if (k === 'joystickLeft' || k === 'showFps') out[k] = !!raw[k];
      else out[k] = num(raw[k], 1, 0, 2);
    }
  }
  if ('lang' in raw && ['fr', 'en'].includes(raw.lang)) out.lang = raw.lang;
  return out;
}

<<<<<<< HEAD
/* ---------------- Maps FORMAT 2 (un étage, murs-lignes) ---------------- */

const FLOOR_CHARS_OK = new Set(['m', 'c', 'g', 'x', ' ']);

/**
 * Valide et normalise une map format 2. Retourne { ok, errors, data(normalisée) }.
 * - w/h : 8..200 (aucune limite basse, garde-fou perf haute)
 * - floorGrid : chaîne par ligne, caractères m/c/g/x/' '
 * - walls.lines : segments [x1,y1,x2,y2] axis-alignés dans les bornes
 * - walls.blocks : cellules [x,y] dans les bornes
 * - stations : 1..24, poids normalisés à 100, posées sur sol praticable
 * - spawns : 2..20, posées sur sol praticable
 */
export function validateMapDataV2(input) {
  const errors = [];
  const d = input && typeof input === 'object' ? input : {};
  const w = Math.round(Number(d.w));
  const h = Math.round(Number(d.h));
  if (!Number.isFinite(w) || w < 8 || w > 200) errors.push('BAD_W');
  if (!Number.isFinite(h) || h < 8 || h > 200) errors.push('BAD_H');
  const floorGrid = Array.isArray(d.floorGrid) ? d.floorGrid : [];
  if (floorGrid.length !== h) errors.push('BAD_FLOORGRID_ROWS');
  const grid = [];
  for (let y = 0; y < h; y++) {
    let row = String(floorGrid[y] ?? '');
    if (row.length !== w) row = (row + ' '.repeat(w)).slice(0, w);
    row = [...row].map(ch => (FLOOR_CHARS_OK.has(ch) ? ch : ' ')).join('');
    grid.push(row);
  }
  const isPainted = (x, y) => x >= 0 && y >= 0 && x < w && y < h && grid[y][x] !== ' ';
  const isSolid = (x, y) => !isPainted(x, y);

  const lines = [];
  if (!Array.isArray(d.walls?.lines)) errors.push('BAD_LINES');
  else {
    for (const s of d.walls.lines) {
      if (!Array.isArray(s) || s.length < 4) continue;
      const [a, b, c, e] = s.map(n => Math.round(Number(n)));
      if (![a, b, c, e].every(n => Number.isFinite(n))) continue;
      if (a === c && b !== e) {
        if (a < 0 || a > w || Math.min(b, e) < 0 || Math.max(b, e) > h) continue;
        lines.push([a, Math.min(b, e), a, Math.max(b, e)]);
      } else if (b === e && a !== c) {
        if (b < 0 || b > h || Math.min(a, c) < 0 || Math.max(a, c) > w) continue;
        lines.push([Math.min(a, c), b, Math.max(a, c), b]);
      }
      if (lines.length > 6000) { errors.push('TOO_MANY_LINES'); break; }
    }
  }
  const blocks = [];
  if (d.walls?.blocks !== undefined && !Array.isArray(d.walls.blocks)) errors.push('BAD_BLOCKS');
  else for (const b of (d.walls?.blocks || [])) {
    if (!Array.isArray(b)) continue;
    const x = Math.round(Number(b[0])), y = Math.round(Number(b[1]));
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= w || y >= h) continue;
    blocks.push([x, y]);
    if (blocks.length > 8000) { errors.push('TOO_MANY_BLOCKS'); break; }
  }

  // Stations
  const rawSt = Array.isArray(d.stations) ? d.stations : [];
  if (!rawSt.length || rawSt.length > 24) errors.push('BAD_STATIONS_COUNT');
  const stations = [];
  rawSt.forEach((st, i) => {
    const x = Math.round(Number(st?.x)), y = Math.round(Number(st?.y));
    if (!Number.isFinite(x) || !Number.isFinite(y) || isSolid(x, y)) { errors.push(`STATION_${i}_POSITION`); return; }
    stations.push({
      id: String(st.id || `st${i}`).slice(0, 32), type: String(st.type || 'generator').slice(0, 24),
      x, y, duration: Math.min(30, Math.max(1, Number(st.duration) || 6)),
      weight: Math.max(0, Number(st.weight) || 0),
      name: String(st.name || st.type || 'Station').slice(0, 40),
      name_en: String(st.name_en || st.name || st.type || 'Station').slice(0, 40)
    });
  });
  // Normalisation des poids à 100
  const totalW = stations.reduce((s, t) => s + t.weight, 0);
  if (stations.length && totalW <= 0) for (const t of stations) t.weight = Math.round(100 / stations.length);
  else if (stations.length && Math.round(totalW) !== 100) {
    const k = 100 / totalW;
    let acc = 0;
    stations.forEach((t, i) => {
      if (i === stations.length - 1) t.weight = 100 - acc;
      else { t.weight = Math.max(1, Math.round(t.weight * k)); acc += t.weight; }
    });
  }

  // Spawns
  const rawSp = Array.isArray(d.spawns) ? d.spawns : [];
  if (rawSp.length < 2 || rawSp.length > 20) errors.push('BAD_SPAWNS_COUNT');
  const spawns = [];
  for (const sp of rawSp) {
    const x = Math.round(Number(sp?.x)), y = Math.round(Number(sp?.y));
    if (!Number.isFinite(x) || !Number.isFinite(y) || isSolid(x, y)) { errors.push('SPAWN_POSITION'); continue; }
    spawns.push({ x, y });
  }

  const chronoS = Math.min(1800, Math.max(60, Math.round(Number(d.chronoS) || 360)));
  if (errors.length) return { ok: false, errors };
  // Cloisons manuelles (métadonnées éditeur, ignorées par le moteur mais
  // conservées pour recharger l'éditeur sans ambiguïté)
  const manual = [];
  if (Array.isArray(d.walls?.manual)) {
    for (const s of d.walls.manual) {
      if (!Array.isArray(s) || s.length < 4) continue;
      const [a, b, c, e] = s.map(n => Math.round(Number(n)));
      if (![a, b, c, e].every(n => Number.isFinite(n))) continue;
      if (a === c && b !== e) manual.push([a, Math.min(b, e), a, Math.max(b, e)]);
      else if (b === e && a !== c) manual.push([Math.min(a, c), b, Math.max(a, c), b]);
    }
  }
  return {
    ok: true, errors: [],
    data: {
      format: 2, w, h, chronoS, floorGrid: grid,
      walls: { lines, manual, blocks }, stations, spawns
    }
  };
}

=======
>>>>>>> 2813e395a151f2426e59f202e939971cf129ee40
export { cleanStr };
