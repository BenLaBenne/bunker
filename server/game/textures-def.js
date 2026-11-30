// server/game/textures-def.js — Registre des TEXTURES modifiables par l'admin
// (OXIDE v2). Deux niveaux d'édition :
//   · TINT — toutes les textures acceptent une couleur de teinte (sprite.tint)
//     et toutes les couleurs « monde » (sol, murs, buissons, zone…) sont
//     remplaçables par un '#rrggbb' ;
//   · PIXEL — les textures marquées px:{w,h} peuvent être entièrement
//     redessinées au pixel (éditeur admin), la grille est mise à l'échelle.
// Ce registre fait autorité pour la validation côté serveur ; le client le
// reflète (même liste + mêmes tailles) pour son panneau admin.

export const TEXTURE_DEFS = [
  // ---- Unités ----
  { key: 'body',        label: 'Corps du combattant', cat: 'Unités',    px: { w: 16, h: 16 } },
  { key: 'nose',        label: 'Visière (direction)', cat: 'Unités',    px: { w: 10, h: 8 } },
  { key: 'halo',        label: 'Cercle de capacité',  cat: 'Unités' },
  { key: 'shadow',      label: 'Ombre',               cat: 'Unités' },
  // ---- Armes (par type d'attaque) ----
  { key: 'gun_single',  label: 'Arme : tir simple',   cat: 'Armes',     px: { w: 17, h: 5 } },
  { key: 'gun_shotgun', label: 'Arme : pompe',        cat: 'Armes',     px: { w: 15, h: 9 } },
  { key: 'gun_lob',     label: 'Arme : lance-grenades', cat: 'Armes',   px: { w: 13, h: 7 } },
  { key: 'gun_melee',   label: 'Arme : poings',       cat: 'Armes',     px: { w: 8, h: 12 } },
  { key: 'gun_darts',   label: 'Arme : dagues',       cat: 'Armes',     px: { w: 11, h: 6 } },
  // ---- Projectiles ----
  { key: 'bullet',      label: 'Balle',               cat: 'Balles',    px: { w: 12, h: 12 } },
  { key: 'bullet_lob',  label: 'Bombe lobée',         cat: 'Balles',    px: { w: 12, h: 12 } },
  { key: 'bullet_rail', label: 'Rail',                cat: 'Balles',    px: { w: 22, h: 5 } },
  { key: 'bullet_dart', label: 'Dard',                cat: 'Balles',    px: { w: 8, h: 8 } },
  // ---- Monde ----
  { key: 'floor',       label: 'Sol (couleur)',       cat: 'Monde' },
  { key: 'floor_line',  label: 'Dalles du sol',       cat: 'Monde' },
  { key: 'floor_stain', label: 'Taches d\u2019oxyde', cat: 'Monde' },
  { key: 'wall',        label: 'Murs (couleur)',      cat: 'Monde' },
  { key: 'wall_edge',   label: 'Murs : arête',        cat: 'Monde' },
  { key: 'wall_shade',  label: 'Murs : face sombre',  cat: 'Monde' },
  { key: 'bush',        label: 'Buissons (couleur)',  cat: 'Monde' },
  { key: 'bush_leaf',   label: 'Buissons : feuilles', cat: 'Monde' },
  { key: 'bush_dark',   label: 'Buissons : ombre',    cat: 'Monde' },
  { key: 'zone',        label: 'Zone d\u2019oxyde',   cat: 'Monde' },
  // ---- Objets ----
  { key: 'crate',       label: 'Caisse',              cat: 'Objets',    px: { w: 16, h: 16 } },
  { key: 'cube',        label: 'Cube de puissance',   cat: 'Objets',    px: { w: 10, h: 10 } },
  { key: 'ring',        label: 'Anneau (super / effets)', cat: 'Objets' },
  // ---- Loot ----
  { key: 'loot_smoke',  label: 'Loot : fumigène',     cat: 'Loot',      px: { w: 12, h: 12 } },
  { key: 'loot_flash',  label: 'Loot : flash',        cat: 'Loot',      px: { w: 12, h: 12 } },
  { key: 'loot_glue',   label: 'Loot : glue',         cat: 'Loot',      px: { w: 12, h: 12 } },
  { key: 'loot_fire',   label: 'Loot : feu',          cat: 'Loot',      px: { w: 12, h: 12 } },
  { key: 'loot_w_rapid', label: 'Loot : mitraillette', cat: 'Loot',     px: { w: 12, h: 12 } },
  { key: 'loot_w_heavy', label: 'Loot : canon lourd',  cat: 'Loot',     px: { w: 12, h: 12 } },
  { key: 'loot_w_reach', label: 'Loot : fusil long',   cat: 'Loot',     px: { w: 12, h: 12 } }
];

export const TEXTURE_KEYS = TEXTURE_DEFS.map(d => d.key);
export const textureDef = (key) => TEXTURE_DEFS.find(d => d.key === key) || null;
