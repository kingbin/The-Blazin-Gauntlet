// The Blazin Gauntlet floor: the map, its furniture, the people, and the pixel font.
// Everything is drawn from code at 16 px per tile, then scaled up by whole numbers.

export const T = 16;
export const COLS = 48;
// A hallway runs between the two rows of rooms: wall (row 14), four rows of hall (15-18), wall (row 19).
// Everything that used to sit below row 14 is dropped by this much.
export const HALL_DROP = 5;
export const HALL = { y0: 15, y1: 18 };
export const ROWS = 34 + HALL_DROP;
export const W = COLS * T;
export const H = ROWS * T;

export const C = {
  ink: '#172033',
  inkDeep: '#10172a',
  slate: '#2b3650',
  wallFace: '#3a4566',
  wallFaceLow: '#313b59',
  wallCap: '#1b2338',
  wallEdge: '#4d5a80',
  ember: '#ff5f3a',
  emberDark: '#c93f22',
  amber: '#ffc15e',
  mint: '#74e3b5',
  mintDim: '#3f8f78',
  paper: '#f2ead8',
  wood: '#8a5a3c',
  woodDark: '#6a432c',
  woodLight: '#a8714d',
  metal: '#4a5568',
  metalDark: '#323b4b',
  screenOff: '#24304a',
  leaf: '#3f8f5a',
  leafLight: '#5fb37a',
  pot: '#b0603a',
};

// ---------------------------------------------------------------- rooms and walls

export const ROOMS = [
  { key: 'desks', name: 'DESKS', x0: 1, y0: 2, x1: 15, y1: 13, floor: 'carpet' },
  { key: 'library', name: 'LIBRARY', x0: 17, y0: 2, x1: 30, y1: 13, floor: 'wood' },
  { key: 'servers', name: 'SERVERS', x0: 32, y0: 2, x1: 46, y1: 13, floor: 'metal' },
  { key: 'kitchen', name: 'KITCHEN', x0: 1, y0: 15 + HALL_DROP, x1: 15, y1: 26 + HALL_DROP, floor: 'tile' },
  { key: 'lobby', name: 'LOBBY', x0: 17, y0: 15 + HALL_DROP, x1: 30, y1: 26 + HALL_DROP, floor: 'stone' },
  { key: 'meeting', name: 'MEETING', x0: 32, y0: 15 + HALL_DROP, x1: 46, y1: 26 + HALL_DROP, floor: 'rug' },
];

const D = HALL_DROP;
const DOORS = [
  [16, 8], [16, 9], [16, 20 + D], [16, 21 + D],
  [31, 8], [31, 9], [31, 20 + D], [31, 21 + D],
  // each room opens onto the hallway, top rooms through row 14 and bottom rooms through row 19
  [7, 14], [8, 14], [23, 14], [24, 14], [39, 14], [40, 14],
  [7, 19], [8, 19], [23, 19], [24, 19], [39, 19], [40, 19],
  [23, 27 + D], [24, 27 + D], // the front door
];

// Outside: lawn, sidewalk, street. People arrive and go home along the sidewalk,
// west in the first lane and east in the second.
export const OUTSIDE_Y = 28 + D; // first row of lawn
export const FRONT_WALL_Y = 27 + D; // the brick face of the building
export const STREET = {
  lanes: [30 + D, 31 + D],
  edges: [0, COLS - 1],
  off: [-1.5, COLS + 0.5],
};

export const floorKind = Array.from({ length: ROWS }, () => new Array(COLS).fill(null));
export const isWall = Array.from({ length: ROWS }, () => new Uint8Array(COLS).fill(1));
const solid = Array.from({ length: ROWS }, () => new Uint8Array(COLS));

for (const r of ROOMS) {
  for (let y = r.y0; y <= r.y1; y++) {
    for (let x = r.x0; x <= r.x1; x++) {
      isWall[y][x] = 0;
      floorKind[y][x] = r.floor;
    }
  }
}
for (let y = HALL.y0; y <= HALL.y1; y++) {
  for (let x = 1; x < COLS - 1; x++) {
    isWall[y][x] = 0;
    floorKind[y][x] = 'hall';
  }
}
for (let y = OUTSIDE_Y; y < ROWS; y++) {
  for (let x = 0; x < COLS; x++) {
    isWall[y][x] = 0;
    floorKind[y][x] = y < 30 + D ? 'grass' : y < 32 + D ? 'sidewalk' : 'road';
  }
}
for (const x of [23, 24]) for (const y of [OUTSIDE_Y, OUTSIDE_Y + 1]) floorKind[y][x] = 'path';
for (const [x, y] of DOORS) {
  isWall[y][x] = 0;
  floorKind[y][x] = 'door';
}

// ---------------------------------------------------------------- furniture

export const FURNITURE = [];
// Everything placed after the library and servers sits below the hallway: yo drops it there.
let yo = 0;
function put(t, x, y, w = 1, h = 1, block = true, extra = {}) {
  y += yo;
  FURNITURE.push({ t, x, y, w, h, ...extra });
  if (block) for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) solid[y + j][x + i] = 1;
}

// Spots are where a person stands or sits. face: which way they look.
export const SPOTS = {
  desk: [],
  library: [],
  terminal: [],
  comms: [],
  whiteboard: [],
  meeting: [],
  reception: [],
  kitchen: [],
  lounge: [],
};
const spot = (zone, x, y, face, pose = 'stand', extra = {}) => {
  y += yo;
  SPOTS[zone].push({ zone, x, y, face, pose, key: `${zone}:${x},${y}`, ...extra });
};

// Desks: three by three, each with a chair to the south.
for (const y of [3, 7, 11]) {
  for (const x of [2, 7, 12]) {
    put('desk', x, y, 2, 1, true, { screen: `desk:${x},${y + 1}` });
    put('chair', x, y + 1, 1, 1, false);
    spot('desk', x + 0.5, y + 1, 'up', 'sit', { screenKey: `desk:${x},${y + 1}` });
  }
}
put('plant', 1, 13);
put('plant', 15, 2);
put('lamp', 15, 13);

// Library
put('shelf', 17, 2, 14, 1);
put('shelfLow', 18, 6, 4, 1);
put('shelfLow', 26, 6, 4, 1);
put('table', 21, 9, 6, 2);
for (const x of [18, 20, 22, 24, 26, 28]) spot('library', x, 3, 'up');
for (const x of [21.5, 23.5, 25.5]) {
  spot('library', x, 8, 'down', 'sit');
  spot('library', x, 11, 'up', 'sit');
}
put('chair', 21, 11, 1, 1, false, { dx: 8 });
put('chair', 23, 11, 1, 1, false, { dx: 8 });
put('chair', 25, 11, 1, 1, false, { dx: 8 });
put('armchair', 18, 11, 1, 1, false);
put('armchair', 29, 11, 1, 1, false);
spot('library', 18, 11, 'right', 'sit');
spot('library', 29, 11, 'left', 'sit');
put('plant', 30, 13);

// Server room
for (const x of [33, 37, 41]) {
  put('rack', x, 2, 3, 1);
  spot('terminal', x + 1, 3, 'up');
}
put('rack', 45, 2, 2, 1);
for (const y of [7, 11]) {
  for (const x of [33, 36, 39, 42]) {
    put('term', x, y, 2, 1, true, { screen: `term:${x},${y + 1}` });
    put('stool', x, y + 1, 1, 1, false);
    // Seats first: unshift keeps them ahead of the rack fronts.
    SPOTS.terminal.unshift({ zone: 'terminal', x: x + 0.5, y: y + 1, face: 'up', pose: 'sit', key: `terminal:${x},${y + 1}`, screenKey: `term:${x},${y + 1}` });
  }
}

// The hallway between the rows of rooms: a plant in each corner.
for (const x of [1, 46]) for (const y of [HALL.y0, HALL.y1]) put('plant', x, y);

// Everything from here down is below the hallway.
yo = HALL_DROP;

