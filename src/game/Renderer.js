// src/game/Renderer.js — Rendu Pixi du monde : sol pré-cuit (1 texture), murs
// vectoriels, buissons au-dessus des unités, sprites groupés par calque.
// Chaque fighter a son arme, son corps à l'échelle et ses projectiles.
// BOUTIQUE : skins (presets + dessins personnalisés), emotes (bulles au-dessus
// des persos), tags (sprays au sol). Équipes : couleurs de nom TDM bleu/rouge,
// camarades verts en duo/trio. Optimisé mobile : zéro filtre, peu de draw calls.
import { pixelsToTexture } from './textures.js';

// Taille logique d'un sprite d'emote (48 px générés, affichés à ~40)
const EMOTE_SPRITE_PX = 48;

export class Renderer {
  constructor(app, tex) {
    this.app = app;
    this.tex = tex;
    this.zoom = 1;
    this.camX = 1200; this.camY = 1200;
    this.shakeMag = 0;
    this.world = new PIXI.Container();
    this.layers = {
      floor: new PIXI.Container(),
      tags: new PIXI.Container(),     // sprays au sol (boutique)
      zone: new PIXI.Container(),
      ground: new PIXI.Container(),   // cubes + caisses + loot
      walls: new PIXI.Container(),
      units: new PIXI.Container(),
      bullets: new PIXI.Container(),
      bushes: new PIXI.Container(),
      cloud: new PIXI.Container(),    // fumigènes + feux (au-dessus des buissons)
      fx: new PIXI.Container(),
      aim: new PIXI.Container()
    };
    for (const k of Object.keys(this.layers)) this.world.addChild(this.layers[k]);
    app.stage.addChild(this.world);

    this.unitViews = new Map();
    this.cubeSprites = [];
    this.crateSprites = [];
    this.lootSprites = [];
    this.bulletSprites = new Map();
    this.tagSprites = [];             // {s, t} — TTL décroissant
    this.emoteBubbles = new Map();    // unitId → {c, t, i}
    this.zoneG = new PIXI.Graphics();
    this.aimG = new PIXI.Graphics();
    this.smokeG = new PIXI.Graphics();
    this.fireG = new PIXI.Graphics();
    this.layers.zone.addChild(this.zoneG);
    this.layers.aim.addChild(this.aimG);
    this.layers.cloud.addChild(this.smokeG, this.fireG);
    this.wallCount = 0;
    this.t = 0;
    this.fighterOf = () => null;
    this.customTexCache = new Map();  // JSON dessin → texture (réutilisée)
  }

  textureFromDrawing(desc) {
    const key = JSON.stringify(desc.d);
    if (!this.customTexCache.has(key)) this.customTexCache.set(key, pixelsToTexture(desc.d));
    return this.customTexCache.get(key);
  }

  // ---------- Construction de la carte ----------
  buildMap(map, cfg) {
    this.cfg = cfg;
    this.map = map;
    this.W = map.world || 2400;

    // Sol : une seule RenderTexture (murs inclus en vectoriel au-dessus)
    const g = new PIXI.Graphics();
    g.rect(0, 0, this.W, this.W).fill(0x1d2027);
    // dalles béton
    for (let i = 0; i <= this.W; i += 300) {
      g.rect(i - 1, 0, 2, this.W).fill({ color: 0x39404d, alpha: 0.10 });
      g.rect(0, i - 1, this.W, 2).fill({ color: 0x39404d, alpha: 0.10 });
    }
    // taches usées (déterministes)
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < 70; i++) {
      const x = rnd() * this.W, y = rnd() * this.W, w = 60 + rnd() * 220, h = 60 + rnd() * 220;
      g.roundRect(x, y, w, h, 30).fill({ color: rnd() > 0.5 ? 0x14171d : 0x262b34, alpha: 0.35 });
    }
    // ombres portées des murs
    for (const [x, y, w, h] of map.walls) {
      g.roundRect(x + 7, y + 9, w, h, 6).fill({ color: 0x000000, alpha: 0.35 });
    }
    const rt = PIXI.RenderTexture.create({ width: this.W, height: this.W, resolution: 0.8 });
    this.app.renderer.render({ container: g, target: rt, clear: true });
    g.destroy();
    this.floorSpr = new PIXI.Sprite(rt);
    this.layers.floor.addChild(this.floorSpr);

