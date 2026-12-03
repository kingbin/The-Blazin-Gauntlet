import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  makeWorkspace,
  startServer,
  cleanup,
  getJson,
  writeSession,
  writeRegistry,
  liveProcess,
  userPrompt,
  assistantText,
  toolUse,
  openStream,
  newId,
  jsonl,
  fsp,
} from './helpers.mjs';

let ws;
let srv;
let file;
const sid = newId();
const lateSid = newId();

before(async () => {
  ws = await makeWorkspace();
  file = await writeSession(ws, sid, [userPrompt('start', Date.now() - 5000), assistantText('ready', Date.now() - 4000)]);
  await writeRegistry(ws, { pid: liveProcess().pid, sessionId: sid });
  srv = await startServer(ws);
});

after(async () => {
  await cleanup(ws);
});

test('the stream opens with the agent list and the focus state', async () => {
  const s = openStream(srv.port);
  try {
    const res = await s.opened;
    assert.equal(res.statusCode, 200);
    assert.match(res.headers['content-type'], /^text\/event-stream/);
    assert.ok(res.headers['content-security-policy']);
    const agents = await s.next((e) => e.type === 'agents');
    assert.ok(agents.data.some((a) => a.id === sid));
    await s.next((e) => e.type === 'focus');
  } finally {
    s.close();
  }
});

test('appending to a watched transcript produces an SSE update within 2 seconds', async () => {
  const s = openStream(srv.port);
  try {
    await s.next((e) => e.type === 'agents');
    const t0 = Date.now();
    await fsp.appendFile(file, jsonl([toolUse('toolu_live', 'Read', { file_path: '/src/live-check.txt' })]));
    const ev = await s.next((e) => e.type === 'event' && e.data.agentId === sid && e.data.event.id === 'toolu_live', 2000);
    assert.ok(ev.at - t0 < 2000, `took ${ev.at - t0} ms`);
    assert.equal(ev.data.event.kind, 'tool');
    assert.equal(ev.data.event.label, 'Reading live-check.txt');
    assert.equal(typeof ev.data.event.seq, 'number');
    // The agent list follows: now in the library.
    const list = await s.next((e) => e.type === 'agents' && e.data.find((a) => a.id === sid)?.zone === 'library', 2000);
    assert.equal(list.data.find((a) => a.id === sid).activity, 'Reading live-check.txt');
    // And the log endpoint has it too.
    const log = await getJson(srv.port, `/api/agents/${sid}/log`);
    assert.equal(log.events.at(-1).id, 'toolu_live');
  } finally {
    s.close();
  }
});

test('a session that starts after the server shows up on the stream', async () => {
  const s = openStream(srv.port);
  try {
    await s.next((e) => e.type === 'agents');
    await writeRegistry(ws, { pid: liveProcess().pid, sessionId: lateSid });
    await writeSession(ws, lateSid, [userPrompt('late arrival')]);
    const ev = await s.next((e) => e.type === 'agents' && e.data.some((a) => a.id === lateSid), 3000);
    assert.equal(ev.data.find((a) => a.id === lateSid).status, 'thinking');
  } finally {
    s.close();
  }
});
