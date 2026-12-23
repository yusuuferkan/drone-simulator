import {
  BufferAttribute, BufferGeometry, CanvasTexture, Color, DoubleSide, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedMesh,
  LinearFilter, LinearMipmapLinearFilter, Matrix4, Mesh, MeshBasicNodeMaterial, MeshStandardNodeMaterial, OrthographicCamera, PlaneGeometry,
  Quaternion, RenderTarget, Scene, SRGBColorSpace, Vector3, InstancedBufferGeometry, IcosahedronGeometry,
} from 'three/webgpu';
import {
  Fn, attribute, cameraPosition, cameraViewMatrix, float, floor, fract, instanceIndex, length, mix, normalLocal, normalize, positionGeometry, positionLocal, positionWorld, sin,
  smoothstep, step, texture, time, uniform, uv, vec2, vec3, vec4, vertexColor, instancedBufferAttribute, cos, mod, normalWorldGeometry, transformNormalToView,
} from 'three/tsl';
import { mulberry32 } from '../physics/noise.js';
import { surfaces, noiseTexture } from '../render/textures.js';
import { Noise2D } from './noise2d.js';
import { MatteMaterial } from '../render/matte.js';
import { rgb } from '../render/rgb.js';

/** Paint a leafy twig once; every tree is assembled from these cards. */
function twigTexture(kind, seed) {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const r = mulberry32(seed);
  g.lineCap = 'round';
  if (kind === 'conifer') {
    // Branch grows from the left edge to the right, needles on side twigs.
    const twig = (x0, y0, x1, y1, w, len) => {
      g.strokeStyle = '#4b3826';
      g.lineWidth = w;
      g.beginPath();
      g.moveTo(x0, y0);
      g.lineTo(x1, y1);
      g.stroke();
      const L = Math.hypot(x1 - x0, y1 - y0);
      const a = Math.atan2(y1 - y0, x1 - x0);
      for (let s = 0; s < L; s += 4.6) {
        const t = s / L;
        for (const side of [-1, 1]) {
          const b = a + side * (0.75 + r() * 0.45);
          const l = len * (1 - t * 0.45) * (0.7 + r() * 0.5);
          const v = 70 + r() * 75;
          g.strokeStyle = `rgb(${v * 0.42 | 0},${v * 0.78 | 0},${v * 0.42 | 0})`;
          g.lineWidth = 2.1 + r() * 1.2;
          const x = x0 + (x1 - x0) * t;
          const y = y0 + (y1 - y0) * t;
          g.beginPath();
          g.moveTo(x, y);
          g.lineTo(x + Math.cos(b) * l, y + Math.sin(b) * l);
          g.stroke();
        }
      }
    };
    for (let i = 0; i < 9; i++) {
      const t = 0.05 + i / 10;
      for (const s of [-1, 1]) {
        const l = S * 0.43 * Math.pow(1 - t, 0.75) * (0.8 + r() * 0.3) + 16;
        twig(t * S, S / 2, t * S + l * 0.68, S / 2 + s * l * 0.8, 4, 23);
      }
    }
    twig(0, S / 2, S * 0.97, S / 2, 8, 24);
  } else {
    const leaf = (x, y, a, s, v) => {
      g.save();
      g.translate(x, y);
      g.rotate(a);
      g.fillStyle = `rgb(${v * 0.62 | 0},${v * 0.8 | 0},${v * 0.34 | 0})`;
      g.beginPath();
      g.ellipse(s * 0.6, 0, s * 0.62, s * 0.3, 0, 0, 7);
      g.fill();
      g.strokeStyle = `rgba(30,40,14,.35)`;
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(s * 1.1, 0);
      g.stroke();
      g.restore();
    };
    g.strokeStyle = '#4a3a28';
    for (let i = 0; i < 26; i++) {
      const a = r() * 6.28;
      const l = S * (0.2 + r() * 0.24);
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(S / 2, S / 2);
      g.lineTo(S / 2 + Math.cos(a) * l, S / 2 + Math.sin(a) * l);
      g.stroke();
    }
    for (let i = 0; i < 430; i++) {
      const a = r() * 6.28;
      const q = Math.sqrt(r()) * S * 0.43;
      leaf(S / 2 + Math.cos(a) * q, S / 2 + Math.sin(a) * q, r() * 6.28, 15 + r() * 14, 70 + r() * 95);
    }
  }
  // Bleed colour under transparent texels so mipmaps do not darken the rim.
  const img = g.getImageData(0, 0, S, S);
  const d = img.data;
  const fill = kind === 'conifer' ? [38, 70, 38] : [70, 90, 38];
  for (let i = 0; i < d.length; i += 4)
    if (d[i + 3] < 8) {
      d[i] = fill[0];
      d[i + 1] = fill[1];
      d[i + 2] = fill[2];
      d[i + 3] = 1;
    }
  g.putImageData(img, 0, 0);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.minFilter = LinearMipmapLinearFilter;
  t.anisotropy = 4;
  return t;
}

