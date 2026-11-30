// server/game/const.js — Constantes globales de gameplay OXIDE v2.
// Monde en pixels, serveur autoritaire à 30 Hz, snapshots 15 Hz.
// MODES v2 : uniquement 1v1, 2v2, 3v3, 4v4 (+ variantes GRENADES ONLY) —
// deux équipes, SECONDE VIE (à terre 5 s) active dans TOUS les modes X vs X.
// Une CAPACITÉ (voir capacities.js) peut TOUT modifier d'un combattant.

export const CFG = {
  // ---- Réseau / simulation ----
  TICK_HZ: 30,             // simulation serveur
  SNAP_HZ: 15,             // snapshots envoyés aux clients
  MAX_PLAYERS: 10,         // plafond dur (humains + bots)
  LOBBY_S: 5,              // compte à rebours d'avant-match

  // ---- Monde ----
  WORLD: 2400,             // taille par défaut (carré, px)
  WORLD_MIN: 2400,         // bornes acceptées pour les cartes (éditeur admin)
  WORLD_MAX: 3600,
  WALL_T: 40,              // épaisseur des murs de bordure

  // ---- Personnage ----
  UNIT_R: 24,              // rayon de collision
  HIT_R: 34,               // rayon de touche (balle vs perso) — généreux, façon BrawlStars
  REGEN_DELAY: 3.0,        // s sans dégâts avant régénération
  REGEN_PCT: 0.14,         // % PV max / s

  // ---- Aim assist serveur (magnétisme + anticipation) ----
  ASSIST_CONE: 0.50,       // demi-angle d'acquisition autour de la visée (≈29°)
  ASSIST_MAX: 0.38,        // correction d'angle max appliquée (≈22°)
  ASSIST_LEAD: 1.0,        // anticipation du déplacement de la cible
  ASSIST_LEAD_MAX: 1.8,    // plafond d'anticipation (px)

  // ---- Effets d'état (attaques spéciales : poison, brûlure, ralenti, étourdi) ----
  POISON_TICK: 0.5,        // intervalle d'agrégation des ticks de DPS (s)
  STUN_MOVE_BLOCK: 1,      // un étourdi ne bouge plus ni ne tire

  // ---- Zone d'oxyde (force l'action — tous les modes X vs X) ----
  ZONE_START_S: 40,        // délai avant fermeture
  ZONE_SHRINK: 16,         // px/s du rayon
  ZONE_MIN_R: 220,
  ZONE_DPS0: 300,
  ZONE_DPS1: 900,

  // ---- Cubes de puissance ----
  CUBE_HP: 400,            // +PV max (soigne autant)
  CUBE_DMG_PCT: 0.08,      // +8% dégâts par cube
  CRATE_HP: 1200,
  CRATE_R: 26,
  CUBE_PICK_R: 46,         // rayon de ramassage

  // ---- Buissons (vision à proximité, façon BrawlStars) ----
  BUSH_REVEAL_R: 150,      // distance de révélation d'un joueur caché
  BUSH_FIRE_REVEAL: 0.9,   // s de révélation après un tir dans un buisson

  // ---- MEMBRES (bras / jambes) — un membre perdu par quart de vie encaissé ----
  LIMB_STAGES: 3,          // seuils à 75 % / 50 % / 25 % des PV max
  ARM_CD_MULT: 0.4,        // par bras perdu : cadence ×(1+ARM_CD_MULT)
  ARM_RANGE_LOSS: 0.15,    // par bras perdu : portée ×(1-ARM_RANGE_LOSS)
  LEG_SPEED_LOSS: 0.28,    // par jambe perdue : vitesse ×(1-LEG_SPEED_LOSS)
  MELEE_NO_ARM_R: 150,     // sans bras : attaque forcée au corps à corps (rayon)
  MELEE_NO_ARM_DMG: 0.75,  // sans bras : dégâts du coup de crise ×0.75

  // ---- À TERRE / SECONDE VIE (TOUS les modes X vs X) ----
  DOWN_TIME_S: 5.0,        // 5 s à terre sans être touché → relevé
  REVIVE_HP_PCT: 0.40,     // PV restaurés au relevage
  REVIVE_SAFE_S: 2.0,      // invulnérabilité brève après le relevage

  // ---- GRENADES (loot + mode GRENADES ONLY) : fumigène, flash, glue, feu ----
  // v2.3 : TOUTES les grenades infligent des DÉGÂTS D'IMPACT (dmg[type]) dans
  // un rayon commun impactR — EN PLUS de leur rôle (masquer / aveugler /
  // ralentir / brûler). Elles cassent aussi les caisses.
  GRENADE: {
    range: 520,            // portée de lancer (visée normalisée 0..1)
    speed: 560,            // vitesse de vol (au-dessus des murs)
    r: 11,                 // rayon du projectile
    cd: 0.8,               // délai entre deux lancers
    pickN: 2,              // grenades obtenues par ramassage
    cap: 3,                // maximum porté par type
    impactR: 150,          // rayon des dégâts d'impact (toutes les grenades)
    dmg: { smoke: 180, flash: 260, glue: 220, fire: 240 },   // dégâts d'impact
    smoke: { r: 240, t: 6.5 },   // nuage : bloque la vision (pas les balles)
    flash: { r: 340, t: 1.7 },   // aveugle ceux qui voient le point d'impact
    glue:  { r: 190, pct: 0.75, t: 2.6 },   // collage : ralenti fort
    fire:  { r: 175, t: 4.5, dps: 240 }     // flaque de feu : dégâts continus
  },
  LOOT_MAX: 14,            // loot simultané sur la carte

  // ---- Emotes & tags ----
  EMOTE_CD: 0.8,           // anti-spam emotes (s)
  TAG_CD: 6,               // anti-spam tag au sol (s)
  TAG_TTL: 20,             // durée d'affichage d'un tag au sol (s)

  // ---- Bots ----
  BOT_DIFFICULTY: { aimError: 0.11, reaction: 0.30, dodge: 0.35, aggro: 620 }
};

