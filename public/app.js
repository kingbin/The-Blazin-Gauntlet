// The Blazin Gauntlet page: keeps the office in step with the agents, draws it, and runs the HUD and side panel.
import * as O from './office.js';
import { createStreet } from './street.js';
import { UFO, abductionState, drawAbduction } from './ufo.js';
import { SAS, spawnSasquatch, stepSasquatch, agentPace, drawSasquatch } from './sasquatch.js';

const { T, W, H } = O;
const SPEED = 4.2; // tiles per second
const LOUNGE_MS = 5 * 60e3; // waiting this long: move from the kitchen to the couch
const AWAY_MS = 20 * 60e3; // idle this long: asleep on the couch
const STALE_MS = 15 * 60e3; // no new lines this long while "working": treat as idle
const THINK_STALE_MS = 2 * 60e3;
const MAX_LOG = 5000; // past this, live lines push the oldest out (and paging back stops)
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const street = createStreet(reduceMotion); // traffic and the occasional frog
// How a finished agent leaves, picked at random for each one. The numbers are relative weights.
const EXITS = { dance: 5, ufo: 2, chase: 1.5, carry: 1.5 };
const sasquatches = []; // sasquatches on the loose; one outlives its agent when the agent outruns it

const $ = (id) => document.getElementById(id);
const canvas = $('floor');
const ctx = canvas.getContext('2d');
const bg = document.createElement('canvas');
bg.width = W;
bg.height = H;
const night = document.createElement('canvas');
night.width = W;
night.height = H;
let nightOn = false;
let paintedMinute = -1;
let scale = 1;

/** @type {Map<string, any>} id -> summary from the server */
const agents = new Map();
/** @type {Map<string, any>} id -> character on the floor */
const chars = new Map();
let selected = null;
let focusedId = null; // the agent in the tmux pane you are looking at
let hovered = null;
let logEvents = [];
let logBefore = 0; // byte cursor for older output; 0 = the start of the transcript is shown
let firstSnapshot = true; // the first agent list after a page load: everyone is already at work
let nextArrival = 0; // when the next newcomer may step onto the sidewalk (seconds); both sides are as far from the door
let nextLeave = 0; // likewise for people heading out, so a crowd leaving together files out with some room

// Dev aid: open the page with ?debug=1 to reach the characters from the console as window.__blazedot.
if (new URLSearchParams(location.search).has('debug')) window.__blazedot = { chars, agents, street, exit: demoExit, ufo: () => demoExit('ufo') }; // street.spawnFrog() sends a frog; exit('ufo' | 'carry' | 'chase' | 'dance') walks a stand-in out

// ---------------------------------------------------------------- helpers

