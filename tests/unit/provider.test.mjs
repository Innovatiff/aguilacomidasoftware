/**
 * Asking the map provider (js/data/map-provider.js, js/data/roads.js): what
 * goes out, how often, what is kept on the device, and what «Buscar el mejor
 * orden» is told — against a pretend provider (tests/esri-fake.mjs), with a
 * pretend `fetch` and a pretend `localStorage`. No network.
 *
 *   node --test tests/unit/*.test.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fakeSolve, fakeAbout, fakeTileRefusal, GOOD_KEY, BAD_KEY, MAPS_ONLY_KEY, CREDIT,
} from '../esri-fake.mjs';

/* --- A phone's storage, and a network that is the pretend provider -------------------- */

const store = new Map();
globalThis.localStorage = {
  getItem: (key) => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => { store.set(key, String(value)); },
  removeItem: (key) => { store.delete(key); },
};

const sent = [];          // every question: { url, form }
let net = { down: false, lost: [] };
globalThis.fetch = async (url, how = {}) => {
  const form = new URLSearchParams(how.body || '');
  sent.push({ url: String(url), form });
  if (net.down) throw new TypeError('Failed to fetch');
  const token = new URL(url).searchParams.get('token') || '';
  if (/\/tile\/\d+\/\d+\/\d+/.test(String(url))) {
    // A square of the picture: a picture — or, for a key they refuse, "200 OK" with the reason as text.
    const no = fakeTileRefusal(token);
    return {
      ok: true, status: 200, headers: { get: () => (no ? 'text/plain' : 'image/jpeg') }, json: async () => no,
    };
  }
  const body = String(url).includes('/Route_World/solve') ? fakeSolve(form, { lost: net.lost }) : fakeAbout(token);
  return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => body };
};

const provider = await import('../../js/data/map-provider.js');
const {
  useMapSetup, mapKey, askRoute, roadBetween, roadTried, roadCosts, forgetRoads, asksLeft, checkMapKey, daysLeft, PER_DAY,
} = provider;
const { anyMatrix, knownMatrix, measureDrives, canAskRoads } = await import('../../js/data/roads.js');
const {
  suggestRoute, routeProblem, driveOf, straight, knownLegs, lineMatrix,
} = await import('../../js/lib/route.js');

const KITCHEN = { lat: 42.0530, lng: -82.5990 };
const A = { lat: 42.0712, lng: -82.6204 };
const B = { lat: 42.0719, lng: -82.6217 };
const C = { lat: 42.0884, lng: -82.6031 };
const D = { lat: 42.1105, lng: -82.6542 };

function fresh({ key = GOOD_KEY } = {}) {
  forgetRoads();
  store.clear();
  sent.length = 0;
  net = { down: false, lost: [] };
  useMapSetup(key ? { esriKey: key, expires: '2027-12-01', credit: CREDIT } : null);
}

/* --- The key -------------------------------------------------------------------------- */

test('with no key nothing is asked of anybody: the map and the arithmetic are what they were', async () => {
  fresh({ key: '' });
  assert.equal(mapKey(), '');
  assert.equal(canAskRoads(), false);
  await assert.rejects(askRoute([KITCHEN, A]), (error) => error.kind === 'nokey');
  const matrix = await anyMatrix([KITCHEN, A, B]);
  assert.equal(matrix.source, 'line');
  assert.equal(matrix.measured, undefined);
  assert.equal(sent.length, 0);
});

test('the day a key runs out is counted in days, whatever the hour', () => {
  assert.equal(daysLeft('2026-12-31', '2026-12-09'), 22);
  assert.equal(daysLeft('2026-12-09', '2026-12-09'), 0);
  assert.equal(daysLeft('2026-12-01', '2026-12-09'), -8);
  assert.equal(daysLeft('', '2026-12-09'), null);
  assert.equal(daysLeft('pronto', '2026-12-09'), null);
});

/* --- Asking for a road ------------------------------------------------------------------ */

