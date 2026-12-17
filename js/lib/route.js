/**
 * Entregas — the road a libreta's food travels once it is packed.
 *
 * After the morning's packing two people load a van each and drive it out to
 * the farms. Addresses out there are not addresses: "the white house after the
 * second greenhouse" does not go into a map. So the kitchen saves the *point*
 * of every location instead — latitude and longitude, taken on the spot the
 * first time somebody stands there — and everything about a route is worked
 * out from those points.
 *
 * Nothing here touches Firestore, the page, or the phone's GPS: it is the
 * arithmetic, kept apart so the order a driver is sent out in can be checked
 * against a handful of numbers in a test.
 *
 *   **A stop is a location, not a farm** — the same unit a libreta packs in
 *   (`placeKey` in js/lib/packing.js). One farm's houses can be kilometres
 *   apart, and can even ride in different vans.
 *
 *   **The point belongs to the place.** It is kept on the farm
 *   (`farm.geo[locationId]`), not on the route, so a house moved to the other
 *   libreta takes its point with it.
 *
 *   **The order belongs to the route.** `route.order` is the order the stops
 *   are driven in, set by riding the route once or by asking for the best
 *   one. It is not the packing order and never rewrites it: the kitchen packs
 *   in the order the van is loaded, which is its own decision.
 */

import {
  orderedPlaces, allPlaces, packingSequence, bagsOf, placeKey,
} from './packing.js';
import { today as todayKey, addDays } from './dates.js';

/* --- The point of a place --------------------------------------------------- */

/** Where a farm's "no location" bucket keeps its point. */
const NO_PLACE = '_';

/** The name a location's point is kept under on its farm. */
export const geoKey = (locationId) => String(locationId || '') || NO_PLACE;

const isCoord = (value, limit) => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit;

/** True for something with a usable latitude and longitude. */
export const isPoint = (point) => !!point && isCoord(point.lat, 90) && isCoord(point.lng, 180)
  // 0,0 is the middle of the Atlantic: what a phone answers when it has no
  // idea, and never a farm.
  && !(point.lat === 0 && point.lng === 0);

/** Six decimals is about eleven centimetres; a phone gives no more than that. */
const round6 = (value) => Math.round(value * 1e6) / 1e6;

/**
 * A reading from the phone, as it is stored: where, how sure, when, who.
 *
 * @param {{ lat: number, lng: number, acc?: number, at?: number }} fix
 * @param {string} [by]  the name of whoever was standing there
 */
export function pointFrom(fix, by = '') {
  if (!isPoint(fix)) return null;
  return {
    lat: round6(fix.lat),
    lng: round6(fix.lng),
    // In metres, whole: "±8 m" is all anybody reads.
    acc: Math.max(0, Math.round(Number(fix.acc) || 0)),
    at: Number(fix.at) || Date.now(),
    by: String(by || ''),
  };
}

/** The saved point of one location of a farm, or null when nobody has stood there yet. */
export function pointOf(farm, locationId) {
  const found = farm?.geo?.[geoKey(locationId)];
  return isPoint(found) ? found : null;
}

/* --- The stops of a route ---------------------------------------------------- */

/**
 * Every stop of a libreta's route, in the order it is driven.
 *
 * The stops are the locations the libreta packs — a new house the kitchen
 * added this morning is on the route the same morning, without anybody
 * touching this — plus any the route was given by hand (`route.extra`: a place
 * the driver added on the road that no libreta packs yet).
 *
 * Driven in `route.order` when there is one. A stop the order does not name
 * goes right after the last stop of its own farm, or at the end: the same
 * rule the packing order follows, for the same reason — an order that left a
 * house out would be a quiet way of not delivering to it.
 *
 * @param {object}   input
 * @param {object[]} input.lines    both libretas, from `config/packing`
 * @param {string}   input.lineId
 * @param {object[]} input.farms
 * @param {object[]} [input.clients]  the roster, when there is one; without it
 *   the "sin ubicación" bucket of a farm is simply not a stop
 * @param {object}   [input.route]  `routes/{lineId}`
 * @returns {{ key: string, farm: object, place: object, point: object|null,
 *   extra: boolean, isNew: boolean }[]}
 */
export function routeStops({ lines, lineId, farms = [], clients = [], route = null }) {
  const packed = orderedPlaces(lines, lineId, farms, clients, { adopt: true });
  const have = new Set(packed.map((entry) => entry.key));

  const everywhere = new Map(allPlaces(farms, clients).map((entry) => [entry.key, entry]));
  const extras = [...new Set(Array.isArray(route?.extra) ? route.extra : [])]
    .filter((key) => !have.has(key))
    .map((key) => everywhere.get(key))
    .filter(Boolean)
    .map((entry) => ({ ...entry, extra: true }));

  const members = [...packed, ...extras];
  const order = Array.isArray(route?.order) ? [...new Set(route.order)] : [];

  let out = members;
  if (order.length) {
    const byKey = new Map(members.map((entry) => [entry.key, entry]));
    out = order.map((key) => byKey.get(key)).filter(Boolean);
    const placed = new Set(out.map((entry) => entry.key));
    for (const entry of members) {
      if (placed.has(entry.key)) continue;
      let after = -1;
      out.forEach((other, at) => { if (other.farm.id === entry.farm.id) after = at; });
      out.splice(after === -1 ? out.length : after + 1, 0, entry);
      placed.add(entry.key);
    }
  }

  const named = new Set(order);
  return out.map((entry) => ({
    key: entry.key,
    farm: entry.farm,
    place: entry.place,
    point: pointOf(entry.farm, entry.place.id),
    extra: !!entry.extra,
    // Not in the order somebody set: it arrived afterwards.
    isNew: order.length > 0 && !named.has(entry.key),
  }));
}

