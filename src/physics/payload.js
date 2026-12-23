import { Vector3 } from 'three';
import { RHO } from './powertrain.js';
import { CollisionWorld } from './colliders.js';

const _d = new Vector3();
const _v = new Vector3();
const _a = new Vector3();
const _n = new Vector3();
const _iq = new Vector3();

/** Slung load: a point mass on a one-way spring-damper line. */
export class Payload {
  constructor({ mass = 0.3, length = 1.6, radius = 0.12, cda = 0.03 } = {}) {
    Object.assign(this, { mass, length, radius, cda });
    this.pos = new Vector3();
    this.vel = new Vector3();
    this.anchor = new Vector3(0, -0.05, 0);
    this.attached = true;
    this.tension = 0;
    this.grounded = false;
    this.hit = 0;
    // Stiff enough to look like a cord, soft enough for a 1 kHz step.
    this.k = mass * 3600;
    this.c = 2 * 0.35 * Math.sqrt(this.k * mass);
  }

  attachTo(body) {
    this.pos.copy(this.anchor).applyQuaternion(body.quat).add(body.pos);
    this.pos.y -= this.length;
    this.vel.copy(body.vel);
    this.attached = true;
  }

  step(dt, body, env) {
    _a.set(0, -9.80665 * this.mass, 0);
    this.tension = 0;
    if (this.attached) {
      _iq.copy(this.anchor).applyQuaternion(body.quat);
      _d.copy(body.pos).add(_iq).sub(this.pos);
      const L = _d.length();
      if (L > this.length) {
        _d.divideScalar(L);
        body.pointVelocity(this.anchor, _v).sub(this.vel);
        const t = Math.max(0, this.k * (L - this.length) + this.c * _v.dot(_d));
        this.tension = t;
        _a.addScaledVector(_d, t);
        body.force.addScaledVector(_d, -t);
        // Torque of the line about the centre of mass, in body axes.
        _v.copy(_d).multiplyScalar(-t);
        const q = body.quat.clone().invert();
        _v.applyQuaternion(q);
        body.torque.add(_n.crossVectors(this.anchor, _v));
      }
    }
    _v.copy(this.vel).sub(env.wind);
    _a.addScaledVector(_v, -0.5 * RHO * this.cda * _v.length());
    this.vel.addScaledVector(_a, dt / this.mass);
    this.pos.addScaledVector(this.vel, dt);

    this.grounded = false;
    if (env.world) {
      const n = _n;
      const solve = (depth) => {
        const vn = this.vel.dot(n);
        if (vn < 0) {
          this.hit = Math.max(this.hit, -vn);
          this.vel.addScaledVector(n, -vn * 1.15);
          const t = _v.copy(this.vel).addScaledVector(n, -this.vel.dot(n));
          const s = t.length();
          if (s > 1e-5) this.vel.addScaledVector(t, -Math.min(1, (0.6 * -vn) / s + 4 * dt));
        }
        this.pos.addScaledVector(n, depth);
        if (n.y > 0.7) this.grounded = true;
      };
      if (env.world.terrain) {
        const gap = this.pos.y - this.radius - env.world.terrain.height(this.pos.x, this.pos.z);
        if (gap < 0) {
          env.world.terrain.normal(this.pos.x, this.pos.z, n);
          solve(-gap * n.y);
        }
      }
      for (const s of env.near) {
        const depth = CollisionWorld.sphereVs(s, this.pos, this.radius, n);
        if (depth > 0) solve(depth);
      }
    }
  }
}
