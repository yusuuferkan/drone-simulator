import { Vector3, Quaternion } from 'three';

/**
 * Static collision world: a triangulated heightfield plus oriented boxes,
 * vertical cylinders and spheres in a hashed XZ grid. Aircraft are sets of
 * contact spheres, resolved with sequential impulses.
 */
const CELL = 12;
const key = (x, z) => ((x + 4096) << 13) | (z + 4096);

export class Heightfield {
  /** `data` is (n x n) row-major in z then x, covering [-size/2, size/2]. */
  constructor(data, n, size) {
    this.data = data;
    this.n = n;
    this.size = size;
    this.step = size / (n - 1);
  }
  /** Height using the same diagonal split as the rendered terrain mesh. */
  height(x, z) {
    const { n, step, data } = this;
    const gx = Math.max(0, Math.min(n - 1.0001, (x + this.size / 2) / step));
    const gz = Math.max(0, Math.min(n - 1.0001, (z + this.size / 2) / step));
    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    const fx = gx - ix;
    const fz = gz - iz;
    const i = iz * n + ix;
    const h10 = data[i + 1];
    const h01 = data[i + n];
    if (fx + fz <= 1) {
      const h00 = data[i];
      return h00 + (h10 - h00) * fx + (h01 - h00) * fz;
    }
    const h11 = data[i + n + 1];
    return h11 + (h01 - h11) * (1 - fx) + (h10 - h11) * (1 - fz);
  }
  normal(x, z, out) {
    const e = this.step * 0.5;
    out.set(
      this.height(x - e, z) - this.height(x + e, z),
      2 * e,
      this.height(x, z - e) - this.height(x, z + e),
    );
    return out.normalize();
  }
}

const _v = new Vector3();
const _q = new Quaternion();
const _l = new Vector3();

export class CollisionWorld {
  constructor(heightfield = null) {
    this.terrain = heightfield;
    this.shapes = [];
    this.grid = new Map();
    this.stamp = 0;
  }

