/**
 * Stick shaping. A rate profile has three numbers per axis:
 *   center : deg/s per unit stick around the middle (feel)
 *   max    : deg/s at full stick
 *   expo   : 0..1, how late the curve bends towards `max`
 * The curve is odd, monotonic, has slope `center` at zero and hits `max` at 1.
 */
export function rateCurve(x, { center, max, expo }) {
  const a = Math.min(1, Math.abs(x));
  const c = Math.min(center, max);
  const bend = a * (Math.pow(a, 5) * expo + a * (1 - expo));
  return Math.sign(x) * (a * c + (max - c) * bend);
}

/** Classic cubic expo for angle-type commands. */
export const expo = (x, e) => x * (1 - e) + x * x * x * e;

/** Throttle curve that is flat around `mid` and still reaches 0 and 1. */
export function throttleCurve(t, mid = 0.5, e = 0) {
  const d = t - mid;
  const span = d > 0 ? 1 - mid : mid;
  if (span <= 0) return t;
  return mid + span * expo(d / span, e);
}

export const RATE_PRESETS = {
  Freestyle: {
    roll: { center: 200, max: 760, expo: 0.5 },
    pitch: { center: 200, max: 760, expo: 0.5 },
    yaw: { center: 180, max: 560, expo: 0.4 },
  },
  Race: {
    roll: { center: 260, max: 620, expo: 0.3 },
    pitch: { center: 260, max: 620, expo: 0.3 },
    yaw: { center: 240, max: 540, expo: 0.25 },
  },
  Cruise: {
    roll: { center: 120, max: 420, expo: 0.6 },
    pitch: { center: 120, max: 420, expo: 0.6 },
    yaw: { center: 100, max: 320, expo: 0.5 },
  },
};
