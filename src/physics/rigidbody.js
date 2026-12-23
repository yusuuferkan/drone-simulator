import { Vector3, Quaternion } from 'three';

/**
 * Single rigid body with a diagonal inertia tensor.
 *
 * Frames follow the Three.js convention: +X right, +Y up, -Z forward.
 *   pos, vel : world frame
 *   quat     : body -> world
 *   omega    : body frame, rad/s (+x nose up, +y nose left, +z left roll)
 *
 * Forces and torques are accumulated, then consumed by `integrate(dt)`.
 */
const _a = new Vector3();
const _t = new Vector3();
const _w = new Vector3();
const _dq = new Quaternion();
const _r = new Vector3();
const _j = new Vector3();

export class RigidBody {
  constructor(mass, inertia) {
    this.mass = mass;
    this.inertia = new Vector3(...inertia);
    this.pos = new Vector3();
    this.vel = new Vector3();
    this.quat = new Quaternion();
    this.omega = new Vector3();
    this.force = new Vector3(); // world
    this.torque = new Vector3(); // body
    this.accel = new Vector3(); // last linear acceleration, world
  }

  /** Force in world axes, applied at the centre of mass. */
  addForce(f) {
    this.force.add(f);
  }

  /** Force in body axes, applied at body-frame point r. */
  addBodyForceAt(f, r) {
    this.torque.x += r.y * f.z - r.z * f.y;
    this.torque.y += r.z * f.x - r.x * f.z;
    this.torque.z += r.x * f.y - r.y * f.x;
    this.force.add(_t.copy(f).applyQuaternion(this.quat));
  }

  /** Angular acceleration at body rate w, including the gyroscopic term. */
  _alpha(w, out) {
    const I = this.inertia;
    const T = this.torque;
    out.x = (T.x - (I.z - I.y) * w.y * w.z) / I.x;
    out.y = (T.y - (I.x - I.z) * w.z * w.x) / I.y;
    out.z = (T.z - (I.y - I.x) * w.x * w.y) / I.z;
    return out;
  }

  integrate(dt) {
    // Linear: velocity Verlet under a force held constant across the step.
    _a.copy(this.force).divideScalar(this.mass);
    this.accel.copy(_a);
    this.pos.addScaledVector(this.vel, dt).addScaledVector(_a, 0.5 * dt * dt);
    this.vel.addScaledVector(_a, dt);

    // Angular: explicit midpoint, which keeps the Euler term well behaved in
    // fast tumbles. The attitude then follows the midpoint rate exactly.
    this._alpha(this.omega, _t);
    _w.copy(this.omega).addScaledVector(_t, 0.5 * dt);
    this._alpha(_w, _t);
    this.omega.addScaledVector(_t, dt);

    const rate = _w.length();
    const angle = rate * dt;
    if (angle > 1e-12) {
      const s = Math.sin(angle * 0.5) / rate;
      _dq.set(_w.x * s, _w.y * s, _w.z * s, Math.cos(angle * 0.5));
      this.quat.multiply(_dq).normalize();
    }

    this.force.set(0, 0, 0);
    this.torque.set(0, 0, 0);
  }

  /** World velocity of a body-frame point. */
  pointVelocity(rBody, out) {
    out.crossVectors(this.omega, rBody).applyQuaternion(this.quat);
    return out.add(this.vel);
  }

  /** Impulse j (world) at world offset r from the centre of mass. */
  applyImpulse(j, r) {
    this.vel.addScaledVector(j, 1 / this.mass);
    _j.crossVectors(r, j);
    _dq.copy(this.quat).invert();
    _j.applyQuaternion(_dq);
    this.omega.x += _j.x / this.inertia.x;
    this.omega.y += _j.y / this.inertia.y;
    this.omega.z += _j.z / this.inertia.z;
  }

  /** Inverse effective mass along unit direction n at world offset r. */
  invEffectiveMass(n, r) {
    _r.crossVectors(r, n);
    _dq.copy(this.quat).invert();
    _r.applyQuaternion(_dq);
    const I = this.inertia;
    return 1 / this.mass + (_r.x * _r.x) / I.x + (_r.y * _r.y) / I.y + (_r.z * _r.z) / I.z;
  }

  kineticEnergy() {
    const w = this.omega;
    const I = this.inertia;
    return (
      0.5 * this.mass * this.vel.lengthSq() +
      0.5 * (I.x * w.x * w.x + I.y * w.y * w.y + I.z * w.z * w.z)
    );
  }

  /** Angular momentum in world axes. */
  angularMomentum(out = new Vector3()) {
    return out.copy(this.omega).multiply(this.inertia).applyQuaternion(this.quat);
  }
}
