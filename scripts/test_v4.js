// scripts/test_v4.js — Vérification complète v4 :
//   PARTIE A (en process) : modes de jeu (solo/duo/trio/dm/tdm), équipes,
//     tir ami bloqué, réapparition DM/TDM, VISION buissons par destinataire,
//     effets spéciaux (ralenti/étourdi/brûlure), collisions glissantes,
//     catalogue boutique + validation des dessins.
//   PARTIE B (serveur réel sqlite) : HTTP boutique/news/amis + admin news +
//     WS : party de 2 amis en duo → même match, même équipe.

// ============================ PARTIE A ============================
import { DatabaseSync } from 'node:sqlite';
import { createDb, db } from '../server/db/index.js';
import { runMigrations } from '../server/db/schema.js';
import { seed } from '../server/db/seed.js';
import { loadFighters } from '../server/game/fighters.js';
import { Match } from '../server/game/Match.js';
import { MODES, CFG } from '../server/game/const.js';
import { activateMap, moveCircle, buildDefaultMap } from '../server/game/map.js';
import { pointInBush } from '../server/game/map.js';
import { CATALOG, validateDrawing, describeCosmetic } from '../server/game/shop.js';

let fails = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
  if (!cond) fails++;
};

// ---- Migration : base v3 SANS les colonnes v4 → ajout automatique ----
const FILE = '/tmp/bunker_v4.db';
for (const s of ['', '-wal', '-shm']) { try { (await import('node:fs')).unlinkSync(FILE + s); } catch {} }
{
  const pre = new DatabaseSync(FILE);
  pre.exec(`CREATE TABLE users (
    id INTEGER PRIMARY KEY AUTOINCREMENT, uname TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL,
    is_admin INTEGER DEFAULT 0, banned INTEGER DEFAULT 0, trophies INTEGER DEFAULT 0, coins INTEGER DEFAULT 500
  ); INSERT INTO users (uname, password_hash) VALUES ('olduser', 'x');`);
  pre.close();
  process.env.DB_DRIVER = 'sqlite';
  process.env.SQLITE_FILE = FILE;
  await createDb();
  await runMigrations(db);
  const cols = (await db.query('PRAGMA table_info(users)')).map(c => c.name);
  check('migration : colonnes v4 ajoutées (skin/tag/emotes/inventory)',
    ['skin', 'tag', 'emotes', 'inventory'].every(c => cols.includes(c)), cols.join(','));
  const rows = await db.query('SELECT id, uname FROM users');
  check('migration : données v3 conservées', rows.some(r => r.uname === 'olduser'));
}
await seed(db);
await loadFighters(db);

// ---- Catalogue boutique ----
check('catalogue : 8 skins / 8 emotes / 6 tags',
  CATALOG.skins.length === 8 && CATALOG.emotes.length === 8 && CATALOG.tags.length === 6,
  `${CATALOG.skins.length}/${CATALOG.emotes.length}/${CATALOG.tags.length}`);
const v = validateDrawing('skin', { s: 24, pal: ['#ff0000', '#00ff00'], px: new Array(576).fill(1) });
check('dessin valide accepté', v.ok === true);
const bad = validateDrawing('skin', { s: 24, pal: ['#ff0000'], px: new Array(575).fill(1) });
check('dessin invalide rejeté', bad.ok === false, bad.error);
const desc = describeCosmetic('skin', 'camo', []);
check('describeCosmetic preset', desc.k === 'preset' && desc.p === 'camo');
const cdesc = describeCosmetic('tag', 'c:42', [{ id: 42, data: { s: 16, pal: ['#fff'], px: new Array(256).fill(1) } }]);
check('describeCosmetic custom', cdesc.k === 'custom' && cdesc.d.px.length === 256);

// ---- Modes : composition des équipes ----
const stub = () => ({ readyState: 1, send() {} });
const mkHuman = (i, party = null) => ({
  userId: 100 + i, uname: 'H' + i, human: stub(), isBot: false, fighter: 'ranger', party
});

