/**
 * The delivery app's live data.
 *
 * Small on purpose. A phone on a farm road pays for every document it reads —
 * in signal, in battery, and in the kitchen's daily database allowance — so
 * this listens to exactly what a route is made of and to nothing else:
 *
 *   the farms (their names, their locations, the point of each one);
 *   which locations each libreta has (`config/packing`);
 *   where the vans leave from (`routes/base`);
 *   the kitchen's key with the map provider, when it has one (`routes/maps`);
 *   and, for the libreta in hand, its route, today's delivery, and the totals
 *   of the days that follow — so a day nothing goes out can say what comes next.
 *
 * No clients, no bills, no messages: a delivery phone is not allowed to read
 * them (firestore.rules), and this file does not ask.
 */

import { watchFarms } from '../data/farms.js';
import { watchPacking } from '../data/packing.js';
import {
  watchRoute, watchBase, watchDay, watchAhead, watchPlaceNotes, watchRoadLegs,
} from '../data/delivery.js';
import {
  routeStops, isPoint, dayView, aheadView, carrying, sumLoad,
} from '../lib/route.js';
import { watchMapKey } from '../data/maps.js';
import { lineOf } from '../lib/packing.js';
import { today } from '../lib/dates.js';
import { watchWaiting } from './sync.js';

export const live = {
  day: today(),
  farms: [],
  packing: null,          // { lines, … } from config/packing
  base: null,             // { kitchen }
  routes: {},             // lineId → routes/{lineId} | null
  days: {},               // lineId → deliveryDays/{day}_{lineId} | null
  ahead: {},              // lineId → deliveryDays/ahead_{lineId} | null: the totals of the days that follow
  placeNotes: {},         // stop key → { text, at, by }: what the drivers wrote about it
  roadLegs: {},           // 'from>to' → { line, m, s }: the road between two places, as driven
  maps: { key: '', expires: '', credit: '', classic: false },   // the kitchen's key with the map provider, if it has one — and the office's switch for the map
  loaded: { farms: false, packing: false },
  /** What could not be read, by what it was: `{ farms, packing, base, route, day, notes }`. */
  errors: {},
};

const listeners = new Set();
let stops = [];
const lineStops = new Map();   // lineId → [unsubscribe…]
let clock = null;

const emit = () => { for (const fn of listeners) fn(live); };

/*
 * What this phone has decided and the database has not confirmed yet: the
 * order of a route, the kitchen's point (see sync.js). Read *over* what the
 * database says, so the screen shows what was chosen. Without it, a write the
 * database refused would snap back on the screen to the old order while the
 * new one sat safe in the queue — and whoever was arranging the route would
 * do it again, and again.
 */
let ahead = { routes: {}, kitchen: null };
watchWaiting((list) => {
  const routes = {};
  let kitchen = null;
  for (const item of list) {
    if (item.kind === 'route') routes[item.lineId] = { ...(routes[item.lineId] || {}), ...item.data };
    if (item.kind === 'kitchen' && isPoint(item.data)) kitchen = item.data;
  }
  ahead = { routes, kitchen };
  emit();
});

/** Tells `fn` now and on every change. Returns the way to stop. */
export function subscribe(fn) {
  listeners.add(fn);
  fn(live);
  return () => listeners.delete(fn);
}

const fail = (what) => (error) => { live.errors = { ...live.errors, [what]: error }; emit(); };
const clearError = (what) => {
  if (!live.errors[what]) return;
  const rest = { ...live.errors };
  delete rest[what];
  live.errors = rest;
};

export function startLive() {
  if (stops.length) return;
  live.day = today();
  stops = [
    watchFarms((farms) => {
      live.farms = farms; live.loaded.farms = true; clearError('farms'); emit();
    }, (error) => { live.loaded.farms = true; fail('farms')(error); }),
    watchPacking((packing) => {
      live.packing = packing; live.loaded.packing = true; clearError('packing'); emit();
    }, (error) => { live.loaded.packing = true; fail('packing')(error); }),
    // Refused until the delivery rules are published: the app still works —
    // it only does not know where the kitchen is yet.
    watchBase((base) => { live.base = base; clearError('base'); emit(); }, fail('base')),
    // The drivers' own notes about each stop. Refused until the rules that
    // know about them are published: the route works without them.
    watchPlaceNotes((notes) => { live.placeNotes = notes; clearError('notes'); emit(); }, fail('notes')),
    // The roads the vans have driven, for the map. Refused the same way until
    // those rules are published: the map then draws straight guides.
    watchRoadLegs((legs) => { live.roadLegs = legs; clearError('legs'); emit(); }, fail('legs')),
    // The kitchen's key with the map provider: the satellite picture and the
    // road to a stop nobody has driven to yet. None, or a database that will
    // not say, is simply the map as it has always been.
    watchMapKey((maps) => { live.maps = maps; emit(); }, () => { live.maps = { key: '', expires: '', credit: '', classic: false }; emit(); }),
  ];
  // The day turns over with the app open: a phone left on the dashboard
  // overnight must not deliver against yesterday.
  clock = setInterval(() => {
    if (today() === live.day) return;
    live.day = today();
    for (const lineId of [...lineStops.keys()]) { unwatchLine(lineId); watchLine(lineId); }
    emit();
  }, 60 * 1000);
}