function dur(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function hashOf(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

// What an agent is doing right now, after time has had its say.
function effective(a, now) {
  if (a.kind === 'subagent' && a.finished) return { zone: 'leaving', icon: 'team', activity: 'Done, heading out', mood: 'leaving' };
  // lastAt only: the file's mtime also moves when Claude Code appends housekeeping records.
  const idle = now - (a.lastAt || a.mtime || 0);
  const idleish = a.status === 'waiting' || (a.status === 'thinking' && idle > THINK_STALE_MS) || idle > STALE_MS;
  // Open but untouched for half a day or more: listed in the HUD, gone from the floor.
  if (a.dormant) return { zone: 'dormant', icon: 'zz', activity: `Dormant, idle for ${idle >= 864e5 ? `${Math.floor(idle / 864e5)}d` : dur(idle)}`, mood: 'dormant' };
  // blocked: Claude Code itself says it is stopped on a prompt, however long ago the tool call was.
  if (a.status === 'question' && (a.blocked || idle < AWAY_MS)) return { zone: 'reception', icon: 'ask', activity: a.activity, mood: 'question' };
  // A lead with helpers working holds a meeting: lead at the head, helpers around the table.
  if (a.kind === 'session' && (a.helpers > 0 || (a.status === 'tool' && a.icon === 'team'))) {
    const n = a.helpers || 0;
    const what = a.status === 'tool' ? a.activity : n ? `Running a meeting with ${n} helper${n === 1 ? '' : 's'}` : a.activity;
    return { zone: 'head', icon: a.status === 'tool' ? a.icon : 'team', activity: what, mood: a.status === 'tool' ? 'tool' : 'thinking' };
  }
  if (a.kind === 'subagent' && agents.has(a.parentId) && !a.finished) {
    const icon = a.status === 'tool' ? a.icon : a.status === 'thinking' ? 'dots' : 'cup';
    return { zone: 'meeting', icon, activity: a.activity, mood: a.status === 'waiting' ? 'thinking' : a.status, leadId: a.parentId };
  }
  const busy = a.status === 'tool' && a.icon !== 'talk';
  if (a.visit && now < a.visit.until && !busy && agents.has(a.visit.id)) {
    return { zone: 'visit', visitId: a.visit.id, icon: 'talk', activity: `Talking with ${a.visit.name}`, mood: 'talking' };
  }
  if (a.hosting && now < a.hosting.until && !busy) {
    const base = idleish ? { zone: 'kitchen' } : { zone: a.zone };
    return { ...base, icon: 'talk', activity: `Talking with ${a.hosting.names.join(' and ')}`, mood: 'talking' };
  }
  if (idleish) {
    if (idle > AWAY_MS) return { zone: 'lounge', icon: 'zz', activity: `Away, idle for ${dur(idle)}`, mood: 'away', sleep: true };
    if (idle > LOUNGE_MS) return { zone: 'lounge', icon: 'cup', activity: `Waiting for you (${dur(idle)})`, mood: 'waiting' };
    return { zone: 'kitchen', icon: 'cup', activity: 'Waiting for you', mood: 'waiting' };
  }
  return { zone: a.zone, icon: a.icon, activity: a.activity, mood: a.status };
}

// ---------------------------------------------------------------- characters and spots

// Everyone lives off to one side of the street, and uses the same side to come and go.
// Debug only (?debug=1): a stand-in agent walks out of the lobby by the exit you name.
function demoExit(kind, name = 'DEMO') {
  const id = `demo-${Date.now()}`;
  const ch = makeChar({ id, name });
  Object.assign(ch, { x: sideOf(id) ? 24 : 23, y: O.FRONT_WALL_Y - 2, alpha: 1, placeNext: false, wait: 0 });
  chars.set(id, ch);
  goHome(ch, kind);
  return id;
}

function pickExit() {
  let roll = Math.random() * Object.values(EXITS).reduce((a, b) => a + b, 0);
  for (const [kind, w] of Object.entries(EXITS)) if ((roll -= w) < 0) return kind;
  return 'dance';
}

function sideOf(id) {
  return hashOf(id) % 2;
}

// Helpers wear their lead's shirt, so you can tell whose team they are on at a glance.
// They skip costumes: a robe or cloak would hide the team colour.
function lookOf(a) {
  const own = O.lookFor(a.id);
  if (a.kind !== 'subagent' || !a.parentId) return own;
  const lead = O.lookFor(a.parentId);
  return { ...own, t: lead.t, d: lead.d, costume: null };
}

function makeChar(a) {
  const side = sideOf(a.id);
  // After a reload everyone simply appears at their spot; later arrivals walk in one by one.
  const t = performance.now() / 1000;
  const wait = firstSnapshot || reduceMotion ? 0 : Math.max(0, nextArrival - t);
  if (!firstSnapshot) nextArrival = t + wait + 0.8;
  return {
    id: a.id,
    name: a.name,
    look: lookOf(a),
    x: O.STREET.off[side],
    y: O.STREET.lanes[side],
    path: [],
    face: 'up',
    spot: null,
    home: null,
    alpha: firstSnapshot ? 0 : 1,
    placeNext: firstSnapshot, // teleport to the first spot instead of walking there
    wait, // seconds to hold off-screen before walking in
    leaving: false,
    walking: false,
    eff: null,
    nextWander: 0,
    wanderPick: false,
  };
}

// Out the front door, down the path, and off along the sidewalk.
function goHome(ch, forceExit) {
  ch.leaving = true;
  ch.spot = null;
  if (ch.placeNext || ch.wait > 0) {
    chars.delete(ch.id); // never made it onto the floor
    return;
  }
  if (reduceMotion) {
    ch.path = [];
    ch.alpha = 0;
    return;
  }
  const side = sideOf(ch.id);
  const lane = O.STREET.lanes[side];
  const edge = O.STREET.edges[side];
  if (ch.y >= lane - 0.5 && !ch.danced) {
    // Still out on the sidewalk (they only just arrived): no party, just turn around.
    ch.danced = true;
    ch.path = O.findPath(ch.x, ch.y, edge, lane);
  } else {
    // Down the front path to the sidewalk (not across the lawn), along to a dance spot, then home.
    const door = side === 0 ? 23 : 24;
    ch.danceAt = danceSpot(ch, side, lane);
    ch.exit = forceExit || pickExit();
    // The sasquatch needs a stretch of sidewalk ahead of the agent to catch them in; short of that, it just chases.
    if (ch.exit === 'carry' && Math.abs(ch.danceAt - edge) < SAS.minRun) ch.exit = 'chase';
    ch.path = [...O.findPath(ch.x, ch.y, door, lane), ...O.findPath(door, lane, ch.danceAt, lane), ...O.findPath(ch.danceAt, lane, edge, lane)];
  }
  ch.path.push({ x: O.STREET.off[side], y: lane });
  const t = performance.now() / 1000;
  ch.wait = Math.max(0, nextLeave - t);
  nextLeave = t + ch.wait + 0.5;
}

// A patch of sidewalk to dance on: off the front path, toward home, clear of anyone else dancing.
function danceSpot(ch, side, lane) {
  const dir = side === 0 ? -1 : 1;
  const door = dir < 0 ? 23 : 24;
  const others = [...chars.values()].filter((c) => c !== ch && c.leaving && c.danceAt !== undefined && (c.dance || !c.danced)).map((c) => c.danceAt);
  for (const k of [3, 6, 9, 12, 15]) {
    const x = door + dir * k;
    if (x <= 1 || x >= O.STREET.edges[1] - 1) break;
    if (O.walkable(x, lane) && others.every((o) => Math.abs(o - x) >= 3)) return x;
  }
  return door + dir * 3;
}

// Or they don't get to walk home: a flying saucer beams them up (see ufo.js),
// or a sasquatch gives chase (see sasquatch.js).
function startAbduction(ch, now) {
  ch.danced = true;
  ch.path = [];
  ch.face = 'down';
  ch.abduct = { t0: now, dir: Math.random() < 0.5 ? -1 : 1 };
}

// Once they are out on the sidewalk, everyone celebrates the end of the day.
const DANCES = { moonwalk: 3.4, cheer: 2.2, spin: 2.4, disco: 2.6, robot: 3, pogo: 2.6, shimmy: 2.8 };
const FACES = ['down', 'right', 'up', 'left'];

function startExit(ch, now) {
  if (ch.exit === 'ufo') startAbduction(ch, now);
  else if (ch.exit === 'chase' || ch.exit === 'carry') ch.danced = true; // no dancing: wait for it to show up
  else startDance(ch, now);
}

function startDance(ch, now) {
  ch.danced = true;
  const kinds = Object.keys(DANCES);
  const kind = kinds[Math.floor(Math.random() * kinds.length)];
  ch.dance = { kind, t0: now, until: now + DANCES[kind] };
}

// How a dancer looks this frame: which way they face, their arms and how high they hop.
function dancePose(ch, t) {
  const d = ch.dance;
  const el = t - d.t0;
  switch (d.kind) {
    case 'moonwalk':
      return { pose: 'walk', face: ch.face, frame: Math.floor(t * 4) % 2 };
    case 'cheer':
      return { pose: 'stand', face: 'down', arms: 'up', lift: Math.round(Math.abs(Math.sin(el * 7)) * 3) };
    case 'spin':
      return el < 1.7
        ? { pose: 'stand', face: FACES[Math.floor(el * 9) % 4] }
        : { pose: 'stand', face: 'down', arms: 'up', lift: 1 };
    case 'disco': {
      const beat = Math.floor(el * 2.5) % 2;
      return { pose: 'stand', face: 'down', arms: beat ? 'left' : 'right', lift: beat };
    }
    case 'robot': {
      // stiff quarter turns, one arm up at a time, no bounce at all
      const beat = Math.floor(el * 2.2);
      return { pose: 'stand', face: ['down', 'right', 'down', 'left'][beat % 4], arms: beat % 2 ? 'left' : 'right' };
    }
    case 'pogo':
      // both arms up, bouncing high and often
      return { pose: 'stand', face: 'down', arms: 'up', lift: Math.round(Math.abs(Math.sin(el * 10)) * 5) };
    case 'shimmy': {
      // swaying from side to side, arms swapping with each sway
      const sway = Math.floor(el * 4) % 2;
      return { pose: 'stand', face: sway ? 'right' : 'left', arms: sway ? 'left' : 'right', lift: sway };
    }
  }
  return null;
}

const CONFETTI = ['#ff5f3a', '#ffc15e', '#74e3b5', '#6fb7ff', '#f2ead8'];
function drawConfetti(ch, cx, top, t) {
  const el = t - ch.dance.t0;
  for (let k = 0; k < 9; k++) {
    const x = cx + (((k * 37) % 17) - 8) + Math.round(Math.sin(el * 3 + k) * 2);
    const y = top - 12 + ((el * 16 + k * 5) % 18);
    ctx.fillStyle = CONFETTI[k % CONFETTI.length];
    ctx.fillRect(Math.round(x), Math.round(y), 1, k % 3 ? 1 : 2);
  }
}

function freeSpot(zone, taken, seed, random) {
  const list = O.SPOTS[zone] || [];
  const free = list.filter((s) => !taken.has(s.key));
  if (!free.length) return null;
  if (random) return free[Math.floor(Math.random() * free.length)];
  return free[seed % free.length];
}

// When a zone is full, stand somewhere open in the same room.
const ZONE_ROOM = { desk: 'desks', library: 'library', terminal: 'servers', comms: 'lobby', reception: 'lobby', kitchen: 'kitchen', lounge: 'kitchen', whiteboard: 'meeting', meeting: 'meeting' };
function overflowSpot(zone, taken, seed) {
  const room = O.ROOMS.find((r) => r.key === ZONE_ROOM[zone]) || O.ROOMS[4];
  const open = [];
  for (let y = room.y0 + 1; y <= room.y1; y++) {
    for (let x = room.x0; x <= room.x1; x++) {
      const key = `free:${x},${y}`;
      if (O.walkable(x, y) && !taken.has(key)) open.push({ zone, x, y, face: 'down', pose: 'stand', key });
    }
  }
  return open.length ? open[seed % open.length] : { zone, x: room.x0 + 1, y: room.y0 + 1, face: 'down', pose: 'stand', key: `free:${seed}` };
}

function moveTo(ch, s) {
  ch.spot = s;
  if (reduceMotion || ch.placeNext) {
    ch.placeNext = false;
    ch.x = s.x;
    ch.y = s.y;
    ch.path = [];
  } else {
    ch.path = O.findPath(ch.x, ch.y, s.x, s.y);
  }
}

function assign(now) {
  // Add newcomers, mark the departed.
  // Dormant sessions stay off the floor; one that dozes off while here walks home.
  for (const a of agents.values()) if (!chars.has(a.id) && !a.dormant) chars.set(a.id, makeChar(a));
  for (const ch of chars.values()) {
    if ((!agents.has(ch.id) || agents.get(ch.id).dormant) && !ch.leaving) goHome(ch);
    else if (agents.has(ch.id)) ch.name = agents.get(ch.id).name;
  }

  const live = [...chars.values()].filter((c) => !c.leaving).sort((a, b) => (a.id < b.id ? -1 : 1));

  // Everyone keeps the same desk for the day.
  const homes = new Set(live.map((c) => c.home).filter((h) => h !== null));
  for (const ch of live) {
    if (ch.home !== null) continue;
    for (let i = 0; i < O.SPOTS.desk.length; i++) {
      if (!homes.has(i)) {
        ch.home = i;
        homes.add(i);
        break;
      }
    }
    if (ch.home === null) ch.home = -1;
  }

  const taken = new Set();
  for (const ch of live) {
    const a = agents.get(ch.id);
    ch.eff = effective(a, now);
    // Thinking between two tool calls: stay where the work is instead of pacing back to the desk.
    if (ch.eff.mood === 'tool') ch.lastWork = { zone: ch.eff.zone, at: now };
    else if (ch.eff.mood === 'thinking' && ch.lastWork && now - ch.lastWork.at < 20e3) ch.eff = { ...ch.eff, zone: ch.lastWork.zone };
    if (ch.eff.zone === 'leaving') continue;
    // A desk is reserved for its owner even while they are elsewhere.
    if (ch.home >= 0) taken.add(O.SPOTS.desk[ch.home].key);
  }

  // Pass 1: stay put if you are already in the right place.
  const needs = [];
  const visitors = [];
  for (const ch of live) {
    const z = ch.eff.zone;
    if (z === 'visit') {
      visitors.push(ch);
      continue;
    }
    if (z === 'leaving') {
      if (!ch.leaving) goHome(ch);
      continue;
    }
    if (z === 'desk' && ch.home >= 0) {
      const s = O.SPOTS.desk[ch.home];
      if (ch.spot?.key !== s.key) moveTo(ch, s);
      continue;
    }
    const wander = (z === 'kitchen' || z === 'lounge') && !ch.eff.sleep && now > ch.nextWander && ch.spot?.zone === z && !ch.path.length;
    if (ch.spot && ch.spot.zone === z && !taken.has(ch.spot.key) && !wander) {
      taken.add(ch.spot.key);
    } else {
      if (wander) ch.wanderPick = true;
      needs.push(ch);
    }
  }
  // Pass 2: find a new place for everyone else. Leads take their seats before helpers choose.
  needs.sort((p, q) => (p.eff.zone === 'head' ? 0 : 1) - (q.eff.zone === 'head' ? 0 : 1));
  for (const ch of needs) {
    const z = ch.eff.zone;
    const seed = hashOf(ch.id);
    const lead = ch.eff.leadId && chars.get(ch.eff.leadId);
    const near = lead?.spot?.zone === 'head' ? lead.spot : null;
    let s = null;
    if (near) {
      // the free chair closest to your lead's end of the table
      const free = O.SPOTS.meeting.filter((p) => !taken.has(p.key));
      free.sort((p, q) => Math.hypot(p.x - near.x, p.y - near.y) - Math.hypot(q.x - near.x, q.y - near.y));
      s = free[0] || null;
    }
    s = s || freeSpot(z, taken, seed, ch.wanderPick) || overflowSpot(z, taken, seed);
    ch.wanderPick = false;
    ch.nextWander = now + 15e3 + Math.random() * 30e3;
    taken.add(s.key);
    if (ch.spot?.key !== s.key) moveTo(ch, s);
  }
  // Pass 3: visitors stand next to whoever they are talking with, facing them.
  for (const ch of visitors) {
    const host = chars.get(ch.eff.visitId);
    const at = host && !host.leaving ? host.spot || { x: host.x, y: host.y } : null;
    if (!at) continue;
    if (ch.spot?.zone === 'visit' && ch.spot.host === host.id && ch.spot.hostKey === (host.spot?.key || '') && !taken.has(ch.spot.key)) {
      taken.add(ch.spot.key);
      continue;
    }
    const hx = Math.round(at.x);
    const hy = Math.round(at.y);
    let best = null;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [1, 1], [-1, 1], [0, -1], [2, 0], [-2, 0], [0, 2]]) {
      const x = hx + dx;
      const y = hy + dy;
      const key = `visit:${x},${y}`;
      if (!O.walkable(x, y) || taken.has(key)) continue;
      const face = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'left' : 'right') : dy > 0 ? 'up' : 'down';
      best = { zone: 'visit', x, y, face, pose: 'stand', key, host: host.id, hostKey: host.spot?.key || '' };
      break;
    }
    if (!best) continue;
    taken.add(best.key);
    moveTo(ch, best);
  }
}