/** How many of a route's stops have a point, and how many are still missing one. */
export function pointCount(stops) {
  const withPoint = (stops || []).filter((stop) => stop.point).length;
  return { total: (stops || []).length, withPoint, missing: (stops || []).length - withPoint };
}

/* --- What goes to each stop ---------------------------------------------------- */

/**
 * What one libreta's van carries today, stop by stop.
 *
 * Counted from the very list the kitchen packs from (`packingSequence`), so
 * the driver is told the same people, plates and bags the packer was: there
 * is one count of the morning, not a second one that could disagree with it.
 * A bag holds one location's food and is left there whole, which is what
 * makes "3 bolsas" the number a driver actually carries to the door.
 *
 * @param {object}   input  as `packingSequence` takes it: the libreta, both
 *   libretas, the farms, the people being served, and the day
 * And, with the count, **what the office wrote down for the people of each
 * stop** — the «Notas» of a client's file, and their note for today when
 * there is one. A driver's phone cannot read anybody's file, so the notes
 * that concern a door travel with that door's count: only for people who eat
 * there today, only the ones that have a note, and of each only the name and
 * the words. What somebody cannot eat is never among them — that stays in the
 * kitchen.
 *
 * @returns {{ load: Object<string, {people:number, plates:number, bags:number}>,
 *   totals: {stops:number, people:number, plates:number, bags:number},
 *   notes: Object<string, {name:string, text?:string, today?:string}[]> }}
 *   `load` and `notes` are keyed like a stop (`placeKey`); a location nobody
 *   eats at today is simply not in them
 */
export function stopLoads(input) {
  const sequence = packingSequence(input);
  const day = input?.day || todayKey();
  const load = {};
  const notes = {};
  const keyOf = (farm, place) => placeKey(farm.id, place?.id || '');
  const at = (farm, place) => {
    const key = keyOf(farm, place);
    if (!load[key]) load[key] = { people: 0, plates: 0, bags: 0 };
    return load[key];
  };
  let bags = 0;
  sequence.slides.forEach((slide, index) => {
    if (slide.kind === 'client') {
      const row = at(slide.farm, slide.place);
      row.people += 1;
      row.plates += Number(slide.plates) || 0;
      const note = officeNote(slide.client, day);
      if (note) (notes[keyOf(slide.farm, slide.place)] ||= []).push(note);
    } else if (slide.kind === 'farm') {
      for (const bag of bagsOf(sequence.slides, index)) {
        at(bag.farm, bag.place).bags += 1;
        bags += 1;
      }
    }
  });
  return {
    load,
    totals: { stops: Object.keys(load).length, people: sequence.people, plates: sequence.plates, bags },
    notes,
  };
}

/** The longest a note travels at: a note is a line or two, not a letter. */
export const NOTE_MAX = 500;

const tidyNote = (text) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, NOTE_MAX);

/**
 * What the office wrote for one person, as a driver is shown it: their name,
 * the note in their file (`text`) and the note for this very day (`today`).
 * Null when they have neither.
 */
export function officeNote(client, day) {
  const text = tidyNote(client?.notes);
  const today = client?.notaDelDiaOn === day ? tidyNote(client?.notaDelDia) : '';
  if (!text && !today) return null;
  return { name: String(client?.name || '').trim(), ...(text ? { text } : {}), ...(today ? { today } : {}) };
}

const noteList = (notes) => JSON.stringify(Object.keys(notes || {}).sort()
  .map((key) => [key, (notes[key] || []).map((one) => [one.name || '', one.text || '', one.today || ''])])
  .filter(([, list]) => list.length));

/** Whether two sets of office notes say the same thing, stop for stop. */
export const sameNotes = (a, b) => noteList(a) === noteList(b);

/** Whether two counts of the morning say the same thing, stop for stop. */
export function sameLoad(a, b) {
  const keys = Object.keys(a || {});
  if (keys.length !== Object.keys(b || {}).length) return false;
  return keys.every((key) => b[key]
    && a[key].people === b[key].people && a[key].plates === b[key].plates && a[key].bags === b[key].bags);
}

/* --- The days ahead ------------------------------------------------------------ */

/** How far ahead the count looks: a week covers a closed Sunday and a long weekend. */
export const AHEAD_DAYS = 7;

/**
 * What one libreta's van carries on each of the coming days, as far as is
 * known today: `{ 'YYYY-MM-DD': { stops, people, plates, bags } }` for the
 * `days` days after `from`.
 *
 * The count of a day is the kitchen's and is made that morning (`stopLoads`).
 * This is the same count made early, for the one thing a driver's phone
 * cannot work out by itself: a kitchen that serves Monday to Saturday carries
 * nothing on a Sunday, and a screen that says "0 paradas hoy" and no more
 * reads as a broken one. With this it can say that today nothing goes out,
 * and what goes out next.
 *
 * Only the totals, on purpose: who gets what is told on its own morning, when
 * it is certain.
 *
 * @param {object}   input
 * @param {object}   input.line
 * @param {object[]} [input.lines]
 * @param {object[]} input.farms
 * @param {Function} input.rosterOn  (day) => the people being served that day
 * @param {string}   [input.from]    the day it is worked out on
 * @param {number}   [input.days]
 */
export function loadsAhead({
  line, lines, farms = [], rosterOn, from = todayKey(), days = AHEAD_DAYS,
}) {
  const out = {};
  for (let i = 1; i <= days; i += 1) {
    const day = addDays(from, i);
    const { totals } = stopLoads({
      line, lines, farms, clients: rosterOn(day) || [], day,
    });
    out[day] = {
      stops: totals.stops, people: totals.people, plates: totals.plates, bags: totals.bags,
    };
  }
  return out;
}

