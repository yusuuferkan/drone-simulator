/**
 * All sound is synthesised. Each motor is an oscillator at its real blade-pass
 * frequency, so throttle, PID work, prop wash and battery sag are audible.
 */
export class Audio {
  constructor() {
    this.volume = 0.7;
    this.ctx = null;
    this.muted = false;
    const wake = () => this.start();
    addEventListener('pointerdown', wake, { once: true });
    addEventListener('keydown', wake, { once: true });
  }

  start() {
    if (this.ctx) return;
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return;
    const c = (this.ctx = new C());
    this.master = c.createGain();
    this.master.gain.value = 0;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 5;
    this.master.connect(comp).connect(c.destination);
    const len = c.sampleRate * 2;
    this.noise = c.createBuffer(1, len, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    // Blade pass: strong fundamental, odd-heavy tail like a small prop.
    const real = new Float32Array([0, 1, 0.62, 0.48, 0.26, 0.24, 0.13, 0.12, 0.07, 0.06, 0.04]);
    this.wave = c.createPeriodicWave(real, new Float32Array(real.length));
    this.engine = c.createGain();
    this.engine.gain.value = 0;
    this.tone = c.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.tone.frequency.value = 4000;
    this.engine.connect(this.tone).connect(this.master);
    this.voices = Array.from({ length: 4 }, (_, i) => {
      const o = c.createOscillator();
      o.setPeriodicWave(this.wave);
      o.frequency.value = 40;
      const whine = c.createOscillator();
      whine.type = 'triangle';
      whine.frequency.value = 40;
      const g = c.createGain();
      g.gain.value = 0;
      const wg = c.createGain();
      wg.gain.value = 0.12;
      const p = c.createStereoPanner();
      p.pan.value = i % 2 ? 0.25 : -0.25;
      o.connect(g);
      whine.connect(wg).connect(g);
      g.connect(p).connect(this.engine);
      o.start();
      whine.start();
      return { o, whine, g };
    });
    const loop = (type, f, q) => {
      const s = c.createBufferSource();
      s.buffer = this.noise;
      s.loop = true;
      const b = c.createBiquadFilter();
      b.type = type;
      b.frequency.value = f;
      b.Q.value = q;
      const g = c.createGain();
      g.gain.value = 0;
      s.connect(b).connect(g);
      s.start();
      return { b, g };
    };
    this.air = loop('bandpass', 900, 0.5); // prop turbulence
    this.air.g.connect(this.engine);
    this.wind = loop('lowpass', 500, 0.3);
    this.wind.g.connect(this.master);
    this.bed = loop('lowpass', 240, 0.2);
    this.bed.g.connect(this.master);
  }

  setVolume(v) {
    this.volume = v;
  }

  /** Per-frame parameters. dist = 0 when riding along; doppler ratio ~1. */
  update({ craft, dist = 0, doppler = 1, active = true, omega }) {
    const c = this.ctx;
    if (!c) return;
    if (c.state === 'suspended' && active) c.resume();
    const t = c.currentTime;
    const set = (p, v, k = 0.03) => p.setTargetAtTime(v, t, k);
    set(this.master.gain, active && !this.muted ? this.volume : 0, 0.08);
    if (!craft) {
      set(this.engine.gain, 0);
      set(this.wind.g.gain, 0.0);
      set(this.bed.g.gain, 0.03, 0.5);
      return;
    }
    const P = craft.params;
    const blades = craft.kind === 'plane' ? 2 : craft.id === 'heron' ? 2 : 3;
    const max = P.motor.kv * P.battery.cells * 4 * 0.1047;
    let load = 0;
    this.voices.forEach((v, i) => {
      const w = omega?.[i] ?? craft.motors[i]?.omega ?? 0;
      const f = Math.max(15, ((w * blades) / (Math.PI * 2)) * doppler);
      set(v.o.frequency, f, 0.012);
      set(v.whine.frequency, Math.min(9000, f * 7.02), 0.012);
      const n = Math.min(1, w / max);
      load += n / craft.motors.length;
      set(v.g.gain, w > 30 ? (0.05 + 0.4 * n ** 1.6) * (craft.kind === 'plane' ? 1.5 : 0.7) : 0, 0.02);
    });
    const far = 1 / (1 + (dist / 7) ** 1.25);
    set(this.engine.gain, 0.42 * far);
    set(this.tone.frequency, 700 + 5200 * far + load * 1500);
    set(this.air.g.gain, load ** 2 * 0.5 + (craft.wash || 0) * 0.35, 0.03);
    set(this.air.b.frequency, 500 + load * 1700);
    const v = dist ? 0 : craft.airspeed || 0;
    set(this.wind.g.gain, Math.min(0.5, (v / 42) ** 2 * 0.6), 0.1);
    set(this.wind.b.frequency, 250 + v * 45, 0.1);
    set(this.bed.g.gain, 0.02, 0.5);
  }

  _tone(f, dur, { type = 'square', gain = 0.08, at = 0, to } = {}) {
    const c = this.ctx;
    if (!c || this.muted) return;
    const t = c.currentTime + at;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.006);
    g.gain.setValueAtTime(gain, t + dur * 0.7);
    g.gain.linearRampToValueAtTime(0, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  /** Motor-winding style beeps. */
  arm(on) {
    (on ? [880, 1175, 1568] : [1175, 784]).forEach((f, i) => this._tone(f, 0.09, { at: i * 0.1, gain: 0.05 }));
  }
  blip(level = 1) {
    if (level > 1) [990, 1320].forEach((f, i) => this._tone(f, 0.12, { type: 'triangle', at: i * 0.1, gain: 0.22 }));
    else this._tone(1180, 0.09, { type: 'triangle', gain: 0.2 });
  }
  warn() {
    this._tone(2100, 0.08, { gain: 0.03 });
    this._tone(2100, 0.08, { gain: 0.03, at: 0.13 });
  }
  medal(m) {
    const seq = m === 'gold' ? [523, 659, 784, 1047] : m === 'silver' ? [523, 659, 784] : m === 'bronze' ? [523, 659] : [440, 392];
    seq.forEach((f, i) => this._tone(f, 0.22, { type: 'triangle', at: i * 0.13, gain: 0.2 }));
  }
  ui() {
    this._tone(620, 0.035, { type: 'triangle', gain: 0.07 });
  }

  thud(k = 1) {
    const c = this.ctx;
    if (!c || this.muted) return;
    const t = c.currentTime;
    const s = c.createBufferSource();
    s.buffer = this.noise;
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(3500, t);
    f.frequency.exponentialRampToValueAtTime(180, t + 0.25);
    const g = c.createGain();
    g.gain.setValueAtTime(0.9 * k, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
    s.connect(f).connect(g).connect(this.master);
    s.start(t, Math.random(), 0.45);
    this._tone(150, 0.2, { type: 'sine', gain: 0.4 * k, to: 45 });
  }
  splash() {
    const c = this.ctx;
    if (!c || this.muted) return;
    const t = c.currentTime;
    const s = c.createBufferSource();
    s.buffer = this.noise;
    const f = c.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(700, t);
    f.frequency.exponentialRampToValueAtTime(2600, t + 0.6);
    const g = c.createGain();
    g.gain.setValueAtTime(0.7, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.9);
    s.connect(f).connect(g).connect(this.master);
    s.start(t, 0, 1);
  }
}