    // Murs vectoriels (nets à tout zoom)
    const wg = new PIXI.Graphics();
    for (const [x, y, w, h] of map.walls) {
      wg.roundRect(x, y, w, h, 5).fill(0x454d5c);
      wg.roundRect(x, y, w, h, 5).stroke({ width: 3, color: 0x5c6679 });
      // face inférieure droite plus sombre (relief)
      if (w > h) wg.rect(x + 2, y + h - 7, w - 4, 5).fill({ color: 0x2c323e, alpha: 0.8 });
      else wg.rect(x + w - 7, y + 2, 5, h - 4).fill({ color: 0x2c323e, alpha: 0.8 });
    }
    this.layers.walls.addChild(wg);
    this.wallCount = map.walls.length;

    // Buissons (au-dessus des unités)
    const bg = new PIXI.Graphics();
    seed = 42;
    for (const [x, y, w, h] of map.bushes) {
      bg.roundRect(x + 4, y + 6, w, h, 40).fill({ color: 0x0d1a12, alpha: 0.5 });
      bg.roundRect(x, y, w, h, 40).fill(0x1c3a28);
      const n = Math.max(4, Math.floor(w * h / 4200));
      for (let i = 0; i < n; i++) {
        const bx = x + 16 + rnd() * (w - 32), by = y + 16 + rnd() * (h - 32);
        const r = 14 + rnd() * 16;
        bg.circle(bx, by, r).fill(0x245234);
        bg.circle(bx - r * 0.3, by - r * 0.3, r * 0.5).fill({ color: 0x397a4c, alpha: 0.7 });
      }
    }
    bg.alpha = 0.94;
    this.layers.bushes.addChild(bg);

    // Caisses
    for (const s of this.crateSprites) s.destroy();
    this.crateSprites = map.crates.map(c => {
      const s = new PIXI.Sprite(this.tex.crate);
      s.anchor.set(0.5);
      s.position.set(c.x, c.y);
      s.scale.set((26 * 2) / 50);
      this.layers.ground.addChild(s);
      return s;
    });

