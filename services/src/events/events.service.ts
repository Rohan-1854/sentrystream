import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { type Consumer, type EachBatchPayload, Kafka, type Producer } from 'kafkajs';
import type { Pool } from 'pg';
import { DetectionMessage } from '../common/messages.js';
import { relayOutbox } from './outbox.js';
import { processBatch } from './processor.js';

export const POOL = Symbol('POOL');
const CHUNK = 50;

@Injectable()
export class EventsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger(EventsService.name);
  private readonly consumer: Consumer;
  private readonly producer: Producer;
  private stopping = false;
  private relay: Promise<void> = Promise.resolve();

  constructor(@Inject(POOL) private readonly pool: Pool) {
    const kafka = new Kafka({ clientId: 'events', brokers: (process.env.KAFKA_BROKERS ?? 'localhost:9094').split(',') });
    this.consumer = kafka.consumer({ groupId: 'events', sessionTimeout: Number(process.env.KAFKA_SESSION_TIMEOUT_MS ?? 15_000) });
    this.producer = kafka.producer({ idempotent: true, maxInFlightRequests: 1 });
  }

  async onApplicationBootstrap(): Promise<void> {
    await this.producer.connect();
    await this.consumer.connect();
    await this.consumer.subscribe({ topic: 'detections', fromBeginning: true });
    await this.consumer.run({
      eachBatchAutoResolve: false,
      partitionsConsumedConcurrently: 4,
      eachBatch: (payload) => this.onBatch(payload),
    });
    this.relay = this.relayLoop();
    this.log.log('consuming detections');
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopping = true;
    await this.consumer.disconnect();
    await this.relay;
    await this.producer.disconnect();
    await this.pool.end();
  }

  /** A database error is thrown, so Kafka delivers the chunk again. Offsets move only after the commit. */
  private async onBatch({ batch, resolveOffset, heartbeat, commitOffsetsIfNecessary, isRunning, isStale }: EachBatchPayload) {
    for (let start = 0; start < batch.messages.length; start += CHUNK) {
      if (!isRunning() || isStale()) return;
      const chunk = batch.messages.slice(start, start + CHUNK);
      const streams = new Map<string, DetectionMessage[]>();
      for (const raw of chunk) {
        const message = parse(raw.value);
        if (!message) {
          await this.producer.send({
            topic: 'detections.dlq',
            messages: [{ key: raw.key, value: raw.value, headers: { partition: String(batch.partition), offset: raw.offset } }],
          });
          this.log.warn(`unreadable message at ${batch.partition}/${raw.offset} moved to detections.dlq`);
          continue;
        }
        const list = streams.get(message.stream) ?? [];
        list.push(message);
        streams.set(message.stream, list);
      }
      for (const [stream, messages] of streams) await processBatch(this.pool, stream, messages);
      resolveOffset(chunk.at(-1)!.offset);
      await commitOffsetsIfNecessary();
      await heartbeat();
    }
  }

  private async relayLoop(): Promise<void> {
    while (!this.stopping) {
      let sent = 0;
      try {
        sent = await relayOutbox(this.pool, this.producer);
      } catch (error) {
        this.log.error(`outbox: ${(error as Error).message}`);
      }
      if (sent === 0) await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
}

function parse(value: Buffer | null): DetectionMessage | null {
  try {
    return DetectionMessage.parse(JSON.parse(value?.toString() ?? ''));
  } catch {
    return null;
  }
}
