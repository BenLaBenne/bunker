// scripts/bench_tick.js — Benchmark serveur : temps de tick d'un match 10 bots.
// Usage : node scripts/bench_tick.js
import { Match } from '../server/game/Match.js';
import { GameMap } from '../server/game/GameMap.js';
import { defaultMap } from '../server/data/defaultMap.js';
import { DEFAULT_GAME_CONFIG } from '../server/config.js';

const CFG = { ...DEFAULT_GAME_CONFIG, maxPlayers: 10, fillBots: true };
const stats = {};
for (const id of ['rust', 'brick', 'volt', 'mole', 'wraith']) {
  stats[id] = { id, hp: id === 'brick' ? 130 : id === 'mole' ? 110 : id === 'volt' ? 100 : 90,
    speed: id === 'rust' ? 4.2 : 3.5, damage: id === 'brick' ? 24 : 14, attack_type: 'ranged',
    attack_range: 4.2, attack_cooldown: 0.6, special: 'dash', special_cd: 8, repair_mult: 1 };
}
const fakeGS = { onMatchEnded() {}, closeMatch() {} };
const results = [];
for (let run = 0; run < 3; run++) {
  const map = new GameMap({ ...defaultMap, chronoS: 360, id: 'bunker_a7' });
  const m = new Match({ id: 'bench' + run, map, cfg: CFG, fighters: stats, humans: [],
    difficulty: 'normal', testMode: true, gameServer: fakeGS,
    botNames: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'] });
  clearInterval(m.interval);
  let worst = 0, sum = 0, n = 0, t = 0;
  for (; t < 12000 && m.phase !== 'ended'; t++) {
    const t0 = performance.now();
    m.tick();
    const d = performance.now() - t0;
    sum += d; n++; if (d > worst) worst = d;
  }
  results.push({ ticks: n, avgMs: (sum / n).toFixed(3), maxMs: worst.toFixed(2),
    end: m.winnerType, progress: m.bunkerProgress });
}
console.log('=== BENCH TICK (10 bots, 20Hz) ===');
for (const r of results) console.log(`ticks=${r.ticks} avg=${r.avgMs}ms max=${r.maxMs}ms fin=${r.end} bunker=${r.progress}%`);
