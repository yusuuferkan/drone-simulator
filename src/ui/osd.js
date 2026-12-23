import { Vector3 } from 'three/webgpu';
import { MODE_NAMES } from '../game/game.js';
import { clock } from '../game/missions/base.js';

const FONT = '"Avenir Next Condensed", "Roboto Condensed", "Arial Narrow", "Helvetica Neue", sans-serif';
const CREAM = '#efe9dc';
const RUST = '#ff7a3d';
const DIM = 'rgba(239,233,220,.62)';
const _v = new Vector3();
const _u = new Vector3();
const DEG = 180 / Math.PI;

/** Flight data drawn over the picture. */
export class Osd {
  constructor(canvas) {
    this.canvas = canvas;
    this.g = canvas.getContext('2d');
    this.arrow = 0;
    this.resize();
    addEventListener('resize', () => this.resize());
  }
  resize() {
    const d = Math.min(2, devicePixelRatio || 1);
    this.w = innerWidth;
    this.h = innerHeight;
    this.canvas.width = this.w * d;
    this.canvas.height = this.h * d;
    this.g.setTransform(d, 0, 0, d, 0, 0);
    this.k = Math.max(0.72, Math.min(1.35, this.h / 820));
  }

  text(s, x, y, size = 20, { align = 'left', color = CREAM, weight = 600, plain } = {}) {
    const g = this.g;
    g.font = `${weight} ${size * this.k}px ${FONT}`;
    g.textAlign = align;
    g.textBaseline = 'alphabetic';
    if (!plain) {
      g.lineWidth = 3.2 * this.k;
      g.strokeStyle = 'rgba(12,17,21,.55)';
      g.lineJoin = 'round';
      g.strokeText(s, x, y);
    }
    g.fillStyle = color;
    g.fillText(s, x, y);
  }
  line(pts, color = CREAM, w = 1.8) {
    const g = this.g;
    for (const [c, lw] of [['rgba(12,17,21,.45)', w + 2.2], [color, w]]) {
      g.strokeStyle = c;
      g.lineWidth = lw * this.k;
      g.beginPath();
      pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.stroke();
    }
  }

  /** World point -> screen, through the lens distortion. */
  project(view, p) {
    const c = view.camera;
    _u.copy(p).applyMatrix4(c.matrixWorldInverse);
    const front = _u.z < 0;
    _v.copy(p).project(c);
    let x = _v.x;
    let y = _v.y;
    const k = view.lens.barrel.value;
    if (k && front) {
      const a = c.aspect;
      const n = a * a + 1;
      let s = 1;
      for (let i = 0; i < 5; i++) s = (1 + k) / (1 + (k * ((x * s * a) ** 2 + (y * s) ** 2)) / n);
      x *= s;
      y *= s;
    }
    return { x: (x * 0.5 + 0.5) * this.w, y: (0.5 - y * 0.5) * this.h, front, dx: _u.x, dy: _u.y };
  }

  draw(game, dt) {
    const g = this.g;
    g.clearRect(0, 0, this.w, this.h);
    if (game.state === 'replay') return;
    if (game.state !== 'fly') return;
    const { craft, settings: S } = game;
    const hud = game.mission.hud();
    const pad = 26 * this.k;
    this.kmh = S.units === 'metric';
    if (hud.target) this.marker(game, hud.target);
    if (S.osd) {
      if (hud.film && game.rig.mode === 'gimbal') this.finder(hud.film, hud.level);
      else if (game.rig.mode === 'fpv') (craft.kind === 'plane' ? this.ladder(craft) : this.horizon(craft, S.tilt));
      this.corners(game, pad);
      if (S.sticks) this.sticks(game);
    }
    this.score(game, hud, pad);
    this.messages(game, hud);
  }