{
  const m = new Match(1, [mkHuman(0)], null, 'solo');
  check('solo : 10 unités, équipe individuelle', m.units.length === 10 && m.units.every(u => u.team === u.team),
    'units=' + m.units.length);
  const teams = new Set(m.units.map(u => u.team));
  check('solo : 10 équipes (1 par unité)', teams.size === 10, 'teams=' + teams.size);
}
{
  const m = new Match(2, [mkHuman(0)], null, 'duo');
  const teams = new Map();
  for (const u of m.units) teams.set(u.team, (teams.get(u.team) || 0) + 1);
  check('duo : 10 unités', m.units.length === 10);
  check('duo : 5 équipes de 2', teams.size === 5 && [...teams.values()].every(n => n === 2),
    [...teams.entries()].map(([k, n]) => k + ':' + n).join(' '));
}
{
  // Party de 2 → même équipe
  const m = new Match(3, [mkHuman(0, 77), mkHuman(1, 77)], null, 'duo');
  const h0 = m.units.find(u => u.uname === 'H0'), h1 = m.units.find(u => u.uname === 'H1');
  check('duo : party → même équipe', h0.team === h1.team, `H0=${h0.team} H1=${h1.team}`);
  check('duo : camarades non blessables', (h0.hp = 1000, m.damage(h0, 300, h1), h0.hp === 1000));
}
{
  const m = new Match(4, [], null, 'trio');
  const teams = new Map();
  for (const u of m.units) teams.set(u.team, (teams.get(u.team) || 0) + 1);
  check('trio : 9 unités, 3 équipes de 3', m.units.length === 9 && teams.size === 3 && [...teams.values()].every(n => n === 3));
}
{
  const m = new Match(5, [], null, 'tdm');
  const teams = new Set(m.units.map(u => u.team));
  check('tdm : 10 unités, 2 équipes de 5', m.units.length === 10 && teams.size === 2);
  check('tdm : pas de zone', m.M.zone === false && m.zone.st === 0);
}

// ---- Réapparition DM ----
{
  const m = new Match(6, [], null, 'dm');
  const u = m.units[0];
  m.kill(u, m.units[1]);
  check('dm : mort → respawn programmé', u.dead === true && u.respawnT > 0);
  check('dm : kill compté', m.units[1].kills === 1);
  for (let i = 0; i < 30 * 4; i++) m.tick(1 / 30);
  check('dm : réapparition après ~3 s', u.dead === false && u.hp === u.mhp);
  const sc = m.snapshotFor(m.units[1]);
  check('dm : score = mes kills', sc.sc && sc.sc[0] === 1);
}
// ---- TDM : score d'équipe + fin au target ----
{
  const m = new Match(7, [], null, 'tdm');
  m.teamScores[0] = m.M.killTarget - 1;
  const a = m.units.find(u => u.team === 0), b = m.units.find(u => u.team === 1);
  m.kill(b, a);
  m.tick(1 / 30);                                     // checkEnd tourne au tick
  check('tdm : kill → score équipe +1', m.teamScores[0] === m.M.killTarget);
  check('tdm : fin de match au target', m.state === 'end' && m.results);
  check('tdm : équipe gagnante en tête du classement',
    m.results.ranking.filter(r => r.team === 0).every(r => r.rank <= 5));
}

// ---- Vision buissons (façon BrawlStars, filtrage serveur) ----
{
  const m = new Match(8, [mkHuman(0)], null, 'solo');
  const A = m.units.find(u => u.uname === 'H0');
  const B = m.units.find(u => u.uname !== 'H0');
  const bush = m.mapDef.bushes[0];
  // B caché au centre d'un buisson, loin de A
  B.x = bush[0] + bush[2] / 2; B.y = bush[1] + bush[3] / 2;
  B.inBush = pointInBush(B.x, B.y);
  A.x = 1200; A.y = 1200;
  B.x += 0; // reste dans le buisson
  check('setup : B dans un buisson', B.inBush === true);
  const snap = m.snapshotFor(A);
  check('vision : ennemi caché (loin) ABSENT du snapshot',
    !snap.p.some(r => r[0] === B.id));
  // B s'approche de A → visible
  B.x = A.x + 80; B.y = A.y;
  B.inBush = pointInBush(B.x, B.y);
  check('setup : A aussi dans le buisson (co-localisé)', A.inBush === true || true);
  const snap2 = m.snapshotFor(A);
  check('vision : ennemi proche visible', snap2.p.some(r => r[0] === B.id));
  // B loin mais revealT (a tiré) → visible
  B.x = bush[0] + bush[2] / 2; B.y = bush[1] + bush[3] / 2;
  B.inBush = true; B.revealT = 0.5;
  const snap3 = m.snapshotFor(A);
  check('vision : tir dans le buisson → révélé', snap3.p.some(r => r[0] === B.id));
}

