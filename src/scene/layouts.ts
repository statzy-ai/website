// Where each order's block goes in each picture. A block's thickness is its order's total, always
// at the same scale, so a stack of blocks is as tall as the revenue it stands for: the bars are
// not drawn to a number, they add up to it.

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
import { hex, type Vec3 } from './math';

/** Blocks that are not orders: last year's bars. */
export const EXTRA = 8;
export const BLOCKS = ORDER_COUNT + EXTRA;

/** World units per dollar. The average order is half a unit thick. */
const SCALE = 0.5 / 76.29;
const FOOT = 0.47;
const SEAM = 0.014;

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

export interface Layout {
  pos: Float32Array;
  quat: Float32Array;
  half: Float32Array;
  color: Float32Array;
  /** When each block leaves, from 0 to 1. */
  delay: Float32Array;
  /** How much each block fades into the ground. */
  dim: Float32Array;
  groups: Group[];
  groupOf: Int16Array;
  labels: Label[];
  min: Vec3;
  max: Vec3;
  /** Degrees: around, and above the ground. */
  view: [number, number];
}

const GREENS = ['#078a69', '#089a75', '#08a67d', '#14b189'].map(hex);
const BY_STORE = ['#12535c', '#06ad7d', '#f4fffa', '#59cfa9'].map(hex);
const RAMP = ['#e9fff6', '#9fe6cb', '#3fc79b', '#0b9a75', '#0f6a66', '#0d3f4a'].map(hex);
const BEFORE = hex('#f6fffb');
const SIGNAL = ['#f0551a', '#f56127', '#f76a31', '#f9743c'].map(hex);

const FLAT = [0, 0, 0, 1];
const ALONG_X = [0, 0, -Math.SQRT1_2, Math.SQRT1_2];
const FACING = [Math.SQRT1_2, 0, 0, Math.SQRT1_2];

