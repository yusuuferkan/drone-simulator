import { Quaternion, Vector3 } from 'three/webgpu';
import { QUALITY } from '../render/view.js';
import { buildModel } from '../render/models.js';
import { load, save } from '../core/store.js';
import { guessKind } from '../input/mapping.js';
import { Stage } from './stage.js';
import { Sim } from './sim.js';
import { CAMERA_NAMES, CameraRig } from './cameras.js';
import { FREE, createMission } from './missions/index.js';
import { Recorder } from './missions/record.js';
import { loadSetup } from './settings.js';

const _v = new Vector3();
const _w = new Vector3();
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export const MODE_NAMES = {
  acro: 'ACRO', horizon: 'HORIZON', angle: 'ANGLE', hold: 'GPS HOLD', stabilize: 'STABILISED', rate: 'RATE', manual: 'MANUAL', cruise: 'CRUISE',
};

/** Owns the session: what is loaded, who flies, and which screen is up. */
export class Game {
  constructor({ view, input, audio, osd, settings }) {
    Object.assign(this, { view, input, audio, osd, settings });
    this.stage = new Stage(view);
    this.sim = new Sim();
    this.rig = new CameraRig(view);
    this.rec = new Recorder();
    this.state = 'boot';
    this.t = 0;
    this.link = 1;
    this.linkTimer = 0;
    this.freeze = 0;
    this.toasts = [];
    this.frameMs = 16;
    this.scaleTimer = 0;
    this.pose = { pos: new Vector3(), quat: new Quaternion(), vel: new Vector3() };
    this.home = new Vector3();
    this.profile = 'normal';

    input
      .on('arm', () => this.live && this.arm(!this.craft.input.armed))
      .on('armSwitch', (on) => this.live && this.arm(on))
      .on('mode', () => this.live && this.cycleMode())
      .on('modeSwitch', (p) => {
        if (!this.live) return;
        const m = this.craft.params.modes;
        this.setMode(m[Math.min(m.length - 1, p)]);
      })
      .on('reset', () => (this.live ? this.restart() : null))
      .on('camera', () => (this.live || this.state === 'replay') && this.nextCamera())
      .on('action', () => this.live && this.cycleProfile())
      .on('key', (code) => this.key(code))
      .on('source', () => this.live && !this.craft.input.armed && this.setMode(this.defaultMode(), true))
      .on('device', (pad, gone) => {
        if (pad) this.toast(`Controller connected: ${pad.id.slice(0, 34)}`);
        else if (gone) {
          this.toast('Controller disconnected');
          if (this.live && this.craft.input.armed) this.pause();
        }
        this.ui?.device?.();
      });
    settings.onchange = (k) => this.applySetting(k);
    document.addEventListener('visibilitychange', () => document.hidden && this.live && !this.stayAwake && this.pause());
  }

  get live() { return this.state === 'fly'; }

  // ---------------------------------------------------------------- loading

  async loadMap(id) {
    const q = this.settings.quality;
    if (this.stage.def?.id === id && this.loadedQ === q) return;
    this.dropMission();
    this.view.setQuality(QUALITY[q], this.stage.sky.sun);
    await this.stage.load(id, QUALITY[q]);
    this.loadedQ = q;
    this.sim.setWorld(this.stage.world.collision, this.stage.def.wind);
  }

  setCraft(id) {
    if (this.model) {
      this.view.scene.remove(this.model);
      this.model.traverse((o) => o.isMesh && o.geometry.dispose());
    }
    const s = loadSetup(id);
    const S = this.settings;
    this.craft = this.sim.setAircraft(id, { tweaks: s.tweaks, rates: s.rates, tune: s.tune, endless: S.endless });
    this.sim.env.fragile = S.damage;
    this.model = buildModel(id, this.craft.params);
    this.view.scene.add(this.model);
  }

  /** Standing height of the body origin above the ground. */
  craftLift() {
    return Math.max(...this.craft.spheres.map((s) => s.radius - s.r.y)) + 0.005;
  }

  dropMission() {
    if (this.mission) {
      this.view.scene.remove(this.mission.group);
      this.mission.dispose();
      this.mission = null;
    }
    if (this.stage.world) this.stage.world.collision.truncate(this.stage.base);
  }

