export interface User { id: number; username: string; role: 'admin' | 'operator' }
export type Level = 'minor' | 'check' | 'serious';
export interface Incident {
  id: number; stream: string; zone: string; trackId: number; class: string; score: number; level: Level;
  signals: string[]; createdAt: string; acknowledgedAt: string | null; acknowledgedBy: string | null;
}
/** Where the session is kept between starts. On the phone this is the encrypted keystore. */
export interface Vault { load(): Promise<string | null>; save(value: string): Promise<void>; clear(): Promise<void> }

export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
interface Reply { accessToken: string; refreshToken: string; user: User }

export function serverAddress(text: string): string {
  const trimmed = text.trim().replace(/\/+$/, '');
  const url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`);
  return url.port || url.protocol === 'https:' ? url.origin : `${url.origin}:8080`;
}

/** Logs in, keeps tokens fresh, and signs every request. */
export class Session {
  user: User | null = null;
  server = '';
  onSignedOut: () => void = () => {};
  private access: string | null = null;
  private refreshToken: string | null = null;
  private refreshing: Promise<void> | null = null;

  constructor(private readonly vault: Vault) {}

  async login(server: string, username: string, password: string): Promise<User> {
    this.server = serverAddress(server);
    await this.accept(await this.send('/auth/login', { username, password }));
    return this.user!;
  }

  /** Continues the last session. Returns null when there is none, or it has ended. */
  async restore(): Promise<User | null> {
    const saved = await this.vault.load();
    if (!saved) return null;
    const { server, refreshToken, user } = JSON.parse(saved) as { server: string; refreshToken: string; user: User };
    Object.assign(this, { server, refreshToken, user });
    try {
      await this.refresh();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return null;
      // No connection: stay logged in and show what is saved on the phone.
    }
    return this.user;
  }

  async logout(): Promise<void> {
    let refreshToken = this.refreshToken;
    const pending = this.refreshing;
    await this.forget();
    if (pending) { // its late answer would log in again
      await pending.catch(() => undefined);
      refreshToken = this.refreshToken ?? refreshToken;
      await this.forget();
    }
    if (refreshToken) await this.send('/auth/logout', { refreshToken }).catch(() => undefined);
  }

  /** One at a time: sending the same refresh token twice would look like theft. */
  refresh(): Promise<void> {
    return (this.refreshing ??= (async () => {
      try {
        await this.accept(await this.send('/auth/refresh', { refreshToken: this.refreshToken }));
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) { await this.forget(); this.onSignedOut(); }
        throw error;
      } finally {
        this.refreshing = null;
      }
    })());
  }

  async liveToken(): Promise<string> {
    await this.refresh();
    return this.access!;
  }

  async post<T>(path: string, body: unknown, headers: Record<string, string> = {}): Promise<T> {
    if (!this.access) await this.refresh();
    const send = () => this.send(path, body, { ...headers, authorization: `Bearer ${this.access}` });
    let response = await send();
    if (response.status === 401) { await this.refresh(); response = await send(); }
    if (!response.ok) throw await failure(response);
    return (await response.json()) as T;
  }

  async incidents(open: boolean, before?: number): Promise<Incident[]> {
    const query = `query ($search: IncidentSearch) { incidents(search: $search) {
      id stream zone trackId class score level signals createdAt acknowledgedAt acknowledgedBy } }`;
    const search = { limit: 30, ...(open && { open: true }), ...(before && { before }) };
    const reply = await this.post<{ data: { incidents: Incident[] } | null; errors?: { message: string }[] }>('/graphql', { query, variables: { search } });
    if (!reply.data) throw new Error(reply.errors?.[0]?.message ?? 'Could not load alerts');
    return reply.data.incidents;
  }

  private send(path: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), 10_000);
    return fetch(this.server + path, {
      method: 'POST', signal: stop.signal, body: JSON.stringify(body),
      headers: { 'content-type': 'application/json', 'x-client': 'mobile', ...headers },
    }).finally(() => clearTimeout(timer));
  }

  private async accept(response: Response): Promise<void> {
    if (!response.ok) throw await failure(response);
    const reply = (await response.json()) as Reply;
    [this.access, this.refreshToken, this.user] = [reply.accessToken, reply.refreshToken, reply.user];
    await this.vault.save(JSON.stringify({ server: this.server, refreshToken: reply.refreshToken, user: reply.user }));
  }

  private async forget(): Promise<void> {
    this.access = this.refreshToken = this.user = null;
    await this.vault.clear();
  }
}

async function failure(response: Response): Promise<ApiError> {
  const body = (await response.json().catch(() => null)) as { message?: string | string[] } | null;
  const message = Array.isArray(body?.message) ? body.message.join(', ') : body?.message;
  return new ApiError(response.status, message ?? `Request failed (${response.status})`);
}
