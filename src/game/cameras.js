import { Euler, Matrix4, Quaternion, Vector3 } from 'three/webgpu';

const DEG = Math.PI / 180;
const UP = new Vector3(0, 1, 0);
const _v = new Vector3();
const _w = new Vector3();
const _q = new Quaternion();
const _m = new Matrix4();
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));

export const CAMERA_NAMES = { fpv: 'FPV', gimbal: 'Gimbal', chase: 'Chase', ground: 'Ground' };

/** Every way of looking at the aircraft. Writes position and rotation. */
export class CameraRig {
  constructor(view) {
    this.view = view;
    this.mode = 'fpv';
    this.pos = new Vector3();
    this.vel = new Vector3();
    this.tilt = 28;
    this.gimbalPitch = -12;
    this.gimbalQuat = new Quaternion();
    this.look = new Vector3();
    this.zoom = 1;
    this.t = 0;
    this.shake = 0;
    this.pilot = new Vector3();
  }

  modesFor(craft) {
    return craft.params.camera.gimbal ? ['gimbal', 'chase', 'ground'] : ['fpv', 'chase', 'ground'];
  }

  cut() {
    this.fresh = true;
    this.view.cut = true;
  }

  update(dt, craft, model, { cam = 0, world, fpvFov, pose } = {}) {
    const c = this.view.camera;
    const b = pose || craft.body;
    const P = craft.params.camera;
    const L = this.view.lens;
    this.shake = damp(this.shake, 0, 6, dt);
    let barrel = 0;
    let blur = 0.35;
    model.visible = true;
    if (P.gimbal) {
      // Gimbal: heading follows with lag, horizon stays level, wheel pitches.
      this.gimbalPitch = Math.max(-90, Math.min(25, this.gimbalPitch + cam * 45 * dt));
      _v.set(0, 0, -1).applyQuaternion(b.quat);
      const yaw = Math.atan2(-_v.x, -_v.z);
      if (this.fresh) this.gYaw = yaw;
      let e = yaw - this.gYaw;
      e = Math.atan2(Math.sin(e), Math.cos(e));
      this.gYaw += e * (1 - Math.exp(-9 * dt));
      this.gPitch = this.fresh ? this.gimbalPitch : damp(this.gPitch, this.gimbalPitch, 10, dt);
      this.gimbalQuat.setFromEuler(new Euler(this.gPitch * DEG, this.gYaw, 0, 'YXZ'));
      const g = model.userData.gimbal;
      if (g) {
        _q.copy(b.quat).invert().multiply(this.gimbalQuat);
        g.yaw.quaternion.copy(_q);
      }
    }
    if (this.mode === 'fpv' || this.mode === 'gimbal') {
      c.position.set(...P.offset).applyQuaternion(b.quat).add(b.pos);
      if (this.mode === 'gimbal') {
        c.quaternion.copy(this.gimbalQuat);
        this.view.setFov(P.fov / this.zoom);
        blur = 0.5;
      } else {
        const tilt = (craft.kind === 'quad' ? this.tilt : P.tilt) * DEG;
        c.quaternion.copy(b.quat).multiply(_q.setFromAxisAngle(_v.set(1, 0, 0), tilt));
        this.view.setFov(fpvFov ?? P.fov);
        barrel = 0.28;
        blur = 0.45;
      }
      if (this.shake > 0.001) c.quaternion.multiply(_q.setFromEuler(new Euler((Math.random() - 0.5) * this.shake, (Math.random() - 0.5) * this.shake, (Math.random() - 0.5) * this.shake)));
      model.visible = this.mode === 'fpv' ? craft.kind === 'plane' : false;
    } else if (this.mode === 'chase') {
      const size = craft.kind === 'plane' ? 2.6 : craft.params.camera.gimbal ? 1.25 : 0.95;
      const speed = b.vel.length();
      _v.copy(b.vel).setY(0);
      _w.set(0, 0, -1).applyQuaternion(b.quat).setY(0).normalize();
      if (_v.length() > 3) _w.lerp(_v.normalize(), craft.kind === 'plane' ? 0.8 : 0.55).normalize();
      _w.multiplyScalar(-size * (1.35 + Math.min(0.5, speed * 0.012))).addScaledVector(UP, size * 0.42);
      if (this.fresh) this.look.copy(_w);
      this.look.lerp(_w, 1 - Math.exp(-4.2 * dt));
      this.pos.copy(b.pos).add(this.look);
      if (world) {
        const f = world.terrain.height(this.pos.x, this.pos.z) + 0.25;
        if (this.pos.y < f) this.pos.y = f;
      }
      c.position.copy(this.pos);
      _v.copy(b.pos).addScaledVector(UP, size * 0.14);
      _m.lookAt(c.position, _v, UP);
      c.quaternion.setFromRotationMatrix(_m);
      this.view.setFov(78 + Math.min(14, speed * 0.3));
    } else if (this.mode === 'ground') {
      c.position.copy(this.pilot);
      _m.lookAt(c.position, b.pos, UP);
      _q.setFromRotationMatrix(_m);
      if (this.fresh) c.quaternion.copy(_q);
      else c.quaternion.slerp(_q, 1 - Math.exp(-9 * dt));
      const d = c.position.distanceTo(b.pos);
      this.view.setFov(Math.max(9, Math.min(70, (craft.kind === 'plane' ? 1300 : 620) / Math.max(4, d))));
      blur = 0.15;
    } else if (this.mode === 'orbit') {
      this.t += dt * 0.12;
      const o = this.orbit;
      const r = o.r;
      c.position.set(o.x + Math.sin(this.t) * r, o.y + o.h, o.z + Math.cos(this.t) * r);
      const f = world ? world.terrain.height(c.position.x, c.position.z) + 0.15 : -1e9;
      if (c.position.y < f) c.position.y = f;
      _m.lookAt(c.position, _v.set(o.x, o.y, o.z), UP);
      c.quaternion.setFromRotationMatrix(_m);
      // Slide the subject to the right of the menu column.
      c.quaternion.multiply(_q.setFromAxisAngle(UP, o.pan ?? 0.3));
      this.view.setFov(o.fov ?? 52);
      blur = 0;
    } else if (this.mode === 'track') {
      // Broadcast cameras for replays: hold a spot until the subject leaves.
      const d = this.pos.distanceTo(b.pos);
      if (this.fresh || d > 42) {
        _v.copy(b.vel);
        const s = Math.max(4, _v.length());
        _v.normalize();
        this.pos.copy(b.pos).addScaledVector(_v, Math.min(30, s * 1.4));
        this.pos.x += -_v.z * 5;
        this.pos.z += _v.x * 5;
        const f = world.terrain.height(this.pos.x, this.pos.z) + 1.4;
        this.pos.y = Math.max(f, b.pos.y - 1 + Math.random() * 3);
        this.view.cut = true;
      }
      c.position.copy(this.pos);
      _m.lookAt(c.position, b.pos, UP);
      c.quaternion.setFromRotationMatrix(_m);
      this.view.setFov(Math.max(20, Math.min(80, 420 / Math.max(5, c.position.distanceTo(b.pos)))));
    }
    if (model.visible === false) model.position.y = -1e4;
    L.barrel.value = barrel;
    L.aberration.value = this.mode === 'fpv' ? 0.0028 : 0.0006;
    L.vignette.value = this.mode === 'fpv' ? 0.42 : 0.22;
    L.blur.value = blur;
    this.fresh = false;
  }
}
