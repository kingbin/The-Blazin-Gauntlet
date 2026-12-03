// Shared test helpers: temp fixture dirs, fake registry entries with live pids,
// transcript records, and a real server spawned on a free port.
// Nothing here reads or writes the real ~/.claude directories.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const SERVER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'server.mjs');

/** A fresh workspace: claude dir, sessions dir and a fake HOME, all under os.tmpdir(). */
export async function makeWorkspace() {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'blazedot-test-'));
  const claudeDir = path.join(root, 'projects');
  const sessionsDir = path.join(root, 'sessions');
  const home = path.join(root, 'home');
  await Promise.all([claudeDir, sessionsDir, home].map((d) => fsp.mkdir(d, { recursive: true })));
  return { root, claudeDir, sessionsDir, home };
}

const children = new Set();

/** A long-lived child process whose pid stands in for a running Claude Code. */
export function liveProcess() {
  const child = spawn('sleep', ['600'], { stdio: 'ignore' });
  children.add(child);
  child.on('exit', () => children.delete(child));
  return child;
}

export function killAndWait(child) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    child.once('exit', () => resolve());
    child.kill('SIGKILL');
  });
}

/** Kill every child this process started (sleeps and servers). Safe to call twice. */
export async function cleanup(ws) {
  await Promise.all([...children].map(killAndWait));
  if (ws) await fsp.rm(ws.root, { recursive: true, force: true });
}

// ---------------------------------------------------------------- fixtures

export const iso = (ms) => new Date(ms).toISOString();

export function userPrompt(text, ts = Date.now(), extra = {}) {
  return { type: 'user', timestamp: iso(ts), cwd: '/tmp/fixture-project', gitBranch: 'main', message: { role: 'user', content: text }, ...extra };
}

export function assistantText(text, ts = Date.now(), end = true) {
  return {
    type: 'assistant',
    timestamp: iso(ts),
    message: { role: 'assistant', model: 'claude-test-model', stop_reason: end ? 'end_turn' : null, content: [{ type: 'text', text }] },
  };
}

export function toolUse(id, name, input, ts = Date.now()) {
  return {
    type: 'assistant',
    timestamp: iso(ts),
    message: { role: 'assistant', model: 'claude-test-model', stop_reason: 'tool_use', content: [{ type: 'tool_use', id, name, input }] },
  };
}

export function toolResult(id, text, ts = Date.now()) {
  return { type: 'user', timestamp: iso(ts), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: text }] } };
}

export const jsonl = (records) => records.map((r) => JSON.stringify(r)).join('\n') + '\n';

/** Write <claudeDir>/<project>/<sessionId>.jsonl and return its path. */
export async function writeSession(ws, sessionId, records, project = 'proj') {
  const dir = path.join(ws.claudeDir, project);
  await fsp.mkdir(dir, { recursive: true });
  const file = path.join(dir, `${sessionId}.jsonl`);
  await fsp.writeFile(file, jsonl(records));
  return file;
}

/** Write a subagent transcript and its .meta.json under a session. */
export async function writeSubagent(ws, sessionId, agentId, records, meta, project = 'proj') {
  const dir = path.join(ws.claudeDir, project, sessionId, 'subagents');
  await fsp.mkdir(dir, { recursive: true });
  const file = path.join(dir, `${agentId}.jsonl`);
  await fsp.writeFile(file, jsonl(records));
  if (meta) await fsp.writeFile(path.join(dir, `${agentId}.meta.json`), JSON.stringify(meta));
  return file;
}

/** A registry entry in the fake sessions dir, the way Claude Code writes <pid>.json. */
export async function writeRegistry(ws, { pid, sessionId, fileName = `${pid}.json`, ...rest }) {
  const now = Date.now();
  const entry = { pid, sessionId, cwd: '/tmp/fixture-project', startedAt: now, status: 'idle', updatedAt: now, statusUpdatedAt: now, ...rest };
  const file = path.join(ws.sessionsDir, fileName);
  await fsp.writeFile(file, JSON.stringify(entry));
  return file;
}

export const newId = () => randomUUID();

// ---------------------------------------------------------------- server

function portFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, '127.0.0.1', () => srv.close(() => resolve(true)));
  });
}

