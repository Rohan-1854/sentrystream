import { expect, it, vi } from 'vitest';
import { Outbox, type Store } from './outbox';

function memory(): Store {
  let value: string | null = null;
  return { load: async () => value, save: async (next) => { value = next; } };
}

function gate() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  return { wait, release };
}

it('persists a retry after a failed write even if the phone is offline', async () => {
  const store = memory();
  vi.spyOn(store, 'save').mockRejectedValueOnce(new Error('storage full'));
  const offline = async () => { throw new TypeError('offline'); };
  const box = new Outbox(store, offline, () => 'saved');
  await expect(box.add(7)).rejects.toThrow('storage full');
  await box.add(7);
  await expect(box.flush()).rejects.toThrow('offline');
  const restarted = new Outbox(store, offline, () => 'unused');
  await restarted.open();
  expect(restarted.has(7)).toBe(true);
});

it('does not send a second request when a tab reopens the queue during a send', async () => {
  const started = gate(), resume = gate();
  const send = vi.fn(async () => { started.release(); await resume.wait; });
  const box = new Outbox(memory(), send, () => 'once');
  await box.open();
  await box.add(8);
  const sending = box.flush();
  await started.wait;
  await box.open();
  resume.release();
  await sending;
  expect(send).toHaveBeenCalledTimes(1);
  expect(box.size).toBe(0);
});

it('does not send an uncommitted item when a refresh overlaps a failed save', async () => {
  const store = memory(), started = gate(), resume = gate();
  vi.spyOn(store, 'save').mockImplementationOnce(async () => {
    started.release();
    await resume.wait;
    throw new Error('disk full');
  });
  const send = vi.fn(async () => {});
  const box = new Outbox(store, send, () => 'pending');
  const adding = expect(box.add(9)).rejects.toThrow('disk full');
  await started.wait;
  const flush = box.flush();
  await Promise.resolve();
  resume.release();
  await Promise.all([adding, flush]);
  expect(send).not.toHaveBeenCalled();
  expect(box.size).toBe(0);
});

it('preserves yesterday’s queue when an acknowledgement arrives during startup', async () => {
  const started = gate(), resume = gate();
  const store = memory();
  await store.save(JSON.stringify([{ incidentId: 1, key: 'yesterday' }]));
  const originalLoad = store.load;
  store.load = async () => {
    const snapshot = await originalLoad();
    started.release();
    await resume.wait;
    return snapshot;
  };
  const box = new Outbox(store, async () => {}, () => 'today');
  const opening = box.open();
  await started.wait;
  const adding = box.add(2);
  resume.release();
  await Promise.all([opening, adding]);
  expect(box.size).toBe(2);
  expect(JSON.parse((await store.load())!)).toEqual([
    { incidentId: 1, key: 'yesterday' }, { incidentId: 2, key: 'today' },
  ]);
});

it('does not restore an old queue after logout and a late send', async () => {
  const store = memory(), started = gate(), resume = gate();
  const calls: number[] = [];
  const box = new Outbox(store, async ({ incidentId }) => {
    calls.push(incidentId);
    started.release();
    await resume.wait;
  }, () => 'old');
  await box.add(3);
  await box.add(4);
  const flush = box.flush();
  await started.wait;
  await box.clear();
  const next = new Outbox(store, async () => {}, () => 'new');
  await next.add(5);
  resume.release();
  await flush;
  expect(calls).toEqual([3]);
  expect(JSON.parse((await store.load())!)).toEqual([{ incidentId: 5, key: 'new' }]);
});

it('retries initialization after an unreadable store instead of overwriting it', async () => {
  const store = memory();
  await store.save(JSON.stringify([{ incidentId: 6, key: 'saved' }]));
  vi.spyOn(store, 'load').mockRejectedValueOnce(new Error('read failed'));
  const box = new Outbox(store, async () => {}, () => 'new');
  await expect(box.open()).rejects.toThrow('read failed');
  await box.add(7);
  expect(box.size).toBe(2);
});
