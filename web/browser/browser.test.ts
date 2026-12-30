import { describe, expect, it, vi } from 'vitest';
import gate from '../../demo/detections/demo-gate.json';
import road from '../../demo/detections/demo-road.json';
import killCheck from '../../docs/kill-check.json';
import type { Detections, Incident } from '../src/api';
import { answer } from './answer';
import reference from './reference.json';
import { report } from './report';
import { BrowserServer, expectedAlerts, KEEP } from './server';
import { type Box, Tracker } from './tracker';
import { type Clip, FPS, ReplayWorker, wholeRound } from './worker';

const clips: Record<string, Clip> = { 'demo-gate': gate, 'demo-road': road };
const sources = { 'demo-gate': { clip: gate as Clip, video: 'a' }, 'demo-road': { clip: road as Clip, video: 'b' } };
const memory = () => {
  const kept = new Map<string, string>();
  return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) } as unknown as Storage;
};
/** A server on a clock the test controls. */
function start(storage?: Storage) {
  let now = Date.UTC(2026, 11, 30, 10, 30);
  const server = new BrowserServer(sources, storage, () => now);
  const run = (seconds: number) => { for (const end = now + seconds * 1000; now < end; now += 40) server.tick(); };
  const json = async (path: string, method = 'GET', body?: unknown) => {
    const response = await server.fetch(path, { method, ...(body !== undefined && { body: JSON.stringify(body) }) });
    return { status: response.status, body: response.status === 204 ? null : await response.json() };
  };
  const incidents = async (search = {}) => (await json('/graphql', 'POST', { variables: { search: { limit: 100, ...search } } })).body.data.incidents as Incident[];
  const sleep = (seconds: number) => { now += seconds * 1000; server.tick(); };
  return { server, run, sleep, json, incidents };
}

describe('same results as the Python version', () => {
  it.each(['demo-gate', 'demo-road'] as const)('%s: tracks, boxes and positions', (name) => {
    const found = new Map([...wholeRound(name, clips[name]!)].map((m) => [m.frame, m.tracks]));
    for (const [frame, wanted] of reference[name] as [number, (string | number)[][]][]) {
      const got = found.get(frame)!.map((t) => [t.id, t.class, ...t.box, t.lat, t.lon]);
      expect(got.map((t) => t.slice(0, 2)), `frame ${frame}`).toEqual(wanted.map((t) => t.slice(0, 2)));
      got.forEach((t, i) => t.slice(2).forEach((v, j) => expect(Math.abs((v as number) - (wanted[i]![j + 2] as number))).toBeLessThan(j < 4 ? 1.1e-5 : 1.1e-7)));
    }
  });

  it('a busy scene with crossings, doubles, doubt and gaps', () => {
    const tracker = new Tracker();
    reference.busy.input.forEach((rows, frame) => {
      const got = tracker.update(rows.map((r) => ({ box: r.slice(0, 4) as Box, cls: r[4]!, confidence: r[5]! })));
      const wanted = reference.busy.tracks[frame]!;
      expect(got.map((t) => [t.id, t.cls, ...t.box]), `frame ${frame}`).toEqual(wanted.map((t) => t.slice(0, 6)));
      got.forEach((t, i) => t.velocity.forEach((v, j) => expect(v).toBeCloseTo(wanted[i]![6 + j]!, 5)));
    });
  });

  it('the same number of alerts as the full version, for the zone of inference/kill_check.py', () => {
    const zone = { id: 1, stream: 'demo-gate', name: 'Junction', polygon: [[0.3, 0.25], [0.7, 0.25], [0.7, 0.85], [0.3, 0.85]] as [number, number][] };
    expect(expectedAlerts('demo-gate', clips['demo-gate']!, [zone])).toHaveLength(killCheck.alerts_uninterrupted);
  });
});

