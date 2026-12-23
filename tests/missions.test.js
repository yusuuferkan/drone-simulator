import { describe, expect, it } from 'vitest';
import { Quaternion, Vector3 } from 'three';
import { crossed, layoutGates } from '../src/game/missions/gates.js';
import { Recorder, Track } from '../src/game/missions/record.js';
import { TrickReader } from '../src/game/missions/freestyle.js';
import { judgeFrame } from '../src/game/missions/film.js';
import { judgeLanding, runwayFrame } from '../src/game/missions/wing.js';
import { CollisionWorld } from '../src/physics/colliders.js';
import { buildMap } from '../src/ui/radio.js';
import { shapeStick, shapeThrottle } from '../src/input/mapping.js';

const v = (x, y, z) => new Vector3(x, y, z);

describe('gates', () => {
  const [g] = layoutGates([[0, 0, 2], [0, -50, 2]], () => 10);
  it('faces along the course and sits on the ground height', () => {
    expect(g.dir.z).toBeCloseTo(-1);
    expect(g.pos.y).toBe(12);
  });
  it('counts a clean pass, even in one long step', () => {
    expect(crossed(g, v(0.5, 12, 1), v(0.4, 12, -1))).toBe(true);
    expect(crossed(g, v(0, 12, 40), v(0, 12, -40))).toBe(true);
  });
  it('ignores the wrong way and near misses', () => {
    expect(crossed(g, v(0, 12, -1), v(0, 12, 1))).toBe(false);
    expect(crossed(g, v(2, 12, 1), v(2, 12, -1))).toBe(false);
    expect(crossed(g, v(0, 14, 1), v(0, 14, -1))).toBe(false);
  });
});

describe('flight log', () => {
  it('replays a line within a centimetre, through JSON', () => {
    const t = new Track(20);
    const body = { pos: v(0, 5, 0), quat: new Quaternion() };
    for (let i = 0; i < 1000; i++) {
      body.pos.x = i * 0.01;
      t.feed(0.001, body);
    }
    const back = Track.from(JSON.parse(JSON.stringify(t)));
    const p = v(0, 0, 0);
    back.sample(0.525, p, new Quaternion());
    expect(p.x).toBeCloseTo(5.25, 1);
    expect(p.y).toBeCloseTo(5);
  });
  it('recorder keeps only the last stretch and flags jumps', () => {
    const r = new Recorder(10, 2);
    const craft = { body: { pos: v(0, 0, 0), quat: new Quaternion(), vel: v(0, 0, 0) }, motors: [{ omega: 1 }] };
    for (let i = 0; i < 50; i++) {
      craft.body.pos.x = i === 49 ? 500 : i * 0.1;
      r.feed(0.1, craft);
    }
    expect(r.frames.length).toBeLessThanOrEqual(20);
    const out = { pos: v(0, 0, 0), quat: new Quaternion(), vel: v(0, 0, 0) };
    expect(r.sample(r.duration - 0.05, out).jump).toBe(true);
    expect(r.sample(0.5, out).jump).toBe(false);
  });
});

describe('tricks', () => {
  const run = (o, seconds, y = () => 20) => {
    const seen = [];
    const t = new TrickReader((n) => seen.push(n));
    let a = 0;
    for (let i = 0; i < seconds * 250; i++) {
      a += (o.z || o.x) / 250;
      t.step(0.004, o, Math.cos(a), y(a), true);
    }
    return seen;
  };
  it('names rolls, flips and loops', () => {
    expect(run(v(0, 0, -9), 0.8)).toEqual(['Right roll']);
    expect(run(v(-9, 0, 0), 0.8)).toEqual(['Front flip']);
    expect(run(v(4, 0, 0), 1.7, (a) => 20 + 6 * (1 - Math.cos(a)))).toEqual(['Power loop']);
  });
  it('gives nothing for half a roll or for turning', () => {
    expect(run(v(0, 0, 9), 0.35)).toEqual([]);
    expect(run(v(0, 1, 0), 3)).toEqual([]);
  });
});

describe('judging', () => {
  it('likes a steady, filled, centred frame', () => {
    const good = judgeFrame({ x: 0.1, y: 0, fill: 0.3, jerk: 0.2, seen: true }).total;
    expect(good).toBeGreaterThan(0.9);
    expect(judgeFrame({ x: 0.8, y: 0, fill: 0.3, jerk: 0.2, seen: true }).total).toBeLessThan(good);
    expect(judgeFrame({ x: 0, y: 0, fill: 0.3, jerk: 5, seen: true }).total).toBeLessThan(good);
    expect(judgeFrame({ x: 0, y: 0, fill: 0.3, jerk: 0, seen: false }).total).toBe(0);
  });
  it('likes a soft touchdown on the line', () => {
    const base = { sink: 0.4, offset: 0, half: 6, along: 0.25, length: 200, bank: 0, onRunway: true };
    expect(judgeLanding(base).score).toBe(1000);
    expect(judgeLanding({ ...base, sink: 3 }).score).toBeLessThan(700);
    expect(judgeLanding({ ...base, onRunway: false }).score).toBe(400);
  });
  it('runway frame is its own inverse', () => {
    const r = runwayFrame({ x: 10, z: -4, yaw: 0.7, w: 10, l: 100 });
    const p = r.local(r.at(33, -5));
    expect(p.along).toBeCloseTo(33);
    expect(p.side).toBeCloseTo(-5);
  });
});

describe('collision world', () => {
  it('drops mission props but keeps the map', () => {
    const w = new CollisionWorld({ height: () => 0, normal: (x, z, n) => n.set(0, 1, 0) });
    w.addBox(v(0, 1, 0), v(2, 2, 2));
    const n = w.shapes.length;
    w.addBox(v(1, 1, 0), v(2, 2, 2));
    w.truncate(n);
    expect(w.near(0, 0, 3).length).toBe(1);
  });
});

describe('radio setup', () => {
  it('turns recorded moves into a working map', () => {
    const map = buildMap({
      kind: 'radio', center: [0.03, 0, -0.9, 0], min: [-0.9, -1, -0.9, -1], max: [0.95, 1, 0.9, 1],
      found: { throttle: { axis: 2, delta: 1.8 }, yaw: { axis: 3, delta: -1 }, pitch: { axis: 1, delta: 1 }, roll: { axis: 0, delta: 0.9 } },
      switches: {}, centring: false,
    });
    expect(shapeThrottle(-0.9, map.channels.throttle)).toBe(0);
    expect(shapeThrottle(0.9, map.channels.throttle)).toBeCloseTo(1);
    expect(shapeStick(-1, map.channels.yaw)).toBeCloseTo(1);
    expect(shapeStick(0.03, map.channels.roll)).toBe(0);
    expect(shapeStick(0.95, map.channels.roll)).toBeCloseTo(1);
  });
});