function step(dt) {
  const now = performance.now() / 1000;
  for (const ch of [...chars.values()]) {
    if (ch.abduct) {
      ch.walking = false;
      if (now - ch.abduct.t0 >= UFO.gone) chars.delete(ch.id);
      continue;
    }
    if (ch.carried) {
      ch.walking = false; // over a sasquatch's shoulder; its walk off screen removes them
      continue;
    }
    let pace = 1;
    let moonwalk = false;
    if (ch.leaving && !reduceMotion) {
      const lane = O.STREET.lanes[sideOf(ch.id)];
      if (!ch.sas && !ch.danced && ch.danceAt !== undefined && ch.y === lane && (ch.exit === 'chase' || ch.exit === 'carry')) {
        // Out on the sidewalk: something big is coming up from behind.
        ch.sas = spawnSasquatch(ch.exit, sideOf(ch.id) ? 1 : -1, ch);
        sasquatches.push(ch.sas);
      }
      if (!ch.danced && ch.path.length && ch.y === lane && ch.x === ch.danceAt) startExit(ch, now);
      if (ch.sas) pace = agentPace(ch.sas, ch);
      if (ch.dance && now >= ch.dance.until) ch.dance = null;
      if (ch.dance) {
        if (ch.dance.kind === 'moonwalk') {
          pace = 0.45; // glide backwards down the sidewalk
          moonwalk = true;
        } else {
          pace = 0; // stop and dance on the spot
        }
      }
    }
    if (ch.leaving) {
      if (!ch.path.length) {
        ch.alpha -= reduceMotion ? 1 : dt * 3;
        if (ch.alpha <= 0) chars.delete(ch.id);
      }
    } else if (ch.alpha < 1) {
      ch.alpha = Math.min(1, ch.alpha + dt * 2);
    }
    ch.walking = false;
    // Walking past someone dancing on your lane (coming or going): step toward the curb and pass in front.
    const lane = O.STREET.lanes[sideOf(ch.id)];
    const passing = !ch.dance && ch.y === lane && [...chars.values()].some((o) => o.dance && o.y === lane && Math.abs(o.x - ch.x) < 1.5);
    ch.dodge = Math.max(0, Math.min(5, (ch.dodge || 0) + (passing ? 30 : -30) * dt));
    if (ch.wait > 0) {
      ch.wait -= dt; // waiting their turn (off-screen, or at their spot before heading out)
      continue;
    }
    let budget = SPEED * dt * pace;
    while (ch.path.length && budget > 0) {
      const n = ch.path[0];
      const dx = n.x - ch.x;
      const dy = n.y - ch.y;
      const dist = Math.hypot(dx, dy);
      if (Math.abs(dx) > Math.abs(dy)) ch.face = (dx > 0) !== moonwalk ? 'right' : 'left';
      else if (dist > 0) ch.face = dy > 0 ? 'down' : 'up';
      ch.walking = true;
      if (dist <= budget) {
        ch.x = n.x;
        ch.y = n.y;
        ch.path.shift();
        budget -= dist;
        if (ch.leaving && !ch.danced && ch.x === ch.danceAt && ch.y === O.STREET.lanes[sideOf(ch.id)]) break; // stop on the dance spot
      } else {
        ch.x += (dx / dist) * budget;
        ch.y += (dy / dist) * budget;
        budget = 0;
      }
    }
    if (!ch.path.length && ch.spot) ch.face = ch.spot.face;
  }
  for (let i = sasquatches.length - 1; i >= 0; i--) {
    const s = sasquatches[i];
    const here = chars.get(s.ch.id) === s.ch;
    if (stepSasquatch(s, dt, here || s.ch.carried)) {
      if (s.ch.carried) chars.delete(s.ch.id); // carried off the edge of the screen
      s.ch.sas = null;
      sasquatches.splice(i, 1);
    } else if (!here && !s.ch.carried && s.phase === 'approach' && s.mode === 'carry') s.mode = 'chase'; // nobody left to catch
  }
}

