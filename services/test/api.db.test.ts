/** Runs the real HTTP server on a free port against PostgreSQL. */
import 'reflect-metadata';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import type { Pool } from 'pg';
import { io } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApi } from '../src/api/app.js';
import { AuthService } from '../src/api/auth.js';
import { LiveGateway } from '../src/api/live.gateway.js';
import { testDatabase } from './db.js';

const url = process.env.DATABASE_URL;

describe.skipIf(!url)('api', () => {
  let app: INestApplication;
  let pool: Pool;
  let drop: () => Promise<void>;
  let base: string;
  let admin: string;
  let operator: string;

  const call = (method: string, path: string, options: { token?: string; body?: unknown; headers?: Record<string, string> } = {}) =>
    fetch(base + path, {
      method,
      headers: {
        ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(options.token ? { authorization: `Bearer ${options.token}` } : {}), ...options.headers,
      },
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    });
  const login = async (username: string, password: string) =>
    (await (await call('POST', '/auth/login', { body: { username, password }, headers: { 'x-client': 'mobile' } })).json()) as { accessToken: string; refreshToken: string };
  const refresh = (refreshToken: string) => call('POST', '/auth/refresh', { body: { refreshToken }, headers: { 'x-client': 'mobile' } });
  const addIncident = async (level: string, name = 'car'): Promise<number> => {
    const { rows } = await pool.query(
      `INSERT INTO incidents (key, stream, zone_id, track_id, class, score, level, signals, first_video_s, last_video_s, lat, lon)
       VALUES (gen_random_uuid(), 's', (SELECT min(id) FROM zones), 1, $2, 60, $1, '["entered"]', 0, 1, 1, 2) RETURNING id::int`, [level, name]);
    return rows[0].id;
  };

  beforeAll(async () => {
    process.env.JWT_SECRET = 'test-secret-that-is-long-enough-for-hs256';
    delete process.env.KAFKA_BROKERS;
    ({ pool, drop } = await testDatabase(url!));
    app = await createApi(pool, true);
    await app.listen(0, '127.0.0.1');
    base = (await app.getUrl());
    const auth = app.get(AuthService);
    await auth.createUser('ana', 'admin-pass', 'admin');
    await auth.createUser('omar', 'operator-pass', 'operator');
    admin = (await login('ana', 'admin-pass')).accessToken;
    operator = (await login('omar', 'operator-pass')).accessToken;
    await call('POST', '/zones', { token: admin, body: { stream: 's', name: 'gate', polygon: [[0, 0], [1, 0], [1, 1]] } });
  });
  afterAll(async () => {
    await app?.close();
    await drop?.();
  });

  it('rejects missing, forged and unsigned tokens everywhere', async () => {
    const [head, body] = operator.split('.');
    const none = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${body}.`;
    for (const token of [undefined, `${head}.${body}.AAAA`, none]) {
      expect((await call('GET', '/zones', { token })).status).toBe(401);
      const graph = await (await call('POST', '/graphql', { token, body: { query: '{ incidents { id } }' } })).json();
      expect(graph.data).toBeNull();
    }
  });

  it('lets only admins change zones, and checks the shape', async () => {
    const zone = { stream: 's', name: 'new', polygon: [[0, 0], [1, 0], [1, 1]] };
    expect((await call('POST', '/zones', { token: operator, body: zone })).status).toBe(403);
    expect((await call('POST', '/zones', { token: admin, body: { ...zone, polygon: [[0, 0], [2, 0], [1, 1]] } })).status).toBe(400);
    const created = await call('POST', '/zones', { token: admin, body: zone });
    expect(created.status).toBe(201);
    const { id } = await created.json();
    expect((await call('POST', '/zones', { token: admin, body: zone })).status).toBe(409);
    expect((await call('DELETE', `/zones/${id}`, { token: admin })).status).toBe(204);
    expect((await (await call('POST', '/zones', { token: admin, body: zone })).json()).id).toBe(id);
  });

  it('keeps the refresh token away from scripts in a browser', async () => {
    const response = await call('POST', '/auth/login', { body: { username: 'omar', password: 'operator-pass' } });
    expect(await response.json()).not.toHaveProperty('refreshToken');
    const cookie = response.headers.get('set-cookie')!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    expect((await call('POST', '/auth/refresh', { headers: { cookie: cookie.split(';')[0]! } })).status).toBe(200);
  });

  it('ends the session when a used refresh token appears again', async () => {
    const first = await login('omar', 'operator-pass');
    const second = await (await refresh(first.refreshToken)).json();
    expect((await refresh(first.refreshToken)).status).toBe(401);
    expect((await refresh(second.refreshToken)).status).toBe(401);
  });

  it('gives new tokens to only one of two requests with the same refresh token, then ends the session', async () => {
    const { refreshToken } = await login('omar', 'operator-pass');
    const answers = await Promise.all([refresh(refreshToken), refresh(refreshToken)]);
    expect(answers.map((a) => a.status).sort()).toEqual([200, 401]);
    const winner = (await answers.find((a) => a.status === 200)!.json()) as { refreshToken: string };
    expect((await refresh(winner.refreshToken)).status).toBe(401);
  });

  it('acknowledges once, even with retries at the same moment', async () => {
    const id = await addIncident('serious');
    const ack = (key: string, token = operator) => call('POST', `/incidents/${id}/acknowledge`, { token, headers: { 'idempotency-key': key } });
    expect((await call('POST', `/incidents/${id}/acknowledge`, { token: operator })).status).toBe(400);
    const replies = await Promise.all(Array.from({ length: 5 }, () => ack('same-key-1')));
    expect(replies.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    const bodies = await Promise.all(replies.map((r) => r.text()));
    expect(new Set(bodies).size).toBe(1);
    expect(JSON.parse(bodies[0]!).acknowledgedBy).toBe('omar');
    expect((await ack('another-key', admin)).status).toBe(409);
    const other = await addIncident('check');
    expect((await call('POST', `/incidents/${other}/acknowledge`, { token: operator, headers: { 'idempotency-key': 'same-key-1' } })).status).toBe(409);
  });

  it('searches with filters and pages through GraphQL', async () => {
    const ids = [await addIncident('check', 'bus'), await addIncident('check', 'bus'), await addIncident('serious', 'bus')];
    const query = 'query ($s: IncidentSearch) { incidents(search: $s) { id class level acknowledgedAt } }';
    const search = async (s: unknown) => (await (await call('POST', '/graphql', { token: operator, body: { query, variables: { s } } })).json());
    expect((await search({ text: 'BUS', level: 'check' })).data.incidents.map((i: { id: number }) => i.id)).toEqual([ids[1], ids[0]]);
    expect((await search({ text: 'bus', before: ids[1], limit: 1 })).data.incidents.map((i: { id: number }) => i.id)).toEqual([ids[0]]);
    expect((await search({ text: "' OR 1=1 --" })).data.incidents).toEqual([]);
    expect((await search({ text: '%' })).data.incidents).toEqual([]);
    expect((await search({ limit: 1000 })).errors).toHaveLength(1);
  });

  it('counts incidents per hour without gaps', async () => {
    const rows = (await (await call('GET', '/incidents/hourly?hours=3', { token: operator })).json()) as { hour: string; count: number }[];
    expect(rows).toHaveLength(9);
    expect(rows.every((r) => new Date(r.hour).getUTCMinutes() === 30)).toBe(true); // a full hour in India
    expect(rows.reduce((sum, r) => sum + r.count, 0)).toBe((await pool.query('SELECT count(*)::int AS n FROM incidents')).rows[0].n);
  });

  it('sends live alerts only to logged-in sockets', async () => {
    const good = io(base, { path: '/live', auth: { token: operator }, transports: ['websocket'], reconnection: false });
    const bad = io(base, { path: '/live', auth: { token: 'nope' }, transports: ['websocket'], reconnection: false });
    const leaked: unknown[] = [];
    bad.on('alerts', (a) => leaked.push(a));
    await Promise.all([new Promise<void>((r) => good.on('ready', () => r())), new Promise((r) => bad.on('disconnect', r))]);
    const received = new Promise((r) => good.on('alerts', r));
    app.get(LiveGateway).publish('alerts', { incidentId: 1 });
    expect(await received).toEqual({ incidentId: 1 });
    expect(leaked).toEqual([]);
    good.close();
  });

  it('sends phones alerts but not every box', async () => {
    const connect = (auth: object) => io(base, { path: '/live', auth: { token: operator, ...auth }, transports: ['websocket'], reconnection: false });
    const [browser, phone] = [connect({}), connect({ alertsOnly: true })];
    const got: string[] = [];
    phone.on('detections', () => got.push('detections'));
    await Promise.all([browser, phone].map((s) => new Promise<void>((r) => s.on('ready', () => r()))));
    const seen = new Promise((r) => browser.on('detections', r));
    const alerted = new Promise<void>((r) => phone.on('alerts', () => { got.push('alerts'); r(); }));
    app.get(LiveGateway).publish('detections', { frame: 1 });
    app.get(LiveGateway).publish('alerts', { incidentId: 2 }); // sent second, so boxes would have arrived first
    await Promise.all([seen, alerted]);
    expect(got).toEqual(['alerts']);
    browser.close(); phone.close();
  });

  it('passes questions on only for logged-in users, and says when the assistant is away', async () => {
    const seen: unknown[] = [];
    const assistant = createServer((req, res) => {
      let body = '';
      req.on('data', (d) => { body += d; }).on('end', () => { seen.push(JSON.parse(body)); res.end(JSON.stringify({ answer: 'yes' })); });
    });
    await new Promise<void>((r) => assistant.listen(0, '127.0.0.1', r));
    process.env.ASSISTANT_URL = `http://127.0.0.1:${(assistant.address() as AddressInfo).port}`;
    const body = { question: 'any trucks?' };
    expect((await call('POST', '/ask', { body })).status).toBe(401);
    expect(await (await call('POST', '/ask', { token: operator, body })).json()).toEqual({ answer: 'yes' });
    expect(seen).toEqual([{ question: 'any trucks?', hours: 24 }]);
    expect((await call('POST', '/ask', { token: operator, body: { question: '' } })).status).toBe(400);
    assistant.closeAllConnections();
    await new Promise((r) => assistant.close(r));
    expect((await call('POST', '/ask', { token: operator, body })).status).toBe(503);
    delete process.env.ASSISTANT_URL;
  });

  it('limits password guessing', async () => {
    const codes = [];
    for (let i = 0; i < 12; i++) codes.push((await call('POST', '/auth/login', { body: { username: 'ana', password: 'x' } })).status);
    expect(codes).toContain(401);
    expect(codes.at(-1)).toBe(429);
  });
});
