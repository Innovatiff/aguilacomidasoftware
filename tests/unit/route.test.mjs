/**
 * The arithmetic of a delivery route (js/lib/route.js), checked on its own.
 *
 *   node --test tests/unit
 *
 * No dependencies and no database: the functions under test are pure.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

const {
  routeStops, pointCount, pointOf, pointFrom, isPoint, geoKey,
  straight, lineMatrix, tourCost, bestOrder, suggestRoute, routeProblem, project,
  directionsUrl, pinUrl, EXACT_MAX,
} = await import('../../js/lib/route.js');

/* --- Fixtures ---------------------------------------------------------------- */

const farm = (id, name, places, geo = {}) => ({
  id, name, locations: places.map(([pid, pname]) => ({ id: pid, name: pname })), geo,
});
const at = (lat, lng) => ({ lat, lng, acc: 5, at: 1, by: 'x' });

const FARMS = [
  farm('fa', 'Mucci', [['a1', 'Casa 1'], ['a2', 'Casa 2']], { a1: at(42.05, -82.60), a2: at(42.06, -82.61) }),
  farm('fb', 'Berry', [['b1', 'Campo']], { b1: at(42.10, -82.70) }),
  farm('fc', 'Nuevo', [['c1', 'Casa Azul']]),
];
const LINES = [
  { id: 'l1', name: 'Libreta 1', farmIds: [], placeIds: ['fa:a1', 'fa:a2', 'fb:b1'], order: ['fb:b1', 'fa:a1', 'fa:a2'] },
  { id: 'l2', name: 'Libreta 2', farmIds: [], placeIds: ['fc:c1'], order: [] },
];
const keys = (stops) => stops.map((stop) => stop.key);

/* --- Points -------------------------------------------------------------------- */

test('a point is only a point with a real latitude and longitude', () => {
  assert.equal(isPoint({ lat: 42.1, lng: -82.6 }), true);
  assert.equal(isPoint({ lat: 0, lng: 0 }), false, 'the middle of the Atlantic is "no idea"');
  assert.equal(isPoint({ lat: 91, lng: 0 }), false);
  assert.equal(isPoint({ lat: '42', lng: -82 }), false);
  assert.equal(isPoint(null), false);
});

test('a reading is stored rounded, with who and when', () => {
  const stored = pointFrom({ lat: 42.123456789, lng: -82.987654321, acc: 7.6, at: 99 }, 'Ana');
  assert.deepEqual(stored, { lat: 42.123457, lng: -82.987654, acc: 8, at: 99, by: 'Ana' });
  assert.equal(pointFrom({ lat: NaN, lng: 1 }), null);
});

test('the point of a location is read off its farm; the "no location" bucket has its own key', () => {
  assert.equal(pointOf(FARMS[0], 'a1').lat, 42.05);
  assert.equal(pointOf(FARMS[2], 'c1'), null);
  assert.equal(geoKey(''), '_');
  assert.equal(pointOf({ geo: { _: at(1, 2) } }, '').lng, 2);
});

/* --- Stops ----------------------------------------------------------------------- */

test('with no route yet, the stops are the libreta in its packing order', () => {
  assert.deepEqual(keys(routeStops({ lines: LINES, lineId: 'l1', farms: FARMS })), ['fb:b1', 'fa:a1', 'fa:a2']);
});

test('the route\'s own order wins over the packing order', () => {
  const route = { order: ['fa:a2', 'fb:b1', 'fa:a1'] };
  assert.deepEqual(keys(routeStops({ lines: LINES, lineId: 'l1', farms: FARMS, route })), ['fa:a2', 'fb:b1', 'fa:a1']);
});

test('a stop the order does not name goes after the last stop of its farm, marked as new', () => {
  const route = { order: ['fa:a1', 'fb:b1'] };
  const stops = routeStops({ lines: LINES, lineId: 'l1', farms: FARMS, route });
  assert.deepEqual(keys(stops), ['fa:a1', 'fa:a2', 'fb:b1']);
  assert.deepEqual(stops.map((stop) => stop.isNew), [false, true, false]);
});

test('a place added on the road rides this route even though the libreta does not pack it', () => {
  const route = { order: ['fb:b1', 'fc:c1', 'fa:a1', 'fa:a2'], extra: ['fc:c1'] };
  const stops = routeStops({ lines: LINES, lineId: 'l1', farms: FARMS, route });
  assert.deepEqual(keys(stops), ['fb:b1', 'fc:c1', 'fa:a1', 'fa:a2']);
  assert.equal(stops[1].extra, true);
  assert.equal(stops[1].point, null);
});