/** Listens to one libreta's route and to its delivery today. */
export function watchLine(lineId) {
  if (!lineId || lineStops.has(lineId)) return;
  lineStops.set(lineId, [
    watchRoute(lineId, (route) => {
      live.routes = { ...live.routes, [lineId]: route }; clearError('route'); emit();
    }, fail('route')),
    watchDay(live.day, lineId, (day) => {
      live.days = { ...live.days, [lineId]: day }; clearError('day'); emit();
    }, fail('day')),
    // The days ahead. Not being told about them is nothing to report: the
    // home then says about today what it always said.
    watchAhead(lineId, (ahead) => {
      live.ahead = { ...live.ahead, [lineId]: ahead }; emit();
    }, () => {}),
  ]);
}

function unwatchLine(lineId) {
  for (const stop of lineStops.get(lineId) || []) { try { stop(); } catch { /* already detached */ } }
  lineStops.delete(lineId);
}

export function stopLive() {
  for (const stop of stops) { try { stop(); } catch { /* already detached */ } }
  stops = [];
  for (const lineId of [...lineStops.keys()]) unwatchLine(lineId);
  clearInterval(clock);
  clock = null;
  Object.assign(live, {
    farms: [], packing: null, base: null, routes: {}, days: {}, ahead: {}, placeNotes: {}, roadLegs: {},
    maps: { key: '', expires: '', credit: '', classic: false },
    loaded: { farms: false, packing: false }, errors: {},
  });
}

/* --- Read off it --------------------------------------------------------------- */

export const isReady = () => live.loaded.farms && live.loaded.packing;

export const linesNow = () => live.packing?.lines || [];
export const lineById = (lineId) => lineOf(linesNow(), lineId);
export const farmById = (farmId) => live.farms.find((farm) => farm.id === farmId) || null;
export const kitchenPoint = () => ahead.kitchen || live.base?.kitchen || null;

/** A libreta's route as it stands: what the database has, with this phone's own unsent changes over it. */
export const routeOf = (lineId) => {
  const stored = live.routes[lineId] || null;
  const mine = ahead.routes[lineId] || null;
  return stored || mine ? { ...(stored || {}), ...(mine || {}) } : null;
};

/** A libreta's stops in the order they are driven, each with its point. */
export const stopsOf = (lineId, route = routeOf(lineId)) => routeStops({
  lines: linesNow(), lineId, farms: live.farms, route,
});

/** Whether the delivery part of the database answered at all — false until its rules are published. */
export const deliveryRulesMissing = () =>
  ['base', 'route', 'day'].some((what) => live.errors[what]?.code === 'permission-denied');

/* --- Today ------------------------------------------------------------------------ */

/**
 * A libreta's stops for today: each with what the kitchen counted for it and
 * whether it has been handed over (see `dayView` in js/lib/route.js, which the
 * office's screen reads the same day with).
 */
export function dayStops(lineId) {
  const route = routeOf(lineId);
  const view = dayView({
    stops: stopsOf(lineId, route), day: live.days[lineId] || null, farms: live.farms, order: route?.order,
  });
  // And what the drivers have written about each door.
  return { ...view, stops: view.stops.map((stop) => ({ ...stop, note: live.placeNotes[stop.key] || null })) };
}

/**
 * A libreta's day off, and what comes after it.
 *
 * `rest` is a day nothing goes out: the kitchen counted and no stop carries
 * anything — or it has not counted at all (a Sunday on which no computer of
 * the kitchen was opened) and the week it published ahead says the same.
 * `next` is the first day after today with something to carry, with its
 * totals; `null` when the kitchen has not said.
 *
 * @returns {{ rest: boolean, next: {day, stops, people, plates, bags}|null }}
 */
export function dayOff(lineId) {
  const today = dayStops(lineId);
  const ahead = aheadView(live.ahead[lineId] || null, live.day);
  const rest = today.counted
    ? carrying(today.stops).length === 0
    : !!ahead.today && ahead.today.stops === 0;
  return { rest, next: ahead.next };
}

/** Whether the database refused the drivers' notes — its rules are a version behind. */
export const notesRulesMissing = () => live.errors.notes?.code === 'permission-denied';

export { carrying, sumLoad };
