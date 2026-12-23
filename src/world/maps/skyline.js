import { Color } from 'three/webgpu';
import { Noise2D, smooth } from '../noise2d.js';
import { Terrain } from '../terrain.js';
import { CollisionWorld } from '../../physics/colliders.js';
import { Builder } from '../builder.js';
import { Forest, Grass } from '../vegetation.js';
import { createWater } from '../water.js';
import { mulberry32 } from '../../physics/noise.js';
import { padMask, rectDistance, scatterTrees } from './common.js';
import { Local, assemble, roofClutter, towerCrane, viaduct, car, lampPost } from './kit.js';

const P = 90; // block pitch
const S = 32; // half a block
const RAIL = 9;
const PARK = { x: -45, z: 180, w: 154, l: 244 };
export const LOOP = [[-116, -135], [0, -135], [116, -135], [131, -131], [135, -116], [135, -45], [135, 26], [131, 41], [116, 45], [0, 45], [-116, 45], [-131, 41], [-135, 26], [-135, -45], [-135, -116], [-131, -131]];

// Kinds: T tower, O office pair, F courtyard flats, L low market hall, X steel frame, Q plaza.
const CORE = {
  '-2,-2': 'T96', '-1,-2': 'O44', '0,-2': 'T128', '1,-2': 'O52', '2,-2': 'F24',
  '-2,-1': 'F22', '-1,-1': 'O34', '0,-1': 'X58', '1,-1': 'O40', '2,-1': 'T104',
  '-2,0': 'O38', '-1,0': 'Q0', '0,0': 'O28', '1,0': 'F24', '2,0': 'O46',
  '1,1': 'O36', '2,1': 'T88', '1,2': 'F22', '2,2': 'L9', '1,3': 'T76', '-2,1': 'F20', '-2,2': 'L8', '-2,3': 'O30',
};

const inPark = (x, z, m = 3) => rectDistance(x, z, PARK) < m;

