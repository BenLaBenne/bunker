// scripts/test_v5_ws.js — Tests WS de bout en bout des modes v5 :
//   DUEL 1v1 : payload (3 manches, carte Colisée 3200), loot ramassé en jouant,
//   lancer de grenade (décrément + event), score de manches dans le snapshot.
//   CACHE-CACHE : rôles (chercheur/caché), roster ANONYMISÉ par destinataire
//   (props + CHERCHEUR), skin prop, tirs du chercheur dans le payload.
// Nécessite Node 20+. Serveur réel SQLite jetable sur le port 3213.
const { spawn } = await import('node:child_process');
const fs = await import('node:fs');

const PORT = 3213;
const FILE = '/tmp/bunker_v5ws.db';
for (const s of ['', '-wal', '-shm']) { try { fs.unlinkSync(FILE + s); } catch {} }

let fails = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
  if (!cond) fails++;
};

const spawnSrv = () => new Promise(async (resolve) => {
  const s = spawn('node', ['server/index.js'], {
    env: { ...process.env, DB_DRIVER: 'sqlite', SQLITE_FILE: FILE, PORT: String(PORT),
      ADMIN_USERNAME: 'admin5', ADMIN_PASSWORD: 'admin5pass' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  s.stdout.on('data', d => { const str = String(d); if (str.includes('erreur') || str.includes('error')) console.log('[srv]', str.trim()); });
  s.stderr.on('data', d => console.log('[srv!]', String(d).trim()));
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`http://localhost:${PORT}/api/health`); if (r.ok) break; } catch {}
    await new Promise(r => setTimeout(r, 500));
  }
  resolve(s);
});

let srv = await spawnSrv();

const BASE = `http://localhost:${PORT}`;
const reg = async (uname) => {
  const r = await fetch(BASE + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ uname, pword: 'pass1234' })
  });
  return (r.headers.get('set-cookie') || '').split(';')[0];
};
const A = await reg('duelA' + Math.random().toString(36).slice(2, 6));
const B = await reg('duelB' + Math.random().toString(36).slice(2, 6));
check('2 comptes créés', !!A && !!B);

const WebSocket = (await import('ws')).default;
const wsConnect = (cookie) => new Promise((resolve, reject) => {
  const ws = new WebSocket(`ws://localhost:${PORT}/ws`);
  const msgs = [];
  const token = String(cookie || '').replace(/^bk_session=/, '');
  ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', token })));
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    msgs.push(m);
    if (m.t === 'welcome') resolve({
      ws, msgs,
      wait: (t, timeout = 30000) => new Promise(res => {
        const iv = setInterval(() => { const i = msgs.findIndex(x => x.t === t); if (i > -1) { clearInterval(iv); res(msgs.splice(i, 1)[0]); } }, 100);
        setTimeout(() => { clearInterval(iv); res(null); }, timeout);
      })
    });
    if (m.t === 'auth_err') reject(new Error('AUTH'));
  });
  ws.on('error', reject);
  setTimeout(() => reject(new Error('WS_TIMEOUT')), 10000);
});

// ============================ DUEL 1v1 ============================
console.log('--- DUEL 1v1 ---');
const CA = await wsConnect(A);
CA.ws.send(JSON.stringify({ t: 'queue', mode: 'duel', fighter: 'ranger' }));
const duel = await CA.wait('match');
check('match duel reçu', !!duel && duel.mode.key === 'duel', duel ? duel.mode.key : 'aucun');
check('duel : 3 manches annoncées', duel.mode.rounds === 3, 'rounds=' + duel.mode.rounds);
check('duel : grande carte Colisée', duel.map.world === 3200 && duel.map.name === 'Colisée',
  `${duel.map.world} ${duel.map.name}`);
check('duel : 2 unités', duel.roster.length === 2);
check('duel : cfg grenade + à terre (downedTimeS)', duel.cfg.grenRange > 0 && duel.cfg.downedTimeS === 5);
const youId = duel.you.id;

// Se déplacer vers le loot le plus proche (steering par snapshots)
const snapOf = () => CA.msgs.filter(m => m.t === 'st').slice(-1)[0];
await new Promise(r => setTimeout(r, 800));
let s0 = snapOf();
check('snapshot initial avec loot (lw)', !!s0 && Array.isArray(s0.lw) && s0.lw.length >= 8,
  s0 && s0.lw ? s0.lw.length + ' loot' : 'aucun');
