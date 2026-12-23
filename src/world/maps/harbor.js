import { Noise2D, smooth } from '../noise2d.js';
import { Terrain } from '../terrain.js';
import { CollisionWorld } from '../../physics/colliders.js';
import { Builder } from '../builder.js';
import { Forest } from '../vegetation.js';
import { createWater } from '../water.js';
import { mulberry32 } from '../../physics/noise.js';
import { rectDistance, runway, scatterTrees } from './common.js';
import { Local, PAINTS, assemble, car, container, hall, lampPost, lattice, lightPool, quayCrane, roofClutter } from './kit.js';

// Land lies north (-z), the bay south (+z). Quay level is Y, the sea is at 0.
const Y = 4;
const PIER = { x: -250, z: 190, yaw: Math.PI, w: 14, l: 240, y: Y + 0.05, from: Y + 6 };
const CYAN = 0x18d8ff;
const PINK = 0xff2a78;
const AMBER = 0xffa030;
const LIME = 0x7aff4a;
const VIOLET = 0x8a4aff;

/** Closed neon outline on a wall, in the u-h plane. */
function neonFrame(L, u, h, v, w, t, color, k = 1.4, d = 0.14) {
  L.glow(u, h + t / 2, v, w, d, d, color, k);
  L.glow(u, h - t / 2, v, w, d, d, color, k);
  L.glow(u - w / 2, h, v, d, t, d, color, k);
  L.glow(u + w / 2, h, v, d, t, d, color, k);
}

/** Invented glyphs: upright signs without readable words. */
function sign(L, u, h, v, n, color, r, turn = 0) {
  const s = L.at(u, h, v, turn);
  s.box('paint', 0, 0, 0, 1.9, n * 1.9 + 0.5, 0.3, { color: 0x14181c });
  for (const e of [-1, 1]) {
    neonFrame(s, 0, 0, e * 0.2, 1.8, n * 1.9 + 0.4, color, 0.9, 0.07);
    for (let i = 0; i < n; i++) {
      const y = ((n - 1) / 2 - i) * 1.9;
      const m = 1 + Math.floor(r() * 14);
      if (m & 1) s.glow(0, y + 0.6, e * 0.2, 1.1, 0.13, 0.06, color, 1.8);
      if (m & 2) s.glow(0, y, e * 0.2, 1.1, 0.13, 0.06, color, 1.8);
      if (m & 4) s.glow(-0.45, y, e * 0.2, 0.13, 1.25, 0.06, color, 1.8);
      if (m & 8) s.glow(0.45, y, e * 0.2, 0.13, 1.25, 0.06, color, 1.8);
      if (m < 5) s.glow(0, y - 0.6, e * 0.2, 1.1, 0.13, 0.06, color, 1.8);
    }
  }
}

function wheel(b, lights, x, y, z, R = 27) {
  const L = new Local(b, x, y, z, 0.35);
  const H = R + 6;
  for (const e of [-1, 1]) for (const s of [-1, 1]) L.beam('paint', [s * 13, 0, e * 5], [0, H, e * 2.4], 0.9, { color: 0xd8dcdc });
  L.beam('metal', [0, H, -3], [0, H, 3], 1.8, { color: 0x8a9294 });
  const N = 28;
  const at = (i, rr) => [Math.cos((i / N) * Math.PI * 2) * rr, H + Math.sin((i / N) * Math.PI * 2) * rr];
  for (let i = 0; i < N; i++) {
    const [a, c] = at(i, R);
    const [a2, c2] = at(i + 1, R);
    const [p, o] = at(i, R - 2.6);
    for (const e of [-1.4, 1.4]) {
      L.beam('paint', [a, c, e], [a2, c2, e], 0.24, { color: 0xd8dcdc });
      L.b.beam('glow', L.p(a, c, e * 1.12), L.p(a2, c2, e * 1.12), 0.12, { color: i % 4 < 2 ? CYAN : PINK, intensity: 1.5, collide: false });
      L.beam('paint', [p, o, e], [a2, c2, e], 0.12, { color: 0xd8dcdc, collide: false });
    }
    if (i % 2 === 0) {
      L.beam('metal', [0, H, 0], [a, c, 0], 0.1, { color: 0xc0c8c8 });
      L.block('paint', a * 1.05, c - 1.9 + Math.sin((i / N) * Math.PI * 2) * 1.4, 0, 1.8, 1.9, 1.8, { color: 0x20282e });
      L.glow(a * 1.05, c - 0.6 + Math.sin((i / N) * Math.PI * 2) * 1.4, 0, 1.84, 0.7, 1.84, 0xffc880, 0.5);
    }
  }
  L.glow(0, H, 3.1, 2.2, 2.2, 0.1, PINK, 1.6);
  L.block('concrete', 0, 0, 0, 30, 0.6, 14, { color: 0xa8a49c });
  lights.push({ pos: L.p(0, 9, 9), color: 0xb060ff, intensity: 500, distance: 60 });
}