const whole = (value) => Math.max(0, Math.round(Number(value) || 0));

/**
 * The days ahead as somebody reads them on `today`:
 *
 *   today  what was foreseen for today itself — `null` when nobody worked it
 *          out (the record is older than a week, or there is none)
 *   next   the first day after today with something to carry, with its
 *          totals — `null` when none is known
 *
 * @param {object} ahead  the published record: `{ from, days: { day: totals } }`
 * @param {string} today  "YYYY-MM-DD"
 */
export function aheadView(ahead, today) {
  const days = ahead?.days && typeof ahead.days === 'object' ? ahead.days : {};
  const read = (day) => {
    const found = days[day];
    if (!found || typeof found !== 'object') return null;
    return {
      day, stops: whole(found.stops), people: whole(found.people), plates: whole(found.plates), bags: whole(found.bags),
    };
  };
  const later = Object.keys(days).filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day) && day > today).sort();
  const next = later.map(read).find((one) => one && one.stops > 0) || null;
  return { today: read(today), next };
}

/** Whether two forecasts say the same thing, day for day. */
export function sameAhead(a, b) {
  const days = Object.keys(a || {});
  if (days.length !== Object.keys(b || {}).length) return false;
  return days.every((day) => b[day]
    && whole(a[day].stops) === whole(b[day].stops) && whole(a[day].people) === whole(b[day].people)
    && whole(a[day].plates) === whole(b[day].plates) && whole(a[day].bags) === whole(b[day].bags));
}

/* --- One day's delivery -------------------------------------------------------- */

/**
 * A libreta's stops for one day: each with what the kitchen counted for it
 * and whether it has been handed over.
 *
 * `load` on a stop is `{ people, plates, bags }`, `null` when the kitchen
 * counted and nobody eats there today, and `undefined` when the kitchen has
 * not published its count yet — three different things for a driver: carry
 * this, skip this, and "ask, the list is not in".
 *
 * A stop the kitchen packed for that the route does not know is added rather
 * than left off: its bags are in the van either way. There are two of these.
 * People whose location was removed. And — the one that matters on a phone —
 * the people of a farm who are in none of its locations, or of a farm that
 * has no locations at all («Sin ubicación»): a phone cannot read who eats
 * where, so it only learns that such a stop exists from this count.
 *
 * It goes where it is driven, not last: where the route's order names it,
 * when somebody put it there; else right after the last stop of its own farm
 * — the van is at that gate anyway; and only with nothing of its farm on the
 * route, at the end. Forty stops later is how a house is driven past.
 *
 * @param {object}   input
 * @param {object[]} input.stops  the route's stops, as `routeStops` gives them
 * @param {object}   [input.day]  `deliveryDays/{day}_{lineId}`, or null
 * @param {object[]} [input.farms]
 * @param {string[]} [input.order]  the route's own order (`route.order`), when it has one
 * @returns {{ stops: object[], counted: boolean, day: object|null }}
 */
export function dayView({ stops = [], day = null, farms = [], order = null }) {
  const load = day?.load && typeof day.load === 'object' ? day.load : null;
  const done = day?.done && typeof day.done === 'object' ? day.done : {};
  const notes = day?.notes && typeof day.notes === 'object' ? day.notes : {};
  const office = (key) => (Array.isArray(notes[key]) ? notes[key] : []);
  const out = stops.map((stop) => ({
    ...stop,
    load: load ? (load[stop.key] || null) : undefined,
    done: done[stop.key] || null,
    // What the office wrote for the people of this door (see `stopLoads`).
    office: office(stop.key),
  }));
  if (load) {
    const known = new Set(out.map((stop) => stop.key));
    const turn = new Map((Array.isArray(order) ? order : []).map((key, at) => [key, at]));
    for (const key of Object.keys(load)) {
      if (known.has(key)) continue;
      const cut = key.indexOf(':');
      const farm = farms.find((one) => one.id === (cut === -1 ? key : key.slice(0, cut)));
      if (!farm) continue;
      const placeId = cut === -1 ? '' : key.slice(cut + 1);
      const place = (farm.locations || []).find((one) => one.id === placeId) || { id: placeId, name: '' };
      const stop = {
        key, farm, place, point: pointOf(farm, placeId), extra: false, isNew: false,
        load: load[key], done: done[key] || null, office: office(key),
      };
      // After which stop it is driven; -1 for "nothing says".
      let after = -1;
      let at = out.length;
      const mine = turn.get(key);
      if (mine !== undefined) {
        out.forEach((other, i) => { if (turn.has(other.key) && turn.get(other.key) < mine) after = i; });
        // Named before every stop there is: first of the ones the order names.
        if (after === -1) at = Math.max(0, out.findIndex((other) => turn.has(other.key)));
      } else {
        out.forEach((other, i) => { if (other.farm?.id === farm.id) after = i; });
      }
      out.splice(after === -1 ? at : after + 1, 0, stop);
      known.add(key);
    }
  }
  return { stops: out, counted: !!load, day };
}

/**
 * The people with food today whom no van carries, as the kitchen's count says
 * it (`unplacedOn` in js/lib/packing.js): `[{ farm, place, people }]`, read
 * carefully — it is shown as it comes.
 */
