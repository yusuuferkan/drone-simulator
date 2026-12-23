import { Vector3, Quaternion } from 'three';
import { rateCurve, throttleCurve, expo } from './rates.js';

const DEG = Math.PI / 180;
const _d = new Vector3();
const _iq = new Quaternion();
const _fwd = new Vector3();
const _a = new Vector3();
const _spd = new Vector3();
const G = 9.80665;

/**
 * Flight controller running at the physics rate.
 *
 *   acro    : sticks command body rates
 *   angle   : sticks command tilt, self levelling
 *   horizon : angle near centre, blends into full acro at the stick ends
 *   hold    : sticks command ground velocity; hands off = position hold
 *
 * All modes end in the same rate PID and X mixer. Loop gains are derived from
 * the airframe (arm, inertia, thrust slope) so edited aircraft stay flyable;
 * `tune` then scales P/I/D/feed-forward around that baseline.
 */
export class QuadController {
  constructor(quad) {
    this.quad = quad;
    const p = quad.params;
    this.rates = structuredClone(p.rates);
    this.tune = { p: 1, i: 1, d: 1, ff: 1 };
    this.angleLimit = p.angleLimit;
    this.throttleMid = 0.5;
    this.throttleExpo = 0;
    this.out = [0, 0, 0, 0];
    this.set = new Vector3();
    this._gains();
    this.reset();
  }

  _gains() {
    const q = this.quad;
    const p = q.params;
    const w = q.hoverOmega(p.mass);
    const m = q.motors[0];
    // d(thrust)/d(duty) at hover, for one rotor. The motor constant is what
    // limits bandwidth, so the crossover sits just under its corner.
    const v0 = p.battery.cells * 3.8;
    const slope = (v0 * m.ke) / (m.ke * m.ke + 2 * p.motor.kQ * w * p.motor.resistance);
    const dT = 2 * p.motor.kT * w * slope;
    const dQ = 2 * p.motor.kQ * w * slope + (m.ke * v0) / p.motor.resistance / 6;
    this.eff = new Vector3(
      (4 * p.arm[2] * dT) / p.inertia[0],
      (4 * dQ) / p.inertia[1],
      (4 * p.arm[0] * dT) / p.inertia[2],
    );
    this.hoverW = w;
    this.motorTau = p.motor.inertia / ((m.ke * m.ke) / p.motor.resistance + 2 * p.motor.kQ * w);
  }

  reset() {
    this.i = new Vector3();
    this.lastGyro = new Vector3();
    this.gyro = new Vector3();
    this.dTerm = new Vector3();
    this.lastSet = new Vector3();
    this.hold = null;
    this.velI = new Vector3();
    this.velSp = new Vector3();
    this.landed = true;
    this.set.set(0, 0, 0);
  }

  /** Body-rate demand that brings the up axis onto a tilted target. */
  _level(rollAngle, pitchAngle, gain, out) {
    const b = this.quad.body;
    _fwd.set(0, 0, -1).applyQuaternion(b.quat);
    if (Math.hypot(_fwd.x, _fwd.z) < 0.05) _fwd.set(0, -Math.sign(_fwd.y), 0).applyQuaternion(b.quat);
    const h = Math.hypot(_fwd.x, _fwd.z) || 1;
    const fx = _fwd.x / h;
    const fz = _fwd.z / h;
    // Heading frame: forward (fx,fz), right (-fz,fx).
    const tr = Math.tan(rollAngle);
    const tf = Math.tan(-pitchAngle);
    _d.set(fx * tf - fz * tr, 1, fz * tf + fx * tr).normalize();
    this._pointUp(_d, gain, out);
  }

  _pointUp(dirWorld, gain, out) {
    _iq.copy(this.quad.body.quat).invert();
    _d.copy(dirWorld).applyQuaternion(_iq);
    let ex = _d.z;
    let ez = -_d.x;
    const s = Math.hypot(ex, ez);
    const ang = Math.atan2(s, _d.y);
    if (s < 1e-4) {
      ex = 0;
      ez = _d.y < 0 ? 1 : 0;
    } else {
      ex /= s;
      ez /= s;
    }
    const cap = 9;
    const rate = Math.min(cap, ang * gain);
    out.x = ex * rate;
    out.z = ez * rate;
    out.y = 0;
  }

