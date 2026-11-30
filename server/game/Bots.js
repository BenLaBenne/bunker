// server/game/Bots.js — IA des bots : perception, poursuite, strafe, esquive de balles,
// ramassage de cubes et de loot, destruction de caisses, survie de la zone,
// GRENADES du duel, achèvement des joueurs À TERRE, et CACHE-CACHE :
//  · « props » : bots qui errent paisiblement (ils se confondent avec le joueur caché) ;
//  · chercheur (bot) : patrouille et tire sur les suspects avec ses X chances.
// Partage les mêmes entrées qu'un humain (in.mx/my/ax/ay/ad/s/g) → équité totale.
// Fighter-aware : portée idéale et usage de la super dépendent du fighter.
import { CFG } from './const.js';
import { losClear, findPath } from './map.js';

const TAU = Math.PI * 2;
const norm = a => { a %= TAU; if (a > Math.PI) a -= TAU; if (a < -Math.PI) a += TAU; return a; };
const D = CFG.BOT_DIFFICULTY;

/** Portée de combat idéale selon le fighter. */
function idealRange(u) {
  const A = u.F.attack;
  switch (A.kind) {
    case 'melee': return 60;
    case 'shotgun': return 230;
    case 'lob': return 360;
    case 'single': return Math.min(420, A.range * 0.55);
    case 'darts': return 300;
    default: return 320;
  }
}

function visibleEnemy(match, u) {
  let best = null, bd = Infinity;
  // Priorité : achever un joueur À TERRE (sinon il se relève !)
  for (const t of match.units) {
    if (t === u || t.dead || !t.downed) continue;
    if (match.M.teamSize > 1 && t.team === u.team) continue;
    const d = Math.hypot(t.x - u.x, t.y - u.y);
    if (d < D.aggro * 1.4 && (d < bd || !best)) { bd = d; best = t; }
  }
  if (best) return best;
  for (const t of match.units) {
    if (t === u || t.dead) continue;
    if (match.M.teamSize > 1 && t.team === u.team) continue;   // camarades : jamais des cibles
    const d = Math.hypot(t.x - u.x, t.y - u.y);
    if (d > D.aggro * 1.2) continue;
    if (t.inBush && d > CFG.BUSH_REVEAL_R + 40) continue;
    if (match.inSmoke(t) && d > 150) continue;                 // caché par un fumigène
    if (u.F.attack.kind !== 'lob' && !losClear(u.x, u.y, t.x, t.y)) continue;
    if (d < bd) { bd = d; best = t; }
  }
  return best;
}

function incomingBullet(match, u) {
  for (const b of match.bullets) {
    if (b.owner === u.id || b.kind === 'lob') continue;
    const dx = u.x - b.x, dy = u.y - b.y;
    const d = Math.hypot(dx, dy);
    if (d > 260) continue;
    const dot = (Math.cos(b.ang) * dx + Math.sin(b.ang) * dy) / (d || 1);
    if (dot > 0.75) return true;
  }
  return false;
}

/** Suit un chemin A* (recalculé régulièrement) ou fonce en ligne droite si dégagé. */
function moveToward(match, u, tx, ty, dt) {
  const bt = u.bot;
  const dist = Math.hypot(tx - u.x, ty - u.y);
  if (dist < 50) { u.in.mx = 0; u.in.my = 0; return; }
  if (losClear(u.x, u.y, tx, ty)) { bt.path = []; bt.pathI = 0; steer(u, tx, ty); return; }
  bt.pathT -= dt;
  if (!bt.path.length || bt.pathT <= 0) {
    bt.path = findPath(u.x, u.y, tx, ty);
    bt.pathI = 0;
    bt.pathT = 0.8 + Math.random() * 0.4;
  }
  if (bt.path.length) {
    while (bt.pathI < bt.path.length - 1 && Math.hypot(bt.path[bt.pathI][0] - u.x, bt.path[bt.pathI][1] - u.y) < 55) bt.pathI++;
    const [nx, ny] = bt.path[bt.pathI];
    steer(u, nx, ny);
  } else steer(u, tx, ty);
}

function steer(u, tx, ty) {
  const d = Math.hypot(tx - u.x, ty - u.y) || 1;
  u.in.mx = (tx - u.x) / d; u.in.my = (ty - u.y) / d;
}

/** Errance générique (props du cache-cache + errance de combat). */
function wander(match, u, dt, scan) {
  const bt = u.bot;
  if (!bt.wanderX || Math.hypot(bt.wanderX - u.x, bt.wanderY - u.y) < 70) {
    const a = Math.random() * TAU, r = Math.random() * Math.max(120, match.zone.r * 0.75);
    bt.wanderX = match.zone.x + Math.cos(a) * r;
    bt.wanderY = match.zone.y + Math.sin(a) * r;
  }
  moveToward(match, u, bt.wanderX, bt.wanderY, dt);
  if (scan !== false) scanAim(match, u);
}