test('a day\'s drive is one question, and every stretch of the answer is kept on the device', async () => {
  fresh();
  const drive = [KITCHEN, A, B, C, KITCHEN];
  const answer = await askRoute(drive);
  assert.equal(sent.length, 1, 'one question for the whole drive');
  assert.equal(sent[0].url, 'https://route-api.arcgis.com/arcgis/rest/services/World/Route/NAServer/Route_World/solve');
  assert.equal(sent[0].form.get('token'), GOOD_KEY);
  assert.equal(sent[0].form.get('findBestSequence'), 'false');
  assert.equal(JSON.parse(sent[0].form.get('stops')).features.length, 5);
  assert.equal(answer.legs.length, 4);
  assert.ok(answer.legs.every((leg) => leg && leg.asked && leg.m > 0 && leg.s > 0));

  // Kept: asked for again from the device, not from the provider — in both directions.
  const there = roadBetween(KITCHEN, A);
  const back = roadBetween(A, KITCHEN);
  assert.ok(there && back);
  assert.equal(there.m, back.m);
  assert.deepEqual(there.path[0], [KITCHEN.lat, KITCHEN.lng], 'it reaches the pin it leaves from');
  assert.deepEqual(back.path[0], [A.lat, A.lng], 'the same road, driven the other way');
  assert.equal(roadBetween(KITCHEN, C) && true, true, 'C → kitchen was a stretch of the drive');
  assert.equal(roadBetween(A, C), null, 'A → C was not');
  assert.equal(sent.length, 1);

  // And written down for the next time the app is opened — at once, not a moment later.
  const kept = JSON.parse(store.get('aguila.roads.v1'));
  assert.equal(Object.keys(kept.legs).length, 4);
  assert.ok(Object.values(kept.legs).every((leg) => typeof leg.l === 'string' && leg.m > 0 && leg.at > 0));
  assert.equal(JSON.parse(store.get('aguila.roads.asked')).n, 1);
});

test('the lines stay packed until they are drawn: a table of costs reads only the numbers', async () => {
  fresh();
  await askRoute([KITCHEN, A, B]);
  const cost = roadCosts([KITCHEN, A, B, C]);
  assert.ok(cost(0, 1).m > 0 && cost(1, 0).m === cost(0, 1).m);
  assert.ok(cost(1, 2).m > 0);
  assert.equal(cost(0, 2), null);
  assert.equal(cost(2, 3), null);
});

test('there is a ceiling on questions a day, so a mistake could not use up the month', async () => {
  fresh();
  for (let i = 0; i < PER_DAY; i += 1) await askRoute([KITCHEN, { lat: A.lat + i * 0.001, lng: A.lng }]);
  assert.equal(sent.length, PER_DAY);
  assert.equal(asksLeft(), 0);
  await assert.rejects(askRoute([KITCHEN, D]), (error) => error.kind === 'cap');
  assert.equal(sent.length, PER_DAY, 'the question past the ceiling never left the device');
  // The office trying a key is not held back by it.
  const tried = await checkMapKey(GOOD_KEY, { near: KITCHEN });
  assert.equal(tried.roads, 'ok');
});

test('a drive longer than they take in one question goes out in as few as it can, joined end to end', async () => {
  fresh();
  const long = Array.from({ length: 200 }, (unused, i) => ({ lat: 42 + i * 0.002, lng: -82.6 + (i % 2) * 0.002 }));
  const answer = await askRoute(long);
  assert.equal(sent.length, 2);
  const sizes = sent.map((one) => JSON.parse(one.form.get('stops')).features.length);
  assert.deepEqual(sizes, [140, 61], 'the second starts where the first ended');
  assert.equal(answer.legs.length, 199);
  assert.ok(answer.legs.every(Boolean));
});

test('two doors a few steps apart go out as one place, and have no road between them', async () => {
  fresh();
  const next = { lat: A.lat + 0.00003, lng: A.lng };
  const answer = await askRoute([KITCHEN, A, next, C]);
  assert.equal(JSON.parse(sent[0].form.get('stops')).features.length, 3);
  assert.ok(answer.legs[0]);
  assert.equal(answer.legs[1], null);
  assert.ok(answer.legs[2]);
});

test('no road to a place is remembered for the day, so it is not asked about again and again', async () => {
  fresh();
  const lost = { lat: 42.2, lng: -82.9 };
  net.lost = [[lost.lat, lost.lng]];
  const answer = await askRoute([KITCHEN, A, lost]);
  assert.ok(answer.legs[0]);
  assert.equal(answer.legs[1], null);
  assert.ok(roadTried(A, lost));
  assert.ok(!roadTried(KITCHEN, A));
  // A drive made only of what is known or was tried asks nothing.
  assert.equal(await measureDrives([KITCHEN, A, lost], [[0, 1, 2]]), false);
  assert.equal(sent.length, 1);
});

