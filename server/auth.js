// server/auth.js — Auth simple : uname + pword, bcryptjs, sessions en BDD
// (cookie httpOnly bk_session). Compatible avec la base existante.
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { db } from './db/index.js';
import { env } from './env.js';

const now = () => new Date().toISOString();
const COOKIE = 'bk_session';

export function hashPassword(plain) { return bcrypt.hash(plain, 10); }
export function verifyPassword(plain, hash) { return bcrypt.compare(plain, hash); }

/** uname : 3-16 caractères alphanumériques + _ . - */
export function validateUname(u) {
  return typeof u === 'string' && /^[a-zA-Z0-9_.\-]{3,16}$/.test(u);
}
/** pword : 4-72 caractères, pas vide. */
export function validatePassword(p) {
  return typeof p === 'string' && p.length >= 4 && p.length <= 72;
}

export async function createSession(userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + env.SESSION_DAYS * 86400000).toISOString();
  await db.query('INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?,?,?,?)',
    [token, userId, now(), expires]);
  return token;
}

export async function destroySession(token) {
  if (token) await db.query('DELETE FROM sessions WHERE id = ?', [token]);
}

export async function getUserByToken(token) {
  if (!token) return null;
  const rows = await db.query(
    `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.id = ? AND s.expires_at > ?`, [token, now()]);
  return rows[0] || null;
}

function cookieOptions(req) {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http');
  const secure = proto.includes('https');
  return `Path=/; HttpOnly; SameSite=Lax; Max-Age=${env.SESSION_DAYS * 86400}${secure ? '; Secure' : ''}`;
}

export function setSessionCookie(res, req, token) {
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; ${cookieOptions(req)}`);
}
export function clearSessionCookie(res, req) {
  res.setHeader('Set-Cookie', `${COOKIE}=; ${cookieOptions(req).replace(/Max-Age=\d+/, 'Max-Age=0')}`);
}

/** Express middleware : parse le cookie et charge req.user. */
export async function attachUser(req, _res, next) {
  const cookies = Object.fromEntries(
    String(req.headers.cookie || '').split(';').map(p => {
      const i = p.indexOf('=');
      return i === -1 ? ['', ''] : [p.slice(0, i).trim(), decodeURIComponent(p.slice(i + 1).trim())];
    }).filter(([k]) => k)
  );
  req.sessionToken = cookies[COOKIE] || null;
  try { req.user = await getUserByToken(req.sessionToken); } catch { req.user = null; }
  next();
}

export function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'AUTH_REQUIRED' });
  if (req.user.banned) return res.status(403).json({ error: 'BANNED' });
  next();
}

/** Profil public (aucun hash). `settings` conserve les paramètres du client,
 *  `skin`/`tag`/`emotes` les cosmétiques équipés de la boutique.
 *  `cap` = capacité sélectionnée (colonne interne `fighter`, conservée en BDD). */
export function publicUser(u) {
  if (!u) return null;
  let settings = {};
  try { settings = typeof u.settings === 'string' ? JSON.parse(u.settings || '{}') : (u.settings || {}); } catch {}
  let emotes = [];
  try { emotes = typeof u.emotes === 'string' ? JSON.parse(u.emotes || '[]') : (u.emotes || []); } catch {}
  let tags = [];
  try { tags = typeof u.tags === 'string' ? JSON.parse(u.tags || '[]') : (u.tags || []); } catch {}
  if (!Array.isArray(tags) || !tags.length) tags = u.tag ? [String(u.tag)] : [];   // compat ancien champ
  const cap = u.fighter || 'fusion';
  return {
    id: u.id, uname: u.uname, is_admin: !!u.is_admin,
    level: u.level || 1, xp: u.xp || 0, trophies: u.trophies || 0,
    cap,
    fighter: cap,                                   // compat ancien client
    wins: u.wins || 0, kills: u.kills || 0, deaths: u.deaths || 0, matches: u.matches || 0,
    coins: u.coins || 0, settings,
    skin: String(u.skin || 'default'), tag: String(u.tag || ''),
    tags: tags.slice(0, 5),
    emotes: Array.isArray(emotes) ? emotes.slice(0, 5) : []
  };
}
