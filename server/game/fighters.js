// server/game/fighters.js — Roster des fighters, chacun UNIQUE : PV, vitesse,
// munitions, type d'attaque, super, dégâts, portée. Débloqués via la route des
// Trophées (seuils croissants). Source unique partagée serveur → clients.

export const FIGHTERS = [
  {
    id: 'ranger', name: 'RANGER', role: 'Équilibré', trophies: 0, color: 0x4aa3ff,
    hp: 3600, speed: 220, ammo: 3, reload: 1.5, scale: 1.0,
    attack: { kind: 'single', name: 'Tir précis', dmg: 560, pellets: 1, spread: 0.04,
      speed: 880, range: 640, cd: 0.45, r: 12 },
    super: { kind: 'barrage', name: 'BARRAGE', dmg: 250, pellets: 7, spread: 0.18,
      speed: 950, range: 660, r: 12, charge: 5600,
      desc: 'Rafale de 7 plombs en cône serré' },
    desc: 'Le soldat polyvalent du bunker. Tir rapide, fiable, efficace à mi-portée.'
  },
  {
    id: 'brute', name: 'BRUTE', role: 'Fusil à pompe', trophies: 30, color: 0xff5252,
    hp: 4400, speed: 235, ammo: 3, reload: 1.6, scale: 1.08,
    attack: { kind: 'shotgun', name: 'Fusil à pompe', dmg: 300, pellets: 5, spread: 0.21,
      speed: 800, range: 480, cd: 0.55, r: 12 },
    super: { kind: 'charge', name: 'CHARGE', dmg: 900, dist: 420, speed: 1050,
      charge: 6400, desc: 'Dash destructeur qui traverse les caisses' },
    desc: 'Tanky et agressif : dévastateur au corps à corps, sa CHARGE fonce à travers tout.'
  },
  {
    id: 'sniper', name: 'SNIPER', role: 'Longue portée', trophies: 80, color: 0x3adcd4,
    hp: 2800, speed: 215, ammo: 3, reload: 2.2, scale: 0.96,
    attack: { kind: 'single', name: 'Balle lourde', dmg: 920, pellets: 1, spread: 0.02,
      speed: 1150, range: 900, cd: 0.9, r: 10 },
    super: { kind: 'rail', name: 'RAILGUN', dmg: 1500, speed: 1400, range: 1150, r: 14,
      charge: 5200, desc: 'Tir perforant qui traverse tous les ennemis' },
    desc: 'Fragile mais mortel : une balle lourde à très longue portée. Reste à distance.'
  },
  {
    id: 'grenadier', name: 'GRENADIER', role: 'Bombardier', trophies: 150, color: 0x5ede6b,
    hp: 3200, speed: 210, ammo: 3, reload: 1.8, scale: 1.02,
    attack: { kind: 'lob', name: 'Grenade', dmg: 620, radius: 95, speed: 640,
      range: 520, cd: 0.7, r: 13 },
    super: { kind: 'lob', name: 'MÉGA-BOMBE', dmg: 1300, radius: 175, speed: 700,
      range: 720, r: 16, charge: 6000, poison: false,
      desc: 'Explosion massive par-dessus les murs' },
    desc: 'Bombardier : ses grenades passent au-dessus des murs. Personne n\'est à l\'abri.'
  },
  {
    id: 'tank', name: 'TANK', role: 'Corps à corps', trophies: 250, color: 0xff9d2e,
    hp: 5600, speed: 200, ammo: 4, reload: 1.2, scale: 1.18,
    attack: { kind: 'melee', name: 'Double poinçon', dmg: 660, radius: 155, arc: 1.3,
      range: 155, cd: 0.42 },
    super: { kind: 'leap', name: 'SAUT DE CHOC', dmg: 950, radius: 135, dist: 430,
      charge: 7600, desc: 'Bond au-dessus des murs, impact au sol' },
    desc: 'Une montagne de muscles : énorme PV, poinçons courts, SAUT par-dessus les murs.'
  },
  {
    id: 'viper', name: 'VIPER', role: 'Assassin', trophies: 400, color: 0xc46bff,
    hp: 2900, speed: 252, ammo: 3, reload: 1.3, scale: 0.92,
    attack: { kind: 'darts', name: 'Dards venimeux', dmg: 230, pellets: 3, spread: 0.13,
      speed: 840, range: 560, cd: 0.5, r: 9, poison: { dps: 110, dur: 3 } },
    super: { kind: 'lob', name: 'NUÉE TOXIQUE', dmg: 500, radius: 150, speed: 700,
      range: 640, r: 15, charge: 5600, poison: { dps: 140, dur: 3 },
      desc: 'Bombe à poison : zone contaminée, dégâts continus' },
    desc: 'L\'assassin la plus rapide du bunker : dards de poison qui rongent la vie.'
  }
];

export const fighterById = (id) => FIGHTERS.find(f => f.id === id) || FIGHTERS[0];

/** Palier de trophées atteint ? */
export const unlockedFighter = (trophies, f) => trophies >= f.trophies;

/** IDs des fighters débloqués pour un total de trophées. */
export function unlockedIds(trophies) {
  return FIGHTERS.filter(f => trophies >= f.trophies).map(f => f.id);
}

/** Gains de trophées selon le rang final (1er → 10e). Showdown façon BrawlStars. */
export const RANK_TROPHIES = [8, 6, 4, 2, 1, 0, -1, -2, -3, -4];

export const trophiesForRank = (rank) => RANK_TROPHIES[Math.min(RANK_TROPHIES.length, Math.max(1, rank)) - 1] || 0;
