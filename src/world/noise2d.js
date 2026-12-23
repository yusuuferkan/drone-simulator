import { mulberry32 } from '../physics/noise.js';

/** Seeded gradient noise. `period` > 0 makes the lattice wrap (tileable). */
export class Noise2D {
  constructor(seed = 1) {
    const r = mulberry32(seed);
    this.perm = new Uint8Array(512);
    const p = Array.from({ length: 256 }, (_, i) => i);
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [p[i], p[j]] = [p[j], p[i]];
    }
    for (let i = 0; i < 512; i++) this.perm[i] = p[i & 255];
    this.gx = new Float32Array(256);
    this.gy = new Float32Array(256);
    for (let i = 0; i < 256; i++) {
      const a = r() * Math.PI * 2;
      this.gx[i] = Math.cos(a);
      this.gy[i] = Math.sin(a);
    }
  }
  get(x, y, period = 0) {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const fx = x - xi;
    const fy = y - yi;
    const w = period ? (v) => ((v % period) + period) % period : (v) => v & 255;
    const x0 = w(xi) & 255;
    const x1 = w(xi + 1) & 255;
    const y0 = w(yi) & 255;
    const y1 = w(yi + 1) & 255;
    const P = this.perm;
    const g = (h, dx, dy) => this.gx[h] * dx + this.gy[h] * dy;
    const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
    const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const a = g(P[x0 + P[y0]], fx, fy);
    const b = g(P[x1 + P[y0]], fx - 1, fy);
    const c = g(P[x0 + P[y1]], fx, fy - 1);
    const d = g(P[x1 + P[y1]], fx - 1, fy - 1);
    return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 1.5;
  }
  fbm(x, y, oct = 5, period = 0, gain = 0.5) {
    let s = 0;
    let amp = 1;
    let n = 0;
    let f = 1;
    for (let i = 0; i < oct; i++) {
      s += amp * this.get(x * f + i * 17.3 * (period ? 0 : 1), y * f, period ? period * f : 0);
      n += amp;
      amp *= gain;
      f *= 2;
    }
    return s / n;
  }
  ridged(x, y, oct = 5) {
    let s = 0;
    let amp = 0.5;
    let f = 1;
    let prev = 1;
    for (let i = 0; i < oct; i++) {
      const n = 1 - Math.abs(this.get(x * f + i * 31.7, y * f));
      const m = n * n;
      s += m * amp * prev;
      prev = m;
      amp *= 0.5;
      f *= 2.03;
    }
    return s;
  }
}

/** Tileable cellular noise: returns [f1, f2, cell id]. */
export function cellular(seed) {
  const h = (x, y, k) => {
    const s = Math.sin(x * 127.1 + y * 311.7 + k * 74.7 + seed) * 43758.5453;
    return s - Math.floor(s);
  };
  const out = [0, 0, 0];
  return (x, y, period) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    let f1 = 9;
    let f2 = 9;
    let id = 0;
    for (let j = -1; j <= 1; j++)
      for (let i = -1; i <= 1; i++) {
        const cx = (((xi + i) % period) + period) % period;
        const cy = (((yi + j) % period) + period) % period;
        const dx = xi + i + h(cx, cy, 1) - x;
        const dy = yi + j + h(cx, cy, 2) - y;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d < f1) {
          f2 = f1;
          f1 = d;
          id = h(cx, cy, 3);
        } else if (d < f2) f2 = d;
      }
    out[0] = f1;
    out[1] = f2;
    out[2] = id;
    return out;
  };
}

export const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
export const mix = (a, b, t) => a + (b - a) * t;
