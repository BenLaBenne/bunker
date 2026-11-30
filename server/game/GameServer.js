// server/game/GameServer.js — Matchmaking + relais WebSocket : UNE file par mode
// (survie solo/duo/trio, DM, TDM, DUEL 1v1, CACHE-CACHE), compte à rebours,
// remplissage par des bots, PARTIES entre amis (invitations WS → même équipe),
// diffusion de snapshots 15 Hz FILTRÉS PAR VISION (buissons + fumigènes),
// grenades ({t:'n'}), transformation du chercheur ({t:'disg'}), emotes, tags,
// spectateur avec choix du joueur observé, sauvegarde des résultats en BDD.
import { WebSocketServer } from 'ws';
import { db } from '../db/index.js';
import { getUserByToken } from '../auth.js';
import { Match } from './Match.js';
import { CFG, MODES, DOWNED_MODES, UNIT_COLORS, BOT_NAMES } from './const.js';
import { FIGHTERS, fighterById, unlockedIds } from './fighters.js';
import { buildDefaultMap, buildDuelMap, finalizeMap } from './map.js';
import { CATALOG, describeCosmetic } from './shop.js';
import { runtime } from './state.js';

const TICK_MS = Math.round(1000 / CFG.TICK_HZ);
const SNAP_EVERY = Math.round(CFG.TICK_HZ / CFG.SNAP_HZ);
const nowIso = () => new Date().toISOString();
const MODE_KEYS = Object.keys(MODES);