  async launch({ map, craft, mission }) {
    this.last = { map, craft, mission };
    save('last', this.last);
    this.state = 'loading';
    this.ui.show('loading');
    await new Promise((r) => setTimeout(r, 60));
    await this.loadMap(map);
    this.dropMission();
    this.setCraft(craft);
    const def = mission === 'free' ? FREE : this.stage.def.missions.find((m) => m.id === mission) || FREE;
    this.mission = createMission(this, def);
    this.view.scene.add(this.mission.group);
    this.mission.build();
    this.stage.def.pilot && this.rig.pilot.copy(this.stage.spot(this.stage.def.pilot, 1.7));
    this.rig.mode = this.rig.modesFor(this.craft)[0];
    this.rig.gimbalPitch = -12;
    this.rig.zoom = 1;
    this.setMode(this.defaultMode(), true);
    this.restart(true);
    this.state = 'fly';
    this.ui.show('fly');
  }

  /** Back to the menu, with the chosen aircraft parked in front of the lens. */
  async menu(page) {
    this.state = 'loading';
    if (!this.stage.world) {
      this.ui.show('loading');
      await new Promise((r) => setTimeout(r, 60));
      await this.loadMap(this.last?.map || load('last', null)?.map || 'pinewater');
    }
    this.dropMission();
    this.showcase(this.last?.craft || load('last', null)?.craft || 'swift');
    this.state = 'menu';
    this.ui.show('menu', page);
  }

  showcase(id) {
    this.setCraft(id);
    const s = this.stage.def.showcase;
    const pos = this.stage.spot(s, this.craftLift());
    this.sim.place(pos, s.yaw);
    const big = this.craft.kind === 'plane';
    this.rig.mode = 'orbit';
    this.rig.orbit = { x: pos.x, y: pos.y + 0.03, z: pos.z, r: big ? 2.3 : id === 'heron' ? 0.95 : 0.62, h: big ? 0.7 : 0.24, pan: 0.36, fov: 60 };
    this.rig.cut();
  }

  // ----------------------------------------------------------------- flight

  defaultMode() {
    const { params, id } = this.craft;
    const saved = load(`mode.${id}.${this.input.source}`, null);
    if (saved && params.modes.includes(saved)) return saved;
    if (id !== 'swift') return params.defaultMode;
    const pad = this.input.pad();
    return this.input.source === 'pad' && pad && guessKind(pad) === 'radio' ? 'acro' : 'angle';
  }

  setMode(m, silent) {
    this.craft.input.mode = m;
    if (this.craft.control.hold !== undefined) this.craft.control.hold = null;
    if (!silent) {
      save(`mode.${this.craft.id}.${this.input.source}`, m);
      this.toast(MODE_NAMES[m]);
    }
  }
  cycleMode() {
    const m = this.craft.params.modes;
    this.setMode(m[(m.indexOf(this.craft.input.mode) + 1) % m.length]);
  }
  cycleProfile() {
    if (!this.craft.params.hold) return;
    const p = ['cine', 'normal', 'sport'];
    this.profile = p[(p.indexOf(this.profile) + 1) % 3];
    this.toast(`${this.profile.toUpperCase()} SPEED`);
  }
  nextCamera() {
    const list = this.state === 'replay' ? ['track', ...this.rig.modesFor(this.craft)] : this.rig.modesFor(this.craft);
    this.rig.mode = list[(list.indexOf(this.rig.mode) + 1) % list.length];
    this.rig.cut();
    this.toast(this.rig.mode === 'track' ? 'Trackside' : CAMERA_NAMES[this.rig.mode]);
  }

  arm(on) {
    const c = this.craft;
    if (on === c.input.armed || c.crashed) return;
    const analogThrottle = this.input.source === 'pad' && !this.input.half;
    if (on && analogThrottle && c.input.mode !== 'hold' && this.input.state.throttle > 0.08 && !this.launchHeld) {
      this.toast('Lower the throttle to arm');
      this.audio.warn();
      return;
    }
    c.input.armed = on;
    this.audio.arm(on);
    if (on && this.launchHeld) {
      this.launchHeld = false;
      this.freeze = 0.25;
      if (this.input.source === 'keyboard') this.input.kb.throttle = 0.8;
    }
  }

  place(spot, { rearm = false } = {}) {
    const c = this.craft;
    this.sim.place(spot.pos, spot.yaw, { speed: spot.speed });
    c.input.armed = false;
    this.crashTimer = 0;
    this.wet = false;
    this.launchHeld = !!spot.air;
    this.freeze = 0;
    this.input.kb.throttle = 0;
    if (spot.air && c.kind === 'quad') for (const m of c.motors) m.omega = c.hoverOmega();
    if (rearm && (spot.air || c.input.mode === 'hold' || this.input.half)) {
      c.input.armed = true;
      this.launchHeld = false;
      if (spot.air) this.freeze = 1.1;
      if (c.kind === 'plane') this.input.kb.throttle = 0.7;
    } else if (rearm && this.input.armSwitch && this.input.state.throttle < 0.08) c.input.armed = true;
    this.rig.cut();
  }

