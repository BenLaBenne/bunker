// server/game/GameServer.js — Matchmaking + relais WebSocket : UNE file par mode
// (1v1 / 2v2 / 3v3 / 4v4 + variantes GRENADES ONLY), compte à rebours,
// remplissage par des bots, PARTIES entre amis (invitations WS → même équipe),
// diffusion de snapshots 15 Hz FILTRÉS PAR VISION (buissons + fumigènes),
// grenades ({t:'n'}), emotes, tags, spectateur avec choix du joueur observé,
// sauvegarde des résultats en BDD. Les CAPACITÉS (couleur + stats) partent
// dans le payload de match ; les mises à jour de textures admin sont poussées.
import { WebSocketServer } from 'ws';
import { db } from '../db/index.js';
import { getUserByToken } from '../auth.js';
import { Match } from './Match.js';
import { CFG, MODES, DEFAULT_MODE, UNIT_COLORS, BOT_NAMES } from './const.js';
import { CAPACITIES, capacityById, unlockedIds } from './capacities.js';
import { buildDefaultMap, buildDuelMap, finalizeMap } from './map.js';
import { CATALOG, describeCosmetic } from './shop.js';
import { runtime } from './state.js';

const TICK_MS = Math.round(1000 / CFG.TICK_HZ);
const SNAP_EVERY = Math.round(CFG.TICK_HZ / CFG.SNAP_HZ);
const nowIso = () => new Date().toISOString();
const MODE_KEYS = Object.keys(MODES);
const PARTY_MAX = 4;                      // 4v4 : une party complète une équipe

