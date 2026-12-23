import {
  DEFAULT_MAPS, FUNCTIONS, SWITCHES, clamp, guessKind, shapeStick, shapeThrottle,
} from './mapping.js';
import { load, save } from '../core/store.js';

const KEYS = {
  arm: 'Space',
  mode: 'KeyM',
  reset: 'KeyR',
  camera: 'KeyC',
  action: 'KeyF',
};

/**
 * Merges transmitter, gamepad and keyboard into one control state.
 * The most recently moved device drives.
 */
export class Input {
  constructor() {
    this.maps = load('maps', {});
    this.keys = new Set();
    this.source = 'keyboard';
    this.state = { roll: 0, pitch: 0, yaw: 0, throttle: 0, cam: 0 };
    this.kb = { roll: 0, pitch: 0, yaw: 0, throttle: 0, cam: 0 };
    this.handlers = {};
    this.prev = {};
    this.lastAxes = {};
    this.selected = null; // gamepad index the pilot uses
    this.armSwitch = null; // level of a real arm switch, null when absent
    this.modeSwitch = null;
    this.captured = false; // true while a menu owns the keyboard
    addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (!this.captured && (e.code.startsWith('Arrow') || e.code === 'Space' || e.code === 'Tab')) e.preventDefault();
      if (e.repeat) return;
      this.keys.add(e.code);
      if (!this.captured) {
        this._use('keyboard', e.code);
        for (const [name, code] of Object.entries(KEYS)) if (code === e.code) this._emit(name);
        this._emit('key', e.code);
      } else if (e.code === 'Escape') this._emit('key', e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    addEventListener('gamepadconnected', (e) => {
      this.selected ??= e.gamepad.index;
      this._emit('device', e.gamepad);
    });
    addEventListener('gamepaddisconnected', (e) => {
      if (this.selected === e.gamepad.index) this.selected = null;
      if (this.source === 'pad') this.source = 'keyboard';
      this.armSwitch = this.modeSwitch = null;
      this._emit('device', null, e.gamepad);
    });
  }

  on(name, fn) {
    (this.handlers[name] ??= []).push(fn);
    return this;
  }
  _emit(name, ...args) {
    for (const f of this.handlers[name] || []) f(...args);
  }
  _use(kind, code) {
    if (kind === 'keyboard' && !/^(Arrow|Key[WASD]$)/.test(code)) return;
    if (this.source !== kind) {
      this.source = kind;
      this._emit('source', kind);
    }
  }

  pads() {
    return [...(navigator.getGamepads?.() || [])].filter((p) => p && p.connected);
  }
  pad() {
    const all = this.pads();
    if (!all.length) return null;
    return all.find((p) => p.index === this.selected) || all[0];
  }
  mapFor(pad) {
    if (!this.maps[pad.id]) this.maps[pad.id] = structuredClone(DEFAULT_MAPS[guessKind(pad)]);
    return this.maps[pad.id];
  }
  setMap(pad, map) {
    this.maps[pad.id] = map;
    save('maps', this.maps);
  }

  /** Switch level: false/true, or 0..2 for a three-position mode switch. */
  static readSwitch(pad, s) {
    if (s.type === 'button') return pad.buttons[s.index]?.pressed ?? false;
    if (s.type === 'axis') {
      const v = pad.axes[s.index];
      if (v === undefined) return null;
      return s.invert ? v < -s.threshold : v > s.threshold;
    }
    return null;
  }

  readPad(pad, map = this.mapFor(pad)) {
    const out = {};
    for (const f of FUNCTIONS) {
      const ch = map.channels[f];
      const raw = pad.axes[ch.axis];
      if (raw === undefined) out[f] = 0;
      else out[f] = f === 'throttle' ? shapeThrottle(raw, ch) : shapeStick(raw, ch);
    }
    return out;
  }

  /** Spring-centred throttle as -1..1, so the centre can mean hover. */
  readCentre(pad) {
    const ch = this.mapFor(pad).channels.throttle;
    const raw = pad.axes[ch.axis];
    return raw === undefined ? 0 : shapeStick(raw, ch);
  }

  poll(dt, kbd) {
    const pad = this.pad();
    if (pad) {
      const map = this.mapFor(pad);
      const last = this.lastAxes[pad.index];
      const raw = pad.axes;
      if (!last) this.lastAxes[pad.index] = [...raw];
      else if (raw.some((v, i) => Math.abs(v - last[i]) > 0.12) || pad.buttons.some((b) => b.pressed)) {
        this.lastAxes[pad.index] = [...raw];
        this._use('pad');
      }
      for (const name of SWITCHES) {
        const s = map.switches[name];
        const v = Input.readSwitch(pad, s);
        const id = name;
        if (v !== null && this.prev[id] !== undefined && v !== this.prev[id]) {
          if (s.type === 'axis' && name === 'arm') this._emit('armSwitch', v);
          else if (s.type === 'axis' && name === 'mode') this._emit('modeSwitch', this._pos(pad, s));
          else if (v) this._emit(name);
        } else if (name === 'mode' && s.type === 'axis' && v !== null) {
          const p = this._pos(pad, s);
          if (this.modeSwitch !== null && p !== this.modeSwitch) this._emit('modeSwitch', p);
          this.modeSwitch = p;
        }
        if (name === 'arm') this.armSwitch = s.type === 'axis' ? v : null;
        this.prev[id] = v;
      }
      if (this.source === 'pad') {
        Object.assign(this.state, this.readPad(pad, map));
        this.half = map.channels.throttle.half;
        return this.state;
      }
    }
    this.half = true;
    this._keyboard(dt, kbd);
    return this.state;
  }

  _pos(pad, s) {
    const v = pad.axes[s.index] * (s.invert ? -1 : 1);
    return v < -0.33 ? 0 : v > 0.33 ? 2 : 1;
  }

  /** Keys drive a virtual stick with finite travel speed and spring return. */
  _keyboard(dt, { hover = 0.4, latch = false } = {}) {
    const k = this.captured ? new Set() : this.keys;
    const ax = (p, n) => (k.has(p) ? 1 : 0) - (k.has(n) ? 1 : 0);
    const fast = k.has('ShiftLeft') || k.has('ShiftRight') ? 1 : 0.62;
    const S = this.kb;
    const go = (name, target, up, back) => {
      const r = target === 0 ? back : up;
      S[name] += clamp(target - S[name], -r * dt, r * dt);
    };
    go('roll', ax('ArrowRight', 'ArrowLeft') * fast, 5, 8);
    go('pitch', ax('ArrowUp', 'ArrowDown') * fast, 5, 8);
    go('yaw', ax('KeyD', 'KeyA') * fast, 5, 8);
    go('cam', ax('KeyE', 'KeyQ'), 6, 10);
    const t = ax('KeyW', 'KeyS');
    if (latch) S.throttle = clamp(S.throttle + t * dt * 0.7, 0, 1);
    else {
      const goal = t > 0 ? Math.min(1, hover + (1 - hover) * 0.55 * (fast + 0.3)) : t < 0 ? hover * 0.25 : hover;
      S.throttle += clamp(goal - S.throttle, -4 * dt, 4 * dt);
    }
    Object.assign(this.state, S);
  }
}
