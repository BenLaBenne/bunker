// server/game/const.js — Constantes globales de gameplay (showdown BrawlStars-like).
// Monde en pixels, serveur autoritaire à 30 Hz, snapshots 15 Hz.
// Les stats d'attaque / super / PV / vitesse sont par FIGHTER (voir fighters.js).

export const CFG = {
  // ---- Réseau / simulation ----
  TICK_HZ: 30,             // simulation serveur
  SNAP_HZ: 15,             // snapshots envoyés aux clients
  MAX_PLAYERS: 10,         // 1 humain min + bots pour compléter
  LOBBY_S: 5,              // compte à rebours d'avant-match
  MATCH_MAX_S: 210,        // garde-fou

  // ---- Monde ----
  WORLD: 2400,             // taille du monde (carré, px)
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

  // ---- Effets d'état ----
  POISON_TICK: 0.5,        // intervalle des ticks de poison (s)

  // ---- Zone de radium (force l'action) ----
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

  // ---- Buissons (se cacher) ----
  BUSH_REVEAL_R: 150,      // distance à laquelle un joueur caché est révélé

  // ---- Bots ----
  BOT_DIFFICULTY: { aimError: 0.11, reaction: 0.30, dodge: 0.35, aggro: 620 }
};

export const BOT_NAMES = [
  'Rex-7', 'Sable', 'Kilo', 'Nova', 'Ratchet', 'Zed', 'Mira', 'Orion', 'Bolt', 'Vex',
  'Cendre', 'Delta', 'Falco', 'Juno', 'Titan', 'Ozone'
];

/** Couleurs des personnages (palette vive lisible sur fond sombre). */
export const UNIT_COLORS = [
  0x4aa3ff, 0xff5252, 0xffd23e, 0x5ede6b, 0xc46bff,
  0xff9d2e, 0x3adcd4, 0xff6ea0, 0xa8e34b, 0x8f9bff
];
