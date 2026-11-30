// scripts/test_v6_ws.js — Tests WS de bout en bout des modes OXIDE v2 :
//   TIR classique (1v1) : munitions consommées côté serveur.
//   PARTY entre amis : 2 amis en party → même match 2v2, MÊME ÉQUIPE.
//   GRENADES ONLY (2v2g) : payload grenOnly, lancer via WS, stock ∞.
// Chaque scénario tourne sur son propre serveur SQLite jetable (port dédié) —
// un match en cours ne bloque pas le suivant.
const { spawn } = await import('node:child_process');
const fs = await import('node:fs');
const WebSocket = (await import('ws')).default;

let fails = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
  if (!cond) fails++;
};

const waitMs = (ms) => new Promise(r => setTimeout(r, ms));

function startSrv(port, file) {
  return new Promise(async (resolve) => {
    const s = spawn('node', ['server/index.js'], {
      env: { ...process.env, DB_DRIVER: 'sqlite', SQLITE_FILE: file, PORT: String(port) },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    s.stderr.on('data', d => console.log('[srv!]', String(d).trim()));
    for (let i = 0; i < 60; i++) {
      try { const r = await fetch(`http://localhost:${port}/api/health`); if (r.ok) break; } catch {}
      await new Promise(r => setTimeout(r, 500));
    }
    resolve(s);
  });
}

const BASE = (port) => `http://localhost:${port}`;
const reg = async (base, uname) => {
  const r = await fetch(base + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ uname, pword: 'pass1234' })
  });
  return (r.headers.get('set-cookie') || '').split(';')[0];
};

function wsConnect(base, cookie) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(base.replace(/^http/, 'ws') + '/ws', { headers: { Cookie: cookie } });
    const pending = [];
    ws.on('message', (raw) => {
      let m; try { m = JSON.parse(raw); } catch { return; }
      for (let i = pending.length - 1; i >= 0; i--) {
        if (pending[i].pred(m)) { pending[i].resolve(m); pending.splice(i, 1); }
      }
      if (m.t === 'welcome') { ws.uname = m.uname; resolve(ws); }
    });
    ws.on('error', reject);
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello' })));
    setTimeout(() => reject(new Error('ws connect timeout')), 10000);
    ws.wait = (pred, ms = 25000) => new Promise((res, rej) => {
      const to = setTimeout(() => rej(new Error('wait timeout')), ms);
      pending.push({ pred, resolve: (m) => { clearTimeout(to); res(m); } });
    });
    return ws;
  });
}

const rnd = () => Math.random().toString(36).slice(2, 6);

console.log('=== 1. PARTY entre amis → 2v2 même équipe ===');
{
  const PORT = 3213, FILE = '/tmp/bunker_v6ws1.db';
  for (const s of ['', '-wal', '-shm']) { try { fs.unlinkSync(FILE + s); } catch {} }
  const srv = await startSrv(PORT, FILE);
  const base = BASE(PORT);
  const A = await reg(base, 'allyA' + rnd());
  const B = await reg(base, 'allyB' + rnd());
  check('2 comptes créés', !!A && !!B);
  const wA = await wsConnect(base, A);
  const wB = await wsConnect(base, B);
  wA.send(JSON.stringify({ t: 'party_invite', uname: wB.uname }));
  const inv = await wB.wait(m => m.t === 'party_inv');
  check('invitation reçue', inv.from === wA.uname);
  wB.send(JSON.stringify({ t: 'party_accept', uname: inv.from }));
  const pA = await wA.wait(m => m.t === 'party' && m.members.length === 2);
  // v2.2 : members = objets riches {uname, cap, capColor, skin, tags}
  check('party de 2 formée', pA.members.some(m => m.uname === wA.uname) && pA.members.some(m => m.uname === wB.uname));
  check('party : skin descripteur par membre', pA.members.every(m => m.skin && typeof m.skin === 'object'));
  const matchA = wA.wait(m => m.t === 'match', 30000);
  wA.send(JSON.stringify({ t: 'queue', mode: '2v2' }));
  const ma = await matchA;
  check('match 2v2 reçu', ma.mode.key === '2v2' && ma.roster.length === 4);
  const ua = ma.roster.find(r => r.uname === wA.uname);
  const ub = ma.roster.find(r => r.uname === wB.uname);
  check('amis dans la MÊME équipe', ua && ub && ua.team === ub.team, `team ${ua?.team}/${ub?.team}`);
  check('équipes équilibrées 2v2',
    ma.roster.filter(r => r.team === 0).length === 2 && ma.roster.filter(r => r.team === 1).length === 2);
  check('seconde vie active dans le payload', ma.mode.downed === true);
  wA.close(); wB.close();
  srv.kill();
  await waitMs(400);
}

