import { Vector3, Quaternion } from 'three';
import { RigidBody } from './rigidbody.js';
import { Battery, Motor, RHO } from './powertrain.js';
import { resolveContacts } from './colliders.js';
import { PlaneController } from './planecontrol.js';
import { G } from './quad.js';

const DEG = Math.PI / 180;
const _iq = new Quaternion();
const _vb = new Vector3();
const _v = new Vector3();
const _f = new Vector3();
const _w = new Vector3();

/**
 * Section coefficients over the full +-180 deg range.
 * Attached flow is a thin-airfoil line with flap effect; past the stall it
 * blends into a separated flat plate, which is what drives wing drop and spin.
 */
export function section(alpha, flap, s, out) {
  const a = alpha + s.alpha0 + s.flapEffect * flap;
  const attached = s.slope * a;
  // Trailing edge down stalls the section a little earlier.
  const edge = Math.abs(alpha + s.alpha0 * 0.5 + 0.18 * flap) - s.stall;
  const sep = 1 / (1 + Math.exp(-edge / s.softness));
  const plate = 1.05 * Math.sin(2 * (alpha + 0.3 * flap));
  const sn = Math.sin(alpha + 0.3 * flap);
  out.cl = attached * (1 - sep) + plate * sep;
  const cl = Math.max(-1.6, Math.min(1.6, attached));
  out.cd =
    (s.cd0 + 0.02 * Math.abs(flap) + s.k * cl * cl) * (1 - sep) + (0.03 + 1.75 * sn * sn) * sep;
  out.sep = sep;
  return out;
}

/** Finite-wing lift slope (Helmbold). */
export function liftSlope(ar) {
  return (2 * Math.PI * ar) / (2 + Math.sqrt(4 + ar * ar));
}

const _s = { cl: 0, cd: 0, sep: 0 };

/**
 * Strip-model aeroplane. Every panel sees its own local flow (translation,
 * body rates, downwash, slipstream), so roll and pitch damping, adverse yaw,
 * tip stall and autorotation are results, not coefficients.
 */
export class Plane {
  constructor(params) {
    this.kind = 'plane';
    this.params = params;
    const p = params;
    this.body = new RigidBody(p.mass, p.inertia);
    this.battery = new Battery(p.battery);
    this.motor = new Motor(p.motor);
    this.motors = [this.motor];
    this.spheres = p.contacts.map((c) => ({
      restitution: 0.12,
      friction: 0.6,
      ...c,
      r: new Vector3(...c.r),
    }));
    this._build();
    this.input = { roll: 0, pitch: 0, yaw: 0, throttle: 0, armed: false, mode: 'stabilize', cam: 0 };
    this.surf = { aileron: 0, elevator: 0, rudder: 0 }; // -1..1
    this.trim = 0;
    this.control = new PlaneController(this);
    this.crashed = false;
    this.lastHit = 0;
    this.tick = 0;
    this.stall = 0;
    this.alpha = 0;
    this.beta = 0;
    this.airspeed = 0;
    this.downwash = 0;
    this.solveTrim();
  }

