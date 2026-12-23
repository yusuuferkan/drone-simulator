import { Noise2D, smooth, mix } from '../noise2d.js';
import { Terrain } from '../terrain.js';
import { CollisionWorld } from '../../physics/colliders.js';
import { Builder } from '../builder.js';
import { Forest, boulders } from '../vegetation.js';
import { createWater } from '../water.js';
import { mulberry32 } from '../../physics/noise.js';
import { cabin, padMask, pathDistance, rectDistance, runway, scatterRocks, scatterTrees } from './common.js';
import { Local, assemble, lattice, rockArch, truss, car } from './kit.js';

const WATER = 7;
const TOP = 118;
const RIVER = [[-800, 260], [-560, 200], [-420, -10], [-250, -120], [-70, -30], [60, 150], [240, 175], [365, 15], [330, -180], [480, -330], [800, -390]];
const SLOT = [[-70, -30], [-40, -110], [-90, -190], [-30, -270], [-80, -360], [-40, -470]];
const STRIP = { x: -400, z: -420, yaw: 2.33, w: 14, l: 300 };
// Lake bed: wide enough for a whole landing pattern.
const PAN = { x: -372, z: -391, yaw: 2.33, w: 360, l: 620 };
const CAMP = { x: 130, z: -70, yaw: 0.2, w: 130, l: 100 };

