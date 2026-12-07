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
 * @returns {{ load: Object<string, {people:number, plates:number, bags:number}>,
 *   totals: {stops:number, people:number, plates:number, bags:number} }}
 *   `load` is keyed like a stop (`placeKey`); a location nobody eats at today
 *   is simply not in it
 */
export function stopLoads(input) {
  const sequence = packingSequence(input);
  const load = {};
  const at = (farm, place) => {
    const key = placeKey(farm.id, place?.id || '');
    if (!load[key]) load[key] = { people: 0, plates: 0, bags: 0 };
    return load[key];
  };
  let bags = 0;
  sequence.slides.forEach((slide, index) => {
    if (slide.kind === 'client') {
      const row = at(slide.farm, slide.place);
      row.people += 1;
      row.plates += Number(slide.plates) || 0;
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
  };
}

/** Whether two counts of the morning say the same thing, stop for stop. */
export function sameLoad(a, b) {
  const keys = Object.keys(a || {});
  if (keys.length !== Object.keys(b || {}).length) return false;
  return keys.every((key) => b[key]
    && a[key].people === b[key].people && a[key].plates === b[key].plates && a[key].bags === b[key].bags);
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
 * A stop the kitchen packed for that the route does not know — people whose
 * location was removed — is added at the end rather than left off: its bags
 * are in the van either way.
 *
 * @param {object}   input
 * @param {object[]} input.stops  the route's stops, as `routeStops` gives them
 * @param {object}   [input.day]  `deliveryDays/{day}_{lineId}`, or null
 * @param {object[]} [input.farms]
 * @returns {{ stops: object[], counted: boolean, day: object|null }}
 */
export function dayView({ stops = [], day = null, farms = [] }) {
  const load = day?.load && typeof day.load === 'object' ? day.load : null;
  const done = day?.done && typeof day.done === 'object' ? day.done : {};
  const out = stops.map((stop) => ({
    ...stop,
    load: load ? (load[stop.key] || null) : undefined,
    done: done[stop.key] || null,
  }));
  if (load) {
    const known = new Set(out.map((stop) => stop.key));
    for (const key of Object.keys(load)) {
      if (known.has(key)) continue;
      const cut = key.indexOf(':');
      const farm = farms.find((one) => one.id === (cut === -1 ? key : key.slice(0, cut)));
      if (!farm) continue;
      const placeId = cut === -1 ? '' : key.slice(cut + 1);
      const place = (farm.locations || []).find((one) => one.id === placeId) || { id: placeId, name: '' };
      out.push({
        key, farm, place, point: pointOf(farm, placeId), extra: false, isNew: false,
        load: load[key], done: done[key] || null,
      });
    }
  }
  return { stops: out, counted: !!load, day };
}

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
 * @param {object[]} stops    as `routeStops` gives them, in today's order
 * @param {object}   [kitchen]
 * @param {object}   matrix   `{ dist, time, source }` over `routeProblem(...).points`
 * @param {object}   [how]    `{ roundTrip }`
 * @returns {object} `{ order, keys, now, best, saved, changed, blind, source }`
 *   order  the stops with a point, in the suggested order, then the ones without
 *   now / best  `{ m, s }` for today's order and for the suggested one
 */
export function suggestRoute(stops, kitchen, matrix, { roundTrip = true } = {}) {
  const problem = routeProblem(stops, kitchen);
  const how = { start: problem.start, roundTrip: roundTrip && problem.start >= 0 };

  const picked = bestOrder(matrix.time, how);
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
    now,
    best,
    saved: { m: Math.max(0, now.m - best.m), s: Math.max(0, now.s - best.s) },
    changed: chosen.some((index, at) => index !== problem.current[at]),
    blind: problem.blind,
    source: matrix.source || 'line',
  };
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

/** Shows a point on the map, to check it is where it should be. */
export const pinUrl = (point) => (isPoint(point)
  ? `https://www.google.com/maps/search/?api=1&query=${coord(point)}`
  : '');