  /** Full restart of the mission. */
  restart(first) {
    this.craft.payload = null;
    this.rec.clear();
    this.toasts = [];
    this.view.lens.flash.value = 0;
    const s = this.mission.spawn();
    this.place(s);
    this.home.copy(s.pos);
    this.mission.reset();
    this.finished = 0;
    this.result = null;
    this.link = 1;
    if (!first) this.audio.ui();
  }

  respawn() {
    this.place(this.mission.respawn(), { rearm: true });
  }

  finish(result) {
    const key = `best.${this.stage.def.id}.${this.mission.def.id}`;
    const old = load(key, null);
    result.record = old === null || (result.lower ? result.value < old : result.value > old);
    result.previous = old;
    if (result.record) save(key, result.value);
    const mk = `medal.${this.stage.def.id}.${this.mission.def.id}`;
    const rank = { gold: 3, silver: 2, bronze: 1 };
    if ((rank[result.medal] || 0) > (rank[load(mk, null)] || 0)) save(mk, result.medal);
    this.result = result;
    this.finished = 1.4;
    this.audio.medal(result.medal);
  }

  pause() {
    if (!this.live) return;
    this.state = 'pause';
    this.ui.show('pause');
  }
  resume() {
    this.state = 'fly';
    this.freeze = Math.max(this.freeze, this.craft.body.contacts ? 0 : 0.8);
    this.ui.show('fly');
  }

  startReplay(back) {
    if (this.rec.frames.length < 20) return;
    this.replayBack = back;
    this.state = 'replay';
    this.play = { t: Math.max(0, this.rec.duration - 60), on: true, speed: 1 };
    this.rig.mode = 'track';
    this.rig.cut();
    this.ui.show('replay');
  }
  endReplay() {
    this.state = this.replayBack;
    this.rig.mode = this.rig.modesFor(this.craft)[0];
    this.rig.cut();
    this.ui.show(this.replayBack === 'result' ? 'result' : 'pause');
  }

  key(code) {
    if (code === 'Escape') {
      if (this.state === 'fly') this.pause();
      else if (this.state === 'pause') this.resume();
      else if (this.state === 'replay') this.endReplay();
      return;
    }
    if (this.live) {
      if (code === 'KeyH') this.settings.set('osd', !this.settings.osd);
      if (code === 'KeyZ') this.rig.zoom = Math.max(1, this.rig.zoom / 1.25);
      if (code === 'KeyX') this.rig.zoom = Math.min(4, this.rig.zoom * 1.25);
    }
  }

  toast(text) {
    this.toasts = this.toasts.filter((t) => t.text !== text).slice(-2);
    this.toasts.push({ text, age: 0 });
  }
  flash(v) {
    this.view.lens.flash.value = v;
  }

  applySetting(k) {
    const S = this.settings;
    if (k === 'volume') this.audio.setVolume(S.volume);
    if (k === 'endless' && this.craft) this.craft.battery.endless = S.endless;
    if (k === 'damage') this.sim.env.fragile = S.damage;
    if (k === 'quality') this.ui?.needReload?.();
  }

  // ------------------------------------------------------------------- loop

  _controls(dt) {
    const c = this.craft;
    const kb = this.input.source === 'keyboard';
    let hover = 0.5;
    if (c.kind === 'quad' && c.input.mode !== 'hold') {
      // Key-driven throttle rests at hover, corrected for tilt and climb.
      const idle = c.params.idle;
      const mass = c.body.mass + (c.payload?.attached ? c.payload.mass : 0);
      _v.set(0, 1, 0).applyQuaternion(c.body.quat);
      const tilt = Math.max(0.45, _v.y);
      const w = c.hoverOmega(mass) / Math.sqrt(tilt);
      hover = clamp((c.dutyFor(w) - idle) / (1 - idle) - c.body.vel.y * 0.035, 0.05, 0.9);
      if (!c.input.armed || c.body.contacts) hover = Math.min(hover, 0.05);
    }
    const s = this.input.poll(dt, { hover, latch: c.kind === 'plane' });
    const i = c.input;
    i.roll = s.roll;
    i.pitch = s.pitch;
    i.yaw = s.yaw;
    i.cam = s.cam;
    i.profile = this.profile;
    i.throttle = s.throttle;
    if (!kb && this.input.half) {
      // Self-centring stick: centre means hover, except on aeroplanes.
      const pad = this.input.pad();
      const raw = pad ? this.input.readCentre(pad) : 0;
      if (c.kind === 'quad') i.throttle = i.mode === 'hold' ? raw * 0.5 + 0.5 : raw >= 0 ? hover + (1 - hover) * raw ** 1.3 : hover * (1 + raw);
      else {
        this.padThr = clamp((this.padThr ?? 0) + raw * dt * 0.8, 0, 1);
        i.throttle = this.padThr;
      }
    }
  }

