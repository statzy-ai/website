// Where each order's piece goes in each picture. A piece's thickness is its order's total, at the same scale in all of a
// picture, so a stack of pieces is as tall as the revenue it stands for: the bars are not drawn to a number, they add up
// to it.

import {
  CATEGORIES,
  HOURS,
  LAST_YEAR,
  LOW_WEEK,
  ORDER_COUNT,
  STORES,
  WEEKDAYS,
  WEEKS,
  count,
  hourLabel,
  sum,
  thousands,
  where,
  type Orders,
} from './orders';
import { clamp, hex, mix, type Vec3 } from './math';

/** Pieces that are not orders: last year's bars. */
export const EXTRA = 8;
export const PIECES = ORDER_COUNT + EXTRA;

/** World units per dollar. The average order is half a unit thick. */
const SCALE = 0.5 / 76.29;
const FOOT = 0.49;
const SEAM = 0.01;
/** How round a piece is, from a disc with a clean edge, 0, to an ellipsoid, 2. */
const DISC = 0;
const PEBBLE = 0.86;
const DOME = 2;
/** How much a bar turns on itself, in radians by unit of height. */
const TWIST = 0.1;

export type Question = 'weeks' | 'hours' | 'categories';

export interface Group {
  name: string;
  rows: number[];
  value: number;
  min: Vec3;
  max: Vec3;
  /** Told apart in the picture, with a word and not only with its color. */
  alert?: boolean;
}

export interface Label {
  at: Vec3;
  text: string;
  /** Said instead where there is little room. */
  short?: string;
  kind: 'axis' | 'value' | 'alert' | 'patch';
  /** Hidden first when there is little room. */
  minor?: boolean;
  side?: 'left' | 'right';
}

/** Where a piece rests, and how it is turned. */
export interface Goal {
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
}

export interface Layout {
  pos: Float32Array;
  quat: Float32Array;
  half: Float32Array;
  color: Float32Array;
  /** When each piece leaves, from 0 to 1. */
  delay: Float32Array;
  /** How much each piece fades into the ground. */
  dim: Float32Array;
  round: Float32Array;
  /** For a picture that moves by itself: where a piece is at a moment, given where it rests and its light. */
  live?: (i: number, now: number, glow: number, goal: Goal) => void;
  groups: Group[];
  groupOf: Int16Array;
  labels: Label[];
  min: Vec3;
  max: Vec3;
  /** Degrees: around, and above the ground. */
  view: [number, number];
}

const ramp = (...stops: string[]) => {
  const c = stops.map(hex);
  return (v: number): Vec3 => {
    const at = clamp(v) * (c.length - 1);
    const k = Math.min(c.length - 2, Math.floor(at));
    return [0, 1, 2].map((i) => mix(c[k][i], c[k + 1][i], at - k)) as Vec3;
  };
};
const green = ramp('#04705a', '#078f6d', '#0dab80', '#3cc79c');
const signal = ramp('#d8430d', '#ee561c', '#f97237', '#ff9563');
const field = ramp('#e9fff6', '#9fe6cb', '#3fc79b', '#0b9a75', '#0f6a66', '#0d3f4a');
const BY_STORE = ['#12535c', '#06ad7d', '#f4fffa', '#59cfa9'].map(hex);
const BEFORE = hex('#f6fffb');

const FLAT = [0, 0, 0, 1];
const ALONG_X = [0, 0, -Math.SQRT1_2, Math.SQRT1_2];
const FACING = [Math.SQRT1_2, 0, 0, Math.SQRT1_2];

