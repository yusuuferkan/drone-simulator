import { Quad } from './quad.js';
import { Plane } from './plane.js';
import { RATE_PRESETS } from './rates.js';

/** Airframe database. Units are SI unless noted. */
export const AIRFRAMES = {
  swift: {
    type: 'quad',
    name: 'Swift 5',
    role: 'FPV freestyle and race quad',
    blurb: '5 inch props, 6S, about 10:1 thrust to weight.',
    modes: ['acro', 'horizon', 'angle'],
    defaultMode: 'acro',
    mass: 0.68,
    inertia: [0.0036, 0.0061, 0.0031], // pitch, yaw, roll
    arm: [0.08, 0.012, 0.08],
    hullRadius: 0.045,
    cda: [0.0115, 0.021, 0.0095],
    cpHeight: 0.006,
    angularDrag: 1.2e-5,
    rotorDrag: 2.6e-5,
    washGain: 1,
    crashSpeed: 11,
    avionicsCurrent: 0.7,
    idle: 0.055,
    bandwidth: 54,
    angleLimit: 55,
    motor: {
      kv: 1950,
      resistance: 0.095,
      noLoad: 1.4,
      maxCurrent: 55,
      inertia: 7.6e-6,
      kT: 1.5e-6,
      kQ: 2.15e-8,
      radius: 0.065,
      pitch: 0.109,
    },
    battery: { cells: 6, capacity: 1.3, resistance: 0.016 },
    rates: RATE_PRESETS.Freestyle,
    camera: { tilt: 28, fov: 118, offset: [0, 0.03, -0.075] },
  },
  heron: {
    type: 'quad',
    name: 'Heron 9',
    role: 'Camera platform with position hold',
    blurb: '9.4 inch props, 4S, three-axis gimbal. Hands off, it stays put.',
    modes: ['hold', 'angle'],
    defaultMode: 'hold',
    mass: 0.91,
    inertia: [0.0092, 0.0155, 0.0078],
    arm: [0.135, 0.02, 0.11],
    hullRadius: 0.06,
    legs: 0.075,
    cda: [0.019, 0.034, 0.015],
    cpHeight: 0.004,
    angularDrag: 4e-5,
    rotorDrag: 5.0e-5,
    washGain: 0.7,
    crashSpeed: 8,
    avionicsCurrent: 1.1,
    idle: 0.06,
    bandwidth: 22,
    angleLimit: 32,
    motor: {
      kv: 880,
      resistance: 0.16,
      noLoad: 0.5,
      maxCurrent: 24,
      inertia: 5.6e-5,
      kT: 1.0e-5,
      kQ: 1.45e-7,
      radius: 0.119,
      pitch: 0.127,
    },
    battery: { cells: 4, capacity: 5.0, resistance: 0.03 },
    rates: RATE_PRESETS.Cruise,
    hold: {
      profiles: {
        cine: { speed: 5, climb: 2, sink: 1.5, accel: 2.2, tilt: 18, yaw: 35, yawTau: 0.35 },
        normal: { speed: 12, climb: 5, sink: 3.5, accel: 6, tilt: 28, yaw: 90, yawTau: 0.18 },
        sport: { speed: 19, climb: 7, sink: 5, accel: 10, tilt: 36, yaw: 140, yawTau: 0.12 },
      },
    },
    camera: { gimbal: true, tilt: 0, fov: 62, offset: [0, -0.045, -0.12] },
  },
  albatross: {
    type: 'plane',
    name: 'Albatross',
    role: 'Fixed wing with tail and rudder',
    blurb: '1.3 m tractor aeroplane. Honest stall, rolls out on wheels.',
    modes: ['stabilize', 'rate', 'manual', 'cruise'],
    defaultMode: 'stabilize',
    mass: 1.15,
    inertia: [0.052, 0.098, 0.05],
    cruise: 15,
    stallSpeed: 8.2,
    slipstream: 0.55,
    propSpin: 1,
    thrustLine: [0.0, -0.33, -1.5],
    wing: {
      span: 1.3, chord: 0.2, z: 0.012, height: 0.05, sweep: 0, dihedral: 3.5,
      incidence: 2.0, washout: 1.2, alpha0: 2.6, stall: 13.5, cd0: 0.013, oswald: 0.82,
      cm0: -0.045, controlPanels: 2, throw: 22,
    },
    tail: { area: 0.052, span: 0.46, ar: 4.0, z: 0.68, height: 0.04, incidence: 0, throw: 24 },
    fins: [{ area: 0.026, ar: 1.6, z: 0.7, height: 0.1, throw: 26 }],
    cda: [0.028, 0.03, 0.0042],
    crashSpeed: 7,
    avionicsCurrent: 0.8,
    motor: {
      kv: 1050, resistance: 0.075, noLoad: 1.0, maxCurrent: 40, inertia: 3.8e-5,
      kT: 9.6e-6, kQ: 1.75e-7, radius: 0.114, pitch: 0.152,
    },
    battery: { cells: 4, capacity: 2.6, resistance: 0.028 },
    rates: { roll: 220, pitch: 120, bank: 50, climb: 28, expo: 0.35 },
    gains: { roll: 0.1, rollFF: 0.13, pitch: 0.16, pitchFF: 0.16 },
    contacts: [
      { r: [-0.14, -0.13, -0.09], radius: 0.035, friction: 0.7, roll: 0.96 },
      { r: [0.14, -0.13, -0.09], radius: 0.035, friction: 0.7, roll: 0.96 },
      { r: [0, -0.05, 0.7], radius: 0.015, friction: 0.5, roll: 0.9 },
      { r: [0, 0, -0.34], radius: 0.045 },
      { r: [-0.63, 0.08, 0.02], radius: 0.02, friction: 0.35 },
      { r: [0.63, 0.08, 0.02], radius: 0.02, friction: 0.35 },
      { r: [0, 0.2, 0.7], radius: 0.02 },
    ],
    camera: { tilt: 2, fov: 95, offset: [0, 0.1, -0.12] },
  },
  tern: {
    type: 'plane',
    name: 'Tern',
    role: 'Swept flying wing with elevons',
    blurb: '1 m pusher wing. Fast, slippery, no rudder.',
    modes: ['stabilize', 'rate', 'manual', 'cruise'],
    defaultMode: 'stabilize',
    elevon: true,
    mass: 0.82,
    inertia: [0.0165, 0.052, 0.036],
    cruise: 19,
    stallSpeed: 9.0,
    slipstream: 0.2,
    propSpin: -1,
    thrustLine: [0.0, 0.16, 0],
    wing: {
      span: 1.0, chord: 0.215, z: -0.068, height: 0, sweep: 25, dihedral: 0.5,
      incidence: 0, washout: 2.2, alpha0: 1.4, stall: 14, cd0: 0.011, oswald: 0.8,
      cm0: 0.012, controlPanels: 3, throw: 22,
    },
    fins: [
      { x: -0.49, area: 0.014, ar: 1.4, z: 0.22, height: 0.05 },
      { x: 0.49, area: 0.014, ar: 1.4, z: 0.22, height: 0.05 },
    ],
    cda: [0.02, 0.03, 0.0022],
    crashSpeed: 8,
    avionicsCurrent: 0.8,
    motor: {
      kv: 1900, resistance: 0.06, noLoad: 1.4, maxCurrent: 45, inertia: 1.3e-5,
      kT: 3.1e-6, kQ: 5.2e-8, radius: 0.0765, pitch: 0.127,
    },
    battery: { cells: 4, capacity: 2.2, resistance: 0.028 },
    rates: { roll: 300, pitch: 140, bank: 55, climb: 30, expo: 0.35 },
    gains: { roll: 0.07, rollFF: 0.08, pitch: 0.12, pitchFF: 0.12 },
    contacts: [
      { r: [0, -0.035, -0.14], radius: 0.02, friction: 0.35 },
      { r: [0, -0.035, 0.12], radius: 0.02, friction: 0.35 },
      { r: [-0.48, 0, 0.2], radius: 0.02, friction: 0.35 },
      { r: [0.48, 0, 0.2], radius: 0.02, friction: 0.35 },
      { r: [0, 0.04, 0], radius: 0.03 },
    ],
    camera: { tilt: 5, fov: 108, offset: [0, 0.05, -0.16] },
  },
};

