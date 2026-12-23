import { Group } from 'three/webgpu';

export const MEDALS = ['gold', 'silver', 'bronze'];

/** Lower is better for times, higher for scores. */
export function medalFor(value, limits, lower) {
  for (let i = 0; i < 3; i++) if (lower ? value <= limits[i] : value >= limits[i]) return MEDALS[i];
  return null;
}

export const clock = (t) => {
  if (t === null || t === undefined || !isFinite(t)) return '--:--.--';
  const m = Math.floor(t / 60);
  return `${m}:${(t - m * 60).toFixed(2).padStart(5, '0')}`;
};

/** Common life cycle. Subclasses override what they need. */
export class Mission {
  constructor(game, def) {
    this.game = game;
    this.def = def;
    this.group = new Group();
    this.time = 0;
    this.running = false;
    this.done = false;
  }
  get lower() { return true; }
  spawn() {
    const s = this.def.spawn || this.game.stage.def.spawn;
    return { pos: this.game.stage.spot(s, this.game.craftLift(s)), yaw: s.yaw, speed: s.speed ?? 0 };
  }
  /** Where a crash puts the pilot back. */
  respawn() { return this.spawn(); }
  brief() { return ''; }
  build() {}
  step() {}
  frame() {}
  crashed() {}
  reset() {
    this.time = 0;
    this.running = false;
    this.done = false;
  }
  hud() { return {}; }
  finish(value, rows, extra = {}) {
    if (this.done) return;
    this.done = true;
    this.running = false;
    this.game.finish({ value, lower: this.lower, medal: medalFor(value, this.def.medals, this.lower), rows, text: this.lower ? clock(value) : Math.round(value).toLocaleString('en-US'), ...extra });
  }
  dispose() {
    this.group.traverse((o) => o.isMesh && o.geometry.dispose());
  }
}