/**
 * Spawn the real server on a free port in 4700-4799 (never 4600). Retries another port
 * if a parallel test file grabbed the same one between the check and the listen.
 */
export async function startServer(ws, env = {}) {
  const tried = new Set();
  for (let attempt = 0; attempt < 20; attempt++) {
    let port;
    do port = 4700 + Math.floor(Math.random() * 100);
    while (tried.has(port));
    tried.add(port);
    if (!(await portFree(port))) continue;
    const child = spawn(process.execPath, [SERVER], {
      env: {
        PATH: process.env.PATH,
        HOME: ws.home,
        BLAZEDOT_PORT: String(port),
        BLAZEDOT_CLAUDE_DIR: ws.claudeDir,
        BLAZEDOT_SESSIONS_DIR: ws.sessionsDir,
        ...env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    children.add(child);
    child.on('exit', () => children.delete(child));
    let out = '';
    const ready = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), 10e3);
      const onData = (d) => {
        out += d;
        if (out.includes('The Blazin Gauntlet is open at')) {
          clearTimeout(timer);
          resolve(true);
        }
      };
      child.stdout.on('data', onData);
      child.stderr.on('data', (d) => (out += d));
      child.once('exit', () => {
        clearTimeout(timer);
        resolve(false);
      });
    });
    if (ready) {
      child.stdout.resume();
      child.stderr.resume();
      return { port, child, output: () => out, stop: () => killAndWait(child) };
    }
    await killAndWait(child);
    if (!/is taken/.test(out)) throw new Error(`Server did not start:\n${out}`);
  }
  throw new Error('No free port in 4700-4799');
}

/** A raw HTTP request, so tests control every header (fetch would add or forbid some). */
export function request(port, { method = 'GET', path: p = '/', headers = {}, host = `127.0.0.1:${port}`, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, method, path: p, headers: { host, ...headers }, setHost: false, agent: false },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
      },
    );
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

export async function getJson(port, p) {
  const r = await request(port, { path: p });
  if (r.status !== 200) throw new Error(`${p} -> ${r.status} ${r.body}`);
  return JSON.parse(r.body);
}

/** Poll until fn() returns a truthy value, or fail after timeoutMs. */
export async function waitFor(fn, { timeoutMs = 5000, intervalMs = 100, message = 'condition' } = {}) {
  const until = Date.now() + timeoutMs;
  let last;
  while (Date.now() < until) {
    last = await fn();
    if (last) return last;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out waiting for ${message}`);
}

/** Open the SSE stream (hidden, so the server never polls tmux) and collect parsed events. */
export function openStream(port) {
  const events = [];
  const waiters = [];
  let buf = '';
  const req = http.request({ host: '127.0.0.1', port, path: '/api/stream?visible=0', headers: { host: `127.0.0.1:${port}` }, setHost: false, agent: false });
  const opened = new Promise((resolve, reject) => {
    req.on('response', (res) => {
      res.setEncoding('utf8');
      res.on('data', (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const type = (block.match(/^event: (.*)$/m) || [])[1];
          const data = (block.match(/^data: (.*)$/m) || [])[1];
          if (!type || data === undefined) continue;
          const ev = { type, data: JSON.parse(data), at: Date.now() };
          events.push(ev);
          for (const w of [...waiters]) if (w.pred(ev)) {
            waiters.splice(waiters.indexOf(w), 1);
            w.resolve(ev);
          }
        }
      });
      resolve(res);
    });
    req.on('error', reject);
  });
  req.end();
  return {
    events,
    opened,
    next(pred, timeoutMs = 3000) {
      const hit = events.find(pred);
      if (hit) return Promise.resolve(hit);
      return new Promise((resolve, reject) => {
        const w = { pred, resolve: (ev) => (clearTimeout(timer), resolve(ev)) };
        waiters.push(w);
        const timer = setTimeout(() => {
          const k = waiters.indexOf(w);
          if (k >= 0) {
            waiters.splice(k, 1);
            reject(new Error('Timed out waiting for an SSE event'));
          }
        }, timeoutMs);
      });
    },
    close: () => req.destroy(),
  };
}

export { fs, fsp, path, os };
