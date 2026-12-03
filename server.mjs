#!/usr/bin/env node
// The Blazin Gauntlet: a local pixel office that shows what your Claude Code agents are doing.
//
// It reads the session transcripts Claude Code already writes to ~/.claude/projects
// and serves a page on 127.0.0.1. It never writes to those files, never opens an
// outbound connection, and has no dependencies beyond Node itself.

import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOST = '127.0.0.1'; // fixed on purpose: never listen on a network interface
const PORT = Number(process.env.BLAZEDOT_PORT || 4600);
const ROOT = process.env.BLAZEDOT_CLAUDE_DIR || path.join(os.homedir(), '.claude', 'projects');
const WINDOW_MS = Number(process.env.BLAZEDOT_HOURS || 3) * 3600e3;
const MAX_AGENTS = 24;
const TAIL_BYTES = 4 * 1024 * 1024; // first look at a file reads only its last 4 MB
const HISTORY_BYTES = 2 * 1024 * 1024; // one page of older output for the side panel
const HISTORY_MAX_BYTES = 24 * 1024 * 1024; // widen a page this far to find a line start
const MAX_EVENTS = 600; // per agent, kept in memory for the side panel
const MAX_TEXT = 8000; // characters kept per message or tool result
const SUBAGENT_LINGER_MS = 90e3; // a finished helper stays this long, then walks out
const SCAN_MS = 20e3;
const SESSIONS_DIR = process.env.BLAZEDOT_SESSIONS_DIR || path.join(os.homedir(), '.claude', 'sessions'); // Claude Code's registry of running sessions
const REGISTRY_MS = 5e3;
// A session still open but quiet this long is "closed for the night": listed in the HUD, not drawn on the floor.
const DORMANT_MS = Number(process.env.BLAZEDOT_DORMANT_HOURS || 12) * 3600e3;

// ---------------------------------------------------------------- redaction
//
// Every pattern is compiled once and run once over the text. Specific token formats
// go first; the key=value rules after them skip values that are already masked.

const R = '[redacted]';

