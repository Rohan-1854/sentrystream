import type { Producer } from 'kafkajs';
import type { Pool } from 'pg';
import { transaction } from '../common/db.js';

/** Sends waiting messages, deleting them only once Kafka has confirmed. May repeat after a crash, never loses. */
export async function relayOutbox(pool: Pool, producer: Pick<Producer, 'sendBatch'>, limit = 100): Promise<number> {
  return transaction(pool, async (db) => {
    const { rows } = await db.query<{ id: string; topic: string; key: string; body: unknown }>(
      'SELECT id, topic, key, body FROM outbox ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED',
      [limit],
    );
    if (rows.length === 0) return 0;
    const topics = new Map<string, { key: string; value: string }[]>();
    for (const row of rows) {
      const list = topics.get(row.topic) ?? [];
      list.push({ key: row.key, value: JSON.stringify(row.body) });
      topics.set(row.topic, list);
    }
    await producer.sendBatch({ acks: -1, topicMessages: [...topics].map(([topic, messages]) => ({ topic, messages })) });
    await db.query('DELETE FROM outbox WHERE id = ANY($1::bigint[])', [rows.map((r) => r.id)]);
    return rows.length;
  });
}