  corners(game, pad) {
    const { craft, settings: S, stage } = game;
    const b = craft.body;
    const k = this.k;
    const W = this.w;
    const H = this.h;
    const m = S.units === 'metric';
    const spd = b.vel.length() * (m ? 3.6 : 2.237);
    const agl = b.pos.y - Math.max(stage.world.waterLevel ?? -1e9, stage.surface(b.pos.x, b.pos.z, b.pos.y));
    const alt = (b.pos.y - game.home.y) * (m ? 1 : 3.281);
    // Left: speed and energy. Right: height and home.
    const y0 = H - pad;
    this.text(String(Math.round(spd)), pad, y0 - 22 * k, 44, { weight: 700 });
    this.text(m ? 'km/h' : 'mph', pad, y0, 16, { color: DIM });
    if (craft.kind === 'plane') this.text(`${Math.round(craft.airspeed * (m ? 3.6 : 2.237))} air`, pad + 52 * k, y0, 16, { color: DIM });
    const cell = craft.battery.voltage / craft.battery.cells;
    const bx = pad + 122 * k;
    const low = cell < 3.5;
    this.text(`${cell.toFixed(2)} V`, bx, y0 - 22 * k, 24, { color: low ? RUST : CREAM });
    const bw = 92 * k;
    const g = this.g;
    g.fillStyle = 'rgba(12,17,21,.5)';
    g.fillRect(bx - 1, y0 - 12 * k, bw + 2, 9 * k);
    g.fillStyle = craft.battery.charge < 0.2 ? RUST : CREAM;
    g.fillRect(bx, y0 - 11 * k, bw * craft.battery.charge, 7 * k);
    this.text(`${Math.round(craft.amps || 0)} A`, bx + bw + 14 * k, y0 - 22 * k, 24);
    this.text(`${Math.round(craft.battery.used * 1000)} mAh`, bx + bw + 14 * k, y0, 16, { color: DIM });

    const R = W - pad;
    this.text(alt.toFixed(Math.abs(alt) < 10 ? 1 : 0), R, y0 - 22 * k, 44, { align: 'right', weight: 700 });
    this.text(m ? 'm' : 'ft', R, y0, 16, { align: 'right', color: DIM });
    const vs = b.vel.y;
    this.text(`${vs >= 0 ? '+' : '-'}${Math.abs(vs).toFixed(1)} m/s`, R - 100 * k, y0 - 22 * k, 24, { align: 'right' });
    this.text(`${Math.max(0, agl).toFixed(0)} m above`, R - 100 * k, y0, 16, { align: 'right', color: DIM });

    // Home arrow, relative to where the camera looks.
    _v.copy(game.home).sub(b.pos);
    const dist = Math.hypot(_v.x, _v.z);
    if (dist > 12) {
      _u.set(0, 0, -1).applyQuaternion(game.view.camera.quaternion);
      const a = Math.atan2(_v.x, -_v.z) - Math.atan2(_u.x, -_u.z);
      const cx = R - 226 * k;
      const cy = y0 - 28 * k;
      g.save();
      g.translate(cx, cy);
      g.rotate(a);
      this.line([[-6 * k, 8 * k], [0, -9 * k], [6 * k, 8 * k], [0, 4 * k], [-6 * k, 8 * k]], CREAM, 1.6);
      g.restore();
      this.text(`${Math.round(dist)} m`, cx, y0, 16, { align: 'center', color: DIM });
    }

    // Top right: mode, link, camera.
    const t = pad + 16 * k;
    this.text(craft.input.armed ? MODE_NAMES[craft.input.mode] : 'DISARMED', R, t, 24, { align: 'right', color: craft.input.armed ? CREAM : RUST });
    const lq = Math.round(game.link * 100);
    let sub = `LINK ${lq}`;
    if (craft.params.hold) sub = `${game.profile.toUpperCase()}   ${sub}`;
    if (game.rig.mode === 'gimbal') sub = `GIMBAL ${Math.round(game.rig.gimbalPitch)}°   ${game.rig.zoom > 1.01 ? `${game.rig.zoom.toFixed(1)}x   ` : ''}${sub}`;
    this.text(sub, R, t + 21 * k, 16, { align: 'right', color: lq < 45 ? RUST : DIM });
  }

