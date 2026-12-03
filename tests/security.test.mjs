import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import os from 'node:os';
import { makeWorkspace, startServer, cleanup, request, writeSession, writeRegistry, liveProcess, userPrompt, assistantText, newId } from './helpers.mjs';

let ws;
let srv;
let port;
const sid = newId();

before(async () => {
  ws = await makeWorkspace();
  const pid = liveProcess().pid;
  await writeSession(ws, sid, [userPrompt('hello'), assistantText('hi there')]);
  await writeRegistry(ws, { pid, sessionId: sid });
  srv = await startServer(ws);
  port = srv.port;
});

after(async () => {
  await cleanup(ws);
});

const get = (p, headers = {}, extra = {}) => request(port, { path: p, headers, ...extra });

test('serves the page and API to its own host names', async () => {
  for (const host of [`127.0.0.1:${port}`, `localhost:${port}`]) {
    assert.equal((await get('/', {}, { host })).status, 200, host);
    assert.equal((await get('/api/agents', {}, { host })).status, 200, host);
  }
});

test('a foreign Host header gets 421 (DNS rebinding)', async () => {
  for (const host of ['evil.example', `evil.example:${port}`, '127.0.0.1', `127.0.0.1:${port + 1}`, `0.0.0.0:${port}`, `[::1]:${port}`, '']) {
    for (const p of ['/', '/api/agents', `/api/agents/${sid}/log`, '/api/stream']) {
      const r = await get(p, {}, { host });
      assert.equal(r.status, 421, `${host} ${p}`);
      assert.ok(!r.body.includes('hello'), 'no data leaks in the refusal');
    }
  }
});

test('cross-origin requests are refused with 403', async () => {
  for (const origin of ['http://evil.example', `http://evil.example:${port}`, 'null', `http://127.0.0.1:${port + 1}`, 'file://']) {
    const r = await get('/api/agents', { origin });
    assert.equal(r.status, 403, origin);
  }
  // Same origin, either host name, is fine.
  assert.equal((await get('/api/agents', { origin: `http://127.0.0.1:${port}` })).status, 200);
  assert.equal((await get('/api/agents', { origin: `http://localhost:${port}` })).status, 200);
});

test('Sec-Fetch-Site other than same-origin or none is refused with 403', async () => {
  for (const site of ['cross-site', 'same-site']) {
    assert.equal((await get('/api/agents', { 'sec-fetch-site': site })).status, 403, site);
    assert.equal((await get('/', { 'sec-fetch-site': site })).status, 403, site);
  }
  assert.equal((await get('/api/agents', { 'sec-fetch-site': 'same-origin' })).status, 200);
  assert.equal((await get('/api/agents', { 'sec-fetch-site': 'none' })).status, 200);
});