  /** Advance everything by one frame. Rendering is the caller's last step. */
  tick(dt, draw = true) {
    this.t += dt;
    const { view, stage, craft, rig, settings: S } = this;
    if (this.state === 'boot' || this.state === 'loading' || !stage.world) return;
    const L = view.lens;
    L.flash.value = Math.max(0, L.flash.value - dt * 1.6);
    for (const t of this.toasts) t.age += dt;
    this.toasts = this.toasts.filter((t) => t.age < 2.4);
    let cam = {};
    let omega;
    let surf = craft.surf;
    let body = craft.body;

    if (this.state === 'fly') {
      this._controls(dt);
      if (this.launchHeld && !craft.input.armed) this.freeze = 0;
      else if (this.freeze > 0) this.freeze -= dt;
      const still = this.launchHeld || this.freeze > 0;
      if (!still) {
        this.sim.advance(dt, (h) => {
          this.mission.step(h);
          this.rec.feed(h, craft, null);
          const f = this.rec.frames;
          if (f.length && f.at(-1)[12] === null) f.at(-1)[12] = this.mission.extra?.() ?? undefined;
        });
      }
      this.mission.frame(still ? 0 : dt);
      this._events(dt);
      cam = { cam: craft.input.cam };
    } else if (this.state === 'menu') {
      this.input.poll(dt);
    } else if (this.state === 'replay') {
      const p = this.play;
      const k = this.input.keys;
      if (p.on) p.t += dt * p.speed;
      if (k.has('ArrowLeft')) p.t -= dt * 8;
      if (k.has('ArrowRight')) p.t += dt * 8;
      p.t = clamp(p.t, 0, this.rec.duration);
      if (p.t >= this.rec.duration) p.on = false;
      const was = this.pose.pos.clone();
      this.rec.sample(p.t, this.pose);
      if (was.distanceTo(this.pose.pos) > 8) rig.cut();
      if (this.pose.extra !== undefined) this.mission.replay?.(this.pose.extra);
      omega = this.pose.omega;
      surf = this.pose.surf || surf;
      cam.pose = body = this.pose;
      this.ui.replayTime?.();
    }

    const m = this.model;
    m.position.copy(body.pos);
    m.quaternion.copy(body.quat);
    const u = m.userData;
    const spinDt = this.state === 'pause' || this.state === 'result' ? 0 : dt;
    u.props?.forEach((p, i) => p.userData.update(omega?.[i] ?? craft.motors[i].omega, u.spin[i], spinDt));
    u.surfaces?.(surf, craft.trim);

    rig.tilt = S.tilt;
    if (this.state !== 'pause' && this.state !== 'result') {
      rig.update(dt, craft, m, { ...cam, world: stage.world.collision, fpvFov: craft.id === 'swift' ? S.fov : undefined });
      if (!S.lens) L.barrel.value = L.aberration.value = 0;
    }
    this._video(dt);
    stage.update(dt, view.camera.position, this.t);
    this._sound(dt, body, omega);
    this.osd.draw(this, dt);
    if (draw) view.render();
  }