const me = () => { const s = snapOf(); return s && s.p.find(r => r[0] === youId); };
// steering simple vers le loot le plus proche pendant max 12 s
let picked = false;
for (let i = 0; i < 120 && !picked; i++) {
  // détection à CHAQUE itération : on peut traverser un loot en marchant
  picked = CA.msgs.some(x => x.t === 'st' && (x.ev || []).some(e => e.e === 'loot' && e.p === youId));
  if (picked) break;
  const s = snapOf();
  const m = s && s.p.find(r => r[0] === youId);
  if (!s || !m || !s.lw || !s.lw.length) { CA.ws.send(JSON.stringify({ t: 'in', mx: 0, my: 0, ax: 1, ay: 0, ad: 0.5, s: 0 })); await new Promise(r => setTimeout(r, 100)); continue; }
  let best = null, bd = Infinity;
  for (const l of s.lw) {
    const d = Math.hypot(l[1] - m[1], l[2] - m[2]);
    if (d < bd) { bd = d; best = l; }
  }
  if (bd < 40) {
    CA.ws.send(JSON.stringify({ t: 'in', mx: 0, my: 0, ax: 1, ay: 0, ad: 0.5, s: 0 }));
    await new Promise(r => setTimeout(r, 150));
    continue;
  }
  const ang = Math.atan2(best[2] - m[2], best[1] - m[1]);
  CA.ws.send(JSON.stringify({ t: 'in', mx: Math.cos(ang), my: Math.sin(ang), ax: Math.cos(ang), ay: Math.sin(ang), ad: 0.5, s: 0 }));
  await new Promise(r => setTimeout(r, 100));
}
check('loot ramassé en jouant (event loot)', picked);
CA.ws.send(JSON.stringify({ t: 'in', mx: 0, my: 0, ax: 1, ay: 0, ad: 0.5, s: 0 }));
await new Promise(r => setTimeout(r, 400));
const gr = (snapOf() || {}).gr;
const grTotal = gr ? gr[1] + gr[2] + gr[3] + gr[4] : 0;
const gw = (snapOf() || {}).gw;   // arme ramassée [idx, temps] si w_*
check('loot actif : grenades OU arme améliorée', grTotal > 0 || (Array.isArray(gw) && gw[0] > 0),
  `gr=${gr ? JSON.stringify(gr) : 'aucun'} gw=${gw ? JSON.stringify(gw) : 'aucun'}`);
// Lancer la grenade sélectionnée vers l'est (uniquement si des grenades)
if (grTotal > 0) {
  const before = gr[1] + gr[2] + gr[3] + gr[4];
  CA.ws.send(JSON.stringify({ t: 'n', ax: 1, ay: 0, ad: 1 }));
  await new Promise(r => setTimeout(r, 700));
  const grenShot = CA.msgs.some(x => x.t === 'st' && (x.ev || []).some(e => e.e === 'shot' && e.k === 'gren' && e.id === youId));
  check('grenade lancée (event shot k=gren)', grenShot);
  await new Promise(r => setTimeout(r, 1600));
  const after = (snapOf() || {}).gr;
  const total = after ? after[1] + after[2] + after[3] + after[4] : -1;
  check('munitions grenade décrémentées', total === before - 1, `${before} → ${total}`);
  // Effet selon le type : fumigène/feu laissent un champ actif (sm/fr),
  // glue/flash → event 'glue' / hits flash ; TOUS → event 'boom' avec gren>0
  const effect = CA.msgs.some(x => x.t === 'st' && (x.ev || []).some(e =>
    (e.e === 'boom' && (e.gren || 0) > 0) || e.e === 'smoke' || e.e === 'fire' || e.e === 'glue'));
  check('explosion de grenade diffusée (boom gren)', effect);
}
// Score de manches présent dans le snapshot duel
check('snapshot duel : numéro de manche (rn)', (snapOf() || {}).rn === 1);
CA.ws.close();
// Le serveur ne simule qu'UNE partie à la fois : on le redémarre pour vider
// le match duel (les bots continuent de jouer sinon) avant le cache-cache.
srv.kill('SIGKILL');
await new Promise(r => setTimeout(r, 800));
srv = await spawnSrv();
console.log('--- serveur redémarré (match duel vidé) ---');

