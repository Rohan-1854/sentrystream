import type { Channel, ChannelModel, ConfirmChannel, ConsumeMessage } from 'amqplib';
import type { Pool } from 'pg';

export interface Notice {
  incidentId: number; stream: string; zone: string; class: string; score: number; signals: string[]; createdAt: Date;
}
export type Deliver = (notice: Notice) => Promise<void>;
export interface Options { prefix?: string; retryMs?: number; attempts?: number }

/**
 * Sends serious alerts to an outside address through RabbitMQ.
 *
 *   send -> worker -> delivered
 *            | failed: wait in `retry`, whose messages expire back into `send`
 *            | failed too often: kept in `failed` for a person to look at
 *
 * A crash can repeat an external delivery before its result has been saved.
 */
export class Notifier {
  private readonly names: { send: string; retry: string; failed: string };
  private readonly retryMs: number;
  private readonly attempts: number;
  private readonly sending = new Map<number, Promise<void>>();

  private constructor(
    private readonly pool: Pool,
    private readonly out: ConfirmChannel,
    private readonly work: Channel,
    { prefix = 'notifications', retryMs = 5000, attempts = 5 }: Options,
  ) {
    this.names = { send: `${prefix}.send`, retry: `${prefix}.retry`, failed: `${prefix}.failed` };
    this.retryMs = retryMs;
    this.attempts = attempts;
  }

  static async open(connection: ChannelModel, pool: Pool, options: Options = {}): Promise<Notifier> {
    const notifier = new Notifier(pool, await connection.createConfirmChannel(), await connection.createChannel(), options);
    const { send, retry, failed } = notifier.names;
    await notifier.out.assertQueue(send, { durable: true });
    await notifier.out.assertQueue(failed, { durable: true });
    // One waiting time for all, because RabbitMQ only expires messages from the front of a queue.
    await notifier.out.assertQueue(retry, { durable: true, messageTtl: notifier.retryMs, deadLetterExchange: '', deadLetterRoutingKey: send });
    return notifier;
  }

  /** Returns once RabbitMQ has stored the message, so the caller may then forget it. */
  async request(incidentId: number): Promise<void> {
    const { rowCount } = await this.pool.query('INSERT INTO notifications (incident_id) VALUES ($1) ON CONFLICT DO NOTHING', [incidentId]);
    // Still waiting means an earlier call may have stopped before publishing. The worker ignores repeats.
    if (!rowCount) {
      const { rows } = await this.pool.query<{ status: string; attempts: number }>('SELECT status, attempts FROM notifications WHERE incident_id = $1', [incidentId]);
      if (rows[0]?.status !== 'waiting' || rows[0].attempts > 0) return;
    }
    await this.publish(this.names.send, incidentId);
  }

  async start(deliver: Deliver): Promise<void> {
    await this.work.prefetch(5);
    await this.work.consume(this.names.send, (message) => {
      if (!message) return;
      this.handle(message, deliver).then(
        () => this.work.ack(message),
        // The database or RabbitMQ is down. Give the message back after a pause.
        () => setTimeout(() => { try { this.work.nack(message); } catch { /* the closed connection already returned it */ } }, 1000),
      );
    });
  }

  private async handle(message: ConsumeMessage, deliver: Deliver): Promise<void> {
    const id = Number(message.content.toString());
    if (!Number.isSafeInteger(id)) return this.publish(this.names.failed, message.content.toString());
    const active = this.sending.get(id);
    // A fresh duplicate is covered by the unacknowledged original. A dead-lettered
    // retry can return before its predecessor finishes writing the failure.
    const deaths: unknown = message.properties.headers?.['x-death'];
    const retry = Array.isArray(deaths) && deaths.some((entry) =>
      entry?.queue === this.names.retry && entry.reason === 'expired');
    if (active && !retry) return;

    // Serialize only this incident within this worker. If the earlier operation
    // fails, both messages follow the normal negative acknowledgement path.
    const pending = (active ?? Promise.resolve()).then(() => this.send(id, deliver));
    this.sending.set(id, pending);
    try {
      await pending;
    } finally {
      if (this.sending.get(id) === pending) this.sending.delete(id);
    }
  }

  private async send(id: number, deliver: Deliver): Promise<void> {
    // Counted before sending. The lock lasts only for this statement, so a slow address never blocks the database.
    const claimed = await this.pool.query<{ attempts: number }>(
      "UPDATE notifications SET attempts = attempts + 1 WHERE incident_id = $1 AND status = 'waiting' RETURNING attempts", [id]);
    const attempt = claimed.rows[0]?.attempts;
    if (attempt === undefined) return; // already sent
    const { rows } = await this.pool.query<Notice>(
      `SELECT i.id::int AS "incidentId", i.stream, z.name AS zone, i.class, i.score, i.signals, i.created_at AS "createdAt"
       FROM incidents i JOIN zones z ON z.id = i.zone_id WHERE i.id = $1`, [id]);
    try {
      await deliver(rows[0]!);
    } catch (error) {
      const last = attempt >= this.attempts;
      await this.publish(last ? this.names.failed : this.names.retry, id);
      await this.pool.query('UPDATE notifications SET error = $2, status = $3 WHERE incident_id = $1', [
        id, (error as Error).message.slice(0, 500), last ? 'failed' : 'waiting',
      ]);
      return;
    }
    await this.pool.query("UPDATE notifications SET status = 'sent', sent_at = now(), error = NULL WHERE incident_id = $1", [id]);
  }

  private publish(queue: string, body: number | string): Promise<void> {
    return new Promise((done, fail) => {
      this.out.sendToQueue(queue, Buffer.from(String(body)), { persistent: true }, (error) => (error ? fail(error as Error) : done()));
    });
  }
}