async function build({ renderer, q }) {
  const n = new Noise2D(21);
  const height = (x, z) => {
    let h = -0.6;
    const park = padMask(x, z, PARK, 0.1) ? smooth(0, 26, -rectDistance(x, z, PARK)) : 0;
    h += park * (2.2 + n.fbm(x / 46, z / 46, 4) * 7);
    const pond = Math.hypot((x + 20) / 1.4, z - 235) - 22;
    h -= smooth(9, -8, pond) * 3.2 * park;
    if (x > 430) h -= smooth(430, 446, x) * 9;
    const far = Math.max(-x - 520, Math.abs(z) - 520);
    return h + smooth(0, 160, far) * (18 + n.fbm(x / 110, z / 110, 4) * 40) * (x > 420 ? 0 : 1);
  };
  const splat = (x, z, h, slope) => {
    const v = n.fbm(x / 20, z / 20, 4);
    const path = Math.min(Math.abs(rectDistance(x, z, { ...PARK, w: 110, l: 196 }) + n.fbm(x / 40, z / 40, 2) * 10), Math.abs(x + 45 + n.fbm(z / 50, 2, 2) * 22));
    const p = smooth(2.2, 1.4, path);
    return [Math.max(0, 1 - p), smooth(0.2, 0.5, v) * 0.25 * (1 - p), 0, p];
  };
  const terrain = new Terrain({ size: 1280, n: 641, height, splat, look: { grass: 0xb4c48c, dirt: 0xa89880, sand: 0xe0d4ba } });
  const f = terrain.field;
  const collision = new CollisionWorld(f);
  const b = new Builder(collision);
  const r = mulberry32(12);
  const lights = [];
  const street = [];

  // Streets.
  for (let i = -5; i < 5; i++) {
    const c = i * P + P / 2;
    // The park interrupts one avenue and two cross streets.
    const lay = (x, z, w, l) => b.box('asphalt', x, -0.42, z, w, 1, l, { color: 0xc6bfb4 });
    if (i === -1) {
      lay(c, -182, 26, 480);
      lay(c, 362, 26, 120);
    } else lay(c, 0, 26, 844);
    if (i === 1 || i === 2) {
      lay(-272, c, 300, 26);
      lay(227, c, 390, 26);
    } else lay(0, c, 844, 26);
    for (let s = -420; s < 420; s += 9) {
      if (Math.abs((((s + 4.5) % P) + P) % P - P / 2) < 15) continue;
      const cutV = i === -1 && s > 50 && s < 306;
      const cutH = (i === 1 || i === 2) && s > -126 && s < 36;
      const rail = (a, z0, z1) => Math.abs(c) === a && s > z0 && s < z1;
      if (!cutV && !rail(135, -150, 60)) b.box('paint', c, 0.09, s, 0.16, 0.02, 4, { color: 0xe8e2d0, collide: false, skip: [0, 1, 3, 4, 5] });
      if (!cutH && !((c === -135 || c === 45) && Math.abs(s) < 150)) b.box('paint', s, 0.085, c, 4, 0.02, 0.16, { color: 0xe8e2d0, collide: false, skip: [0, 1, 3, 4, 5] });
    }
    for (let k = -4; k <= 4; k++)
      for (const e of [-1, 1])
        for (let u = -10; u <= 10; u += 2.5) {
          if (Math.abs(i) > 3 || Math.abs(k) > 3 || inPark(c + u, k * P + e * 29)) continue;
          b.box('paint', c + u, 0.092, k * P + e * 29, 1.1, 0.02, 3, { color: 0xddd6c6, collide: false, skip: [0, 1, 3, 4, 5] });
        }
  }

  const G = new Local(b, 0, 0.3, 0);
  const tree = (x, z, h = 7) => {
    const s = r();
    street.push({ x, y: 0.2, z, h: h * (0.8 + s * 0.4), kind: 'broadleaf', tint: new Color().setHSL(0.17 + r() * 0.06, 0.35, 0.62) });
    collision.addCylinder(x, 0, z, 0.16, h * 0.5, 'tree');
  };
  const PAINT = [0xd8c8b0, 0xc8a088, 0xe0d8c8, 0xb8b0a4, 0xc4b89c, 0xa8a8a4];
  const color = () => PAINT[Math.floor(r() * PAINT.length)];
  const shops = (L, w, d, h = 4.4) => {
    L.block('concrete', 0, 0, 0, w, h, d, { color: 0xa8a094 });
    for (const [u, v, a, c] of [[0, d / 2, w, 0], [0, -d / 2, w, 0], [w / 2, 0, d, 1], [-w / 2, 0, d, 1]]) {
      if (c) L.box('office', u, 1.9, v, 0.16, 3, a - 1.4, { bay: 3, floor: 3, collide: false });
      else L.box('office', u, 1.9, v, a - 1.4, 3, 0.16, { bay: 3, floor: 3, collide: false });
      const aw = [0xb5502c, 0x2f5f78, 0x4a6a4c, 0xd0a13c][Math.floor(r() * 4)];
      for (let k = -a / 2 + 4; k < a / 2 - 3; k += 7) if (r() < 0.6) L.box('paint', c ? u + Math.sign(u) * 0.8 : k, 3.7, c ? k : v + Math.sign(v) * 0.8, c ? 1.7 : 4.6, 0.12, c ? 4.6 : 1.7, { color: aw });
    }
  };
  const prism = (L, mat, w, h, d, o, inner) => {
    shops(L, w, d);
    L.block(mat, 0, 4.4, 0, w, h - 4.4, d, o);
    if (inner) roofClutter(L.at(0, h, 0), w, d, r);
  };
  const tower = (L, h, inner) => {
    const w = 30 + r() * 8;
    shops(L, 58, 58, 5);
    L.block('office', 0, 5, 0, 58, 7, 58, { bay: 3.2, floor: 3.5, color: color() });
    if (inner) roofClutter(L.at(0, 12, 0), 58, 58, r, { tank: false });
    const kind = Math.floor(r() * 3);
    const mat = r() < 0.7 ? 'glassTower' : 'office';
    const o = { bay: 1.8, floor: 3.8, color: mat === 'office' ? color() : 0xffffff };
    if (kind === 0) {
      L.block(mat, 0, 12, 0, w, h * 0.62 - 12, w, o);
      L.block(mat, -w * 0.1, h * 0.62, 0, w * 0.8, h * 0.26, w * 0.8, o);
      L.block(mat, -w * 0.2, h * 0.88, 0, w * 0.6, h * 0.12, w * 0.6, o);
      if (inner) roofClutter(L.at(-w * 0.2, h, 0), w * 0.6, w * 0.6, r, { tank: false });
    } else if (kind === 1) {
      // Two slabs with a gap and sky bridges: a vertical slot to dive.
      for (const s of [-1, 1]) L.block(mat, s * (w * 0.25 + 4), 12, 0, w * 0.5, h - 12 - (s > 0 ? 9 : 0), w * 1.15, o);
      for (const y of [0.4, 0.68]) L.box('office', 0, 12 + (h - 12) * y, 0, 8.2, 3.4, 4, { bay: 1.4, floor: 3.4 });
      if (inner) for (const s of [-1, 1]) roofClutter(L.at(s * (w * 0.25 + 4), h - (s > 0 ? 9 : 0), 0), w * 0.5, w * 1.15, r, { tank: false });
    } else {
      L.block(mat, 0, 12, 0, w, h - 12, w, o);
      for (let y = 12; y < h; y += 19) L.block('metal', 0, y, 0, w + 1.2, 0.9, w + 1.2, { color: 0x8c9294 });
      if (inner) roofClutter(L.at(0, h, 0), w, w, r, { tank: false });
      L.block('metal', 0, h, 0, 0.5, 16, 0.5, { color: 0xc0c4c2 });
    }
    L.glow(0, h + 16.4, 0, 0.4, 0.4, 0.4, 0xff2010, 1.4);
  };

  for (let i = -4; i <= 4; i++)
    for (let k = -4; k <= 4; k++) {
      if ((i === -1 || i === 0) && k >= 1 && k <= 3) continue;
      const L = new Local(b, i * P, 0.3, k * P);
      const inner = Math.abs(i) <= 2 && k >= -2 && k <= 3;
      const ring = Math.max(Math.abs(i), Math.abs(k));
      const code = CORE[`${i},${k}`] || `${'TOOF'[Math.floor(r() * 4)]}${Math.round((ring > 3 ? 26 : 38) + r() * 40)}`;
      const h = +code.slice(1);
      L.block('concrete', 0, -0.75, 0, 66, 0.75, 66, { color: 0xc4beb2 });
      if (code[0] === 'T') tower(L, h, inner);
      else if (code[0] === 'O') {
        // Two slabs of different height with an alley between them.
        const turn = r() < 0.5 ? Math.PI / 2 : 0;
        const A = L.at(0, 0, 0, turn);
        prism(A.at(-15.5, 0, 0), 'office', 23, h, 50, { bay: 2.8, floor: 3.6, color: color() }, inner);
        prism(A.at(15.5, 0, 0), r() < 0.4 ? 'glassTower' : 'office', 23, h * (0.68 + r() * 0.2), 50, { bay: 2.8, floor: 3.6, color: color() }, inner);
        if (inner) A.box('metal', 0, h * 0.5, 8, 9, 2.6, 2.6, { color: 0x9aa2a4 });
      } else if (code[0] === 'F') {
        const c = color();
        for (let s = 0; s < 4; s++) {
          const A = L.at(0, 0, 0, (s * Math.PI) / 2);
          prism(A.at(-5, 0, -22), 'flats', 36, h - (s % 2) * 3.3, 12, { bay: 3, floor: 3.3, color: c }, inner);
          if (inner) for (let u = -19; u < 10; u += 6) for (let y = 6.6; y < h - 5; y += 3.3) if (r() < 0.5) A.box('metal', u, y, -28.6, 2.8, 1.1, 1.3, { color: 0x6a645e });
        }
        if (inner) for (const [u, v] of [[-7, -5], [6, 6], [7, -7]]) tree(L.p(u, 0, v).x, L.p(u, 0, v).z, 8);
      } else if (code[0] === 'L') {
        for (const v of [-19, 0, 19]) {
          for (const u of [-24, -8, 8, 24]) for (const s of [-1, 1]) L.block('metal', u, 0, v + s * 7, 0.4, h - 2, 0.4, { color: 0x3f5a54 });
          L.block('corrugated', 0, h - 2, v, 54, 0.3, 17, { color: 0x6f8f84 });
          L.block('office', 0, h - 1.7, v, 50, 1.6, 5, { bay: 2, floor: 1.6 });
          L.block('corrugated', 0, h - 0.1, v, 52, 0.25, 7, { color: 0x6f8f84 });
          for (let u = -22; u < 24; u += 6) if (r() < 0.8) {
            L.block('wood', u, 0, v + (r() - 0.5) * 6, 3.2, 1, 1.6);
            L.box('paint', u, 2.6, v + (r() - 0.5) * 3, 3.6, 0.08, 2.6, { color: PAINT[Math.floor(r() * 6)], rot: r() * 0.3 });
          }
        }
      } else if (code[0] === 'X') {
        // Tower going up: open floors, core, crane.
        const fl = Math.floor(h / 4.4);
        for (let y = 0; y <= fl; y++) {
          const w = y > fl - 3 ? 20 : 40;
          const u = y > fl - 3 ? -10 : 0;
          if (y) L.block('concrete', u, y * 4.4 - 0.3, 0, w, 0.3, 40, { color: 0xb8b2a6 });
          if (y < fl) for (const a of [-19, -6.5, 6.5, 19]) for (const c of [-19, -6.5, 6.5, 19]) if (a <= u + w / 2) L.block('metal', a, y * 4.4, c, 0.5, 4.1, 0.5, { color: 0x9a4a30 });
          if (y > 0 && y < fl - 4 && y < 7) L.block('glassTower', 0, y * 4.4, 20, 40, 4.1, 0.2, { bay: 2, floor: 4.1 });
          if (y > 1 && r() < 0.6) L.block('paint', -19.9, y * 4.4, (r() - 0.5) * 20, 0.05, 1.2, 12, { color: 0xd06a30, collide: false });
        }
        L.block('concrete', 0, 0, 0, 7, h + 3, 7, { color: 0xa8a298 });
        towerCrane(b, i * P + 26, 0.3, k * P - 26, 0.9, { h: h + 22, jib: 46 });
        for (let u = -31; u < 32; u += 4) for (const v of [-32.4, 32.4]) L.block('corrugated', u, 0, v, 3.9, 2.2, 0.1, { color: 0x8c9a94 });
      } else if (code[0] === 'Q') {
        // Plaza with a slender arch and steps.
        L.block('concrete', 0, 0, 0, 40, 0.5, 40, { color: 0xd8d0c2 });
        L.block('concrete', 0, 0.5, 0, 30, 0.5, 30, { color: 0xd8d0c2 });
        for (let s = 0; s < 14; s++) {
          const p = (t) => [Math.cos(Math.PI * t) * 12, 1 + Math.sin(Math.PI * t) * 17, Math.cos(Math.PI * t) * 5];
          L.beam('metal', p(s / 14), p((s + 1) / 14), 1.4, { color: 0xc2582e });
        }
        for (const [u, v] of [[-26, -26], [26, -26], [26, 26], [-26, 26], [-26, 0], [26, 0]]) tree(i * P + u, k * P + v, 9);
        for (const s of [-1, 1]) L.block('wood', s * 17, 0.5, 0, 0.8, 0.5, 8);
      }
      if (inner && code[0] !== 'X') for (let u = -28; u <= 28; u += 14) for (const e of [-1, 1]) {
        if (r() < 0.55) tree(i * P + u, k * P + e * 31.6, 6);
        if (r() < 0.55) tree(i * P + e * 31.6, k * P + u, 6);
      }
    }

  viaduct(b, LOOP, RAIL, () => 0, { w: 5.4, pier: 22 });
  // Two stations: open sheds over the track.
  for (const [x, z] of [[135, -45], [-135, -45]]) {
    const L = new Local(b, x, RAIL, z);
    for (const s of [-1, 1]) {
      L.block('concrete', s * 5, -0.6, 0, 4.4, 1.2, 40, { color: 0xc4beb2 });
      for (let v = -18; v <= 18; v += 9) {
        L.block('metal', s * 6.6, 0.6, v, 0.3, 5, 0.3, { color: 0x3f5a54 });
        L.block('concrete', s * 5, -RAIL, v, 0.8, RAIL - 0.6, 0.8);
      }
      L.block('corrugated', s * 5.2, 5.6, 0, 5, 0.2, 42, { color: 0x6f8f84 });
    }
  }

  // Traffic, parked cars, lamps.
  for (let i = -3; i < 3; i++)
    for (let s = -290; s < 300; s += 13) {
      if (Math.abs((((s + 45) % P) + P) % P - P / 2) > 28) continue;
      const c = i * P + P / 2;
      for (const e of [-1, 1]) {
        if (r() < 0.4 && !inPark(c + e * 11.4, s)) car(G, c + e * 11.4, -0.22, s, 0, r);
        if (r() < 0.4 && !inPark(s, c + e * 11.4)) car(G, s, -0.22, c + e * 11.4, Math.PI / 2, r);
      }
      if (r() < 0.25 && !inPark(c, s, 9)) car(G, c + (r() < 0.5 ? 6 : -6), -0.22, s, 0, r);
    }
  for (let i = -2; i < 2; i++) for (let k = -2; k < 3; k++) for (const e of [-1, 1]) if (!inPark(i * P + P / 2 + e * 14, k * P + 20)) lampPost(b, lights, i * P + P / 2 + e * 14, 0.3, k * P + 20, e > 0 ? Math.PI : 0, { pool: 0, intensity: 0 });
  lights.length = 0;

  // Park pavilion and embankment.
  const K = new Local(b, -88, f.height(-88, 226), 226);
  K.block('concrete', 0, -1, 0, 14, 1.4, 14, { color: 0xd8d0c2 });
  for (let a = 0; a < 8; a++) K.cyl('concrete', Math.cos((a * Math.PI) / 4) * 5.5, 0.4, Math.sin((a * Math.PI) / 4) * 5.5, 0.3, 4.6);
  K.cyl('metal', 0, 5, 0, 6.8, 0.5, { color: 0x6f8f84 });
  K.cyl('metal', 0, 5.5, 0, 6.2, 2.4, { top: 0.4, color: 0x6f8f84, seg: 24 });
  b.box('concrete', 432, -0.4, 0, 3, 3.2, 1100, { color: 0xb8b2a6 });

  const lawn = scatterTrees(f, {
    spacing: 9, limit: 3000, collision, reach: 620,
    rule: (x, z, y, slope) => {
      if (x > 424) return 0;
      const far = Math.max(Math.abs(x), Math.abs(z)) > 530;
      if (far) return { density: 0.5, kind: 'broadleaf', h: 12, hue: 0.17, sat: 0.3, light: 0.6 };
      const d = -rectDistance(x, z, PARK);
      if (d < 4 || y < -0.2) return 0;
      const open = smooth(24, 40, Math.hypot(x + 45, (z - 150) * 0.7));
      return { density: 0.5 * open * smooth(-0.15, 0.2, n.fbm(x / 30, z / 30, 3)), kind: 'broadleaf', h: 12, hue: 0.17, sat: 0.35, light: 0.62, spread: 0.09 };
    },
  });
  const forest = new Forest(renderer, [...lawn, ...street], { near: q.trees * 0.8 });
  return assemble({ terrain, collision, b, lights, q, forest, waterLevel: -1.2, water: createWater(terrain, -1.2, { chop: 0.3, deep: 0x16384a, shallow: 0x4c7a78 }) });
}