async function build({ renderer, q }) {
  const n = new Noise2D(55);
  const isle = (x, z) => Math.hypot(x - 330, z - 330) - 34 - n.fbm(x / 40, z / 40, 3) * 14;
  const height = (x, z) => {
    let h = z < -3 ? Y - 0.7 : -14;
    if (z < -330) h += smooth(-330, -520, z) * (40 + n.fbm(x / 120, z / 120, 5) * 70);
    // Headlands close the bay to either side.
    const side = smooth(440, 600, Math.abs(x) + n.fbm(z / 70, x / 70, 3) * 60);
    h = Math.max(h, -14 + side * (52 + n.fbm(x / 90, z / 90, 4) * 40));
    const i = isle(x, z);
    return Math.max(h, -14 + smooth(26, -26, i) * 22);
  };
  const splat = (x, z, h, slope) => {
    const v = n.fbm(x / 24, z / 24, 4);
    const rock = smooth(0.5, 0.9, slope + v * 0.3);
    return [1 - rock, 0.25, rock, h < 1.5 ? 0.8 : 0];
  };
  const terrain = new Terrain({ size: 1280, n: 641, height, splat, look: { grass: 0x9aa890 } });
  const f = terrain.field;
  const collision = new CollisionWorld(f);
  const b = new Builder(collision);
  const r = mulberry32(8);
  const lights = [];
  const W = new Local(b, 0, Y, 0);

  // Quay apron, wall and fenders.
  W.block('asphalt', 0, -1, -165, 860, 1, 330, { color: 0xb0aca4 });
  W.block('concrete', 0, -16, 1, 860, 16.15, 5, { color: 0xa8a49c });
  for (let u = -420; u < 425; u += 12) {
    W.block('paint', u, -3.4, 3.7, 1.2, 2.8, 0.5, { color: 0x14181a });
    W.cyl('metal', u + 6, 0.15, 2, 0.28, 0.7, { color: 0xc8a030 });
  }
  for (const v of [-9, -27]) W.box('metal', 60, 0.04, v, 440, 0.1, 0.16, { color: 0x8a8480, collide: false });

  // Three ship-to-shore cranes over a moored container ship.
  quayCrane(b, lights, -40, Y, -18, Math.PI, { color: 0x2f6f8c });
  quayCrane(b, lights, 50, Y, -18, Math.PI, { color: 0x2f6f8c });
  quayCrane(b, lights, 150, Y, -18, Math.PI, { color: 0xb5502c, up: true });
  const ship = new Local(b, 40, 0, 25);
  ship.block('paint', 0, -4, 0, 172, 13, 28, { color: 0x24323c });
  ship.block('paint', 0, -4, 0, 172.3, 5, 28.3, { color: 0x7a2c22 });
  for (let k = 0; k < 7; k++) ship.block('paint', 86 + k * 2.2, -4, 0, 2.3, 13.5 + k * 0.5, 27 - k * 3.7, { color: 0x24323c });
  ship.block('concrete', 0, 9, 0, 170, 0.3, 27, { color: 0x6c5048 });
  for (let i = 0; i < 9; i++) {
    const u = -46 + i * 14.4;
    for (let k = 0; k < 10; k++) {
      const top = [4, 5, 3, 2, 0, 3, 5, 4, 2][i] - (r() < 0.3 ? 1 : 0);
      for (let y = 0; y < top; y++) ship.block('corrugated', u, 9.3 + y * 2.6, -11.7 + k * 2.6, 12.2, 2.56, 2.5, { color: PAINTS[Math.floor(r() * 8)] });
    }
  }
  ship.block('paint', -66, 9, 0, 11, 24, 24, { color: 0xd8d4c8 });
  for (let y = 12; y < 31; y += 3) ship.block('flats', -66, y, 0, 11.3, 1.9, 22, { bay: 2, floor: 1.9, collide: false });
  ship.block('paint', -65, 33, 0, 8, 3, 34, { color: 0xd8d4c8 });
  ship.glow(-60.9, 34.8, 0, 0.1, 1, 30, 0xffd8a0, 0.4);
  ship.block('paint', -76, 9, 0, 6, 30, 8, { color: 0xb5502c });
  for (const v of [-13, 13]) for (let u = -56; u <= 80; u += 17) ship.glow(u, 10.6, v, 0.4, 0.3, 0.2, 0xffe0b0, 2);
  ship.glow(-65, 39, 0, 0.4, 0.4, 0.4, 0xffffff, 3);

  // Container yard: rows with flyable alleys, one tunnel.
  for (let i = 0; i < 10; i++)
    for (let k = 0; k < 4; k++) {
      const u = -70 + i * 26;
      const v = -58 - k * 27;
      if (i === 4 && k < 2) continue;
      for (let c = 0; c < 5; c++) {
        const top = 1 + Math.floor(r() * 4);
        for (let y = 0; y < top; y++) container(W, u + c * 2.6 - 5.2, y * 2.62, v + (y ? (r() - 0.5) * 0.3 : 0), PAINTS[Math.floor(r() * 8)]);
      }
    }
  // Rubber-tyred gantry straddling a row.
  for (const [u, v] of [[34, -58], [138, -112]]) {
    const G = W.at(u, 0, v);
    for (const s of [-1, 1]) for (const e of [-1, 1]) {
      G.block('paint', s * 11.4, 1, e * 5, 0.9, 17, 0.9, { color: 0xd0a13c });
      G.block('paint', s * 11.4, 0, e * 5, 0.8, 1.4, 2.4, { color: 0x1a1e20 });
    }
    for (const e of [-1, 1]) G.box('paint', 0, 18.4, e * 5, 24, 1.5, 1, { color: 0xd0a13c });
    for (const s of [-1, 1]) G.box('paint', s * 11.4, 2.4, 0, 0.9, 1, 11, { color: 0xd0a13c });
    for (const s of [-8, 8]) G.glow(s, 17.5, 0, 1, 0.14, 0.6, 0xfff0d8, 2.4);
    lights.push({ pos: G.p(0, 16, 0), color: 0xffeed0, intensity: 420, distance: 42 });
    lightPool(b, G.p(-13, 0, 0).x, Y, G.p(0, 0, 9).z, 15, 0xffeed0, 0.16);
  }
  for (const [u, v] of [[-88, -44], [-88, -98], [-88, -146], [60, -146], [118, -44], [196, -44], [196, -146], [60, -44], [-20, -146]]) {
    const M = W.at(u, 0, v);
    lattice(M, 0, 0, 0, 0.9, 24, { color: 0x8a9296, step: 3, t: 0.12 });
    for (const a of [0, 1.57, 3.14, 4.71]) M.glow(Math.cos(a) * 1.1, 24, Math.sin(a) * 1.1, 0.8, 0.4, 0.8, 0xffb060, 2.4);
    lights.push({ pos: M.p(0, 22.5, 0), color: 0xffb468, intensity: 1100, distance: 70 });
    lightPool(b, u, Y, v, 30, 0xffa858, 0.2);
  }

  // Warehouses, one open for a fly-through.
  hall(b, -150, Y, -70, 0, { w: 34, l: 90, h: 12, seed: 7, gone: 0.12, wall: 0x6c7a80, roof: 0x4c565c, steel: 0x40484c });
  for (const v of [-105, -80, -55, -32]) {
    for (const s of [-9, 9]) W.glow(-150 + s, 11.6, v, 1.4, 0.12, 0.5, 0xd8f0ff, 2);
    lightPool(b, -150, Y + 0.15, v, 13, 0xc8e4ff, 0.2);
  }
  lights.push({ pos: W.p(-150, 10, -80), color: 0xc8e4ff, intensity: 320, distance: 44 }, { pos: W.p(-150, 10, -40), color: 0xc8e4ff, intensity: 320, distance: 44 });
  neonFrame(W, -150, 12.6, -24.6, 30, 3, CYAN, 1.2);
  for (const z of [-62, -122]) {
    W.block('corrugated', -210, 0, z, 42, 11, 46, { color: 0x54646c });
    W.block('metal', -210, 11, z, 43, 0.6, 47, { color: 0x3a444a });
    for (const u of [-14, 0, 14]) {
      W.block('metal', -210 + u, 0, z + 23.1, 7, 6, 0.2, { color: 0x8a949a });
      W.glow(-210 + u, 6.8, z + 23.3, 2.4, 0.2, 0.3, AMBER, 1.6);
    }
  }

  // Night quarter: tight streets behind the yard.
  const neon = [CYAN, PINK, AMBER, LIME, VIOLET];
  const TINT = [0x8a8480, 0x7a7078, 0x9a8878, 0x707a80];
  for (let i = -5; i <= 5; i++)
    for (let k = 0; k < 3; k++) {
      const x = i * 38;
      const z = -196 - k * 44;
      if (i === 0 && k === 1) continue;
      const w = 22 + r() * 5;
      const d = 26 + r() * 5;
      const h = 14 + r() * 18 + (k === 2 ? 16 : 0) + (r() < 0.15 ? 26 : 0);
      const L = W.at(x, 0, z);
      L.block('concrete', 0, 0, 0, w, 4, d, { color: 0x6c6864 });
      L.block(r() < 0.6 ? 'flats' : 'office', 0, 4, 0, w, h - 4, d, { bay: 2.8, floor: 3.2, color: TINT[Math.floor(r() * 4)] });
      roofClutter(L.at(0, h, 0), w, d, r);
      const c = neon[Math.floor(r() * 5)];
      const c2 = neon[Math.floor(r() * 5)];
      // Shop fronts on both street faces.
      for (const e of [-1, 1]) {
        for (let u = -w / 2 + 3; u < w / 2 - 2; u += 5) L.glow(u, 1.7, e * (d / 2 + 0.05), 3.6, 2.2, 0.08, r() < 0.7 ? 0xffb870 : c2, 0.16 + r() * 0.2);
        L.glow(0, 3.7, e * (d / 2 + 0.1), w * 0.9, 0.12, 0.12, c, 1.3);
        L.box('paint', 0, 3.3, e * (d / 2 + 0.9), w * 0.92, 0.12, 1.8, { color: 0x24282c });
      }
      if (r() < 0.8) sign(L, (r() < 0.5 ? -1 : 1) * (w / 2 + 1.1), 8 + r() * 4, d / 2 - 2, 3 + Math.floor(r() * 3), c, r);
      if (r() < 0.6) sign(L, (r() < 0.5 ? -1 : 1) * (w / 2 + 1.1), 7 + r() * 3, -d / 2 + 3, 3, c2, r);
      if (r() < 0.35) neonFrame(L, 0, h + 0.3, 0, w, 0.5, c2, 1.1);
      if (r() < 0.4) {
        L.box('paint', 0, h + 3.4, 0, w * 0.7, 4.4, 0.4, { color: 0x14181c });
        for (const e of [-1, 1]) {
          neonFrame(L, 0, h + 3.4, e * 0.28, w * 0.66, 3.8, c, 1.2);
          for (let s = 0; s < 6; s++) L.glow((s - 2.5) * w * 0.1, h + 3.4, e * 0.28, 0.9, 0.5 + r() * 2.2, 0.08, c2, 1.1);
        }
      }
      if (r() < 0.55) lights.push({ pos: L.p(0, 5, d / 2 + 3), color: c, intensity: 130, distance: 26 });
      lightPool(b, L.p(0, 0, d / 2 + 4).x, Y, L.p(0, 0, d / 2 + 4).z, 12, c, 0.13);
    }
  // Lantern lines across the market street.
  for (let x = -190; x <= 190; x += 14) {
    W.beam('metal', [x, 8.4, -212], [x, 8.4, -224], 0.04, { color: 0x202428, collide: false });
    for (let k = 0; k < 4; k++) W.glow(x, 8, -213.5 - k * 3, 0.42, 0.5, 0.42, k % 2 ? 0xff5a28 : 0xffb050, 1.1);
  }
  for (let i = 0; i < 26; i++) car(W, -200 + r() * 400, 0, r() < 0.5 ? -174 : -177.5, Math.PI / 2, r);
  for (let x = -190; x <= 190; x += 38) lampPost(b, lights, x, Y, -172, Math.PI / 2, { h: 7, intensity: 180, distance: 26, pool: 10, color: 0xffb870 });

  wheel(b, lights, 270, Y, -70);

  // Runway pier on piles, with edge lights.
  const P = new Local(b, PIER.x, Y, PIER.z);
  P.block('concrete', 0, -1.4, -30, 24, 1.35, 324, { color: 0x9c9890 });
  for (let v = -170; v <= 126; v += 16) for (const s of [-9, 9]) P.cyl('concrete', s, -20, v, 0.9, 18.7, { color: 0x8c8880 });
  runway(b, f, PIER);
  for (let v = -186; v <= 128; v += 12) for (const s of [-1, 1]) {
    P.block('paint', s * 11.6, 0, v, 0.16, 0.8, 0.16, { color: 0xc8a030 });
    P.glow(s * 11.6, 0.9, v, 0.22, 0.2, 0.22, 0xffe4b0, 1.6);
  }
  for (const v of [-110, -40, 30, 100]) {
    lampPost(b, lights, PIER.x - 11.2, Y, PIER.z + v, 0, { h: 5, arm: 1, intensity: 150, distance: 30, pool: 9 });
  }

  // Breakwater with a lighthouse, and an island.
  for (let i = 0; i < 90; i++) b.box('rock', -150 + i * 5.2 + (r() - 0.5) * 3, -1 + r() * 1.6, 300 + Math.sin(i * 0.05) * 16 + (r() - 0.5) * 5, 5 + r() * 3, 5 + r() * 2, 7 + r() * 4, { rot: r() * 3, color: 0x7a7a78 });
  const LH = new Local(b, -152, 0, 300);
  LH.cyl('concrete', 0, -10, 0, 9, 13);
  for (let k = 0; k < 5; k++) LH.cyl('paint', 0, 3 + k * 4.4, 0, 3.6 - k * 0.3, 4.4, { top: 3.3 - k * 0.3, color: k % 2 ? 0xb4452c : 0xe6e0d2, seg: 28 });
  LH.cyl('metal', 0, 25, 0, 3.4, 0.5, { color: 0x20262a });
  LH.cyl('glow', 0, 25.5, 0, 1.5, 2.6, { color: 0xffe8b8, intensity: 3, collide: false });
  LH.cyl('metal', 0, 28.1, 0, 2.4, 1.8, { top: 0.2, color: 0xb4452c });
  lights.push({ pos: LH.p(0, 27, 0), color: 0xffe8b8, intensity: 1400, distance: 90 });

  // Cable-stayed bridge from the shore to the island.
  const bz0 = -20;
  const bz1 = 318;
  const bx = 330;
  const dk = 19;
  for (let z = bz0; z < bz1; z += 12) {
    b.box('concrete', bx, dk, z + 6, 13, 1.4, 12.05, { color: 0x9aa0a2 });
    for (const s of [-1, 1]) {
      b.box('metal', bx + s * 6.3, dk + 1.4, z + 6, 0.14, 1, 12, { color: 0x8a9296 });
      b.box('glow', bx + s * 6.6, dk - 0.1, z + 6, 0.12, 0.16, 12, { color: 0x3a8cff, intensity: 1.1, collide: false });
    }
    b.box('glow', bx, dk + 0.76, z + 6, 0.14, 0.02, 4, { color: 0xffffff, intensity: 0.05, collide: false });
  }
  const B = new Local(b, bx, 0, 0);
  for (const tz of [80, 220]) {
    for (const s of [-1, 1]) {
      B.beam('concrete', [s * 9, -14, tz], [s * 9, dk, tz], 3, { color: 0xb8bcbc });
      B.beam('concrete', [s * 9, dk, tz], [s * 2, 74, tz], 2.4, { color: 0xb8bcbc });
      B.b.beam('glow', B.p(s * 10.4, dk + 2, tz), B.p(s * 3.5, 72, tz), 0.16, { color: 0x3a8cff, intensity: 1.6, collide: false });
      for (let k = 1; k <= 8; k++) for (const e of [-1, 1]) B.beam('metal', [s * 6.3, dk + 1, tz + e * k * 8.2], [s * 2.2, 40 + k * 4, tz], 0.13, { color: 0xc8d0d4, collide: k > 4 });
    }
    B.box('concrete', 0, dk - 2, tz, 20, 2, 3, { color: 0xb8bcbc });
    B.box('concrete', 0, 52, tz, 9, 2, 2.4, { color: 0xb8bcbc });
    B.glow(0, 76, tz, 0.6, 0.6, 0.6, 0xff2010, 2);
    lights.push({ pos: B.p(0, dk + 9, tz), color: 0x70a8ff, intensity: 500, distance: 60 });
  }
  // Ramp down to the quay.
  b.beam('concrete', B.p(0, dk - 0.1, bz0 + 1), B.p(0, Y + 0.1, bz0 - 70), 1.4, { t2: 13, color: 0x9aa0a2 });

  // Buoys mark the channel.
  for (let i = 0; i < 9; i++) for (const s of [-1, 1]) {
    const x = -90 + i * 42;
    const z = 160 + Math.sin(i * 0.7) * 22 + s * 26;
    b.cyl('paint', x, -0.6, z, 0.9, 1.6, { color: s > 0 ? 0xb4342c : 0x2c7a4a });
    b.cyl('paint', x, 1, z, 0.5, 2, { top: 0.1, color: s > 0 ? 0xb4342c : 0x2c7a4a });
    b.box('glow', x, 3.2, z, 0.34, 0.34, 0.34, { color: s > 0 ? 0xff3020 : 0x30ff70, intensity: 2, collide: false });
  }

  const trees = scatterTrees(f, {
    spacing: 9, limit: 6000, collision, reach: 610,
    rule: (x, z, y, slope) => {
      if (y < 2 || slope > 0.9 || rectDistance(x, z, { x: 0, z: -165, w: 890, l: 350 }) < 4) return 0;
      return { density: 0.6 * smooth(-0.2, 0.2, n.fbm(x / 60, z / 60, 3)), h: 13, hue: 0.3 };
    },
  });
  const forest = new Forest(renderer, trees, { near: q.trees * 0.7 });
  return assemble({ terrain, collision, b, lights, q, forest, waterLevel: 0, water: createWater(terrain, 0, { chop: 0.35, rough: 0.2, deep: 0x04101a, shallow: 0x0c2a34 }) });
}

