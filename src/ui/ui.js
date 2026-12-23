import { choice, h, slider, toggle } from './dom.js';
import { RadioPage } from './radio.js';
import { MAPS } from '../world/maps/index.js';
import { FREE, TYPES, craftsFor } from '../game/missions/index.js';
import { clock } from '../game/missions/base.js';
import { MODE_NAMES } from '../game/game.js';
import { AIRFRAMES, TWEAKS } from '../physics/aircraft.js';
import { RATE_PRESETS } from '../physics/rates.js';
import { load } from '../core/store.js';
import { loadSetup, saveSetup } from '../game/settings.js';

const TABS = [['fly', 'Fly'], ['hangar', 'Hangar'], ['radio', 'Controller'], ['settings', 'Settings'], ['help', 'Help']];
const MEDAL = { gold: 'Gold', silver: 'Silver', bronze: 'Bronze' };
const RAD = Math.PI / 180;

const best = (map, id, lower) => {
  const v = load(`best.${map}.${id}`, null);
  if (v === null) return null;
  return lower ? clock(v) : Math.round(v).toLocaleString('en-US');
};
const limit = (m, i) => (TYPES[m.type].best === 'time' ? clock(m.medals[i]) : m.medals[i].toLocaleString('en-US'));

/** Every screen outside the flight itself. */
export class Ui {
  constructor(root, game) {
    this.root = root;
    this.game = game;
    game.ui = this;
    this.radio = new RadioPage(this);
    this.page = 'fly';
    const last = load('last', null);
    this.pick = { map: MAPS[last?.map] ? last.map : 'pinewater', mission: last?.mission || 'free', craft: last?.craft || 'swift' };
  }

  show(screen, page) {
    this.screen = screen;
    this.game.input.captured = !['fly', 'replay'].includes(screen);
    document.body.dataset.screen = screen;
    if (page) this.page = page;
    this[`_${screen}`]?.();
    if (screen === 'fly') this.root.replaceChildren();
  }

  device() {
    if (this.screen === 'menu' && this.page === 'radio') this._menu();
  }
  needReload() {}

  update(dt) {
    if (this.screen === 'menu' && this.page === 'radio') this.radio.update(dt);
  }

  _loading() {
    this.root.replaceChildren(h('div.loading', { role: 'status' }, h('b', {}, 'Kestrel'), h('span', {}, 'Building the world')));
  }

  // ------------------------------------------------------------------ menu

  _menu() {
    const nav = h('nav', {}, h('b.brand', {}, 'Kestrel'), TABS.map(([id, name]) => h('button', { 'aria-current': id === this.page ? 'page' : null, onclick: () => { this.page = id; this._menu(); } }, name)));
    const body = h('main', {});
    if (this.page === 'radio') {
      this.radio.wizard = null;
      body.append(this.radio.render());
    } else body.append(this[`_page_${this.page}`]());
    this.root.replaceChildren(h('div.shell', { className: `shell ${this.page}` }, nav, body));
  }