async function build({ renderer, q }) {
  const n = new Noise2D(77);
  const height = (x, z) => {
    const wob = n.fbm(x / 130, z / 130, 4) * 26 + n.fbm(x / 28, z / 28, 3) * 6;
    const flats = Math.max(padMask(x, z, PAN, 80), padMask(x, z, CAMP, 35));
    let top = TOP + n.fbm(x / 90, z / 90, 4) * 6;
    // Two generations of tables standing on the plateau.
    const m1 = n.fbm(x / 330 + 4, z / 330 - 2, 4);
    const m2 = n.fbm(x / 170 - 9, z / 170, 4);
    top += smooth(0.13, 0.19, m1) * 46 + smooth(0.24, 0.29, m1) * 30 + smooth(0.27, 0.32, m2) * 34;
    const rim = Math.max(Math.abs(x), Math.abs(z));
    top += smooth(600, 730, rim + n.fbm(x / 120, z / 120, 3) * 120) * 70;
    top = mix(top, TOP, flats);
    const d = pathDistance(RIVER, x, z).d + wob;
    const step = (a, b) => smooth(a, b, d);
    const floor = WATER + 3.5 + n.fbm(x / 40, z / 40, 3) * 3;
    let h = mix(floor, top, step(26, 41) * 0.42 + step(41, 66) * 0.07 + step(66, 78) * 0.28 + step(78, 108) * 0.05 + step(108, 120) * 0.18);
    h -= (1 - smooth(4, 15, d - wob * 0.6)) * 6;
    const s = pathDistance(SLOT, x, z);
    const sd = s.d + wob * 0.28;
    const slot = mix(mix(floor + 2, TOP - 8, s.t ** 1.4), Math.max(h, top), smooth(7, 17, sd) * 0.62 + smooth(17, 24, sd) * 0.08 + smooth(24, 32, sd) * 0.3);
    h = Math.min(h, slot);
    return h;
  };
  const splat = (x, z, h, slope) => {
    const v = n.fbm(x / 31, z / 31, 4);
    const rock = smooth(0.5, 0.85, slope + v * 0.2);
    const wet = smooth(WATER + 3.5, WATER + 1.2, h + v * 2);
    const scrub = smooth(0.05, 0.3, n.fbm(x / 60, z / 60, 4)) * 0.6 * (1 - smooth(0.2, 0.5, slope)) + wet * 0.5;
    const pan = padMask(x, z, { ...PAN, w: 250, l: 500 }, 90) * smooth(-0.25, 0.1, v + padMask(x, z, { ...STRIP, w: 60, l: 360 }, 40));
    return [scrub * (1 - pan), 0.5 * (1 - rock) + 0.1, rock, (0.45 + wet + pan) * (1 - rock)];
  };
  const terrain = new Terrain({ size: 1536, n: 769, height, splat, look: { grass: 0xc4b478, dirt: 0xe0a074, rock: 0xdc9a70, sand: 0xe0b48c, strata: 1 } });
  const f = terrain.field;
  const collision = new CollisionWorld(f);
  const b = new Builder(collision);
  const r = mulberry32(5);

  runway(b, f, STRIP, { surface: 'gravel' });

  // Steel deck-arch road bridge over the river canyon.
  const bx = 160;
  const deck = TOP + 3;
  for (let z = 40; z < 300; z += 10) b.box('concrete', bx, deck, z + 5, 9, 1, 10.05, { color: 0xc8b8a4 });
  for (const s of [-1, 1]) {
    b.box('metal', bx + s * 4.3, deck + 1.4, 170, 0.12, 0.12, 260, { color: 0x8c4a34 });
    for (let z = 40; z <= 300; z += 5) b.box('metal', bx + s * 4.3, deck + 0.95, z, 0.12, 1, 0.12, { color: 0x8c4a34, collide: false });
    let a = null;
    for (let i = 0; i <= 14; i++) {
      const t = i / 14;
      const z = 82 + t * 176;
      const y = deck - 58 + Math.sin(t * Math.PI) * 54;
      const p = new Local(b, bx + s * 3.6, 0, 0).p(0, y, z);
      if (a) b.beam('metal', a, p, 1.1, { color: 0x8c4a34 });
      if (y < deck - 3) b.beam('metal', p, p.clone().setY(deck - 0.5), 0.4, { color: 0x8c4a34 });
      if (s > 0 && i % 2 === 0) b.box('metal', bx, y, z, 7.2, 0.5, 0.5, { color: 0x8c4a34 });
      a = p;
    }
  }

  // Natural arches: three over the river, one on the plateau.
  const arch = (x, z, yaw, o) => rockArch(b, x, f.height(x, z) - 4, z, yaw, o);
  arch(-325, -72, -1.0, { R: 24, r: 6, rise: 1.25, seed: 3 });
  arch(300, 98, -0.66, { R: 21, r: 5, rise: 1.4, seed: 8 });
  arch(405, -255, -0.78, { R: 25, r: 7, rise: 1.1, seed: 5 });
  arch(20, -175, 0.4, { R: 17, r: 5, rise: 1.2, seed: 12 });

  // Abandoned mine camp on the plateau.
  const lights = [];
  const C = new Local(b, CAMP.x, TOP, CAMP.z, CAMP.yaw);
  for (const [u, v, y] of [[-42, -26, 0.2], [-44, -8, 0.1], [-40, 14, -0.1], [-16, -34, 1.6]]) {
    const p = C.p(u, 0, v);
    cabin(b, f, p.x, p.z, CAMP.yaw + y, { wall: 0xc8a888, roof: 0x8a5038 });
  }
  const H = C.at(22, 0, -14, 0.3);
  lattice(H, 0, 0, 0, 5, 26, { color: 0x7a4a36, mat: 'metal', t: 0.34, step: 5.2 });
  H.beam('metal', [0, 24, 2], [0, 0, 17], 0.5, { color: 0x7a4a36 });
  for (const s of [-1.4, 1.4]) H.cyl('metal', s, 26, 0, 0.12, 2.4, { color: 0x4a3028 });
  H.pipe('metal', [-0.4, 28.4, 0], [0.4, 28.4, 0], 2.2, { color: 0x5a382c, seg: 24 });
  H.block('corrugated', 0, 0, 22, 12, 6, 9, { color: 0x9a6448 });
  // Water tower.
  const W = C.at(44, 0, 22);
  for (const [u, v] of [[2, 2], [2, -2], [-2, -2], [-2, 2]]) W.beam('wood', [u * 1.4, 0, v * 1.4], [u, 11, v], 0.36, { color: 0x9a7a5c });
  W.cyl('wood', 0, 11, 0, 3.6, 5.6, { color: 0xb08a68 });
  W.cyl('corrugated', 0, 16.6, 0, 3.9, 2.2, { top: 0.2, color: 0x8a5038 });
  // Broken conveyor from the pit head to the rim.
  truss(C, [16, 5, 30], [-24, 9, 44], 2.6, 2.6, { color: 0x7a4a36 });
  for (let i = 0; i < 5; i++) car(C, -8 + i * 6.5, 0, 34 + r() * 4, r() * 3, r);
  for (let i = 0; i < 26; i++) C.cyl('metal', -4 + r() * 30, 0, -40 + r() * 8, 0.3, 0.9, { color: [0xa85a34, 0x6a7a74, 0x8c4a34][i % 3] });

  const pads = (x, z) => Math.min(rectDistance(x, z, { ...STRIP, w: 50, l: 400 }), rectDistance(x, z, CAMP), Math.abs(x - bx) < 14 ? 0 : 99);
  const trees = scatterTrees(f, {
    spacing: 8, limit: 7000, collision, reach: 720,
    rule: (x, z, y, slope) => {
      if (slope > 0.5 || y < WATER + 1.4 || pads(x, z) < 8) return 0;
      if (y < WATER + 14) return { density: 0.42 * smooth(-0.1, 0.25, n.fbm(x / 50, z / 50, 3)), kind: 'broadleaf', h: 8.5, hue: 0.13, sat: 0.4, spread: 0.06, light: 0.55 };
      return { density: 0.05 + 0.3 * smooth(-0.05, 0.3, n.fbm(x / 60, z / 60, 4)), kind: 'shrub', h: 1.7, hue: 0.09, sat: 0.42, spread: 0.05, light: 0.56 };
    },
  });
  const forest = new Forest(renderer, trees, { near: q.trees });
  const rocks = boulders(scatterRocks(f, { count: 620, seed: 14, rule: (x, z, y) => (pads(x, z) < 6 ? 0 : y < WATER + 12 ? 0.8 : 0.14) }), collision, 0xd09672);
  return assemble({
    terrain, collision, b, lights, q, forest, waterLevel: WATER, extra: [rocks],
    water: createWater(terrain, WATER, { chop: 0.22, deep: 0x1c4a44, shallow: 0x6d8a68, flow: [0.5, 0] }),
  });
}

