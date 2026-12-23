/**
 * Battery -> ESC -> brushless motor -> propeller.
 *
 * The motor is a DC-equivalent circuit driving the inertia of bell + prop, so
 * spool-up lag, voltage sag, falling punch on a tired pack and back-EMF
 * braking all come out of the same equations instead of being scripted.
 */
export const RHO = 1.225;

// Resting voltage of one LiPo cell against depth of discharge (0 = full).
const OCV = [4.2, 4.06, 3.98, 3.92, 3.87, 3.83, 3.8, 3.77, 3.73, 3.68, 3.3];

export class Battery {
  constructor({ cells, capacity, resistance }) {
    this.cells = cells;
    this.capacity = capacity; // Ah
    this.resistance = resistance; // ohm, whole pack
    this.used = 0; // Ah
    this.current = 0;
    this.endless = false;
    this.voltage = this.openCircuit();
  }

  get charge() {
    return Math.max(0, 1 - this.used / this.capacity);
  }

  openCircuit() {
    const d = Math.min(1, this.used / this.capacity) * 10;
    const i = Math.min(9, Math.floor(d));
    return (OCV[i] + (OCV[i + 1] - OCV[i]) * (d - i)) * this.cells;
  }

  /** Feed the total draw of this step; returns the sagged terminal voltage. */
  step(current, dt) {
    // Small electrochemical lag keeps the sag from chattering with the PID.
    this.current += (current - this.current) * Math.min(1, dt / 0.004);
    if (!this.endless) this.used += (Math.max(0, this.current) * dt) / 3600;
    this.voltage = Math.max(1, this.openCircuit() - this.current * this.resistance);
    return this.voltage;
  }
}

export class Motor {
  /**
   * @param p.kv         rpm per volt
   * @param p.resistance ohm, winding + ESC + leads
   * @param p.noLoad     no-load current, A
   * @param p.maxCurrent ESC limit, A
   * @param p.inertia    bell + prop, kg m^2
   * @param p.kT         static thrust coefficient, N / (rad/s)^2
   * @param p.kQ         static torque coefficient, N m / (rad/s)^2
   * @param p.radius     propeller radius, m
   * @param p.pitch      propeller pitch, m per revolution
   */
  constructor(p) {
    this.p = p;
    this.ke = 60 / (2 * Math.PI * p.kv); // V s/rad and N m/A
    this.omega = 0;
    this.current = 0;
    this.thrust = 0;
    this.airTorque = 0;
    this.shaftTorque = 0; // electromagnetic torque, reacted by the airframe
    this.area = Math.PI * p.radius * p.radius;
  }

  /**
   * @param duty   0..1 ESC command
   * @param vbat   supply voltage
   * @param axial  air-relative speed along the thrust axis (positive = climbing)
   * @param gain   thrust multiplier from ground effect, prop wash or damage
   * @returns battery-side current
   */
  step(duty, vbat, axial, gain, dt) {
    const { p, ke } = this;
    const w = this.omega;
    const volts = duty * vbat;
    let i = (volts - w * ke) / p.resistance;
    i = Math.max(-p.maxCurrent * 0.5, Math.min(p.maxCurrent, i));
    this.current = i;

    // Advance ratio unloads the blades: thrust reaches zero slightly above
    // the geometric pitch speed, and rises a little in slow descent.
    const zeroThrustSpeed = Math.max(0.5, (w / (2 * Math.PI)) * p.pitch * 1.25);
    const ratio = Math.max(-0.25, Math.min(1.4, axial / zeroThrustSpeed));
    const load = 1 - ratio;
    this.thrust = p.kT * w * w * load * gain;
    this.airTorque = p.kQ * w * w * Math.max(0.25, 1 - 0.75 * ratio);

    const em = ke * i;
    const drag = ke * p.noLoad * Math.min(1, w / 50);
    this.shaftTorque = em;
    this.omega = Math.max(0, w + ((em - drag - this.airTorque) / p.inertia) * dt);

    return i * duty + (duty > 0 ? 0.05 : 0);
  }

  /** Momentum-theory induced velocity in hover-like flow. */
  inducedVelocity() {
    return Math.sqrt(Math.max(0, this.thrust) / (2 * RHO * this.area));
  }
}
