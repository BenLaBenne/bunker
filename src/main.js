// src/main.js — Boot : Pixi, écrans, réseau, scène de jeu. Point d'entrée unique.
// Route des Trophées + sélection du fighter avant le départ de la partie.
import { api } from './api.js';
import { Net } from './net.js';
import { Menu } from './ui/Menu.js';
import { Admin } from './ui/Admin.js';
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
  // 'auto' → PC = souris+clavier (SANS joysticks) · mobile = joysticks BrawlStars
  const resolveMode = (val) => {
    if (val === 'joystick' || val === 'mobile') return 'joystick';
    if (val === 'pc' || val === 'mouse') return 'mouse';
    return isTouch ? 'joystick' : 'mouse';   // auto : selon l'appareil
  };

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
  controls.setMode(resolveMode(settings.controls), isTouch);
  controls.bind(app.canvas);
  sfx.enabled = settings.sound !== false;

  const net = new Net();
  const hud = new HUD($('hud'), {
    onQuit: () => leaveMatch(),
    onContinue: () => finishMatch(),
    onSpecPrev: () => scene && scene.spectateCycle(-1),
    onSpecNext: () => scene && scene.spectateCycle(1)
  });
  hud.attachControls(controls);
  const scene = new GameScene(app, renderer, fx, hud, controls, net, settings);

  let user = null;
  let fightersData = null;          // route des Trophées (fighters + déblocages)
  let queued = false;
  let matchActive = false;

  function applyMode() {
    controls.setMode(resolveMode(settings.controls), isTouch);
    hud.setControlsMode(controls.mode);   // pas de joysticks affichés en mode souris
    // En pleine partie : rafraîchit le rappel des touches sans attendre le match suivant
    if (scene && scene.active) {
      hud.setMobile(controls.isTouch);
      hud.setHint(!controls.isTouch ? (controls.mode === 'mouse'
        ? 'ZQSD déplacer · souris viser · clic maintenu tirer · clic droit / E = SUPER'
        : 'ZQSD déplacer · glisse sur TIR (ou clic droit) pour viser · Espace = tir auto · E = SUPER')
        : '');
    }
  }

  async function refreshFighters() {
    try {
      fightersData = await api.fighters();
      menu.setFighters(fightersData);
      return fightersData;
    } catch { return null; }
  }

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
        applyMode();
        applyQuality();
      }
      refreshFighters();
      menu.toast(`Bienvenue ${user.uname} !`);
    },
    onPlay: () => startQueue(),
    onTrophies: async () => {
      await refreshFighters();
      menu.renderTrophies();
      menu.showTrophies();
    },
    onFighterPick: (id) => {
      api.selectFighter(id).catch(() => {});
      if (net.open) net.setFighter(id);
      menu.toast('Fighter sélectionné : ' + id.toUpperCase());
    },
    onLogout: async () => {
      await api.logout().catch(() => {});
      user = null; fightersData = null;
      menu.showAuth();
    },
    onAdmin: () => admin.open(),
    onCancelQueue: () => { net.leave(); menu.showMain(); },
    onSettings: (s) => {
      Object.assign(settings, s);
      localStorage.setItem('bunker_settings', JSON.stringify(s));
      sfx.enabled = s.sound !== false;
      applyMode();
      applyQuality();
      api.saveSettings(s).catch(() => {});
      menu.toast('Paramètres enregistrés');
    }
  });
  menu.applySettings(settings);

  // ---- Panneau admin (is_admin = 1) : users, fighters, cartes + éditeur ----
  const admin = new Admin({
    toast: (m) => menu.toast(m),
    onExit: () => menu.showMain()
  });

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
  net.onMsg('fighter_ok', (m) => { /* confirmation serveur du fighter choisi */ });
  net.onMsg('fighter_err', () => {
    menu.toast('Fighter verrouillé — gagne des trophées pour le débloquer !');
    if (fightersData && user) { net.setFighter(user.fighter || 'ranger'); }
  });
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
    menu.showQueue(0, 1);           // sélection du fighter AVANT le départ
    await ensureConnected();
    if (!net.open) { menu.showMain(); return; }
    queued = true;
    net.queue(menu.selectedFighter);
  }

  function leaveMatch() {
    net.leave();
    finishMatch();
  }

  async function finishMatch() {
    scene.stop();
    hud.hideEnd();
    hud.hide();
    matchActive = false;
    $('screen-main').hidden = false;
    menu.showMain();
    try {
      const { user: u } = await api.me();
      user = u;
      menu.setUser(u);
    } catch {}
    const prev = fightersData ? fightersData.unlocked : null;
    const data = await refreshFighters();
    // Annonce des nouveaux fighters débloqués pendant le match
    if (data && prev && data.unlocked.length > prev.length) {
      const news = data.fighters.filter(f => data.unlocked.includes(f.id) && !prev.includes(f.id));
      if (news.length) menu.toast('NOUVEAU FIGHTER DÉBLOQUÉ : ' + news.map(f => f.name).join(' · '), 4200);
    }
  }

  // Nouveau fighter débloqué (fin de match, depuis la scène)
  scene.onUnlocked = () => {};

  // ---- Boot auth ----
  try {
    const { user: u } = await api.me();
    user = u;
    menu.setUser(u);
    menu.showMain();
    refreshFighters();
    if (u.settings && Object.keys(u.settings).length) {
      Object.assign(settings, u.settings);
      menu.applySettings(settings);
      applyMode();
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
