// The send-off for a finished session: a flying saucer swoops down, zaps the agent,
// wraps them in a force field, beams them up and shoots off the top of the screen.
// app.js decides who leaves and when; this file only knows the timeline and the drawing.
import { C } from './office.js';

// Seconds from the start of the abduction.
export const UFO = {
  arrive: 1.8, // ship descends and settles
  zap: 2.4, // lightning
  field: 2.9, // force field grows
  lift: 5.0, // up the beam and into the ship
  hold: 5.4, // lights blink, satisfied
  gone: 6.6, // off the top of the screen
};

const SHIP_W = 24;
const HOVER = 58; // how far above the agent's feet the ship's top hovers
const FIELD_R = 12;

// Saucer, built row by row: g dome glass, h glint, a alien, p alien eyes, m hull, L rim light, k underside, e emitter.
const centred = (s) => '.'.repeat((SHIP_W - s.length) / 2) + s + '.'.repeat((SHIP_W - s.length) / 2);
const SHIP = [
  centred('gggggg'),
  centred('ghgaaaaggg'),
  centred('gggapaapaggg'),
  centred('m'.repeat(18)),
  centred('m'.repeat(22)),
  Array.from({ length: SHIP_W }, (_, i) => (i % 4 === 2 ? 'L' : 'm')).join(''),
  centred('k'.repeat(22)),
  centred('k'.repeat(16)),
  centred('e'.repeat(8)),
];
const SHIP_COL = { g: '#9fe8ff', h: '#ffffff', a: '#7ad35a', p: C.inkDeep, m: '#c8cfdf', k: '#5a6178', e: C.mint };
const LIGHTS = [C.amber, C.ember, C.mint];

const ease = (k) => 1 - (1 - k) ** 3; // fast then gentle
const easeIn = (k) => k * k * k;
const smooth = (k) => k * k * (3 - 2 * k);
const clamp01 = (k) => Math.max(0, Math.min(1, k));

/**
 * Where everything is at `el` seconds in. ab = { cx, feetY, dir } (dir: where the ship comes from).
 * Returns the ship's centre-x and top, how far the agent has risen, the field radius,
 * the agent's opacity, and flags for the zap and the beam.
 */
export function abductionState(ab, el, t) {
  const hoverTop = ab.feetY - HOVER;
  const bob = Math.round(Math.sin(t * 4) * 1);
  let sx = ab.cx;
  let sy = hoverTop + bob;
  if (el < UFO.arrive) {
    const k = ease(el / UFO.arrive);
    sx = ab.cx + ab.dir * 90 * (1 - k);
    sy = -20 + (hoverTop + 20) * k;
  } else if (el >= UFO.hold) {
    const k = easeIn(clamp01((el - UFO.hold) / (UFO.gone - UFO.hold)));
    sx = ab.cx - ab.dir * 40 * k;
    sy = hoverTop + bob - (hoverTop + 40) * k;
  }
  const topOfBeam = hoverTop + SHIP.length + 2;
  const fullRise = ab.feetY - (topOfBeam + 18); // feet end up just under the ship
  const rise = el < UFO.field ? 0 : fullRise * smooth(clamp01((el - UFO.field) / (UFO.lift - UFO.field - 0.2)));
  const field = el < UFO.zap ? 0 : el < UFO.field ? FIELD_R * ease((el - UFO.zap) / (UFO.field - UFO.zap)) : FIELD_R;
  const alpha = el < UFO.lift - 0.3 ? 1 : clamp01((UFO.lift - el) / 0.3);
  return {
    sx: Math.round(sx),
    sy: Math.round(sy),
    rise: Math.round(rise),
    field: el < UFO.lift ? field : 0,
    alpha,
    zapping: el >= UFO.arrive && el < UFO.field,
    beaming: el >= UFO.zap && el < UFO.lift,
    shocked: el >= UFO.arrive && el < UFO.lift,
  };
}

function drawShip(ctx, sx, sy, t) {
  const x0 = sx - SHIP_W / 2;
  for (let j = 0; j < SHIP.length; j++)
    for (let i = 0; i < SHIP_W; i++) {
      const c = SHIP[j][i];
      if (c === '.') continue;
      ctx.fillStyle = c === 'L' ? LIGHTS[(Math.floor(t * 6) + i) % LIGHTS.length] : SHIP_COL[c];
      ctx.fillRect(x0 + i, sy + j, 1, 1);
    }
}

// The tractor beam: a widening cone of light from the ship down to the agent's feet.
function drawBeam(ctx, sx, sy, feetY, t) {
  const top = sy + SHIP.length;
  const h = feetY + 2 - top;
  if (h <= 0) return;
  for (let y = 0; y < h; y++) {
    const half = 4 + Math.round((y / h) * 10);
    const scan = (y + Math.floor(t * 30)) % 6 === 0;
    ctx.fillStyle = scan ? 'rgba(180,255,220,0.34)' : 'rgba(116,227,181,0.16)';
    ctx.fillRect(sx - half, top + y, half * 2, 1);
  }
}

// Crackling lightning from the ship to the agent. New jags every frame.
function drawZap(ctx, sx, sy, cx, y1) {
  let x = sx;
  let y = sy + SHIP.length;
  ctx.fillStyle = '#e8fdff';
  while (y < y1) {
    const ny = Math.min(y1, y + 3 + Math.floor(Math.random() * 4));
    const nx = cx + Math.round((Math.random() - 0.5) * 8 * (1 - (ny - sy) / (y1 - sy + 1)));
    // a 1px line between the two points
    const steps = Math.max(Math.abs(nx - x), ny - y);
    for (let s = 0; s <= steps; s++) ctx.fillRect(Math.round(x + ((nx - x) * s) / steps), Math.round(y + ((ny - y) * s) / steps), 1, 1);
    x = nx;
    y = ny;
  }
  // a flash where it lands
  ctx.fillStyle = 'rgba(232,253,255,0.6)';
  ctx.fillRect(cx - 2, y1 - 1, 5, 3);
}

// A shimmering bubble, drawn pixel by pixel to keep the pixel-art look.
function drawField(ctx, cx, cy, r, t) {
  if (r < 1) return;
  ctx.fillStyle = 'rgba(140,230,255,0.16)';
  for (let y = -r; y <= r; y++) {
    const half = Math.round(Math.sqrt(r * r - y * y));
    ctx.fillRect(cx - half, cy + y, half * 2 + 1, 1);
  }
  const n = Math.max(16, Math.round(r * 7));
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const glint = (i + Math.floor(t * 20)) % 9 === 0;
    ctx.fillStyle = glint ? '#ffffff' : 'rgba(150,235,255,0.85)';
    ctx.fillRect(Math.round(cx + Math.cos(a) * r), Math.round(cy + Math.sin(a) * r), 1, 1);
  }
}

/** Beam, zap and field go over the agent; the ship goes over all of it. */
export function drawAbduction(ctx, ab, el, t) {
  const s = abductionState(ab, el, t);
  const feetY = ab.feetY - s.rise;
  if (s.beaming) drawBeam(ctx, s.sx, s.sy, ab.feetY, t);
  if (s.zapping) drawZap(ctx, s.sx, s.sy, ab.cx, feetY - 10);
  if (s.field > 0) drawField(ctx, ab.cx, feetY - 9, Math.round(s.field), t);
  drawShip(ctx, s.sx, s.sy, t);
}