test('keys of places that no longer exist are skipped, not errors', () => {
  const route = { order: ['zz:gone', 'fa:a1', 'fb:b1', 'fa:a2'], extra: ['zz:gone'] };
  assert.deepEqual(keys(routeStops({ lines: LINES, lineId: 'l1', farms: FARMS, route })), ['fa:a1', 'fb:b1', 'fa:a2']);
});

test('counting which stops still need somebody to stand there', () => {
  const stops = routeStops({ lines: LINES, lineId: 'l1', farms: FARMS, route: { extra: ['fc:c1'] } });
  assert.deepEqual(pointCount(stops), { total: 4, withPoint: 3, missing: 1 });
});

/* --- Distances -------------------------------------------------------------------- */

test('straight-line distance is right to within a few metres', () => {
  // One degree of latitude is 111.2 km anywhere.
  assert.ok(Math.abs(straight({ lat: 42, lng: -82 }, { lat: 43, lng: -82 }) - 111195) < 150);
  // And one of longitude at 42° north is about 82.6 km.
  assert.ok(Math.abs(straight({ lat: 42, lng: -82 }, { lat: 42, lng: -83 }) - 82634) < 200);
  assert.equal(straight({ lat: 42, lng: -82 }, { lat: 42, lng: -82 }), 0);
});

test('the matrix is square, symmetric and zero on its diagonal', () => {
  const m = lineMatrix([{ lat: 42, lng: -82 }, { lat: 42.01, lng: -82 }, { lat: 42, lng: -82.02 }]);
  assert.equal(m.dist.length, 3);
  assert.equal(m.dist[1][1], 0);
  assert.equal(m.dist[0][2], m.dist[2][0]);
  assert.ok(m.time[0][1] > 0 && m.time[0][1] < m.dist[0][1]);
  assert.equal(m.source, 'line');
});

test('what an order costs, with and without the drive back', () => {
  const cost = [[0, 10, 20], [10, 0, 5], [20, 5, 0]];
  assert.equal(tourCost(cost, [1, 2], { start: 0, roundTrip: true }), 35);
  assert.equal(tourCost(cost, [1, 2], { start: 0, roundTrip: false }), 15);
  assert.equal(tourCost(cost, [1, 2], { start: -1 }), 5);
  assert.equal(tourCost(cost, [], { start: 0, roundTrip: true }), 0);
});

/* --- The best order ------------------------------------------------------------------ */

/** A repeatable source of numbers, so a failure can be run again. */
function seeded(seed) {
  let s = seed;
  return () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
}
const cloud = (n, rnd) => Array.from({ length: n }, () => ({ lat: 42 + rnd() * 0.2, lng: -82.8 + rnd() * 0.3 }));

/** Every order there is, weighed one by one: the truth, for small cases. */
function bruteForce(cost, how) {
  const stops = cost.map((unused, i) => i).filter((i) => i !== how.start);
  let least = Infinity;
  const walk = (left, order) => {
    if (!left.length) { least = Math.min(least, tourCost(cost, order, how)); return; }
    left.forEach((next, i) => walk([...left.slice(0, i), ...left.slice(i + 1)], [...order, next]));
  };
  walk(stops, []);
  return least;
}

test('up to thirteen stops the answer is the true best, in all three shapes of route', () => {
  for (let seed = 1; seed <= 25; seed += 1) {
    const rnd = seeded(seed);
    const n = 3 + Math.floor(rnd() * 5);          // 3 to 7 points
    const { time } = lineMatrix(cloud(n, rnd));
    for (const how of [{ start: 0, roundTrip: true }, { start: 0, roundTrip: false }, { start: -1, roundTrip: false }]) {
      const order = bestOrder(time, how);
      assert.equal(new Set(order).size, order.length, 'each stop once');
      assert.equal(order.length, n - (how.start >= 0 ? 1 : 0));
      const got = tourCost(time, order, how);
      assert.ok(Math.abs(got - bruteForce(time, how)) < 1e-6, `seed ${seed} ${JSON.stringify(how)}`);
    }
  }
});

test('asymmetric costs (a one-way street) are respected', () => {
  // 0 → 1 → 2 → 0 is cheap; the other way round is dear.
  const cost = [[0, 1, 50], [50, 0, 1], [1, 50, 0]];
  assert.deepEqual(bestOrder(cost, { start: 0, roundTrip: true }), [1, 2]);
});