  /** Quad: a short broken horizon line, nothing in the middle. */
  horizon(craft, tilt) {
    _u.set(0, 0, -1).applyQuaternion(craft.body.quat);
    const pitch = Math.asin(Math.max(-1, Math.min(1, _u.y)));
    _u.set(1, 0, 0).applyQuaternion(craft.body.quat);
    _v.set(0, 1, 0).applyQuaternion(craft.body.quat);
    const roll = Math.atan2(_u.y, _v.y);
    const g = this.g;
    const y = Math.max(-1, Math.min(1, (pitch + (tilt / DEG) * 0) / 1.1)) * this.h * 0.3;
    g.save();
    g.translate(this.w / 2, this.h / 2);
    g.rotate(roll);
    g.globalAlpha = 0.75;
    const a = 74 * this.k;
    const c = 150 * this.k;
    this.line([[-c, y], [-a, y]]);
    this.line([[a, y], [c, y]]);
    g.restore();
    const s = 7 * this.k;
    const cx = this.w / 2;
    const cy = this.h / 2;
    this.line([[cx - s * 2.4, cy], [cx - s, cy]], CREAM, 1.8);
    this.line([[cx + s, cy], [cx + s * 2.4, cy]], CREAM, 1.8);
    this.line([[cx, cy - s * 0.5], [cx, cy + s * 0.5]], CREAM, 1.8);
  }

  /** Aeroplane: pitch ladder, bank and angle-of-attack warning. */
  ladder(craft) {
    const g = this.g;
    const k = this.k;
    const roll = craft.control.roll || 0;
    const pitch = craft.control.pitch || 0;
    const px = this.h / 62;
    g.save();
    g.translate(this.w / 2, this.h / 2);
    g.rotate(-roll);
    g.globalAlpha = 0.8;
    for (let d = -40; d <= 40; d += 10) {
      const y = (pitch * DEG - d) * px;
      if (Math.abs(y) > this.h * 0.24) continue;
      const w = (d ? 62 : 150) * k;
      this.line([[-w, y], [-34 * k, y]], CREAM, d ? 1.3 : 2);
      this.line([[34 * k, y], [w, y]], CREAM, d ? 1.3 : 2);
      if (d) this.text(String(d), w + 8 * k, y + 5 * k, 14, { color: DIM });
    }
    g.restore();
    const cx = this.w / 2;
    const cy = this.h / 2;
    this.line([[cx - 30 * k, cy], [cx - 12 * k, cy], [cx, cy + 10 * k], [cx + 12 * k, cy], [cx + 30 * k, cy]], RUST, 2.4);
    if (craft.stall > 0.35 && craft.body.contacts === 0 && craft.airspeed > 2) this.text('STALL', cx, cy + 86 * k, 30, { align: 'center', color: RUST, weight: 700 });
  }

  /** Viewfinder with thirds and the live shot meter. */
  finder(f, level) {
    const g = this.g;
    const { w, h, k } = this;
    g.globalAlpha = 0.28;
    for (const t of [1 / 3, 2 / 3]) {
      this.line([[w * t, h * 0.06], [w * t, h * 0.94]], CREAM, 1);
      this.line([[w * 0.04, h * t], [w * 0.96, h * t]], CREAM, 1);
    }
    g.globalAlpha = 1;
    const x = 26 * k;
    const y = h * 0.5;
    const bar = (label, v, i) => {
      const yy = y - 44 * k + i * 38 * k;
      this.text(label, x, yy, 15, { color: DIM });
      g.fillStyle = 'rgba(12,17,21,.5)';
      g.fillRect(x, yy + 6 * k, 110 * k, 6 * k);
      g.fillStyle = v > 0.66 ? CREAM : v > 0.33 ? '#d9b27a' : RUST;
      g.fillRect(x, yy + 6 * k, 110 * k * v, 6 * k);
    };
    bar('Framing', f.place, 0);
    bar('Distance', f.size, 1);
    bar('Steadiness', f.steady, 2);
    bar('Shot', level, 3);
  }

  marker(game, target) {
    const p = this.project(game.view, target);
    const { w, h, k } = this;
    const dist = game.craft.body.pos.distanceTo(target);
    const m = 60 * k;
    const inside = p.front && p.x > m && p.x < w - m && p.y > m && p.y < h - m;
    if (inside) {
      if (dist < 9) return;
      const s = 9 * k;
      this.line([[p.x, p.y - s], [p.x + s, p.y], [p.x, p.y + s], [p.x - s, p.y], [p.x, p.y - s]], RUST, 2);
      this.text(`${Math.round(dist)}`, p.x, p.y - s - 6 * k, 16, { align: 'center' });
      return;
    }
    const a = Math.atan2(-p.dy, p.dx);
    const cx = w / 2 + Math.cos(a) * (w / 2 - m);
    const cy = h / 2 + Math.sin(a) * (h / 2 - m * 1.6);
    const g = this.g;
    g.save();
    g.translate(cx, cy);
    g.rotate(a);
    this.line([[-10 * k, -13 * k], [8 * k, 0], [-10 * k, 13 * k]], RUST, 3.4);
    g.restore();
  }