// Kitchen and lounge
put('fridge', 1, 15);
put('counter', 2, 15, 8, 1);
put('coffee', 3, 15, 1, 1, false);
put('sink', 6, 15, 1, 1, false);
put('vending', 14, 15);
spot('kitchen', 3, 16, 'up', 'stand', { coffee: true });
spot('kitchen', 5, 16, 'up');
spot('kitchen', 7, 16, 'up');
put('roundTable', 4, 19, 2, 2);
spot('kitchen', 3, 19.5, 'right', 'sit');
spot('kitchen', 6, 19.5, 'left', 'sit');
spot('kitchen', 4.5, 18, 'down', 'sit');
spot('kitchen', 4.5, 21, 'up', 'sit');
put('rug', 9, 20, 5, 4, false);
put('coffeeTable', 10, 22, 4, 1);
put('couch', 10, 24, 4, 1, false);
for (const x of [10, 11, 12, 13]) spot('lounge', x, 24, 'down', 'sit', { couch: true });
put('armchair', 9, 21, 1, 1, false);
put('armchair', 14, 21, 1, 1, false);
spot('lounge', 9, 21, 'right', 'sit');
spot('lounge', 14, 21, 'left', 'sit');
spot('lounge', 11.5, 20, 'down', 'sit', { cushion: true });
put('cushion', 11, 20, 1, 1, false, { dx: 8 });
put('plant', 1, 26);
put('plant', 15, 26);

// Lobby
put('reception', 21, 18, 6, 1);
put('booth', 17, 22);
put('booth', 17, 24);
spot('comms', 18, 22, 'left');
spot('comms', 18, 24, 'left');
for (const x of [27, 28, 29, 30]) {
  put('kiosk', x, 16, 1, 1, true, { screen: `kiosk:${x},17` }); // a row down, clear of the nameplate on the wall
  spot('comms', x, 17, 'up', 'stand', { screenKey: `kiosk:${x},17` });
}
for (const x of [21, 22, 23, 24, 25, 26]) spot('reception', x, 19, 'down');
put('plant', 17, 26);
put('plant', 30, 26);
put('bench', 29, 20, 1, 2, false);
put('mat', 23, 26, 2, 1, false);

// Meeting room
put('whiteboard', 35, 15, 8, 1);
for (const x of [35.5, 37.5, 39.5, 41.5]) spot('whiteboard', x, 16, 'up');
put('meetTable', 35, 20, 9, 2);
// The two ends of the table are where leads sit while their helpers work.
put('headChair', 34, 20, 1, 1, false, { dy: 8 });
put('headChair', 44, 20, 1, 1, false, { dy: 8 });
SPOTS.head = [
  { zone: 'head', x: 34, y: 20.5 + yo, face: 'right', pose: 'sit', key: 'head:west' },
  { zone: 'head', x: 44, y: 20.5 + yo, face: 'left', pose: 'sit', key: 'head:east' },
];
for (const x of [36, 38, 40, 42]) {
  put('chair', x, 19, 1, 1, false);
  put('chair', x, 22, 1, 1, false);
  spot('meeting', x, 19, 'down', 'sit');
  spot('meeting', x, 22, 'up', 'sit');
}
put('plant', 32, 26);
put('plant', 46, 26);
put('plant', 46, 15);

// Outside
put('frontDoor', 23, 27, 2, 1, false);
for (const x of [2, 6, 10, 14, 18, 29, 33, 37, 41, 45]) put('tree', x, 28);
put('bush', 21, 29);
put('bush', 26, 29);
for (const x of [8, 39]) put('streetLamp', x, 29);
put('parkBench', 31, 29, 2, 1);

yo = 0;

export function walkable(x, y) {
  return x >= 0 && y >= 0 && x < COLS && y < ROWS && !isWall[y][x] && !solid[y][x];
}

// Breadth-first search on tiles. Paths are short and only computed when a target changes.
export function findPath(sx, sy, tx, ty) {
  sx = Math.round(sx);
  sy = Math.round(sy);
  const gx = Math.round(tx);
  const gy = Math.round(ty);
  if (!walkable(sx, sy)) {
    // Standing somewhere odd (a half-tile seat): step to the nearest open tile first.
    for (const [dx, dy] of [[0, 0], [0, 1], [0, -1], [1, 0], [-1, 0], [1, 1], [-1, 1], [2, 0], [-2, 0]]) {
      if (walkable(sx + dx, sy + dy)) {
        sx += dx;
        sy += dy;
        break;
      }
    }
  }
  const key = (x, y) => y * COLS + x;
  const prev = new Int32Array(COLS * ROWS).fill(-1);
  const start = key(sx, sy);
  prev[start] = start;
  const q = [start];
  let found = -1;
  for (let qi = 0; qi < q.length; qi++) {
    const k = q[qi];
    const x = k % COLS;
    const y = (k / COLS) | 0;
    if (x === gx && y === gy) {
      found = k;
      break;
    }
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
      const nk = key(nx, ny);
      if (prev[nk] !== -1) continue;
      if (!walkable(nx, ny) && !(nx === gx && ny === gy)) continue;
      prev[nk] = k;
      q.push(nk);
    }
  }
  if (found < 0) return [{ x: tx, y: ty }];
  const path = [];
  for (let k = found; k !== start; k = prev[k]) path.push({ x: k % COLS, y: (k / COLS) | 0 });
  path.reverse();
  if (path.length) path[path.length - 1] = { x: tx, y: ty }; // land on half-tile seats exactly
  else path.push({ x: tx, y: ty });
  return path;
}

// ---------------------------------------------------------------- tiny drawing helpers

function r(ctx, x, y, w, h, c) {
  ctx.fillStyle = c;
  ctx.fillRect(x, y, w, h);
}

