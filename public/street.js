// The street in front of the office: two lanes of traffic, and now and then a frog
// that tries to hop across. Purely decorative: it reads nothing and knows no agents.
import { T, W, H, C, HALL_DROP, drawText } from './office.js';

const STREET_TOP = (32 + HALL_DROP) * T; // the last two rows are the road
// Lane 0 (upper) drives west, lane 1 (lower) drives east. `base` is where the wheels touch.
const LANES = [
  { dir: -1, base: STREET_TOP + 14, mid: STREET_TOP + 8 },
  { dir: 1, base: STREET_TOP + 30, mid: STREET_TOP + 24 },
];
const SIDEWALK_Y = (31 + HALL_DROP) * T + 8; // where a frog is safe
const LAWN_Y = (29 + HALL_DROP) * T + 10; // where it hops off to
const PAINTS = [C.ember, '#6fb7ff', C.mint, C.amber, '#b58cff', '#e9e4d4', '#ff8fb1'];
const HOP_TIME = 0.28; // seconds in the air
const HOP_UP = 16; // one tile per forward hop

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (xs) => xs[Math.floor(Math.random() * xs.length)];

// ---------------------------------------------------------------- sprites

// Frog, seen from above, facing up. e: eye, p: pupil, g: green, d: spots, x: knocked-out eye.
const FROG_SIT = ['ep...pe', '.ggggg.', 'ggdgdgg', '.ggggg.', 'g.ggg.g', 'g.....g'];
const FROG_HOP = ['ep...pe', '.ggggg.', '.gdgdg.', '.ggggg.', '..g.g..', '.g...g.', 'g.....g'];
const FROG_FLAT = ['g.g.....g.g', 'ggxgggggxgg', '.ggggggggg.'];
const FROG_COL = { e: C.paper, p: C.inkDeep, g: '#7ad35a', d: '#3f8f3a', x: C.inkDeep };

function sprite(ctx, rows, x0, y0, col, alpha = 1, outline = null) {
  ctx.globalAlpha = alpha;
  const each = (fn) => {
    for (let j = 0; j < rows.length; j++) for (let i = 0; i < rows[j].length; i++) if (rows[j][i] !== '.') fn(i, j, rows[j][i]);
  };
  if (outline) {
    // a 1px dark edge so a small sprite still reads against the road
    ctx.fillStyle = outline;
    each((i, j) => {
      ctx.fillRect(x0 + i - 1, y0 + j, 3, 1);
      ctx.fillRect(x0 + i, y0 + j - 1, 1, 3);
    });
  }
  each((i, j, c) => {
    ctx.fillStyle = typeof col === 'string' ? col : col[c];
    ctx.fillRect(x0 + i, y0 + j, 1, 1);
  });
  ctx.globalAlpha = 1;
}

// A side view of a car or van, `x` its left edge, `base` where the wheels touch, facing `dir`.
function drawCar(ctx, car, base) {
  const { w, dir, paint, kind } = car;
  const x0 = Math.round(car.x);
  const top = base - 13;
  // rect in the car's own coordinates, mirrored when it drives west
  const rr = (lx, ly, lw, lh, c) => {
    ctx.fillStyle = c;
    ctx.fillRect(dir > 0 ? x0 + lx : x0 + w - lx - lw, top + ly, lw, lh);
  };
  const glass = '#9fd0f0';
  const dark = shadeHex(paint, 0.7);
  if (kind === 'van') {
    rr(1, 1, w - 3, 10, paint);
    rr(w - 6, 3, 4, 7, paint);
    rr(w - 6, 2, 3, 4, glass); // windscreen
    for (let i = 0; i < 3; i++) rr(5 + i * 8, 3, 6, 3, glass);
    rr(1, 8, w - 2, 1, dark);
  } else {
    rr(1, 5, w - 2, 6, paint);
    rr(8, 1, 13, 5, paint);
    rr(9, 2, 5, 3, glass);
    rr(15, 2, 5, 3, glass);
    rr(1, 8, w - 2, 1, dark);
  }
  for (const ox of [4, w - 9]) {
    rr(ox, 10, 5, 4, '#141824');
    rr(ox + 2, 11, 1, 2, '#5a5f73');
  }
  rr(w - 2, 6, 2, 2, C.amber); // headlight
  rr(0, 6, 1, 2, C.emberDark); // tail light
}

function shadeHex(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const c = (v) => Math.max(0, Math.min(255, Math.round(v * f)));
  return `rgb(${c(n >> 16)},${c((n >> 8) & 255)},${c(n & 255)})`;
}

// ---------------------------------------------------------------- the street

