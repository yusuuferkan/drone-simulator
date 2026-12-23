import { CatmullRomCurve3, Group, LatheGeometry, PlaneGeometry, Quaternion, TorusGeometry, Vector2, Vector3 } from 'three/webgpu';
import { mulberry32 } from '../../physics/noise.js';
import { Noise2D } from '../noise2d.js';

const UP = new Vector3(0, 1, 0);
const V = (x, y, z) => new Vector3(x, y, z);

/** Builder in a local frame: u right, h up, v back, turned by yaw. */
export class Local {
  constructor(b, x, y, z, yaw = 0) {
    Object.assign(this, { b, x, y, z, yaw });
    this.q = new Quaternion().setFromAxisAngle(UP, yaw);
    this.c = Math.cos(yaw);
    this.s = Math.sin(yaw);
  }
  p(u, h, v) {
    return V(this.x + u * this.c + v * this.s, this.y + h, this.z - u * this.s + v * this.c);
  }
  box(mat, u, h, v, w, t, d, o = {}) {
    const p = this.p(u, h, v);
    const r = o.rot instanceof Quaternion ? this.q.clone().multiply(o.rot) : new Quaternion().setFromAxisAngle(UP, this.yaw + (o.rot || 0));
    this.b.box(mat, p.x, p.y, p.z, w, t, d, { ...o, rot: r });
    return this;
  }
  /** Box standing on h0. */
  block(mat, u, h0, v, w, t, d, o) {
    return this.box(mat, u, h0 + t / 2, v, w, t, d, o);
  }
  cyl(mat, u, h, v, r, t, o) {
    const p = this.p(u, h, v);
    this.b.cyl(mat, p.x, p.y, p.z, r, t, o);
    return this;
  }
  beam(mat, a, b, t, o) {
    this.b.beam(mat, this.p(...a), this.p(...b), t, o);
    return this;
  }
  pipe(mat, a, b, r, o) {
    this.b.pipe(mat, this.p(...a), this.p(...b), r, o);
    return this;
  }
  glow(u, h, v, w, t, d, color, intensity = 1) {
    return this.box('glow', u, h, v, w, t, d, { color, intensity, collide: false });
  }
  at(u, h, v, yaw = 0) {
    const p = this.p(u, h, v);
    return new Local(this.b, p.x, p.y, p.z, this.yaw + yaw);
  }
}

/** Soft pool of lamp light painted on the ground, for lamps beyond the light budget. */
export function lightPool(b, x, y, z, r, color, intensity = 1) {
  const g = new PlaneGeometry(r * 2, r * 2).rotateX(-Math.PI / 2);
  g.translate(x, y + 0.06, z);
  b.mesh('pool', g, x, z, { color, intensity });
}

export function lampPost(b, lights, x, y, z, yaw = 0, { h = 8, arm = 1.6, color = 0xffc070, intensity = 260, distance = 34, pool = 11 } = {}) {
  const l = new Local(b, x, y, z, yaw);
  l.cyl('metal', 0, 0, 0, 0.11, h, { top: 0.07, seg: 8, color: 0x59646a });
  l.box('metal', arm / 2, h, 0, arm, 0.1, 0.12, { color: 0x59646a, collide: false });
  l.glow(arm, h - 0.09, 0, 0.7, 0.08, 0.28, color, 2.4);
  const p = l.p(arm, h - 0.5, 0);
  lights.push({ pos: p, color, intensity, distance });
  if (pool) lightPool(b, p.x, y, p.z, pool, color, 0.16);
}

export const PAINTS = [0xb5502c, 0x2f5f78, 0x7d8a45, 0xd0a13c, 0xcfc9bb, 0x466b5a, 0x8c3a34, 0x59656e];

/** Shipping container, 12.2 m long along v. */
export function container(l, u, h, v, color, rot = 0) {
  const c = l.at(u, h, v, rot);
  c.block('corrugated', 0, 0, 0, 2.44, 2.59, 12.19, { color });
  for (const s of [-1, 1]) {
    c.box('metal', 0, 0.09, s * 6.09, 2.46, 0.18, 0.06, { color: 0x4a5156, collide: false });
    c.box('metal', 0, 2.5, s * 6.09, 2.46, 0.16, 0.06, { color: 0x4a5156, collide: false });
  }
  for (const k of [-0.75, -0.3, 0.3, 0.75]) c.box('metal', k, 1.3, 6.13, 0.05, 2.2, 0.05, { color: 0xb8bcbc, collide: false });
}

