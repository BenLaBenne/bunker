// src/main.js — Boot : Pixi, écrans, réseau, scène de jeu. Point d'entrée unique.
// Route des Trophées + sélection de la CAPACITÉ, choix du MODE, BOUTIQUE, NEWS,
// AMIS/PARTY, emotes & tags en match, textures admin appliquées au boot.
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
import { skinDescriptor, hatDescriptor } from './ui/preview.js';
import { sfx } from './audio.js';

const $ = (id) => document.getElementById(id);

async function boot() {
  // ---- Settings (localStorage + serveur) ----
  const settings = Object.assign(
    { controls: 'auto', quality: 'auto', sound: true, vibrate: true },
    JSON.parse(localStorage.getItem('oxide_settings') || '{}')
  );
  const isTouch = ('ontouchstart' in window) && window.matchMedia('(pointer: coarse)').matches;
  // 'auto' → PC = souris+clavier (SANS joysticks) · mobile = joysticks BrawlStars
  const resolveMode = (val) => {
    if (val === 'joystick' || val === 'mobile') return 'joystick';
    if (val === 'pc' || val === 'mouse') return 'mouse';
    return isTouch ? 'joystick' : 'mouse';   // auto : selon l'appareil
  };

  // ---- Textures admin (overrides) : appliquées à la génération ----
  let texOverrides = {};
  try {
    const t = await api.textures();
    texOverrides = t.textures || {};
  } catch { /* défauts OXIDE */ }
  function reloadTextures() {
    // Régénère TOUTES les textures avec les overrides à jour (appelé sur texupd)
    api.textures().then(t => {
      const nt = makeTextures(app, t.textures || {});
      Object.assign(tex, nt);
      tex.colors = nt.colors; tex.pxGrid = nt.pxGrid; tex.tints = nt.tints;
      menu.toast('Textures mises à jour par l\'admin', 2200);
    }).catch(() => {});
  }

  // ---- Pixi ----
  const app = new PIXI.Application();
  await app.init({
    background: 0x12100d,
    antialias: false,
    resolution: settings.quality === 'low' ? 1 : Math.min(window.devicePixelRatio || 1, 2),
    autoDensity: true,
    powerPreference: 'high-performance',
    resizeTo: window
  });
  $('game').appendChild(app.canvas);

  // ---- WebGL : récupération après perte de contexte (mobiles, onglet caché) ----
  // Le message console « WebGL context was lost » devient une BOUCLE de
  // récupération : preventDefault → Pixi ré-initialise ses programmes/buffers,
  // on ré-upload NOS textures générées, on recadre la vue. Si le contexte ne
  // revient pas en 5 s, on propose un bouton RECHARGER.
  const glBox = document.createElement('div');
  glBox.style.cssText = 'position:fixed;inset:0;z-index:9999;display:none;'
    + 'align-items:center;justify-content:center;flex-direction:column;gap:14px;'
    + 'background:rgba(10,10,12,.88);color:#e8e2d6;font:700 18px Arial;text-align:center';
  glBox.innerHTML = '<div>RESTAURATION DU GRAPHISME…</div>'
    + '<button id="gl-reload" style="display:none;padding:10px 22px;font:700 14px Arial;'
    + 'background:#ff7a1e;color:#12100d;border:0;border-radius:10px;cursor:pointer">RECHARGER</button>';
  document.body.appendChild(glBox);
  glBox.querySelector('#gl-reload').addEventListener('click', () => location.reload());
  let glTimer = null;
  app.canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();                      // INDISPENSABLE pour permettre la restauration
    glBox.style.display = 'flex';
    clearTimeout(glTimer);
    glTimer = setTimeout(() => { glBox.querySelector('#gl-reload').style.display = 'block'; }, 5000);
  });
  app.canvas.addEventListener('webglcontextrestored', () => {
    clearTimeout(glTimer);
    glBox.style.display = 'none';
    try {
      for (const t of Object.values(tex)) {
        if (t && t.source && typeof t.source.update === 'function') t.source.update();
      }
    } catch {}
    try { renderer.resize(window.innerWidth, window.innerHeight); } catch {}
  });

  const tex = makeTextures(app, texOverrides);
  // Pré-charge les textures sur le GPU — évite le « lazy initialization »
  // (warning drawElementsInstanced) au premier tir/affichage.
  try {
    if (app.renderer && app.renderer.prepare) {
      for (const t of Object.values(tex)) {
        if (t && t.source) { try { app.renderer.prepare.upload(t); } catch {} }
      }
    }
  } catch {}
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
    onEmoteEmpty: () => menu.toast('Aucune emote dans ce slot — équipe-la dans la BOUTIQUE !'),
    onTag: () => scene && scene.sendTag(),
    onGrenSel: (k) => scene && scene.sendGrenSel(k)
  });
  hud.attachControls(controls);
  const scene = new GameScene(app, renderer, fx, hud, controls, net, settings);

  let user = null;
  let capsData = null;              // route des Trophées (capacités + déblocages)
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
        ? 'ZQSD déplacer · souris viser · clic maintenu tirer · clic droit / E = SUPER · F = GRENADE · C = changer · 1-5 = EMOTE · T = TAG'
        : 'ZQSD déplacer · glisse sur TIR (ou clic droit) pour viser · Espace = tir auto · E = SUPER · F = grenade · T = TAG')
        : '');
    }
  }

  async function refreshCaps() {
    try {
      capsData = await api.capacities();
      menu.setCaps(capsData);
      return capsData;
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
      refreshCaps();
      refreshNewsBadge();
      refreshSelfPreview();
      connectSilently();          // WS ouvert dès la connexion → invitations OK
      menu.toast(`Bienvenue ${user.uname} !`);
    },
    onPlay: (mode) => startQueue(mode),
    onTrophies: async () => {
      await refreshCaps();
      menu.renderTrophies();
      menu.showTrophies();
    },
    onCapPick: (id) => {
      api.selectCapacity(id).catch(() => {});
      if (net.open) net.setCap(id);
      menu.toast('Capacité sélectionnée : ' + id.toUpperCase());
    },
    onCapLocked: (c) => {
      menu.toast(c ? `${c.name} se débloque à ${c.trophies} trophées !`
        : 'Capacité verrouillée — gagne des trophées !');
    },
    onLogout: async () => {
      await api.logout().catch(() => {});
      user = null; capsData = null;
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
      localStorage.setItem('oxide_settings', JSON.stringify(s));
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
    onEquipped: () => { refreshSelfPreview(); }   // le dock du menu suit l'équipement
  });

  // ---- News & Amis (party) ----
  const social = new Social({
    toast: (m) => menu.toast(m),
    onExit: () => menu.showMain(),
    net,
    get user() { return user; },
    // Party en direct : le dock du menu affiche TOI + alliés (cosmétiques inclus)
    onParty: (members) => menu.setParty(members)
  });

  // ---- Dock personnage : APERÇU de TOI (cosmétiques équipés) dans le menu ----
  async function refreshSelfPreview() {
    if (!user) { menu.setSelf(null); return; }
    try {
      const sh = await api.shop();
      const sel = (capsData && capsData.selected) || user.cap || 'fusion';
      const cap = (capsData && capsData.capacities || []).find(c => c.id === sel);
      menu.setSelf({
        uname: user.uname,
        capColor: cap ? cap.color : 0x3adcd4,
        skinDesc: skinDescriptor(sh.equipped && sh.equipped.skin, sh.drawings || [], sh.catalog),
        hatDesc: hatDescriptor(sh.equipped && sh.equipped.hat, sh.catalog)
      });
    } catch { /* dock sans aperçu — jamais bloquant */ }
  }

  function applyQuality() {
    const q = settings.quality === 'low' ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    if (app.renderer.resolution !== q) {
      app.renderer.resolution = q;
      app.renderer.resize(window.innerWidth, window.innerHeight);
    }
  }

  // ---- Clavier PC : emotes (1-4) + tag (T) + grenades (F lance, C change) ----
  controls.onEmote = (i) => scene && scene.sendEmote(i);
  controls.onTag = () => scene && scene.sendTag();
  controls.onGrenadeCycle = () => {
    if (!scene || !scene.active) return;
    const order = ['smoke', 'flash', 'glue', 'fire'];
    const inf = scene.myGrenInfinite;
    const has = inf ? order : order.filter(k => (scene.myGren && scene.myGren[k]) > 0);
    if (!has.length) { menu.toast('Aucune grenade — ramasse du loot au sol !'); return; }
    const cur = has.indexOf(scene.myGrenSel);
    const next = has[(cur + 1) % has.length];
    scene.sendGrenSel(next);
    menu.toast('GRENADE : ' + next.toUpperCase());
  };

  // ---- Debug hook (tests automatiques) ----
  window.__OX = { get scene() { return scene; }, get net() { return net; }, get user() { return user; } };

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
  net.onMsg('queued', (m) => {
    // ALLIÉ MIS EN FILE AUTOMATIQUEMENT (le leader a cliqué JOUER) : affiche
    // l'écran de file chez lui aussi — sinon il reste sur le menu sans rien
    // comprendre jusqu'au match.
    if (!queued && !matchActive && m.mode) {
      queued = true;
      menu.selectedMode = m.mode;
      menu.showQueue(m.cd || 0, m.n || 1);
    }
    if (queued) menu.updateQueue(m.cd, m.n);
  });
  net.onMsg('cap_ok', (m) => { /* confirmation serveur de la capacité choisie */ });
  net.onMsg('cap_err', () => {
    menu.toast('Capacité verrouillée — gagne des trophées pour la débloquer !');
    if (capsData && user) { net.setCap(capsData.selected || user.cap || 'fusion'); }
  });
  net.onMsg('texupd', () => reloadTextures());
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
    menu.showAuth('SESSION EXPIRÉE');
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
      if (e && e.message === 'AUTH') { menu.showAuth('SESSION EXPIRÉE'); return; }
      // une seule relance (réveil Render)
      await new Promise(r => setTimeout(r, 4000));
      try { await net.connect(null); }
      catch { menu.showErr('NETWORK'); return; }
    }
  }

  /** Connexion WS EN ARRIÈRE-PLAN dès le menu (silencieuse) — INDISPENSABLE
   *  pour recevoir les INVITATIONS EN PARTIE et le statut « en ligne » des
   *  amis : avant, le WS n'ouvrait qu'au clic sur JOUER, donc une invitation
   *  envoyée pendant qu'on est dans le menu n'arrivait JAMAIS. */
  async function connectSilently() {
    if (net.open) return;
    try { await net.connect(null); }
    catch {
      await new Promise(r => setTimeout(r, 4000));
      try { await net.connect(null); } catch { /* retenté au JOUER */ }
    }
  }

  async function startQueue(mode = '1v1') {
    menu.showQueue(0, 1);           // sélection de la capacité AVANT le départ
    await ensureConnected();
    if (!net.open) { menu.showMain(); return; }
    queued = true;
    net.emotes = (user && user.emotes) || [];
    net.queue(menu.selectedCap, mode);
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
    refreshSelfPreview();
    const prev = capsData ? capsData.unlocked : null;
    const data = await refreshCaps();
    // Annonce des nouvelles capacités débloquées pendant le match
    if (data && prev && data.unlocked.length > prev.length) {
      const news = data.capacities.filter(c => data.unlocked.includes(c.id) && !prev.includes(c.id));
      if (news.length) menu.toast('NOUVELLE CAPACITÉ DÉBLOQUÉE : ' + news.map(c => c.name).join(' · '), 4200);
    }
    refreshNewsBadge();
  }

  // ---- Boot auth ----
  try {
    const { user: u } = await api.me();
    user = u;
    menu.setUser(u);
    menu.showMain();
    refreshCaps();
    refreshNewsBadge();
    refreshSelfPreview();
    connectSilently();            // session restaurée → WS ouvert dès le menu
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
    '<div style="position:fixed;inset:0;display:flex;align-items:center;justify-content:center;color:#fff;background:#12100d;font-family:Arial">Erreur de chargement — recharge la page</div>');
});