function rand(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- pixel font (3x5)

const G = (...rows) => rows.join('');
const GLYPHS = {
  A: G('.#.', '#.#', '###', '#.#', '#.#'), B: G('##.', '#.#', '##.', '#.#', '##.'), C: G('.##', '#..', '#..', '#..', '.##'),
  D: G('##.', '#.#', '#.#', '#.#', '##.'), E: G('###', '#..', '##.', '#..', '###'), F: G('###', '#..', '##.', '#..', '#..'),
  G: G('.##', '#..', '#.#', '#.#', '.##'), H: G('#.#', '#.#', '###', '#.#', '#.#'), I: G('###', '.#.', '.#.', '.#.', '###'),
  J: G('..#', '..#', '..#', '#.#', '.#.'), K: G('#.#', '#.#', '##.', '#.#', '#.#'), L: G('#..', '#..', '#..', '#..', '###'),
  M: G('#.#', '###', '###', '#.#', '#.#'), N: G('##.', '#.#', '#.#', '#.#', '#.#'), O: G('.#.', '#.#', '#.#', '#.#', '.#.'),
  P: G('##.', '#.#', '##.', '#..', '#..'), Q: G('.#.', '#.#', '#.#', '##.', '.##'), R: G('##.', '#.#', '##.', '#.#', '#.#'),
  S: G('.##', '#..', '.#.', '..#', '##.'), T: G('###', '.#.', '.#.', '.#.', '.#.'), U: G('#.#', '#.#', '#.#', '#.#', '###'),
  V: G('#.#', '#.#', '#.#', '#.#', '.#.'), W: G('#.#', '#.#', '###', '###', '#.#'), X: G('#.#', '#.#', '.#.', '#.#', '#.#'),
  Y: G('#.#', '#.#', '.#.', '.#.', '.#.'), Z: G('###', '..#', '.#.', '#..', '###'),
  0: G('###', '#.#', '#.#', '#.#', '###'), 1: G('.#.', '##.', '.#.', '.#.', '###'), 2: G('##.', '..#', '.#.', '#..', '###'),
  3: G('##.', '..#', '.#.', '..#', '##.'), 4: G('#.#', '#.#', '###', '..#', '..#'), 5: G('###', '#..', '##.', '..#', '##.'),
  6: G('.##', '#..', '###', '#.#', '###'), 7: G('###', '..#', '.#.', '.#.', '.#.'), 8: G('###', '#.#', '###', '#.#', '###'),
  9: G('###', '#.#', '###', '..#', '##.'),
  '-': G('...', '...', '###', '...', '...'), '.': G('...', '...', '...', '...', '.#.'), ':': G('...', '.#.', '...', '.#.', '...'),
  '?': G('##.', '..#', '.#.', '...', '.#.'), '!': G('.#.', '.#.', '.#.', '...', '.#.'), '/': G('..#', '..#', '.#.', '#..', '#..'),
  "'": G('.#.', '.#.', '...', '...', '...'), ' ': G('...', '...', '...', '...', '...'),
};

export function textWidth(str) {
  return str.length * 4 - 1;
}

export function drawText(ctx, str, x, y, color, scale = 1) {
  ctx.fillStyle = color;
  const s = String(str).toUpperCase();
  for (let i = 0; i < s.length; i++) {
    const g = GLYPHS[s[i]] || GLYPHS['?'];
    for (let k = 0; k < 15; k++) {
      if (g[k] === '#') ctx.fillRect(x + (i * 4 + (k % 3)) * scale, y + ((k / 3) | 0) * scale, scale, scale);
    }
  }
}

// ---------------------------------------------------------------- icons (7x7)

const ICONS = {
  dots: ['.......', '.......', '.......', '.#.#.#.', '.......', '.......', '.......'],
  term: ['#######', '#.....#', '#o....#', '#.o...#', '#o.ooo#', '#.....#', '#######'],
  edit: ['.....##', '....#o#', '...#o#.', '..#o#..', '.#o#...', '##.....', '#......'],
  read: ['.......', '##.#.##', '#oo#oo#', '#oo#oo#', '#oo#oo#', '.##.##.', '.......'],
  search: ['.###...', '#ooo#..', '#ooo#..', '#ooo#..', '.####..', '....##.', '.....##'],
  web: ['..###..', '.#o#o#.', '#######', '#o#o#o#', '#######', '.#o#o#.', '..###..'],
  comms: ['.......', '#######', '##ooo##', '#o#o#o#', '#oo#oo#', '#######', '.......'],
  team: ['.o...#.', 'ooo.###', '.o...#.', 'ooo.###', 'ooo.###', '.......', '.......'],
  plan: ['o.####.', '.......', 'o.####.', '.......', 'o.####.', '.......', 'o.##...'],
  ask: ['..###..', '.#...#.', '.....#.', '....#..', '...#...', '.......', '...#...'],
  cup: ['.o.o...', '..o.o..', '#####..', '#ooo###', '#ooo#.#', '#ooo###', '.###...'],
  talk: ['.#####.', '#ooooo#', '#.....#', '#ooooo#', '.###.#.', '...##..', '...#...'],
  zz: ['####...', '..#....', '.#.....', '####...', '....###', '.....#.', '....###'],
};

export const ICON_TINT = {
  dots: C.amber,
  term: C.mint,
  edit: C.ember,
  read: C.amber,
  search: C.amber,
  web: '#6fb7ff',
  comms: '#6fb7ff',
  team: C.ember,
  plan: C.mint,
  ask: C.ember,
  cup: C.woodLight,
  zz: '#9aa6c8',
  talk: C.mint,
};

export function drawBubble(ctx, icon, cx, top, phase = 0) {
  const x = Math.round(cx - 6);
  const y = Math.round(top - 12);
  r(ctx, x + 1, y, 11, 11, C.inkDeep);
  r(ctx, x, y + 1, 13, 9, C.inkDeep);
  r(ctx, x + 1, y + 1, 11, 9, C.paper);
  r(ctx, x + 5, y + 10, 3, 1, C.inkDeep);
  r(ctx, x + 6, y + 11, 1, 1, C.inkDeep);
  r(ctx, x + 6, y + 10, 1, 1, C.paper);
  const map = ICONS[icon] || ICONS.dots;
  const tint = ICON_TINT[icon] || C.amber;
  for (let j = 0; j < 7; j++) {
    for (let i = 0; i < 7; i++) {
      const ch = map[j][i];
      if (ch === '.') continue;
      if (icon === 'dots' && Math.floor(phase * 3) % 3 < (i - 1) / 2) continue; // dots fill in one by one
      r(ctx, x + 3 + i, y + 2 + j, 1, 1, ch === '#' ? C.ink : tint);
    }
  }
}

// ---------------------------------------------------------------- people

const SKIN = ['#f3c9a8', '#e0a985', '#c68863', '#9c6644', '#6e4630', '#f6d6c0'];
const HAIR = ['#2b1d16', '#5a3a22', '#a0522d', '#e8c170', '#d9d4cf', '#1f2a44', '#b13e2c', '#6b4c9a'];
const SHIRT = ['#ff5f3a', '#ffc15e', '#74e3b5', '#6fb7ff', '#c77dff', '#f28ab2', '#e9e4d4', '#3fb6c6', '#9bd16b'];
const PANTS = ['#2b3650', '#3a2f4a', '#24425a', '#4a3b30', '#1f2a44'];

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const c = (v) => Math.max(0, Math.min(255, Math.round(v * f)));
  return `rgb(${c(n >> 16)},${c((n >> 8) & 255)},${c(n & 255)})`;
}

export function lookFor(id) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  const rnd = rand(h);
  const shirt = SHIRT[Math.floor(rnd() * SHIRT.length)];
  return {
    s: SKIN[Math.floor(rnd() * SKIN.length)],
    h: HAIR[Math.floor(rnd() * HAIR.length)],
    t: shirt,
    d: shade(shirt, 0.72),
    p: PANTS[Math.floor(rnd() * PANTS.length)],
    f: '#1a1a24',
    e: '#1a1a24',
    k: '#8a5a48',
    hairStyle: Math.floor(rnd() * 3),
    // About one agent in ten dresses up as each of the three adventurers.
    costume: COSTUMES[Math.floor(rnd() * 10)] || null,
  };
}

const COSTUMES = ['knight', 'ranger', 'wizard'];

// Costume pieces, drawn over the plain sprite. Each is [col, row, width, height, colour]
// on the 10x16 body grid, for the front, back and side views. Rows below 0 sit above the head.
const STEEL = '#b9c2cf', STEEL_DK = '#7c8698', PLUME = '#e2483d', SHIELD = '#b8433a', GOLD = '#f4c45a';
const HOOD = '#3f6140', HOOD_DK = '#2b452d', LEATHER = '#7a4f2e', FLETCH = '#e8dcc0';
const HAT = '#4a3f93', HAT_DK = '#352c70', ROBE = '#5b4bb0', STAFF = '#8a5a2b';

const COSTUME_PARTS = {
  knight: {
    down: [
      [1, 0, 8, 3, STEEL], [1, 3, 1, 2, STEEL], [8, 3, 1, 2, STEEL], [1, 2, 8, 1, STEEL_DK],
      [4, -2, 2, 2, PLUME], [5, -3, 2, 1, PLUME],
      [8, 11, 1, 1, GOLD], [8, 12, 1, 3, STEEL], [7, 11, 3, 1, LEATHER, 'legs'],
    ],
    up: [
      [1, 0, 8, 6, STEEL], [1, 5, 8, 1, STEEL_DK], [4, -2, 2, 2, PLUME], [3, -3, 2, 1, PLUME],
      [3, 8, 4, 4, SHIELD], [2, 9, 6, 2, SHIELD], [4, 9, 2, 2, GOLD],
    ],
    side: [
      [1, 0, 8, 3, STEEL], [1, 3, 3, 3, STEEL], [3, 2, 6, 1, STEEL_DK], [4, -2, 2, 2, PLUME], [2, -3, 3, 1, PLUME],
      [1, 8, 2, 4, SHIELD], [1, 9, 1, 2, GOLD],
    ],
  },
  ranger: {
    down: [
      [1, -1, 8, 3, HOOD], [3, -2, 4, 1, HOOD], [1, 2, 1, 5, HOOD], [8, 2, 1, 5, HOOD], [2, 2, 6, 1, HOOD_DK],
      [1, 7, 1, 6, HOOD_DK], [8, 7, 1, 6, HOOD_DK], [4, 7, 2, 1, GOLD],
      [3, 8, 4, 1, LEATHER],
    ],
    up: [
      [1, -1, 8, 7, HOOD], [3, -2, 4, 1, HOOD], [4, 6, 2, 1, HOOD_DK],
      [2, 7, 6, 6, HOOD_DK], [6, 4, 2, 5, LEATHER], [6, 3, 1, 1, FLETCH], [7, 2, 1, 1, FLETCH],
    ],
    side: [
      [1, -1, 8, 3, HOOD], [3, -2, 4, 1, HOOD], [1, 2, 3, 5, HOOD], [2, 7, 1, 6, HOOD_DK], [3, 7, 1, 2, HOOD_DK],
      [1, 4, 1, 4, LEATHER], [0, 3, 1, 1, FLETCH],
    ],
  },
  wizard: {
    down: [
      [-1, 1, 12, 1, HAT], [0, 2, 10, 1, HAT_DK], [2, 0, 6, 1, HAT], [3, -1, 4, 1, HAT], [3, -2, 3, 1, HAT],
      [4, -3, 2, 1, HAT], [5, -4, 2, 1, HAT], [4, -1, 1, 1, GOLD],
      [2, 8, 6, 4, ROBE], [2, 12, 6, 2, ROBE, 'legs'], [5, 9, 1, 1, GOLD], [3, 12, 1, 1, GOLD, 'legs'],
      [9, 2, 1, 14, STAFF, 'legs'], [9, 1, 1, 1, '#9ff5d6', 'legs', 'glow'],
    ],
    up: [
      [-1, 1, 12, 1, HAT], [0, 2, 10, 1, HAT_DK], [2, 0, 6, 1, HAT], [3, -1, 4, 1, HAT], [4, -2, 3, 1, HAT],
      [4, -3, 2, 1, HAT], [3, -4, 2, 1, HAT],
      [2, 8, 6, 4, ROBE], [2, 12, 6, 2, ROBE, 'legs'], [4, 10, 1, 1, GOLD],
      [0, 2, 1, 14, STAFF, 'legs'], [0, 1, 1, 1, '#9ff5d6', 'legs', 'glow'],
    ],
    side: [
      [-1, 1, 12, 1, HAT], [0, 2, 9, 1, HAT_DK], [2, 0, 6, 1, HAT], [2, -1, 5, 1, HAT], [2, -2, 4, 1, HAT],
      [1, -3, 3, 1, HAT], [0, -4, 2, 1, HAT], [3, -1, 1, 1, GOLD],
      [3, 8, 4, 4, ROBE], [3, 12, 4, 2, ROBE, 'legs'],
      [7, 4, 1, 12, STAFF, 'legs'], [7, 3, 1, 1, '#9ff5d6', 'legs', 'glow'],
    ],
  },
};

