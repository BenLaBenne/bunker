// scripts/sim_systems.js — Validation des nouveaux systèmes de Match :
// régénération hors combat, sabotages (brèches), zone radium, récompense kill.
import { Match } from '../server/game/Match.js';
import { GameMap } from '../server/game/GameMap.js';
import { SERVER, DEFAULT_GAME_CONFIG } from '../server/config.js';

const buildMap = () => {
  const w = 18, h = 14;
  const floorGrid = [];
  for (let y = 0; y < h; y++) floorGrid.push('m'.repeat(w));
  return {
    id: 'arena', name: 'Arena', format: 2, w, h, chronoS: 360, floorGrid,
    walls: { blocks: [], lines: [] },
    stations: [{ id: 'st0', type: 'generator', x: 2, y: 2, duration: 10, weight: 50 },
               { id: 'st1', type: 'generator', x: 15, y: 11, duration: 10, weight: 50 }],
    spawns: [{ x: 7, y: 6 }, { x: 11, y: 6 }]
  };
};
const STATS = { rust: { id: 'rust', hp: 100, speed: 3.6, damage: 40, attack_type: 'ranged', attack_range: 5.5, attack_cooldown: 0.5, special: 'dash', special_cd: 8, repair_mult: 1 } };
const mk = () => new Match({
  id: 'sim', map: new GameMap(buildMap()), cfg: { ...DEFAULT_GAME_CONFIG, maxPlayers: 2, fillBots: false },
  fighters: STATS,
  humans: [{ userId: 'u1', uname: 'A', fighter: 'rust', skin: '' }, { userId: 'u2', uname: 'B', fighter: 'rust', skin: '' }],
  difficulty: 'normal', testMode: true, gameServer: { onMatchEnded() {}, closeMatch() {} }, botNames: []
});

let pass = 0, total = 0;
const check = (label, cond) => { total++; if (cond) { pass++; console.log('  ✓', label); } else console.log('  ✗ FAIL', label); };

// ---- 1) Régénération hors combat ----
{
  const m = mk(); clearInterval(m.interval);
  m.sendSnapshots = () => {}; // pas de sockets en sim : évite le drain des events
  const a = m.players.get('hu1');
  a.spawnProtectUntil = 0;
  m.applyDamage(a, 50, null);
  const hp0 = a.hp;
  for (let t = 0; t < 3 * 20; t++) m.tick();          // 3 s : pas encore de régén
  check('pas de régén avant 3.5 s', Math.abs(a.hp - hp0) < 0.01);
  for (let t = 0; t < 2 * 20; t++) m.tick();          // +2 s : régén active
  check('régén après 5 s (+' + (a.hp - hp0).toFixed(1) + ' PV)', a.hp > hp0 + 5);
}

// ---- 2) Sabotage (brèche) ----
{
  const m = mk(); clearInterval(m.interval);
  m.sendSnapshots = () => {}; // pas de sockets en sim : évite le drain des events
  m.stations.get('st0').progress = 0.5;
  m.nextSabotageAt = m.clock + 0.1;
  let breach = null;
  for (let t = 0; t < 30 && !breach; t++) {
    m.tick();
    for (const ev of m.events.splice(0)) if (ev.type === 'breach') breach = ev;
  }
  check('événement breach émis', !!breach);
  check('progression volée (-35%)', Math.abs(m.stations.get('st0').progress - 0.15) < 0.02);
}

// ---- 3) Zone radium ----
{
  const m = mk(); clearInterval(m.interval);
  m.sendSnapshots = () => {}; // pas de sockets en sim : évite le drain des events
  m.chronoS = 360;
  for (let t = 0; t < 74 * 20; t++) m.tick();
  check('zone inchangée avant 75 s', !m.zone.announced && m.zone.r === m.zone.maxR);
  for (let t = 0; t < 6 * 20; t++) m.tick(); // jusqu'à 80 s
  let zoneStart = false;
  for (const ev of m.events.splice(0)) if (ev.type === 'zone_start') zoneStart = true;
  check('zone_start annoncé à 80 s', zoneStart && m.zone.announced);
  check('rayon en diminution', m.zone.r < m.zone.maxR);
  // joueur hors zone : il est au spawn (7.5,6.5) → distance au centre (9,7) ≈ 1.8 < r → dedans.
  // On place le joueur aux coins (0.5, 0.5) : distance ≈ 11.9 > r initial (~11.3) → dehors
  const a = m.players.get('hu1');
  a.x = 0.5; a.y = 0.5;
  m.applyDamage(a, 60, null); // PV bas pour mesurer les dégâts de zone
  const hp0 = a.hp;
  for (let t = 0; t < 20; t++) m.tick();
  check('dégâts de radium hors zone', a.hp < hp0);
}

// ---- 4) Récompense kill : heal + adrénaline ----
{
  const m = mk(); clearInterval(m.interval);
  m.sendSnapshots = () => {}; // pas de sockets en sim : évite le drain des events
  const a = m.players.get('hu1'), b = m.players.get('hu2');
  a.spawnProtectUntil = 0; b.spawnProtectUntil = 0;
  m.applyDamage(a, 40, null);   // A blessé
  m.applyDamage(b, 80, a);      // A frappe B (40 dmg - armure)
  const hpA = a.hp;
  b.hp = 1; b.armor = 0;
  m.applyDamage(b, 10, a);      // kill
  check('kill crédité', a.kills === 1);
  check('heal au kill (+15)', a.hp === Math.min(a.maxHp, hpA + SERVER.KILL_HEAL));
  check('adrénaline active', a.boostUntil > m.clock);
}

console.log(`\n${pass}/${total} systèmes OK`);
process.exit(pass === total ? 0 : 1);
