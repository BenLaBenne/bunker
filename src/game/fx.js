// src/game/fx.js — Juyce : particules, dégâts flottants, anneaux, flashes.
// Pools fixes → zéro allocation en pleine partie.
import { sfx } from '../audio.js';

export class FX {
  constructor(layers, tex) {
    this.fx = layers.fx;
    this.tex = tex;
    this.particles = [];
    this.texts = [];
    this.rings = [];
    this.muzzles = [];
    this.shakeMag = 0;
    this.t = 0;

    for (let i = 0; i < 90; i++) {
      const s = new PIXI.Sprite(tex.spark);
      s.anchor.set(0.5); s.visible = false;
      this.fx.addChild(s);
      this.particles.push({ s, on: false, vx: 0, vy: 0, life: 0, max: 0, drag: 1 });
    }
    for (let i = 0; i < 14; i++) {
      const t = new PIXI.Text({
        text: '', style: { fontFamily: 'Arial, sans-serif', fontSize: 20, fontWeight: '900',
          fill: 0xffffff, stroke: { color: 0x000000, width: 4 } }
      });
      t.anchor.set(0.5); t.resolution = 2; t.visible = false;
      this.fx.addChild(t);
      this.texts.push({ s: t, on: false, vy: 0, life: 0, max: 0, startSize: 20 });
    }
    for (let i = 0; i < 10; i++) {
      const s = new PIXI.Sprite(tex.ring);
      s.anchor.set(0.5); s.visible = false;
      this.fx.addChild(s);
      this.rings.push({ s, on: false, life: 0, max: 0, size: 60 });
    }
    for (let i = 0; i < 10; i++) {
      const s = new PIXI.Sprite(tex.muzzle);
      s.anchor.set(0.5); s.visible = false;
      this.fx.addChild(s);
      this.muzzles.push({ s, on: false, life: 0 });
    }
  }

  spawnParticle(x, y, vx, vy, life, color, size, drag = 0.9) {
    for (const p of this.particles) {
      if (p.on) continue;
      p.on = true; p.life = life; p.max = life; p.vx = vx; p.vy = vy; p.drag = drag;
      p.s.visible = true;
      p.s.position.set(x, y);
      p.s.tint = color;
      p.s.scale.set(size / 16);
      return;
    }
  }

  burst(x, y, n, color, speed = 160, size = 7, life = 0.4, spread = Math.PI * 2, baseAng = 0) {
    for (let i = 0; i < n; i++) {
      const a = baseAng + (Math.random() - 0.5) * spread;
      const v = speed * (0.5 + Math.random() * 0.8);
      this.spawnParticle(x, y, Math.cos(a) * v, Math.sin(a) * v, life * (0.7 + Math.random() * 0.6),
        color, size * (0.7 + Math.random() * 0.6));
    }
  }

  dmg(x, y, val, color = 0xffffff, big = false) {
    for (const t of this.texts) {
      if (t.on) continue;
      t.on = true; t.life = 0.85; t.max = 0.85; t.vy = -70;
      t.s.visible = true;
      t.s.text = String(val);
      t.s.style.fill = color;
      t.s.style.fontSize = big ? 26 : 19;
      t.s.position.set(x + (Math.random() - 0.5) * 18, y - 20);
      t.s.scale.set(1.25);
      return;
    }
  }

  ring(x, y, size, color, life = 0.35) {
    for (const r of this.rings) {
      if (r.on) continue;
      r.on = true; r.life = life; r.max = life; r.size = size;
      r.s.visible = true; r.s.position.set(x, y); r.s.tint = color;
      r.s.scale.set(size / 120);
      r.s.alpha = 1;
      return;
    }
  }

  muzzle(x, y, ang) {
    for (const m of this.muzzles) {
      if (m.on) continue;
      m.on = true; m.life = 0.08;
      m.s.visible = true;
      m.s.position.set(x + Math.cos(ang) * 26, y + Math.sin(ang) * 26);
      m.s.rotation = ang;
      m.s.scale.set(0.9 + Math.random() * 0.4);
      return;
    }
  }

  shake(mag) { this.shakeMag = Math.min(26, Math.max(this.shakeMag, mag)); }
  getShake() { return this.shakeMag; }

  // Effets composés
  onShot(x, y, ang, isMe) {
    this.muzzle(x, y, ang);
    this.burst(x + Math.cos(ang) * 24, y + Math.sin(ang) * 24, 3, 0xffb75e, 120, 5, 0.18, 0.8, ang);
    if (isMe) this.shake(3);
  }

