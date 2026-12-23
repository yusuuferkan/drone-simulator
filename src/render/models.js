import {
  BoxGeometry, BufferAttribute, BufferGeometry, CapsuleGeometry, CircleGeometry, Color, CylinderGeometry, DoubleSide, ExtrudeGeometry, Group, LatheGeometry, Mesh, MeshBasicNodeMaterial,
  MeshPhysicalNodeMaterial, MeshStandardNodeMaterial, Shape, SphereGeometry, TorusGeometry, Vector2, Vector3,
} from 'three/webgpu';
import { abs, atan, float, fract, length, positionLocal, sin, smoothstep, time, uniform, uv, vec3 } from 'three/tsl';

/** Aircraft built from primitives at true scale, one model per airframe. */
const carbon = () => {
  const m = new MeshStandardNodeMaterial({ roughness: 0.42, metalness: 0.2 });
  const w = uv().mul(60);
  const weave = sin(w.x.add(w.y).mul(3.14)).mul(sin(w.x.sub(w.y).mul(3.14)));
  m.colorNode = vec3(0.022, 0.023, 0.026).mul(weave.mul(0.4).add(1));
  m.roughnessNode = weave.mul(0.12).add(0.42);
  return m;
};
const std = (color, roughness = 0.5, metalness = 0, extra = {}) => new MeshStandardNodeMaterial({ color, roughness, metalness, ...extra });
const glow = (color, k = 4) => new MeshStandardNodeMaterial({ color: 0x000000, emissive: color, emissiveIntensity: k });
const add = (g, geo, mat, x = 0, y = 0, z = 0) => {
  const m = new Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  g.add(m);
  return m;
};

/** One prop: real blades at low rpm fade into a streaked disc at speed. */
function propeller(radius, blades, tint) {
  const g = new Group();
  const spin = new Group();
  const c = radius * 0.2;
  const P = [];
  const I = [];
  const rows = 9;
  for (let b = 0; b < blades; b++) {
    const a = (b / blades) * Math.PI * 2;
    const base = P.length / 3;
    for (let i = 0; i <= rows; i++) {
      const t = i / rows;
      const r = radius * (0.1 + 0.9 * t);
      const w = c * (0.55 + 0.9 * Math.sin(Math.PI * Math.min(1, t * 0.85 + 0.12))) * (t > 0.95 ? 0.5 : 1) * 0.5;
      const pitch = 0.62 - 0.42 * t;
      for (const s of [-1, 1]) {
        const lx = r;
        const lz = s * w + t * c * 0.25;
        const ly = -s * w * Math.tan(pitch) * 0.8;
        P.push(lx * Math.cos(a) - lz * Math.sin(a), ly, lx * Math.sin(a) + lz * Math.cos(a));
      }
      if (i) {
        const k = base + i * 2;
        I.push(k - 2, k, k - 1, k - 1, k, k + 1);
      }
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(P), 3));
  geo.setIndex(I);
  geo.computeVertexNormals();
  geo.setAttribute('uv', new BufferAttribute(new Float32Array((P.length / 3) * 2), 2));
  const bladeMat = std(tint, 0.35, 0, { side: DoubleSide, transparent: true });
  const blade = add(spin, geo, bladeMat);
  add(spin, new CylinderGeometry(radius * 0.09, radius * 0.1, radius * 0.1, 14), std(0x222428, 0.35, 0.7));
  g.add(spin);

  const amount = uniform(0);
  const disc = new MeshStandardNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide, roughness: 0.4 });
  const p = positionLocal.xy;
  const r = length(p).div(radius);
  const ang = atan(p.y, p.x).div(6.2832).mul(blades);
  const streak = abs(fract(ang.add(time.mul(7.3))).sub(0.5)).mul(2);
  disc.colorNode = vec3(...new Color(tint).toArray());
  disc.opacityNode = smoothstep(1.0, 0.97, r).mul(smoothstep(0.1, 0.2, r)).mul(streak.mul(0.14).add(0.13)).mul(amount);
  const d = new Mesh(new CircleGeometry(radius, 40), disc);
  d.rotation.x = -Math.PI / 2;
  d.renderOrder = 5;
  g.add(d);
  g.userData.update = (omega, dir, dt) => {
    // Beyond ~40% of a blade pitch per frame, aliasing looks wrong: use disc.
    const f = Math.min(1, omega / 260);
    amount.value = f;
    blade.visible = f < 0.95;
    bladeMat.opacity = 1 - f * 0.9;
    spin.rotation.y += dir * Math.min(omega * dt, 0.9);
  };
  return g;
}