/** Growable vertex soup with a `leaf` channel separating bark and foliage. */
class Soup {
  constructor() {
    this.p = [];
    this.n = [];
    this.u = [];
    this.l = [];
    this.i = [];
  }
  quad(a, b, c, d, n, uvs, leaf) {
    const k = this.p.length / 3;
    [a, b, c, d].forEach((v, j) => {
      this.p.push(v.x, v.y, v.z);
      const m = n[j] || n[0];
      this.n.push(m.x, m.y, m.z);
      this.u.push(...uvs[j]);
      this.l.push(leaf);
    });
    this.i.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }
  tube(a, b, r0, r1, seg = 6) {
    const d = b.clone().sub(a).normalize();
    const s = Math.abs(d.y) > 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
    const x = s.cross(d).normalize();
    const y = d.clone().cross(x);
    const ring = (c, r, t) => x.clone().multiplyScalar(Math.cos(t) * r).addScaledVector(y, Math.sin(t) * r).add(c);
    for (let k = 0; k < seg; k++) {
      const t0 = (k / seg) * 6.2832;
      const t1 = ((k + 1) / seg) * 6.2832;
      const n0 = ring(new Vector3(), 1, t0);
      const n1 = ring(new Vector3(), 1, t1);
      this.quad(ring(a, r0, t0), ring(a, r0, t1), ring(b, r1, t1), ring(b, r1, t0), [n0, n1, n1, n0],
        [[k / seg, 0], [(k + 1) / seg, 0], [(k + 1) / seg, 2], [k / seg, 2]], 0);
    }
  }
  geometry() {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.p), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.n), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(this.u), 2));
    g.setAttribute('leaf', new BufferAttribute(new Float32Array(this.l), 1));
    g.setIndex(this.i);
    return g;
  }
}

/** Unit trees, 1 m tall. */
function coniferGeometry(seed) {
  const r = mulberry32(seed);
  const s = new Soup();
  s.tube(new Vector3(0, -0.03, 0), new Vector3(0, 0.98, 0), 0.016, 0.002, 6);
  const whorls = 21;
  for (let w = 0; w < whorls; w++) {
    const t = w / (whorls - 1);
    const y = 0.13 + t * 0.8;
    const len = 0.235 * Math.pow(1 - t, 0.82) + 0.028;
    const count = t > 0.8 ? 4 : 5;
    const off = r() * 6.28;
    for (let k = 0; k < count; k++) {
      const a = off + (k / count) * 6.283 + (r() - 0.5) * 0.4;
      const l = len * (0.85 + r() * 0.3);
      const dir = new Vector3(Math.cos(a), 0, Math.sin(a));
      const side = new Vector3(-dir.z, 0, dir.x).multiplyScalar(l * 0.5);
      const droop = -l * (0.42 - t * 0.55);
      const base = new Vector3(0, y, 0);
      const tip = dir.clone().multiplyScalar(l).add(new Vector3(0, y + droop, 0));
      const n0 = dir.clone().multiplyScalar(0.35).add(new Vector3(0, 0.95, 0)).normalize();
      const n1 = dir.clone().multiplyScalar(0.9).add(new Vector3(0, 0.45, 0)).normalize();
      // Two cards per bough, folded like a roof, so no view angle is empty.
      for (const f of [-1, 1]) {
        const e = side.clone().multiplyScalar(f).add(new Vector3(0, -l * (0.2 + r() * 0.16), 0));
        s.quad(base, tip, tip.clone().add(e), base.clone().add(e), [n0, n1, n1, n0], [[0, 0.5], [1, 0.5], [1, f > 0 ? 1 : 0], [0, f > 0 ? 1 : 0]], 1);
      }
    }
  }
  const n = new Vector3(0, 0.8, 0.6);
  for (const a of [0, 1.57]) {
    const h = new Vector3(Math.cos(a), 0, Math.sin(a)).multiplyScalar(0.03);
    const b = new Vector3(0, 0.88, 0);
    const t = new Vector3(0, 1.0, 0);
    s.quad(b.clone().sub(h), t.clone().sub(h), t.clone().add(h), b.clone().add(h), [n, n, n, n], [[0.5, 0.2], [1, 0.2], [1, 0.8], [0.5, 0.8]], 1);
  }
  return s.geometry();
}