// ============================ CACHE-CACHE ============================
console.log('--- CACHE-CACHE ---');
const CB = await wsConnect(B);
const CA2 = await wsConnect(A);
CA2.ws.send(JSON.stringify({ t: 'queue', mode: 'prophunt', fighter: 'ranger' }));
CB.ws.send(JSON.stringify({ t: 'queue', mode: 'prophunt', fighter: 'ranger' }));
const phA = await CA2.wait('match');
const phB = await CB.wait('match');
check('match cache-cache reçu', !!phA && phA.mode.key === 'prophunt');
check('cache-cache : 8 unités (6 props)', phA.roster.length === 8, 'n=' + phA.roster.length);
check('cache-cache : 8 tirs pour le chercheur', phA.mode.shots === 8);
check('rôles attribués (moi = seeker OU hider)', ['seeker', 'hider'].includes(phA.you.role), phA.you.role);
const myRole = phA.you.role;
// Roster anonymisé : mon vrai nom + des PROP + au plus un CHERCHEUR
const names = phA.roster.map(r => r.uname);
const selfEntry = phA.roster.find(r => r.id === phA.you.id);
check('roster : mon nom conservé', selfEntry.uname !== 'PROP' && selfEntry.uname !== 'CHERCHEUR', selfEntry.uname);
check('roster : pas de vrais pseudos des autres',
  phA.roster.every(r => r.id === phA.you.id || r.uname === 'PROP' || r.uname === 'CHERCHEUR'),
  [...new Set(names)].join(','));
// Le chercheur ne voit personne « CHERCHEUR » (c'est lui) → 7 PROP ;
// le caché voit le chercheur nommé → 1 CHERCHEUR + 6 PROP
const expC = myRole === 'seeker' ? 0 : 1;
const expP = myRole === 'seeker' ? 7 : 6;
check(`roster : ${expC} CHERCHEUR + ${expP} PROP pour moi (${myRole})`,
  names.filter(n => n === 'CHERCHEUR').length === expC && names.filter(n => n === 'PROP').length === expP,
  `C=${names.filter(n => n === 'CHERCHEUR').length} P=${names.filter(n => n === 'PROP').length}`);
check('roster : skin prop pour tous', phA.roster.every(r => r.skin && r.skin.k === 'prop'));
check('roster : même fighter pour tous', new Set(phA.roster.map(r => r.fighter)).size === 1);
// Vue de B : anonymisation cohérente (selon le rôle de B)
const namesB = phB.roster.map(r => r.uname);
const expCB = phB.you.role === 'seeker' ? 0 : 1;
const expPB = phB.you.role === 'seeker' ? 7 : 6;
check(`vue B : ${expCB} CHERCHEUR + ${expPB} PROP (${phB.you.role})`,
  namesB.filter(n => n === 'CHERCHEUR').length === expCB && namesB.filter(n => n === 'PROP').length === expPB);
// Le seeker voit ses tirs (snap.sh) ; le hider non
await new Promise(r => setTimeout(r, 1200));
const lastA = CA2.msgs.filter(m => m.t === 'st').slice(-1)[0];
const lastB = CB.msgs.filter(m => m.t === 'st').slice(-1)[0];
if (myRole === 'seeker') {
  check('chercheur : compteur de tirs dans le snapshot (sh)', typeof lastA.sh === 'number', 'sh=' + lastA.sh);
  check('hider : PAS de compteur de tirs', typeof lastB.sh === 'undefined');
} else {
  check('hider : PAS de compteur de tirs', typeof lastA.sh === 'undefined');
  check('chercheur : compteur de tirs chez B (sh)', typeof lastB.sh === 'number', 'sh=' + lastB.sh);
}
// Transformation : autorisée seulement pour le chercheur
if (myRole === 'seeker') {
  CA2.ws.send(JSON.stringify({ t: 'disg' }));
  await new Promise(r => setTimeout(r, 500));
  const disg = CA2.msgs.some(x => x.t === 'st' && (x.ev || []).some(e => e.e === 'disg' && e.on === 1));
  check('chercheur : transformation acceptée (event disg)', disg);
} else {
  CA2.ws.send(JSON.stringify({ t: 'disg' }));
  await new Promise(r => setTimeout(r, 500));
  const disg = CA2.msgs.some(x => x.t === 'st' && (x.ev || []).some(e => e.e === 'disg' && e.on === 1));
  check('caché : transformation refusée', !disg);
}
CA.ws.close(); CB.ws.close(); CA2.ws.close();

srv.kill('SIGKILL');
console.log(fails === 0 ? '\n=== TOUS LES TESTS WS v5 PASSENT ===' : `\n=== ${fails} ÉCHEC(S) ===`);
process.exit(fails === 0 ? 0 : 1);
