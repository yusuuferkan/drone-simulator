import { Color, Euler, Quaternion, Vector3 } from 'three/webgpu';
import { mulberry32 } from '../../physics/noise.js';
import { smooth } from '../noise2d.js';

/** Signed distance to an oriented rectangle, negative inside. */
export function rectDistance(x, z, r) {
  const c = Math.cos(r.yaw || 0);
  const s = Math.sin(r.yaw || 0);
  const dx = x - r.x;
  const dz = z - r.z;
  const u = Math.abs(dx * c - dz * s) - r.w / 2;
  const v = Math.abs(dx * s + dz * c) - r.l / 2;
  return Math.hypot(Math.max(u, 0), Math.max(v, 0)) + Math.min(Math.max(u, v), 0);
}

/** 1 inside the pad, falling to 0 across `edge` metres. */
export const padMask = (x, z, r, edge = 30) => 1 - smooth(0, edge, rectDistance(x, z, r));

/** Distance to a polyline [[x, z], ...] and the parameter along it. */
export function pathDistance(pts, x, z) {
  let best = 1e9;
  let along = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    const dx = bx - ax;
    const dz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
    const d = Math.hypot(x - ax - dx * t, z - az - dz * t);
    if (d < best) {
      best = d;
      along = i + t;
    }
  }
  return { d: best, t: along / (pts.length - 1) };
}

/** Jittered-grid tree scatter. rule(x, z, y, slope) -> density 0..1 or object. */
export function scatterTrees(field, { spacing = 8, seed = 4, limit = 14000, reach, rule, collision }) {
  const r = mulberry32(seed);
  const R = reach ?? field.size / 2 - 20;
  const out = [];
  const n = new Vector3();
  for (let z = -R; z < R; z += spacing)
    for (let x = -R; x < R; x += spacing) {
      const px = x + (r() - 0.5) * spacing * 0.95;
      const pz = z + (r() - 0.5) * spacing * 0.95;
      const roll = r();
      const s = r();
      const hue = r();
      const y = field.height(px, pz);
      field.normal(px, pz, n);
      const q = rule(px, pz, y, Math.sqrt(1 / (n.y * n.y) - 1));
      if (!q || roll > (q.density ?? q)) continue;
      const kind = q.kind || 'conifer';
      const h = (q.h || 14) * (0.62 + s * 0.65);
      const tint = new Color().setHSL((q.hue ?? 0.27) + (hue - 0.5) * (q.spread ?? 0.05), q.sat ?? 0.16, (q.light ?? 0.72) + (s - 0.5) * 0.3);
      out.push({ x: px, y: y - 0.15, z: pz, h, kind, tint });
      if (out.length >= limit) break;
    }
  if (collision) for (const t of out) if (t.kind !== 'shrub') collision.addCylinder(t.x, t.y - 1, t.z, t.h * (t.kind === 'conifer' ? 0.015 : 0.022), t.h * (t.kind === 'conifer' ? 0.88 : 0.55) + 1, 'tree');
  return out;
}

export function scatterRocks(field, { count, seed = 8, rule }) {
  const r = mulberry32(seed);
  const out = [];
  for (let i = 0; i < count * 12 && out.length < count; i++) {
    const x = (r() - 0.5) * (field.size - 80);
    const z = (r() - 0.5) * (field.size - 80);
    const y = field.height(x, z);
    const k = rule(x, z, y);
    if (!k || r() > k) continue;
    const s = 0.4 + r() ** 3 * 3.4;
    out.push({ x, y: y + s * 0.12, z, r: s, sy: 0.6 + r() * 0.4 });
  }
  return out;
}

/** Painted runway: surface marks and edge boards, on ground already flat. */
export function runway(b, field, r, { surface = 'asphalt', paint = 0xe8e2d0 } = {}) {
  const c = Math.cos(r.yaw);
  const s = Math.sin(r.yaw);
  const at = (u, v) => [r.x + u * c + v * s, r.z - u * s + v * c];
  const y = r.y ?? field.height(r.x, r.z);
  b.box(surface, r.x, y - 0.12, r.z, r.w, 0.3, r.l, { rot: r.yaw, skip: [3] });
  const stripe = (u, v, w, l) => {
    const [x, z] = at(u, v);
    b.box('paint', x, y + 0.028, z, w, 0.02, l, { rot: r.yaw, color: paint, collide: false, skip: [0, 1, 3, 4, 5] });
  };
  for (let v = -r.l / 2 + 26; v < r.l / 2 - 24; v += 13) stripe(0, v, 0.35, 6);
  for (const e of [-1, 1]) {
    for (let u = -r.w / 2 + 1.2; u <= r.w / 2 - 1; u += 1.7) stripe(u, e * (r.l / 2 - 8), 0.8, 9);
    stripe(e * (r.w / 2 - 0.35), 0, 0.18, r.l - 6);
    for (let v = -r.l / 2; v <= r.l / 2; v += 26) {
      const [x, z] = at(e * (r.w / 2 + 1.1), v);
      b.box('paint', x, y + 0.16, z, 0.25, 0.3, 0.5, { rot: r.yaw, color: 0xc2562c, collide: false });
      b.box('glow', x, y + 0.34, z, 0.1, 0.07, 0.1, { color: Math.abs(v) > r.l / 2 - 2 ? 0x60ff80 : 0xfff0c8, collide: false });
    }
  }
}

/** Gable-roofed timber cabin. */
export function cabin(b, field, x, z, yaw, { w = 7, d = 9, h = 3, roof = 0x4d3a30, wall = 0xffffff, lights } = {}) {
  const y = field.height(x, z) - 0.3;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const at = (u, v) => [x + u * c + v * s, z - u * s + v * c];
  b.block('concrete', x, y - 1.2, z, w + 0.6, 1.8, d + 0.6, { rot: yaw });
  b.block('wood', x, y + 0.6, z, w, h, d, { rot: yaw, color: wall });
  const pitch = 0.72;
  const L = w / 2 / Math.cos(pitch) + 0.6;
  for (const e of [-1, 1]) {
    const [rx, rz] = at((e * (w / 2 + 0.2)) / 2, 0);
    const q = quatYawRoll(yaw, -e * pitch);
    b.box('corrugated', rx, y + 0.6 + h + (Math.tan(pitch) * (w / 2)) / 2 + 0.05, rz, L, 0.14, d + 1.2, { rot: q, color: roof });
  }
  // Stepped gable filler reads as cladding under the eaves.
  for (let k = 0; k < 6; k++) b.block('wood', x, y + 0.6 + h + (k * Math.tan(pitch) * w) / 12, z, w * (1 - (k + 0.6) / 6), (Math.tan(pitch) * w) / 12, d - 0.05, { rot: yaw, color: wall, collide: false });
  for (const [u, v, ww] of [[0, d / 2, 1.1], [-w * 0.3, d / 2, 0.9], [w * 0.3, -d / 2, 1.2]]) {
    const [px, pz] = at(u, v);
    b.box('glow', px, y + 0.6 + h * 0.55, pz, ww, 1, 0.08, { rot: yaw, color: 0x4a2c10, collide: false });
  }
  const [px, pz] = at(-w * 0.25, d * 0.2);
  b.block('brick', px, y + h, pz, 0.8, 3.6, 0.8, { rot: yaw });
  lights?.push({ pos: new Vector3(...[at(0, d / 2 + 1)].map(([a, q]) => [a, y + 2.6, q])[0]), color: 0xffa050, intensity: 20, distance: 18 });
}

export const quatYawRoll = (yaw, roll, pitch = 0) => new Quaternion().setFromEuler(new Euler(pitch, yaw, roll, 'YXZ'));
