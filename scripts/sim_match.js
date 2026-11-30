// scripts/sim_match.js — Simulation headless : 1 humain factice + 9 bots, jusqu'à la fin.
import { Match } from '../server/game/Match.js';
import { CFG, MODES } from '../server/game/const.js';

const m = new Match(1, [{ userId: 42, uname: 'Tester', isBot: false, human: null, cap: 'fusion' }], null, '4v4');
console.log('mode 4v4 — unités :', m.units.length, 'crates :', m.crates.length, 'cubes départ :', m.cubes.length);

const dt = 1 / 30;
let lastKills = 0, zoneWarned = false;
let snaps = 0;
for (let i = 0; i < (MODES['4v4'].timeS + 2) * 30 && m.state !== 'end'; i++) {
  // le "joueur" humain bouge et tire vers le centre
  const me = m.units[0];
  if (!me.dead) {
    me.in.mx = Math.cos(i / 90); me.in.my = Math.sin(i / 90);
    me.in.ax = Math.cos(i / 60); me.in.ay = Math.sin(i / 60);
    me.in.s = i % 7 < 4 ? 1 : 0;
    if (me.chg >= 1) me.in.g = 1;
  }
  m.tick(dt);
  if (i % 30 === 0) {
    const snap = m.snapshotFor(m.units[0]);
    snaps++;
    if (snap.ev.some(e => e.e === 'kill')) {
      lastKills++;
    }
  }
  if (m.zone.st === 1 && !zoneWarned) { zoneWarned = true; console.log(`zone fermeture à t=${m.time.toFixed(0)}s`); }
}
console.log(`état=${m.state} t=${m.time.toFixed(1)}s kills_events=${lastKills} snapshots=${snaps}`);
console.log('cubes restants au sol :', m.cubes.length, 'balles :', m.bullets.length);
console.log('classement :', m.results.ranking.map(r => `${r.rank}. ${r.uname}${r.bot ? '(bot)' : ''} k=${r.kills}`).join(' | '));
const alive = m.alive();
console.log('vivants :', alive.length);
if (m.state !== 'end') { console.error('ECHEC: match jamais terminé'); process.exit(1); }
if (m.results.ranking.length !== m.units.length) { console.error('ECHEC: classement incomplet'); process.exit(1); }
console.log('SIM OK');
