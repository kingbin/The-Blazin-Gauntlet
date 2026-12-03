// The other way off the premises: a sasquatch charges out of the trees behind a finished agent.
// Sometimes the agent outruns it and they both race off the edge of the screen. Sometimes it
// catches them, throws them over its shoulder and strolls away with them.
// app.js decides who gets chased and when; this file knows the timeline and the drawing.
import { COLS, drawPerson, drawText, C } from './office.js';

export const SAS = {
  // tiles per second
  chaseSpeed: 7.5, // a little faster than the agent runs, so the agent makes it off screen
  catchSpeed: 11, // fast enough to run down an agent before they reach the edge
  walkSpeed: 3.4, // the unhurried walk home, with a passenger
  // how close it gets before the agent notices and bolts (tiles)
  noticeGap: { chase: 12, carry: 8 },
  // how fast the agent runs once they have noticed (times normal walking speed)
  flee: { chase: 1.5, carry: 1.25 },
  catchGap: 1, // close enough to grab
  grab: 0.7, // seconds: reaching out, lifting the agent off their feet
  toss: 0.6, // seconds: up and over the shoulder
  minRun: 7, // the carry needs this many tiles of sidewalk to play out; less and it is a chase
};

const FUR = '#5a3b25';
const FUR_DK = '#3b2516';
const FUR_LT = '#7b5638';
const SKIN = '#c79a78';
const SKIN_DK = '#a97d5d';

const smooth = (k) => k * k * (3 - 2 * k);
const clamp01 = (k) => Math.max(0, Math.min(1, k));
const lerp = (a, b, k) => a + (b - a) * k;

/** A sasquatch off-screen behind the agent, dir being the way the agent is heading home. */
export function spawnSasquatch(mode, dir, ch) {
  return { mode, dir, ch, x: dir < 0 ? COLS + 2 : -3, phase: 'approach', pt: 0, panic: false, caught: false };
}

/** Which side of the screen it is off of, once it has gone. */
const offscreen = (s) => (s.dir < 0 ? s.x < -4 : s.x > COLS + 3);

/**
 * Moves it along. `here` says whether the agent is still on the floor. Returns true once
 * the sasquatch has left the screen and can be forgotten.
 */
export function stepSasquatch(s, dt, here) {
  s.pt += dt;
  const ch = s.ch;
  if (s.phase === 'approach') {
    s.x += s.dir * (s.mode === 'carry' ? SAS.catchSpeed : SAS.chaseSpeed) * dt;
    if (here) {
      const gap = (ch.x - s.x) * s.dir; // tiles between them; positive while it is behind them
      if (gap < SAS.noticeGap[s.mode]) s.panic = true;
      if (s.mode === 'carry' && gap <= SAS.catchGap) {
        s.phase = 'grab';
        s.pt = 0;
        s.x = ch.x - s.dir * 0.8;
        ch.carried = true;
        ch.path = [];
        ch.walking = false;
        ch.wait = 0;
      }
    }
    return offscreen(s);
  }
  if (s.phase === 'grab' && s.pt >= SAS.grab) {
    s.phase = 'toss';
    s.pt = 0;
  } else if (s.phase === 'toss' && s.pt >= SAS.toss) {
    s.phase = 'away';
    s.pt = 0;
  } else if (s.phase === 'away') {
    s.x += s.dir * SAS.walkSpeed * dt;
    return offscreen(s);
  }
  return false;
}

/** How fast the chased agent moves, as a multiple of normal walking speed. */
export function agentPace(s, ch) {
  if (s.phase !== 'approach') return 0; // being carried
  if (s.panic) return SAS.flee[s.mode];
  return ch.x === ch.danceAt ? 0 : 1; // lingering on the sidewalk until it shows up
}

// ---------------------------------------------------------------- drawing

// Drawn from boxes, mirrored for the way it faces. ox is how far in front of its middle (px),
// oy how far above its feet (negative is up).
function box(ctx, s, cx, feetY, ox, oy, w, h, c) {
  ctx.fillStyle = c;
  const x = s.dir > 0 ? cx + ox : cx - ox - w;
  ctx.fillRect(Math.round(x), Math.round(feetY + oy), w, h);
}

