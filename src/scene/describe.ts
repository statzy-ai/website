// The words around the scene, worked out from the orders: used while building the page and again
// in the browser when someone asks something else or opens another bar.

import {
  LAST_YEAR,
  LOW_WEEK,
  ORDER_COUNT,
  STORES,
  WEEKS,
  count,
  exact,
  money,
  orderDay,
  orderId,
  sum,
  where,
  type Orders,
} from './orders';
import type { Question } from './layouts';

export const QUESTIONS: Record<Question, { ask: string; plan: string; dataset: string; picture: string; sql: string }> = {
  weeks: {
    ask: 'How much did we sell each week, against last year?',
    plan: 'Reads orders, sums the totals by week, and puts the same weeks of 2025 beside them.',
    dataset: 'weekly_revenue',
    picture: 'Revenue by week for eight weeks, with last year’s beside it',
    sql: `select date_trunc('week', placed_at) as week,
  sum(total) as revenue
from orders
group by week`,
  },
  hours: {
    ask: 'When do people buy?',
    plan: 'Reads orders and sums the totals by weekday and hour, in the shop’s time zone.',
    dataset: 'revenue_by_hour',
    picture: 'Revenue by weekday and hour',
    sql: `select extract(isodow from placed_at) as day,
  extract(hour from placed_at) as hour,
  sum(total) as revenue
from orders
group by day, hour`,
  },
  categories: {
    ask: 'Which categories sell the most?',
    plan: 'Reads orders, sums the totals by category, and puts the largest first.',
    dataset: 'revenue_by_category',
    picture: 'Revenue by category, from most to least',
    sql: `select category, sum(total) as revenue
from orders
group by category
order by revenue desc`,
  },
};

/** Orders the South store takes in a usual week, and those it took in the low one. */
export function southStory(o: Orders) {
  const inWeek = (w: number) => where(o, (i) => o.store[i] === 2 && o.week[i] === w).length;
  const others = WEEKS.map((_, w) => w).filter((w) => w !== LOW_WEEK);
  return { low: inWeek(LOW_WEEK), usual: Math.round(others.reduce((a, w) => a + inWeek(w), 0) / others.length) };
}

export interface Source {
  value: string;
  what: string;
  note: string;
  rows: { id: string; day: string; store: string; total: string }[];
  more: string;
}

export function source(o: Orders, question: Question, group: { name: string; rows: number[]; alert?: boolean }): Source {
  const value = sum(o, group.rows);
  const name = question === 'weeks' ? `week of ${group.name}` : group.name;
  let note = `${count(group.rows.length)} orders add up to it, ${exact((value * 100) / group.rows.length)} each on average.`;
  if (question === 'weeks') {
    const before = LAST_YEAR[(WEEKS as readonly string[]).indexOf(group.name)];
    const change = Math.abs(value / before - 1) * 100;
    note = `${change.toFixed(1)}% ${value < before ? 'below' : 'above'} the ${money(before)} of the same week last year.`;
    if (group.alert) {
      const { low, usual } = southStory(o);
      note += ` The South store took ${low} orders. In a usual week it takes ${usual}.`;
    }
  }
  const top = group.rows.slice().sort((a, b) => o.cents[b] - o.cents[a]).slice(0, 3);
  return {
    value: money(value),
    what: `Revenue, ${name}`,
    note,
    rows: top.map((i) => ({ id: String(orderId(i)), day: orderDay(o, i), store: STORES[o.store[i]], total: exact(o.cents[i]) })),
    more: `The 3 largest of ${count(group.rows.length)} orders`,
  };
}

export const VIEWERS = [
  { name: 'Maya', role: 'Runs every store', stores: [0, 1, 2, 3] },
  { name: 'Noor', role: 'North store', stores: [0] },
  { name: 'Theo', role: 'South store', stores: [2] },
];

export function figures(o: Orders, stores: readonly number[]) {
  const rows = where(o, (i) => stores.includes(o.store[i]));
  const revenue = sum(o, rows);
  return {
    revenue: money(revenue),
    orders: count(rows.length),
    average: exact((revenue * 100) / rows.length),
    hidden: ORDER_COUNT - rows.length,
  };
}

export const hiddenNote = (hidden: number) =>
  hidden
    ? `The other ${count(hidden)} orders never left the database.`
    : 'All the orders of the four stores.';
