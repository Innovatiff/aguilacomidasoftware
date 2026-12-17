/**
 * The map provider's words (js/lib/esri.js): what is sent to ask for a road,
 * and how the answer is read — against a pretend provider that answers the
 * way the real one is documented to (tests/esri-fake.mjs).
 *
 *   node --test tests/unit/*.test.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  routeForm, readRoute, cutLegs, esriProblem, tidyKey, looksLikeKey, imageryTiles, imageryAbout, reachPins,
  squareOf, imagerySquare, ROUTE_URL, IMAGERY_URL,
} from '../../js/lib/esri.js';
import { straight, pathLength } from '../../js/lib/route.js';
import { fakeSolve, fakeAbout, GOOD_KEY, BAD_KEY, MAPS_ONLY_KEY } from '../esri-fake.mjs';

const KITCHEN = { lat: 42.0530, lng: -82.5990 };
const A = { lat: 42.0712, lng: -82.6204 };
const B = { lat: 42.0719, lng: -82.6217 };
const C = { lat: 42.0884, lng: -82.6031 };
const at = (pair) => ({ lat: pair[0], lng: pair[1] });

test('a key is tidied as it is pasted, and a slip of the hand is caught before anybody is asked', () => {
  assert.equal(tidyKey(`  "${GOOD_KEY.slice(0, 30)}\n${GOOD_KEY.slice(30)}"  `), GOOD_KEY);
  assert.ok(looksLikeKey(GOOD_KEY));
  assert.ok(looksLikeKey(`  ${GOOD_KEY}\n`));
  assert.ok(!looksLikeKey('https://location.arcgis.com/'));
  assert.ok(!looksLikeKey('AAPT1234'));
  assert.ok(!looksLikeKey(''));
});

test('their addresses: the road, and the satellite picture with the key on it', () => {
  assert.equal(ROUTE_URL, 'https://route-api.arcgis.com/arcgis/rest/services/World/Route/NAServer/Route_World/solve');
  assert.equal(imageryTiles(GOOD_KEY), `${IMAGERY_URL}/tile/{z}/{y}/{x}?token=${GOOD_KEY}`);
  assert.equal(imageryAbout(GOOD_KEY), `${IMAGERY_URL}?f=json&token=${GOOD_KEY}`);
  // Row before column, the way their squares are named — not the way OpenStreetMap's are.
  assert.match(imageryTiles(GOOD_KEY), /\/tile\/\{z\}\/\{y\}\/\{x\}\?/);
});

test('the square of the map a point is in, counted as every web map counts them', () => {
  // The kitchen of the tests: the square OpenStreetMap's own server numbers 14/4432/6078 (column, then row).
  assert.deepEqual(squareOf(KITCHEN, 14), { x: 4432, y: 6078 });
  assert.deepEqual(squareOf({ lat: 0, lng: 0 }, 1), { x: 1, y: 1 });
  // Theirs are asked for row first.
  assert.equal(imagerySquare(GOOD_KEY, KITCHEN, 14), `${IMAGERY_URL}/tile/14/6078/4432?token=${GOOD_KEY}`);
  assert.equal(imagerySquare(GOOD_KEY), `${IMAGERY_URL}/tile/0/0/0?token=${GOOD_KEY}`);
});

test('what is asked: the places in the order given — and never their own re-ordering, which is another price', () => {
  const form = routeForm([KITCHEN, A, B], GOOD_KEY);
  assert.equal(form.f, 'json');
  assert.equal(form.token, GOOD_KEY);
  assert.equal(form.findBestSequence, 'false');
  assert.equal(form.returnDirections, 'false');
  assert.equal(form.returnStops, 'true');
  assert.equal(form.outSR, '4326');
  const stops = JSON.parse(form.stops);
  assert.equal(stops.spatialReference.wkid, 4326);
  // Longitude is their x, latitude their y; each place carries its turn as its name.
  assert.deepEqual(stops.features.map((one) => [one.geometry.x, one.geometry.y, one.attributes.Name]),
    [[-82.599, 42.053, '0'], [-82.6204, 42.0712, '1'], [-82.6217, 42.0719, '2']]);
  // Nothing but coordinates goes: no names of farms, no people.
  assert.deepEqual(Object.keys(stops.features[0].attributes), ['Name']);
  assert.deepEqual(Object.keys(form).sort(), ['f', 'findBestSequence', 'outSR', 'outputGeometryPrecision',
    'outputGeometryPrecisionUnits', 'outputLines', 'returnDirections', 'returnRoutes', 'returnStops', 'stops', 'token']);
});

test('the answer is read as the road from each place to the next, in metres and seconds', () => {
  const points = [KITCHEN, A, B, C, KITCHEN];
  const read = readRoute(fakeSolve(routeForm(points, GOOD_KEY)), points);
  assert.equal(read.legs.length, 4);
  for (let i = 0; i < 4; i += 1) {
    const leg = read.legs[i];
    assert.ok(leg, `leg ${i}`);
    // Latitude first, as everything in this app; it starts by the one place and ends by the other.
    assert.ok(straight(at(leg.path[0]), points[i]) < 80, `leg ${i} starts by its place`);
    assert.ok(straight(at(leg.path[leg.path.length - 1]), points[i + 1]) < 80, `leg ${i} ends by its place`);
    assert.ok(leg.m >= straight(points[i], points[i + 1]) * 0.9, `leg ${i} is no shorter than the straight line`);
    assert.ok(Math.abs(leg.m - pathLength(leg.path)) < Math.max(60, leg.m * 0.03), `leg ${i}: length matches its line`);
    assert.ok(leg.s > 0);
  }
  // The stretches add up to the whole.
  assert.ok(Math.abs(read.legs.reduce((sum, leg) => sum + leg.m, 0) - read.m) < 5);
  assert.ok(Math.abs(read.legs.reduce((sum, leg) => sum + leg.s, 0) - read.s) < 5);
  // 48 km/h in the pretend country.
  assert.ok(Math.abs(read.m / read.s - 48 / 3.6) < 0.2);
});

test('a lane driven in and back out is cut at its far end, not where the line first passes the door', () => {
  // A road going north; a dead-end lane east off it at the middle; the stop is at the end of the lane.
  const start = { lat: 42.00, lng: -82.60 };
  const junction = [42.01, -82.60];
  const door = { lat: 42.01, lng: -82.59 };
  const end = { lat: 42.02, lng: -82.60 };
  const path = [[42.00, -82.60], junction, [42.01, -82.595], [42.01, -82.59], [42.01, -82.595], junction, [42.02, -82.60]];
  const lane = straight(at(junction), door);
  const north = straight(start, at(junction));
  for (const along of [[0, north + lane, north * 2 + lane * 2], null]) {
    const [inbound, out] = cutLegs(path, [start, door, end], along);
    assert.ok(straight(at(inbound[inbound.length - 1]), door) < 2, 'the first stretch ends at the door');
    assert.ok(straight(at(out[0]), door) < 2, 'the second starts there');
    assert.ok(Math.abs(pathLength(inbound) - (north + lane)) < 5);
    assert.ok(Math.abs(pathLength(out) - (north + lane)) < 5);
  }
});

test('a door the road passes on its way to a farther one is not mistaken for the stop being driven to', () => {
  // Along one road: start, then B's door, then far away C — but the order is start → C → B.
  const start = { lat: 42.00, lng: -82.60 };
  const near = { lat: 42.01, lng: -82.60 };
  const far = { lat: 42.05, lng: -82.60 };
  const path = [[42.00, -82.60], [42.01, -82.60], [42.05, -82.60], [42.01, -82.60]];
  const up = straight(start, far);
  const back = straight(far, near);
  const [first, second] = cutLegs(path, [start, far, near], [0, up, up + back]);
  assert.ok(Math.abs(pathLength(first) - up) < 5, 'the first stretch goes all the way to the far one');
  assert.ok(Math.abs(pathLength(second) - back) < 5);
});

test('a place their map has no road to has no road drawn to it or from it; the rest of the drive is kept', () => {
  const lost = { lat: 42.20, lng: -82.90 };
  const points = [KITCHEN, A, lost, C];
  const read = readRoute(fakeSolve(routeForm(points, GOOD_KEY), { lost: [[lost.lat, lost.lng]] }), points);
  assert.ok(read.legs[0], 'kitchen → A is a road');
  assert.equal(read.legs[1], null, 'A → the lost place is not');
  assert.equal(read.legs[2], null, 'nor the lost place → C');
});

test('a greenhouse far up its own lane is still at the end of the road — when they say they found it', () => {
  // A road going north; the stop is 700 m east of it, with no lane on their map.
  const start = { lat: 42.00, lng: -82.60 };
  const barn = { lat: 42.01, lng: -82.5915 };
  const end = { lat: 42.02, lng: -82.60 };
  const path = [[42.00, -82.60], [42.01, -82.60], [42.02, -82.60]];
  // Said to be found: the road to it ends where the line passes its gate, and goes on from there.
  const found = cutLegs(path, [start, barn, end], null, [400, 3000, 400]);
  assert.ok(found[0] && found[1]);
  assert.ok(straight(at(found[0][found[0].length - 1]), { lat: 42.01, lng: -82.60 }) < 3);
  // Nothing said about it: 700 m from the line is not "on the drive".
  assert.deepEqual(cutLegs(path, [start, barn, end]), [null, null]);

  // The same through the whole reading: their own word for it ("Status") decides.
  const answer = {
    routes: { features: [{ attributes: { Total_Kilometers: 2.22, Total_TravelTime: 3 }, geometry: { paths: [path.map(([lat, lng]) => [lng, lat])] } }] },
    stops: { features: [0, 1, 2].map((i) => ({ attributes: { Name: String(i), Status: 0, Cumul_Kilometers: i * 1.11, Cumul_TravelTime: i * 1.5 } })) },
  };
  const read = readRoute(answer, [start, barn, end]);
  assert.ok(read.legs[0] && read.legs[1]);
  const whole = reachPins(read.legs[0], start, barn);
  assert.deepEqual(whole.path[whole.path.length - 1], [barn.lat, barn.lng], 'and the line on the map is taken on to the pin');
});

test('an answer that is not what was expected says what it did have in it', () => {
  assert.throws(() => readRoute({ messages: [], something: 1 }, [KITCHEN, A]),
    (error) => error.kind === 'noroute' && /it had: messages, something/.test(error.message));
});

test('two stops at the same door have no road between them, and the drive goes on after', () => {
  const points = [KITCHEN, A, { ...A }, C];
  const read = readRoute(fakeSolve(routeForm(points, GOOD_KEY)), points);
  assert.ok(read.legs[0]);
  assert.equal(read.legs[1], null);
  assert.ok(read.legs[2]);
  assert.ok(straight(at(read.legs[2].path[0]), A) < 80);
});

test('an answer with no measures in it is still cut — by where the line passes closest to each place', () => {
  const points = [KITCHEN, A, C];
  const answer = fakeSolve(routeForm(points, GOOD_KEY));
  delete answer.stops;
  const read = readRoute(answer, points);
  assert.ok(read.legs.every(Boolean));
  assert.ok(straight(at(read.legs[0].path[read.legs[0].path.length - 1]), A) < 80);
  assert.ok(read.legs[0].s > 0, 'the time is shared out by length');
});

test('a refusal is told apart: a key that is not theirs, a key that may not, and no such road', () => {
  assert.equal(esriProblem(fakeSolve(routeForm([KITCHEN, A], BAD_KEY))).kind, 'key');
  assert.equal(esriProblem(fakeSolve(routeForm([KITCHEN, A], ''))).kind, 'key');
  assert.equal(esriProblem(fakeSolve(routeForm([KITCHEN, A], MAPS_ONLY_KEY))).kind, 'refused');
  assert.equal(esriProblem(fakeAbout(BAD_KEY)).kind, 'key');
  assert.equal(esriProblem(fakeAbout(MAPS_ONLY_KEY)), null);
  assert.equal(esriProblem({ error: { code: 400, message: 'Unable to complete operation.', details: ['No solution found.'] } }).kind, 'noroute');
  assert.equal(esriProblem({ error: { code: 500, message: 'Error performing solve' } }).kind, 'other');
  // «No solution» is no road under whatever number it arrives — and a full allowance is still a refusal.
  assert.equal(esriProblem({ error: { code: 500, message: 'Error performing solve', details: ['No solution found. No route from location 12 to location 13.'] } }).kind, 'noroute');
  assert.equal(esriProblem({ error: { code: 400, message: 'Unable to complete operation.', details: ['Location "7" in "Stops" is unlocated.'] } }).kind, 'noroute');
  assert.equal(esriProblem({ error: { code: 403, message: 'Quota exceeded: no solution until next month' } }).kind, 'refused');
  assert.equal(esriProblem(fakeSolve(routeForm([KITCHEN, A], GOOD_KEY))), null);
  // What was seen from their own servers, asked with no key at all:
  assert.deepEqual(esriProblem({ error: { code: 499, details: [], message: 'Token Required' } }),
    { kind: 'key', code: 499, message: 'Token Required' });
  assert.throws(() => readRoute(fakeSolve(routeForm([KITCHEN, A], BAD_KEY)), [KITCHEN, A]), (error) => error.kind === 'key');
});

test('asking them for their own best order is refused by the pretend provider too — and is never what this app sends', () => {
  const form = { ...routeForm([KITCHEN, A, B], GOOD_KEY), findBestSequence: 'true' };
  assert.equal(esriProblem(fakeSolve(form)).kind, 'refused');
});

test('a road of theirs is made to reach the two pins it joins', () => {
  const points = [KITCHEN, A];
  const leg = readRoute(fakeSolve(routeForm(points, GOOD_KEY)), points).legs[0];
  const whole = reachPins(leg, KITCHEN, A);
  assert.deepEqual(whole.path[0], [KITCHEN.lat, KITCHEN.lng]);
  assert.deepEqual(whole.path[whole.path.length - 1], [A.lat, A.lng]);
  assert.equal(whole.m, leg.m);
});