  _insert(s, x0, x1, z0, z1) {
    s.stamp = 0;
    this.shapes.push(s);
    for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++)
      for (let k = Math.floor(z0 / CELL); k <= Math.floor(z1 / CELL); k++) {
        const h = key(i, k);
        let c = this.grid.get(h);
        if (!c) this.grid.set(h, (c = []));
        c.push(s);
      }
    return s;
  }

  /** Box by centre, full size and optional rotation. */
  addBox(center, size, quat = new Quaternion(), tag = '') {
    const h = new Vector3(size.x / 2, size.y / 2, size.z / 2);
    const s = { type: 0, c: center.clone(), h, q: quat.clone(), iq: quat.clone().invert(), tag };
    const e = [0, 0, 0];
    for (let a = 0; a < 3; a++) {
      _v.set(a === 0 ? h.x : 0, a === 1 ? h.y : 0, a === 2 ? h.z : 0).applyQuaternion(quat);
      e[0] += Math.abs(_v.x);
      e[1] += Math.abs(_v.y);
      e[2] += Math.abs(_v.z);
    }
    s.top = center.y + e[1];
    return this._insert(s, center.x - e[0], center.x + e[0], center.z - e[2], center.z + e[2]);
  }

  /** Vertical cylinder standing on y0. */
  addCylinder(x, y0, z, radius, height, tag = '') {
    const s = { type: 1, x, y0, z, radius, height, top: y0 + height, tag };
    return this._insert(s, x - radius, x + radius, z - radius, z + radius);
  }

  addSphere(center, radius, tag = '') {
    const s = { type: 2, c: center.clone(), radius, top: center.y + radius, tag };
    return this._insert(s, center.x - radius, center.x + radius, center.z - radius, center.z + radius);
  }

  /** Drop every shape added after the world held `count` of them. */
  truncate(count) {
    if (this.shapes.length <= count) return;
    const gone = new Set(this.shapes.splice(count));
    for (const [k, c] of this.grid) {
      const keep = c.filter((s) => !gone.has(s));
      if (keep.length !== c.length) this.grid.set(k, keep);
    }
  }

  /** Shapes whose grid cells overlap the square around (x, z). */
  near(x, z, reach, out = []) {
    out.length = 0;
    const id = ++this.stamp;
    for (let i = Math.floor((x - reach) / CELL); i <= Math.floor((x + reach) / CELL); i++)
      for (let k = Math.floor((z - reach) / CELL); k <= Math.floor((z + reach) / CELL); k++) {
        const c = this.grid.get(key(i, k));
        if (!c) continue;
        for (const s of c)
          if (s.stamp !== id) {
            s.stamp = id;
            out.push(s);
          }
      }
    return out;
  }

  /**
   * Deepest-first contact of a sphere with one shape.
   * Writes the world normal to `n`; returns penetration depth or -1.
   */
  static sphereVs(s, p, r, n) {
    if (s.type === 0) {
      _l.copy(p).sub(s.c).applyQuaternion(s.iq);
      const { h } = s;
      const cx = Math.max(-h.x, Math.min(h.x, _l.x));
      const cy = Math.max(-h.y, Math.min(h.y, _l.y));
      const cz = Math.max(-h.z, Math.min(h.z, _l.z));
      const dx = _l.x - cx;
      const dy = _l.y - cy;
      const dz = _l.z - cz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > r * r) return -1;
      if (d2 > 1e-12) {
        const d = Math.sqrt(d2);
        n.set(dx / d, dy / d, dz / d).applyQuaternion(s.q);
        return r - d;
      }
      // Centre is inside: leave through the nearest face.
      const px = h.x - Math.abs(_l.x);
      const py = h.y - Math.abs(_l.y);
      const pz = h.z - Math.abs(_l.z);
      if (px <= py && px <= pz) n.set(Math.sign(_l.x) || 1, 0, 0);
      else if (py <= pz) n.set(0, Math.sign(_l.y) || 1, 0);
      else n.set(0, 0, Math.sign(_l.z) || 1);
      n.applyQuaternion(s.q);
      return r + Math.min(px, py, pz);
    }
    if (s.type === 1) {
      const dx = p.x - s.x;
      const dz = p.z - s.z;
      const rad = Math.hypot(dx, dz);
      const cy = Math.max(s.y0, Math.min(s.top, p.y));
      if (rad > s.radius + r || Math.abs(p.y - cy) > r) return -1;
      if (p.y === cy) {
        const side = s.radius - rad;
        const up = s.top - p.y;
        if (side > 0 && up < side) {
          n.set(0, 1, 0);
          return r + up;
        }
        if (rad < 1e-6) n.set(1, 0, 0);
        else n.set(dx / rad, 0, dz / rad);
        return s.radius + r - rad;
      }
      const k = rad > s.radius ? s.radius / rad : 1;
      const ex = dx * (1 - k);
      const ez = dz * (1 - k);
      const ey = p.y - cy;
      const d = Math.sqrt(ex * ex + ey * ey + ez * ez);
      if (d > r) return -1;
      n.set(ex / d, ey / d, ez / d);
      return r - d;
    }
    n.copy(p).sub(s.c);
    const d = n.length();
    if (d > s.radius + r) return -1;
    if (d < 1e-6) n.set(0, 1, 0);
    else n.divideScalar(d);
    return s.radius + r - d;
  }

  /** Highest surface below point (x, y, z): terrain, box tops, cylinders. */
  floorBelow(x, y, z, near) {
    let h = this.terrain ? this.terrain.height(x, z) : -Infinity;
    for (const s of near) {
      if (s.top > y + 0.3 || s.top <= h) continue;
      if (s.type === 0) {
        _l.set(x - s.c.x, 0, z - s.c.z).applyQuaternion(_q.copy(s.iq));
        if (Math.abs(_l.x) <= s.h.x && Math.abs(_l.z) <= s.h.z) h = s.top;
      } else if (s.type === 1) {
        if (Math.hypot(x - s.x, z - s.z) <= s.radius) h = s.top;
      }
    }
    return h;
  }

  /** Marching line-of-sight test, used for radio shadowing and camera rigs. */
  blocked(a, b, stepLen = 2) {
    const d = _v.copy(b).sub(a);
    const len = d.length();
    const steps = Math.min(200, Math.ceil(len / stepLen));
    const n = new Vector3();
    const p = new Vector3();
    const list = [];
    for (let i = 1; i < steps; i++) {
      p.copy(a).lerp(b, i / steps);
      if (this.terrain && this.terrain.height(p.x, p.z) > p.y) return i / steps;
      this.near(p.x, p.z, 0.5, list);
      for (const s of list) if (CollisionWorld.sphereVs(s, p, 0.1, n) > 0) return i / steps;
    }
    return 0;
  }
}

