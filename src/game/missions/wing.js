import { Vector3 } from 'three/webgpu';
import { Mission, clock } from './base.js';
import { beacon, hoop } from './props.js';

const clamp01 = (x) => Math.max(0, Math.min(1, x));

/** 0..1000 from the numbers of one touchdown. */
export function judgeLanding({ sink, offset, half, along, length, bank, onRunway }) {
  const soft = clamp01(1 - (sink - 0.5) / 2.8);
  const line = clamp01(1 - Math.abs(offset) / half);
  // Best spot is a quarter of the way down the strip.
  const zone = clamp01(1 - Math.abs(along - 0.25) / 0.5);
  const level = clamp01(1 - Math.abs(bank) / 0.35);
  const s = 400 * soft + 280 * line + 200 * zone + 120 * level;
  return { score: Math.round(onRunway ? s : s * 0.4), soft, line, zone, level, onRunway };
}

/** Frame of a runway: forward along the take-off run, right of it. */
export function runwayFrame(r) {
  const f = new Vector3(-Math.sin(r.yaw), 0, -Math.cos(r.yaw));
  const right = new Vector3(-f.z, 0, f.x);
  const at = (along, side) => ({ x: r.x + f.x * along + right.x * side, z: r.z + f.z * along + right.z * side });
  const local = (p) => {
    const dx = p.x - r.x;
    const dz = p.z - r.z;
    return { along: dx * f.x + dz * f.z, side: dx * right.x + dz * right.z };
  };
  return { f, right, at, local, ...r };
}

/** Everything that starts from a runway. */
class WingMission extends Mission {
  get strip() {
    return (this._strip ??= runwayFrame(this.def.runway || this.game.stage.def.runway));
  }
  spawn() {
    if (this.def.spawn) return super.spawn();
    const r = this.strip;
    const wheels = this.game.craft.id === 'albatross';
    const p = r.at(-r.l / 2 + 16, 0);
    // No wheels: start from a hand launch.
    return { pos: this.game.stage.spot({ ...p, from: r.from }, wheels ? this.game.craftLift() : 1.7), yaw: r.yaw, speed: wheels ? 0 : 14, air: !wheels };
  }
}

/** Take off, fly the hoops round the pattern, land and stop. */
export class Landing extends WingMission {
  get lower() { return false; }

  build() {
    const { stage } = this.game;
    const r = this.strip;
    const base = stage.surface(r.x, r.z, r.from);
    const W = this.def.width ?? 190;
    const L = r.l / 2;
    const plan = (s) => [[L + 60, 0, 26], [L + 90, W * 0.75 * s, 40], [0, W * s, 46], [-L - 120, W * 0.8 * s, 38], [-L - 110, 0, 20]];
    const ridge = (s) => plan(s).reduce((m, [a, b]) => {
      const p = r.at(a, b);
      return Math.max(m, stage.ground(p.x, p.z));
    }, -1e9);
    const side = this.def.side ?? (ridge(1) <= ridge(-1) ? 1 : -1);
    this.points = plan(side).map(([a, b, h]) => {
      const p = r.at(a, b);
      return new Vector3(p.x, Math.max(base + h, stage.surface(p.x, p.z) + 22), p.z);
    });
    this.hoops = this.points.map((p, i) => {
      const n = this.points[i + 1] || new Vector3(r.x, base, r.z);
      const q = this.points[i - 1] || new Vector3(r.x, base, r.z);
      const d = new Vector3().subVectors(n, q).setY(0).normalize();
      const m = hoop(p, d);
      this.group.add(m);
      return m;
    });
    this.last = new Vector3();
    this.reset();
  }

  reset() {
    super.reset();
    this.i = 0;
    this.down = null;
    this.stopped = 0;
    this.bounces = 0;
    this.air = false;
    this._show();
  }

  _show() {
    this.hoops.forEach((h, k) => {
      h.visible = k >= this.i;
      h.material.opacity = k === this.i ? 0.9 : 0.25;
    });
  }

  brief() {
    return 'Take off, pass the five hoops around the pattern, then land on the strip and stop. Soft, straight and early on the runway scores best.';
  }

