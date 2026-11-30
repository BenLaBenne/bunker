// src/main.js — Boot : Pixi, écrans, réseau, scène de jeu. Point d'entrée unique.
// Route des Trophées + sélection du fighter, choix du MODE, BOUTIQUE, NEWS,
// AMIS/PARTY, emotes & tags en match.
import { api } from './api.js';
import { Net } from './net.js';
import { Menu } from './ui/Menu.js';
import { Admin } from './ui/Admin.js';
import { Shop } from './ui/Shop.js';
import { Social } from './ui/Social.js';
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
    background: 0x14171d,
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
    onSpecNext: () => scene && scene.spectateCycle(1),
    onEmote: (i) => scene && scene.sendEmote(i),
    onTag: () => scene && scene.sendTag(),
    onGrenSel: (k) => scene && scene.sendGrenSel(k),
    onDisguise: () => scene && scene.sendDisguise()
  });
  hud.attachControls(controls);
  const scene = new GameScene(app, renderer, fx, hud, controls, net, settings);

  let user = null;
  let fightersData = null;          // route des Trophées (fighters + déblocages)
  let queued = false;
  let matchActive = false;
  let lastNewsId = Number(localStorage.getItem('bk_news_last') || 0);
  let newsCount = 0;

  function applyMode() {
    controls.setMode(resolveMode(settings.controls), isTouch);
    hud.setControlsMode(controls.mode);   // pas de joysticks affichés en mode souris
    // En pleine partie : rafraîchit le rappel des touches sans attendre le match suivant
    if (scene && scene.active) {
      hud.setMobile(controls.isTouch);
      hud.setHint(!controls.isTouch ? (controls.mode === 'mouse'
        ? 'ZQSD déplacer · souris viser · clic maintenu tirer · clic droit / E = SUPER · F = GRENADE · C = changer · 1-4 = EMOTE · T = TAG'
        : 'ZQSD déplacer · glisse sur TIR (ou clic droit) pour viser · Espace = tir auto · E = SUPER · F = grenade · T = TAG')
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

  // ---- News : compteur de non-lues ----
  async function refreshNewsBadge() {
    try {
      const { news } = await api.news();
      newsCount = news.filter(n => n.id > lastNewsId).length;
      menu.setNewsBadge(newsCount);
      return news;
    } catch { return []; }
  }
  function markNewsRead(latestId) {
    if (latestId && latestId > lastNewsId) {
      lastNewsId = latestId;
      localStorage.setItem('bk_news_last', String(latestId));
      newsCount = 0;
      menu.setNewsBadge(0);
    }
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
      refreshNewsBadge();
      menu.toast(`Bienvenue ${user.uname} !`);
    },
    onPlay: (mode) => startQueue(mode),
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
    onShop: () => { shop.open(); },
    onNews: async () => {
      await social.open('news');
      const news = await refreshNewsBadge();
      if (news.length) markNewsRead(Math.max(...news.map(n => n.id)));
    },
    onFriends: () => { social.open('friends'); },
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

  // ---- Panneau admin (is_admin = 1) ----
  const admin = new Admin({
    toast: (m) => menu.toast(m),
    onExit: () => menu.showMain()
  });

  // ---- Boutique ----
  const shop = new Shop({
    toast: (m) => menu.toast(m),
    onExit: () => menu.showMain(),
    onEquipped: () => { /* les cosmétiques partent avec le prochain match */ }
  });

  // ---- News & Amis (party) ----
  const social = new Social({
    toast: (m) => menu.toast(m),
    onExit: () => menu.showMain(),
    net,
    get user() { return user; }
  });

  function applyQuality() {
    const q = settings.quality === 'low' ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    if (app.renderer.resolution !== q) {
      app.renderer.resolution = q;
      app.renderer.resize(window.innerWidth, window.innerHeight);
    }
  }

  // ---- Clavier PC : emotes (1-4) + tag (T) + grenades (F lance, C change) + transformation (H) ----
  controls.onEmote = (i) => scene && scene.sendEmote(i);
  controls.onTag = () => scene && scene.sendTag();
  controls.onGrenadeCycle = () => {
    if (!scene || !scene.active || scene.modeInfo.key !== 'duel') return;
    const order = ['smoke', 'flash', 'glue', 'fire'];
    const has = order.filter(k => (scene.myGren && scene.myGren[k]) > 0);
    if (!has.length) { menu.toast('Aucune grenade — ramasse du loot au sol !'); return; }
    const cur = has.indexOf(scene.myGrenSel);
    const next = has[(cur + 1) % has.length];
    scene.sendGrenSel(next);
    menu.toast('GRENADE : ' + next.toUpperCase());
  };
  controls.onDisguise = () => scene && scene.sendDisguise();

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
  net.onMsg('queued', (m) => { if (queued) menu.updateQueue(m.cd, m.n); });
  net.onMsg('fighter_ok', (m) => { /* confirmation serveur du fighter choisi */ });
  net.onMsg('fighter_err', () => {
    menu.toast('Fighter verrouillé — gagne des trophées pour le débloquer !');
    if (fightersData && user) { net.setFighter(user.fighter || 'ranger'); }
  });
  net.onMsg('news', (m) => {
    // Notification en direct d'une nouvelle news
    newsCount++;
    menu.setNewsBadge(newsCount);
    menu.toast('NEWS : ' + (m.n && m.n.title ? m.n.title : 'nouvelle annonce'), 4200);
    sfx.play('cube');
  });
  net.onMsg('match', (m) => {
    queued = false;
    matchActive = true;
    menu.hideQueue();
    menu.showMain();
    $('screen-main').hidden = true;
    scene.start(m);
    hud.setEmotes(net.emotes || [], null);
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

  async function startQueue(mode = 'solo') {
    menu.showQueue(0, 1);           // sélection du fighter AVANT le départ
    await ensureConnected();
    if (!net.open) { menu.showMain(); return; }
    queued = true;
    net.emotes = (user && user.emotes) || [];
    net.queue(menu.selectedFighter, mode);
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
    refreshNewsBadge();
  }

  // ---- Boot auth ----
  try {
    const { user: u } = await api.me();
    user = u;
    menu.setUser(u);
    menu.showMain();
    refreshFighters();
    refreshNewsBadge();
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
    '<div style="position:fixed;inset:0;display:flex;align-items:center;justify-content:center;color:#fff;background:#14171d;font-family:Arial">Erreur de chargement — recharge la page</div>');
});
