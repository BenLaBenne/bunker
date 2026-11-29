// scripts/test_e2e.js — Parcours complet : HTML → santé → inscription → session →
// WebSocket → file d'attente → match réel (9 bots) → éliminations → fin → stats BDD.
// Usage : node scripts/test_e2e.js [http://localhost:3210]
import WebSocket from 'ws';

const BASE = process.argv[2] || 'http://localhost:3210';
const results = [];
const ok = (name, cond, extra = '') => {
  results.push({ name, pass: !!cond, extra });
  console.log(`${cond ? '  ✔' : '  ✘'} ${name}${extra ? ' — ' + extra : ''}`);
  return cond;
};

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const UNAME = 'e2e_' + Math.random().toString(36).slice(2, 8);
let cookie = '';

async function main() {
  console.log(`\n=== BUNKER e2e — ${BASE} (joueur ${UNAME}) ===\n`);

  // 1. Page
  const html = await fetch(BASE + '/');
  ok('GET / → 200', html.status === 200);
  const htmlTxt = await html.text();
  ok('index.html contient le bouton JOUER', htmlTxt.includes('btn-play'));
  ok('index.html charge /src/main.js', htmlTxt.includes('/src/main.js'));

  // 2. Santé
  const health = await fetch(BASE + '/api/health');
  ok('GET /api/health', health.status === 200 && (await health.json()).ok === true);

  // 3. Inscription (uname & pword)
  const reg = await fetch(BASE + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ uname: UNAME, pword: 'test1234' })
  });
  const regData = await reg.json();
  ok('POST /api/auth/register', reg.status === 200 && regData.user && regData.user.uname === UNAME,
    reg.status === 409 ? 'existe déjà — ok pour re-run' : '');
  const setCookie = reg.headers.get('set-cookie') || '';
  cookie = setCookie.split(';')[0];
  ok('cookie de session posé', cookie.includes('bk_session'));

  // 4. Profil
  const me = await fetch(BASE + '/api/me', { headers: { Cookie: cookie } });
  const meData = await me.json();
  ok('GET /api/me', me.status === 200 && meData.user && meData.user.uname === UNAME);

  // 4b. Route des Trophées : fighters, déblocages, sélection
  const fRes = await fetch(BASE + '/api/fighters', { headers: { Cookie: cookie } });
  const fData = await fRes.json();
  ok('GET /api/fighters (roster de 6)', fRes.status === 200 && fData.fighters.length === 6,
    `${fData.fighters.map(f => f.name).join(', ')}`);
  ok('à 0 trophée : RANGER seul débloqué', fData.unlocked.length === 1 && fData.unlocked[0] === 'ranger');
  ok('fighter sélectionné par défaut', fData.selected === 'ranger');
  const stats = fData.fighters.map(f => `${f.id}:${f.hp}/${f.speed}/${f.attack.dmg}`);
  ok('chaque fighter a des stats DIFFÉRENTES', new Set(stats).size === 6);
  const selLocked = await fetch(BASE + '/api/fighter', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ fighter: 'viper' })
  });
  ok('sélection d\'un fighter verrouillé refusée (403)', selLocked.status === 403);
  const selOk = await fetch(BASE + '/api/fighter', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ fighter: 'ranger' })
  });
  ok('sélection du RANGER acceptée', selOk.status === 200 && (await selOk.json()).ok === true);

  // 4c. ADMIN (le premier inscrit sur une base neuve est admin : is_admin = 1)
  const H = { 'Content-Type': 'application/json', Cookie: cookie };
  const admUsers = await fetch(BASE + '/api/admin/users', { headers: { Cookie: cookie } });
  ok('admin: GET /api/admin/users', admUsers.status === 200);
  const usersData = await admUsers.json();
  const meAdmin = (usersData.users || []).find(u => u.uname === UNAME);
  ok('admin: 1er inscrit = admin', !!meAdmin && meAdmin.is_admin === true);
  const setTr = await fetch(`${BASE}/api/admin/users/${meAdmin.id}/trophies`,
    { method: 'POST', headers: H, body: JSON.stringify({ trophies: 200 }) });
  ok('admin: trophées forcés à 200', setTr.status === 200);
  const f200 = await (await fetch(BASE + '/api/fighters', { headers: { Cookie: cookie } })).json();
  ok('admin: 4 fighters débloqués à 200 trophées', f200.unlocked.length === 4, f200.unlocked.join(','));

  // CRUD fighter : créer → visible → modifier → supprimer
  const NEO = {
    id: 'neo', name: 'NEO', role: 'Test', trophies: 0, color: '#ff6ea0',
    hp: 3000, speed: 240, ammo: 2, reload: 1.1, scale: 1, desc: 'Fighter de test e2e',
    attack: { kind: 'shotgun', name: 'Fusil test', dmg: 260, pellets: 6, spread: 0.22,
      speed: 820, range: 470, cd: 0.5, r: 12 },
    super: { kind: 'charge', name: 'DASH TEST', dmg: 800, dist: 400, speed: 1000,
      charge: 5000, desc: 'Dash de test' }
  };
  const createF = await fetch(BASE + '/api/admin/fighters',
    { method: 'POST', headers: H, body: JSON.stringify({ fighter: NEO }) });
  ok('admin: création fighter NEO', createF.status === 200);
  const fNeo = await (await fetch(BASE + '/api/fighters', { headers: { Cookie: cookie } })).json();
  const neoRow = fNeo.fighters.find(f => f.id === 'neo');
  ok('fighter NEO visible + débloqué (0 trophée requis)', !!neoRow && fNeo.unlocked.includes('neo'),
    neoRow ? `${neoRow.hp} PV` : '');
  ok('fighter NEO : stats uniques bien reçues', !!neoRow && neoRow.hp === 3000 && neoRow.speed === 240);
  const selNeo = await fetch(BASE + '/api/fighter',
    { method: 'POST', headers: H, body: JSON.stringify({ fighter: 'neo' }) });
  ok('sélection du NEO acceptée', selNeo.status === 200);
  NEO.attack.dmg = 300;
  const updF = await fetch(BASE + '/api/admin/fighters',
    { method: 'POST', headers: H, body: JSON.stringify({ fighter: NEO }) });
  ok('admin: modification fighter NEO', updF.status === 200);
  const fNeo2 = await (await fetch(BASE + '/api/fighters', { headers: { Cookie: cookie } })).json();
  ok('modification appliquée (dmg 300)', fNeo2.fighters.find(f => f.id === 'neo')?.attack?.dmg === 300);
  const delF = await fetch(BASE + '/api/admin/fighters/neo/delete', { method: 'POST', headers: H });
  ok('admin: suppression fighter NEO', delF.status === 200);
  const fDel = await (await fetch(BASE + '/api/fighters', { headers: { Cookie: cookie } })).json();
  ok('roster revenu à 6 fighters', fDel.fighters.length === 6, `${fDel.fighters.length}`);
  ok('fighter du joueur réinitialisé après suppression', fDel.selected === 'ranger', fDel.selected);
  // L'ID « BAD ID! » est slugifié en « bad_id » (comportement voulu) → accepté puis supprimé
  const slugF = await fetch(BASE + '/api/admin/fighters',
    { method: 'POST', headers: H, body: JSON.stringify({ fighter: { ...NEO, id: 'BAD ID!' } }) });
  ok('fighter « BAD ID! » slugifié en bad_id (200)', slugF.status === 200);
  const badDel = await fetch(BASE + '/api/admin/fighters/bad_id/delete', { method: 'POST', headers: H });
  ok('slug bad_id supprimé', badDel.status === 200);
  const badF = await fetch(BASE + '/api/admin/fighters',
    { method: 'POST', headers: H, body: JSON.stringify({ fighter: { ...NEO, id: '!' } }) });
  ok('fighter avec id réellement invalide refusé (400)', badF.status === 400);

  // CRUD cartes : liste seedée → créer brouillon → publier → supprimer
  const maps0 = await (await fetch(BASE + '/api/admin/maps', { headers: { Cookie: cookie } })).json();
  ok('admin: carte « Bunker » seedée', maps0.maps.length >= 1, `${maps0.maps.length} carte(s)`);
  const saveMap = await fetch(BASE + '/api/admin/maps', {
    method: 'POST', headers: H,
    body: JSON.stringify({ map: {
      name: 'Test Arena',
      data: { walls: [[600, 600, 300, 30], [600, 900, 30, 300]], bushes: [[1500, 1500, 200, 140]],
        crates: [{ x: 400, y: 400 }, { x: 2000, y: 2000 }] }
    } })
  });
  ok('admin: création carte Test Arena', saveMap.status === 200);
  const maps1 = await (await fetch(BASE + '/api/admin/maps', { headers: { Cookie: cookie } })).json();
  const tm = maps1.maps.find(m => m.name === 'Test Arena');
  ok('carte créée en brouillon (non publiée)', !!tm && tm.published === false);
  if (tm) {
    await fetch(`${BASE}/api/admin/maps/${tm.id}/publish`,
      { method: 'POST', headers: H, body: JSON.stringify({ published: true }) });
    const maps2 = await (await fetch(BASE + '/api/admin/maps', { headers: { Cookie: cookie } })).json();
    ok('carte publiée', maps2.maps.find(m => m.id === tm.id)?.published === true);
    const delMap = await fetch(`${BASE}/api/admin/maps/${tm.id}/delete`, { method: 'POST', headers: H });
    ok('carte supprimée', delMap.status === 200);
  }

  // Un joueur NON admin n'a aucun accès
  const reg2 = await fetch(BASE + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ uname: UNAME + 'b', pword: 'test1234' })
  });
  const c2 = (reg2.headers.get('set-cookie') || '').split(';')[0];
  const forbidden = await fetch(BASE + '/api/admin/users', { headers: { Cookie: c2 } });
  ok('non-admin → 403 ADMIN_REQUIRED', forbidden.status === 403);

  // 5. WebSocket
  const wsUrl = BASE.replace(/^http/, 'ws') + '/ws';
  const ws = new WebSocket(wsUrl, { headers: { Cookie: cookie } });
  let matchMsg = null, endMsg = null;
  const lobbyMsgs = [];
  const snapshots = [];
  const events = [];
  await new Promise((resolve, reject) => {
    const to = setTimeout(() => reject(new Error('WS open timeout')), 10000);
    ws.on('open', () => { clearTimeout(to); resolve(); });
    ws.on('error', reject);
  });
  ws.send(JSON.stringify({ t: 'hello' }));
  const welcome = await new Promise((resolve, reject) => {
    const to = setTimeout(() => reject(new Error('welcome timeout')), 8000);
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      if (m.t === 'welcome') { clearTimeout(to); resolve(m); }
      if (m.t === 'auth_err') { clearTimeout(to); reject(new Error('auth_err')); }
    });
  });
  ok('WS welcome (auth par cookie)', welcome.uname === UNAME);
  ok('welcome contient le fighter choisi', welcome.fighter === 'ranger');

  // Choix de fighter par WS : verrouillé refusé, valide accepté
  const waitMsg = (pred, timeout = 5000) => new Promise((resolve, reject) => {
    const to = setTimeout(() => reject(new Error('waitMsg timeout')), timeout);
    const h = (raw) => {
      const m = JSON.parse(raw);
      if (pred(m)) { clearTimeout(to); ws.off('message', h); resolve(m); }
    };
    ws.on('message', h);
  });
  ws.send(JSON.stringify({ t: 'fighter', id: 'viper' }));
  const fErr = await waitMsg(m => m.t === 'fighter_err' || m.t === 'fighter_ok');
  ok('WS fighter verrouillé → fighter_err', fErr.t === 'fighter_err');
  ws.send(JSON.stringify({ t: 'fighter', id: 'ranger' }));
  const fOk = await waitMsg(m => m.t === 'fighter_ok');
  ok('WS fighter valide → fighter_ok', fOk.fighter === 'ranger');

  // 6. File d'attente → lobby → match
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.t === 'lobby') lobbyMsgs.push(m);
    else if (m.t === 'match') matchMsg = m;
    else if (m.t === 'st') { snapshots.push(m); events.push(...m.ev); }
    else if (m.t === 'end') endMsg = m;
  });
  ws.send(JSON.stringify({ t: 'queue' }));
  const t0 = Date.now();
  while (!matchMsg && Date.now() - t0 < 25000) await sleep(200);
  ok('lobby (compte à rebours)', lobbyMsgs.length >= 1, `${lobbyMsgs.length} messages`);
  ok('match démarré (bots complètent)', !!matchMsg, `${((Date.now() - t0) / 1000).toFixed(1)}s`);
  if (!matchMsg) throw new Error('pas de match');
  ok('roster de 10 combattants', matchMsg.roster.length === 10,
    `${matchMsg.roster.filter(r => r.bot).length} bots + ${matchMsg.roster.filter(r => !r.bot).length} humain(s)`);
  ok('carte Bunker (murs + buissons + caisses)', matchMsg.map.walls.length > 30 &&
    matchMsg.map.bushes.length >= 12 && matchMsg.map.crates.length >= 10,
    `${matchMsg.map.walls.length} murs, ${matchMsg.map.bushes.length} buissons, ${matchMsg.map.crates.length} caisses`);
  ok('payload : stats des 6 fighters', Array.isArray(matchMsg.fighters) && matchMsg.fighters.length === 6);
  ok('roster : chaque unité a un fighter', matchMsg.roster.every(r => typeof r.fighter === 'string' && r.fighter));
  ok('bots avec fighters variés', new Set(matchMsg.roster.map(r => r.fighter)).size >= 2,
    [...new Set(matchMsg.roster.map(r => r.fighter))].join(', '));
  ok('mon fighter est respecté', matchMsg.you.fighter === 'ranger');
  ok('mes couleurs + spawn reçus', typeof matchMsg.you.id === 'number' && typeof matchMsg.you.spawn === 'number');

  // 7. Jouer : se diriger vers le centre et tirer
  const meId = matchMsg.you.id;
  const myUnit = matchMsg.roster.find(r => r.id === meId);
  console.log(`  → je joue : ${myUnit.uname}, id=${meId}`);
  let inputTick = 0;
  const inputTimer = setInterval(() => {
    inputTick++;
    const dir = Math.atan2(1200 - 600 * Math.sin(inputTick / 30), 1200 - 600 * Math.cos(inputTick / 30));
    ws.send(JSON.stringify({
      t: 'in', mx: Math.cos(dir), my: Math.sin(dir),
      ax: Math.cos(inputTick / 25), ay: Math.sin(inputTick / 25), s: inputTick % 5 < 3 ? 1 : 0
    }));
  }, 50);

  // 8. Attendre la fin de partie (max 180 s)
  const t1 = Date.now();
  let zoneShrunkSeen = false;
  while (!endMsg && Date.now() - t1 < 180000) {
    await sleep(500);
    if (!zoneShrunkSeen) {
      const z = snapshots[snapshots.length - 1]?.z;
      if (z && z[3] === 1) zoneShrunkSeen = true;
    }
  }
  clearInterval(inputTimer);
  ok('snapshots reçus en continu', snapshots.length > 200, `${snapshots.length} snapshots`);
  ok('balles simulées (shots vus)', events.some(e => e.e === 'shot'));
  ok('dégâts infligés (hits vus)', events.some(e => e.e === 'hit'));
  ok('zone de radium fermée ou partie éclair', zoneShrunkSeen || ((Date.now() - t1) / 1000) < 45,
    zoneShrunkSeen ? 'fermeture observée' : 'fin avant ouverture de la zone (kills)');
  ok('éliminations (kills vus)', events.some(e => e.e === 'kill'),
    `${events.filter(e => e.e === 'kill').length} kills`);
  ok('caisses détruites / cubes', events.some(e => e.e === 'crate') || events.some(e => e.e === 'cube'));
  ok('match terminé (message end)', !!endMsg, `${((Date.now() - t1) / 1000).toFixed(0)}s de jeu`);
  if (endMsg) {
    ok('classement complet', endMsg.results.length === 10);
    ok('mes gains reçus', !!endMsg.you.gains, endMsg.you.gains ?
      `+${endMsg.you.gains.trophies} trophées +${endMsg.you.gains.coins} pièces +${endMsg.you.gains.xp} xp` : '');
  }

  // 9. Stats persistées
  await sleep(800);
  const me2 = await fetch(BASE + '/api/me', { headers: { Cookie: cookie } });
  const me2Data = await me2.json();
  ok('stats mises à jour en BDD', me2Data.user.matches >= 1,
    `matchs=${me2Data.user.matches} kills=${me2Data.user.kills} trophées=${me2Data.user.trophies}`);
  ok('trophées >= 0 (plancher respecté)', me2Data.user.trophies >= 0,
    `trophées=${me2Data.user.trophies}`);

  ws.send(JSON.stringify({ t: 'leave' }));
  await sleep(300);
  ws.close();

  // Résumé
  const fails = results.filter(r => !r.pass);
  console.log(`\n=== ${results.length - fails.length}/${results.length} OK ===`);
  if (fails.length) { console.log('ÉCHECS :', fails.map(f => f.name).join(' | ')); process.exit(1); }
  console.log('E2E TOUT VERT');
  process.exit(0);
}

main().catch(err => {
  console.error('\nE2E ERREUR FATALE :', err.message);
  process.exit(1);
});
