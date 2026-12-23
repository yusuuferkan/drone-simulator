/** Small deterministic PRNG, so runs and tests are repeatable. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Low-pass filtered white noise with roughly unit variance. */
export class ColoredNoise {
  constructor(rand, cutoffHz) {
    this.rand = rand;
    this.cutoff = cutoffHz;
    this.y = 0;
  }
  step(dt) {
    const k = 1 - Math.exp(-2 * Math.PI * this.cutoff * dt);
    const white = (this.rand() + this.rand() + this.rand() - 1.5) * 2;
    this.y += k * (white * Math.sqrt((2 - k) / k) - this.y);
    return this.y;
  }
}

/** Steady wind plus gusts, shared by every aircraft. */
export class Wind {
  constructor(seed = 7) {
    const r = mulberry32(seed);
    this.speed = 0;
    this.heading = 0;
    this.gust = 0;
    this.n = [0.25, 0.25, 0.4].map((f) => new ColoredNoise(r, f));
  }
  step(dt, out) {
    const gx = this.n[0].step(dt) * this.gust;
    const gz = this.n[1].step(dt) * this.gust;
    const gy = this.n[2].step(dt) * this.gust * 0.35;
    return out.set(Math.sin(this.heading) * this.speed + gx, gy, -Math.cos(this.heading) * this.speed + gz);
  }
}
