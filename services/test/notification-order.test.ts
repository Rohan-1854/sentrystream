import type { ChannelModel, ConsumeMessage } from 'amqplib';
import type { Pool } from 'pg';
import { expect, it } from 'vitest';
import { Notifier } from '../src/notify/notifier.js';

function gate() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  return { wait, release };
}

it('retains a returned retry while the previous failure is still being saved', async () => {
  const saving = gate();
  const resume = gate();
  const done = gate();
  let consume!: (message: ConsumeMessage) => void;
  let attempts = 0;
  let status = 'waiting';
  const delivered: number[] = [];
  const acknowledged: ConsumeMessage[] = [];
  const pool = {
    async query(sql: string) {
      if (sql.includes('SET attempts')) return { rows: status === 'waiting' ? [{ attempts: ++attempts }] : [] };
      if (sql.includes('FROM incidents')) return { rows: [{ incidentId: 42 }] };
      if (sql.includes('SET error')) {
        saving.release();
        await resume.wait;
        status = 'waiting';
      } else if (sql.includes("SET status = 'sent'")) status = 'sent';
      else throw new Error('unexpected query');
      return { rows: [] };
    },
  };
  const published: string[] = [];
  const connection = {
    createConfirmChannel: () => ({
      assertQueue() {},
      sendToQueue(queue: string, body: Buffer, _options: unknown, confirm: () => void) {
        published.push(queue + ':' + body.toString());
        confirm();
      },
    }),
    createChannel: () => ({
      prefetch() {},
      consume(_queue: string, callback: typeof consume) { consume = callback; },
      ack(message: ConsumeMessage) {
        acknowledged.push(message);
        if (acknowledged.length === 3) done.release();
      },
    }),
  };
  const worker = await Notifier.open(connection as unknown as ChannelModel, pool as unknown as Pool);
  await worker.start(async ({ incidentId }) => {
    delivered.push(incidentId);
    if (delivered.length === 1) throw new Error('temporary failure');
  });
  const message = (headers = {}) => ({ content: Buffer.from('42'), properties: { headers } }) as ConsumeMessage;
  consume(message());
  consume(message()); // Duplicate initial request, not a scheduled retry.
  await saving.wait;
  expect(published).toEqual(['notifications.retry:42']);
  const retry = message({ 'x-death': [{ queue: 'notifications.retry', reason: 'expired' }] });
  consume(retry);
  await new Promise<void>((resolve) => setImmediate(resolve));
  const premature = acknowledged.includes(retry);
  resume.release();
  await done.wait;
  expect({ premature, status, attempts, delivered }).toEqual({
    premature: false, status: 'sent', attempts: 2, delivered: [42, 42],
  });
});