/** Steel-framed hall with an old skin: some wall and roof panels are gone. */
export function hall(b, x, y, z, yaw, { w = 34, l = 100, h = 16, bay = 10, gone = 0.3, seed = 1, wall = 0x9a8f82, roof = 0x7c6a5e, steel = 0x5d5048 } = {}) {
  const r = mulberry32(seed);
  const L = new Local(b, x, y, z, yaw);
  const n = Math.round(l / bay);
  const ridge = w * 0.16;
  L.block('concrete', 0, -1, 0, w + 1, 1.12, l + 1, { color: 0x9c978e });
  for (let i = 0; i <= n; i++) {
    const v = -l / 2 + i * bay;
    for (const s of [-1, 1]) {
      L.block('metal', (s * w) / 2, 0, v, 0.55, h, 0.7, { color: steel });
      L.beam('metal', [(s * w) / 2, h, v], [0, h + ridge, v], 0.34, { color: steel });
    }
    L.box('metal', 0, h, v, w, 0.36, 0.36, { color: steel });
    for (let k = 1; k < 6; k++) {
      const u = -w / 2 + (k * w) / 6;
      const top = h + ridge * (1 - Math.abs(u) / (w / 2));
      if (top > h + 0.5) L.beam('metal', [u, h, v], [u + (u < 0 ? w / 6 : u > 0 ? -w / 6 : 0) * 0.5, top, v], 0.16, { color: steel, collide: false });
    }
  }
  const slope = Math.atan2(ridge, w / 2);
  const sl = Math.hypot(w / 2, ridge);
  for (let i = 0; i < n; i++) {
    const v = -l / 2 + (i + 0.5) * bay;
    for (const s of [-1, 1]) {
      L.box('concrete', (s * w) / 2, 1, v, 0.35, 2, bay - 0.7, { color: 0xb3aca0 });
      const mid = (h - 2) / 3;
      for (let k = 0; k < 3; k++) {
        if (r() < gone) continue;
        const glass = k === 1;
        L.box(glass ? 'office' : 'corrugated', (s * w) / 2, 2 + mid * (k + 0.5), v, 0.14, mid - 0.06, bay - 0.7, glass ? { bay: 1.2, floor: 1.5, color: wall } : { color: wall });
      }
      for (let k = 0; k < 3; k++) {
        if (r() < gone) continue;
        const t = (k + 0.5) / 3;
        L.box('corrugated', (s * w) / 2 * (1 - t), h + ridge * t + 0.25, v, sl / 3 - 0.05, 0.1, bay - 0.05, { rot: new Quaternion().setFromAxisAngle(V(0, 0, 1), -s * slope), color: roof });
      }
      L.box('metal', (s * w) / 4, h + ridge / 2, v, 0.16, 0.2, bay, { color: steel });
    }
  }
  // End walls: cladding above a wide door.
  for (const s of [-1, 1])
    for (let k = 0; k < 4; k++) {
      const u = -w / 2 + ((k + 0.5) * w) / 4;
      if (r() > gone) L.box('corrugated', u, h * 0.84, (s * l) / 2, w / 4 - 0.05, h * 0.32, 0.12, { color: wall });
      if ((k === 0 || k === 3) && r() > gone * 0.6) L.box('corrugated', u, h * 0.34, (s * l) / 2, w / 4 - 0.05, h * 0.68, 0.12, { color: wall });
    }
  return L;
}

export function chimney(b, x, y, z, { h = 80, r = 3.4, brick = false } = {}) {
  const parts = brick ? 1 : 10;
  for (let i = 0; i < parts; i++) {
    const a = r * (1 - (0.42 * i) / parts);
    const c = r * (1 - (0.42 * (i + 1)) / parts);
    b.cyl(brick ? 'brick' : 'concrete', x, y + (h * i) / parts, z, a, h / parts, { top: c, color: brick ? 0xffffff : i >= parts - 4 ? (i % 2 ? 0xe8e0d0 : 0xb4452c) : 0xb8b2a6 });
  }
  b.cyl('metal', x, y + h, z, r * 0.62, 0.6, { color: 0x3a3f42 });
  for (const a of [0, 2.1, 4.2]) b.box('glow', x + Math.cos(a) * r * 0.66, y + h - 1, z + Math.sin(a) * r * 0.66, 0.35, 0.35, 0.35, { color: 0xff2010, intensity: 1.6, collide: false });
}