export function unplacedOf(day) {
  return (Array.isArray(day?.unplaced) ? day.unplaced : [])
    .filter((one) => one && typeof one === 'object' && Number(one.people) > 0)
    .map((one) => ({
      farm: String(one.farm || '').slice(0, 80), place: String(one.place || '').slice(0, 80), people: Math.round(Number(one.people)),
    }));
}

/** Whether two such lists say the same thing. */
export const sameUnplaced = (a, b) => {
  const words = (list) => JSON.stringify(unplacedOf({ unplaced: list }).map((one) => [one.farm, one.place, one.people]).sort());
  return words(a) === words(b);
};

/** The stops that carry something today (all of them while the kitchen has not counted). */
export const carrying = (stops) => (stops || []).filter((stop) => stop.load !== null);

/** Bags, people and plates over a list of stops. */
export function sumLoad(stops) {
  return (stops || []).reduce((sum, stop) => ({
    bags: sum.bags + (stop.load?.bags || 0),
    people: sum.people + (stop.load?.people || 0),
    plates: sum.plates + (stop.load?.plates || 0),
  }), { bags: 0, people: 0, plates: 0 });
}

/* --- Distances ---------------------------------------------------------------- */

const EARTH_M = 6371008.8;
const rad = (deg) => (deg * Math.PI) / 180;

/** Metres between two points as the crow flies. */
export function straight(a, b) {
  if (!isPoint(a) || !isPoint(b)) return 0;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const s = Math.sin(dLat / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_M * Math.asin(Math.min(1, Math.sqrt(s)));
}

/**
 * The way from one point to another: degrees from north, clockwise — 0 is
 * north, 90 is east. Null when they are the same point, or either is missing.
 */
export function bearing(a, b) {
  if (!isPoint(a) || !isPoint(b) || (a.lat === b.lat && a.lng === b.lng)) return null;
  const dLng = rad(b.lng - a.lng);
  const y = Math.sin(dLng) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(dLng);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/**
 * What a road adds to a straight line out here. Concession roads run on a
 * grid, so getting anywhere is two sides of a triangle — between 1 (dead
 * ahead) and 1.41 (the far corner). Used only until real road distances are
 * known, and said as an estimate wherever it is shown.
 */
export const DETOUR = 1.3;

/** Country roads with farm lanes at each end, in metres a second (~50 km/h). */
export const ROAD_SPEED = 50 / 3.6;

/**
 * Distances and driving times between every pair of points, by straight line.
 *
 * @param {{lat:number,lng:number}[]} points
 * @returns {{ dist: number[][], time: number[][], source: 'line' }}
 *   metres and seconds; `dist[i][j]` is from `points[i]` to `points[j]`
 */
export function lineMatrix(points) {
  const n = points.length;
  const dist = Array.from({ length: n }, () => new Array(n).fill(0));
  const time = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const metres = straight(points[i], points[j]) * DETOUR;
      dist[i][j] = metres; dist[j][i] = metres;
      time[i][j] = metres / ROAD_SPEED; time[j][i] = metres / ROAD_SPEED;
    }
  }
  return { dist, time, source: 'line' };
}

/**
 * What one order costs to drive.
 *
 * @param {number[][]} cost    metres or seconds, as `lineMatrix` gives them
 * @param {number[]}   order   the stops, as indexes into `cost`
 * @param {object}     [how]
 * @param {number}     [how.start]      index the van leaves from, or -1 when
 *   the route simply begins at its first stop
 * @param {boolean}    [how.roundTrip]  whether it drives back to `start`
 */
export function tourCost(cost, order, { start = -1, roundTrip = false } = {}) {
  let total = 0;
  let at = start;
  for (const next of order) {
    if (at >= 0) total += cost[at][next];
    at = next;
  }
  if (roundTrip && start >= 0 && order.length) total += cost[at][start];
  return total;
}

/* --- The best order ------------------------------------------------------------ */

/** Up to this many stops every order is weighed and the best one is certain. */
export const EXACT_MAX = 13;

/**
 * The order that costs least to drive.
 *
 * With thirteen stops or fewer it is exact: every possible order is accounted
 * for (Held–Karp), so the answer is not "a good one" but the best there is.
 * Past that the possibilities outrun any phone — fourteen stops are eighty-
 * seven thousand million orders — and it is built the way a dispatcher would:
 * always drive to the nearest stop not yet visited, then keep un-crossing the
 * route and moving stops to better places until nothing improves, from several
 * starting points, keeping the best.
 *
 * @param {number[][]} cost   square; what each leg costs (seconds or metres)
 * @param {object}     [how]
 * @param {number}     [how.start]      index of the kitchen in `cost`, or -1
 *   when it is not known and the route may begin at any stop
 * @param {boolean}    [how.roundTrip]  the van comes back to `start`
 * @returns {number[]} every index but `start`, in the order to drive them
 */
export function bestOrder(cost, { start = -1, roundTrip = false } = {}) {
  const stops = cost.map((unused, i) => i).filter((i) => i !== start);
  if (stops.length <= 1) return stops;
  const loop = roundTrip && start >= 0;
  return stops.length <= EXACT_MAX
    ? exactOrder(cost, stops, start, loop)
    : improvedOrder(cost, stops, start, loop);
}

