import { Vector3, Quaternion } from 'three';
import { RigidBody } from './rigidbody.js';
import { Battery, Motor, RHO } from './powertrain.js';
import { ColoredNoise, mulberry32 } from './noise.js';
import { resolveContacts } from './colliders.js';
import { QuadController } from './quadcontrol.js';

export const G = 9.80665;

const _vb = new Vector3();
const _iq = new Quaternion();
const _f = new Vector3();
const _w = new Vector3();
const _up = new Vector3();
const _pt = new Vector3();

/** Rotor spin directions (+1 = counter-clockwise from above), FL FR RL RR. */
export const SPIN = [-1, 1, 1, -1];

export class Quad {
  constructor(params) {
    this.kind = 'quad';
    this.params = params;
    const p = params;
    this.body = new RigidBody(p.mass, p.inertia);
    this.battery = new Battery(p.battery);
    this.motors = SPIN.map(() => new Motor(p.motor));
    this.arms = [
      new Vector3(-p.arm[0], p.arm[1], -p.arm[2]),
      new Vector3(p.arm[0], p.arm[1], -p.arm[2]),
      new Vector3(-p.arm[0], p.arm[1], p.arm[2]),
      new Vector3(p.arm[0], p.arm[1], p.arm[2]),
    ];
    this.spheres = [
      ...this.arms.map((a) => ({
        r: a.clone(),
        radius: p.motor.radius * 0.55,
        friction: 0.55,
        restitution: 0.32,
      })),
      { r: new Vector3(0, 0, 0), radius: p.hullRadius, friction: 0.5, restitution: 0.25 },
    ];
    if (p.legs)
      for (const x of [-1, 1])
        for (const z of [-1, 1])
          this.spheres.push({
            r: new Vector3(x * p.arm[0] * 0.75, -p.legs, z * p.arm[2] * 0.75),
            radius: 0.012,
            friction: 0.9,
            restitution: 0.05,
          });
    const rand = mulberry32(11);
    this.washNoise = SPIN.map(() => new ColoredNoise(rand, 14));
    this.ground = [1, 1, 1, 1];
    this.wash = 0;
    this.payload = null;
    this.input = { roll: 0, pitch: 0, yaw: 0, throttle: 0, armed: false, mode: 'acro', cam: 0 };
    this.crashed = false;
    this.lastHit = 0;
    this.tick = 0;
    this.control = new QuadController(this);
    this.duty = [0, 0, 0, 0];
  }

  reset(pos, yaw = 0) {
    const b = this.body;
    b.pos.copy(pos);
    b.vel.set(0, 0, 0);
    b.omega.set(0, 0, 0);
    b.quat.setFromAxisAngle(new Vector3(0, 1, 0), yaw);
    for (const m of this.motors) {
      m.omega = 0;
      m.thrust = 0;
    }
    const endless = this.battery.endless;
    this.battery = new Battery(this.params.battery);
    this.battery.endless = endless;
    this.crashed = false;
    this.lastHit = 0;
    this.wash = 0;
    this.control.reset();
  }

  /** Rotor speed that carries the current weight. */
  hoverOmega(mass = this.body.mass) {
    return Math.sqrt((mass * G) / (4 * this.params.motor.kT));
  }

  /** ESC duty that holds rotor speed w at the present battery voltage. */
  dutyFor(w) {
    const m = this.motors[0];
    const p = m.p;
    const i = (p.kQ * w * w) / m.ke + p.noLoad;
    return (w * m.ke + i * p.resistance) / this.battery.voltage;
  }

  hoverDuty(mass) {
    return this.dutyFor(this.hoverOmega(mass));
  }