  _page_fly() {
    const P = this.pick;
    const map = MAPS[P.map];
    const list = [FREE, ...map.missions];
    let m = list.find((x) => x.id === P.mission);
    if (!m) {
      m = FREE;
      P.mission = 'free';
    }
    const crafts = craftsFor(m);
    if (!crafts.includes(P.craft)) {
      P.craft = m.craft && crafts.includes(m.craft) ? m.craft : crafts[0];
      queueMicrotask(() => this.game.state === 'menu' && this.game.showcase(P.craft));
    }
    const type = TYPES[m.type];
    const redo = (o) => {
      const was = P.craft;
      Object.assign(P, o);
      this._menu();
      if (P.craft !== was) this.game.showcase(P.craft);
    };
    return h('div.page.flypage', {},
      h('div.maps', { role: 'group', 'aria-label': 'Map' }, Object.values(MAPS).map((x) => h('button.map', { 'aria-pressed': String(x.id === P.map), onclick: () => redo({ map: x.id, mission: 'free' }) },
        h('i', { style: { background: `linear-gradient(170deg, ${x.swatch[0]} 0 42%, ${x.swatch[1]} 42% 64%, ${x.swatch[2]} 64%)` } }), h('b', {}, x.name), h('span', {}, x.place)))),
      h('p.lead', {}, map.blurb),
      h('div.missions', { role: 'group', 'aria-label': 'Mission' }, list.map((x) => {
        const t = TYPES[x.type];
        const got = x.medals && load(`medal.${map.id}.${x.id}`, null);
        return h('button.mission', { 'aria-pressed': String(x.id === m.id), onclick: () => redo({ mission: x.id, craft: x.craft || P.craft }) },
          h('b', {}, x.name), h('span', {}, x.type === 'free' ? 'Any aircraft' : t.label), got ? h(`em.${got}`, {}, MEDAL[got]) : null);
      })),
      h('div.chosen', {},
        h('div', {},
          m.medals ? h('p.dim', {}, `Gold ${limit(m, 0)}   Silver ${limit(m, 1)}   Bronze ${limit(m, 2)}`) : null,
          m.medals && best(map.id, m.id, type.best === 'time') ? h('p', {}, `Your best: ${best(map.id, m.id, type.best === 'time')}`) : null,
          choice({ label: 'Aircraft', value: P.craft, options: crafts.map((c) => [c, AIRFRAMES[c].name]), onchange: (c) => { P.craft = c; this.game.showcase(c); this._role.textContent = AIRFRAMES[c].blurb; } }),
          (this._role = h('p.dim', {}, AIRFRAMES[P.craft].blurb))),
        h('button.go', { onclick: () => this.go() }, 'Fly')));
  }

  async go() {
    this.game.audio.start();
    try {
      await this.game.launch(this.pick);
    } catch (e) {
      this.fail(e);
    }
  }

  fail(e) {
    console.error(e);
    this.root.replaceChildren(h('div.loading', { role: 'alert' }, h('b', {}, 'Something went wrong'), h('span', {}, String(e?.message || e)), h('button.main', { onclick: () => location.reload() }, 'Reload')));
  }

