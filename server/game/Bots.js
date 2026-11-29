// server/game/Bots.js — IA des bots : perception, poursuite, strafe, esquive de balles,
// ramassage de cubes, destruction de caisses, survie de la zone. Partage les mêmes
// entrées qu'un humain (in.mx/my/ax/ay/ad/s/g) → équité totale.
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
  for (const t of match.units) {
    if (t === u || t.dead) continue;
    if (match.M.teamSize > 1 && t.team === u.team) continue;   // camarades : jamais des cibles
    const d = Math.hypot(t.x - u.x, t.y - u.y);
    if (d > D.aggro * 1.2) continue;
    if (t.inBush && d > CFG.BUSH_REVEAL_R + 40) continue;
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

export const Bots = {
  think(match, u, dt) {
    const bt = u.bot;
    if (!bt) return;
    if (u.dash || u.leap) return;   // pendant une super de déplacement, on subit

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

    // --- Objectifs économiques : cubes puis caisses ---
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
    if (!bt.wanderX || Math.hypot(bt.wanderX - u.x, bt.wanderY - u.y) < 70) {
      const a = Math.random() * TAU, r = Math.random() * Math.max(120, z.r * 0.75);
      bt.wanderX = z.x + Math.cos(a) * r;
      bt.wanderY = z.y + Math.sin(a) * r;
    }
    moveToward(match, u, bt.wanderX, bt.wanderY, dt);
    this.scanAim(match, u);
  },

  /** Balaye doucement la visée en errance (vigilance). */
  scanAim(match, u) {
    u.in.s = 0;
    const t = Date.now() / 1000;
    const a = u.ang + Math.sin(t * 1.7 + u.id) * 0.9;
    u.in.ax = Math.cos(a); u.in.ay = Math.sin(a);
  },

  combat(match, u, enemy, dt) {
    const bt = u.bot;
    const A = u.F.attack;
    const dx = enemy.x - u.x, dy = enemy.y - u.y;
    const d = Math.hypot(dx, dy) || 1;

    // Positionnement : portée idéale du fighter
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
    const enemyVisible = !enemy.inBush || d < CFG.BUSH_REVEAL_R;
    u.in.s = (bt.reactT <= 0 && enemyVisible && d < Math.max(D.aggro, A.range) &&
      (A.kind === 'lob' || losClear(u.x, u.y, enemy.x, enemy.y))) ? 1 : 0;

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
