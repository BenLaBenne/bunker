// src/api.js — Appels HTTP d'authentification (cookies de session inclus).
async function post(path, body) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(body || {})
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'SERVER_ERROR'), { code: data.error, status: res.status });
  return data;
}
async function get(path) {
  const res = await fetch(path, { credentials: 'same-origin' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'SERVER_ERROR'), { code: data.error, status: res.status });
  return data;
}

export const api = {
  register: (uname, pword) => post('/api/auth/register', { uname, pword }),
  login: (uname, pword) => post('/api/auth/login', { uname, pword }),
  logout: () => post('/api/auth/logout'),
  me: () => get('/api/me'),
  saveSettings: (settings) => post('/api/settings', { settings }),
  // ---- Capacités (route des Trophées) ----
  capacities: () => get('/api/capacities'),
  selectCapacity: (capacity) => post('/api/capacity', { capacity }),
  // ---- Textures admin (lecture publique pour l'application client) ----
  textures: () => get('/api/textures'),
  // ---- Boutique (skins, emotes, tags + dessins personnalisés) ----
  shop: () => get('/api/shop'),
  shopBuy: (kind, id) => post('/api/shop/buy', { kind, id }),
  shopEquip: (kind, id, slot) => post('/api/shop/equip', { kind, id, slot }),
  shopCustom: (kind, name, data) => post('/api/shop/custom', { kind, name, data }),
  shopDeleteDrawing: (id) => post(`/api/shop/custom/${id}/delete`),
  // ---- News & amis ----
  news: () => get('/api/news'),
  friends: () => get('/api/friends'),
  friendAdd: (uname) => post('/api/friends', { uname }),
  friendAccept: (id) => post(`/api/friends/${id}/accept`),
  friendRemove: (id) => post(`/api/friends/${id}/remove`),
  // ---- Admin (is_admin = 1) ----
  adminUsers: () => get('/api/admin/users'),
  adminSetBan: (id, banned) => post(`/api/admin/users/${id}/ban`, { banned }),
  adminSetAdmin: (id, is_admin) => post(`/api/admin/users/${id}/admin`, { is_admin }),
  adminSetTrophies: (id, trophies) => post(`/api/admin/users/${id}/trophies`, { trophies }),
  adminCapacities: () => get('/api/admin/capacities'),
  adminSaveCapacity: (capacity) => post('/api/admin/capacities', { capacity }),
  adminDeleteCapacity: (id) => post(`/api/admin/capacities/${id}/delete`),
  adminMaps: () => get('/api/admin/maps'),
  adminDefaultMap: () => get('/api/admin/defaultmap'),
  adminMap: (id) => get(`/api/admin/maps/${id}`),
  adminSaveMap: (map) => post('/api/admin/maps', { map }),
  adminPublishMap: (id, published) => post(`/api/admin/maps/${id}/publish`, { published }),
  adminDeleteMap: (id) => post(`/api/admin/maps/${id}/delete`),
  adminTextures: () => get('/api/admin/textures'),
  adminSaveTexture: (key, data) => post('/api/admin/textures', { key, data }),
  adminResetTexture: (key) => post(`/api/admin/textures/${key}/reset`),
  adminNews: () => get('/api/admin/news'),
  adminPostNews: (title, body) => post('/api/admin/news', { title, body }),
  adminDeleteNews: (id) => post(`/api/admin/news/${id}/delete`)
};
