// scripts/test_capacities.js — Test headless des CAPACITÉS OXIDE v2 :
// chaque POUVOIR spécial (réparation, bouclier, invisibilité, turbo,
// surchauffe, téléportation) est exercé en conditions réelles (simulation
// serveur 30 Hz). Vérifie aussi les seuils de déblocage par trophées.
// Usage : node scripts/test_capacities.js
import { Match } from '../server/game/Match.js';
import { CAPACITIES, capacityById, unlockedIds, BASE_ATTACK } from '../server/game/capacities.js';
import { CFG, MODES } from '../server/game/const.js';

let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? '  ✔' : '  ✘'} ${name}${extra ? ' — ' + extra : ''}`);
  if (!cond) failures++;
};

/** Match de laboratoire (2v2) : la capacité testée + cobayes passifs, terrain dégagé. */
function makeLab(capId) {
  const m = new Match(1, [{ userId: 9, uname: 'Tester', isBot: false, human: null, cap: capId }], null, '2v2');
  const [me, mate, e1, e2] = m.units;
  me.x = 1600; me.y = 1600;
  me.in = { mx: 0, my: 0, ax: 1, ay: 0, ad: 0.5, s: 0, g: 0 };
  mate.bot = null; mate.x = 800; mate.y = 800; mate.hp = 100000; mate.mhp = 100000;
  const cobs = [e1, e2];
  [[1780, 1600], [1960, 1600]].forEach(([x, y], i) => {
    cobs[i].x = x; cobs[i].y = y;
    cobs[i].in = { mx: 0, my: 0, ax: -1, ay: 0, ad: 0.5, s: 0, g: 0 };
    cobs[i].bot = null;
    cobs[i].hp = 100000; cobs[i].mhp = 100000;
  });
  return m;
}

/** Simule n secondes : tire sur la cible la plus proche, pouvoir quand prêt. */
function drive(m, seconds) {
  const dt = 1 / 30;
  const events = [];
  const me = m.units[0];
  const startX = me.x, startY = me.y;
  const A = me.C.attack;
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
    if (me.pwCd <= 0) me.in.g = 1;
    try {
      m.tick(dt);
    } catch (err) {
      console.error('  ✘ EXCEPTION pendant tick :', err);
      failures++;
      return { events, movedFar: Math.hypot(me.x - startX, me.y - startY) };
    }
    events.push(...m.events);
    m.events.length = 0;
  }
  return { events, movedFar: Math.hypot(me.x - startX, me.y - startY) };
}

console.log(`\n=== OXIDE v2 — test des ${CAPACITIES.length} capacités (POUVOIRS) ===\n`);

// ---- 0. Attaque de base IDENTIQUE pour tous ----
check('attaque de base partagée (kind single)',
  CAPACITIES.every(c => c.attack.kind === 'single'));
check('aucune capacité ne définit de super',
  CAPACITIES.every(c => !c.super));
check('BASE_ATTACK partagée : même dmg pour tous',
  CAPACITIES.every(c => c.attack.dmg === BASE_ATTACK.dmg));

// ---- 1. Chaque capacité : stats + POUVOIR ----
for (const C of CAPACITIES) {
  console.log(`— ${C.name} (${C.id}) : PV=${C.hp} vitesse=${C.speed} pouvoir=${C.power.kind} (${C.power.name}, cd=${C.power.cd}s)`);
  const m = makeLab(C.id);
  const me = m.units[0];
  const { events } = drive(m, 25);

  check(`${C.id}: sans exception`, true);
  const shots = events.filter(e => (e.e === 'shot' || e.e === 'melee') && e.id === me.id);
  check(`${C.id}: attaque standard déclenchée`, shots.length > 0, `${shots.length} événements`);

  const powerUses = events.filter(e => e.e === 'power' && e.id === me.id);
  check(`${C.id}: POUVOIR ${C.power.kind} activé`, powerUses.length > 0, `${powerUses.length} activation(s)`);

  const myHits = events.filter(e => e.e === 'hit' && e.k === me.id && !e.p);
  check(`${C.id}: dégâts infligés`, myHits.length > 0, `${myHits.length} hits`);

  // La capacité a une COULEUR (cercle au-dessus de la tête côté client)
  check(`${C.id}: couleur de capacité définie`, Number.isFinite(C.color) && C.color > 0);
}

// ---- 2. Détails par pouvoir ----
{
  // BOUCLIER : absorbe avant les PV
  const m = makeLab('rempart');
  const me = m.units[0];
  me.pwCd = 0; me.in.g = 1;
  m.tick(1 / 30);
  const shield0 = me.shield;
  check('BOUCLIER actif', shield0 > 0, `${shield0} points`);
  const enemy = m.units.find(u => u !== me && u !== m.units[1]);
  m.damage(me, 800, enemy);
  check('BOUCLIER absorbe (PV intacts)', me.hp === me.mhp && me.shield < shield0,
    `bouclier ${me.shield} / ${shield0}`);
  // Durée : expire (shieldT court → écoulé au prochain tick)
  me.shieldT = 0.01;
  m.tick(1 / 30);
  check('BOUCLIER expire', me.shield === 0);
}
{
  // RÉPARATION : soigne
  const m = makeLab('medico');
  const me = m.units[0];
  me.hp = 500; me.pwCd = 0; me.in.g = 1;
  m.tick(1 / 30);
  check('RÉPARATION soigne', me.hp > 500, `hp=${Math.round(me.hp)}`);
}
{
  // INVISIBILITÉ : invisible aux ennemis, visible pour soi et les camarades
  const m = makeLab('fantome');
  const me = m.units[0], mate = m.units[1], enemy = m.units[2];
  me.pwCd = 0; me.in.g = 1;
  m.tick(1 / 30);
  check('INVISIBLE pour l\u2019ennemi', !m.visibleTo(enemy, me));
  check('VISIBLE pour soi', m.visibleTo(me, me));
  check('VISIBLE pour le camarade', m.visibleTo(mate, me));
  // Le tir révèle
  me.revealT = 0.5;
  check('tir révèle l\u2019invisible', m.visibleTo(enemy, me));
  // Snapshot : l\u2019ennemi ne reçoit PAS l\u2019unité invisible
  me.revealT = 0;
  const snapEnemy = m.snapshotFor(enemy);
  check('snapshot ennemi sans l\u2019invisible', !snapEnemy.p.some(r => r[0] === me.id));
  const snapMe = m.snapshotFor(me);
  const meRow = snapMe.p.find(r => r[0] === me.id);
  check('snapshot soi AVEC flag INVISIBLE', !!(meRow[6] & 4096));
}
{
  // TURBO : vitesse multipliée (activé au tick 1, mesuré sur les ticks suivants)
  const m = makeLab('eclair');
  const me = m.units[0];
  me.pwCd = 0; me.in.g = 1; me.in.mx = 1; me.in.my = 0;
  m.tick(1 / 30);                      // tick d'activation du TURBO
  check('TURBO actif', me.sprintT > 0 && me.sprintMult === 1.55,
    `${me.sprintT.toFixed(1)}s ×${me.sprintMult}`);
  const x0 = me.x;
  m.tick(1 / 30);
  const withTurbo = me.x - x0;
  me.sprintT = 0;                      // coupe le turbo
  const x1 = me.x;
  m.tick(1 / 30);
  const without = me.x - x1;
  check('TURBO accélère', withTurbo > without * 1.3,
    `${withTurbo.toFixed(1)} vs ${without.toFixed(1)} px/tick`);
}
{
  // SURCHAUFFE : dégâts et cadence modifiés
  const m = makeLab('braise');
  const me = m.units[0];
  me.pwCd = 0; me.in.g = 1;
  m.tick(1 / 30);
  check('SURCHAUFFE active', me.rageT > 0, `${me.rageT.toFixed(1)}s`);
  const eff = m.effAtk(me);
  check('SURCHAUFFE augmente les dégâts', eff.dmg > me.C.attack.dmg,
    `${eff.dmg} > ${me.C.attack.dmg}`);
  check('SURCHAUFFE accélère la cadence', eff.cd < me.C.attack.cd,
    `${eff.cd.toFixed(2)} < ${me.C.attack.cd}`);
}
{
  // TÉLÉPORTATION : déplacement instantané de ~dist px
  const m = makeLab('fulgur');
  const me = m.units[0];
  me.pwCd = 0; me.in.ax = 1; me.in.ay = 0; me.in.g = 1;
  const [x0, y0] = [me.x, me.y];
  m.tick(1 / 30);
  const d = Math.hypot(me.x - x0, me.y - y0);
  check('TÉLÉPORT déplace de ~380px', d > 200 && d <= 400, `${Math.round(d)}px`);
  check('TÉLÉPORT conserve les PV', me.hp === me.mhp);
}
{
  // COOLDOWN : le pouvoir redevient prêt après cd secondes
  const m = makeLab('fusion');
  const me = m.units[0];
  me.pwCd = 0; me.in.g = 1;
  m.tick(1 / 30);
  check('cooldown après usage', me.pwCd > 0, `${me.pwCd.toFixed(1)}s`);
  const dt = 1 / 30;
  for (let i = 0; i < (me.C.power.cd + 1) * 30; i++) m.tick(dt);
  check('pouvoir re-prêt après cooldown', me.pwCd <= 0);
  // Snapshot : progression 0..100
  const snap = m.snapshotFor(me);
  const row = snap.p.find(r => r[0] === me.id);
  check('snapshot progression pouvoir = 100 (prêt)', row[8] === 100, `chg=${row[8]}`);
}

// ---- 3. Trophées par rang + déblocages ----
check('0 trophée → FUSION seule débloquée', JSON.stringify(unlockedIds(0)) === JSON.stringify(['fusion']));
check('30 trophées → FANTÔME débloquée', unlockedIds(30).includes('fantome'));
check('80 trophées → REMPART débloquée', unlockedIds(80).includes('rempart'));
check('400 trophées → 6 capacités', unlockedIds(400).length === 6);
check('600 trophées → toutes les capacités', unlockedIds(600).length === CAPACITIES.length);
check('couleurs toutes distinctes', new Set(CAPACITIES.map(c => c.color)).size === CAPACITIES.length);

// ---- 4. Match complet mixte (4v4) jusqu'au bout ----
{
  const m = new Match(1, [{ userId: 42, uname: 'Tester', isBot: false, human: null, cap: 'fulgur' }], null, '4v4');
  const dt = 1 / 30;
  let i = 0;
  for (; i < (MODES['4v4'].timeS + 2) * 30 && m.state !== 'end'; i++) {
    const me = m.units[0];
    if (!me.dead && !me.downed) {
      me.in.mx = Math.cos(i / 90); me.in.my = Math.sin(i / 90);
      me.in.ax = Math.cos(i / 60); me.in.ay = Math.sin(i / 60);
      me.in.ad = 0.6;
      me.in.s = i % 7 < 4 ? 1 : 0;
      if (me.pwCd <= 0) me.in.g = 1;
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
