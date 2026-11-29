// src/main.js — Boot : Pixi, écrans, réseau, scène de jeu. Point d'entrée unique.
import { api } from './api.js';
import { Net } from './net.js';
import { Menu } from './ui/Menu.js';
import { HUD } from './ui/HUD.js';
import { Renderer } from './game/Renderer.js';
import { makeTextures } from './game/textures.js';
import { GameScene } from './game/GameScene.js';
import { Controls } from './game/Controls.js';
import { FX } from './game/fx.js';
import { sfx } from './audio.js';

const $ = (id) => document.getElementById(id);

async function boot() {
  // ---- Settings (localStorage + serveur) ----
  const settings = Object.assign(
    { controls: 'auto', quality: 'auto', sound: true, vibrate: true },
    JSON.parse(localStorage.getItem('bunker_settings') || '{}')
  );
  const isTouch = ('ontouchstart' in window) && window.matchMedia('(pointer: coarse)').matches;
  const mobileMode = settings.controls === 'mobile' || (settings.controls === 'auto' && isTouch);

  // ---- Pixi ----
  const app = new PIXI.Application();
  await app.init({
    background: 0x16191f,
    antialias: false,
    resolution: settings.quality === 'low' ? 1 : Math.min(window.devicePixelRatio || 1, 2),
    autoDensity: true,
    powerPreference: 'high-performance',
    resizeTo: window
  });
  $('game').appendChild(app.canvas);

  const tex = makeTextures(app);
  const renderer = new Renderer(app, tex);
  const fx = new FX(renderer.layers, tex);
  renderer.resize(window.innerWidth, window.innerHeight);

  const controls = new Controls();
  controls.setMobile(mobileMode);
  controls.bind(app.canvas);
  sfx.enabled = settings.sound !== false;

  const net = new Net();
  const hud = new HUD($('hud'), {
    onFire: (down) => { controls.fireButton(down); if (down) scene.flashAim(); },
    onSuper: () => controls.superButton(),
    onQuit: () => leaveMatch(),
    onContinue: () => finishMatch()
  });
  const scene = new GameScene(app, renderer, fx, hud, controls, net, settings);
  const menu = new Menu({
    onSubmit: async (mode, uname, pword) => {
      const data = mode === 'login' ? await api.login(uname, pword) : await api.register(uname, pword);
      user = data.user;
      menu.setUser(user);
      menu.showMain();
      if (user.settings && Object.keys(user.settings).length) {
        Object.assign(settings, user.settings);
        menu.applySettings(settings);
        sfx.enabled = settings.sound !== false;
        const m = settings.controls === 'mobile' || (settings.controls === 'auto' && isTouch);
        controls.setMobile(m);
        hud.setMobile(m);
        applyQuality();
      }
      menu.toast(`Bienvenue ${user.uname} !`);
    },
    onPlay: () => startQueue(),
    onLogout: async () => { await api.logout().catch(() => {}); user = null; menu.showAuth(); },
    onCancelQueue: () => { net.leave(); menu.showMain(); },
    onSettings: (s) => {
      Object.assign(settings, s);
      localStorage.setItem('bunker_settings', JSON.stringify(s));
      sfx.enabled = s.sound !== false;
      const m = s.controls === 'mobile' || (s.controls === 'auto' && isTouch);
      controls.setMobile(m);
      hud.setMobile(m);
      applyQuality();
      api.saveSettings(s).catch(() => {});
      menu.toast('Paramètres enregistrés');
    }
  });
  menu.applySettings(settings);

  let user = null;
  let queued = false;
  let matchActive = false;

  function applyQuality() {
    const q = settings.quality === 'low' ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    if (app.renderer.resolution !== q) {
      app.renderer.resolution = q;
      app.renderer.resize(window.innerWidth, window.innerHeight);
    }
  }

  // ---- Boucle ----
  app.ticker.add((t) => {
    const dt = Math.min(0.05, t.deltaMS / 1000);
    scene.tick(dt);
  });

  window.addEventListener('resize', () => {
    renderer.resize(window.innerWidth, window.innerHeight);
  });

  // ---- Réseau ----
  net.onMsg('lobby', (m) => { if (queued) menu.updateQueue(m.cd, m.n); });
  net.onMsg('match', (m) => {
    queued = false;
    matchActive = true;
    menu.hideQueue();
    menu.showMain();
    $('screen-main').hidden = true;
    scene.start(m);
  });
  net.onMsg('auth_err', () => {
    net.close();
    menu.showAuth('SESSION_EXPIRÉE');
  });
  net.onMsg('close', () => {
    if (matchActive && !scene.endShown) {
      menu.toast('Connexion perdue');
      scene.stop();
      hud.hide();
      $('screen-main').hidden = false;
      menu.showMain();
    }
    matchActive = false;
    queued = false;
  });

  async function ensureConnected() {
    if (net.open) return;
    menu.toast('Connexion au serveur…');
    try {
      await net.connect(null);
    } catch (e) {
      if (e && e.message === 'AUTH') { menu.showAuth('SESSION_EXPIRÉE'); return; }
      // une seule relance (réveil Render)
      await new Promise(r => setTimeout(r, 4000));
      try { await net.connect(null); }
      catch { menu.showErr('NETWORK'); return; }
    }
  }

  async function startQueue() {
    menu.showQueue(0, 1);
    await ensureConnected();
    if (!net.open) { menu.showMain(); return; }
    queued = true;
    net.queue();
  }

  function leaveMatch() {
    net.leave();
    finishMatch();
  }

  function finishMatch() {
    scene.stop();
    hud.hideEnd();
    hud.hide();
    matchActive = false;
    $('screen-main').hidden = false;
    menu.showMain();
    api.me().then(({ user: u }) => { user = u; menu.setUser(u); }).catch(() => {});
  }

  // ---- Boot auth ----
  try {
    const { user: u } = await api.me();
    user = u;
    menu.setUser(u);
    menu.showMain();
    if (u.settings && Object.keys(u.settings).length) {
      Object.assign(settings, u.settings);
      menu.applySettings(settings);
      const m = settings.controls === 'mobile' || (settings.controls === 'auto' && isTouch);
      controls.setMobile(m);
      hud.setMobile(m);
      applyQuality();
    }
  } catch {
    menu.showAuth();
  }

  // PWA
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
}

boot().catch(err => {
  console.error(err);
  document.body.insertAdjacentHTML('beforeend',
    '<div style="position:fixed;inset:0;display:flex;align-items:center;justify-content:center;color:#fff;background:#16191f;font-family:Arial">Erreur de chargement — recharge la page</div>');
});
