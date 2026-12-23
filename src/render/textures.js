import {
  DataTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RepeatWrapping, RGBAFormat, SRGBColorSpace, UnsignedByteType,
} from 'three/webgpu';
import { Noise2D, cellular, smooth, mix } from '../world/noise2d.js';

/**
 * Every surface in the simulator is synthesised here at load time.
 * A recipe returns height, colour and roughness per texel; the normal map is
 * the gradient of that height, so colour and relief always line up.
 */
const N = 512;
let anisotropy = 8;
export const setAnisotropy = (v) => (anisotropy = v);

function toTexture(data, size, srgb) {
  const t = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  t.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
  t.needsUpdate = true;
  return t;
}

/** `relief` is the height range in texel widths. */
function bake(relief, recipe, size = N) {
  const h = new Float32Array(size * size);
  const col = new Uint8Array(size * size * 4);
  const nrm = new Uint8Array(size * size * 4);
  const o = { h: 0, r: 0, g: 0, b: 0, rough: 1 };
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      recipe(x / size, y / size, o);
      h[i] = o.h;
      col[i * 4] = Math.max(0, Math.min(255, o.r * 255));
      col[i * 4 + 1] = Math.max(0, Math.min(255, o.g * 255));
      col[i * 4 + 2] = Math.max(0, Math.min(255, o.b * 255));
      col[i * 4 + 3] = 255;
      nrm[i * 4 + 2] = Math.max(0, Math.min(255, o.rough * 255)); // packed below
    }
  const m = size - 1;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const dx = (h[y * size + ((x + 1) & m)] - h[y * size + ((x - 1) & m)]) * relief * 0.5;
      const dy = (h[((y + 1) & m) * size + x] - h[((y - 1) & m) * size + x]) * relief * 0.5;
      const l = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const rough = nrm[i * 4 + 2];
      // R,G: normal xy  B: roughness  A: height. Z is rebuilt in the shader.
      nrm[i * 4] = (-dx * l * 0.5 + 0.5) * 255;
      nrm[i * 4 + 1] = (-dy * l * 0.5 + 0.5) * 255;
      nrm[i * 4 + 2] = rough;
      nrm[i * 4 + 3] = Math.max(0, Math.min(255, h[i] * 255));
    }
  return { map: toTexture(col, size, true), nrh: toTexture(nrm, size, false) };
}

const cache = new Map();
const once = (name, f) => () => {
  if (!cache.has(name)) cache.set(name, f());
  return cache.get(name);
};

const set = (o, c, k = 1) => {
  o.r = c[0] * k;
  o.g = c[1] * k;
  o.b = c[2] * k;
};