function drawCostume(ctx, kind, face, pose, x0, y0, rows, t) {
  const set = COSTUME_PARTS[kind];
  if (!set) return;
  const view = face === 'up' ? 'up' : face === 'down' ? 'down' : 'side';
  const flip = face === 'left';
  for (const [i, j, w, h, c, legs, glow] of set[view]) {
    if (legs && pose === 'sit') continue; // swords, staffs and robe hems tuck away at a desk
    const hh = Math.min(h, rows - j); // never hang below a seated body
    if (hh <= 0) continue;
    const x = flip ? x0 + 10 - i - w : x0 + i;
    ctx.fillStyle = glow && Math.floor(t * 3) % 2 ? '#ffffff' : c;
    ctx.fillRect(x, y0 + j, w, hh);
  }
}

const FRONT = [
  '...hhhh...', '.hhhhhhhh.', '.hhhhhhhh.', '.hssssssh.', '.sesssses.', '.ssssssss.', '..ssssss..', '...dttd...',
  '..tttttt..', '.dttttttd.', '.dttttttd.', '.s.tttt.s.', '..pppppp..', '..pp..pp..', '..pp..pp..', '..ff..ff..',
];
const BACK = [
  '...hhhh...', '.hhhhhhhh.', '.hhhhhhhh.', '.hhhhhhhh.', '.hhhhhhhh.', '.shhhhhhs.', '..ssssss..', '...dttd...',
  '..tttttt..', '.dttttttd.', '.dttttttd.', '.s.tttt.s.', '..pppppp..', '..pp..pp..', '..pp..pp..', '..ff..ff..',
];
const SIDE = [
  '...hhhh...', '..hhhhhhh.', '.hhhhhhhh.', '.hhhsssss.', '.hhsssses.', '.hhssssss.', '..ssssss..', '...dttd...',
  '...tttt...', '...tttt...', '...tdtt...', '...tstt...', '...pppp...', '...pppp...', '...p..p...', '...f..f...',
];
const LONG_HAIR_FRONT = { 5: '.hsssssshh', 6: '.hssssssh.' };

const mirror = (rows) => rows.map((row) => [...row].reverse().join(''));

function bodyRows(face, pose, frame, typing, sleep, style, arms) {
  let rows = face === 'up' ? BACK.slice() : face === 'down' ? FRONT.slice() : SIDE.slice();
  if (face === 'down' && style === 2) {
    rows[5] = '.hsssssh..'.padEnd(10, '.');
    rows[6] = '.hssssssh.';
  }
  if (face === 'up' && style === 2) rows[6] = '.hssssssh.';
  if (style === 1) rows[0] = '..hhhhhh..';
  if (sleep && face === 'down') rows[4] = '.skssssks.';
  if (pose === 'walk') {
    if (face === 'down' || face === 'up') {
      rows[15] = frame ? '..ff..pp..' : '..pp..ff..';
    } else {
      rows[14] = frame ? '..p....p..' : '....pp....';
      rows[15] = frame ? '..f....f..' : '....ff....';
    }
  }
  if (pose === 'sit') {
    if (face === 'up') {
      rows = rows.slice(0, 13);
    } else if (face === 'down') {
      rows = rows.slice(0, 13).concat(['..pppppp..', '..ff..ff..']);
    } else {
      rows = rows.slice(0, 12).concat(['...ppppp..', '.....f....']);
    }
    if (typing && face === 'up') {
      rows[10] = frame ? 's' + rows[10].slice(1) : rows[10].slice(0, 9) + 's';
    }
  }
  if (arms && (face === 'down' || face === 'up')) {
    // Throw one or both arms in the air: the hand rises beside the head.
    const set = (j, i, c) => (rows[j] = rows[j].slice(0, i) + c + rows[j].slice(i + 1));
    for (const i of arms === 'up' ? [1, 8] : arms === 'left' ? [1] : [8]) {
      const out = i === 1 ? 0 : 9; // the arm leans out past the head, in a V
      set(11, i, '.');
      set(10, i, '.');
      set(9, i, '.');
      set(8, i, 'd');
      set(7, out, 'd');
      set(6, out, 'd');
      set(5, out, 'd');
      set(4, out, 's');
      set(3, out, 's');
    }
  }
  if (face === 'left') rows = mirror(rows);
  return rows;
}

// Draws a person with their feet at (cx, feetY). Returns the top of their head.
export function drawPerson(ctx, look, cx, feetY, o = {}) {
  const face = o.face || 'down';
  const pose = o.pose || 'stand';
  const rows = bodyRows(face, pose, o.frame || 0, o.typing, o.sleep, look.hairStyle, o.arms);
  const sitDrop = pose === 'sit' ? (face === 'up' ? 3 : 1) : 0;
  const bob = pose === 'walk' && o.frame ? -1 : o.sleep ? 1 : 0;
  const x0 = Math.round(cx - 5);
  const y0 = Math.round(feetY - rows.length + 1 + sitDrop + bob - (o.lift || 0));
  if (o.alpha !== undefined && o.alpha < 1) ctx.globalAlpha = Math.max(0, o.alpha);
  // shadow
  if (!o.noShadow) {
    ctx.fillStyle = 'rgba(8,10,20,0.28)';
    ctx.fillRect(x0 + 1, Math.round(feetY) + 1, 8, 2);
  }
  for (let j = 0; j < rows.length; j++) {
    const row = rows[j];
    for (let i = 0; i < 10; i++) {
      const ch = row[i];
      if (ch === '.') continue;
      ctx.fillStyle = look[ch] || '#f0f';
      ctx.fillRect(x0 + i, y0 + j, 1, 1);
    }
  }
  if (look.costume) drawCostume(ctx, look.costume, face, pose, x0, y0, rows.length, o.t || 0);
  if (o.helper) {
    // Helpers wear a badge: mint for a helper the lead waits on, sky blue for one in the background.
    const c = o.helper === 'background' ? '#6fb7ff' : C.mint;
    r(ctx, x0 + 6, y0 + 9, 2, 2, c);
    if (o.helper === 'background') r(ctx, x0 + 2, y0 + 1, 6, 1, c); // and a headband
  }
  ctx.globalAlpha = 1;
  return y0;
}

export function personBox(cx, feetY) {
  return { x: cx - 6, y: feetY - 17, w: 12, h: 19 };
}

// ---------------------------------------------------------------- the floor itself

