import { Euler, Group, Quaternion, Vector3 } from 'three/webgpu';
import { Noise2D, smooth, mix } from '../noise2d.js';
import { Terrain } from '../terrain.js';
import { CollisionWorld } from '../../physics/colliders.js';
import { Builder } from '../builder.js';
import { Forest, Grass, boulders } from '../vegetation.js';
import { createWater } from '../water.js';
import { cabin, padMask, pathDistance, rectDistance, runway, scatterRocks, scatterTrees } from './common.js';

const LEVEL = 6;
const STRIP = { x: -300, z: 90, yaw: 0.12, w: 13, l: 270 };
const MEADOW = { x: -165, z: 190, yaw: 0.12, w: 170, l: 210 };
const STREAM = [[-60, -640], [-100, -470], [-20, -360], [10, -250], [90, -170]];

// Ridden-in trail through the woods, also the line of the timber race.
const TRAIL = [[-200, 118], [-196, 108], [-144, 20], [-60, -60], [-34, -150], [-14, -240]];
const WEST = [[-222, -190], [-250, -108], [-250, 20], [-225, 120]];

export async function build({ renderer, q }) {
  const n = new Noise2D(21);
  const lake = (x, z) => {
    const w = n.fbm(x / 170, z / 170, 4) * 95;
    const a = Math.hypot((x - 210) / 1.0, (z + 40) / 1.45) - 205 + w;
    const b = Math.hypot((x - 60) / 1.3, (z + 190) / 0.9) - 90 + w * 0.7;
    return Math.min(a, b);
  };
  const isle = (x, z) => Math.hypot(x - 235, z - 25);
  const height = (x, z) => {
    const r = Math.hypot(x, z);
    let h = 15 + n.fbm(x / 260, z / 260, 5) * 17 + n.fbm(x / 40, z / 40, 3) * 1.4;
    const rim = smooth(420, 760, r + n.fbm(x / 300, z / 300, 3) * 130);
    h += rim * (70 + n.ridged(x / 420 + 3, z / 420, 6) * 210);
    const s = pathDistance(STREAM, x, z);
    h = mix(h, mix(h, LEVEL - 1.1 + (1 - s.t) * 26, 1), 1 - smooth(5, 42, s.d + n.fbm(x / 30, z / 30, 2) * 7));
    const d = lake(x, z);
    h = mix(h, LEVEL + 1.2, (1 - smooth(4, 60, d)) * 0.92);
    h = d < 6 ? mix(h, LEVEL - 13, smooth(6, -75, d)) : h;
    const i = isle(x, z);
    h = Math.max(h, LEVEL + 9 - i * 0.24 + n.fbm(x / 22, z / 22, 4) * 5 * smooth(70, 20, i));
    const flat = 14;
    h = mix(h, flat, padMask(x, z, { ...STRIP, w: 44, l: 330 }, 55));
    h = mix(h, flat + n.fbm(x / 60, z / 60, 2) * 0.8, padMask(x, z, MEADOW, 45));
    return h;
  };
  const splat = (x, z, h, slope) => {
    const v = n.fbm(x / 37, z / 37, 4);
    const rock = smooth(0.62, 0.95, slope + v * 0.25) + smooth(120, 190, h + v * 40) * 0.6;
    const shore = smooth(LEVEL + 1.9, LEVEL + 0.5, h + v);
    const dirt = smooth(0.12, 0.42, v) * 0.55 * smooth(-20, 25, rectDistance(x, z, MEADOW)) + smooth(0.35, 0.6, slope) * 0.5;
    const strip = padMask(x, z, { ...STRIP, w: 18, l: 284 }, 5) * 0.8;
    const trail = 0.85 * smooth(2.4, 1.1, Math.min(pathDistance(TRAIL, x, z).d, pathDistance(WEST, x, z).d) + v * 1.5);
    return [Math.max(0, 1 - rock - shore - dirt - trail), dirt + strip + trail, rock, shore];
  };
  const terrain = new Terrain({ size: 1536, n: 769, height, splat, look: { grass: 0xb9c08c, dirt: 0xc8b8a0, rock: 0xb8b8b4, sand: 0xbcb7a8 } });
  const f = terrain.field;
  const collision = new CollisionWorld(f);
  const b = new Builder(collision);
  const lights = [];

  runway(b, f, STRIP);
  // Hangar and tower beside the strip.
  const hy = f.height(-262, 40);
  for (const s of [-1, 1]) b.block('corrugated', -262 + s * 9, hy, 40, 0.3, 6, 22, { color: 0x7d8c94 });
  b.block('corrugated', -262, hy, 29, 18, 6, 0.3, { color: 0x7d8c94 });
  for (let k = 0; k < 7; k++) {
    const a = (k / 6) * Math.PI;
    b.box('corrugated', -262 + Math.cos(a) * 8.4, hy + 6 + Math.sin(a) * 3, 40, 4.6, 0.2, 22.6, { rot: rz(a + Math.PI / 2), color: 0x9aa4a6 });
  }
  for (const s of [-1, 1]) for (const zz of [33, 47]) b.block('wood', -262 + s * 5.5, hy, zz, 2, 1, 3, {});
  b.block('wood', -258, hy, 74, 3.4, 7, 3.4, { color: 0xe0d8c8 });
  b.block('office', -258, hy + 7, 74, 5, 2.8, 5, { bay: 1.25, floor: 2.8 });
  b.block('corrugated', -258, hy + 9.8, 74, 6, 0.25, 6, { color: 0xa04a2a });
  b.pipe('paint', new Vector3(-256, hy + 10, 75), new Vector3(-256, hy + 15, 75), 0.05, { color: 0xc2562c });

  // Lakeside village, boathouse and jetty.
  for (const [x, z, y] of [[18, 118, 0.6], [2, 143, 0.9], [38, 158, 0.2], [-20, 98, 1.4], [30, 190, 2.4], [-14, 172, 1.1]]) cabin(b, f, x, z, y, { lights, wall: [0xffffff, 0xd8b8a0, 0xc8d0d4][Math.abs(x) % 3] });
  let jx = 30;
  while (lake(jx, 92) > 4) jx += 1;
  for (let i = 0; i < 15; i++) {
    b.box('wood', jx + i * 3, LEVEL + 0.9, 92, 2.94, 0.16, 2.6);
    if (i % 2) for (const s of [-1.1, 1.1]) b.cyl('wood', jx + i * 3, LEVEL - 9, 92 + s, 0.14, 10.9, { color: 0x9a8a7a });
  }
  b.block('wood', jx + 36, LEVEL + 0.98, 88.5, 8, 0.14, 5);

  // Old timber viaduct across the stream valley: good for threading.
  const vz = -430;
  const yTop = LEVEL + 38;
  for (let x = -186; x <= 34; x += 20) {
    const g = f.height(x, vz);
    if (g > yTop - 1) continue;
    for (const s of [-1, 1]) {
      b.beam('wood', new Vector3(x, g - 1, vz + s * ((yTop - g) * 0.12 + 2)), new Vector3(x, yTop - 0.4, vz + s * 1.7), 0.5, { color: 0xb09a86 });
      b.beam('wood', new Vector3(x + 1.2, g - 1, vz + s * ((yTop - g) * 0.05 + 0.6)), new Vector3(x + 1.2, yTop - 0.4, vz + s * 0.6), 0.4, { color: 0xb09a86 });
    }
    for (let y = yTop - 9; y > g + 2; y -= 9) {
      const w = (yTop - y) * 0.24 + 4.6;
      b.box('wood', x, y, vz, 0.35, 0.4, w, { color: 0x9c8876 });
      if (x < 30) b.box('wood', x + 10, y, vz + w / 2 - 0.4, 20, 0.3, 0.3, { color: 0x9c8876 });
    }
  }
  b.box('wood', -76, yTop, vz, 240, 0.7, 4.4, { color: 0xb8a490 });
  for (const s of [-1, 1]) {
    b.box('metal', -76, yTop + 0.42, vz + s * 0.75, 240, 0.14, 0.08, { color: 0x8a5a40 });
    b.box('wood', -76, yTop + 1.4, vz + s * 2.1, 240, 0.1, 0.1);
    for (let x = -196; x <= 44; x += 4) b.box('wood', x, yTop + 0.85, vz + s * 2.1, 0.1, 1.1, 0.1, { collide: false });
  }

  // Red radio mast on the island.
  const my = f.height(235, 25);
  for (let k = 0; k < 14; k++) {
    const w0 = 1.7 - k * 0.1;
    const w1 = w0 - 0.1;
    const y0 = my + k * 4;
    const col = k % 2 ? 0xe8e2d0 : 0xb0341c;
    for (let c = 0; c < 4; c++) {
      const p = (i, w, y) => new Vector3(235 + [w, w, -w, -w][i % 4], y, 25 + [w, -w, -w, w][i % 4]);
      b.beam('paint', p(c, w0, y0), p(c, w1, y0 + 4), 0.13, { color: col });
      b.beam('paint', p(c, w0, y0), p(c + 1, w1, y0 + 4), 0.07, { color: col, collide: false });
    }
  }
  b.block('glow', 235, my + 56, 25, 0.4, 0.5, 0.4, { color: 0xff2010, intensity: 2, collide: false });

  const clear = (x, z) => Math.min(
    rectDistance(x, z, { ...STRIP, w: 54, l: 390 }), rectDistance(x, z, MEADOW),
    Math.hypot(x - 5, z - 140) - 62, pathDistance(STREAM, x, z).d - 13, pathDistance(TRAIL, x, z).d - 3, pathDistance(WEST, x, z).d - 3, rectDistance(x, z, { x: -76, z: vz, w: 260, l: 12 }),
  );
  const trees = scatterTrees(f, {
    spacing: 8.2, limit: 13000, collision, reach: 730,
    rule: (x, z, y, slope) => {
      if (y < LEVEL + 1 || slope > 0.95 || y > 185) return 0;
      const c = clear(x, z);
      if (c < 2) return 0;
      const i = isle(x, z);
      if (i < 6) return 0;
      const d = n.fbm(x / 95, z / 95, 4);
      const density = smooth(-0.32, 0.12, d) * smooth(2, 26, c) * (0.88 - smooth(110, 185, y) * 0.75) + 0.03;
      const low = smooth(34, 14, y) * smooth(0.0, 0.25, n.fbm(x / 70 + 9, z / 70, 3));
      if (low > 0.45) return { density: density * 0.8, kind: 'broadleaf', h: 11, hue: 0.19, spread: 0.13, sat: 0.42 };
      return { density, h: 17 - smooth(90, 180, y) * 8, hue: 0.27 };
    },
  });
  const forest = new Forest(renderer, trees, { near: q.trees });
  const grass = q.grass ? new Grass(terrain, { count: q.grass }) : null;
  const rocks = boulders(scatterRocks(f, { count: 420, rule: (x, z, y) => {
    if (clear(x, z) < 6 && pathDistance(STREAM, x, z).d > 13) return 0;
    if (y < LEVEL - 1.5) return 0;
    return (y < LEVEL + 1.6 ? 0.9 : 0) + (pathDistance(STREAM, x, z).d < 16 ? 1 : 0) + 0.06;
  } }), collision, 0x8f908c);

  const group = new Group();
  group.add(terrain.group, b.build(), forest.group, rocks, createWater(terrain, LEVEL, { chop: 0.3 }));
  if (grass) group.add(grass.mesh);

  return {
    terrain, collision, group, lights, waterLevel: LEVEL,
    update(cam) {
      terrain.update(cam, q.detail);
      forest.update(cam);
    },
    dispose() {
      forest.dispose();
      grass?.dispose();
      terrain.dispose();
    },
  };
}

