// src/net.js — Client WebSocket du jeu : connexion, file d'attente (par mode),
// entrées, grenades (duel), transformation (cache-cache), emotes/tags, party.
export class Net {
  constructor() {
    this.ws = null;
    this.on = {};            // callbacks par type de message
    this.token = null;
    this.open = false;
    this.emotes = [];        // emotes équipées (envoyées au HUD au démarrage du match)
  }
  onMsg(type, fn) { this.on[type] = fn; }

  connect(token) {
    this.token = token;
    return new Promise((resolve, reject) => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${proto}://${location.host}/ws`);
      this.ws = ws;
      let settled = false;
      const done = (fn, v) => { if (!settled) { settled = true; fn(v); } };
      const to = setTimeout(() => done(reject, new Error('WS_TIMEOUT')), 10000);
      ws.onopen = () => {
        ws.send(JSON.stringify({ t: 'hello', token: token || null }));
      };
      ws.onmessage = (ev) => {
        let m; try { m = JSON.parse(ev.data); } catch { return; }
        if (m.t === 'welcome') { clearTimeout(to); this.open = true; done(resolve, m); return; }
        if (m.t === 'auth_err') { clearTimeout(to); done(reject, new Error('AUTH')); }
        const cb = this.on[m.t];
        if (cb) cb(m);
      };
      ws.onclose = () => {
        this.open = false;
        clearTimeout(to);
        done(reject, new Error('WS_CLOSED'));
        const cb = this.on.close;
        if (cb) cb();
      };
      ws.onerror = () => { clearTimeout(to); done(reject, new Error('WS_ERROR')); };
    });
  }

  send(obj) { if (this.open && this.ws.readyState === 1) this.ws.send(JSON.stringify(obj)); }
  queue(fighter, mode) { this.send({ t: 'queue', fighter: fighter || undefined, mode: mode || 'solo' }); }
  setFighter(id) { this.send({ t: 'fighter', id }); }
  leave() { this.send({ t: 'leave' }); }
  input(mx, my, ax, ay, s, ad) { this.send({ t: 'in', mx, my, ax, ay, s: s ? 1 : 0, ad: ad || 0.55 }); }
  superReq() { this.send({ t: 'g' }); }
  grenade(ax, ay, ad) { this.send({ t: 'n', ax, ay, ad: ad || 0.55 }); }
  grenadeSel(k) { this.send({ t: 'gsel', k }); }
  disguise() { this.send({ t: 'disg' }); }
  emote(i) { this.send({ t: 'emote', i }); }
  tag() { this.send({ t: 'tag' }); }
  close() { try { this.ws && this.ws.close(); } catch {} this.open = false; }
}