/** Tunable fields exposed in the workshop screen, as multipliers. */
export const TWEAKS = {
  quad: [
    { id: 'mass', label: 'Mass', min: 0.6, max: 1.8 },
    { id: 'thrust', label: 'Prop thrust', min: 0.6, max: 1.4 },
    { id: 'kv', label: 'Motor KV', min: 0.7, max: 1.3 },
    { id: 'drag', label: 'Air drag', min: 0.4, max: 2.5 },
    { id: 'capacity', label: 'Battery size', min: 0.4, max: 3 },
  ],
  plane: [
    { id: 'mass', label: 'Mass', min: 0.7, max: 1.8 },
    { id: 'thrust', label: 'Prop thrust', min: 0.6, max: 1.6 },
    { id: 'span', label: 'Wing span', min: 0.8, max: 1.3 },
    { id: 'drag', label: 'Air drag', min: 0.4, max: 2.5 },
    { id: 'capacity', label: 'Battery size', min: 0.4, max: 3 },
  ],
};

export function configure(id, tweaks = {}) {
  const p = structuredClone(AIRFRAMES[id]);
  const m = tweaks.mass ?? 1;
  p.mass *= m;
  p.inertia = p.inertia.map((v) => v * m);
  const t = tweaks.thrust ?? 1;
  p.motor.kT *= t;
  p.motor.kQ *= t;
  p.motor.kv *= tweaks.kv ?? 1;
  p.cda = p.cda.map((v) => v * (tweaks.drag ?? 1));
  p.battery.capacity *= tweaks.capacity ?? 1;
  if (p.wing) p.wing.span *= tweaks.span ?? 1;
  return p;
}

export function createAircraft(id, tweaks) {
  const p = configure(id, tweaks);
  const a = p.type === 'quad' ? new Quad(p) : new Plane(p);
  a.id = id;
  return a;
}