/** Modes de jeu OXIDE v2 — DEUX équipes s'affrontent, dernière équipe debout
 *  gagne (à terre / seconde vie actif partout). Variante « grenOnly » : les
 *  attaques classiques sont remplacées par des grenades INÉPUISABLES.
 *  1v1 : grande carte « Colisée » dédiée. */
export const MODES = {
  '1v1':    { key: '1v1',    label: '1v1',    teamSize: 1, count: 2, respawn: false, zone: true, timeS: 210, grenOnly: false },
  '2v2':    { key: '2v2',    label: '2v2',    teamSize: 2, count: 4, respawn: false, zone: true, timeS: 210, grenOnly: false },
  '3v3':    { key: '3v3',    label: '3v3',    teamSize: 3, count: 6, respawn: false, zone: true, timeS: 210, grenOnly: false },
  '4v4':    { key: '4v4',    label: '4v4',    teamSize: 4, count: 8, respawn: false, zone: true, timeS: 210, grenOnly: false },
  '1v1g':   { key: '1v1g',   label: '1v1 GRENADES',  teamSize: 1, count: 2, respawn: false, zone: true, timeS: 210, grenOnly: true },
  '2v2g':   { key: '2v2g',   label: '2v2 GRENADES',  teamSize: 2, count: 4, respawn: false, zone: true, timeS: 210, grenOnly: true },
  '3v3g':   { key: '3v3g',   label: '3v3 GRENADES',  teamSize: 3, count: 6, respawn: false, zone: true, timeS: 210, grenOnly: true },
  '4v4g':   { key: '4v4g',   label: '4v4 GRENADES',  teamSize: 4, count: 8, respawn: false, zone: true, timeS: 210, grenOnly: true }
};

/** Mode par défaut quand aucune file/mode valide n'est précisé. */
export const DEFAULT_MODE = '1v1';

/** Modes « seconde vie » : à terre 5 s → relevé, sinon élimination (TOUS ici). */
export const DOWNED_MODES = Object.keys(MODES);

/** Couleurs d'équipe (équipe 0 = bleu oxydé, équipe 1 = rouille). */
export const TEAM_COLORS = [0x3d8bff, 0xff4b3d];

export const BOT_NAMES = [
  'Rex-7', 'Sable', 'Kilo', 'Nova', 'Ratchet', 'Zed', 'Mira', 'Orion', 'Bolt', 'Vex',
  'Cendre', 'Delta', 'Falco', 'Juno', 'Titan', 'Ozone'
];

/** Couleurs de corps (teinte lisible sur fond sombre, complète le bleu/rouille d'équipe). */
export const UNIT_COLORS = [
  0x4aa3ff, 0xff5252, 0xffd23e, 0x5ede6b, 0xc46bff,
  0xff9d2e, 0x3adcd4, 0xff6ea0, 0xa8e34b, 0x8f9bff
];

/** Loot au sol : GRENADES UNIQUEMENT (fumigène, flash, glue, feu).
 *  v2.3 : les ARMES SPÉCIALES (mitraillette, canon lourd, fusil long) sont
 *  RETIRÉES du jeu — tout le monde a le même tir de base. */
export const LOOT_KINDS = ['g_smoke', 'g_flash', 'g_glue', 'g_fire'];
export const LOOT_WEIGHTS = [3, 2, 2, 2];

/** Trophées par rang final — matches à 2 équipes : victoire +8, défaite −3. */
export const RANK_TROPHIES = [8, -3];