  _build() {
    const p = this.params;
    const W = p.wing;
    const ar = (W.span * W.span) / (W.span * W.chord);
    const slope = liftSlope(ar);
    const wingSec = {
      slope,
      alpha0: W.alpha0 * DEG,
      flapEffect: 0,
      stall: W.stall * DEG,
      softness: 1.3 * DEG,
      cd0: W.cd0,
      k: 1 / (Math.PI * W.oswald * ar),
    };
    this.ar = ar;
    this.area = W.span * W.chord;
    this.panels = [];
    const nHalf = 4;
    for (const side of [-1, 1]) {
      for (let i = 0; i < nHalf; i++) {
        const y = ((i + 0.5) / nHalf) * (W.span / 2);
        const outer = i >= nHalf - W.controlPanels;
        const dih = W.dihedral * DEG;
        this.panels.push({
          group: 'wing',
          r: new Vector3(side * y, W.height + y * Math.sin(dih), W.z + y * Math.tan(W.sweep * DEG)),
          n: new Vector3(-side * Math.sin(dih), Math.cos(dih), 0),
          area: this.area / (2 * nHalf),
          incidence: (W.incidence - W.washout * ((i + 0.5) / nHalf)) * DEG,
          sec: { ...wingSec, flapEffect: outer ? 0.45 : 0 },
          chord: W.chord,
          cm0: W.cm0,
          // Trailing edge down raises lift: right roll needs the left one down.
          ctl: outer ? (p.elevon ? { aileron: -side, elevator: -1 } : { aileron: -side }) : null,
          throw: W.throw * DEG,
        });
      }
    }
    const surf = (S, n, ctl, group) => {
      const sar = S.ar;
      return {
        group,
        n,
        area: S.area,
        incidence: (S.incidence || 0) * DEG,
        chord: Math.sqrt(S.area / sar),
        cm0: 0,
        ctl,
        throw: (S.throw || 0) * DEG,
        sec: {
          slope: liftSlope(sar),
          alpha0: 0,
          flapEffect: S.throw ? 0.55 : 0,
          stall: 17 * DEG,
          softness: 1.6 * DEG,
          cd0: 0.012,
          k: 1 / (Math.PI * 0.8 * sar),
        },
      };
    };
    if (p.tail)
      for (const side of [-1, 1])
        this.panels.push({
          ...surf(p.tail, new Vector3(0, 1, 0), { elevator: -1 }, 'tail'),
          r: new Vector3(side * p.tail.span * 0.25, p.tail.height, p.tail.z),
          area: p.tail.area / 2,
        });
    for (const f of p.fins)
      this.panels.push({
        ...surf(f, new Vector3(1, 0, 0), f.throw ? { rudder: 1 } : null, 'fin'),
        r: new Vector3(f.x || 0, f.height, f.z),
      });
  }

  /** Elevator offset that zeroes the pitching moment in level cruise. */
  solveTrim() {
    const p = this.params;
    const b = this.body;
    const env = { wind: new Vector3() };
    const V = p.cruise;
    let lo = -1;
    let hi = 1;
    const balance = (trim) => {
      let a0 = -4 * DEG;
      let a1 = 14 * DEG;
      let m = 0;
      for (let i = 0; i < 30; i++) {
        const a = (a0 + a1) / 2;
        b.quat.identity();
        b.vel.set(0, -Math.sin(a) * V, -Math.cos(a) * V);
        b.omega.set(0, 0, 0);
        b.force.set(0, 0, 0);
        b.torque.set(0, 0, 0);
        this.surf.elevator = trim;
        this.surf.aileron = this.surf.rudder = 0;
        this.motor.thrust = 0;
        this.downwash = this._steadyDownwash(a);
        this.aero(env);
        const lift = b.force.y * Math.cos(a) - b.force.z * Math.sin(a);
        m = b.torque.x;
        this.trimAlpha = a;
        if (lift > p.mass * G) a1 = a;
        else a0 = a;
      }
      return m;
    };
    for (let i = 0; i < 30; i++) {
      const mid = (lo + hi) / 2;
      if (balance(mid) > 0) hi = mid;
      else lo = mid;
    }
    this.trim = (lo + hi) / 2;
    b.force.set(0, 0, 0);
    b.torque.set(0, 0, 0);
    b.vel.set(0, 0, 0);
    this.surf.elevator = 0;
    this.downwash = 0;
  }

  _steadyDownwash(alpha) {
    const w = this.panels[0];
    const cl = w.sec.slope * (alpha + w.incidence + w.sec.alpha0);
    return (1.6 * cl) / (Math.PI * this.ar);
  }

  reset(pos, yaw = 0, speed = 0) {
    const b = this.body;
    b.pos.copy(pos);
    b.quat.setFromAxisAngle(new Vector3(0, 1, 0), yaw);
    b.omega.set(0, 0, 0);
    b.vel.set(0, 0, -speed).applyQuaternion(b.quat);
    this.motor.omega = 0;
    this.motor.thrust = 0;
    const endless = this.battery.endless;
    this.battery = new Battery(this.params.battery);
    this.battery.endless = endless;
    this.crashed = false;
    this.lastHit = 0;
    this.downwash = 0;
    this.surf.aileron = this.surf.elevator = this.surf.rudder = 0;
    this.control.reset();
  }

