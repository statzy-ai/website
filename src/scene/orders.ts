// The page's data: the orders of a made-up shop, the same ones on the server and in the browser.
// Everything the page says about them (totals, tables, queries) is computed from this list, so
// the figures in the text and the pieces in the scene can never disagree.

export const STORES = ['North', 'Center', 'South', 'Online'] as const;
export const CATEGORIES = ['Electronics', 'Clothing', 'Home', 'Toys', 'Garden'] as const;
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
export const HOURS = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21] as const;
export const WEEKS = ['Oct 19', 'Oct 26', 'Nov 2', 'Nov 9', 'Nov 16', 'Nov 23', 'Nov 30', 'Dec 7'] as const;

/** Revenue of each week, in dollars. */
export const REVENUE = [46120, 49310, 51870, 50040, 55260, 57930, 46890, 60820];
export const LAST_YEAR = [41180, 43900, 47210, 48650, 50120, 52300, 52740, 54050];

export const ORDER_COUNT = 5482;
export const TOTAL = REVENUE.reduce((a, b) => a + b, 0);
/** The week that sold less than the year before. */
export const LOW_WEEK = REVENUE.findIndex((v, i) => v < LAST_YEAR[i]);

const FIRST_DAY = Date.UTC(2026, 9, 19);
const FIRST_ID = 41208;

export interface Orders {
  week: Uint8Array;
  weekday: Uint8Array;
  /** Index into HOURS. */
  hour: Uint8Array;
  store: Uint8Array;
  category: Uint8Array;
  /** Cents, so sums are exact. */
  cents: Int32Array;
}

function random(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(weights: readonly number[], r: number) {
  let left = r * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < weights.length; i++) {
    left -= weights[i];
    if (left < 0) return i;
  }
  return weights.length - 1;
}

const STORE_WEIGHTS = [0.27, 0.23, 0.24, 0.26];
const CATEGORY_WEIGHTS = [0.18, 0.29, 0.23, 0.22, 0.08];
const CATEGORY_TOTAL = [134, 70, 76, 47, 52];
const DAY_WEIGHTS = [0.1, 0.1, 0.115, 0.125, 0.17, 0.225, 0.165];
const SHOP_HOURS = [0.1, 0.35, 0.7, 1.15, 1.55, 1.1, 0.7, 0.75, 0.95, 1.35, 1.6, 1.1, 0.4, 0.08];
const WEB_HOURS = [0.35, 0.45, 0.5, 0.55, 0.75, 0.8, 0.6, 0.5, 0.55, 0.65, 0.85, 1.25, 1.6, 1.3];

export function makeOrders(): Orders {
  const n = ORDER_COUNT;
  const next = random(20261019);
  const orders: Orders = {
    week: new Uint8Array(n),
    weekday: new Uint8Array(n),
    hour: new Uint8Array(n),
    store: new Uint8Array(n),
    category: new Uint8Array(n),
    cents: new Int32Array(n),
  };

  // As many orders in each week as its revenue asks for; the last week takes the rounding.
  const counts = REVENUE.map((r) => Math.round((r / TOTAL) * n));
  counts[counts.length - 1] += n - counts.reduce((a, b) => a + b, 0);

  let i = 0;
  counts.forEach((size, week) => {
    const rows = Array.from({ length: size }, () => {
      // In the low week the South store was closed for some days: the whole story of the dip.
      const weights = STORE_WEIGHTS.map((w, s) => (week === LOW_WEEK && s === 2 ? w * 0.3 : w));
      const store = pick(weights, next());
      const weekday = pick(DAY_WEIGHTS, next());
      const hour = pick(store === 3 ? WEB_HOURS : SHOP_HOURS, next());
      const category = pick(CATEGORY_WEIGHTS, next());
      const bell = Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
      const total = CATEGORY_TOTAL[category] * Math.exp(1.9 * Math.tanh(bell / 1.9) * 0.5);
      return { store, weekday, hour, category, total };
    }).sort((a, b) => a.weekday - b.weekday || a.hour - b.hour);

    const scale = (REVENUE[week] * 100) / rows.reduce((a, r) => a + r.total, 0);
    let left = REVENUE[week] * 100;
    rows.forEach((r, k) => {
      const cents = k === rows.length - 1 ? left : Math.round(r.total * scale);
      left -= cents;
      orders.week[i] = week;
      orders.weekday[i] = r.weekday;
      orders.hour[i] = r.hour;
      orders.store[i] = r.store;
      orders.category[i] = r.category;
      orders.cents[i] = cents;
      i++;
    });
  });
  return orders;
}

const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const cents2 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const money = (dollars: number) => `$${whole.format(dollars)}`;
export const exact = (cents: number) => `$${cents2.format(cents / 100)}`;
export const thousands = (dollars: number) => `$${(dollars / 1000).toFixed(1)}k`;
export const count = (n: number) => whole.format(n);

export const orderId = (i: number) => FIRST_ID + i;
export const orderDay = (o: Orders, i: number) =>
  day.format(new Date(FIRST_DAY + (o.week[i] * 7 + o.weekday[i]) * 86400000));
export const hourLabel = (h: number) => `${String(HOURS[h]).padStart(2, '0')}:00`;

export function sum(o: Orders, rows: ArrayLike<number>) {
  let cents = 0;
  for (let k = 0; k < rows.length; k++) cents += o.cents[rows[k]];
  return cents / 100;
}

export function where(o: Orders, test: (i: number) => boolean) {
  const rows: number[] = [];
  for (let i = 0; i < o.cents.length; i++) if (test(i)) rows.push(i);
  return rows;
}