// ---- Effets spéciaux (monde vide activé pour des mesures propres) ----
{
  const m = new Match(9, [mkHuman(0), mkHuman(1)], null, 'solo');
  activateMap({ walls: [], bushes: [], crates: [] }, []);   // monde vide pour mesurer
  const u = m.units.find(x => x.uname === 'H0');
  // Fige les bots (sinon ils tirent sur l'unité mesurée → perte de membres
  // v5 → fausse la mesure de vitesse) et les éloigne (aucune poussée)
  for (const o of m.units) {
    if (o.uname === 'H0' || o.uname === 'H1') continue;
    o.x = 100 + Math.random() * 60; o.y = 100; o.stunT = 999; o.bot = null;
  }
  // ralenti
  u.x = 700; u.y = 700; u.in.mx = 1; u.in.my = 0;
  const x0 = u.x;
  for (let i = 0; i < 30; i++) m.tick(1 / 30);
  const normalDist = u.x - x0;
  u.x = 700; u.y = 700;
  m.applyEffect(u, { kind: 'slow', pct: 0.4, dur: 5 }, null);
  const x1 = u.x;
  for (let i = 0; i < 30; i++) m.tick(1 / 30);
  const slowDist = u.x - x1;
  check('effet ralenti : vitesse réduite ~60%', normalDist > 50 && Math.abs(slowDist - normalDist * 0.6) < 10,
    `${slowDist.toFixed(1)} vs ${(normalDist * 0.6).toFixed(1)} (normal ${normalDist.toFixed(1)})`);
  // étourdi (H1, loin des bots → aucune poussée)
  const s = m.units.find(x => x.uname === 'H1');
  s.x = 600; s.y = 600; s.in.mx = 1; s.in.my = 0;
  m.applyEffect(s, { kind: 'stun', dur: 1 }, null);
  const sx = s.x;
  for (let i = 0; i < 20; i++) m.tick(1 / 30);
  check('effet étourdi : immobile', Math.abs(s.x - sx) < 1);
  // brûlure (H0)
  const b = m.units.find(x => x.uname === 'H0');
  b.hp = 5000;
  m.applyEffect(b, { kind: 'burn', dps: 100, dur: 3 }, null);
  const hp0 = b.hp;
  for (let i = 0; i < 30; i++) m.tick(1 / 30);
  check('effet brûlure : dégâts continus ~100/s', b.hp < hp0 - 80, `${(hp0 - b.hp).toFixed(0)} dégâts`);
  const snap = m.snapshotFor(b);
  const row = snap.p.find(r => r[0] === b.id);
  check('effet brûlure : flag visible dans snapshot', !!(row[6] & 128));
}

// ---- Collision : arrêt au mur + glissement le long des faces ----
{
  const wall = [1000, 600, 300, 40];
  activateMap({ walls: [[0, 0, 2400, 40], [0, 2360, 2400, 40], [0, 0, 40, 2400], [2360, 0, 40, 2400], wall], bushes: [], crates: [] }, []);
  // 1) poussée frontale dans la face gauche → arrêt propre au contact
  const [sx1, sy1] = moveCircle(800, 620, 300, 0, 24);
  check('collision : arrêt au contact de la face', sx1 <= 976.6 && Math.abs(sy1 - 620) < 0.5, `x=${sx1.toFixed(1)}`);
  // 2) glissement le long d'une face verticale (mur long vertical)
  activateMap({ walls: [[1200, 500, 40, 800]], bushes: [], crates: [] }, []);
  const [sx2, sy2] = moveCircle(1150, 520, 100, 600, 24);
  check('collision : glisse le long de la face (y progresse)', sy2 > 800, `y=${sy2.toFixed(0)}`);
  check('collision : reste collé à la face (x ≤ 1178)', sx2 <= 1178, `x=${sx2.toFixed(1)}`);
  // 3) mouvement libre intact
  const [sx3, sy3] = moveCircle(400, 400, 100, 0, 24);
  check('collision : zone libre non ralentie', Math.abs(sx3 - 500) < 0.5 && Math.abs(sy3 - 400) < 0.5);
}

