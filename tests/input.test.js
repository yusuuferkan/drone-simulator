import { describe, it, expect } from 'vitest';
import {
  AxisProbe, DEFAULT_MAPS, channel, deadband, guessKind, normalizeAxis, shapeStick, shapeThrottle,
} from '../src/input/mapping.js';

describe('channel mapping', () => {
  it('normalises an off-centre, short-travel gimbal to full range', () => {
    const c = { min: -0.82, center: 0.05, max: 0.9 };
    expect(normalizeAxis(-0.82, c)).toBeCloseTo(-1);
    expect(normalizeAxis(0.05, c)).toBeCloseTo(0);
    expect(normalizeAxis(0.9, c)).toBeCloseTo(1);
    expect(normalizeAxis(2, c)).toBe(1);
  });
  it('dead band is continuous at its edge', () => {
    expect(deadband(0.05, 0.05)).toBe(0);
    expect(deadband(0.0501, 0.05)).toBeLessThan(0.001);
    expect(deadband(1, 0.05)).toBeCloseTo(1);
  });
  it('inverts and applies expo without losing the end points', () => {
    const c = channel(0, { invert: true, expo: 0.6, deadband: 0 });
    expect(shapeStick(1, c)).toBeCloseTo(-1);
    expect(Math.abs(shapeStick(0.5, c))).toBeLessThan(0.5);
  });
  it('maps radio throttle bottom to 0 and top to 1', () => {
    const c = channel(2);
    expect(shapeThrottle(-1, c)).toBe(0);
    expect(shapeThrottle(0, c)).toBeCloseTo(0.5);
    expect(shapeThrottle(1, c)).toBe(1);
  });
  it('self-centring pad throttle idles at centre', () => {
    const c = DEFAULT_MAPS.pad.channels.throttle;
    expect(shapeThrottle(0, c)).toBe(0);
    expect(shapeThrottle(-1, c)).toBeCloseTo(1); // stick pushed up reads -1
    expect(shapeThrottle(1, c)).toBe(0);
  });
  it('tells radios from pads', () => {
    expect(guessKind({ id: 'EdgeTX Radiomaster TX16S Joystick', mapping: '' })).toBe('radio');
    expect(guessKind({ id: 'Xbox Wireless Controller', mapping: 'standard' })).toBe('pad');
  });
  it('finds the axis being moved and its direction', () => {
    const p = new AxisProbe([0, 0, -1, 0]);
    expect(p.moved([0.1, 0, -1, 0])).toBe(null);
    expect(p.moved([0.1, -0.8, -1, 0])).toEqual({ axis: 1, delta: -0.8 });
    p.feed([0, -0.8, 1, 0]);
    expect(p.travel(2)).toBeCloseTo(2);
  });
});