export default {
  id: 'skyline',
  name: 'Meridian Heights',
  place: 'City centre, clear morning',
  blurb: 'Roof decks, alleys and an elevated tram, around a steel frame that is still going up.',
  swatch: ['#9cc4e4', '#d9cbb2', '#40596a'],
  build,
  bounds: 420,
  ceiling: 380,
  wind: { speed: 3.8, heading: 1.2, gust: 1.1 },
  sky: {
    sun: [36, 118], zenith: 0x3a74b8, horizon: 0xd2d8da, ground: 0x8a8a86, glow: 0xffe6bc, glowGain: 0.7,
    sunColor: 0xffe9c8, sunIntensity: 5.6, clouds: 0.4, cloudLit: 0xffffff, cloudDark: 0xa8b4c0, fog: 0.00045, fogFalloff: 0.006, fogBase: 0, ambient: 1.0, exposure: 1.4,
  },
  spawn: { x: -45, z: 110, yaw: 0 },
  pilot: { x: -42, z: 116 },
  showcase: { x: -60, z: 60, yaw: -0.5 },
  missions: [
    {
      id: 'roofline', type: 'race', name: 'Roofline', craft: 'swift', laps: 1, surface: true, scale: 1.1,
      spawn: { x: -45, z: 90, yaw: 0, y: 1 },
      gates: [[-45, 62, 5], [-90, 0, 24, 'ring'], [-184, 4, 18], [-180, -90, 12, 'ring'], [-94, -90, 14], [-55, -135, 6, 'ring'], [-8, -90, 14, 'ring'], [90, -86, 14], [135, -45, 12, 'ring'], [90, 0, 12], [86, 104, 15], [45, 130, 14, 'ring'], [-45, 150, 5]],
      medals: [48, 62, 90],
    },
    {
      id: 'rush-hour', type: 'race', name: 'Under the Line', craft: 'swift', laps: 1, spawn: { x: -45, z: 100, yaw: 0, y: 0.5 },
      gates: [[-47, 66, 3], [-45, 0, 3], [-45, -60, 5, 'ring'], [-45, -125, 3.4], [-10, -139, 3.6, 'ring'], [45, -130, 3.4], [45, -80, 4], [45, -20, 4, 'ring'], [45, 36, 3.4], [80, 51, 3.4], [122, 51, 3.4, 'ring'], [141, 90, 4], [135, 140, 5, 'ring'], [90, 135, 4], [40, 135, 5], [-20, 140, 5]],
      medals: [45, 58, 85],
    },
    { id: 'steel-frame', type: 'freestyle', name: 'Steel Frame', craft: 'swift', time: 120, spawn: { x: 0, z: -50, yaw: 0, y: 0.6 }, medals: [18000, 10000, 4500] },
    {
      id: 'line-seven', type: 'film', name: 'Line Seven', craft: 'heron', subject: 'tram', time: 80, speed: 8, surface: true, from: RAIL + 1, path: LOOP,
      spawn: { x: -100, z: 62, yaw: -0.4, y: 1 }, medals: [780, 600, 400],
    },
    { id: 'penthouse-post', type: 'delivery', name: 'Penthouse Post', craft: 'heron', pickup: [-45, 84], drops: [[90, 12], [-90, 12], [22, 130]], medals: [190, 255, 350] },
  ],
};