test('a key that is not theirs, a key that may not, and no signal are told apart — and none of them breaks anything', async () => {
  fresh({ key: BAD_KEY });
  await assert.rejects(askRoute([KITCHEN, A]), (error) => error.kind === 'key');
  assert.equal(provider.mapProblem().kind, 'key');
  fresh({ key: MAPS_ONLY_KEY });
  await assert.rejects(askRoute([KITCHEN, A]), (error) => error.kind === 'refused');
  fresh();
  net.down = true;
  await assert.rejects(askRoute([KITCHEN, A]), (error) => error.kind === 'offline');
  assert.equal(roadBetween(KITCHEN, A), null);
  assert.ok(!roadTried(KITCHEN, A), 'no signal is not "no road": it is asked again when there is');
});

test('the office trying a key is told what it is good for — tried with a real square and a real short road', async () => {
  fresh({ key: '' });
  const good = await checkMapKey(GOOD_KEY, { near: KITCHEN });
  assert.equal(good.satellite, 'ok');
  assert.equal(good.roads, 'ok');
  assert.equal(good.credit, CREDIT);
  // The road that came back is shown to whoever pasted the key: some 700 m of block, about a minute.
  assert.ok(good.trial.m > 600 && good.trial.m < 1400 && good.trial.s > 30 && good.trial.s < 180, JSON.stringify(good.trial));
  // What was asked: what the picture is, one square of it where the kitchen is, and one road.
  assert.deepEqual(sent.map((one) => new URL(one.url).pathname.replace(/^\/arcgis\/rest\/services\//, '')),
    ['World_Imagery/MapServer', 'World_Imagery/MapServer/tile/15/12157/8865', 'World/Route/NAServer/Route_World/solve']);
  assert.deepEqual(await checkMapKey(GOOD_KEY), { satellite: 'ok', roads: 'untried', credit: CREDIT, trial: null });
  const bad = await checkMapKey(BAD_KEY, { near: KITCHEN });
  assert.equal(bad.satellite.kind, 'key');
  assert.equal(bad.roads.kind, 'key');
  const half = await checkMapKey(MAPS_ONLY_KEY, { near: KITCHEN });
  assert.equal(half.satellite, 'ok');
  assert.equal(half.roads.kind, 'refused');
  net.down = true;
  const dark = await checkMapKey(GOOD_KEY, { near: KITCHEN });
  assert.equal(dark.satellite.kind, 'offline');
  // Trying a key does not use the key the phones are using, and is asked with the one being tried.
  assert.ok(sent.every((one) => (one.form.get('token') || new URL(one.url).searchParams.get('token')) !== ''));
});

/* --- The map's lines --------------------------------------------------------------------- */

test('a road a van drove comes before one that was asked for; an asked one fills what nobody has driven', async () => {
  fresh();
  await askRoute([KITCHEN, A, B]);
  const chain = [{ key: 'kitchen', point: KITCHEN }, { key: 'fA:a1', point: A }, { key: 'fA:a2', point: B }, { key: 'fA:a3', point: C }];
  const { encodePolyline } = await import('../../js/lib/route.js');
  const learned = {
    'kitchen>fA:a1': { line: encodePolyline([[KITCHEN.lat, KITCHEN.lng], [42.06, -82.61], [A.lat, A.lng]], 5), m: 2900, s: 300 },
  };
  const { legs, complete } = knownLegs(chain, learned, roadBetween);
  assert.equal(legs[0].m, 2900, 'the learned one');
  assert.equal(legs[0].asked, undefined);
  assert.ok(legs[1].asked, 'the asked one, where no van has been');
  assert.equal(legs[2], null, 'and nothing where neither is known');
  assert.equal(complete, false);
  // Without a key the second source is simply not there.
  assert.equal(knownLegs(chain, learned).legs[1], null);
});

/* --- The best order, by road --------------------------------------------------------------- */

const stop = (key, point) => ({ key, point, farm: { name: key }, place: { name: key } });

test('the table of distances is measured where a drive was measured and estimated elsewhere — fitted to the roads found', async () => {
  fresh();
  const points = [KITCHEN, A, B, C, D];
  let matrix = knownMatrix(points);
  assert.equal(matrix.source, 'line');
  assert.ok(matrix.measured.every((row) => row.every((cell) => cell === false)));

  await askRoute([KITCHEN, A, B, C, D, KITCHEN]);
  matrix = knownMatrix(points);
  assert.equal(matrix.source, 'road');
  assert.ok(matrix.measured[0][1] && matrix.measured[1][0] && matrix.measured[3][4] && matrix.measured[4][0]);
  assert.ok(!matrix.measured[0][2] && !matrix.measured[1][3]);
  assert.equal(matrix.dist[0][1], roadBetween(KITCHEN, A).m);
  // The pretend roads are two sides of a block: longer than the straight line by the fitted factor, not by 1.3.
  const fitted = matrix.dist[1][3] / straight(A, C);
  assert.ok(fitted > 1 && fitted < 1.5 && Math.abs(fitted - 1.3) > 0.001, String(fitted));
  // …and driven at the speed those roads turned out to have (48 km/h), not the guess.
  assert.ok(Math.abs(matrix.dist[1][3] / matrix.time[1][3] - 48 / 3.6) < 0.5);
});

test('«Buscar el mejor orden» by road: drives are measured, a few questions, and the answer says what it is made of', async () => {
  fresh();
  // Driven in a bad order: near, far, near, far.
  const stops = [stop('a', A), stop('d', D), stop('b', B), stop('c', C)];
  const problem = routeProblem(stops, KITCHEN);
  const how = { start: problem.start, roundTrip: true };
  const weigh = async (pick = null) => suggestRoute(stops, KITCHEN, await anyMatrix(problem.points), { roundTrip: true, pick });

  let pick = await weigh();
  assert.equal(pick.source, 'line', 'before anything is measured it is an estimate, and says so');
  let rounds = 0;
  for (; rounds < 5; rounds += 1) {
    const asked = await measureDrives(problem.points, [driveOf(problem.current, how), driveOf(pick.indexes, how)]);
    if (!asked) break;
    pick = await weigh();
  }
  assert.equal(pick.source, 'road', 'every stretch of both orders was measured on a road');
  assert.ok(pick.changed, 'and a better order was found');
  assert.ok(pick.best.m < pick.now.m);
  const near = [pick.keys.indexOf('a'), pick.keys.indexOf('b')];
  assert.equal(Math.abs(near[0] - near[1]), 1, 'the two doors 150 m apart end up next to each other');
  assert.ok(sent.length >= 2 && sent.length <= 6, `${sent.length} questions`);
  assert.ok(sent.every((one) => one.form.get('findBestSequence') === 'false'), 'their own best-order is never asked for');

  // The numbers are the roads', not the estimate's: the same order weighed by the straight line says otherwise.
  const line = suggestRoute(stops, KITCHEN, lineMatrix(problem.points), { roundTrip: true, pick: pick.indexes });
  assert.notEqual(line.best.m, pick.best.m);

  // Asked again: nothing new to measure, nothing asked.
  const before = sent.length;
  assert.equal(await measureDrives(problem.points, [driveOf(problem.current, how), driveOf(pick.indexes, how)]), false);
  assert.equal(sent.length, before);
});

test('two stops saved at the same spot do not make a measured route "partly estimated"', async () => {
  fresh();
  // Casa 2 was saved standing at Casa 1's door: the same point, to the metre.
  const stops = [stop('a', A), stop('d', D), stop('a2', { ...A }), stop('c', C)];
  const problem = routeProblem(stops, KITCHEN);
  const how = { start: problem.start, roundTrip: true };
  let pick = suggestRoute(stops, KITCHEN, await anyMatrix(problem.points), { roundTrip: true });
  for (let round = 0; round < 5; round += 1) {
    if (!await measureDrives(problem.points, [driveOf(problem.current, how), driveOf(pick.indexes, how)])) break;
    pick = suggestRoute(stops, KITCHEN, await anyMatrix(problem.points), { roundTrip: true });
  }
  assert.equal(pick.source, 'road');
  const twins = [pick.keys.indexOf('a'), pick.keys.indexOf('a2')];
  assert.equal(Math.abs(twins[0] - twins[1]), 1, 'and the two are visited one after the other');
});

test('an order with a stretch nobody could measure says "partly estimated", never "by road"', async () => {
  fresh();
  const lost = { lat: 42.2, lng: -82.9 };
  net.lost = [[lost.lat, lost.lng]];
  const stops = [stop('a', A), stop('x', lost), stop('b', B)];
  const problem = routeProblem(stops, KITCHEN);
  const how = { start: problem.start, roundTrip: true };
  await measureDrives(problem.points, [driveOf(problem.current, how)]);
  const pick = suggestRoute(stops, KITCHEN, await anyMatrix(problem.points), { roundTrip: true });
  assert.equal(pick.source, 'mixed');
});