  score(game, hud, pad) {
    const k = this.k;
    const t = pad + 16 * k;
    if (hud.left) this.text(hud.left, pad, t, 24);
    if (hud.sub) this.text(hud.sub, pad, t + 21 * k, 16, { color: DIM });
    const cx = this.w / 2;
    if (hud.timer !== undefined) this.text(clock(hud.timer), cx, t + 8 * k, 34, { align: 'center', weight: 700 });
    if (hud.best) this.text(`best ${clock(hud.best)}`, cx, t + 28 * k, 16, { align: 'center', color: DIM });
    if (hud.delta !== null && hud.delta !== undefined)
      this.text(`${hud.delta < 0 ? '-' : '+'}${Math.abs(hud.delta).toFixed(2)}`, cx, t + 62 * k, 28, { align: 'center', color: hud.delta < 0 ? '#9fdc9a' : RUST });
    (hud.feed || []).forEach((f, i) => {
      this.g.globalAlpha = Math.max(0, Math.min(1, 2.6 - f.age)) * (1 - i * 0.18);
      this.text(`${f.text}  ${f.pts}`, cx, this.h * 0.3 - i * 30 * k, 26 - i * 3, { align: 'center' });
    });
    this.g.globalAlpha = 1;
    if (hud.near > 0.05) this.text('CLOSE', cx, this.h * 0.3 + 32 * k, 18, { align: 'center', color: '#ffb27a' });
  }

  messages(game, hud) {
    const k = this.k;
    const cx = this.w / 2;
    const { craft } = game;
    let big = null;
    let small = null;
    const kb = game.input.source === 'keyboard';
    const armKey = kb ? 'Space' : 'the arm switch';
    if (game.finished > 0) big = 'FINISHED';
    else if (craft.crashed) {
      big = game.wet ? 'IN THE WATER' : 'CRASHED';
      small = game.settings.autoReset ? null : 'Press R to restart';
    } else if (game.freeze > 0.3 && craft.input.armed) big = 'READY';
    else if (!craft.input.armed) {
      big = game.launchHeld ? 'READY TO LAUNCH' : 'DISARMED';
      small = `Use ${armKey} to ${game.launchHeld ? 'launch' : 'arm'}`;
      if (kb && craft.input.mode === 'hold') small += ', then W to climb';
      else if (kb && craft.kind === 'quad') small += ', then hold W to climb';
      else if (kb) small += ', then hold W for throttle';
    } else if (game.edge) big = 'TURN BACK';
    else if (hud.warn) small = hud.warn;
    else if (game.lowBatt && craft.battery.charge < 0.15) small = 'BATTERY LOW';
    if (big) this.text(big, cx, this.h * 0.66, 38, { align: 'center', weight: 700 });
    if (small) this.text(small, cx, this.h * 0.66 + 30 * k, 20, { align: 'center' });
    game.toasts.forEach((t, i) => {
      this.g.globalAlpha = Math.min(1, (2.4 - t.age) * 2.5);
      this.text(t.text, cx, this.h * 0.78 + i * 26 * k, 20, { align: 'center', color: '#ffcfa8' });
    });
    this.g.globalAlpha = 1;
  }

  sticks(game) {
    const i = game.craft.input;
    const g = this.g;
    const k = this.k;
    const s = 26 * k;
    const y = this.h - 26 * k - s;
    const thr = i.throttle * 2 - 1;
    for (const [cx, x, v] of [[this.w / 2 - s * 1.35, i.yaw, thr], [this.w / 2 + s * 1.35, i.roll, i.pitch]]) {
      g.strokeStyle = 'rgba(239,233,220,.4)';
      g.lineWidth = 1.2;
      g.fillStyle = 'rgba(12,17,21,.28)';
      g.beginPath();
      g.roundRect(cx - s, y - s, s * 2, s * 2, 5 * k);
      g.fill();
      g.stroke();
      g.fillStyle = CREAM;
      g.beginPath();
      g.arc(cx + x * s * 0.86, y - v * s * 0.86, 3.6 * k, 0, 7);
      g.fill();
    }
  }
}