/** Held–Karp: the cheapest way to have visited each set of stops, ending at each one. */
function exactOrder(cost, stops, start, loop) {
  const n = stops.length;
  const size = 1 << n;
  const best = new Float64Array(size * n).fill(Infinity);
  const from = new Int8Array(size * n).fill(-1);

  for (let j = 0; j < n; j += 1) {
    best[(1 << j) * n + j] = start >= 0 ? cost[start][stops[j]] : 0;
  }
  for (let mask = 1; mask < size; mask += 1) {
    for (let j = 0; j < n; j += 1) {
      if (!(mask & (1 << j))) continue;
      const here = best[mask * n + j];
      if (here === Infinity) continue;
      for (let k = 0; k < n; k += 1) {
        if (mask & (1 << k)) continue;
        const next = mask | (1 << k);
        const total = here + cost[stops[j]][stops[k]];
        if (total < best[next * n + k]) {
          best[next * n + k] = total;
          from[next * n + k] = j;
        }
      }
    }
  }

  const full = size - 1;
  let last = 0;
  let least = Infinity;
  for (let j = 0; j < n; j += 1) {
    const total = best[full * n + j] + (loop ? cost[stops[j]][start] : 0);
    if (total < least) { least = total; last = j; }
  }

  const order = [];
  let mask = full;
  let at = last;
  while (at !== -1) {
    order.push(stops[at]);
    const prev = from[mask * n + at];
    mask &= ~(1 << at);
    at = prev;
  }
  return order.reverse();
}

/** Nearest stop first, then improved until no single change helps. */
function improvedOrder(cost, stops, start, loop) {
  const price = (order) => tourCost(cost, order, { start, roundTrip: loop });

  const nearestFrom = (first) => {
    const left = new Set(stops);
    const order = [];
    let at = first;
    if (first !== start) { order.push(first); left.delete(first); }
    while (left.size) {
      let pick = -1;
      let least = Infinity;
      for (const next of left) {
        const leg = at >= 0 ? cost[at][next] : 0;
        if (leg < least) { least = leg; pick = next; }
      }
      order.push(pick);
      left.delete(pick);
      at = pick;
    }
    return order;
  };

  const improve = (order) => {
    let current = order;
    let total = price(current);
    let better = true;
    while (better) {
      better = false;
      // Un-cross: drive a stretch of the route the other way round.
      for (let i = 0; i < current.length - 1; i += 1) {
        for (let j = i + 1; j < current.length; j += 1) {
          const tried = [...current.slice(0, i), ...current.slice(i, j + 1).reverse(), ...current.slice(j + 1)];
          const cost2 = price(tried);
          if (cost2 < total - 1e-9) { current = tried; total = cost2; better = true; }
        }
      }
      // Move one, two or three stops in a row to a better place in the route.
      for (let len = 1; len <= 3; len += 1) {
        for (let i = 0; i + len <= current.length; i += 1) {
          const piece = current.slice(i, i + len);
          const rest = [...current.slice(0, i), ...current.slice(i + len)];
          for (let at = 0; at <= rest.length; at += 1) {
            if (at === i) continue;
            const tried = [...rest.slice(0, at), ...piece, ...rest.slice(at)];
            const cost2 = price(tried);
            if (cost2 < total - 1e-9) { current = tried; total = cost2; better = true; break; }
          }
        }
      }
    }
    return { order: current, total };
  };

  // From the kitchen when there is one; otherwise the route may begin at any
  // stop, so each is tried as the first. A handful of starts is plenty: past
  // that the same answer keeps coming back.
  const firsts = start >= 0 ? [start] : stops.slice(0, 12);
  let found = null;
  for (const first of firsts) {
    const tried = improve(nearestFrom(first));
    if (!found || tried.total < found.total) found = tried;
  }
  return found.order;
}

/* --- Putting a route to the question -------------------------------------------- */

/**
 * The stops that can be put in order: those with a point. The rest keep
 * their place and are handed back apart, to be said out loud — a stop with no
 * point is not somewhere the arithmetic can send anybody.
 *
 * @param {object[]} stops  as `routeStops` gives them
 * @param {object}   [kitchen]  where the vans leave from
 */
export function routeProblem(stops, kitchen = null) {
  const placed = (stops || []).filter((stop) => stop.point);
  const blind = (stops || []).filter((stop) => !stop.point);
  const hasStart = isPoint(kitchen);
  const points = [...(hasStart ? [kitchen] : []), ...placed.map((stop) => stop.point)];
  return {
    placed, blind, points,
    /** Index of the kitchen among `points`, or -1 when it has no point yet. */
    start: hasStart ? 0 : -1,
    /** Index among `points` of each stop of `placed`, in the order they are driven now. */
    current: placed.map((unused, i) => i + (hasStart ? 1 : 0)),
  };
}

/**
 * The order to suggest, and what it saves against the one being driven.
 *
 * Decided by time when the matrix has times, since that is what a driver
 * feels; the distance is reported next to it.
 *
 * A matrix may say which of its numbers were measured on a road and which
 * are estimates (`measured[i][j]`). The answer then says what the two orders
 * it compares are made of: 'road' when every stretch of both was measured,
 * 'mixed' when some were, 'line' when none — so nobody is told "by road"
 * about a number that was partly guessed.
 *
 * @param {object[]} stops    as `routeStops` gives them, in today's order
 * @param {object}   [kitchen]
 * @param {object}   matrix   `{ dist, time, source, measured? }` over `routeProblem(...).points`
 * @param {object}   [how]    `{ roundTrip, pick }` — `pick`: an order to weigh instead of
 *   looking for the best one (indexes into the problem's points, the kitchen left out)
 * @returns {object} `{ order, keys, indexes, now, best, saved, changed, blind, source }`
 *   order  the stops with a point, in the suggested order, then the ones without
 *   indexes  that order as indexes into the problem's points
 *   now / best  `{ m, s }` for today's order and for the suggested one
 */