  step(dt, env) {
    const q = this.quad;
    const inp = q.input;
    const b = q.body;
    const out = this.out;

    if (!inp.armed || q.crashed) {
      this.reset();
      out[0] = out[1] = out[2] = out[3] = 0;
      return out;
    }

    let mode = inp.mode;
    let thr = throttleCurve(inp.throttle, this.throttleMid, this.throttleExpo);
    const sp = this.set;
    const R = this.rates;
    const ry = -rateCurve(inp.yaw, R.yaw) * DEG;

    if (mode === 'hold') {
      thr = this._hold(dt, env, sp);
    } else {
      sp.set(-rateCurve(inp.pitch, R.pitch) * DEG, ry, -rateCurve(inp.roll, R.roll) * DEG);
      if (mode === 'angle' || mode === 'horizon') {
        const lim = this.angleLimit * DEG;
        this._level(expo(inp.roll, 0.3) * lim, -expo(inp.pitch, 0.3) * lim, 7, _a);
        // Yaw turns about the world vertical while levelled.
        _iq.copy(b.quat).invert();
        _d.set(0, ry, 0).applyQuaternion(_iq);
        if (mode === 'angle') sp.copy(_a).add(_d);
        else {
          const defl = Math.max(Math.abs(inp.roll), Math.abs(inp.pitch));
          const lvl = Math.max(0, 1 - defl / 0.7);
          sp.multiplyScalar(1 - lvl).addScaledVector(_a.add(_d), lvl);
        }
      }
    }

    // --- rate PID ---
    const k = 1 - Math.exp(-2 * Math.PI * 180 * dt);
    this.gyro.addScaledVector(_a.copy(b.omega).sub(this.gyro), k);
    const kd = 1 - Math.exp(-2 * Math.PI * 90 * dt);
    _a.copy(this.gyro).sub(this.lastGyro).divideScalar(dt);
    this.dTerm.addScaledVector(_a.sub(this.dTerm), kd);
    this.lastGyro.copy(this.gyro);

    // Rotor speed schedules the gain: thrust slope grows with rpm.
    let wAvg = 0;
    for (const m of q.motors) wAvg += m.omega * 0.25;
    const sched = Math.max(0.3, Math.min(1.6, this.hoverW / Math.max(1, wAvg)));

    const wc = q.params.bandwidth;
    const tau = this.motorTau;
    const T = this.tune;
    const axes = ['x', 'y', 'z'];
    const cmd = _spd;
    for (const ax of axes) {
      const isYaw = ax === 'y';
      const w = isYaw ? wc * 0.85 : wc;
      const err = sp[ax] - this.gyro[ax];
      const kp = (w / this.eff[ax]) * sched;
      const dsp = (sp[ax] - this.lastSet[ax]) / dt;
      // Integrate only near the target, so stick snaps do not wind it up.
      const band = 0.4 + 0.15 * Math.abs(sp[ax]);
      const relax = 1 / (1 + (err * err) / (band * band));
      this.i[ax] += err * dt * w * 0.22 * T.i * relax;
      const iLim = 0.18 / Math.max(1e-6, kp);
      this.i[ax] = Math.max(-iLim, Math.min(iLim, this.i[ax]));
      let u = kp * (err * T.p + this.i[ax]);
      u -= kp * this.dTerm[ax] * tau * (isYaw ? 0.1 : 0.95) * T.d;
      u += (Math.max(-900, Math.min(900, dsp)) / this.eff[ax]) * sched * (isYaw ? 0.1 : 0.2) * T.ff;
      cmd[ax] = u;
    }
    this.lastSet.copy(sp);

    // --- X mixer with airmode ---
    const cy = Math.max(-0.35, Math.min(0.35, cmd.y));
    const r0 = cmd.x - cmd.z + cy;
    const r1 = cmd.x + cmd.z - cy;
    const r2 = -cmd.x - cmd.z - cy;
    const r3 = -cmd.x + cmd.z + cy;
    const hi = Math.max(r0, r1, r2, r3);
    const lo = Math.min(r0, r1, r2, r3);
    const idle = q.params.idle;
    const room = 1 - idle;
    const scale = hi - lo > room ? room / (hi - lo) : 1;
    let base = idle + thr * room;
    if (this.landed && mode === 'hold') {
      out[0] = out[1] = out[2] = out[3] = idle;
      this.i.set(0, 0, 0);
      return out;
    }
    // Slide the whole mix instead of clipping one side, so attitude authority
    // survives at zero and full throttle. On the ground at idle, keep quiet.
    if (thr < 0.02 && b.contacts > 0 && mode !== 'hold') {
      this.i.set(0, 0, 0);
      out[0] = out[1] = out[2] = out[3] = idle;
      return out;
    }
    base = Math.min(base, 1 - hi * scale);
    base = Math.max(base, idle - lo * scale);
    out[0] = base + r0 * scale;
    out[1] = base + r1 * scale;
    out[2] = base + r2 * scale;
    out[3] = base + r3 * scale;
    for (let n = 0; n < 4; n++) out[n] = Math.max(0, Math.min(1, out[n]));
    return out;
  }

