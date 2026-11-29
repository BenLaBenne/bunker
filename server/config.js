// server/config.js — Constantes serveur + configuration de jeu (modifiable via l'admin)

export const SERVER = {
  TICK_MS: 50,            // 20 ticks/s — simulation autoritaire
  SNAPSHOT_HZ: 15,        // envoi des snapshots (15 Hz : cible fluide à viser)
  VISION_HZ: 4,           // recalcul de la vision par joueur
  VISION_RADIUS: 8,       // rayon de vision (cases) — style Among Us
  PLAYER_RADIUS: 0.32,    // rayon de collision (cases)
  INTERACT_RANGE: 1.5,    // portée d'interaction (réparation)
  PROJECTILE_SPEED: 8.5,  // vitesse des balles (cases/s) — lisible et esquivable
  HIT_RADIUS: 0.52,       // rayon de contact balle→joueur (généreux, façon Brawl Stars)
  // ---- Aim assist autoritaire (magnétisme des balles) ----
  ASSIST_CONE: 0.34,      // demi-angle d'acquisition (rad ≈ 19°) autour de la visée
  ASSIST_CORRECT: 0.26,   // correction d'angle max appliquée (rad ≈ 15°)
  ASSIST_LEAD: 1.0,       // anticipation du déplacement cible (× temps de vol)
  ASSIST_LEAD_MAX: 1.2,   // plafond d'anticipation (cases)
  // ---- Régénération hors combat (rythme Brawl Stars) ----
  REGEN_DELAY_S: 3.5,     // délai sans dégâts avant régénération
  REGEN_PCT: 0.11,        // % des PV max régénérés par seconde
  // ---- Récompense d'élimination ----
  KILL_HEAL: 15,          // PV rendus au tueur
  KILL_BOOST_S: 2.5,      // adrénaline : vitesse ×1.15
  KILL_BOOST_MULT: 1.15,
  // ---- Zone de radium qui se referme (force l'action) ----
  ZONE_DELAY_S: 75,       // délai avant que la zone commence à se refermer
  ZONE_SHRINK: 0.22,      // vitesse de fermeture (cases/s du rayon)
  ZONE_MIN_R: 5,          // rayon minimal de la zone sûre
  ZONE_DPS_BASE: 4,       // dégâts/s hors zone au début
  ZONE_DPS_MAX: 12,       // dégâts/s hors zone à la fin
  // ---- Sabotages façon Among Us ----
  SABOTAGE_FIRST_S: 40,   // premier sabotage
  SABOTAGE_INTERVAL_S: 45,// intervalle entre sabotages
  SABOTAGE_DRAIN: 0.35,   // progression volée sur la station ciblée
  HAZARD_DPS: 5,          // dégâts/s des zones dangereuses (tuiles 'x')
  DISCONNECT_GRACE_S: 45, // délai avant qu'un joueur déconnecté soit pris en charge par un bot
  MAX_MATCH_S: 2400       // garde-fou : durée max d'une partie
};

// Configuration de jeu par défaut — chaque valeur est stockée dans la table
// game_config et modifiable depuis le panneau Admin (Parties > Règles).
export const DEFAULT_GAME_CONFIG = {
  maxPlayers: 10,
  fillBots: true,
  botDifficulty: 'normal',          // easy | normal | hard
  minHumansToStart: 1,
  lobbyCountdownS: 12,              // délai avant le lancement après le premier joueur en file
  // Armure (pool qui encaisse une partie des dégâts)
  armorMax: 100,
  startArmor: 50,
  killArmorBonus: 15,
  taskArmorBonus: 5,
  // Récompenses
  killCoins: 25,
  taskCoins: 10,
  winCoins: 100,
  loseCoins: 25,
  xpBase: 20,
  xpKill: 15,
  xpTask: 8,
  xpWin: 50,
  trophiesWin: 8,
  trophiesLose: 4,
  xpPerPassLevel: 100
};

// Difficultés des bots
export const BOT_DIFFICULTY = {
  easy:   { aggro: 3.0, reaction: 0.75, aimError: 0.55, taskSpeed: 0.55, dodge: 0.1 },
  normal: { aggro: 4.2, reaction: 0.50, aimError: 0.30, taskSpeed: 0.70, dodge: 0.3 },
  hard:   { aggro: 6.0, reaction: 0.25, aimError: 0.15, taskSpeed: 0.9,  dodge: 0.55 }
};

export const BOT_NAMES = [
  'Rex-7', 'Sable', 'Kilo', 'Nova', 'Ratchet', 'Zed', 'Mira', 'Orion', 'Bolt', 'Vex',
  'Cendre', 'Delta', 'Falco', 'Indy', 'Juno'
];