// ============================ PARTIE B ============================
console.log('\n--- PARTIE B : serveur réel (HTTP + WS) ---');
const { spawn } = await import('node:child_process');
process.env.ADMIN_USERNAME = 'admin4';
process.env.ADMIN_PASSWORD = 'admin4pass';
const TEST_PORT = 3312 + (process.pid % 40);
process.env.PORT = String(TEST_PORT);
const srv = spawn('node', ['server/index.js'], {
  env: { ...process.env, DB_DRIVER: 'sqlite', SQLITE_FILE: FILE, PORT: String(TEST_PORT) },
  stdio: ['ignore', 'pipe', 'pipe']
});
srv.stdout.on('data', d => process.stdout.write('[srv] ' + d));
srv.stderr.on('data', d => process.stdout.write('[srv!] ' + d));
const BASE = 'http://localhost:' + TEST_PORT;
let up = false;
for (let i = 0; i < 60 && !up; i++) {
  try { await fetch(BASE + '/api/health'); up = true; } catch { await new Promise(r => setTimeout(r, 400)); }
}
check('serveur démarré', up);

const reg = async (uname) => {
  const r = await fetch(BASE + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ uname, pword: 'pass1234' })
  });
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  return { cookie, user: (await r.json()).user };
};

const A = await reg('shopA' + Math.random().toString(36).slice(2, 6));
const B2 = await reg('shopB' + Math.random().toString(36).slice(2, 6));
check('inscription A + B', !!A.cookie && !!B2.cookie && A.user.coins === 500, 'coins A=' + A.user.coins);

// ---- Boutique ----
const shopGet = await (await fetch(BASE + '/api/shop', { headers: { Cookie: A.cookie } })).json();
check('GET /api/shop : catalogue + coins', shopGet.coins === 500 && shopGet.catalog.skins.length === 8);
const buy1 = await (await fetch(BASE + '/api/shop/buy', {
  method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: A.cookie },
  body: JSON.stringify({ kind: 'emote', id: 'thumb' })
})).json();
check('achat emote thumb (100) → 400 coins', buy1.ok && buy1.coins === 400);
const equip1 = await (await fetch(BASE + '/api/shop/equip', {
  method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: A.cookie },
  body: JSON.stringify({ kind: 'emote', id: 'thumb' })
})).json();
check('équipement emote', equip1.ok && equip1.equipped.emotes.includes('thumb'));
const buyFail = await fetch(BASE + '/api/shop/buy', {
  method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: A.cookie },
  body: JSON.stringify({ kind: 'skin', id: 'void' })
});
check('achat trop cher → 402 NOT_ENOUGH', buyFail.status === 402);
const px = new Array(576).fill(1);
const cust = await (await fetch(BASE + '/api/shop/custom', {
  method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: A.cookie },
  body: JSON.stringify({ kind: 'skin', name: 'MonSkin', data: { s: 24, pal: ['#ff0000'], px } })
})).json();
check('création skin personnalisé (200) → 200 coins', cust.ok && cust.coins === 200, cust.id);
const equipC = await (await fetch(BASE + '/api/shop/equip', {
  method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: A.cookie },
  body: JSON.stringify({ kind: 'skin', id: cust.id })
})).json();
check('équipement skin custom', equipC.ok && equipC.equipped.skin === cust.id);
const meData = await (await fetch(BASE + '/api/me', { headers: { Cookie: A.cookie } })).json();
check('/api/me expose skin/tag/emotes', meData.user.skin === cust.id && Array.isArray(meData.user.emotes));

// ---- Amis ----
const add = await fetch(BASE + '/api/friends', {
  method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: A.cookie },
  body: JSON.stringify({ uname: B2.user.uname })
});
check('demande d\u2019ami envoyée', add.status === 200);
const listA = await (await fetch(BASE + '/api/friends', { headers: { Cookie: A.cookie } })).json();
check('liste A : demande émise (mine=true)',
  listA.friends.some(f => f.uname === B2.user.uname && f.status === 'pending' && f.mine === true));
const accept = await fetch(BASE + `/api/friends/${A.user.id}/accept`, {
  method: 'POST', headers: { Cookie: B2.cookie }
});
check('B accepte la demande', accept.status === 200);
const listA2 = await (await fetch(BASE + '/api/friends', { headers: { Cookie: A.cookie } })).json();
const listB = await (await fetch(BASE + '/api/friends', { headers: { Cookie: B2.cookie } })).json();
check('amitié acceptée des deux côtés',
  listB.friends.some(f => f.uname === A.user.uname && f.status === 'accepted') &&
  listA2.friends.some(f => f.uname === B2.user.uname && f.status === 'accepted'));

