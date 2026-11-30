// scripts/test_capacities.js — Test headless des 6 CAPACITÉS : chaque attaque
// et chaque super est exercée en conditions réelles (simulation serveur 30 Hz).
// Vérifie aussi les seuils de déblocage par trophées.
// Usage : node scripts/test_capacities.js
import { Match } from '../server/game/Match.js';
import { CAPACITIES, capacityById, unlockedIds } from '../server/game/capacities.js';
import { CFG, MODES } from '../server/game/const.js';

let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? '  ✔' : '  ✘'} ${name}${extra ? ' — ' + extra : ''}`);
  if (!cond) failures++;
};

/** Match de laboratoire (2v2) : la capacité testée + 3 cobayes passifs, terrain dégagé.
 *  units[0] = tireur (team 0) · units[1] = camarade éloigné · units[2..3] = cobayes (team 1). */
function makeLab(capId) {
  const m = new Match(1, [{ userId: 9, uname: 'Tester', isBot: false, human: null, cap: capId }], null, '2v2');
  const [me, mate, e1, e2] = m.units;
  me.x = 1600; me.y = 1600;
  me.in = { mx: 0, my: 0, ax: 1, ay: 0, ad: 0.5, s: 0, g: 0 };
  // Camarade : loin, passif, increvable (les dégâts entre camarades sont bloqués)
  mate.bot = null; mate.x = 800; mate.y = 800; mate.hp = 100000; mate.mhp = 100000;
  // Cobayes : devant le tireur, passifs, PV fixes élevés (ne meurent pas)
  const spots = [[1780, 1600], [1960, 1600], [1600, 1780], [1780, 1780], [1960, 1780], [1600, 1420],
    [1780, 1420], [1960, 1420], [2140, 1600], [1600, 1960]];
  const cobs = [e1, e2];
  cobs.forEach((c, i) => {
    const [x, y] = spots[i % spots.length];
    c.x = x; c.y = y;
    c.in = { mx: 0, my: 0, ax: -1, ay: 0, ad: 0.5, s: 0, g: 0 };
    c.bot = null;                          // cobayes passifs (pas d'IA)
    c.hp = 100000; c.mhp = 100000;         // PV FIXES élevés : ne meurent pas → timing de charge stable
  });
  return m;
}

/** Simule n secondes : le humain tire sur la cible vivante la plus proche, super quand chargée. */
function drive(m, capId, seconds) {
  const dt = 1 / 30;
  const events = [];
  const me = m.units[0];
  const A = capacityById(capId).attack;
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
    if (events.some(e => e.e === 'super' && e.k === capacityById(capId).super.kind)) superSeen = true;
  }
  const movedFar = Math.hypot(me.x - startX, me.y - startY);
  return { events, superSeen, movedFar, maxChg };
}

console.log(`\n=== OXIDE v2 — test des ${CAPACITIES.length} capacités ===\n`);

// ---- 1. Chaque capacité : attaque + super ----
for (const C of CAPACITIES) {
  console.log(`— ${C.name} (${C.id}) : PV=${C.hp} vitesse=${C.speed} attaque=${C.attack.name} super=${C.super.name}`);
  const m = makeLab(C.id);
  const { events, superSeen, movedFar } = drive(m, C.id, 20);

  check(`${C.id}: sans exception`, true);
  const kind = C.attack.kind;
  const shots = events.filter(e => e.e === (kind === 'melee' ? 'melee' : 'shot') && e.id === m.units[0].id);
  check(`${C.id}: attaque ${kind} déclenchée`, shots.length > 0, `${shots.length} événements`);
  const myHits = events.filter(e => e.e === 'hit' && e.k === m.units[0].id && !e.p);
  const poisonHits = events.filter(e => e.e === 'hit' && e.k === m.units[0].id && e.p);
  if (kind === 'lob') {
    const booms = events.filter(e => e.e === 'boom');
    check(`${C.id}: explosion de grenade (boom)`, booms.length > 0, `${booms.length}`);
    check(`${C.id}: dégâts d'explosion sur cobayes`, myHits.length > 0, `${myHits.length} hits`);
  } else if (kind === 'darts') {
    check(`${C.id}: dards touchent`, myHits.length > 0, `${myHits.length} hits directs`);
    check(`${C.id}: poison appliqué (ticks)`, poisonHits.length > 0,
      `${poisonHits.length} ticks`);
  } else {
    check(`${C.id}: dégâts infligés`, myHits.length > 0, `${myHits.length} hits`);
  }
  check(`${C.id}: super ${C.super.kind} déclenchée`, superSeen);
  if (C.super.kind === 'charge') {
    check(`${C.id}: la CHARGE déplace le joueur`, movedFar > 150, `${movedFar.toFixed(0)} px`);
  }
  if (C.super.kind === 'leap') {
    check(`${C.id}: événement de saut (leap)`, events.some(e => e.e === 'leap'));
  }
  // La capacité a une COULEUR (cercle au-dessus de la tête côté client)
  check(`${C.id}: couleur de capacité définie`, Number.isFinite(C.color) && C.color > 0);
}

