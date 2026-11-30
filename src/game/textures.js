// src/game/textures.js — Textures procédurales (une seule génération au boot).
// Style : bunker industriel sombre, néon chaud pour le gameplay lisible.
// Armes et projectiles par fighter : chaque fighter est visuellement distinct.
// + BOUTIQUE : motifs de skins presets, emotes (pixel art), tags au sol,
//   et génération de textures depuis les DESSINS personnalisés (éditeur pixel).

const EMOTE_SIZE = 48;
const TAG_SIZE = 96;

/** Génère une texture depuis les pixels d'un dessin custom ({s, pal, px}). */
export function pixelsToTexture(d) {
  const c = document.createElement('canvas');
  c.width = d.s; c.height = d.s;
  const ctx = c.getContext('2d');
  for (let y = 0; y < d.s; y++) {
    for (let x = 0; x < d.s; x++) {
      const v = d.px[y * d.s + x] | 0;
      if (!v) continue;
      ctx.fillStyle = d.pal[v - 1] || '#ffffff';
      ctx.fillRect(x, y, 1, 1);
    }
  }
  return PIXI.Texture.from(c);
}

export function makeTextures(app) {
  const gen = (g, res = 2) => app.renderer.generateTexture({ target: g, resolution: res });
  const T = {};

  // Corps de personnage : cercle blanc à liseré (teinté par couleur du joueur)
  {
    const g = new PIXI.Graphics();
    g.circle(34, 34, 27).fill({ color: 0xffffff, alpha: 0.14 });
    g.circle(34, 34, 24).fill(0xffffff);
    g.circle(34, 34, 24).stroke({ width: 4, color: 0xffffff, alpha: 0.35 });
    g.circle(24, 26, 9).fill({ color: 0xffffff, alpha: 0.5 }); // reflet
    T.body = gen(g);
  }
  // « Visière » / nez : indique la direction
  {
    const g = new PIXI.Graphics();
    g.moveTo(0, -9).lineTo(20, 0).lineTo(0, 9).closePath().fill(0x0e1116);
    T.nose = gen(g);
  }
  // ---- Armes par fighter (ancrées à gauche, rotation = direction) ----
  // ranger : carabine standard
  {
    const g = new PIXI.Graphics();
    g.roundRect(0, -5, 34, 10, 4).fill(0x1b202a);
    g.roundRect(0, -5, 34, 10, 4).stroke({ width: 2, color: 0x465062 });
    T.gun_ranger = gen(g);
  }
  // brute : double canon large
  {
    const g = new PIXI.Graphics();
    g.roundRect(0, -9, 30, 7, 3).fill(0x2a2320);
    g.roundRect(0, 2, 30, 7, 3).fill(0x2a2320);
    g.roundRect(0, -9, 30, 18, 4).stroke({ width: 2, color: 0x6b5344 });
    g.roundRect(26, -9, 6, 18, 2).fill(0xff9d2e);
    T.gun_brute = gen(g);
  }
  // sniper : long canon fin + lunette
  {
    const g = new PIXI.Graphics();
    g.roundRect(0, -3.5, 50, 7, 3).fill(0x14202a);
    g.roundRect(0, -3.5, 50, 7, 3).stroke({ width: 2, color: 0x2f5566 });
    g.roundRect(18, -8, 12, 5, 2).fill(0x3adcd4);
    T.gun_sniper = gen(g);
  }
  // grenadier : lance-grenades (tube court épais)
  {
    const g = new PIXI.Graphics();
    g.roundRect(0, -7, 26, 14, 7).fill(0x1d2b1d);
    g.roundRect(0, -7, 26, 14, 7).stroke({ width: 2, color: 0x3d6640 });
    g.circle(26, 0, 8).fill(0x5ede6b);
    g.circle(26, 0, 4).fill(0x1d2b1d);
    T.gun_grenadier = gen(g);
  }
  // tank : poings doubles
  {
    const g = new PIXI.Graphics();
    g.circle(6, -10, 9).fill(0x8a5a2b);
    g.circle(6, 10, 9).fill(0x8a5a2b);
    g.circle(6, -10, 9).stroke({ width: 2, color: 0xff9d2e });
    g.circle(6, 10, 9).stroke({ width: 2, color: 0xff9d2e });
    T.gun_tank = gen(g);
  }
  // viper : double dague
  {
    const g = new PIXI.Graphics();
    g.moveTo(0, -6).lineTo(22, -4).lineTo(0, -1).closePath().fill(0xc46bff);
    g.moveTo(0, 1).lineTo(22, 4).lineTo(0, 6).closePath().fill(0xc46bff);
    T.gun_viper = gen(g);
  }

  // ---- Armes GÉNÉRIQUES par TYPE d'attaque (fighters créés via l'admin) ----
  {
    const g = new PIXI.Graphics();
    g.roundRect(0, -5, 34, 10, 4).fill(0x1b202a);
    g.roundRect(0, -5, 34, 10, 4).stroke({ width: 2, color: 0x465062 });
    T.gun_single = gen(g);
  }
  {
    const g = new PIXI.Graphics();
    g.roundRect(0, -9, 30, 7, 3).fill(0x2a2320);
    g.roundRect(0, 2, 30, 7, 3).fill(0x2a2320);
    g.roundRect(0, -9, 30, 18, 4).stroke({ width: 2, color: 0x6b5344 });
    g.roundRect(26, -9, 6, 18, 2).fill(0xff9d2e);
    T.gun_shotgun = gen(g);
  }
  {
    const g = new PIXI.Graphics();
    g.roundRect(0, -7, 26, 14, 7).fill(0x1d2b1d);
    g.roundRect(0, -7, 26, 14, 7).stroke({ width: 2, color: 0x3d6640 });
    g.circle(26, 0, 8).fill(0x5ede6b);
    g.circle(26, 0, 4).fill(0x1d2b1d);
    T.gun_lob = gen(g);
  }
  {
    const g = new PIXI.Graphics();
    g.circle(6, -10, 9).fill(0x8a5a2b);
    g.circle(6, 10, 9).fill(0x8a5a2b);
    g.circle(6, -10, 9).stroke({ width: 2, color: 0xff9d2e });
    g.circle(6, 10, 9).stroke({ width: 2, color: 0xff9d2e });
    T.gun_melee = gen(g);
  }
  {
    const g = new PIXI.Graphics();
    g.moveTo(0, -6).lineTo(22, -4).lineTo(0, -1).closePath().fill(0xc46bff);
    g.moveTo(0, 1).lineTo(22, 4).lineTo(0, 6).closePath().fill(0xc46bff);
    T.gun_darts = gen(g);
  }

  // Balle standard : cœur chaud + halo
  {
    const g = new PIXI.Graphics();
    g.circle(24, 24, 20).fill({ color: 0xff9d2e, alpha: 0.22 });
    g.circle(24, 24, 12).fill({ color: 0xffb75e, alpha: 0.6 });
    g.circle(24, 24, 6.5).fill(0xffe9c4);
    T.bullet = gen(g);
  }
  // Grenade lobée : orbe verte (passe au-dessus des murs)
  {
    const g = new PIXI.Graphics();
    g.circle(24, 24, 20).fill({ color: 0x5ede6b, alpha: 0.20 });
    g.circle(24, 24, 12).fill({ color: 0x38c94f, alpha: 0.85 });
    g.circle(21, 21, 5).fill(0xd9ffe2);
    T.bullet_lob = gen(g);
  }
  // Rail du sniper : capsule cyan allongée
  {
    const g = new PIXI.Graphics();
    g.roundRect(0, 14, 88, 20, 10).fill({ color: 0x3adcd4, alpha: 0.28 });
    g.roundRect(8, 19, 72, 10, 5).fill({ color: 0x9df2ec, alpha: 0.9 });
    T.bullet_rail = gen(g);
  }
  // Dard poison : petit losange violet
  {
    const g = new PIXI.Graphics();
    g.circle(16, 16, 12).fill({ color: 0xc46bff, alpha: 0.22 });
    g.moveTo(4, 16).lineTo(22, 10).lineTo(28, 16).lineTo(22, 22).closePath().fill(0xd9a9ff);
    T.bullet_dart = gen(g);
  }
  // Caisse métallique
  {
    const g = new PIXI.Graphics();
    g.roundRect(3, 3, 50, 50, 6).fill({ color: 0x000000, alpha: 0.4 });
    g.roundRect(0, 0, 50, 50, 6).fill(0x4a5262);
    g.roundRect(4, 4, 42, 42, 4).fill(0x39404e);
    g.roundRect(4, 4, 42, 42, 4).stroke({ width: 3, color: 0x586278 });
    g.moveTo(4, 4).lineTo(46, 46).stroke({ width: 6, color: 0xff9d2e, alpha: 0.25 });
    g.moveTo(46, 4).lineTo(4, 46).stroke({ width: 6, color: 0xff9d2e, alpha: 0.25 });
    T.crate = gen(g);
  }
  // Cube de puissance : diamant vert néon
  {
    const g = new PIXI.Graphics();
    g.circle(20, 20, 18).fill({ color: 0x5ede6b, alpha: 0.2 });
    g.moveTo(20, 4).lineTo(34, 20).lineTo(20, 36).lineTo(6, 20).closePath().fill(0x38c94f);
    g.moveTo(20, 4).lineTo(34, 20).lineTo(20, 36).lineTo(6, 20).closePath()
      .stroke({ width: 3, color: 0xb9ffcf });
    g.moveTo(20, 10).lineTo(28, 20).lineTo(20, 30).closePath().fill({ color: 0xd9ffe2, alpha: 0.8 });
    T.cube = gen(g);
  }
  // Particule (rond blanc teintable)
  {
    const g = new PIXI.Graphics();
    g.circle(8, 8, 7).fill(0xffffff);
    T.spark = gen(g);
  }
  // Anneau (explosions, super prête, mort)
  {
    const g = new PIXI.Graphics();
    g.circle(64, 64, 56).stroke({ width: 8, color: 0xffffff });
    T.ring = gen(g);
  }
  // Flash blanc (impact sur perso)
  {
    const g = new PIXI.Graphics();
    g.circle(32, 32, 26).fill(0xffffff);
    T.flash = gen(g);
  }
  // Ombre
  {
    const g = new PIXI.Graphics();
    g.ellipse(32, 32, 26, 14).fill({ color: 0x000000, alpha: 0.4 });
    T.shadow = gen(g);
  }
  // Étincelle de tir (muzzle)
  {
    const g = new PIXI.Graphics();
    g.circle(20, 20, 16).fill({ color: 0xffcf7a, alpha: 0.5 });
    g.circle(20, 20, 8).fill(0xfff3d6);
    T.muzzle = gen(g);
  }
  // Bulle d'effet (poison / brûlure — teintée par le renderer)
  {
    const g = new PIXI.Graphics();
    g.circle(16, 16, 12).fill({ color: 0xffffff, alpha: 0.55 });
    g.circle(12, 12, 4).fill({ color: 0xffffff, alpha: 0.8 });
    T.poison = gen(g);
  }

  // ================= BOUTIQUE : motifs de skins presets =================
  // Dessinés sur canvas 96×96 (2×) avec CLIP circulaire → se posent exactement
  // sur le corps (le corps fait 48 px logiques, ancré au centre).
  const patternTex = (draw) => {
    const c = document.createElement('canvas');
    c.width = 96; c.height = 96;
    const ctx = c.getContext('2d');
    ctx.beginPath(); ctx.arc(48, 48, 46, 0, Math.PI * 2); ctx.clip();
    draw(ctx);
    return PIXI.Texture.from(c);
  };
  T.pattern_camo = patternTex((ctx) => {
    ctx.fillStyle = '#2c3a24';
    for (const [x, y, r] of [[30, 26, 18], [66, 34, 16], [34, 62, 14], [64, 62, 12], [16, 46, 10]]) {
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
    }
    ctx.fillStyle = '#3d5230';
    for (const [x, y, r] of [[46, 44, 12], [22, 70, 9], [74, 16, 9]]) {
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
    }
  });
  T.pattern_stripes = patternTex((ctx) => {
    ctx.fillStyle = '#ff9d2e';
    for (let i = -4; i <= 4; i++) {
      ctx.save();
      ctx.translate(48 + i * 24, 48);
      ctx.rotate(Math.PI / 4);
      ctx.fillRect(-8, -96, 12, 192);
      ctx.restore();
    }
  });
  T.pattern_circuit = patternTex((ctx) => {
    ctx.strokeStyle = '#3adcd4'; ctx.lineWidth = 5; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(10, 30); ctx.lineTo(48, 30); ctx.lineTo(48, 48); ctx.lineTo(86, 48); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(20, 70); ctx.lineTo(70, 70); ctx.stroke();
    ctx.fillStyle = '#9df2ec';
    for (const [x, y] of [[10, 30], [86, 48], [48, 48], [70, 70], [20, 70]]) {
      ctx.beginPath(); ctx.arc(x, y, 6, 0, 7); ctx.fill();
    }
  });
  T.pattern_arctic = patternTex((ctx) => {
    ctx.fillStyle = 'rgba(234,246,255,0.92)';
    for (const [x, y, r] of [[34, 30, 24], [70, 56, 18], [26, 66, 14]]) {
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
    }
    ctx.fillStyle = 'rgba(215,236,255,0.9)';
    ctx.beginPath(); ctx.arc(60, 22, 12, 0, 7); ctx.fill();
  });
  T.pattern_magma = patternTex((ctx) => {
    ctx.strokeStyle = '#ff5a2e'; ctx.lineWidth = 6; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(20, 18); ctx.lineTo(40, 44); ctx.lineTo(30, 72); ctx.stroke();
    ctx.strokeStyle = '#ff9d2e';
    ctx.beginPath(); ctx.moveTo(64, 14); ctx.lineTo(54, 44); ctx.lineTo(78, 76); ctx.stroke();
    ctx.fillStyle = '#ffd23e';
    ctx.beginPath(); ctx.arc(40, 44, 7, 0, 7); ctx.fill();
  });
  T.pattern_gold = patternTex((ctx) => {
    ctx.fillStyle = 'rgba(255,210,62,0.85)';
    ctx.beginPath(); ctx.moveTo(0, 66); ctx.lineTo(60, 6); ctx.lineTo(84, 30); ctx.lineTo(24, 90); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,243,196,0.7)';
    ctx.beginPath(); ctx.moveTo(28, 92); ctx.lineTo(88, 32); ctx.lineTo(96, 46); ctx.lineTo(42, 96); ctx.closePath(); ctx.fill();
  });
  T.pattern_void = patternTex((ctx) => {
    ctx.fillStyle = 'rgba(26,15,46,0.94)';
    ctx.fillRect(0, 0, 96, 96);
    ctx.fillStyle = '#d9c9ff';
    for (const [x, y, r] of [[26, 28, 3.5], [62, 22, 2.5], [72, 62, 4], [38, 72, 3], [50, 46, 2.2]]) {
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
    }
    ctx.strokeStyle = 'rgba(196,107,255,0.7)'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(48, 48, 16, 0, 7); ctx.stroke();
  });

  // ================= EMOTES (pixel-art procedural) =================
  const E = (id, draw) => {
    const g = new PIXI.Graphics();
    draw(g);
    T['emote_' + id] = gen(g);
  };
  // Pouce levé
  E('thumb', (g) => {
    g.roundRect(10, 24, 20, 16, 4).fill(0xffcf7a);           // poing
    g.roundRect(16, 8, 9, 18, 4).fill(0xffcf7a);             // pouce
    g.roundRect(10, 24, 20, 16, 4).stroke({ width: 2, color: 0x8a5a2b });
    g.roundRect(16, 8, 9, 18, 4).stroke({ width: 2, color: 0x8a5a2b });
    g.roundRect(26, 26, 14, 12, 3).fill(0x2a2f38);           // manche
  });
  // Mort de rire
  E('laugh', (g) => {
    g.circle(24, 24, 18).fill(0xffd23e);
    g.circle(24, 24, 18).stroke({ width: 2.5, color: 0x8a6a00 });
    g.moveTo(14, 17).lineTo(20, 21).stroke({ width: 3, color: 0x5a4200 });
    g.moveTo(34, 17).lineTo(28, 21).stroke({ width: 3, color: 0x5a4200 });
    g.ellipse(24, 31, 8, 6).fill(0x5a4200);
    g.circle(10, 28, 3.5).fill({ color: 0x3adcd4, alpha: 0.95 });   // larmes de rire
    g.circle(38, 28, 3.5).fill({ color: 0x3adcd4, alpha: 0.95 });
  });
  // GG
  E('gg', (g) => {
    g.circle(24, 24, 19).fill(0x151a22);
    g.circle(24, 24, 19).stroke({ width: 3, color: 0x5ede6b });
    const t = new PIXI.Text({ text: 'GG', style: { fontFamily: 'Arial', fontSize: 20,
      fontWeight: '900', fill: 0x5ede6b } });
    t.anchor.set(0.5); t.position.set(24, 24); g.addChild(t);
  });
  // En colère
  E('angry', (g) => {
    g.circle(24, 24, 18).fill(0xff5252);
    g.circle(24, 24, 18).stroke({ width: 2.5, color: 0x7a1414 });
    g.moveTo(13, 15).lineTo(21, 19).stroke({ width: 3.5, color: 0x3a0000 });
    g.moveTo(35, 15).lineTo(27, 19).stroke({ width: 3.5, color: 0x3a0000 });
    g.circle(18, 24, 3).fill(0x3a0000);
    g.circle(30, 24, 3).fill(0x3a0000);
    g.moveTo(16, 35).lineTo(24, 31).lineTo(32, 35).stroke({ width: 3, color: 0x3a0000 });
  });
  // Pleure
  E('cry', (g) => {
    g.circle(24, 24, 18).fill(0x4aa3ff);
    g.circle(24, 24, 18).stroke({ width: 2.5, color: 0x1a4a7a });
    g.circle(18, 22, 3).fill(0x0e2233);
    g.circle(30, 22, 3).fill(0x0e2233);
    g.moveTo(18, 28).lineTo(18, 38).stroke({ width: 3.5, color: 0x9df2ec });
    g.moveTo(30, 28).lineTo(30, 38).stroke({ width: 3.5, color: 0x9df2ec });
    g.moveTo(17, 34).lineTo(31, 34).stroke({ width: 2.5, color: 0x0e2233 });
  });
  // Cœur
  E('heart', (g) => {
    g.circle(17, 18, 9).fill(0xff5a7a);
    g.circle(31, 18, 9).fill(0xff5a7a);
    g.moveTo(9, 21).lineTo(24, 40).lineTo(39, 21).closePath().fill(0xff5a7a);
    g.circle(20, 16, 3).fill({ color: 0xffffff, alpha: 0.75 });
  });
  // Somnole
  E('zzz', (g) => {
    g.circle(24, 24, 18).fill(0x39404d);
    g.circle(24, 24, 18).stroke({ width: 2.5, color: 0x5c6679 });
    g.moveTo(14, 22).lineTo(20, 22).stroke({ width: 3, color: 0x0e1116 });   // yeux fermés
    g.moveTo(28, 22).lineTo(34, 22).stroke({ width: 3, color: 0x0e1116 });
    g.ellipse(24, 32, 5, 4).fill(0x0e1116);
    const z = new PIXI.Text({ text: 'z', style: { fontFamily: 'Arial', fontSize: 14,
      fontWeight: '900', fill: 0x9df2ec } });
    z.anchor.set(0.5); z.position.set(40, 12); g.addChild(z);
    const z2 = new PIXI.Text({ text: 'z', style: { fontFamily: 'Arial', fontSize: 10,
      fontWeight: '900', fill: 0x3adcd4 } });
    z2.anchor.set(0.5); z2.position.set(45, 6); g.addChild(z2);
  });
  // Salut
  E('hi', (g) => {
    g.circle(22, 26, 12).fill(0xffcf7a);
    g.circle(22, 26, 12).stroke({ width: 2, color: 0x8a5a2b });
    g.roundRect(34, 8, 8, 16, 4).fill(0xffcf7a);              // main levée
    g.roundRect(34, 8, 8, 16, 4).stroke({ width: 2, color: 0x8a5a2b });
    g.moveTo(32, 22).lineTo(36, 16).stroke({ width: 5, color: 0xffcf7a });
    g.circle(18, 24, 2.2).fill(0x3a2a10);
    g.circle(26, 24, 2.2).fill(0x3a2a10);
    g.moveTo(17, 31).lineTo(27, 31).stroke({ width: 2, color: 0x3a2a10 });
  });

  // ================= TAGS (spray au sol) =================
  const G9 = (id, draw) => {
    const g = new PIXI.Graphics();
    draw(g);
    T['tag_' + id] = gen(g);
  };
  // Tête de mort
  G9('skull', (g) => {
    g.circle(48, 40, 26).fill({ color: 0xe8ecf2, alpha: 0.9 });
    g.roundRect(36, 58, 24, 18, 6).fill({ color: 0xe8ecf2, alpha: 0.9 });
    g.circle(38, 38, 7).fill(0x0e1116);
    g.circle(58, 38, 7).fill(0x0e1116);
    g.moveTo(48, 48).lineTo(44, 54).lineTo(52, 54).closePath().fill(0x0e1116);
    for (let i = 0; i < 4; i++) g.rect(40 + i * 5, 62, 3, 10).fill(0x0e1116);
  });
  // Flèche
  G9('arrow', (g) => {
    g.moveTo(20, 48).lineTo(62, 48).stroke({ width: 12, color: 0xffd23e });
    g.moveTo(56, 30).lineTo(80, 48).lineTo(56, 66).closePath().fill(0xffd23e);
    g.circle(24, 48, 8).fill(0xff9d2e);
  });
  // Cible
  G9('target', (g) => {
    g.circle(48, 48, 34).stroke({ width: 7, color: 0xff5a3c });
    g.circle(48, 48, 20).stroke({ width: 6, color: 0xff5a3c });
    g.circle(48, 48, 8).fill(0xff5a3c);
    g.moveTo(48, 6).lineTo(48, 20).stroke({ width: 4, color: 0xff5a3c });
    g.moveTo(48, 76).lineTo(48, 90).stroke({ width: 4, color: 0xff5a3c });
    g.moveTo(6, 48).lineTo(20, 48).stroke({ width: 4, color: 0xff5a3c });
    g.moveTo(76, 48).lineTo(90, 48).stroke({ width: 4, color: 0xff5a3c });
  });
  // Rayures danger
  G9('hazard', (g) => {
    for (let i = -2; i <= 6; i++) {
      g.moveTo(i * 24, 96).lineTo(i * 24 + 48, 0)
        .lineTo(i * 24 + 62, 0).lineTo(i * 24 + 14, 96).closePath()
        .fill({ color: 0xff9d2e, alpha: 0.85 });
    }
    g.rect(0, 0, 96, 96).stroke({ width: 5, color: 0xffd23e });
  });
  // Graffiti éclaboussures
  G9('paint', (g) => {
    g.circle(46, 50, 26).fill({ color: 0xc46bff, alpha: 0.9 });
    g.circle(24, 30, 9).fill({ color: 0xc46bff, alpha: 0.8 });
    g.circle(72, 66, 7).fill({ color: 0x9df2ec, alpha: 0.8 });
    g.circle(66, 24, 6).fill({ color: 0x5ede6b, alpha: 0.8 });
    g.circle(30, 72, 5).fill({ color: 0xffd23e, alpha: 0.85 });
    g.circle(50, 50, 10).fill({ color: 0xffffff, alpha: 0.5 });
  });
  // Couronne
  G9('crown', (g) => {
    g.moveTo(20, 70).lineTo(20, 34).lineTo(36, 52).lineTo(48, 24).lineTo(60, 52)
      .lineTo(76, 34).lineTo(76, 70).closePath().fill(0xffd23e);
    g.rect(20, 70, 56, 10).fill(0xff9d2e);
    g.circle(48, 20, 4).fill(0xff5a7a);
    g.circle(22, 32, 3.5).fill(0x3adcd4);
    g.circle(74, 32, 3.5).fill(0x5ede6b);
  });

  // Bulle d'emote (fond) — l'emote est posée dessus
  {
    const g = new PIXI.Graphics();
    g.roundRect(2, 2, 52, 52, 14).fill({ color: 0x0e1116, alpha: 0.85 });
    g.roundRect(2, 2, 52, 52, 14).stroke({ width: 2.5, color: 0x5c6679 });
    g.moveTo(20, 54).lineTo(14, 66).lineTo(30, 54).closePath().fill({ color: 0x0e1116, alpha: 0.85 });
    T.emote_bubble = gen(g);
  }

  // ================= CACHE-CACHE : corps « prop » (bots déguisements) =================
  {
    const g = new PIXI.Graphics();
    // robot dortoir : coque grise-verte, visière, antenne
    g.circle(34, 34, 27).fill({ color: 0x8fa08a, alpha: 0.25 });
    g.circle(34, 34, 24).fill(0x77887a);
    g.circle(34, 34, 24).stroke({ width: 4, color: 0x556455 });
    g.circle(24, 26, 9).fill({ color: 0xa8b8a0, alpha: 0.5 });
    g.roundRect(20, 26, 28, 10, 5).fill(0x39424a);            // visière sombre
    g.circle(26, 31, 3).fill(0x9df2ec);                        // œil lumineux
    g.circle(38, 31, 3).fill(0x9df2ec);
    g.moveTo(34, 10).lineTo(34, 2).stroke({ width: 3, color: 0x556455 });   // antenne
    g.circle(34, 2, 4).fill(0xff5252);
    T.prop_body = gen(g);
  }

  // ================= DUEL : LOOT (grenades + armes au sol) =================
  const lootGren = (id, bodyColor, glowColor, mark) => {
    const g = new PIXI.Graphics();
    g.circle(24, 26, 21).fill({ color: glowColor, alpha: 0.22 });
    g.roundRect(15, 14, 18, 24, 8).fill(bodyColor);
    g.roundRect(15, 14, 18, 24, 8).stroke({ width: 2.5, color: 0x0e1116 });
    g.roundRect(18, 8, 12, 8, 3).fill(0x39404e);               // capsule
    if (mark === 'cloud') g.circle(24, 24, 5).fill(0xe8ecf2);
    if (mark === 'bolt') { g.moveTo(27, 17).lineTo(21, 25).lineTo(25, 25).lineTo(21, 33)
      .stroke({ width: 2.5, color: 0xfff3d6 }); }
    if (mark === 'drop') { g.circle(21, 26, 3).fill(0x9df2ec); g.circle(27, 22, 2.4).fill(0x9df2ec); }
    if (mark === 'flame') { g.moveTo(24, 18).lineTo(29, 26).lineTo(24, 32).lineTo(20, 25)
      .closePath().fill(0xffd23e); }
    T['loot_g_' + id] = gen(g);
  };
  lootGren('smoke', 0x8a94a3, 0xaab2c0, 'cloud');
  lootGren('flash', 0xffd23e, 0xfff3b0, 'bolt');
  lootGren('glue', 0x3adcd4, 0x9df2ec, 'drop');
  lootGren('fire', 0xff7a3c, 0xffb75e, 'flame');
  T.loot_smoke = T.loot_g_smoke; T.loot_flash = T.loot_g_flash;
  T.loot_glue = T.loot_g_glue; T.loot_fire = T.loot_g_fire;
  // Armes améliorées : étui doré avec éclair
  const lootGun = (id, tint) => {
    const g = new PIXI.Graphics();
    g.circle(24, 26, 21).fill({ color: tint, alpha: 0.24 });
    g.roundRect(10, 20, 28, 12, 5).fill(0x2a2f38);
    g.roundRect(10, 20, 28, 12, 5).stroke({ width: 2.5, color: tint });
    g.roundRect(4, 23, 8, 6, 2).fill(tint);                    // canon
    g.moveTo(24, 8).lineTo(19, 18).lineTo(24, 18).lineTo(20, 27)
      .stroke({ width: 3, color: 0xfff3d6 });                  // éclair
    T['loot_w_' + id] = gen(g);
  };
  lootGun('rapid', 0xffd23e);
  lootGun('heavy', 0xff5252);
  lootGun('reach', 0x3adcd4);

  return T;
}