test('past thirteen stops it still visits everything once and beats driving them as listed', () => {
  for (let seed = 1; seed <= 6; seed += 1) {
    const rnd = seeded(seed * 7);
    const n = EXACT_MAX + 4 + Math.floor(rnd() * 20);
    const { time } = lineMatrix(cloud(n, rnd));
    const how = { start: 0, roundTrip: true };
    const order = bestOrder(time, how);
    assert.equal(order.length, n - 1);
    assert.equal(new Set(order).size, n - 1);
    assert.ok(!order.includes(0));
    const listed = Array.from({ length: n - 1 }, (unused, i) => i + 1);
    assert.ok(tourCost(time, order, how) < tourCost(time, listed, how) * 0.75, `seed ${seed}`);
  }
});

test('the quick method lands within a few percent of the true best', () => {
  // Thirteen stops can be solved both ways: exact, and with the method used
  // for long routes (forced by asking about a matrix padded past the limit).
  let worst = 0;
  for (let seed = 1; seed <= 8; seed += 1) {
    const rnd = seeded(seed * 13);
    const pts = cloud(12, rnd);
    const { time } = lineMatrix(pts);
    const how = { start: 0, roundTrip: true };
    const exact = tourCost(time, bestOrder(time, how), how);
    // The same points, each twice: 23 stops, where the best route is the same
    // loop (the twins cost nothing to visit).
    const twice = lineMatrix([...pts, ...pts.slice(1)]);
    const quick = tourCost(twice.time, bestOrder(twice.time, how), how);
    worst = Math.max(worst, quick / exact - 1);
  }
  assert.ok(worst < 0.06, `worst gap ${(worst * 100).toFixed(1)}%`);
});

test('one stop, or none, needs no thinking', () => {
  assert.deepEqual(bestOrder([[0]], { start: 0 }), []);
  assert.deepEqual(bestOrder([[0, 3], [3, 0]], { start: 0, roundTrip: true }), [1]);
  // Two stops and nowhere to start from: either way round is the same road.
  assert.deepEqual([...bestOrder([[0, 3], [3, 0]], { start: -1 })].sort(), [0, 1]);
});

/* --- The suggestion -------------------------------------------------------------------- */

const KITCHEN = { lat: 42.0, lng: -82.6 };
/** Stops laid out on a line going north, visited in a zig-zag. */
function zigzag() {
  const lats = [42.01, 42.05, 42.02, 42.06, 42.03, 42.07];
  return lats.map((lat, i) => ({
    key: `f:${i}`, farm: { id: 'f', name: 'F' }, place: { id: String(i), name: `Casa ${i}` },
    point: { lat, lng: -82.6 },
  }));
}

test('a zig-zag route is straightened, and the saving is said', () => {
  const stops = zigzag();
  const problem = routeProblem(stops, KITCHEN);
  const found = suggestRoute(stops, KITCHEN, lineMatrix(problem.points), { roundTrip: true });
  assert.equal(found.changed, true);
  assert.ok(found.best.m < found.now.m);
  assert.equal(found.saved.m, found.now.m - found.best.m);
  // Out and back along one road: about twice the distance to the far end.
  const far = straight(KITCHEN, { lat: 42.07, lng: -82.6 }) * 1.3;
  assert.ok(Math.abs(found.best.m - 2 * far) < 5);
  assert.equal(found.keys.length, stops.length);
  assert.equal(new Set(found.keys).size, stops.length);
});

test('a route already in its best order is left exactly as it is', () => {
  const stops = zigzag().sort((a, b) => a.point.lat - b.point.lat);
  const problem = routeProblem(stops, KITCHEN);
  const found = suggestRoute(stops, KITCHEN, lineMatrix(problem.points), { roundTrip: true });
  assert.equal(found.changed, false);
  assert.deepEqual(found.keys, stops.map((stop) => stop.key));
  assert.deepEqual(found.saved, { m: 0, s: 0 });
});

test('stops with no point keep out of the arithmetic and go last, named', () => {
  const stops = [...zigzag(), { key: 'g:x', farm: { id: 'g', name: 'G' }, place: { id: 'x', name: 'Sin punto' }, point: null }];
  const problem = routeProblem(stops, KITCHEN);
  assert.equal(problem.points.length, 7);
  const found = suggestRoute(stops, KITCHEN, lineMatrix(problem.points));
  assert.equal(found.keys[found.keys.length - 1], 'g:x');
  assert.deepEqual(found.blind.map((stop) => stop.key), ['g:x']);
});