  _events(dt) {
    const { craft, stage, rig, audio } = this;
    const b = craft.body;
    if (craft.lastHit > 0.8 && !craft.crashed && !this.hitQuiet) {
      audio.thud(clamp(craft.lastHit / 10, 0.05, 0.7));
      rig.shake = Math.max(rig.shake, craft.lastHit * 0.006);
      this.hitQuiet = 0.15;
    }
    craft.lastHit = 0;
    this.hitQuiet = Math.max(0, (this.hitQuiet || 0) - dt);

    const level = stage.world.waterLevel;
    if (level !== undefined && b.pos.y < level + 0.02 && b.pos.y > stage.ground(b.pos.x, b.pos.z) - 0.5) {
      if (!this.wet) {
        this.wet = true;
        craft.crashed = true;
        audio.splash();
      }
      b.vel.multiplyScalar(Math.exp(-6 * dt));
      b.omega.multiplyScalar(Math.exp(-6 * dt));
      if (b.pos.y < level - 0.25) b.vel.y += 14 * dt;
    }
    if (craft.crashed) {
      if (!this.crashTimer) {
        this.crashTimer = 1e-6;
        if (!this.wet) audio.thud(1);
        rig.shake = 0.12;
        this.mission.crashed();
      }
      this.crashTimer += dt;
      if (this.settings.autoReset && this.crashTimer > 1.7 && !this.finished) this.respawn();
    }

    // Upside down and going nowhere.
    _v.set(0, 1, 0).applyQuaternion(b.quat);
    this.stuck = !craft.crashed && b.contacts > 0 && _v.y < 0.2 && b.vel.length() < 0.5 ? (this.stuck || 0) + dt : 0;
    if (this.stuck > 1.5 && this.settings.autoReset) {
      this.stuck = 0;
      this.respawn();
    }

    // Radio link: range plus terrain shadowing.
    const R = stage.def.bounds;
    const r = Math.hypot(b.pos.x, b.pos.z);
    this.linkTimer -= dt;
    if (this.linkTimer <= 0) {
      this.linkTimer = 0.3;
      this.shadow = stage.world.collision.blocked(_v.copy(this.home).setY(this.home.y + 2.5), b.pos, 6) ? 1 : 0;
    }
    const range = _w.copy(b.pos).distanceTo(this.home) / (R * 2);
    const goal = clamp(1 - Math.max(0, (r / R - 0.86) / 0.2) - (this.shadow ? 0.22 + range * 0.25 : 0) - range * 0.12, 0, 1);
    this.link += (goal - this.link) * Math.min(1, dt * 3);
    this.edge = r > R * 0.92;
    if (r > R * 1.1 || b.pos.y > stage.def.ceiling * 1.6) {
      this.toast('Signal lost');
      this.respawn();
    }

    const cell = craft.battery.voltage / craft.battery.cells;
    this.lowBatt = cell < 3.45 && craft.input.armed;
    this.warnTimer = (this.warnTimer || 0) - dt;
    if (this.lowBatt && this.warnTimer <= 0 && craft.battery.charge < 0.25) {
      this.warnTimer = 2.5;
      audio.warn();
    }
    if (this.finished > 0) {
      this.finished -= dt;
      if (this.finished <= 0) {
        this.finished = 0;
        this.state = 'result';
        this.ui.show('result');
      }
    }
  }

  _video() {
    const L = this.view.lens;
    const fpv = this.rig.mode === 'fpv' && (this.live || this.state === 'pause' || this.state === 'replay');
    const analog = fpv && this.settings.video === 'analog';
    L.analog.value = analog ? 1 : 0;
    L.breakup.value = analog ? clamp((1 - this.link) * 1.25 + (this.craft.crashed ? 0.5 : 0), 0, 1) : 0;
    L.grain.value = fpv ? 0.03 : 0.012;
  }

  _sound(dt, body, omega) {
    const c = this.view.camera.position;
    const inside = this.rig.mode === 'fpv' || this.rig.mode === 'gimbal';
    const on = this.state === 'fly' || this.state === 'replay';
    const dist = inside ? 0 : c.distanceTo(body.pos);
    _v.copy(body.pos).sub(c).normalize();
    const away = inside ? 0 : body.vel.dot(_v);
    this.audio.update({ craft: on ? this.craft : null, omega, dist, doppler: 343 / (343 + away), active: this.state !== 'pause' && !document.hidden });
  }

  /** Trade pixels for frame rate, slowly and only when it is needed. */
  adapt(ms) {
    if (!this.settings.autoRes || !this.live || document.hidden) return;
    this.frameMs += (Math.min(60, ms) - this.frameMs) * 0.04;
    this.scaleTimer += ms / 1000;
    if (this.scaleTimer < 2.5) return;
    this.scaleTimer = 0;
    const v = this.view;
    const was = v.scaleNow;
    if (this.frameMs > 19.5) v.scaleNow = Math.max(0.6, was - 0.1);
    else if (this.frameMs < 14.5 && was < 1) v.scaleNow = Math.min(1, was + 0.05);
    if (v.scaleNow !== was) v.resize();
  }
}
