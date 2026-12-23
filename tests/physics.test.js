import { describe, it, expect } from 'vitest';
import { Vector3, Quaternion } from 'three';
import { RigidBody } from '../src/physics/rigidbody.js';
import { Battery, Motor } from '../src/physics/powertrain.js';
import { createAircraft, AIRFRAMES } from '../src/physics/aircraft.js';
import { rateCurve, throttleCurve, RATE_PRESETS } from '../src/physics/rates.js';
import { CollisionWorld, Heightfield, resolveContacts } from '../src/physics/colliders.js';
import { Payload } from '../src/physics/payload.js';

const DT = 1 / 1000;
const DEG = Math.PI / 180;
const G = 9.80665;
const sky = () => ({ wind: new Vector3(), near: [], world: null, fragile: false });
const run = (a, env, seconds, each) => {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) {
    a.step(DT, env);
    each?.(i * DT);
  }
};
const flat = (size = 400) => new CollisionWorld(new Heightfield(new Float32Array(4), 2, size));

describe('rigid body', () => {
  it('follows the ballistic parabola', () => {
    const b = new RigidBody(2, [0.01, 0.01, 0.01]);
    b.vel.set(3, 8, -5);
    for (let i = 0; i < 2000; i++) {
      b.force.set(0, -G * b.mass, 0);
      b.integrate(DT);
    }
    expect(b.pos.x).toBeCloseTo(6, 6);
    expect(b.pos.y).toBeCloseTo(16 - 0.5 * G * 4, 6);
    expect(b.pos.z).toBeCloseTo(-10, 6);
  });

  it('conserves energy and angular momentum in a torque-free tumble', () => {
    const b = new RigidBody(0.7, [0.0036, 0.0061, 0.0031]);
    b.omega.set(14, 3, 9); // about 970 deg/s, near-unstable axis mix
    const e0 = b.kineticEnergy();
    const h0 = b.angularMomentum();
    for (let i = 0; i < 10000; i++) b.integrate(DT);
    expect(Math.abs(b.kineticEnergy() / e0 - 1)).toBeLessThan(2e-3);
    expect(b.angularMomentum().distanceTo(h0) / h0.length()).toBeLessThan(5e-3);
    expect(b.quat.length()).toBeCloseTo(1, 9);
  });

  it('exchanges linear and angular momentum consistently through impulses', () => {
    const b = new RigidBody(1.5, [0.02, 0.03, 0.01]);
    b.quat.set(0.2, 0.3, -0.1, 0.9).normalize();
    const r = new Vector3(0.1, -0.05, 0.2);
    const j = new Vector3(0.4, 1.2, -0.7);
    b.applyImpulse(j, r);
    expect(b.vel.clone().multiplyScalar(b.mass).distanceTo(j)).toBeLessThan(1e-12);
    expect(b.angularMomentum().distanceTo(new Vector3().crossVectors(r, j))).toBeLessThan(1e-12);
  });
});

describe('powertrain', () => {
  const p = AIRFRAMES.swift.motor;

  it('spools with a realistic lag and settles below no-load speed', () => {
    const m = new Motor(p);
    const V = 22;
    let t63 = 0;
    const trace = [];
    for (let i = 0; i < 600; i++) {
      m.step(0.6, V, 0, 1, DT);
      trace.push(m.omega);
    }
    const end = trace.at(-1);
    t63 = trace.findIndex((w) => w > 0.632 * end) * DT;
    expect(t63).toBeGreaterThan(0.006);
    expect(t63).toBeLessThan(0.055); // from standstill, ESC current limited
    expect(end).toBeLessThan((0.6 * V) / m.ke);
  });

  it('balances electrical, copper and shaft power at steady state', () => {
    const m = new Motor(p);
    let amps = 0;
    for (let i = 0; i < 1500; i++) amps = m.step(0.7, 22, 0, 1, DT);
    const electrical = 0.7 * 22 * m.current;
    const copper = m.current ** 2 * p.resistance;
    const shaft = (m.airTorque + m.ke * p.noLoad) * m.omega;
    expect(electrical).toBeCloseTo(copper + shaft, 1);
    expect(amps).toBeGreaterThan(0);
  });

  it('loses thrust with climb speed', () => {
    const at = (axial) => {
      const m = new Motor(p);
      for (let i = 0; i < 800; i++) m.step(0.5, 22, axial, 1, DT);
      return m.thrust;
    };
    expect(at(15)).toBeLessThan(at(0) * 0.9);
    expect(at(30)).toBeLessThan(at(15));
  });

  it('sags under load and recovers', () => {
    const b = new Battery(AIRFRAMES.swift.battery);
    const rest = b.voltage;
    for (let i = 0; i < 100; i++) b.step(120, DT);
    expect(rest - b.voltage).toBeGreaterThan(1.5);
    for (let i = 0; i < 100; i++) b.step(0, DT);
    expect(b.voltage).toBeGreaterThan(rest - 0.1);
    expect(b.used).toBeCloseTo((120 * 0.1) / 3600, 3);
  });
});

