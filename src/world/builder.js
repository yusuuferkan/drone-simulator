import {
  BufferAttribute, BufferGeometry, Color, CylinderGeometry, Euler, Group, Matrix4, Mesh, Quaternion, SphereGeometry, Vector3,
} from 'three/webgpu';
import { material } from '../render/materials.js';

const CHUNK = 160;
const _m = new Matrix4();
const _v = new Vector3();
const _n = new Vector3();
const _q = new Quaternion();
const _c = new Color();
const UP = new Vector3(0, 1, 0);

const FACES = [
  // normal, u axis, v axis
  [[1, 0, 0], [0, 0, -1], [0, 1, 0]],
  [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
  [[0, 1, 0], [1, 0, 0], [0, 0, -1]],
  [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
  [[0, 0, 1], [1, 0, 0], [0, 1, 0]],
  [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
];

/**
 * Collects primitives into per-material, per-chunk buffers and registers the
 * matching colliders. What you see and what you hit come from the same call.
 */
export class Builder {
  constructor(collision) {
    this.world = collision;
    this.buckets = new Map();
  }

  _bucket(mat, x, z) {
    const k = `${mat}|${Math.floor(x / CHUNK)}|${Math.floor(z / CHUNK)}`;
    let b = this.buckets.get(k);
    if (!b) this.buckets.set(k, (b = { mat, p: [], n: [], u: [], c: [], f: [], i: [] }));
    return b;
  }

  /**
   * Box by centre and size.
   * o.rot: yaw in rad or Quaternion; o.color; o.collide; o.bay/o.floor for
   * facades (metres per window cell); o.skip: face indices to leave out.
   */
  box(mat, x, y, z, w, h, d, o = {}) {
    const q = o.rot instanceof Quaternion ? o.rot : _q.setFromAxisAngle(UP, o.rot || 0);
    const b = this._bucket(mat, x, z);
    _c.set(o.color ?? 0xffffff);
    if (o.intensity) _c.multiplyScalar(o.intensity);
    const half = [w / 2, h / 2, d / 2];
    const size = [w, h, d];
    FACES.forEach(([nn, uu, vv], fi) => {
      if (o.skip?.includes(fi)) return;
      const base = b.p.length / 3;
      const ax = (a) => a.findIndex((t) => t !== 0);
      const su = size[ax(uu)];
      const sv = size[ax(vv)];
      let ku = su;
      let kv = sv;
      let flag = 0;
      if (o.bay && nn[1] === 0) {
        ku = Math.max(1, Math.round(su / o.bay));
        kv = Math.max(1, Math.round(sv / o.floor));
        flag = 1;
      }
      for (const [s, t] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        _v.set(
          (nn[0] + uu[0] * s + vv[0] * t) * half[0],
          (nn[1] + uu[1] * s + vv[1] * t) * half[1],
          (nn[2] + uu[2] * s + vv[2] * t) * half[2],
        ).applyQuaternion(q);
        b.p.push(_v.x + x, _v.y + y, _v.z + z);
        _n.set(...nn).applyQuaternion(q);
        b.n.push(_n.x, _n.y, _n.z);
        const seed = o.bay ? Math.round(Math.abs(x * 7 + z * 13)) % 97 : 0;
        b.u.push(((s + 1) / 2) * ku + seed, ((t + 1) / 2) * kv + (o.uvY || 0));
        b.c.push(_c.r, _c.g, _c.b);
        b.f.push(flag);
      }
      b.i.push(base, base + 1, base + 2, base, base + 2, base + 3);
    });
    if (o.collide !== false) this.world.addBox(new Vector3(x, y, z), new Vector3(w, h, d), q, o.tag);
    return this;
  }

  /** Box standing on y0. */
  block(mat, x, y0, z, w, h, d, o) {
    return this.box(mat, x, y0 + h / 2, z, w, h, d, o);
  }

  /** Square beam between two points. */
  beam(mat, a, b, t, o = {}) {
    const d = _v.copy(b).sub(a);
    const len = d.length();
    const q = new Quaternion().setFromUnitVectors(UP, d.normalize());
    const c = new Vector3().addVectors(a, b).multiplyScalar(0.5);
    return this.box(mat, c.x, c.y, c.z, t, len, o.t2 ?? t, { ...o, rot: q });
  }

  _geometry(mat, g, x, z, o = {}, uvScale = [1, 1]) {
    const b = this._bucket(mat, x, z);
    const base = b.p.length / 3;
    _c.set(o.color ?? 0xffffff);
    if (o.intensity) _c.multiplyScalar(o.intensity);
    const { position: p, normal: n, uv: u } = g.attributes;
    for (let i = 0; i < p.count; i++) {
      b.p.push(p.getX(i), p.getY(i), p.getZ(i));
      b.n.push(n.getX(i), n.getY(i), n.getZ(i));
      b.u.push(u.getX(i) * uvScale[0], u.getY(i) * uvScale[1]);
      b.c.push(_c.r, _c.g, _c.b);
      b.f.push(0);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) b.i.push(base + g.index.getX(i));
    else for (let i = 0; i < p.count; i++) b.i.push(base + i);
    g.dispose();
  }

  /** Vertical cylinder or cone frustum standing on y0. */
  cyl(mat, x, y0, z, r, h, o = {}) {
    const top = o.top ?? r;
    const seg = o.seg ?? Math.max(8, Math.min(40, Math.round(8 + r * 6)));
    const g = new CylinderGeometry(top, r, h, seg, 1, o.open ?? false);
    g.translate(x, y0 + h / 2, z);
    this._geometry(mat, g, x, z, o, [2 * Math.PI * r, h]);
    if (o.collide !== false) this.world.addCylinder(x, y0, z, Math.max(r, top), h, o.tag);
    return this;
  }

  /** Round pipe between two points; collides as a square beam. */
  pipe(mat, a, b, r, o = {}) {
    const d = new Vector3().subVectors(b, a);
    const len = d.length();
    const q = new Quaternion().setFromUnitVectors(UP, d.normalize());
    const g = new CylinderGeometry(r, r, len, o.seg ?? 12, 1, false);
    const c = new Vector3().addVectors(a, b).multiplyScalar(0.5);
    g.applyMatrix4(_m.compose(c, q, new Vector3(1, 1, 1)));
    this._geometry(mat, g, c.x, c.z, o, [2 * Math.PI * r, len]);
    if (o.collide !== false) this.world.addBox(c, new Vector3(r * 1.8, len, r * 1.8), q, o.tag);
    return this;
  }

  sphere(mat, x, y, z, r, o = {}) {
    const g = new SphereGeometry(r, 24, 16);
    g.translate(x, y, z);
    this._geometry(mat, g, x, z, o, [2 * Math.PI * r, Math.PI * r]);
    if (o.collide !== false) this.world.addSphere(new Vector3(x, y, z), r, o.tag);
    return this;
  }

  /** Any geometry already in world space, visual only. */
  mesh(mat, g, x, z, o) {
    this._geometry(mat, g, x, z, o);
    return this;
  }

  build() {
    const group = new Group();
    for (const b of this.buckets.values()) {
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(new Float32Array(b.p), 3));
      g.setAttribute('normal', new BufferAttribute(new Float32Array(b.n), 3));
      g.setAttribute('uv', new BufferAttribute(new Float32Array(b.u), 2));
      g.setAttribute('color', new BufferAttribute(new Float32Array(b.c), 3));
      g.setAttribute('flag', new BufferAttribute(new Float32Array(b.f), 1));
      g.setIndex(b.p.length / 3 > 65535 ? new BufferAttribute(new Uint32Array(b.i), 1) : new BufferAttribute(new Uint16Array(b.i), 1));
      g.computeBoundingSphere();
      const m = new Mesh(g, material(b.mat));
      m.castShadow = b.mat !== 'glow' && b.mat !== 'pool';
      m.receiveShadow = true;
      m.matrixAutoUpdate = false;
      m.name = `static:${b.mat}`;
      group.add(m);
    }
    this.buckets.clear();
    return group;
  }
}

export const euler = (x, y, z, order = 'YXZ') => new Quaternion().setFromEuler(new Euler(x, y, z, order));