export default {
  id: 'ochre',
  name: 'Ochre Rift',
  place: 'Desert canyon, late afternoon',
  blurb: 'A river gorge cut through banded rock, with arches, a narrow side slot and an old mine on the rim.',
  swatch: ['#8fb0cf', '#d98a5a', '#7c3f2a'],
  build,
  bounds: 700,
  ceiling: 480,
  wind: { speed: 3.4, heading: 2.2, gust: 0.9 },
  sky: {
    sun: [31, 232], zenith: 0x2c68b4, horizon: 0xd6cdbd, ground: 0x9a6a4a, glow: 0xffc488, glowGain: 0.8,
    sunColor: 0xffdfb8, sunIntensity: 5.4, clouds: 0.26, cloudLit: 0xfff4e4, cloudDark: 0xa8a8b0, fog: 0.00042, fogFalloff: 0.009, fogBase: 10, ambient: 1.35, exposure: 1.45,
  },
  runway: STRIP,
  spawn: { x: 104, z: -14, yaw: 3.0 },
  pilot: { x: 110, z: -20 },
  showcase: { x: 160, z: 62, yaw: 2.6 },
  missions: [
    {
      id: 'rift-run', type: 'race', name: 'Rift Run', craft: 'swift', laps: 1,
      spawn: { x: -470, z: 72, yaw: -0.55, y: 6 },
      gates: [[-440, 24, 6], [-385, -36, 7], [-325, -72, 12, 'ring'], [-250, -118, 7], [-160, -78, 5], [-70, -28, 8, 'ring'], [-8, 58, 6], [60, 146, 9], [160, 164, 16, 'ring'], [240, 170, 8], [300, 98, 12, 'ring'], [362, 14, 6], [348, -90, 8], [334, -176, 6], [405, -255, 12, 'ring'], [478, -326, 9]],
      medals: [52, 66, 95],
    },
    {
      id: 'slot-dive', type: 'race', name: 'Slot Dive', craft: 'swift', laps: 1,
      spawn: { x: -36, z: -505, yaw: 3.1, y: 5 },
      gates: [[-42, -462, 5], [-62, -412, 5], [-80, -360, 5], [-54, -314, 5, 'ring'], [-32, -272, 5], [-60, -232, 6], [-88, -190, 5, 'ring'], [-64, -150, 6], [-42, -112, 7], [-58, -62, 7, 'ring'], [-30, 30, 8], [60, 146, 9, 'ring']],
      medals: [36, 48, 70],
    },
    { id: 'bridge-session', type: 'freestyle', name: 'Bridge Session', craft: 'swift', time: 120, spawn: { x: 146, z: 32, yaw: 3.1 }, medals: [16000, 9000, 4000] },
    {
      id: 'dust-trail', type: 'film', name: 'Dust Trail', craft: 'heron', subject: 'truck', time: 75, speed: 7,
      path: [[58, -96], [92, -136], [150, -148], [206, -128], [222, -84], [196, -34], [142, -16], [92, -18], [60, -52]],
      spawn: { x: 70, z: -78, yaw: 0.9, y: 7 }, medals: [820, 650, 450],
    },
    {
      id: 'rim-supplies', type: 'delivery', name: 'Rim Supplies', craft: 'heron', pickup: [112, -30], drops: [[182, -62], [20, 214], [-120, 60]], medals: [170, 230, 320],
    },
    { id: 'dry-lake', type: 'landing', name: 'Dry Lake', craft: 'albatross', side: -1, width: 130, medals: [850, 650, 400] },
    { id: 'canyon-survey', type: 'patrol', name: 'Gorge Survey', craft: 'tern', points: [[-430, -10], [-250, -120], [-70, -30], [60, 150], [362, 14], [334, -176], [130, -70]], radius: 40, roof: 130, medals: [105, 145, 220] },
  ],
};