/** The same scramble every time, so a piece has its own place in every picture. */
const noise = (i: number, k = 0) => {
  const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

const thick = (o: Orders, i: number) => (o.cents[i] / 100) * SCALE;

function blank(): Layout {
  const quat = new Float32Array(PIECES * 4);
  for (let i = 0; i < PIECES; i++) quat[i * 4 + 3] = 1;
  const pos = new Float32Array(PIECES * 3);
  for (let i = ORDER_COUNT; i < PIECES; i++) pos[i * 3 + 1] = -2;
  return {
    pos,
    quat,
    half: new Float32Array(PIECES * 3),
    color: new Float32Array(PIECES * 3).fill(0.5),
    delay: new Float32Array(PIECES),
    dim: new Float32Array(PIECES),
    round: new Float32Array(PIECES).fill(PEBBLE),
    groups: [],
    groupOf: new Int16Array(PIECES).fill(-1),
    labels: [],
    min: [0, 0, 0],
    max: [0, 0, 0],
    view: [-24, 24],
  };
}

function place(l: Layout, i: number, x: number, y: number, z: number, h: Vec3, color: Vec3, quat: number[] = FLAT) {
  l.pos.set([x, y, z], i * 3);
  l.half.set(h, i * 3);
  l.color.set(color, i * 3);
  l.quat.set(quat, i * 4);
}

/** A strand of a bar: where it stands, half its width, and how much lower than the middle one it ends. */
interface Strand {
  x: number;
  z: number;
  wide: number;
  low: number;
}

/** From the middle of a bar to its outside. */
const GIRTH = 2.44;
/** A bar is a fluted column: twelve strands around a wide one. */
const BAR: Strand[] = [
  { x: 0, z: 0, wide: 1.86, low: 0 },
  ...Array.from({ length: 12 }, (_, k) => ({ x: Math.cos((k * Math.PI) / 6) * 1.88, z: Math.sin((k * Math.PI) / 6) * 1.88, wide: 0.56, low: 0.75 })),
];
/** How much a bar rises by dollar, all its strands together. */
const BAR_SCALE = SCALE / 19;
const TOWER: Strand[] = [{ x: 0, z: 0, wide: 1.12, low: 0 }];
const TOWER_SCALE = SCALE / 4.4;

/** Where a piece goes in a bar: beside its middle and along it, half its size, and how round it is. */
type Put = (i: number, cx: number, cz: number, y: number, half: Vec3, round: number) => void;

/**
 * Piles rows on the strands, always on the one that lacks most, and returns the height. `scale` is how much the bar
 * rises by dollar. With `close`, each strand ends in one of the largest orders, as a dome as high as its total.
 */
function pile(o: Orders, rows: number[], strands: Strand[], scale: number, put: Put, close = true, heights = new Float32Array(strands.length)) {
  const thickness = (i: number) => (o.cents[i] / 100) * scale * strands.length;
  const order = rows.slice().sort((a, b) => noise(a) - noise(b));
  const last = close ? order.splice(Math.floor(order.length * 0.7)).sort((a, b) => o.cents[b] - o.cents[a]) : [];
  const domes = last.splice(0, strands.length);
  // The strands wind around the middle one, as those of a rope do.
  const lay = (i: number, k: number, y: number, half: number, round: number) => {
    const { x, z, wide } = strands[k];
    const c = Math.cos(y * TWIST);
    const n = Math.sin(y * TWIST);
    put(i, x * c + z * n, z * c - x * n, y, [wide, half, wide], round);
  };
  // From thick to thin, which leaves them all almost as high.
  for (const i of order.concat(last)) {
    let least = 0;
    for (let s = 1; s < strands.length; s++) if (heights[s] + strands[s].low < heights[least] + strands[least].low) least = s;
    const t = thickness(i);
    lay(i, least, heights[least] + t / 2, t / 2, DISC);
    heights[least] += t;
  }
  domes.forEach((i, s) => {
    const t = thickness(i);
    // Its lower half is inside the strand: what shows is as high as its total.
    lay(i, s, heights[s], t, DOME);
    heights[s] += t;
  });
  return heights.reduce((a, b) => Math.max(a, b), 0);
}

/** The orders as they are in the database, one after another, on a slow swell. */
export function table(o: Orders): Layout {
  const l = blank();
  const nx = 104;
  const nz = Math.ceil(ORDER_COUNT / nx);
  const pitch = 1.16;
  const swell = (x: number, z: number, now: number) => Math.sin(x * 0.13 + z * 0.07 - now * 1.1) * 0.9 + Math.sin(z * 0.17 - x * 0.05 + now * 0.8) * 0.7;
  for (let i = 0; i < ORDER_COUNT; i++) {
    const t = thick(o, i);
    const row = Math.floor(i / nx);
    const x = ((i % nx) - (nx - 1) / 2 + (row % 2 ? 0.25 : -0.25)) * pitch;
    const z = (row - (nz - 1) / 2) * pitch;
    place(l, i, x, 1.9 + t / 2, z, [FOOT, t / 2 - SEAM, FOOT], green(0.42 + swell(x, z, 0) * 0.26 + (noise(i, 3) - 0.5) * 0.2));
    // It empties as a wave goes: from one end to the other, not here and there.
    l.delay[i] = 0;
  }
  l.live = (_, now, __, goal) => {
    goal.y += swell(goal.x, goal.z, now);
  };
  // Framed by its left edge: it goes on past the right one, as tables do.
  l.min = [-66, 0, -31];
  l.max = [22, 3, 31];
  l.view = [-20, 27];
  return l;
}

const WEEK_PITCH = 8.4;
const weekX = (w: number) => (w - (WEEKS.length - 1) / 2) * WEEK_PITCH;

/** Revenue by week, with last year's beside it. With `stores`, only the orders those stores took. */
export function weeks(o: Orders, stores?: readonly number[]): Layout {
  const l = blank();
  const shift = stores ? 0 : -1;
  WEEKS.forEach((name, w) => {
    const rows = where(o, (i) => o.week[i] === w && (!stores || stores.includes(o.store[i])));
    const alert = !stores && w === LOW_WEEK;
    const x = weekX(w) + shift;
    const heights = new Float32Array(BAR.length);
    let height = 0;
    const put: Put = (i, cx, cz, y, half, round) => {
      const shade = (y / 23) * 0.86 + noise(i, 3) * 0.14;
      place(l, i, x + cx, y, cz, half, stores ? BY_STORE[o.store[i]] : alert ? signal(shade) : green(shade));
      l.delay[i] = (w / WEEKS.length) * 0.42 + (y / 22) * 0.53 + noise(i, 1) * 0.05;
      l.groupOf[i] = w;
      l.round[i] = round;
    };
    // By store, each one is a band of its bar.
    const bands = stores ? stores.map((s) => rows.filter((i) => o.store[i] === s)) : [rows];
    bands.forEach((band, k) => {
      height = pile(o, band, BAR, BAR_SCALE, put, k === bands.length - 1, heights);
    });
    const value = sum(o, rows);
    l.groups.push({ name, rows, value, min: [x - GIRTH, 0, -GIRTH], max: [x + GIRTH, height, GIRTH], alert });
    l.labels.push({ at: [weekX(w), 0, 3.9], text: name, kind: 'axis', minor: w % 2 === 1 });
    if (stores) l.labels.push({ at: [x, height + 1.2, 0], text: thousands(value), kind: 'value', minor: w % 2 === 1 });
    else if (alert) l.labels.push({ at: [x, height + 1.2, 0], text: `${thousands(value)}, below last year`, short: 'Below last year', kind: 'alert' });
    else l.labels.push({ at: [x, height + 1.2, 0], text: thousands(value), kind: 'value', minor: true });

    if (!stores) {
      const e = ORDER_COUNT + w;
      const h = LAST_YEAR[w] * BAR_SCALE;
      // One smooth column: of last year there is a total, not its orders. It starts under the ground, so it stands on it.
      place(l, e, x + 3.75, h / 2 - 0.5, 0, [1.02, h / 2 + 0.5, 1.02], BEFORE);
      l.round[e] = 1;
      l.delay[e] = 0.1 + (w / WEEKS.length) * 0.4;
    }
  });
  if (stores) {
    // What the database does not return never arrives: those pieces go under the ground.
    for (let i = 0; i < ORDER_COUNT; i++) {
      if (stores.includes(o.store[i])) continue;
      const x = weekX(o.week[i]);
      place(l, i, x + (noise(i, 5) - 0.5) * 4, -3 - noise(i, 6) * 3, (noise(i, 7) - 0.5) * 4, [FOOT, 0.1, FOOT], BY_STORE[o.store[i]]);
      l.delay[i] = noise(i, 1) * 0.3;
    }
  }
  l.min = [weekX(0) - 3.3, 0, -2.4];
  l.max = [weekX(7) + 3.3, 21.8, 2.8];
  l.view = [-22, 20];
  return l;
}

/** Revenue by weekday and hour: a field of towers, darker where more is sold. */
export function hours(o: Orders): Layout {
  const l = blank();
  const pitch = 3;
  const groups = WEEKDAYS.flatMap((d, day) =>
    HOURS.map((_, h) => {
      const rows = where(o, (i) => o.weekday[i] === day && o.hour[i] === h);
      return { day, h, rows, value: sum(o, rows), name: `${d} ${hourLabel(h)}` };
    }),
  );
  const top = Math.max(...groups.map((g) => g.value));
  groups.forEach((g, k) => {
    const x = (g.h - (HOURS.length - 1) / 2) * pitch;
    const z = (g.day - (WEEKDAYS.length - 1) / 2) * pitch;
    const level = Math.pow(g.value / top, 0.8);
    const height = pile(o, g.rows, TOWER, TOWER_SCALE, (i, cx, cz, y, half, round) => {
      place(l, i, x + cx, y, z + cz, half, field(level + (noise(i, 3) - 0.5) * 0.1));
      l.delay[i] = (g.h / HOURS.length) * 0.35 + (g.day / 7) * 0.2 + (y / 20) * 0.4 + noise(i, 1) * 0.05;
      l.groupOf[i] = k;
      l.round[i] = round;
    });
    l.groups.push({ name: g.name, rows: g.rows, value: g.value, min: [x - 1.12, 0, z - 1.12], max: [x + 1.12, height, z + 1.12] });
    if (g.value === top) l.labels.push({ at: [x, height + 1.2, z], text: `${g.name}, ${thousands(g.value)}`, kind: 'value' });
  });
  HOURS.forEach((_, h) => {
    if (h % 2 === 0) l.labels.push({ at: [(h - 6.5) * pitch, 0, 11.8], text: hourLabel(h), kind: 'axis', minor: h % 4 !== 0 });
  });
  WEEKDAYS.forEach((d, k) => l.labels.push({ at: [-22.4, 0, (k - 3) * pitch], text: d, kind: 'axis', side: 'left', minor: k % 2 === 1 }));
  l.min = [-22, 0, -10.5];
  l.max = [22, 15, 11.5];
  l.view = [-31, 34];
  return l;
}

/** Revenue by category: bars lying on the ground, the longest at the back. */
export function categories(o: Orders): Layout {
  const l = blank();
  const pitch = 6.4;
  const groups = CATEGORIES.map((name, c) => {
    const rows = where(o, (i) => o.category[i] === c);
    return { name, rows, value: sum(o, rows) };
  }).sort((a, b) => b.value - a.value);
  const long = groups[0].value * BAR_SCALE;
  groups.forEach((g, k) => {
    const z = (k - (groups.length - 1) / 2) * pitch;
    const length = pile(o, g.rows, BAR, BAR_SCALE, (i, cy, cz, x, half, round) => {
      place(l, i, x - long / 2, cy + GIRTH, z + cz, half, green((x / long) * 0.86 + noise(i, 3) * 0.14), ALONG_X);
      l.delay[i] = (k / 5) * 0.25 + (x / long) * 0.68 + noise(i, 1) * 0.07;
      l.groupOf[i] = k;
      l.round[i] = round;
    });
    l.groups.push({ name: g.name, rows: g.rows, value: g.value, min: [-long / 2, 0, z - GIRTH], max: [length - long / 2, GIRTH * 2, z + GIRTH] });
    l.labels.push({ at: [-long / 2 - 1, 1.6, z], text: g.name, kind: 'axis', side: 'left' });
    l.labels.push({ at: [length - long / 2 + 2.4, 2, z], text: thousands(g.value), kind: 'value', side: 'right' });
  });
  l.min = [-long / 2 - 9, 0, -15];
  l.max = [long / 2 + 5, 5, 15];
  l.view = [-18, 40];
  return l;
}

/** One bar taken out of the picture and laid on the ground as the orders it is made of, by store. */
export function opened(o: Orders, base: Layout, g: number): Layout {
  const group = base.groups[g];
  const l: Layout = {
    ...base,
    pos: base.pos.slice(),
    quat: base.quat.slice(),
    half: base.half.slice(),
    color: base.color.slice(),
    delay: new Float32Array(PIECES),
    round: base.round.slice(),
    dim: new Float32Array(PIECES).fill(0.62),
    labels: [],
  };
  const pitch = 1.22;
  const nx = group.rows.length > 900 ? 18 : group.rows.length > 300 ? 13 : 9;
  const gap = 2.6;
  const wide = nx * pitch;
  const front = base.max[2] + 6;
  let deep = 0;
  STORES.forEach((name, s) => {
    const rows = group.rows.filter((i) => o.store[i] === s).sort((a, b) => o.cents[b] - o.cents[a]);
    const left = (s - 1.5) * (wide + gap) - wide / 2 + pitch / 2;
    rows.forEach((i, k) => {
      const t = thick(o, i);
      const row = Math.floor(k / nx);
      const x = left + ((k % nx) + (row % 2 ? 0.25 : -0.25)) * pitch;
      const z = front + row * pitch;
      place(l, i, x, t / 2, z, [FOOT, t / 2 - SEAM, FOOT], [l.color[i * 3], l.color[i * 3 + 1], l.color[i * 3 + 2]]);
      l.dim[i] = 0;
      l.round[i] = PEBBLE;
      l.delay[i] = 0.7 * (1 - k / Math.max(1, rows.length)) + 0.3 * noise(i, 1);
    });
    deep = Math.max(deep, Math.ceil(rows.length / nx) * pitch);
    const near = front + Math.ceil(rows.length / nx) * pitch + 1.5;
    l.labels.push({ at: [left + (wide - pitch) / 2, 0, near], text: `${name}: ${count(rows.length)} orders`, short: `${name} ${count(rows.length)}`, kind: 'patch' });
  });
  const reach = 2 * (wide + gap);
  l.min = [-reach + gap / 2, 0, Math.min(-2, front - 14)];
  l.max = [reach - gap / 2, 10, front + deep + 2];
  l.view = [-22, 44];
  return l;
}

/** All the orders packed together, in a ball that turns. The ones being read come out of it. */
export function globe(o: Orders): Layout {
  const l = blank();
  const outside = 9.3;
  const up = outside + 1.6;
  const golden = Math.PI * (3 - Math.sqrt(5));
  let i = 0;
  // From the skin in, as many on each shell as fit.
  for (let r = outside; r > 0.6 && i < ORDER_COUNT; r -= 0.72) {
    const fit = Math.min(Math.floor((4 * Math.PI * r * r) / 1.02), ORDER_COUNT - i);
    for (let k = 0; k < fit; k++, i++) {
      const y = 1 - ((k + 0.5) / fit) * 2;
      const s = Math.sqrt(1 - y * y);
      const a = k * golden;
      const [nx, nz] = [Math.cos(a) * s, Math.sin(a) * s];
      const t = thick(o, i);
      // Turned so that its thickness looks out.
      const w = Math.sqrt((1 + y) / 2) || 1e-4;
      place(l, i, nx * r, up + y * r, nz * r, [FOOT, t / 2, FOOT], green(0.3 + y * 0.3 + noise(i, 3) * 0.3), [nz / (2 * w), 0, -nx / (2 * w), w]);
      l.delay[i] = ((y + 1) / 2) * 0.55 + (1 - r / outside) * 0.1 + noise(i, 1) * 0.35;
    }
  }
  l.live = (_, now, glow, g) => {
    const a = now * 0.16;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const out = 1 + glow * 0.13;
    const x = g.x * out;
    const z = g.z * out;
    g.x = x * c + z * s;
    g.z = z * c - x * s;
    g.y = up + (g.y - up) * out;
    // The same turn, before its own.
    const hc = Math.cos(a / 2);
    const hs = Math.sin(a / 2);
    const { qx, qy, qz, qw } = g;
    g.qx = hc * qx + hs * qz;
    g.qy = hc * qy + hs * qw;
    g.qz = hc * qz - hs * qx;
    g.qw = hc * qw - hs * qy;
  };
  l.min = [-outside, 0.6, -outside];
  l.max = [outside, up + outside, outside];
  l.view = [-30, 16];
  return l;
}

/** Statzy's mark: three report bars, the middle one ending in a spark. */
export function mark(o: Orders): Layout {
  const l = blank();
  const parts: [string, Vec3][] = [
    ['M414 344H668C703.35 344 732 372.65 732 408C732 443.35 703.35 472 668 472H414C378.65 472 350 443.35 350 408C350 372.65 378.65 344 414 344Z', hex('#bdf2e0')],
    [
      'M300 524H650C775 524 828 470 858 267C861 247 874 236 892 236C910 236 921 248 924 267C954 467 1010 524 1201 565C1218 569 1227 577 1227 590C1227 603 1218 611 1201 615C1027 649 971 701 934 873C930 893 920 904 903 904C886 904 877 893 873 873C839 716 777 655 650 655H300C264 655 234 626 234 590C234 553 264 524 300 524Z',
      hex('#06ad7d'),
    ],
    ['M201.5 713H710.5C747.78 713 778 743.22 778 780.5C778 817.78 747.78 848 710.5 848H201.5C164.22 848 134 817.78 134 780.5C134 743.22 164.22 713 201.5 713Z', hex('#59cfa9')],
  ];
  const cells = parts.flatMap(([d], part) => inlay(d, MARK_STEP).map(([x, y]) => ({ x, y, part })));
  for (let i = 0; i < ORDER_COUNT; i++) {
    const c = cells[i % cells.length];
    const layer = Math.floor(i / cells.length);
    const t = thick(o, i);
    const x = (c.x - 680) / MARK_STEP + (layer === 1 ? 0.42 : 0);
    const y = (904 - c.y) / MARK_STEP + 1 + (layer === 1 ? 0.42 : 0);
    if (layer > 1) {
      place(l, i, x, y, -0.9, [0.1, 0.1, 0.1], parts[c.part][1], FACING);
      continue;
    }
    // Here the pieces are almost even: a mark is read by its outline.
    const deep = 0.35 + Math.min(t, 1) * 0.12;
    place(l, i, x, y, layer ? -deep - 0.02 : deep, [FOOT, deep, FOOT], parts[c.part][1], FACING);
    l.delay[i] = ((x + 56) / 112) * 0.85 + noise(i, 1) * 0.15;
  }
  l.min = [-546 / MARK_STEP, 0, -1];
  l.max = [547 / MARK_STEP, 670 / MARK_STEP, 1];
  l.view = [-20, 8];
  return l;
}

/** Between two pieces of the mark, in the units of its drawing: the least with which the orders fill it two deep. */
const MARK_STEP = 11.3;

/** Points along an outline, `every` so far. It knows the commands its drawings use: M, H, C and Z. */
function outline(d: string, every: number): [number, number][] {
  const line: [number, number][] = [];
  for (const [, command, rest] of d.matchAll(/([MHCZ])([^MHCZ]*)/g)) {
    const n = rest.trim().split(/\s+/).map(Number);
    const [x, y] = line.at(-1) ?? [0, 0];
    if (command === 'M') line.push([n[0], n[1]]);
    if (command === 'H') line.push([n[0], y]);
    if (command !== 'C') continue;
    for (let at = 0; at < n.length; at += 6) {
      const [x0, y0] = at ? [n[at - 2], n[at - 1]] : [x, y];
      const [x1, y1, x2, y2, x3, y3] = n.slice(at, at + 6);
      for (let k = 1; k <= 48; k++) {
        const u = k / 48;
        const v = 1 - u;
        const [a, b, c, e] = [v * v * v, 3 * v * v * u, 3 * v * u * u, u * u * u];
        line.push([a * x0 + b * x1 + c * x2 + e * x3, a * y0 + b * y1 + c * y2 + e * y3]);
      }
    }
  }
  const points: [number, number][] = [];
  let left = 0;
  for (let k = 1; k < line.length; k++) {
    const [[x0, y0], [x1, y1]] = [line[k - 1], line[k]];
    const long = Math.hypot(x1 - x0, y1 - y0);
    for (; left < long; left += every) points.push([mix(x0, x1, left / long), mix(y0, y1, left / long)]);
    left -= long;
  }
  return points;
}

const ends = (v: number[]) => [Math.min(...v), Math.max(...v)];

/** Fills an outline as a jeweler sets stones: a row along the edge, another inside it, and so on to the middle. */
function inlay(d: string, step: number): [number, number][] {
  const shape = new Path2D(d);
  const ctx = document.createElement('canvas').getContext('2d')!;
  const edge = outline(d, 3);
  const coarse = edge.filter((_, k) => k % 2 === 0);
  /** Whether a point is at least this far from the edge. */
  const off = (x: number, y: number, far: number) => {
    for (const [ex, ey] of coarse) if ((ex - x) ** 2 + (ey - y) ** 2 < far * far) return false;
    return true;
  };

  // The stones, and a list of those in each square of a grid a step wide, to find the ones near a point.
  const xs = new Float32Array(ORDER_COUNT);
  const ys = new Float32Array(ORDER_COUNT);
  let count = 0;
  const across = 256;
  const first = new Int16Array(across * across).fill(-1);
  const after = new Int16Array(ORDER_COUNT);
  const square = (x: number, y: number) => Math.floor(y / step) * across + Math.floor(x / step);
  const list = (k: number) => {
    const s = square(xs[k], ys[k]);
    after[k] = first[s];
    first[s] = k;
  };
  const free = (x: number, y: number, room: number) => {
    const here = square(x, y);
    for (let a = -across; a <= across; a += across)
      for (let b = -1; b <= 1; b++)
        for (let k = first[here + a + b]; k >= 0; k = after[k]) if ((xs[k] - x) ** 2 + (ys[k] - y) ** 2 < room * room) return false;
    return ctx.isPointInPath(shape, x, y);
  };
  const add = (x: number, y: number) => {
    if (count === ORDER_COUNT) return;
    xs[count] = x;
    ys[count] = y;
    list(count++);
  };

  let rim = 0;
  for (let row = 0; row < 8; row++) {
    const deep = (0.5 + row * 0.9) * step;
    edge.forEach(([px, py], k) => {
      const [qx, qy] = edge[(k + 1) % edge.length];
      const l = Math.hypot(qx - px, qy - py) || 1;
      const x = px - ((qy - py) / l) * deep;
      const y = py + ((qx - px) / l) * deep;
      // Past the middle it would come too near the other side.
      if (free(x, y, step * 0.97) && off(x, y, deep - step * 0.12)) add(x, y);
    });
    if (row === 0) rim = count;
  }

  // Then what the rows leave empty where they meet. Each stone gives way to those too near it, except the ones on the
  // edge, until they are all as far apart, and that makes room for a few more.
  const [x0, x1] = ends(edge.map((e) => e[0]));
  const [y0, y1] = ends(edge.map((e) => e[1]));
  const fill = () => {
    for (let y = y0; y < y1; y += step / 3) for (let x = x0; x < x1; x += step / 3) if (free(x, y, step * 0.72) && off(x, y, step * 0.7)) add(x, y);
  };
  fill();
  const reach = step * 1.12;
  for (let pass = 1; pass <= 45; pass++) {
    first.fill(-1);
    for (let k = 0; k < count; k++) list(k);
    for (let k = rim; k < count; k++) {
      const x = xs[k];
      const y = ys[k];
      const here = square(x, y);
      let mx = 0;
      let my = 0;
      for (let a = -2 * across; a <= 2 * across; a += across)
        for (let b = -2; b <= 2; b++)
          for (let q = first[here + a + b]; q >= 0; q = after[q]) {
            const dx = x - xs[q];
            const dy = y - ys[q];
            const d = Math.sqrt(dx * dx + dy * dy);
            if (d === 0 || d > reach) continue;
            mx += (dx / d) * (reach - d);
            my += (dy / d) * (reach - d);
          }
      xs[k] += mx * 0.28;
      ys[k] += my * 0.28;
    }
    if (pass === 15 || pass === 30) fill();
  }
  return Array.from({ length: count }, (_, k) => [xs[k], ys[k]]);
}

export const pictures: Record<Question, (o: Orders) => Layout> = { weeks, hours, categories };