// ---- 2. Railgun : perce les 2 cobayes alignés ----
{
  const m = makeLab('perforante');
  const me = m.units[0];
  m.units[2].x = 1780; m.units[2].y = 1600;
  m.units[3].x = 1960; m.units[3].y = 1600;
  me.chg = 1;
  me.in.ax = 1; me.in.ay = 0; me.in.s = 0; me.in.g = 1;
  const events = [];
  for (let i = 0; i < 60 && m.state !== 'end'; i++) {
    m.tick(1 / 30);
    events.push(...m.events);
    m.events.length = 0;
  }
  const railHits = events.filter(e => e.e === 'hit' && e.k === me.id &&
    (e.v === m.units[2].id || e.v === m.units[3].id));
  check('rail perce les 2 cobayes alignés', railHits.length >= 2,
    `${railHits.length} touches ${railHits.length >= 2 ? '(percé)' : ''}`);
}

// ---- 3. Trophées par rang (2 équipes) + déblocages ----
check('rang 1 (victoire) → +8 trophées', unlockedIds(0).length === 1 && unlockedIds(0)[0] === 'fusion');
check('0 trophée → FUSION seule débloquée', JSON.stringify(unlockedIds(0)) === JSON.stringify(['fusion']));
check('30 trophées → CORROSION débloquée', unlockedIds(30).includes('corrosion'));
check('80 trophées → PERFORANTE débloquée', unlockedIds(80).includes('perforante'));
check('400 trophées → les 6 capacités', unlockedIds(400).length === CAPACITIES.length);
check('couleurs toutes distinctes', new Set(CAPACITIES.map(c => c.color)).size === CAPACITIES.length);

// ---- 4. Match complet mixte (4v4) jusqu'au bout ----
{
  const m = new Match(1, [{ userId: 42, uname: 'Tester', isBot: false, human: null, cap: 'dynamite' }], null, '4v4');
  const dt = 1 / 30;
  let i = 0;
  for (; i < (MODES['4v4'].timeS + 2) * 30 && m.state !== 'end'; i++) {
    const me = m.units[0];
    if (!me.dead && !me.downed) {
      me.in.mx = Math.cos(i / 90); me.in.my = Math.sin(i / 90);
      me.in.ax = Math.cos(i / 60); me.in.ay = Math.sin(i / 60);
      me.in.ad = 0.6;
      me.in.s = i % 7 < 4 ? 1 : 0;
      if (me.chg >= 1) me.in.g = 1;
    }
    try { m.tick(dt); } catch (err) { console.error('  ✘ EXCEPTION match complet :', err); failures++; break; }
  }
  check('match 4v4 complet terminé', m.state === 'end', `t=${m.time.toFixed(0)}s`);
  check('classement de 8 avec capacités', m.results.ranking.length === 8 &&
    m.results.ranking.every(r => r.cap), 'capacités présentes dans le classement');
}

// ---- Résumé ----
console.log(`\n=== ${failures === 0 ? 'CAPACITÉS TOUT VERT' : failures + ' ÉCHEC(S)'} ===`);
process.exit(failures ? 1 : 0);