function motorPod(g, x, y, z, r, h, tint, propR, blades, propTint) {
  add(g, new CylinderGeometry(r, r * 1.02, h * 0.35, 20), std(0x17191c, 0.45, 0.6), x, y - h * 0.42, z);
  const bell = add(g, new CylinderGeometry(r * 0.92, r, h * 0.62, 20), std(tint, 0.28, 0.85), x, y + h * 0.05, z);
  bell.castShadow = true;
  const p = propeller(propR, blades, propTint);
  p.position.set(x, y + h * 0.5, z);
  g.add(p);
  return p;
}

const rounded = (w, h, r) => {
  const s = new Shape();
  s.moveTo(-w / 2 + r, -h / 2);
  s.lineTo(w / 2 - r, -h / 2);
  s.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r);
  s.lineTo(w / 2, h / 2 - r);
  s.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2);
  s.lineTo(-w / 2 + r, h / 2);
  s.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r);
  s.lineTo(-w / 2, -h / 2 + r);
  s.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2);
  return s;
};
const plate = (w, d, t, r) => {
  const g = new ExtrudeGeometry(rounded(w, d, r), { depth: t, bevelEnabled: false, curveSegments: 5 });
  g.rotateX(Math.PI / 2);
  g.translate(0, t / 2, 0);
  return g;
};

export function swiftModel(p, accent = 0xc2562c) {
  const g = new Group();
  const cf = carbon();
  const [ax, ay, az] = p.arm;
  const props = [];
  add(g, plate(0.05, 0.155, 0.004, 0.012), cf, 0, 0, 0);
  add(g, plate(0.044, 0.15, 0.0025, 0.012), cf, 0, 0.028, 0);
  for (const x of [-0.017, 0.017]) for (const z of [-0.062, -0.02, 0.03, 0.064]) add(g, new CylinderGeometry(0.0025, 0.0025, 0.026, 8), std(accent, 0.35, 0.7), x, 0.014, z);
  add(g, new BoxGeometry(0.036, 0.012, 0.036), std(0x101a14, 0.6), 0, 0.009, 0.004);
  add(g, new BoxGeometry(0.033, 0.006, 0.033), std(0x16211a, 0.5), 0, 0.02, 0.004);
  // Pack and strap on top.
  add(g, new BoxGeometry(0.038, 0.036, 0.076), std(0x24282d, 0.6), 0, 0.049, 0.012);
  add(g, new BoxGeometry(0.0395, 0.0375, 0.018), std(accent, 0.75), 0, 0.049, 0.014);
  const lead = add(g, new CylinderGeometry(0.003, 0.003, 0.05, 6), std(0xa02018, 0.6), 0.012, 0.036, 0.066);
  lead.rotation.x = 1.0;
  // Camera in side plates.
  const cam = new Group();
  add(cam, new BoxGeometry(0.019, 0.019, 0.018), std(0x111215, 0.4));
  const lens = add(cam, new CylinderGeometry(0.0075, 0.0085, 0.014, 18), std(0x050608, 0.2, 0.3), 0, 0, -0.014);
  lens.rotation.x = Math.PI / 2;
  add(cam, new SphereGeometry(0.0065, 14, 10), std(0x0a1a30, 0.04, 0.4), 0, 0, -0.019);
  cam.position.set(0, 0.015, -0.074);
  cam.rotation.x = (p.camera.tilt * Math.PI) / 180;
  cam.name = 'cam';
  g.add(cam);
  for (const x of [-0.0125, 0.0125]) add(g, new BoxGeometry(0.002, 0.025, 0.026), cf, x, 0.014, -0.07);
  const ant = add(g, new CylinderGeometry(0.0018, 0.0018, 0.05, 6), std(0x15171a, 0.6), 0, 0.045, 0.08);
  ant.rotation.x = 0.6;
  add(g, new CylinderGeometry(0.008, 0.008, 0.012, 12), std(accent, 0.4), 0, 0.067, 0.095);
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {
    const arm = add(g, new BoxGeometry(0.014, 0.006, Math.hypot(ax, az)), cf, (sx * ax) / 2, -0.002, (sz * az) / 2);
    arm.rotation.y = Math.atan2(sx * ax, sz * az);
    add(g, new BoxGeometry(0.02, 0.002, 0.004), glow(sz < 0 ? 0xe8e2d0 : 0xff3a14, 3), sx * ax * 0.62, 0.003, sz * az * 0.62).rotation.y = arm.rotation.y;
    props.push(motorPod(g, sx * ax, ay - 0.004, sz * az, 0.0135, 0.019, accent, p.motor.radius, 3, 0x8fa3b5));
  });
  g.userData.props = props;
  g.userData.spin = [-1, 1, 1, -1];
  return g;
}

