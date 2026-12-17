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
  straight, bearing, lineMatrix, tourCost, bestOrder, suggestRoute, routeProblem, project,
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

test('the way from one point to another is said in degrees from north, clockwise', () => {
  const here = { lat: 42.053, lng: -82.599 };
  const near = (got, want) => assert.ok(Math.abs(got - want) < 0.5, `${got} is not ${want}`);
  near(bearing(here, { lat: 42.063, lng: -82.599 }), 0);
  near(bearing(here, { lat: 42.053, lng: -82.589 }), 90);
  near(bearing(here, { lat: 42.043, lng: -82.599 }), 180);
  near(bearing(here, { lat: 42.053, lng: -82.609 }), 270);
  // North-east out here is not 45 on the nose: a degree of longitude is shorter than one of latitude.
  const diagonal = bearing(here, { lat: 42.063, lng: -82.589 });
  assert.ok(diagonal > 30 && diagonal < 45, String(diagonal));
  assert.equal(bearing(here, here), null);
  assert.equal(bearing(here, null), null);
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

const {
  dayView, carrying, sumLoad, unplacedOf, sameUnplaced,
} = await import('../../js/lib/route.js');

test('who no van carries is read off the day\'s count carefully: it is shown as it comes', () => {
  assert.deepEqual(unplacedOf(null), []);
  assert.deepEqual(unplacedOf({ load: {} }), [], 'a count from before this was published says nothing');
  assert.deepEqual(unplacedOf({ unplaced: 'x' }), []);
  assert.deepEqual(unplacedOf({ unplaced: [{ farm: 'Los Pinos', place: 'Casa 1', people: 2 }, null, { farm: 'x', people: 0 }, { people: '3' }] }),
    [{ farm: 'Los Pinos', place: 'Casa 1', people: 2 }, { farm: '', place: '', people: 3 }]);
  const one = [{ farm: 'Los Pinos', place: 'Casa 1', people: 2 }, { farm: 'Solo', place: '', people: 1 }];
  assert.equal(sameUnplaced(one, [...one].reverse()), true, 'in whatever order it was counted');
  assert.equal(sameUnplaced(one, [{ ...one[0], people: 3 }, one[1]]), false);
  assert.equal(sameUnplaced([], undefined), true, 'nobody, and a count that never said: nothing to write');
  assert.equal(sameUnplaced(one, undefined), false);
});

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
  // The house that was deleted goes with the rest of its farm; the other libreta's, with nothing of its farm here, last.
  assert.deepEqual(keys(view.stops), ['fb:b1', 'fa:a1', 'fa:a2', 'fa:gone', 'fc:c1']);
  assert.equal(view.stops[4].place.name, 'Casa Azul');
  assert.equal(view.stops[3].place.name, '', 'a house that no longer exists still has its bags in the van');
  assert.equal(view.stops[4].point, null);
});

test('people of a farm who are in none of its houses are a stop of the day — driven with their farm, not forty stops later', () => {
  // What a phone has: the farms and the libretas, and nobody's name. It cannot know that two people of
  // Mucci are in no house of it — «Sin ubicación» — until the kitchen's count says so.
  const stops = routeStops({ lines: LINES, lineId: 'l1', farms: FARMS });
  assert.deepEqual(keys(stops), ['fb:b1', 'fa:a1', 'fa:a2']);
  const day = { load: { 'fb:b1': { people: 1, plates: 1, bags: 1 }, 'fb:': { people: 2, plates: 2, bags: 1 }, 'fa:a2': { people: 1, plates: 1, bags: 1 } } };
  const view = dayView({ stops, day, farms: FARMS });
  assert.deepEqual(keys(view.stops), ['fb:b1', 'fb:', 'fa:a1', 'fa:a2'], 'right after the last house of its own farm');
  const adrift = view.stops[1];
  assert.deepEqual([adrift.farm.id, adrift.place.id, adrift.place.name, adrift.load.bags], ['fb', '', '', 1]);
  assert.equal(adrift.point, null, 'with no point until somebody stands there and saves it');
  assert.deepEqual(keys(carrying(view.stops)), ['fb:b1', 'fb:', 'fa:a2'], 'and it is one of the stops that carry something');
  assert.deepEqual(sumLoad(carrying(view.stops)), { bags: 3, people: 4, plates: 4 });

  // Its point, once saved, is the farm's own "no house" point.
  const saved = FARMS.map((farm) => (farm.id === 'fb' ? { ...farm, geo: { ...(farm.geo || {}), _: { lat: 42.07, lng: -82.63 } } } : farm));
  assert.deepEqual(dayView({ stops, day, farms: saved }).stops[1].point, { lat: 42.07, lng: -82.63 });

  // A farm with no houses at all is only ever that: every one of its people, one stop.
  const bare = [...FARMS, { id: 'fz', name: 'Rancho Solo', locations: [] }];
  const withBare = dayView({ stops, farms: bare, day: { load: { ...day.load, 'fz:': { people: 3, plates: 3, bags: 1 } } } });
  assert.deepEqual(keys(withBare.stops), ['fb:b1', 'fb:', 'fa:a1', 'fa:a2', 'fz:'], 'nothing of its farm is on the route: last');
  assert.equal(carrying(withBare.stops).length, 4);

  // Where somebody gave it a turn in the route's order, that is its turn.
  const ordered = dayView({ stops, farms: bare, day: { load: { ...day.load, 'fz:': { people: 3, plates: 3, bags: 1 } } }, order: ['fz:', 'fb:b1', 'fa:a1', 'fb:', 'fa:a2'] });
  assert.deepEqual(keys(ordered.stops), ['fz:', 'fb:b1', 'fa:a1', 'fb:', 'fa:a2']);
  const between = dayView({ stops, farms: bare, day: { load: { 'fz:': { people: 3, plates: 3, bags: 1 } } }, order: ['fb:b1', 'fz:', 'fa:a1', 'fa:a2'] });
  assert.deepEqual(keys(between.stops), ['fb:b1', 'fz:', 'fa:a1', 'fa:a2']);

  // Before the kitchen has counted, a phone cannot know of it: the route as it is, and "ask".
  assert.deepEqual(keys(dayView({ stops, day: null, farms: bare }).stops), ['fb:b1', 'fa:a1', 'fa:a2']);
});

