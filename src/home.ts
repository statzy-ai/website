// The landing page's behavior: which picture the scene shows as the page scrolls, the questions,
// the bar someone opens, who is looking, and the small pieces further down.

import { Stage, type Shot } from './scene/stage';
import type { Wall } from './scene/walls';
import * as layouts from './scene/layouts';
import type { Layout, Question } from './scene/layouts';
import { QUESTIONS, VIEWERS, figures, hiddenNote, source } from './scene/describe';
import { ORDER_COUNT, STORES, exact, makeOrders, money, orderDay, orderId, thousands } from './scene/orders';
import { clamp, mix, smooth, type Vec3 } from './scene/math';

const $ = <T extends Element = HTMLElement>(s: string, from: ParentNode = document) => from.querySelector<T>(s)!;
const $$ = <T extends Element = HTMLElement>(s: string, from: ParentNode = document) => [...from.querySelectorAll<T>(s)];

const root = document.documentElement;
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const params = new URLSearchParams(location.search);

/* The page's state */

const orders = makeOrders();
let question: Question = 'weeks';
let viewer = 0;
const opened: Record<Question, number> = { weeks: 0, hours: 0, categories: 0 };

const cache = new Map<string, Layout>();
const once = (key: string, make: () => Layout) => {
  let l = cache.get(key);
  if (!l) cache.set(key, (l = make()));
  return l;
};
const table = () => once('table', () => layouts.table(orders));
const pictureOf = (q: Question) => once(q, () => layouts.pictures[q](orders));

/** The bar each question opens on its own: the one that asks for a look, or the largest. */
function notable(q: Question) {
  const { groups } = pictureOf(q);
  const alert = groups.findIndex((g) => g.alert);
  return alert >= 0 ? alert : groups.reduce((best, g, i) => (g.value > groups[best].value ? i : best), 0);
}

/* The chapters */

