import { h, slider, toggle } from './dom.js';
import { AxisProbe, DEFAULT_MAPS, FUNCTIONS, SWITCHES, channel, guessKind } from '../input/mapping.js';
import { Input } from '../input/input.js';

const LABEL = { throttle: 'Throttle', yaw: 'Yaw', pitch: 'Pitch', roll: 'Roll', cam: 'Gimbal wheel' };
const SWITCH = { arm: 'Arm', mode: 'Flight mode', reset: 'Restart', camera: 'Camera', action: 'Speed profile' };

/** Move this stick that way; the wizard finds the axis and its direction. */
const MOVES = [
  ['throttle', 'Push the throttle all the way up'],
  ['yaw', 'Push yaw (rudder) all the way right'],
  ['pitch', 'Push pitch (elevator) all the way forward'],
  ['roll', 'Push roll (aileron) all the way right'],
];

/** Finished channel map from what the wizard saw. Pure, so it can be tested. */
export function buildMap({ kind, center, min, max, found, switches, centring }) {
  const map = structuredClone(DEFAULT_MAPS[kind]);
  for (const [f] of MOVES) {
    const hit = found[f];
    if (!hit) continue;
    const a = hit.axis;
    const pad = kind === 'pad';
    map.channels[f] = channel(a, {
      min: min[a], max: max[a],
      center: f === 'throttle' && !centring ? (min[a] + max[a]) / 2 : center[a],
      invert: hit.delta < 0,
      deadband: pad ? 0.08 : f === 'throttle' ? 0.01 : 0.015,
      expo: pad && f !== 'throttle' ? 0.2 : 0,
      half: f === 'throttle' && centring,
    });
  }
  Object.assign(map.switches, switches);
  return map;
}

/** Controller page: live monitor, wizard, and every number by hand. */
export class RadioPage {
  constructor(ui) {
    this.ui = ui;
    this.input = ui.game.input;
    this.el = h('div.page');
    this.wizard = null;
    this.listen = null;
  }

