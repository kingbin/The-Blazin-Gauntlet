import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  makeWorkspace,
  startServer,
  cleanup,
  getJson,
  writeSession,
  writeSubagent,
  writeRegistry,
  liveProcess,
  killAndWait,
  userPrompt,
  assistantText,
  toolUse,
  newId,
  waitFor,
  fsp,
  path,
} from './helpers.mjs';

let ws;
let srv;
const HOUR = 3600e3;
const ids = {
  live: newId(),
  killed: newId(),
  removed: newId(),
  asking: newId(),
  busy: newId(),
  dupA: newId(),
  dupB: newId(),
  dormant: newId(),
  housekeeping: newId(),
};
const procs = {};
const regFiles = {};

before(async () => {
  ws = await makeWorkspace();
  const now = Date.now();
  const old = now - 2 * HOUR;
  const recent = [userPrompt('hi', now - 5000), assistantText('hello', now - 4000)];

  for (const k of ['live', 'killed', 'removed']) await writeSession(ws, ids[k], recent);
  await writeSession(ws, ids.asking, [userPrompt('deploy', now - 30e3), toolUse('toolu_a', 'Bash', { command: 'make deploy', description: 'deploy the app' }, now - 20e3)]);
  await writeSession(ws, ids.busy, [userPrompt('build', now - 30e3), toolUse('toolu_b', 'Bash', { command: 'make build', description: 'a long build' }, now - 20e3)]);
  for (const k of ['dupA', 'dupB']) await writeSession(ws, ids[k], [userPrompt('x', now - 30e3), toolUse(`toolu_${k}`, 'Bash', { command: 'rm -rf build' }, now - 20e3)]);
  await writeSession(ws, ids.dormant, [userPrompt('long ago', old), assistantText('done', old + 1000)]);
  await writeSession(ws, ids.housekeeping, [
    userPrompt('long ago', old),
    assistantText('done', old + 1000),
    { type: 'cost-state', timestamp: new Date(now).toISOString(), costUSD: 1.23 },
    { type: 'system', subtype: 'turn_duration', timestamp: new Date(now).toISOString(), durationMs: 1000 },
    { type: 'system', subtype: 'away_summary', timestamp: new Date(now).toISOString(), content: 'summary' },
    { type: 'last-prompt', lastPrompt: 'long ago' },
  ]);

  // Helpers under the live session.
  await writeSubagent(ws, ids.live, 'agent-bg01', [userPrompt('background job', now - 3000)], { description: 'Background helper', agentType: 'general-purpose', requestShape: 'background' });
  await writeSubagent(ws, ids.live, 'agent-fg01', [userPrompt('foreground job', now - 3000)], { description: 'Foreground helper', agentType: 'general-purpose', requestShape: 'synchronous' });
  const doneFile = await writeSubagent(ws, ids.live, 'agent-done01', [userPrompt('finished job', now - 600e3)], { description: 'Finished helper', finished: true });
  const past = new Date(now - 600e3);
  await fsp.utimes(doneFile, past, past);

  for (const k of ['live', 'killed', 'removed', 'asking', 'busy', 'dormant', 'housekeeping']) {
    procs[k] = liveProcess();
    const extra =
      k === 'asking' ? { status: 'waiting', waitingFor: 'permission prompt' } : k === 'busy' ? { status: 'busy' } : { status: 'idle' };
    regFiles[k] = await writeRegistry(ws, { pid: procs[k].pid, sessionId: ids[k], name: `name-${k}`, ...extra });
  }
  // Same session live in two processes. The more recently updated wins, whatever the file order.
  // dupA: the newer entry is in the file that sorts first, and it is busy (not blocked).
  await writeRegistry(ws, { pid: liveProcess().pid, sessionId: ids.dupA, fileName: '100.json', name: 'newer', status: 'busy', statusUpdatedAt: now });
  await writeRegistry(ws, { pid: liveProcess().pid, sessionId: ids.dupA, fileName: '200.json', name: 'older', status: 'waiting', waitingFor: 'permission prompt', statusUpdatedAt: now - 60e3 });
  // dupB: the newer entry sorts last, and it is waiting on a permission prompt.
  await writeRegistry(ws, { pid: liveProcess().pid, sessionId: ids.dupB, fileName: '300.json', name: 'older', status: 'busy', statusUpdatedAt: now - 60e3 });
  await writeRegistry(ws, { pid: liveProcess().pid, sessionId: ids.dupB, fileName: '400.json', name: 'newer', status: 'waiting', waitingFor: 'permission prompt', statusUpdatedAt: now });

  srv = await startServer(ws, { BLAZEDOT_DORMANT_HOURS: '1' });
});

after(async () => {
  await cleanup(ws);
});

const agents = () => getJson(srv.port, '/api/agents');
const find = async (id) => (await agents()).find((a) => a.id === id);

