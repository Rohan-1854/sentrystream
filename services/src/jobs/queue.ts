import type { ConnectionOptions } from 'bullmq';

export const REPORTS = process.env.REPORTS_QUEUE ?? 'reports';
export interface ReportJob { hours: number; requestedBy: number; requestedAt: string }

export function redisConnection(url = process.env.REDIS_URL): ConnectionOptions {
  if (!url) throw new Error('REDIS_URL is not set');
  const { hostname, port, password } = new URL(url);
  return { host: hostname, port: Number(port || 6379), ...(password && { password }), maxRetriesPerRequest: null };
}
