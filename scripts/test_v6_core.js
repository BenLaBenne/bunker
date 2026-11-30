// scripts/test_v6_core.js — Tests des mécaniques OXIDE v2 (en processus) :
//   équipes X vs X (party entre amis conservée), MEMBRES (bras/jambes),
//   SECONDE VIE (à terre 5 s → relevé / achèvement), GRENADES (stock loot vs
//   GRENADES ONLY illimitées), loot, vision par destinataire, tir ami bloqué,
//   fin de match par équipe + gains (+8 / −3).
import { Match, FL } from '../server/game/Match.js';
import { CFG } from '../server/game/const.js';
import { buildDefaultMap, activateMap, buildDuelMap } from '../server/game/map.js';

let fails = 0;
const check = (label, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${extra ? ' — ' + extra : ''}`);
  if (!cond) fails++;
};
const human = (i, party = null, cap = 'fusion') =>
  ({ userId: 100 + i, uname: 'P' + i, human: null, isBot: false, cap, party });

console.log('=== 1. ÉQUIPES X vs X ===');
{
  const m = new Match(1, [human(1), human(2), human(3)], null, '2v2');
  check('2v2 → 4 unités', m.units.length === 4, m.units.map(u => u.uname).join(','));
  const teams = new Set(m.units.map(u => u.team));
  check('exactement 2 équipes', teams.size === 2, [...teams].join(','));
  const t0 = m.units.filter(u => u.team === 0).length;
  const t1 = m.units.filter(u => u.team === 1).length;
  check('équipes équilibrées (2v2)', t0 === 2 && t1 === 2, `${t0}/${t1}`);
  // party : 2 amis ensemble dans la même équipe
  const m2 = new Match(2, [human(1, 'p1'), human(2, 'p1'), human(3), human(4), human(5)], null, '3v3');
  const p1 = m2.units.filter(u => u.uname === 'P1' || u.uname === 'P2').map(u => u.team);
  check('party de 2 → même équipe (3v3)', p1.length === 2 && p1[0] === p1[1], p1.join(','));
  const bots = m2.units.filter(u => u.isBot).length;
  check('3v3 : bots complètent (6 unités)', m2.units.length === 6 && bots >= 1, `${bots} bots`);
  // 1v1 : deux humains = adversaires
  const m3 = new Match(3, [human(1), human(2)], null, '1v1');
  const tt = m3.units.map(u => u.team);
  check('1v1 : 2 humains adverses', m3.units.length === 2 && tt[0] !== tt[1], tt.join('/'));
}

console.log('=== 2. MEMBRES (bras / jambes) ===');
{
  const m = new Match(1, [human(1)], null, '2v2');
  const u = m.units[0];
  const mhp = u.mhp;
  m.damage(u, Math.round(mhp * 0.30), null);          // -30 % → 1er seuil (75 %)
  check('1er quart perdu → un membre en moins', u.limbStage === 1, `stage=${u.limbStage} arms=${u.arms} legs=${u.legs}`);
  const t1 = { arms: u.arms, legs: u.legs };
  m.damage(u, Math.round(mhp * 0.30), null);          // → 50 % → 2e membre
  check('2e quart → 2 membres perdus', u.limbStage === 2, `stage=${u.limbStage}`);
  m.damage(u, Math.round(mhp * 0.30), null);          // → 25 % → 3e membre
  check('3e quart → 3 membres perdus', u.limbStage === 3, `arms=${u.arms} legs=${u.legs}`);
  // Effets : sans jambes → immobile ; sans bras → mêlée
  if (u.legs === 0) check('sans jambes : legMult = 0', m.legMult(u) === 0);
  if (u.arms === 0) {
    const A = m.effAtk(u);
    check('sans bras : attaque de crise au corps à corps', A.kind === 'melee', A.kind);
  } else {
    const A = m.effAtk(u);
    check('bras perdu : cadence ralentie', A.cd > u.C.attack.cd, `cd ${A.cd} > ${u.C.attack.cd}`);
    check('bras perdu : portée réduite', A.range < u.C.attack.range);
  }
}

console.log('=== 3. SECONDE VIE (à terre 5 s) ===');
{
  const m = new Match(1, [human(1), human(2)], null, '1v1');
  const [a, b] = m.units;
  // 1re mort → à terre
  m.damage(a, 99999, b);
  check('1re mort → à terre (pas mort)', a.downed === true && a.dead === false, `downT=${a.downT}`);
  check('event down diffusé', m.events.some(e => e.e === 'down'));
  // achèvement pendant le compte à rebours
  m.damage(a, 99999, b);
  check('touché à terre → élimination réelle', a.dead === true);
  check('event kill + score équipe', m.events.some(e => e.e === 'kill') && m.teamScores[1] === 1);
  // survie 5 s → relevé
  const m2 = new Match(2, [human(1), human(2)], null, '1v1');
  const [c, d] = m2.units;
  m2.damage(c, 99999, d);
  for (let i = 0; i < Math.ceil(CFG.DOWN_TIME_S * 30); i++) m2.tick(1 / 30);
  check('5 s sans être touché → relevé', c.downed === false && c.dead === false && c.hp > 0,
    `hp=${Math.round(c.hp)}`);
  check('relevé : membres restaurés', c.arms === 2 && c.legs === 2 && c.limbStage === 0);
  check('protection brève après relevage', c.safeT > 0);
}

console.log('=== 4. GRENADES (stock vs GRENADES ONLY) ===');
{
  const m = new Match(1, [human(1)], null, '2v2');
  const u = m.units[0];
  u.gren.smoke = 1; u.grenSel = 'smoke';
  m.throwGrenade(u, 0, 0.5);
  check('lancer avec stock → 1 balle', m.bullets.length === 1 && m.bullets[0].gren === 'smoke');
  check('stock décrémenté', u.gren.smoke === 0);
  u.grenCd = 0;
  m.throwGrenade(u, 0, 0.5);
  check('sans stock → refus', m.bullets.length === 1);
  // GRENADES ONLY : illimité
  const g = new Match(2, [human(1)], null, '1v1g');
  const gu = g.units[0];
  check('grenOnly : pas de loot au sol', g.loot.length === 0);
  g.throwGrenade(gu, 0, 0.5);
  check('grenOnly : lancer sans stock accepté', g.bullets.length === 1);
  gu.grenCd = 0;
  g.throwGrenade(gu, 0.5, 0.5);
  check('grenOnly : grenades illimitées', g.bullets.length === 2);
  // attaque classique désactivée : fire() → grenade
  gu.grenCd = 0; gu.in.ax = 1; gu.in.ay = 0; gu.in.ad = 0.5;
  const before = g.bullets.length;
  g.fire(gu);
  check('grenOnly : le bouton TIR lance une grenade', g.bullets.length === before + 1);
  check('grenOnly : munitions intactes', gu.ammo === gu.C.ammo);
}

console.log('=== 5. LOOT (grenades + armes) ===');
{
  const m = new Match(1, [human(1)], null, '2v2');
  check('loot spawn sur la carte', m.loot.length >= 2, `${m.loot.length} loot(s)`);
  const u = m.units[0];
  const l = m.loot[0];
  u.x = l.x; u.y = l.y;
  m.pickLoot();
  check('ramassage loot → event', m.events.some(e => e.e === 'loot'));
  const gren = m.loot.some(() => false);
  if (l.kind.startsWith('g_')) {
    check('grenade lootée → stock +', Object.values(u.gren).some(v => v > 0));
  } else {
    check('arme lootée → buff temporaire', !!u.gun);
  }
}

console.log('=== 6. VISION (buissons) + TIR AMI ===');
{
  const m = new Match(1, [human(1), human(2, 'p'), human(3, 'p')], buildDefaultMap(), '2v2');
  activateMap(m.mapDef, m.crates);
  const [a, mate, enemy] = m.units;
  // placer enemy dans un buisson (buissons du bunker : chercher un point)
  const bush = m.mapDef.bushes[0];
  enemy.x = bush[0] + bush[2] / 2; enemy.y = bush[1] + bush[3] / 2;
  enemy.inBush = true;
  check('a ne voit pas l\'ennemi caché au loin', m.visibleTo(a, enemy) === false);
  enemy.x = a.x + 80; enemy.y = a.y;            // très proche → révélé
  check('ennemi proche révélé', m.visibleTo(a, enemy) === true);
  check('camarade toujours visible', m.visibleTo(a, mate) === true);
  // tir ami : jamais de dégâts
  mate.x = a.x + 60; mate.y = a.y;
  const hpBefore = mate.hp;
  m.damage(mate, 500, a);
  check('dégâts entre camarades bloqués', mate.hp === hpBefore);
}

console.log('=== 7. FIN DE MATCH PAR ÉQUIPE + GAINS ===');
{
  const m = new Match(1, [human(1), human(2)], null, '1v1');
  const [a, b] = m.units;
  m.damage(a, 99999, b);   // a à terre
  m.damage(a, 99999, b);   // a éliminé
  m.checkEnd();
  check('match terminé quand une équipe tombe', m.state === 'end');
  const rA = m.results.ranking.find(r => r.id === a.id);
  const rB = m.results.ranking.find(r => r.id === b.id);
  check('vainqueur rang 1, vaincu rang 2', rB.rank === 1 && rA.rank === 2, `${rB.rank}/${rA.rank}`);
  check('gains : victoire +8 trophées', m.gainsFor(b).trophies === 8);
  check('gains : défaite −3 trophées', m.gainsFor(a).trophies === -3);
  check('ranking porte la capacité', rB.cap === b.cap && rA.cap === a.cap);
  check('équipes résumées', Array.isArray(m.results.teams) && m.results.teams.length === 2);
}

console.log('=== 8. SNAPSHOT (score, grenades, seconde vie) ===');
{
  const m = new Match(1, [human(1), human(2)], null, '1v1');
  const [a, b] = m.units;
  m.damage(a, 99999, b);                       // a à terre
  const snap = m.snapshotFor(b);
  check('score d\'équipe du point de vue du joueur', Array.isArray(snap.sc) && snap.sc[0] >= 0, JSON.stringify(snap.sc));
  check('teams alive envoyé', snap.ta === 2);
  check('stock grenades envoyé', Array.isArray(snap.gr) && snap.gr.length === 5, JSON.stringify(snap.gr));
  const mine = snap.p.find(r => r[0] === a.id);
  check('à terre marqué (flag DOWNED)', !!(mine[6] & FL.DOWNED));
  check('chrono à terre dans la ligne', mine[16] > 0, `${mine[16]}`);
  const g = new Match(2, [human(1)], null, '2v2g');
  const sg = g.snapshotFor(g.units[0]);
  check('grenOnly : stock ∞ (-1)', sg.gr.slice(1).every(v => v === -1), JSON.stringify(sg.gr));
}

console.log(fails === 0 ? '\n[v6core] TOUS LES TESTS PASSENT' : `\n[v6core] ${fails} ÉCHEC(S)`);
process.exit(fails === 0 ? 0 : 1);
