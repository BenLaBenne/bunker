// server/routes.js — API HTTP OXIDE v2 : auth simple (uname & pword), santé,
// paramètres, route des Trophées (CAPACITÉS débloquées + sélection), BOUTIQUE
// (skins, emotes, tags + dessins personnalisés), textures admin publiques,
// NEWS et AMIS (corrigés : sans doublons, présence en ligne, acceptation
// robuste dans les deux sens).
import { Router } from 'express';
import { db } from './db/index.js';
import { hashPassword, verifyPassword, createSession, destroySession, setSessionCookie,
         clearSessionCookie, requireAuth, publicUser, validateUname, validatePassword } from './auth.js';
import { CAPACITIES, unlockedIds } from './game/capacities.js';
import { CATALOG, itemById, validateDrawing, CUSTOM_COST, CUSTOM_LIMIT } from './game/shop.js';
import { runtime } from './game/state.js';

const now = () => new Date().toISOString();
/** Rate-limit mémoire très simple (fenêtre glissante par IP+route). */
const hits = new Map();
function limit(max, windowMs) {
  return (req, res, next) => {
    const key = `${req.ip}:${req.path}`;
    const t = Date.now();
    const arr = (hits.get(key) || []).filter(ts => t - ts < windowMs);
    if (arr.length >= max) return res.status(429).json({ error: 'RATE_LIMITED' });
    arr.push(t); hits.set(key, arr);
    next();
  };
}

const parseJson = (s, dflt) => { try { return typeof s === 'string' ? JSON.parse(s) : s; } catch { return dflt; } };
const jsonArr = (s) => { const v = parseJson(s, []); return Array.isArray(v) ? v : []; };

