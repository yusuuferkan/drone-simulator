import { Quaternion, Vector3 } from 'three/webgpu';
import { Noise2D, smooth, mix } from '../noise2d.js';
import { Terrain } from '../terrain.js';
import { CollisionWorld } from '../../physics/colliders.js';
import { Builder } from '../builder.js';
import { Forest, Grass, boulders } from '../vegetation.js';
import { createWater } from '../water.js';
import { mulberry32 } from '../../physics/noise.js';
import { padMask, rectDistance, runway, scatterRocks, scatterTrees, pathDistance } from './common.js';
import { Local, PAINTS, assemble, chimney, container, coolingTower, hall, lampPost, lattice, truss, car } from './kit.js';

const Y = 10;
const POND = 6;
const STRIP = { x: 300, z: 20, yaw: 0, w: 10, l: 240 };
const RUST = 0x7a4630;

const HAUL = [[60, 62], [36, 104], [-20, 106], [-66, 96], [-58, 84], [0, 66], [60, 62]];

async function build({ renderer, q }) {
  const n = new Noise2D(9);
  const yard = { x: 0, z: 0, w: 350, l: 330 };
  const pond = (x, z) => Math.hypot((x + 125) / 1.5, z - 105) - 34 + n.fbm(x / 40, z / 40, 3) * 14;
  const cone = (x, z, cx, cz, r, h) => Math.max(0, h * (1 - Math.hypot(x - cx, z - cz) / r)) + 0;
  const height = (x, z) => {
    const edge = Math.max(0, rectDistance(x, z, yard));
    let h = Y + n.fbm(x / 210, z / 210, 5) * 26 * smooth(10, 220, edge) + n.fbm(x / 50, z / 50, 3) * 0.7;
    const rim = Math.hypot(x, z);
    h += smooth(330, 500, rim + n.fbm(x / 140, z / 140, 3) * 90) * (22 + n.fbm(x / 130, z / 130, 4) * 26);
    // Slag heaps north of the yard.
    const s = Math.max(cone(x, z, -40, -255, 62, 40), cone(x, z, 45, -270, 74, 52), cone(x, z, 128, -250, 48, 30));
    h = Math.max(h, Y + s + n.fbm(x / 12, z / 12, 3) * 1.6 * Math.min(1, s / 6));
    h = mix(h, Y, padMask(x, z, { ...STRIP, w: 30, l: 270 }, 40));
    const d = pond(x, z);
    return d < 10 ? mix(h, POND - 5, smooth(8, -18, d)) : h;
  };
  const splat = (x, z, h, slope) => {
    const v = n.fbm(x / 26, z / 26, 4);
    const heap = z < -190 && h > Y + 3 && Math.abs(x - 40) < 170 ? 1 : 0;
    const inYard = padMask(x, z, yard, 40);
    const dirt = smooth(-0.1, 0.25, v) * (0.35 + inYard * 0.6) + smooth(0.4, 0.7, slope);
    return [Math.max(0, 1 - dirt - heap), dirt * (1 - heap), heap * 0.75, heap * 0.35 + inYard * smooth(0.1, 0.4, -v) * 0.8 + smooth(POND + 1.5, POND, h)];
  };
  const terrain = new Terrain({ size: 1024, n: 513, height, splat, look: { grass: 0xb0a878, dirt: 0x988a7c, rock: 0x6e6864, sand: 0x9c948a } });
  const f = terrain.field;
  const collision = new CollisionWorld(f);
  const b = new Builder(collision);
  const lights = [];
  const r = mulberry32(31);
  runway(b, f, STRIP);

  // Cracked yard slabs.
  const slab = (x, z, w, l, c = 0xb0aaa0) => b.box('concrete', x, Y + 0.5, z, w, 0.9, l, { color: c });
  slab(0, 84, 150, 60);
  slab(88, -8, 44, 124, 0xa8a298);
  slab(-46, -30, 30, 168, 0xa8a298);

  hall(b, 0, Y + 1, -20, 0, { w: 46, l: 140, h: 24, seed: 4, gone: 0.34 });
  hall(b, 118, Y + 0.6, -40, 0.05, { w: 30, l: 90, h: 15, seed: 9, gone: 0.42, wall: 0x8c8f88 });
  // Inside the main hall: travelling crane, ladle, machine beds, mezzanine.
  const M = new Local(b, 0, Y + 1.1, -20);
  for (const s of [-1, 1]) M.box('metal', s * 20.5, 17, 0, 0.9, 1.2, 138, { color: RUST });
  for (const v of [-32, 26]) {
    for (const k of [-1.6, 1.6]) M.box('paint', 0, 18.4, v + k, 41, 1.6, 0.8, { color: 0xc89a34 });
    M.block('metal', -6, 18.6, v, 3.4, 1.6, 4, { color: 0x4a4038 });
    M.beam('metal', [-6, 18, v], [-6, 8, v], 0.12, { color: 0x2c2826 });
  }
  M.cyl('metal', -6, 4.2, 26, 1.5, 3.6, { top: 2, color: RUST });
  // Dead machines: lathes, presses and roller beds.
  for (let i = 0; i < 9; i++) {
    const K = M.at((i % 2 ? 13 : -13) + r() * 2, 0, -58 + i * 14, (r() - 0.5) * 0.2);
    const c = [0x5f7a6c, 0x6d7f86, 0x87764e][i % 3];
    if (i % 3 === 0) {
      K.block('metal', 0, 0, 0, 2, 1.1, 8, { color: 0x4c4a46 });
      K.block('paint', 0, 1.1, -3, 1.8, 1.7, 2, { color: c });
      K.block('paint', 0, 1.1, 3.2, 1.2, 1, 1.2, { color: c });
      K.pipe('metal', [0, 1.8, -2], [0, 1.8, 2.8], 0.28, { color: 0x8a8884 });
      K.pipe('metal', [0.95, 2.1, -3], [1.2, 2.1, -3], 0.6, { color: 0x3c3a38 });
    } else if (i % 3 === 1) {
      K.block('metal', 0, 0, 0, 4.4, 0.9, 4, { color: 0x4c4a46 });
      for (const u of [-1.7, 1.7]) K.block('paint', u, 0.9, 0, 0.9, 5, 2.4, { color: c });
      K.block('paint', 0, 5.9, 0, 4.6, 1.7, 2.8, { color: c });
      K.block('metal', 0, 3, 0, 2, 1, 1.8, { color: 0x6a665e });
      K.cyl('metal', 0, 4, 0, 0.4, 2, { color: 0xa09c94 });
      K.pipe('metal', [2.4, 6.8, 0], [2.9, 6.8, 0], 1.3, { color: 0x3c3a38 });
    } else {
      for (const u of [-1.5, 1.5]) K.block('metal', u, 0, 0, 0.3, 1, 10, { color: 0x5c5048 });
      for (let v = -4.6; v < 5; v += 0.9) K.pipe('metal', [-1.4, 0.95, v], [1.4, 0.95, v], 0.18, { color: 0x86807a, collide: false });
      for (let v = -3; v < 2; v += 0.5) K.box('metal', (r() - 0.5) * 0.5, 1.2 + r() * 0.1, v, 2, 0.12, 0.42, { color: RUST, rot: (r() - 0.5) * 0.2 });
    }
  }
  M.block('concrete', 16, 7, 40, 13, 0.4, 44, { color: 0xa09a90 });
  for (const v of [20, 34, 48, 61]) M.block('concrete', 10.4, 0, v, 0.6, 7, 0.6, { color: 0xa09a90 });

  coolingTower(b, -132, Y - 0.5, -58, { r: 34, h: 88 });
  chimney(b, 52, Y, -122, { h: 84, r: 3.6 });
  chimney(b, 74, Y, -132, { h: 102, r: 4.2 });
  chimney(b, -78, Y, 40, { h: 46, r: 2.4, brick: true });

  // Furnace: frame tower wrapped around stacked vessels.
  const F = new Local(b, -46, Y, -138, 0.12);
  F.block('concrete', 0, 0, 0, 26, 1.4, 26);
  F.cyl('metal', 0, 1.4, 0, 6.4, 12, { color: RUST });
  F.cyl('metal', 0, 13.4, 0, 6.4, 12, { top: 4.2, color: 0x6a4a3a });
  F.cyl('metal', 0, 25.4, 0, 4.2, 9, { color: RUST });
  F.cyl('metal', 0, 34.4, 0, 4.2, 4, { top: 1.4, color: 0x5a4438 });
  for (const s of [-1, 1]) for (const k of [-1, 1]) F.block('metal', s * 11, 1.4, k * 11, 0.9, 44, 0.9, { color: 0x5c4a40 });
  for (const y of [11, 21, 31, 41, 45]) {
    for (const s of [-1, 1]) {
      F.box('metal', s * 11, y, 0, 0.6, 0.7, 22, { color: 0x5c4a40 });
      F.box('metal', 0, y, s * 11, 22, 0.7, 0.6, { color: 0x5c4a40 });
    }
    if (y < 40) for (const s of [-1, 1]) F.box('corrugated', s * 8.6, y + 0.45, 0, 4.4, 0.15, 22, { color: 0x776658 });
  }
  for (const s of [-1, 1]) for (const y of [1.4, 21]) F.beam('metal', [-11, y, s * 11], [11, y + 20, s * 11], 0.4, { color: 0x5c4a40 });
  F.pipe('metal', [0, 38, 0], [0, 50, 0], 1.2, { color: RUST });
  F.pipe('metal', [0, 50, 0], [26, 24, 0], 1.3, { color: RUST });
  for (const u of [24, 34, 44]) {
    F.cyl('metal', u, 0, 0, 3.6, 24, { color: 0x7c5a48 });
    b.sphere('metal', F.p(u, 24, 0).x, Y + 24, F.p(u, 24, 0).z, 3.6, { color: 0x7c5a48 });
  }
  F.pipe('metal', [24, 25, 5], [48, 25, 5], 1, { color: RUST });

  // Inclined conveyor gallery, open at the sides: flown end to end.
  const G = new Local(b, 0, Y, 0);
  const a0 = new Vector3(-40, 44, -126);
  const a1 = new Vector3(-6, 27, -92);
  truss(G, a0.toArray(), a1.toArray(), 5, 4.6, { color: 0x6a5044, t: 0.3, step: 4.4 });
  const mid = a0.clone().add(a1).multiplyScalar(0.5);
  const dir = a1.clone().sub(a0);
  const rot = new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), dir.clone().normalize());
  b.box('corrugated', mid.x, Y + mid.y - 0.1, mid.z, 5.4, 0.2, dir.length(), { rot, color: 0x776658 });
  b.box('corrugated', mid.x, Y + mid.y + 4.8, mid.z, 5.8, 0.16, dir.length() * 0.6, { rot, color: 0x8a6a58 });
  for (const t of [0.35, 0.8]) {
    const p = a0.clone().lerp(a1, t);
    lattice(G, p.x, 0, p.z, 3, p.y - 0.4, { color: 0x5c4a40, mat: 'metal', step: 4, t: 0.26 });
  }

  // Pipe rack along the west road.
  for (let v = -92; v <= 70; v += 14) {
    const L = new Local(b, -46, Y, v);
    for (const s of [-4, 4]) L.block('metal', s, 0, 0, 0.45, 9, 0.45, { color: 0x5c4a40 });
    for (const y of [6, 9]) L.box('metal', 0, y, 0, 8.6, 0.45, 0.45, { color: 0x5c4a40 });
  }
  [[-2.8, 6.7, 0.5, 0x8f8a7e], [-1, 6.6, 0.35, RUST], [1.6, 6.8, 0.6, 0xb0a890], [-2, 9.8, 0.6, RUST], [0.6, 9.6, 0.4, 0x5f7470], [2.8, 9.7, 0.5, 0x9c8c6c]].forEach(([u, y, rad, c], i) =>
    b.pipe('metal', new Vector3(-46 + u, Y + y, -94), new Vector3(-46 + u, Y + y, i === 1 ? 20 : 72), rad, { color: c }));

  // Silos with a walkway on top.
  for (let i = 0; i < 5; i++) {
    b.cyl('concrete', 172, Y, -80 + i * 15, 7, 34, { color: 0xc0b8aa });
    b.cyl('concrete', 172, Y + 34, -80 + i * 15, 7.3, 0.8, { color: 0xa8a094 });
  }
  b.block('corrugated', 172, Y + 38, -50, 5, 4, 74, { color: 0x87695a });
  for (let v = -84; v <= -16; v += 17) for (const s of [-2, 2]) b.block('metal', 172 + s, Y + 34.8, v, 0.3, 3.3, 0.3, { color: 0x5c4a40 });

  // Railway: track, wagons, loading gantry.
  const tx = 84;
  b.box('gravel', tx, Y + 0.05, 20, 5.4, 0.6, 330, { color: 0xb0a698 });
  for (const s of [-0.75, 0.75]) b.box('metal', tx + s, Y + 0.55, 20, 0.08, 0.16, 330, { color: 0x7a5a48, collide: false });
  for (let v = -144; v < 184; v += 1.6) b.box('wood', tx, Y + 0.38, v, 2.6, 0.14, 0.26, { color: 0x7c6a5c, collide: false });
  for (const [v, c] of [[-60, 0x8a4a34], [-45, 0x5c665c], [-30, 0x8a4a34], [32, 0x6a5a4c], [47, 0x8a4a34]]) {
    const W = new Local(b, tx, Y + 0.6, v);
    W.block('metal', 0, 0.7, 0, 2.6, 0.4, 12.6, { color: 0x3c3834 });
    for (const s of [-1.35, 1.35]) W.block('corrugated', s, 1.1, 0, 0.1, 2.2, 12.6, { color: c });
    for (const s of [-6.3, 6.3]) W.block('corrugated', 0, 1.1, s, 2.7, 2.2, 0.1, { color: c });
    for (const s of [-4.4, 4.4]) W.block('metal', 0, 0, s, 2.2, 0.8, 2, { color: 0x2c2826 });
  }
  const P = new Local(b, 96, Y, 108);
  for (const u of [-20, 20]) for (const v of [-6, 6]) P.block('paint', u, 0, v, 1, 15, 1, { color: 0xb8862c });
  for (const v of [-2.2, 2.2]) P.box('paint', 0, 15.6, v, 54, 1.8, 0.8, { color: 0xb8862c });
  for (const u of [-20, 20]) P.box('paint', u, 14.8, 0, 1, 0.9, 13, { color: 0xb8862c });
  P.block('corrugated', 8, 12.4, 0, 3, 2.6, 3.4, { color: 0x5c665c });
  for (let i = 0; i < 26; i++) {
    const row = i % 5;
    const u = 70 + row * 9;
    const lvl = i >= 15 ? (i >= 22 ? 2 : 1) : 0;
    container(new Local(b, 0, Y + 0.05, 0), u - 0 + (lvl ? r() * 0.4 : 0), lvl * 2.6, 134 + Math.floor((i % 15) / 5) * 13.4, PAINTS[Math.floor(r() * 8)]);
  }

  // Office block, half of it stripped to the frame.
  const O = new Local(b, -20, Y, 128, 0.06);
  O.block('flats', -16, 0, 0, 30, 15, 13, { bay: 3.4, floor: 3.4, color: 0xd0b8a4 });
  O.block('concrete', -16, 15, 0, 30.6, 0.7, 13.6);
  for (let y = 0; y <= 4; y++) O.block('concrete', 15, y * 3.7, 0, 32, 0.4, 13, { color: 0xb4aca0 });
  for (let u = 0; u <= 30; u += 7.5) for (const v of [-5.8, 0, 5.8]) O.block('concrete', u + 0.5, 0, v, 0.6, 14.8, 0.6, { color: 0xb4aca0 });
  // Boundary wall and scrap.
  for (let i = 0; i < 40; i++) if (r() > 0.18) b.block('brick', -172 + i * 8.6, Y - 0.6, 172, 8.5, 3.2, 0.4);
  for (let i = 0; i < 46; i++) {
    const x = -30 + r() * 140;
    const z = 60 + r() * 44;
    const road = pathDistance(HAUL, x, z).d < 5 || Math.abs(x) < 4;
    if (!road) b.box('metal', x, Y + 1.1 + r() * 0.5, z, 0.6 + r() * 2.4, 0.3 + r() * 1.2, 0.5 + r() * 2, { rot: new Quaternion(r() * 0.4, r(), r() * 0.4, 1).normalize(), color: [RUST, 0x6e665c, 0x55605c][i % 3] });
  }
  const K = new Local(b, 0, Y, 0);
  for (let i = 0; i < 7; i++) car(K, 40 + r() * 28, 0.95, 62 + i * 6, r() * 3, r);
  for (const [x, z, y] of [[34, 62, 0], [-58, 62, 3.1], [62, 60, 3.1], [62, 0, 3.1], [-62, -20, 0], [130, 66, 0]]) lampPost(b, lights, x, Y + 0.4, z, y, { pool: 0, intensity: 40 });

  const solid = (x, z) => Math.min(
    rectDistance(x, z, { x: 0, z: -20, w: 56, l: 150 }), rectDistance(x, z, { x: 118, z: -40, w: 40, l: 100 }), Math.hypot(x + 132, z + 58) - 42,
    rectDistance(x, z, { x: -46, z: -40, w: 34, l: 230 }), rectDistance(x, z, { x: 84, z: 40, w: 70, l: 270 }), rectDistance(x, z, { x: 0, z: 90, w: 170, l: 100 }),
    rectDistance(x, z, { x: 172, z: -50, w: 24, l: 90 }), rectDistance(x, z, { x: 62, z: -126, w: 40, l: 30 }), rectDistance(x, z, { ...STRIP, w: 46, l: 330 }),
  );
  const trees = scatterTrees(f, {
    spacing: 7.6, limit: 6500, collision, reach: 490,
    rule: (x, z, y, slope) => {
      const c = solid(x, z);
      if (c < 2 || y < POND + 0.8 || slope > 0.7) return 0;
      const heap = z < -190 && Math.abs(x - 40) < 150 && y > Y + 4;
      const inside = rectDistance(x, z, yard) < 0;
      const g = smooth(-0.2, 0.2, n.fbm(x / 70, z / 70, 4));
      return { density: heap ? 0.03 : inside ? 0.12 * g : 0.7 * g, kind: 'broadleaf', h: inside ? 6 : 11, hue: 0.14, sat: 0.34, spread: 0.1, light: 0.6 };
    },
  });
  const forest = new Forest(renderer, trees, { near: q.trees });
  const grass = q.grass ? new Grass(terrain, { count: q.grass, height: 0.42, color: 0x7a8a4a, dry: 0xa89a6a }) : null;
  const rocks = boulders(scatterRocks(f, { count: 260, rule: (x, z, y) => (solid(x, z) < 3 ? 0 : z < -190 && y > Y + 4 ? 0.8 : 0.05) }), collision, 0x77716c);
  return assemble({ terrain, collision, b, lights, q, forest, grass, waterLevel: POND, extra: [rocks], water: createWater(terrain, POND, { chop: 0.12, deep: 0x1e2c22, shallow: 0x4a5236 }) });
}