// ---------------------------------------------------------------- drawing

function resize() {
  const wrap = canvas.parentElement;
  const dpr = window.devicePixelRatio || 1;
  const fit = Math.min(wrap.clientWidth / W, wrap.clientHeight / H);
  // Whole-number scaling keeps every pixel square. Below 1x, let CSS shrink it.
  scale = Math.max(1, Math.floor(fit * dpr));
  canvas.width = W * scale;
  canvas.height = H * scale;
  const cssScale = fit >= 1 / dpr ? scale / dpr : fit;
  canvas.style.width = `${Math.floor(W * Math.min(cssScale, fit))}px`;
  canvas.style.height = `${Math.floor(H * Math.min(cssScale, fit))}px`;
}

let tagRects = [];
function nameTag(name, cx, y, on, here) {
  const w = O.textWidth(name) + 4;
  const x = Math.round(cx - w / 2);
  // Two people side by side: drop the later tag below the first instead of overlapping.
  for (let k = 0; k < 3 && tagRects.some((r) => x < r.x + r.w + 1 && r.x < x + w + 1 && Math.abs(r.y - y) < 8); k++) y += 8;
  tagRects.push({ x, y, w });
  ctx.fillStyle = on ? O.C.ember : here ? O.C.amber : 'rgba(16,23,42,0.82)';
  ctx.fillRect(x, y, w, 7);
  O.drawText(ctx, name, x + 2, y + 1, on || here ? O.C.inkDeep : O.C.paper);
}

