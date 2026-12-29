import { connect } from 'amqplib';
import { Kafka } from 'kafkajs';
import { z } from 'zod';
import { createPool } from '../common/db.js';
import { type Deliver, Notifier } from './notifier.js';
import { webhook } from './webhook.js';

const Alert = z.object({ incidentId: z.number().int().positive(), level: z.string() });
const { WEBHOOK_URL, WEBHOOK_SECRET } = process.env;
if (WEBHOOK_URL && !WEBHOOK_SECRET) throw new Error('WEBHOOK_SECRET is needed with WEBHOOK_URL');

const log: Deliver = async (n) => console.log(`serious alert ${n.incidentId}: ${n.class} at ${n.zone} (${n.stream}), score ${n.score}`);
const pool = createPool();
const rabbit = await connect(process.env.RABBITMQ_URL ?? 'amqp://127.0.0.1:5673');
const notifier = await Notifier.open(rabbit, pool);
await notifier.start(WEBHOOK_URL ? webhook(WEBHOOK_URL, WEBHOOK_SECRET!) : log);

const kafka = new Kafka({ clientId: 'notify', brokers: (process.env.KAFKA_BROKERS ?? '127.0.0.1:9094').split(',') });
const consumer = kafka.consumer({ groupId: 'notify' });
await consumer.connect();
await consumer.subscribe({ topic: 'alerts', fromBeginning: false });
await consumer.run({
  // Kafka moves on only after RabbitMQ has stored the request. An error here makes Kafka send it again.
  eachMessage: async ({ message }) => {
    let alert;
    try { alert = Alert.parse(JSON.parse(message.value?.toString() ?? '')); } catch { return; }
    if (alert.level === 'serious') await notifier.request(alert.incidentId);
  },
});
console.log(`sending serious alerts to ${WEBHOOK_URL ? 'the webhook' : 'this log'}`);

let stopping = false;
async function stop(code: number): Promise<void> {
  if (stopping) return;
  stopping = true;
  await consumer.disconnect().catch(() => undefined);
  await rabbit.close().catch(() => undefined);
  await pool.end();
  process.exit(code);
}
// Docker starts it again, which is simpler and safer than rebuilding channels here.
rabbit.on('close', () => { if (!stopping) { console.error('lost RabbitMQ, restarting'); void stop(1); } });
rabbit.on('error', (error: Error) => console.error(`RabbitMQ: ${error.message}`));
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void stop(0));
