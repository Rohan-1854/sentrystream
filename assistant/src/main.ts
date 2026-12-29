import { Pool } from 'pg';
import { loadEmbedder, loadWriter } from './models.js';
import { indexNew } from './search.js';
import { createAssistant } from './server.js';

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 5 });
const embed = await loadEmbedder();
const server = createAssistant(pool, embed, await loadWriter());
server.listen(Number(process.env.PORT ?? 3100), process.env.HOST ?? '127.0.0.1', () => console.log('ready for questions'));

let stopping = false;
const indexing = (async () => {
  while (!stopping) {
    let done = 0;
    try { done = await indexNew(pool, embed); } catch (error) { console.error(`indexing: ${(error as Error).message}`); }
    if (done === 0) await new Promise((r) => setTimeout(r, 2000));
  }
})();
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => { stopping = true; server.close(); void indexing.then(() => pool.end()).then(() => process.exit(0)); });
}
