// scripts/test_fighters.js — Test headless des 6 fighters : chaque attaque et
// chaque super est exercée en conditions réelles (simulation serveur 30 Hz).
// Usage : node scripts/test_fighters.js
import { Match } from '../server/game/Match.js';
import { FIGHTERS, fighterById, trophiesForRank, unlockedIds } from '../server/game/fighters.js';
import { CFG, MODES } from '../server/game/const.js';

let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? '  ✔' : '  ✘'} ${name}${extra ? ' — ' + extra : ''}`);
  if (!cond) failures++;
};

/** Match de laboratoire : le fighter testé + 9 cobayes regroupés à côté, terrain dégagé. */
function makeLab(fighterId) {
  const m = new Match(1, [{ userId: 9, uname: 'Tester', isBot: false, human: null, fighter: fighterId }]);
  m.units[0].x = 600; m.units[0].y = 600;
  m.units[0].in = { mx: 0, my: 0, ax: 1, ay: 0, ad: 0.5, s: 0, g: 0 };
  const spots = [[740, 600], [900, 600], [600, 780], [780, 740], [920, 760], [1020, 600],
    [700, 900], [860, 900], [1000, 880]];
  for (let i = 1; i < m.units.length; i++) {
    const [x, y] = spots[i - 1];
    m.units[i].x = x; m.units[i].y = y;
    m.units[i].in = { mx: 0, my: 0, ax: -1, ay: 0, ad: 0.5, s: 0, g: 0 };
    m.units[i].bot = null;                     // cobayes passifs (pas d'IA)
    m.units[i].hp = 10000; m.units[i].mhp = 10000; // PV FIXES élevés : ne meurent pas → timing de charge stable
  }
  return m;
}

/** Simule n secondes : le humain tire sur la cible vivante la plus proche, super quand chargée. */
function drive(m, fighterId, seconds) {
  const dt = 1 / 30;
  const events = [];
  const me = m.units[0];
  const A = fighterById(fighterId).attack;
  const startX = me.x, startY = me.y;
  let superSeen = false, maxChg = 0;
  for (let i = 0; i < seconds * 30 && m.state !== 'end'; i++) {
    let target = null, bd = Infinity;
    for (const t of m.units) {
      if (t === me || t.dead) continue;
      const d = Math.hypot(t.x - me.x, t.y - me.y);
      if (d < bd) { bd = d; target = t; }
    }
    if (target) {
      const a = Math.atan2(target.y - me.y, target.x - me.x);
      me.in.ax = Math.cos(a); me.in.ay = Math.sin(a);
      me.in.ad = Math.max(0.25, Math.min(1, bd / A.range));
    }
    me.in.s = 1;
    if (me.chg >= 1) me.in.g = 1;
    maxChg = Math.max(maxChg, me.chg);
    try {
      m.tick(dt);
    } catch (err) {
      console.error('  ✘ EXCEPTION pendant tick :', err);
      failures++;
      return { events, superSeen, movedFar: 0, maxChg };
    }
    events.push(...m.events);
    m.events.length = 0;
    if (events.some(e => e.e === 'super' && e.k === fighterById(fighterId).super.kind)) superSeen = true;
  }
  const movedFar = Math.hypot(me.x - startX, me.y - startY);
  return { events, superSeen, movedFar, maxChg };
}

console.log(`\n=== BUNKER — test des ${FIGHTERS.length} fighters ===\n`);

// ---- 1. Chaque fighter : attaque + super ----
for (const F of FIGHTERS) {
  console.log(`— ${F.name} (${F.id}) : PV=${F.hp} vitesse=${F.speed} attaque=${F.attack.name} super=${F.super.name}`);
  const m = makeLab(F.id);
  const { events, superSeen, movedFar } = drive(m, F.id, 20);

  check(`${F.id}: sans exception`, true);
  const kind = F.attack.kind;
  const shots = events.filter(e => e.e === (kind === 'melee' ? 'melee' : 'shot') && e.id === m.units[0].id);
  check(`${F.id}: attaque ${kind} déclenchée`, shots.length > 0, `${shots.length} événements`);
  const myHits = events.filter(e => e.e === 'hit' && e.k === m.units[0].id && !e.p);
  const poisonHits = events.filter(e => e.e === 'hit' && e.k === m.units[0].id && e.p);
  if (kind === 'lob') {
    const booms = events.filter(e => e.e === 'boom');
    check(`${F.id}: explosion de grenade (boom)`, booms.length > 0, `${booms.length}`);
    check(`${F.id}: dégâts d'explosion sur cobayes`, myHits.length > 0, `${myHits.length} hits`);
  } else if (kind === 'darts') {
    check(`${F.id}: dards touchent`, myHits.length > 0, `${myHits.length} hits directs`);
    check(`${F.id}: poison appliqué (ticks)`, poisonHits.length > 0 || m.units.some(u => u.poison),
      `${poisonHits.length} ticks`);
  } else {
    check(`${F.id}: dégâts infligés`, myHits.length > 0, `${myHits.length} hits`);
  }
  check(`${F.id}: super ${F.super.kind} déclenchée`, superSeen);
  if (F.super.kind === 'charge') {
    check(`${F.id}: la CHARGE déplace le joueur`, movedFar > 150, `${movedFar.toFixed(0)} px`);
  }
  if (F.super.kind === 'leap') {
    check(`${F.id}: événement de saut (leap)`, events.some(e => e.e === 'leap'));
  }
}