export function heronModel(p, accent = 0xc2562c) {
  const g = new Group();
  const shell = std(0xd9d5cb, 0.42, 0.05);
  const dark = std(0x24282d, 0.5, 0.2);
  const body = add(g, new CapsuleGeometry(0.043, 0.12, 8, 20), shell);
  body.rotation.x = Math.PI / 2;
  body.scale.set(1.08, 1, 0.82);
  add(g, plate(0.062, 0.12, 0.014, 0.014), dark, 0, 0.03, 0.02);
  add(g, new BoxGeometry(0.05, 0.004, 0.012), std(accent, 0.5), 0, 0.0385, -0.03);
  for (const x of [-0.02, 0.02]) add(g, new SphereGeometry(0.0085, 14, 10), std(0x05070a, 0.08, 0.3), x, 0.006, -0.098);
  const [ax, ay, az] = p.arm;
  const props = [];
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {
    const from = new Vector3(sx * 0.035, 0.0, sz * 0.055);
    const to = new Vector3(sx * ax, ay - 0.015, sz * az);
    const len = from.distanceTo(to);
    const arm = add(g, new CapsuleGeometry(0.0085, len, 6, 12), sz < 0 ? shell : dark);
    arm.position.copy(from).lerp(to, 0.5);
    arm.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), to.clone().sub(from).normalize());
    add(g, new CylinderGeometry(0.005, 0.0035, p.legs, 8), dark, sx * ax * 0.75, -p.legs / 2, sz * az * 0.75);
    add(g, new SphereGeometry(0.0045, 8, 6), glow(sz < 0 ? 0xff2a18 : 0x30ff60, 5), sx * ax, ay - 0.026, sz * az);
    props.push(motorPod(g, sx * ax, ay, sz * az, 0.014, 0.022, 0x3a3f46, p.motor.radius, 2, 0x4a5058));
  });
  const yaw = new Group();
  yaw.position.set(0, -0.032, -0.085);
  add(yaw, new CylinderGeometry(0.011, 0.011, 0.014, 14), dark);
  const roll = new Group();
  const pitch = new Group();
  roll.position.y = -0.022;
  const eye = add(pitch, new SphereGeometry(0.019, 20, 14), dark);
  eye.scale.set(1.05, 0.95, 1);
  const l = add(pitch, new CylinderGeometry(0.0105, 0.012, 0.012, 20), std(0x0c0e11, 0.25, 0.4), 0, 0, -0.018);
  l.rotation.x = Math.PI / 2;
  add(pitch, new SphereGeometry(0.0085, 16, 12), std(0x0b1c33, 0.03, 0.5), 0, 0, -0.0215);
  roll.add(pitch);
  yaw.add(roll);
  g.add(yaw);
  g.userData.gimbal = { yaw, roll, pitch };
  g.userData.props = props;
  g.userData.spin = [-1, 1, 1, -1];
  return g;
}