function broadleafGeometry(seed) {
  const r = mulberry32(seed);
  const s = new Soup();
  const crown = new Vector3(0, 0.6, 0);
  s.tube(new Vector3(0, -0.03, 0), new Vector3(0.01, 0.42, 0.01), 0.027, 0.017, 7);
  const tips = [];
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * 6.28 + r() * 0.5;
    const e = 0.2 + r() * 0.12;
    const tip = new Vector3(Math.cos(a) * e, 0.56 + r() * 0.24, Math.sin(a) * e);
    s.tube(new Vector3(0.01, 0.32 + r() * 0.1, 0.01), tip, 0.011, 0.003, 5);
    tips.push(tip);
  }
  tips.push(new Vector3(0, 0.82, 0));
  for (let k = 0; k < 58; k++) {
    const u = r() * 2 - 1;
    const a = r() * 6.283;
    const q = Math.sqrt(1 - u * u);
    const lump = 0.78 + 0.28 * Math.sin(a * 3 + seed) * q;
    const d = new Vector3(q * Math.cos(a) * 0.36 * lump, u * 0.29, q * Math.sin(a) * 0.36 * lump).multiplyScalar(0.62 + r() * 0.38);
    const c = d.clone().add(crown);
    const out = d.clone().normalize();
    const e = new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), out.clone().add(new Vector3(r() - 0.5, r() - 0.2, r() - 0.5)).normalize());
    const h = 0.125 + r() * 0.05;
    const x = new Vector3(h, 0, 0).applyQuaternion(e);
    const y = new Vector3(0, h, 0).applyQuaternion(e);
    const n = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) =>
      out.clone().multiplyScalar(0.3).addScaledVector(x, i).addScaledVector(y, j).add(new Vector3(0, 0.12, 0)).normalize());
    s.quad(c.clone().sub(x).sub(y), c.clone().add(x).sub(y), c.clone().add(x).add(y), c.clone().sub(x).add(y), n, [[0, 0], [1, 0], [1, 1], [0, 1]], 1);
  }
  return s.geometry();
}

/** Low, open bush of several clumps. */
function shrubGeometry(seed) {
  const r = mulberry32(seed + 40);
  const s = new Soup();
  for (let k = 0; k < 9; k++) {
    const a = (k / 9) * 6.28 + r();
    const e = 0.18 + r() * 0.42;
    const top = new Vector3(Math.cos(a) * e, 0.4 + r() * 0.42 * (1 - e), Math.sin(a) * e);
    s.tube(new Vector3(top.x * 0.15, -0.05, top.z * 0.15), top, 0.022, 0.006, 5);
    const n = 7;
    for (let i = 0; i < n; i++) {
      const o = new Vector3(r() - 0.5, r() * 0.7 - 0.25, r() - 0.5).normalize();
      const c = top.clone().addScaledVector(o, 0.1 + r() * 0.1);
      const q = new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), o);
      const h = 0.12 + r() * 0.06;
      const x = new Vector3(h, 0, 0).applyQuaternion(q);
      const y = new Vector3(0, h, 0).applyQuaternion(q);
      const m = o.clone().multiplyScalar(0.6).add(top).add(new Vector3(0, 0.25, 0)).normalize();
      s.quad(c.clone().sub(x).sub(y), c.clone().add(x).sub(y), c.clone().add(x).add(y), c.clone().sub(x).add(y), [m, m, m, m], [[0, 0], [1, 0], [1, 1], [0, 1]], 1);
    }
  }
  return s.geometry();
}