  /** Coup de mêlée (TANK) : arc de particules devant le joueur. */
  onMelee(x, y, ang, r, isMe) {
    for (let i = 0; i < 10; i++) {
      const a = ang + (Math.random() - 0.5) * 1.2;
      const d = r * (0.45 + Math.random() * 0.5);
      this.spawnParticle(x + Math.cos(a) * d, y + Math.sin(a) * d,
        Math.cos(a) * 140, Math.sin(a) * 140, 0.22, 0xffcf7a, 7, 0.85);
    }
    this.ring(x + Math.cos(ang) * r * 0.6, y + Math.sin(ang) * r * 0.6, r * 0.9, 0xff9d2e, 0.22);
    if (isMe) this.shake(4);
  }

  onHit(x, y, isMeVictim) {
    this.burst(x, y, 5, isMeVictim ? 0xff5252 : 0xffd23e, 190, 6, 0.3);
    this.ring(x, y, isMeVictim ? 70 : 50, isMeVictim ? 0xff5252 : 0xffb75e, 0.25);
    if (isMeVictim) this.shake(9);
  }

  onKill(x, y, color) {
    this.ring(x, y, 130, color, 0.45);
    this.burst(x, y, 16, color, 260, 8, 0.5);
    this.burst(x, y, 8, 0xffffff, 180, 5, 0.35);
    sfx.play('kill');
  }

  onBoom(x, y, r) {
    this.ring(x, y, r * 2.1, 0xc46bff, 0.4);
    this.ring(x, y, r * 1.4, 0xffffff, 0.3);
    this.burst(x, y, 22, 0xa55cff, 320, 9, 0.5);
    this.burst(x, y, 12, 0xffb75e, 240, 7, 0.4);
    this.shake(14);
    sfx.play('boom');
  }

  onCube(x, y) {
    this.burst(x, y, 8, 0x5ede6b, 170, 6, 0.35);
    this.ring(x, y, 55, 0x5ede6b, 0.3);
    sfx.play('cube');
  }

  onCrate(x, y) {
    this.burst(x, y, 10, 0x8a8f9c, 220, 8, 0.4);
    this.burst(x, y, 6, 0xff9d2e, 160, 6, 0.3);
    this.ring(x, y, 80, 0xff9d2e, 0.3);
    sfx.play('hit');
  }

  onDeath(x, y, color) {
    this.ring(x, y, 110, color, 0.5);
    this.burst(x, y, 14, color, 230, 8, 0.55);
    sfx.play('boom');
  }

  update(dt) {
    this.t += dt;
    this.shakeMag = Math.max(0, this.shakeMag - dt * 30);
    for (const p of this.particles) {
      if (!p.on) continue;
      p.life -= dt;
      if (p.life <= 0) { p.on = false; p.s.visible = false; continue; }
      const k = Math.pow(p.drag, dt * 60);
      p.vx *= k; p.vy *= k;
      p.s.x += p.vx * dt; p.s.y += p.vy * dt;
      p.s.alpha = p.life / p.max;
    }
    for (const t of this.texts) {
      if (!t.on) continue;
      t.life -= dt;
      if (t.life <= 0) { t.on = false; t.s.visible = false; continue; }
      t.s.y += t.vy * dt;
      t.vy *= 0.92;
      t.s.scale.set(Math.max(0.9, t.s.scale.x - dt * 1.4));
      t.s.alpha = Math.min(1, t.life / t.max * 1.6);
    }
    for (const r of this.rings) {
      if (!r.on) continue;
      r.life -= dt;
      if (r.life <= 0) { r.on = false; r.s.visible = false; continue; }
      const k = r.life / r.max;
      r.s.alpha = k;
      r.s.scale.set((r.size / 120) * (1.35 - 0.35 * k));
    }
    for (const m of this.muzzles) {
      if (!m.on) continue;
      m.life -= dt;
      if (m.life <= 0) { m.on = false; m.s.visible = false; continue; }
      m.s.alpha = m.life / 0.08;
    }
  }

  reset() {
    for (const p of this.particles) { p.on = false; p.s.visible = false; }
    for (const t of this.texts) { t.on = false; t.s.visible = false; }
    for (const r of this.rings) { r.on = false; r.s.visible = false; }
    for (const m of this.muzzles) { m.on = false; m.s.visible = false; }
    this.shakeMag = 0;
  }
}