export function suggestRoute(stops, kitchen, matrix, { roundTrip = true, pick = null } = {}) {
  const problem = routeProblem(stops, kitchen);
  const how = { start: problem.start, roundTrip: roundTrip && problem.start >= 0 };

  const picked = Array.isArray(pick) && pick.length === problem.current.length
    ? pick
    : bestOrder(matrix.time, how);
  const measure = (order) => ({
    m: Math.round(tourCost(matrix.dist, order, how)),
    s: Math.round(tourCost(matrix.time, order, how)),
  });
  const now = measure(problem.current);
  let best = measure(picked);
  let chosen = picked;
  // Never suggest something that is not better: when today's order is already
  // the best — or as good, driven the other way round — it is the answer.
  if (best.s >= now.s - 1) { chosen = problem.current; best = now; }

  const offset = problem.start >= 0 ? 1 : 0;
  const order = [...chosen.map((index) => problem.placed[index - offset]), ...problem.blind];
  return {
    order,
    keys: order.map((stop) => stop.key),
    indexes: chosen,
    now,
    best,
    saved: { m: Math.max(0, now.m - best.m), s: Math.max(0, now.s - best.s) },
    changed: chosen.some((index, at) => index !== problem.current[at]),
    blind: problem.blind,
    source: matrix.measured
      ? measuredAs(matrix, [problem.current, chosen], how)
      : (matrix.source || 'line'),
  };
}

/**
 * A drive as the places it goes through: out of the kitchen when there is
 * one, the stops in their order, and back when the van comes back.
 *
 * @param {number[]} order  indexes of the stops
 * @param {object}   how    `{ start, roundTrip }` as `tourCost` takes them
 * @returns {number[]} indexes, the kitchen's included
 */
export function driveOf(order, { start = -1, roundTrip = false } = {}) {
  const drive = [...(start >= 0 ? [start] : []), ...order];
  if (roundTrip && start >= 0 && order.length) drive.push(start);
  return drive;
}

/** 'road' | 'mixed' | 'line': how much of these orders' stretches a matrix has measured. */
export function measuredAs(matrix, orders, how) {
  let all = 0;
  let known = 0;
  for (const order of orders) {
    const drive = driveOf(order, how);
    for (let i = 0; i < drive.length - 1; i += 1) {
      if (drive[i] === drive[i + 1]) continue;
      all += 1;
      if (matrix.measured?.[drive[i]]?.[drive[i + 1]]) known += 1;
    }
  }
  if (!all || !known) return 'line';
  return known === all ? 'road' : 'mixed';
}

/* --- A picture of it --------------------------------------------------------------- */

/**
 * Puts points on a rectangle, north up, keeping their true shape.
 *
 * Not a map — there are no roads on it — but the stops sit where they are in
 * relation to each other, which is enough to see a route double back on
 * itself. One degree of longitude is shorter than one of latitude this far
 * north, so east–west is squeezed by the cosine of the latitude.
 *
 * @param {{lat:number,lng:number}[]} points
 * @param {{ width: number, height: number, pad?: number }} box
 * @returns {{x:number,y:number}[]}
 */
export function project(points, { width, height, pad = 16 }) {
  const real = (points || []).filter(isPoint);
  if (!real.length) return [];
  const lat0 = real.reduce((sum, p) => sum + p.lat, 0) / real.length;
  const squeeze = Math.cos(rad(lat0));
  const flat = points.map((p) => (isPoint(p) ? { x: p.lng * squeeze, y: -p.lat } : null));
  const xs = flat.filter(Boolean).map((p) => p.x);
  const ys = flat.filter(Boolean).map((p) => p.y);
  const minX = Math.min(...xs); const maxX = Math.max(...xs);
  const minY = Math.min(...ys); const maxY = Math.max(...ys);
  const spanX = maxX - minX || 1e-9;
  const spanY = maxY - minY || 1e-9;
  const scale = Math.min((width - 2 * pad) / spanX, (height - 2 * pad) / spanY);
  // Centred in whichever direction it does not fill.
  const offX = (width - spanX * scale) / 2;
  const offY = (height - spanY * scale) / 2;
  return flat.map((p) => (p
    ? { x: offX + (p.x - minX) * scale, y: offY + (p.y - minY) * scale }
    : null));
}

/* --- Out to the phone's map --------------------------------------------------------- */

const coord = (point) => `${point.lat},${point.lng}`;

/** Opens the phone's map with directions to a point, driving. */
export const directionsUrl = (point) => (isPoint(point)
  ? `https://www.google.com/maps/dir/?api=1&destination=${coord(point)}&travelmode=driving`
  : '');

/** The same on an iPhone's own Maps, which every iPhone has (Google's it may not). */
export const appleDirectionsUrl = (point) => (isPoint(point)
  ? `https://maps.apple.com/?daddr=${coord(point)}&dirflg=d`
  : '');

/** Shows a point on the map, to check it is where it should be. */
export const pinUrl = (point) => (isPoint(point)
  ? `https://www.google.com/maps/search/?api=1&query=${coord(point)}`
  : '');

/* --- The line of a route along the road ------------------------------------------ */

/**
 * A line as routing services send it — Google's "encoded polyline" — turned
 * back into points: `[[lat, lng], …]`.
 *
 * @param {string} text
 * @param {number} [precision]  decimals it was encoded with (OSRM: 5, or 6 when asked)
 */
