import { Vector3, Quaternion } from 'three';
import { expo } from './rates.js';

const DEG = Math.PI / 180;
const _u = new Vector3();
const _f = new Vector3();
const _iq = new Quaternion();
const clamp = (v, a = -1, b = 1) => Math.max(a, Math.min(b, v));

/**
 * Fixed-wing controller.
 *   manual    : sticks straight to surfaces (plus trim)
 *   rate      : body-rate damping, holds attitude when the stick is centred
 *   stabilize : sticks command bank and pitch, wings level hands off
 *   cruise    : hands off holds altitude, heading and airspeed
 */
export class PlaneController {
  constructor(plane) {
    this.plane = plane;
    this.rates = structuredClone(plane.params.rates);
    this.tune = { p: 1, i: 1, d: 1, ff: 1 };
    this.reset();
  }

  reset() {
    this.i = new Vector3();
    this.altHold = null;
    this.hdgHold = null;
    this.thrI = 0.45;
    this.altI = 0;
    this.servo = { aileron: 0, elevator: 0, rudder: 0 };
  }

  step(dt) {
    const pl = this.plane;
    const p = pl.params;
    const b = pl.body;
    const inp = pl.input;
    const S = this.servo;

    _iq.copy(b.quat).invert();
    _u.set(0, 1, 0).applyQuaternion(_iq); // world up in body axes
    const roll = Math.atan2(-_u.x, _u.y); // + right wing down
    const pitch = Math.asin(clamp(-_u.z)); // + nose up
    _f.set(0, 0, -1).applyQuaternion(b.quat);
    const heading = Math.atan2(-_f.x, -_f.z);
    this.roll = roll;
    this.pitch = pitch;

    const R = this.rates;
    const sr = expo(clamp(inp.roll), R.expo);
    const sp = expo(clamp(inp.pitch), R.expo);
    const sy = expo(clamp(inp.yaw), R.expo);
    let thr = inp.throttle;
    let ail;
    let ele;
    let rud = sy;

    if (pl.crashed || !inp.armed) {
      ail = sr;
      ele = -sp + pl.trim;
      thr = 0;
    } else if (inp.mode === 'manual') {
      ail = sr;
      ele = -sp + pl.trim;
      this.i.set(0, 0, 0);
    } else {
      let wantRoll;
      let wantPitch;
      let pr;
      let qr;
      const V = Math.max(5, pl.airspeed);
      if (inp.mode === 'rate') {
        pr = -sr * R.roll * DEG;
        qr = -sp * R.pitch * DEG;
      } else {
        wantRoll = sr * R.bank * DEG;
        wantPitch = -sp * R.climb * DEG;
        if (inp.mode === 'cruise') {
          if (Math.abs(inp.roll) > 0.04) this.hdgHold = null;
          else {
            if (this.hdgHold === null) {
              if (Math.abs(roll) < 8 * DEG) this.hdgHold = heading;
            } else {
              let e = heading - this.hdgHold;
              e = Math.atan2(Math.sin(e), Math.cos(e));
              wantRoll = clamp(e * 1.4, -0.5, 0.5);
            }
          }
          if (Math.abs(inp.pitch) > 0.04) {
            this.altHold = null;
            this.altI = 0;
          } else {
            if (this.altHold === null) this.altHold = b.pos.y;
            const vz = clamp((this.altHold - b.pos.y) * 0.6, -3, 3);
            const e = vz - b.vel.y;
            this.altI = clamp(this.altI + e * dt * 0.02, -0.2, 0.2);
            wantPitch = clamp(e * 0.07 + this.altI, -0.3, 0.35);
          }
          const vWant = p.stallSpeed * 1.35 + inp.throttle * (p.cruise * 1.5 - p.stallSpeed * 1.35);
          const ev = vWant - pl.airspeed;
          this.thrI = clamp(this.thrI + ev * dt * 0.05, 0, 1);
          thr = clamp(ev * 0.12 + this.thrI, 0, 1);
        }
        // Never let the self-levelling pull into a stall.
        if (pl.airspeed < p.stallSpeed * 1.15 && b.contacts === 0)
          wantPitch = Math.min(wantPitch, (pl.airspeed / p.stallSpeed - 1.0) * 0.6);
        pr = -(wantRoll - roll) * 5;
        const w = 9.81 / V;
        const tb = clamp(Math.tan(clamp(roll, -1.2, 1.2)), -2, 2);
        // Pitch rate and yaw rate of a coordinated turn, fed forward.
        qr = (wantPitch - pitch) * 4 + w * tb * Math.sin(roll);
        pr = clamp(pr, -4, 4);
        qr = clamp(qr, -2.5, 2.5);
      }
      const g = (p.cruise * p.cruise) / (V * V);
      const sched = clamp(g, 0.25, 2.2);
      const T = this.tune;
      const ex = qr - b.omega.x;
      const ez = pr - b.omega.z;
      const live = b.contacts > 0 ? 0 : 1;
      this.i.x = clamp(this.i.x + ex * dt * 1.6 * T.i * live, -0.6, 0.6);
      this.i.z = clamp(this.i.z + ez * dt * 1.2 * T.i * live, -0.4, 0.4);
      if (!live) this.i.multiplyScalar(1 - dt * 3);
      ele = pl.trim + (ex * p.gains.pitch * T.p + qr * p.gains.pitchFF * T.ff + this.i.x) * sched;
      ail = -(ez * p.gains.roll * T.p + pr * p.gains.rollFF * T.ff + this.i.z) * sched;
      // Rudder keeps the ball centred; stick adds on top.
      rud = clamp(sy + clamp(pl.beta * 1.2, -0.5, 0.5) + b.omega.y * 0.08 * T.d * sched);
    }

    // Servo travel: ~0.09 s for 60 deg.
    const rate = dt * 14;
    S.aileron += clamp(clamp(ail) - S.aileron, -rate, rate);
    S.elevator += clamp(clamp(ele) - S.elevator, -rate, rate);
    S.rudder += clamp(clamp(rud) - S.rudder, -rate, rate);
    pl.surf.aileron = S.aileron;
    pl.surf.elevator = S.elevator;
    pl.surf.rudder = S.rudder;
    return thr;
  }
}