describe('quadcopters', () => {
  for (const id of ['swift', 'heron']) {
    it(`${id}: hover thrust equals weight`, () => {
      const q = createAircraft(id);
      const env = sky();
      q.reset(new Vector3(0, 100, 0));
      q.input.armed = true;
      q.input.mode = 'angle';
      let I = 0;
      run(q, env, 6, () => {
        const e = -q.body.vel.y;
        I += e * DT * 0.2;
        q.input.throttle = Math.max(0, Math.min(1, (q.hoverDuty() - q.params.idle) / (1 - q.params.idle) + e * 0.05 + I));
      });
      const T = q.motors.reduce((s, m) => s + m.thrust, 0);
      expect(T / (q.params.mass * G)).toBeCloseTo(1, 1);
      expect(Math.abs(q.body.vel.y)).toBeLessThan(0.1);
      expect(q.motors[0].omega / q.hoverOmega()).toBeCloseTo(1, 1);
    });
  }

  it('swift tracks a roll-rate step fast and without ringing', () => {
    const q = createAircraft('swift');
    const env = sky();
    q.reset(new Vector3(0, 100, 0));
    q.input.armed = true;
    q.input.throttle = 0.3;
    run(q, env, 0.4);
    q.input.roll = 0.8;
    let peak = 0;
    let t90 = 0;
    run(q, env, 0.5, (t) => {
      const r = q.body.omega.z / q.control.set.z;
      peak = Math.max(peak, r);
      if (!t90 && r > 0.9) t90 = t;
    });
    expect(t90).toBeLessThan(0.1);
    expect(peak).toBeLessThan(1.12);
    q.input.roll = 0;
    run(q, env, 0.5);
    expect(Math.abs(q.body.omega.z)).toBeLessThan(3 * DEG);
  });

  it('acro holds attitude hands off, angle returns to level', () => {
    const q = createAircraft('swift');
    const env = sky();
    const tilt = () => Math.acos(new Vector3(0, 1, 0).applyQuaternion(q.body.quat).y) / DEG;
    q.reset(new Vector3(0, 300, 0));
    q.input.armed = true;
    q.input.throttle = 0.35;
    q.input.pitch = 0.5;
    run(q, env, 0.4);
    q.input.pitch = 0;
    run(q, env, 0.4);
    const t0 = tilt();
    run(q, env, 1);
    expect(t0).toBeGreaterThan(15);
    expect(Math.abs(tilt() - t0)).toBeLessThan(4);
    q.input.mode = 'angle';
    run(q, env, 1.2);
    expect(tilt()).toBeLessThan(2);
  });

  it('level flight reaches a terminal speed where drag balances thrust', () => {
    const q = createAircraft('swift');
    q.battery.endless = true;
    const env = sky();
    q.reset(new Vector3(0, 800, 0));
    q.input.armed = true;
    q.input.mode = 'angle';
    q.control.angleLimit = 75;
    q.input.pitch = 1;
    q.input.throttle = 0.8;
    run(q, env, 10);
    const v = q.body.vel.length();
    expect(v * 3.6).toBeGreaterThan(100);
    expect(v * 3.6).toBeLessThan(200);
    run(q, env, 1);
    expect(Math.abs(q.body.vel.length() - v)).toBeLessThan(0.6);
  });

  it('gains thrust in ground effect', () => {
    const at = (h) => {
      const q = createAircraft('heron');
      const env = { ...sky(), world: flat() };
      q.reset(new Vector3(0, h, 0));
      q.input.armed = true;
      run(q, env, 0.02);
      return q.ground[0];
    };
    expect(at(0.12)).toBeGreaterThan(1.04);
    expect(at(3)).toBe(1);
  });

  it('feels prop wash only when sinking into its own wake', () => {
    const wash = (vx, vy) => {
      const q = createAircraft('swift');
      const env = sky();
      q.reset(new Vector3(0, 100, 0));
      q.input.armed = true;
      q.input.throttle = 0.22;
      run(q, env, 0.4, () => q.body.vel.set(vx, vy, 0));
      return q.wash;
    };
    expect(wash(0, -8)).toBeGreaterThan(0.4);
    expect(wash(0, 4)).toBeLessThan(0.05);
    expect(wash(25, -8)).toBeLessThan(0.1);
  });

  it('heron holds position in wind', () => {
    const q = createAircraft('heron');
    const env = sky();
    q.reset(new Vector3(0, 50, 0));
    q.input.armed = true;
    q.input.mode = 'hold';
    q.input.throttle = 0.8;
    run(q, env, 1);
    q.input.throttle = 0.5;
    run(q, env, 4);
    const p = q.body.pos.clone();
    env.wind.set(6, 0, 0);
    run(q, env, 12);
    expect(q.body.pos.distanceTo(p)).toBeLessThan(0.6);
    expect(q.body.vel.length()).toBeLessThan(0.1);
  });

  it('carries a slung load whose line tension settles to its weight', () => {
    const q = createAircraft('heron');
    const env = sky();
    q.reset(new Vector3(0, 60, 0));
    q.input.armed = true;
    q.input.mode = 'hold';
    q.input.throttle = 0.7;
    q.payload = new Payload({ mass: 0.3, length: 1.5 });
    q.payload.attachTo(q.body);
    run(q, env, 1);
    q.input.throttle = 0.5;
    run(q, env, 14);
    let avg = 0;
    run(q, env, 2, () => (avg += q.payload.tension / 2000));
    expect(avg / (0.3 * G)).toBeCloseTo(1, 1);
    expect(Math.abs(q.body.vel.y)).toBeLessThan(0.15);
  });
});

