// scripts/test_admin_dmg.js — Panneau admin : les DÉGÂTS du tir d'une capacité
// sont modifiables (champ `dmg` → BDD fighters.attack.dmg → payload jouable).
const { spawn } = await import('node:child_process');
const fs = await import('node:fs');
const { DatabaseSync } = await import('node:sqlite');

let fails = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
  if (!cond) fails++;
};

const PORT = 3219, FILE = '/tmp/bunker_admdmg.db';
for (const s of ['', '-wal', '-shm']) { try { fs.unlinkSync(FILE + s); } catch {} }
const srv = spawn('node', ['server/index.js'], {
  env: { ...process.env, DB_DRIVER: 'sqlite', SQLITE_FILE: FILE, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe']
});
srv.stderr.on('data', d => console.log('[srv!]', String(d).trim()));
for (let i = 0; i < 60; i++) {
  try { const r = await fetch(`http://localhost:${PORT}/api/health`); if (r.ok) break; } catch {}
  await new Promise(r => setTimeout(r, 500));
}
const base = `http://localhost:${PORT}`;

// Compte joueur + passage admin direct en BDD sqlite
const reg = await fetch(base + '/api/auth/register', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ uname: 'admDmg', pword: 'pass1234' })
});
const cookie = (reg.headers.get('set-cookie') || '').split(';')[0];
check('compte admin créé', reg.ok);
const dbr = new DatabaseSync(FILE);
dbr.exec("UPDATE users SET is_admin = 1 WHERE uname = 'admDmg'");
dbr.close();

// Capacité d'essai avec DÉGÂTS personnalisés
const save = await fetch(base + '/api/admin/capacities', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Cookie: cookie },
  body: JSON.stringify({ capacity: {
    id: 'tst_dmg', name: 'Test Dégâts', role: 'Essai', trophies: 0, color: '#ff7a1e',
    hp: 3400, speed: 220, ammo: 3, dmg: 777, reload: 1.5, scale: 1, descr: '',
    power: { kind: 'shield', name: 'BOUCLIER', cd: 14, amount: 2400, dur: 5 }
  } })
});
const saveBody = await save.json().catch(() => ({}));
check('POST capacité avec dmg=777', save.ok, JSON.stringify(saveBody).slice(0, 120));
check('payload confirmé attack.dmg = 777', saveBody.ok !== false &&
  (!saveBody.capacity || saveBody.capacity.attack?.dmg === 777),
  'attack.dmg=' + saveBody.capacity?.attack?.dmg);

// Lecture admin : la liste brute porte bien les dégâts
const list = await (await fetch(base + '/api/admin/capacities', { headers: { Cookie: cookie } })).json();
const row = (list.capacities || []).find(c => c.id === 'tst_dmg');
check('liste admin : attack.dmg = 777', row && row.attack && row.attack.dmg === 777,
  'attack.dmg=' + row?.attack?.dmg);

// Édition : on passe les dégâts à 1234 → relecture
const save2 = await fetch(base + '/api/admin/capacities', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Cookie: cookie },
  body: JSON.stringify({ capacity: {
    id: 'tst_dmg', name: 'Test Dégâts', role: 'Essai', trophies: 0, color: '#ff7a1e',
    hp: 3400, speed: 220, ammo: 3, dmg: 1234, reload: 1.5, scale: 1, descr: '',
    power: { kind: 'shield', name: 'BOUCLIER', cd: 14, amount: 2400, dur: 5 }
  } })
});
check('édition dmg → 1234', save2.ok);
const list2 = await (await fetch(base + '/api/admin/capacities', { headers: { Cookie: cookie } })).json();
const row2 = (list2.capacities || []).find(c => c.id === 'tst_dmg');
check('liste admin : attack.dmg = 1234', row2 && row2.attack && row2.attack.dmg === 1234,
  'attack.dmg=' + row2?.attack?.dmg);

// Payload JOUABLE (/api/capacities) : les dégâts partent dans les matchs
const caps = await (await fetch(base + '/api/capacities', { headers: { Cookie: cookie } })).json();
const cap = (caps.capacities || []).find(c => c.id === 'tst_dmg');
check('payload jouable : dmg = 1234', cap && cap.attack && cap.attack.dmg === 1234,
  'attack.dmg=' + cap?.attack?.dmg);

// Garde-fou : hors bornes (99999) → borné à 3000
const save3 = await fetch(base + '/api/admin/capacities', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Cookie: cookie },
  body: JSON.stringify({ capacity: {
    id: 'tst_dmg', name: 'Test Dégâts', role: 'Essai', trophies: 0, color: '#ff7a1e',
    hp: 3400, speed: 220, ammo: 3, dmg: 99999, reload: 1.5, scale: 1, descr: '',
    power: { kind: 'shield', name: 'BOUCLIER', cd: 14, amount: 2400, dur: 5 }
  } })
});
const list3 = await (await fetch(base + '/api/admin/capacities', { headers: { Cookie: cookie } })).json();
const row3 = (list3.capacities || []).find(c => c.id === 'tst_dmg');
check('clamp des dégâts (99999 → ≤3000)', row3 && row3.attack.dmg <= 3000, 'attack.dmg=' + row3?.attack?.dmg);

srv.kill();
console.log(fails ? `\n${fails} ÉCHEC(S)` : '\nTOUS LES TESTS PASSÉS');
process.exit(fails ? 1 : 0);