/** Airfoil loft from root to tip. Returns one side; x grows outward. */
function wingGeometry({ span, root, tip, thick, sweep, dihedral, washout, from = 0, to = 1, c0 = 0, c1 = 1 }) {
  const P = [];
  const U = [];
  const I = [];
  const N = 14;
  const rows = 8;
  const prof = (t) => 5 * thick * (0.2969 * Math.sqrt(t) - 0.126 * t - 0.3516 * t * t + 0.2843 * t ** 3 - 0.1036 * t ** 4);
  const camber = (t) => 0.03 * 4 * t * (1 - t);
  const ring = [];
  for (let i = 0; i <= N; i++) ring.push([c1 + (c0 - c1) * (0.5 - 0.5 * Math.cos((i / N) * Math.PI)), 1]);
  for (let i = 1; i < N; i++) ring.push([c0 + (c1 - c0) * (0.5 - 0.5 * Math.cos((i / N) * Math.PI)), -1]);
  for (let k = 0; k <= rows; k++) {
    const s = from + ((to - from) * k) / rows;
    const chord = (root + (tip - root) * s) * (s > 0.97 ? 0.82 : 1);
    const y = s * span;
    const a = -washout * s;
    for (const [t, side] of ring) {
      const zz = (t - 0.25) * chord;
      const yy = (camber(t) + side * prof(t)) * chord * (s > 0.97 ? 0.5 : 1);
      P.push(y, yy * Math.cos(a) - zz * Math.sin(a) + y * Math.tan(dihedral), zz * Math.cos(a) + yy * Math.sin(a) + y * Math.tan(sweep));
      U.push(s, t);
    }
  }
  const M = ring.length;
  for (let k = 0; k < rows; k++)
    for (let i = 0; i < M; i++) {
      const a = k * M + i;
      const b = k * M + ((i + 1) % M);
      I.push(a, a + M, b, b, a + M, b + M);
    }
  for (const k of [0, rows]) {
    const o = k * M;
    for (let i = 1; i < M - 1; i++) k ? I.push(o, o + i + 1, o + i) : I.push(o, o + i, o + i + 1);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(P), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(U), 2));
  g.setIndex(I);
  g.computeVertexNormals();
  return g;
}

const mirror = (g) => {
  const c = g.clone();
  c.scale(-1, 1, 1);
  const ix = c.index.array;
  for (let i = 0; i < ix.length; i += 3) [ix[i], ix[i + 1]] = [ix[i + 1], ix[i]];
  c.computeVertexNormals();
  return c;
};

const foam = (color) => {
  const m = new MeshStandardNodeMaterial({ color, roughness: 0.62, side: DoubleSide });
  return m;
};

/** Barred wing panel: tail-band pattern shared with the logo. */
const barred = (base, bar) => {
  const m = foam(base);
  const s = uv().x;
  const k = smoothstep(0.42, 0.44, abs(fract(s.mul(7)).sub(0.5))).mul(smoothstep(0.62, 0.64, s)).mul(smoothstep(0.12, 0.14, uv().y));
  m.colorNode = vec3(...new Color(base).toArray()).mul(float(1).sub(k)).add(vec3(...new Color(bar).toArray()).mul(k));
  return m;
};

function hinged(g, geo, mat, hinge, axis) {
  geo.translate(-hinge.x, -hinge.y, -hinge.z);
  const m = add(g, geo, mat, hinge.x, hinge.y, hinge.z);
  m.userData.axis = axis.normalize();
  return m;
}
const deflect = (m, a) => m.quaternion.setFromAxisAngle(m.userData.axis, a);

