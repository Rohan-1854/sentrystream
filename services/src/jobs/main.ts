import { createPool } from '../common/db.js';
import { startReportWorker } from './reports.js';

const pool = createPool();
const worker = startReportWorker(pool);
worker.on('failed', (job, error) => console.error(`report ${job?.id} failed (attempt ${job?.attemptsMade}): ${error.message}`));
worker.on('error', (error) => console.error(`queue: ${error.message}`));
console.log('waiting for report jobs');

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => { void worker.close().then(() => pool.end()); });
}
