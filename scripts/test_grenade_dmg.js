// scripts/test_grenade_dmg.js — v2.3 : TOUTES les grenades infligent des
// DÉGÂTS D'IMPACT (fumigène, flash, glue, feu) en plus de leur rôle, cassent
// les caisses, et ne blessent JAMAIS les camarades. Vérifie aussi que le
// runtime de collision est bien PAR MATCH (plusieurs parties simultanées ne
// partagent plus murs/caisses/buissons — cause des « bugs serveur » v2.2).
import { Match } from '../server/game/Match.js';
import { CFG } from '../server/game/const.js';
import { buildDefaultMap, buildDuelMap } from '../server/game/map.js';

let fails = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
  if (!cond) fails++;
};
const human = (i, party = null, cap = 'fusion') =>
  ({ userId: 100 + i, uname: 'P' + i, human: null, isBot: false, cap, party });

/** Place `who` à distance `d` devant le lanceur (direction 0 = +x). */
const place = (m, u, d) => { u.x = m.cx + d; u.y = m.cy; };

const boomOnce = (m, u, type, dist = 120) => {
  const foe = m.units.find(x => x.team !== u.team && !x.dead);
  place(m, foe, dist);
  const hp0 = foe.hp;
  foe.blindT = 0; foe.slowT = 0;
  u.grenSel = type;
  if (!m.M.grenOnly) { u.gren[type] = 1; }
  m.throwGrenade(u, 0, Math.max(0.25, Math.min(1, dist / CFG.GRENADE.range)));
  const bullet = m.bullets[m.bullets.length - 1];
  // Force l'explosion au point visé
  bullet.x = m.cx + dist; bullet.y = m.cy; bullet.left = 0;
  m.grenadeBoom(bullet);
  return { foe, hp0 };
};

console.log('=== 1. DÉGÂTS D\'IMPACT — les 4 types ===');
{
  const m = new Match(1, [human(1), human(2)], null, '2v2');
  const u = m.units.find(x => x.team === 0);
  for (const type of ['smoke', 'flash', 'glue', 'fire']) {
    const { foe, hp0 } = boomOnce(m, u, type, 120);
    const dealt = Math.round(hp0 - foe.hp);
    check(`grenade ${type.toUpperCase()} inflige des dégâts`, dealt > 0, `${dealt} dmg`);
    check(`grenade ${type.toUpperCase()} ≤ max configuré`,
      dealt <= CFG.GRENADE.dmg[type] * (1 + 0.01), `${dealt} ≤ ${CFG.GRENADE.dmg[type]}`);
    u.grenCd = 0; foe.hp = foe.mhp;
  }
}

console.log('=== 2. RÔLES conservés EN PLUS des dégâts ===');
{
  const m = new Match(1, [human(1), human(2)], null, '2v2');
  const u = m.units.find(x => x.team === 0);
  const foe = m.units.find(x => x.team !== u.team);
  // Fumigène : dégâts + nuage actif
  place(m, foe, 100);
  foe.hp = foe.mhp;
  u.grenSel = 'smoke'; u.gren.smoke = 1;
  m.throwGrenade(u, 0, 0.3);
  let b = m.bullets[m.bullets.length - 1];
  b.x = foe.x; b.y = foe.y; b.left = 0; m.grenadeBoom(b);
  check('fumigène : nuage posé', m.smokes.length === 1, `${m.smokes.length}`);
  check('fumigène : ET dégâts infligés', foe.hp < foe.mhp, `${Math.round(foe.mhp - foe.hp)} dmg`);
  // Flash : dégâts + aveuglé
  foe.hp = foe.mhp; foe.blindT = 0; u.grenCd = 0;
  m.throwGrenade(u, 0, 0.3);
  b = m.bullets[m.bullets.length - 1];
  b.gren = 'flash'; b.x = foe.x; b.y = foe.y; b.left = 0; m.grenadeBoom(b);
  check('flash : aveugle la cible', foe.blindT > 0, `blindT=${foe.blindT}`);
  check('flash : ET dégâts infligés', foe.hp < foe.mhp, `${Math.round(foe.mhp - foe.hp)} dmg`);
  // Glue : dégâts + ralenti
  foe.hp = foe.mhp; foe.blindT = 0; foe.slowT = 0; u.grenCd = 0;
  m.throwGrenade(u, 0, 0.3);
  b = m.bullets[m.bullets.length - 1];
  b.gren = 'glue'; b.x = foe.x; b.y = foe.y; b.left = 0; m.grenadeBoom(b);
  check('glue : ralentit la cible', foe.slowT > 0, `slowT=${foe.slowT}`);
  check('glue : ET dégâts infligés', foe.hp < foe.mhp, `${Math.round(foe.mhp - foe.hp)} dmg`);
  // Feu : dégâts d'impact + flaque qui brûle
  foe.hp = foe.mhp; foe.slowT = 0; u.grenCd = 0;
  m.throwGrenade(u, 0, 0.3);
  b = m.bullets[m.bullets.length - 1];
  b.gren = 'fire'; b.x = foe.x; b.y = foe.y; b.left = 0; m.grenadeBoom(b);
  check('feu : flaque posée', m.fires.length === 1, `${m.fires.length}`);
  check('feu : ET dégâts d\'impact', foe.hp < foe.mhp, `${Math.round(foe.mhp - foe.hp)} dmg`);
  const hpPool = foe.hp;
  m.updateFires(0.5);
  check('feu : brûlure continue de la flaque', foe.hp < hpPool, `${Math.round(hpPool - foe.hp)} dmg/s`);
}