describe('fixed wing', () => {
  const glide = (id) => {
    const a = createAircraft(id);
    const env = sky();
    a.reset(new Vector3(0, 2000, 0), 0, a.params.cruise);
    a.input.armed = true;
    a.input.mode = 'manual';
    run(a, env, 20);
    const s = a.body.pos.clone();
    run(a, env, 60); // long enough to average the phugoid
    return Math.hypot(a.body.pos.x - s.x, a.body.pos.z - s.z) / (s.y - a.body.pos.y);
  };
  it('albatross glides hands off between 6:1 and 12:1', () => {
    const r = glide('albatross');
    expect(r).toBeGreaterThan(6);
    expect(r).toBeLessThan(12);
  });
  it('tern glides hands off between 5:1 and 12:1', () => {
    const r = glide('tern');
    expect(r).toBeGreaterThan(5);
    expect(r).toBeLessThan(12);
  });

  it('holds altitude and speed in cruise', () => {
    const a = createAircraft('albatross');
    const env = sky();
    a.reset(new Vector3(0, 300, 0), 0.4, 15);
    a.input.armed = true;
    a.input.mode = 'cruise';
    a.input.throttle = 0.5;
    run(a, env, 25);
    expect(Math.abs(a.body.pos.y - 300)).toBeLessThan(2);
    expect(Math.abs(a.body.vel.y)).toBeLessThan(0.1);
  });

  it('stalls near the 1 g stall speed implied by its wing loading', () => {
    const a = createAircraft('albatross');
    const env = sky();
    a.reset(new Vector3(0, 500, 0), 0, 14);
    a.input.armed = true;
    a.input.mode = 'manual';
    // Bleed speed gently with increasing up elevator.
    let vStall = 0;
    run(a, env, 14, (t) => {
      a.input.pitch = -Math.min(1, t / 10);
      if (!vStall && a.stall > 0.5) vStall = a.airspeed;
    });
    expect(vStall).toBeGreaterThan(6);
    expect(vStall).toBeLessThan(10.5);
  });

  it('banks into a coordinated turn', () => {
    const a = createAircraft('albatross');
    const env = sky();
    a.reset(new Vector3(0, 300, 0), 0, 16);
    a.input.armed = true;
    a.input.roll = 0.8;
    a.input.throttle = 0.6;
    run(a, env, 6);
    const w = -new Vector3().copy(a.body.omega).applyQuaternion(a.body.quat).y;
    const ideal = (G * Math.tan(a.control.roll)) / a.airspeed;
    expect(w / ideal).toBeGreaterThan(0.8);
    expect(w / ideal).toBeLessThan(1.2);
    expect(Math.abs(a.beta) / DEG).toBeLessThan(4);
  });

  it('takes off from its wheels', () => {
    const a = createAircraft('albatross');
    const world = flat(3000);
    const env = { ...sky(), world };
    a.reset(new Vector3(0, 0.17, 0));
    a.input.armed = true;
    a.input.throttle = 1;
    run(a, env, 9, (t) => (a.input.pitch = t > 2.5 ? -0.5 : 0));
    expect(a.body.pos.y).toBeGreaterThan(8);
  });
});