function drawFloorTile(ctx, kind, x, y) {
  const px = x * T;
  const py = y * T;
  const alt = (x + y) % 2 === 0;
  switch (kind) {
    case 'carpet':
      r(ctx, px, py, T, T, alt ? '#34406a' : '#313c64');
      r(ctx, px + 7, py + 7, 2, 2, '#3a4775');
      break;
    case 'wood':
      r(ctx, px, py, T, T, '#6b4a3a');
      r(ctx, px, py + 7, T, 1, '#5a3d30');
      r(ctx, px, py + 15, T, 1, '#5a3d30');
      r(ctx, px + ((y * 7) % 16), py, 1, 7, '#5a3d30');
      r(ctx, px + ((y * 7 + 8) % 16), py + 8, 1, 7, '#5a3d30');
      break;
    case 'metal':
      r(ctx, px, py, T, T, '#3a4456');
      r(ctx, px, py, T, 1, '#2e3746');
      r(ctx, px, py, 1, T, '#2e3746');
      r(ctx, px + 3, py + 3, 1, 1, '#4b566b');
      r(ctx, px + 12, py + 12, 1, 1, '#4b566b');
      break;
    case 'tile':
      r(ctx, px, py, T, T, alt ? '#d9d2c0' : '#c4bba5');
      break;
    case 'stone':
      r(ctx, px, py, T, T, alt ? '#59607a' : '#535a72');
      r(ctx, px, py + 15, T, 1, '#4a5068');
      r(ctx, px + 15, py, 1, T, '#4a5068');
      break;
    case 'rug':
      r(ctx, px, py, T, T, alt ? '#4b3a5e' : '#47375a');
      break;
    case 'hall':
      // polished stone in a checkerboard, a touch lighter than the rooms so the corridor reads as its own space
      r(ctx, px, py, T, T, alt ? '#6a7290' : '#626a88');
      r(ctx, px, py, T, 1, alt ? '#7a83a2' : '#727b99');
      r(ctx, px, py, 1, T, alt ? '#7a83a2' : '#727b99');
      r(ctx, px + 7, py + 7, 2, 2, alt ? '#737c9a' : '#6b7391');
      break;
    case 'grass': {
      r(ctx, px, py, T, T, alt ? '#3f7a4a' : '#3b7346');
      const g = rand(x * 131 + y * 7);
      for (let k = 0; k < 4; k++) r(ctx, px + Math.floor(g() * 15), py + Math.floor(g() * 14), 1, 2, '#58a065');
      break;
    }
    case 'path':
      r(ctx, px, py, T, T, '#a89a86');
      r(ctx, px, py + 7, T, 1, '#8f826f');
      r(ctx, px + (y % 2 ? 4 : 11), py, 1, 7, '#8f826f');
      r(ctx, px + (y % 2 ? 11 : 4), py + 8, 1, 8, '#8f826f');
      break;
    case 'sidewalk':
      r(ctx, px, py, T, T, '#8b8f9c');
      r(ctx, px + 15, py, 1, T, '#7a7e8a');
      if (y === 31 + HALL_DROP) r(ctx, px, py + 14, T, 2, '#b8bcc6'); // the curb
      break;
    case 'road':
      r(ctx, px, py, T, T, '#2f3240');
      if (y === 32 + HALL_DROP && x % 3 !== 0) r(ctx, px, py + 15, T, 2, '#d8c46a');
      break;
    case 'door':
      r(ctx, px, py, T, T, '#4a4a5e');
      r(ctx, px + 2, py + 2, T - 4, T - 4, '#55566c');
      break;
  }
}

// THE BLAZIN GAUNTLET, inlaid in brass down the middle of the hallway floor.
// Each pixel of the font becomes an 8 px block, half a floor tile.
const FLOOR_TEXT = 'THE BLAZIN GAUNTLET';
const FLOOR_PX = 8;
// At this size the small-text N reads as a D, so it gets a wider one with a proper diagonal.
const WIDE_N = { w: 5, bits: G('#...#', '##..#', '#.#.#', '#..##', '#...#') };
const floorGlyph = (ch) => (ch === 'N' ? WIDE_N : GLYPHS[ch] ? { w: 3, bits: GLYPHS[ch] } : null);

function drawFloorLettering(ctx) {
  const glyphs = [...FLOOR_TEXT].map(floorGlyph);
  const cols = glyphs.reduce((n, g) => n + (g ? g.w : 3) + 1, -1);
  let col = Math.round((W - cols * FLOOR_PX) / 2 / FLOOR_PX); // whole blocks, so the inlay lines up
  const x0 = col * FLOOR_PX;
  const y0 = Math.round(((HALL.y0 + HALL.y1 + 1) * T - 5 * FLOOR_PX) / 2);
  col = 0;
  for (const g of glyphs) {
    const w = g ? g.w : 3;
    if (g) {
      for (let k = 0; k < g.bits.length; k++) {
        if (g.bits[k] !== '#') continue;
        const bx = x0 + (col + (k % w)) * FLOOR_PX;
        const by = y0 + ((k / w) | 0) * FLOOR_PX;
        r(ctx, bx, by + 1, FLOOR_PX, FLOOR_PX, '#3a2c1c'); // the groove it sits in
        r(ctx, bx, by, FLOOR_PX, FLOOR_PX - 1, '#a87a2c');
        r(ctx, bx + 1, by + 1, FLOOR_PX - 2, FLOOR_PX - 3, C.amber);
        r(ctx, bx + 1, by + 1, FLOOR_PX - 2, 1, '#ffe0a0');
      }
    }
    col += w + 1;
  }
}

function drawWalls(ctx) {
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      if (!isWall[y][x]) continue;
      const px = x * T;
      const py = y * T;
      const below = y + 1 < ROWS && !isWall[y + 1][x];
      const topRow = y <= 1 && x > 0 && x < COLS - 1;
      if (y === FRONT_WALL_Y && below) {
        // The front of the building, in brick.
        r(ctx, px, py, T, T, '#7a4a3e');
        for (let j = 0; j < 4; j++) {
          r(ctx, px, py + 4 + j * 3, T, 1, '#5e362d');
          r(ctx, px + (j % 2 ? 3 : 11), py + 4 + j * 3, 1, 3, '#5e362d');
        }
        r(ctx, px, py, T, 4, C.wallCap);
        r(ctx, px, py + T - 1, T, 1, '#3c231d');
      } else if (below || topRow) {
        // A wall face we see from the front.
        r(ctx, px, py, T, T, y === 0 ? C.wallFace : C.wallFaceLow);
        if (y === 0) r(ctx, px, py, T, 3, C.wallCap);
        if (below) {
          r(ctx, px, py + T - 3, T, 3, '#1f2740');
          if (y !== 1) r(ctx, px, py, T, 4, C.wallCap);
        }
      } else {
        r(ctx, px, py, T, T, C.wallCap);
        if (x > 0 && !isWall[y][x - 1]) r(ctx, px, py, 1, T, C.wallEdge);
        if (x < COLS - 1 && !isWall[y][x + 1]) r(ctx, px + T - 1, py, 1, T, C.wallEdge);
        if (y > 0 && !isWall[y - 1][x]) r(ctx, px, py, T, 1, C.wallEdge);
      }
    }
  }
}

// The sky outside, by the hour on this computer.
function skyFor(date) {
  const h = date.getHours() + date.getMinutes() / 60;
  if (h < 5 || h >= 21) return { top: '#0b1030', low: '#1c2350', stars: true, sun: null, moon: true };
  if (h < 7) return { top: '#4a5a9a', low: '#f6a17a', stars: false, sun: '#ffd27a', low_sun: true };
  if (h < 17) return { top: '#5fb0e8', low: '#a9dcf5', stars: false, sun: '#fff1b0', clouds: true };
  return { top: '#5b3d78', low: '#f08a5d', stars: false, sun: '#ffb36b', low_sun: true };
}

