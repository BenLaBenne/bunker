// server/routes.js — API HTTP : auth simple (uname & pword) + santé + paramètres.
import { Router } from 'express';
import { db } from './db/index.js';
import { hashPassword, verifyPassword, createSession, destroySession, setSessionCookie,
         clearSessionCookie, requireAuth, publicUser, validateUname, validatePassword } from './auth.js';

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

export function apiRoutes() {
  const r = Router();

  r.get('/health', (_req, res) => res.json({ ok: true, time: Date.now() }));
  r.get('/meta', (_req, res) => res.json({ ok: true, name: 'BUNKER', version: 3 }));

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

  return r;
}
