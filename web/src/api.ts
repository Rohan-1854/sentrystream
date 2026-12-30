import { link } from './link';

export interface User { id: number; username: string; role: 'admin' | 'operator' }
export type Level = 'minor' | 'check' | 'serious';
export interface Incident {
  id: number; stream: string; zone: string; trackId: number; class: string; score: number; level: Level;
  signals: string[]; lastVideoS: number; lat: number; lon: number; createdAt: string;
  acknowledgedAt: string | null; acknowledgedBy: string | null;
}
export type Point = [number, number];
export interface Zone { id: number; stream: string; name: string; polygon: Point[] }
export interface Track { id: number; class: string; confidence: number; box: [number, number, number, number]; lat: number; lon: number }
export interface Detections {
  stream: string; run: string; frame: number; videoTime: number; sentAt: number;
  telemetry: { lat: number; lon: number; altitude: number; heading: number; simulated: boolean }; tracks: Track[];
}
export interface AlertEvent { incidentId: number; stream: string; trackId: number; level: Level; score: number }
export interface Answer { answer: string; sources: { id: number; text: string }[]; facts: { total: number; open: number; byZone: { zone: string; stream: string; count: number; serious: number }[] } }
export interface Search { stream?: string; level?: Level; open?: boolean; text?: string; before?: number; limit?: number }

export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

/** A new random key. Browsers only offer randomUUID on localhost and HTTPS. */
export const newKey = (): string => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');

async function failure(response: Response): Promise<ApiError> {
  const body = (await response.json().catch(() => null)) as { message?: string | string[] } | null;
  const message = Array.isArray(body?.message) ? body.message.join(', ') : body?.message;
  return new ApiError(response.status, message ?? `Request failed (${response.status})`);
}

/** Keeps the access token in memory only. The refresh token is in a cookie scripts cannot read. */
export class Client {
  private token: string | null = null;
  private refreshing: Promise<User> | null = null;
  onSignedOut: () => void = () => {};

  async login(username: string, password: string): Promise<User> {
    return this.accept(await link.fetch('/auth/login', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }),
    }));
  }

  /** One refresh at a time, even across tabs: sending the same token twice would look like theft. */
  refresh(): Promise<User> {
    if (this.refreshing) return this.refreshing;
    const work = async (): Promise<User> => {
      const send = async () => this.accept(await link.fetch('/auth/refresh', { method: 'POST' }));
      // Browsers only offer locks on localhost and HTTPS. Without them, two tabs refreshing at once have to log in again.
      const locks = navigator.locks as LockManager | undefined;
      try {
        return await (locks ? locks.request('sentrystream-refresh', send) : send());
      } finally {
        this.refreshing = null;
      }
    };
    this.refreshing = work();
    return this.refreshing;
  }

  async logout(): Promise<void> {
    await this.refreshing?.catch(() => undefined); // its late answer would log in again
    await link.fetch('/auth/logout', { method: 'POST' });
    this.token = null;
  }

  async liveToken(): Promise<string> {
    await this.refresh();
    return this.token!;
  }

  async request(path: string, init: RequestInit = {}): Promise<Response> {
    const send = () => link.fetch(path, { ...init, headers: { ...init.headers, authorization: `Bearer ${this.token}` } });
    let response = await send();
    if (response.status === 401) {
      try {
        await this.refresh();
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) this.onSignedOut();
        throw error;
      }
      response = await send();
    }
    if (!response.ok) throw await failure(response);
    return response;
  }

  async json<T>(path: string, init?: RequestInit): Promise<T> {
    return (await (await this.request(path, init)).json()) as T;
  }

  post<T>(path: string, body: unknown, headers: Record<string, string> = {}): Promise<T> {
    return this.json<T>(path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  }

  async incidents(search: Search): Promise<Incident[]> {
    const query = `query ($search: IncidentSearch) { incidents(search: $search) {
      id stream zone trackId class score level signals lastVideoS lat lon createdAt acknowledgedAt acknowledgedBy } }`;
    const reply = await this.post<{ data: { incidents: Incident[] } | null; errors?: { message: string }[] }>('/graphql', { query, variables: { search } });
    if (!reply.data) throw new Error(reply.errors?.[0]?.message ?? 'Search failed');
    return reply.data.incidents;
  }

  /** Starts a report, waits for it, and returns the PDF. */
  async report(hours: number, wait = 700): Promise<Blob> {
    const { id } = await this.post<{ id: string }>('/reports', { hours }, { 'idempotency-key': newKey() });
    for (let tries = 0; tries < 90; tries++) {
      const { state } = await this.json<{ state: 'working' | 'ready' | 'failed' }>(`/reports/${id}`);
      if (state === 'ready') return (await this.request(`/reports/${id}/file`)).blob();
      if (state === 'failed') throw new Error('The report could not be made');
      await new Promise((done) => setTimeout(done, wait));
    }
    throw new Error('The report is taking too long. Try again later.');
  }

  private async accept(response: Response): Promise<User> {
    if (!response.ok) throw await failure(response);
    const body = (await response.json()) as { accessToken: string; user: User };
    this.token = body.accessToken;
    return body.user;
  }
}

export const client = new Client();