function drawWindow(ctx, x0, x1, date) {
  const px = x0 * T + 2;
  const py = 4;
  const w = (x1 - x0 + 1) * T - 4;
  const h = 22;
  const sky = skyFor(date);
  r(ctx, px - 2, py - 2, w + 4, h + 4, '#1b2338');
  for (let j = 0; j < h; j++) {
    const f = j / h;
    r(ctx, px, py + j, w, 1, f < 0.6 ? sky.top : sky.low);
  }
  const rnd = rand(x0 * 97 + 13);
  if (sky.stars) for (let k = 0; k < 7; k++) r(ctx, px + Math.floor(rnd() * w), py + Math.floor(rnd() * 12), 1, 1, '#e8ecff');
  if (sky.moon && x0 === 7) {
    r(ctx, px + 18, py + 4, 5, 5, '#f2ead8');
    r(ctx, px + 20, py + 4, 3, 3, sky.top);
  }
  if (sky.sun && x0 === 12) {
    const sy = sky.low_sun ? py + 14 : py + 5;
    r(ctx, px + 16, sy, 6, 6, sky.sun);
    r(ctx, px + 15, sy + 1, 8, 4, sky.sun);
  }
  if (sky.clouds) {
    r(ctx, px + 6 + (x0 % 3) * 4, py + 8, 12, 3, '#ffffff');
    r(ctx, px + 9 + (x0 % 3) * 4, py + 6, 6, 2, '#ffffff');
  }
  // the city line at the bottom
  for (let i = 0; i < w; i += 4) {
    const bh = 2 + Math.floor(rnd() * 6);
    r(ctx, px + i, py + h - bh, 4, bh, sky.stars ? '#151a38' : '#3b4a6e');
    if (sky.stars && rnd() > 0.5) r(ctx, px + i + 1, py + h - bh + 1, 1, 1, C.amber);
  }
  r(ctx, px + Math.floor(w / 2), py, 2, h, '#1b2338');
  r(ctx, px, py + 10, w, 1, '#1b2338');
  r(ctx, px - 2, py + h + 2, w + 4, 2, '#56628a');
}

function drawBooks(ctx, px, py, w, rows, seed) {
  const rnd = rand(seed);
  const spines = ['#ff5f3a', '#ffc15e', '#74e3b5', '#6fb7ff', '#c77dff', '#e9e4d4', '#9bd16b', '#f28ab2', '#3fb6c6'];
  for (let k = 0; k < rows; k++) {
    let x = px + 2;
    const y = py + 2 + k * 8;
    while (x < px + w - 3) {
      const bw = 1 + Math.floor(rnd() * 3);
      const bh = 4 + Math.floor(rnd() * 3);
      r(ctx, x, y + (7 - bh), bw, bh, spines[Math.floor(rnd() * spines.length)]);
      x += bw + (rnd() > 0.85 ? 2 : 0);
    }
    r(ctx, px + 1, y + 7, w - 2, 1, C.woodDark);
  }
}