/* --- Distances for an order ------------------------------------------------------------------- */

const { anyMatrix } = await import('../../js/data/roads.js');

test('the distances an order is worked out from are the straight-line estimate, and nothing is asked of anybody', async () => {
  const pts = [{ lat: 42.0, lng: -82.6 }, { lat: 42.05, lng: -82.61 }];
  const was = globalThis.fetch;
  let called = 0;
  globalThis.fetch = async () => { called += 1; throw new Error('no network here'); };
  try {
    const m = await anyMatrix(pts);
    assert.equal(m.source, 'line');
    assert.ok(m.dist[0][1] > 5000 && m.dist[0][1] === m.dist[1][0]);
    assert.equal(called, 0, 'no routing server is asked: no coordinates leave the phone');
  } finally { globalThis.fetch = was; }
});

/* --- What the office wrote for a stop -------------------------------------------------------- */

const { officeNote, sameNotes, NOTE_MAX } = await import('../../js/lib/route.js');

test('the office\'s notes travel with the count: by stop, only for who eats there today, never what they cannot eat', () => {
  const person = (id, name, locationId, extra = {}) => ({
    id, name, farmId: 'fa', locationId, mealsPerDay: 1, deliveryDays: [1, 2, 3, 4, 5, 6], status: 'active', ...extra,
  });
  const clients = [
    person('c1', 'Ana', 'a1', { notes: '  Dejar con\nel encargado ', tags: ['sin pollo'] }),
    person('c2', 'Beto', 'a1', { notaDelDia: 'Recoge su hermano', notaDelDiaOn: '2026-12-09' }),
    person('c3', 'Carla', 'a1', { notaDelDia: 'De ayer', notaDelDiaOn: '2026-12-08' }),
    person('c4', 'Dani', 'a2', { notes: 'x'.repeat(900) }),
    person('c5', 'Eva', 'a2', { notes: 'No come los miércoles', deliveryDays: [1, 2, 4, 5] }),
  ];
  const found = stopLoads({ line: LINES[0], lines: LINES, farms: FARMS, clients, day: '2026-12-09' });
  assert.deepEqual(found.notes['fa:a1'], [
    { name: 'Ana', text: 'Dejar con el encargado' },
    { name: 'Beto', today: 'Recoge su hermano' },
  ], 'a note for another day is not today\'s, and somebody with no note is not listed');
  assert.equal(found.notes['fa:a2'].length, 1, 'somebody who does not eat today brings no note');
  assert.equal(found.notes['fa:a2'][0].text.length, NOTE_MAX, 'a note is a line or two');
  assert.equal(JSON.stringify(found.notes).includes('pollo'), false, 'what somebody cannot eat stays in the kitchen');
  assert.deepEqual(Object.keys(found.notes).sort(), ['fa:a1', 'fa:a2']);

  assert.equal(officeNote({ name: 'X' }, '2026-12-09'), null);
  assert.equal(sameNotes(found.notes, JSON.parse(JSON.stringify(found.notes))), true);
  assert.equal(sameNotes(found.notes, { ...found.notes, 'fa:a1': [{ name: 'Ana', text: 'Otra cosa' }] }), false);
  assert.equal(sameNotes({}, undefined), true, 'a day published before notes existed has none');
  assert.equal(sameNotes({ 'fa:a1': [] }, {}), true);
});