const SPECIES = {
  conifer: { make: coniferGeometry, twig: 'conifer', half: 0.29 },
  broadleaf: { make: broadleafGeometry, twig: 'leaf', half: 0.54 },
  shrub: { make: shrubGeometry, twig: 'leaf', half: 0.86 },
};

const wind = uniform(0.4);
export const setTreeWind = (v) => (wind.value = 0.25 + v * 0.09);

/**
 * A forest: full geometry close to the camera, crossed impostors beyond.
 * Impostors are rendered from the very same trees at load time.
 */
export class Forest {
  /** trees: [{x, y, z, h, kind, tint}] */
  constructor(renderer, trees, { near = 95, max = 900 } = {}) {
    this.group = new Group();
    this.trees = trees;
    this.near = near;
    this.radius = uniform(near);
    this.kinds = {};
    this.max = max;
    this.last = new Vector3(1e9, 0, 0);
    this.cellSize = 60;
    this.cells = new Map();
    trees.forEach((t, i) => {
      const k = `${Math.floor(t.x / this.cellSize)},${Math.floor(t.z / this.cellSize)}`;
      if (!this.cells.has(k)) this.cells.set(k, []);
      this.cells.get(k).push(i);
    });
    for (const kind of new Set(trees.map((t) => t.kind))) this._kind(renderer, kind);
  }

