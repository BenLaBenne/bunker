// src/game/textures.js — Textures procédurales (une seule génération au boot).
// Style : bunker industriel sombre, néon chaud pour le gameplay lisible.
// Armes et projectiles par fighter : chaque fighter est visuellement distinct.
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
  // gun_single : carabine standard
  {
    const g = new PIXI.Graphics();
    g.roundRect(0, -5, 34, 10, 4).fill(0x1b202a);
    g.roundRect(0, -5, 34, 10, 4).stroke({ width: 2, color: 0x465062 });
    T.gun_single = gen(g);
  }
  // gun_shotgun : double canon
  {
    const g = new PIXI.Graphics();
    g.roundRect(0, -9, 30, 7, 3).fill(0x2a2320);
    g.roundRect(0, 2, 30, 7, 3).fill(0x2a2320);
    g.roundRect(0, -9, 30, 18, 4).stroke({ width: 2, color: 0x6b5344 });
    g.roundRect(26, -9, 6, 18, 2).fill(0xff9d2e);
    T.gun_shotgun = gen(g);
  }
  // gun_lob : lance-grenades
  {
    const g = new PIXI.Graphics();
    g.roundRect(0, -7, 26, 14, 7).fill(0x1d2b1d);
    g.roundRect(0, -7, 26, 14, 7).stroke({ width: 2, color: 0x3d6640 });
    g.circle(26, 0, 8).fill(0x5ede6b);
    g.circle(26, 0, 4).fill(0x1d2b1d);
    T.gun_lob = gen(g);
  }
  // gun_melee : poings
  {
    const g = new PIXI.Graphics();
    g.circle(6, -10, 9).fill(0x8a5a2b);
    g.circle(6, 10, 9).fill(0x8a5a2b);
    g.circle(6, -10, 9).stroke({ width: 2, color: 0xff9d2e });
    g.circle(6, 10, 9).stroke({ width: 2, color: 0xff9d2e });
    T.gun_melee = gen(g);
  }
  // gun_darts : dague double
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
  // Bulle de poison (état empoisonné)
  {
    const g = new PIXI.Graphics();
    g.circle(16, 16, 12).fill({ color: 0x8bff6a, alpha: 0.55 });
    g.circle(12, 12, 4).fill({ color: 0xe2ffc9, alpha: 0.8 });
    T.poison = gen(g);
  }

  return T;
}
