// server/game/const.js — Constantes globales de gameplay (showdown façon BrawlStars).
// Monde en pixels, serveur autoritaire à 30 Hz, snapshots 15 Hz.
// Les stats d'attaque / super / PV / vitesse sont par FIGHTER (voir fighters.js).

export const CFG = {
  // ---- Réseau / simulation ----
  TICK_HZ: 30,             // simulation serveur
  SNAP_HZ: 15,             // snapshots envoyés aux clients
  MAX_PLAYERS: 10,         // unités par match (humains + bots)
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

  // ---- Zone de radium (force l'action — modes survie uniquement) ----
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

  // ---- Réapparition (DM / TDM) ----
  RESPAWN_S: 3.0,          // délai avant retour en jeu
  RESPAWN_SAFE_R: 380,     // distance min aux ennemis au respawn

  // ---- MEMBRES (bras / jambes) — un membre perdu par quart de vie encaissé ----
  LIMB_STAGES: 3,          // seuils à 75 % / 50 % / 25 % des PV max
  ARM_CD_MULT: 0.4,        // par bras perdu : cadence ×(1+ARM_CD_MULT)
  ARM_RANGE_LOSS: 0.15,    // par bras perdu : portée ×(1-ARM_RANGE_LOSS)
  LEG_SPEED_LOSS: 0.28,    // par jambe perdue : vitesse ×(1-LEG_SPEED_LOSS)
  MELEE_NO_ARM_R: 150,     // sans bras : attaque forcée au corps à corps (rayon)
  MELEE_NO_ARM_DMG: 0.75,  // sans bras : dégâts du coup de crise ×0.75

  // ---- À TERRE / REVIVE (showdown solo · duo · trio) ----
  DOWN_TIME_S: 5.0,        // 5 s à terre sans être touché → relevé
  REVIVE_HP_PCT: 0.40,     // PV restaurés au relevage
  REVIVE_SAFE_S: 2.0,      // invulnérabilité brève après le relevage

  // ---- GRENADES (loot du DUEL) : fumigène, flash, glue, feu ----
  GRENADE: {
    range: 520,            // portée de lancer (visée normalisée 0..1)
    speed: 560,            // vitesse de vol (au-dessus des murs)
    r: 11,                 // rayon du projectile
    cd: 0.8,               // délai entre deux lancers
    pickN: 2,              // grenades obtenues par ramassage
    cap: 3,                // maximum porté par type
    smoke: { r: 240, t: 6.5 },   // nuage : bloque la vision (pas les balles)
    flash: { r: 340, t: 1.7 },   // aveugle ceux qui voient le point d'impact
    glue:  { r: 190, pct: 0.75, t: 2.6 },   // collage : ralenti fort
    fire:  { r: 175, t: 4.5, dps: 240 }     // flaque de feu : dégâts continus
  },
  GUN_BUFF_T: 20,          // durée d'une arme ramassée (s)
  LOOT_MAX: 14,            // loot simultané sur la carte du duel

  // ---- CACHE-CACHE (prophunt) ----
  PROP_SHOTS: 8,           // tirs du chercheur ("X chances")
  DISG_T: 7,               // durée de la transformation en bot
  DISG_CD: 14,             // recharge de la transformation

  // ---- Emotes & tags ----
  EMOTE_CD: 0.8,           // anti-spam emotes (s)
  TAG_CD: 6,               // anti-spam tag au sol (s)
  TAG_TTL: 20,             // durée d'affichage d'un tag au sol (s)

  // ---- Bots ----
  BOT_DIFFICULTY: { aimError: 0.11, reaction: 0.30, dodge: 0.35, aggro: 620 }
};

/** Modes de jeu. teamSize = taille d'une équipe, count = nombre d'unités,
 *  respawn = réapparition après mort, killTarget = fin de match au score,
 *  zone = zone de radium active.
 *  duel : 1v1 en 3 manches, grande carte, loot (armes + grenades).
 *  prophunt : cache-cache — le chercheur a X tirs pour trouver le joueur
 *  caché parmi les bots (props) ; transformation en bot possible. */
export const MODES = {
  solo:     { key: 'solo',     label: 'SURVIE SOLO', teamSize: 1, count: 10, respawn: false, zone: true,  killTarget: 0,  timeS: 210 },
  duo:      { key: 'duo',      label: 'SURVIE DUO',  teamSize: 2, count: 10, respawn: false, zone: true,  killTarget: 0,  timeS: 210 },
  trio:     { key: 'trio',     label: 'SURVIE TRIO', teamSize: 3, count: 9,  respawn: false, zone: true,  killTarget: 0,  timeS: 210 },
  dm:       { key: 'dm',       label: 'DM',          teamSize: 1, count: 10, respawn: true,  zone: false, killTarget: 12, timeS: 180 },
  tdm:      { key: 'tdm',      label: 'TDM',         teamSize: 5, count: 10, respawn: true,  zone: false, killTarget: 20, timeS: 180 },
  duel:     { key: 'duel',     label: 'DUEL 1v1',    teamSize: 1, count: 2,  respawn: false, zone: false, killTarget: 0,  timeS: 90, rounds: 3 },
  prophunt: { key: 'prophunt', label: 'CACHE-CACHE', teamSize: 1, count: 8,  respawn: false, zone: false, killTarget: 0,  timeS: 150, shots: CFG.PROP_SHOTS }
};

/** Modes « showdown » : à terre / revive actif. */
export const DOWNED_MODES = ['solo', 'duo', 'trio'];

/** Couleurs d'équipe (TDM : bleu / rouge — duo/trio : repère camarades). */
export const TEAM_COLORS = [0x3d8bff, 0xff4b3d, 0x5ede6b, 0xffd23e, 0xc46bff];

export const BOT_NAMES = [
  'Rex-7', 'Sable', 'Kilo', 'Nova', 'Ratchet', 'Zed', 'Mira', 'Orion', 'Bolt', 'Vex',
  'Cendre', 'Delta', 'Falco', 'Juno', 'Titan', 'Ozone'
];

/** Couleurs des personnages (palette vive lisible sur fond sombre). */
export const UNIT_COLORS = [
  0x4aa3ff, 0xff5252, 0xffd23e, 0x5ede6b, 0xc46bff,
  0xff9d2e, 0x3adcd4, 0xff6ea0, 0xa8e34b, 0x8f9bff
];

/** Loot du DUEL : grenades (fumigène, flash, glue, feu) + armes améliorées. */
export const LOOT_KINDS = ['g_smoke', 'g_flash', 'g_glue', 'g_fire', 'w_rapid', 'w_heavy', 'w_reach'];
export const LOOT_WEIGHTS = [3, 2, 2, 2, 3, 2, 2];
export const GUN_NAMES = { rapid: 'MITRAILLETTE', heavy: 'CANON LOURD', reach: 'FUSIL LONG' };