  /** Accumulate aerodynamic forces for the current state. */
  aero(env) {
    const b = this.body;
    const p = this.params;
    _iq.copy(b.quat).invert();
    _vb.copy(b.vel).sub(env.wind).applyQuaternion(_iq);
    const V = _vb.length();
    this.airspeed = V;
    this.alpha = V > 1 ? Math.atan2(-_vb.y, -_vb.z) : 0;
    this.beta = V > 1 ? Math.asin(Math.max(-1, Math.min(1, _vb.x / V))) : 0;

    // Slipstream over the tail from the actuator disc.
    const vj = -_vb.z;
    const slip =
      Math.sqrt(Math.max(0, vj * vj + (2 * Math.max(0, this.motor.thrust)) / (RHO * this.motor.area))) -
      Math.max(0, vj);

    let wingCl = 0;
    let sep = 0;
    let wings = 0;
    for (const q of this.panels) {
      const r = q.r;
      _v.crossVectors(b.omega, r).add(_vb);
      let fwd = -_v.z;
      if (q.group !== 'wing') fwd += slip * p.slipstream;
      const nrm = _v.dot(q.n);
      const u2 = fwd * fwd + nrm * nrm;
      if (u2 < 0.01) continue;
      const u = Math.sqrt(u2);
      let flow = Math.atan2(-nrm, fwd);
      if (q.group === 'tail') flow -= this.downwash;
      const alpha = flow + q.incidence;
      let flap = 0;
      if (q.ctl) {
        const c = q.ctl;
        if (c.aileron) flap += c.aileron * this.surf.aileron;
        if (c.elevator) flap += c.elevator * this.surf.elevator;
        if (c.rudder) flap += c.rudder * this.surf.rudder;
        flap = Math.max(-1, Math.min(1, flap)) * q.throw;
      }
      section(alpha, flap, q.sec, _s);
      if (q.group === 'wing') {
        wingCl += _s.cl;
        sep += _s.sep;
        wings++;
      }
      const qS = 0.5 * RHO * u2 * q.area;
      const L = qS * _s.cl;
      const D = qS * _s.cd;
      const ca = fwd / u;
      const sa = -nrm / u;
      // Lift is normal to the local flow, drag along it.
      const fn = L * ca + D * sa;
      const ff = L * sa - D * ca;
      _f.copy(q.n).multiplyScalar(fn);
      _f.z -= ff;
      b.addBodyForceAt(_f, r);
      if (q.cm0) b.torque.x += qS * q.chord * q.cm0 * (1 - _s.sep);
    }
    if (wings) {
      this.wingCl = wingCl / wings;
      this.stall = sep / wings;
    }
    // Fuselage: parasite drag plus side area.
    const s = 0.5 * RHO * V;
    _f.set(-s * p.cda[0] * _vb.x, -s * p.cda[1] * _vb.y, -s * p.cda[2] * _vb.z);
    b.addForce(_f.applyQuaternion(b.quat));
  }

  step(dt, env) {
    const { body: b, params: p } = this;
    this.tick++;
    const thr = this.control.step(dt, env);

    this.aero(env);
    const dw = (1.6 * (this.wingCl || 0)) / (Math.PI * this.ar);
    const lag = Math.max(0.01, (p.tail ? p.tail.z : 0.3) / Math.max(3, this.airspeed));
    this.downwash += (dw - this.downwash) * Math.min(1, dt / lag);

    const m = this.motor;
    const amps = m.step(thr, this.battery.voltage, -_vb.z, 1, dt);
    this.battery.step(amps + p.avionicsCurrent, dt);
    this.amps = amps;
    _f.set(0, m.thrust * Math.sin(p.thrustLine[2] * DEG), -m.thrust);
    b.addBodyForceAt(_f, _w.set(0, p.thrustLine[0], p.thrustLine[1]));
    b.torque.z += p.propSpin * m.shaftTorque;

    b.force.y -= b.mass * G;
    b.integrate(dt);

    if (env.world) {
      const hit = resolveContacts(b, this.spheres, env.world, env.near);
      if (hit > this.lastHit) this.lastHit = hit;
      if (hit > p.crashSpeed && env.fragile) this.crashed = true;
    }
  }

  get rpm() {
    return [(this.motor.omega * 60) / (2 * Math.PI)];
  }
}
