import { createHash } from 'node:crypto';
import { Body, Controller, Get, Headers, HttpCode, Inject, NotFoundException, type OnApplicationShutdown, Param, Post, Res } from '@nestjs/common';
import { type Job, Queue } from 'bullmq';
import type { Response } from 'express';
import { z } from 'zod';
import { type ReportJob, redisConnection, REPORTS } from '../jobs/queue.js';
import { reportsFolder } from '../jobs/reports.js';
import type { User } from './auth.js';
import { parse } from './controllers.js';
import { CurrentUser } from './guard.js';

export class ReportsQueue implements OnApplicationShutdown {
  private queue?: Queue<ReportJob>;
  get(): Queue<ReportJob> {
    return (this.queue ??= new Queue<ReportJob>(REPORTS, { connection: redisConnection() }));
  }
  async onApplicationShutdown(): Promise<void> { await this.queue?.close(); }
}

@Controller('reports')
export class ReportsController {
  constructor(@Inject(ReportsQueue) private readonly reports: ReportsQueue) {}

  /** The key becomes the job id, so a retried request never makes a second report. */
  @Post() @HttpCode(202)
  async create(@Body() body: unknown, @CurrentUser() user: User, @Headers('idempotency-key') key?: string) {
    const { hours } = parse(z.object({ hours: z.number().int().min(1).max(168) }), body);
    const given = parse(z.string({ error: 'Idempotency-Key header is required' }).min(8).max(100), key);
    const id = createHash('sha256').update(`${user.id}:${given}`).digest('hex').slice(0, 32);
    await this.reports.get().add('incidents', { hours, requestedBy: user.id, requestedAt: new Date().toISOString() }, {
      jobId: id, attempts: 3, backoff: { type: 'exponential', delay: 1000 },
      removeOnComplete: { age: 86_400 }, removeOnFail: { age: 7 * 86_400 },
    });
    return { id };
  }

  @Get(':id')
  async status(@Param('id') id: string, @CurrentUser() user: User) {
    const state = await (await this.find(id, user)).getState();
    return { id, state: state === 'completed' ? 'ready' : state === 'failed' ? 'failed' : 'working' };
  }

  @Get(':id/file')
  async file(@Param('id') id: string, @CurrentUser() user: User, @Res() res: Response): Promise<void> {
    if (!(await (await this.find(id, user)).isCompleted())) throw new NotFoundException('This report is not ready');
    res.download(`${id}.pdf`, 'sentrystream-incidents.pdf', { root: reportsFolder() });
  }

  /** Another person's report looks the same as one that does not exist. */
  private async find(id: string, user: User): Promise<Job<ReportJob>> {
    const job = /^[0-9a-f]{32}$/.test(id) ? await this.reports.get().getJob(id) : undefined;
    if (!job || (job.data.requestedBy !== user.id && user.role !== 'admin')) throw new NotFoundException('No such report');
    return job;
  }
}
