/**
 * Pure input math: raw device axes -> calibrated, shaped stick values.
 * Kept free of DOM access so it can be unit tested.
 *
 * Function channels use the ranges the aircraft expect:
 *   roll, pitch, yaw : -1..1 (right, forward, right)
 *   throttle         :  0..1
 *   cam              : -1..1 (gimbal wheel, optional)
 */
export const FUNCTIONS = ['throttle', 'yaw', 'pitch', 'roll', 'cam'];
export const SWITCHES = ['arm', 'mode', 'reset', 'camera', 'action'];

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** Raw axis -> -1..1 with independent slopes either side of centre. */
export function normalizeAxis(raw, { min, center, max }) {
  const span = raw >= center ? max - center : center - min;
  if (span < 1e-3) return 0;
  return clamp((raw - center) / span, -1, 1);
}

/** Dead zone that rescales, so output still starts from zero at its edge. */
export function deadband(x, d) {
  const a = Math.abs(x);
  if (a <= d) return 0;
  return (Math.sign(x) * (a - d)) / (1 - d);
}

export const expoCurve = (x, e) => x * (1 - e) + x * x * x * e;

export function shapeStick(raw, ch) {
  let v = normalizeAxis(raw, ch);
  if (ch.invert) v = -v;
  return expoCurve(deadband(v, ch.deadband), ch.expo);
}

/**
 * Throttle has no centre detent on a transmitter: map min..max linearly.
 * On a self-centring pad stick `half` uses only the upper half of travel.
 */
export function shapeThrottle(raw, ch) {
  if (ch.half) return Math.max(0, shapeStick(raw, ch));
  const span = ch.max - ch.min;
  if (span < 1e-3) return 0;
  let v = clamp((raw - ch.min) / span, 0, 1);
  if (ch.invert) v = 1 - v;
  const d = ch.deadband;
  v = clamp((v - d) / (1 - 2 * d), 0, 1);
  const c = (v - 0.5) * 2;
  return expoCurve(c, ch.expo) * 0.5 + 0.5;
}

export function channel(axis, over = {}) {
  return { axis, min: -1, center: 0, max: 1, invert: false, deadband: 0.01, expo: 0, half: false, ...over };
}

const sw = (type, index, over = {}) => ({ type, index, threshold: 0.3, invert: false, ...over });

/**
 * Starting maps. A radio in USB joystick mode sends its channels in order, and
 * AETR (aileron, elevator, throttle, rudder) is the common default.
 */
export const DEFAULT_MAPS = {
  radio: {
    kind: 'radio',
    channels: {
      roll: channel(0),
      pitch: channel(1),
      throttle: channel(2),
      yaw: channel(3),
      cam: channel(-1),
    },
    switches: {
      arm: sw('axis', 4),
      mode: sw('axis', 5),
      reset: sw('none', 0),
      camera: sw('none', 0),
      action: sw('none', 0),
    },
  },
  pad: {
    kind: 'pad',
    channels: {
      yaw: channel(0, { deadband: 0.08, expo: 0.2 }),
      throttle: channel(1, { invert: true, deadband: 0.06, half: true }),
      roll: channel(2, { deadband: 0.08, expo: 0.2 }),
      pitch: channel(3, { invert: true, deadband: 0.08, expo: 0.2 }),
      cam: channel(-1),
    },
    switches: {
      arm: sw('button', 9),
      mode: sw('button', 3),
      reset: sw('button', 1),
      camera: sw('button', 2),
      action: sw('button', 0),
    },
  },
};

const PAD = /xbox|xinput|dualshock|dualsense|wireless controller|gamepad|joy-con|pro controller|stadia/i;
const RADIO = /edgetx|opentx|radiomaster|jumper|frsky|taranis|flysky|betafpv|tbs|spektrum|joystick|boxer|zorro|pocket|tx1[26]|tx15/i;

export function guessKind(pad) {
  if (pad.mapping === 'standard') return 'pad';
  if (RADIO.test(pad.id)) return 'radio';
  if (PAD.test(pad.id)) return 'pad';
  return 'radio';
}

/** Observes raw axes and answers "which one is the pilot moving?". */
export class AxisProbe {
  constructor(axes) {
    this.start(axes);
  }
  start(axes) {
    this.base = [...axes];
    this.min = [...axes];
    this.max = [...axes];
  }
  feed(axes) {
    axes.forEach((v, i) => {
      if (!(i in this.min)) this.base[i] = this.min[i] = this.max[i] = v;
      this.min[i] = Math.min(this.min[i], v);
      this.max[i] = Math.max(this.max[i], v);
    });
  }
  travel(i) {
    return this.max[i] - this.min[i];
  }
  /** Axis furthest from its starting value now, with direction. */
  moved(axes, threshold = 0.5, skip = []) {
    let best = null;
    axes.forEach((v, i) => {
      if (skip.includes(i)) return;
      const d = v - this.base[i];
      if (Math.abs(d) > threshold && (!best || Math.abs(d) > Math.abs(best.delta))) best = { axis: i, delta: d };
    });
    return best;
  }
}