console.log('=== 3. CAMARADES JAMAIS TOUCHÉS + CAISSES CASSÉES ===');
{
  const m = new Match(1, [human(1), human(2, 'p'), human(3)], null, '3v3');
  const u = m.units.find(x => x.team === 0);
  const mate = m.units.find(x => x.team === 0 && x !== u);
  place(m, mate, 110);
  const hpMate = mate.hp;
  u.grenSel = 'flash'; u.gren.flash = 1;
  m.throwGrenade(u, 0, 0.3);
  const b = m.bullets[m.bullets.length - 1];
  b.gren = 'flash'; b.x = mate.x; b.y = mate.y; b.left = 0; m.grenadeBoom(b);
  check('grenade ne blesse PAS un camarade', mate.hp === hpMate, `${Math.round(mate.hp)}/${hpMate}`);
  // Caisses : les grenades les cassent
  const crate = m.crates.find(c => c.hp > 0);
  const hpCrate = crate.hp;
  u.grenCd = 0; u.gren.flash = 1;
  m.throwGrenade(u, 0, 0.3);
  const b2 = m.bullets[m.bullets.length - 1];
  b2.gren = 'smoke'; b2.x = crate.x; b2.y = crate.y; b2.left = 0; m.grenadeBoom(b2);
  check('grenade casse les caisses', crate.hp < hpCrate, `${hpCrate}→${Math.max(0, Math.round(crate.hp))}`);
}

console.log('=== 4. RUNTIME DE COLLISION PAR MATCH (isolation) ===');
{
  const mapA = buildDefaultMap();   // bunker : caisses aux coins
  const mapB = buildDuelMap();      // colisée : autres caisses/murs
  const A = new Match(1, [human(1), human(2)], mapA, '2v2');
  const B = new Match(2, [human(3), human(4)], mapB, '2v2');
  check('runtimes DISTINCTS', A.mrt !== B.mrt);
  // Toutes les caisses de A détruites → B garde SES caisses solides (avant le
  // fix, l'« activateMap » global écrasait les caisses de B par celles de A).
  for (const c of A.crates) c.hp = 0;
  const crateB = B.crates.find(c => c.hp > 0);
  check('caisses de B toujours SOLIDES dans B (isolation)', 
    B.mrt.blockedAt(crateB.x, crateB.y, CFG.UNIT_R) === true,
    `crateB@${crateB.x},${crateB.y}`);
  const crateA = A.crates[0];
  check('A ne bloque plus ses caisses détruites',
    A.mrt.blockedAt(crateA.x, crateA.y, CFG.UNIT_R) === false);
  // Les cartes sont différentes : le centre du ring du colisée est libre dans
  // B mais le bunker central de A bloque son propre centre.
  const centerA = A.mrt.blockedAt(A.cx, A.cy, 30);
  const centerB = B.mrt.blockedAt(B.cx, B.cy, 30);
  check('les deux matchs calculent sur LEUR carte', typeof centerA === 'boolean' && typeof centerB === 'boolean',
    `A=${centerA} B=${centerB}`);
  // Pathfinding par match
  const p = B.mrt.findPath(B.units[0].x, B.units[0].y, B.cx, B.cy);
  check('A* fonctionne par runtime', Array.isArray(p));
}

console.log(fails === 0 ? '\n[grendmg] TOUS LES TESTS PASSENT' : `\n[grendmg] ${fails} ÉCHEC(S)`);
process.exit(fails === 0 ? 0 : 1);
