// server/game/Bots.js — IA des bots FORMAT 2 : deux profils émergents.
//  - "hunter" : traque les autres joueurs/bots et tire pour gagner en solo.
//  - "fixer"  : court réparer les stations (victoire collective), fuit et
//    riposte si agressé. Difficulté configurable par l'admin.
import { astarFloor } from './Pathfinding.js';
import { pointVisible, los } from './Vision.js';
import { SERVER } from '../config.js';

const clamp2 = (v) => Math.max(-1.0, Math.min(1.0, v));

function pathTo(match, bot, tx, ty) {
  return astarFloor(match.map, Math.floor(bot.x), Math.floor(bot.y), tx, ty);
}

function followPath(match, bot, dt) {
  const b = bot.bot;
  if (!b.path || b.pathIdx >= b.path.length) return false;
  const node = b.path[b.pathIdx];
  const tx = node.x + 0.5, ty = node.y + 0.5;
  const d = Math.hypot(tx - bot.x, ty - bot.y);
  if (d < 0.18) { b.pathIdx++; return b.pathIdx < b.path.length; }
  const vx = (tx - bot.x) / (d || 1), vy = (ty - bot.y) / (d || 1);
  match.moveEntity(bot, vx, vy, match.speedOf(bot), dt);
  return true;
}

function setPath(match, bot, path) {
  bot.bot.path = path;
  bot.bot.pathIdx = 0;
}

function nearestUndoneStation(match, bot) {
  let best = null, bestD = 1e9;
  for (const st of match.map.stations) {
    const state = match.stations.get(st.id);
    if (!state || state.done) continue;
    const d = Math.hypot(st.x + 0.5 - bot.x, st.y + 0.5 - bot.y);
    if (d < bestD) { best = st; bestD = d; }
  }
  return best;
}