export function startGameServer(httpServer) {
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });
  const conns = new Set();
  const queues = new Map(MODE_KEYS.map(k => [k, []]));      // mode → [ws]
  const lobbyTimers = new Map();                            // mode → timer
  const lobbyCd = new Map(MODE_KEYS.map(k => [k, 0]));
  const parties = new Map();                                // leaderId → Set(ws)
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

  // ---- Notifications news : poussées à tous les clients connectés ----
  runtime.broadcastNews = (n) => {
    const payload = JSON.stringify({ t: 'news', n });
    for (const c of conns) { try { if (c.readyState === 1) c.send(payload); } catch {} }
  };

  const findConnByUname = (uname) =>
    [...conns].find(c => c.readyState === 1 && c.player && c.player.uname === uname) || null;
  const findConnByUid = (uid) =>
    [...conns].find(c => c.readyState === 1 && c.player && c.player.userId === uid) || null;

  function partyMembers(leaderId) {
    const set = parties.get(leaderId);
    return set ? [...set].filter(c => c.readyState === 1) : [];
  }
  function sendPartyTo(wsList) {
    const members = wsList.map(c => c.player.uname);
    const leaderConn = wsList.find(c => c.player.partyLeader === c.player.userId);
    const payload = JSON.stringify({ t: 'party', members, leader: leaderConn ? leaderConn.player.uname : null });
    for (const c of wsList) { try { if (c.readyState === 1) c.send(payload); } catch {} }
  }
  function leaveParty(ws, silent) {
    const lid = ws.player && ws.player.partyLeader;
    if (!lid) return;
    ws.player.partyLeader = null;
    const set = parties.get(lid);
    if (set) {
      set.delete(ws);
      const rest = [...set].filter(c => c.readyState === 1);
      if (rest.length <= 1) {
        for (const c of rest) { c.player.partyLeader = null; try { c.send(JSON.stringify({ t: 'party', members: [] })); } catch {} }
        parties.delete(lid);
      } else sendPartyTo(rest);
    }
    if (!silent) { try { ws.send(JSON.stringify({ t: 'party', members: [] })); } catch {} }
  }

  wss.on('connection', (ws, req) => {
    conns.add(ws);
    ws.isAlive = true;
    ws.player = null;
    ws.specId = null;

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
      for (const [, q] of queues) { const i = q.indexOf(ws); if (i > -1) q.splice(i, 1); }
      if (ws.player) leaveParty(ws, true);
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
              fighter: validFighter(user.fighter, tr),
              skin: String(user.skin || 'default'),
              tag: String(user.tag || ''),
              emotes: parseEmotes(user.emotes),
              partyLeader: null
            };
            ws.send(JSON.stringify({ t: 'welcome', uname: user.uname, trophies: tr,
              fighter: ws.player.fighter, coins: user.coins || 0 }));
            for (const [mode, q] of queues) {
              if (q.includes(ws)) ws.send(JSON.stringify({ t: 'queued', cd: lobbyCd.get(mode), n: q.length, mode }));
            }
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
          const mode = MODE_KEYS.includes(msg.mode) ? msg.mode : 'solo';
          for (const [k, q] of queues) { const i = q.indexOf(ws); if (i > -1) q.splice(i, 1); }
          // Une party file en file d'attente ENSEMBLE (même match, même équipe en duo/trio)
          const lid = ws.player.partyLeader;
          const group = lid ? partyMembers(lid) : [ws];
          for (const c of group) {
            if (!c.player) continue;
            if (!queues.get(mode).includes(c)) queues.get(mode).push(c);
            try { c.send(JSON.stringify({ t: 'queued', cd: lobbyCd.get(mode), n: queues.get(mode).length, mode, fighter: c.player.fighter })); } catch {}
          }
          maybeLobby(mode);
          break;
        }
        case 'leave': {
          for (const [, q] of queues) { const i = q.indexOf(ws); if (i > -1) q.splice(i, 1); }
          if (match) match.releaseHuman(ws);
          ws.send(JSON.stringify({ t: 'ok' }));
          break;
        }
        case 'in': {
          const u = match && ws.player && match.unitByConn(ws);
          if (!u || u.dead) return;
          u.in.mx = clampN(msg.mx); u.in.my = clampN(msg.my);
          u.in.ax = clampN(msg.ax); u.in.ay = clampN(msg.ay);
          if (u.in.ax === 0 && u.in.ay === 0) { u.in.ax = 1; }
          u.in.ad = clampAd(msg.ad);
          u.in.s = msg.s ? 1 : 0;
          break;
        }
        case 'g': {
          const u = match && ws.player && match.unitByConn(ws);
          if (u && !u.dead) u.in.g = 1;
          break;
        }
        // Spectateur : suit l'unité `id` (vision + caméra calculées depuis elle)
        case 'spec': {
          if (!match || !ws.player) return;
          const u = match.unit(Number(msg.id) | 0);
          ws.specId = u && !u.dead && u.human !== ws ? u.id : null;
          break;
        }
        case 'emote': {
          const u = match && ws.player && match.unitByConn(ws);
          if (u && !u.dead) match.pushEmote(u, msg.i);
          break;
        }
        case 'tag': {
          const u = match && ws.player && match.unitByConn(ws);
          if (u && !u.dead) match.pushTag(u);
          break;
        }
        // ---- Grenade (duel) : lancer du type sélectionné ----
        case 'n': {
          const u = match && ws.player && match.unitByConn(ws);
          if (u && !u.dead && !u.downed) {
            const ax = clampN(msg.ax), ay = clampN(msg.ay);
            if (ax || ay) match.throwGrenade(u, Math.atan2(ay, ax), clampAd(msg.ad));
          }
          break;
        }
        case 'gsel': {
          const u = match && ws.player && match.unitByConn(ws);
          if (u) match.selectGrenade(u, String(msg.k || ''));
          break;
        }
        // ---- Cache-cache : transformation du chercheur en bot ----
        case 'disg': {
          const u = match && ws.player && match.unitByConn(ws);
          if (u) match.disguise(u);
          break;
        }
        // ---- Party entre amis ----
        case 'party_invite': {
          if (!ws.player) return;
          const target = findConnByUname(String(msg.uname || ''));
          if (!target || target === ws) { ws.send(JSON.stringify({ t: 'party_err', error: 'OFFLINE' })); break; }
          if (target.player.partyLeader) { ws.send(JSON.stringify({ t: 'party_err', error: 'IN_PARTY' })); break; }
          const myMembers = ws.player.partyLeader ? partyMembers(ws.player.partyLeader) : [ws];
          if (myMembers.length >= 3) { ws.send(JSON.stringify({ t: 'party_err', error: 'FULL' })); break; }
          target.send(JSON.stringify({ t: 'party_inv', from: ws.player.uname }));
          break;
        }
        case 'party_accept': {
          if (!ws.player) return;
          const leader = findConnByUname(String(msg.uname || ''));
          if (!leader || !leader.player) { ws.send(JSON.stringify({ t: 'party_err', error: 'OFFLINE' })); break; }
          if (leader === ws) break;
          const lid = leader.player.partyLeader || leader.player.userId;
          if (ws.player.partyLeader) leaveParty(ws, true);
          if (!parties.has(lid)) parties.set(lid, new Set([leader]));
          const set = parties.get(lid);
          if (set.size >= 3) { ws.send(JSON.stringify({ t: 'party_err', error: 'FULL' })); break; }
          leader.player.partyLeader = lid;
          ws.player.partyLeader = lid;
          set.add(ws);
          sendPartyTo([...set]);
          break;
        }
        case 'party_leave': {
          leaveParty(ws);
          break;
        }
        case 'ping': ws.send(JSON.stringify({ t: 'pong' })); break;
      }
    });
  });

  const clampN = v => { const n = Number(v); return isFinite(n) ? Math.max(-1.5, Math.min(1.5, n)) : 0; };
  const clampAd = v => { const n = Number(v); return isFinite(n) ? Math.max(0, Math.min(1, n)) : 0.55; };
  const parseEmotes = (raw) => {
    try {
      const arr = typeof raw === 'string' ? JSON.parse(raw || '[]') : (raw || []);
      return Array.isArray(arr) ? arr.slice(0, 4).map(String).filter(id => CATALOG.emotes.some(e => e.id === id)) : [];
    } catch { return []; }
  };

  /** fighter valide ET débloqué pour ce total de trophées (sinon null → refus). */
  function validFighter(id, trophies) {
    const f = FIGHTERS.find(x => x.id === id);
    return (f && trophies >= f.trophies) ? f.id : null;
  }

  // ---------- Files d'attente (une par mode) ----------
  function maybeLobby(mode) {
    const q = queues.get(mode);
    if (match || lobbyTimers.has(mode) || !q || q.length === 0) return;
    lobbyCd.set(mode, CFG.LOBBY_S);
    broadcastLobby(mode);
    const timer = setInterval(() => {
      lobbyCd.set(mode, lobbyCd.get(mode) - 1);
      const qq = queues.get(mode).filter(c => c.readyState === 1);
      queues.set(mode, qq);
      if (qq.length === 0) { clearInterval(timer); lobbyTimers.delete(mode); lobbyCd.set(mode, 0); return; }
      if (lobbyCd.get(mode) <= 0) { clearInterval(timer); lobbyTimers.delete(mode); startMatch(mode); }
      else broadcastLobby(mode);
    }, 1000);
    lobbyTimers.set(mode, timer);
  }

  function broadcastLobby(mode) {
    const payload = JSON.stringify({ t: 'lobby', cd: lobbyCd.get(mode), n: queues.get(mode).length, mode });
    for (const c of queues.get(mode)) if (c.readyState === 1) c.send(payload);
  }

  /** Cosmétiques frais d'un humain (skin/tag/emotes + ses dessins en BDD). */
  async function cosmeticsFor(userId) {
    try {
      const rows = await db.query('SELECT skin, tag, emotes FROM users WHERE id = ?', [userId]);
      const u = rows[0] || {};
      const dr = await db.query('SELECT id, data FROM drawings WHERE user_id = ?', [userId]);
      return {
        skin: String(u.skin || 'default'),
        tag: String(u.tag || ''),
        emotes: parseEmotes(u.emotes),
        drawings: dr
      };
    } catch { return { skin: 'default', tag: '', emotes: [], drawings: [] }; }
  }

  // ---------- Démarrage d'un match ----------
  async function startMatch(mode) {
    const q = queues.get(mode);
    const group = q.slice();
    queues.set(mode, []);
    const M = MODES[mode];
    const humans = [];
    for (const c of group) {
      if (c.readyState !== 1 || !c.player) continue;
      const cos = c.player.userId ? await cosmeticsFor(c.player.userId) : { skin: 'default', tag: '', emotes: [], drawings: [] };
      humans.push({
        userId: c.player.userId, uname: c.player.uname, human: c, isBot: false,
        fighter: c.player.fighter || 'ranger',
        party: c.player.partyLeader || null,
        skin: cos.skin, tag: cos.tag, emotes: cos.emotes, drawings: cos.drawings
      });
    }
    if (!humans.length) return;
    matchId++;
    // DUEL : toujours la grande carte dédiée ; sinon carte tirée au sort parmi
    // les cartes publiées (défaut : bunker original)
    const mapDef = mode === 'duel'
      ? buildDuelMap()
      : (mapPool[Math.floor(Math.random() * mapPool.length)] || buildDefaultMap());
    match = new Match(matchId, humans, mapDef, mode);
    console.log(`[game] Match #${matchId} [${M.label}] — ${humans.length} humain(s) + ${match.units.length - humans.length} bots — carte « ${match.mapDef.name} »`);

    const used = new Set(humans.map(h => h.uname));
    let ni = 0;
    const roster = match.units.map(u => {
      if (u.isBot) {
        const base = BOT_NAMES[ni++ % BOT_NAMES.length];
        let name = base, k = 1;
        while (used.has(name)) name = `${base}-${k++}`;
        u.uname = name;
        used.add(name);
      }
      const h = humans.find(x => x.uname === u.uname && x.userId === u.userId);
      return {
        id: u.id, uname: u.uname, bot: u.isBot, color: u.colorIdx, fighter: u.fighter,
        team: u.team,
        skin: h ? describeCosmetic('skin', h.skin, h.drawings) : { k: 'none' },
        tag: h ? describeCosmetic('tag', h.tag, h.drawings) : { k: 'none' },
        emotes: h ? h.emotes.slice(0, 4) : []
      };
    });
    // CACHE-CACHE : roster ANONYMISÉ par destinataire — le chercheur ne doit pas
    // savoir quel « prop » est le joueur caché. Skin unique pour tous.
    const PROP_SKIN = { k: 'prop' };
    const rosterFor = (viewer) => {
      if (mode !== 'prophunt') return roster;
      return roster.map(r => {
        const u = match.unit(r.id);
        let name = 'PROP';
        if (r.id === viewer.id) name = r.uname;                       // moi
        else if (u && u.role === 'seeker' && viewer.role !== 'seeker') name = 'CHERCHEUR';
        return { ...r, uname: name, bot: r.id !== viewer.id ? true : r.bot,
          skin: PROP_SKIN, tag: { k: 'none' }, emotes: [] };
      });
    };
    const payload = {
      t: 'match',
      id: matchId,
      mode: {
        key: mode, label: M.label, teamSize: M.teamSize, respawn: M.respawn,
        killTarget: M.killTarget, timeS: M.timeS,
        rounds: M.rounds || 0, shots: M.shots || 0,
        downed: DOWNED_MODES.includes(mode)
      },
      map: {
        world: match.mapDef.world,
        center: match.cx,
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
        zoneStartS: M.zone ? CFG.ZONE_START_S : 0,
        cubeHp: CFG.CUBE_HP, cubeDmgPct: CFG.CUBE_DMG_PCT,
        grenRange: CFG.GRENADE.range, downedTimeS: CFG.DOWN_TIME_S
      },
      roster,
      colors: UNIT_COLORS
    };
    for (const u of match.units) {
      if (!u.human) continue;
      const r = rosterFor(u);
      const idx = r.findIndex(x => x.id === u.id);
      u.human.send(JSON.stringify({ ...payload, roster: r,
        you: { id: u.id, spawn: idx, color: u.colorIdx,
          fighter: u.fighter, team: u.team, role: u.role || '',
          shots: u.shots || 0 } }));
    }

    let snapTick = 0;
    matchTimer = setInterval(() => {
      try {
        match.tick(TICK_MS / 1000);
        if (++snapTick % SNAP_EVERY === 0) {
          const evs = match.takeEvents();
          for (const u of match.units) {
            if (!u.human || u.human.readyState !== 1) continue;
            const viewer = match.viewerFor(u, u.human.specId);
            const data = JSON.stringify(match.snapshotFor(viewer, evs));
            u.human.send(data);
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
    const mode = m.mode;
    const ranking = m.results.ranking;
    const perConn = new Map();
    const winner = m.units.find(u => u.id === m.results.winnerId);
    let mid = 0;
    try {
      const ins = await db.query(
        `INSERT INTO matches (mode, started_at, ended_at, winner_id, winners) VALUES (?,?,?,?,?) RETURNING id`,
        [mode, nowIso(), nowIso(), winner && winner.userId ? winner.userId : null,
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
          [win, u.kills, u.deaths, gains.xp, gains.coins,
           gains.trophies, gains.trophies, gains.xp, u.userId]);
        if (mid) {
          await db.query(
            `INSERT INTO match_players (match_id, user_id, uname, is_bot, kills, deaths, damage, cubes, rank, survived_s, won)
             VALUES (?,?,?,0,?,?,?,?,?,?,?)`,
            [mid, u.userId, u.uname, u.kills, u.deaths, Math.round(u.dmgDealt), u.cubes, u.rank,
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
        t: 'end', mode, results: ranking,
        you: { id: u.id, gains: perConn.get(u.human) || null, trophies: newTrophies,
          unlocked: newTrophies === null ? [] : unlockedIds(newTrophies), ...me }
      }));
    }
    match = null;
    for (const k of MODE_KEYS) maybeLobby(k);
  }

  // Keepalive : tue les connexions mortes (Render coupe les WS idle)
  setInterval(() => {
    for (const c of conns) {
      if (!c.isAlive) { try { c.terminate(); } catch {} continue; }
      c.isAlive = false;
      try { c.ping(); } catch {}
    }
  }, 30000);

  return { wss, state: () => ({
    queues: Object.fromEntries(MODE_KEYS.map(k => [k, queues.get(k).length])),
    match: match ? match.id : null
  }) };
}
