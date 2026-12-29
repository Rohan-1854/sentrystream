import { afterEach, describe, expect, it, vi } from 'vitest';
import { Client, type Detections } from './api';
import { FrameBuffer } from './frames';
import { axisTop, byHour } from './hours';

const frame = (n: number, run = 'a') => ({ run, frame: n, videoTime: n / 10, tracks: [] }) as unknown as Detections;
afterEach(() => vi.unstubAllGlobals());

it('finds the frame for a video time and ignores repeats', () => {
  const buffer = new FrameBuffer(5);
  for (const n of [0, 1, 2, 2, 1, 3, 4, 5, 6]) buffer.push(frame(n));
  expect(buffer.at(0.45)?.frame).toBe(4);
  expect(buffer.at(0.1)).toBeUndefined();
  expect(buffer.at(5)).toBeUndefined();
  buffer.push(frame(0, 'b'));
  expect(buffer.at(0.05)?.run).toBe('b');
});

it('refreshes once when many requests expire together', async () => {
  let valid = 'old';
  const calls = { refresh: 0 };
  vi.stubGlobal('navigator', { locks: { request: (_: string, work: () => unknown) => work() } });
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    if (path === '/auth/refresh') { calls.refresh++; valid = 'new'; return Response.json({ accessToken: 'new', user: {} }); }
    const ok = valid === 'new' && new Headers(init?.headers).get('authorization') === 'Bearer new';
    return Response.json({}, { status: ok ? 200 : 401 });
  });
  const client = new Client();
  await Promise.all([client.json('/zones'), client.json('/streams'), client.json('/incidents/1')]);
  expect(calls.refresh).toBe(1);
});

describe('hourly chart', () => {
  it('adds the levels of each hour and keeps hours in order', () => {
    const rows = [
      { hour: '2026-12-30T02:00:00Z', level: 'check' as const, count: 2 }, { hour: '2026-12-30T01:00:00Z', level: 'serious' as const, count: 1 },
      { hour: '2026-12-30T02:00:00Z', level: 'serious' as const, count: 3 },
    ];
    expect(byHour(rows).map((h) => [h.serious, h.check, h.total])).toEqual([[1, 0, 1], [3, 2, 5]]);
  });

  it('picks an axis that fits and halves to a whole number', () => {
    for (let highest = 0; highest < 3000; highest++) {
      const top = axisTop(highest);
      expect(top).toBeGreaterThanOrEqual(highest);
      expect(top % 2).toBe(0);
    }
    expect([axisTop(0), axisTop(7), axisTop(11), axisTop(90)]).toEqual([2, 8, 20, 100]);
  });
});