function drawFurniture(ctx, f) {
  const px = f.x * T + (f.dx || 0);
  const py = f.y * T + (f.dy || 0);
  const w = f.w * T;
  const h = f.h * T;
  switch (f.t) {
    case 'headChair':
      r(ctx, px + 2, py + 1, 12, 13, '#8f3b4f');
      r(ctx, px + 4, py + 3, 8, 9, '#a84a60');
      r(ctx, px + 2, py + 13, 12, 1, '#5e2433');
      r(ctx, px + 6, py - 2, 4, 3, C.amber); // the lead's seat has a little brass plate
      break;
    case 'desk':
      r(ctx, px + 1, py + 2, w - 2, 10, C.wood);
      r(ctx, px + 1, py + 2, w - 2, 1, C.woodLight);
      r(ctx, px + 1, py + 12, w - 2, 2, C.woodDark);
      r(ctx, px + 2, py + 14, 2, 2, C.woodDark);
      r(ctx, px + w - 4, py + 14, 2, 2, C.woodDark);
      // monitor
      r(ctx, px + 9, py - 7, 14, 11, C.wallCap);
      r(ctx, px + 15, py + 4, 2, 2, C.wallCap);
      r(ctx, px + 12, py + 6, 8, 1, C.wallCap);
      r(ctx, px + 10, py - 6, 12, 8, C.screenOff);
      r(ctx, px + 10, py + 8, 12, 2, '#c9c3b5');
      r(ctx, px + 3, py + 5, 3, 3, '#e9e4d4');
      r(ctx, px + 4, py + 6, 1, 1, C.woodDark);
      break;
    case 'term':
      r(ctx, px + 1, py + 2, w - 2, 10, C.metal);
      r(ctx, px + 1, py + 2, w - 2, 1, '#62708a');
      r(ctx, px + 1, py + 12, w - 2, 2, C.metalDark);
      r(ctx, px + 8, py - 7, 16, 11, '#141a2a');
      r(ctx, px + 9, py - 6, 14, 8, '#0f1d1a');
      r(ctx, px + 10, py + 8, 12, 2, '#2a3242');
      break;
    case 'chair':
      r(ctx, px + 4, py + 4, 8, 7, C.slate);
      r(ctx, px + 4, py + 4, 8, 1, '#3c4a6d');
      r(ctx, px + 7, py + 11, 2, 3, '#1f2740');
      r(ctx, px + 4, py + 14, 8, 1, '#1f2740');
      break;
    case 'stool':
      r(ctx, px + 4, py + 6, 8, 5, '#56637c');
      r(ctx, px + 7, py + 11, 2, 4, '#323b4b');
      break;
    case 'armchair':
      r(ctx, px + 1, py + 2, 14, 13, '#8f3b4f');
      r(ctx, px + 3, py + 4, 10, 9, '#a84a60');
      r(ctx, px + 1, py + 14, 14, 1, '#5e2433');
      break;
    case 'cushion':
      r(ctx, px + 2, py + 6, 12, 8, C.amber);
      r(ctx, px + 2, py + 13, 12, 1, '#c98f35');
      break;
    case 'plant':
      r(ctx, px + 4, py + 9, 8, 6, C.pot);
      r(ctx, px + 4, py + 9, 8, 1, '#d07a4f');
      r(ctx, px + 3, py + 1, 10, 8, C.leaf);
      r(ctx, px + 5, py - 3, 6, 5, C.leaf);
      r(ctx, px + 5, py + 1, 2, 2, C.leafLight);
      r(ctx, px + 9, py - 2, 2, 2, C.leafLight);
      r(ctx, px + 8, py + 5, 2, 2, C.leafLight);
      break;
    case 'lamp':
      r(ctx, px + 7, py + 2, 2, 12, '#5a5f73');
      r(ctx, px + 4, py + 14, 8, 1, '#5a5f73');
      r(ctx, px + 3, py - 3, 10, 6, C.amber);
      r(ctx, px + 3, py + 2, 10, 1, '#c98f35');
      break;
    case 'shelf':
      r(ctx, px, py - 13, w, h + 13, C.woodDark);
      r(ctx, px + 1, py - 12, w - 2, h + 11, '#4e3022');
      drawBooks(ctx, px, py - 13, w, 3, 31);
      r(ctx, px, py + h - 2, w, 2, '#3c251a');
      break;
    case 'shelfLow':
      r(ctx, px, py - 6, w, h + 6, C.woodDark);
      r(ctx, px + 1, py - 5, w - 2, h + 4, '#4e3022');
      drawBooks(ctx, px, py - 6, w, 2, f.x * 7);
      break;
    case 'table':
      r(ctx, px + 1, py + 1, w - 2, h - 3, '#7a5236');
      r(ctx, px + 1, py + 1, w - 2, 1, C.woodLight);
      r(ctx, px + 1, py + h - 2, w - 2, 2, C.woodDark);
      r(ctx, px + 14, py + 6, 10, 7, '#e9e4d4');
      r(ctx, px + 15, py + 7, 8, 1, '#b8b2a2');
      r(ctx, px + 15, py + 9, 6, 1, '#b8b2a2');
      r(ctx, px + 60, py + 10, 8, 6, '#ff5f3a');
      r(ctx, px + 70, py + 4, 4, 4, '#e9e4d4');
      break;
    case 'rack':
      r(ctx, px + 1, py - 14, w - 2, h + 13, '#1e2536');
      r(ctx, px + 1, py - 14, w - 2, 1, '#3a4456');
      for (let j = 0; j < 6; j++) r(ctx, px + 3, py - 11 + j * 4, w - 6, 2, '#2b3346');
      r(ctx, px + 1, py + h - 2, w - 2, 1, '#141a2a');
      break;
    case 'fridge':
      r(ctx, px + 1, py - 14, 14, 29, '#dfe6ea');
      r(ctx, px + 1, py - 14, 14, 1, '#ffffff');
      r(ctx, px + 1, py - 3, 14, 1, '#a9b4bb');
      r(ctx, px + 12, py - 10, 1, 5, '#8c979e');
      r(ctx, px + 12, py + 1, 1, 6, '#8c979e');
      r(ctx, px + 4, py - 9, 3, 3, C.ember);
      break;
    case 'counter':
      r(ctx, px, py + 1, w, 4, '#e8dcc2');
      r(ctx, px, py + 5, w, 10, '#8c7a63');
      for (let i = 0; i < f.w; i++) {
        r(ctx, px + i * T + 2, py + 7, T - 4, 6, '#9d8a71');
        r(ctx, px + i * T + 7, py + 9, 2, 1, '#5e5242');
      }
      break;
    case 'coffee':
      r(ctx, px + 2, py - 8, 12, 12, '#3b3b46');
      r(ctx, px + 4, py - 6, 8, 4, '#56566a');
      r(ctx, px + 11, py - 6, 1, 1, C.ember);
      r(ctx, px + 6, py + 1, 4, 3, '#e9e4d4');
      break;
    case 'sink':
      r(ctx, px + 2, py + 1, 12, 4, '#9aa7b5');
      r(ctx, px + 3, py + 2, 10, 2, '#7b8896');
      r(ctx, px + 7, py - 3, 2, 4, '#c0c8d0');
      break;
    case 'vending':
      r(ctx, px + 1, py - 14, 14, 29, C.ember);
      r(ctx, px + 1, py - 14, 14, 1, '#ff8a6a');
      r(ctx, px + 3, py - 11, 8, 18, '#1b2338');
      for (let j = 0; j < 4; j++)
        for (let i = 0; i < 3; i++) r(ctx, px + 4 + i * 2 + (i > 0 ? i - 1 : 0), py - 10 + j * 4, 2, 3, [C.amber, C.mint, '#6fb7ff'][(i + j) % 3]);
      r(ctx, px + 12, py - 8, 2, 6, C.emberDark);
      r(ctx, px + 3, py + 10, 8, 3, C.emberDark);
      break;
    case 'roundTable':
      r(ctx, px + 4, py + 2, w - 8, h - 6, '#e8dcc2');
      r(ctx, px + 2, py + 4, w - 4, h - 10, '#e8dcc2');
      r(ctx, px + 4, py + h - 4, w - 8, 1, '#b9a58a');
      r(ctx, px + 12, py + 10, 4, 3, C.ember);
      r(ctx, px + 18, py + 14, 3, 3, '#ffffff');
      break;
    case 'rug':
      r(ctx, px, py, w, h, '#7a3b4f');
      r(ctx, px + 2, py + 2, w - 4, h - 4, '#8f4a5e');
      r(ctx, px + 4, py + 4, w - 8, h - 8, '#7a3b4f');
      for (let i = 6; i < w - 6; i += 6) r(ctx, px + i, py + 1, 2, 1, C.amber);
      break;
    case 'coffeeTable':
      r(ctx, px + 2, py + 3, w - 4, 9, C.woodDark);
      r(ctx, px + 2, py + 3, w - 4, 1, C.wood);
      r(ctx, px + 20, py + 5, 8, 5, '#e9e4d4');
      r(ctx, px + 40, py + 5, 3, 3, C.mint);
      break;
    case 'couch':
      r(ctx, px, py - 6, w, 9, '#3f5a9a');
      r(ctx, px, py - 6, w, 1, '#5b77b8');
      r(ctx, px, py + 3, w, 9, '#4a68ab');
      for (let i = 1; i < f.w; i++) r(ctx, px + i * T, py + 3, 1, 8, '#3a5390');
      r(ctx, px - 2, py - 4, 3, 16, '#33497f');
      r(ctx, px + w - 1, py - 4, 3, 16, '#33497f');
      r(ctx, px, py + 12, w, 2, '#24345c');
      break;
    case 'reception':
      r(ctx, px, py, w, 6, '#a8714d');
      r(ctx, px, py, w, 1, '#c48a63');
      r(ctx, px, py + 6, w, 9, C.woodDark);
      r(ctx, px, py + 9, w, 2, C.ember);
      r(ctx, px + 10, py - 6, 12, 8, C.wallCap);
      r(ctx, px + 11, py - 5, 10, 5, '#2c3a5a');
      r(ctx, px + w - 18, py + 1, 6, 3, C.amber);
      r(ctx, px + w - 16, py, 2, 1, C.amber);
      break;
    case 'booth':
      r(ctx, px + 1, py - 14, 14, 29, '#24425a');
      r(ctx, px + 3, py - 12, 10, 22, '#2f6a74');
      r(ctx, px + 4, py - 11, 3, 18, '#3e8a8f');
      r(ctx, px + 9, py - 6, 3, 6, '#1b2338');
      r(ctx, px + 1, py + 13, 14, 2, '#173040');
      break;
    case 'kiosk':
      r(ctx, px + 2, py - 10, 12, 14, '#141a2a');
      r(ctx, px + 3, py - 9, 10, 10, '#172540');
      r(ctx, px + 7, py + 4, 2, 9, '#323b4b');
      r(ctx, px + 4, py + 13, 8, 2, '#323b4b');
      break;
    case 'bench':
      r(ctx, px + 3, py + 1, 10, h - 2, C.woodDark);
      r(ctx, px + 4, py + 2, 8, h - 4, C.wood);
      break;
    case 'mat':
      r(ctx, px + 2, py + 4, w - 4, 10, '#5e4130');
      r(ctx, px + 4, py + 6, w - 8, 6, '#77543e');
      drawText(ctx, 'HI', px + w / 2 - 3, py + 7, C.amber);
      break;
    case 'whiteboard':
      r(ctx, px, py - 12, w, 22, '#9aa3b5');
      r(ctx, px + 2, py - 10, w - 4, 18, '#f4f4ef');
      // last plan someone drew: boxes and arrows
      r(ctx, px + 8, py - 7, 16, 8, C.ink);
      r(ctx, px + 9, py - 6, 14, 6, '#f4f4ef');
      r(ctx, px + 24, py - 3, 10, 1, C.ember);
      r(ctx, px + 34, py - 7, 16, 8, C.ember);
      r(ctx, px + 35, py - 6, 14, 6, '#f4f4ef');
      r(ctx, px + 50, py - 3, 10, 1, C.ink);
      r(ctx, px + 60, py - 7, 16, 8, '#2f8f6a');
      r(ctx, px + 61, py - 6, 14, 6, '#f4f4ef');
      for (let i = 0; i < 6; i++) r(ctx, px + 84 + i * 6, py - 6 + (i % 2) * 2, 4, 1, '#6fb7ff');
      for (let i = 0; i < 5; i++) r(ctx, px + 84, py - 1 + i, 30 - i * 5, 1, '#c0c6d2');
      r(ctx, px + 4, py + 8, w - 8, 2, '#7a8396');
      r(ctx, px + 20, py + 7, 4, 1, C.ember);
      r(ctx, px + 26, py + 7, 4, 1, '#2f8f6a');
      break;
    case 'frontDoor':
      r(ctx, px - 2, py + 2, w + 4, 14, '#3c231d');
      r(ctx, px, py + 4, w, 12, '#55566c');
      r(ctx, px + 15, py + 4, 2, 12, '#3c231d');
      for (let i = 0; i < w + 4; i += 4) r(ctx, px - 2 + i, py, 4, 3, i % 8 ? C.paper : C.ember); // awning
      break;
    case 'tree':
      r(ctx, px + 6, py + 6, 4, 9, '#5e3b28');
      r(ctx, px + 1, py - 10, 14, 16, '#2f6b3e');
      r(ctx, px - 1, py - 6, 18, 9, '#2f6b3e');
      r(ctx, px + 3, py - 13, 10, 4, '#2f6b3e');
      r(ctx, px + 3, py - 9, 4, 3, '#4d9a5c');
      r(ctx, px + 9, py - 4, 4, 3, '#4d9a5c');
      r(ctx, px + 1, py + 3, 14, 2, '#245431');
      r(ctx, px + 3, py + 14, 10, 2, 'rgba(8,10,20,0.25)');
      break;
    case 'bush':
      r(ctx, px + 1, py + 4, 14, 10, '#2f6b3e');
      r(ctx, px + 3, py + 2, 10, 4, '#2f6b3e');
      r(ctx, px + 4, py + 4, 3, 2, '#4d9a5c');
      r(ctx, px + 10, py + 6, 2, 2, C.ember);
      break;
    case 'streetLamp':
      r(ctx, px + 7, py - 12, 2, 26, '#2b3346');
      r(ctx, px + 4, py - 15, 8, 4, '#2b3346');
      r(ctx, px + 5, py - 12, 6, 2, C.amber);
      r(ctx, px + 5, py + 13, 6, 2, '#2b3346');
      break;
    case 'parkBench':
      r(ctx, px + 2, py + 2, w - 4, 3, C.woodDark);
      r(ctx, px + 2, py + 6, w - 4, 4, C.wood);
      r(ctx, px + 4, py + 10, 2, 4, '#2b3346');
      r(ctx, px + w - 6, py + 10, 2, 4, '#2b3346');
      break;
    case 'meetTable':
      r(ctx, px + 1, py + 1, w - 2, h - 3, '#6a4a3a');
      r(ctx, px + 1, py + 1, w - 2, 1, '#8a6a52');
      r(ctx, px + 1, py + h - 2, w - 2, 2, '#4a3226');
      for (const ox of [12, 44, 76, 108]) {
        r(ctx, px + ox, py + 5, 8, 6, '#e9e4d4');
        r(ctx, px + ox + 1, py + 6, 6, 1, '#b8b2a2');
      }
      r(ctx, px + 60, py + 16, 10, 6, '#1b2338');
      r(ctx, px + 61, py + 17, 8, 4, '#2c3a5a');
      break;
  }
}