test('a registered session with a live pid shows up', async () => {
  const a = await find(ids.live);
  assert.ok(a, 'listed');
  assert.equal(a.kind, 'session');
  assert.equal(a.parentId, null);
  assert.equal(a.session, 'name-live');
  assert.equal(a.terminal, 'terminal');
  assert.equal(a.project, 'fixture-project');
  assert.equal(a.status, 'waiting', 'done with its turn');
  assert.equal(a.zone, 'kitchen');
  assert.equal(a.dormant, false);
  assert.equal(a.blocked, undefined);
});

test('a subagent appears under its session with parentId and the background flag', async () => {
  const list = await agents();
  const bg = list.find((a) => a.id === 'agent-bg01');
  const fg = list.find((a) => a.id === 'agent-fg01');
  assert.ok(bg && fg, 'both helpers listed');
  assert.equal(bg.kind, 'subagent');
  assert.equal(bg.parentId, ids.live);
  assert.equal(bg.background, true);
  assert.equal(bg.desc, 'Background helper');
  assert.equal(fg.parentId, ids.live);
  assert.equal(fg.background, false);
  assert.equal(fg.desc, 'Foreground helper');
  assert.equal(list.find((a) => a.id === 'agent-done01'), undefined, 'a helper finished long ago has left');
  assert.equal(list.find((a) => a.id === ids.live).helpers, 2);
});

test('a permission prompt in the registry with a pending tool_use needs you', async () => {
  const a = await find(ids.asking);
  assert.equal(a.status, 'question');
  assert.equal(a.blocked, true);
  assert.equal(a.zone, 'reception');
  assert.equal(a.activity, 'Waiting for your approval: Running: deploy the app');
  assert.equal(a.dormant, false);
});

test('a long command still running (busy) is never shown as needing you', async () => {
  const a = await find(ids.busy);
  assert.equal(a.status, 'tool');
  assert.equal(a.zone, 'terminal');
  assert.equal(a.blocked, undefined);
});

test('two registry entries with the same sessionId resolve to the most recently updated', async () => {
  const list = await agents();
  const a = list.find((x) => x.id === ids.dupA);
  const b = list.find((x) => x.id === ids.dupB);
  assert.equal(list.filter((x) => x.id === ids.dupA).length, 1, 'listed once');
  assert.equal(a.session, 'newer');
  assert.equal(a.status, 'tool', 'the newer entry is busy');
  assert.equal(a.blocked, undefined);
  assert.equal(b.session, 'newer');
  assert.equal(b.status, 'question', 'the newer entry is waiting');
  assert.equal(b.blocked, true);
});

test('a session idle longer than BLAZEDOT_DORMANT_HOURS is dormant', async () => {
  const a = await find(ids.dormant);
  assert.ok(a, 'still listed (in the HUD)');
  assert.equal(a.dormant, true);
  assert.ok(Date.now() - a.lastAt > HOUR);
});

test('housekeeping records do not make an old session look active', async () => {
  const a = await find(ids.housekeeping);
  assert.equal(a.dormant, true);
  assert.ok(Date.now() - a.lastAt > 1.9 * HOUR, `lastAt ${new Date(a.lastAt).toISOString()}`);
  // More housekeeping arrives while it is watched: still dormant, clock unmoved.
  const file = path.join(ws.claudeDir, 'proj', `${ids.housekeeping}.jsonl`);
  const before = a;
  await new Promise((r) => setTimeout(r, 20)); // a distinct mtime
  await fsp.appendFile(
    file,
    [
      { type: 'cost-state', timestamp: new Date().toISOString(), costUSD: 2 },
      { type: 'system', subtype: 'turn_duration', timestamp: new Date().toISOString(), durationMs: 5 },
      { type: 'system', subtype: 'stop_hook_summary', timestamp: new Date().toISOString() },
    ]
      .map((o) => JSON.stringify(o))
      .join('\n') + '\n',
  );
  const after = await waitFor(async () => {
    const x = await find(ids.housekeeping);
    return x && x.mtime !== before.mtime && x;
  }, { message: 'the appended lines to be read' });
  assert.equal(after.dormant, true);
  assert.equal(after.lastAt, before.lastAt);
  const log = await getJson(srv.port, `/api/agents/${ids.housekeeping}/log`);
  assert.deepEqual(log.events.map((e) => e.kind), ['prompt', 'say'], 'housekeeping never shows in the log');
});

test('killing the pid makes the session leave', async () => {
  assert.ok(await find(ids.killed), 'there before');
  await killAndWait(procs.killed);
  // Claude Code rewrites registry files while sessions run; any change makes the server re-check pids.
  const body = await fsp.readFile(regFiles.live, 'utf8');
  await fsp.writeFile(regFiles.live, body);
  await waitFor(async () => !(await find(ids.killed)), { message: 'the killed session to leave' });
  assert.ok(await find(ids.live), 'others stay');
  // Its log is still readable until the sweep drops it; nothing errors.
});

test('a session whose registry file goes away leaves', async () => {
  assert.ok(await find(ids.removed), 'there before');
  await fsp.rm(regFiles.removed);
  await waitFor(async () => !(await find(ids.removed)), { message: 'the ended session to leave' });
  // Its helpers would go with it; the live session's helpers are still here.
  assert.ok(await find('agent-bg01'));
});