  _page_hangar() {
    const id = this.pick.craft;
    const spec = AIRFRAMES[id];
    const s = loadSetup(id);
    s.tweaks ??= {};
    s.tune ??= {};
    const rates = structuredClone(s.rates || spec.rates);
    let timer;
    const put = () => {
      saveSetup(id, s);
      clearTimeout(timer);
      timer = setTimeout(() => this.game.state === 'menu' && this.page === 'hangar' && this.game.showcase(id), 250);
      this._facts?.replaceChildren(...this.facts());
    };
    const mult = (v) => `${Math.round(v * 100)} %`;
    const quad = spec.type === 'quad';
    const rateRows = [];
    if (id === 'swift') {
      const cv = h('canvas', { width: 300, height: 150 });
      const redraw = () => this.rateGraph(cv, rates);
      const sync = () => { s.rates = rates; put(); redraw(); };
      rateRows.push(
        h('div.row', {}, h('span', {}, 'Preset'), h('div.seg', {}, Object.entries(RATE_PRESETS).map(([n, r]) => h('button', { onclick: () => { Object.assign(rates, structuredClone(r)); s.rates = rates; put(); this._menu(); } }, n)))),
        cv,
        ...['roll', 'pitch', 'yaw'].flatMap((a) => [
          h('h4', {}, a[0].toUpperCase() + a.slice(1)),
          slider({ label: 'Centre', value: rates[a].center, min: 40, max: 500, step: 5, show: (v) => `${v} °/s`, onchange: (v) => { rates[a].center = v; sync(); } }),
          slider({ label: 'Full stick', value: rates[a].max, min: 200, max: 1200, step: 10, show: (v) => `${v} °/s`, onchange: (v) => { rates[a].max = v; sync(); } }),
          slider({ label: 'Expo', value: rates[a].expo, min: 0, max: 0.95, onchange: (v) => { rates[a].expo = v; sync(); } }),
        ]));
      queueMicrotask(redraw);
    } else if (!quad) {
      const f = [['roll', 'Roll rate', 80, 500, '°/s'], ['pitch', 'Pitch rate', 50, 260, '°/s'], ['bank', 'Bank limit', 25, 75, '°'], ['climb', 'Pitch limit', 12, 45, '°']];
      rateRows.push(...f.map(([k, label, min, max, u]) => slider({ label, value: rates[k], min, max, step: 1, show: (v) => `${v} ${u}`, onchange: (v) => { rates[k] = v; s.rates = rates; put(); } })),
        slider({ label: 'Expo', value: rates.expo, min: 0, max: 0.9, onchange: (v) => { rates.expo = v; s.rates = rates; put(); } }));
    }
    this._facts = h('dl.facts', {}, this.facts());
    return h('div.page', {},
      choice({ label: 'Aircraft', value: id, options: Object.entries(AIRFRAMES).map(([k, a]) => [k, a.name]), onchange: (c) => { this.pick.craft = c; this.game.showcase(c); this._menu(); } }),
      h('p.lead', {}, `${spec.role}. ${spec.blurb}`),
      this._facts,
      h('h3', {}, 'Airframe'),
      ...TWEAKS[spec.type].map((t) => slider({ label: t.label, value: s.tweaks[t.id] ?? 1, min: t.min, max: t.max, show: mult, onchange: (v) => { s.tweaks[t.id] = v; put(); } })),
      rateRows.length ? h('h3', {}, 'Rates') : null, ...rateRows,
      h('h3', {}, 'Stabiliser gains'),
      ...[['p', 'P'], ['i', 'I'], ['d', 'D'], ['ff', 'Feedforward']].map(([k, label]) => slider({ label, value: s.tune[k] ?? 1, min: 0, max: 2.5, show: mult, onchange: (v) => { s.tune[k] = v; put(); } })),
      h('button.link', { onclick: () => { saveSetup(id, {}); this.game.showcase(id); this._menu(); } }, 'Reset this aircraft'));
  }