export const surfaces = {
  concrete: once('concrete', () => {
    const n = new Noise2D(3);
    const c = cellular(5);
    return bake(9, (u, v, o) => {
      const big = n.fbm(u * 4, v * 4, 5, 4);
      const fine = n.fbm(u * 32, v * 32, 3, 32);
      const [f1] = c(u * 40, v * 40, 40);
      const pit = 1 - smooth(0.05, 0.16, f1);
      const seam = Math.min(Math.abs(u - 0.5), 0.5 - Math.abs(u - 0.5), Math.abs(v - 0.5), 0.5 - Math.abs(v - 0.5));
      const joint = 1 - smooth(0.0015, 0.005, seam);
      const streak = Math.max(0, n.fbm(u * 24, v * 2, 3, 2 * 12));
      o.h = 0.6 + fine * 0.12 + big * 0.1 - pit * 0.25 - joint * 0.6;
      const k = 0.62 + big * 0.16 + fine * 0.07 - pit * 0.12 - joint * 0.25 - streak * 0.12;
      set(o, [1.0, 0.975, 0.93], k);
      o.rough = 0.84 + fine * 0.15 - streak * 0.1;
    });
  }),
  brick: once('brick', () => {
    const n = new Noise2D(9);
    const rows = 16;
    const cols = 6;
    const hash = (a, b) => {
      const s = Math.sin(a * 91.7 + b * 47.3) * 9127.31;
      return s - Math.floor(s);
    };
    return bake(10, (u, v, o) => {
      const r = Math.floor(v * rows);
      const x = u * cols + (r % 2) * 0.5;
      const c = Math.floor(x) % cols;
      const fx = x - Math.floor(x);
      const fy = v * rows - r;
      const e = Math.min(fx * 2.6, (1 - fx) * 2.6, fy, 1 - fy);
      const wob = n.fbm(u * 24, v * 24, 3, 24) * 0.05;
      const b = smooth(0.06, 0.13, e + wob);
      const id = hash(r, c);
      const g = n.fbm(u * 40, v * 40, 3, 40);
      o.h = b * (0.72 + id * 0.1) + g * 0.1 + 0.1;
      const soot = 0.86 + n.fbm(u * 3, v * 3, 4, 3) * 0.3;
      const base = [mix(0.5, 0.68, id), mix(0.24, 0.33, id * id), mix(0.17, 0.24, id)];
      const k = (0.92 + g * 0.35) * soot;
      o.r = mix(0.55 * soot, base[0] * k, b);
      o.g = mix(0.52 * soot, base[1] * k, b);
      o.b = mix(0.47 * soot, base[2] * k, b);
      o.rough = 0.9 - b * 0.08;
    });
  }),
  /** Painted trapezoidal sheet. Near-white, so vertex colour is the paint. */
  corrugated: once('corrugated', () => {
    const n = new Noise2D(14);
    return bake(26, (u, v, o) => {
      const w = u * 16 - Math.floor(u * 16);
      const rib = smooth(0.1, 0.28, w) * (1 - smooth(0.72, 0.9, w));
      const wear = n.fbm(u * 6, v * 6, 6, 6);
      const drip = n.fbm(u * 32, v * 3, 4, 32);
      // Thin streaks that run down from the sheet edges, not blotches.
      const rust = smooth(0.24, 0.7, drip * 1.1 + wear * 0.35) * 0.7;
      const g = n.fbm(u * 64, v * 64, 2, 64);
      o.h = rib * 0.8 + 0.1 - rust * 0.02 + g * 0.008;
      const k = 0.86 + wear * 0.12 + g * 0.03;
      o.r = mix(k, 0.42 + g * 0.2, rust);
      o.g = mix(k, 0.2 + g * 0.12, rust);
      o.b = mix(k, 0.1 + g * 0.06, rust);
      o.rough = mix(0.45, 0.92, rust) + wear * 0.1;
    });
  }),
  metal: once('metal', () => {
    const n = new Noise2D(21);
    return bake(5, (u, v, o) => {
      const wear = n.fbm(u * 5, v * 5, 6, 5);
      const g = n.fbm(u * 48, v * 48, 3, 48);
      const rust = smooth(0.05, 0.6, wear + g * 0.35 + n.fbm(u * 20, v * 20, 3, 20) * 0.4) * 0.75;
      const px = Math.abs(((u * 4) % 1) - 0.5);
      const py = Math.abs(((v * 4) % 1) - 0.5);
      const seam = smooth(0.485, 0.495, Math.max(px, py));
      const bolt = 1 - smooth(0.008, 0.014, Math.hypot(px - 0.45, py - 0.45));
      o.h = 0.5 + rust * g * 0.5 - seam * 0.4 + bolt * 0.5;
      const k = 0.85 + wear * 0.18 + g * 0.05 - seam * 0.3;
      o.r = mix(k, 0.4 + g * 0.25, rust);
      o.g = mix(k, 0.19 + g * 0.13, rust);
      o.b = mix(k, 0.09 + g * 0.06, rust);
      o.rough = mix(0.42, 0.95, rust) + g * 0.08;
    });
  }),
  asphalt: once('asphalt', () => {
    const n = new Noise2D(31);
    const c = cellular(8);
    const c2 = cellular(77);
    return bake(8, (u, v, o) => {
      const [f1, , id] = c(u * 90, v * 90, 90);
      const stone = 1 - smooth(0.25, 0.5, f1);
      const w = n.fbm(u * 6, v * 6, 4, 6) * 0.35;
      const [a, b] = c2(u * 4 + w, v * 4 + w, 4);
      const crack = 1 - smooth(0.004, 0.025, b - a);
      const patch = n.fbm(u * 3, v * 3, 4, 3);
      o.h = 0.4 + stone * 0.35 - crack * 0.6;
      const k = 0.2 + stone * id * 0.14 + patch * 0.07 - crack * 0.13;
      set(o, [1, 1, 1.03], k);
      o.rough = 0.88 - patch * 0.25;
    });
  }),
  gravel: once('gravel', () => {
    const c = cellular(12);
    const n = new Noise2D(41);
    return bake(12, (u, v, o) => {
      const [f1, , id] = c(u * 46, v * 46, 46);
      const s = Math.sqrt(Math.max(0, 1 - f1 * 1.5));
      const p = n.fbm(u * 4, v * 4, 4, 4);
      o.h = s;
      const k = 0.3 + s * 0.25 + (id - 0.5) * 0.2 + p * 0.12;
      set(o, [1, 0.97, 0.92], k);
      o.rough = 0.93;
    });
  }),
  wood: once('wood', () => {
    const n = new Noise2D(51);
    return bake(9, (u, v, o) => {
      const p = Math.floor(u * 8);
      const f = u * 8 - p;
      const gap = 1 - smooth(0.015, 0.05, Math.min(f, 1 - f));
      const tone = Math.abs(Math.sin(p * 12.9898) * 43758.5) % 1;
      const grain = n.fbm(u * 48 + p * 3, v * 4, 5, 0);
      const seam = smooth(0.0, 0.004, Math.abs(v - ((tone * 7) % 1)));
      const wrap = Math.min(v, 1 - v) < 0.02 ? 0.5 : 1;
      o.h = 0.7 + grain * 0.2 * wrap - gap * 0.7 - (1 - seam) * 0.3;
      const k = 0.62 + tone * 0.2 + grain * 0.32 * wrap - gap * 0.4 - (1 - seam) * 0.2;
      set(o, [0.74, 0.56, 0.4], k);
      o.rough = 0.82;
    });
  }),
  grass: once('grass', () => {
    const n = new Noise2D(61);
    const c = cellular(15);
    return bake(12, (u, v, o) => {
      const tuft = n.fbm(u * 9, v * 9, 4, 9);
      const blade = n.fbm(u * 64, v * 64, 3, 64);
      const [f1, , id] = c(u * 60, v * 60, 60);
      const leaf = 1 - smooth(0.1, 0.55, f1);
      o.h = 0.45 + tuft * 0.25 + blade * 0.25 + leaf * 0.25;
      const k = 0.72 + tuft * 0.4 + blade * 0.35 + leaf * 0.18;
      const dry = smooth(0.0, 0.5, tuft + (id - 0.5) * 0.5);
      o.r = mix(0.41, 0.56, dry) * k;
      o.g = mix(0.49, 0.53, dry) * k;
      o.b = mix(0.2, 0.28, dry) * k;
      o.rough = 0.95;
    });
  }),
  dirt: once('dirt', () => {
    const n = new Noise2D(71);
    const c = cellular(25);
    return bake(12, (u, v, o) => {
      const big = n.fbm(u * 5, v * 5, 5, 5);
      const g = n.fbm(u * 48, v * 48, 3, 48);
      const [f1, , id] = c(u * 22, v * 22, 22);
      const stone = id > 0.72 ? Math.sqrt(Math.max(0, 1 - f1 * 2.6)) : 0;
      o.h = 0.4 + big * 0.3 + g * 0.14 + stone * 0.45;
      const k = 0.8 + big * 0.35 + g * 0.3;
      o.r = mix(0.46, 0.55, stone) * k;
      o.g = mix(0.35, 0.51, stone) * k;
      o.b = mix(0.24, 0.45, stone) * k;
      o.rough = 0.95 - stone * 0.15;
    });
  }),
  rock: once('rock', () => {
    const n = new Noise2D(81);
    const c = cellular(35);
    const g0 = (u, v) => n.fbm(u * 4 + 1.7, v * 4 + 2.3, 4, 4);
    return bake(26, (u, v, o) => {
      const w = n.fbm(u * 4, v * 4, 4, 4);
      const [a, b, id] = c(u * 6 + w * 0.9, v * 6 + g0(u, v) * 0.9, 6);
      const crack = 1 - smooth(0.01, 0.1, b - a);
      const strata = Math.sin(6.2832 * (v * 7 + w * 1.6)) * 0.35 + n.fbm(u * 12, v * 12, 3, 12);
      const g = n.fbm(u * 32, v * 32, 4, 32);
      o.h = 0.5 + w * 0.34 + (id - 0.5) * 0.16 - crack * 0.24 + g * 0.18 + strata * 0.12;
      const k = 0.72 + w * 0.3 + g * 0.26 + strata * 0.16 - crack * 0.18;
      set(o, [0.98, 0.94, 0.88], k * 0.72);
      o.rough = 0.88 + g * 0.1;
    });
  }),
  sand: once('sand', () => {
    const n = new Noise2D(91);
    return bake(8, (u, v, o) => {
      const w = n.fbm(u * 4, v * 4, 4, 4);
      const rip = Math.sin((v * 22 + w * 2.6) * Math.PI * 2) * 0.5 + 0.5;
      const g = n.fbm(u * 100, v * 100, 2, 100);
      o.h = 0.4 + rip * 0.28 + w * 0.2 + g * 0.1;
      const k = 0.9 + w * 0.16 + rip * 0.06 + g * 0.18;
      set(o, [0.73, 0.6, 0.44], k);
      o.rough = 0.94;
    });
  }),
};