describe('contacts', () => {
  it('comes to rest on terrain without sinking', () => {
    const q = createAircraft('swift');
    const env = { ...sky(), world: flat() };
    q.reset(new Vector3(0, 0.6, 0));
    q.body.quat.setFromAxisAngle(new Vector3(1, 0, 0.3).normalize(), 0.5);
    run(q, env, 4);
    expect(q.body.vel.length()).toBeLessThan(0.05);
    expect(q.body.pos.y).toBeGreaterThan(0.0);
    expect(q.body.pos.y).toBeLessThan(0.08);
  });

  it('bounces lose energy', () => {
    const world = flat();
    const b = new RigidBody(1, [0.01, 0.01, 0.01]);
    b.pos.y = 2;
    const s = [{ r: new Vector3(), radius: 0.1, friction: 0.5, restitution: 0.4 }];
    let peak = 0;
    let bounced = false;
    for (let i = 0; i < 1500; i++) {
      b.force.y = -G;
      b.integrate(DT);
      if (resolveContacts(b, s, world, []) > 1 && !bounced) {
        bounced = true;
      }
      if (bounced) peak = Math.max(peak, b.pos.y - 0.1);
    }
    expect(peak / 1.9).toBeLessThan(0.17);
    expect(peak / 1.9).toBeGreaterThan(0.1);
  });

  it('stops a 45 m/s quad at a thin rotated wall', () => {
    const world = flat();
    const q45 = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.4);
    world.addBox(new Vector3(0, 5, -20), new Vector3(20, 10, 0.2), q45);
    const q = createAircraft('swift');
    const env = { ...sky(), world };
    q.reset(new Vector3(0, 3, 0));
    q.body.vel.set(0, 0, -45);
    for (let i = 0; i < 1000; i++) {
      world.near(q.body.pos.x, q.body.pos.z, 4, env.near);
      env.fragile = true;
      q.step(DT, env);
    }
    expect(q.crashed).toBe(true);
    expect(q.body.pos.z).toBeGreaterThan(-20);
  });

  it('interpolates heights on both triangles of a cell', () => {
    const h = new Heightfield(new Float32Array([0, 1, 2, 5]), 2, 2);
    expect(h.height(-1, -1)).toBeCloseTo(0, 3);
    expect(h.height(0.999, 0.999)).toBeCloseTo(5, 1);
    expect(h.height(0, 0)).toBeCloseTo(1.5, 3);
  });
});

describe('stick shaping', () => {
  it('rate curves are odd, monotonic and hit their maximum', () => {
    for (const set of Object.values(RATE_PRESETS))
      for (const c of Object.values(set)) {
        expect(rateCurve(1, c)).toBeCloseTo(c.max, 6);
        expect(rateCurve(-1, c)).toBeCloseTo(-c.max, 6);
        expect(rateCurve(1e-4, c) / 1e-4).toBeCloseTo(c.center, 0);
        let last = -1;
        for (let x = 0; x <= 1; x += 0.01) {
          const y = rateCurve(x, c);
          expect(y).toBeGreaterThan(last);
          last = y;
        }
      }
  });
  it('throttle curve keeps its end points', () => {
    expect(throttleCurve(0, 0.4, 0.5)).toBeCloseTo(0);
    expect(throttleCurve(0.4, 0.4, 0.5)).toBeCloseTo(0.4);
    expect(throttleCurve(1, 0.4, 0.5)).toBeCloseTo(1);
  });
});
