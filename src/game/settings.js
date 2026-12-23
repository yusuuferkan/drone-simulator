import { load, save } from '../core/store.js';

export const DEFAULTS = {
  quality: 'high', autoRes: true, fov: 118, tilt: 28, video: 'digital', lens: true, units: 'metric', volume: 0.7,
  ghost: true, endless: false, damage: true, autoReset: true, sticks: true, osd: true,
};

export class Settings {
  constructor() {
    Object.assign(this, DEFAULTS, load('settings', {}));
  }
  set(k, v) {
    this[k] = v;
    save('settings', Object.fromEntries(Object.keys(DEFAULTS).map((n) => [n, this[n]])));
    this.onchange?.(k, v);
  }
}

/** Per-aircraft workshop setup. */
export const loadSetup = (id) => load(`setup.${id}`, {});
export const saveSetup = (id, s) => save(`setup.${id}`, s);