  render() {
    const pads = this.input.pads();
    const pad = this.input.pad();
    this.meters = [];
    this.stickCv = null;
    if (this.wizard) return this.renderWizard(pad);
    if (!pad) {
      this.el.replaceChildren(
        h('h2', {}, 'Controller'),
        h('p.lead', {}, 'No controller found yet. Plug it in, then move a stick or press a button so the browser can see it.'),
        h('ol.steps', {},
          h('li', {}, 'Switch the transmitter on and connect it with a USB data cable.'),
          h('li', {}, 'On EdgeTX or OpenTX choose "USB Joystick (HID)" when the radio asks.'),
          h('li', {}, 'Move both sticks. The radio shows up here by itself.'),
          h('li', {}, 'Run the setup once. It is stored for that radio in this browser.')),
        h('p.dim', {}, 'Xbox, PlayStation and similar gamepads work too, with a map that is ready to use. The keyboard always works.'));
      return this.el;
    }
    const map = this.input.mapFor(pad);
    const change = () => this.input.setMap(pad, map);
    const axes = [...pad.axes.keys()];
    this.stickCv = h('canvas', { width: 360, height: 150, className: 'sticks' });
    this.el.replaceChildren(
      h('h2', {}, 'Controller'),
      pads.length > 1
        ? h('select', { 'aria-label': 'Controller', onchange: (e) => { this.input.selected = +e.target.value; this.render(); } }, pads.map((p) => h('option', { value: p.index, selected: p === pad }, p.id)))
        : h('p.dim', {}, pad.id),
      h('div.split', {}, this.stickCv,
        h('div', {},
          h('button.main', { onclick: () => this.startWizard(pad) }, 'Set up and calibrate'),
          h('p.dim', {}, `${pad.axes.length} axes, ${pad.buttons.length} buttons`),
          h('button.link', { onclick: () => { this.input.setMap(pad, structuredClone(DEFAULT_MAPS[guessKind(pad)])); this.render(); } }, 'Back to the default map'))),
      h('h3', {}, 'Sticks'),
      ...FUNCTIONS.map((f) => {
        const ch = map.channels[f];
        const bar = h('i');
        const raw = h('i.raw');
        this.meters.push({ f, bar, raw });
        return h('details.chan', {},
          h('summary', {}, h('b', {}, LABEL[f]), h('span.meter', {}, raw, bar), h('em', {}, ch.axis < 0 ? 'off' : `axis ${ch.axis + 1}`)),
          h('div.row', {}, h('span', {}, 'Axis'),
            h('select', { onchange: (e) => { ch.axis = +e.target.value; change(); this.render(); } }, h('option', { value: -1, selected: ch.axis < 0 }, 'Off'), axes.map((a) => h('option', { value: a, selected: a === ch.axis }, `Axis ${a + 1}`)))),
          toggle({ label: 'Reversed', value: ch.invert, onchange: (v) => { ch.invert = v; change(); } }),
          f === 'throttle' ? toggle({ label: 'Stick springs back to centre', value: ch.half, onchange: (v) => { ch.half = v; change(); } }) : null,
          slider({ label: 'Deadband', value: ch.deadband, min: 0, max: 0.25, step: 0.005, show: (v) => `${(v * 100).toFixed(1)} %`, onchange: (v) => { ch.deadband = v; change(); } }),
          slider({ label: 'Expo', value: ch.expo, min: 0, max: 0.9, onchange: (v) => { ch.expo = v; change(); } }),
          h('div.row.three', {}, h('span', {}, 'End points'), ['min', 'center', 'max'].map((k) => h('input', { type: 'number', step: 0.01, min: -1.5, max: 1.5, value: ch[k].toFixed(3), 'aria-label': k, onchange: (e) => { ch[k] = +e.target.value; change(); } }))));
      }),
      h('h3', {}, 'Switches and buttons'),
      ...SWITCHES.map((s) => {
        const w = map.switches[s];
        const name = w.type === 'none' ? 'not set' : w.type === 'axis' ? `axis ${w.index + 1}` : `button ${w.index + 1}`;
        const live = h('i.lamp');
        this.meters.push({ s, live });
        return h('div.row', {}, h('span', {}, SWITCH[s]), live, h('button', { onclick: (e) => this.assign(pad, map, s, e.target) }, this.listen === s ? 'Flip it now' : name),
          h('button.link', { onclick: () => { map.switches[s] = { ...w, invert: !w.invert }; change(); } }, 'reverse'),
          h('button.link', { onclick: () => { map.switches[s] = { type: 'none', index: 0, threshold: 0.3, invert: false }; change(); this.render(); } }, 'clear'));
      }));
    return this.el;
  }

  assign(pad, map, s, btn) {
    btn.textContent = 'Flip it now';
    this.listen = { s, map, probe: new AxisProbe(pad.axes), until: performance.now() + 8000 };
  }

  /** First button pressed or spare axis moved. */
  detectSwitch(pad, probe, skip) {
    const b = pad.buttons.findIndex((x) => x.pressed);
    if (b >= 0) return { type: 'button', index: b, threshold: 0.3, invert: false };
    const m = probe.moved(pad.axes, 0.6, skip);
    if (m) return { type: 'axis', index: m.axis, threshold: 0.3, invert: m.delta < 0 };
    return null;
  }

  startWizard(pad) {
    this.wizard = { step: 'center', kind: guessKind(pad), found: {}, switches: {}, move: 0, probe: new AxisProbe(pad.axes), wait: 0 };
    this.render();
  }

