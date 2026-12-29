import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { Pool } from 'pg';
import { z } from 'zod';
import { ask, type Generate } from './answer.js';
import type { Embed } from './search.js';

const Question = z.object({
  question: z.string().trim().min(3).max(300),
  hours: z.number().int().min(1).max(720).default(24),
  stream: z.string().max(64).optional(),
});
const WAITING = 3;

async function read(req: IncomingMessage): Promise<unknown> {
  let body = '';
  for await (const part of req) {
    body += part;
    if (body.length > 10_000) throw new Error('too long');
  }
  return JSON.parse(body);
}

/** Only the API can reach this service, and the API checks who is asking. */
export function createAssistant(pool: Pool, embed: Embed, generate: Generate): Server {
  let last: Promise<unknown> = Promise.resolve();
  let waiting = 0;
  return createServer((req, res) => {
    const reply = (status: number, body: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body)); };
    void (async () => {
      if (req.method === 'GET' && req.url === '/health') return reply(200, { status: 'ok' });
      if (req.method !== 'POST' || req.url !== '/ask') return reply(404, { message: 'Not found' });
      const parsed = Question.safeParse(await read(req).catch(() => null));
      if (!parsed.success) return reply(400, { message: 'Ask a question of 3 to 300 characters' });
      if (waiting >= WAITING) return reply(503, { message: 'Too many questions at once. Try again in a moment.' });
      const { question, ...filter } = parsed.data;
      waiting++;
      // One at a time: two answers at once would each take twice as long.
      const mine = last.then(() => ask(pool, embed, generate, question, filter));
      last = mine.catch(() => undefined);
      try { reply(200, await mine); } finally { waiting--; }
    })().catch((error: Error) => { console.error(`question failed: ${error.message}`); reply(500, { message: 'The question could not be answered' }); });
  });
}