// Values beside a secret-ish name that are not secrets: references, types, code.
const NOT_A_VALUE = /^(?:[$%<{[(*=\\]|\[redacted|(?:await|new|null|nil|none|true|false|undefined|string|number|boolean|bool|int|str|function|this|self|required|optional|process\.env|os\.environ|getenv)\b)/i;

function keyValue(m, key, sep, dq, sq, bare) {
  const v = dq ?? sq ?? bare ?? '';
  if (v.length < 4 || NOT_A_VALUE.test(v)) return m;
  if (/token/i.test(key) && /^\d+$/.test(v)) return m; // usage counts like input_tokens: 1234
  return key + sep + m.slice(key.length + sep.length).replace(v, R); // keeps any quotes around it
}

// Long random-looking strings: some letters, some digits, high Shannon entropy,
// and not a UUID or a snake_case/kebab-case identifier.
function looksRandom(v) {
  if (v.length < 20 || !/\d/.test(v) || !/[A-Za-z]/.test(v)) return false;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) return false;
  if (/^[A-Za-z][a-z0-9]*(?:[_.-][A-Za-z0-9]+){2,}$/.test(v)) return false;
  const counts = new Map();
  for (const ch of v) counts.set(ch, (counts.get(ch) || 0) + 1);
  let bits = 0;
  for (const n of counts.values()) bits -= (n / v.length) * Math.log2(n / v.length);
  return bits >= 3.5;
}

const SECRETS = [
  // key blocks, whole or cut off by clipping
  [/-----BEGIN ([A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?)-----[\s\S]*?-----END \1-----/g, '[redacted private key]'],
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[A-Za-z0-9+/=\s:,-]*/g, '[redacted private key]'],
  // vendor token formats
  [/\bsk-ant-[A-Za-z0-9_-]{10,}/g, R], // Anthropic
  [/\bsk-[A-Za-z0-9_-]{20,}/g, R], // OpenAI and similar
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/g, R], // GitHub classic, OAuth, app, refresh
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, R], // GitHub fine-grained
  [/\bglpat-[A-Za-z0-9_-]{20,}/g, R], // GitLab
  [/\bxox[abprse]-[A-Za-z0-9-]{10,}/g, R], // Slack
  [/\bxapp-\d-[A-Za-z0-9-]{10,}/g, R], // Slack app-level
  [/\bhttps:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/_-]{20,}/g, R],
  [/\b[sr]k_(?:live|test)_[A-Za-z0-9]{10,}/g, R], // Stripe secret and restricted
  [/\bwhsec_[A-Za-z0-9]{20,}/g, R], // Stripe webhook secret
  [/\b(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}\b/g, R], // AWS access key id
  [/\bAIza[0-9A-Za-z_-]{30,}/g, R], // Google API key
  [/\bya29\.[0-9A-Za-z_-]{20,}/g, R], // Google OAuth access token
  [/\bGOCSPX-[A-Za-z0-9_-]{20,}/g, R], // Google OAuth client secret
  [/\bnpm_[A-Za-z0-9]{36,}/g, R], // npm
  [/\bpypi-[A-Za-z0-9_-]{50,}/g, R], // PyPI
  [/\bhf_[A-Za-z0-9]{30,}/g, R], // Hugging Face
  [/\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g, R], // SendGrid
  [/\bATATT3[A-Za-z0-9_=-]{20,}/g, R], // Atlassian API token
  [/\bshp(?:at|ss|ca|pa)_[a-fA-F0-9]{32}\b/g, R], // Shopify
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '[redacted jwt]'],
  // HTTP credentials
  [/(\bAuthorization\\?["']?\s*[:=]\s*\\?["']?(?:Basic|Bearer|Token|Bot|Digest|ApiKey)?\s*)[^\s"'\\]{6,}/gi, `$1${R}`],
  [/(\bBearer\s+)[A-Za-z0-9._~+/-]{12,}=*/g, `$1${R}`],
  [/((?:^|-H\s*\\?["']|\\n)\s*(?:Set-)?Cookie:\s*)[^"'\\\n]{8,}/gim, `$1${R}`],
  [/(\/\/[^/\s:@'"]+:)[^@\s/'"]{3,}@/g, `$1${R}@`], // user:pass@host in URLs and DSNs
  // command lines: curl -u user:pass, mysql -pSECRET, sshpass -p SECRET
  [/((?:^|\s)(?:-u|--user)\s+\\?["']?[^\s:"'\\]+:)[^\s"'\\]{3,}/g, `$1${R}`],
  [/(\bmysql\w*\b[^\n|;&]{0,300}?\s-p)(?!\\?["']?\$)(?:\\?"[^"\n]*?\\?"|'[^'\n]*'|[^\s"'\\-][^\s"'\\]*)/g, `$1${R}`],
  [/(\bsshpass\s+-p\s*)(?!\$)[^\s"'\\]+/g, `$1${R}`],
  // NAME=value, "name": "value", name: value, --name=value, Password=value; in DSNs
  [
    /(\b[A-Za-z0-9_.-]*?(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret|credentials?)[A-Za-z0-9_-]*)(\\?["']?\s*(?:=>|:=|=|:)\s*)(?:\\?"([^"\n]{1,300}?)\\?"|\\?'([^'\n]{1,300}?)\\?'|([^\s"'`,;&)\]}<>\\]+))/gi,
    keyValue,
  ],
  // --password secret, --token secret (space-separated flags)
  [/((?:^|\s)--?[A-Za-z0-9-]*(?:password|passwd|secret|token)\s+)(?![-$])[^\s"'\\]{4,}/gi, `$1${R}`],
  // fallback: a random-looking value next to a weaker key name (key, auth, sig, dsn ...)
  [
    /(\b[A-Za-z0-9_.-]*?(?:key|auth|sig|signature|credential|dsn|salt|cert)\\?["']?(?:\s*[:=]\s*|\s+)\\?["']?)([A-Za-z0-9+/_.=-]{20,})/gi,
    (m, pre, v) => (looksRandom(v) ? `${pre}${R}` : m),
  ],
];

function redact(text) {
  let out = text;
  for (const [re, sub] of SECRETS) out = out.replace(re, sub);
  return out;
}

function clip(text, max = MAX_TEXT) {
  const raw = String(text ?? '');
  // Redact a little past the cut so a secret that straddles it is still caught whole.
  const t = redact(raw.length > max + 512 ? raw.slice(0, max + 512) : raw);
  return t.length > max ? `${t.slice(0, max)}\n… (${raw.length - max} more characters)` : t;
}

// ---------------------------------------------------------------- tool meaning

const base = (p) => (typeof p === 'string' ? path.basename(p) : '');
const short = (s, n = 70) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const host = (u) => {
  try {
    return new URL(u).hostname;
  } catch {
    return short(u, 40);
  }
};

function mcpName(name) {
  // mcp__claude_ai_Slack__slack_read_channel -> Slack
  const parts = name.split('__');
  const server = (parts[1] || '').replace(/^claude_ai_/, '').replace(/^plugin_[^_]+_/, '');
  return server.replace(/[_-]+/g, ' ').trim() || 'a tool';
}

// What the agent is doing, where in the office that happens, and which icon floats above it.
function toolMeaning(name, input = {}) {
  const i = input || {};
  switch (name) {
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return { zone: 'desk', icon: 'edit', label: `Editing ${base(i.file_path || i.notebook_path)}` };
    case 'Write':
      return { zone: 'desk', icon: 'edit', label: `Writing ${base(i.file_path)}` };
    case 'Read':
      return { zone: 'library', icon: 'read', label: `Reading ${base(i.file_path)}` };
    case 'Grep':
      return { zone: 'library', icon: 'search', label: `Searching for "${short(i.pattern, 30)}"` };
    case 'Glob':
      return { zone: 'library', icon: 'search', label: `Looking for ${short(i.pattern, 34)}` };
    case 'LSP':
    case 'ToolSearch':
      return { zone: 'library', icon: 'search', label: 'Looking things up' };
    case 'Skill':
      return { zone: 'library', icon: 'read', label: `Reading the ${short(i.skill, 30)} skill` };
    case 'Bash':
      return { zone: 'terminal', icon: 'term', label: `Running: ${short(i.description || i.command, 54)}` };
    case 'BashOutput':
    case 'Monitor':
    case 'KillShell':
    case 'TaskStop':
      return { zone: 'terminal', icon: 'term', label: 'Checking a running command' };
    case 'WebFetch':
      return { zone: 'comms', icon: 'web', label: `Browsing ${host(i.url)}` };
    case 'WebSearch':
      return { zone: 'comms', icon: 'web', label: `Searching the web: ${short(i.query, 40)}` };
    case 'Agent':
    case 'Task':
      return { zone: 'meeting', icon: 'team', label: `Delegating: ${short(i.description, 48)}` };
    case 'Workflow':
      return { zone: 'meeting', icon: 'team', label: 'Coordinating helpers' };
    case 'SendMessage':
      return { zone: 'meeting', icon: 'talk', label: `Messaging ${short(String(i.to || '').replace(/^uds:.*\/(\d+)\.sock$/, 'session $1'), 40)}` };
    case 'TodoWrite':
    case 'TaskCreate':
    case 'TaskUpdate':
    case 'EnterPlanMode':
      return { zone: 'whiteboard', icon: 'plan', label: 'Planning on the whiteboard' };
    case 'ExitPlanMode':
      return { zone: 'reception', icon: 'ask', label: 'Has a plan for you to approve', status: 'question' };
    case 'AskUserQuestion': {
      const q = i.questions?.[0]?.question;
      return { zone: 'reception', icon: 'ask', label: q ? `Asking: ${short(q, 50)}` : 'Has a question for you', status: 'question' };
    }
    default:
      if (name.startsWith('mcp__')) {
        if (/chrome|playwright|browser|devtools/i.test(name)) return { zone: 'comms', icon: 'web', label: 'Driving a browser' };
        return { zone: 'comms', icon: 'comms', label: `Using ${mcpName(name)}` };
      }
      return { zone: 'desk', icon: 'edit', label: `Using ${short(name, 30)}` };
  }
}

// ---------------------------------------------------------------- names

const NAMES = [
  'Ash', 'Ember', 'Cinder', 'Flint', 'Sol', 'Pyra', 'Wick', 'Spark', 'Coal', 'Torch',
  'Kindle', 'Juniper', 'Sage', 'Rowan', 'Birch', 'Hazel', 'Linden', 'Aspen', 'Cedar', 'Maple',
  'Clove', 'Saffron', 'Juno', 'Vesta', 'Ignis', 'Blaise', 'Fern', 'Moss', 'Pip', 'Quill',
];

function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function pickName(id) {
  const taken = new Set([...agents.values()].map((a) => a.name));
  const start = hash(id) % NAMES.length;
  for (let k = 0; k < NAMES.length; k++) {
    const n = NAMES[(start + k) % NAMES.length];
    if (!taken.has(n)) return n;
  }
  return `${NAMES[start]} ${(hash(id) % 90) + 10}`;
}

// ---------------------------------------------------------------- transcripts

/** @type {Map<string, any>} file path -> tracker */
const agents = new Map();
let initialised = false;

const SAFE_ID = /^[A-Za-z0-9_-]{1,80}$/;

function newTracker(file, kind, parentId) {
  const id = path.basename(file, '.jsonl');
  return {
    id: SAFE_ID.test(id) ? id : `x${hash(file).toString(36)}`,
    file,
    kind,
    parentId,
    offset: 0,
    partial: '',
    lineAt: 0, // byte offset where the line being parsed starts
    histStart: 0, // byte offset of the oldest line whose events are still in memory
    events: [],
    pending: new Map(),
    title: '',
    cwd: '',
    branch: '',
    model: '',
    desc: '',
    finished: false,
    lastAt: 0,
    mtime: 0,
    name: '',
    seq: 0,
    peerEvents: [], // messages to and from other sessions: { ref, dir, ts }
  };
}

// Where in the file an event's line starts. A symbol key, so it is never sent to the page.
const OFF = Symbol('line offset');

function push(tr, ev, live) {
  ev.seq = ++tr.seq;
  ev[OFF] = tr.lineAt;
  tr.events.push(ev);
  if (tr.events.length > (tr.cap || MAX_EVENTS)) {
    // Drop whole lines, so paging back from histStart neither skips nor repeats an event.
    let n = tr.events.length - MAX_EVENTS;
    const lost = tr.events[n - 1][OFF];
    while (n < tr.events.length && tr.events[n][OFF] === lost) n++;
    tr.events.splice(0, n);
    tr.histStart = tr.events.length ? tr.events[0][OFF] : lost;
  }
  if (ev.ts > tr.lastAt) tr.lastAt = ev.ts;
  if (live) broadcast('event', { agentId: tr.id, event: ev });
}

function flatten(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((c) => (c?.type === 'text' ? c.text : c?.type === 'image' ? '[image]' : c?.type === 'tool_reference' ? `[loaded ${c.tool_name}]` : ''))
    .filter(Boolean)
    .join('\n');
}

const CROSS = /<cross-session-message\s+([^>]*)>([\s\S]*?)(?:<\/cross-session-message>|$)/;
const attr = (attrs, name) => (attrs.match(new RegExp(`${name}="([^"]*)"`)) || [])[1] || '';

function peerEvent(tr, ev) {
  tr.peerEvents.push(ev);
  if (tr.peerEvents.length > 60) tr.peerEvents.shift();
}

function userText(tr, text, ts, live) {
  const t = String(text || '').trim();
  const cross = t.match(CROSS);
  if (cross) {
    const from = attr(cross[1], 'from');
    const fromName = attr(cross[1], 'from-name');
    peerEvent(tr, { ref: from, name: fromName, dir: 'in', ts });
    push(tr, { kind: 'peer', from: clip(fromName || from, 80), text: clip(cross[2].trim()), ts }, live);
    return;
  }
  if (!t || t.startsWith('<')) return; // system reminders, command caveats, hook output
  if (t.startsWith('[Request interrupted')) {
    tr.pending.clear();
    push(tr, { kind: 'interrupt', text: 'Interrupted', ts }, live);
    return;
  }
  push(tr, { kind: 'prompt', text: clip(t), ts }, live);
}

const CONVERSATION = new Set(['user', 'assistant']); // prompts, replies, tool use, tool results, cross-session messages

function processRecord(tr, o, live) {
  if (o.type === 'ai-title' && typeof o.aiTitle === 'string') {
    tr.title = clip(o.aiTitle, 120);
    return;
  }
  // Allowlist, not denylist: Claude Code keeps adding housekeeping records to idle
  // transcripts (system/away_summary, stop_hook_summary, turn_duration, frame-link, pr-link,
  // tools-used, cost-state, artifact-*, last-prompt, mode, ...), many without a timestamp.
  // None of them is the agent or you doing anything, so only conversation records move the clock.
  if (!CONVERSATION.has(o.type)) return;
  if (typeof o.cwd === 'string') tr.cwd = o.cwd;
  if (typeof o.gitBranch === 'string') tr.branch = o.gitBranch;
  // A record with no timestamp must not look like "just now" either.
  const ts = Date.parse(o.timestamp) || tr.lastAt || Date.now();
  const content = o.message?.content;

  if (o.type === 'assistant') {
    const model = o.message?.model;
    if (typeof model === 'string' && !model.startsWith('<')) tr.model = model;
    if (!Array.isArray(content)) return;
    for (const b of content) {
      if (b?.type === 'text' && b.text?.trim()) {
        push(tr, { kind: 'say', text: clip(b.text), ts, end: o.message?.stop_reason === 'end_turn' }, live);
      } else if (b?.type === 'tool_use') {
        const m = toolMeaning(b.name, b.input);
        const ev = {
          kind: 'tool',
          id: String(b.id),
          name: String(b.name),
          label: clip(m.label, 200),
          zone: m.zone,
          icon: m.icon,
          status: m.status || 'tool',
          input: clip(JSON.stringify(b.input ?? {}, null, 1), 2000),
          ts,
        };
        tr.pending.set(ev.id, ev);
        push(tr, ev, live);
        if (b.name === 'SendMessage' && typeof b.input?.to === 'string') peerEvent(tr, { ref: b.input.to, dir: 'out', ts });
      }
    }
    return;
  }

  // user records: prompts and tool results
  if (o.isMeta || o.sourceToolUseID) return;
  if (typeof content === 'string') return userText(tr, content, ts, live);
  if (!Array.isArray(content)) return;
  for (const b of content) {
    if (b?.type === 'tool_result') {
      const id = String(b.tool_use_id);
      const tool = tr.pending.get(id);
      tr.pending.delete(id);
      push(tr, { kind: 'result', id, name: tool?.name || '', text: clip(flatten(b.content)), error: Boolean(b.is_error), ts }, live);
    } else if (b?.type === 'text') {
      userText(tr, b.text, ts, live);
    }
  }
}

function processLine(tr, line, live) {
  if (!line || line.length > 20e6) return;
  // Skip the big records we never show without paying to parse them.
  if (line.startsWith('{"type":"api-request') || line.startsWith('{"type":"file-history')) return;
  let o;
  try {
    o = JSON.parse(line);
  } catch {
    return;
  }
  processRecord(tr, o, live);
}

async function readNew(tr, size, live) {
  if (size < tr.offset) {
    // The file was replaced or truncated. Start over.
    tr.offset = 0;
    tr.partial = '';
    tr.events = [];
    tr.pending.clear();
  }
  if (size === tr.offset) return;
  let start = tr.offset;
  let skipFirst = false;
  if (start === 0) tr.lineAt = tr.histStart = 0;
  if (start === 0 && size > TAIL_BYTES) {
    start = size - TAIL_BYTES;
    skipFirst = true; // we landed mid-line
  }
  const fh = await fsp.open(tr.file, 'r');
  try {
    const chunk = Buffer.alloc(1024 * 1024);
    let pos = start;
    let decoder = new TextDecoder();
    while (pos < size) {
      const { bytesRead } = await fh.read(chunk, 0, Math.min(chunk.length, size - pos), pos);
      if (!bytesRead) break;
      pos += bytesRead;
      const text = tr.partial + decoder.decode(chunk.subarray(0, bytesRead), { stream: true });
      const lines = text.split('\n');
      tr.partial = lines.pop() ?? '';
      for (let k = 0; k < lines.length; k++) {
        if (skipFirst) {
          // Older output starts at the first whole line; the panel can page back from there.
          skipFirst = false;
          tr.lineAt = tr.histStart = pos - bytesRead + chunk.subarray(0, bytesRead).indexOf(10) + 1;
          continue;
        }
        processLine(tr, lines[k], live);
        tr.lineAt += Buffer.byteLength(lines[k]) + 1;
      }
    }
    tr.offset = pos;
  } finally {
    await fh.close();
  }
}

// One page of older output: the whole lines in the chunk of tr.file that ends at `before`
// (a line start). The path comes from the tracker only. Returns the events, parsed and
// redacted like live ones, and the next cursor (0 once the start of the file is reached).
async function readHistory(tr, before) {
  if (before <= 0) return { events: [], before: 0 };
  const fh = await fsp.open(tr.file, 'r');
  try {
    const { size } = await fh.stat();
    if (before > size) return null;
    let lo = Math.max(0, before - HISTORY_BYTES);
    let buf = Buffer.alloc(before - lo);
    await fh.read(buf, 0, buf.length, lo);
    // The byte before `before` ends a line, so look for a line start strictly inside the chunk.
    let nl = lo > 0 ? buf.subarray(0, -1).indexOf(10) : -1;
    while (lo > 0 && nl < 0 && before - lo < HISTORY_MAX_BYTES) {
      // A single line longer than the page: read further back to find where it starts.
      const more = Math.min(lo, HISTORY_BYTES);
      const head = Buffer.alloc(more);
      await fh.read(head, 0, more, lo - more);
      lo -= more;
      buf = Buffer.concat([head, buf]);
      nl = lo > 0 ? head.indexOf(10) : -1;
    }
    // No line start within the limit: skip the stretch (part of one oversized line, which
    // processLine would drop anyway). The cursor always moves back, so paging ends.
    const first = lo === 0 ? 0 : nl < 0 ? 0 : nl + 1;
    const body = lo > 0 && nl < 0 ? Buffer.alloc(0) : buf.subarray(first);
    const scratch = newTracker(tr.file, tr.kind, tr.parentId);
    scratch.cap = Infinity;
    for (const line of body.toString('utf8').split('\n')) processLine(scratch, line, false);
    for (const ev of scratch.events) delete ev.seq; // live seq numbers belong to the tracker
    return { events: scratch.events, before: lo + first };
  } finally {
    await fh.close();
  }
}

async function readMeta(tr) {
  const metaFile = tr.file.replace(/\.jsonl$/, '.meta.json');
  try {
    const meta = JSON.parse(await fsp.readFile(metaFile, 'utf8'));
    tr.desc = clip(meta.description || meta.agentType || '', 120);
    tr.finished = Boolean(meta.finished);
    tr.background = meta.requestShape === 'background';
  } catch {
    /* no meta file yet */
  }
}

// Where does each transcript live? <root>/<project>/<session>.jsonl and
// <root>/<project>/<session>/subagents/agent-<id>.jsonl
async function listFiles() {
  const out = [];
  let projects = [];
  try {
    projects = await fsp.readdir(ROOT, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const p of projects) {
    if (!p.isDirectory()) continue;
    const dir = path.join(ROOT, p.name);
    let entries = [];
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (e.isFile() && e.name.endsWith('.jsonl')) {
        out.push({ file: path.join(dir, e.name), kind: 'session', parentId: null });
      } else if (e.isDirectory()) {
        const sub = path.join(dir, e.name, 'subagents');
        let subs = [];
        try {
          subs = await fsp.readdir(sub);
        } catch {
          continue;
        }
        for (const s of subs) {
          if (s.endsWith('.jsonl')) out.push({ file: path.join(sub, s), kind: 'subagent', parentId: e.name });
        }
      }
    }
  }
  return out;
}

async function refreshFile(file, kind, parentId, mtimeMs, size, live) {
  let tr = agents.get(file);
  if (!tr) {
    tr = newTracker(file, kind, parentId);
    tr.name = pickName(tr.id);
    agents.set(file, tr);
  }
  tr.mtime = mtimeMs;
  if (kind === 'subagent') await readMeta(tr);
  await readNew(tr, size, live);
}

// A session that is open right now always counts, however long it has been quiet:
// it is on the couch, not gone. Otherwise only transcripts from the last few hours.
function isOpen(f) {
  return f.kind === 'session' && registry.has(path.basename(f.file, '.jsonl'));
}

function wanted(f, st, now) {
  return isOpen(f) || now - st.mtimeMs <= WINDOW_MS;
}

let scanning = false;
let rescan = false;
const dirty = new Set(); // transcript paths fs.watch reported since the last refresh

// Keep the busiest MAX_AGENTS * 2 trackers, the same order the full sweep uses.
function capAgents() {
  if (agents.size <= MAX_AGENTS * 2) return;
  const order = [...agents.values()].sort((a, b) => isOpen(b) - isOpen(a) || b.mtime - a.mtime);
  for (const tr of order.slice(MAX_AGENTS * 2)) agents.delete(tr.file);
}

// Map a path fs.watch reported (relative to ROOT) to a transcript, if it has the layout
// listFiles() expects: <project>/<session>.jsonl, or
// <project>/<session>/subagents/agent-<id>.jsonl (or its .meta.json).
function fromWatchName(name) {
  const parts = String(name).split(path.sep);
  if (parts.some((x) => !x || x === '.' || x === '..')) return null;
  if (parts.length === 2 && parts[1].endsWith('.jsonl')) return { file: path.join(ROOT, ...parts), kind: 'session', parentId: null };
  if (parts.length === 4 && parts[2] === 'subagents') {
    const leaf = parts[3].replace(/\.meta\.json$/, '.jsonl');
    if (leaf.endsWith('.jsonl')) return { file: path.join(ROOT, parts[0], parts[1], 'subagents', leaf), kind: 'subagent', parentId: parts[1] };
  }
  return null;
}

// What a watch event costs: stat and read only the files that changed.
async function refreshDirty() {
  if (scanning) return; // scan() picks the rest up when it finishes
  scanning = true;
  try {
    const now = Date.now();
    await readRegistry();
    const files = [...dirty];
    dirty.clear();
    for (const file of files) {
      const f = fromWatchName(path.relative(ROOT, file));
      if (!f) continue;
      let st;
      try {
        st = await fsp.stat(f.file);
      } catch {
        agents.delete(f.file); // vanished
        continue;
      }
      if (!st.isFile() || (!agents.has(f.file) && !wanted(f, st, now))) continue;
      try {
        await refreshFile(f.file, f.kind, f.parentId, st.mtimeMs, st.size, initialised);
      } catch {
        /* vanished between stat and read; the next event or sweep settles it */
      }
    }
    capAgents();
    publish();
  } finally {
    scanning = false;
    if (rescan) {
      rescan = false;
      queueMicrotask(scan);
    } else if (dirty.size) queueMicrotask(refreshDirty);
  }
}

async function scan() {
  if (scanning) {
    rescan = true;
    return;
  }
  scanning = true;
  try {
    const now = Date.now();
    dirty.clear(); // the sweep below reads every file anyway
    await readRegistry();
    const files = await listFiles();
    const seen = [];
    for (const f of files) {
      try {
        const st = await fsp.stat(f.file);
        if (wanted(f, st, now)) seen.push({ ...f, st });
      } catch {
        /* vanished */
      }
    }
    seen.sort((a, b) => isOpen(b) - isOpen(a) || b.st.mtimeMs - a.st.mtimeMs);
    const keep = new Set();
    for (const f of seen.slice(0, MAX_AGENTS * 2)) {
      keep.add(f.file);
      await refreshFile(f.file, f.kind, f.parentId, f.st.mtimeMs, f.st.size, initialised);
    }
    for (const file of agents.keys()) if (!keep.has(file)) agents.delete(file);
    initialised = true;
    await readRegistry();
    publish();
  } finally {
    scanning = false;
    if (rescan) {
      rescan = false;
      queueMicrotask(scan);
    } else if (dirty.size) queueMicrotask(refreshDirty);
  }
}

// ---------------------------------------------------------------- terminals
//
// Each running Claude Code writes ~/.claude/sessions/<pid>.json with its session id
// and, inside tmux, its pane ("FR:@5.%15"). That is how an agent maps to a terminal.

function run(cmd, args, timeout = 3000) {
  // execFile, never a shell: arguments are passed as-is and cannot run anything else.
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout }, (err, stdout) => resolve(err ? null : String(stdout).trim()));
  });
}

const PANE_ID = /^%\d{1,6}$/;
const TTY = /^\/dev\/tty[A-Za-z0-9]{1,12}$/;

let registry = new Map(); // sessionId -> { pid, pane, panes, label, status, waitingFor, ... }
let registryAvailable = false; // false on systems or versions without ~/.claude/sessions
let registryAt = 0;

async function readRegistry(force = false) {
  if (!force && Date.now() - registryAt < REGISTRY_MS) return registry;
  registryAt = Date.now();
  const out = new Map();
  let files = [];
  try {
    files = (await fsp.readdir(SESSIONS_DIR)).filter((f) => /^\d+\.json$/.test(f));
  } catch {
    registry = out;
    registryAvailable = false;
    return out;
  }
  registryAvailable = true;
  for (const f of files) {
    try {
      const j = JSON.parse(await fsp.readFile(path.join(SESSIONS_DIR, f), 'utf8'));
      const pid = Number(j.pid);
      if (!Number.isInteger(pid) || pid <= 1 || !SAFE_ID.test(String(j.sessionId))) continue;
      try {
        process.kill(pid, 0); // still running?
      } catch {
        continue;
      }
      const m = typeof j.tmux === 'string' ? (j.tmux.match(/(%\d+)$/) || [])[1] || null : null;
      const pane = m && PANE_ID.test(m) ? m : null;
      const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
      const entry = {
        pid,
        pane,
        panes: pane ? [pane] : [],
        label: '',
        name: typeof j.name === 'string' ? clip(j.name, 60) : '',
        socket: typeof j.messagingSocketPath === 'string' ? j.messagingSocketPath : '',
        // Claude Code writes status busy / idle / shell / waiting; while "waiting" it says on
        // what in waitingFor ("permission prompt", "input needed", ...). See needsYou() below.
        status: typeof j.status === 'string' ? j.status.slice(0, 20) : '',
        waitingFor: typeof j.waitingFor === 'string' ? clip(j.waitingFor, 40) : '',
        activeAt: num(j.statusUpdatedAt) || num(j.updatedAt),
        startedAt: Date.parse(j.procStart) || num(j.startedAt),
      };
      // The same session can be live in two processes (resumed in a second terminal).
      // Keep the one used most recently, then the newer process, then the higher pid, so the
      // pick never depends on directory order. Focus matching still accepts either pane.
      const prev = out.get(j.sessionId);
      if (prev) {
        const newer = entry.activeAt - prev.activeAt || entry.startedAt - prev.startedAt || entry.pid - prev.pid;
        const [win, lose] = newer > 0 ? [entry, prev] : [prev, entry];
        win.panes = [...new Set([...win.panes, ...lose.panes])];
        out.set(j.sessionId, win);
        continue;
      }
      out.set(j.sessionId, entry);
    } catch {
      /* half-written file */
    }
  }
  // Friendly pane names, like FR:3.2, in one tmux call.
  if ([...out.values()].some((r) => r.pane)) {
    const panes = await run('tmux', ['list-panes', '-a', '-F', '#{pane_id}\t#{session_name}:#{window_index}.#{pane_index}']);
    const names = new Map((panes || '').split('\n').map((l) => l.split('\t')));
    for (const r of out.values()) if (r.pane) r.label = names.get(r.pane) ? `tmux ${names.get(r.pane)}` : '';
  }
  for (const r of out.values()) if (!r.label) r.label = r.pane ? 'tmux' : 'terminal';
  registry = out;
  return out;
}

function sessionOf(tr) {
  return tr.kind === 'subagent' ? tr.parentId : tr.id;
}

// Is the Claude Code process behind this agent still running? A session that was in the
// registry and left it has ended: it goes home. One never seen there (just starting, or
// run headless) is given the benefit of the doubt while its transcript is fresh.
const FRESH_MS = 90e3;
function isRunning(tr, now) {
  if (!registryAvailable) return true;
  const sid = sessionOf(tr);
  if (registry.has(sid)) {
    tr.seenRunning = true;
    return true;
  }
  if (tr.kind === 'subagent') {
    const parent = [...agents.values()].find((t) => t.id === sid);
    if (parent?.seenRunning) return false;
  }
  return !tr.seenRunning && now - tr.mtime < FRESH_MS;
}

// Bring the terminal that shows `tty` to the front. macOS only; tmux has already switched panes.
// Returns 'tab' when it found and selected the tab, 'app' when it could only bring
// iTerm2 forward, or null. It never launches a terminal app that is not running.
const ITERM_SCRIPT = `on run argv
  set target to item 1 of argv
  tell application id "com.googlecode.iterm2"
    repeat with w in windows
      repeat with t in tabs of w
        repeat with s in sessions of t
          if tty of s is target then
            select w
            tell t to select
            select s
            activate
            return "ok"
          end if
        end repeat
      end repeat
    end repeat
  end tell
  return "none"
end run`;
const TERMINAL_SCRIPT = `on run argv
  set target to item 1 of argv
  tell application id "com.apple.Terminal"
    repeat with w in windows
      repeat with t in tabs of w
        if tty of t is target then
          set selected of t to true
          set index of w to 1
          activate
          return "ok"
        end if
      end repeat
    end repeat
  end tell
  return "none"
end run`;

async function raiseTerminal(tty) {
  if (process.platform !== 'darwin' || !TTY.test(tty)) return null;
  // The tty goes in as an argument (argv), never spliced into the script text.
  const iterm = await run('pgrep', ['-x', 'iTerm2']);
  if (iterm && (await run('osascript', ['-e', ITERM_SCRIPT, tty], 5000)) === 'ok') return 'tab';
  if ((await run('pgrep', ['-x', 'Terminal'])) && (await run('osascript', ['-e', TERMINAL_SCRIPT, tty], 5000)) === 'ok') return 'tab';
  if (iterm && (await run('osascript', ['-e', 'tell application id "com.googlecode.iterm2" to activate'], 5000)) !== null) return 'app';
  return null;
}

let lastFocus = 0;
async function focusAgent(tr) {
  if (Date.now() - lastFocus < 400) return { ok: false, message: 'One moment.' };
  lastFocus = Date.now();
  const reg = (await readRegistry(true)).get(sessionOf(tr));
  if (!reg) return { ok: false, raised: false, message: 'This session is no longer running in a terminal.' };
  let tty = null;
  if (reg.pane) {
    // Values come from Claude Code's own registry and are checked above; nothing comes from the page.
    await run('tmux', ['switch-client', '-t', reg.pane]);
    await run('tmux', ['select-window', '-t', reg.pane]);
    await run('tmux', ['select-pane', '-t', reg.pane]);
    tty = await run('tmux', ['display-message', '-p', '-t', reg.pane, '#{client_tty}']);
  } else {
    // Not in tmux: find the terminal tab by the process's own tty (ps prints e.g. "ttys004").
    const t = await run('ps', ['-o', 'tty=', '-p', String(reg.pid)]);
    if (t && t !== '??' && TTY.test(`/dev/${t}`)) tty = `/dev/${t}`;
  }
  const how = tty ? await raiseTerminal(tty) : null;
  const raised = how === 'tab';
  if (reg.pane) return { ok: true, raised, message: `Switched to ${reg.label}${raised ? '' : '. Bring your terminal forward to see it.'}` };
  if (!tty) return { ok: false, raised: false, message: 'This session has no terminal of its own (it may run in an editor or headless).' };
  if (raised) return { ok: true, raised, message: 'Opened its terminal tab.' };
  if (how === 'app') return { ok: false, raised: false, message: `Brought iTerm2 forward, but could not find the tab on ${tty}.` };
  return { ok: false, raised: false, message: `Could not raise the terminal on ${tty}. Only iTerm2 and Terminal can be brought forward.` };
}

// ---------------------------------------------------------------- summaries

// Is the session stopped on you? A permission prompt leaves nothing in the transcript but
// a tool_use with no result, which looks exactly like a long-running command. Claude Code's
// registry does know: while a dialog blocks the turn it writes status "waiting" plus
// waitingFor ("permission prompt", "sandbox request", "worker request", "goal proposal",
// "input needed" for MCP elicitation, or "dialog open" for a slash-command screen you opened
// yourself, which is not a request). That is the signal. A long Bash stays "busy", so it is
// never flagged. Older Claude Code versions without "waiting" fall back to a guess: the
// registry says idle while a tool call has gone unanswered for a while.
const APPROVAL_GRACE_MS = 10e3;
const WAITING_LABEL = {
  'sandbox request': 'Waiting for you to allow network access',
  'goal proposal': 'Has a goal for you to approve',
  'input needed': 'Waiting for your input',
};
function needsYou(tr, now) {
  if (tr.kind !== 'session') return null; // the prompt shows in the lead's terminal, so the lead asks
  const reg = registry.get(tr.id);
  if (!reg) return null;
  // The tool waiting on you: the lead's newest unanswered call, else one of its helpers'.
  const own = [...tr.pending.values()].filter((p) => p.name !== 'Agent' && p.name !== 'Task');
  let tool = own.at(-1);
  if (!tool) {
    const helperTools = [...agents.values()]
      .filter((h) => h.kind === 'subagent' && h.parentId === tr.id && !h.finished)
      .flatMap((h) => [...h.pending.values()].map((p) => ({ ...p, label: `${p.label} (for ${h.name})` })));
    tool = helperTools.sort((a, b) => a.ts - b.ts).at(-1);
  }
  if (tool?.status === 'question') return null; // AskUserQuestion and plan approval already say so
  let why = null;
  if (reg.status === 'waiting' && reg.waitingFor !== 'dialog open') why = reg.waitingFor || 'permission prompt';
  else if (reg.status === 'idle' && tool && now - tool.ts > APPROVAL_GRACE_MS) why = 'permission prompt';
  if (!why) return null;
  const activity =
    WAITING_LABEL[why] ||
    (why === 'permission prompt' || why === 'worker request'
      ? tool
        ? `Waiting for your approval: ${tool.label}`
        : 'Waiting for your approval'
      : `Waiting for you: ${why}`);
  return { status: 'question', zone: 'reception', icon: 'ask', activity: clip(activity, 200), since: reg.status === 'waiting' ? reg.activeAt || tool?.ts || now : tool.ts, blocked: true };
}

function derive(tr) {
  const asked = needsYou(tr, Date.now());
  if (asked) return asked;
  if (tr.pending.size) {
    const pending = [...tr.pending.values()];
    const t = pending.at(-1);
    const helpers = pending.filter((p) => p.name === 'Agent' || p.name === 'Task').length;
    if (helpers > 1) return { status: 'tool', zone: 'meeting', icon: 'team', activity: `Delegating to ${helpers} helpers`, since: pending[0].ts };
    return { status: t.status, zone: t.zone, icon: t.icon, activity: t.label, since: t.ts };
  }
  const last = tr.events.at(-1);
  if (!last) return { status: 'waiting', zone: 'kitchen', icon: 'cup', activity: 'Just arrived', since: tr.mtime };
  if ((last.kind === 'say' && last.end) || last.kind === 'interrupt') {
    return { status: 'waiting', zone: 'kitchen', icon: 'cup', activity: 'Waiting for you', since: last.ts };
  }
  return { status: 'thinking', zone: 'desk', icon: 'dots', activity: 'Thinking', since: last.ts };
}

// ---------------------------------------------------------------- conversations

const VISIT_MS = 60e3; // a visit lasts this long after the last message
const GAP_MS = 120e3; // silence this long ends one exchange; the next one starts fresh

// Which session does a SendMessage "to", or a message's "from", point at?
function resolvePeer(ref, name) {
  const sock = String(ref || '').replace(/^uds:/, '');
  const pid = Number((sock.match(/(\d+)\.sock$/) || [])[1]);
  for (const [sid, r] of registry) {
    if ((r.socket && r.socket === sock) || (pid && r.pid === pid) || (r.name && (r.name === ref || r.name === name))) return sid;
  }
  return null;
}

// The one who started an exchange walks over; the other hosts.
function conversations(now, sessions) {
  const pairs = new Map();
  for (const tr of sessions) {
    for (const e of tr.peerEvents) {
      if (now - e.ts > GAP_MS + VISIT_MS) continue;
      const other = resolvePeer(e.ref, e.name);
      if (!other || other === tr.id || !sessions.some((t) => t.id === other)) continue;
      const msg = e.dir === 'out' ? { from: tr.id, to: other, ts: e.ts } : { from: other, to: tr.id, ts: e.ts };
      const key = [tr.id, other].sort().join('|');
      if (!pairs.has(key)) pairs.set(key, []);
      pairs.get(key).push(msg);
    }
  }
  const visits = new Map(); // visitor id -> { host, until }
  for (const msgs of pairs.values()) {
    msgs.sort((a, b) => a.ts - b.ts);
    const last = msgs.at(-1);
    if (now - last.ts > VISIT_MS) continue;
    let i = msgs.length - 1;
    while (i > 0 && msgs[i].ts - msgs[i - 1].ts < GAP_MS) i--;
    const visitor = msgs[i].from;
    const host = msgs[i].to;
    const until = last.ts + VISIT_MS;
    if ((visits.get(visitor)?.until || 0) < until) visits.set(visitor, { host, until });
  }
  return visits;
}

function summaries() {
  const now = Date.now();
  const list = [];
  const sessionList = [...agents.values()].filter((t) => t.kind === 'session' && isRunning(t, now));
  const sessions = new Set(sessionList.map((t) => t.id));
  const byId = new Map(sessionList.map((t) => [t.id, t]));
  const visits = conversations(now, sessionList);
  for (const tr of agents.values()) {
    if (tr.kind === 'subagent') {
      if (tr.finished && now - tr.mtime > SUBAGENT_LINGER_MS) continue;
      if (!sessions.has(tr.parentId)) continue;
    }
    if (!tr.events.length && tr.kind === 'session') continue; // a session that has not said anything yet
    if (!isRunning(tr, now)) continue; // ended: the page walks them out the front door
    const d = derive(tr);
    const reg = registry.get(sessionOf(tr));
    // Open for days but untouched: still in the HUD, no longer taking up a spot on the floor.
    // Not while Claude Code says it is working or waiting on you.
    const dormant = tr.kind === 'session' && !d.blocked && reg?.status !== 'busy' && now - (tr.lastAt || tr.mtime) > DORMANT_MS;
    const visit = visits.get(tr.id);
    const hosting = [...visits].filter(([, v]) => v.host === tr.id);
    list.push({
      id: tr.id,
      kind: tr.kind,
      parentId: tr.parentId,
      name: tr.name,
      project: tr.cwd ? path.basename(tr.cwd) : '',
      cwd: tr.cwd,
      branch: tr.branch,
      title: tr.title,
      desc: tr.desc,
      model: tr.model,
      finished: tr.finished,
      background: Boolean(tr.background),
      lastAt: tr.lastAt || tr.mtime,
      mtime: tr.mtime,
      terminal: reg ? reg.label : null,
      session: reg ? reg.name : '',
      visit: visit ? { id: visit.host, name: byId.get(visit.host)?.name || '', until: visit.until } : null,
      hosting: hosting.length ? { names: hosting.map(([v]) => byId.get(v)?.name || ''), until: Math.max(...hosting.map(([, v]) => v.until)) } : null,
      dormant,
      ...d,
    });
  }
  // How many helpers each lead has working right now.
  for (const a of list) {
    if (a.kind === 'session') a.helpers = list.filter((h) => h.kind === 'subagent' && h.parentId === a.id && !h.finished).length;
  }
  list.sort((a, b) => b.lastAt - a.lastAt);
  return list.slice(0, MAX_AGENTS);
}

let lastPublished = '';
function publish() {
  const list = summaries();
  const json = JSON.stringify(list);
  if (json === lastPublished) return;
  lastPublished = json;
  broadcast('agents', list, json);
}

// ---------------------------------------------------------------- watching

let debounce = null;
let debounceFull = false;
function soon(full) {
  if (full) debounceFull = true;
  clearTimeout(debounce);
  debounce = setTimeout(() => {
    const doFull = debounceFull;
    debounceFull = false;
    if (doFull) scan();
    else refreshDirty();
  }, 150);
}

function watch() {
  try {
    fs.watch(ROOT, { recursive: true }, (_e, name) => {
      // No file name (some platforms, or an overflow): fall back to a full sweep.
      if (!name) return soon(true);
      if (!String(name).endsWith('.jsonl') && !String(name).endsWith('.meta.json')) return;
      dirty.add(path.join(ROOT, String(name)));
      soon(false);
    });
  } catch (err) {
    console.warn(`Could not watch ${ROOT} (${err.code}). Checking every 3 seconds instead.`);
    setInterval(scan, 3000);
  }
  // Claude Code adds and removes ~/.claude/sessions/<pid>.json as sessions start and end,
  // and rewrites them while they run. Only a change in which sessions are open needs a sweep
  // (an open session counts however old its transcript is); otherwise republish.
  try {
    let regTimer = null;
    fs.watch(SESSIONS_DIR, () => {
      clearTimeout(regTimer);
      regTimer = setTimeout(async () => {
        const before = [...registry.keys()].sort().join();
        await readRegistry(true);
        if ([...registry.keys()].sort().join() !== before) soon(true);
        else publish();
      }, 150);
    });
  } catch {
    /* no registry here; the sweep below still runs */
  }
  // A slow sweep finds sessions that aged out of the window and helpers that finished.
  setInterval(scan, SCAN_MS);
}

// ---------------------------------------------------------------- http

const clients = new Set();
const visibleClients = new Set(); // pages that are on screen; only they need focus polling

function broadcast(type, data, json) {
  const payload = `event: ${type}\ndata: ${json ?? JSON.stringify(data)}\n\n`;
  for (const res of clients) res.write(payload);
}

const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/office.js': ['office.js', 'text/javascript; charset=utf-8'],
  '/street.js': ['street.js', 'text/javascript; charset=utf-8'],
  '/ufo.js': ['ufo.js', 'text/javascript; charset=utf-8'],
  '/sasquatch.js': ['sasquatch.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
};

const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; " +
    "font-src 'none'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), interest-cohort=()',
  'Cache-Control': 'no-store',
};

const FOCUS_ROUTE = /^\/api\/agents\/[^/]+\/focus$/;
const ALLOWED_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);

function refuse(res, code, why) {
  res.writeHead(code, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(why);
}

function guard(req, res) {
  // DNS rebinding: a page on another site cannot reach us by pointing its name at 127.0.0.1.
  if (!ALLOWED_HOSTS.has(String(req.headers.host || ''))) return refuse(res, 421, 'The Blazin Gauntlet only answers to 127.0.0.1 or localhost.');
  const origin = req.headers.origin;
  if (origin && !ALLOWED_HOSTS.has(origin.replace(/^https?:\/\//, ''))) return refuse(res, 403, 'Cross-origin requests are refused.');
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return refuse(res, 403, 'Cross-site requests are refused.');
  if (req.method === 'POST') {
    // The one action The Blazin Gauntlet takes. Only its own page can ask: the request must come
    // from our origin and carry a custom header, which a cross-site form or image cannot send.
    if (!FOCUS_ROUTE.test(new URL(req.url || '/', 'http://x').pathname)) return refuse(res, 405, 'Not allowed.');
    if (!origin || !ALLOWED_HOSTS.has(origin.replace(/^http:\/\//, ''))) return refuse(res, 403, 'Missing origin.');
    if (req.headers['x-blaze-dot'] !== '1') return refuse(res, 403, 'Missing header.');
    return true;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return refuse(res, 405, 'Not allowed.');
  return true;
}

// A malformed escape (like %E0%A4%A) would throw and take the server down; it is just a bad id.
function decodeId(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return '';
  }
}

function sendJson(res, data) {
  res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  if (guard(req, res) !== true) return;
  const url = new URL(req.url || '/', `http://${req.headers.host}`);
  const p = url.pathname;

  if (STATIC[p]) {
    const [file, type] = STATIC[p];
    try {
      const body = await fsp.readFile(path.join(HERE, 'public', file));
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': type });
      res.end(body);
    } catch {
      refuse(res, 500, 'Missing file.');
    }
    return;
  }

  if (p === '/favicon.ico') {
    res.writeHead(204, SECURITY_HEADERS);
    return res.end();
  }

  if (p === '/api/agents') return sendJson(res, summaries());

  const log = p.match(/^\/api\/agents\/([^/]+)\/log$/);
  if (log) {
    const id = decodeId(log[1]);
    if (!SAFE_ID.test(id)) return refuse(res, 400, 'Bad id.');
    // The id is only ever looked up in memory, never turned into a path.
    const tr = [...agents.values()].find((t) => t.id === id);
    if (!tr) return refuse(res, 404, 'No such agent.');
    if (!url.searchParams.has('before')) return sendJson(res, { id, events: tr.events, before: tr.histStart });
    // Older output: a byte offset no later than where the in-memory events begin.
    const raw = url.searchParams.get('before');
    const before = /^\d{1,15}$/.test(raw) ? Number(raw) : -1;
    if (before < 0 || before > tr.histStart) return refuse(res, 400, 'Bad offset.');
    let page = null;
    try {
      page = await readHistory(tr, before);
    } catch {
      /* the file went away */
    }
    if (!page) return refuse(res, 409, 'That transcript changed. Reopen the panel.');
    return sendJson(res, { id, events: page.events, before: page.before });
  }

  const focus = req.method === 'POST' && p.match(/^\/api\/agents\/([^/]+)\/focus$/);
  if (focus) {
    req.resume();
    const id = decodeId(focus[1]);
    if (!SAFE_ID.test(id)) return refuse(res, 400, 'Bad id.');
    const tr = [...agents.values()].find((t) => t.id === id);
    if (!tr) return refuse(res, 404, 'No such agent.');
    return sendJson(res, await focusAgent(tr));
  }

  if (p === '/api/stream') {
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': 'text/event-stream; charset=utf-8',
      Connection: 'keep-alive',
    });
    res.write(`retry: 2000\nevent: agents\ndata: ${lastPublished || JSON.stringify(summaries())}\n\n`);
    res.write(`event: focus\ndata: ${JSON.stringify(focused)}\n\n`);
    clients.add(res);
    // A hidden tab reconnects with ?visible=0 so the server can stop asking tmux.
    const visible = url.searchParams.get('visible') !== '0';
    if (visible) visibleClients.add(res);
    req.on('close', () => {
      clients.delete(res);
      visibleClients.delete(res);
    });
    if (visible) pollFocus();
    return;
  }

  refuse(res, 404, 'Not found.');
});

// ---------------------------------------------------------------- which pane you are in
//
// While a page is open and visible, ask tmux which pane its most recently used client is
// showing, and tell the page which agent lives there. Only changes are sent.

const FOCUS_POLL_MS = 1500;
let focused = { agentId: null, pane: null };

async function pollFocus() {
  if (!visibleClients.size || polling) return;
  polling = true;
  try {
    const out = await run('tmux', ['list-clients', '-F', '#{client_activity}\t#{pane_id}'], 1500);
    let pane = null;
    let best = -1;
    for (const line of (out || '').split('\n')) {
      const [activity, id] = line.split('\t');
      if (PANE_ID.test(id || '') && Number(activity) > best) {
        best = Number(activity);
        pane = id;
      }
    }
    if (pane === focused.pane) return;
    let agentId = null;
    if (pane) {
      let reg = await readRegistry();
      let hit = [...reg].find(([, r]) => r.panes.includes(pane));
      if (!hit) hit = [...(await readRegistry(true))].find(([, r]) => r.panes.includes(pane));
      if (hit && [...agents.values()].some((t) => t.id === hit[0])) agentId = hit[0];
    }
    focused = { agentId, pane };
    broadcast('focus', focused);
  } finally {
    polling = false;
  }
}
let polling = false;
setInterval(pollFocus, FOCUS_POLL_MS).unref();

// Keep idle SSE connections open through proxies and sleep.
setInterval(() => {
  for (const res of clients) res.write(': still here\n\n');
}, 25e3).unref();

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is taken. Start The Blazin Gauntlet on another one with BLAZEDOT_PORT=4601 npm start`);
  } else {
    console.error(err);
  }
  process.exit(1);
});

// Start only when run directly (node server.mjs, npm start, launchd), not when a test imports it.
function isMain() {
  try {
    return import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1] || '')).href;
  } catch {
    return false;
  }
}

if (isMain()) {
  await scan();
  watch();
  server.listen(PORT, HOST, () => {
    const url = `http://${HOST}:${PORT}`;
    console.log(`The Blazin Gauntlet is open at ${url}`);
    console.log(`Reading ${ROOT} (read-only, sessions from the last ${WINDOW_MS / 3600e3} hours).`);
    console.log('It listens on this computer only and sends nothing anywhere.');
    if (process.argv.includes('--open')) {
      const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open';
      spawn(cmd, [url], { stdio: 'ignore', detached: true }).unref();
    }
  });
}

// For tests: the pure parts, importable without starting the server.
export { redact, clip, looksRandom, toolMeaning, newTracker, processRecord, processLine };
