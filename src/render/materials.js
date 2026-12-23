import { AdditiveBlending, MeshBasicNodeMaterial, MeshStandardNodeMaterial, MeshPhysicalNodeMaterial, Color, DoubleSide } from 'three/webgpu';
import {
  Fn, abs, attribute, cameraPosition, clamp, dot, float, floor, fract, max, mix, normalMap, positionWorld, sin, smoothstep,
  step, texture, time, uniform, uv, vec2, vec3, vertexColor, normalWorldGeometry, cameraViewMatrix, normalize,
} from 'three/tsl';
import { rgb } from './rgb.js';
import { noiseTexture, surfaces } from './textures.js';

/** Scene-wide shader inputs shared by all materials. */
export const shared = {
  night: uniform(0),
  wet: uniform(0),
};

/** RG normal, B roughness, A height -> tangent-space normal colour. */
export const unpackNormal = (t, strength = 1) => {
  const xy = t.xy.mul(2).sub(1).mul(strength);
  const z = max(0.05, float(1).sub(dot(xy, xy))).sqrt();
  return vec3(xy, z).mul(0.5).add(0.5);
};

const cache = new Map();

/** Tiled surface; geometry UVs are in metres and vertex colour is paint. */
function tiled(name, { metres, metalness = 0, strength = 1, roughMul = 1, tint = 0xffffff }) {
  const s = surfaces[name]();
  const m = new MeshStandardNodeMaterial();
  const st = uv().div(metres);
  const nrh = texture(s.nrh, st);
  const noise = texture(noiseTexture(), positionWorld.xz.add(positionWorld.yy.mul(0.7)).div(37));
  const grime = noise.r.mul(0.5).add(0.72);
  // Rain sheen on upward faces: puddles collect in the noise minima.
  const up = smoothstep(0.7, 0.95, normalWorldGeometry.y).mul(shared.wet);
  const puddle = smoothstep(0.42, 0.3, noise.a.add(nrh.a.sub(0.5).mul(0.25))).mul(up);
  const damp = smoothstep(0.62, 0.34, noise.a).mul(up);
  m.colorNode = texture(s.map, st).rgb.mul(vertexColor().rgb).mul(new Color(tint)).mul(grime).mul(damp.mul(-0.4).add(1)).mul(puddle.mul(-0.45).add(1));
  m.normalNode = normalMap(unpackNormal(nrh, puddle.mul(-0.9).add(1).mul(strength)));
  m.roughnessNode = mix(nrh.b.mul(roughMul), float(0.12), puddle).sub(damp.mul(0.12));
  m.metalnessNode = float(metalness);
  return m;
}

/** Window-grid curtain wall. UV: x in bays, y in floors. */
function facade({ glass, frame, lit, bayRatio = 0.12, sill = 0.24 }) {
  const m = new MeshPhysicalNodeMaterial();
  const g = uv();
  const cell = floor(g);
  const f = fract(g);
  const h = (k) => fract(sin(dot(cell.add(k), vec2(12.9898, 78.233))).mul(43758.5453));
  const e = float(0.012);
  const inX = smoothstep(float(bayRatio), float(bayRatio).add(e), f.x).mul(smoothstep(float(1 - bayRatio), float(1 - bayRatio).sub(e), f.x));
  const inY = smoothstep(float(sill), float(sill).add(e), f.y).mul(smoothstep(float(0.93), float(0.93).sub(e), f.y));
  // vertexColor alpha-like flag: ground skirt and parapet get no windows.
  const win = inX.mul(inY).mul(step(0.5, attribute('flag', 'float')));
  const s = surfaces.concrete();
  const wall = texture(s.map, g.mul(0.8)).rgb;
  const noise = texture(noiseTexture(), positionWorld.xz.add(positionWorld.y).div(53));
  const blind = step(0.72, h(3.1)).mul(step(f.y, 0.93).mul(step(h(9.7).mul(0.6).add(0.3), f.y)));
  const glassCol = mix(rgb(glass), vec3(0.62, 0.6, 0.55), blind.mul(0.75)).mul(h(1.7).mul(0.35).add(0.8));
  m.colorNode = mix(wall.mul(new Color(frame)).mul(vertexColor().rgb).mul(noise.r.mul(0.4).add(0.78)), glassCol, win);
  m.roughnessNode = mix(float(0.82), mix(float(0.07), float(0.6), blind), win);
  m.metalnessNode = win.mul(float(1).sub(blind)).mul(0.75);
  const on = step(h(5.3), float(lit)).mul(win).mul(shared.night);
  const warm = mix(vec3(1.0, 0.62, 0.3), vec3(0.75, 0.86, 1.0), step(0.78, h(7.9)));
  const falloff = f.y.mul(0.6).add(0.4);
  m.emissiveNode = warm.mul(on).mul(h(2.3).mul(1.6).add(0.5)).mul(falloff).mul(1.4);
  return m;
}

const defs = {
  concrete: () => tiled('concrete', { metres: 5 }),
  brick: () => tiled('brick', { metres: 1.7 }),
  corrugated: () => tiled('corrugated', { metres: 3.2, metalness: 0.25 }),
  metal: () => tiled('metal', { metres: 3, metalness: 0.55 }),
  asphalt: () => tiled('asphalt', { metres: 5 }),
  gravel: () => tiled('gravel', { metres: 3.2 }),
  wood: () => tiled('wood', { metres: 2 }),
  rock: () => tiled('rock', { metres: 7, strength: 1.2 }),
  glassTower: () => facade({ glass: 0x2b3f4f, frame: 0xa9adb0, lit: 0.42, bayRatio: 0.045, sill: 0.1 }),
  office: () => facade({ glass: 0x26323a, frame: 0xd8cdbb, lit: 0.36, bayRatio: 0.16, sill: 0.3 }),
  flats: () => facade({ glass: 0x20282c, frame: 0xc08a68, lit: 0.45, bayRatio: 0.27, sill: 0.34 }),
  paint: () => {
    const m = new MeshStandardNodeMaterial({ roughness: 0.55, metalness: 0.05 });
    const n = texture(noiseTexture(), positionWorld.xz.add(positionWorld.y).div(9));
    m.colorNode = vertexColor().rgb.mul(n.r.mul(0.3).add(0.85));
    m.roughnessNode = n.b.mul(0.3).add(0.4);
    return m;
  },
  /** Vertex colour is radiance: lamps, signs, beacons, gate LEDs. */
  glow: () => {
    const m = new MeshStandardNodeMaterial({ roughness: 0.4 });
    m.colorNode = vertexColor().rgb.mul(0.2);
    m.emissiveNode = vertexColor().rgb.mul(mix(float(1.2), float(5), shared.night));
    return m;
  },
  /** Additive lamp-light decal; vertex colour is radiance. */
  pool: () => {
    const m = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false });
    const d = clamp(float(1).sub(uv().sub(0.5).length().mul(2)), 0, 1);
    m.colorNode = vertexColor().rgb.mul(d.mul(d)).mul(shared.night);
    m.polygonOffset = true;
    m.polygonOffsetFactor = -2;
    return m;
  },
};

export function material(name) {
  if (!cache.has(name)) {
    const m = defs[name]();
    m.name = name;
    cache.set(name, m);
  }
  return cache.get(name);
}

export function dropMaterials() {
  for (const m of cache.values()) m.dispose();
  cache.clear();
}

export const plain = (color, o = {}) => new MeshStandardNodeMaterial({ color, roughness: 0.5, metalness: 0, ...o });