export function createStreet(reduceMotion) {
  const lanes = LANES.map((l) => ({ ...l, cars: [], wait: rand(0.5, 3) }));
  let frog = null;
  let nextFrog = reduceMotion ? Infinity : rand(10, 20);

  function newCar(lane, x) {
    const kind = Math.random() < 0.3 ? 'van' : 'car';
    const w = kind === 'van' ? 34 : 30;
    return {
      kind,
      w,
      dir: lane.dir,
      x: x ?? (lane.dir > 0 ? -w - 2 : W + 2),
      speed: reduceMotion ? 0 : rand(55, 95),
      paint: pick(PAINTS),
      honk: 0,
    };
  }

  if (reduceMotion) {
    // Parked, as the street always looked.
    lanes[1].cars.push({ ...newCar(lanes[1], 5 * T), paint: C.ember, kind: 'car', w: 30 });
    lanes[0].cars.push({ ...newCar(lanes[0], 36 * T), paint: '#6fb7ff', kind: 'car', w: 30 });
  } else {
    // A little traffic already on the road when the page opens.
    for (const lane of lanes) for (const x of [rand(60, 260), rand(420, 640)]) lane.cars.push(newCar(lane, x));
  }

  // Will a car in this lane be over x within `secs` seconds (or already)?
  function carComing(lane, x, secs) {
    return lane.cars.some((c) => {
      const front = lane.dir > 0 ? c.x + c.w : c.x;
      const dist = lane.dir > 0 ? x + 5 - front : front - (x - 5);
      return (c.x < x + 5 && c.x + c.w > x - 5) || (dist >= 0 && dist < c.speed * secs + 6);
    });
  }

  function laneAt(y) {
    if (y >= STREET_TOP && y < STREET_TOP + 16) return lanes[0];
    if (y >= STREET_TOP + 16 && y < H + 2) return lanes[1];
    return null;
  }

  function spawnFrog() {
    if (reduceMotion) return;
    frog = { x: Math.round(rand(48, W - 48)), y: H + 6, state: 'think', timer: rand(0.4, 0.9), hop: null, alpha: 1, bounces: 0 };
  }

  function stepTraffic(dt) {
    for (const lane of lanes) {
      // front-most car first, so followers see where the car ahead has got to
      lane.cars.sort((a, b) => (b.x - a.x) * lane.dir);
      for (let i = 0; i < lane.cars.length; i++) {
        const car = lane.cars[i];
        let v = car.speed;
        const ahead = lane.cars[i - 1];
        if (ahead) {
          const gap = lane.dir > 0 ? ahead.x - (car.x + car.w) : car.x - (ahead.x + ahead.w);
          if (gap < 16) v = Math.min(v, ahead.speed * (gap < 8 ? 0.6 : 1));
        }
        car.x += v * dt * lane.dir;
        car.honk = Math.max(0, car.honk - dt);
      }
      lane.cars = lane.cars.filter((c) => c.x > -c.w - 10 && c.x < W + 10);
      lane.wait -= dt;
      const last = lane.cars.reduce((m, c) => (!m || (c.x - m.x) * lane.dir < 0 ? c : m), null);
      const entryClear = !last || (lane.dir > 0 ? last.x > 24 : last.x + last.w < W - 24);
      if (lane.wait <= 0 && entryClear) {
        lane.cars.push(newCar(lane));
        lane.wait = rand(1.2, 4.5);
      }
    }
  }

  function stepFrog(dt) {
    nextFrog -= dt;
    if (!frog) {
      if (nextFrog <= 0) spawnFrog();
      return;
    }
    const f = frog;
    if (f.state === 'flat') {
      f.timer -= dt;
      if (f.timer <= 0) {
        frog = null;
        nextFrog = rand(40, 80);
      }
      return;
    }
    if (f.hop) {
      f.hop.k += dt / HOP_TIME;
      const k = Math.min(1, f.hop.k);
      f.x = f.hop.x0 + (f.hop.x1 - f.hop.x0) * k;
      f.y = f.hop.y0 + (f.hop.y1 - f.hop.y0) * k;
      if (k >= 1) f.hop = null;
    }
    // Run over? Only while touching the road (not mid-air at the top of a hop).
    const lane = laneAt(f.y);
    const airborne = f.hop && f.hop.k > 0.2 && f.hop.k < 0.8;
    if (lane && !airborne) {
      for (const car of lane.cars) {
        const front = lane.dir > 0 ? car.x + car.w : car.x;
        const dist = lane.dir > 0 ? f.x - front : front - f.x;
        if (dist > 0 && dist < 40) car.honk = 0.7;
        if (car.x < f.x + 3 && car.x + car.w > f.x - 3) {
          f.state = 'flat';
          f.hop = null;
          f.y = lane.mid;
          f.timer = 2.4;
          car.honk = 0.7;
          return;
        }
      }
    }
    if (f.hop) return;
    f.timer -= dt;
    if (f.timer > 0) return;

    if (f.state === 'safe') {
      // A little victory bounce on the sidewalk, then off into the lawn.
      if (f.bounces < 3) {
        f.bounces++;
        f.hop = { x0: f.x, y0: f.y, x1: f.x, y1: f.y, k: 0 };
        f.timer = 0.12;
      } else if (f.y > LAWN_Y) {
        f.hop = { x0: f.x, y0: f.y, x1: f.x, y1: f.y - HOP_UP, k: 0 };
        f.timer = 0.15;
      } else {
        f.alpha -= 0.25;
        f.timer = 0.08;
        if (f.alpha <= 0) {
          frog = null;
          nextFrog = rand(40, 80);
        }
      }
      return;
    }

    // Thinking: hop forward, shuffle sideways, or wait for a gap.
    const target = f.y - HOP_UP;
    const nextLane = laneAt(target);
    const here = laneAt(f.y);
    // A car bearing down on the lane it is standing in: no dancing, just go.
    const inDanger = here && carComing(here, f.x, 1.0);
    if (inDanger) f.queue = null;
    const careful = Math.random() < 0.78;
    if (!inDanger && nextLane && careful && carComing(nextLane, f.x, 0.9)) {
      // Wait, and sometimes do a nervous little side-step while waiting.
      if (Math.random() < 0.35) {
        const dx = Math.random() < 0.5 ? -8 : 8;
        const x1 = Math.max(16, Math.min(W - 16, f.x + dx));
        f.hop = { x0: f.x, y0: f.y, x1, y1: f.y, k: 0 };
      }
      f.timer = rand(0.3, 0.6);
      return;
    }
    // On the centre line, a little wiggle: hop left and right before going on.
    if (!inDanger && f.y < STREET_TOP + 16 + 4 && f.y > STREET_TOP + 16 - 12 && !f.wiggled) {
      f.wiggled = true;
      f.queue = [-6, 12, -6];
    }
    if (f.queue && f.queue.length) {
      const dx = f.queue.shift();
      f.hop = { x0: f.x, y0: f.y, x1: Math.max(16, Math.min(W - 16, f.x + dx)), y1: f.y, k: 0 };
      f.timer = 0.08;
      return;
    }
    if (!inDanger && Math.random() < 0.3) {
      const dx = Math.random() < 0.5 ? -10 : 10;
      f.hop = { x0: f.x, y0: f.y, x1: Math.max(16, Math.min(W - 16, f.x + dx)), y1: f.y, k: 0 };
      f.timer = rand(0.3, 0.7);
      return;
    }
    f.hop = { x0: f.x, y0: f.y, x1: f.x, y1: target, k: 0 };
    f.timer = rand(0.5, 1.1);
    if (target <= SIDEWALK_Y) {
      f.state = 'safe';
      f.timer = 0.25;
    }
  }

  function drawFrog(ctx, t) {
    const f = frog;
    if (!f) return;
    const x = Math.round(f.x);
    if (f.state === 'flat') {
      sprite(ctx, FROG_FLAT, x - 5, Math.round(f.y) - 1, FROG_COL, 1, C.inkDeep);
      // a small ghost frog drifting up and away
      const k = 1 - f.timer / 2.4;
      sprite(ctx, FROG_SIT, x - 3 + Math.round(Math.sin(k * 9) * 2), Math.round(f.y) - 10 - Math.round(k * 22), 'rgba(232,236,255,1)', Math.max(0, 0.75 - k * 0.75));
      return;
    }
    const k = f.hop ? Math.min(1, f.hop.k) : 0;
    const lift = f.hop ? Math.round(Math.sin(Math.PI * k) * (f.hop.y1 === f.hop.y0 && f.hop.x1 === f.hop.x0 ? 3 : 5)) : 0;
    const gy = Math.round(f.y);
    // shadow on the ground
    ctx.globalAlpha = 0.35 * f.alpha;
    ctx.fillStyle = '#0a0d18';
    ctx.fillRect(x - 3, gy + 2, 7, 2);
    ctx.globalAlpha = 1;
    sprite(ctx, f.hop ? FROG_HOP : FROG_SIT, x - 3, gy - 5 - lift, FROG_COL, f.alpha, C.inkDeep);
  }

  return {
    step(dt) {
      if (reduceMotion) return;
      stepTraffic(dt);
      stepFrog(dt);
    },
    // Cars, then the frog (a flattened frog lies under the traffic, a hopping one above it).
    draw(ctx, t) {
      if (frog && frog.state === 'flat') drawFrog(ctx, t);
      for (const lane of lanes) for (const car of lane.cars) drawCar(ctx, car, lane.base);
      if (frog && frog.state !== 'flat') drawFrog(ctx, t);
      for (const lane of lanes)
        for (const car of lane.cars) if (car.honk > 0) {
          const cx = Math.round(car.x + car.w / 2);
          drawText(ctx, 'HONK!', cx - 9, lane.base - 21, C.amber);
        }
    },
    // After dark: headlight beams on top of the night tint.
    drawLights(ctx) {
      for (const lane of lanes)
        for (const car of lane.cars) {
          const y = lane.base - 7; // headlight height
          for (let i = 0; i < 20; i++) {
            const h = 2 + Math.floor(i / 3); // widens with distance
            const x = lane.dir > 0 ? car.x + car.w + i : car.x - 1 - i;
            ctx.fillStyle = `rgba(255,226,150,${(0.55 * (1 - i / 20)).toFixed(3)})`;
            ctx.fillRect(Math.round(x), y - Math.floor(h / 2), 1, h);
          }
        }
    },
    spawnFrog,
    get frog() {
      return frog;
    },
    lanes,
  };
}