// Where a sasquatch's feet are: on the same strip of sidewalk as its agent.
function sasquatchFeetY(s) {
  const lane = O.STREET.lanes[s.dir < 0 ? 0 : 1];
  return lane * T + 14 + Math.round(laneShift(s.ch));
}

// A small, steady offset (px) within the sidewalk lane: a step toward the curb for people heading home.
function laneShift(ch) {
  return ((hashOf(ch.id) >>> 5) % 3) - 1 + (ch.leaving ? 2 : -1);
}

// People on the move (or out on the sidewalk) whose bubble and name tag would sit on top of
// someone else's: only the one nearest the front keeps theirs.
function streetCrowd(drawn) {
  const out = drawn.filter((d) => (d.ch.walking || d.ch.y > O.OUTSIDE_Y + 0.5) && d.ch.alpha >= 0.5).sort((p, q) => q.feetY - p.feetY || (p.ch.id < q.ch.id ? 1 : -1));
  const shown = [];
  const hide = new Set();
  for (const d of out) {
    const w = Math.max(14, O.textWidth(d.ch.name) + 4);
    const y0 = d.ch.leaving ? d.feetY : d.top - 14; // leavers have no bubble
    const y1 = d.feetY + 10;
    if (shown.some((e) => Math.abs(e.cx - d.cx) * 2 < w + e.w + 2 && y0 < e.y1 && e.y0 < y1)) hide.add(d.ch);
    else shown.push({ cx: d.cx, w, y0, y1 });
  }
  return hide;
}

function frame(ts) {
  const t = ts / 1000;
  const date = new Date();
  const minute = date.getHours() * 60 + date.getMinutes();
  if (minute !== paintedMinute) {
    paintedMinute = minute;
    O.renderBackground(bg.getContext('2d'), date);
    nightOn = O.renderNight(night.getContext('2d'), date);
  }

  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(bg, 0, 0);

  const screens = new Map();
  let busyTerminals = false;
  let coffee = false;
  for (const ch of chars.values()) {
    if (ch.leaving || ch.walking || !ch.spot || !ch.eff) continue;
    if (ch.spot.screenKey) {
      const busy = ch.eff.mood === 'tool' && (ch.eff.icon === 'edit' || ch.eff.icon === 'term');
      screens.set(ch.spot.screenKey, busy ? 'typing' : 'on');
    }
    if (ch.eff.zone === 'terminal' && ch.eff.mood === 'tool') busyTerminals = true;
    if (ch.spot.coffee) coffee = true;
  }

  const order = [...chars.values()].sort((a, b) => a.y + (a.dodge || 0) / T - (b.y + (b.dodge || 0) / T));
  const drawn = [];
  for (const ch of order) {
    if (ch.carried) continue; // drawn with the sasquatch
    const cx = ch.x * T + 8;
    // On the sidewalk, spread people a little across the lane so passers-by don't stack exactly.
    const feetY = ch.y * T + 14 + Math.round(laneShift(ch) * Math.min(1, Math.max(0, ch.y - (O.OUTSIDE_Y + 0.5))) + (ch.dodge || 0));
    const atSpot = !ch.walking && ch.spot;
    const pose = ch.walking || !atSpot ? (ch.walking ? 'walk' : 'stand') : ch.spot.pose;
    const typing = atSpot && ch.eff?.mood === 'tool' && (ch.eff.icon === 'edit' || ch.eff.icon === 'term') && pose === 'sit';
    const f = reduceMotion ? 0 : ch.walking ? Math.floor(t * 8) % 2 : typing ? Math.floor(t * 6) % 2 : 0;
    let dance = ch.dance ? dancePose(ch, t) : null;
    let alpha = ch.alpha;
    let lifted = feetY;
    if (ch.abduct) {
      const s = abductionState({ cx, feetY, dir: ch.abduct.dir }, t - ch.abduct.t0, t);
      lifted = feetY - s.rise;
      alpha = s.alpha;
      dance = { face: 'down', pose: 'stand', arms: s.shocked ? 'up' : undefined, lift: s.zapping ? Math.floor(Math.random() * 2) : 0 };
    }
    if (ch.id === focusedId && !ch.leaving) {
      // A soft amber spotlight on the floor under whoever is in your current tmux pane.
      ctx.fillStyle = 'rgba(255,193,94,0.35)';
      ctx.fillRect(Math.round(cx - 9), Math.round(feetY) - 1, 18, 5);
      ctx.fillRect(Math.round(cx - 7), Math.round(feetY) - 2, 14, 7);
    }
    if (ch.id === selected) {
      ctx.fillStyle = O.C.ember;
      ctx.fillRect(Math.round(cx - 7), Math.round(feetY) + 1, 14, 1);
      ctx.fillRect(Math.round(cx - 6), Math.round(feetY) + 2, 12, 1);
    }
    const top = O.drawPerson(ctx, ch.look, cx, lifted, {
      face: dance?.face || ch.face,
      pose: dance?.pose || pose,
      frame: dance ? dance.frame || 0 : f,
      arms: dance?.arms,
      t: reduceMotion ? 0 : t,
      lift: dance?.lift,
      typing,
      sleep: atSpot && ch.eff?.sleep,
      alpha,
      helper: agents.get(ch.id)?.kind === 'subagent' ? (agents.get(ch.id).background ? 'background' : 'foreground') : false,
    });
    drawn.push({ ch, cx, feetY, top, lifted });
  }

  street.draw(ctx, t);
  if (nightOn) {
    ctx.drawImage(night, 0, 0);
    street.drawLights(ctx);
  }
  for (const { ch, cx, feetY } of drawn) if (ch.abduct) drawAbduction(ctx, { cx, feetY, dir: ch.abduct.dir }, t - ch.abduct.t0, t);
  for (const s of sasquatches) drawSasquatch(ctx, s, sasquatchFeetY(s), t);
  O.drawLive(ctx, t, screens, busyTerminals, coffee, date);
  for (const { ch, cx, top } of drawn) if (ch.dance && ch.dance.kind !== 'moonwalk') drawConfetti(ch, cx, top, t);

  tagRects = [];
  const crowd = streetCrowd(drawn);
  for (const { ch, cx, feetY, top } of drawn) {
    if (ch.alpha < 0.5 || crowd.has(ch)) continue;
    const a = agents.get(ch.id);
    if (ch.abduct && t - ch.abduct.t0 > UFO.field) continue; // inside the force field now
    if (ch.sas?.panic) O.drawText(ctx, '!', cx - 1, top - 8, O.C.ember, 2);
    if (ch.leaving) {
      nameTag(ch.name, cx, Math.round(feetY) + 3, false); // no bubble: they are off the clock
      continue;
    }
    if (ch.id === focusedId) {
      // and a bobbing arrow above their bubble
      const bob = reduceMotion ? 0 : Math.round(Math.sin(t * 5) * 1.5);
      const ax = Math.round(cx);
      const ay = Math.round(top) - 22 + bob;
      ctx.fillStyle = O.C.inkDeep;
      ctx.fillRect(ax - 4, ay - 1, 9, 1);
      ctx.fillStyle = O.C.amber;
      for (let k = 0; k < 4; k++) ctx.fillRect(ax - 3 + k, ay + k, 7 - k * 2, 1);
    }
    if (ch.eff) {
      if (ch.eff.sleep && !ch.walking && !reduceMotion) {
        const k = (t * 0.8) % 1;
        O.drawText(ctx, 'z', cx + 4 + k * 4, top - 4 - k * 8, 'rgba(232,236,255,0.85)');
      } else {
        O.drawBubble(ctx, ch.walking ? 'dots' : ch.eff.icon, cx, top - 1, ch.walking ? 0.99 : t);
      }
    }
    if (a) nameTag(a.name, cx, Math.round(feetY) + 3, ch.id === selected || ch.id === hovered, ch.id === focusedId);
  }

  requestAnimationFrame(frameLoop);
}

