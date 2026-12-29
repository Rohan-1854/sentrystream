/** Needs PostgreSQL. Each run uses its own schema and removes it afterwards. */
import { resolve } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { migrate } from '../src/common/db.js';
import type { DetectionMessage } from '../src/common/messages.js';
import { relayOutbox } from '../src/events/outbox.js';
import { processBatch } from '../src/events/processor.js';

const url = process.env.DATABASE_URL;
const schema = `test_${process.pid}_${Date.now()}`;

const message = (frame: number, run = 'r1', x = 0.5): DetectionMessage => ({
  stream: 's', run, frame, videoTime: frame / 2, sentAt: 0,
  tracks: [{ id: 1, class: 'person', confidence: 0.9, box: [x - 0.01, 0.4, x + 0.01, 0.5], lat: 1, lon: 2 }],
});
const messages = Array.from({ length: 30 }, (_, i) => message(i));

describe.skipIf(!url)('processor', () => {
  let admin: Pool;
  let pool: Pool;
  beforeAll(async () => {
    admin = new Pool({ connectionString: url });
    await admin.query(`CREATE SCHEMA ${schema}`);
    pool = new Pool({ connectionString: url, options: `-c search_path=${schema}` });
    await migrate(pool, resolve(import.meta.dirname, '../../infra/db'));
    await migrate(pool, resolve(import.meta.dirname, '../../infra/db')); // running twice is harmless
  });
  afterAll(async () => {
    await pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  });
  beforeEach(async () => {
    await pool.query('TRUNCATE zones, incidents, outbox, stream_progress RESTART IDENTITY CASCADE');
    await pool.query(`INSERT INTO zones (stream, name, polygon) VALUES ('s', 'gate', '[[0.4,0.4],[0.6,0.4],[0.6,0.6],[0.4,0.6]]')`);
  });
  const incidents = async () => (await pool.query('SELECT key, score, level, signals FROM incidents ORDER BY id')).rows;
  const waiting = async () => (await pool.query('SELECT count(*)::int AS n FROM outbox')).rows[0].n;

  it('ignores repeated frames', async () => {
    expect(await processBatch(pool, 's', messages.slice(0, 20))).toBe(20);
    expect(await processBatch(pool, 's', messages.slice(10))).toBe(10);
    expect(await incidents()).toMatchObject([{ score: 90, level: 'serious', signals: ['entered', 'loitering'] }]);
    expect(await waiting()).toBe(2);
  });

  it('does not repeat alerts when older runs are replayed from the start', async () => {
    const second = [message(0, 'r2'), message(1, 'r2')];
    await processBatch(pool, 's', [...messages, ...second]);
    const before = [await incidents(), await waiting()];
    await processBatch(pool, 's', [...messages, ...second]);
    expect([await incidents(), await waiting()]).toEqual(before);
  });

  it('saves nothing when a batch fails half way', async () => {
    const bad = { ...message(5), tracks: [{ ...message(5).tracks[0]!, id: 2, lat: null as unknown as number }] };
    await expect(processBatch(pool, 's', [...messages.slice(0, 5), bad])).rejects.toThrow();
    expect(await incidents()).toEqual([]);
    expect((await pool.query('SELECT * FROM stream_progress')).rows).toEqual([]);
    await processBatch(pool, 's', messages);
    expect(await incidents()).toHaveLength(1);
  });

  it('gives the same incidents when two consumers race on the same messages', async () => {
    await Promise.all([processBatch(pool, 's', messages), processBatch(pool, 's', messages)]);
    expect(await incidents()).toHaveLength(1);
    expect(await waiting()).toBe(2);
  });

  it('keeps alerts in the outbox until Kafka confirms them', async () => {
    await processBatch(pool, 's', messages);
    await expect(relayOutbox(pool, { sendBatch: () => Promise.reject(new Error('kafka down')) })).rejects.toThrow('kafka down');
    expect(await waiting()).toBe(2);
    expect(await relayOutbox(pool, { sendBatch: async () => [] })).toBe(2);
    expect(await waiting()).toBe(0);
  });
});
