import { afterEach, describe, expect, it, vi } from 'vitest';
import { Outbox } from './outbox';
import { ApiError, serverAddress, Session } from './session';

const memory = (value: string | null = null) => ({
  value, load: async function () { return this.value; }, save: async function (v: string) { this.value = v; }, clear: async function () { this.value = null; },
});
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const tokens = (n: number) => ({ accessToken: `a${n}`, refreshToken: `r${n}`, user: { id: 1, username: 'op', role: 'operator' } });
afterEach(() => vi.unstubAllGlobals());

describe('outbox', () => {
  it('keeps the same key after losing signal and restarting', async () => {
    const store = memory();
    const keys: string[] = [];
    let online = false;
    const send = async (item: { key: string }) => { keys.push(item.key); if (!online) throw new TypeError('Network request failed'); };
    let n = 0;
    const first = new Outbox(store, send, () => `key-${++n}`);
    await first.add(7); await first.add(7); await first.add(8);
    await expect(first.flush()).rejects.toThrow('Network');

    const second = new Outbox(store, send, () => `key-${++n}`);
    await second.open();
    expect(second.size).toBe(2);
    online = true;
    await Promise.all([second.flush(), second.flush()]);
    expect(keys).toEqual(['key-1', 'key-1', 'key-2']);
    expect(second.size).toBe(0);
  });

  it('still sends after a flush that had nothing to do', async () => {
    const sent: number[] = [];
    const box = new Outbox(memory(), async (i) => { sent.push(i.incidentId); }, () => 'k');
    await box.flush(); // the app does this when it starts
    await box.add(5);
    await box.flush();
    expect([sent, box.size]).toEqual([[5], 0]);
  });

  it('drops an alert someone else acknowledged first, and goes on', async () => {
    const sent: number[] = [];
    const box = new Outbox(memory(), async (i) => { sent.push(i.incidentId); if (i.incidentId === 1) throw new ApiError(409, 'Already acknowledged'); }, () => 'k');
    await box.add(1); await box.add(2);
    await box.flush();
    expect([sent, box.size]).toEqual([[1, 2], 0]);
  });
});

describe('session', () => {
  it('refreshes once when many requests find the token has ended', async () => {
    let refreshes = 0;
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      if (url.endsWith('/auth/login')) return reply(200, tokens(1));
      if (url.endsWith('/auth/refresh')) { refreshes++; return reply(200, tokens(2)); }
      return (init.headers as Record<string, string>).authorization === 'Bearer a2' ? reply(200, { ok: true }) : reply(401, {});
    });
    const vault = memory();
    const session = new Session(vault);
    await session.login('192.168.1.5', 'op', 'pw');
    await Promise.all([1, 2, 3].map(() => session.post('/x', {})));
    expect(refreshes).toBe(1);
    expect(JSON.parse(vault.value!)).toMatchObject({ server: 'http://192.168.1.5:8080', refreshToken: 'r2' });
  });

  it('stays logged out when a refresh finishes after logout was pressed', async () => {
    const ended: string[] = [];
    let answer!: () => void;
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      if (url.endsWith('/auth/login')) return reply(200, tokens(1));
      if (url.endsWith('/auth/refresh')) { await new Promise<void>((done) => { answer = done; }); return reply(200, tokens(2)); }
      ended.push(JSON.parse(String(init.body)).refreshToken);
      return new Response(null, { status: 204 });
    });
    const vault = memory();
    const session = new Session(vault);
    await session.login('192.168.1.5', 'op', 'pw');
    const refreshing = session.refresh();
    await vi.waitFor(() => expect(answer).toBeDefined());
    const leaving = session.logout();
    answer();
    await Promise.all([refreshing, leaving]);
    expect([vault.value, session.user]).toEqual([null, null]);
    expect(ended).toEqual(['r2']);
  });

  it('stays logged in without a connection, but not after the session has ended', async () => {
    const saved = JSON.stringify({ server: 'http://x:3000', refreshToken: 'r', user: { id: 1, username: 'op', role: 'operator' } });
    vi.stubGlobal('fetch', async () => { throw new TypeError('Network request failed'); });
    expect((await new Session(memory(saved)).restore())?.username).toBe('op');
    vi.stubGlobal('fetch', async () => reply(401, { message: 'Please log in' }));
    const vault = memory(saved);
    expect(await new Session(vault).restore()).toBeNull();
    expect(vault.value).toBeNull();
  });

  it('completes the server address', () => {
    expect(['192.168.1.5', 'http://pc:4000/', 'https://api.example.com'].map(serverAddress)).toEqual(['http://192.168.1.5:8080', 'http://pc:4000', 'https://api.example.com']);
  });
});