type ChapterName = 'ask' | 'check' | 'access' | 'host' | 'end';
interface Chapter {
  name: ChapterName;
  el: HTMLElement;
  frame: HTMLElement;
  words: HTMLElement[];
  ground: Vec3;
  night: number;
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Vec3;
const chapters: Chapter[] = $$('[data-chapter]').map((el) => ({
  name: el.dataset.chapter as ChapterName,
  el,
  frame: $('[data-frame]', el),
  words: $$('.pin > :not(.frame, .legend, .text), .text > *', el),
  ground: rgb(getComputedStyle(el).getPropertyValue('--ground').trim()),
  night: el.classList.contains('night') ? 1 : 0,
}));

let started = false;
let asked = false;

function layoutFor(name: ChapterName): Layout {
  switch (name) {
    case 'ask':
      return asked ? pictureOf(question) : table();
    case 'check':
      return once(`${question}/${opened[question]}`, () => layouts.opened(orders, pictureOf(question), opened[question]));
    case 'access':
      return once(`stores/${viewer}`, () => layouts.weeks(orders, VIEWERS[viewer].stores));
    case 'host':
      return once('globe', () => layouts.globe(orders));
    case 'end':
      return once('mark', () => layouts.mark(orders));
  }
}

/** A tall window looks along the picture instead of across it. */
function viewOf(l: Layout, name: ChapterName): [number, number] {
  const portrait = innerWidth < innerHeight * 0.85;
  if (!portrait || name === 'end' || name === 'host') return l.view;
  return [l.view[0] - 14, l.view[1] + 8];
}

const height = () => innerHeight;
/** In one column, the words of two chapters are between their pictures. The width is the one in site.css. */
const stacked = matchMedia('(max-width: 900px)');
let current: Chapter = chapters[0];
let shownLayout: Layout | undefined;
let covered = false;

function where(): { a: Chapter; b: Chapter; t: number } {
  const vh = height();
  let a = chapters[0];
  for (let i = 0; i < chapters.length; i++) {
    const b = chapters[i];
    const top = b.el.getBoundingClientRect().top;
    if (i === 0 || top <= vh * 0.12) {
      a = b;
      continue;
    }
    // The chapter after the solid part does not blend with the one before it: nobody sees between.
    if (b.name === 'host') {
      if (top < vh) return { a: b, b, t: 1 };
    } else if (top < vh * 0.95) return { a, b, t: smooth(clamp((vh * 0.95 - top) / (vh * 0.83))) };
    break;
  }
  return { a, b: a, t: 1 };
}

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const written = document.createRange();

/** A chapter's words, as one box for each side of its picture they are on, by the edge that faces the picture. */
function wordsOf(c: Chapter): Map<Wall['edge'], Box> {
  const f = c.frame.getBoundingClientRect();
  const boxes = new Map<Wall['edge'], Box>();
  for (const el of c.words) {
    // A title's box goes on after its words.
    written.selectNodeContents(el);
    const r = (/^H\d$/.test(el.tagName) ? written : el).getBoundingClientRect();
    if (!r.width) continue;
    const beside = r.right <= f.left + 40 ? 'right' : r.left >= f.right - 40 ? 'left' : undefined;
    const edge = beside ?? (r.top + r.bottom < f.top + f.bottom ? 'bottom' : 'top');
    const other = boxes.get(edge) ?? r;
    boxes.set(edge, {
      left: Math.min(r.left, other.left),
      right: Math.max(r.right, other.right),
      top: Math.min(r.top, other.top),
      bottom: Math.max(r.bottom, other.bottom),
    });
  }
  return boxes;
}

/** Pixels between the words and a picture that goes past them. */
const CLEAR = 24;
/** Two columns of words closer than this leave no room for a picture between them. */
const NARROW = 280;

/** Where the picture is on its way from one chapter to the next, and how much of it is seen. It never crosses the words. */
function way(a: Chapter, b: Chapter, t: number, old: Map<Wall['edge'], Box>, next: Map<Wall['edge'], Box>) {
  const from: Box = a.frame.getBoundingClientRect();
  const to: Box = b.frame.getBoundingClientRect();
  // Words beside one picture and in the way of the other: the edge on their side stops next to them.
  const reach = (side: 'left' | 'right', words: Box | undefined, frame: Box) => {
    if (!words) return undefined;
    const stop = side === 'left' ? words.right + CLEAR : words.left - CLEAR;
    return (side === 'left' ? frame.left < stop : frame.right > stop) ? stop : undefined;
  };
  const left = [reach('left', old.get('right'), to), reach('left', next.get('right'), from)];
  const right = [reach('right', old.get('left'), to), reach('right', next.get('left'), from)];
  const known = (v: number | undefined): v is number => v !== undefined;
  const stops = { left: Math.max(...left.filter(known)), right: Math.min(...right.filter(known)) };
  if (stacked.matches || stops.right - stops.left < NARROW) {
    // No way around: it fades out in its place, and in again in the next one.
    return { rect: t < 0.5 ? from : to, seen: clamp((Math.abs(t - 0.5) - 0.05) / 0.2) };
  }
  // First it draws in beside the words it leaves, above the ones that come; then it opens out under the first ones.
  const [first, middle, last] = [smooth(clamp(t / 0.4)), smooth(clamp((t - 0.4) / 0.2)), smooth(clamp((t - 0.6) / 0.4))];
  const edge = (side: 'left' | 'right') =>
    Number.isFinite(stops[side]) ? mix(mix(from[side], stops[side], first), to[side], last) : mix(from[side], to[side], t);
  let top = mix(from.top, to.top, t);
  let bottom = mix(from.bottom, to.bottom, t);
  const over = [left[1] !== undefined && next.get('right')!.top, right[1] !== undefined && next.get('left')!.top];
  const under = [left[0] !== undefined && old.get('right')!.bottom, right[0] !== undefined && old.get('left')!.bottom];
  for (const y of over) if (y !== false) bottom = mix(Math.min(bottom, y - CLEAR), bottom, middle);
  for (const y of under) if (y !== false) top = mix(top, Math.max(top, y + CLEAR), middle);
  return { rect: { left: edge('left'), right: edge('right'), top, bottom }, seen: 1 };
}

/** Farther than any window goes. */
const FAR = 1e5;

/** The edges of a chapter's words that face its picture. Between two chapters, `passing` says which one it is. */
function wallsOf(c: Chapter, words: Map<Wall['edge'], Box>, passing?: 'old' | 'next'): Wall[] {
  const walls: Wall[] = [];
  for (const [edge, box] of words) {
    const id = `${c.name} ${edge}`;
    if (edge === 'top' || edge === 'bottom') {
      // The other chapter's picture is past the words under the old one, and past the ones over the next one.
      const other = c !== current && edge === (passing === 'old' ? 'top' : 'bottom');
      if (!other) walls.push({ id, edge, at: box[edge], from: box.left, to: box.right, ends: true });
    } else if (passing) {
      // On the way between two chapters the pieces go around the end of the words.
      walls.push({ id, edge, at: box[edge], from: box.top, to: box.bottom, ends: true });
    } else walls.push({ id, edge, at: box[edge], from: -FAR, to: FAR, ends: false });
  }
  return walls;
}

function currentShot(): Shot {
  const { a, b, t } = where();
  current = t > 0.5 ? b : a;
  const layout = shownLayout ?? layoutFor(current.name);
  const [old, next] = [wordsOf(a), a === b ? undefined : wordsOf(b)];
  const { rect, seen } = next ? way(a, b, t, old, next) : { rect: a.frame.getBoundingClientRect(), seen: 1 };
  // Two colored papers mixed halfway are mud: the way from one to the other goes by a pale one.
  const pale = a.night || b.night ? 0 : 2.6 * t * (1 - t);
  const ground = a.ground.map((v, i) => mix(mix(v, b.ground[i], t), [1, 0.975, 0.93][i], pale)) as Vec3;
  root.style.setProperty('--here', `rgb(${ground.map((v) => Math.round(v * 255)).join(' ')})`);
  root.style.setProperty('--seen', seen.toFixed(3));
  // The labels would not fit in a picture on its way.
  root.style.setProperty('--told', clamp((Math.abs(t - 0.5) - 0.25) / 0.15).toFixed(3));
  return {
    rect: { x: rect.left, y: rect.top, width: rect.right - rect.left, height: rect.bottom - rect.top },
    min: layout.min,
    max: layout.max,
    view: viewOf(layout, current.name),
    ground,
    night: mix(a.night, b.night, t),
    walls: still ? [] : next ? [...wallsOf(a, old, 'old'), ...wallsOf(b, next, 'next')] : wallsOf(a, old),
  };
}

/* The solid part covers the scene: then nothing is drawn, and the next picture is prepared. */

const solids = $$('.solid');
const night = $('.chapter.host');

function isCovered() {
  const first = solids[0].getBoundingClientRect().top;
  const last = solids[solids.length - 1].getBoundingClientRect().bottom;
  return first <= 0 && last >= height();
}

function headerTone() {
  root.style.setProperty('--gone', String(clamp(scrollY / (height() * 0.22))));
  root.classList.toggle('at-night', night.getBoundingClientRect().top < 40);
  root.classList.toggle('on-solid', solids[0].getBoundingClientRect().top < 40 && night.getBoundingClientRect().top >= 40);
}

/* The scene */

let stage: Stage | null = null;
let pulse = 0;

function follow() {
  if (!stage || !started) return;
  // Nothing is drawn under the solid part: the chapter may have changed since the last picture.
  const { a, b, t } = where();
  const chapter = t > 0.5 ? b : a;
  const next = layoutFor(chapter.name);
  if (next === shownLayout) return;
  // Below the solid part the orders wait in their table until it is in sight.
  if (chapter.name === 'host' && shownLayout === table() && chapter.frame.getBoundingClientRect().top > height() * 0.9) return;
  const before = shownLayout;
  shownLayout = next;
  stage.show(next, before ? 0.75 : 0.9, before ? 1.25 : 1.4);
}

function read(now: number) {
  // In the night scene the server answers questions: the rows each one reads light up.
  const { glow } = stage!.flight;
  if (current.name !== 'host' && current.name !== 'end') {
    if (pulse) {
      glow.fill(0);
      pulse = 0;
      stage!.touch();
    }
    return;
  }
  if (still) return;
  pulse = 1;
  const every = 1.9;
  const turn = Math.floor(now / every);
  const t = (now % every) / every;
  const a = (turn * 5) % 8;
  const s = (turn * 7) % 4;
  // The mark has a light of its own.
  const rest = current.name === 'end' ? 0.16 : 0;
  for (let i = 0; i < ORDER_COUNT; i++) {
    let v = glow[i] * 0.93;
    if (orders.week[i] === a && orders.store[i] === s && t < 0.4) v = Math.max(v, 0.85 * smooth(t / 0.4));
    glow[i] = Math.max(v, rest);
  }
  stage!.touch();
}

async function startScene() {
  const scene = $('.scene');
  const canvas = $<HTMLCanvasElement>('canvas', scene);
  stage = await Stage.create({
    canvas,
    overlay: $('.scene-words', scene),
    first: layoutFor('ask'),
    shot: currentShot,
    still,
    force: (params.get('gpu') as 'webgpu' | 'webgl' | null) ?? undefined,
  });
  if (!stage) {
    root.classList.replace('has-scene', 'no-scene');
    return;
  }
  root.classList.remove('no-scene');
  root.classList.add('has-scene');
  root.dataset.gpu = stage.kind;
  stage.tick = (now) => {
    follow();
    read(now);
  };

  const look = () => {
    headerTone();
    const now = isCovered();
    if (now && !covered) {
      stage!.stop();
      hideTip();
    }
    if (now) {
      // Which way out is closer? Coming back up, the stores are as they were left.
      const down = night.getBoundingClientRect().top < -solids[0].getBoundingClientRect().top + height();
      const next = down ? table() : layoutFor('access');
      if (next !== shownLayout) {
        shownLayout = next;
        stage!.place(next);
      }
    }
    if (!now && !document.hidden) stage!.start();
    covered = now;
  };
  addEventListener('scroll', look, { passive: true });
  document.addEventListener('visibilitychange', () => (document.hidden ? stage!.stop() : look()));
  let width = innerWidth;
  let tall = innerHeight;
  addEventListener('resize', () => {
    // A phone's address bar comes and goes: that is not a new window.
    if (innerWidth === width && Math.abs(innerHeight - tall) < 140) return;
    width = innerWidth;
    tall = innerHeight;
    stage!.resize();
    look();
  });
  pointing();
  look();

  // The first question asks itself, unless the page was opened further down.
  const early = scrollY > height() * 0.5;
  if (still || early) {
    asked = true;
    started = true;
  } else {
    setAsk('', '');
    setTimeout(() => {
      if (!asked) ask('weeks');
    }, 900);
  }
}

/* Pointing at an order, and opening its bar */

const tip = $('.scene-tip');
let lit = -1;

function hideTip() {
  tip.hidden = true;
  root.classList.remove('pointing');
  if (lit >= 0 && stage) {
    stage.flight.glow.fill(0);
    stage.touch();
  }
  lit = -1;
}

function pointing() {
  const scene = $('.scene');

  addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch' || covered) return;
    stage!.lean((e.clientX / innerWidth) * 2 - 1, (e.clientY / innerHeight) * 2 - 1);
    const over = (e.target as Element).closest('.scene');
    if (!over || current.night || stage!.flight.moving) return hideTip();
    show(e.clientX, e.clientY);
  });
  document.addEventListener('pointerleave', () => {
    stage!.lean(0, 0);
    hideTip();
  });
  scene.addEventListener('click', (e) => {
    const hit = current.night ? null : stage!.pick(e.clientX, e.clientY);
    if (!hit) return hideTip();
    if (current.name === 'ask' && hit.groupIndex >= 0) {
      hideTip();
      open(hit.groupIndex);
      $('#check').scrollIntoView({ behavior: still ? 'auto' : 'smooth' });
    } else {
      show(e.clientX, e.clientY);
    }
  });
  addEventListener('scroll', hideTip, { passive: true });

  function show(x: number, y: number) {
    const hit = stage!.pick(x, y);
    if (!hit || (current.name === 'access' && !VIEWERS[viewer].stores.includes(orders.store[hit.order]))) return hideTip();
    if (hit.order !== lit) {
      const { glow } = stage!.flight;
      glow.fill(0);
      if (hit.groupIndex >= 0 && current.name === 'ask') for (const i of hit.group!.rows) glow[i] = 0.07;
      glow[hit.order] = 0.75;
      lit = hit.order;
      stage!.touch();
      const i = hit.order;
      const lines = [`Order ${orderId(i)}`, exact(orders.cents[i]), `${orderDay(orders, i)}, ${STORES[orders.store[i]]}`];
      tip.replaceChildren(
        ...lines.map((text, k) => {
          const el = document.createElement(k === 1 ? 'strong' : 'span');
          el.textContent = text;
          return el;
        }),
      );
    }
    tip.hidden = false;
    root.classList.toggle('pointing', current.name === 'ask');
    const w = tip.offsetWidth;
    tip.style.translate = `${clamp(x + 16, 8, innerWidth - w - 8)}px ${Math.max(8, y - tip.offsetHeight - 12)}px`;
  }
}