// ---- 2. Railgun : perce plusieurs ennemis alignés ----
{
  const m = makeLab('sniper');
  m.units[0].x = 600; m.units[0].y = 600;
  m.units[1].x = 760; m.units[1].y = 600;
  m.units[2].x = 920; m.units[2].y = 600;
  const me = m.units[0];
  me.chg = 1;
  me.in.ax = 1; me.in.ay = 0; me.in.s = 0; me.in.g = 1;
  const events = [];
  for (let i = 0; i < 60 && m.state !== 'end'; i++) {
    m.tick(1 / 30);
    events.push(...m.events);
    m.events.length = 0;
  }
  const railHits = events.filter(e => e.e === 'hit' && e.k === me.id &&
    (e.v === m.units[1].id || e.v === m.units[2].id));
  check('railgun perce les 2 cobayes alignés', railHits.length >= 2,
    `${railHits.length} touches ${railHits.length >= 2 ? '(percé)' : ''}`);
}

// ---- 3. Trophées par rang + déblocages ----
check('rang 1 → +8 trophées', trophiesForRank(1) === 8);
check('rang 2 → +6 trophées', trophiesForRank(2) === 6);
check('rang 5 → +1 trophée', trophiesForRank(5) === 1);
check('rang 10 → -4 trophées', trophiesForRank(10) === -4);
check('0 trophée → ranger seul débloqué', JSON.stringify(unlockedIds(0)) === JSON.stringify(['ranger']));
check('30 trophées → BRUTE débloquée', unlockedIds(30).includes('brute'));
check('80 trophées → SNIPER débloqué', unlockedIds(80).includes('sniper'));
check('400 trophées → les 6 fighters', unlockedIds(400).length === FIGHTERS.length);

// ---- 4. Match complet mixte (tous les fighters en lice) jusqu'au bout ----
{
  const m = new Match(1, [{ userId: 42, uname: 'Tester', isBot: false, human: null, fighter: 'grenadier' }]);
  const dt = 1 / 30;
  let i = 0;
  for (; i < MODES.solo.timeS * 30 && m.state !== 'end'; i++) {
    const me = m.units[0];
    if (!me.dead) {
      me.in.mx = Math.cos(i / 90); me.in.my = Math.sin(i / 90);
      me.in.ax = Math.cos(i / 60); me.in.ay = Math.sin(i / 60);
      me.in.ad = 0.6;
      me.in.s = i % 7 < 4 ? 1 : 0;
      if (me.chg >= 1) me.in.g = 1;
    }
    try { m.tick(dt); } catch (err) { console.error('  ✘ EXCEPTION match complet :', err); failures++; break; }
  }
  check('match complet mixte terminé', m.state === 'end', `t=${m.time.toFixed(0)}s`);
  check('classement de 10 avec fighters', m.results.ranking.length === 10 &&
    m.results.ranking.every(r => r.fighter), 'fighters présents dans le classement');
}

// ---- Résumé ----
console.log(`\n=== ${failures === 0 ? 'FIGHTERS TOUT VERT' : failures + ' ÉCHEC(S)'} ===`);
process.exit(failures ? 1 : 0);
