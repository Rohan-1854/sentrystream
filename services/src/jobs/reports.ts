import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Worker as Thread } from 'node:worker_threads';
import { Worker } from 'bullmq';
import type { Pool } from 'pg';
import { type ReportJob, redisConnection, REPORTS } from './queue.js';
import type { ReportData, ReportRow } from './render.js';

const LIMIT = 5000;
export const reportsFolder = () => resolve(process.env.REPORTS_DIR ?? '../data/reports');

function renderInThread(data: ReportData, script: URL): Promise<void> {
  return new Promise((done, fail) => {
    const thread = new Thread(script, { workerData: data });
    thread.once('error', fail);
    thread.once('exit', (code) => (code === 0 ? done() : fail(new Error(`report thread stopped with code ${code}`))));
  });
}

export async function buildReport(pool: Pool, id: string, job: ReportJob, script: URL): Promise<number> {
  const to = new Date(job.requestedAt);
  const from = new Date(to.getTime() - job.hours * 3_600_000);
  const { rows } = await pool.query<Omit<ReportRow, 'createdAt'> & { createdAt: Date }>(
    `SELECT i.id::int, i.created_at AS "createdAt", i.stream, z.name AS zone, i.class, i.level, i.score, i.signals, u.username AS "acknowledgedBy"
     FROM incidents i JOIN zones z ON z.id = i.zone_id LEFT JOIN users u ON u.id = i.acknowledged_by
     WHERE i.created_at >= $1 AND i.created_at <= $2 ORDER BY i.created_at DESC, i.id DESC LIMIT ${LIMIT}`,
    [from, to],
  );
  await mkdir(reportsFolder(), { recursive: true });
  await renderInThread({
    path: join(reportsFolder(), `${id}.pdf`),
    title: `SentryStream incidents, last ${job.hours} hours${rows.length === LIMIT ? ` (newest ${LIMIT} only)` : ''}`,
    from: from.toISOString(), to: to.toISOString(),
    rows: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
  }, script);
  return rows.length;
}

export function startReportWorker(pool: Pool, script = new URL('./render.js', import.meta.url)): Worker<ReportJob, number> {
  return new Worker<ReportJob, number>(REPORTS, (job) => buildReport(pool, job.id!, job.data, script), {
    connection: redisConnection(), concurrency: 2,
  });
}
