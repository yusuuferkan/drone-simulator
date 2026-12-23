import { Quaternion, Vector3 } from 'three';

/** Compact flight log: fixed rate, seven numbers per sample. */
export class Track {
  constructor(rate = 20, data = []) {
    this.rate = rate;
    this.data = data;
    this.acc = 0;
  }
  get length() {
    return this.data.length / 7;
  }
  get duration() {
    return Math.max(0, (this.length - 1) / this.rate);
  }
  push(pos, quat) {
    this.data.push(
      Math.round(pos.x * 100), Math.round(pos.y * 100), Math.round(pos.z * 100),
      Math.round(quat.x * 1000), Math.round(quat.y * 1000), Math.round(quat.z * 1000), Math.round(quat.w * 1000),
    );
  }
  /** Feed simulated time; samples whenever one is due. */
  feed(dt, body) {
    if (!this.length) this.push(body.pos, body.quat);
    this.acc += dt;
    while (this.acc >= 1 / this.rate) {
      this.acc -= 1 / this.rate;
      this.push(body.pos, body.quat);
    }
  }
  sample(t, pos, quat) {
    const f = Math.max(0, Math.min(this.length - 1, t * this.rate));
    const i = Math.min(Math.floor(f), Math.max(0, this.length - 2));
    const k = f - i;
    const a = i * 7;
    const b = Math.min(this.length - 1, i + 1) * 7;
    const d = this.data;
    pos.set(d[a] + (d[b] - d[a]) * k, d[a + 1] + (d[b + 1] - d[a + 1]) * k, d[a + 2] + (d[b + 2] - d[a + 2]) * k).divideScalar(100);
    quat.set(d[a + 3], d[a + 4], d[a + 5], d[a + 6]).normalize();
    quat.slerp(_q.set(d[b + 3], d[b + 4], d[b + 5], d[b + 6]).normalize(), k);
  }
  toJSON() {
    return { rate: this.rate, data: this.data };
  }
  static from(o) {
    return o?.data?.length >= 14 ? new Track(o.rate, o.data) : null;
  }
}
const _q = new Quaternion();

/** Ring buffer of everything the replay needs to redraw the flight. */
export class Recorder {
  constructor(rate = 50, seconds = 150) {
    this.rate = rate;
    this.max = rate * seconds;
    this.clear();
  }
  clear() {
    this.frames = [];
    this.acc = 0;
  }
  feed(dt, craft, extra) {
    this.acc += dt;
    if (this.acc < 1 / this.rate) return;
    this.acc -= 1 / this.rate;
    const b = craft.body;
    const s = craft.surf;
    this.frames.push([
      b.pos.x, b.pos.y, b.pos.z, b.quat.x, b.quat.y, b.quat.z, b.quat.w, b.vel.x, b.vel.y, b.vel.z,
      craft.motors.map((m) => m.omega), s ? [s.aileron, s.elevator, s.rudder] : null, extra,
    ]);
    if (this.frames.length > this.max) this.frames.shift();
  }
  get duration() {
    return Math.max(0, (this.frames.length - 1) / this.rate);
  }
  sample(t, out) {
    const f = Math.max(0, Math.min(this.frames.length - 1.001, t * this.rate));
    const i = Math.floor(f);
    const k = f - i;
    const a = this.frames[i];
    const b = this.frames[Math.min(i + 1, this.frames.length - 1)];
    out.pos.set(a[0], a[1], a[2]);
    // A reset in between is a jump, not a very fast flight.
    const jump = _v.set(b[0], b[1], b[2]).distanceTo(out.pos) > 4;
    out.jump = jump;
    if (!jump) out.pos.lerp(_v, k);
    out.quat.set(a[3], a[4], a[5], a[6]);
    if (!jump) out.quat.slerp(_q.set(b[3], b[4], b[5], b[6]), k);
    out.vel.set(a[7], a[8], a[9]);
    out.omega = a[10];
    out.surf = a[11];
    out.extra = a[12];
    return out;
  }
}
const _v = new Vector3();
