// src/game/textures.js — Textures procédurales (une seule génération au boot).
// Style : bunker industriel sombre, néon chaud pour le gameplay lisibile.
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
  // Canon
  {
    const g = new PIXI.Graphics();
    g.roundRect(0, -5, 34, 10, 4).fill(0x1b202a);
    g.roundRect(0, -5, 34, 10, 4).stroke({ width: 2, color: 0x465062 });
    T.gun = gen(g);
  }
  // Balle : cœur chaud + halo
  {
    const g = new PIXI.Graphics();
    g.circle(24, 24, 20).fill({ color: 0xff9d2e, alpha: 0.22 });
    g.circle(24, 24, 12).fill({ color: 0xffb75e, alpha: 0.6 });
    g.circle(24, 24, 6.5).fill(0xffe9c4);
    T.bullet = gen(g);
  }
  // Super : orbe violette
  {
    const g = new PIXI.Graphics();
    g.circle(32, 32, 28).fill({ color: 0xc46bff, alpha: 0.25 });
    g.circle(32, 32, 17).fill({ color: 0xa55cff, alpha: 0.75 });
    g.circle(32, 32, 9).fill(0xe9d4ff);
    T.super = gen(g);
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

  return T;
}