const rz = (a) => new Quaternion().setFromEuler(new Euler(0, 0, a));

export default {
  id: 'pinewater',
  name: 'Pinewater',
  place: 'Mountain lake, early light',
  blurb: 'A grass-field airstrip, a cold lake and a timber viaduct in the pines.',
  swatch: ['#e9b98a', '#5f7f86', '#2c4236'],
  build,
  bounds: 690,
  ceiling: 420,
  wind: { speed: 2.2, heading: 0.9, gust: 0.5 },
  sky: {
    sun: [17, 118], zenith: 0x2f62a0, horizon: 0xc9cfd0, ground: 0x5a6250, glow: 0xffa860, glowGain: 1.1,
    sunColor: 0xffd2a0, sunIntensity: 4.6, clouds: 0.46, cloudLit: 0xfff0dc, cloudDark: 0x8c98aa, fog: 0.0007, fogFalloff: 0.018, fogBase: 6, ambient: 1.7, exposure: 1.75,
  },
  runway: STRIP,
  spawn: { x: -232, z: 165, yaw: -1.3 },
  pilot: { x: -240, z: 172 },
  showcase: { x: 67, z: 88.5, yaw: 0.6 },
  missions: [
    {
      id: 'meadow-lap', type: 'race', name: 'Meadow Lap', craft: 'swift', laps: 3,
      gates: [[-205, 150, 2], [-170, 125, 2.4], [-118, 118, 2], [-98, 165, 3.5], [-120, 215, 2], [-160, 222, 6, 'ring'], [-150, 262, 2], [-205, 255, 2.4], [-226, 205, 2]],
      medals: [48, 62, 85],
    },
    {
      id: 'timber-run', type: 'race', name: 'Timber Run', craft: 'swift', laps: 1,
      gates: [[-196, 112, 3], [-144, 20, 5], [-60, -60, 5], [-34, -150, 5], [-6, -300, 6], [-40, -390, 7, 'ring'], [-62, -432, 9, 'ring'], [-96, -472, 6], [-150, -404, 46, 'ring'], [-188, -260, 24, 'ring'], [-250, -108, 8, 'ring'], [-249, 20, 6], [-225, 120, 2.5]],
      medals: [62, 80, 110],
    },
    { id: 'pine-freestyle', type: 'freestyle', name: 'Open Session', craft: 'swift', time: 120, medals: [16000, 9000, 4000] },
    {
      id: 'morning-boat', type: 'film', name: 'Morning Crossing', craft: 'heron', subject: 'boat', time: 75, speed: 5.5,
      path: [[78, 96], [120, 70], [150, 0], [180, -70], [250, -110], [310, -60], [320, 30], [270, 95], [190, 110], [110, 105]],
      spawn: { x: 34, z: 104, yaw: -1.5, y: 9 }, medals: [820, 650, 450],
    },
    { id: 'strip-circuit', type: 'landing', name: 'First Circuit', craft: 'albatross', medals: [850, 650, 400] },
  ],
};