export function decodePolyline(text, precision = 6) {
  const coded = String(text || '');
  const factor = 10 ** precision;
  const out = [];
  let at = 0;
  let lat = 0;
  let lng = 0;
  /** The next number, or null when the text ends in the middle of one. */
  const next = () => {
    let shift = 0;
    let result = 0;
    let byte;
    do {
      if (at >= coded.length) return null;
      byte = coded.charCodeAt(at) - 63;
      at += 1;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return (result & 1) ? ~(result >> 1) : (result >> 1);
  };
  while (at < coded.length) {
    const dLat = next();
    const dLng = dLat === null ? null : next();
    // A line cut short: the points that were whole are kept, the half one is not.
    if (dLat === null || dLng === null) break;
    lat += dLat;
    lng += dLng;
    out.push([lat / factor, lng / factor]);
  }
  return out;
}

/**
 * The other way round: points to the short text they are kept as. Five
 * decimals is about a metre, and half the size of six.
 */
export function encodePolyline(path, precision = 5) {
  const factor = 10 ** precision;
  const piece = (value) => {
    let rest = value < 0 ? ~(value << 1) : (value << 1);
    let text = '';
    while (rest >= 0x20) {
      text += String.fromCharCode((0x20 | (rest & 0x1f)) + 63);
      rest >>= 5;
    }
    return text + String.fromCharCode(rest + 63);
  };
  let text = '';
  let lat = 0;
  let lng = 0;
  for (const point of path || []) {
    const nextLat = Math.round(point[0] * factor);
    const nextLng = Math.round(point[1] * factor);
    text += piece(nextLat - lat) + piece(nextLng - lng);
    lat = nextLat;
    lng = nextLng;
  }
  return text;
}

const pair = (point) => ({ lat: point[0], lng: point[1] });

/** How long a line is, in metres. */
export function pathLength(path) {
  let total = 0;
  for (let i = 0; i < (path || []).length - 1; i += 1) total += straight(pair(path[i]), pair(path[i + 1]));
  return total;
}

/**
 * Where somebody is along a line: how far off it, how much of it is behind
 * them and how much is left.
 *
 * Measured on a flat sheet laid at the person's own position, which over the
 * few kilometres between two farms is right to well under a metre.
 *
 * @param {number[][]} path   `[[lat, lng], …]`
 * @param {{lat:number,lng:number}} point
 * @returns {null | { off: number, done: number, left: number, total: number }} metres
 */
export function alongPath(path, point) {
  if (!Array.isArray(path) || path.length < 2 || !isPoint(point)) return null;
  const east = Math.cos(rad(point.lat)) * 111320;
  const north = 110540;
  const x = (lng) => (lng - point.lng) * east;
  const y = (lat) => (lat - point.lat) * north;

  let best = { off: Infinity, segment: 0, part: 0 };
  for (let i = 0; i < path.length - 1; i += 1) {
    const ax = x(path[i][1]); const ay = y(path[i][0]);
    const dx = x(path[i + 1][1]) - ax; const dy = y(path[i + 1][0]) - ay;
    const size = dx * dx + dy * dy;
    const part = size ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / size)) : 0;
    const off = Math.hypot(ax + part * dx, ay + part * dy);
    if (off < best.off) best = { off, segment: i, part };
  }

  let done = 0;
  let total = 0;
  for (let i = 0; i < path.length - 1; i += 1) {
    const length = straight(pair(path[i]), pair(path[i + 1]));
    if (i < best.segment) done += length;
    else if (i === best.segment) done += length * best.part;
    total += length;
  }
  return { off: best.off, done, left: Math.max(0, total - done), total };
}

/* --- The road, learned by driving it ------------------------------------------------ */

/** The name the road from one place to the next is kept under: the two places' own names. */
export const legId = (fromKey, toKey) => `${fromKey}>${toKey}`;

/**
 * A trail with the points that say nothing taken out (Douglas–Peucker): what
 * is left is within `tolerance` metres of every point that went.
 *
 * @param {number[][]} path  `[[lat, lng], …]`
 */
