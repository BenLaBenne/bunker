import { Match } from '../server/game/Match.js';
import { GameMap } from '../server/game/GameMap.js';
import { defaultMap } from '../server/data/defaultMap.js';
import { DEFAULT_GAME_CONFIG } from '../server/config.js';
const CFG = { ...DEFAULT_GAME_CONFIG, maxPlayers: 10, fillBots: true };
const map = new GameMap({ ...defaultMap, chronoS: 360, id: 'bunker_a7' });
const stats = {};
for (const id of ['rust','brick','volt','mole','wraith']) {
  stats[id] = { id, hp: id==='brick'?130:id==='mole'?110:id==='volt'?100:90, speed: id==='rust'?4.2:3.5, damage: id==='brick'?24:14, attack_type:'ranged', attack_range:4.2, attack_cooldown:0.6, special:'dash', special_cd:8, repair_mult:1 };
}
const m = new Match({ id:'sim', map, cfg:CFG, fighters:stats, humans:[], difficulty:'normal', testMode:true, gameServer:{onMatchEnded(){},closeMatch(){}}, botNames:['A','B','C','D','E','F','G','H','I','J'] });
clearInterval(m.interval);
let t=0; for(; t<20000 && m.phase!=='ended'; t++) m.tick();
console.log('duréee:', (t*0.05).toFixed(1)+'s', 'type:', m.winnerType, 'progress:', m.bunkerProgress+'%');
console.log('kills par bots:', [...m.players.values()].map(p=>p.kills).join(','));