  /** Figures from the live physics model, not from a brochure. */
  facts() {
    const c = this.game.sim.craft;
    if (!c) return [];
    const p = c.params;
    const rows = [['Mass', `${Math.round(p.mass * 1000)} g`], ['Battery', `${p.battery.cells}S ${Math.round(p.battery.capacity * 1000)} mAh`]];
    if (c.kind === 'quad') rows.push(['Hover throttle', `${Math.round(((c.hoverDuty() - p.idle) / (1 - p.idle)) * 100)} %`]);
    else rows.push(['Wing span', `${p.wing.span.toFixed(2)} m`], ['Wing loading', `${((p.mass * 1000) / (p.wing.span * p.wing.chord * 100)).toFixed(0)} g/dm²`]);
    return rows.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]);
  }

  rateGraph(cv, rates) {
    const g = cv.getContext('2d');
    const { width: W, height: H } = cv;
    g.clearRect(0, 0, W, H);
    g.strokeStyle = 'rgba(230,224,210,.2)';
    g.strokeRect(0.5, 0.5, W - 1, H - 1);
    const top = 1200;
    for (const [a, col] of [['roll', '#ff7a3d'], ['pitch', '#e6e0d2'], ['yaw', '#7fa6bf']]) {
      const { center, max, expo } = rates[a];
      g.strokeStyle = col;
      g.lineWidth = 2;
      g.beginPath();
      for (let i = 0; i <= 60; i++) {
        const x = i / 60;
        const e = x * (x ** 5 * expo + x * (1 - expo));
        g.lineTo(x * W, H - ((center * x + Math.max(0, max - center) * e) / top) * H);
      }
      g.stroke();
    }
  }

  _page_settings() {
    const S = this.game.settings;
    const set = (k) => (v) => S.set(k, v);
    return h('div.page', {},
      h('h3', {}, 'Picture'),
      choice({ label: 'Quality', value: S.quality, options: [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra']], onchange: async (v) => { S.set('quality', v); await this.game.menu('settings'); if (this.game.loadedQ !== v) { this.show('loading'); await new Promise((r) => setTimeout(r, 60)); await this.game.loadMap(this.game.stage.def.id); await this.game.menu('settings'); } } }),
      h('p.dim', {}, `Renderer: ${this.game.view.backend}`),
      toggle({ label: 'Lower resolution when frames drop', value: S.autoRes, onchange: set('autoRes') }),
      choice({ label: 'FPV video', value: S.video, options: [['digital', 'Digital'], ['analog', 'Analog']], onchange: set('video') }),
      toggle({ label: 'Lens distortion', value: S.lens, onchange: set('lens') }),
      slider({ label: 'FPV field of view', value: S.fov, min: 80, max: 140, step: 1, show: (v) => `${v}°`, onchange: set('fov') }),
      slider({ label: 'FPV camera tilt', value: S.tilt, min: 0, max: 55, step: 1, show: (v) => `${v}°`, onchange: set('tilt') }),
      h('h3', {}, 'Flight'),
      toggle({ label: 'Crash damage', value: S.damage, onchange: set('damage') }),
      toggle({ label: 'Reset by itself after a crash', value: S.autoReset, onchange: set('autoReset') }),
      toggle({ label: 'Endless battery', value: S.endless, onchange: set('endless') }),
      toggle({ label: 'Race your best run (ghost)', value: S.ghost, onchange: set('ghost') }),
      h('h3', {}, 'Display and sound'),
      choice({ label: 'Units', value: S.units, options: [['metric', 'Metric'], ['imperial', 'Imperial']], onchange: set('units') }),
      toggle({ label: 'Flight data', value: S.osd, onchange: set('osd') }),
      toggle({ label: 'Stick positions', value: S.sticks, onchange: set('sticks') }),
      slider({ label: 'Volume', value: S.volume, min: 0, max: 1, show: (v) => `${Math.round(v * 100)} %`, onchange: set('volume') }));
  }

  _page_help() {
    const key = (k, v) => [h('dt', {}, ...k.split(' ').map((x) => h('kbd', {}, x))), h('dd', {}, v)];
    return h('div.page', {},
      h('h3', {}, 'Keyboard'),
      h('dl.keys', {},
        key('Space', 'Arm or disarm the motors'), key('↑ ↓ ← →', 'Pitch and roll'), key('W S', 'Throttle up and down'), key('A D', 'Yaw left and right'),
        key('Shift', 'Hold for full stick travel'), key('Q E', 'Gimbal down and up'), key('Z X', 'Zoom out and in'), key('M', 'Next flight mode'), key('F', 'Camera drone: speed profile'), key('C', 'Next camera'),
        key('H', 'Hide or show flight data'), key('R', 'Restart'), key('Esc', 'Pause')),
      h('p', {}, 'On the keyboard a quad holds its height while W and S are released. Start in Angle mode, then try Acro with a controller.'),
      h('h3', {}, 'Flight modes'),
      h('dl.keys.wide', {},
        [['Acro', 'Sticks set rotation speed. Let go and the quad keeps its attitude.'], ['Horizon', 'Levels itself near centre stick, flips at full stick.'], ['Angle', 'Stick sets the lean angle. Let go to level out.'],
          ['GPS hold', 'Sticks set ground speed. Let go to stop and stay.'], ['Stabilised', 'Aeroplane: stick sets bank and pitch.'], ['Rate', 'Aeroplane: stick sets roll and pitch speed.'], ['Manual', 'Aeroplane: sticks move the surfaces directly.'], ['Cruise', 'Aeroplane: holds heading and height.']]
          .flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
      h('h3', {}, 'Aeroplanes'),
      h('p', {}, 'Arm, open the throttle fully, let the speed build, then ease the nose up. To land, line up early, cut the throttle over the threshold and hold the nose just above the horizon.'));
  }

  // --------------------------------------------------------------- overlays

  _overlay(title, ...kids) {
    this.root.replaceChildren(h('div.veil', {}, h('section.sheet', { role: 'dialog', 'aria-label': title }, h('h2', {}, title), ...kids)));
    this.root.querySelector('button')?.focus();
  }

  _pause() {
    const g = this.game;
    const m = g.mission;
    const S = g.settings;
    this._overlay('Paused',
      h('p.lead', {}, m.brief()),
      h('div.stack', {},
        h('button.main', { onclick: () => g.resume() }, 'Continue'),
        h('button', { onclick: () => { g.restart(); g.resume(); } }, 'Restart'),
        g.rec.frames.length > 60 ? h('button', { onclick: () => g.startReplay('pause') }, 'Watch replay') : null,
        h('button', { onclick: () => g.menu('fly') }, 'Leave flight')),
      choice({ label: 'Flight mode', value: g.craft.input.mode, options: g.craft.params.modes.map((x) => [x, MODE_NAMES[x]]), onchange: (x) => g.setMode(x) }),
      g.craft.id === 'swift' ? slider({ label: 'Camera tilt', value: S.tilt, min: 0, max: 55, step: 1, show: (v) => `${v}°`, onchange: (v) => S.set('tilt', v) }) : null,
      slider({ label: 'Volume', value: S.volume, min: 0, max: 1, show: (v) => `${Math.round(v * 100)} %`, onchange: (v) => S.set('volume', v) }));
  }

  _result() {
    const g = this.game;
    const r = g.result;
    const m = g.mission.def;
    this._overlay(m.name,
      h('p.big', {}, r.text),
      r.medal ? h(`p.award.${r.medal}`, {}, `${MEDAL[r.medal]} medal`) : h('p.award', {}, `Bronze needs ${limit(m, 2)}`),
      r.record ? h('p', {}, 'New personal best') : r.previous !== null ? h('p.dim', {}, `Best: ${r.lower ? clock(r.previous) : Math.round(r.previous).toLocaleString('en-US')}`) : null,
      h('dl.facts', {}, (r.rows || []).flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
      h('div.stack', {},
        h('button.main', { onclick: () => { g.restart(); g.resume(); } }, 'Fly again'),
        h('button', { onclick: () => g.startReplay('result') }, 'Watch replay'),
        h('button', { onclick: () => g.menu('fly') }, 'Choose another')));
  }

  _replay() {
    const g = this.game;
    const D = g.rec.duration;
    this._scrub = h('input', { type: 'range', min: 0, max: D, step: 0.05, 'aria-label': 'Replay position', oninput: () => { g.play.t = +this._scrub.value; } });
    const play = h('button.main', { onclick: () => { if (g.play.t >= D) g.play.t = 0; g.play.on = !g.play.on; } }, 'Play or pause');
    this._time = h('output');
    this.root.replaceChildren(h('div.replay', {}, play,
      choice({ label: 'Speed', value: 1, options: [[0.25, '¼'], [0.5, '½'], [1, '1'], [2, '2']], onchange: (v) => { g.play.speed = v; } }),
      this._scrub, this._time,
      h('button', { onclick: () => g.nextCamera() }, 'Camera'), h('button', { onclick: () => g.endReplay() }, 'Close')));
  }
  replayTime() {
    if (!this._scrub) return;
    if (document.activeElement !== this._scrub || this.game.play.on) this._scrub.value = this.game.play.t;
    this._time.textContent = clock(this.game.play.t);
  }
}
