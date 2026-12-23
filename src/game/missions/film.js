import { Quaternion, Vector3 } from 'three/webgpu';
import { Mission } from './base.js';
import { Subject } from './props.js';

const _v = new Vector3();
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const ramp = (a, b, x) => clamp01((x - a) / (b - a));

/**
 * One frame of footage, judged 0..1 on each count.
 *  x, y: subject in the picture, -1..1; fill: subject size / picture width;
 *  jerk: how fast the camera's turn rate is changing, rad/s2.
 */
export function judgeFrame({ x, y, fill, jerk, seen }) {
  if (!seen || Math.abs(x) > 1 || Math.abs(y) > 1) return { place: 0, size: 0, steady: 0, total: 0 };
  // Centre and the thirds are equally good; the rim is not.
  const r = Math.hypot(Math.max(0, Math.abs(x) - 0.38) / 0.55, Math.max(0, Math.abs(y) - 0.38) / 0.55);
  const place = clamp01(1 - r);
  const size = ramp(0.035, 0.13, fill) * (1 - ramp(0.6, 1.0, fill));
  const steady = 1 - ramp(0.5, 3.0, jerk);
  return { place, size, steady, total: place * size * (0.55 + 0.45 * steady) };
}

/** Follow a moving subject and keep the picture good. */
export class Film extends Mission {
  get lower() { return false; }

  build() {
    const { stage } = this.game;
    const d = this.def;
    const water = stage.world.waterLevel;
    const h = d.subject === 'boat' ? () => water : d.surface ? (x, z) => stage.surface(x, z, d.from) : (x, z) => stage.ground(x, z);
    this.subject = new Subject(d.subject, d.path, d.speed, h, d.subject !== 'boat');
    this.group.add(this.subject.group);
    // Wait where the pilot starts, a little way ahead.
    const at = d.spawn ?? stage.def.spawn;
    this.start = this.subject.nearest(at.x, at.z) + (d.lead ?? 10);
    this.lastQ = new Quaternion();
    this.reset();
  }

  reset() {
    super.reset();
    this.sum = 0;
    this.parts = [0, 0, 0];
    this.now = { place: 0, size: 0, steady: 0, total: 0 };
    this.smooth = 0;
    this.subject.s = this.start;
    this.subject.place(0);
    this.lastQ.copy(this.game.view.camera.quaternion);
    this.turn = 0;
    this.jerk = 0;
    this.sight = 0;
    this.seen = true;
  }

  brief() {
    return `Hold the ${this.def.subject} in the picture for ${this.def.time} seconds. Framing, distance and a steady hand all count.`;
  }

  frame(dt) {
    const { view, rig, craft, stage } = this.game;
    if (dt <= 0) return;
    // It pulls away once the drone is in the air.
    this.subject.place(this.running || this.done ? dt * Math.min(1, 0.1 + this.time / 3) : 0);
    if (this.done) return;
    const c = view.camera;
    if (!this.running && craft.input.armed && craft.body.contacts === 0) this.running = true;
    const turn = (2 * Math.acos(Math.min(1, Math.abs(this.lastQ.dot(c.quaternion))))) / dt;
    this.lastQ.copy(c.quaternion);
    this.jerk += (Math.abs(turn - this.turn) / dt - this.jerk) * Math.min(1, dt * 3);
    this.turn = turn;
    this.sight -= dt;
    if (this.sight <= 0) {
      this.sight = 0.25;
      this.seen = !stage.world.collision.blocked(c.position, this.subject.focus, 3);
    }
    const dist = c.position.distanceTo(this.subject.focus);
    c.updateMatrixWorld();
    _v.copy(this.subject.focus).project(c);
    const front = _v.z < 1;
    const half = Math.tan((c.fov * Math.PI) / 360) * c.aspect;
    this.now = rig.mode === 'gimbal'
      ? judgeFrame({ x: front ? _v.x : 9, y: _v.y, fill: this.subject.size / (2 * half * dist), jerk: this.jerk, seen: this.seen })
      : { place: 0, size: 0, steady: 0, total: 0 };
    this.smooth += (this.now.total - this.smooth) * Math.min(1, dt * 4);
    if (!this.running) return;
    this.time += dt;
    this.sum += this.now.total * dt;
    this.parts[0] += this.now.place * dt;
    this.parts[1] += this.now.size * dt;
    this.parts[2] += this.now.steady * dt;
    if (this.time >= this.def.time) {
      const pc = (v) => `${Math.round((v / this.time) * 100)} %`;
      this.finish((this.sum / this.time) * 1000, [['Framing', pc(this.parts[0])], ['Distance', pc(this.parts[1])], ['Steadiness', pc(this.parts[2])]]);
    }
  }

  extra() { return this.subject.s; }
  replay(s) {
    this.subject.s = s;
    this.subject.place(0);
  }

  hud() {
    return {
      timer: Math.max(0, this.def.time - this.time),
      left: String(Math.round(this.time ? (this.sum / this.time) * 1000 : 0)),
      sub: 'SHOT SCORE',
      target: this.subject.focus,
      film: this.now,
      level: this.smooth,
      warn: this.game.rig.mode !== 'gimbal' ? 'SWITCH TO GIMBAL CAMERA' : null,
    };
  }
}