/** Hollow hyperbolic shell on slanted legs: open below and above. */
export function coolingTower(b, x, y, z, { r = 32, h = 84, legs = 11 } = {}) {
  const R = (t) => r * (0.62 + 0.38 * Math.pow(Math.abs(1 - t / 0.78), 1.7));
  const shell = (off) => Array.from({ length: 25 }, (_, i) => new Vector2(R(i / 24) + off, legs + ((h - legs) * i) / 24));
  const outer = new LatheGeometry(shell(0.35), 72).translate(x, y, z);
  const inner = new LatheGeometry(shell(-0.35).reverse(), 72).translate(x, y, z);
  for (const g of [outer, inner]) {
    const u = g.attributes.uv;
    for (let i = 0; i < u.count; i++) u.setXY(i, u.getX(i) * 180, u.getY(i) * h);
    b.mesh('concrete', g, x, z, { color: 0xc3bdb0 });
  }
  b.mesh('concrete', new TorusGeometry(R(1), 0.6, 8, 72).rotateX(Math.PI / 2).translate(x, y + h, z), x, z, { color: 0xa9a396 });
  const seg = 28;
  const lv = 9;
  for (let k = 0; k < lv; k++) {
    const t0 = k / lv;
    const t1 = (k + 1) / lv;
    for (let i = 0; i < seg; i++) {
      const a = ((i + 0.5) / seg) * Math.PI * 2;
      const n = V(Math.cos(a), 0, Math.sin(a));
      const p0 = V(x + n.x * R(t0), y + legs + (h - legs) * t0, z + n.z * R(t0));
      const p1 = V(x + n.x * R(t1), y + legs + (h - legs) * t1, z + n.z * R(t1));
      const d = p1.clone().sub(p0);
      const len = d.length();
      const q = new Quaternion().setFromUnitVectors(UP, d.normalize()).multiply(new Quaternion().setFromAxisAngle(UP, -a));
      b.world.addBox(p0.add(p1).multiplyScalar(0.5), V(0.9, len, (2 * Math.PI * Math.max(R(t0), R(t1))) / seg + 0.2), q, 'tower');
    }
  }
  const nL = 22;
  for (let i = 0; i < nL; i++) {
    const a = (i / nL) * Math.PI * 2;
    const at = (aa, rr, yy) => V(x + Math.cos(aa) * rr, y + yy, z + Math.sin(aa) * rr);
    for (const s of [-1, 1]) b.beam('concrete', at(a, r + 3, 0), at(a + (s * Math.PI) / nL, R(0), legs + 0.3), 0.75, { color: 0xb0aa9e });
  }
}

/** Square lattice mast from y0 up. */
export function lattice(L, u, h0, v, w, h, { t = 0.18, step = w * 1.2, color = 0xd0a13c, mat = 'paint' } = {}) {
  const c = [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([a, d]) => [u + (a * w) / 2, v + (d * w) / 2]);
  c.forEach(([a, d]) => L.block(mat, a, h0, d, t, h, t, { color }));
  const n = Math.max(1, Math.round(h / step));
  for (let i = 0; i < n; i++)
    for (let k = 0; k < 4; k++) {
      const a = c[k];
      const d = c[(k + 1) % 4];
      const y0 = h0 + (i * h) / n;
      const y1 = h0 + ((i + 1) * h) / n;
      L.beam(mat, i % 2 ? [a[0], y0, a[1]] : [d[0], y0, d[1]], i % 2 ? [d[0], y1, d[1]] : [a[0], y1, a[1]], t * 0.6, { color, collide: false });
      L.beam(mat, [a[0], y1, a[1]], [d[0], y1, d[1]], t * 0.6, { color, collide: false });
    }
}

/** Horizontal box truss along v between two local heights. */
export function truss(L, a, d, w, hh, { t = 0.2, step = hh, color = 0x5d5048, mat = 'metal' } = {}) {
  const A = V(...a);
  const D = V(...d);
  const len = A.distanceTo(D);
  const n = Math.max(1, Math.round(len / step));
  const at = (k, s, up) => {
    const p = A.clone().lerp(D, k / n);
    return [p.x + s * side.x * (w / 2), p.y + up * hh, p.z + s * side.z * (w / 2)];
  };
  const dir = D.clone().sub(A).setY(0).normalize();
  const side = V(-dir.z, 0, dir.x);
  for (const s of [-1, 1]) {
    L.beam(mat, at(0, s, 0), at(n, s, 0), t, { color });
    L.beam(mat, at(0, s, 1), at(n, s, 1), t, { color });
    for (let k = 0; k < n; k++) L.beam(mat, at(k, s, k % 2), at(k + 1, s, (k + 1) % 2), t * 0.7, { color, collide: false });
  }
  for (let k = 0; k <= n; k++) for (const up of [0, 1]) L.beam(mat, at(k, -1, up), at(k, 1, up), t * 0.7, { color, collide: false });
}