test('without the kitchen\'s point the route simply starts at its best first stop', () => {
  const stops = zigzag();
  const problem = routeProblem(stops, null);
  assert.equal(problem.start, -1);
  const found = suggestRoute(stops, null, lineMatrix(problem.points), { roundTrip: true });
  const lats = found.order.map((stop) => stop.point.lat);
  const sorted = [...lats].sort((a, b) => a - b);
  // One end of the road to the other, in either direction.
  assert.ok(JSON.stringify(lats) === JSON.stringify(sorted) || JSON.stringify(lats) === JSON.stringify(sorted.reverse()));
});

/* --- The picture and the links ------------------------------------------------------------ */

test('points are drawn north up, inside the box, keeping their shape', () => {
  const pts = [{ lat: 42.0, lng: -82.6 }, { lat: 42.1, lng: -82.6 }, { lat: 42.0, lng: -82.5 }];
  const xy = project(pts, { width: 300, height: 200, pad: 10 });
  assert.equal(xy.length, 3);
  for (const p of xy) assert.ok(p.x >= 10 - 1e-6 && p.x <= 290 + 1e-6 && p.y >= 10 - 1e-6 && p.y <= 190 + 1e-6);
  assert.ok(xy[1].y < xy[0].y, 'north is up');
  assert.ok(xy[2].x > xy[0].x, 'east is right');
  // 0.1° north is 11.1 km; 0.1° east is 8.3 km here: the drawing keeps that ratio.
  const up = xy[0].y - xy[1].y; const right = xy[2].x - xy[0].x;
  assert.ok(Math.abs(up / right - 11.12 / 8.26) < 0.02);
  assert.deepEqual(project([], { width: 10, height: 10 }), []);
  assert.equal(project([pts[0], null], { width: 100, height: 100 })[1], null);
});

test('the links open the phone\'s map on the coordinates', () => {
  assert.equal(directionsUrl({ lat: 42.05, lng: -82.6 }),
    'https://www.google.com/maps/dir/?api=1&destination=42.05,-82.6&travelmode=driving');
  assert.equal(pinUrl({ lat: 42.05, lng: -82.6 }), 'https://www.google.com/maps/search/?api=1&query=42.05,-82.6');
  assert.equal(directionsUrl(null), '');
});

/* --- What goes to each stop ----------------------------------------------------------------- */

const { stopLoads, sameLoad } = await import('../../js/lib/route.js');

test('each stop is told the people, plates and bags the packer was', () => {
  // A Wednesday. Monday-to-Saturday eaters, one with two plates, one who does not eat on Wednesdays.
  const person = (id, name, farmId, locationId, mealsPerDay = 1, deliveryDays = [1, 2, 3, 4, 5, 6]) => ({
    id, name, farmId, locationId, mealsPerDay, deliveryDays, status: 'active',
  });
  const clients = [
    person('c1', 'Ana', 'fa', 'a1', 2),
    person('c2', 'Beto', 'fa', 'a1'),
    person('c3', 'Carla', 'fa', 'a1'),
    person('c4', 'Dani', 'fa', 'a1'),
    person('c5', 'Eva', 'fa', 'a1'),                       // the fifth in the house: a second bag
    person('c6', 'Fito', 'fa', 'a2'),
    person('c7', 'Gil', 'fb', 'b1', 1, [1, 2, 4, 5]),      // not on Wednesdays
  ];
  const found = stopLoads({ line: LINES[0], lines: LINES, farms: FARMS, clients, day: '2026-12-09' });
  assert.deepEqual(found.load, {
    'fa:a1': { people: 5, plates: 6, bags: 2 },
    'fa:a2': { people: 1, plates: 1, bags: 1 },
  });
  assert.deepEqual(found.totals, { stops: 2, people: 6, plates: 7, bags: 3 });
  assert.equal(sameLoad(found.load, JSON.parse(JSON.stringify(found.load))), true);
  assert.equal(sameLoad(found.load, { 'fa:a1': { people: 5, plates: 6, bags: 2 } }), false);
  assert.equal(sameLoad(found.load, { ...found.load, 'fa:a2': { people: 1, plates: 2, bags: 1 } }), false);
  assert.equal(sameLoad({}, {}), true);
});

/* --- One day's delivery ---------------------------------------------------------------------- */

const { dayView, carrying, sumLoad } = await import('../../js/lib/route.js');

