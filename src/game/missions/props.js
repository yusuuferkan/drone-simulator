import {
  BoxGeometry, CatmullRomCurve3, CylinderGeometry, DoubleSide, Group, Mesh, MeshBasicNodeMaterial, MeshStandardNodeMaterial, SphereGeometry, TorusGeometry, Vector3,
} from 'three/webgpu';
import { float, uv } from 'three/tsl';
import { plain } from '../../render/materials.js';

const put = (g, geo, mat, x = 0, y = 0, z = 0) => {
  const m = new Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  g.add(m);
  return m;
};
const lamp = (c, k = 3) => new MeshStandardNodeMaterial({ color: 0x111111, emissive: c, emissiveIntensity: k });

function boat() {
  const g = new Group();
  const hull = new BoxGeometry(2.6, 1.1, 7.6, 1, 1, 6);
  const p = hull.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const z = p.getZ(i);
    const bow = Math.max(0, (-z - 0.6) / 3.2);
    const low = p.getY(i) < 0 ? 0.68 : 1;
    p.setX(i, p.getX(i) * low * (1 - bow * bow * 0.96));
    if (p.getY(i) > 0) p.setY(i, 0.55 + bow * 0.45);
  }
  hull.computeVertexNormals();
  put(g, hull, plain(0xe6e0d2, { roughness: 0.35 }), 0, 0.25, 0);
  put(g, new BoxGeometry(2.7, 0.16, 4.4), plain(0xc2562c), 0, 0.62, 1.62);
  put(g, new BoxGeometry(1.7, 1.25, 2.3), plain(0x8a5c3a, { roughness: 0.7 }), 0, 1.35, 0.5);
  put(g, new BoxGeometry(1.74, 0.5, 2.0), plain(0x16222a, { roughness: 0.1, metalness: 0.4 }), 0, 1.6, 0.42);
  put(g, new BoxGeometry(2.0, 0.1, 2.8), plain(0xe6e0d2), 0, 2.02, 0.5);
  put(g, new CylinderGeometry(0.04, 0.05, 1.8, 8), plain(0xb0b4b4, { metalness: 0.7 }), 0, 2.9, 1.2);
  put(g, new SphereGeometry(0.09, 12, 8), lamp(0xffd090, 4), 0, 3.8, 1.2);
  return { group: g, size: 7.5, lift: 0.9 };
}

function wheels(g, xs, zs, r = 0.42) {
  const geo = new CylinderGeometry(r, r, 0.3, 24).rotateZ(Math.PI / 2);
  const m = plain(0x181a1c, { roughness: 0.9 });
  const out = [];
  for (const x of xs) for (const z of zs) out.push(put(g, geo, m, x, r, z));
  return out;
}

function truck(color = 0x3f6f7c) {
  const g = new Group();
  const w = wheels(g, [-0.95, 0.95], [-1.75, 1.6]);
  put(g, new BoxGeometry(2.0, 0.5, 5.2), plain(0x24292d), 0, 0.72, 0);
  put(g, new BoxGeometry(2.05, 0.75, 1.5), plain(color, { roughness: 0.3 }), 0, 1.15, -1.9);
  const cab = put(g, new BoxGeometry(1.95, 0.85, 1.5), plain(0x141c22, { roughness: 0.08, metalness: 0.4 }), 0, 1.85, -0.9);
  cab.scale.set(0.94, 1, 1);
  put(g, new BoxGeometry(2.0, 0.12, 1.45), plain(color, { roughness: 0.3 }), 0, 2.32, -0.85);
  put(g, new BoxGeometry(2.05, 0.7, 1.55), plain(color, { roughness: 0.3 }), 0, 1.1, -0.85);
  put(g, new BoxGeometry(2.1, 0.75, 2.6), plain(0xc7b48c, { roughness: 0.8 }), 0, 1.3, 1.25);
  for (const x of [-0.7, 0.7]) {
    put(g, new BoxGeometry(0.4, 0.2, 0.06), lamp(0xfff0d0, 5), x, 1.2, -2.66);
    put(g, new BoxGeometry(0.3, 0.16, 0.06), lamp(0xff2010, 3), x, 1.2, 2.58);
  }
  return { group: g, size: 5.2, lift: 1.2, wheels: w, radius: 0.42 };
}

function tram() {
  const g = new Group();
  // Two cars that turn on their own; `at` is metres ahead of the coupling.
  const cars = [6.2, -6.2].map((at) => {
    const c = new Group();
    put(c, new BoxGeometry(2.5, 2.5, 11.8), plain(0xc2562c, { roughness: 0.3 }), 0, 1.75, 0);
    put(c, new BoxGeometry(2.54, 0.95, 11), lamp(0xffd9a0, 1.2), 0, 2.15, 0);
    put(c, new BoxGeometry(2.3, 0.3, 11.2), plain(0xe6e0d2), 0, 3.15, 0);
    if (at > 0) for (const x of [-0.8, 0.8]) put(c, new BoxGeometry(0.4, 0.25, 0.06), lamp(0xfff0d0, 6), x, 1.0, -5.94);
    g.add(c);
    return { group: c, at };
  });
  put(g, new CylinderGeometry(1.05, 1.05, 2.2, 20), plain(0x20262a), 0, 1.7, 0);
  return { group: g, size: 24, lift: 1.8, cars };
}