export function towerCrane(b, x, y, z, yaw, { h = 60, jib = 48, color = 0xd0a13c } = {}) {
  const L = new Local(b, x, y, z, yaw);
  L.block('concrete', 0, 0, 0, 5, 1, 5);
  lattice(L, 0, 1, 0, 1.9, h, { color, step: 3 });
  L.block('paint', 0, h + 1, 0, 2.4, 1.2, 2.4, { color: 0x3b444a });
  L.block('office', 1.7, h + 0.4, -1.4, 1.5, 2.2, 1.6, { bay: 1.5, floor: 2.2 });
  truss(L, [0, h + 2.2, 0], [0, h + 2.2, -jib], 1.4, 1.5, { color, mat: 'paint', step: 2, t: 0.14 });
  truss(L, [0, h + 2.2, 0], [0, h + 2.2, jib * 0.3], 1.4, 1.2, { color, mat: 'paint', step: 2, t: 0.14 });
  L.block('concrete', 0, h + 0.2, jib * 0.27, 2, 2.4, 3.2, { color: 0x8a8680 });
  lattice(L, 0, h + 2.2, 0, 1.1, 7, { color, step: 2 });
  L.beam('metal', [0, h + 9, 0], [0, h + 3.7, -jib * 0.72], 0.07, { color: 0x30363a });
  L.beam('metal', [0, h + 9, 0], [0, h + 3.4, jib * 0.28], 0.07, { color: 0x30363a });
  L.beam('metal', [0, h + 2.2, -jib * 0.6], [0, h * 0.55, -jib * 0.6], 0.06, { color: 0x30363a });
  L.block('paint', 0, h * 0.55 - 0.8, -jib * 0.6, 0.5, 0.9, 0.5, { color: 0xb4452c });
  L.glow(0, h + 9.3, 0, 0.35, 0.35, 0.35, 0xff2010, 1.8);
  L.glow(0, h + 4, -jib, 0.3, 0.3, 0.3, 0xff2010, 1.8);
  return L;
}

/** Quay crane: portal legs, boom over the water towards -v. */
export function quayCrane(b, lights, x, y, z, yaw, { color = 0x2f6f8c, up = false } = {}) {
  const L = new Local(b, x, y, z, yaw);
  for (const u of [-9, 9]) {
    for (const v of [-9, 9]) {
      L.block('paint', u, 0, v, 1.3, 34, 1.3, { color });
      L.block('metal', u, 0, v, 2, 1.6, 4.4, { color: 0x3a4348 });
    }
    L.box('paint', u, 11, 0, 1, 1.4, 18, { color });
    L.box('paint', u, 34, 0, 1.2, 1.8, 20, { color });
    L.beam('paint', [u, 12, 9], [u, 33, -9], 0.7, { color });
  }
  for (const v of [-9, 9]) L.box('paint', 0, 34, v, 18, 1.6, 1.2, { color });
  L.box('paint', 0, 11, 9, 18, 1.2, 1, { color });
  if (up) for (const u of [-2.6, 2.6]) L.beam('paint', [u, 36, -10], [u, 78, -26], 1, { color });
  else {
    for (const u of [-2.6, 2.6]) L.box('paint', u, 36, -14, 0.9, 1.8, 84, { color });
    for (let v = -54; v <= 26; v += 8) L.box('paint', 0, 36, v, 5.4, 0.6, 0.5, { color });
    const tv = -30;
    L.block('metal', 0, 33.6, tv, 5, 1.4, 3.4, { color: 0x3a4348 });
    for (const u of [-1, 1]) L.beam('metal', [u, 33.6, tv], [u, 21, tv], 0.07, { color: 0x20262a });
    L.block('paint', 0, 20.3, tv, 2.4, 0.7, 11.6, { color: 0xd0a13c });
    for (const u of [-1.6, 1.6]) L.beam('metal', [u, 58, -4], [u, 37, -50], 0.16, { color: 0x3a4348 });
  }
  for (const u of [-3, 3]) {
    L.beam('paint', [u, 35, -8], [u * 0.5, 58, -4], 0.8, { color });
    L.beam('paint', [u, 35, 8], [u * 0.5, 58, -4], 0.6, { color });
  }
  L.block('corrugated', 0, 35.6, 14, 7, 4.6, 11, { color: 0xcfc9bb });
  L.glow(0, 59, -4, 0.5, 0.5, 0.5, 0xff2010, 2);
  for (const u of [-6, 6]) {
    L.glow(u, 32.9, -9, 1.6, 0.2, 0.6, 0xfff0d8, 3);
    lights?.push({ pos: L.p(u, 31, -9), color: 0xffeed0, intensity: 900, distance: 60 });
    const p = L.p(u, 0, -6);
    lightPool(b, p.x, y, p.z, 20, 0xffeed0, 0.2);
  }
  return L;
}

