// scripts/test_e2e.js — Parcours complet OXIDE v2 : HTML → santé → inscription →
// session → capacités (route des Trophées) → admin (capacités + cartes +
// TEXTURES) → amis (sans doublons) → WebSocket → file d'attente 1v1 → match
// réel (1 bot adverse) → éliminations → fin → stats BDD.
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
  console.log(`\n=== OXIDE v2 e2e — ${BASE} (joueur ${UNAME}) ===\n`);

  // 1. Page
  const html = await fetch(BASE + '/');
  ok('GET / → 200', html.status === 200);
  const htmlTxt = await html.text();
  ok('index.html contient le bouton JOUER', htmlTxt.includes('btn-play'));
  ok('index.html charge /src/main.js', htmlTxt.includes('/src/main.js'));
  ok('index.html = direction OXIDE (logo)', htmlTxt.includes('OXIDE'));

  // 2. Santé + meta
  const health = await fetch(BASE + '/api/health');
  ok('GET /api/health', health.status === 200 && (await health.json()).ok === true);
  const meta = await (await fetch(BASE + '/api/meta')).json();
  ok('meta : OXIDE v2 (8 modes)', meta.name === 'OXIDE' && Array.isArray(meta.modes) && meta.modes.length === 8,
    meta.modes ? meta.modes.join(',') : '');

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
  ok('user.cap = fusion par défaut', regData.user && regData.user.cap === 'fusion');

  // 4. Profil
  const me = await fetch(BASE + '/api/me', { headers: { Cookie: cookie } });
  const meData = await me.json();
  ok('GET /api/me', me.status === 200 && meData.user && meData.user.uname === UNAME);

  // 4b. Route des Trophées : capacités, déblocages, sélection
  const H = { 'Content-Type': 'application/json', Cookie: cookie };
  const cRes = await fetch(BASE + '/api/capacities', { headers: { Cookie: cookie } });
  const cData = await cRes.json();
  ok('GET /api/capacities (roster de 6)', cRes.status === 200 && cData.capacities.length === 6,
    `${cData.capacities.map(c => c.name).join(', ')}`);
  ok('à 0 trophée : FUSION seule débloquée', cData.unlocked.length === 1 && cData.unlocked[0] === 'fusion');
  ok('capacité sélectionnée par défaut', cData.selected === 'fusion');
  const stats = cData.capacities.map(c => `${c.id}:${c.hp}/${c.speed}/${c.attack.dmg}`);
  ok('chaque capacité a des stats DIFFÉRENTES', new Set(stats).size === 6);
  ok('chaque capacité a une COULEUR', cData.capacities.every(c => Number.isFinite(c.color)));
  const selLocked = await fetch(BASE + '/api/capacity', {
    method: 'POST', headers: H,
    body: JSON.stringify({ capacity: 'venin' })
  });
  ok('sélection d\'une capacité verrouillée refusée (403)', selLocked.status === 403);
  const selOk = await fetch(BASE + '/api/capacity', {
    method: 'POST', headers: H,
    body: JSON.stringify({ capacity: 'fusion' })
  });
  ok('sélection de FUSION acceptée', selOk.status === 200 && (await selOk.json()).ok === true);
  // Alias compat ancien client
  const alias = await fetch(BASE + '/api/fighters', { headers: { Cookie: cookie } });
  ok('alias /api/fighters fonctionnel', alias.status === 200 && (await alias.json()).capacities.length === 6);

  // 4c. ADMIN (le premier inscrit sur une base neuve est admin : is_admin = 1)
  const admUsers = await fetch(BASE + '/api/admin/users', { headers: { Cookie: cookie } });
  ok('admin: GET /api/admin/users', admUsers.status === 200);
  const usersData = await admUsers.json();
  const meAdmin = (usersData.users || []).find(u => u.uname === UNAME);
  ok('admin: 1er inscrit = admin', !!meAdmin && meAdmin.is_admin === true);
  const setTr = await fetch(`${BASE}/api/admin/users/${meAdmin.id}/trophies`,
    { method: 'POST', headers: H, body: JSON.stringify({ trophies: 200 }) });
  ok('admin: trophées forcés à 200', setTr.status === 200);
  const c200 = await (await fetch(BASE + '/api/capacities', { headers: { Cookie: cookie } })).json();
  ok('admin: 4 capacités débloquées à 200 trophées', c200.unlocked.length === 4, c200.unlocked.join(','));

  // CRUD capacité : créer → visible → modifier → supprimer
  const NEO = {
    id: 'neo', name: 'NEO', role: 'Test', trophies: 0, color: '#ff7a1e',
    hp: 3000, speed: 240, ammo: 2, reload: 1.1, scale: 1, desc: 'Capacité de test e2e',
    attack: { kind: 'shotgun', name: 'Fusil test', dmg: 260, pellets: 6, spread: 0.22,
      speed: 820, range: 470, cd: 0.5, r: 12 },
    super: { kind: 'charge', name: 'DASH TEST', dmg: 800, dist: 400, speed: 1000,
      charge: 5000, desc: 'Dash de test' }
  };
  const createC = await fetch(BASE + '/api/admin/capacities',
    { method: 'POST', headers: H, body: JSON.stringify({ capacity: NEO }) });
  ok('admin: création capacité NEO', createC.status === 200);
  const cNeo = await (await fetch(BASE + '/api/capacities', { headers: { Cookie: cookie } })).json();
  const neoRow = cNeo.capacities.find(c => c.id === 'neo');
  ok('capacité NEO visible + débloquée (0 trophée requis)', !!neoRow && cNeo.unlocked.includes('neo'),
    neoRow ? `${neoRow.hp} PV` : '');
  ok('capacité NEO : stats uniques bien reçues', !!neoRow && neoRow.hp === 3000 && neoRow.speed === 240);
  const selNeo = await fetch(BASE + '/api/capacity',
    { method: 'POST', headers: H, body: JSON.stringify({ capacity: 'neo' }) });
  ok('sélection du NEO acceptée', selNeo.status === 200);
  NEO.attack.dmg = 300;
  const updC = await fetch(BASE + '/api/admin/capacities',
    { method: 'POST', headers: H, body: JSON.stringify({ capacity: NEO }) });
  ok('admin: modification capacité NEO', updC.status === 200);
  const cNeo2 = await (await fetch(BASE + '/api/capacities', { headers: { Cookie: cookie } })).json();
  ok('modification appliquée (dmg 300)', cNeo2.capacities.find(c => c.id === 'neo')?.attack?.dmg === 300);
  const delC = await fetch(BASE + '/api/admin/capacities/neo/delete', { method: 'POST', headers: H });
  ok('admin: suppression capacité NEO', delC.status === 200);
  const cDel = await (await fetch(BASE + '/api/capacities', { headers: { Cookie: cookie } })).json();
  ok('roster revenu à 6 capacités', cDel.capacities.length === 6, `${cDel.capacities.length}`);
  ok('capacité du joueur réinitialisée après suppression', cDel.selected === 'fusion', cDel.selected);
  const badC = await fetch(BASE + '/api/admin/capacities',
    { method: 'POST', headers: H, body: JSON.stringify({ capacity: { ...NEO, id: '!' } }) });
  ok('capacité avec id réellement invalide refusée (400)', badC.status === 400);

  // 4d. TEXTURES admin : teinte + reset (lecture publique)
  const texSave = await fetch(BASE + '/api/admin/textures', {
    method: 'POST', headers: H,
    body: JSON.stringify({ key: 'crate', data: { tint: '#ff5252' } })
  });
  ok('admin: teinte crate appliquée', texSave.status === 200);
  const texPub = await (await fetch(BASE + '/api/textures')).json();
  ok('GET /api/textures (public) contient crate', texPub.textures && texPub.textures.crate?.tint === '#ff5252');
  const texBad = await fetch(BASE + '/api/admin/textures', {
    method: 'POST', headers: H,
    body: JSON.stringify({ key: 'inconnu', data: { tint: '#ffffff' } })
  });
  ok('texture inconnue refusée (400)', texBad.status === 400);
  const texReset = await fetch(BASE + '/api/admin/textures/crate/reset', { method: 'POST', headers: H });
  ok('reset crate OK', texReset.status === 200);
  const texPub2 = await (await fetch(BASE + '/api/textures')).json();
  ok('override crate supprimé', !texPub2.textures.crate);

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

  // 4e. AMIS : ajout → pas de doublons → acceptation → suppression
  const reg2 = await fetch(BASE + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ uname: UNAME + 'b', pword: 'test1234' })
  });
  const c2 = (reg2.headers.get('set-cookie') || '').split(';')[0];
  const addF = await fetch(BASE + '/api/friends', {
    method: 'POST', headers: H, body: JSON.stringify({ uname: UNAME + 'b' })
  });
  ok('ami ajouté (demande émise)', addF.status === 200 && (await addF.json()).status === 'pending');
  const fList1 = await (await fetch(BASE + '/api/friends', { headers: { Cookie: cookie } })).json();
  ok('liste amis : 1 seule ligne (pas de doublon)', fList1.friends.length === 1, `${fList1.friends.length}`);
  // Acceptation par l'ami : fid = l'ID de l'ÉMETTEUR (moi)
  const myId = fList1.friends[0] ? null : null;   // l'ami voit la demande reçue
  const fListB = await (await fetch(BASE + '/api/friends', { headers: { Cookie: c2 } })).json();
  const pendingFromMe = fListB.friends.find(f => f.status === 'pending' && !f.mine);
  ok('l\'ami voit la demande reçue', !!pendingFromMe);
  if (pendingFromMe) {
    const accF = await fetch(`${BASE}/api/friends/${pendingFromMe.id}/accept`,
      { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: c2 } });
    ok('demande acceptée par l\'ami', accF.status === 200);
  }
  const fList2 = await (await fetch(BASE + '/api/friends', { headers: { Cookie: cookie } })).json();
  ok('amitié symétrique (1 ligne, accepted)', fList2.friends.length === 1 && fList2.friends[0].status === 'accepted');
  // Déjà ami → 409
  const addF2 = await fetch(BASE + '/api/friends', {
    method: 'POST', headers: H, body: JSON.stringify({ uname: UNAME + 'b' })
  });
  ok('re-ajout déjà ami → 409 ALREADY_FRIENDS', addF2.status === 409);
  const rmTarget = fList2.friends[0];
  const rmF = await fetch(`${BASE}/api/friends/${rmTarget ? rmTarget.id : 0}/remove`, { method: 'POST', headers: H });
  ok('ami retiré', rmF.status === 200);
  const fList3 = await (await fetch(BASE + '/api/friends', { headers: { Cookie: cookie } })).json();
  ok('liste amis vide après retrait', fList3.friends.length === 0);

  // Un joueur NON admin n'a aucun accès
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
  ok('welcome contient la capacité choisie', welcome.cap === 'fusion');

  // Choix de capacité par WS : verrouillée refusée, valide acceptée
  const waitMsg = (pred, timeout = 5000) => new Promise((resolve, reject) => {
    const to = setTimeout(() => reject(new Error('waitMsg timeout')), timeout);
    const h = (raw) => {
      const m = JSON.parse(raw);
      if (pred(m)) { clearTimeout(to); ws.off('message', h); resolve(m); }
    };
    ws.on('message', h);
  });
  ws.send(JSON.stringify({ t: 'cap', id: 'venin' }));
  const cErr = await waitMsg(m => m.t === 'cap_err' || m.t === 'cap_ok');
  ok('WS capacité verrouillée → cap_err', cErr.t === 'cap_err');
  ws.send(JSON.stringify({ t: 'cap', id: 'fusion' }));
  const cOk = await waitMsg(m => m.t === 'cap_ok');
  ok('WS capacité valide → cap_ok', cOk.cap === 'fusion');

  // 6. File d'attente 1v1 → lobby → match
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.t === 'lobby') lobbyMsgs.push(m);
    else if (m.t === 'match') matchMsg = m;
    else if (m.t === 'st') { snapshots.push(m); events.push(...m.ev); }
    else if (m.t === 'end') endMsg = m;
  });
  ws.send(JSON.stringify({ t: 'queue', cap: 'fusion', mode: '1v1' }));
  const t0 = Date.now();
  while (!matchMsg && Date.now() - t0 < 25000) await sleep(200);
  ok('lobby (compte à rebours)', lobbyMsgs.length >= 1, `${lobbyMsgs.length} messages`);
  ok('match démarré (bot adverse)', !!matchMsg, `${((Date.now() - t0) / 1000).toFixed(1)}s`);
  if (!matchMsg) throw new Error('pas de match');
  ok('roster de 2 combattants (1v1)', matchMsg.roster.length === 2,
    `${matchMsg.roster.filter(r => r.bot).length} bot(s) + ${matchMsg.roster.filter(r => !r.bot).length} humain(s)`);
  ok('équipes opposées', matchMsg.roster[0].team !== matchMsg.roster[1].team);
  ok('carte Colisée (grande, murs + caisses)', matchMsg.map.walls.length > 4 && matchMsg.map.crates.length >= 4,
    `${matchMsg.map.walls.length} murs, ${matchMsg.map.crates.length} caisses`);
  ok('payload : stats des 6 capacités', Array.isArray(matchMsg.capacities) && matchMsg.capacities.length === 6);
  ok('roster : chaque unité a une capacité + couleur', matchMsg.roster.every(r =>
    typeof r.cap === 'string' && Number.isFinite(r.capColor)));
  ok('ma capacité est respectée', matchMsg.you.cap === 'fusion');
  ok('mes couleurs + spawn reçus', typeof matchMsg.you.id === 'number' && typeof matchMsg.you.spawn === 'number');
  ok('mode payload : downed actif (seconde vie)', matchMsg.mode.downed === true && matchMsg.mode.grenOnly === false);

  // 7. Jouer : chercher l'ennemi (position dans les snapshots) et tirer dessus
  const meId = matchMsg.you.id;
  const myUnit = matchMsg.roster.find(r => r.id === meId);
  console.log(`  → je joue : ${myUnit.uname}, id=${meId}`);
  const worldC = matchMsg.map.center || 1200;
  let lastPos = { x: worldC, y: worldC };
  let inputTick = 0;
  const inputTimer = setInterval(() => {
    inputTick++;
    const snap = snapshots[snapshots.length - 1];
    if (snap) {
      const row = snap.p.find(r => r[0] === meId);
      if (row) lastPos = { x: row[1], y: row[2] };
    }
    // ennemi visible dans le snapshot ? → foncer/strafe + viser + tirer
    let enemy = null;
    if (snap) enemy = snap.p.find(r => r[0] !== meId);
    let mx = 0, my = 0, ax = 1, ay = 0;
    if (enemy) {
      const dx = enemy[1] - lastPos.x, dy = enemy[2] - lastPos.y;
      const d = Math.hypot(dx, dy) || 1;
      // portée idéale ~300 : approche si loin, strafe si proche
      const approach = d > 320 ? 1 : (d < 200 ? -0.6 : 0.15);
      const strafe = Math.sin(inputTick / 18) * 0.8;
      mx = dx / d * approach + (-dy / d) * strafe;
      my = dy / d * approach + (dx / d) * strafe;
      ax = dx / d; ay = dy / d;
    } else {
      // ennemi non visible (buisson/fumigène) : rejoindre le centre
      const dx = worldC - lastPos.x, dy = worldC - lastPos.y;
      const dl = Math.hypot(dx, dy) || 1;
      const nearCenter = dl < 260;
      const mvA = nearCenter ? inputTick / 20 : Math.atan2(dy, dx);
      mx = Math.cos(mvA); my = Math.sin(mvA);
      ax = Math.cos(inputTick / 25); ay = Math.sin(inputTick / 25);
    }
    ws.send(JSON.stringify({
      t: 'in', mx, my, ax, ay, s: 1, ad: enemy ? 0.6 : 0.5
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
  ok('snapshots reçus en continu', snapshots.length > 100, `${snapshots.length} snapshots`);
  ok('balles simulées (shots vus)', events.some(e => e.e === 'shot'));
  ok('dégâts infligés (hits vus)', events.some(e => e.e === 'hit'));
  ok('zone d\'oxyde fermée ou partie éclair', zoneShrunkSeen || ((Date.now() - t1) / 1000) < 45,
    zoneShrunkSeen ? 'fermeture observée' : 'fin avant ouverture de la zone (kills)');
  ok('match terminé (message end)', !!endMsg, `${((Date.now() - t1) / 1000).toFixed(0)}s de jeu`);
  if (endMsg) {
    ok('classement complet (2 combattants)', endMsg.results.length === 2);
    ok('équipes dans le payload end', Array.isArray(endMsg.teams) && endMsg.teams.length === 2);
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
