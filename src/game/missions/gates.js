import { Color, Group, Mesh, MeshStandardNodeMaterial, BoxGeometry, TorusGeometry, Quaternion, Vector3 } from 'three/webgpu';
import { plain } from '../../render/materials.js';

const UP = new Vector3(0, 1, 0);
const _a = new Vector3();
const _b = new Vector3();

export const GATE = { half: 1.4, ring: 2.3 };

/** Turn [x, z, h, kind] rows into gates that face along the course. */
export function layoutGates(rows, groundAt, { loop = false, scale = 1 } = {}) {
  const pts = rows.map((g) => (Array.isArray(g) ? { x: g[0], z: g[1], y: groundAt(g[0], g[1]) + g[2], kind: g[3] || 'square', lift: g[2] } : { kind: 'square', lift: 99, ...g }));
  return pts.map((p, i) => {
    const n = pts.length;
    const prev = i > 0 ? pts[i - 1] : loop ? pts[n - 1] : null;
    const next = i < n - 1 ? pts[i + 1] : loop ? pts[0] : null;
    const d = new Vector3();
    if (prev) d.add(_a.set(p.x - prev.x, 0, p.z - prev.z).normalize());
    if (next) d.add(_a.set(next.x - p.x, 0, next.z - p.z).normalize());
    if (d.lengthSq() < 1e-4) d.set(p.x - (prev ?? next).x, 0, p.z - (prev ?? next).z);
    d.normalize();
    const yaw = p.yaw ?? Math.atan2(-d.x, -d.z);
    const quat = new Quaternion().setFromAxisAngle(UP, yaw);
    // `flat: 1` is flown upwards, `flat: -1` is a dive gate.
    if (p.flat) quat.multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), (p.flat * Math.PI) / 2));
    return {
      pos: new Vector3(p.x, p.y, p.z),
      dir: new Vector3(0, 0, -1).applyQuaternion(quat),
      side: new Vector3(1, 0, 0).applyQuaternion(quat),
      top: new Vector3(0, 1, 0).applyQuaternion(quat),
      quat,
      yaw,
      kind: p.kind,
      lift: p.lift,
      flat: p.flat,
      size: (p.kind === 'ring' ? GATE.ring : GATE.half) * scale,
    };
  });
}

/** Did the straight move a -> b pass through the opening, the right way? */
export function crossed(gate, a, b) {
  const da = _a.copy(a).sub(gate.pos).dot(gate.dir);
  const db = _b.copy(b).sub(gate.pos).dot(gate.dir);
  if (da >= 0 || db < 0) return false;
  const t = da / (da - db);
  _a.copy(a).lerp(b, t).sub(gate.pos);
  const side = _a.dot(gate.side);
  const top = _a.dot(gate.top);
  if (gate.kind === 'ring') return Math.hypot(side, top) < gate.size;
  return Math.abs(side) < gate.size && Math.abs(top) < gate.size;
}

const IDLE = new Color(0x3b5562);
const NEXT = new Color(0xff6a2c);
const AFTER = new Color(0xb8a27c);

/** Gate frames with their own light strips, plus matching colliders. */
export class GateSet {
  constructor(gates, collision, night = 0) {
    this.group = new Group();
    this.gates = gates;
    this.gain = night ? 1.1 : 2.2; // night exposure is long; a brighter gate blinds the camera
    const frame = plain(0x27333c, { roughness: 0.6 });
    const cloth = plain(0xe6e0d2, { roughness: 0.9 });
    this.mats = gates.map(() => new MeshStandardNodeMaterial({ color: 0x111111, roughness: 0.4 }));
    gates.forEach((g, i) => {
      const o = new Group();
      const q = g.quat;
      o.position.copy(g.pos);
      o.quaternion.copy(q);
      const S = g.size;
      const add = (geo, mat, x, y, z = 0) => {
        const m = new Mesh(geo, mat);
        m.position.set(x, y, z);
        m.castShadow = m.receiveShadow = true;
        o.add(m);
        return m;
      };
      const solid = (x, y, w, h, d) => {
        const c = new Vector3(x, y, 0).applyQuaternion(q).add(g.pos);
        collision.addBox(c, new Vector3(w, h, d), q, 'gate');
      };
      if (g.kind === 'ring') {
        add(new TorusGeometry(S + 0.14, 0.12, 12, 56), frame, 0, 0);
        const led = add(new TorusGeometry(S + 0.02, 0.035, 8, 56), this.mats[i], 0, 0);
        led.castShadow = false;
        const n = 16;
        for (let k = 0; k < n; k++) {
          const a = ((k + 0.5) / n) * Math.PI * 2;
          const c = new Vector3(Math.cos(a) * (S + 0.14), Math.sin(a) * (S + 0.14), 0).applyQuaternion(q).add(g.pos);
          collision.addSphere(c, 0.24, 'gate');
        }
        // A pole when the ground is near, otherwise it hangs from a balloon.
        if (g.lift < 14 && !g.flat) {
          const h = g.lift - S + 0.4;
          if (h > 0.1) {
            add(new BoxGeometry(0.14, h, 0.14), frame, 0, -S - 0.2 - h / 2);
            solid(0, -S - 0.2 - h / 2, 0.14, h, 0.14);
          }
        }
      } else {
        const t = 0.24;
        const led = (w, h, x, y) => { add(new BoxGeometry(w, h, 0.3), this.mats[i], x, y).castShadow = false; };
        const leg = Math.max(0, g.lift - S) + 0.4;
        for (const s of [-1, 1]) {
          add(new BoxGeometry(t, S * 2 + t * 2, 0.26), cloth, s * (S + t / 2 + 0.03), 0);
          led(0.04, S * 2, s * (S + 0.01), 0);
          solid(s * (S + t / 2 + 0.03), 0, t, S * 2 + t * 2, 0.26);
          if (g.lift < 14 && !g.flat) {
            add(new BoxGeometry(0.1, leg, 0.1), frame, s * (S + t / 2), -S - t - leg / 2 + 0.05);
            solid(s * (S + t / 2), -S - t - leg / 2, 0.1, leg, 0.1);
          }
        }
        for (const s of [-1, 1]) {
          add(new BoxGeometry(S * 2, t, 0.26), s > 0 ? plain(0xc2562c, { roughness: 0.9 }) : cloth, 0, s * (S + t / 2 + 0.03));
          led(S * 2, 0.04, 0, s * (S + 0.01));
          solid(0, s * (S + t / 2 + 0.03), S * 2, t, 0.26);
        }
      }
      this.group.add(o);
    });
    this.mark(0);
  }

  /** Light the target gate and hint at the one after it. */
  mark(i, after = i + 1) {
    this.mats.forEach((m, k) => {
      const on = k === i;
      m.emissive.copy(on ? NEXT : k === after ? AFTER : IDLE);
      m.emissiveIntensity = on ? this.gain * 2 : k === after ? this.gain * 0.5 : this.gain * 0.2;
    });
  }

  dispose() {
    this.group.traverse((o) => o.isMesh && (o.geometry.dispose(), o.material.dispose()));
  }
}