  _kind(renderer, kind) {
    const sp = SPECIES[kind];
    const twig = twigTexture(sp.twig, 5);
    const variants = [sp.make(3), sp.make(17)];
    const leaf = attribute('leaf', 'float');
    const tintNode = instancedTint();

    const mat = new MatteMaterial({ side: DoubleSide, roughness: 0.85 });
    const bark = surfaces.wood();
    const tw = texture(twig, uv());
    const barkC = texture(bark.map, uv().mul(vec2(1, 2))).rgb.mul(vec3(0.55, 0.5, 0.46));
    // Alpha travels with the colour: the shadow pass only looks there.
    mat.colorNode = vec4(mix(barkC, tw.rgb.mul(tintNode).mul(1.5), leaf), mix(float(1), tw.a, leaf));
    mat.alphaTest = 0.4;
    mat.roughnessNode = float(0.86);
    // Cheap translucency: foliage picks up a share of light from behind.
    mat.emissiveNode = tw.rgb.mul(tintNode).mul(0.07).mul(leaf);
    const sway = sin(time.mul(1.4).add(positionLocal.x.mul(0.21)).add(positionLocal.z.mul(0.17))).mul(0.006)
      .add(sin(time.mul(4.1).add(positionGeometry.x.mul(9)).add(positionLocal.x)).mul(0.0022)).mul(wind);
    // positionLocal already carries the instance transform here.
    mat.positionNode = positionLocal.add(vec3(sway, 0, sway.mul(0.6)).mul(positionGeometry.y.mul(positionGeometry.y)).mul(14));
    mat.normalNode = transformNormalToView(normalLocal);

    const meshes = variants.map((g) => {
      const m = new InstancedMesh(withTint(g, this.max), mat, this.max);
      m.instanceMatrix.setUsage(DynamicDrawUsage);
      m.count = 0;
      m.frustumCulled = false;
      m.castShadow = m.receiveShadow = true;
      m.name = `tree:${kind}`;
      this.group.add(m);
      return m;
    });

    // --- impostor capture ---
    const W = 256;
    const rt = new RenderTarget(W, W * 2, { generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, samples: 0 });
    const scene = new Scene();
    const flat = new MeshBasicNodeMaterial({ side: DoubleSide });
    flat.colorNode = mix(barkC, tw.rgb.mul(1.5), leaf).mul(normalLocal.y.mul(0.25).add(0.8));
    flat.opacityNode = mix(float(1), tw.a, leaf);
    flat.alphaTest = 0.42;
    flat.fog = false;
    scene.add(new Mesh(variants[0], flat));
    const cam = new OrthographicCamera(-sp.half, sp.half, 1.02, -0.02, 0.1, 10);
    cam.position.set(0, 0, 4);
    const old = renderer.getRenderTarget();
    const oc = renderer.getClearColor(new Color());
    const oa = renderer.getClearAlpha();
    const tm = renderer.toneMapping;
    renderer.toneMapping = 0;
    renderer.setClearColor(new Color(kind === 'conifer' ? 0x132613 : 0x2c3a14), 0);
    renderer.setRenderTarget(rt);
    renderer.render(scene, cam);
    renderer.setRenderTarget(old);
    renderer.setClearColor(oc, oa);
    renderer.toneMapping = tm;
    flat.dispose();

    const far = new MatteMaterial({ side: DoubleSide, roughness: 0.9 });
    const ft = texture(rt.texture, uv());
    far.colorNode = vec4(ft.rgb.mul(tintNode), ft.a);
    far.alphaTest = 0.33;
    const root = attribute('root', 'vec3');
    const hide = step(this.radius, length(root.xz.sub(cameraPosition.xz)));
    far.positionNode = positionLocal.mul(hide);
    far.normalNode = transformNormalToView(normalize(vec3(positionLocal.x.sub(root.x), 4.5, positionLocal.z.sub(root.z))));

    const cells = new Map();
    this.trees.forEach((t) => {
      if (t.kind !== kind) return;
      const k = `${Math.floor(t.x / 256)},${Math.floor(t.z / 256)}`;
      if (!cells.has(k)) cells.set(k, []);
      cells.get(k).push(t);
    });
    const cross = new Soup();
    for (const a of [0, Math.PI / 3, (2 * Math.PI) / 3]) {
      const x = new Vector3(Math.cos(a), 0, Math.sin(a)).multiplyScalar(sp.half);
      const lo = new Vector3(0, -0.02, 0);
      const hi = new Vector3(0, 1.02, 0);
      const n = new Vector3(0, 1, 0);
      cross.quad(lo.clone().sub(x), lo.clone().add(x), hi.clone().add(x), hi.clone().sub(x), [n, n, n, n], [[0, 1], [1, 1], [1, 0], [0, 0]], 1);
    }
    const base = cross.geometry();
    const M = new Matrix4();
    for (const list of cells.values()) {
      const g = withTint(base, list.length);
      g.setAttribute('root', new InstancedBufferAttribute(new Float32Array(list.length * 3), 3));
      const m = new InstancedMesh(g, far, list.length);
      list.forEach((t, i) => {
        m.setMatrixAt(i, treeMatrix(t, M));
        g.attributes.tint.setXYZ(i, t.tint.r, t.tint.g, t.tint.b);
        g.attributes.root.setXYZ(i, t.x, t.y, t.z);
      });
      m.computeBoundingSphere();
      m.castShadow = true;
      m.receiveShadow = false;
      m.name = `impostor:${kind}`;
      this.group.add(m);
    }
    this.kinds[kind] = { meshes, rt, mats: [mat, far], twig };
  }

  update(cam) {
    if (Math.hypot(cam.x - this.last.x, cam.z - this.last.z) < 5) return;
    this.last.copy(cam);
    const M = new Matrix4();
    const counts = {};
    for (const k in this.kinds) counts[k] = [0, 0];
    const R = this.near;
    const c = this.cellSize;
    const reach = R + 6;
    for (let i = Math.floor((cam.x - reach) / c); i <= Math.floor((cam.x + reach) / c); i++)
      for (let k = Math.floor((cam.z - reach) / c); k <= Math.floor((cam.z + reach) / c); k++) {
        const cell = this.cells.get(`${i},${k}`);
        if (!cell) continue;
        for (const idx of cell) {
          const t = this.trees[idx];
          if (Math.hypot(t.x - cam.x, t.z - cam.z) > reach) continue;
          const v = idx & 1;
          const n = counts[t.kind][v];
          if (n >= this.max) continue;
          const m = this.kinds[t.kind].meshes[v];
          m.setMatrixAt(n, treeMatrix(t, M));
          m.geometry.attributes.tint.setXYZ(n, t.tint.r, t.tint.g, t.tint.b);
          counts[t.kind][v]++;
        }
      }
    for (const k in this.kinds)
      this.kinds[k].meshes.forEach((m, v) => {
        m.count = counts[k][v];
        m.instanceMatrix.needsUpdate = true;
        m.geometry.attributes.tint.needsUpdate = true;
      });
  }

