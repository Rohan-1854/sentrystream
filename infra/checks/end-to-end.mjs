/**
 * Checks a running system with the synthetic clips, from login to PDF report. Prints no tokens or passwords.
 *   node infra/checks/end-to-end.mjs [path to .env] [address]
 * Counts only alerts raised after it started. Takes up to two minutes.
 */
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

const env = Object.fromEntries(readFileSync(process.argv[2] ?? '.env', 'utf8').split(/\r?\n/)
  .filter((line) => /^[A-Z_]+=/.test(line)).map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
const address = process.argv[3] ?? 'http://localhost:8080';
const feeds = ['demo-gate', 'demo-road'];
let failed = 0;
const check = (name, passed, detail = '') => { if (!passed) failed++; console.log(passed ? 'PASS' : 'FAIL', name, detail); };
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const call = (method, path, { token, body, key } = {}) => fetch(address + path, {
  method,
  headers: {
    'x-client': 'mobile', ...(body && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }),
    ...(key && { 'idempotency-key': key }),
  },
  ...(body && { body: JSON.stringify(body) }),
});
const login = (username, password) => call('POST', '/auth/login', { body: { username, password } });

check('the page loads', (await (await fetch(address)).text()).includes('id="root"'));
check('a wrong password is refused', (await login('admin', 'not-the-password')).status === 401);
const admin = await (await login('admin', env.ADMIN_PASSWORD)).json();
const operator = await (await login('operator', env.OPERATOR_PASSWORD)).json();
check('admin and operator log in', admin.user?.role === 'admin' && operator.user?.role === 'operator');
const token = operator.accessToken;
check('a request without a token is refused', (await call('GET', '/zones')).status === 401);
const streams = await (await call('GET', '/streams', { token })).json();
check('the synthetic feeds are listed', feeds.every((f) => streams.includes(f)), streams.join(', '));
const newZone = { stream: feeds[0], name: 'check', polygon: [[0, 0], [1, 0], [1, 1]] };
check('an operator cannot add a zone', (await call('POST', '/zones', { token, body: newZone })).status === 403);

const query = 'query ($search: IncidentSearch) { incidents(search: $search) { id stream class level signals createdAt acknowledgedAt acknowledgedBy } }';
const incidents = async (search) => (await (await call('POST', '/graphql', { token, body: { query, variables: { search } } })).json()).data.incidents;
const newest = (await incidents({ limit: 1 }))[0]?.id ?? 0;
let fresh = [];
for (let i = 0; i < 45 && !feeds.every((f) => fresh.some((x) => x.stream === f)); i++) {
  await wait(2000);
  fresh = (await incidents({ limit: 50 })).filter((x) => x.id > newest);
}
check('both feeds raise new alerts', feeds.every((f) => fresh.some((x) => x.stream === f)), `${fresh.length} after id ${newest}`);

const open = fresh.find((x) => !x.acknowledgedAt);
const key = `check-${crypto.randomUUID()}`;
const answers = [];
for (let i = 0; i < 2; i++) answers.push(await (await call('POST', `/incidents/${open?.id}/acknowledge`, { token, body: {}, key })).text());
const saved = (await incidents({ limit: 100 })).find((x) => x.id === open?.id);
check('an acknowledgement is saved, and repeating it changes nothing', answers[0] === answers[1] && saved?.acknowledgedBy === 'operator', `alert ${open?.id}`);

const job = await (await call('POST', '/reports', { token, body: { hours: 24 }, key: `check-${crypto.randomUUID()}` })).json();
let state = 'working';
for (let i = 0; i < 60 && state === 'working'; i++) { await wait(500); state = (await (await call('GET', `/reports/${job.id}`, { token })).json()).state; }
const pdf = Buffer.from(await (await call('GET', `/reports/${job.id}/file`, { token })).arrayBuffer());
check('the report arrives as a PDF', state === 'ready' && pdf.subarray(0, 5).toString() === '%PDF-', `${pdf.length} bytes`);
check('the report names a synthetic feed', pdfText(pdf).includes('demo-'));

const video = await call('GET', `/streams/${feeds[0]}/video`, { token });
check('the video is served', video.ok && video.headers.get('content-type') === 'video/mp4');
await video.body?.cancel();
const renewed = await (await call('POST', '/auth/refresh', { body: { refreshToken: operator.refreshToken } })).json();
await call('POST', '/auth/logout', { body: { refreshToken: renewed.refreshToken } });
check('the server refuses the session after logout', (await call('POST', '/auth/refresh', { body: { refreshToken: renewed.refreshToken } })).status === 401);
console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
process.exitCode = failed ? 1 : 0;

/** The words in a PDF made by our report worker: unpacks its streams and reads the text commands. */
function pdfText(file) {
  let text = '';
  const raw = file.toString('latin1');
  for (const found of raw.matchAll(/stream\r?\n/g)) {
    const from = found.index + found[0].length;
    let page;
    try { page = inflateSync(file.subarray(from, raw.indexOf('endstream', from))).toString('latin1'); } catch { continue; }
    for (const [, line] of page.matchAll(/\[(.*?)\]\s*TJ/gs)) {
      text += `${[...line.matchAll(/<([0-9a-f]+)>/gi)].map(([, hex]) => Buffer.from(hex, 'hex').toString('latin1')).join('')}\n`;
    }
  }
  return text;
}
