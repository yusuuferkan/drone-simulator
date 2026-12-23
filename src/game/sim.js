import { Vector3 } from 'three';
import { createAircraft } from '../physics/aircraft.js';
import { Payload } from '../physics/payload.js';
import { Wind } from '../physics/noise.js';

export const DT = 1 / 1000;
const MAX_STEPS = 60; // below ~17 fps the world slows down instead of exploding

/** Fixed-step owner of one aircraft and the air around it. */
export class Sim {
  constructor() {
    this.wind = new Wind();
    this.env = { wind: new Vector3(), world: null, near: [], fragile: true };
    this.acc = 0;
    this.time = 0;
    this.steps = 0;
    this.speed = 1;
    this.air = new Vector3();
  }

  setWorld(collision, wind = {}) {
    this.env.world = collision;
    this.wind.speed = wind.speed ?? 0;
    this.wind.heading = wind.heading ?? 0;
    this.wind.gust = wind.gust ?? 0;
  }

  setAircraft(id, { tweaks, rates, tune, endless } = {}) {
    const a = createAircraft(id, tweaks);
    if (rates) Object.assign(a.control.rates, structuredClone(rates));
    if (tune) Object.assign(a.control.tune, tune);
    a.battery.endless = !!endless;
    a.input.mode = a.params.defaultMode;
    this.craft = a;
    return a;
  }

  place(pos, yaw, { speed = 0 } = {}) {
    const a = this.craft;
    a.payload = null;
    if (a.kind === 'plane') a.reset(pos, yaw, speed);
    else a.reset(pos, yaw);
    this.acc = 0;
    this._near();
  }

  sling(opts) {
    const load = new Payload(opts);
    load.attachTo(this.craft.body);
    this.craft.payload = load;
    return load;
  }

  _near() {
    const p = this.craft.body.pos;
    this.env.world?.near(p.x, p.z, 4, this.env.near);
  }

  /** Advance by a frame's worth of time. Calls `each` after every substep. */
  advance(dt, each) {
    this.acc += Math.min(dt, MAX_STEPS * DT) * this.speed;
    const { craft, env } = this;
    let n = 0;
    while (this.acc >= DT) {
      this.acc -= DT;
      if (this.steps % 4 === 0) this._near();
      if (this.steps % 8 === 0) {
        this.wind.step(DT * 8, this.air);
        // Wind profile: calmer close to the ground.
        const g = env.world?.terrain ? craft.body.pos.y - env.world.terrain.height(craft.body.pos.x, craft.body.pos.z) : 20;
        env.wind.copy(this.air).multiplyScalar(Math.min(1.15, 0.45 + 0.24 * Math.log10(1 + Math.max(0, g) * 6)));
      }
      craft.step(DT, env);
      this.steps++;
      this.time += DT;
      n++;
      each?.(DT);
    }
    return n;
  }
}