function drawBeast(ctx, s, cx, feetY, t, arms) {
  const moving = s.phase === 'approach' || s.phase === 'away';
  const rate = s.phase === 'approach' ? 11 : 5;
  const step = moving ? Math.floor(t * rate) % 2 : 0;
  const lean = s.phase === 'approach' ? 2 : 0; // charging, head thrust forward
  const bob = moving && step ? -1 : 0;
  const fy = feetY + bob;
  const B = (ox, oy, w, h, c) => box(ctx, s, cx, fy, ox, oy, w, h, c);

  ctx.fillStyle = 'rgba(8,10,20,0.3)';
  ctx.fillRect(Math.round(cx - 9), Math.round(feetY) + 1, 18, 2);

  // legs (and the swing of the far arm opposite them)
  const back = step ? 1 : -1;
  const front = -back;
  B(-5 + back, -7, 4, 7, FUR_DK);
  B(-5 + back, -2, 6, 2, FUR_DK);
  B(1 + front, -7, 4, 7, FUR);
  B(1 + front, -2, 6, 2, FUR_DK);

  // far arm, behind the body
  if (arms === 'hang') B(-8 + (step ? 2 : -1), -19, 3, 11, FUR_DK);

  // torso, hump and belly
  B(-7, -18, 14, 11, FUR);
  B(-9, -17, 2, 7, FUR_DK);
  B(-6, -21, 11, 3, FUR);
  B(1, -16, 5, 7, FUR_LT);
  B(-8, -12, 1, 2, FUR); // shaggy edges
  B(6, -11, 1, 2, FUR_DK);

  // head
  B(-1 + lean, -27, 9, 8, FUR);
  B(0 + lean, -29, 6, 2, FUR_DK); // the tuft on top
  B(2 + lean, -30, 3, 1, FUR_DK);
  B(3 + lean, -25, 5, 5, SKIN);
  B(2 + lean, -25, 6, 1, FUR_DK); // heavy brow
  B(5 + lean, -24, 2, 2, '#ffffff');
  B(6 + lean, -24, 1, 1, C.inkDeep);
  B(7 + lean, -23, 2, 2, SKIN_DK); // snout
  const roaring = s.phase === 'grab' || (s.phase === 'approach' && s.panic);
  if (roaring) {
    B(4 + lean, -21, 4, 2, '#2a1410'); // mouth wide open
    B(4 + lean, -21, 1, 1, '#ffffff');
    B(7 + lean, -21, 1, 1, '#ffffff');
  } else {
    B(4 + lean, -21, 4, 1, '#2a1410');
  }
  B(-1 + lean, -22, 2, 3, FUR_DK); // ear-side fur

  // the near arm: hanging and swinging, thrust out to grab, raised to throw, or holding on
  if (arms === 'hang') {
    const sw = step ? -2 : 2;
    B(4 + sw + lean, -19, 3, 11, FUR);
    B(4 + sw + lean, -9, 4, 3, FUR_DK);
  } else if (arms === 'reach') {
    B(5, -20, 11, 3, FUR);
    B(16, -21, 3, 5, FUR_DK);
  } else if (arms === 'up') {
    B(5, -31, 3, 12, FUR);
    B(4, -34, 5, 4, FUR_DK);
  }
}

// An agent drawn as a bundle: upright, or turned a quarter so they lie across the shoulder
// with their head hanging down the sasquatch's back and their feet in front.
function drawBundle(ctx, ch, cx, cy, quarter, dir, t) {
  ctx.save();
  if (quarter) ctx.transform(0, -dir, dir, 0, cx, cy);
  else ctx.translate(cx, cy);
  drawPerson(ctx, ch.look, 0, 8, { face: 'down', pose: quarter ? 'walk' : 'stand', frame: Math.floor(t * 8) % 2, arms: quarter ? undefined : 'up', noShadow: true, t });
  ctx.restore();
}

/**
 * Draws the sasquatch, and the agent too once they have been picked up.
 * feetY is the sidewalk spot it stands on; call this after the other people are drawn.
 */
export function drawSasquatch(ctx, s, feetY, t) {
  const cx = Math.round(s.x * 16 + 8);
  const ch = s.ch;
  const d = s.dir;
  const at = (ox, oy) => [cx + d * ox, feetY + oy]; // a point in front of / above it
  if (s.phase === 'approach') {
    drawBeast(ctx, s, cx, feetY, t, 'hang');
    return;
  }
  if (s.phase === 'grab') {
    drawBeast(ctx, s, cx, feetY, t, 'reach');
    const k = smooth(clamp01(s.pt / SAS.grab));
    const [ax, ay] = at(14, -8 - k * 10);
    drawBundle(ctx, ch, ax, ay, false, d, t);
    drawText(ctx, 'ROAR!', cx - 9, feetY - 40, C.ember);
    return;
  }
  if (s.phase === 'toss') {
    const k = smooth(clamp01(s.pt / SAS.toss));
    // up and back over the head, along an arc, ending across the far shoulder
    const ox = lerp(14, -6, k);
    const oy = lerp(-18, -24, k) - Math.sin(k * Math.PI) * 20;
    const [ax, ay] = at(ox, oy);
    drawBeast(ctx, s, cx, feetY, t, 'up');
    drawBundle(ctx, ch, ax, ay, k > 0.5, d, t);
    return;
  }
  // away: strolling off with a passenger. The beast's near arm hangs on to their feet.
  drawBeast(ctx, s, cx, feetY, t, 'none');
  const [ax, ay] = at(-6, -24);
  drawBundle(ctx, ch, ax, ay, true, d, t);
  box(ctx, s, cx, feetY, 1, -28, 3, 8, FUR);
  box(ctx, s, cx, feetY, 0, -22, 5, 3, FUR_DK);
}