test('methods other than GET and HEAD are rejected with 405', async () => {
  for (const method of ['PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
    const r = await request(port, { method, path: '/api/agents' });
    assert.equal(r.status, 405, method);
  }
  // POST anywhere but the focus route, even with the right origin and header.
  const ok = { origin: `http://127.0.0.1:${port}`, 'x-blaze-dot': '1' };
  for (const p of ['/api/agents', '/', `/api/agents/${sid}/log`]) {
    assert.equal((await request(port, { method: 'POST', path: p, headers: ok })).status, 405, p);
  }
  assert.equal((await request(port, { method: 'HEAD', path: '/api/agents' })).status, 200);
});

test('focus POST needs the same Origin and X-Blaze-Dot: 1', async () => {
  const p = '/api/agents/no-such-agent/focus';
  const post = (headers) => request(port, { method: 'POST', path: p, headers });
  const origin = `http://127.0.0.1:${port}`;
  assert.equal((await post({})).status, 403, 'neither');
  assert.equal((await post({ 'x-blaze-dot': '1' })).status, 403, 'missing origin');
  assert.equal((await post({ origin })).status, 403, 'missing header');
  assert.equal((await post({ origin, 'x-blaze-dot': '0' })).status, 403, 'wrong header value');
  assert.equal((await post({ origin: 'http://evil.example', 'x-blaze-dot': '1' })).status, 403, 'foreign origin');
  assert.equal((await post({ origin, 'x-blaze-dot': '1', 'sec-fetch-site': 'cross-site' })).status, 403, 'cross-site');
  // Both present: the guard lets it through, and an unknown agent is 404 (nothing is run).
  assert.equal((await post({ origin, 'x-blaze-dot': '1' })).status, 404);
  assert.equal((await post({ origin: `http://localhost:${port}`, 'x-blaze-dot': '1' })).status, 404);
  // An invalid id is refused before any lookup.
  const bad = await request(port, { method: 'POST', path: '/api/agents/a.b/focus', headers: { origin, 'x-blaze-dot': '1' } });
  assert.equal(bad.status, 400);
  // GET on the focus route does nothing.
  assert.equal((await get(`/api/agents/${sid}/focus`)).status, 404);
});

test('invalid agent ids give 400, unknown valid ones 404', async () => {
  for (const id of ['a.b', '..%2F..%2Fetc%2Fpasswd', 'x%20y', 'a'.repeat(81), '%00', 'a%2Fb']) {
    assert.equal((await get(`/api/agents/${id}/log`)).status, 400, id);
  }
  assert.equal((await get('/api/agents/does-not-exist/log')).status, 404);
  assert.equal((await get(`/api/agents/${sid}/log`)).status, 200);
});

test('a malformed percent-escape in an agent id is a 400, and the server survives it', async () => {
  for (const p of ['/api/agents/%E0%A4%A/log', '/api/agents/%/log', '/api/agents/%ZZ/log']) {
    assert.equal((await get(p)).status, 400, p);
  }
  const origin = `http://127.0.0.1:${port}`;
  const r = await request(port, { method: 'POST', path: '/api/agents/%/focus', headers: { origin, 'x-blaze-dot': '1' } });
  assert.equal(r.status, 400);
  assert.equal((await get('/api/agents')).status, 200, 'still serving');
});

test('path traversal and unknown static paths never serve files', async () => {
  for (const p of ['/../server.mjs', '/public/../server.mjs', '/%2e%2e/server.mjs', '/api/agents/%2e%2e/log', '/..%2fserver.mjs', '/server.mjs', '/package.json', '/public/app.js', '/app.js/../../server.mjs', '/nope', '/README.md']) {
    const r = await get(p);
    assert.ok([400, 404].includes(r.status), `${p} -> ${r.status}`);
    assert.ok(!r.body.includes('import http'), `${p} leaked server source`);
  }
  // Raw ../ that the URL parser does not get to normalise first.
  const raw = await new Promise((resolve, reject) => {
    const s = net.connect(port, '127.0.0.1', () => s.write(`GET /../../../../etc/passwd HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`));
    let d = '';
    s.on('data', (c) => (d += c));
    s.on('end', () => resolve(d));
    s.on('error', reject);
  });
  assert.match(raw, /^HTTP\/1\.1 (400|404)/);
  assert.ok(!raw.includes('root:'), 'no /etc/passwd');
  for (const p of ['/app.js', '/office.js', '/street.js', '/ufo.js', '/sasquatch.js', '/style.css', '/index.html']) assert.equal((await get(p)).status, 200, p);
});

test('responses carry a strict CSP and the other security headers', async () => {
  for (const p of ['/', '/api/agents', '/nope', `/api/agents/${sid}/log`]) {
    const { headers } = await get(p);
    const csp = headers['content-security-policy'];
    assert.ok(csp, `${p} has a CSP`);
    const dir = Object.fromEntries(csp.split(';').map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
    assert.deepEqual(dir['default-src'], ["'none'"]);
    assert.deepEqual(dir['connect-src'], ["'self'"]);
    assert.deepEqual(dir['script-src'], ["'self'"]);
    assert.deepEqual(dir['frame-ancestors'], ["'none'"]);
    assert.deepEqual(dir['object-src'], ["'none'"]);
    assert.ok(!csp.includes('unsafe-inline') && !csp.includes('unsafe-eval') && !csp.includes('*'), csp);
    assert.ok(!/https?:/.test(csp), 'no remote sources');
    assert.equal(headers['x-content-type-options'], 'nosniff');
    assert.equal(headers['x-frame-options'], 'DENY');
    assert.equal(headers['referrer-policy'], 'no-referrer');
  }
  // Refusals carry it too.
  assert.ok((await get('/', {}, { host: 'evil.example' })).headers['content-security-policy']);
});

test('no CORS headers, even when asked', async () => {
  const asks = [
    { method: 'GET', path: '/api/agents', headers: { origin: `http://127.0.0.1:${port}` } },
    { method: 'GET', path: '/api/agents', headers: { origin: 'http://evil.example' } },
    { method: 'OPTIONS', path: '/api/agents', headers: { origin: 'http://evil.example', 'access-control-request-method': 'GET' } },
    { method: 'OPTIONS', path: '/api/agents/x/focus', headers: { origin: `http://127.0.0.1:${port}`, 'access-control-request-method': 'POST', 'access-control-request-headers': 'x-blaze-dot' } },
  ];
  for (const a of asks) {
    const r = await request(port, a);
    const cors = Object.keys(r.headers).filter((h) => h.startsWith('access-control-'));
    assert.deepEqual(cors, [], `${a.method} ${a.path}`);
    if (a.method === 'OPTIONS') assert.ok([403, 405].includes(r.status));
  }
});

test('binds 127.0.0.1 only', async () => {
  assert.match(srv.output(), new RegExp(`open at http://127\\.0\\.0\\.1:${port}`));
  const tryConnect = (hostAddr) =>
    new Promise((resolve) => {
      const s = net.connect({ host: hostAddr, port, timeout: 500 });
      s.once('connect', () => (s.destroy(), resolve(true)));
      s.once('timeout', () => (s.destroy(), resolve(false)));
      s.once('error', () => resolve(false));
    });
  assert.equal(await tryConnect('127.0.0.1'), true);
  assert.equal(await tryConnect('::1'), false, 'not on IPv6 loopback');
  const external = Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => i && !i.internal && i.family === 'IPv4')
    .map((i) => i.address);
  const reached = await Promise.all(external.map(tryConnect));
  external.forEach((addr, k) => assert.equal(reached[k], false, `not reachable on ${addr}`));
});
