/** Needs PostgreSQL and RabbitMQ. */
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type ChannelModel, connect } from 'amqplib';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Notifier } from '../src/notify/notifier.js';
import { webhook } from '../src/notify/webhook.js';
import { testDatabase } from './db.js';

const ready = process.env.DATABASE_URL && process.env.RABBITMQ_URL;

describe.skipIf(!ready)('notifications', () => {
  let pool: Pool; let drop: () => Promise<void>; let rabbit: ChannelModel;
  const prefixes: string[] = [];
  const options = () => { const prefix = `test-${process.pid}-${Date.now()}-${prefixes.length}`; prefixes.push(prefix); return { prefix, retryMs: 50, attempts: 3 }; };
  let n = 0;
  const incident = async () => Number((await pool.query(
    `INSERT INTO incidents (key, stream, zone_id, track_id, class, score, level, signals, first_video_s, last_video_s, lat, lon)
     VALUES ($1, 'cam', (SELECT id FROM zones LIMIT 1), 1, 'person', 90, 'serious', '["entered"]', 1, 2, 0, 0) RETURNING id`, [`n${++n}`])).rows[0].id);
  const row = async (id: number) => (await pool.query('SELECT status, attempts, error FROM notifications WHERE incident_id = $1', [id])).rows[0];
  const until = (id: number, status: string) => vi.waitFor(async () => expect((await row(id)).status).toBe(status), { timeout: 8000, interval: 30 });

  beforeAll(async () => {
    ({ pool, drop } = await testDatabase(process.env.DATABASE_URL!));
    await pool.query(`INSERT INTO zones (stream, name, polygon) VALUES ('cam', 'gate', '[[0,0],[1,0],[1,1]]')`);
    rabbit = await connect(process.env.RABBITMQ_URL!);
  });
  afterAll(async () => {
    const channel = await rabbit.createChannel();
    for (const p of prefixes) for (const q of ['send', 'retry', 'failed']) await channel.deleteQueue(`${p}.${q}`);
    await rabbit.close();
    await drop();
  });

  it('sends each incident once, however often it is asked', async () => {
    const notifier = await Notifier.open(rabbit, pool, options());
    const id = await incident();
    const sent: number[] = [];
    await notifier.request(id); await notifier.request(id);
    await notifier.start(async (x) => { sent.push(x.incidentId); });
    await until(id, 'sent');
    await notifier.request(id);
    const other = await incident();
    await notifier.request(other); // passes through the same queue, so any repeat of the first has been handled
    await until(other, 'sent');
    expect(sent).toEqual([id, other]);
  });

  it('sends once when a repeat arrives while the first is still being sent', async () => {
    const notifier = await Notifier.open(rabbit, pool, options());
    const id = await incident();
    const sent: number[] = [];
    await notifier.request(id); await notifier.request(id); // two messages are waiting before the worker starts
    await notifier.start(async (x) => { sent.push(x.incidentId); await new Promise((r) => setTimeout(r, 300)); });
    await until(id, 'sent');
    const other = await incident();
    await notifier.request(other);
    await until(other, 'sent');
    expect(sent).toEqual([id, other]);
    expect((await row(id)).attempts).toBe(1);
  });

  it('tries again after a failure', async () => {
    const notifier = await Notifier.open(rabbit, pool, options());
    const id = await incident();
    let calls = 0;
    await notifier.start(async () => { if (++calls < 3) throw new Error('offline'); });
    await notifier.request(id);
    await until(id, 'sent');
    expect(await row(id)).toEqual({ status: 'sent', attempts: 3, error: null });
  });

  it('keeps a retry that returns while the failure is still being saved', async () => {
    const slow = { query: async (text: string, values?: unknown[]) => {
      if (text.includes('SET error')) await new Promise((r) => setTimeout(r, 500)); // ten times the retry wait
      return pool.query(text, values);
    } } as unknown as Pool;
    const notifier = await Notifier.open(rabbit, slow, options());
    const id = await incident();
    let calls = 0;
    await notifier.start(async () => { if (++calls === 1) throw new Error('offline'); });
    await notifier.request(id);
    await until(id, 'sent');
    expect(await row(id)).toEqual({ status: 'sent', attempts: 2, error: null });
  });

  it('keeps a message that fails every time', async () => {
    const used = options();
    const notifier = await Notifier.open(rabbit, pool, used);
    const id = await incident();
    await notifier.start(async () => { throw new Error('refused'); });
    await notifier.request(id);
    await until(id, 'failed');
    expect(await row(id)).toEqual({ status: 'failed', attempts: 3, error: 'refused' });
    const channel = await rabbit.createChannel();
    expect((await channel.checkQueue(`${used.prefix}.failed`)).messageCount).toBe(1);
    await channel.close();
  });

  it('delivers after the worker dies while sending', async () => {
    const used = options();
    const id = await incident();
    const doomed = await connect(process.env.RABBITMQ_URL!);
    const first = await Notifier.open(doomed, pool, used);
    let started!: () => void;
    const sending = new Promise<void>((r) => { started = r; });
    await first.start(() => { started(); return new Promise(() => undefined); });
    await first.request(id);
    await sending;
    await doomed.close();
    const second = await Notifier.open(rabbit, pool, used);
    await second.start(async () => undefined);
    await until(id, 'sent');
    expect((await row(id)).attempts).toBe(2);
  });

  it('signs what it sends and treats an error answer as a failure', async () => {
    let status = 200;
    const seen: { signature: unknown; expected: string; key: unknown }[] = [];
    const server = createServer((req, res) => {
      let body = '';
      req.on('data', (d) => { body += d; }).on('end', () => {
        seen.push({ signature: req.headers['x-signature'], key: req.headers['idempotency-key'], expected: `sha256=${createHmac('sha256', 's3').update(`${req.headers['x-timestamp']}.${body}`).digest('hex')}` });
        res.statusCode = status; res.end();
      });
    }).listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const send = webhook(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, 's3');
    const notice = { incidentId: 5, stream: 'cam', zone: 'gate', class: 'person', score: 90, signals: ['entered'], createdAt: new Date() };
    await send(notice);
    expect(seen[0]!.signature).toBe(seen[0]!.expected);
    expect(seen[0]!.key).toBe('incident-5');
    status = 500;
    await expect(send(notice)).rejects.toThrow('500');
    server.close();
  });
});
