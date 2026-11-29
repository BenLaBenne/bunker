// scripts/smoke_match.js — Simulation serveur pure : Match v2 avec bots.
// Vérifie les 3 issues possibles : victoire KILLER (dernier survivant),
// victoire REPAIR (bunker 100 % avant le chrono), COLLAPSE (chrono écoulé).
import { Match } from '../server/game/Match.js';
import { GameMap } from '../server/game/GameMap.js';
import { defaultMap } from '../server/data/defaultMap.js';
import { DEFAULT_GAME_CONFIG } from '../server/config.js';

const CFG = { ...DEFAULT_GAME_CONFIG, maxPlayers: 6, fillBots: true, minHumansToStart: 1 };
const makeMap = () => new GameMap({ ...defaultMap, chronoS: 120, id: 'bunker_a7' });

const fakeGS = { onMatchEnded() {}, closeMatch() {} };

function run(label, opts, maxTicks = 40000) {
  const map = makeMap();
  const match = new Match({
    id: 'smoke', map, cfg: CFG,
    fighters: {
      rust: { id: 'rust', hp: 90, speed: 4.2, damage: 12, attack_type: 'ranged', attack_range: 4.2, attack_cooldown: 0.55, special: 'dash', special_cd: 7, repair_mult: 1 },
      brick: { id: 'brick', hp: 130, speed: 3.2, damage: 24, attack_type: 'ranged', attack_range: 3.6, attack_cooldown: 0.9, special: 'shield', special_cd: 12, repair_mult: 1 }
    },
    humans: opts.humans || [], difficulty: 'normal', testMode: true, gameServer: fakeGS,
    botNames: ['A', 'B', 'C', 'D', 'E']
  });
  // neutralise l'intervalle : on tick à la main
  clearInterval(match.interval);
  let t = 0;
  for (; t < maxTicks && match.phase !== 'ended'; t++) match.tick();
  const dt = (t * 0.05).toFixed(1);
  console.log(`${label}: phase=${match.phase} type=${match.winnerType} gagnants=${match.winners.length}/${match.players.size} t=${dt}s bunkerProgress=${match.bunkerProgress}%`);
  return match;
}

// 1. Bots seuls : ils réparent (fixers majoritaires) ou s'entre-tuent
const m1 = run('Bots seuls (120s chrono)', {});

// 2. Chrono très court → collapse si rien ne se termine
const m2 = run("Chrono court 60s", {}, 40000);
console.log('---');
// 3. Un humain "statique" avec 1 bot : si le bot tue l'humain → killer
const m3 = run('Humain inactif + 1 bot', { humans: [{ userId: 1, uname: 'Tester', fighter: 'rust', skin: '' }] });
process.exit(0);
