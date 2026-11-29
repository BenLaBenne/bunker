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
  fighters: () => get('/api/fighters'),
  selectFighter: (fighter) => post('/api/fighter', { fighter })
};