/** Tileable multi-purpose noise: R fbm, G cellular edge, B fine, A fbm 2. */
export const noiseTexture = once('noise', () => {
  const n = new Noise2D(101);
  const c = cellular(55);
  const S = 256;
  const d = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const v = y / S;
      const i = (y * S + x) * 4;
      const [a, b] = c(u * 12, v * 12, 12);
      d[i] = (n.fbm(u * 4, v * 4, 6, 4) * 0.5 + 0.5) * 255;
      d[i + 1] = Math.min(1, (b - a) * 1.4) * 255;
      d[i + 2] = (n.fbm(u * 32, v * 32, 3, 32) * 0.5 + 0.5) * 255;
      d[i + 3] = (n.fbm(u * 6 + 0.5, v * 6, 5, 6) * 0.5 + 0.5) * 255;
    }
  return toTexture(d, S, false);
});

/** Tileable water normals from a sum of directional waves. */
export const waterTexture = once('water', () => {
  const n = new Noise2D(111);
  return bake(16, (u, v, o) => {
    const T = Math.PI * 2;
    const w = n.fbm(u * 6, v * 6, 5, 6);
    o.h =
      0.5 +
      0.12 * Math.sin(T * (3 * u + 2 * v) + w * 3) +
      0.1 * Math.sin(T * (-4 * u + 5 * v) + w * 4) +
      0.06 * Math.sin(T * (9 * u + 4 * v) + w * 5) +
      w * 0.3;
    o.r = o.g = o.b = 1;
    o.rough = 0.1;
  }, 256);
}).bind(null);