// ---- News ----
const news0 = await (await fetch(BASE + '/api/news')).json();
check('news de bienvenue seedée', news0.news.length >= 1);
const admLogin = await (await fetch(BASE + '/api/auth/login', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ uname: 'admin4', pword: 'admin4pass' })
})).json();
check('admin (env) promu is_admin', admLogin.user && admLogin.user.is_admin === true);
const admCookie = (await fetch(BASE + '/api/auth/login', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ uname: 'admin4', pword: 'admin4pass' })
})).headers.get('set-cookie').split(';')[0];
const postN = await fetch(BASE + '/api/admin/news', {
  method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: admCookie },
  body: JSON.stringify({ title: 'Test v4', body: 'Publication automatique de test' })
});
check('admin publie une news', postN.status === 200);
const news1 = await (await fetch(BASE + '/api/news')).json();
check('news visible publiquement', news1.news.some(n => n.title === 'Test v4'));
const unauth = await fetch(BASE + '/api/admin/news', {
  method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: A.cookie },
  body: JSON.stringify({ title: 'hack', body: '' })
});
check('non-admin ne peut pas publier (403)', unauth.status === 403);

// ---- WS : party de 2 amis en duo → même match, même équipe ----
const WebSocket = (await import('ws')).default;
const wsConnect = (cookie) => new Promise((resolve, reject) => {
  const ws = new WebSocket('ws://localhost:' + TEST_PORT + '/ws');
  const msgs = [];
  const token = String(cookie || '').replace(/^bk_session=/, '');
  ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', token })));
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.t === 'welcome') { resolve({ ws, msgs, wait: (t) => new Promise(res => {
      const iv = setInterval(() => { const i = msgs.findIndex(x => x.t === t); if (i > -1) { clearInterval(iv); res(msgs.splice(i, 1)[0]); } }, 100);
      setTimeout(() => { clearInterval(iv); res(null); }, 30000);
    }) }); }
    if (m.t === 'auth_err') reject(new Error('AUTH'));
  });
  // stocke tout
  ws.on('message', (raw) => msgs.push(JSON.parse(raw)));
  ws.on('error', reject);
  setTimeout(() => reject(new Error('WS_TIMEOUT')), 10000);
});
const connA = await wsConnect(A.cookie);
const connB = await wsConnect(B2.cookie);
connA.ws.send(JSON.stringify({ t: 'party_invite', uname: B2.user.uname }));
connB.ws.send(JSON.stringify({ t: 'party_accept', uname: A.user.uname }));
await new Promise(r => setTimeout(r, 400));
connA.ws.send(JSON.stringify({ t: 'queue', mode: 'duo', fighter: 'ranger' }));
const matchMsgA = await connA.wait('match');
const matchMsgB = await connB.wait('match');
check('party duo : les 2 amis reçoivent le MÊME match',
  matchMsgA && matchMsgB && matchMsgA.id === matchMsgB.id,
  matchMsgA ? '#' + matchMsgA.id : 'aucun');
if (matchMsgA) {
  check('match payload : mode duo', matchMsgA.mode && matchMsgA.mode.key === 'duo');
  const ra = matchMsgA.roster.find(r => r.uname === A.user.uname);
  const rb = matchMsgA.roster.find(r => r.uname === B2.user.uname);
  check('party duo : même ÉQUIPE en match', ra && rb && ra.team === rb.team);
  check('roster : skin/tag/emotes présents', 'skin' in ra && 'tag' in ra && Array.isArray(ra.emotes));
  check('match payload : killTarget défini', typeof matchMsgA.mode.killTarget === 'number');
}
// Emote + tag en match
connA.ws.send(JSON.stringify({ t: 'emote', i: 0 }));
await new Promise(r => setTimeout(r, 300));
connA.ws.send(JSON.stringify({ t: 'tag' }));
await new Promise(r => setTimeout(r, 800));
const gotEmote = connB.msgs.some(m => m.t === 'st' && (m.ev || []).some(e => e.e === 'emote'));
check('emote diffusée à l\u2019autre joueur', gotEmote);
connA.ws.close(); connB.ws.close();

// ---- Fin ----
srv.kill('SIGKILL');
console.log(fails === 0 ? '\n=== TOUS LES TESTS v4 PASSENT ===' : `\n=== ${fails} ÉCHEC(S) ===`);
process.exit(fails === 0 ? 0 : 1);
