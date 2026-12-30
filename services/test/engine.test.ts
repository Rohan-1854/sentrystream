import { describe, expect, it } from 'vitest';
import type { DetectionMessage, Zone } from '../src/common/messages.js';
import { type EngineState, score, step } from '../src/events/engine.js';
import { distance, inside } from '../src/events/geometry.js';

const zone: Zone = { id: 1, name: 'gate', polygon: [[0.4, 0.4], [0.6, 0.4], [0.6, 0.6], [0.4, 0.6]] };

/** A frame at `t` seconds with people whose feet are at the given points. */
const frame = (t: number, ...feet: [number, number][]): DetectionMessage => ({
  stream: 's', run: 'r', frame: Math.round(t * 10), videoTime: t, sentAt: 0,
  tracks: feet.map(([x, y], i) => ({ id: i + 1, class: 'person', confidence: 0.9, box: [x - 0.01, y - 0.05, x + 0.01, y], lat: 1, lon: 2 })),
});

describe('geometry', () => {
  it('handles concave zones', () => {
    const u: [number, number][] = [[0, 0], [3, 0], [3, 3], [2, 3], [2, 1], [1, 1], [1, 3], [0, 3]];
    expect(inside([0.5, 2], u)).toBe(true);
    expect(inside([1.5, 2], u)).toBe(false);
  });
  it('measures distance to an edge and to a corner', () => {
    expect(distance([0.3, 0.5], zone.polygon)).toBeCloseTo(0.1);
    expect(distance([0.3, 0.3], zone.polygon)).toBeCloseTo(Math.hypot(0.1, 0.1));
  });
});

describe('scoring', () => {
  it('keeps one weak signal quiet and adds several together', () => {
    expect(score(['approaching'])).toEqual({ score: 10, level: 'minor' });
    expect(score(['approaching', 'group'])).toEqual({ score: 40, level: 'check' });
    expect(score(['entered'])).toEqual({ score: 60, level: 'serious' });
    expect(score(['entered', 'entered'])).toEqual({ score: 60, level: 'serious' });
  });
});

describe('engine', () => {
  it('alerts once on entry, then again only when a new signal appears', () => {
    const state: EngineState = {};
    const updates = step(state, frame(0, [0.35, 0.5]), [zone]);
    for (let t = 0.5; t <= 15; t += 0.5) updates.push(...step(state, frame(t, [0.5, 0.5]), [zone]));
    expect(updates.map((u) => [u.last, u.score, u.level])).toEqual([[0.5, 60, 'serious'], [10.5, 90, 'serious']]);
    expect(new Set(updates.map((u) => u.key)).size).toBe(1);
  });

  it('ignores people far away and notices one approaching', () => {
    const state: EngineState = {};
    expect(step(state, frame(0, [0.1, 0.1]), [zone])).toEqual([]);
    expect(state).toEqual({});
    step(state, frame(1, [0.33, 0.5]), [zone]);
    expect(step(state, frame(2, [0.37, 0.5]), [zone])).toMatchObject([{ signals: ['approaching'], level: 'minor' }]);
  });

  it('treats three people as a group, but not three cars', () => {
    const near = frame(0, [0.35, 0.5], [0.36, 0.5], [0.37, 0.5]);
    expect(step({}, near, [zone]).map((u) => u.signals)).toEqual([['group'], ['group'], ['group']]);
    expect(step({}, { ...near, tracks: near.tracks.map((t) => ({ ...t, class: 'car' })) }, [zone])).toEqual([]);
  });

  it('does not say something entered when it was first seen inside', () => {
    const state: EngineState = {};
    const parked = Array.from({ length: 30 }, (_, i) => step(state, frame(i * 0.5, [0.5, 0.5]), [zone])).flat();
    expect(parked.map((u) => [u.last, u.signals, u.level])).toEqual([[0, ['inside'], 'check'], [10, ['inside', 'loitering'], 'serious']]);
    step(state, frame(15, [0.35, 0.5]), [zone]);
    expect(step(state, frame(16, [0.5, 0.5]), [zone])).toMatchObject([{ signals: ['inside', 'loitering', 'entered'] }]);
  });

  it('does not take a box shaking on the edge for an entry', () => {
    const state: EngineState = {};
    const shaking = Array.from({ length: 10 }, (_, i) => step(state, frame(i * 0.1, [i % 2 ? 0.401 : 0.399, 0.5]), [zone])).flat();
    expect(shaking.map((u) => u.signals)).toEqual([['inside']]);
  });

  it('starts a new incident after a long gap', () => {
    const state: EngineState = {};
    const [first] = step(state, frame(0, [0.5, 0.5]), [zone]);
    const [second] = step(state, frame(200, [0.5, 0.5]), [zone]);
    expect(second!.key).not.toBe(first!.key);
  });

  it('gives the same result when its state is saved and restored mid-way', () => {
    const frames = Array.from({ length: 40 }, (_, i) => frame(i * 0.5, [0.3 + i * 0.005, 0.5], [0.5, 0.5], [0.35, 0.5]));
    const whole: EngineState = {};
    const expected = frames.flatMap((f) => step(whole, f, [zone]));
    let saved = '{}';
    const actual = frames.flatMap((f) => {
      const state = JSON.parse(saved) as EngineState;
      const out = step(state, f, [zone]);
      saved = JSON.stringify(state);
      return out;
    });
    expect(actual).toEqual(expected);
  });
});