  renderWizard(pad) {
    const w = this.wizard;
    const quit = h('button.link', { onclick: () => { this.wizard = null; this.render(); } }, 'Cancel');
    if (!pad) {
      this.el.replaceChildren(h('h2', {}, 'Controller unplugged'), h('p.lead', {}, 'Connect it again to go on.'), quit);
      return this.el;
    }
    const total = 7;
    const steps = { center: 1, range: 2, move: 3 + w.move, arm: 7 };
    const head = h('p.dim', {}, `Step ${steps[w.step]} of ${total}`);
    const next = (fn, label = 'Next') => h('button.main', { onclick: fn }, label);
    this.stickCv = h('canvas', { width: 360, height: 150, className: 'sticks raw' });
    let body = [];
    if (w.step === 'center') {
      body = [h('h2', {}, 'Centre the sticks'), h('p.lead', {}, 'Let every stick rest in the middle, throttle too if it stays where you put it. Put all switches in their off position.'),
        next(() => { w.center = [...pad.axes]; w.probe.start(pad.axes); w.step = 'range'; this.render(); })];
    } else if (w.step === 'range') {
      body = [h('h2', {}, 'Full travel'), h('p.lead', {}, 'Move both sticks in big circles, a few times, right to the corners.'),
        h('div.ranges', {}, (this.rangeBars = [...pad.axes].map(() => h('i')))),
        next(() => {
          w.min = [...w.probe.min];
          w.max = [...w.probe.max];
          w.step = 'move';
          w.rest = true;
          this.render();
        })];
    } else if (w.step === 'move') {
      const [f, text] = MOVES[w.move];
      body = [h('h2', {}, text), h('p.lead', {}, w.rest ? 'First let the sticks go back to rest, throttle down.' : 'Hold it there for a moment.'),
        h('p.dim', {}, Object.entries(w.found).map(([k, v]) => `${LABEL[k]}: axis ${v.axis + 1}${v.delta < 0 ? ', reversed' : ''}`).join('   ')),
        f !== 'throttle' ? h('button.link', { onclick: () => this.advance(pad) }, 'Skip this one') : null];
    } else if (w.step === 'arm') {
      body = [h('h2', {}, 'Arm switch'), h('p.lead', {}, 'Flip the switch or press the button that arms the motors.'),
        h('button.link', { onclick: () => this.done(pad) }, 'Skip, keep the default')];
    }
    this.el.replaceChildren(head, ...body, this.stickCv, h('div.foot', {}, quit));
    return this.el;
  }

  advance(pad) {
    const w = this.wizard;
    w.move++;
    w.rest = true;
    w.wait = 0;
    if (w.move >= MOVES.length) {
      w.step = 'arm';
      w.wait = 0;
      w.probe = null;
    }
    this.ui.game.audio.blip(1);
    this.render(pad);
  }

  done(pad) {
    const w = this.wizard;
    this.input.setMap(pad, buildMap(w));
    this.input.source = 'pad';
    this.wizard = null;
    this.ui.game.audio.blip(2);
    this.render();
  }

