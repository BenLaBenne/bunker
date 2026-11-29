// server/routes.js — API HTTP : auth simple (uname & pword), santé, paramètres,
// route des Trophées (fighters débloqués + sélection), BOUTIQUE (skins, emotes,
// tags + dessins personnalisés), NEWS et AMIS.
import { Router } from 'express';
import { db } from './db/index.js';
import { hashPassword, verifyPassword, createSession, destroySession, setSessionCookie,
         clearSessionCookie, requireAuth, publicUser, validateUname, validatePassword } from './auth.js';
import { FIGHTERS, unlockedIds } from './game/fighters.js';
import { CATALOG, itemById, validateDrawing, CUSTOM_COST, CUSTOM_LIMIT } from './game/shop.js';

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
  r.get('/meta', (_req, res) => res.json({ ok: true, name: 'BUNKER', version: 4 }));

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
        `INSERT INTO users (uname, password_hash, is_admin, created_at, last_login) VALUES (?,?,?,?,?) RETURNING id`,
        [uname, hash, isFirst ? 1 : 0, now(), now()]);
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

  // ---------- Route des Trophées ----------
  // Liste complète des fighters + état de déblocage selon les trophées du joueur.
  r.get('/fighters', requireAuth, (req, res) => {
    const tr = req.user.trophies || 0;
    const unlocked = unlockedIds(tr);
    res.json({
      fighters: FIGHTERS.map(f => ({
        id: f.id, name: f.name, role: f.role, trophies: f.trophies, color: f.color,
        hp: f.hp, speed: f.speed, ammo: f.ammo, reload: f.reload,
        attack: { kind: f.attack.kind, name: f.attack.name, dmg: f.attack.dmg, range: f.attack.range,
          effect: f.attack.effect || null },
        super: { kind: f.super.kind, name: f.super.name, desc: f.super.desc, effect: f.super.effect || null },
        desc: f.desc, unlocked: unlocked.includes(f.id)
      })),
      unlocked, selected: req.user.fighter || 'ranger', trophies: tr
    });
  });

  // Sélection du fighter (persistée — utilisée au prochain match).
  r.post('/fighter', requireAuth, async (req, res) => {
    try {
      const id = String(req.body?.fighter || '');
      const tr = req.user.trophies || 0;
      const f = FIGHTERS.find(x => x.id === id);
      if (!f) return res.status(400).json({ error: 'BAD_FIGHTER' });
      if (tr < f.trophies) return res.status(403).json({ error: 'FIGHTER_LOCKED', needed: f.trophies });
      await db.query('UPDATE users SET fighter = ? WHERE id = ?', [id, req.user.id]);
      res.json({ ok: true, fighter: id });
    } catch (err) { console.error('[fighter]', err); res.status(500).json({ error: 'SERVER_ERROR' }); }
  });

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

  // ================= BOUTIQUE =================
  r.get('/shop', requireAuth, async (req, res) => {
    try {
      const rows = await db.query('SELECT coins, skin, tag, emotes, inventory FROM users WHERE id = ?', [req.user.id]);
      const u = rows[0] || {};
      const drawings = await db.query(
        'SELECT id, kind, name, data, created_at FROM drawings WHERE user_id = ? ORDER BY id DESC', [req.user.id]);
      res.json({
        coins: u.coins || 0,
        owned: jsonArr(u.inventory),
        equipped: {
          skin: String(u.skin || 'default'),
          tag: String(u.tag || ''),
          emotes: jsonArr(u.emotes).slice(0, 4)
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
      const slot = kind === 'emote' ? Math.max(0, Math.min(3, Number(req.body?.slot) | 0)) : null;
      const rows = await db.query('SELECT skin, tag, emotes, inventory FROM users WHERE id = ?', [req.user.id]);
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
      } else if (kind === 'tag') {
        if (id !== '' && !itemById('tag', id) && !customOk(id)) return res.status(400).json({ error: 'BAD_ITEM' });
        await db.query('UPDATE users SET tag = ? WHERE id = ?', [id, req.user.id]);
        res.json({ ok: true, equipped: { tag: id } });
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
          const list = others.filter(Boolean).slice(0, 4);
          await db.query('UPDATE users SET emotes = ? WHERE id = ?', [JSON.stringify(list), req.user.id]);
          return res.json({ ok: true, equipped: { emotes: list } });
        }
        if (emotes.includes(id)) return res.status(409).json({ error: 'ALREADY_EQUIPPED' });
        if (emotes.length >= 4) return res.status(400).json({ error: 'SLOTS_FULL' });
        const list = [...emotes, id];
        await db.query('UPDATE users SET emotes = ? WHERE id = ?', [JSON.stringify(list), req.user.id]);
        res.json({ ok: true, equipped: { emotes: list } });
      } else if (kind === 'emote_remove') {
        const list = jsonArr(u.emotes).filter(e => e !== id);
        await db.query('UPDATE users SET emotes = ? WHERE id = ?', [JSON.stringify(list), req.user.id]);
        res.json({ ok: true, equipped: { emotes: list } });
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

  // ================= AMIS =================
  r.get('/friends', requireAuth, async (req, res) => {
    try {
      const me = req.user.id;
      // Demandes reçues (l'autre a émis vers moi) + émises + amis acceptés
      const rows = await db.query(
        `SELECT u.id, u.uname, f.status, 1 AS mine
         FROM friends f JOIN users u ON u.id = f.friend_id
         WHERE f.user_id = ?
         UNION
         SELECT u.id, u.uname, f.status, 0 AS mine
         FROM friends f JOIN users u ON u.id = f.user_id
         WHERE f.friend_id = ?`, [me, me]);
      res.json({
        friends: rows.map(f => ({
          id: f.id, uname: f.uname, status: String(f.status),
          mine: !!Number(f.mine)          // true = demande émise par moi
        }))
      });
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
        // Demande croisée → acceptation directe
        await db.query("UPDATE friends SET status = 'accepted' WHERE user_id = ? AND friend_id = ?",
          [target.id, req.user.id]);
        await db.query("UPDATE friends SET status = 'accepted' WHERE user_id = ? AND friend_id = ?",
          [req.user.id, target.id]);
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
      await db.query("UPDATE friends SET status = 'accepted' WHERE user_id = ? AND friend_id = ?", [req.user.id, fid]);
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
