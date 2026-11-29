// scripts/smoke_map.js — Test rapide : construction de la map v2, connectivité,
// LOS, collision, spawn des stations. Usage : node scripts/smoke_map.js
import { GameMap } from '../server/game/GameMap.js';
import { defaultMap } from '../server/data/defaultMap.js';
import { astarFloor } from '../server/game/Pathfinding.js';
import { los, visibleTiles, pointVisible } from '../server/game/Vision.js';
import { validateMapDataV2 } from '../server/validate.js';

const map = new GameMap({ ...defaultMap, id: 'bunker_a7' });
console.log('Map:', map.w + 'x' + map.h, 'chronoS=' + map.chronoS,
  'stations=' + map.stations.length, 'spawns=' + map.spawns.length,
  'segments=' + map.segments.length);

// 1. Poids
const wSum = map.stations.reduce((s, t) => s + t.weight, 0);
console.log('Poids total:', wSum, wSum === 100 ? 'OK' : 'ERREUR');

// 2. Toutes les stations/spawns sur sol praticable
let bad = 0;
for (const st of map.stations) if (map.isSolid(st.x, st.y)) { console.log('STATION SOLIDE', st.id); bad++; }
for (const sp of map.spawns) if (map.isSolid(sp.x, sp.y)) { console.log('SPAWN SOLIDE', sp); bad++; }
console.log(bad === 0 ? 'Positions OK' : 'ERREUR positions');

// 3. Connectivité : BFS/A* depuis spawn[0] vers chaque spawn + station
let unreachable = 0;
for (const sp of map.spawns) {
  if (!astarFloor(map, map.spawns[0].x, map.spawns[0].y, sp.x, sp.y)) { console.log('SPAWN INATTEIGNABLE', sp); unreachable++; }
}
for (const st of map.stations) {
  if (!astarFloor(map, map.spawns[0].x, map.spawns[0].y, st.x, st.y)) { console.log('STATION INATTEIGNABLE', st.id); unreachable++; }
}
console.log(unreachable === 0 ? 'Connectivité OK' : `ERREUR: ${unreachable} inatteignables`);

// 4. LOS : même pièce → visible ; à travers un mur → bloqué
const s0 = map.spawns[0]; // cafét (14,15)
const inSame = los(map, s0.x + 0.5, s0.y + 0.5, 20.5, 16.5); // cafét → cafét
console.log('LOS même salle (attendu true):', inSame);
// réacteur (6.5,3.5) → refroidissement (15.5,3.5) : mur X=12 (section y2..5) → bloqué
const throughWall = los(map, 6.5, 3.5, 15.5, 3.5);
console.log('LOS à travers mur (attendu false):', throughWall);
// réacteur → refroidissement par la porte y5-6 : doit passer
const throughDoor = los(map, 11.5, 5.5, 13.5, 6.5);
console.log('LOS par la porte (attendu true):', throughDoor);

// 5. Vision : tuiles visibles depuis cafét
const vis = visibleTiles(map, s0.x + 0.5, s0.y + 0.5, 8);
console.log('Tuiles visibles depuis cafét:', vis.size, vis.size > 20 ? 'OK' : 'SUSPECT');

// 6. Collision cercle contre un mur-ligne
const collideWall = map.collides(11.85, 3.5, 0.32); // contre cloison X=12 (section y2..5)
console.log('Collision contre cloison (attendu true):', collideWall);
const free = map.collides(14.5, 16.5, 0.32);
console.log('Libre au centre cafét (attendu false):', free);
const onWallEdge = map.collides(12.0, 3.5, 0.1); // pile sur l'arête X=12
console.log('Sur l\'arête du mur (attendu true):', onWallEdge);

// 7. Validation v2 de la map par défaut
const v = validateMapDataV2(defaultMap);
console.log('validateMapDataV2:', v.ok ? 'OK' : 'ERREURS: ' + v.errors.join(','));

// 8. Conversion legacy (ancienne map tuiles)
const legacy = {
  id: 'old', name: 'Old', w: 6, h: 4,
  floors: [{ grid: [' #### ', '#....#', '#.t..#', ' #### '.replace('#', ' ')] }],
  tasks: [{ id: 't1', type: 'generator', floor: 0, x: 2, y: 1, duration: 5, weight: 100, name: 'Gen' }],
  spawns: [{ floor: 0, x: 3, y: 1 }],
  radiation: { repairTimeS: 300 }
};
const lm = new GameMap(legacy);
console.log('Legacy converti:', lm.format, lm.w + 'x' + lm.h, 'stations=' + lm.stations.length, 'spawns=' + lm.spawns.length);
console.log('Legacy station solide?', lm.isSolid(lm.stations[0].x, lm.stations[0].y) ? 'ERREUR' : 'OK');
