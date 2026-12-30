/** Needs PostgreSQL, Redis and a build (the PDF thread runs the compiled file). */
import 'reflect-metadata';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { testDatabase } from './db.js';

const ready = process.env.DATABASE_URL && process.env.REDIS_URL;

describe.skipIf(!ready)('reports', () => {
  let app: INestApplication;
  let base: string;
  let folder: string;
  let database: Pool;
  const closers: (() => Promise<unknown>)[] = [];
  const tokens: Record<string, string> = {};
  const call = (method: string, path: string, who: string, key?: string, body?: unknown) =>
    fetch(base + path, {
      method, headers: { authorization: `Bearer ${tokens[who]}`, 'content-type': 'application/json', ...(key && { 'idempotency-key': key }) },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), 'reports-'));
    process.env.REPORTS_DIR = folder;
    process.env.REPORTS_QUEUE = `test-${process.pid}-${Date.now()}`;
    process.env.JWT_SECRET = 'test-secret-that-is-long-enough-for-hs256';
    delete process.env.KAFKA_BROKERS;
    const { createApi } = await import('../src/api/app.js');
    const { AuthService } = await import('../src/api/auth.js');
    const { ReportsQueue } = await import('../src/api/reports.controller.js');
    const { startReportWorker } = await import('../src/jobs/reports.js');
    const { pool, drop } = await testDatabase(process.env.DATABASE_URL!);
    closers.push(drop);
    database = pool;
    app = await createApi(pool, true);
    closers.unshift(() => app.close());
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
    const auth = app.get(AuthService);
    for (const name of ['omar', 'mia']) {
      await auth.createUser(name, 'pass', 'operator');
      tokens[name] = (await auth.login(name, 'pass')).accessToken;
    }
    await pool.query(`INSERT INTO zones (stream, name, polygon) VALUES ('s', 'गेट gate', '[[0,0],[1,0],[1,1]]')`);
    await pool.query(`INSERT INTO incidents (key, stream, zone_id, track_id, class, score, level, signals, first_video_s, last_video_s, lat, lon)
      SELECT 'k' || n, 's', 1, n, 'car', 60, 'serious', '["entered"]', 0, 1, 1, 2 FROM generate_series(1, 200) n`);
    const worker = startReportWorker(pool, pathToFileURL(join(import.meta.dirname, '../dist/jobs/render.js')));
    closers.unshift(() => worker.close(), () => app.get(ReportsQueue).get().obliterate({ force: true }));
  });
  afterAll(async () => {
    for (const close of closers) await close();
    await rm(folder, { recursive: true, force: true });
  });

  it('makes one PDF for repeated requests and shows it only to its owner', async () => {
    const replies = await Promise.all([1, 2, 3].map(() => call('POST', '/reports', 'omar', 'report-key', { hours: 24 })));
    expect(replies.map((r) => r.status)).toEqual([202, 202, 202]);
    const ids = new Set(await Promise.all(replies.map(async (r) => ((await r.json()) as { id: string }).id)));
    expect(ids.size).toBe(1);
    const [id] = ids;
    await expect.poll(async () => (await (await call('GET', `/reports/${id}`, 'omar')).json()).state, { timeout: 10_000 }).toBe('ready');
    const file = await call('GET', `/reports/${id}/file`, 'omar');
    const bytes = Buffer.from(await file.arrayBuffer());
    expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
    expect(bytes.toString('latin1').match(/\/Type \/Page\b/g)!.length).toBeGreaterThan(3);
    expect((await call('GET', `/reports/${id}`, 'mia')).status).toBe(404);
    expect((await call('GET', `/reports/${id}/file`, 'mia')).status).toBe(404);
  });

  it('counts every incident of the period, also those too many to list', async () => {
    const { loadReport } = await import('../src/jobs/reports.js');
    await database.query(`INSERT INTO incidents (key, stream, zone_id, track_id, class, score, level, signals, first_video_s, last_video_s, lat, lon)
      SELECT 'more' || n, 's', 1, n, 'car', 30, CASE WHEN n <= 100 THEN 'minor' ELSE 'check' END, '["inside"]', 0, 1, 1, 2 FROM generate_series(1, 4900) n`);
    await database.query(`UPDATE incidents SET acknowledged_by = (SELECT id FROM users LIMIT 1), acknowledged_at = now() WHERE key IN ('k1', 'k2')`);
    const report = await loadReport(database, 'x', { hours: 24, requestedBy: 1, requestedAt: new Date(Date.now() + 1000).toISOString() });
    expect(report.rows).toHaveLength(5000);
    expect(report.totals).toEqual({ total: 5100, serious: 200, check: 4800, minor: 100, open: 5098 });
    const none = await loadReport(database, 'x', { hours: 1, requestedBy: 1, requestedAt: '2020-01-01T00:00:00Z' });
    expect(none.totals.total).toBe(0);
  });

  it('rejects bad requests', async () => {
    expect((await call('POST', '/reports', 'omar', 'report-key', { hours: 1000 })).status).toBe(400);
    expect((await call('POST', '/reports', 'omar', undefined, { hours: 1 })).status).toBe(400);
    expect((await call('GET', '/reports/..%2f..%2f.env/file', 'omar')).status).toBe(404);
  });
});