/** Noisy half torus: a natural stone arch, plus matching colliders. */
export function rockArch(b, x, y, z, yaw, { R = 20, r = 6, rise = 1, color = 0xc98a62, seed = 3 } = {}) {
  const n = new Noise2D(seed);
  const g = new TorusGeometry(R, r, 18, 48, Math.PI);
  const p = g.attributes.position;
  const uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const px = p.getX(i);
    const py = p.getY(i);
    const pz = p.getZ(i);
    const a = Math.atan2(py, px);
    const cx = Math.cos(a) * R;
    const cy = Math.sin(a) * R;
    const fat = 1 + 0.55 * Math.abs(Math.cos(a)) ** 3 + n.fbm(a * 3 + 5, pz * 0.12 + (Math.hypot(px, py) - R) * 0.15, 4) * 0.55;
    p.setXYZ(i, cx + (px - cx) * fat, (cy + (py - cy) * fat) * rise, pz * fat);
    uv.setXY(i, uv.getX(i) * R * 3.1, uv.getY(i) * r * 6.2);
  }
  g.computeVertexNormals();
  const q = new Quaternion().setFromAxisAngle(UP, yaw);
  g.applyQuaternion(q).translate(x, y, z);
  b.mesh('rock', g, x, z, { color });
  const seg = 14;
  for (let i = 0; i < seg; i++) {
    const at = (k) => V(Math.cos((k / seg) * Math.PI) * R, Math.sin((k / seg) * Math.PI) * R * rise, 0);
    const a = at(i);
    const c = at(i + 1);
    const d = c.clone().sub(a);
    const len = d.length();
    const fat = r * (1.55 + 0.75 * Math.abs(Math.cos(((i + 0.5) / seg) * Math.PI)) ** 3);
    const w = new Quaternion().setFromUnitVectors(UP, d.normalize()).premultiply(q);
    b.world.addBox(a.add(c).multiplyScalar(0.5).applyQuaternion(q).add(V(x, y, z)), V(fat, len * 1.1, fat), w, 'rock');
  }
}

/** Plant, vents, tanks and stairs that make a roof worth flying over. */
export function roofClutter(L, w, d, r, { tank = true } = {}) {
  const e = 0.5;
  for (const [u, v, a, c] of [[0, -d / 2 + e / 2, w, e], [0, d / 2 - e / 2, w, e], [-w / 2 + e / 2, 0, e, d], [w / 2 - e / 2, 0, e, d]]) L.block('concrete', u, 0, v, a, 0.95, c, { color: 0xc8c0b0 });
  const fit = (s) => (r() - 0.5) * Math.max(1, s - 7);
  const n = Math.floor((w * d) / 130) + 1;
  for (let i = 0; i < n; i++) {
    const u = fit(w);
    const v = fit(d);
    const k = r();
    if (k < 0.45) {
      const s = 1.4 + r() * 1.6;
      L.block('corrugated', u, 0.3, v, s * 1.5, s * 0.8, s, { color: 0xc4c8c6 });
      L.cyl('metal', u, 0.3 + s * 0.8, v, s * 0.34, 0.18, { color: 0x3d464a, collide: false });
    } else if (k < 0.7) L.block('concrete', u, 0, v, 3.2, 2.7, 4.2, { color: 0xb9b0a0 });
    else {
      L.cyl('metal', u, 0, v, 0.35, 1.9, { color: 0xaab0ae });
      L.cyl('metal', u, 1.9, v, 0.55, 0.25, { color: 0x8a9290 });
    }
  }
  if (tank && w > 14 && d > 14 && r() < 0.6) {
    const u = (r() < 0.5 ? -1 : 1) * (w / 2 - 4);
    const v = (r() < 0.5 ? -1 : 1) * (d / 2 - 4);
    for (const a of [-1.2, 1.2]) for (const c of [-1.2, 1.2]) L.block('metal', u + a, 0, v + c, 0.16, 3.4, 0.16, { color: 0x4d4640 });
    L.cyl('wood', u, 3.4, v, 1.9, 3.4, { color: 0xb09878 });
    L.cyl('metal', u, 6.8, v, 2.05, 1.2, { top: 0.1, color: 0x6a5c50 });
  }
  if (r() < 0.45) {
    const u = fit(w);
    const v = fit(d);
    L.block('metal', u, 0, v, 0.1, 7, 0.1, { color: 0xb0b4b2 });
    for (let k = 0; k < 4; k++) L.box('metal', u, 4.6 + k * 0.6, v, 1.6 - k * 0.25, 0.04, 0.04, { color: 0xb0b4b2, collide: false });
  }
}

