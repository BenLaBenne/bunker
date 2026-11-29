// src/audio.js — Effets sonores synthétisés (WebAudio, zéro fichier, zéro latence).
class Sfx {
  constructor() { this.ctx = null; this.enabled = true; }

  init() {
    if (this.ctx) return;
    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.35;
      this.master.connect(this.ctx.destination);
    } catch { this.ctx = null; }
  }

  _noise(dur) {
    const n = Math.max(1, Math.floor(this.ctx.sampleRate * dur));
    const buf = this.ctx.createBuffer(1, n, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    return src;
  }

  _env(node, t0, a, d, peak = 1) {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + a + d);
    node.connect(g); g.connect(this.master);
    return g;
  }

  _tone(type, f0, f1, dur, peak = 0.5, delay = 0) {
    if (!this.ctx || !this.enabled) return;
    const t0 = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t0);
    if (f1) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);
    this._env(o, t0, 0.005, dur, peak);
    o.start(t0); o.stop(t0 + dur + 0.05);
  }

  play(name) {
    if (!this.ctx || !this.enabled) return;
    switch (name) {
      case 'shoot': {
        const t0 = this.ctx.currentTime;
        const src = this._noise(0.09);
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass'; bp.frequency.value = 900; bp.Q.value = 0.8;
        src.connect(bp);
        this._env(bp, t0, 0.004, 0.08, 0.5);
        src.start(t0);
        this._tone('square', 160, 60, 0.07, 0.25);
        break;
      }
      case 'hit': this._tone('square', 240, 120, 0.05, 0.3); break;
      case 'hurt': this._tone('sawtooth', 180, 80, 0.12, 0.4); break;
      case 'kill':
        this._tone('square', 520, 660, 0.09, 0.35);
        this._tone('square', 780, 990, 0.12, 0.3, 0.08);
        break;
      case 'cube': this._tone('sine', 740, 1480, 0.14, 0.35); break;
      case 'super': this._tone('sawtooth', 300, 60, 0.3, 0.45); break;
      case 'boom': {
        const t0 = this.ctx.currentTime;
        const src = this._noise(0.5);
        const lp = this.ctx.createBiquadFilter();
        lp.type = 'lowpass'; lp.frequency.value = 300;
        src.connect(lp);
        this._env(lp, t0, 0.01, 0.45, 0.9);
        src.start(t0);
        this._tone('sine', 90, 30, 0.4, 0.6);
        break;
      }
      case 'reload': this._tone('square', 320, 480, 0.06, 0.15); break;
      case 'win':
        [523, 659, 784, 1046].forEach((f, i) => this._tone('square', f, f, 0.16, 0.3, i * 0.13));
        break;
      case 'lose':
        [392, 311, 233].forEach((f, i) => this._tone('sawtooth', f, f * 0.94, 0.22, 0.3, i * 0.18));
        break;
      case 'click': this._tone('square', 660, 660, 0.03, 0.15); break;
    }
  }
}

export const sfx = new Sfx();