/* Asking */

const askText = $('[data-ask-text]');
const askPlan = $('[data-ask-plan]');
const askBox = $('[data-ask]');
let typing = 0;

function setAsk(text: string, plan: string) {
  askText.textContent = text;
  askPlan.textContent = plan;
  askPlan.classList.toggle('on', !!plan);
}

async function ask(q: Question) {
  const run = ++typing;
  started = true;
  const { ask: text, plan } = QUESTIONS[q];
  $$('[data-question]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.question === q)));
  if (!still) {
    askBox.classList.add('typing');
    setAsk('', '');
    for (let i = 2; i < text.length; i += 2) {
      askText.textContent = text.slice(0, i);
      await new Promise((r) => setTimeout(r, 24));
      if (run !== typing) return;
    }
  }
  askBox.classList.remove('typing');
  setAsk(text, plan);
  asked = true;
  question = q;
  if (opened[q] < 0) opened[q] = notable(q);
  $('.scene').setAttribute('aria-label', QUESTIONS[q].picture);
  fillPicker();
  describeSource();
}

$$('[data-question]').forEach((b) => b.addEventListener('click', () => ask(b.dataset.question as Question)));

/* Where a number comes from */

const picker = $<HTMLSelectElement>('[data-source-pick]');

function fillPicker() {
  const { groups } = pictureOf(question);
  picker.replaceChildren(
    ...groups.map((g, i) => new Option(`${g.name}, ${thousands(g.value)}`, String(i), false, i === opened[question])),
  );
}

function describeSource() {
  const s = source(orders, question, pictureOf(question).groups[opened[question]]);
  const q = QUESTIONS[question];
  const set = (name: string, text: string) => ($(`[data-source-${name}]`).textContent = text);
  set('what', s.what);
  set('value', s.value);
  set('note', s.note);
  set('dataset', q.dataset);
  set('sql', q.sql);
  set('more', s.more);
  $('[data-source-rows]').replaceChildren(
    ...s.rows.map((r) => {
      const tr = document.createElement('tr');
      tr.append(
        ...[r.id, r.day, r.store, r.total].map((text) => {
          const td = document.createElement('td');
          td.textContent = text;
          return td;
        }),
      );
      return tr;
    }),
  );
}

function open(group: number) {
  opened[question] = group;
  picker.value = String(group);
  describeSource();
}

picker.addEventListener('change', () => open(Number(picker.value)));

/* Who is looking */

$$('[data-viewer]').forEach((b) =>
  b.addEventListener('click', () => {
    viewer = Number(b.dataset.viewer);
    $$('[data-viewer]').forEach((o) => o.setAttribute('aria-pressed', String(o === b)));
    const f = figures(orders, VIEWERS[viewer].stores);
    for (const el of $$('[data-figure]')) el.textContent = f[el.dataset.figure as 'revenue' | 'orders' | 'average'];
    $('[data-hidden-note]').textContent = hiddenNote(f.hidden);
  }),
);

/* The small pieces */

const change = $('[data-change]');
$$('[data-toggle]', change).forEach((b) =>
  b.addEventListener('click', () => {
    const on = b.getAttribute('aria-pressed') !== 'true';
    b.setAttribute('aria-pressed', String(on));
    change.classList.toggle(`with-${b.dataset.toggle}`, on);
  }),
);

const languages = $('[data-languages]');
$$('[data-code]', languages).forEach((b) =>
  b.addEventListener('click', () => {
    const code = b.dataset.code!;
    $$('[data-code]', languages).forEach((o) => o.setAttribute('aria-pressed', String(o === b)));
    const word = (name: string) => $(`[data-word="${name}"]`, languages);
    $('.v-figure', languages).lang = code;
    word('label').textContent = b.dataset.label!;
    word('change').textContent = b.dataset.change!;
    word('value').textContent =
      code === 'en' ? money(418240) : new Intl.NumberFormat(code, { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', maximumFractionDigits: 0 }).format(418240);
    word('percent').textContent = new Intl.NumberFormat(code, { style: 'percent', minimumFractionDigits: 1 }).format(0.072);
  }),
);

const compare = $('[data-compare]');
const slider = $<HTMLInputElement>('input', compare);
const slide = () => compare.style.setProperty('--cut', `${slider.value}%`);
slider.addEventListener('input', slide);
slide();

const terminal = $('[data-terminal]');
const tabs = $$<HTMLButtonElement>('[role="tab"]', terminal);
const select = (tab: HTMLButtonElement) =>
  tabs.forEach((t) => {
    const on = t === tab;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    document.getElementById(t.getAttribute('aria-controls')!)!.hidden = !on;
  });
tabs.forEach((tab, i) => {
  tab.addEventListener('click', () => select(tab));
  tab.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    select(next);
    next.focus();
  });
});
const copy = $<HTMLButtonElement>('[data-copy]', terminal);
copy.addEventListener('click', async () => {
  const text = $('[role="tabpanel"]:not([hidden]) code', terminal).textContent!;
  const ok = await navigator.clipboard.writeText(text).then(
    () => true,
    () => false,
  );
  copy.textContent = ok ? 'Copied' : 'Select it to copy';
  setTimeout(() => (copy.textContent = 'Copy'), 1800);
});

/* Start */

(Object.keys(QUESTIONS) as Question[]).forEach((q) => {
  opened[q] = q === 'weeks' ? notable(q) : -1;
});
const settle = () => {
  // The other two pictures are worked out once there is time for it.
  for (const q of ['hours', 'categories'] as const) if (opened[q] < 0) opened[q] = notable(q);
};
fillPicker();
$('[data-open-other]').hidden = false;
headerTone();
const idle = (work: () => void) => ('requestIdleCallback' in window ? requestIdleCallback(work) : setTimeout(work, 300));
void startScene().then(() => {
  idle(settle);
  // The mark takes the longest to work out: once the first picture is at rest, where nobody notices.
  setTimeout(() => idle(() => layoutFor('end')), 7000);
});