export function simplifyPath(path, tolerance = 5) {
  if (!Array.isArray(path) || path.length <= 2) return [...(path || [])];
  const lat0 = path[0][0];
  const east = Math.cos(rad(lat0)) * 111320;
  const xy = path.map((point) => [(point[1] - path[0][1]) * east, (point[0] - lat0) * 110540]);
  const keep = new Uint8Array(path.length);
  keep[0] = 1;
  keep[path.length - 1] = 1;
  const stack = [[0, path.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop();
    const [ax, ay] = xy[first];
    const dx = xy[last][0] - ax;
    const dy = xy[last][1] - ay;
    const size = dx * dx + dy * dy;
    let far = 0;
    let at = -1;
    for (let i = first + 1; i < last; i += 1) {
      const px = xy[i][0] - ax;
      const py = xy[i][1] - ay;
      const part = size ? Math.max(0, Math.min(1, (px * dx + py * dy) / size)) : 0;
      const off = Math.hypot(px - part * dx, py - part * dy);
      if (off > far) { far = off; at = i; }
    }
    if (at !== -1 && far > tolerance) {
      keep[at] = 1;
      stack.push([first, at], [at, last]);
    }
  }
  return path.filter((unused, i) => keep[i]);
}

/** How close to a place a trail has to begin and end to be the road between two places. */
export const LEG_NEAR = 150;

/**
 * The road between two places, out of the readings taken while driving it —
 * or null when they do not make one.
 *
 * A trail is only kept as a road when it can be trusted: it starts where the
 * van left and ends where it arrived, it has no hole in it (a phone that was
 * in a pocket, or showing another app, for half the way), and it is neither
 * shorter than the straight line nor absurdly longer — a trail that wanders
 * through town for lunch is not the way to Casa 3.
 *
 * @param {{lat:number,lng:number,at:number}[]} trail  in the order they were taken
 * @param {{lat:number,lng:number}} from
 * @param {{lat:number,lng:number}} to
 * @returns {null | { path: number[][], m: number, s: number }}
 */
export function trailLeg(trail, from, to) {
  if (!Array.isArray(trail) || trail.length < 2 || !isPoint(from) || !isPoint(to)) return null;
  const direct = straight(from, to);
  // Two doors a few steps apart need no road drawn between them.
  if (direct < 60) return null;
  // The road ends where the van got to the door. What comes after — carrying
  // the bags in, a word with whoever is there, before the stop is confirmed —
  // is not road, and its minutes are not driving time.
  const arrival = trail.findIndex((point) => straight(point, to) <= 40);
  if (arrival > 0) trail = trail.slice(0, arrival + 1);
  const first = trail[0];
  const last = trail[trail.length - 1];
  if (trail.length < 2 || straight(first, from) > LEG_NEAR || straight(last, to) > LEG_NEAR) return null;

  for (let i = 1; i < trail.length; i += 1) {
    // A hole: the readings stopped and picked up somewhere else.
    if (straight(trail[i - 1], trail[i]) > 400) return null;
  }
  // From the one place's own point to the other's: the first reading is taken
  // a few metres after pulling out and the last a few before the door, and a
  // road drawn on the map should reach the pins it joins.
  const whole = [[from.lat, from.lng]];
  for (const point of [...trail.map((one) => [one.lat, one.lng]), [to.lat, to.lng]]) {
    const last = whole[whole.length - 1];
    if (last[0] !== point[0] || last[1] !== point[1]) whole.push(point);
  }
  const m = pathLength(whole);
  if (m < direct * 0.85 || m > Math.max(direct * 5, direct + 2500)) return null;

  let path = simplifyPath(whole, 5);
  if (path.length > 1200) path = simplifyPath(whole, 12);
  if (path.length > 1200) return null;
  return {
    path,
    m: Math.round(m),
    s: Math.max(0, Math.round(((Number(last.at) || 0) - (Number(first.at) || 0)) / 1000)),
  };
}

/**
 * A road that was learned, checked against where its two ends are *now*: a
 * stop whose point was corrected to the other side of the farm no longer has
 * the road that led to the old one.
 *
 * @param {object} stored  `{ line, m, s }` — `line` as `encodePolyline(path, 5)`
 * @returns {null | { path: number[][], m: number, s: number }}
 */
export function checkedLeg(stored, from, to) {
  if (!stored?.line || !isPoint(from) || !isPoint(to)) return null;
  const path = decodePolyline(stored.line, 5);
  if (path.length < 2) return null;
  if (straight(pair(path[0]), from) > LEG_NEAR * 1.5 || straight(pair(path[path.length - 1]), to) > LEG_NEAR * 1.5) return null;
  return { path, m: Number(stored.m) || Math.round(pathLength(path)), s: Number(stored.s) || 0 };
}

/**
 * What is known of a drive: for each pair of consecutive places, the road
 * somebody already drove between them — in that direction or, failing that,
 * the other way round, which out here is the same road.
 *
 * A road a van drove comes first: it is the way that was really taken, the
 * farm's own lane included. Where there is none, `asked` may know one — the
 * road a map provider drew between the two points (js/data/maps.js). Such a
 * leg carries `asked: true`, so whoever draws it can say whose it is.
 *
 * @param {{ key: string, point: object }[]} chain   from `driveChain`
 * @param {Object<string, object>} learned           `legId` → `{ line, m, s }`
 * @param {Function} [asked]   (fromPoint, toPoint) → `{ path, m, s }` | null
 * @returns {{ legs: (null | { from: string, to: string, m: number, s: number, path: number[][],
 *   asked?: boolean })[], complete: boolean }}
 */
export function knownLegs(chain, learned = {}, asked = null) {
  const legs = [];
  for (let i = 0; i < (chain || []).length - 1; i += 1) {
    const from = chain[i];
    const to = chain[i + 1];
    let found = checkedLeg(learned[legId(from.key, to.key)], from.point, to.point);
    if (!found) {
      const back = checkedLeg(learned[legId(to.key, from.key)], to.point, from.point);
      if (back) found = { ...back, path: [...back.path].reverse() };
    }
    if (!found && asked) {
      const drawn = asked(from.point, to.point);
      if (drawn?.path?.length >= 2) found = { path: drawn.path, m: drawn.m, s: drawn.s, asked: true };
    }
    legs.push(found ? { from: from.key, to: to.key, ...found } : null);
  }
  return { legs, complete: legs.length > 0 && legs.every(Boolean) };
}

/**
 * Today's drive as a chain of places: the kitchen, each stop that has a point
 * in the order it is driven, and the kitchen again when the van comes back.
 *
 * @param {object[]} stops    the stops being driven today, in order
 * @param {object}   [kitchen]
 * @param {boolean}  [roundTrip]
 * @returns {{ key: string, point: object }[]} `key` is the stop's, or 'kitchen'
 */
export function driveChain(stops, kitchen = null, roundTrip = true) {
  const home = isPoint(kitchen) ? [{ key: 'kitchen', point: kitchen }] : [];
  const placed = (stops || []).filter((stop) => stop.point).map((stop) => ({ key: stop.key, point: stop.point }));
  if (!placed.length) return [];
  return [...home, ...placed, ...(roundTrip ? home : [])];
}

/**
 * How far it is to the next stop, in the words a driver glances at:
 * "850 m", "1.2 km", "12 km".
 */
export function distanceWords(metres) {
  const m = Math.max(0, Number(metres) || 0);
  if (m < 950) return `${Math.max(10, Math.round(m / 10) * 10)} m`;
  const km = m / 1000;
  return `${km >= 10 ? Math.round(km) : Math.round(km * 10) / 10} km`;
}
