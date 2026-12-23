import { Vector3 } from 'three/webgpu';
import { Mission } from './base.js';
import { CollisionWorld } from '../../physics/colliders.js';

const TAU = Math.PI * 2;
const _n = new Vector3();
const _u = new Vector3();

/**
 * Reads tricks out of the body rates. Kept apart from the mission so it can be
 * tested with a plain sequence of samples.
 */
export class TrickReader {
  constructor(emit) {
    this.emit = emit;
    this.reset();
  }
  reset() {
    this.roll = 0;
    this.pitch = 0;
    this.yaw = 0;
    this.quiet = 0;
    this.low = 0;
    this.high = 0;
    this.halfRoll = 0;
    this.sinceHalf = 9;
    this.wasInverted = false;
    this.air = 0;
  }
  /** o: body rates rad/s, up: world-up component of the body up axis. */
  step(dt, o, up, y, airborne) {
    if (!airborne) {
      this.reset();
      return;
    }
    this.air += dt;
    const spin = Math.hypot(o.x, o.y, o.z);
    this.quiet = spin < 1.6 ? this.quiet + dt : 0;
    if (Math.abs(this.pitch) < 0.4) this.low = this.high = y;
    this.low = Math.min(this.low, y);
    this.high = Math.max(this.high, y);
    this.sinceHalf += dt;
    // The dominant axis collects; the others bleed off.
    const ax = Math.abs(o.x);
    const ay = Math.abs(o.y);
    const az = Math.abs(o.z);
    const bleed = Math.exp(-2.5 * dt);
    this.roll = az > ax * 0.8 ? this.roll + o.z * dt : this.roll * bleed;
    this.pitch = ax > az * 0.8 ? this.pitch + o.x * dt : this.pitch * bleed;
    this.yaw = ay > 2 && ay > Math.max(ax, az) ? this.yaw + o.y * dt : this.yaw * bleed;
    const inverted = up < -0.5;
    if (inverted && !this.wasInverted && Math.abs(this.roll) > 2 && Math.abs(this.pitch) < 1.2) this.sinceHalf = 0;
    if (!inverted && this.wasInverted && this.sinceHalf < 1.8 && this.pitch > 1.6 && this.high - y > 1.5) {
      this.emit('Split-S', 350);
      this.pitch = this.roll = 0;
    }
    if (up > 0.5) this.wasInverted = false;
    else if (inverted) this.wasInverted = true;

    if (Math.abs(this.roll) > TAU * 0.96) {
      this.emit(this.roll < 0 ? 'Right roll' : 'Left roll', 150);
      this.roll -= Math.sign(this.roll) * TAU;
      this.pitch = 0;
    }
    if (Math.abs(this.pitch) > TAU * 0.96) {
      const tall = this.high - this.low;
      if (this.pitch > 0 && tall > 5) this.emit('Power loop', 450 + Math.min(300, tall * 12));
      else this.emit(this.pitch > 0 ? 'Back flip' : 'Front flip', 180);
      this.pitch -= Math.sign(this.pitch) * TAU;
      this.roll = 0;
      this.low = this.high = y;
    }
    if (Math.abs(this.yaw) > TAU * 0.96) {
      this.emit('Yaw spin', 160);
      this.yaw -= Math.sign(this.yaw) * TAU;
    }
    if (this.quiet > 0.35) this.roll = this.pitch = this.yaw = 0;
  }
}

/** Free session with trick scoring, combos and proximity points. */
export class Freestyle extends Mission {
  get lower() { return false; }

  build() {
    this.reader = new TrickReader((name, pts) => this.trick(name, pts));
    this.reset();
  }

  reset() {
    super.reset();
    this.score = 0;
    this.combo = 0;
    this.mult = 1;
    this.hold = 0;
    this.names = [];
    this.recent = [];
    this.count = 0;
    this.bestCombo = 0;
    this.near = 0;
    this.nearTime = 0;
    this.feed = [];
    this.reader.reset();
  }

  brief() {
    return `${this.def.time} seconds of tricks. Chain different ones to raise the multiplier; fly close to things for more. A crash loses the open chain.`;
  }

  trick(name, pts) {
    // Repeats inside one chain are worth less each time.
    const seen = this.names.filter((n) => n === name).length;
    const v = Math.round(pts / (1 + seen * 0.7));
    this.names.push(name);
    if (!seen) this.mult = Math.min(8, this.mult + 0.5);
    this.combo += v;
    this.hold = 3;
    this.count++;
    this.feed.unshift({ text: name, pts: v, age: 0 });
    this.feed.length = Math.min(4, this.feed.length);
    this.game.audio.blip(1);
  }

  bank() {
    if (!this.combo) return;
    const v = Math.round(this.combo * this.mult);
    this.score += v;
    this.bestCombo = Math.max(this.bestCombo, v);
    this.combo = 0;
    this.mult = 1;
    this.names = [];
  }

  crashed() {
    this.combo = 0;
    this.mult = 1;
    this.names = [];
    this.reader.reset();
  }

  step(dt) {
    const { craft, sim } = this.game;
    if (this.done || !craft.input.armed || craft.crashed) return;
    const b = craft.body;
    if (!this.running) {
      if (b.contacts || b.vel.length() < 1) return;
      this.running = true;
    }
    this.time += dt;
    _u.set(0, 1, 0).applyQuaternion(b.quat);
    this.reader.step(dt, b.omega, _u.y, b.pos.y, b.contacts === 0);

    if (sim.steps % 10 === 0) {
      const v = b.vel.length();
      let close = 0;
      if (v > 7) {
        const g = b.pos.y - sim.env.world.terrain.height(b.pos.x, b.pos.z);
        if (g < 1.4) close = 1 - g / 1.4;
        for (const s of sim.env.near) {
          if (s.tag === 'gate') continue;
          const d = CollisionWorld.sphereVs(s, b.pos, 1.8, _n);
          if (d > 0) close = Math.max(close, d / 1.8);
        }
      }
      this.near = close;
      if (close > 0) {
        this.nearTime += dt * 10;
        this.combo += close * v * dt * 10 * 9;
        this.hold = Math.max(this.hold, 1.2);
      }
    }
    if (this.combo) {
      this.hold -= dt;
      if (this.hold <= 0) this.bank();
    }
    if (this.time >= this.def.time) {
      this.bank();
      this.finish(this.score, [['Tricks', String(this.count)], ['Best chain', this.bestCombo.toLocaleString('en-US')], ['Close flying', `${this.nearTime.toFixed(1)} s`]]);
    }
  }

  frame(dt) {
    for (const f of this.feed) f.age += dt;
    this.feed = this.feed.filter((f) => f.age < 2.6);
  }

  hud() {
    return {
      timer: Math.max(0, this.def.time - this.time),
      left: this.score.toLocaleString('en-US'),
      sub: this.combo ? `${Math.round(this.combo)} x${this.mult.toFixed(1)}` : 'POINTS',
      feed: this.feed,
      near: this.near,
    };
  }
}

/** No clock, no score. */
export class FreeFlight extends Mission {
  brief() { return 'No clock and no score. Fly where you like.'; }
  hud() { return {}; }
}