    for (const s of this.cubeSprites) s.destroy();
    this.cubeSprites = [];
    this.syncLoot([]);
    this.syncSmoke([]);
    this.syncFire([]);
    for (const [, v] of this.unitViews) v.container.destroy();
    this.unitViews.clear();
    for (const [, s] of this.bulletSprites) s.destroy();
    this.bulletSprites.clear();
    for (const { s } of this.tagSprites) s.destroy();
    this.tagSprites = [];
    for (const [, b] of this.emoteBubbles) b.c.destroy();
    this.emoteBubbles.clear();
    this.aimG.clear();
    this.zoneG.clear();
  }

  /** fightersById : Map id → fighter (stats + couleur d'accent). Les entrées du
   *  roster portent maintenant team, skin, tag, emotes (descripteurs boutique). */
  setRoster(roster, colors, youId, fightersById) {
    this.fighterOf = (id) => {
      const r = roster.find(x => x.id === id);
      return r && fightersById ? fightersById.get(r.fighter) : null;
    };
    for (const [, v] of this.unitViews) v.container.destroy();
    this.unitViews.clear();
    this.youId = youId;
    const meRow = roster.find(r => r.id === youId);
    this.youTeam = meRow ? meRow.team : -1;
    this.teamMode = roster.some(r => r.team !== undefined) &&
      new Set(roster.map(r => r.team)).size < roster.length;
    for (const r of roster) {
      const F = fightersById ? fightersById.get(r.fighter) : null;
      const c = new PIXI.Container();
      const shadow = new PIXI.Sprite(this.tex.shadow);
      shadow.anchor.set(0.5); shadow.position.set(0, 18); shadow.scale.set(1.1);
      const base = new PIXI.Sprite(this.tex.ring);
      base.anchor.set(0.5); base.scale.set(0.9); base.visible = r.id === youId;
      base.tint = colors[r.color % colors.length]; base.alpha = 0.3;
      const body = new PIXI.Sprite(this.tex.body);
      body.anchor.set(0.5);
      // ---- SKIN (boutique) ----
      let pattern = null;
      const skin = r.skin || { k: 'none' };
      if (skin.k === 'prop') {
        // CACHE-CACHE : skin « prop » unique — bots et joueurs indiscernables
        body.texture = this.tex.prop_body || this.tex.body;
        body.tint = 0xffffff;
        body.scale.set(F ? F.scale : 1);
      } else if (skin.k === 'custom' && skin.d && Array.isArray(skin.d.px)) {
        body.texture = this.textureFromDrawing(skin);
        body.tint = 0xffffff;
        body.scale.set(2.0 * (F ? F.scale : 1));   // dessin 24×24 → corps 48 px
      } else {
        body.tint = colors[r.color % colors.length];
        body.scale.set(F ? F.scale : 1);
        if (skin.k === 'preset' && this.tex['pattern_' + skin.p]) {
          pattern = new PIXI.Sprite(this.tex['pattern_' + skin.p]);
          pattern.anchor.set(0.5);
          pattern.scale.set((F ? F.scale : 1) * 0.52);
        }
      }
      const nose = new PIXI.Sprite(this.tex.nose);
      nose.anchor.set(0, 0.5);
      // Arme : texture dédiée au fighter, sinon par TYPE d'attaque, sinon standard
      const gunId = F ? (this.tex['gun_' + F.id] ? F.id
        : (F.attack && this.tex['gun_' + F.attack.kind] ? F.attack.kind : 'ranger')) : 'ranger';
      const gun = new PIXI.Sprite(this.tex['gun_' + gunId] || this.tex.gun_ranger);
      gun.anchor.set(0, 0.5);
      const flash = new PIXI.Sprite(this.tex.flash);
      flash.anchor.set(0.5); flash.alpha = 0; flash.tint = 0xffffff;
      const ready = new PIXI.Sprite(this.tex.ring);
      ready.anchor.set(0.5); ready.alpha = 0; ready.tint = 0xffd23e; ready.scale.set(0.7);
      const pois = new PIXI.Sprite(this.tex.poison);
      pois.anchor.set(0.5); pois.position.set(0, -54); pois.alpha = 0; pois.scale.set(0.8);
      // Nom : couleur par équipe (moi = or, camarade = vert, ennemi = blanc,
      // TDM : bleu / rouge par équipe)
      let nameFill = 0xffffff;
      if (r.id === youId) nameFill = 0xffd23e;
      else if (this.youTeam !== undefined && r.team === this.youTeam && this.teamMode) nameFill = 0x7dff9c;
      const name = new PIXI.Text({
        text: r.uname + (r.id === youId ? ' (toi)' : ''),
        style: { fontFamily: 'Arial, sans-serif', fontSize: 16, fontWeight: 'bold',
          fill: nameFill, stroke: { color: 0x000000, width: 3 } }
      });
      name.anchor.set(0.5); name.y = -42; name.resolution = 2;
      const hp = new PIXI.Graphics();
      hp.y = -30;
      c.addChild(shadow, base, body, ...(pattern ? [pattern] : []), gun, nose, flash, ready, pois, hp, name);
      this.layers.units.addChild(c);
      this.unitViews.set(r.id, { container: c, body, gun, nose, flash, ready, pois, hp, name,
        shadow, base, pattern, id: r.id, bot: r.bot, color: colors[r.color % colors.length],
        fighter: F, team: r.team, emotes: r.emotes || [], baseScale: body.scale.x,
        flashT: 0, x: -100, y: -100 });
    }
  }

  flashUnit(id) {
    const v = this.unitViews.get(id);
    if (v) v.flashT = 0.1;
  }

  // ---------- Tags au sol (boutique) ----------
  addTag(x, y, tagDesc, uniqueId) {
    if (!tagDesc) return;
    let tex = null;
    if (tagDesc.k === 'preset' && this.tex['tag_' + tagDesc.id]) tex = this.tex['tag_' + tagDesc.id];
    else if (tagDesc.k === 'custom' && tagDesc.d) tex = this.textureFromDrawing(tagDesc);
    if (!tex) return;
    const s = new PIXI.Sprite(tex);
    s.anchor.set(0.5);
    s.position.set(x, y);
    s.alpha = 0.55;
    s.rotation = ((uniqueId || 0) % 4 - 1.5) * 0.12;
    s.scale.set(120 / 96);
    this.layers.tags.addChild(s);
    this.tagSprites.push({ s, t: 20 });
    while (this.tagSprites.length > 14) {
      const old = this.tagSprites.shift();
      old.s.destroy();
    }
  }

  // ---------- Emotes (bulles au-dessus des persos) ----------
  showEmote(unitId, i) {
    const v = this.unitViews.get(unitId);
    if (!v || !v.emotes || i < 0 || i >= v.emotes.length) return;
    const tex = this.tex['emote_' + v.emotes[i]];
    if (!tex) return;
    let b = this.emoteBubbles.get(unitId);
    if (b) b.c.destroy();
    const c = new PIXI.Container();
    const bubble = new PIXI.Sprite(this.tex.emote_bubble);
    bubble.anchor.set(0.5);
    const em = new PIXI.Sprite(tex);
    em.anchor.set(0.5);
    em.scale.set(40 / EMOTE_SPRITE_PX);
    c.addChild(bubble, em);
    c.position.set(v.x, v.y - 66);
    c.alpha = 0;
    this.layers.fx.addChild(c);
    this.emoteBubbles.set(unitId, { c, t: 2.5, id: unitId });
  }

  // ---------- État par snapshot ----------
  syncCubes(cbList) {
    if (cbList.length === this.cubeSprites.length) return;
    for (const s of this.cubeSprites) s.destroy();
    this.cubeSprites = cbList.map(([x, y], i) => {
      const s = new PIXI.Sprite(this.tex.cube);
      s.anchor.set(0.5);
      s.position.set(x, y);
      s.scale.set(1.0);
      s.phase = i * 0.7;
      this.layers.ground.addChild(s);
      return s;
    });
  }

  syncCrates(crList) {
    for (const [id, hp] of crList) {
      const s = this.crateSprites[id];
      if (!s) continue;
      s.visible = hp > 0;
      s.tint = hp < 600 ? 0x8a8f9c : 0xffffff;
    }
  }

  updateZone(z) {
    const cx = z[0] !== undefined ? z[0] : 1200, cy = z[1] !== undefined ? z[1] : 1200;
    if (this._zr === z[2] && this._zt === z[3] && this._zx === cx && this._zy === cy) return;
    this._zr = z[2]; this._zt = z[3]; this._zx = cx; this._zy = cy;
    this.zoneG.clear();
    this.zoneG.circle(cx, cy, z[2]).stroke({ width: 6, color: 0xff5a3c, alpha: 0.95 });
    this.zoneG.circle(cx, cy, z[2]).stroke({ width: 26, color: 0xff5a3c, alpha: 0.14 });
    if (z[3] === 1) {
      this.zoneG.circle(cx, cy, Math.max(10, z[2] - 18)).stroke({ width: 3, color: 0xff8a6c, alpha: 0.5 });
    }
  }

  // ---------- LOOT du duel (grenades + armes) ----------
  syncLoot(lwList) {
    if (this._lootV === lwList.map(l => l[0]).join(',')) return;
    this._lootV = lwList.map(l => l[0]).join(',');
    for (const s of this.lootSprites) s.destroy();
    this.lootSprites = lwList.map(([id, x, y, kindIdx], i) => {
      const texKey = ['loot_smoke', 'loot_flash', 'loot_glue', 'loot_fire',
        'loot_w_rapid', 'loot_w_heavy', 'loot_w_reach'][kindIdx] || 'loot_smoke';
      const s = new PIXI.Sprite(this.tex[texKey] || this.tex.cube);
      s.anchor.set(0.5);
      s.position.set(x, y);
      s.phase = i * 0.9;
      this.layers.ground.addChild(s);
      return s;
    });
  }

  // ---------- Fumigènes & feux ----------
  syncSmoke(list) {
    this.smokeList = list || [];
  }

  syncFire(list) {
    this.fireList = list || [];
  }

  redrawClouds() {
    const sg = this.smokeG, fg = this.fireG;
    sg.clear();
    for (const [x, y, r, t] of (this.smokeList || [])) {
      const fade = Math.min(1, t / 1.5);              // fondu de sortie
      sg.circle(x, y, r * 0.62).fill({ color: 0x79828f, alpha: 0.30 * fade });
      sg.circle(x, y, r * 0.84).fill({ color: 0x5c6679, alpha: 0.30 * fade });
      sg.circle(x, y, r).fill({ color: 0x454d5c, alpha: 0.32 * fade });
      // touffes internes
      for (let i = 0; i < 5; i++) {
        const a = i * 1.26 + this.t * 0.35;
        sg.circle(x + Math.cos(a) * r * 0.4, y + Math.sin(a) * r * 0.4, r * 0.38)
          .fill({ color: 0x8a94a3, alpha: 0.20 * fade });
      }
    }
    fg.clear();
    for (const [x, y, r, t] of (this.fireList || [])) {
      const flick = 0.75 + 0.25 * Math.sin(this.t * 9 + x);
      const fade = Math.min(1, t / 1.2);
      fg.circle(x, y, r).fill({ color: 0xff5a1e, alpha: 0.16 * flick * fade });
      fg.circle(x, y, r * 0.66).fill({ color: 0xff7a3c, alpha: 0.20 * flick * fade });
      fg.circle(x, y, r * 0.38).fill({ color: 0xffb75e, alpha: 0.26 * flick * fade });
      for (let i = 0; i < 4; i++) {
        const a = i * 1.57 + this.t * 1.4;
        fg.circle(x + Math.cos(a) * r * 0.55, y + Math.sin(a) * r * 0.55, 14 * flick)
          .fill({ color: 0xffd23e, alpha: 0.30 * fade });
      }
    }
  }

  // ---------- Par frame ----------
  updateUnits(states, dt) {
    this.t += dt;
    const you = this.youId;
    let mePos = null;
    for (const [, v] of this.unitViews) v.container.visible = false;
    for (const st of states) {
      const v = this.unitViews.get(st.id);
      if (!v) continue;
      v.container.visible = true;
      // hauteur de saut (super TANK) : le corps s'élève, l'ombre reste au sol
      const lift = (st.leapH || 0) * 80;
      v.x = st.x; v.y = st.y;
      v.container.position.set(st.x, st.y - lift);
      v.shadow.position.set(0, 18 + lift);
      v.shadow.scale.set(1.1 - (st.leapH || 0) * 0.45);
      // À TERRE : accroupi — corps écrasé, arme baissée
      const crouch = st.downed ? 0.62 : 1;
      v.body.scale.set(v.baseScale * crouch);
      v.gun.visible = !st.downed;
      v.gun.rotation = st.ang;
      v.nose.rotation = st.ang;
      v.nose.position.set(Math.cos(st.ang) * 14 * crouch, Math.sin(st.ang) * 14 * crouch);
      v.gun.position.set(Math.cos(st.ang) * 8, Math.sin(st.ang) * 8);
      // CACHE-CACHE : chercheur transformé → pas de nom, pas de marqueur
      v.name.visible = !(st.disg && st.id !== you);
      // buisson : translucide (le serveur n'envoie QUE les unités visibles)
      let alpha = 1;
      if (st.bush) {
        if (st.id === you) alpha = 0.6;
        else alpha = 0.75;
      }
      if (st.downed) alpha = Math.min(alpha, 0.8);
      v.container.alpha = alpha;
      // flash de dégâts
      if (st.flash) v.flashT = 0.09;
      v.flashT = Math.max(0, v.flashT - dt);
      v.flash.alpha = v.flashT > 0 ? 0.85 : 0;
      v.flash.tint = 0xffffff;
      // étourdi : flash jaune pulsé
      if (st.stun) {
        v.flash.alpha = 0.35 + 0.3 * Math.sin(this.t * 14);
        v.flash.tint = 0xffd23e;
      }
      // poison / brûlure : bulle teintée
      if (st.poisoned || st.burned) {
        v.pois.tint = st.burned ? 0xff7a3c : 0x8bff6a;
        v.pois.alpha = 0.75 + 0.25 * Math.sin(this.t * 8);
      } else v.pois.alpha = 0;
      // ralenti : anneau cyan
      if (st.downed) {
        v.ready.tint = 0x3d8bff;
        v.ready.alpha = 0.55 + 0.35 * Math.sin(this.t * 7);
        v.ready.scale.set(0.85);
      } else if (st.slowed) {
        v.ready.tint = 0x3adcd4;
        v.ready.alpha = 0.5 + 0.3 * Math.sin(this.t * 5);
        v.ready.scale.set(0.78);
      } else {
        // super prête : anneau pulsant
        v.ready.tint = 0xffd23e;
        v.ready.alpha = st.chg >= 1 ? 0.5 + 0.4 * Math.sin(this.t * 6) : 0;
        v.ready.scale.set(0.66 + 0.06 * Math.sin(this.t * 6));
      }
      // barre de vie
      v.hp.clear();
      const wHp = Math.max(0, Math.min(1, st.hp / st.mhp));
      const isAlly = this.teamMode && st.team !== undefined && st.team === this.youTeam && st.id !== you;
      v.hp.roundRect(-27, 0, 54, 7, 3).fill({ color: 0x10131a, alpha: 0.8 });
      v.hp.roundRect(-25, 1, 50 * wHp, 5, 2)
        .fill(isAlly ? 0x3d8bff : wHp > 0.5 ? 0x5ede6b : wHp > 0.25 ? 0xffd23e : 0xff5252);
      if (st.id === you) mePos = st;
    }
    // cubes + loot : flottement
    for (const s of this.cubeSprites) {
      s.y += Math.sin(this.t * 3 + s.phase) * 0.18;
      s.rotation = Math.sin(this.t * 1.5 + s.phase) * 0.12;
    }
    for (const s of this.lootSprites) {
      s.y += Math.sin(this.t * 2.6 + s.phase) * 0.22;
      s.rotation = Math.sin(this.t * 1.2 + s.phase) * 0.1;
    }
    this.redrawClouds();
    // tags : TTL + fondu
    for (let i = this.tagSprites.length - 1; i >= 0; i--) {
      const tg = this.tagSprites[i];
      tg.t -= dt;
      if (tg.t <= 0) { tg.s.destroy(); this.tagSprites.splice(i, 1); continue; }
      if (tg.t < 3) tg.s.alpha = 0.55 * (tg.t / 3);
    }
    // emotes : apparition, suivi du perso, disparition
    for (const [id, b] of this.emoteBubbles) {
      b.t -= dt;
      const v = this.unitViews.get(id);
      if (!v || b.t <= 0) { b.c.destroy(); this.emoteBubbles.delete(id); continue; }
      b.c.position.set(v.container.x, v.container.y - (v.container.visible ? 66 : 0));
      b.c.alpha = Math.min(1, b.c.alpha + dt * 6);
    }
    return mePos;
  }

  updateBullets(list, dt) {
    for (const [, s] of this.bulletSprites) s.visible = false;
    for (const b of list) {
      let s = this.bulletSprites.get(b.id);
      if (!s) {
        const kind = b.kind | 0;
        s = new PIXI.Sprite(kind === 1 ? this.tex.bullet_lob
          : kind === 2 ? this.tex.bullet_rail
          : kind === 3 ? this.tex.bullet_dart
          : this.tex.bullet);
        s.anchor.set(kind === 2 ? 0 : 0.5, 0.5);   // rail : s'étend vers l'avant
        s.grenKind = 0;
        this.layers.bullets.addChild(s);
        this.bulletSprites.set(b.id, s);
      }
      s.visible = true;
      s.position.set(b.x, b.y);
      s.rotation = b.ang;
      s.scale.set((b.kind | 0) === 2 ? 1.15 : (b.kind | 0) === 1 ? 1.0 : 0.9);
      // GRENADE loot : teinte par type (fumigène gris / flash jaune / glue cyan / feu orange)
      const g = b.g | 0;
      if (g && s.grenKind !== g) {
        s.grenKind = g;
        s.tint = g === 1 ? 0xaab2c0 : g === 2 ? 0xffd23e : g === 3 ? 0x3adcd4 : 0xff7a3c;
        s.scale.set(0.85);
      }
    }
    // nettoyage des balles disparues
    for (const [id, s] of this.bulletSprites) {
      if (!list.find(b => b.id === id)) { s.destroy(); this.bulletSprites.delete(id); }
    }
  }

  pulseZone(dt) { this.zoneG.alpha = 0.72 + 0.28 * Math.sin(this.t * 3.2); }

  /**
   * Indicateur de visée façon BrawlStars — forme selon le type d'attaque :
   * 'line' (tir simple / sniper), 'cone' (fusil à pompe / dards / barrage),
   * 'circle' (grenade lobée : cercle au point d'impact), 'arc' (mêlée).
   * superMode : couleur violette pour la super.
   */
  setAim(show, sx, sy, ang, opts = {}) {
    this.aimG.clear();
    if (!show) return;
    const { shape = 'cone', spread = 0.2, range = 560, dist = 1, radius = 90 } = opts;
    const color = opts.superMode ? 0xc46bff : 0xffd23e;
    let far = Math.max(60, range * Math.min(1.06, Math.max(0.2, dist)));
    // Visée intuitive : la ligne s'arrête au premier mur (déjà calculé par la scène)
    if (opts.wallDist && (shape === 'line' || shape === 'cone')) {
      far = Math.min(far, Math.max(48, opts.wallDist));
    }

    if (shape === 'circle') {
      // Grenade : point d'impact + trajectoire pointillée
      const tx = sx + Math.cos(ang) * far, ty = sy + Math.sin(ang) * far;
      for (let d = 60; d < far; d += 46) {
        const px = sx + Math.cos(ang) * d, py = sy + Math.sin(ang) * d;
        this.aimG.circle(px, py, 4).fill({ color, alpha: 0.5 });
      }
      this.aimG.circle(tx, ty, radius).fill({ color, alpha: 0.14 });
      this.aimG.circle(tx, ty, radius).stroke({ width: 3, color, alpha: 0.85 });
      this.aimG.circle(tx, ty, 6).fill({ color, alpha: 0.9 });
      return;
    }
    if (shape === 'arc') {
      // Mêlée : secteur de choc
      const a0 = ang - spread, a1 = ang + spread;
      this.aimG.moveTo(sx, sy)
        .arc(sx, sy, range, a0, a1).closePath()
        .fill({ color, alpha: 0.16 });
      this.aimG.moveTo(sx + Math.cos(a0) * range * 0.2, sy + Math.sin(a0) * range * 0.2)
        .lineTo(sx + Math.cos(a0) * range, sy + Math.sin(a0) * range)
        .stroke({ width: 3, color, alpha: 0.6 });
      this.aimG.moveTo(sx + Math.cos(a1) * range * 0.2, sy + Math.sin(a1) * range * 0.2)
        .lineTo(sx + Math.cos(a1) * range, sy + Math.sin(a1) * range)
        .stroke({ width: 3, color, alpha: 0.6 });
      this.aimG.arc(sx, sy, range, a0, a1).stroke({ width: 3, color, alpha: 0.7 });
      return;
    }
    // cone / line : triangle de dispersion
    const a0 = ang - spread, a1 = ang + spread;
    const x1 = sx + Math.cos(a0) * far, y1 = sy + Math.sin(a0) * far;
    const x2 = sx + Math.cos(a1) * far, y2 = sy + Math.sin(a1) * far;
    const mx = sx + Math.cos(ang) * far * 1.06, my = sy + Math.sin(ang) * far * 1.06;
    this.aimG.moveTo(sx, sy).lineTo(x1, y1).lineTo(mx, my).lineTo(x2, y2).closePath()
      .fill({ color, alpha: 0.11 });
    this.aimG.moveTo(sx, sy).lineTo(x1, y1).stroke({ width: 2.5, color, alpha: 0.45 });
    this.aimG.moveTo(sx, sy).lineTo(x2, y2).stroke({ width: 2.5, color, alpha: 0.45 });
    // réticule au bout
    this.aimG.circle(sx + Math.cos(ang) * far, sy + Math.sin(ang) * far, 9)
      .stroke({ width: 3, color, alpha: 0.8 });
  }

  /** Visée auto-aide : cerclage de la cible acquise. */
  highlightTarget(x, y, superMode) {
    this.aimG.circle(x, y, 34).stroke({ width: 4, color: superMode ? 0xc46bff : 0xff5a3c, alpha: 0.9 });
  }

  update(dt, camTarget) {
    this.t += dt;
    if (camTarget) {
      this.camX += (camTarget.x - this.camX) * Math.min(1, dt * 8);
      this.camY += (camTarget.y - this.camY) * Math.min(1, dt * 8);
    }
    this.shakeMag = Math.max(0, this.shakeMag - dt * 22);
    const w = this.app.renderer.screen.width, h = this.app.renderer.screen.height;
    const visW = w / this.zoom, visH = h / this.zoom;
    let cx = this.camX, cy = this.camY;
    cx = visW >= this.W ? this.W / 2 : Math.max(visW / 2, Math.min(this.W - visW / 2, cx));
    cy = visH >= this.W ? this.W / 2 : Math.max(visH / 2, Math.min(this.W - visH / 2, cy));
    const sh = this.shakeMag;
    const sx = (Math.random() - 0.5) * sh, sy = (Math.random() - 0.5) * sh;
    this.world.scale.set(this.zoom);
    this.world.position.set(w / 2 - cx * this.zoom + sx, h / 2 - cy * this.zoom + sy);
    this.pulseZone(dt);
  }

  shake(mag) { this.shakeMag = Math.min(26, Math.max(this.shakeMag, mag)); }

  screenToWorld(px, py) {
    const w = this.app.renderer.screen.width, h = this.app.renderer.screen.height;
    return {
      x: (px - w / 2) / this.zoom + this.camX,
      y: (py - h / 2) / this.zoom + this.camY
    };
  }

  resize(w, h) {
    this.zoom = Math.max(0.3, Math.min(1.35, Math.min(w / 1500, h / 850)));
  }

  destroyMap() {
    if (this.floorSpr) { this.floorSpr.texture.destroy(true); this.floorSpr.destroy(); this.floorSpr = null; }
  }
}