  /** Velocity / position loops. Writes the rate setpoint, returns throttle. */
  _hold(dt, env, sp) {
    const q = this.quad;
    const inp = q.input;
    const b = q.body;
    const H = q.params.hold;
    const prof = H.profiles[inp.profile || 'normal'] || H.profiles.normal;

    _fwd.set(0, 0, -1).applyQuaternion(b.quat);
    const h = Math.hypot(_fwd.x, _fwd.z) || 1;
    const fx = _fwd.x / h;
    const fz = _fwd.z / h;

    const climb = (inp.throttle - 0.5) * 2;
    const dz = (v, d = 0.06) => (Math.abs(v) < d ? 0 : (v - Math.sign(v) * d) / (1 - d));
    const c = dz(climb);
    const ix = expo(dz(inp.roll, 0.03), 0.4);
    const iz = expo(dz(inp.pitch, 0.03), 0.4);

    if (this.landed) {
      if (c > 0.12) {
        this.landed = false;
        this.hold = b.pos.clone();
        this.velI.set(0, 0, 0);
      } else {
        sp.set(0, 0, 0);
        return 0;
      }
    } else if (b.contacts > 0 && c < -0.5 && b.vel.length() < 0.35) {
      this.landed = true;
      return 0;
    }

    // Velocity target, slewed for the soft starts of a camera platform.
    const vx = (fx * iz - fz * ix) * prof.speed;
    const vz = (fz * iz + fx * ix) * prof.speed;
    const vy = c > 0 ? c * prof.climb : c * prof.sink;
    const target = _a.set(vx, vy, vz);
    if (inp.velocity) target.copy(inp.velocity);
    const dv = target.sub(this.velSp);
    const lim = prof.accel * dt;
    const l = dv.length();
    if (l > lim) dv.multiplyScalar(lim / l);
    this.velSp.add(dv);

    if (!this.hold) this.hold = b.pos.clone();
    const flat = Math.hypot(this.velSp.x, this.velSp.z);
    const P = this.hold;
    if (flat > 0.05 || Math.hypot(b.vel.x, b.vel.z) > 2.5) {
      P.x = b.pos.x;
      P.z = b.pos.z;
    }
    if (Math.abs(this.velSp.y) > 0.03 || Math.abs(b.vel.y) > 1.2) P.y = b.pos.y;

    const ex = this.velSp.x + (P.x - b.pos.x) * 1.1 - b.vel.x;
    const ey = this.velSp.y + (P.y - b.pos.y) * 1.8 - b.vel.y;
    const ez = this.velSp.z + (P.z - b.pos.z) * 1.1 - b.vel.z;
    const I = this.velI;
    I.x = Math.max(-5, Math.min(5, I.x + ex * dt * 0.9));
    I.y = Math.max(-6, Math.min(6, I.y + ey * dt * 2.2));
    I.z = Math.max(-5, Math.min(5, I.z + ez * dt * 0.9));

    let ax = ex * 2.4 + I.x;
    let az = ez * 2.4 + I.z;
    const ay = Math.max(-6, Math.min(8, ey * 4.5 + I.y));
    const up = G + ay;
    const tiltMax = Math.tan(prof.tilt * DEG) * up;
    const lat = Math.hypot(ax, az);
    if (lat > tiltMax) {
      ax *= tiltMax / lat;
      az *= tiltMax / lat;
    }
    _d.set(ax, up, az);
    const f = _d.length();
    const dir = _d.normalize().clone();
    this._pointUp(dir, 6.5, sp);
    const yawRate = inp.yawRate !== undefined ? inp.yawRate : -expo(dz(inp.yaw, 0.03), 0.4) * prof.yaw * DEG;
    this.yawSp = (this.yawSp || 0) + (yawRate - (this.yawSp || 0)) * Math.min(1, dt / prof.yawTau);
    _iq.copy(b.quat).invert();
    _d.set(0, this.yawSp, 0).applyQuaternion(_iq);
    sp.add(_d);

    // Thrust along the current axis, inverted through the motor model.
    _d.set(0, 1, 0).applyQuaternion(b.quat);
    const align = Math.max(0.5, _d.dot(dir));
    const w = Math.sqrt((q.params.mass * f) / align / (4 * q.params.motor.kT));
    const duty = q.dutyFor(w);
    return Math.max(0, Math.min(1, (duty - q.params.idle) / (1 - q.params.idle)));
  }
}
