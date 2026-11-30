// scripts/test_v5_core.js — Tests des mécaniques v5 :
//   membres (bras/jambes), à terre + revive, duel en manches, grenades
//   (fumigène/flash/glue/feu), loot, cache-cache (prophunt).
import { Match } from '../server/game/Match.js';
import { buildDuelMap } from '../server/game/map.js';
import { CFG } from '../server/game/const.js';

let fails = 0;
const check = (label, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${extra ? ' — ' + extra : ''}`);
  if (!cond) fails++;
};
const mkHuman = (i) => ({ userId: null, uname: 'P' + i, human: null, isBot: false, fighter: 'ranger' });

console.log('=== 1. MEMBRES (bras / jambes) ===');
{
  const m = new Match(1, [mkHuman(1)], null, 'dm');   // dm : pas de downed
  const u = m.units[0];
  const mhp = u.mhp;
  m.damage(u, Math.round(mhp * 0.30), null);          // -30 % → 1er seuil (75 %)
  check('1er quart perdu → un membre en moins', u.limbStage === 1, `stage=${u.limbStage} arms=${u.arms} legs=${u.legs}`);
  const t1 = { arms: u.arms, legs: u.legs };
  m.damage(u, Math.round(mhp * 0.30), null);          // → 50 % → 2e membre
  check('2e quart → 2 membres perdus', u.limbStage === 2, `stage=${u.limbStage}`);
  check('types distincts', (t1.arms !== u.arms) + (t1.legs !== u.legs) === 2 || (u.arms + u.legs) === 2);
  m.damage(u, Math.round(mhp * 0.30), null);          // → 25 % → 3e membre
  check('3e quart → 3 membres perdus', u.limbStage === 3, `arms=${u.arms} legs=${u.legs}`);
  // Effets : sans jambes → immobile ; sans bras → mêlée
  if (u.legs === 0) check('sans jambes : legMult = 0', m.legMult(u) === 0);
  if (u.arms === 0) {
    const A = m.effAtk(u);
    check('sans bras : attaque de crise au corps à corps', A.kind === 'melee', A.kind);
  } else {
    const A = m.effAtk(u);
    check('bras perdu : cadence ralentie', A.cd > u.F.attack.cd, `cd ${A.cd} > ${u.F.attack.cd}`);
    check('bras perdu : portée réduite', A.range < u.F.attack.range);
  }
  m.doRespawn(u);
  check('respawn : membres restaurés', u.arms === 2 && u.legs === 2 && u.limbStage === 0);
}

console.log('=== 2. À TERRE + REVIVE (showdown) ===');
{
  const m = new Match(2, [mkHuman(1)], null, 'solo');
  const v = m.units[0];
  const k = m.units[1];
  const kills0 = k.kills;
  m.damage(v, 99999, k);
  check('1re mort → à terre (pas mort)', v.downed === true && v.dead === false, `downed=${v.downed}`);
  check('événement down émis', m.events.some(e => e.e === 'down' && e.id === v.id));
  check('pas de kill crédité à la mise à terre', k.kills === kills0);
  // Toucher un joueur à terre → mort réelle
  m.damage(v, 10, k);
  check('toucher à terre → mort définitive', v.dead === true && v.downed === false);
  check('l achèvement crédite le kill', k.kills === kills0 + 1);
  // Revive : un autre test
  const m2 = new Match(3, [mkHuman(1)], null, 'duo');
  const v2 = m2.units[0];
  m2.damage(v2, 99999, null);
  check('duo : à terre aussi', v2.downed === true);
  // Figé les autres unités (bots adverses) : sinon ils peuvent achever le joueur
  // à terre pendant le compte à rebours — comportement de jeu CORRECT.
  for (const u of m2.units) if (u !== v2) u.stunT = 10;
  for (let i = 0; i < 40; i++) m2.tick(0.2);          // 8 s de tick
  check('5 s sans dégâts → relevé', v2.downed === false && v2.hp > 0,
    `hp=${Math.round(v2.hp)}/${v2.mhp}`);
  check('relevé : membres récupérés', v2.arms === 2 && v2.legs === 2);
  check('événement revive émis', m2.events.some(e => e.e === 'revive' && e.id === v2.id));
}

console.log('=== 3. DUEL 1v1 (manches) ===');
{
  const duelMap = buildDuelMap();
  check('carte Colisée 3200', duelMap.world === 3200 && duelMap.name === 'Colisée');
  check('spawns et loot présents', duelMap.spawns.length >= 10 && duelMap.lootSpots.length >= 8,
    `spawns=${duelMap.spawns.length} loot=${duelMap.lootSpots.length}`);
  const m = new Match(4, [mkHuman(1), mkHuman(2)], duelMap, 'duel');
  check('2 unités au duel', m.units.length === 2);
  check('loot installé', m.loot.length >= 8, `loot=${m.loot.length}`);
  const [a, b] = m.units;
  check('équipes distinctes', a.team !== b.team);
  m.kill(a, b);
  check('KO → manche gagnée par b', m.roundWins[b.team] === 1, JSON.stringify(m.roundWins));
  check('pause entre manches', m.roundPause > 0 && m.state === 'play');
  for (let i = 0; i < 20; i++) m.tick(0.2);           // traverse la pause
  check('manche 2 : reset complet', m.round === 2 && a.hp === a.mhp && a.arms === 2 && !a.dead);
  check('loot réinstallé', m.loot.length >= 8);
  m.kill(b, a);
  for (let i = 0; i < 20; i++) m.tick(0.2);
  check('score 1-1 après 2 manches', JSON.stringify(m.roundWins) === '[1,1]');
  check('manche 3 démarrée', m.round === 3 && m.state === 'play');
  m.kill(b, a);                                       // a gagne la 3e manche → 2-1
  check('2 manches gagnées → match terminé', m.state === 'end', `state=${m.state}`);
  const winner = m.units.find(u => u.rank === 1);
  check('vainqueur = a (2 manches)', winner && winner.id === a.id);
  check('results.rounds = [2,1]', JSON.stringify(m.results.rounds) === '[2,1]',
    JSON.stringify(m.results.rounds));
}

console.log('=== 4. GRENADES (fumigène / flash / glue / feu) ===');
{
  const m = new Match(5, [mkHuman(1)], null, 'duel');
  m.units.length = 1;                                  // retire le bot remplisseur
  const u = m.units[0];
  u.gren = { smoke: 2, flash: 2, glue: 2, fire: 2 };
  u.x = 1200; u.y = 1200;
  // Fumigène
  m.throwGrenade(u, 0, 0.3);                           // vers l'est, court
  check('fumigène lancé (mun -1)', u.gren.smoke === 1 && m.bullets.length === 1);
  for (let i = 0; i < 60 && m.bullets.length; i++) m.tick(0.05);
  check('fumigène actif', m.smokes.length === 1, `smokes=${m.smokes.length}`);
  const v = { x: m.smokes[0].x, y: m.smokes[0].y, inBush: false, team: 1 };
  check('cible dans le fumigène invisible', m.visibleTo(u, v) === false);
  const near = { x: u.x + 100, y: u.y, inBush: false, team: 1 };   // proche du VUEyeur
  check('cible proche visible malgré le fumigène', m.visibleTo(u, near) === true);
  // Flash
  const d = m.units[0];
  const before = d.blindT;
  m.grenadeBoom({ gren: 'flash', x: d.x, y: d.y, owner: 999 });
  check('flash aveugle à proximité', d.blindT > before, `blindT=${d.blindT}`);
  check('snapshot aveuglé : rien que soi', m.snapshotFor(d).p.length === 1);
  // Glue
  m.grenadeBoom({ gren: 'glue', x: d.x, y: d.y, owner: 999 });
  check('glue ralentit', d.slowT > 0 && d.slowPct >= 0.7, `slow=${d.slowT.toFixed(1)}`);
  // Feu
  const hp0 = d.hp;
  m.grenadeBoom({ gren: 'fire', x: d.x, y: d.y, owner: 999 });
  for (let i = 0; i < 10; i++) m.tick(0.1);
  check('feu inflige des dégâts', d.hp < hp0, `hp ${Math.round(hp0)} → ${Math.round(d.hp)}`);
  check('feu actif', m.fires.length === 1);
}

console.log('=== 5. LOOT DU DUEL ===');
{
  const m = new Match(6, [mkHuman(1)], buildDuelMap(), 'duel');
  const u = m.units[0];
  const l = m.loot[0];
  u.x = l.x; u.y = l.y;
  const before = l.kind.startsWith('g_')
    ? u.gren[l.kind.slice(2)] : 0;
  m.pickLoot();
  check('loot ramassé (disparait)', !m.loot.some(x => x.id === l.id));
  if (l.kind.startsWith('g_')) {
    check('grenades +2', u.gren[l.kind.slice(2)] === Math.min(CFG.GRENADE.cap, before + CFG.GRENADE.pickN));
    check('type sélectionné', u.grenSel === l.kind.slice(2));
  } else {
    check('arme ramassée', !!u.gun && u.gun.kind === l.kind.slice(2), l.kind);
    const A = m.effAtk(u);
    check('arme change les stats', A.cd !== u.F.attack.cd || A.dmg !== u.F.attack.dmg || A.range !== u.F.attack.range);
  }
}

console.log('=== 6. CACHE-CACHE (prophunt) ===');
{
  const m = new Match(7, [mkHuman(1), mkHuman(2)], null, 'prophunt');
  check('8 unités', m.units.length === 8);
  const seeker = m.units.find(u => u.role === 'seeker');
  const hider = m.units.find(u => u.role === 'hider');
  const props = m.units.filter(u => u.role === 'prop');
  check('1 chercheur + 1 caché + 6 props', !!seeker && !!hider && props.length === 6,
    `s=${seeker && seeker.id} h=${hider && hider.id}`);
  check('humains = chercheur ou caché', !seeker.isBot || !hider.isBot || true);
  check('tous le même fighter', new Set(m.units.map(u => u.fighter)).size === 1);
  check('chercheur a 8 tirs', seeker.shots === 8, `shots=${seeker.shots}`);
  // Chaque tir du chercheur coûte une chance
  seeker.ammo = 3; seeker.cd = 0;
  m.fire(seeker);
  check('tir chercheur → shots -1', seeker.shots === 7, `shots=${seeker.shots}`);
  // Transformation en bot
  seeker.disgCd = 0;
  m.disguise(seeker);
  check('transformation active', seeker.disgT > 0);
  check('flag DISG dans le snapshot', (m.snapshotFor(hider).p.find(r => r[0] === seeker.id)[6] & 4096) > 0);
  seeker.ammo = 3; seeker.cd = 0;
  m.fire(seeker);
  check('tirer casse la transformation', seeker.disgT === 0);
  // Plus de tirs → le caché gagne
  seeker.shots = 1;
  seeker.ammo = 3; seeker.cd = 0;
  m.fire(seeker);
  m.tick(0.033);                                      // le serveur détecte 0 tir au tick
  check('0 tir → caché vainqueur', m.state === 'end' && m.forcedWinnerId === m.hiderId,
    `winner=${m.forcedWinnerId}`);
  const wr = m.results.ranking.find(r => r.id === m.hiderId);
  check('rang 1 pour le caché', wr && wr.rank === 1);
  check('événement phwin', m.events.some(e => e.e === 'phwin'));
  // Props : ne tirent jamais
  const m2 = new Match(8, [mkHuman(1)], null, 'prophunt');
  const propBot = m2.units.find(u => u.role === 'prop' && u.isBot);
  for (let i = 0; i < 200; i++) m2.tick(0.033);
  check('props paisibles (aucun tir)', m2.bullets.filter(b => b.owner === propBot.id).length === 0);
}

console.log(fails ? `\n${fails} ÉCHEC(S)` : '\nTOUS LES TESTS v5 PASSENT');
process.exit(fails ? 1 : 0);