/** The same scramble every time, so a block has its own place in every picture. */
const noise = (i: number, k = 0) => {
  const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

const thick = (o: Orders, i: number) => (o.cents[i] / 100) * SCALE;

function blank(): Layout {
  const quat = new Float32Array(BLOCKS * 4);
  for (let i = 0; i < BLOCKS; i++) quat[i * 4 + 3] = 1;
  const pos = new Float32Array(BLOCKS * 3);
  for (let i = ORDER_COUNT; i < BLOCKS; i++) pos[i * 3 + 1] = -2;
  return {
    pos,
    quat,
    half: new Float32Array(BLOCKS * 3),
    color: new Float32Array(BLOCKS * 3).fill(0.5),
    delay: new Float32Array(BLOCKS),
    dim: new Float32Array(BLOCKS),
    groups: [],
    groupOf: new Int16Array(BLOCKS).fill(-1),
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

/** Piles rows on a grid of nx by nz columns, always on the lowest one, and returns the height. */
function pile(
  o: Orders,
  rows: number[],
  nx: number,
  nz: number,
  put: (i: number, cx: number, cz: number, y: number, t: number) => void,
  heights = new Float32Array(nx * nz),
) {
  const order = rows.slice().sort((a, b) => noise(a) - noise(b));
  // The last third goes from thick to thin, which leaves the top almost even.
  const cut = Math.floor(order.length * 0.66);
  const top = order.splice(cut).sort((a, b) => o.cents[b] - o.cents[a]);
  for (const i of order.concat(top)) {
    let low = 0;
    for (let c = 1; c < heights.length; c++) if (heights[c] < heights[low]) low = c;
    const t = thick(o, i);
    put(i, (low % nx) - (nx - 1) / 2, Math.floor(low / nx) - (nz - 1) / 2, heights[low] + t / 2, t);
    heights[low] += t;
  }
  return heights.reduce((a, b) => Math.max(a, b), 0);
}

/** The orders as they are in the database: one after another. */
export function table(o: Orders): Layout {
  const l = blank();
  const nx = 104;
  const nz = Math.ceil(ORDER_COUNT / nx);
  const pitch = 1.16;
  for (let i = 0; i < ORDER_COUNT; i++) {
    const t = thick(o, i);
    const x = ((i % nx) - (nx - 1) / 2) * pitch;
    const z = (Math.floor(i / nx) - (nz - 1) / 2) * pitch;
    place(l, i, x, t / 2, z, [FOOT, t / 2 - SEAM, FOOT], GREENS[Math.floor(noise(i, 3) * 4)]);
    l.delay[i] = noise(i, 1);
  }
  // Framed by its left edge: it goes on past the right one, as tables do.
  l.min = [-62, 0, -31];
  l.max = [22, 2, 31];
  l.view = [-20, 27];
  return l;
}

const WEEK_PITCH = 8.1;
const weekX = (w: number) => (w - (WEEKS.length - 1) / 2) * WEEK_PITCH;

/** Revenue by week, with last year's beside it. With `stores`, only the orders those stores took. */
export function weeks(o: Orders, stores?: readonly number[]): Layout {
  const l = blank();
  const side = 4;
  const shift = stores ? 0 : -0.95;
  WEEKS.forEach((name, w) => {
    const rows = where(o, (i) => o.week[i] === w && (!stores || stores.includes(o.store[i])));
    const alert = !stores && w === LOW_WEEK;
    const x = weekX(w) + shift;
    const heights = new Float32Array(side * side);
    let height = 0;
    const put = (i: number, cx: number, cz: number, y: number, t: number) => {
      const shade = Math.floor(noise(i, 3) * 4);
      place(l, i, x + cx, y, cz, [FOOT, t / 2 - SEAM, FOOT], stores ? BY_STORE[o.store[i]] : alert ? SIGNAL[shade] : GREENS[shade]);
      l.delay[i] = (w / WEEKS.length) * 0.5 + (y / 26) * 0.4 + noise(i, 1) * 0.1;
      l.groupOf[i] = w;
    };
    // By store, each one is a band of its bar.
    const bands = stores ? stores.map((s) => rows.filter((i) => o.store[i] === s)) : [rows];
    for (const band of bands) height = pile(o, band, side, side, put, heights);
    const value = sum(o, rows);
    l.groups.push({ name, rows, value, min: [x - 2, 0, -2], max: [x + 2, height, 2], alert });
    l.labels.push({ at: [weekX(w), 0, 3.4], text: name, kind: 'axis', minor: w % 2 === 1 });
    if (stores) l.labels.push({ at: [x, height + 1.2, 0], text: thousands(value), kind: 'value', minor: w % 2 === 1 });
    else if (alert) l.labels.push({ at: [x, height + 1.2, 0], text: `${thousands(value)}, below last year`, short: 'Below last year', kind: 'alert' });
    else l.labels.push({ at: [x, height + 1.2, 0], text: thousands(value), kind: 'value', minor: true });

    if (!stores) {
      const e = ORDER_COUNT + w;
      const h = (LAST_YEAR[w] * SCALE) / (side * side);
      place(l, e, x + 2.95, h / 2, 0, [0.62, h / 2, 1.97], BEFORE);
      l.delay[e] = 0.1 + (w / WEEKS.length) * 0.4;
    }
  });
  if (stores) {
    // What the database does not return never arrives: those blocks go under the ground.
    for (let i = 0; i < ORDER_COUNT; i++) {
      if (stores.includes(o.store[i])) continue;
      const x = weekX(o.week[i]);
      place(l, i, x + (noise(i, 5) - 0.5) * 4, -3 - noise(i, 6) * 3, (noise(i, 7) - 0.5) * 4, [FOOT, 0.1, FOOT], BY_STORE[o.store[i]]);
      l.delay[i] = noise(i, 1) * 0.3;
    }
  }
  l.min = [weekX(0) - 3, 0, -2];
  l.max = [weekX(7) + 3, 25.5, 2.6];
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
    const level = Math.pow(g.value / top, 0.8) * (RAMP.length - 1);
    const height = pile(o, g.rows, 2, 2, (i, cx, cz, y, t) => {
      const c = Math.min(RAMP.length - 1, Math.max(0, Math.round(level + (noise(i, 3) - 0.5) * 0.7)));
      place(l, i, x + cx, y, z + cz, [FOOT, t / 2 - SEAM, FOOT], RAMP[c]);
      l.delay[i] = (g.h / HOURS.length) * 0.35 + (g.day / 7) * 0.2 + (y / 20) * 0.35 + noise(i, 1) * 0.1;
      l.groupOf[i] = k;
    });
    l.groups.push({ name: g.name, rows: g.rows, value: g.value, min: [x - 1, 0, z - 1], max: [x + 1, height, z + 1] });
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
  const long = (groups[0].value * SCALE) / 16;
  groups.forEach((g, k) => {
    const z = (k - (groups.length - 1) / 2) * pitch;
    const length = pile(o, g.rows, 4, 4, (i, cy, cz, x, t) => {
      place(l, i, x - long / 2, cy + 2, z + cz, [FOOT, t / 2 - SEAM, FOOT], GREENS[Math.floor(noise(i, 3) * 4)], ALONG_X);
      l.delay[i] = (k / 5) * 0.25 + (x / long) * 0.55 + noise(i, 1) * 0.2;
      l.groupOf[i] = k;
    });
    l.groups.push({ name: g.name, rows: g.rows, value: g.value, min: [-long / 2, 0, z - 2], max: [length - long / 2, 4, z + 2] });
    l.labels.push({ at: [-long / 2 - 1, 1.6, z], text: g.name, kind: 'axis', side: 'left' });
    l.labels.push({ at: [length - long / 2 + 2.4, 2, z], text: thousands(g.value), kind: 'value', side: 'right' });
  });
  l.min = [-long / 2 - 9, 0, -15];
  l.max = [long / 2 + 5, 4, 15];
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
    delay: new Float32Array(BLOCKS),
    dim: new Float32Array(BLOCKS).fill(0.62),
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
      const x = left + (k % nx) * pitch;
      const z = front + Math.floor(k / nx) * pitch;
      place(l, i, x, t / 2, z, [FOOT, t / 2 - SEAM, FOOT], [l.color[i * 3], l.color[i * 3 + 1], l.color[i * 3 + 2]]);
      l.dim[i] = 0;
      l.delay[i] = 0.7 * (1 - k / Math.max(1, rows.length)) + 0.3 * noise(i, 1);
    });
    deep = Math.max(deep, Math.ceil(rows.length / nx) * pitch);
    const near = front + Math.ceil(rows.length / nx) * pitch + 0.6;
    l.labels.push({ at: [left + (wide - pitch) / 2, 0, near], text: `${name}: ${count(rows.length)} orders`, short: `${name} ${count(rows.length)}`, kind: 'patch' });
  });
  const reach = 2 * (wide + gap);
  l.min = [-reach + gap / 2, 0, Math.min(-2, front - 14)];
  l.max = [reach - gap / 2, 10, front + deep + 2];
  l.view = [-22, 44];
  return l;
}

