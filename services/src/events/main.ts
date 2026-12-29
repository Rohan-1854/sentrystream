import 'reflect-metadata';
import { resolve } from 'node:path';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { createPool, migrate } from '../common/db.js';
import { EventsService, POOL } from './events.service.js';

@Module({
  providers: [
    {
      provide: POOL,
      useFactory: async () => {
        const pool = createPool();
        await migrate(pool, process.env.MIGRATIONS_DIR ?? resolve(import.meta.dirname, '../../../infra/db'));
        return pool;
      },
    },
    EventsService,
  ],
})
class EventsModule {}

async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(EventsModule);
  app.enableShutdownHooks();
}
void main();
