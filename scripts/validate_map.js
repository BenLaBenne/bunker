// scripts/validate_map.js — Valide la map par défaut FORMAT 2 : dimensions,
// stations sur sol praticable, poids total 100, spawns praticables,
// connectivité BFS (spawns → stations), LOS murs/portes.
import { defaultMap } from '../server/data/defaultMap.js';
import { GameMap } from '../server/game/GameMap.js';
import { astarFloor } from '../server/game/Pathfinding.js';
import { validateMapDataV2 } from '../server/validate.js';

let errors = [];
let warnings = [];

// 1. Validation structurelle v2
const v = validateMapDataV2(defaultMap);
if (!v.ok) errors.push('validateMapDataV2: ' + v.errors.join(', '));

// 2. Runtime : collisions, stations, spawns, connectivité
const map = new GameMap({ ...defaultMap, id: 'bunker_a7' });
if (map.w !== defaultMap.w || map.h !== defaultMap.h) errors.push('Dimensions runtime != data');
if (map.stations.length !== defaultMap.stations.length) errors.push('Stations runtime != data');

const wSum = map.stations.reduce((s, t) => s + t.weight, 0);
if (wSum !== 100) errors.push(`Poids total = ${wSum} (attendu 100)`);
if (map.spawns.length < 2) errors.push('Moins de 2 spawns');

for (const st of map.stations) {
  if (map.isSolid(st.x, st.y)) errors.push(`Station ${st.id} sur cellule solide (${st.x},${st.y})`);
  if (!(st.duration > 0)) errors.push(`Station ${st.id}: durée invalide`);
}
for (const sp of map.spawns) {
  if (map.isSolid(sp.x, sp.y)) errors.push(`Spawn sur cellule solide (${sp.x},${sp.y})`);
}

// 3. Connectivité : premier spawn → tous les spawns + toutes les stations
const [s0] = map.spawns;
for (const sp of map.spawns) {
  if (!astarFloor(map, s0.x, s0.y, sp.x, sp.y)) errors.push(`Spawn (${sp.x},${sp.y}) inatteignable`);
}
for (const st of map.stations) {
  if (!astarFloor(map, s0.x, s0.y, st.x, st.y)) errors.push(`Station ${st.id} inatteignable`);
}

// 4. Les murs bloquent bien : LOS à travers une cloison connue
//    (réacteur (6,3) → refroidissement (15,3) : cloison X=12)
if (map.edgeBlockedV(12, 3) !== true) warnings.push('Cloison attendue X=12,y3 absente (portes déplacées ?)');

if (errors.length) {
  console.error('❌ Erreurs de validation de la map :');
  for (const e of errors) console.error('  - ' + e);
  process.exit(1);
} else {
  console.log('✅ Map par défaut valide (format 2) :',
    `${map.w}x${map.h}`, `${map.stations.length} stations`, `${map.spawns.length} spawns`,
    `${map.segments.length} segments`, `chrono ${map.chronoS}s`);
  if (warnings.length) for (const w of warnings) console.log('⚠ ' + w);
}
