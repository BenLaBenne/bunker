// server/game/GameServer.js — Matchmaking + relais WebSocket : file d'attente,
// compte à rebours, remplissage par des bots, diffusion des snapshots 15 Hz,
// réception des entrées 20 Hz, choix du fighter avant le départ, sauvegarde des
// résultats et des trophées en BDD.
import { WebSocketServer } from 'ws';
import { db } from '../db/index.js';
import { getUserByToken } from '../auth.js';
import { Match } from './Match.js';
import { CFG, UNIT_COLORS, BOT_NAMES } from './const.js';
import { FIGHTERS, fighterById, unlockedIds } from './fighters.js';
import { buildDefaultMap, finalizeMap } from './map.js';
import { runtime } from './state.js';

const TICK_MS = Math.round(1000 / CFG.TICK_HZ);
const SNAP_EVERY = Math.round(CFG.TICK_HZ / CFG.SNAP_HZ);
const nowIso = () => new Date().toISOString();

export function startGameServer(httpServer) {
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });
  const conns = new Set();
  let lobby = [];
  let lobbyTimer = null, lobbyCd = 0;
  let match = null, matchTimer = null, matchId = 0;

  // ---- Pool de cartes (cartes admin publiées en BDD, fallback bunker défaut) ----
  let mapPool = [buildDefaultMap()];
  async function refreshMaps() {
    try {
      const rows = await db.query('SELECT name, data FROM maps WHERE published = 1');
      const list = [];
      for (const r of rows) {
        try {
          const raw = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
          const m = raw && typeof raw === 'object' ? finalizeMap({ ...raw, name: r.name }) : null;
          // Une carte jouable a des murs intérieurs ou des caisses — sinon
          // (données v2 obsolètes, JSON vide…) on l'ignore, le bunker défaut reste.
          if (m && (m.walls.length > 4 || m.crates.length > 0)) list.push(m);
          else console.warn('[game] carte BDD sans contenu ignorée :', r.name);
        } catch { console.warn('[game] carte BDD illisible ignorée :', r.name); }
      }
      if (list.length) mapPool = list;
      console.log(`[game] pool de cartes : ${list.length} publiée(s)`);
    } catch (err) { console.warn('[game] refreshMaps :', err.message); }
  }
  runtime.refreshMaps = refreshMaps;
  refreshMaps();

  wss.on('connection', (ws, req) => {
    conns.add(ws);
    ws.isAlive = true;
    ws.player = null;

    const cookieToken = (() => {
      const raw = String((req && req.headers && req.headers.cookie) || '');
      for (const part of raw.split(';')) {
        const i = part.indexOf('=');
        if (i > -1 && part.slice(0, i).trim() === 'bk_session') return decodeURIComponent(part.slice(i + 1).trim());
      }
      return null;
    })();

    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('close', () => {
      conns.delete(ws);
      lobby = lobby.filter(c => c !== ws);
      if (match) match.releaseHuman(ws);
    });
    ws.on('error', () => {});

    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      switch (msg.t) {
        case 'hello': {
          const token = String(msg.token || cookieToken || '');
          getUserByToken(token).then(user => {
            if (!user) { ws.send(JSON.stringify({ t: 'auth_err' })); ws.close(); return; }
            const tr = user.trophies || 0;
            ws.player = {
              userId: user.id, uname: user.uname, trophies: tr,
              fighter: validFighter(user.fighter, tr)
            };
            ws.send(JSON.stringify({ t: 'welcome', uname: user.uname, trophies: tr,
              fighter: ws.player.fighter }));
            if (lobby.includes(ws)) ws.send(JSON.stringify({ t: 'queued', cd: lobbyCd, n: lobby.length }));
          }).catch(() => ws.close());
          break;
        }
        case 'fighter': {
          // Changement de fighter avant le départ de la partie
          if (!ws.player) return;
          const id = validFighter(String(msg.id || ''), ws.player.trophies);
          if (!id) { ws.send(JSON.stringify({ t: 'fighter_err', error: 'LOCKED' })); return; }
          ws.player.fighter = id;
          ws.send(JSON.stringify({ t: 'fighter_ok', fighter: id }));
          break;
        }
        case 'queue': {
          if (!ws.player) return;
          if (msg.fighter) {
            const id = validFighter(String(msg.fighter), ws.player.trophies);
            if (id) ws.player.fighter = id;
          }
          if (!lobby.includes(ws)) lobby.push(ws);
          ws.send(JSON.stringify({ t: 'queued', cd: lobbyCd, n: lobby.length, fighter: ws.player.fighter }));
          maybeLobby();
          break;
        }
        case 'leave': {
          lobby = lobby.filter(c => c !== ws);
          if (match) match.releaseHuman(ws);
          ws.send(JSON.stringify({ t: 'ok' }));
          break;
        }
        case 'in': {
          const u = match && ws.player && match.units.find(x => x.human === ws);
          if (!u || u.dead) return;
          u.in.mx = clampN(msg.mx); u.in.my = clampN(msg.my);
          u.in.ax = clampN(msg.ax); u.in.ay = clampN(msg.ay);
          if (u.in.ax === 0 && u.in.ay === 0) { u.in.ax = 1; }
          u.in.ad = clampAd(msg.ad);
          u.in.s = msg.s ? 1 : 0;
          break;
        }
        case 'g': {
          const u = match && ws.player && match.units.find(x => x.human === ws);
          if (u && !u.dead) u.in.g = 1;
          break;
        }
        case 'ping': ws.send(JSON.stringify({ t: 'pong' })); break;
      }
    });
  });

  const clampN = v => { const n = Number(v); return isFinite(n) ? Math.max(-1.5, Math.min(1.5, n)) : 0; };
  const clampAd = v => { const n = Number(v); return isFinite(n) ? Math.max(0, Math.min(1, n)) : 0.55; };

  /** fighter valide ET débloqué pour ce total de trophées (sinon null → refus). */
  function validFighter(id, trophies) {
    const f = FIGHTERS.find(x => x.id === id);
    return (f && trophies >= f.trophies) ? f.id : null;
  }

  // ---------- File d'attente ----------
  function maybeLobby() {
    if (match || lobbyTimer || lobby.length === 0) return;
    lobbyCd = CFG.LOBBY_S;
    broadcastLobby();
    lobbyTimer = setInterval(() => {
      lobbyCd--;
      lobby = lobby.filter(c => c.readyState === 1);
      if (lobby.length === 0) { clearInterval(lobbyTimer); lobbyTimer = null; lobbyCd = 0; return; }
      if (lobbyCd <= 0) { clearInterval(lobbyTimer); lobbyTimer = null; startMatch(); }
      else broadcastLobby();
    }, 1000);
  }

  function broadcastLobby() {
    const payload = JSON.stringify({ t: 'lobby', cd: lobbyCd, n: lobby.length });
    for (const c of lobby) if (c.readyState === 1) c.send(payload);
  }

  // ---------- Démarrage d'un match ----------
  function startMatch() {
    matchId++;
    const humans = lobby.map(c => ({
      userId: c.player.userId, uname: c.player.uname, human: c, isBot: false,
      fighter: c.player.fighter || 'ranger'
    }));
    lobby = [];
    // Carte tirée au sort parmi les cartes publiées (défaut : bunker original)
    const mapDef = mapPool[Math.floor(Math.random() * mapPool.length)] || buildDefaultMap();
    match = new Match(matchId, humans, mapDef);
    console.log(`[game] Match #${matchId} — ${humans.length} humain(s) + ${match.units.length - humans.length} bots — carte « ${match.mapDef.name} »`);

    const roster = match.units.map(u => ({ id: u.id, uname: u.uname, bot: u.isBot,
      color: u.colorIdx, fighter: u.fighter }));
    // Noms uniques pour les bots (les humains gardent leur pseudo)
    const used = new Set(humans.map(h => h.uname));
    let ni = 0;
    for (const r of roster) {
      if (!r.bot) continue;
      const base = BOT_NAMES[ni++ % BOT_NAMES.length];
      let name = base, k = 1;
      while (used.has(name)) name = `${base}-${k++}`;
      r.uname = name;
      const u = match.units.find(x => x.id === r.id);
      if (u) u.uname = name;
      used.add(name);
    }
    const payload = {
      t: 'match',
      id: matchId,
      map: {
        world: match.mapDef.world,
        name: match.mapDef.name,
        walls: match.mapDef.walls,
        bushes: match.mapDef.bushes,
        crates: match.crates.map(c => ({ id: c.id, x: c.x, y: c.y })),
        spawns: match.mapDef.spawns
      },
      fighters: FIGHTERS,                     // stats complètes : source unique serveur
      cfg: {
        unitR: CFG.UNIT_R, hitR: CFG.HIT_R,
        bushRevealR: CFG.BUSH_REVEAL_R,
        zoneStartS: CFG.ZONE_START_S,
        cubeHp: CFG.CUBE_HP, cubeDmgPct: CFG.CUBE_DMG_PCT
      },
      roster,
      colors: UNIT_COLORS
    };
    let mi = 0;
    for (const u of match.units) {
      if (!u.human) continue;
      u.human.send(JSON.stringify({ ...payload, you: { id: u.id, spawn: mi, color: u.colorIdx,
        fighter: u.fighter } }));
      mi++;
    }

    let snapTick = 0;
    matchTimer = setInterval(() => {
      try {
        match.tick(TICK_MS / 1000);
        if (++snapTick % SNAP_EVERY === 0) {
          const data = JSON.stringify(match.snapshot(0));
          for (const u of match.units) {
            if (u.human && u.human.readyState === 1) u.human.send(data);
          }
        }
        if (match.state === 'end') {
          clearInterval(matchTimer); matchTimer = null;
          endMatch();
        }
      } catch (err) {
        console.error('[game] tick error', err);
      }
    }, TICK_MS);
  }

  // ---------- Fin de match : gains + BDD ----------
  async function endMatch() {
    const m = match;
    const ranking = m.results.ranking;
    const perConn = new Map();
    const winner = m.units.find(u => u.id === m.results.winnerId);
    let mid = 0;
    try {
      const ins = await db.query(
        `INSERT INTO matches (mode, started_at, ended_at, winner_id, winners) VALUES (?,?,?,?,?) RETURNING id`,
        ['showdown', nowIso(), nowIso(), winner && winner.userId ? winner.userId : null,
         JSON.stringify(ranking.slice(0, 3).map(r => r.uname))]);
      mid = ins[0].id;
    } catch (err) { console.error('[game] persist match error', err); }
    for (const u of m.units) {
      if (!u.human || !u.userId) continue;
      const gains = m.gainsFor(u);
      perConn.set(u.human, gains);
      try {
        const win = u.rank === 1 ? 1 : 0;
        // Trophées plancher à 0 (jamais négatif)
        await db.query(
          `UPDATE users SET wins = wins + ?, kills = kills + ?, deaths = deaths + ?,
           matches = matches + 1, xp = xp + ?, coins = coins + ?,
           trophies = CASE WHEN trophies + ? < 0 THEN 0 ELSE trophies + ? END,
           level = 1 + ((xp + ?) / 300)
           WHERE id = ?`,
          [win, u.kills, u.dead ? 1 : 0, gains.xp, gains.coins,
           gains.trophies, gains.trophies, gains.xp, u.userId]);
        if (mid) {
          await db.query(
            `INSERT INTO match_players (match_id, user_id, uname, is_bot, kills, deaths, damage, cubes, rank, survived_s, won)
             VALUES (?,?,?,0,?,?,?,?,?,?,?)`,
            [mid, u.userId, u.uname, u.kills, u.dead ? 1 : 0, Math.round(u.dmgDealt), u.cubes, u.rank,
             Math.round(u.survivedS), u.rank === 1 ? 1 : 0]);
        }
      } catch (err) { console.error('[game] persist error', err); }
    }
    // Nouveau total de trophées → nouveaux fighters débloqués ?
    for (const u of m.units) {
      if (!u.human || u.human.readyState !== 1) continue;
      const me = ranking.find(r => r.id === u.id) || {};
      let newTrophies = null;
      try {
        const rows = await db.query('SELECT trophies FROM users WHERE id = ?', [u.userId]);
        newTrophies = rows[0] ? rows[0].trophies : null;
      } catch {}
      u.human.send(JSON.stringify({
        t: 'end', results: ranking,
        you: { id: u.id, gains: perConn.get(u.human) || null, trophies: newTrophies,
          unlocked: newTrophies === null ? [] : unlockedIds(newTrophies), ...me }
      }));
    }
    match = null;
    maybeLobby();
  }

  // Keepalive : tue les connexions mortes (Render coupe les WS idle)
  setInterval(() => {
    for (const c of conns) {
      if (!c.isAlive) { try { c.terminate(); } catch {} continue; }
      c.isAlive = false;
      try { c.ping(); } catch {}
    }
  }, 30000);

  return { wss, state: () => ({ lobby: lobby.length, match: match ? match.id : null }) };
}