  /** Runs every frame while the page is open. */
  update(dt) {
    const pad = this.input.pad();
    if (!pad) return;
    const w = this.wizard;
    if (w) {
      if (w.step === 'range') {
        w.probe.feed(pad.axes);
        this.rangeBars?.forEach((b, i) => {
          b.style.left = `${(w.probe.min[i] + 1) * 50}%`;
          b.style.width = `${Math.max(1, w.probe.travel(i) * 50)}%`;
        });
      } else if (w.step === 'move') {
        const taken = Object.values(w.found).map((x) => x.axis);
        const isThr = MOVES[w.move][0] === 'throttle';
        const still = w.last && pad.axes.every((v, i) => Math.abs(v - w.last[i]) < 0.02);
        w.last = [...pad.axes];
        w.wait = still ? w.wait + dt : 0;
        if (w.rest) {
          // Sticks must be near centre; only the throttle may sit at an end.
          const ok = pad.axes.every((v, i) => taken.includes(i) || isThr || Math.abs(v - w.center[i]) < 0.35 || w.max[i] - w.min[i] < 0.5);
          if (still && ok && w.wait > (isThr ? 0.9 : 0.35)) {
            w.rest = false;
            w.probe.start(pad.axes);
            w.wait = 0;
            this.renderWizard(pad);
          }
        } else {
          const m = w.probe.moved(pad.axes, 0.55, taken);
          if (m && w.max[m.axis] - w.min[m.axis] > 0.5 && w.wait > 0.12) {
            w.found[MOVES[w.move][0]] = m;
            if (isThr) w.centring = Math.abs(w.probe.base[m.axis] - w.center[m.axis]) < 0.25;
            this.advance(pad);
          }
        }
      } else if (w.step === 'arm') {
        w.wait += dt;
        if (w.wait > 0.8) {
          w.probe ??= new AxisProbe(pad.axes);
          const s = this.detectSwitch(pad, w.probe, Object.values(w.found).map((x) => x.axis));
          if (s) {
            w.switches.arm = s;
            if (w.kind === 'radio' && s.type === 'axis' && s.index === 5) w.switches.mode = { type: 'axis', index: 4, threshold: 0.3, invert: false };
            this.done(pad);
            return;
          }
        }
      }
      this.drawSticks(pad.axes, w);
      return;
    }
    const l = this.listen;
    if (l?.probe) {
      const used = Object.values(l.map.channels).map((c) => c.axis);
      const s = this.detectSwitch(pad, l.probe, used);
      if (s) l.map.switches[l.s] = s;
      if (s || performance.now() > l.until) {
        this.listen = null;
        this.input.setMap(pad, l.map);
        this.render();
        return;
      }
    }
    const map = this.input.mapFor(pad);
    const v = this.input.readPad(pad, map);
    for (const m of this.meters) {
      if (m.f) {
        const x = m.f === 'throttle' ? v.throttle * 2 - 1 : v[m.f];
        m.bar.style.left = `${50 + Math.min(0, x) * 50}%`;
        m.bar.style.width = `${Math.abs(x) * 50}%`;
        const r = pad.axes[map.channels[m.f].axis] ?? 0;
        m.raw.style.left = `${(r + 1) * 50}%`;
      } else m.live.classList.toggle('on', !!Input.readSwitch(pad, map.switches[m.s]));
    }
    this.drawSticks(null, null, v);
  }

  drawSticks(axes, w, v) {
    const cv = this.stickCv;
    if (!cv) return;
    const g = cv.getContext('2d');
    g.clearRect(0, 0, 360, 150);
    const at = (f) => {
      if (v) return f === 'throttle' ? v.throttle * 2 - 1 : v[f];
      const x = w.found?.[f];
      return x ? (axes[x.axis] - (w.center?.[x.axis] ?? 0)) * Math.sign(x.delta) : null;
    };
    const pairs = [['yaw', 'throttle'], ['roll', 'pitch']];
    pairs.forEach(([a, b], i) => {
      const cx = 95 + i * 170;
      g.strokeStyle = 'rgba(230,224,210,.25)';
      g.lineWidth = 1;
      g.strokeRect(cx - 62.5, 12.5, 125, 125);
      g.beginPath();
      g.moveTo(cx, 12);
      g.lineTo(cx, 138);
      g.moveTo(cx - 62, 75);
      g.lineTo(cx + 62, 75);
      g.stroke();
      const x = at(a);
      const y = at(b);
      if (x === null && y === null && axes) {
        // Not identified yet: show raw pairs so something always moves.
        g.fillStyle = 'rgba(230,224,210,.45)';
        g.beginPath();
        g.arc(cx + (axes[i * 2] || 0) * 60, 75 + (axes[i * 2 + 1] || 0) * 60, 6, 0, 7);
        g.fill();
        return;
      }
      g.fillStyle = '#ff7a3d';
      g.beginPath();
      g.arc(cx + (x ?? 0) * 60, 75 - (y ?? 0) * 60, 7, 0, 7);
      g.fill();
    });
  }
}