describe('crash', () => {
  it('sends every frame, repeats a few and never skips one', () => {
    const sent: Detections[] = [];
    const worker = new ReplayWorker('demo-gate', clips['demo-gate']!, { send: (m) => void sent.push(m) });
    let now = 0;
    for (; now < 9_300; now += 40) worker.tick(now);
    const lost = worker.crash(now, 4)!;
    expect(lost.savedAt).toBeLessThan(lost.stoppedAt);
    expect(worker.crash(now, 4)).toBeNull(); // already down
    for (; now < 30_000; now += 40) worker.tick(now);
    expect(new Set(sent.map((m) => m.run)).size).toBe(1);
    const frames = sent.map((m) => m.frame);
    expect(frames.length).toBeGreaterThan(new Set(frames).size);
    expect([...new Set(frames)].sort((a, b) => a - b)).toEqual(Array.from({ length: Math.max(...frames) / 2 + 1 }, (_, i) => i * 2));
  });

  it.each([0.5, 3.1, 8, 13.7, 19.4, 21, 26.6, 33, 35.9])('after %s s, both clips give the same alerts as without it', async (seconds) => {
    const { server, run, incidents } = start();
    run(seconds);
    server.crash();
    expect(server.crashReport).toMatchObject({ down: true, checks: [] });
    run(41 + 2); // the rest of the round
    expect(server.crashReport!.down).toBe(false);
    expect(server.crashReport!.checks.map((c) => [c.stream, 'same' in c && c.same]).sort()).toEqual([['demo-gate', true], ['demo-road', true]]);
    const all = await incidents();
    expect(new Set(all.map((i) => i.id)).size).toBe(all.length);
  });

  it('two crashes in one round are also safe', () => {
    const { server, run } = start();
    run(8); server.crash(); run(9); server.crash(); run(45);
    expect(server.crashReport!.checks.map((c) => 'same' in c && c.same)).toEqual([true, true]);
  });

  it('skips the comparison, with the reason, when a zone changed, even if it was changed back', async () => {
    const { server, run, json } = start();
    run(8); server.crash(); run(6);
    const { body } = await json('/zones', 'POST', { stream: 'demo-gate', name: 'New', polygon: [[0, 0], [1, 0], [1, 1]] });
    run(2);
    expect(server.crashReport!.checks).toEqual([{ stream: 'demo-gate', skipped: expect.stringContaining('zone was changed') }]);
    await json(`/zones/${body.id}`, 'DELETE');
    run(45);
    expect(server.crashReport!.checks).toHaveLength(2);
    expect(server.crashReport!.checks[1]).toMatchObject({ stream: 'demo-road', same: true });
    server.crash(); run(45); // the next whole round is fair again
    expect(server.crashReport!.checks.map((c) => 'same' in c && c.same)).toEqual([true, true]);
  });

  it('a zone changed in the same round before the crash also makes the comparison unfair', async () => {
    const { server, run, json } = start();
    run(5);
    const { body } = await json('/zones', 'POST', { stream: 'demo-gate', name: 'New', polygon: [[0, 0], [1, 0], [1, 1]] });
    run(3); await json(`/zones/${body.id}`, 'DELETE'); run(1);
    server.crash(); run(6);
    expect(server.crashReport!.checks).toMatchObject([{ stream: 'demo-gate', skipped: expect.any(String) }]);
  });

  it('does not credit a later round when the interrupted one was abandoned', () => {
    const { server, run, sleep } = start();
    run(8); server.crash(); run(6); sleep(3600); run(45);
    expect(server.crashReport!.checks).toHaveLength(2);
    expect(server.crashReport!.checks.every((c) => 'skipped' in c && c.skipped.includes('asleep'))).toBe(true);
  });

  it('starts a new round after the tab was asleep', () => {
    const sent: Detections[] = [];
    const worker = new ReplayWorker('demo-gate', clips['demo-gate']!, { send: (m) => void sent.push(m) });
    worker.tick(0); worker.tick(3_600_000);
    expect(sent.length).toBeLessThan(FPS);
    expect(new Set(sent.map((m) => m.run)).size).toBe(2);
  });
});

