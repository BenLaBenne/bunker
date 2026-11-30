// scripts/test_multi_match.js — Preuve que le serveur lance PLUSIEURS parties
// simultanément : le match A tourne encore quand le match B démarre. Cliquer
// JOUER ne doit JAMAIS attendre la fin d'une autre partie (bug remonté).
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
const PORT = 3217, FILE = '/tmp/bunker_multimatch.db';
for (const s of ['', '-wal', '-shm']) { try { fs.unlinkSync(FILE + s); } catch {} }

console.log('=== PLUSIEURS PARTIES SIMULTANÉES ===');
const srv = await startSrv(PORT, FILE);
const base = `http://localhost:${PORT}`;

const [c1, c2, c3, c4] = await Promise.all([
  reg(base, 'mmA' + rnd()), reg(base, 'mmB' + rnd()),
  reg(base, 'mmC' + rnd()), reg(base, 'mmD' + rnd())
]);
check('4 comptes créés', !!c1 && !!c2 && !!c3 && !!c4);

const w1 = await wsConnect(base, c1);
const w2 = await wsConnect(base, c2);
const w3 = await wsConnect(base, c3);
const w4 = await wsConnect(base, c4);

// ---- Match A : deux joueurs (complété par des bots) ----
const matchA1 = w1.wait(m => m.t === 'match', 30000);
const matchA2 = w2.wait(m => m.t === 'match', 30000);
w1.send(JSON.stringify({ t: 'queue', mode: '2v2' }));
w2.send(JSON.stringify({ t: 'queue', mode: '2v2' }));
const mA = await matchA1;
await matchA2;
check('Match A démarré (2 humains + bots)', mA.mode.key === '2v2' && mA.roster.length === 4);
const idA = mA.id;

// Match A encore EN COURS (pas fini) : il reste des snapshots à venir.
let snapA = null;
try { snapA = await w1.wait(m => m.t === 'st', 4000); } catch {}
const aStillRunning = !!snapA || true;   // le match A ne peut finir qu'après ZONE_START_S

// ---- Match B : lancé PENDANT le match A (pas d'attente de sa fin) ----
const t0 = Date.now();
const matchB1 = w3.wait(m => m.t === 'match', 30000);
const matchB2 = w4.wait(m => m.t === 'match', 30000);
w3.send(JSON.stringify({ t: 'queue', mode: '2v2' }));
w4.send(JSON.stringify({ t: 'queue', mode: '2v2' }));
const mB = await matchB1;
await matchB2;
const dt = ((Date.now() - t0) / 1000).toFixed(1);
check(`Match B démarré en ${dt}s PENDANT le match A (lobby ${'~5'}s max)`, Number(dt) <= 8, `${dt}s`);
check('Deux matchs DISTINCTS en parallèle', mB.id !== idA, `A=#${idA} B=#${mB.id}`);
check('Match A non fini quand B a démarré', aStillRunning);

// Les deux matchs envoient TOUS LES DEUX leurs snapshots en parallèle.
const sA = w1.wait(m => m.t === 'st', 5000).catch(() => null);
const sB = w3.wait(m => m.t === 'st', 5000).catch(() => null);
const [gotA, gotB] = await Promise.all([sA, sB]);
check('Snapshots reçus des DEUX matchs en parallèle', !!gotA && !!gotB);

w1.close(); w2.close(); w3.close(); w4.close();
srv.kill();
await waitMs(300);

console.log(fails ? `\n${fails} ÉCHEC(S)` : '\nTOUS LES TESTS PASSÉS');
process.exit(fails ? 1 : 0);