export function startGameServer(httpServer) {
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });
  const conns = new Set();
  const queues = new Map(MODE_KEYS.map(k => [k, []]));      // mode → [ws]
  const lobbyTimers = new Map();                            // mode → timer
  const lobbyCd = new Map(MODE_KEYS.map(k => [k, 0]));
  const parties = new Map();                                // leaderId → Set(ws)
  // PARTIES SIMULTANÉES : plusieurs matchs tournent en parallèle (un état + un
  // timer par match). Cliquer JOUER ne dépend plus d'aucune partie en cours.
  const matches = new Set();                                // matchs actifs
  const MAX_CONCURRENT = 10;                                // garde-fou CPU (Render free)
  let matchId = 0;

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
          // (données obsolètes, JSON vide…) on l'ignore, le bunker défaut reste.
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
  // ---- Textures admin modifiées : demande aux clients de recharger ----
  runtime.broadcastTextures = () => {
    const payload = JSON.stringify({ t: 'texupd' });
    for (const c of conns) { try { if (c.readyState === 1) c.send(payload); } catch {} }
  };
  // ---- Présence : usernames connectés (badge « en ligne » des amis) ----
  runtime.onlineUnames = () =>
    [...conns].filter(c => c.readyState === 1 && c.player).map(c => c.player.uname);

  const findConnByUname = (uname) =>
    [...conns].find(c => c.readyState === 1 && c.player && c.player.uname === uname) || null;

  function partyMembers(leaderId) {
    const set = parties.get(leaderId);
    return set ? [...set].filter(c => c.readyState === 1) : [];
  }
  function sendPartyTo(wsList) {
    // members = objets riches : le dock du menu affiche chaque allié AVEC ses
    // cosmétiques (descripteur autonome : preset OU dessin personnalisé) + CHAPEAU.
    const members = wsList.map(c => {
      const cos = c.player.cos || {};
      const dr = Array.isArray(cos.drawings) ? cos.drawings : [];
      return {
        uname: c.player.uname,
        cap: c.player.cap || 'fusion',
        capColor: capacityById(c.player.cap).color,
        skin: describeCosmetic('skin', cos.skin || c.player.skin || 'default', dr),
        hat: describeCosmetic('hat', cos.hat || c.player.hat || 'none', dr),
        tags: (Array.isArray(cos.tags) && cos.tags.length ? cos.tags : [cos.tag || c.player.tag || ''])
          .filter(Boolean).slice(0, 5).map(t => describeCosmetic('tag', t, dr))
      };
    });
    const leaderConn = wsList.find(c => c.player.partyLeader === c.player.userId);
    const payload = JSON.stringify({ t: 'party',
      members, names: members.map(m => m.uname),
      leader: leaderConn ? leaderConn.player.uname : null });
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
      if (ws.match) ws.match.releaseHuman(ws);
    });
    ws.on('error', () => {});

    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      switch (msg.t) {
        case 'hello': {
          const token = String(msg.token || cookieToken || '');
          getUserByToken(token).then(async user => {
            if (!user) { ws.send(JSON.stringify({ t: 'auth_err' })); ws.close(); return; }
            const tr = user.trophies || 0;
            ws.player = {
              userId: user.id, uname: user.uname, trophies: tr,
              cap: validCap(user.fighter, tr),
              skin: String(user.skin || 'default'),
              hat: String(user.hat || 'none'),
              tag: String(user.tag || ''),
              emotes: parseEmotes(user.emotes),
              partyLeader: null
            };
            // Cosmétiques complets (skin/tag/5 emotes/5 tags + dessins) — servis
            // aux aperçus du menu (dock personnage + alliés) via le message party.
            try { ws.player.cos = await cosmeticsFor(user.id); } catch { ws.player.cos = null; }
            ws.send(JSON.stringify({ t: 'welcome', uname: user.uname, trophies: tr,
              cap: ws.player.cap, coins: user.coins || 0 }));
            for (const [mode, q] of queues) {
              if (q.includes(ws)) ws.send(JSON.stringify({ t: 'queued', cd: lobbyCd.get(mode), n: q.length, mode }));
            }
          }).catch(() => ws.close());
          break;
        }
        case 'cap': {
          // Changement de capacité avant le départ de la partie
          if (!ws.player) return;
          const id = validCap(String(msg.id || ''), ws.player.trophies);
          if (!id) { ws.send(JSON.stringify({ t: 'cap_err', error: 'LOCKED' })); return; }
          ws.player.cap = id;
          ws.send(JSON.stringify({ t: 'cap_ok', cap: id }));
          break;
        }
        case 'queue': {
          if (!ws.player) return;
          if (msg.cap) {
            const id = validCap(String(msg.cap), ws.player.trophies);
            if (id) ws.player.cap = id;
          }
          const mode = MODE_KEYS.includes(msg.mode) ? msg.mode : DEFAULT_MODE;
          for (const [k, q] of queues) { const i = q.indexOf(ws); if (i > -1) q.splice(i, 1); }
          // Une party file en file d'attente ENSEMBLE (même match, même équipe)
          const lid = ws.player.partyLeader;
          const group = lid ? partyMembers(lid) : [ws];
          for (const c of group) {
            if (!c.player) continue;
            if (!queues.get(mode).includes(c)) queues.get(mode).push(c);
            try { c.send(JSON.stringify({ t: 'queued', cd: lobbyCd.get(mode), n: queues.get(mode).length, mode, cap: c.player.cap })); } catch {}
          }
          maybeLobby(mode);
          break;
        }
        case 'leave': {
          for (const [, q] of queues) { const i = q.indexOf(ws); if (i > -1) q.splice(i, 1); }
          if (ws.match) { ws.match.releaseHuman(ws); ws.match = null; }
          ws.send(JSON.stringify({ t: 'ok' }));
          break;
        }
        case 'in': {
          const m = ws.match;
          const u = m && ws.player && m.unitByConn(ws);
          if (!u || u.dead) return;
          u.in.mx = clampN(msg.mx); u.in.my = clampN(msg.my);
          u.in.ax = clampN(msg.ax); u.in.ay = clampN(msg.ay);
          if (u.in.ax === 0 && u.in.ay === 0) { u.in.ax = 1; }
          u.in.ad = clampAd(msg.ad);
          u.in.s = msg.s ? 1 : 0;
          break;
        }
        case 'g': {
          const m = ws.match;
          const u = m && ws.player && m.unitByConn(ws);
          if (u && !u.dead) u.in.g = 1;
          break;
        }
        // Spectateur : suit l'unité `id` (vision + caméra calculées depuis elle)
        case 'spec': {
          const m = ws.match;
          if (!m || !ws.player) return;
          const u = m.unit(Number(msg.id) | 0);
          ws.specId = u && !u.dead && u.human !== ws ? u.id : null;
          break;
        }
        case 'emote': {
          const m = ws.match;
          const u = m && ws.player && m.unitByConn(ws);
          if (u && !u.dead) m.pushEmote(u, msg.i);
          break;
        }
        case 'tag': {
          const m = ws.match;
          const u = m && ws.player && m.unitByConn(ws);
          if (u && !u.dead) m.pushTag(u);
          break;
        }
        // ---- Grenade : lancer du type sélectionné (loot ou GRENADES ONLY) ----
        case 'n': {
          const m = ws.match;
          const u = m && ws.player && m.unitByConn(ws);
          if (u && !u.dead && !u.downed) {
            const ax = clampN(msg.ax), ay = clampN(msg.ay);
            if (ax || ay) m.throwGrenade(u, Math.atan2(ay, ax), clampAd(msg.ad));
          }
          break;
        }
        case 'gsel': {
          const m = ws.match;
          const u = m && ws.player && m.unitByConn(ws);
          if (u) m.selectGrenade(u, String(msg.k || ''));
          break;
        }
        // ---- Party entre amis ----
        case 'party_invite': {
          if (!ws.player) return;
          const target = findConnByUname(String(msg.uname || ''));
          if (!target || target === ws) { ws.send(JSON.stringify({ t: 'party_err', error: 'OFFLINE' })); break; }
          if (target.player.partyLeader) { ws.send(JSON.stringify({ t: 'party_err', error: 'IN_PARTY' })); break; }
          const myMembers = ws.player.partyLeader ? partyMembers(ws.player.partyLeader) : [ws];
          if (myMembers.length >= PARTY_MAX) { ws.send(JSON.stringify({ t: 'party_err', error: 'FULL' })); break; }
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
          if (set.size >= PARTY_MAX) { ws.send(JSON.stringify({ t: 'party_err', error: 'FULL' })); break; }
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
      return Array.isArray(arr) ? arr.slice(0, 5).map(String).filter(id => CATALOG.emotes.some(e => e.id === id)) : [];
    } catch { return []; }
  };
  // Tags équipés (5 max) — presets du catalogue ou créations « c:<id> ».
  const parseTags = (raw) => {
    try {
      const arr = typeof raw === 'string' ? JSON.parse(raw || '[]') : (raw || []);
      return Array.isArray(arr) ? arr.slice(0, 5).map(String)
        .filter(id => id && (id.startsWith('c:') || CATALOG.tags.some(t => t.id === id))) : [];
    } catch { return []; }
  };

  /** Capacité valide ET débloquée pour ce total de trophées (sinon null → refus). */
  function validCap(id, trophies) {
    const c = CAPACITIES.find(x => x.id === id);
    return (c && trophies >= c.trophies) ? c.id : null;
  }

  // ---------- Files d'attente (une par mode) ----------
  function maybeLobby(mode) {
    const q = queues.get(mode);
    // PLUS de blocage par une partie en cours : plusieurs matchs tournent en
    // parallèle (garde-fou CPU uniquement). Un lobby par mode à la fois.
    if (matches.size >= MAX_CONCURRENT || lobbyTimers.has(mode) || !q || q.length === 0) return;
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

  /** Cosmétiques frais d'un humain (skin/tags/emotes + ses dessins en BDD). */
  async function cosmeticsFor(userId) {
    try {
      const rows = await db.query('SELECT skin, hat, tag, tags, emotes FROM users WHERE id = ?', [userId]);
      const u = rows[0] || {};
      const dr = await db.query('SELECT id, data FROM drawings WHERE user_id = ?', [userId]);
      // Migration douce : si la liste de tags est vide mais qu'un tag seul existe.
      const tags = parseTags(u.tags);
      if (!tags.length && u.tag) tags.push(String(u.tag));
      return {
        skin: String(u.skin || 'default'),
        hat: String(u.hat || 'none'),
        tag: String(u.tag || ''),
        tags: tags.slice(0, 5),
        emotes: parseEmotes(u.emotes),
        drawings: dr
      };
    } catch { return { skin: 'default', hat: 'none', tag: '', tags: [], emotes: [], drawings: [] }; }
  }

  // ---------- Démarrage d'un match (PLUSIEURS en parallèle) ----------
  async function startMatch(mode) {
    const q = queues.get(mode);
    const group = q.slice();
    queues.set(mode, []);
    const M = MODES[mode];
    const humans = [];
    for (const c of group) {
      if (c.readyState !== 1 || !c.player) continue;
      const cos = c.player.userId ? await cosmeticsFor(c.player.userId)
        : { skin: 'default', hat: 'none', tag: '', tags: [], emotes: [], drawings: [] };
      humans.push({
        userId: c.player.userId, uname: c.player.uname, human: c, isBot: false,
        cap: c.player.cap || capacityById('fusion').id,
        party: c.player.partyLeader || null,
        skin: cos.skin, hat: cos.hat, tag: cos.tag, tags: cos.tags, emotes: cos.emotes, drawings: cos.drawings
      });
    }
    if (!humans.length) return;
    matchId++;
    // 1v1 (+ grenades) : toujours la grande carte dédiée « Colisée » ; sinon
    // carte tirée au sort parmi les cartes publiées (défaut : bunker original)
    const mapDef = mode.startsWith('1v1')
      ? buildDuelMap()
      : (mapPool[Math.floor(Math.random() * mapPool.length)] || buildDefaultMap());
    const match = new Match(matchId, humans, mapDef, mode);
    matches.add(match);
    console.log(`[game] Match #${matchId} [${M.label}] — ${humans.length} humain(s) + ${match.units.length - humans.length} bots — carte « ${match.mapDef.name} » (${matches.size} actif(s))`);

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
        id: u.id, uname: u.uname, bot: u.isBot, color: u.colorIdx, cap: u.cap,
        capColor: u.C.color,
        team: u.team,
        skin: h ? describeCosmetic('skin', h.skin, h.drawings) : { k: 'none' },
        hat: h ? describeCosmetic('hat', h.hat, h.drawings) : { k: 'none' },
        tag: h ? describeCosmetic('tag', h.tag, h.drawings) : { k: 'none' },
        tags: h ? (h.tags || []).slice(0, 5).map(t => describeCosmetic('tag', t, h.drawings)) : [],
        emotes: h ? h.emotes.slice(0, 5) : []
      };
    });
    const payload = {
      t: 'match',
      id: matchId,
      // Constantes de gameplay dont le client a besoin (zone, grenades, buissons)
      cfg: {
        zoneStartS: CFG.ZONE_START_S,
        grenRange: CFG.GRENADE.range,
        bushRevealR: CFG.BUSH_REVEAL_R
      },
      mode: {
        key: mode, label: M.label, teamSize: M.teamSize,
        timeS: M.timeS, grenOnly: !!M.grenOnly, downed: true
      },
      map: {
        world: match.mapDef.world,
        center: match.cx,
        name: match.mapDef.name,
        walls: match.mapDef.walls,
        bushes: match.mapDef.bushes,
        crates: match.crates.map(c => ({ id: c.id, x: c.x, y: c.y })),
        // SPAWNS DE CE match (îlots compacts par équipe) — jamais la liste
        // générique de la carte, partagée entre parties simultanées.
        spawns: (match.spawnPos && match.spawnPos.length) ? match.spawnPos : match.mapDef.spawns
      },
      capacities: CAPACITIES,               // stats complètes : source unique serveur
      roster,
      colors: UNIT_COLORS
    };
    for (const u of match.units) {
      if (!u.human) continue;
      const idx = roster.findIndex(x => x.id === u.id);
      u.human.send(JSON.stringify({ ...payload,
        you: { id: u.id, spawn: idx, color: u.colorIdx,
          cap: u.cap, capColor: u.C.color, team: u.team } }));
      u.human.match = match;                    // routage des messages vers CE match
    }

    let snapTick = 0;
    const timer = setInterval(() => {
      try {
        match.tick(TICK_MS / 1000);
        if (++snapTick % SNAP_EVERY === 0) {
          const evs = match.takeEvents();
          for (const u of match.units) {
            if (!u.human || u.human.readyState !== 1) continue;
            const viewer = match.viewerFor(u, u.human.specId);
            const data = JSON.stringify(match.snapshotFor(viewer, evs, u.dead));
            u.human.send(data);
          }
        }
        if (match.state === 'end') {
          clearInterval(timer);
          endMatch(match);
        }
      } catch (err) {
        console.error('[game] tick error', err);
      }
    }, TICK_MS);
  }

  // ---------- Fin de match : gains + BDD (JAMAIS d'exception non gérée —
  // une erreur BDD ne doit pas casser la libération du match) ----------
  async function endMatch(m) {
    const match = m;
    const mode = match.mode;
    const ranking = match.results.ranking;
    const perConn = new Map();
    const winner = match.units.find(u => u.id === match.results.winnerId);
    let mid = 0;
    try {   // enveloppe TOUTE la fin de match
    try {
      const ins = await db.query(
        `INSERT INTO matches (mode, started_at, ended_at, winner_id, winners) VALUES (?,?,?,?,?) RETURNING id`,
        [mode, nowIso(), nowIso(), winner && winner.userId ? winner.userId : null,
         JSON.stringify(ranking.slice(0, 3).map(r => r.uname))]);
      mid = ins[0].id;
    } catch (err) { console.error('[game] persist match error', err); }
    for (const u of match.units) {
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
    // Nouveau total de trophées → nouvelles capacités débloquées ?
    for (const u of m.units) {
      if (!u.human || u.human.readyState !== 1) continue;
      const me = ranking.find(r => r.id === u.id) || {};
      let newTrophies = null;
      try {
        const rows = await db.query('SELECT trophies FROM users WHERE id = ?', [u.userId]);
        newTrophies = rows[0] ? rows[0].trophies : null;
      } catch {}
      u.human.send(JSON.stringify({
        t: 'end', mode, results: ranking, teams: m.results.teams || [],
        you: { id: u.id, gains: perConn.get(u.human) || null, trophies: newTrophies,
          unlocked: newTrophies === null ? [] : unlockedIds(newTrophies), ...me }
      }));
    }
    // Libère le match : les connexions ne lui appartiennent plus, il quitte
    // l'ensemble des matchs actifs — les files d'attente continuent leur vie.
    matches.delete(m);
    for (const c of conns) { if (c.match === m) c.match = null; }
    for (const k of MODE_KEYS) maybeLobby(k);
  } catch (err) { console.error('[game] endMatch error', err); }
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
    matches: [...matches].map(x => x.id),
    active: matches.size
  }) };
}
