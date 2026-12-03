import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { redact, clip, toolMeaning, newTracker, processLine } from '../server.mjs';
import {
  makeWorkspace,
  startServer,
  cleanup,
  request,
  getJson,
  writeSession,
  writeRegistry,
  liveProcess,
  userPrompt,
  assistantText,
  toolUse,
  toolResult,
  newId,
  writeSubagent,
  openStream,
} from './helpers.mjs';

// Fake secrets, built at runtime so none sits in the repo as a literal token.
const rep = (s, n) => s.repeat(Math.ceil(n / s.length)).slice(0, n);
const SECRETS = {
  github: `ghp_${rep('Ab3dEf9hKm', 36)}`,
  githubPat: `github_pat_${rep('11ABCDEFG0aZ', 40)}`,
  slack: `xoxb-1234567890-${rep('a1B2c3D4e5', 24)}`,
  aws: `AKIA${rep('QX7ZR4PL2M', 16)}`,
  anthropic: `sk-ant-api03-${rep('Zq9_Xw8-Yv7', 40)}`,
  bearer: rep('bEaReRt0kEn', 32),
  password: 'hunter2-correct-horse',
  urlPass: 's3cr3tp4ss',
  keyBody: rep('MIIEowIBAAKCAQEA7x', 64),
};
const PEM = `-----BEGIN RSA PRIVATE KEY-----\n${SECRETS.keyBody}\n${SECRETS.keyBody}\n-----END RSA PRIVATE KEY-----`;
const SHA = '3f786850e387550fdab836ed7e6dc881de23001b';
const UUID = '6f1c2b9e-4d3a-4e8f-9b7c-1a2d3e4f5a6b';

const SECRET_TEXT = [
  `token is ${SECRETS.github}`,
  `fine-grained ${SECRETS.githubPat}`,
  `slack ${SECRETS.slack}`,
  `aws key ${SECRETS.aws}`,
  `export ANTHROPIC=${SECRETS.anthropic}`,
  `curl -H "Authorization: Bearer ${SECRETS.bearer}" https://api.example.com`,
  `password=${SECRETS.password}`,
  `postgres://admin:${SECRETS.urlPass}@db.example.com:5432/app`,
  PEM,
].join('\n');

const needles = () => [...Object.values(SECRETS)];

function assertClean(text, where) {
  for (const s of needles()) assert.ok(!text.includes(s), `${where} leaked ${s.slice(0, 12)}…`);
  // JSON escapes would hide a raw match; check the unescaped form too.
  const unescaped = text.replace(/\\n/g, '\n').replace(/\\"/g, '"');
  for (const s of needles()) assert.ok(!unescaped.includes(s), `${where} leaked (escaped) ${s.slice(0, 12)}…`);
}

// ---------------------------------------------------------------- unit

test('redact masks each token format', () => {
  const out = redact(SECRET_TEXT);
  assertClean(out, 'redact()');
  assert.ok(out.includes('[redacted]'));
  assert.ok(out.includes('[redacted private key]'));
  assert.ok(out.includes('https://api.example.com'), 'keeps the URL beside a header');
  assert.ok(out.includes('db.example.com'), 'keeps the host of a DSN');
});

test('redact leaves harmless strings alone', () => {
  const ok = [
    `commit ${SHA}`,
    `session ${UUID}`,
    'input_tokens: 12345',
    'password: process.env.DB_PASSWORD',
    'const token = await getToken()',
    'api_key = None',
    'see https://example.com/docs/page',
    'my-very-long-kebab-case-identifier-name',
  ];
  for (const s of ok) assert.equal(redact(s), s, s);
});

test('clip redacts and cuts long text, catching a secret that straddles the cut', () => {
  const long = 'x '.repeat(50) + SECRETS.github + ' tail'.repeat(100);
  const out = clip(long, 110);
  assert.ok(!out.includes(SECRETS.github.slice(0, 14)), out);
  assert.match(out, /more characters\)$/);
  assert.equal(clip(null), '');
  assert.equal(clip('short'), 'short');
});

test('toolMeaning maps tools to zones', () => {
  assert.deepEqual(toolMeaning('Read', { file_path: '/a/b/c.txt' }), { zone: 'library', icon: 'read', label: 'Reading c.txt' });
  assert.equal(toolMeaning('Bash', { command: 'ls -la' }).zone, 'terminal');
  assert.equal(toolMeaning('Edit', { file_path: 'x.js' }).zone, 'desk');
  assert.equal(toolMeaning('AskUserQuestion', { questions: [{ question: 'Ship it?' }] }).status, 'question');
  assert.equal(toolMeaning('ExitPlanMode', {}).status, 'question');
  assert.equal(toolMeaning('mcp__claude_ai_Slack__slack_send', {}).label, 'Using Slack');
  assert.equal(toolMeaning('mcp__playwright__browser_click', {}).label, 'Driving a browser');
  assert.equal(toolMeaning('WebFetch', { url: 'https://example.com/a' }).label, 'Browsing example.com');
  assert.equal(toolMeaning('Unknown', null).zone, 'desk');
});