export default {
  id: 'foundry',
  name: 'Foundry 9',
  place: 'Abandoned steelworks, after rain',
  blurb: 'Roofless halls, a furnace tower, and a cooling tower you can enter from below and leave through the top.',
  swatch: ['#b7bdc0', '#8a5a42', '#3c4540'],
  build,
  bounds: 470,
  ceiling: 380,
  wind: { speed: 2.8, heading: 0.4, gust: 0.8 },
  sky: {
    sun: [38, 150], zenith: 0x6d8296, horizon: 0xc6cbcb, ground: 0x6a6860, glow: 0xffeccc, glowGain: 0.5,
    sunColor: 0xfff0dc, sunIntensity: 4.6, clouds: 0.72, cloudLit: 0xe4e2da, cloudDark: 0x6a747e, fog: 0.0006, fogFalloff: 0.012, fogBase: 8, ambient: 1.0, exposure: 1.4, wet: 0.7, disc: 0.4,
  },
  runway: STRIP,
  spawn: { x: 20, z: 84, yaw: 0 },
  pilot: { x: 22, z: 92 },
  showcase: { x: 12, z: 66, yaw: 0.5 },
  missions: [
    {
      id: 'hot-metal', type: 'race', name: 'Hot Metal', craft: 'swift', laps: 2, spawn: { x: 0, z: 84, yaw: 0 },
      gates: [[0, 60, 3], [0, 20, 6], [0, -28, 10, 'ring'], [0, -76, 5], [-18, -112, 6], [-46, -92, 4], [-46, -40, 4], [-44, 18, 4], [-30, 66, 8, 'ring'], [30, 104, 4], [62, 70, 5], [60, -2, 8, 'ring'], [62, -74, 5], [118, -96, 6], [118, -40, 6, 'ring'], [118, 18, 6], [76, 70, 6], [30, 88, 5]],
      medals: [70, 92, 130],
    },
    {
      id: 'chimney-sweep', type: 'race', name: 'Tower Sweep', craft: 'swift', laps: 1, spawn: { x: -46, z: 86, yaw: 0 },
      gates: [[-62, 40, 5], [-98, 2, 5], [-104, -32, 5, 'ring'], { x: -132, z: -58, y: 104, kind: 'ring', flat: 1 }, [-92, -110, 50, 'ring'], [-52, -170, 30], [20, -200, 24, 'ring'], [64, -160, 20], [63, -104, 14, 'ring'], [62, -40, 8], [96, 20, 6], [96, 108, 7, 'ring'], [40, 98, 5]],
      medals: [48, 62, 90],
    },
    { id: 'rust-session', type: 'freestyle', name: 'Rust Session', craft: 'swift', time: 120, medals: [18000, 10000, 4500] },
    {
      id: 'last-shift', type: 'film', name: 'Last Shift', craft: 'heron', subject: 'truck', time: 75, speed: 6, surface: true, from: 12.4,
      path: [[60, 62], [36, 104], [-20, 106], [-66, 96], [-66, 40], [-66, -60], [-66, -100], [-66, 20], [-58, 84], [0, 66]],
      spawn: { x: 76, z: 72, yaw: 1.4, y: 6 }, medals: [820, 650, 450],
    },
    { id: 'spare-parts', type: 'delivery', name: 'Spare Parts', craft: 'heron', pickup: [20, 84], drops: [[118, 28], [-5, 128, 26], [172, -50, 60]], medals: [180, 245, 340] },
    { id: 'service-strip', type: 'landing', name: 'Service Strip', craft: 'tern', width: 170, medals: [800, 600, 350] },
  ],
};