let last = 0;
function frameLoop(ts) {
  const dt = Math.min(0.1, (ts - last) / 1000 || 0);
  last = ts;
  step(dt);
  street.step(dt);
  frame(ts);
}

// ---------------------------------------------------------------- pointer

function hit(e) {
  const rect = canvas.getBoundingClientRect();
  const lx = ((e.clientX - rect.left) / rect.width) * W;
  const ly = ((e.clientY - rect.top) / rect.height) * H;
  let best = null;
  for (const ch of chars.values()) {
    if (ch.leaving) continue;
    const b = O.personBox(ch.x * T + 8, ch.y * T + 14);
    if (lx >= b.x && lx <= b.x + b.w && ly >= b.y - 12 && ly <= b.y + b.h + 8) {
      if (!best || ch.y > best.y) best = ch;
    }
  }
  return best;
}

const tip = $('tip');
canvas.addEventListener('mousemove', (e) => {
  const ch = hit(e);
  hovered = ch?.id ?? null;
  canvas.style.cursor = ch ? 'pointer' : 'default';
  const a = ch && agents.get(ch.id);
  if (!a) {
    tip.hidden = true;
    return;
  }
  tip.replaceChildren(el('strong', null, a.name), el('span', null, ch.eff?.activity || a.activity));
  const wrap = canvas.parentElement.getBoundingClientRect();
  tip.style.insetInlineStart = `${e.clientX - wrap.left + 14}px`;
  tip.style.insetBlockStart = `${e.clientY - wrap.top + 14}px`;
  tip.hidden = false;
});
canvas.addEventListener('mouseleave', () => {
  hovered = null;
  tip.hidden = true;
});
canvas.addEventListener('click', (e) => {
  const ch = hit(e);
  if (ch) openPanel(ch.id);
});

// ---------------------------------------------------------------- terminals

const toast = $('toast');
let toastTimer = 0;
function say(msg, bad) {
  toast.textContent = msg;
  toast.className = `toast${bad ? ' bad' : ''}`;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toast.hidden = true), 3200);
}

async function openTerminal(id) {
  const a = agents.get(id);
  if (!a?.terminal) return say(`${a?.name || 'This agent'} is not in Claude Code's list of running sessions, so there is no terminal to open.`, true);
  try {
    const res = await fetch(`/api/agents/${encodeURIComponent(id)}/focus`, {
      method: 'POST',
      headers: { 'X-Blaze-Dot': '1' },
      credentials: 'same-origin',
    });
    // Outside tmux the server can only raise iTerm2 or Terminal by the session's tty;
    // `raised` says whether it found the tab, and the message says what happened.
    const out = await res.json().catch(() => ({ ok: false, message: 'The Blazin Gauntlet could not switch terminals.' }));
    say(out.message || (out.raised ? 'Opened its terminal.' : 'Could not bring its terminal forward.'), !out.ok);
  } catch {
    say('The Blazin Gauntlet is not responding. Is the server still running?', true);
  }
}

// ---------------------------------------------------------------- HUD

const roster = $('roster');

function moodWord(m) {
  return { tool: 'Working', thinking: 'Thinking', question: 'Needs you', waiting: 'Waiting', away: 'Away', leaving: 'Done', talking: 'Talking', dormant: 'Dormant' }[m] || 'Working';
}

