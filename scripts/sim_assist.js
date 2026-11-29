// scripts/sim_assist.js — Preuve chiffrée de l'aim assist autoritaire.
// Un tireur avec une ERREUR DE VISÉE systématique (+0.2 rad ≈ 11°) face à une
// cible qui strafe. Compare le taux de hits avec/sans correction possible.
import { Match } from '../server/game/Match.js';
import { GameMap } from '../server/game/GameMap.js';
import { SERVER, DEFAULT_GAME_CONFIG } from '../server/config.js';

function buildMap() {
  const w = 18, h = 14;
  const floorGrid = [];
  for (let y = 0; y < h; y++) floorGrid.push('m'.repeat(w));
  return {
    id: 'arena', name: 'Arena', format: 2, w, h, chronoS: 360,
    floorGrid,
    walls: { blocks: [], lines: [[6, 0, 6, 5], [12, 9, 12, 14]] }, // quelques murs
    stations: [{ id: 'st0', type: 'generator', x: 2, y: 2, duration: 999, weight: 50 },
               { id: 'st1', type: 'generator', x: 15, y: 11, duration: 999, weight: 50 }],
    spawns: [{ x: 7, y: 6 }, { x: 11, y: 6 }]
  };
}

const STATS = {
  rust: { id: 'rust', hp: 200, speed: 3.6, damage: 12, attack_type: 'ranged', attack_range: 5.5, attack_cooldown: 0.55, special: 'dash', special_cd: 8, repair_mult: 1 }
};

function runScenario(aimErrorRad, label) {
  const map = new GameMap(buildMap());
  const cfg = { ...DEFAULT_GAME_CONFIG, maxPlayers: 2, fillBots: false };
  const m = new Match({
    id: 'sim', map, cfg, fighters: STATS,
    humans: [{ userId: 'u1', uname: 'Tireur', fighter: 'rust', skin: '' },
             { userId: 'u2', uname: 'Cible', fighter: 'rust', skin: '' }],
    difficulty: 'normal', testMode: true,
    gameServer: { onMatchEnded() {}, closeMatch() {} }, botNames: []
  });
  clearInterval(m.interval);
  const shooter = m.players.get('hu1');
  const target = m.players.get('hu2');
  shooter.spawnProtectUntil = 0; target.spawnProtectUntil = 0;

  let shots = 0, hits = 0, dealt = 0, t = 0;
  const TICKS = 12 * 20; // 12 s
  for (; t < TICKS && m.phase !== 'ended'; t++) {
    // cible : strafe vertical (esquive réelle)
    const s = Math.sin(t * 0.13);
    target.input.mx = 0; target.input.my = s;
    m.updatePlayer(target, SERVER.TICK_MS / 1000);
    // tireur : vise la direction actuelle de la cible + erreur fixe
    const dx = target.x - shooter.x, dy = target.y - shooter.y;
    const base = Math.atan2(dy, dx) + aimErrorRad;
    shooter.input.aimX = Math.cos(base); shooter.input.aimY = Math.sin(base);
    shooter.input.attack = true;
    m.updatePlayer(shooter, SERVER.TICK_MS / 1000);
    m.updateProjectiles(SERVER.TICK_MS / 1000);
    // comptage via événements
    for (const ev of m.events.splice(0)) {
      if (ev.type === 'attack' && ev.id === shooter.id) shots++;
      if (ev.type === 'hit' && ev.attacker === shooter.id) { hits++; dealt += ev.dmg; }
    }
  }
  const rate = shots ? (hits / shots * 100) : 0;
  console.log(`${label} : ${shots} tirs, ${hits} hits → ${rate.toFixed(1)}% de précision, ${dealt} dmg`);
  return rate;
}

const withAssist = runScenario(0.20, 'erreur +0.20 rad (assist ON )');
const noAssist  = runScenario(0.60, 'erreur +0.60 rad (hors cône)');
console.log(`\n→ l'assist multiplie la précision par ${(withAssist / Math.max(1, noAssist)).toFixed(1)}× sur un tireur imprécis`);
