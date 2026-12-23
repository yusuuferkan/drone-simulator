import { Quaternion, Vector3 } from 'three/webgpu';
import { Mission, clock } from './base.js';
import { cord, crate, pad } from './props.js';

const R = 2.2;
const UP = new Vector3(0, 1, 0);
const _a = new Vector3();
const _d = new Vector3();
const _q = new Quaternion();

/** Fetch parcels on a line and set them down on the marked pads. */
export class Delivery extends Mission {
  build() {
    const { stage } = this.game;
    const spots = [this.def.pickup, ...this.def.drops].map((s) => ({ x: s[0], z: s[1], from: s[2] }));
    this.pads = spots.map((s, i) => {
      const pos = stage.spot(s, 0.05);
      const m = pad(R, i ? 0xff6a2c : 0x6fc3d6);
      m.position.copy(pos);
      this.group.add(m);
      stage.world.collision.addCylinder(pos.x, pos.y - 1, pos.z, R, 1.06, 'pad');
      pos.y += 0.06;
      return pos;
    });
    this.boxes = this.def.drops.map(() => {
      const c = crate();
      this.group.add(c);
      return c;
    });
    this.rope = cord();
    this.group.add(this.rope);
    this.reset();
  }

  reset() {
    super.reset();
    this.i = 0;
    this.carry = false;
    this.steady = 0;
    this.penalty = 0;
    this.misses = [];
    this.boxes.forEach((b, k) => {
      b.visible = k === 0;
      b.position.copy(this.pads[0]);
      b.position.y += 0.11;
      b.quaternion.identity();
    });
    this.game.craft.payload = null;
  }

  spawn() {
    if (this.def.spawn) return super.spawn();
    const p = this.pads[0];
    const t = this.pads[1];
    const yaw = Math.atan2(-(t.x - p.x), -(t.z - p.z));
    const x = p.x + Math.sin(yaw) * 5;
    const z = p.z + Math.cos(yaw) * 5;
    return { pos: this.game.stage.spot({ x, z, from: p.y + 3 }, this.game.craftLift()), yaw, speed: 0 };
  }

  crashed() {
    // The parcel goes back to the start pad.
    if (this.carry) {
      this.carry = false;
      this.game.craft.payload = null;
      const b = this.boxes[this.i];
      b.position.copy(this.pads[0]);
      b.position.y += 0.11;
    }
  }

  brief() {
    return `Hover low over the blue pad to hook a parcel, then set it down on the orange pad. ${this.def.drops.length} parcels. Every hard knock costs 5 seconds.`;
  }

  step(dt) {
    const { craft, sim, audio } = this.game;
    if (this.done) return;
    const b = craft.body;
    if (!this.running) {
      if (craft.input.armed && b.contacts === 0) this.running = true;
      return;
    }
    this.time += dt;
    if (!this.carry) {
      const box = this.boxes[this.i];
      const dx = Math.hypot(b.pos.x - box.position.x, b.pos.z - box.position.z);
      const dy = b.pos.y - box.position.y;
      const ok = dx < 1.1 && dy > 0.3 && dy < 1.9 && b.vel.length() < 1.6;
      this.steady = ok ? this.steady + dt : 0;
      if (this.steady > 0.5) {
        this.carry = true;
        this.steady = 0;
        this.load = sim.sling({ mass: this.def.mass ?? 0.28, length: 1.7, radius: 0.11, cda: 0.02 });
        this.load.pos.copy(box.position);
        this.load.vel.set(0, 0, 0);
        audio.blip(1);
      }
      return;
    }
    const L = this.load;
    if (L.hit > 3.2) {
      this.penalty += 5;
      this.time += 5;
      audio.thud(0.4);
      this.game.toast('Parcel knocked: +5 s');
    }
    L.hit = 0;
    const goal = this.pads[this.i + 1];
    const off = Math.hypot(L.pos.x - goal.x, L.pos.z - goal.z);
    this.steady = L.grounded && off < R && Math.abs(L.pos.y - goal.y) < 0.6 && L.vel.length() < 0.5 ? this.steady + dt : 0;
    if (this.steady > 0.7) {
      craft.payload = null;
      this.carry = false;
      this.steady = 0;
      this.misses.push(off);
      this.i++;
      audio.blip(2);
      if (this.i === this.boxes.length) {
        const avg = this.misses.reduce((a, v) => a + v, 0) / this.misses.length;
        this.finish(this.time, [['Parcels', String(this.i)], ['Average miss', `${avg.toFixed(2)} m`], ['Penalties', `${this.penalty} s`]]);
      } else this.boxes[this.i].visible = true;
    }
  }

  frame() {
    const on = this.carry && this.game.craft.payload;
    this.rope.visible = !!on;
    if (!on) return;
    const b = this.game.craft.body;
    const box = this.boxes[this.i];
    const L = this.load;
    _a.copy(L.anchor).applyQuaternion(b.quat).add(b.pos);
    box.position.copy(L.pos);
    _d.copy(_a).sub(L.pos);
    const len = _d.length();
    _q.setFromUnitVectors(UP, _d.normalize());
    box.quaternion.slerp(_q, 0.2);
    this.rope.position.copy(L.pos).add(_a).multiplyScalar(0.5);
    this.rope.quaternion.copy(_q);
    this.rope.scale.set(1, Math.max(0.01, len), 1);
  }

  extra() {
    const b = this.boxes[Math.min(this.i, this.boxes.length - 1)].position;
    return [this.i, b.x, b.y, b.z];
  }
  replay([i, x, y, z]) {
    this.rope.visible = false;
    this.boxes[Math.min(i, this.boxes.length - 1)].position.set(x, y, z);
  }

  hud() {
    const p = this.carry ? this.pads[this.i + 1] : this.pads[0];
    return {
      timer: this.time,
      left: `PARCEL ${Math.min(this.i + 1, this.boxes.length)}/${this.boxes.length}`,
      sub: this.carry ? 'SET IT DOWN ON THE PAD' : 'HOOK UP AT THE BLUE PAD',
      target: this.done ? null : p,
    };
  }
}