describe('server answers', () => {
  it('raises alerts, finds them and remembers who saw them', async () => {
    const { run, json, incidents } = start();
    run(36);
    const all = await incidents();
    expect(new Set(all.map((i) => i.stream))).toEqual(new Set(['demo-gate', 'demo-road']));
    expect((await incidents({ level: 'serious' })).every((i) => i.level === 'serious')).toBe(true);
    expect((await incidents({ text: 'PERS' })).every((i) => i.class === 'person')).toBe(true);
    expect((await incidents({ before: all[1]!.id, limit: 1 }))[0]!.id).toBe(all[2]!.id);
    const id = all[0]!.id;
    expect((await json(`/incidents/${id}/acknowledge`, 'POST', {})).body.acknowledgedBy).toBe('visitor');
    expect((await json(`/incidents/${id}/acknowledge`, 'POST', {})).status).toBe(409);
    expect((await incidents({ open: true })).some((i) => i.id === id)).toBe(false);
    const rows = (await json('/incidents/hourly?hours=24')).body as { count: number }[];
    expect(rows).toHaveLength(72);
    expect(rows.reduce((sum, r) => sum + r.count, 0)).toBe(all.length);
  });

  it('uses a new zone at once, and refuses bad or repeated ones', async () => {
    const { run, json, incidents } = start();
    const zone = { stream: 'demo-gate', name: ' Whole road ', polygon: [[0, 0.2], [1, 0.2], [1, 0.45], [0, 0.45]] };
    const { status, body } = await json('/zones', 'POST', zone);
    expect([status, body.name]).toEqual([201, 'Whole road']);
    expect((await json('/zones', 'POST', zone)).status).toBe(409);
    for (const bad of [{ name: ' ' }, { stream: 'x' }, { polygon: [[0, 0], [1, 1]] }, { polygon: [[0, 0], [1, 1], [2, 0]] }]) expect((await json('/zones', 'POST', { ...zone, ...bad })).status).toBe(400);
    run(8);
    expect((await incidents({ text: 'whole' })).length).toBeGreaterThan(0);
    expect((await json(`/zones/${body.id}`, 'DELETE')).status).toBe(204);
    expect((await json(`/zones/${body.id}`, 'DELETE')).status).toBe(404);
  });

  it('keeps its data after a reload, and survives damaged or full storage', async () => {
    const storage = memory();
    const first = start(storage);
    first.run(20); first.server.persist();
    const before = await first.incidents();
    expect(before.length).toBeGreaterThan(0);
    expect(await start(storage).incidents()).toEqual(before);
    first.server.reset();
    expect(await start(storage).incidents()).toEqual([]);
    storage.setItem('sentrystream-browser-v1', '{broken');
    expect((await start(storage).json('/zones')).body).toHaveLength(2);
    vi.spyOn(storage, 'setItem').mockImplementation(() => { throw new Error('full'); });
    const full = start(storage);
    full.run(20);
    expect(() => full.server.persist()).not.toThrow();
    expect(full.server.notice).toContain('not saving');
    vi.mocked(storage.setItem).mockRestore();
    full.server.persist(); // tries again
    expect(full.server.notice).toBe('');
    expect(start().server.notice).toContain('not saving');
    vi.spyOn(storage, 'removeItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(() => full.server.reset()).not.toThrow();
  });

  it('does not save again after a reset, while the page is closing', async () => {
    const storage = memory();
    const { server, run } = start(storage);
    run(20); server.persist(); server.reset(); run(20); server.persist();
    expect(await start(storage).incidents()).toEqual([]);
  });

  it('keeps only the newest alerts', async () => {
    const storage = memory();
    const first = start(storage);
    first.run(36); first.server.persist();
    const saved = JSON.parse(storage.getItem('sentrystream-browser-v1')!), row = saved.incidents[0];
    saved.incidents = Array.from({ length: KEEP }, (_, i) => ({ ...row, id: i + 1 }));
    saved.nextIncident = KEEP + 1;
    storage.setItem('sentrystream-browser-v1', JSON.stringify(saved));
    const second = start(storage);
    second.run(36);
    const all = await second.incidents({ limit: 9999 });
    expect(all).toHaveLength(KEEP);
    expect(all[0]!.id).toBeGreaterThan(KEEP);
  });

  it('counts for questions, and says so when it cannot answer', async () => {
    const { run, incidents } = start();
    run(36);
    const rows = await incidents();
    const serious = rows.filter((r) => r.level === 'serious');
    expect(answer('How many serious alerts were there?', rows).answer).toBe(`There were ${serious.length} serious alerts.`);
    expect(answer('How many people alerts are at the gate?', rows).answer).toBe(`There were ${rows.filter((r) => r.class === 'person' && r.zone === 'Gate').length} person alerts at Gate.`);
    expect(answer('Which zone had the most serious alerts?', rows).answer).toMatch(/had the most|are level/);
    expect(answer('Which zone had the most serious alerts?', []).answer).toBe('There were no serious alerts.');
    expect(answer('Why is the sky blue?', rows)).toMatchObject({ answer: expect.stringContaining('can only count'), sources: [] });
  });

  it('writes a PDF whose object table points at the right places', async () => {
    const { run, incidents } = start();
    run(36);
    const rows = await incidents();
    const many = Array.from({ length: 80 }, (_, i) => ({ ...rows[i % rows.length]!, zone: 'Gate (nörth) \\' }));
    const text = await report(many, new Date(0), new Date(1)).text();
    expect(text.startsWith('%PDF-1.4')).toBe(true);
    expect(text).toContain('80 incidents');
    expect(text).toContain('Gate \\(n?rth\\) \\\\');
    const places = [...text.matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    places.forEach((at, i) => expect(text.slice(at).startsWith(`${i + 1} 0 obj`)).toBe(true));
    expect(text.slice(Number(/startxref\n(\d+)/.exec(text)![1])).startsWith('xref')).toBe(true);
    for (const [, length, body] of text.matchAll(/\/Length (\d+) >>\nstream\n([\s\S]*?)endstream/g)) expect(body!.length).toBe(Number(length));
    expect(Number(/\/Count (\d+)/.exec(text)![1])).toBeGreaterThan(2);
  });
});