export default {
  id: 'harbor',
  name: 'Lantern Quay',
  place: 'Container port at night',
  blurb: 'Floodlit cranes, container alleys and a neon quarter behind the yard, with a lit runway on the pier.',
  swatch: ['#0c1626', '#e0862c', '#18a8c8'],
  build,
  bounds: 540,
  ceiling: 380,
  wind: { speed: 3, heading: 2.7, gust: 0.7 },
  sky: {
    sun: [38, 40], zenith: 0x060c1c, horizon: 0x1c2438, ground: 0x0c0e14, glow: 0x5c4a58, glowGain: 0.4,
    sunColor: 0x9ab4e8, sunIntensity: 0.5, discGain: 6, stars: 1, clouds: 0.3, cloudLit: 0x2c3448, cloudDark: 0x0c1220, fog: 0.0006, fogFalloff: 0.012, fogBase: 0, ambient: 1.6, exposure: 1.7, night: 1, wet: 0.8,
  },
  runway: PIER,
  spawn: { x: -110, z: -30, yaw: -1.2 },
  pilot: { x: -112, z: -26 },
  showcase: { x: -104, z: -12, yaw: -0.9 },
  missions: [
    {
      id: 'neon-line', type: 'race', name: 'Lantern Line', craft: 'swift', laps: 1, spawn: { x: -96, z: -170, yaw: -1.57, y: 1 },
      gates: [[-76, -174, 4], [-36, -175, 5], [-19, -202, 5, 'ring'], [0, -240, 8], [19, -260, 6], [40, -262, 5], [57, -240, 5, 'ring'], [57, -198, 5], [76, -174, 5], [150, -174, 5, 'ring'], [214, -140, 6], [214, -85, 6], [240, -45, 9], [200, -36, 6, 'ring'], [120, -40, 6], [40, -40, 5, 'ring'], [-40, -38, 5], [-104, -34, 5]],
      medals: [52, 68, 100],
    },
    {
      id: 'crane-walk', type: 'race', name: 'Crane Walk', craft: 'swift', laps: 1, spawn: { x: -110, z: -18, yaw: -1.57, y: 1 },
      gates: [[-86, -18, 5], [-40, -18, 6, 'ring'], [50, -18, 6, 'ring'], [100, -14, 18], [150, -18, 22, 'ring'], [200, 0, 26], { x: 160, z: 25, y: 27 }, { x: 80, z: 25, y: 26, kind: 'ring' }, { x: 14, z: 22, y: 26 }, { x: -18, z: 6, y: 21 }, { x: -58, z: 4, y: 17, kind: 'ring' }, [-104, -20, 8], [-150, -26, 6], [-150, -70, 6, 'ring'], [-150, -114, 6]],
      medals: [44, 58, 88],
    },
    { id: 'night-shift', type: 'freestyle', name: 'Night Shift', craft: 'swift', time: 120, medals: [18000, 10000, 4500] },
    {
      id: 'pilot-boat', type: 'film', name: 'Pilot Boat', craft: 'heron', subject: 'boat', time: 75, speed: 5.5,
      path: [[-90, 110], [0, 90], [120, 100], [230, 140], [240, 200], [150, 230], [20, 220], [-100, 180]],
      spawn: { x: -110, z: -6, yaw: 3.1, y: 2 }, medals: [780, 600, 400],
    },
    { id: 'night-drop', type: 'delivery', name: 'Night Drop', craft: 'heron', pickup: [-110, -30], drops: [[0, -240], [51.6, 25, 11], [215, -110]], medals: [190, 255, 350] },
    { id: 'pier-landing', type: 'landing', name: 'Pier Landing', craft: 'albatross', runway: PIER, side: -1, width: 170, medals: [820, 620, 380] },
    { id: 'bay-watch', type: 'patrol', name: 'Harbour Watch', craft: 'tern', points: [[-152, 300], [90, 310], [330, 330], [270, 130], [40, 150], [-90, 130]], radius: 42, roof: 110, medals: [90, 115, 160] },
  ],
};
