import { Quaternion, Vector3 } from 'three/webgpu';
import { Mission, clock } from './base.js';
import { GateSet, crossed, layoutGates } from './gates.js';
import { Track } from './record.js';
import { load, save } from '../../core/store.js';
import { buildModel, ghostify } from '../../render/models.js';

/** Gates in order. The clock starts and stops on a gate, never on a countdown. */
export class Race extends Mission {
  build() {
    const { stage } = this.game;
    this.laps = this.def.laps || 1;
    const loop = this.laps > 1;
    this.gates = layoutGates(this.def.gates, (x, z) => (this.def.surface ? stage.surface(x, z) : stage.ground(x, z)), { loop, scale: this.def.scale });
    this.set = new GateSet(this.gates, stage.world.collision, stage.def.sky.night);
    this.group.add(this.set.group);
    this.total = loop ? this.gates.length * this.laps + 1 : this.gates.length;
    this.key = `${stage.def.id}.${this.def.id}.${this.game.craft.id}`;
    this.prev = new Vector3();
    this.reset();
  }

  loadGhost() {
    this.best = load(`best.${this.game.stage.def.id}.${this.def.id}`, null);
    const saved = load(`ghost.${this.key}`, null);
    this.ghost = Track.from(saved);
    this.splitsBest = saved?.splits || null;
    if (this.ghost && !this.ghostModel) {
      this.ghostModel = ghostify(buildModel(this.game.craft.id, this.game.craft.params));
      this.group.add(this.ghostModel);
    }
    if (this.ghostModel) this.ghostModel.visible = false;
  }

  reset() {
    super.reset();
    this.passed = 0;
    this.lapStart = 0;
    this.lapTimes = [];
    this.splits = [];
    this.note = null;
    this.track = new Track(20);
    this.prev.copy(this.game.craft.body.pos);
    this.loadGhost();
    this.set.mark(0, 1 % this.gates.length);
  }

  spawn() {
    if (this.def.spawn) return super.spawn();
    // On the ground a little before the first gate, looking through it.
    const g = this.gates[0];
    const back = this.def.runup ?? 14;
    const x = g.pos.x - g.dir.x * back;
    const z = g.pos.z - g.dir.z * back;
    return { pos: this.game.stage.spot({ x, z, from: g.pos.y + 3 }, this.game.craftLift()), yaw: g.yaw, speed: 0 };
  }

  respawn() {
    if (!this.passed) return this.spawn();
    const g = this.gates[(this.passed - 1) % this.gates.length];
    const n = this.target ?? g;
    const pos = g.pos.clone().addScaledVector(g.dir, 1.2);
    return { pos, yaw: Math.atan2(-(n.pos.x - pos.x), -(n.pos.z - pos.z)), speed: 0, air: true };
  }

  get target() {
    return this.gates[this.passed % this.gates.length];
  }

  step(dt) {
    const p = this.game.craft.body.pos;
    if (this.done) return;
    if (this.running) {
      this.time += dt;
      this.track.feed(dt, this.game.craft.body);
    }
    // A respawn teleports; only short moves can be a pass.
    if (p.distanceToSquared(this.prev) < 4 && crossed(this.target, this.prev, p)) this.pass();
    this.prev.copy(p);
  }

  pass() {
    const { audio } = this.game;
    if (!this.running && this.passed === 0) {
      this.running = true;
      this.time = 0;
      this.lapStart = 0;
    }
    this.splits.push(this.time);
    const ref = this.splitsBest?.[this.passed];
    this.note = this.passed && ref !== undefined ? { delta: this.time - ref, at: this.time } : null;
    this.passed++;
    const n = this.gates.length;
    const lapDone = this.laps > 1 && this.passed > 1 && (this.passed - 1) % n === 0;
    if (lapDone) {
      this.lapTimes.push(this.time - this.lapStart);
      this.lapStart = this.time;
    }
    if (this.passed >= this.total) {
      this.set.mark(-1, -1);
      const rows = this.lapTimes.map((t, i) => [`Lap ${i + 1}`, clock(t)]);
      if (this.lapTimes.length) rows.push(['Best lap', clock(Math.min(...this.lapTimes))]);
      if (this.best !== null) rows.push(['Previous best', clock(this.best)]);
      if (this.best === null || this.time < this.best || !this.ghost) save(`ghost.${this.key}`, { ...this.track.toJSON(), splits: this.splits });
      this.finish(this.time, rows);
      return;
    }
    audio.blip(lapDone ? 2 : 1);
    this.set.mark(this.passed % n, this.passed + 1 < this.total ? (this.passed + 1) % n : -1);
  }

  frame() {
    const g = this.ghostModel;
    if (!g) return;
    g.visible = this.running && this.game.settings.ghost && this.time < this.ghost.duration;
    if (g.visible) this.ghost.sample(this.time, g.position, g.quaternion ?? _q);
  }

  brief() {
    return `${this.laps > 1 ? `${this.laps} laps, ${this.gates.length} gates` : `${this.gates.length} gates, one run`}. The clock starts at the first gate.`;
  }

  hud() {
    const n = this.gates.length;
    return {
      target: this.done ? null : this.target.pos,
      timer: this.time,
      left: this.laps > 1 ? `LAP ${Math.min(this.laps, Math.max(1, Math.ceil(this.passed / n)))}/${this.laps}` : 'RUN',
      sub: `GATE ${Math.min(this.passed, this.total)}/${this.total}`,
      delta: this.note && this.time - this.note.at < 2.2 ? this.note.delta : null,
      best: this.best,
    };
  }

  dispose() {
    super.dispose();
    this.set.dispose();
  }
}
const _q = new Quaternion();