  step(dt) {
    const { craft } = this.game;
    const b = craft.body;
    if (this.done) return;
    if (!this.running) {
      if (craft.input.armed && b.vel.length() > 2) this.running = true;
      return;
    }
    this.time += dt;
    const target = this.points[this.i];
    if (target) {
      if (b.pos.distanceTo(target) < 14) {
        this.i++;
        this._show();
        this.game.audio.blip(this.i === this.points.length ? 2 : 1);
      }
    } else if (b.contacts > 0) {
      if (!this.down) {
        const r = this.strip;
        const l = r.local(b.pos);
        const right = new Vector3(1, 0, 0).applyQuaternion(b.quat);
        // Either direction is fine: measure from the end flown over first.
        const way = this.last.x * r.f.x + this.last.z * r.f.z >= 0 ? 1 : -1;
        this.down = judgeLanding({
          sink: -this.last.y, offset: l.side, half: r.w / 2, along: (l.along * way + r.l / 2) / r.l, length: r.l, bank: Math.asin(right.y),
          onRunway: Math.abs(l.side) < r.w / 2 + 0.6 && Math.abs(l.along) < r.l / 2,
        });
        this.down.sink = -this.last.y;
        this.down.offset = l.side;
        this.game.toast(this.down.onRunway === false ? 'Off the runway' : `Touchdown ${this.down.sink.toFixed(1)} m/s`);
      } else if (this.air) this.bounces++;
      this.air = false;
      this.stopped = b.vel.length() < 1.2 ? this.stopped + dt : 0;
      if (this.stopped > 0.8) {
        const d = this.down;
        this.finish(Math.max(0, d.score - this.bounces * 25), [
          ['Sink rate', `${d.sink.toFixed(1)} m/s`], ['Off centreline', `${Math.abs(d.offset).toFixed(1)} m`], ['Bounces', String(this.bounces)], ['Time', clock(this.time)],
        ]);
      }
    } else if (this.down) this.air = true;
    this.last.copy(b.vel);
  }

  hud() {
    const t = this.points[this.i];
    const r = this.strip;
    return {
      timer: this.time,
      left: t ? `HOOP ${this.i + 1}/${this.points.length}` : this.down ? 'ROLL OUT' : 'LAND',
      sub: t ? 'PATTERN' : `STRIP ${Math.round(this.game.craft.body.pos.distanceTo(new Vector3(r.x, this.game.craft.body.pos.y, r.z)))} m`,
      target: t || (this.down ? null : this.aim()),
    };
  }

  aim() {
    const r = this.strip;
    this._aim ??= new Vector3();
    const p = r.at(-r.l * 0.25, 0);
    return this._aim.set(p.x, this.game.stage.surface(p.x, p.z, r.from), p.z);
  }
}

/** Overfly every survey point, low enough for the camera. */
export class Patrol extends WingMission {
  build() {
    const { stage } = this.game;
    this.radius = this.def.radius ?? 32;
    this.roof = this.def.roof ?? 75;
    this.sites = this.def.points.map(([x, z]) => {
      const y = stage.surface(x, z);
      const m = beacon(x, y, z, this.radius, this.roof);
      this.group.add(m);
      return { pos: new Vector3(x, y, z), aim: new Vector3(x, y + this.roof * 0.5, z), mesh: m, hit: false };
    });
    this.reset();
  }

  reset() {
    super.reset();
    this.found = 0;
    for (const s of this.sites) {
      s.hit = false;
      s.mesh.visible = true;
    }
  }

  brief() {
    return `Overfly ${this.sites.length} survey points in any order, below ${this.roof} m above the ground. Fastest time wins.`;
  }

  step(dt) {
    const { craft, sim } = this.game;
    if (this.done) return;
    const b = craft.body;
    if (!this.running) {
      if (craft.input.armed && b.vel.length() > 3) this.running = true;
      return;
    }
    this.time += dt;
    if (sim.steps % 10) return;
    for (const s of this.sites) {
      if (s.hit) continue;
      if (Math.hypot(b.pos.x - s.pos.x, b.pos.z - s.pos.z) < this.radius && b.pos.y - s.pos.y < this.roof) {
        s.hit = true;
        s.mesh.visible = false;
        this.found++;
        this.game.audio.blip(2);
        this.game.flash(0.35);
        if (this.found === this.sites.length) this.finish(this.time, [['Points', `${this.found}`]]);
      }
    }
  }

  hud() {
    const p = this.game.craft.body.pos;
    let near = null;
    for (const s of this.sites) if (!s.hit && (!near || s.pos.distanceTo(p) < near.pos.distanceTo(p))) near = s;
    return { timer: this.time, left: `${this.found}/${this.sites.length}`, sub: 'SURVEYED', target: near?.aim, best: null };
  }
}