const SUBJECTS = { boat, truck, tram };

/** A vehicle on a closed smooth path. */
export class Subject {
  constructor(kind, path, speed, heightAt, tilt = true) {
    const s = SUBJECTS[kind]();
    Object.assign(this, s);
    this.tilt = tilt;
    this.heightAt = heightAt;
    this.speed = speed;
    this.curve = new CatmullRomCurve3(path.map(([x, z]) => new Vector3(x, 0, z)), true, 'centripetal');
    this.curve.arcLengthDivisions = 400;
    this.length = this.curve.getLength();
    this.s = 0;
    this.focus = new Vector3();
    this.vel = new Vector3();
    this.place(0);
  }
  /** Distance along the path of the point closest to (x, z). */
  nearest(x, z) {
    let best = 1e9;
    let at = 0;
    for (let i = 0; i < 400; i++) {
      const p = this.curve.getPointAt(i / 400);
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < best) { best = d; at = (i / 400) * this.length; }
    }
    return at;
  }
  place(dt) {
    this.s = (this.s + this.speed * dt) % this.length;
    const p = this.curve.getPointAt(this.s / this.length);
    const d = this.curve.getTangentAt(this.s / this.length);
    const g = this.group;
    p.y = this.heightAt(p.x, p.z);
    g.position.copy(p);
    let pitch = 0;
    if (this.tilt) {
      const h = this.size * 0.35;
      // Sample along the path: a straight line would leave the track in a bend.
      const at = (o) => {
        const q = this.curve.getPointAt((((this.s + o) / this.length) % 1 + 1) % 1);
        return this.heightAt(q.x, q.z);
      };
      pitch = Math.max(-0.5, Math.min(0.5, Math.atan2(at(h) - at(-h), 2 * h)));
    }
    g.rotation.set(pitch, Math.atan2(-d.x, -d.z), 0, 'YXZ');
    if (this.cars) {
      g.rotation.set(0, 0, 0);
      const on = (o) => this.curve.getPointAt((((this.s + o) / this.length) % 1 + 1) % 1);
      for (const c of this.cars) {
        // Bogies 4 m either side of the car's middle ride on the track.
        const a = on(c.at + 4);
        const b = on(c.at - 4);
        a.y = this.heightAt(a.x, a.z);
        b.y = this.heightAt(b.x, b.z);
        c.group.position.addVectors(a, b).multiplyScalar(0.5).sub(p);
        c.group.rotation.set(Math.atan2(a.y - b.y, 8), Math.atan2(b.x - a.x, b.z - a.z), 0, 'YXZ');
      }
    }
    for (const w of this.wheels || []) w.rotation.x -= (this.speed * dt) / this.radius;
    this.focus.copy(p);
    this.focus.y += this.lift;
    this.vel.copy(d).multiplyScalar(this.speed);
  }
}

/** Big floating hoop for aeroplanes: something to aim at, nothing to hit. */
export function hoop(pos, dir, radius = 13) {
  const m = new MeshBasicNodeMaterial({ color: 0xff6a2c, transparent: true, opacity: 0.85, side: DoubleSide });
  const g = new Mesh(new TorusGeometry(radius, 0.35, 10, 64), m);
  g.position.copy(pos);
  g.rotation.y = Math.atan2(-dir.x, -dir.z);
  return g;
}

/** Vertical light column over a survey point. */
export function beacon(x, y, z, r, h, color = 0xff6a2c) {
  const m = new MeshBasicNodeMaterial({ color, transparent: true, depthWrite: false, side: DoubleSide });
  m.opacityNode = float(1).sub(uv().y).pow(1.6).mul(0.34);
  const g = new Mesh(new CylinderGeometry(r, r, h, 48, 1, true), m);
  g.position.set(x, y + h / 2 - 2, z);
  return g;
}

export function crate() {
  const g = new Group();
  put(g, new BoxGeometry(0.3, 0.22, 0.3), plain(0xb98a55, { roughness: 0.85 }));
  put(g, new BoxGeometry(0.31, 0.225, 0.05), plain(0xe6e0d2));
  put(g, new BoxGeometry(0.05, 0.225, 0.31), plain(0xc2562c));
  return g;
}

export function pad(r, color) {
  const g = new Group();
  const disc = put(g, new CylinderGeometry(r, r + 0.15, 0.12, 48), plain(0x2c363d, { roughness: 0.9 }), 0, 0.0, 0);
  disc.castShadow = false;
  const ring = put(g, new TorusGeometry(r * 0.82, 0.05, 8, 64).rotateX(Math.PI / 2), lamp(color, 2.5), 0, 0.07, 0);
  ring.castShadow = false;
  put(g, new BoxGeometry(r * 0.7, 0.02, 0.12), plain(0xe6e0d2), 0, 0.07, 0).castShadow = false;
  put(g, new BoxGeometry(0.12, 0.02, r * 0.7), plain(0xe6e0d2), 0, 0.07, 0).castShadow = false;
  return g;
}

export function cord() {
  const m = new Mesh(new CylinderGeometry(0.006, 0.006, 1, 6), plain(0xe0d8c8));
  m.castShadow = true;
  return m;
}