export function updateBots(match, dt) {
  const diff = match.diff;
  const tickN = match.tickN || 0;
  for (const bot of match.players.values()) {
    const isBot = bot.kind === 'bot' || bot.botControlled;
    if (!isBot) continue;
    if (!bot.alive || match.phase === 'ended') continue;
    if (bot.kind === 'human' && bot.connected) continue;
    const b = bot.bot;
    bot.vx = 0; bot.vy = 0; // vélocité réelle recalculée par moveEntity si déplacement
    bot.attackCd = Math.max(0, bot.attackCd - dt);
    bot.specialCd = Math.max(0, bot.specialCd - dt);

    // 1) cible ennemie visible ? — scan LOS étagé (1 tick sur 2 par bot,
    //    phase décalée) : entre les scans on réutilise la cible précédente.
    let enemy = null, bestD = 1e9;
    if ((tickN + bot.scanPhase) % 2 === 0) {
      for (const q of match.players.values()) {
        if (q === bot || !q.alive) continue;
        if (match.clock < q.cloakUntil) continue;
        if (match.clock < q.spawnProtectUntil) continue; // pas de spawn-camping
        const dx = q.x - bot.x, dy = q.y - bot.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD && d2 < diff.aggro * diff.aggro && pointVisible(match.map, bot.x, bot.y, q.x, q.y, diff.aggro)) {
          enemy = q; bestD = Math.sqrt(d2);
        }
      }
      if (enemy) {
        b.targetId = enemy.id;
        b.scanD = bestD;
      } else {
        b.targetId = null;
      }
    } else if (b.targetId) {
      // résolution sans LOS : la visibilité sera re-testée au prochain scan
      const t = match.players.get(b.targetId);
      if (t && t.alive && match.clock >= t.cloakUntil) {
        const dx = t.x - bot.x, dy = t.y - bot.y;
        bestD = Math.hypot(dx, dy);
        if (bestD < diff.aggro) enemy = t;
        else b.targetId = null;
      } else b.targetId = null;
    }

    // riposte : touché sans cible → traque l'agresseur quelques secondes
    if (!enemy && bot.lastHitBy && match.clock - (bot.lastHitAt ?? -99) < 0.25) {
      b.revengeUntil = match.clock + 4;
    }
    if (!enemy && b.revengeUntil && match.clock < b.revengeUntil) {
      const t = match.players.get(bot.lastHitBy);
      if (t && t.alive && match.clock >= t.cloakUntil) {
        const dd = Math.hypot(t.x - bot.x, t.y - bot.y);
        if (dd < diff.aggro * 2) { enemy = t; bestD = dd; b.revenge = true; }
        else b.revengeUntil = 0;
      } else b.revengeUntil = 0;
    }
    if (!enemy) b.revenge = false;

    // 2) combat (les deux profils ripostent, le hunter chasse)
    if (enemy && (bot.role === 'hunter' || bestD < diff.aggro * 0.75 || b.revenge || bot.hp < bot.maxHp * 0.5)) {
      if (b.targetId !== enemy.id) {
        b.targetId = enemy.id;
        b.reactAt = match.clock + diff.reaction;
      }
      if (match.clock >= b.reactAt) {
        const st = bot.stats;
        const d = Math.hypot(enemy.x - bot.x, enemy.y - bot.y);
        // un fixer blessé fuit d'abord
        if (bot.role === 'fixer' && bot.hp < bot.maxHp * 0.4 && Math.random() < 0.8) {
          if (!b.path || match.clock > b.repathAt) {
            const awayX = Math.max(1, Math.min(match.map.w - 2, Math.floor(bot.x + (bot.x - enemy.x) * 2)));
            const awayY = Math.max(1, Math.min(match.map.h - 2, Math.floor(bot.y + (bot.y - enemy.y) * 2)));
            const p = pathTo(match, bot, awayX, awayY);
            if (p) { setPath(match, bot, p); b.repathAt = match.clock + 1; b.goal = { kind: 'flee' }; }
          }
        } else if (bot.role === 'hunter' || d < st.attack_range * 1.1) {
          // approcher et tirer
          if (d > st.attack_range * 0.85) {
            if (!b.path || b.goal?.kind !== 'fight' || match.clock > b.repathAt) {
              const p = pathTo(match, bot, Math.floor(enemy.x), Math.floor(enemy.y));
              if (p) { setPath(match, bot, p); b.goal = { kind: 'fight' }; b.repathAt = match.clock + 0.6; }
            }
          } else {
            b.path = null;
          }
        }
        // tir avec erreur de visée + ANTICIPATION (lead) : vise là où la cible
        // sera quand la balle arrive — les duels restent gagnables mais réels
        if (bot.attackCd <= 0 && d <= bot.stats.attack_range
            && los(match.map, bot.x, bot.y, enemy.x, enemy.y)) {
          const tFly = d / SERVER.PROJECTILE_SPEED;
          const leadT = Math.min(tFly, 1.0);
          const tx = enemy.x + clamp2(enemy.vx * leadT), ty2 = enemy.y + clamp2(enemy.vy * leadT);
          const ang = Math.atan2(ty2 - bot.y, tx - bot.x) + (Math.random() - 0.5) * diff.aimError;
          match.tryAttack(bot, Math.cos(ang), Math.sin(ang));
        }
        // compétence spéciale
        if (bot.specialCd <= 0 && d < bot.stats.attack_range && Math.random() < 0.02) {
          match.useSpecial(bot);
        }
        // strafe en duel à portée : oscillation latérale — dur à toucher, vivant
        if (!b.path && d <= bot.stats.attack_range * 1.15) {
          if (match.clock >= (b.strafeAt || 0)) {
            b.strafeDir = Math.random() < 0.5 ? -1 : 1;
            b.strafeAt = match.clock + 0.8 + Math.random() * 0.9;
          }
          const nx = ((enemy.y - bot.y) / (d || 1)) * (b.strafeDir || 1);
          const ny = (-(enemy.x - bot.x) / (d || 1)) * (b.strafeDir || 1);
          match.moveEntity(bot, nx, ny, match.speedOf(bot) * 0.7, dt);
        } else {
          followPath(match, bot, dt);
        }
        continue;
      }
    } else {
      b.targetId = null;
    }

    // 3) réparer la station non terminée la plus proche (fixers, et hunters
    //    quand ils n'ont personne à chasser ET que le bunker est presque fini)
    //    → sélection en cache, recalcul 1×/s ou quand la station est finie
    const urgent = match.chronoS - match.clock < 60 && match.bunkerProgress < 100;
    const wantRepair = bot.role === 'fixer' || urgent || match.bunkerProgress >= 70;
    let task = null;
    if (wantRepair) {
      task = b.cachedTask && !match.stations.get(b.cachedTask.id)?.done
        && match.clock <= (b.taskCheckAt || 0) ? b.cachedTask : null;
      if (!task) {
        task = nearestUndoneStation(match, bot);
        b.cachedTask = task;
        b.taskCheckAt = match.clock + 1;
      }
    } else {
      b.cachedTask = null;
    }
    if (task) {
      if (!b.goal || b.goal.kind !== 'task' || b.goal.taskId !== task.id || match.clock > b.repathAt) {
        const p = pathTo(match, bot, task.x, task.y);
        if (p) { setPath(match, bot, p); b.goal = { kind: 'task', taskId: task.id }; b.repathAt = match.clock + 3; }
      }
      const reached = Math.hypot(task.x + 0.5 - bot.x, task.y + 0.5 - bot.y) < 1.2;
      if (reached) {
        b.path = null;
        const stt = match.stations.get(task.id);
        if (stt && !stt.done) {
          const rate = (bot.stats.repair_mult || 1) * diff.taskSpeed;
          stt.progress = Math.min(1, stt.progress + dt / task.duration * rate);
          bot.taskContrib[task.id] = (bot.taskContrib[task.id] || 0) + dt / task.duration * rate;
          bot.repairing = true;
          if (stt.progress >= 1) {
            stt.done = true;
            match.bunkerProgress = Math.min(100, match.bunkerProgress + task.weight);
            bot.tasksDone += 1;
            bot.armor = Math.min(match.cfg.armorMax, bot.armor + match.cfg.taskArmorBonus);
            bot.coinsPending += match.cfg.taskCoins;
            bot.xpPending += match.cfg.xpTask;
            match.pushEvent({ type: 'station_done', id: task.id, name: task.name || task.id, progress: match.bunkerProgress, by: [bot.id] });
            if (match.bunkerProgress >= 100) {
              const alive = [...match.players.values()].filter(q => q.alive);
              match.endMatch('repair', alive);
              return;
            }
          }
        }
      } else {
        bot.repairing = false;
        followPath(match, bot, dt);
      }
      continue;
    }

    // 4) hunter sans cible : errer vers des zones fréquentées (stations déjà
    //    réparées = points de passage probables)
    bot.repairing = false;
    if (!b.goal || b.goal.kind !== 'wander' || !b.path || match.clock > b.wanderUntil) {
      let tx, ty;
      if (bot.role === 'hunter' && match.map.stations.length && Math.random() < 0.5) {
        const st = match.map.stations[Math.floor(Math.random() * match.map.stations.length)];
        tx = st.x; ty = st.y;
      } else {
        tx = 1 + Math.floor(Math.random() * (match.map.w - 2));
        ty = 1 + Math.floor(Math.random() * (match.map.h - 2));
      }
      const p = pathTo(match, bot, tx, ty);
      if (p) { setPath(match, bot, p); b.goal = { kind: 'wander' }; b.wanderUntil = match.clock + 8; }
    }
    followPath(match, bot, dt);
  }
}