test('record parsing: prompts, replies, tool calls and results; housekeeping ignored', () => {
  const tr = newTracker('/nowhere/abc.jsonl', 'session', null);
  const ts = Date.parse('2026-01-01T00:00:00Z');
  const lines = [
    { type: 'ai-title', aiTitle: 'A title' },
    userPrompt('do it', ts),
    toolUse('t1', 'Bash', { command: `echo ${SECRETS.github}` }, ts + 1000),
    toolResult('t1', `out ${SECRETS.slack}`, ts + 2000),
    assistantText('done', ts + 3000),
    { type: 'cost-state', timestamp: '2026-06-01T00:00:00Z' },
    { type: 'system', subtype: 'turn_duration', timestamp: '2026-06-01T00:00:00Z' },
    userPrompt('<system-reminder>hidden</system-reminder>', ts + 4000),
    { type: 'user', isMeta: true, timestamp: '2026-06-01T00:00:00Z', message: { content: 'meta' } },
  ].map((o) => JSON.stringify(o));
  lines.push('not json', '');
  for (const l of lines) processLine(tr, l, false);
  assert.equal(tr.title, 'A title');
  assert.deepEqual(tr.events.map((e) => e.kind), ['prompt', 'tool', 'result', 'say']);
  assert.equal(tr.events[1].zone, 'terminal');
  assert.equal(tr.events[2].name, 'Bash');
  assert.equal(tr.events[3].end, true);
  assert.equal(tr.pending.size, 0);
  assert.equal(tr.lastAt, ts + 3000, 'housekeeping does not move the clock');
  assert.equal(tr.cwd, '/tmp/fixture-project');
  assert.equal(tr.model, 'claude-test-model');
  assertClean(JSON.stringify(tr.events), 'parsed events');
});

// ---------------------------------------------------------------- over HTTP

let ws;
let srv;
const sid = newId();
const sub = 'agent-a1b2c3';

before(async () => {
  ws = await makeWorkspace();
  const t = Date.now() - 60e3;
  await writeSession(ws, sid, [
    { type: 'ai-title', aiTitle: `Rotate ${SECRETS.github}` },
    userPrompt(`${SECRET_TEXT}\ncommit ${SHA} for ${UUID}`, t),
    assistantText(`I see ${SECRETS.aws} and ${SECRETS.anthropic}; commit ${SHA}`, t + 1000, false),
    toolUse('toolu_1', 'Bash', { command: `curl -H "Authorization: Bearer ${SECRETS.bearer}" -u admin:${SECRETS.password} https://x`, description: `use ${SECRETS.slack}` }, t + 2000),
    toolResult('toolu_1', `${PEM}\npostgres://admin:${SECRETS.urlPass}@db`, t + 3000),
    // Left pending, so its label is the agent's activity in /api/agents.
    toolUse('toolu_2', 'Bash', { command: `export GITHUB_TOKEN=${SECRETS.github}`, description: `push with ${SECRETS.githubPat}` }, t + 4000),
  ]);
  await writeSubagent(ws, sid, sub, [userPrompt(`helper got ${SECRETS.aws}`, t)], {
    description: `check ${SECRETS.slack}`,
    requestShape: 'foreground',
  });
  await writeRegistry(ws, { pid: liveProcess().pid, sessionId: sid, name: `deploy ${SECRETS.anthropic}`, status: 'busy' });
  srv = await startServer(ws);
});

after(async () => {
  await cleanup(ws);
});

test('/api/agents never carries a secret', async () => {
  const r = await request(srv.port, { path: '/api/agents' });
  assert.equal(r.status, 200);
  const list = JSON.parse(r.body);
  const lead = list.find((a) => a.id === sid);
  assert.ok(lead, 'session listed');
  assert.ok(list.find((a) => a.id === sub), 'helper listed');
  assertClean(r.body, '/api/agents');
  assert.match(lead.title, /\[redacted\]/);
  assert.match(lead.activity, /\[redacted\]|Running/);
  assert.match(lead.session, /\[redacted\]/);
});

test('the log endpoint never carries a secret, and harmless ids survive', async () => {
  for (const id of [sid, sub]) {
    const r = await request(srv.port, { path: `/api/agents/${id}/log` });
    assert.equal(r.status, 200);
    assertClean(r.body, `log ${id}`);
  }
  const log = await getJson(srv.port, `/api/agents/${sid}/log`);
  const text = JSON.stringify(log.events);
  assert.ok(text.includes(SHA), 'git SHA survives');
  assert.ok(text.includes(UUID), 'UUID survives');
  assert.ok(text.includes('[redacted private key]'));
  // History pages are redacted the same way.
  const page = await getJson(srv.port, `/api/agents/${sid}/log?before=0`);
  assertClean(JSON.stringify(page), 'history');
});

test('the SSE stream never carries a secret', async () => {
  const s = openStream(srv.port);
  try {
    const ev = await s.next((e) => e.type === 'agents');
    assert.ok(ev.data.some((a) => a.id === sid));
    assertClean(JSON.stringify(s.events), 'stream');
  } finally {
    s.close();
  }
});