export function albatrossModel(p, accent = 0xc2562c) {
  const g = new Group();
  const skin = foam(0xe6e0d2);
  const slate = foam(0x5d7185);
  const rust = foam(accent);
  const W = p.wing;
  const half = W.span / 2;
  const di = (W.dihedral * Math.PI) / 180;
  const base = { span: half, root: W.chord * 1.12, tip: W.chord * 0.86, thick: 0.115, sweep: 0, dihedral: di, washout: 0.02 };
  const wing = barred(0xe6e0d2, accent);
  const surf = { ail: [], ele: [], rud: [] };
  for (const s of [-1, 1]) {
    const m = (geo) => (s < 0 ? mirror(geo) : geo);
    const w1 = add(g, m(wingGeometry({ ...base, c1: 0.76 })), wing, 0, W.height, W.z);
    w1.castShadow = true;
    add(g, m(wingGeometry({ ...base, c0: 0.755, to: 0.48 })), skin, 0, W.height, W.z);
    const ag = m(wingGeometry({ ...base, c0: 0.765, from: 0.49, to: 0.965 }));
    ag.translate(0, W.height, W.z);
    const y0 = half * 0.72;
    const h = new Vector3(s * y0, W.height + y0 * Math.tan(di) + 0.004, W.z + 0.52 * W.chord * 0.98);
    surf.ail.push([hinged(g, ag, rust, h, new Vector3(1, s * Math.sin(di), 0)), s]);
  }
  // Fuselage by lathe, slightly squashed.
  const pts = [[0, -0.36], [0.034, -0.35], [0.046, -0.31], [0.058, -0.2], [0.062, -0.08], [0.056, 0.06], [0.036, 0.25], [0.02, 0.5], [0.013, 0.76], [0, 0.765]].map(([r, z]) => new Vector2(r, z));
  const f = add(g, new LatheGeometry(pts, 24), slate);
  f.rotation.x = Math.PI / 2;
  f.scale.set(0.92, 1, 1.1);
  const canopy = add(g, new SphereGeometry(0.05, 24, 14), new MeshPhysicalNodeMaterial({ color: 0x10161c, roughness: 0.06, metalness: 0.2, clearcoat: 1 }), 0, 0.044, -0.13);
  canopy.scale.set(0.82, 0.72, 2.1);
  const T = p.tail;
  const tb = { span: T.span / 2, root: 0.13, tip: 0.095, thick: 0.08, sweep: 0.12, dihedral: 0, washout: 0 };
  for (const s of [-1, 1]) {
    const m = (geo) => (s < 0 ? mirror(geo) : geo);
    add(g, m(wingGeometry({ ...tb, c1: 0.6 })), skin, 0, T.height - 0.02, T.z);
    const e = m(wingGeometry({ ...tb, c0: 0.61, from: 0.05 }));
    e.translate(0, T.height - 0.02, T.z);
    surf.ele.push(hinged(g, e, rust, new Vector3(s * 0.12, T.height - 0.018, T.z + 0.045), new Vector3(1, 0, 0)));
  }
  const fb = { span: 0.2, root: 0.15, tip: 0.085, thick: 0.08, sweep: 0.35, dihedral: 0, washout: 0 };
  const up = (geo) => geo.rotateZ(Math.PI / 2);
  add(g, up(wingGeometry({ ...fb, c1: 0.62 })), slate, 0, 0.015, T.z - 0.01);
  const rg = up(wingGeometry({ ...fb, c0: 0.63 }));
  rg.translate(0, 0.015, T.z - 0.01);
  surf.rud.push(hinged(g, rg, rust, new Vector3(0, 0.08, T.z + 0.07), new Vector3(0, 1, 0.1)));
  // Gear.
  const wire = std(0x8b9097, 0.3, 0.9);
  const tyre = std(0x15161a, 0.85);
  for (const s of [-1, 1]) {
    const a = new Vector3(s * 0.03, -0.05, -0.08);
    const b = new Vector3(s * 0.14, -0.13, -0.09);
    const l = add(g, new CylinderGeometry(0.0035, 0.0035, a.distanceTo(b), 8), wire);
    l.position.copy(a).lerp(b, 0.5);
    l.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), b.clone().sub(a).normalize());
    const t = add(g, new TorusGeometry(0.024, 0.011, 10, 22), tyre, b.x, b.y, b.z);
    t.rotation.y = Math.PI / 2;
    add(g, new CylinderGeometry(0.02, 0.02, 0.008, 16), std(0xd9d5cb, 0.5), b.x, b.y, b.z).rotation.z = Math.PI / 2;
  }
  add(g, new CylinderGeometry(0.0025, 0.0025, 0.055, 6), wire, 0, -0.03, 0.7);
  const tw = add(g, new TorusGeometry(0.01, 0.005, 8, 14), tyre, 0, -0.052, 0.7);
  tw.rotation.y = Math.PI / 2;
  const prop = propeller(p.motor.radius, 2, 0x20242a);
  prop.rotation.x = -Math.PI / 2;
  prop.position.set(0, 0, -0.372);
  g.add(prop);
  const cone = add(g, new SphereGeometry(0.026, 18, 12), rust, 0, 0, -0.372);
  cone.scale.z = 1.5;
  g.userData.props = [prop];
  g.userData.spin = [1];
  g.userData.surfaces = (s, trim) => {
    for (const [m, side] of surf.ail) deflect(m, side * -s.aileron * -0.38);
    for (const m of surf.ele) deflect(m, (s.elevator - trim) * -0.42);
    for (const m of surf.rud) deflect(m, s.rudder * 0.45);
  };
  add(g, new SphereGeometry(0.006, 8, 6), glow(0xff2a18, 5), -half, W.height + half * Math.tan(di), W.z);
  add(g, new SphereGeometry(0.006, 8, 6), glow(0x30ff60, 5), half, W.height + half * Math.tan(di), W.z);
  return g;
}