const CAR = [0xb8bab8, 0x30383e, 0x7a2c24, 0x2c4a60, 0xd8d2c2, 0x4e5a4c, 0x90887a];
export function car(L, u, h, v, rot, r) {
  const c = L.at(u, h, v, rot);
  const color = CAR[Math.floor(r() * CAR.length)];
  const van = r() < 0.2;
  c.block('paint', 0, 0.35, 0, 1.78, van ? 1.5 : 0.62, 4.3, { color });
  if (!van) c.block('paint', 0, 0.97, 0.2, 1.5, 0.48, 2.2, { color: 0x161c20 });
  for (const s of [-0.86, 0.86]) for (const k of [-1.35, 1.35]) c.box('paint', s, 0.33, k, 0.2, 0.62, 0.62, { color: 0x14181a, collide: false });
  for (const s of [-0.6, 0.6]) {
    c.glow(s, 0.72, -2.16, 0.3, 0.12, 0.03, 0xd8d0c0, 0.25);
    c.glow(s, 0.78, 2.16, 0.3, 0.1, 0.03, 0xa01808, 0.4);
  }
}

/** Deck that follows the same closed curve a film subject drives on. */
export function viaduct(b, path, top, ground, { w = 5, pier = 24 } = {}) {
  const c = new CatmullRomCurve3(path.map(([x, z]) => V(x, 0, z)), true, 'centripetal');
  c.arcLengthDivisions = 400;
  const len = c.getLength();
  const n = Math.ceil(len / 5);
  let since = pier;
  for (let i = 0; i < n; i++) {
    const a = c.getPointAt(i / n);
    const d = c.getPointAt(((i + 1) % n) / n);
    const m = a.clone().add(d).multiplyScalar(0.5);
    const l = a.distanceTo(d);
    const L = new Local(b, m.x, 0, m.z, Math.atan2(d.x - a.x, d.z - a.z));
    L.box('concrete', 0, top - 0.45, 0, w, 0.9, l + 0.5, { color: 0xb6b0a4 });
    for (const s of [-1, 1]) {
      L.box('concrete', s * (w / 2), top + 0.3, 0, 0.25, 0.8, l + 0.3, { color: 0xa8a296 });
      L.box('metal', s * 0.72, top + 0.05, 0, 0.09, 0.12, l + 0.3, { color: 0x8a8078, collide: false });
    }
    since += l;
    if (since >= pier) {
      since = 0;
      const g = ground(m.x, m.z);
      L.block('concrete', 0, g, 0, 1.6, top - 0.9 - g, 1.6, { color: 0xb6b0a4 });
      L.block('concrete', 0, top - 1.8, 0, w * 0.9, 0.9, 2, { color: 0xb6b0a4 });
    }
  }
}

/** Common wrapper: terrain, statics, trees, grass and their upkeep. */
export function assemble({ terrain, collision, b, lights, q, water, waterLevel, forest, grass, extra = [], animate }) {
  const group = new Group();
  group.add(terrain.group, b.build());
  for (const o of [forest?.group, grass?.mesh, water, ...extra]) if (o) group.add(o);
  return {
    terrain, collision, group, lights, waterLevel,
    update(cam, dt, t) {
      terrain.update(cam, q.detail);
      forest?.update(cam);
      animate?.(dt, t);
    },
    dispose() {
      forest?.dispose();
      grass?.dispose();
      terrain.dispose();
    },
  };
}
export { V };