function drawSigns(ctx) {
  // Room names, painted on the walls near each room.
  const plate = (name, cx, y) => {
    const w = textWidth(name) + 6;
    const x = Math.round(cx - w / 2);
    r(ctx, x, y, w, 9, C.wallCap);
    r(ctx, x + 1, y + 1, w - 2, 7, '#222b45');
    drawText(ctx, name, x + 3, y + 2, C.amber);
  };
  plate('DESKS', 5.5 * T, 26);
  plate('LIBRARY', 21 * T, 2);
  plate('SERVERS', 39.5 * T, 6);
  plate('KITCHEN', 12 * T, (14 + HALL_DROP) * T + 3);
  plate('MEETING', 35.5 * T, (14 + HALL_DROP) * T + 3);
}

export function renderBackground(ctx, date) {
  ctx.fillStyle = C.inkDeep;
  ctx.fillRect(0, 0, W, H);
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) if (floorKind[y][x]) drawFloorTile(ctx, floorKind[y][x], x, y);
  drawFloorLettering(ctx);
  drawWalls(ctx);
  drawWindow(ctx, 2, 4, date);
  drawWindow(ctx, 7, 9, date);
  drawWindow(ctx, 12, 14, date);
  // Furniture sorted so taller pieces behind overlap correctly.
  const flat = (f) => (f.t === 'rug' || f.t === 'mat' ? -100 : 0);
  const sorted = [...FURNITURE].sort((a, b) => flat(a) + a.y + a.h - (flat(b) + b.y + b.h));
  for (const f of sorted) drawFurniture(ctx, f);
  drawSigns(ctx);
}

// ---------------------------------------------------------------- things that move

// screens: Map of screenKey -> 'typing' | 'on' | 'dim'
export function drawLive(ctx, t, screens, busyTerminals, coffeeBrewing, date) {
  for (const f of FURNITURE) {
    const px = f.x * T;
    const py = f.y * T;
    if (f.t === 'desk') {
      const s = screens.get(f.screen);
      if (!s) continue;
      const base = s === 'typing' ? C.mint : s === 'on' ? '#5a6fa0' : '#3a4a72';
      r(ctx, px + 10, py - 6, 12, 8, base === C.mint ? '#173d35' : '#2a3658');
      const lines = s === 'typing' ? 4 : 3;
      const scroll = s === 'typing' ? Math.floor(t * 4) : 0;
      for (let k = 0; k < lines; k++) {
        const len = 3 + ((k * 5 + scroll) % 7);
        r(ctx, px + 11, py - 5 + k * 2, len, 1, base);
      }
      if (s === 'typing' && Math.floor(t * 2) % 2) r(ctx, px + 11 + ((scroll + 3) % 8), py - 5 + 6, 2, 1, C.paper);
    } else if (f.t === 'term') {
      const s = screens.get(f.screen);
      const on = Boolean(s);
      r(ctx, px + 9, py - 6, 14, 8, on ? '#0f2a22' : '#0f1d1a');
      if (on) {
        const scroll = Math.floor(t * 6);
        for (let k = 0; k < 4; k++) r(ctx, px + 10, py - 5 + k * 2, 2 + ((k * 3 + scroll) % 9), 1, C.mint);
      }
    } else if (f.t === 'kiosk') {
      const on = screens.get(f.screen);
      r(ctx, px + 3, py - 9, 10, 10, on ? '#16385a' : '#172540');
      if (on) {
        r(ctx, px + 4, py - 8, 8, 2, '#6fb7ff');
        for (let k = 0; k < 3; k++) r(ctx, px + 4, py - 5 + k * 2, 3 + ((k * 2 + Math.floor(t * 2)) % 5), 1, '#a8d4ff');
      }
    } else if (f.t === 'rack') {
      const speed = busyTerminals ? 8 : 1.5;
      for (let j = 0; j < 6; j++) {
        for (let i = 0; i < f.w * 3; i++) {
          const phase = Math.sin(t * speed + i * 1.7 + j * 2.3 + f.x);
          const c = phase > 0.6 ? C.mint : phase > 0.1 ? C.mintDim : phase > -0.8 ? '#24342e' : C.amber;
          r(ctx, px + 4 + i * 4, py - 11 + j * 4, 1, 1, c);
        }
      }
    } else if (f.t === 'coffee' && coffeeBrewing) {
      for (let k = 0; k < 3; k++) {
        const yy = (t * 6 + k * 3) % 9;
        r(ctx, px + 7 + Math.round(Math.sin(t * 3 + k) * 1), py - 10 - yy, 1, 1, 'rgba(242,234,216,0.7)');
      }
    }
  }
  // the wall clock above the library shelves keeps real time
  const cx = 29 * T + 8;
  const cy = 8;
  r(ctx, cx - 5, cy - 5, 11, 11, C.wallCap);
  r(ctx, cx - 4, cy - 4, 9, 9, C.paper);
  const hr = ((date.getHours() % 12) + date.getMinutes() / 60) / 12;
  const mn = date.getMinutes() / 60;
  for (let k = 1; k <= 3; k++) {
    r(ctx, Math.round(cx + Math.sin(mn * Math.PI * 2) * k), Math.round(cy - Math.cos(mn * Math.PI * 2) * k), 1, 1, C.ink);
  }
  for (let k = 1; k <= 2; k++) {
    r(ctx, Math.round(cx + Math.sin(hr * Math.PI * 2) * k), Math.round(cy - Math.cos(hr * Math.PI * 2) * k), 1, 1, C.ember);
  }
}

// Evening and night dim the office, with pools of lamplight left lit.
export function renderNight(ctx, date) {
  const h = date.getHours() + date.getMinutes() / 60;
  let a = 0;
  if (h >= 18 && h < 21) a = ((h - 18) / 3) * 0.42;
  else if (h >= 21 || h < 5) a = 0.42;
  else if (h >= 5 && h < 7) a = (1 - (h - 5) / 2) * 0.42;
  ctx.clearRect(0, 0, W, H);
  if (a <= 0.01) return false;
  ctx.fillStyle = `rgba(10,14,40,${a})`;
  ctx.fillRect(0, 0, W, H);
  ctx.globalCompositeOperation = 'destination-out';
  const pool = (x, y, rad) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, 'rgba(0,0,0,0.9)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  };
  for (const s of SPOTS.desk) pool(s.x * T + 8, (s.y - 1) * T, 26);
  for (const s of SPOTS.terminal) pool(s.x * T + 8, (s.y - 1) * T, 20);
  pool(15 * T + 8, 13 * T, 40);
  pool(23.5 * T, (18 + HALL_DROP) * T, 60);
  pool(39 * T, (20 + HALL_DROP) * T, 70);
  pool(5 * T, (17 + HALL_DROP) * T, 50);
  pool(11.5 * T, (22 + HALL_DROP) * T, 50);
  pool(23.5 * T, 9 * T, 60);
  pool(8.5 * T, (29 + HALL_DROP) * T, 46);
  pool(39.5 * T, (29 + HALL_DROP) * T, 46);
  pool(24 * T, (28 + HALL_DROP) * T, 30);
  // the hallway keeps its lights on: one pool over each doorway, so the lettering stays readable
  for (const x of [8, 24, 40]) pool(x * T, 16.5 * T, 70);
  ctx.globalCompositeOperation = 'source-over';
  return true;
}