test('a day\'s stops: what to carry, what to skip, and what is not known yet', () => {
  const stops = routeStops({ lines: LINES, lineId: 'l1', farms: FARMS });

  // Before the kitchen has counted: every stop is "ask", none is "skip".
  const early = dayView({ stops, day: null, farms: FARMS });
  assert.equal(early.counted, false);
  assert.deepEqual(early.stops.map((stop) => stop.load), [undefined, undefined, undefined]);
  assert.equal(carrying(early.stops).length, 3, 'with no count the whole route is driven');

  // Counted: one house has nobody today, one was handed over.
  const day = {
    load: { 'fb:b1': { people: 2, plates: 3, bags: 1 }, 'fa:a1': { people: 5, plates: 6, bags: 2 } },
    done: { 'fb:b1': { at: 1000, by: 'Juan' } },
  };
  const view = dayView({ stops, day, farms: FARMS });
  assert.equal(view.counted, true);
  assert.deepEqual(view.stops.map((stop) => [stop.key, stop.load?.bags ?? stop.load, !!stop.done]),
    [['fb:b1', 1, true], ['fa:a1', 2, false], ['fa:a2', null, false]]);
  assert.deepEqual(keys(carrying(view.stops)), ['fb:b1', 'fa:a1'], 'a house with nobody today is not a stop today');
  assert.deepEqual(sumLoad(carrying(view.stops)), { bags: 3, people: 7, plates: 9 });
  assert.deepEqual(sumLoad(carrying(view.stops).filter((stop) => !stop.done)), { bags: 2, people: 5, plates: 6 });
});

test('a stop the kitchen packed for that the route does not know is added, not dropped', () => {
  const stops = routeStops({ lines: LINES, lineId: 'l1', farms: FARMS });
  const view = dayView({
    stops, farms: FARMS,
    // Casa Azul belongs to the other libreta's farm, and a house that was deleted.
    day: { load: { 'fc:c1': { people: 1, plates: 1, bags: 1 }, 'fa:gone': { people: 2, plates: 2, bags: 1 }, 'nofarm:x': { people: 1, plates: 1, bags: 1 } } },
  });
  assert.deepEqual(keys(view.stops), ['fb:b1', 'fa:a1', 'fa:a2', 'fc:c1', 'fa:gone']);
  assert.equal(view.stops[3].place.name, 'Casa Azul');
  assert.equal(view.stops[4].place.name, '', 'a house that no longer exists still has its bags in the van');
  assert.equal(view.stops[3].point, null);
});

/* --- Road distances -------------------------------------------------------------------------- */

const { roadMatrix, anyMatrix } = await import('../../js/data/roads.js');

test('road distances: the request carries coordinates only, and the answer is used as given', async () => {
  const pts = [{ lat: 42.0, lng: -82.6 }, { lat: 42.05, lng: -82.61 }, { lat: 42.1, lng: -82.7 }];
  let asked = null;
  const fetcher = async (url, options) => {
    asked = { url, options };
    return { ok: true, json: async () => ({
      code: 'Ok',
      durations: [[0, 600, 1500], [610, 0, 900], [1490, 905, null]],
      distances: [[0, 7000, 20000], [7100, 0, 12000], [19900, 12100, 0]],
    }) };
  };
  const m = await roadMatrix(pts, { fetcher });
  assert.equal(asked.url, 'https://router.project-osrm.org/table/v1/driving/-82.600000,42.000000;-82.610000,42.050000;-82.700000,42.100000?annotations=duration,distance');
  assert.equal(asked.options.credentials, 'omit');
  assert.equal(asked.options.referrerPolicy, 'no-referrer');
  assert.equal(m.source, 'road');
  assert.equal(m.time[0][1], 600);
  assert.equal(m.dist[2][1], 12100);
  assert.equal(m.time[2][2], 0, 'a hole in the answer is filled from the straight line');
});

test('road distances: anything wrong falls back to the straight line, quietly', async () => {
  const pts = [{ lat: 42.0, lng: -82.6 }, { lat: 42.05, lng: -82.61 }];
  const down = async () => { throw new Error('offline'); };
  const refused = async () => ({ ok: false, status: 429, json: async () => ({}) });
  const nonsense = async () => ({ ok: true, json: async () => ({ code: 'Ok', durations: [[0]], distances: [[0]] }) });
  for (const fetcher of [down, refused, nonsense]) {
    await assert.rejects(roadMatrix(pts, { fetcher }));
    const m = await anyMatrix(pts, { fetcher });
    assert.equal(m.source, 'line');
    assert.ok(m.dist[0][1] > 5000);
  }
  let called = false;
  const m = await anyMatrix(pts, { byRoad: false, fetcher: async () => { called = true; } });
  assert.equal(called, false, 'asked not to: nothing leaves the phone');
  assert.equal(m.source, 'line');
});