export function ternModel(p, accent = 0xc2562c) {
  const g = new Group();
  const W = p.wing;
  const half = W.span / 2;
  const sw = (W.sweep * Math.PI) / 180;
  const wing = barred(0x5d7185, 0xe6e0d2);
  const rust = foam(accent);
  const base = { span: half, root: W.chord * 1.35, tip: W.chord * 0.72, thick: 0.1, sweep: sw, dihedral: (W.dihedral * Math.PI) / 180, washout: 0.03 };
  const ele = [];
  for (const s of [-1, 1]) {
    const m = (geo) => (s < 0 ? mirror(geo) : geo);
    add(g, m(wingGeometry({ ...base, c1: 0.78 })), wing, 0, 0, W.z);
    add(g, m(wingGeometry({ ...base, c0: 0.775, to: 0.22 })), wing, 0, 0, W.z);
    const e = m(wingGeometry({ ...base, c0: 0.785, from: 0.23, to: 0.965 }));
    e.translate(0, 0, W.z);
    const c = (y) => W.z + y * Math.tan(sw) + 0.535 * (base.root + (base.tip - base.root) * (y / half));
    const y0 = half * 0.3;
    const y1 = half * 0.9;
    ele.push([hinged(g, e, rust, new Vector3(s * y0, 0.002, c(y0)), new Vector3(y1 - y0, 0, s * (c(y1) - c(y0)) * s * s)), s]);
    const fin = wingGeometry({ span: 0.13, root: 0.15, tip: 0.08, thick: 0.06, sweep: 0.5, dihedral: 0, washout: 0 });
    fin.rotateZ(Math.PI / 2);
    add(g, fin, rust, s * half * 0.985, -0.025, W.z + half * Math.tan(sw) + 0.03);
  }
  const pod = add(g, new CapsuleGeometry(0.036, 0.2, 8, 20), foam(0xe6e0d2), 0, 0.012, -0.03);
  pod.rotation.x = Math.PI / 2;
  pod.scale.set(1.2, 1, 0.9);
  const canopy = add(g, new SphereGeometry(0.03, 20, 12), std(0x10161c, 0.08, 0.2), 0, 0.034, -0.1);
  canopy.scale.set(0.9, 0.7, 1.9);
  add(g, new CylinderGeometry(0.014, 0.014, 0.03, 16), std(accent, 0.3, 0.8), 0, 0.018, 0.145).rotation.x = Math.PI / 2;
  const prop = propeller(p.motor.radius, 3, 0x20242a);
  prop.rotation.x = -Math.PI / 2;
  prop.position.set(0, 0.018, 0.165);
  g.add(prop);
  g.userData.props = [prop];
  g.userData.spin = [-1];
  g.userData.surfaces = (s, trim) => {
    for (const [m, side] of ele) deflect(m, side * (-(s.elevator - trim) + side * s.aileron) * 0.38 * side);
  };
  return g;
}

const MODELS = { swift: swiftModel, heron: heronModel, albatross: albatrossModel, tern: ternModel };
export function buildModel(id, params, accent) {
  const g = MODELS[id](params, accent);
  g.name = id;
  return g;
}

/** Quick translucent twin used for ghosts. */
export function ghostify(model, color = 0x9fd0ff) {
  const m = new MeshBasicNodeMaterial({ color, transparent: true, opacity: 0.28, depthWrite: false });
  model.traverse((o) => {
    if (o.isMesh) {
      o.material = m;
      o.castShadow = o.receiveShadow = false;
    }
  });
  return model;
}