export function apiRoutes() {
  const r = Router();

  r.get('/health', (_req, res) => res.json({ ok: true, time: Date.now() }));
  r.get('/meta', (_req, res) => res.json({ ok: true, name: 'OXIDE', version: 8, modes: ['1v1', '2v2', '3v3', '4v4', '1v1g', '2v2g', '3v3g', '4v4g'] }));

  // ---------- DIAGNOSTIC BDD (temporaire, métadonnées uniquement) ----------
  r.get('/dbdiag', async (_req, res) => {
    const probe = {};
    for (const t of ['users', 'sessions', 'matches', 'match_players', 'fighters',
      'maps', 'drawings', 'news', 'friends', 'textures']) {
      try {
        const rows = await db.query(`SELECT COUNT(*) AS c FROM ${t}`);
        probe[t] = { ok: true, n: Number(rows[0].c) };
      } catch (e) {
        probe[t] = { ok: false, code: e.code || null, msg: String(e.message || e).slice(0, 200) };
      }
    }
    let tables = null;
    try {
      tables = (await db.query(
        `SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema()`))
        .map(r => r.table_name || r.tablename);
    } catch (e) { tables = 'ERR: ' + String(e.message || e).slice(0, 160); }
    let fcols = null;
    try {
      fcols = (await db.query(
        `SELECT column_name, data_type FROM information_schema.columns
         WHERE table_schema = current_schema() AND table_name = 'friends'`))
        .map(r => `${r.column_name}:${r.data_type}`);
    } catch (e) { fcols = 'ERR: ' + String(e.message || e).slice(0, 160); }
    res.json({ dialect: db.dialect, tables, friendsColumns: fcols, probe });
  });

  // ---------- Auth (contrat conservé : uname & pword) ----------
  r.post('/auth/register', limit(12, 5 * 60000), async (req, res) => {
    try {
      const uname = String(req.body?.uname || '').trim();
      const pword = String(req.body?.pword || '');
      if (!validateUname(uname)) return res.status(400).json({ error: 'BAD_UNAME' });
      if (!validatePassword(pword)) return res.status(400).json({ error: 'BAD_PWORD' });
      const existing = await db.query('SELECT id FROM users WHERE uname = ?', [uname]);
      if (existing.length) return res.status(409).json({ error: 'UNAME_TAKEN' });
      const hash = await hashPassword(pword);
      const countRows = await db.query('SELECT COUNT(*) AS c FROM users');
      const isFirst = Number(countRows[0].c) === 0;
      const inserted = await db.query(
        `INSERT INTO users (uname, password_hash, is_admin, fighter, created_at, last_login) VALUES (?,?,?,?,?,?) RETURNING id`,
        [uname, hash, isFirst ? 1 : 0, 'fusion', now(), now()]);
      const userId = inserted[0].id;
      const token = await createSession(userId);
      setSessionCookie(res, req, token);
      const rows = await db.query('SELECT * FROM users WHERE id = ?', [userId]);
      res.json({ user: publicUser(rows[0]) });
    } catch (err) { console.error('[register]', err); res.status(500).json({ error: 'SERVER_ERROR' }); }
  });

  r.post('/auth/login', limit(15, 5 * 60000), async (req, res) => {
    try {
      const uname = String(req.body?.uname || '').trim();
      const pword = String(req.body?.pword || '');
      const rows = await db.query('SELECT * FROM users WHERE uname = ?', [uname]);
      const user = rows[0];
      if (!user) return res.status(401).json({ error: 'BAD_CREDENTIALS' });
      if (user.banned) return res.status(403).json({ error: 'BANNED' });
      const ok = await verifyPassword(pword, user.password_hash);
      if (!ok) return res.status(401).json({ error: 'BAD_CREDENTIALS' });
      await db.query('UPDATE users SET last_login = ? WHERE id = ?', [now(), user.id]);
      const token = await createSession(user.id);
      setSessionCookie(res, req, token);
      res.json({ user: publicUser(user) });
    } catch (err) { console.error('[login]', err); res.status(500).json({ error: 'SERVER_ERROR' }); }
  });

  r.post('/auth/logout', async (req, res) => {
    await destroySession(req.sessionToken);
    clearSessionCookie(res, req);
    res.json({ ok: true });
  });

  r.get('/me', requireAuth, (req, res) => res.json({ user: publicUser(req.user) }));

  // ---------- Route des Trophées : CAPACITÉS ----------
  // Liste complète des capacités + état de déblocage selon les trophées.
  // Le POUVOIR remplace la super (OXIDE v2) — l'attaque est identique pour tous.
  const sendCapacities = (req, res) => {
    const tr = req.user.trophies || 0;
    const unlocked = unlockedIds(tr);
    res.json({
      capacities: CAPACITIES.map(c => ({
        id: c.id, name: c.name, role: c.role, trophies: c.trophies, color: c.color,
        hp: c.hp, speed: c.speed, ammo: c.ammo, reload: c.reload,
        attack: { kind: c.attack.kind, name: c.attack.name, dmg: c.attack.dmg, range: c.attack.range,
          effect: c.attack.effect || null },
        power: c.power ? { ...c.power } : null,
        desc: c.desc, unlocked: unlocked.includes(c.id)
      })),
      unlocked, selected: req.user.fighter || 'fusion', trophies: tr
    });
  };
  r.get('/capacities', requireAuth, sendCapacities);
  r.get('/fighters', requireAuth, sendCapacities);          // compat ancien client

  // Sélection de la capacité (persistée — utilisée au prochain match).
  const pickCapacity = async (req, res) => {
    try {
      const id = String(req.body?.capacity || req.body?.fighter || '');
      const tr = req.user.trophies || 0;
      const c = CAPACITIES.find(x => x.id === id);
      if (!c) return res.status(400).json({ error: 'BAD_CAPACITY' });
      if (tr < c.trophies) return res.status(403).json({ error: 'CAPACITY_LOCKED', needed: c.trophies });
      await db.query('UPDATE users SET fighter = ? WHERE id = ?', [id, req.user.id]);
      res.json({ ok: true, capacity: id });
    } catch (err) { console.error('[capacity]', err); res.status(500).json({ error: 'SERVER_ERROR' }); }
  };
  r.post('/capacity', requireAuth, pickCapacity);
  r.post('/fighter', requireAuth, pickCapacity);            // compat ancien client

  // ---------- Paramètres du joueur (contrôles PC/mobile, sons…) ----------
  r.post('/settings', requireAuth, async (req, res) => {
    try {
      const s = req.body?.settings;
      if (!s || typeof s !== 'object' || Array.isArray(s)) return res.status(400).json({ error: 'BAD_SETTINGS' });
      const json = JSON.stringify(s).slice(0, 2000);
      await db.query('UPDATE users SET settings = ? WHERE id = ?', [json, req.user.id]);
      res.json({ ok: true });
    } catch (err) { console.error('[settings]', err); res.status(500).json({ error: 'SERVER_ERROR' }); }
  });

  // ================= TEXTURES ADMIN (lecture publique) =================
  // Les overrides appliqués au boot du client : { key: {tint?, w?, h?, pal?, px?} }
  r.get('/textures', async (_req, res) => {
    try {
      const rows = await db.query('SELECT key, data FROM textures');
      const out = {};
      for (const row of rows) {
        const d = parseJson(row.data, null);
        if (d && typeof d === 'object') out[row.key] = d;
      }
      res.json({ textures: out });
    } catch (err) { console.error('[textures]', err); res.status(500).json({ error: 'SERVER_ERROR' }); }
  });

  // ================= BOUTIQUE =================
  r.get('/shop', requireAuth, async (req, res) => {
    try {
      const rows = await db.query('SELECT coins, skin, hat, tag, tags, emotes, inventory FROM users WHERE id = ?', [req.user.id]);
      const u = rows[0] || {};
      const drawings = await db.query(
        'SELECT id, kind, name, data, created_at FROM drawings WHERE user_id = ? ORDER BY id DESC', [req.user.id]);
      const emotes = jsonArr(u.emotes).slice(0, 5);
      // Tags : liste équipée (5 max) ; compat : migration douce depuis `tag` seul.
      let tags = jsonArr(u.tags).slice(0, 5);
      if (!tags.length && u.tag) tags = [String(u.tag)];
      res.json({
        coins: u.coins || 0,
        owned: jsonArr(u.inventory),
        equipped: {
          skin: String(u.skin || 'default'),
          hat: String(u.hat || 'none'),
          tag: tags[0] || '',
          tags,
          emotes
        },
        drawings: drawings.map(d => {
          let data = null;
          try { data = JSON.parse(d.data); } catch {}
          return { id: d.id, kind: d.kind, name: d.name, data, created_at: d.created_at };
        }),
        catalog: CATALOG,
        customCost: CUSTOM_COST, customLimit: CUSTOM_LIMIT
      });
    } catch (err) { console.error('[shop]', err); res.status(500).json({ error: 'SERVER_ERROR' }); }
  });

  r.post('/shop/buy', requireAuth, async (req, res) => {
    try {
      const kind = String(req.body?.kind || '');
      const item = itemById(kind, String(req.body?.id || ''));
      if (!item) return res.status(400).json({ error: 'BAD_ITEM' });
      if (item.price <= 0) return res.status(400).json({ error: 'FREE_ITEM' });
      const rows = await db.query('SELECT coins, inventory FROM users WHERE id = ?', [req.user.id]);
      const u = rows[0];
      if (!u) return res.status(401).json({ error: 'AUTH_REQUIRED' });
      const owned = jsonArr(u.inventory);
      if (owned.includes(item.id)) return res.status(409).json({ error: 'ALREADY_OWNED' });
      const coins = u.coins || 0;
      if (coins < item.price) return res.status(402).json({ error: 'NOT_ENOUGH', price: item.price, coins });
      const inv = JSON.stringify([...owned, item.id]).slice(0, 4000);
      await db.query('UPDATE users SET coins = ?, inventory = ? WHERE id = ?',
        [coins - item.price, inv, req.user.id]);
      res.json({ ok: true, coins: coins - item.price, owned: [...owned, item.id] });
    } catch (err) { console.error('[shop/buy]', err); res.status(500).json({ error: 'SERVER_ERROR' }); }
  });

  r.post('/shop/equip', requireAuth, async (req, res) => {
    try {
      const kind = String(req.body?.kind || '');
      const id = String(req.body?.id || '');
      // Slots : 0..4 pour les EMOTES et les TAGS (5 équipables).
      const slot = (kind === 'emote' || kind === 'tag')
        ? Math.max(0, Math.min(4, Number(req.body?.slot) | 0)) : null;
      const rows = await db.query('SELECT skin, tag, tags, emotes, inventory FROM users WHERE id = ?', [req.user.id]);
      const u = rows[0];
      if (!u) return res.status(401).json({ error: 'AUTH_REQUIRED' });
      const owned = jsonArr(u.inventory);
      const drawings = await db.query('SELECT id FROM drawings WHERE user_id = ?', [req.user.id]);
      const customOk = (cid) => {
        const n = String(cid).startsWith('c:') ? Number(cid.slice(2)) : NaN;
        return Number.isInteger(n) && drawings.some(d => Number(d.id) === n);
      };
      if (kind === 'skin') {
        if (id !== 'default' && !itemById('skin', id) && !customOk(id)) return res.status(400).json({ error: 'BAD_ITEM' });
        await db.query('UPDATE users SET skin = ? WHERE id = ?', [id, req.user.id]);
        res.json({ ok: true, equipped: { skin: id } });
      } else if (kind === 'hat') {
        // CHAPEAU : un seul slot — id du catalogue ('none' = sans chapeau).
        if (!itemById('hat', id)) return res.status(400).json({ error: 'BAD_ITEM' });
        await db.query('UPDATE users SET hat = ? WHERE id = ?', [id, req.user.id]);
        res.json({ ok: true, equipped: { hat: id } });
      } else if (kind === 'tag') {
        if (id !== '' && !itemById('tag', id) && !customOk(id)) return res.status(400).json({ error: 'BAD_ITEM' });
        // Tag principal = premier slot de la liste (compat ancien champ `tag`).
        let tags = jsonArr(u.tags);
        if (!tags.length && u.tag) tags = [String(u.tag)];
        if (id === '' || tags.includes(id)) tags = tags.filter(t => t !== id);        // toggle : retire
        else if (tags.length >= 5) return res.status(400).json({ error: 'SLOTS_FULL' });
        else tags.push(id);
        await db.query('UPDATE users SET tags = ?, tag = ? WHERE id = ?',
          [JSON.stringify(tags.slice(0, 5)), tags[0] || '', req.user.id]);
        res.json({ ok: true, equipped: { tag: tags[0] || '', tags: tags.slice(0, 5) } });
      } else if (kind === 'emote') {
        const emotes = jsonArr(u.emotes);
        const target = itemById('emote', id);
        if (!target) return res.status(400).json({ error: 'BAD_ITEM' });
        // Les emotes du catalogue sont équipables librement (art gratuit du jeu) :
        // seules les positions sont persistées.
        if (slot !== null && slot !== undefined && !Number.isNaN(slot)) {
          const others = emotes.filter((e, i) => i !== slot && e !== id);
          while (others.length < slot) others.push('');
          others[slot] = id;
          const list = others.filter(Boolean).slice(0, 5);
          await db.query('UPDATE users SET emotes = ? WHERE id = ?', [JSON.stringify(list), req.user.id]);
          return res.json({ ok: true, equipped: { emotes: list } });
        }
        if (emotes.includes(id)) return res.status(409).json({ error: 'ALREADY_EQUIPPED' });
        if (emotes.length >= 5) return res.status(400).json({ error: 'SLOTS_FULL' });
        const list = [...emotes, id];
        await db.query('UPDATE users SET emotes = ? WHERE id = ?', [JSON.stringify(list), req.user.id]);
        res.json({ ok: true, equipped: { emotes: list } });
      } else if (kind === 'emote_remove') {
        const list = jsonArr(u.emotes).filter(e => e !== id);
        await db.query('UPDATE users SET emotes = ? WHERE id = ?', [JSON.stringify(list), req.user.id]);
        res.json({ ok: true, equipped: { emotes: list } });
      } else if (kind === 'tag_remove') {
        let tags = jsonArr(u.tags).filter(t => t !== id);
        await db.query('UPDATE users SET tags = ?, tag = ? WHERE id = ?',
          [JSON.stringify(tags.slice(0, 5)), tags[0] || '', req.user.id]);
        res.json({ ok: true, equipped: { tag: tags[0] || '', tags: tags.slice(0, 5) } });
      } else {
        return res.status(400).json({ error: 'BAD_KIND' });
      }
    } catch (err) { console.error('[shop/equip]', err); res.status(500).json({ error: 'SERVER_ERROR' }); }
  });

  // Dessin personnalisé (éditeur pixel client) : skin 24×24 ou tag 16×16.
  r.post('/shop/custom', requireAuth, async (req, res) => {
    try {
      const kind = String(req.body?.kind || '');
      if (kind !== 'skin' && kind !== 'tag') return res.status(400).json({ error: 'BAD_KIND' });
      const name = String(req.body?.name || '').trim().slice(0, 24) || (kind === 'skin' ? 'Mon skin' : 'Mon tag');
      const v = validateDrawing(kind, req.body?.data);
      if (!v.ok) return res.status(400).json({ error: v.error });
      const rows = await db.query('SELECT coins FROM users WHERE id = ?', [req.user.id]);
      const u = rows[0];
      if (!u) return res.status(401).json({ error: 'AUTH_REQUIRED' });
      const existing = await db.query(
        "SELECT COUNT(*) AS c FROM drawings WHERE user_id = ? AND kind = ?", [req.user.id, kind]);
      if (Number(existing[0].c) >= CUSTOM_LIMIT[kind]) return res.status(409).json({ error: 'LIMIT_REACHED' });
      const cost = CUSTOM_COST[kind];
      if ((u.coins || 0) < cost) return res.status(402).json({ error: 'NOT_ENOUGH', price: cost, coins: u.coins || 0 });
      await db.query('UPDATE users SET coins = ? WHERE id = ?', [(u.coins || 0) - cost, req.user.id]);
      const ins = await db.query(
        'INSERT INTO drawings (user_id, kind, name, data, created_at) VALUES (?,?,?,?,?) RETURNING id',
        [req.user.id, kind, name, JSON.stringify(v.data), now()]);
      res.json({ ok: true, id: 'c:' + ins[0].id, drawingId: ins[0].id, coins: (u.coins || 0) - cost });
    } catch (err) { console.error('[shop/custom]', err); res.status(500).json({ error: 'SERVER_ERROR' }); }
  });

  r.post('/shop/custom/:id/delete', requireAuth, async (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) return res.status(400).json({ error: 'BAD_ID' });
      const rows = await db.query('SELECT id, kind FROM drawings WHERE id = ? AND user_id = ?', [id, req.user.id]);
      if (!rows.length) return res.status(404).json({ error: 'NOT_FOUND' });
      await db.query('DELETE FROM drawings WHERE id = ?', [id]);
      // Déséquipe si le dessin supprimé était porté
      const u = (await db.query('SELECT skin, tag FROM users WHERE id = ?', [req.user.id]))[0] || {};
      if (u.skin === 'c:' + id) await db.query("UPDATE users SET skin = 'default' WHERE id = ?", [req.user.id]);
      if (u.tag === 'c:' + id) await db.query("UPDATE users SET tag = '' WHERE id = ?", [req.user.id]);
      res.json({ ok: true });
    } catch (err) { console.error('[shop/custom/del]', err); res.status(500).json({ error: 'SERVER_ERROR' }); }
  });

  // ================= NEWS =================
  r.get('/news', async (_req, res) => {
    try {
      const rows = await db.query('SELECT id, title, body, author, created_at FROM news ORDER BY id DESC LIMIT 30');
      res.json({ news: rows });
    } catch (err) { console.error('[news]', err); res.status(500).json({ error: 'SERVER_ERROR' }); }
  });

  // ================= AMIS (v2 : sans doublons, présence, acceptation robuste) =================
  r.get('/friends', requireAuth, async (req, res) => {
    try {
      const me = req.user.id;
      // Demandes émises (l'autre doit accepter) + reçues + amis acceptés.
      // Une paire peut avoir deux lignes (dans les deux sens) → dédupliquée :
      // le statut « accepted » gagne, sinon la demande reçue prime sur l'émise.
      const rows = await db.query(
        `SELECT u.id, u.uname, f.status, 1 AS mine
         FROM friends f JOIN users u ON u.id = f.friend_id
         WHERE f.user_id = ?
         UNION ALL
         SELECT u.id, u.uname, f.status, 0 AS mine
         FROM friends f JOIN users u ON u.id = f.user_id
         WHERE f.friend_id = ?`, [me, me]);
      const online = new Set(runtime.onlineUnames ? runtime.onlineUnames() : []);
      const byId = new Map();
      for (const f of rows) {
        const cur = byId.get(f.id);
        const incoming = !Number(f.mine);
        const rank = (st) => (st === 'accepted' ? 2 : incoming ? 1 : 0);
        if (!cur) {
          byId.set(f.id, { id: f.id, uname: f.uname, status: String(f.status),
            mine: !incoming, online: online.has(f.uname) });
        } else {
          if (rank(String(f.status)) > rank(cur.status)) {
            cur.status = String(f.status);
            cur.mine = cur.status === 'accepted' ? cur.mine : !incoming;
          }
          cur.online = online.has(cur.uname);
        }
      }
      res.json({ friends: [...byId.values()] });
    } catch (err) { console.error('[friends]', err); res.status(500).json({ error: 'SERVER_ERROR' }); }
  });

  r.post('/friends', requireAuth, async (req, res) => {
    try {
      const uname = String(req.body?.uname || '').trim();
      const rows = await db.query('SELECT id FROM users WHERE uname = ?', [uname]);
      const target = rows[0];
      if (!target) return res.status(404).json({ error: 'NO_SUCH_USER' });
      if (target.id === req.user.id) return res.status(400).json({ error: 'CANNOT_SELF' });
      const existing = await db.query(
        'SELECT * FROM friends WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)',
        [req.user.id, target.id, target.id, req.user.id]);
      if (existing.some(f => f.status === 'accepted')) return res.status(409).json({ error: 'ALREADY_FRIENDS' });
      const incoming = existing.find(f => f.user_id === target.id && f.friend_id === req.user.id);
      if (incoming) {
        // Demande croisée → acceptation directe (deux lignes à « accepted »)
        await db.query("UPDATE friends SET status = 'accepted' WHERE user_id = ? AND friend_id = ?",
          [target.id, req.user.id]);
        await db.query(`INSERT INTO friends (user_id, friend_id, status, created_at)
          VALUES (?,?, 'accepted', ?) ON CONFLICT (user_id, friend_id)
          DO UPDATE SET status = 'accepted'`, [req.user.id, target.id, now()]);
        return res.json({ ok: true, status: 'accepted' });
      }
      if (existing.length) return res.status(409).json({ error: 'PENDING' });
      await db.query('INSERT INTO friends (user_id, friend_id, status, created_at) VALUES (?,?,?,?)',
        [req.user.id, target.id, 'pending', now()]);
      res.json({ ok: true, status: 'pending' });
    } catch (err) { console.error('[friends/add]', err); res.status(500).json({ error: 'SERVER_ERROR' }); }
  });

  r.post('/friends/:id/accept', requireAuth, async (req, res) => {
    try {
      const fid = Number(req.params.id);
      const rows = await db.query(
        "SELECT * FROM friends WHERE user_id = ? AND friend_id = ? AND status = 'pending'", [fid, req.user.id]);
      if (!rows.length) return res.status(404).json({ error: 'NOT_FOUND' });
      await db.query("UPDATE friends SET status = 'accepted' WHERE user_id = ? AND friend_id = ?", [fid, req.user.id]);
      // Crée (ou met à jour) la ligne inverse pour un amitié parfaitement symétrique
      await db.query(`INSERT INTO friends (user_id, friend_id, status, created_at)
        VALUES (?,?, 'accepted', ?) ON CONFLICT (user_id, friend_id)
        DO UPDATE SET status = 'accepted'`, [req.user.id, fid, now()]);
      res.json({ ok: true });
    } catch (err) { console.error('[friends/accept]', err); res.status(500).json({ error: 'SERVER_ERROR' }); }
  });

  r.post('/friends/:id/remove', requireAuth, async (req, res) => {
    try {
      const fid = Number(req.params.id);
      await db.query('DELETE FROM friends WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)',
        [req.user.id, fid, fid, req.user.id]);
      res.json({ ok: true });
    } catch (err) { console.error('[friends/remove]', err); res.status(500).json({ error: 'SERVER_ERROR' }); }
  });

  return r;
}
