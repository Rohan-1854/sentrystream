import { createHmac } from 'node:crypto';
import type { Deliver } from './notifier.js';

/** The signature lets the receiver check who sent this. The key lets it ignore a repeat after a crash. */
export function webhook(url: string, secret: string, timeoutMs = 5000): Deliver {
  return async (notice) => {
    const body = JSON.stringify(notice);
    const time = Math.floor(Date.now() / 1000).toString();
    const response = await fetch(url, {
      method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'content-type': 'application/json',
        'idempotency-key': `incident-${notice.incidentId}`,
        'x-timestamp': time,
        'x-signature': `sha256=${createHmac('sha256', secret).update(`${time}.${body}`).digest('hex')}`,
      },
    });
    await response.body?.cancel();
    if (!response.ok) throw new Error(`the address answered ${response.status}`);
  };
}
