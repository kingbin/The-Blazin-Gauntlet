import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { makeWorkspace, startServer, cleanup, request, getJson, writeSession, writeRegistry, liveProcess, userPrompt, assistantText, newId, fsp, path } from './helpers.mjs';

let ws;
let srv;
const big = newId();
const small = newId();
const LINES = 9000; // about 10 MB, well past the 4 MB first read
const FILLER = 'the quick brown fox jumps over the lazy dog '.repeat(24);

before(async () => {
  ws = await makeWorkspace();
  const t0 = Date.now() - LINES * 10;
  // Write the big transcript as a stream of lines, each a numbered prompt.
  const dir = path.join(ws.claudeDir, 'proj');
  await fsp.mkdir(dir, { recursive: true });
  const parts = [];
  for (let n = 0; n < LINES; n++) parts.push(JSON.stringify(userPrompt(`#${String(n).padStart(6, '0')} ${FILLER}`, t0 + n * 10)));
  await fsp.writeFile(path.join(dir, `${big}.jsonl`), parts.join('\n') + '\n');
  await writeSession(ws, small, [userPrompt('just one'), assistantText('and a reply')]);
  await writeRegistry(ws, { pid: liveProcess().pid, sessionId: big });
  await writeRegistry(ws, { pid: liveProcess().pid, sessionId: small });
  srv = await startServer(ws);
});

after(async () => {
  await cleanup(ws);
});

const nums = (events) => events.map((e) => Number((e.text.match(/^#(\d{6})/) || [])[1]));

test('the fixture is bigger than the 4 MB tail', async () => {
  const st = await fsp.stat(path.join(ws.claudeDir, 'proj', `${big}.jsonl`));
  assert.ok(st.size > 8 * 1024 * 1024, `size ${st.size}`);
});

test('log returns in-memory events and a before cursor', async () => {
  const log = await getJson(srv.port, `/api/agents/${big}/log`);
  assert.equal(log.id, big);
  assert.ok(Array.isArray(log.events) && log.events.length > 0);
  assert.ok(log.events.length <= 600, 'capped at MAX_EVENTS');
  assert.ok(Number.isInteger(log.before) && log.before > 0, `cursor ${log.before}`);
  assert.equal(nums(log.events).at(-1), LINES - 1, 'ends at the newest line');
  for (const e of log.events) assert.equal(e.kind, 'prompt');

  const s = await getJson(srv.port, `/api/agents/${small}/log`);
  assert.equal(s.before, 0, 'a small transcript is all in memory');
  assert.deepEqual(s.events.map((e) => e.kind), ['prompt', 'say']);
});

test('paging back with ?before= walks to 0 with no gaps or duplicates', async () => {
  const first = await getJson(srv.port, `/api/agents/${big}/log`);
  let all = nums(first.events);
  let cursor = first.before;
  let pages = 0;
  while (cursor > 0) {
    const page = await getJson(srv.port, `/api/agents/${big}/log?before=${cursor}`);
    assert.ok(page.before < cursor, 'the cursor always moves back');
    assert.ok(page.events.length > 0, 'each page has events');
    for (const e of page.events) assert.equal(e.seq, undefined, 'history pages carry no live seq');
    all = [...nums(page.events), ...all];
    cursor = page.before;
    pages++;
    assert.ok(pages < 50, 'paging terminates');
  }
  assert.ok(pages >= 3, `took ${pages} pages`);
  assert.equal(all.length, LINES, 'every line exactly once');
  all.forEach((n, i) => assert.equal(n, i, `position ${i}`));

  const end = await getJson(srv.port, `/api/agents/${big}/log?before=0`);
  assert.deepEqual(end.events, []);
  assert.equal(end.before, 0);
});

test('bad offsets give 400', async () => {
  const { before: cursor } = await getJson(srv.port, `/api/agents/${big}/log`);
  for (const b of ['-1', 'abc', '1.5', '', '1e3', '0x10', ' 1', '9999999999999999', '999999999999999', String(cursor + 1)]) {
    const r = await request(srv.port, { path: `/api/agents/${big}/log?before=${encodeURIComponent(b)}` });
    assert.equal(r.status, 400, `before=${JSON.stringify(b)}`);
  }
  // A small transcript's cursor is 0, so anything above it is out of range.
  assert.equal((await request(srv.port, { path: `/api/agents/${small}/log?before=1` })).status, 400);
  // The cursor itself is fine.
  assert.equal((await request(srv.port, { path: `/api/agents/${big}/log?before=${cursor}` })).status, 200);
});