test('a day\'s view hands each stop what the office wrote for it', () => {
  const stops = routeStops({ lines: LINES, lineId: 'l1', farms: FARMS });
  const view = dayView({
    stops, farms: FARMS,
    day: { load: { 'fa:a1': { people: 1, plates: 1, bags: 1 } }, notes: { 'fa:a1': [{ name: 'Ana', text: 'Portón' }], 'fb:b1': 'not a list' } },
  });
  assert.deepEqual(view.stops.find((stop) => stop.key === 'fa:a1').office, [{ name: 'Ana', text: 'Portón' }]);
  assert.deepEqual(view.stops.find((stop) => stop.key === 'fb:b1').office, [], 'anything that is not a list of notes is no notes');
  assert.deepEqual(dayView({ stops, day: null }).stops[0].office, []);
});

/* --- The line of a road ------------------------------------------------------------------------- */

const {
  decodePolyline, encodePolyline, pathLength, alongPath, simplifyPath, trailLeg, checkedLeg, knownLegs,
  legId, driveChain, distanceWords,
} = await import('../../js/lib/route.js');

test('a line survives being packed into text and back', () => {
  // The example from the format's own documentation.
  assert.deepEqual(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@', 5), [[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]]);
  assert.equal(encodePolyline([[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]], 5), '_p~iF~ps|U_ulLnnqC_mqNvxq`@');
  const path = [[42.053, -82.599], [42.07123, -82.62041], [41.9, -83.1], [42, -82], [-33.86, 151.21]];
  assert.deepEqual(decodePolyline(encodePolyline(path, 5), 5), path);
  assert.deepEqual(decodePolyline(encodePolyline(path, 6), 6), path);
  assert.deepEqual(decodePolyline('', 5), []);
  assert.deepEqual(decodePolyline(encodePolyline(path, 5).slice(0, -3), 5).length, 4, 'a line cut short keeps what was whole');
});

test('where the van is along a road: how far off it, how much is left', () => {
  // One kilometre east, then one north.
  const path = [[42.0, -82.6], [42.0, -82.587905], [42.009046, -82.587905]];
  assert.ok(Math.abs(pathLength(path) - 2000) < 12);
  const start = alongPath(path, { lat: 42.0, lng: -82.6 });
  assert.ok(start.off < 1 && start.done < 1 && Math.abs(start.left - start.total) < 1);
  const corner = alongPath(path, { lat: 42.0, lng: -82.587905 });
  assert.ok(Math.abs(corner.done - 1000) < 8 && Math.abs(corner.left - 1000) < 8);
  const beside = alongPath(path, { lat: 42.0005, lng: -82.594 });      // ~55 m north of the first stretch, half-way
  assert.ok(Math.abs(beside.off - 55) < 3 && Math.abs(beside.done - 496) < 12, JSON.stringify(beside));
  const end = alongPath(path, { lat: 42.009046, lng: -82.587905 });
  assert.ok(end.left < 1);
  assert.equal(alongPath([[42, -82]], { lat: 42, lng: -82 }), null);
  assert.equal(alongPath(path, null), null);
});

test('a trail is thinned to the points that say something', () => {
  const straightRun = Array.from({ length: 50 }, (unused, i) => [42.0, -82.6 + i * 0.0002]);
  assert.deepEqual(simplifyPath(straightRun, 5), [straightRun[0], straightRun[49]]);
  const bend = [...straightRun, ...Array.from({ length: 50 }, (unused, i) => [42.0 + (i + 1) * 0.0002, -82.5902])];
  const thin = simplifyPath(bend, 5);
  assert.equal(thin.length, 3, 'the corner stays');
  assert.deepEqual(thin[1], [42.0, -82.5902]);
  // A wobble of two metres is noise; one of thirty is a road going round something.
  const wobble = [[42.0, -82.6], [42.00002, -82.599], [42.0, -82.598]];
  assert.equal(simplifyPath(wobble, 5).length, 2);
  const detour = [[42.0, -82.6], [42.0003, -82.599], [42.0, -82.598]];
  assert.equal(simplifyPath(detour, 5).length, 3);
  assert.deepEqual(simplifyPath([[1, 2]], 5), [[1, 2]]);
});

/** Readings every `step` degrees of the way from a to b, five seconds apart, starting at `t0`. */
const walk = (a, b, n, t0 = 0) => Array.from({ length: n + 1 }, (unused, i) => ({
  lat: a.lat + (b.lat - a.lat) * (i / n), lng: a.lng + (b.lng - a.lng) * (i / n), at: t0 + i * 5000,
}));

test('the way a van came is kept as the road only when it can be trusted', () => {
  const from = { lat: 42.05, lng: -82.6 };
  const corner = { lat: 42.05, lng: -82.588 };
  const to = { lat: 42.059, lng: -82.588 };
  const trail = [...walk(from, corner, 20), ...walk(corner, to, 20, 105000).slice(1)];

  const leg = trailLeg(trail, from, to);
  assert.deepEqual(leg.path, [[42.05, -82.6], [42.05, -82.588], [42.059, -82.588]]);
  assert.ok(Math.abs(leg.m - 1990) < 15, String(leg.m));
  assert.equal(leg.s, 205);

  // Readings that begin a few metres after pulling out and end a few before the door still join the two pins.
  const inner = trailLeg(trail.slice(1, -1), from, to);
  assert.deepEqual([inner.path[0], inner.path[inner.path.length - 1]], [[from.lat, from.lng], [to.lat, to.lng]]);
  assert.ok(Math.abs(inner.m - leg.m) < 3);

  // Ten minutes at the door before confirming — carrying bags in, walking about — are not road.
  const lingering = [...trail, ...Array.from({ length: 40 }, (unused, i) => ({
    lat: to.lat + (i % 2 ? 0.00015 : -0.0001), lng: to.lng + (i % 3 ? 0.0002 : -0.0001), at: 205000 + (i + 1) * 15000,
  }))];
  const arrived = trailLeg(lingering, from, to);
  assert.deepEqual(arrived.path, leg.path);
  assert.equal(arrived.s, 205, 'the minutes are the drive, not the visit');

  assert.equal(trailLeg(trail.slice(0, 25), from, to), null, 'it stops short of the door');
  assert.equal(trailLeg(trail.slice(8), from, to), null, 'it starts somewhere else');
  assert.equal(trailLeg([trail[0], trail[trail.length - 1]], from, to), null, 'a hole: the phone was in a pocket half the way');
  assert.equal(trailLeg([...walk(from, { lat: 42.2, lng: -82.6 }, 160), ...walk({ lat: 42.2, lng: -82.6 }, to, 160)], from, to), null,
    'by way of the next town is not the way');
  assert.equal(trailLeg(walk(from, { lat: 42.0502, lng: -82.6 }, 3), from, { lat: 42.0502, lng: -82.6 }), null, 'two doors a few steps apart need no road');
  assert.equal(trailLeg([], from, to), null);
  assert.equal(trailLeg(trail, null, to), null);
});

test('a learned road is used both ways, and dropped when a door has moved', () => {
  const kitchen = { key: 'kitchen', point: { lat: 42.05, lng: -82.6 } };
  const door = { key: 'fa:a1', point: { lat: 42.059, lng: -82.588 } };
  const line = encodePolyline([[42.05, -82.6], [42.05, -82.588], [42.059, -82.588]], 5);
  const learned = { [legId('kitchen', 'fa:a1')]: { line, m: 1990, s: 200 } };

  const out = knownLegs([kitchen, door, kitchen], learned);
  assert.equal(out.complete, true);
  assert.deepEqual(out.legs.map((leg) => [leg.from, leg.to, leg.m]), [['kitchen', 'fa:a1', 1990], ['fa:a1', 'kitchen', 1990]]);
  assert.deepEqual(out.legs[1].path[0], [42.059, -82.588], 'the way back is the same road, the other way round');

  const moved = { key: 'fa:a1', point: { lat: 42.07, lng: -82.588 } };       // the pin was corrected, a kilometre north
  assert.equal(knownLegs([kitchen, moved], learned).legs[0], null);
  assert.equal(knownLegs([kitchen, door], {}).complete, false);
  assert.equal(knownLegs([], learned).complete, false);
  assert.equal(checkedLeg({ line: '' }, kitchen.point, door.point), null);
  assert.equal(checkedLeg({ line, m: 0 }, kitchen.point, door.point).m > 1900, true, 'with no length written down, it is measured');
});

test('today\'s drive is a chain: the kitchen, the stops that have a point, and home again', () => {
  const stops = [
    { key: 'a', point: { lat: 42.01, lng: -82.6 } },
    { key: 'b', point: null },
    { key: 'c', point: { lat: 42.02, lng: -82.6 } },
  ];
  const kitchen = { lat: 42, lng: -82.6 };
  assert.deepEqual(driveChain(stops, kitchen, true).map((place) => place.key), ['kitchen', 'a', 'c', 'kitchen']);
  assert.deepEqual(driveChain(stops, kitchen, false).map((place) => place.key), ['kitchen', 'a', 'c']);
  assert.deepEqual(driveChain(stops, null, true).map((place) => place.key), ['a', 'c']);
  assert.deepEqual(driveChain([{ key: 'b', point: null }], kitchen, true), []);
});

test('distances are said the way a driver reads them', () => {
  assert.deepEqual([3, 44, 849, 951, 1234, 9960, 12345].map(distanceWords), ['10 m', '40 m', '850 m', '1 km', '1.2 km', '10 km', '12 km']);
});