const _p = new Vector3();
const _n = new Vector3();
const _rw = new Vector3();
const _vp = new Vector3();
const _tan = new Vector3();
const _imp = new Vector3();
const _iq = new Quaternion();
const _wb = new Vector3();
const _fwd = new Vector3();

/**
 * Resolve every contact sphere of a body against the world.
 *
 * sphere: { r: Vector3 (body), radius, friction, restitution, roll? }
 * `roll` in 0..1 removes that share of friction along the body's heading,
 * which is how the landing gear rolls forward yet still tracks straight.
 *
 * @returns the largest approach speed seen this step (m/s)
 */
export function resolveContacts(body, spheres, world, near) {
  let hit = 0;
  let touching = 0;
  for (let k = 0; k < spheres.length; k++) {
    const s = spheres[k];
    s.touch = false;
    _rw.copy(s.r).applyQuaternion(body.quat);
    _p.copy(body.pos).add(_rw);
    const count = near.length + 1;
    for (let j = 0; j < count; j++) {
      let depth;
      if (j === 0) {
        if (!world.terrain) continue;
        const gap = _p.y - s.radius - world.terrain.height(_p.x, _p.z);
        if (gap > 0) continue;
        world.terrain.normal(_p.x, _p.z, _n);
        depth = -gap * _n.y;
      } else {
        depth = CollisionWorld.sphereVs(near[j - 1], _p, s.radius, _n);
        if (depth <= 0) continue;
      }
      touching++;
      s.touch = true;
      const rx = _rw.clone().addScaledVector(_n, -s.radius);

      _iq.copy(body.quat).invert();
      _wb.copy(rx).applyQuaternion(_iq);
      body.pointVelocity(_wb, _vp);
      const vn = _vp.dot(_n);
      if (vn < 0) {
        hit = Math.max(hit, -vn);
        const e = -vn > 0.4 ? s.restitution : 0;
        const jn = (-(1 + e) * vn) / body.invEffectiveMass(_n, rx);
        body.applyImpulse(_imp.copy(_n).multiplyScalar(jn), rx);

        body.pointVelocity(_wb, _vp);
        _tan.copy(_vp).addScaledVector(_n, -_vp.dot(_n));
        if (s.roll) {
          _fwd.set(0, 0, -1).applyQuaternion(body.quat);
          _fwd.addScaledVector(_n, -_fwd.dot(_n)).normalize();
          _tan.addScaledVector(_fwd, -_tan.dot(_fwd) * s.roll);
        }
        const vt = _tan.length();
        if (vt > 1e-5) {
          _tan.divideScalar(vt);
          const jt = Math.min(s.friction * jn, vt / body.invEffectiveMass(_tan, rx));
          body.applyImpulse(_imp.copy(_tan).multiplyScalar(-jt), rx);
        }
      }
      // Positional correction, leaving a little slop so contacts stay awake.
      const push = Math.max(0, depth - 0.002) * 0.3;
      body.pos.addScaledVector(_n, push);
      _p.addScaledVector(_n, push);
    }
  }
  body.contacts = touching;
  return hit;
}