  step(dt, env) {
    const { body, params: p, motors } = this;
    this.tick++;

    // Air-relative velocity in body axes.
    _iq.copy(body.quat).invert();
    _w.copy(body.vel).sub(env.wind);
    _vb.copy(_w).applyQuaternion(_iq);
    this.airspeed = _w.length();

    const duty = this.control.step(dt, env);
    this.duty = duty;

    // Ground effect: refreshed at 250 Hz, felt per rotor.
    if (env.world && this.tick % 4 === 0) {
      _up.set(0, 1, 0).applyQuaternion(body.quat);
      for (let k = 0; k < 4; k++) {
        let g = 1;
        if (_up.y > 0.3) {
          _pt.copy(this.arms[k]).applyQuaternion(body.quat).add(body.pos);
          const h = _pt.y - env.world.floorBelow(_pt.x, _pt.y, _pt.z, env.near);
          const R = p.motor.radius;
          if (h < R * 8) {
            // Cheeseman-Bennett with an enlarged radius for the rotor group.
            const x = (1.35 * R) / (4 * Math.max(h, R * 0.7));
            g = Math.min(1.28, 1 / (1 - x * x));
          }
        }
        this.ground[k] = g;
      }
    }

    // Prop wash: sinking into the wake at 0.4..1.8 induced velocities.
    let vi = 0;
    for (const m of motors) vi += m.inducedVelocity() * 0.25;
    const lateral = Math.hypot(_vb.x, _vb.z);
    let target = 0;
    if (vi > 0.5) {
      const sink = -_vb.y / vi;
      const inWake = Math.max(0, 1 - Math.abs(sink - 1.1) / 0.8);
      target = inWake * Math.max(0, 1 - lateral / (2.2 * vi));
    }
    this.wash += (target - this.wash) * Math.min(1, dt / 0.08);

    let amps = 0;
    let gyro = 0;
    for (let k = 0; k < 4; k++) {
      const m = motors[k];
      const r = this.arms[k];
      const wNoise = this.washNoise[k].step(dt);
      const gain = this.ground[k] * (1 - this.wash * (0.14 + 0.13 * wNoise * p.washGain));
      // Rotor hub velocity including body rates.
      const vax = _vb.y + (body.omega.z * r.x - body.omega.x * r.z);
      amps += m.step(duty[k], this.battery.voltage, vax, Math.max(0.2, gain), dt);

      // Thrust, H-force (in-plane rotor drag) and drive reaction.
      const hx = _vb.x + body.omega.y * r.z;
      const hz = _vb.z - body.omega.y * r.x;
      const kh = p.rotorDrag * m.omega;
      _f.set(-kh * hx, m.thrust, -kh * hz);
      body.addBodyForceAt(_f, r);
      body.torque.y -= SPIN[k] * m.shaftTorque;
      gyro += SPIN[k] * p.motor.inertia * m.omega;
    }
    this.battery.step(amps + p.avionicsCurrent, dt);
    this.amps = amps;

    // Gyroscopic torque of the net rotor momentum: -omega x H.
    body.torque.x += body.omega.z * gyro;
    body.torque.z -= body.omega.x * gyro;

    // Quadratic airframe drag, per axis so a flat belly brakes harder.
    const s = 0.5 * RHO * _vb.length();
    _f.set(-s * p.cda[0] * _vb.x, -s * p.cda[1] * _vb.y, -s * p.cda[2] * _vb.z);
    body.torque.x += _f.z * p.cpHeight;
    body.torque.z -= _f.x * p.cpHeight;
    body.addForce(_f.applyQuaternion(body.quat));
    const o = body.omega;
    const d = p.angularDrag * o.length();
    body.torque.x -= d * o.x;
    body.torque.y -= d * o.y;
    body.torque.z -= d * o.z;

    body.force.y -= body.mass * G;
    if (this.payload) this.payload.step(dt, body, env);
    body.integrate(dt);

    if (env.world) {
      const hit = resolveContacts(body, this.spheres, env.world, env.near);
      if (hit > this.lastHit) this.lastHit = hit;
      if (hit > p.crashSpeed && env.fragile) this.crashed = true;
    }
  }

  get rpm() {
    return this.motors.map((m) => (m.omega * 60) / (2 * Math.PI));
  }
}
