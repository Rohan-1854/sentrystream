import { randomUUID } from 'node:crypto';
import { Inject, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { type OnGatewayConnection, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { type Consumer, Kafka } from 'kafkajs';
import type { Server, Socket } from 'socket.io';
import { AuthService } from './auth.js';

const SESSION_MS = 10 * 60_000; // as long as an access token; the client reconnects with a new one

/** Passes live detections and alerts from Kafka to logged-in browsers and phones. */
@WebSocketGateway({ path: '/live' })
export class LiveGateway implements OnGatewayConnection, OnApplicationBootstrap, OnApplicationShutdown {
  @WebSocketServer() private readonly server!: Server;
  private readonly log = new Logger(LiveGateway.name);
  private consumer?: Consumer;

  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  async handleConnection(socket: Socket): Promise<void> {
    try {
      await this.auth.verify(String(socket.handshake.auth.token ?? ''));
    } catch {
      socket.disconnect(true);
      return;
    }
    const timer = setTimeout(() => socket.disconnect(true), SESSION_MS);
    socket.on('disconnect', () => clearTimeout(timer));
    // Nothing is sent to sockets outside these rooms. Phones ask for alerts only, to save data and battery.
    await socket.join(socket.handshake.auth.alertsOnly === true ? 'alerts' : ['alerts', 'detections']);
    socket.emit('ready');
  }

  publish(event: 'detections' | 'alerts', body: unknown): void {
    const room = this.server.to(event);
    // A slow viewer may miss boxes, which are out of date in a moment, but never an alert.
    (event === 'detections' ? room.volatile : room).emit(event, body);
  }

  async onApplicationBootstrap(): Promise<void> {
    if (!process.env.KAFKA_BROKERS) {
      this.log.warn('KAFKA_BROKERS is not set, so live updates are off');
      return;
    }
    const kafka = new Kafka({ clientId: 'api', brokers: process.env.KAFKA_BROKERS.split(',') });
    // Every API instance needs every message for its own viewers, so each has its own group.
    this.consumer = kafka.consumer({ groupId: `live-${randomUUID()}` });
    await this.consumer.connect();
    await this.consumer.subscribe({ topics: ['detections', 'alerts'], fromBeginning: false });
    await this.consumer.run({
      eachMessage: async ({ topic, message }) => {
        try {
          this.publish(topic as 'detections' | 'alerts', JSON.parse(message.value?.toString() ?? ''));
        } catch {
          // The events service reports unreadable messages.
        }
      },
    });
  }

  async onApplicationShutdown(): Promise<void> {
    await this.consumer?.disconnect();
  }
}