function renderRoster() {
  const now = Date.now();
  const list = [...agents.values()];
  // Helpers sit right under the agent who called them.
  const parents = list.filter((a) => a.kind === 'session');
  const ordered = [];
  for (const p of parents) {
    ordered.push(p);
    for (const s of list) if (s.kind === 'subagent' && s.parentId === p.id) ordered.push(s);
  }
  for (const s of list) if (!ordered.includes(s)) ordered.push(s);

  const counts = { working: 0, waiting: 0, away: 0, question: 0, dormant: 0 };
  const rows = ordered.map((a) => {
    const eff = effective(a, now);
    if (eff.mood === 'question') counts.question++;
    else if (eff.mood === 'tool' || eff.mood === 'thinking' || eff.mood === 'talking') counts.working++;
    else if (eff.mood === 'away') counts.away++;
    else if (eff.mood === 'dormant') counts.dormant++;
    else counts.waiting++;
    const li = el('li', `row mood-${eff.mood}${a.dormant ? ' dormant' : ''}${a.kind === 'subagent' ? ' helper' : ''}${a.id === selected ? ' is-selected' : ''}${a.id === focusedId ? ' is-focused' : ''}`);
    const b = el('button');
    b.type = 'button';
    b.addEventListener('click', () => openPanel(a.id));
    const sw = el('span', 'swatch');
    sw.style.background = lookOf(a).t;
    const who = el('span', 'who');
    who.append(el('strong', null, a.name), el('span', 'where', a.kind === 'subagent' ? `${a.background ? 'background helper' : 'helper'}: ${a.desc || 'subtask'}` : a.session || a.project || 'session'));
    const what = el('span', 'what', eff.activity);
    if (a.id === focusedId) who.append(el('span', 'here', 'In your tmux pane'));
    const when = el('span', 'when');
    when.append(el('span', 'badge', moodWord(eff.mood)), el('span', 'timer', dur(now - (a.since || a.lastAt))));
    b.append(sw, who, what, when);
    li.append(b);
    return li;
  });
  roster.replaceChildren(...rows);

  const parts = [];
  if (counts.working) parts.push(`${counts.working} working`);
  if (counts.question) parts.push(`${counts.question} need${counts.question === 1 ? 's' : ''} you`);
  if (counts.waiting) parts.push(`${counts.waiting} waiting`);
  if (counts.away) parts.push(`${counts.away} away`);
  if (counts.dormant) parts.push(`${counts.dormant} dormant`);
  $('summary').textContent = parts.length ? parts.join(', ') : 'Nobody in yet';
  $('empty').hidden = agents.size > 0;
  if (selected) renderPanelHead();
}

// ---------------------------------------------------------------- side panel

const panel = $('panel');
const logList = $('log');

function portrait(id) {
  const c = $('portrait');
  const p = c.getContext('2d');
  p.setTransform(1, 0, 0, 1, 0, 0);
  p.clearRect(0, 0, c.width, c.height);
  p.setTransform(4, 0, 0, 4, 0, 0);
  p.imageSmoothingEnabled = false;
  const a = agents.get(id);
  O.drawPerson(p, a ? lookOf(a) : O.lookFor(id), 6, 17, { face: 'down' });
}

function renderPanelHead() {
  const a = agents.get(selected);
  if (!a) {
    $('p-status').textContent = 'This agent has left the office.';
    return;
  }
  const eff = effective(a, Date.now());
  $('p-name').textContent = a.name;
  const bits = [];
  if (a.session) bits.push(`session ${a.session}`);
  bits.push(a.project || 'no project');
  if (a.branch) bits.push(`on ${a.branch}`);
  if (a.model) bits.push(a.model.replace(/^claude-/, ''));
  $('p-meta').textContent = bits.join(', ');
  $('p-title').textContent = a.kind === 'subagent' ? `${a.background ? 'Background helper' : 'Helper'} for ${agents.get(a.parentId)?.name || 'a lead'}: ${a.desc}` : a.title || '';
  // A lead's panel lists its helpers; click one to read its output.
  const team = $('p-team');
  const helpers = [...agents.values()].filter((h) => h.kind === 'subagent' && h.parentId === a.id);
  const lead = a.kind === 'subagent' ? agents.get(a.parentId) : null;
  const chips = (lead ? [lead] : helpers).map((h) => {
    const b = el('button', `chip${h.background ? ' bg' : ''}`, h.kind === 'session' ? `Lead: ${h.name}` : `${h.name}${h.finished ? ' (done)' : ''}`);
    b.type = 'button';
    b.title = h.desc || h.activity || '';
    b.addEventListener('click', () => openPanel(h.id));
    return b;
  });
  team.replaceChildren(...chips);
  team.hidden = !chips.length;
  $('p-status').textContent = `${moodWord(eff.mood)}: ${eff.activity}`;
  $('p-status').className = `status mood-${eff.mood}`;
  $('p-cwd').textContent = a.cwd || '';
  const btn = $('open-term');
  btn.disabled = !a.terminal;
  btn.textContent = eff.mood === 'waiting' || eff.mood === 'question' ? 'Answer in terminal' : 'Open terminal';
  const where = a.terminal === 'terminal' ? 'terminal tab (not tmux)' : a.terminal;
  $('p-term').textContent = a.terminal ? where + (a.kind === 'subagent' ? ', its caller' : '') : 'Not running in a terminal';
}

function fmtTime(ts) {
  return new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
}

function logItem(ev, name) {
  const li = el('li', `ev ev-${ev.kind}${ev.error ? ' ev-error' : ''}`);
  const time = el('time', null, fmtTime(ev.ts));
  time.dateTime = new Date(ev.ts).toISOString();
  if (ev.kind === 'prompt') {
    li.append(el('span', 'who', 'You'), time, el('p', 'text', ev.text));
  } else if (ev.kind === 'say') {
    li.append(el('span', 'who', name), time, el('p', 'text', ev.text));
  } else if (ev.kind === 'tool') {
    const d = el('details');
    const s = el('summary');
    s.append(el('span', 'tool-name', ev.name), el('span', 'tool-label', ev.label));
    d.append(s, el('pre', null, ev.input));
    li.append(time, d);
  } else if (ev.kind === 'result') {
    const lines = ev.text.split('\n');
    const d = el('details');
    const s = el('summary', null, `${ev.error ? 'Error' : 'Output'}${ev.name ? ` from ${ev.name}` : ''}: ${lines.length} line${lines.length === 1 ? '' : 's'}`);
    d.append(s, el('pre', null, ev.text || '(no output)'));
    if (ev.error) d.open = true;
    li.append(d);
  } else if (ev.kind === 'peer') {
    li.append(el('span', 'who', `Message from ${ev.from}`), time, el('p', 'text', ev.text));
  } else if (ev.kind === 'interrupt') {
    li.append(time, el('p', 'text', 'You stopped this turn.'));
  }
  return li;
}

function nearBottom() {
  return logList.scrollHeight - logList.scrollTop - logList.clientHeight < 80;
}

// "Load earlier" sits at the top of the log while older output remains in the file.
const moreItem = el('li', 'ev log-more');
const moreBtn = el('button', 'load-earlier', 'Load earlier');
moreBtn.type = 'button';
moreItem.append(moreBtn);

