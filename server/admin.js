// server/admin.js — Routes d'administration (is_admin = 1) : gestion des
// utilisateurs (ban / admin / trophées), CRUD des CAPACITÉS (BDD + roster
// live), CRUD des cartes de match (BDD + pool live), TEXTURES (toutes
// modifiables : teinte + pixel art) et news.
import { Router } from 'express';
import { db } from './db/index.js';
import { CAPACITIES, upsertCapacity, removeCapacity } from './game/capacities.js';
import { finalizeMap, buildDefaultMap } from './game/map.js';
import { TEXTURE_KEYS, textureDef, TEXTURE_DEFS } from './game/textures-def.js';
import { validateTexturePixels } from './game/shop.js';
import { runtime } from './game/state.js';

const nowIso = () => new Date().toISOString();
const idOf = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };

function requireAdmin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'AUTH_REQUIRED' });
  if (req.user.banned) return res.status(403).json({ error: 'BANNED' });
  if (!req.user.is_admin) return res.status(403).json({ error: 'ADMIN_REQUIRED' });
  next();
}

export function adminRoutes() {
  const r = Router();
  r.use(requireAdmin);

  // ================= UTILISATEURS =================
  r.get('/users', async (_req, res) => {
    try {
      const rows = await db.query(
        `SELECT id, uname, is_admin, banned, trophies, wins, kills, deaths, matches, coins,
                level, created_at, last_login FROM users ORDER BY id`);
      res.json({ users: rows.map(u => ({ ...u, is_admin: !!u.is_admin, banned: !!u.banned })) });
    } catch (err) { console.error('[admin/users]', err); res.status(500).json({ error: 'SERVER_ERROR' }); }
  });

  r.post('/users/:id/ban', async (req, res) => {
    try {
      const id = idOf(req.params.id);
      if (!id) return res.status(400).json({ error: 'BAD_ID' });
      if (id === req.user.id) return res.status(400).json({ error: 'CANNOT_SELF' });
      await db.query('UPDATE users SET banned = ? WHERE id = ?', [req.body?.banned ? 1 : 0, id]);
      res.json({ ok: true });
    } catch (err) { console.error('[admin/ban]', err); res.status(500).json({ error: 'SERVER_ERROR' }); }
  });

  r.post('/users/:id/admin', async (req, res) => {
    try {
      const id = idOf(req.params.id);
      if (!id) return res.status(400).json({ error: 'BAD_ID' });
      if (id === req.user.id) return res.status(400).json({ error: 'CANNOT_SELF' });
      await db.query('UPDATE users SET is_admin = ? WHERE id = ?', [req.body?.is_admin ? 1 : 0, id]);
      res.json({ ok: true });
    } catch (err) { console.error('[admin/mkadmin]', err); res.status(500).json({ error: 'SERVER_ERROR' }); }
  });

  r.post('/users/:id/trophies', async (req, res) => {
    try {
      const id = idOf(req.params.id);
      if (!id) return res.status(400).json({ error: 'BAD_ID' });
      const n = Math.round(Number(req.body?.trophies));
      const trophies = Number.isFinite(n) ? Math.max(0, Math.min(1000000, n)) : 0;
      await db.query('UPDATE users SET trophies = ? WHERE id = ?', [trophies, id]);
      res.json({ ok: true, trophies });
    } catch (err) { console.error('[admin/trophies]', err); res.status(500).json({ error: 'SERVER_ERROR' }); }
  });

  // ================= CAPACITÉS =================
  // Liste brute (toutes les stats) pour le formulaire d'édition admin.
  const listCapacities = async (_req, res) => {
    try {
      const rows = await db.query('SELECT * FROM fighters ORDER BY sort, id');
      const caps = rows.map(row => {
        let attack = {}, sup = {}, power = {};
        try { attack = JSON.parse(row.attack || '{}'); } catch {}
        try { sup = JSON.parse(row.super || '{}'); } catch {}
        try { power = JSON.parse(row.power || '{}'); } catch {}
        return { ...row, attack, super: sup, power };
      });
      res.json({ capacities: caps, active: CAPACITIES.map(c => c.id) });
    } catch (err) { console.error('[admin/capacities]', err); res.status(500).json({ error: 'SERVER_ERROR' }); }
  };
  r.get('/capacities', listCapacities);
  r.get('/fighters', listCapacities);                     // compat ancien client

  const saveCapacity = async (req, res) => {
    try {
      const out = await upsertCapacity(db, req.body?.capacity || req.body?.fighter);
      if (out.error) return res.status(400).json({ error: out.error });
      res.json({ ok: true, roster: CAPACITIES.map(c => c.id) });
    } catch (err) { console.error('[admin/capacity/save]', err); res.status(500).json({ error: 'SERVER_ERROR' }); }
  };
  r.post('/capacities', saveCapacity);
  r.post('/fighters', saveCapacity);                      // compat ancien client

  const deleteCapacity = async (req, res) => {
    try {
      const out = await removeCapacity(db, String(req.params.id || ''));
      if (out.error) return res.status(404).json({ error: out.error });
      res.json({ ok: true, roster: CAPACITIES.map(c => c.id) });
    } catch (err) { console.error('[admin/capacity/del]', err); res.status(500).json({ error: 'SERVER_ERROR' }); }
  };
  r.post('/capacities/:id/delete', deleteCapacity);
  r.post('/fighters/:id/delete', deleteCapacity);         // compat ancien client

  // ================= CARTES =================
  r.get('/maps', async (_req, res) => {
    try {
      const rows = await db.query('SELECT id, name, published, created_at, updated_at FROM maps ORDER BY id');
      res.json({ maps: rows.map(m => ({ ...m, published: !!m.published })) });
    } catch (err) { console.error('[admin/maps]', err); res.status(500).json({ error: 'SERVER_ERROR' }); }
  });

  r.get('/maps/:id', async (req, res) => {
    try {
      const id = idOf(req.params.id);
      if (!id) return res.status(400).json({ error: 'BAD_ID' });
      const rows = await db.query('SELECT * FROM maps WHERE id = ?', [id]);
      if (!rows.length) return res.status(404).json({ error: 'NOT_FOUND' });
      const m = rows[0];
      let data = {};
      try { data = JSON.parse(m.data || '{}'); } catch {}
      res.json({ map: { id: m.id, name: m.name, published: !!m.published, data } });
    } catch (err) { console.error('[admin/map/get]', err); res.status(500).json({ error: 'SERVER_ERROR' }); }
  });

  // Carte par défaut (modèle de départ pour l'éditeur)
  r.get('/defaultmap', async (_req, res) => {
    try {
      const m = buildDefaultMap();
      res.json({ map: { name: m.name, data: { world: m.world, walls: m.walls,
        bushes: m.bushes, crates: m.crates.map(c => ({ x: c.x, y: c.y, cubes: c.cubes })) } } });
    } catch (err) { console.error('[admin/defaultmap]', err); res.status(500).json({ error: 'SERVER_ERROR' }); }
  });

  r.post('/maps', async (req, res) => {
    try {
      const name = String(req.body?.map?.name || '').trim().slice(0, 32) || 'Carte';
      const data = req.body?.map?.data;
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return res.status(400).json({ error: 'BAD_MAP' });
      }
      // Validation canonique (bornes, bordures, caisses, spawns) avant stockage
      const norm = finalizeMap({ ...data, name });
      const json = JSON.stringify({ world: norm.world, walls: norm.walls, bushes: norm.bushes, crates: norm.crates });
      const id = idOf(req.body?.map?.id);
      if (id) {
        const upd = await db.query('UPDATE maps SET name = ?, data = ?, updated_at = ? WHERE id = ? RETURNING id',
          [name, json, nowIso(), id]);
        if (!upd.length) return res.status(404).json({ error: 'NOT_FOUND' });
      } else {
        await db.query('INSERT INTO maps (name, data, published, created_at, updated_at) VALUES (?,?,0,?,?)',
          [name, json, nowIso(), nowIso()]);
      }
      runtime.refreshMaps();
      res.json({ ok: true, walls: norm.walls.length, crates: norm.crates.length });
    } catch (err) { console.error('[admin/map/save]', err); res.status(500).json({ error: 'SERVER_ERROR' }); }
  });

  r.post('/maps/:id/publish', async (req, res) => {
    try {
      const id = idOf(req.params.id);
      if (!id) return res.status(400).json({ error: 'BAD_ID' });
      await db.query('UPDATE maps SET published = ?, updated_at = ? WHERE id = ?',
        [req.body?.published ? 1 : 0, nowIso(), id]);
      runtime.refreshMaps();
      res.json({ ok: true });
    } catch (err) { console.error('[admin/map/pub]', err); res.status(500).json({ error: 'SERVER_ERROR' }); }
  });

  r.post('/maps/:id/delete', async (req, res) => {
    try {
      const id = idOf(req.params.id);
      if (!id) return res.status(400).json({ error: 'BAD_ID' });
      await db.query('DELETE FROM maps WHERE id = ?', [id]);
      runtime.refreshMaps();
      res.json({ ok: true });
    } catch (err) { console.error('[admin/map/del]', err); res.status(500).json({ error: 'SERVER_ERROR' }); }
  });

  // ================= TEXTURES (TOUTES modifiables) =================
  r.get('/textures', async (_req, res) => {
    try {
      const rows = await db.query('SELECT key, data, updated_at FROM textures ORDER BY key');
      res.json({
        textures: rows.map(row => {
          let data = null;
          try { data = JSON.parse(row.data); } catch {}
          return { key: row.key, data, updated_at: row.updated_at };
        }),
        defs: TEXTURE_DEFS
      });
    } catch (err) { console.error('[admin/textures]', err); res.status(500).json({ error: 'SERVER_ERROR' }); }
  });

  r.post('/textures', async (req, res) => {
    try {
      const key = String(req.body?.key || '');
      const def = textureDef(key);
      if (!def) return res.status(400).json({ error: 'BAD_KEY' });
      let data = req.body?.data;
      if (!data || typeof data !== 'object') return res.status(400).json({ error: 'BAD_DATA' });
      const out = {};
      // Tint : '#rrggbb' ou null
      if (data.tint !== undefined && data.tint !== null && data.tint !== '') {
        const t = String(data.tint);
        if (/^#[0-9a-fA-F]{6}$/.test(t)) out.tint = t.toLowerCase();
        else return res.status(400).json({ error: 'BAD_TINT' });
      }
      // Pixel art : grille complète (taille imposée par la définition)
      if (data.px !== undefined) {
        if (!def.px) return res.status(400).json({ error: 'NO_PIXEL_GRID' });
        const v = validateTexturePixels({ w: def.px.w, h: def.px.h, pal: data.pal, px: data.px });
        if (!v.ok) return res.status(400).json({ error: v.error });
        out.w = v.data.w; out.h = v.data.h;
        out.pal = v.data.pal; out.px = v.data.px;
      }
      if (!Object.keys(out).length) return res.status(400).json({ error: 'EMPTY_OVERRIDE' });
      const json = JSON.stringify(out);
      if (json.length > 8192) return res.status(400).json({ error: 'TOO_BIG' });
      await db.query(
        `INSERT INTO textures (key, data, updated_at) VALUES (?,?,?)
         ON CONFLICT (key) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
        [key, json, nowIso()]);
      try { runtime.broadcastTextures(); } catch {}
      res.json({ ok: true, key, data: out });
    } catch (err) { console.error('[admin/textures/post]', err); res.status(500).json({ error: 'SERVER_ERROR' }); }
  });

  r.post('/textures/:key/reset', async (req, res) => {
    try {
      const key = String(req.params.key || '');
      if (!textureDef(key)) return res.status(400).json({ error: 'BAD_KEY' });
      await db.query('DELETE FROM textures WHERE key = ?', [key]);
      try { runtime.broadcastTextures(); } catch {}
      res.json({ ok: true });
    } catch (err) { console.error('[admin/textures/reset]', err); res.status(500).json({ error: 'SERVER_ERROR' }); }
  });

  // ================= NEWS =================
  r.get('/news', async (_req, res) => {
    try {
      const rows = await db.query('SELECT id, title, body, author, created_at FROM news ORDER BY id DESC LIMIT 50');
      res.json({ news: rows });
    } catch (err) { console.error('[admin/news]', err); res.status(500).json({ error: 'SERVER_ERROR' }); }
  });

  r.post('/news', async (req, res) => {
    try {
      const title = String(req.body?.title || '').trim().slice(0, 64);
      const body = String(req.body?.body || '').trim().slice(0, 2000);
      if (!title) return res.status(400).json({ error: 'BAD_TITLE' });
      const ins = await db.query(
        'INSERT INTO news (title, body, author, created_at) VALUES (?,?,?,?) RETURNING id',
        [title, body, String(req.user.uname || '').slice(0, 16), nowIso()]);
      const n = { id: ins[0].id, title, body, author: req.user.uname, created_at: nowIso() };
      // Notification en direct à tous les clients connectés
      try { runtime.broadcastNews(n); } catch {}
      res.json({ ok: true, news: n });
    } catch (err) { console.error('[admin/news/post]', err); res.status(500).json({ error: 'SERVER_ERROR' }); }
  });

  r.post('/news/:id/delete', async (req, res) => {
    try {
      const id = idOf(req.params.id);
      if (!id) return res.status(400).json({ error: 'BAD_ID' });
      await db.query('DELETE FROM news WHERE id = ?', [id]);
      res.json({ ok: true });
    } catch (err) { console.error('[admin/news/del]', err); res.status(500).json({ error: 'SERVER_ERROR' }); }
  });

  return r;
}