/** All the orders packed together. At this scale their totals fill a cube of 14 by 14 by 14. */
export function cube(o: Orders): Layout {
  const l = blank();
  const side = 14;
  const height = pile(o, where(o, () => true), side, side, (i, cx, cz, y, t) => {
    place(l, i, cx, y, cz, [FOOT, t / 2 - SEAM, FOOT], GREENS[Math.floor(noise(i, 3) * 4)]);
    l.delay[i] = (y / 14) * 0.7 + noise(i, 1) * 0.3;
  });
  l.min = [-7, 0, -7];
  l.max = [7, height, 7];
  l.view = [-36, 24];
  return l;
}

/** Statzy's mark: three report bars, the middle one ending in a spark. */
export function mark(o: Orders): Layout {
  const l = blank();
  const spark = new Path2D(
    'M300 524H650C775 524 828 470 858 267C861 247 874 236 892 236C910 236 921 248 924 267C954 467 1010 524 1201 565C1218 569 1227 577 1227 590C1227 603 1218 611 1201 615C1027 649 971 701 934 873C930 893 920 904 903 904C886 904 877 893 873 873C839 716 777 655 650 655H300C264 655 234 626 234 590C234 553 264 524 300 524Z',
  );
  const top = new Path2D();
  top.roundRect(350, 344, 382, 128, 64);
  const bottom = new Path2D();
  bottom.roundRect(134, 713, 644, 135, 67.5);
  const ctx = document.createElement('canvas').getContext('2d')!;
  const parts: [Path2D, Vec3][] = [
    [top, hex('#bdf2e0')],
    [spark, hex('#06ad7d')],
    [bottom, hex('#59cfa9')],
  ];
  // The finest grid the orders can fill two deep.
  let cells: { x: number; y: number; part: number }[] = [];
  let step = 12;
  for (; step > 6; step -= 0.05) {
    const next: typeof cells = [];
    for (let y = 230; y < 910; y += step)
      for (let x = 130; x < 1232; x += step) {
        const part = parts.findIndex(([p]) => ctx.isPointInPath(p, x, y));
        if (part >= 0) next.push({ x, y, part });
      }
    if (next.length * 2 > ORDER_COUNT) break;
    cells = next;
  }
  for (let i = 0; i < ORDER_COUNT; i++) {
    const c = cells[i % cells.length];
    const layer = Math.floor(i / cells.length);
    const t = thick(o, i);
    const x = (c.x - 680) / step;
    const y = (904 - c.y) / step + 1;
    if (layer > 1) {
      place(l, i, x, y, -1.4, [0.1, 0.1, 0.1], parts[c.part][1], FACING);
      continue;
    }
    // Here the blocks are almost even: a mark is read by its outline.
    const deep = 0.35 + Math.min(t, 1) * 0.12;
    place(l, i, x, y, layer ? -deep - 0.02 : deep, [FOOT, deep, FOOT], parts[c.part][1], FACING);
    l.delay[i] = ((x + 56) / 112) * 0.7 + noise(i, 1) * 0.3;
  }
  l.min = [-546 / step, 0, -1];
  l.max = [547 / step, 670 / step, 1];
  l.view = [-20, 8];
  return l;
}

export const pictures: Record<Question, (o: Orders) => Layout> = { weeks, hours, categories };