function syncMore() {
  if (logBefore > 0) {
    if (logList.firstElementChild !== moreItem) logList.prepend(moreItem);
  } else {
    moreItem.remove();
  }
}

function renderLog() {
  const name = agents.get(selected)?.name || 'Agent';
  logList.replaceChildren(...logEvents.map((ev) => logItem(ev, name)));
  syncMore();
  logList.scrollTop = logList.scrollHeight;
}

async function loadEarlier() {
  const id = selected;
  const ticket = opening;
  if (!id || logBefore <= 0 || moreBtn.disabled) return;
  moreBtn.disabled = true;
  moreBtn.textContent = 'Loading…';
  try {
    const res = await fetch(`/api/agents/${encodeURIComponent(id)}/log?before=${logBefore}`, { credentials: 'same-origin' });
    if (!res.ok) throw new Error(`${res.status}`);
    const data = await res.json();
    if (ticket !== opening || id !== selected) return;
    const older = Array.isArray(data.events) ? data.events : [];
    logBefore = Number.isSafeInteger(data.before) && data.before > 0 ? data.before : 0;
    // Keep the lines you were reading where they are while older ones go in above.
    const fromBottom = logList.scrollHeight - logList.scrollTop;
    const name = agents.get(id)?.name || 'Agent';
    moreItem.after(...older.map((ev) => logItem(ev, name)));
    logEvents = older.concat(logEvents);
    syncMore();
    logList.scrollTop = logList.scrollHeight - fromBottom;
    if (!older.length && logBefore) say('Nothing to show in that stretch. Load earlier again to keep going.');
  } catch {
    if (ticket === opening) say('Could not load earlier output.', true);
  } finally {
    moreBtn.disabled = false;
    moreBtn.textContent = 'Load earlier';
  }
}
moreBtn.addEventListener('click', loadEarlier);

let opening = 0;
async function openPanel(id) {
  selected = id;
  const ticket = ++opening;
  panel.hidden = false;
  document.body.classList.add('panel-open');
  portrait(id);
  renderPanelHead();
  renderRoster();
  logBefore = 0;
  logList.replaceChildren(el('li', 'ev loading', 'Loading output…'));
  requestAnimationFrame(resize);
  try {
    const res = await fetch(`/api/agents/${encodeURIComponent(id)}/log`, { credentials: 'same-origin' });
    if (!res.ok) throw new Error(`${res.status}`);
    const data = await res.json();
    if (ticket !== opening) return;
    logEvents = data.events.slice(-MAX_LOG);
    logBefore = Number.isSafeInteger(data.before) && data.before > 0 && logEvents.length === data.events.length ? data.before : 0;
    renderLog();
  } catch {
    if (ticket === opening) logList.replaceChildren(el('li', 'ev ev-error', 'Could not load this agent’s output. It may have just left.'));
  }
  $('close').focus({ preventScroll: true });
}

function closePanel() {
  selected = null;
  panel.hidden = true;
  document.body.classList.remove('panel-open');
  renderRoster();
  requestAnimationFrame(resize);
}

$('close').addEventListener('click', closePanel);
$('open-term').addEventListener('click', () => selected && openTerminal(selected));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && selected) closePanel();
});

// ---------------------------------------------------------------- live data

let es = null;
// The stream says whether this tab is on screen, so the server only asks tmux which pane
// you are in while someone can see the answer. A change of visibility reconnects.
function connect() {
  const live = $('live');
  es?.close();
  es = new EventSource(`/api/stream?visible=${document.hidden ? 0 : 1}`);
  es.addEventListener('open', () => {
    live.textContent = 'Live';
    live.className = 'live on';
  });
  es.addEventListener('error', () => {
    live.textContent = 'Reconnecting';
    live.className = 'live off';
  });
  es.addEventListener('agents', (m) => {
    const list = JSON.parse(m.data);
    agents.clear();
    for (const a of list) agents.set(a.id, a);
    assign(Date.now());
    firstSnapshot = false;
    renderRoster();
  });
  es.addEventListener('focus', (m) => {
    const { agentId } = JSON.parse(m.data);
    if (agentId === focusedId) return;
    focusedId = agentId;
    renderRoster();
    if (!agentId) return;
    // With the side panel open, it follows you from pane to pane.
    if (selected && selected !== agentId && agents.has(agentId)) openPanel(agentId);
    document.querySelector('#roster .is-focused')?.scrollIntoView({ block: 'nearest' });
  });
  es.addEventListener('event', (m) => {
    const { agentId, event } = JSON.parse(m.data);
    if (agentId !== selected) return;
    if (logEvents.length && logEvents.at(-1).seq >= event.seq) return;
    const stick = nearBottom();
    logEvents.push(event);
    if (logEvents.length > MAX_LOG) {
      // The oldest line goes, so paging back from the cursor would leave a gap: stop paging.
      logEvents.shift();
      logBefore = 0;
      moreItem.remove();
      logList.firstElementChild?.remove();
    }
    logList.append(logItem(event, agents.get(agentId)?.name || 'Agent'));
    if (stick) logList.scrollTop = logList.scrollHeight;
  });
}

// ---------------------------------------------------------------- the top bar

function drawMark() {
  const m = $('mark');
  const p = m.getContext('2d');
  p.imageSmoothingEnabled = false;
  p.clearRect(0, 0, m.width, m.height);
  // A small flame, then the name.
  const flame = ['..a..', '.aea.', '.aee.', 'aeeea', 'aeyea', '.eye.'];
  const col = { a: O.C.amber, e: O.C.ember, y: '#fff1b0' };
  for (let j = 0; j < flame.length; j++)
    for (let i = 0; i < 5; i++) if (flame[j][i] !== '.') {
      p.fillStyle = col[flame[j][i]];
      p.fillRect(i * 3, j * 3, 3, 3);
    }
  O.drawText(p, 'THE BLAZIN GAUNTLET', 20, 1, O.C.paper, 3);
}

function tickClock() {
  $('clock').textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

drawMark();
tickClock();
setInterval(() => {
  tickClock();
  assign(Date.now());
  renderRoster();
}, 1000);
window.addEventListener('resize', resize);
resize();
connect();
document.addEventListener('visibilitychange', connect);
requestAnimationFrame(frameLoop);