  dispose() {
    this.group.traverse((o) => o.geometry?.dispose());
    for (const k of Object.values(this.kinds)) {
      k.rt.dispose();
      k.twig.dispose();
      k.mats.forEach((m) => m.dispose());
    }
  }
}

const instancedTint = () => attribute('tint', 'vec3');
function withTint(g, count) {
  const c = g.clone();
  c.setAttribute('tint', new InstancedBufferAttribute(new Float32Array(count * 3).fill(1), 3));
  return c;
}
const _q = new Quaternion();
const _y = new Vector3(0, 1, 0);
const treeMatrix = (t, M) =>
  M.compose(new Vector3(t.x, t.y, t.z), _q.setFromAxisAngle(_y, t.x * 3.7 + t.z), new Vector3(t.h * (t.w || 1), t.h, t.h * (t.w || 1)));

/**
 * Grass that travels with the camera: a fixed set of blades wraps around the
 * viewer and reads ground height and cover from the terrain textures.
 */
export class Grass {
  constructor(terrain, { count = 40000, radius = 30, height = 0.27, color = 0x7f9148, dry = 0xb7a765 } = {}) {
    const r = mulberry32(9);
    const g = new InstancedBufferGeometry();
    // One instance is a tuft of tapered blades fanned around its root.
    const P = [];
    const I = [];
    const B = [];
    for (let k = 0; k < 5; k++) {
      const o = P.length / 3;
      const a = r() * 6.283;
      const x = (r() - 0.5) * 0.34;
      const z = (r() - 0.5) * 0.34;
      const tall = 0.6 + r() * 0.4;
      for (const [px, y] of [[-0.5, 0], [0.5, 0], [-0.36, 0.5], [0.36, 0.5], [0, 1]]) {
        P.push(px, y, 0);
        B.push(a, x, z, tall);
      }
      I.push(o, o + 1, o + 2, o + 1, o + 3, o + 2, o + 2, o + 3, o + 4);
    }
    g.setAttribute('position', new BufferAttribute(new Float32Array(P), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(P.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    g.setAttribute('blade', new BufferAttribute(new Float32Array(B), 4));
    g.setIndex(I);
    const seed = new Float32Array(count * 4);
    for (let i = 0; i < count * 4; i++) seed[i] = r();
    g.setAttribute('seed', new InstancedBufferAttribute(seed, 4));
    g.instanceCount = count;

    const span = radius * 2;
    const m = new MatteMaterial({ side: DoubleSide, roughness: 0.8 });
    const s = attribute('seed', 'vec4');
    const home = s.xy.mul(span);
    const cell = mod(home.sub(cameraPosition.xz), span).sub(radius);
    const xz = cameraPosition.xz.add(cell).toVar();
    const cover = texture(terrain.splatTex, terrain.uvNode(xz)).level(0).x;
    const fade = smoothstep(radius, radius * 0.55, length(cell));
    const clump = texture(noiseTexture(), xz.div(11)).level(0).r;
    const h = float(height).mul(s.z.mul(0.8).add(0.45)).mul(clump.mul(1.5).add(0.25)).mul(smoothstep(0.45, 0.85, cover)).mul(fade).mul(smoothstep(0.25, 1.1, length(cell)));
    const bl = attribute('blade', 'vec4');
    const a = s.w.mul(6.2832).add(bl.x);
    const y = positionGeometry.y;
    const gust = sin(time.mul(2.1).add(xz.x.mul(0.35)).add(xz.y.mul(0.22))).mul(0.5).add(sin(time.mul(5.3).add(s.w.mul(30))).mul(0.2)).mul(wind);
    const lean = y.mul(y).mul(h);
    // Blades widen with distance: fine up close, still covering further out.
    const away = length(vec3(cell.x, terrain.heightNode(xz).sub(cameraPosition.y), cell.y));
    const w = positionGeometry.x.mul(mix(float(0.006), float(0.03), smoothstep(0.5, 14, away)));
    const off = vec3(
      bl.y.add(cos(a).mul(w)).add(lean.mul(gust.mul(0.5).add(cos(a.mul(3)).mul(0.45)))),
      y.mul(h).mul(bl.w),
      bl.z.add(sin(a).mul(w)).add(lean.mul(gust.mul(0.3).add(sin(a.mul(3)).mul(0.45)))),
    );
    m.positionNode = vec3(xz.x, terrain.heightNode(xz).sub(0.02), xz.y).add(off);
    const shade = y.mul(0.8).add(0.5);
    m.colorNode = mix(rgb(color), rgb(dry), s.z.mul(clump).mul(1.1)).mul(shade);
    m.normalNode = normalize(cameraViewMatrix.mul(vec4(normalize(vec3(cos(a).mul(0.25), 1, sin(a).mul(0.25))), 0)).xyz);
    m.emissiveNode = m.colorNode.mul(y).mul(0.05);
    this.mesh = new Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.name = 'grass';
  }
  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

/** Boulders: a few displaced spheres, instanced, with sphere colliders. */
export function boulders(list, collision, tint = 0xffffff) {
  const group = new Group();
  const n = new Noise2D(5);
  const s = surfaces.rock();
  const mat = new MeshStandardNodeMaterial({ roughness: 0.9 });
  const p = positionWorld;
  const w = normalWorldGeometry.abs();
  const k = w.div(w.x.add(w.y).add(w.z));
  const tx = (t) => texture(t, p.zy.div(4)).mul(k.x).add(texture(t, p.xz.div(4)).mul(k.y)).add(texture(t, p.xy.div(4)).mul(k.z));
  mat.colorNode = tx(s.map).rgb.mul(new Color(tint)).mul(texture(noiseTexture(), p.xz.div(29)).r.mul(0.6).add(0.7));
  mat.roughnessNode = tx(s.nrh).b;
  const M = new Matrix4();
  for (let v = 0; v < 3; v++) {
    const g = new IcosahedronGeometry(1, 5);
    const a = g.attributes.position;
    const t = new Vector3();
    for (let i = 0; i < a.count; i++) {
      t.fromBufferAttribute(a, i);
      const f = 1 + n.fbm(t.x * 1.1 + v * 9 + t.z * 0.7, t.y * 1.1 + t.z * 0.9, 5) * 0.55;
      const c = n.ridged(t.x * 2 + t.y + v, t.z * 2 - t.y, 3) * 0.1;
      t.multiplyScalar(f + c);
      a.setXYZ(i, t.x, t.y, t.z);
    }
    g.computeVertexNormals();
    // IcosahedronGeometry is unindexed; average normals by position.
    const acc = new Map();
    const nn = g.attributes.normal;
    const id = (i) => `${a.getX(i).toFixed(3)},${a.getY(i).toFixed(3)},${a.getZ(i).toFixed(3)}`;
    for (let i = 0; i < a.count; i++) {
      const q = acc.get(id(i)) || new Vector3();
      acc.set(id(i), q.add(t.fromBufferAttribute(nn, i)));
    }
    for (const q of acc.values()) q.normalize();
    for (let i = 0; i < a.count; i++) {
      const q = acc.get(id(i));
      nn.setXYZ(i, q.x, q.y, q.z);
    }
    const mine = list.filter((_, i) => i % 3 === v);
    if (!mine.length) continue;
    const m = new InstancedMesh(g, mat, mine.length);
    mine.forEach((b, i) => {
      _q.setFromAxisAngle(_y, b.x * 1.7);
      m.setMatrixAt(i, M.compose(new Vector3(b.x, b.y, b.z), _q, new Vector3(b.r, b.r * (b.sy || 0.8), b.r)));
      collision.addSphere(new Vector3(b.x, b.y, b.z), b.r * 0.92);
    });
    m.castShadow = m.receiveShadow = true;
    m.computeBoundingSphere();
    m.name = 'boulders';
    group.add(m);
  }
  return group;
}