/** Balaye doucement la visée en errance (vigilance). */
function scanAim(match, u) {
  u.in.s = 0;
  const t = Date.now() / 1000;
  const a = u.ang + Math.sin(t * 1.7 + u.id) * 0.9;
  u.in.ax = Math.cos(a); u.in.ay = Math.sin(a);
}

export const Bots = {
  think(match, u, dt) {
    const bt = u.bot;
    if (!bt) return;
    if (u.dash || u.leap) return;   // pendant une super de déplacement, on subit

    // ---- CACHE-CACHE : comportements dédiés ----
    if (match.mode === 'prophunt') {
      if (u.role === 'seeker') return this.seekerThink(match, u, dt);
      return wander(match, u, dt);          // props (et caché bot) : errent paisiblement
    }

    // --- Perception ---
    const enemy = visibleEnemy(match, u);
    if (enemy && bt.target !== enemy.id) { bt.target = enemy.id; bt.reactT = D.reaction; }
    else if (!enemy) bt.target = null;

    // --- Danger : zone de radium prioritaire (modes survie uniquement) ---
    const z = match.zone;
    const dz = Math.hypot(u.x - z.x, u.y - z.y);
    const mustRun = match.M.zone && dz > z.r - 90;
    if (mustRun) {
      const a = Math.random() * TAU, r = Math.random() * Math.max(60, z.r * 0.5);
      moveToward(match, u, z.x + Math.cos(a) * r, z.y + Math.sin(a) * r, dt);
      if (enemy && Math.abs(dz - Math.hypot(enemy.x - z.x, enemy.y - z.y)) < 400) {
        this.combat(match, u, enemy, dt);      // se bat en reculant vers la zone
      }
      return;
    }

    // --- Esquive de balles ---
    bt.dodgeT -= dt;
    if (bt.dodgeT <= 0 && incomingBullet(match, u) && Math.random() < D.dodge) {
      bt.dodgeT = 0.35;
      bt.strafe = Math.random() < 0.5 ? 1 : -1;
    }
    if (bt.dodgeT > 0 && enemy) {
      const a = Math.atan2(enemy.y - u.y, enemy.x - u.x) + Math.PI / 2 * bt.strafe;
      u.in.mx = Math.cos(a); u.in.my = Math.sin(a);
      this.combat(match, u, enemy, dt);
      return;
    }

    // --- Combat ---
    if (enemy) { this.combat(match, u, enemy, dt); return; }

    // --- Objectifs économiques : loot (duel) puis cubes puis caisses ---
    if (match.mode === 'duel') {
      let loot = null, ld = Infinity;
      for (const l of match.loot) {
        const d = Math.hypot(l.x - u.x, l.y - u.y);
        if (d < ld) { ld = d; loot = l; }
      }
      if (loot && ld < 520) {
        moveToward(match, u, loot.x, loot.y, dt);
        scanAim(match, u);
        return;
      }
    }
    let goal = null, gd = Infinity;
    for (const c of match.cubes) {
      const d = Math.hypot(c.x - u.x, c.y - u.y);
      if (d < gd) { gd = d; goal = c; }
    }
    if (goal) { moveToward(match, u, goal.x, goal.y, dt); this.scanAim(match, u); return; }

    let crate = null; gd = Infinity;
    for (const c of match.crates) {
      if (c.hp <= 0) continue;
      const d = Math.hypot(c.x - u.x, c.y - u.y);
      if (d < gd) { gd = d; crate = c; }
    }
    if (crate && gd < 460) {
      moveToward(match, u, crate.x, crate.y, dt);
      const a = Math.atan2(crate.y - u.y, crate.x - u.x);
      u.in.ax = Math.cos(a); u.in.ay = Math.sin(a);
      u.in.ad = Math.max(0.25, Math.min(1, gd / u.F.attack.range));
      u.in.s = gd < Math.max(240, u.F.attack.range) ? 1 : 0;
      return;
    }

    // --- Errance dans la zone sûre ---
    wander(match, u, dt, false);
    this.scanAim(match, u);
  },

  /** CACHE-CACHE — le chercheur (bot) patrouille et tire sur les suspects. */
  seekerThink(match, u, dt) {
    const bt = u.bot;
    // Choix d'une cible suspecte : n'importe quelle unité visible (props + caché)
    let suspect = null, sd = Infinity;
    for (const t of match.units) {
      if (t === u || t.dead || t.downed) continue;
      const d = Math.hypot(t.x - u.x, t.y - u.y);
      if (d > D.aggro) continue;
      if (t.inBush && d > CFG.BUSH_REVEAL_R + 60) continue;
      if (!losClear(u.x, u.y, t.x, t.y)) continue;
      // Un suspect qui BOUGE est plus intéressant qu'un prop immobile
      const score = d - (t.moved ? 220 : 0);
      if (score < sd) { sd = score; suspect = t; }
    }
    if (suspect) {
      this.combat(match, u, suspect, dt);
      // Le chercheur dose ses tirs : il ne gaspille pas tout d'un coup
      bt.reactT -= dt;
      if (bt.reactT <= 0 && u.shots > 0 && Math.random() < 0.25) {
        u.in.s = 1;
        bt.reactT = 0.9 + Math.random() * 1.2;
      }
      return;
    }
    wander(match, u, dt);
  },

  scanAim(match, u) {
    scanAim(match, u);
  },

  combat(match, u, enemy, dt) {
    const bt = u.bot;
    const A = u.F.attack;
    const dx = enemy.x - u.x, dy = enemy.y - u.y;
    const d = Math.hypot(dx, dy) || 1;

    // Positionnement : portée idéale du fighter (impossible sans jambes)
    if (u.legs > 0) {
      bt.strafeT -= dt;
      if (bt.strafeT <= 0) { bt.strafe = Math.random() < 0.5 ? 1 : -1; bt.strafeT = 0.9 + Math.random() * 1.1; }
      let mx = 0, my = 0;
      const ideal = idealRange(u);
      if (d > ideal + 60) { mx += dx / d; my += dy / d; }
      else if (d < ideal - 90) { mx -= dx / d; my -= dy / d; }
      mx += -dy / d * bt.strafe * 0.9;
      my += dx / d * bt.strafe * 0.9;
      const ml = Math.hypot(mx, my) || 1;
      u.in.mx = mx / ml; u.in.my = my / ml;
    } else { u.in.mx = 0; u.in.my = 0; }

    // Visée avec erreur (croissante avec la distance) + anticipation
    bt.reactT -= dt;
    const err = bt.aimErr || D.aimError;
    const tof = d / A.speed;
    const px = enemy.x + Math.max(-90, Math.min(90, enemy.vx * tof));
    const py = enemy.y + Math.max(-90, Math.min(90, enemy.vy * tof));
    const spreadErr = err * (0.6 + (d / A.range) * 1.6);
    const a = Math.atan2(py - u.y, px - u.x) + (Math.random() * 2 - 1) * spreadErr;
    u.in.ax = Math.cos(a); u.in.ay = Math.sin(a);
    // Distance normalisée pour les lancers de grenades / le saut
    u.in.ad = Math.max(0.25, Math.min(1, d / A.range));
    const enemyVisible = (!enemy.inBush || d < CFG.BUSH_REVEAL_R) &&
      !(match.inSmoke(enemy) && d > 150);
    u.in.s = (bt.reactT <= 0 && enemyVisible && d < Math.max(D.aggro, A.range) &&
      (A.kind === 'lob' || losClear(u.x, u.y, enemy.x, enemy.y))) ? 1 : 0;

    // Grenades (duel) : usage opportuniste à moyenne portée
    if (match.mode === 'duel' && d < 480 && d > 140) {
      const total = u.gren.smoke + u.gren.flash + u.gren.glue + u.gren.fire;
      if (total > 0 && Math.random() < 0.02) {
        match.throwGrenade(u, a, Math.max(0.25, Math.min(1, d / CFG.GRENADE.range)));
      }
    }

    // Super à bon escient selon le fighter
    if (u.chg >= 1) this.trySuper(match, u, enemy, d);
  },

  trySuper(match, u, enemy, d) {
    const S = u.F.super;
    const a = Math.atan2(enemy.y - u.y, enemy.x - u.x);
    u.in.ax = Math.cos(a); u.in.ay = Math.sin(a);
    u.in.ad = Math.max(0.25, Math.min(1, d / Math.max(1, S.range || S.dist || 400)));
    switch (S.kind) {
      case 'charge': if (d < 380 && d > 90) u.in.g = 1; break;
      case 'leap': if (d < 400 && d > 110) u.in.g = 1; break;
      case 'rail': if (d < S.range * 0.9 && losClear(u.x, u.y, enemy.x, enemy.y)) u.in.g = 1; break;
      case 'barrage': if (d < S.range) u.in.g = 1; break;
      case 'lob': if (d < S.range) u.in.g = 1; break;
    }
  }
};