console.log('=== 2. GRENADES ONLY (2v2g) ===');
{
  const PORT = 3214, FILE = '/tmp/bunker_v6ws2.db';
  for (const s of ['', '-wal', '-shm']) { try { fs.unlinkSync(FILE + s); } catch {} }
  const srv = await startSrv(PORT, FILE);
  const base = BASE(PORT);
  const G = await reg(base, 'grenG' + rnd());
  const wG = await wsConnect(base, G);
  const matchG = wG.wait(m => m.t === 'match', 30000);
  wG.send(JSON.stringify({ t: 'queue', mode: '2v2g' }));
  const mg = await matchG;
  check('payload grenOnly', mg.mode.grenOnly === true && mg.mode.key === '2v2g');
  check('4 unités en 2v2g', mg.roster.length === 4);
  // Lancer via WS {t:'n'} puis vérifier l'événement shot + le stock ∞
  const shotEv = wG.wait(m => m.t === 'st' && m.ev.some(e => e.e === 'shot' && e.k === 'gren' && e.id === mg.you.id), 30000);
  wG.send(JSON.stringify({ t: 'in', mx: 0, my: 0, ax: 1, ay: 0, s: 0, ad: 0.6 }));
  await waitMs(300);
  wG.send(JSON.stringify({ t: 'n', ax: 1, ay: 0, ad: 0.6 }));
  const sg = await shotEv;
  check('grenade lancée via WS (event shot g=)', sg.ev.some(e => e.e === 'shot' && e.k === 'gren'));
  const inf = await wG.wait(m => m.t === 'st' && m.gr && m.gr.slice(1).every(v => v === -1), 8000);
  check('snapshot : stock grenades ∞ (-1)', inf.gr.length === 5);
  wG.close();
  srv.kill();
  await waitMs(400);
}

console.log('=== 3. TIR classique (1v1) : munitions consommées ===');
{
  const PORT = 3215, FILE = '/tmp/bunker_v6ws3.db';
  for (const s of ['', '-wal', '-shm']) { try { fs.unlinkSync(FILE + s); } catch {} }
  const srv = await startSrv(PORT, FILE);
  const base = BASE(PORT);
  const A = await reg(base, 'soloA' + rnd());
  const wA = await wsConnect(base, A);
  const matchA = wA.wait(m => m.t === 'match', 30000);
  wA.send(JSON.stringify({ t: 'queue', mode: '1v1' }));
  const ma = await matchA;
  check('1v1 en Colisée', ma.mode.key === '1v1' && ma.map.world === 3200, `world ${ma.map.world}`);
  const me = ma.you.id;
  const ammoSnap = wA.wait(m => m.t === 'st' && m.p.some(r => r[0] === me && r[9] < 3), 30000);
  for (let i = 0; i < 25; i++) {
    wA.send(JSON.stringify({ t: 'in', mx: 0, my: 0, ax: 1, ay: 0, s: 1, ad: 0.55 }));
    await waitMs(60);
  }
  const sa = await ammoSnap;
  const row = sa.p.find(r => r[0] === me);
  check('munitions consommées (tir serveur)', row && row[9] < 3, `ammo=${row ? row[9] : '?'}`);
  wA.close();
  srv.kill();
  await waitMs(400);
}

console.log(fails === 0 ? '\n[v6ws] TOUS LES TESTS PASSENT' : `\n[v6ws] ${fails} ÉCHEC(S)`);
process.exit(fails === 0 ? 0 : 1);
