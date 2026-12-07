/** js/entregas/trail.js — the road a van drove, out of the readings taken on the way. */

import test from 'node:test';
import assert from 'node:assert/strict';

const { createTrail } = await import('../../js/entregas/trail.js');

const kitchen = { lat: 42.05, lng: -82.6 };
const corner = { lat: 42.05, lng: -82.588 };
const door = { lat: 42.059, lng: -82.588 };
const next = { lat: 42.059, lng: -82.576 };

/** Readings from a to b, one every ~50 m, five seconds apart. */
function run(trail, a, b, clock, acc = 6) {
  const n = 20;
  for (let i = 1; i <= n; i += 1) {
    clock.t += 5000;
    trail.add({ lat: a.lat + (b.lat - a.lat) * (i / n), lng: a.lng + (b.lng - a.lng) * (i / n), acc, at: clock.t });
  }
}

test('from the kitchen to a door, then to the next: each stretch becomes its own road', () => {
  const trail = createTrail();
  const clock = { t: 1000 };
  assert.equal(trail.arrive('kitchen', kitchen, { ...kitchen, acc: 5, at: clock.t }), null, 'the first place has no road before it');
  assert.equal(trail.at(), 'kitchen');

  // Loading the van: twenty readings in the yard are not part of any road.
  for (let i = 0; i < 20; i += 1) { clock.t += 5000; trail.add({ lat: kitchen.lat + 0.0001, lng: kitchen.lng, acc: 5, at: clock.t }); }
  const left = clock.t;
  run(trail, kitchen, corner, clock);
  run(trail, corner, door, clock);
  const first = trail.arrive('fa:a1', door, { ...door, acc: 5, at: clock.t });
  assert.deepEqual([first.from, first.to], ['kitchen', 'fa:a1']);
  assert.ok(Math.abs(first.m - 1990) < 25, String(first.m));
  assert.ok(first.s <= (clock.t - left) / 1000 + 6, 'the time is from pulling out, not from the first box loaded');
  assert.deepEqual(first.path[first.path.length - 1], [door.lat, door.lng]);

  run(trail, door, next, clock);
  const second = trail.arrive('fa:a2', next, { ...next, acc: 5, at: clock.t });
  assert.deepEqual([second.from, second.to], ['fa:a1', 'fa:a2']);
  assert.ok(Math.abs(second.m - 990) < 20, String(second.m));
});

test('a stretch the phone did not see the whole of is not kept', () => {
  const trail = createTrail();
  const clock = { t: 1000 };
  trail.arrive('kitchen', kitchen, { ...kitchen, acc: 5, at: clock.t });
  run(trail, kitchen, corner, clock);
  // Another app on the screen for the rest of the way: the next reading is at the door.
  clock.t += 120000;
  trail.add({ ...door, acc: 5, at: clock.t });
  assert.equal(trail.arrive('fa:a1', door, { ...door, acc: 5, at: clock.t }), null);
  // …and the stretch after it is learned as usual.
  run(trail, door, next, clock);
  assert.ok(trail.arrive('fa:a2', next, { ...next, acc: 5, at: clock.t }));
});

test('rough readings are not taken for the road', () => {
  const trail = createTrail();
  const clock = { t: 1000 };
  trail.arrive('kitchen', kitchen, { ...kitchen, acc: 5, at: clock.t });
  run(trail, kitchen, corner, clock, 120);          // the phone has no idea: ±120 m
  run(trail, corner, door, clock, 120);
  assert.equal(trail.arrive('fa:a1', door, { ...door, acc: 120, at: clock.t }), null);
});

test('confirming the same door twice, or arriving where the van already is, makes no road', () => {
  const trail = createTrail();
  const clock = { t: 1000 };
  trail.arrive('kitchen', kitchen, { ...kitchen, acc: 5, at: clock.t });
  run(trail, kitchen, corner, clock);
  run(trail, corner, door, clock);
  assert.ok(trail.arrive('fa:a1', door, { ...door, acc: 5, at: clock.t }));
  assert.equal(trail.arrive('fa:a1', door, { ...door, acc: 5, at: clock.t + 1000 }), null);
});

test('a stop confirmed from the road, far from its point, is not the end of a road', () => {
  const trail = createTrail();
  const clock = { t: 1000 };
  trail.arrive('kitchen', kitchen, { ...kitchen, acc: 5, at: clock.t });
  run(trail, kitchen, corner, clock);
  assert.equal(trail.arrive('fa:a1', door, { ...corner, acc: 5, at: clock.t }), null, 'a kilometre short of the door');
});
