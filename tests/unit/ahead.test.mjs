/**
 * The days ahead: what a libreta carries on the days that follow today, so a
 * day nothing goes out — every Sunday, in a kitchen that serves Monday to
 * Saturday — can say so and say what goes out next.
 *
 *   js/lib/route.js     loadsAhead, aheadView, sameAhead
 *   js/lib/schedule.js  clientsBy: the people as the Programador will have left them by a day
 */

import test from 'node:test';
import assert from 'node:assert/strict';

const { loadsAhead, aheadView, sameAhead, stopLoads, AHEAD_DAYS } = await import('../../js/lib/route.js');
const { clientsBy } = await import('../../js/lib/schedule.js');

const FARMS = [
  { id: 'fa', name: 'Mucci Farms', locations: [{ id: 'a1', name: 'Casa 1' }, { id: 'a2', name: 'Casa 2' }] },
  { id: 'fb', name: 'Berry Fields', locations: [{ id: 'b1', name: 'Campo Sur' }] },
];
const LINES = [
  { id: 'l1', name: 'Libreta 1', farmIds: [], placeIds: ['fa:a1', 'fa:a2', 'fb:b1'], order: [] },
  { id: 'l2', name: 'Libreta 2', farmIds: [], placeIds: [], order: [] },
];
const WEEK = [1, 2, 3, 4, 5, 6];                       // Monday to Saturday: the kitchen's own default
const person = (id, name, farmId, locationId, extra = {}) => ({
  id, name, farmId, locationId, mealsPerDay: 1, deliveryDays: WEEK, status: 'active', ...extra,
});
const PEOPLE = [
  person('c1', 'Ana', 'fa', 'a1', { mealsPerDay: 2 }),
  person('c2', 'Beto', 'fa', 'a1'),
  person('c3', 'Carla', 'fa', 'a2'),
  person('c4', 'Dani', 'fb', 'b1', { deliveryDays: [1, 2, 3, 4, 5] }),      // not on Saturdays
];
// 2026-12-11 is a Friday; the 12th a Saturday, the 13th a Sunday, the 14th a Monday.
const FRI = '2026-12-11'; const SAT = '2026-12-12'; const SUN = '2026-12-13'; const MON = '2026-12-14';
const NOTHING = { stops: 0, people: 0, plates: 0, bags: 0 };

test('the days ahead are the same count the morning makes, made early: a week of it', () => {
  const days = loadsAhead({ line: LINES[0], lines: LINES, farms: FARMS, rosterOn: () => PEOPLE, from: FRI });
  assert.equal(AHEAD_DAYS, 7);
  assert.deepEqual(Object.keys(days), ['2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18'],
    'the seven days after the one it is worked out on, and not that one');
  assert.deepEqual(days[SAT], { stops: 2, people: 3, plates: 4, bags: 2 }, 'Saturday: Dani does not eat');
  assert.deepEqual(days[SUN], NOTHING, 'Sunday: nobody does');
  assert.deepEqual(days[MON], { stops: 3, people: 4, plates: 5, bags: 3 });
  // Each day says exactly what `stopLoads` will say that morning.
  for (const [day, totals] of Object.entries(days)) {
    assert.deepEqual(totals, stopLoads({ line: LINES[0], lines: LINES, farms: FARMS, clients: PEOPLE, day }).totals, day);
  }
  // A libreta with nothing in it carries nothing, any day.
  const empty = loadsAhead({ line: LINES[1], lines: LINES, farms: FARMS, rosterOn: () => PEOPLE, from: FRI });
  assert.deepEqual(Object.values(empty), Array(7).fill(NOTHING));
});

test('each day is counted with the people of that day', () => {
  const asked = [];
  const rosterOn = (day) => { asked.push(day); return day >= MON ? PEOPLE.slice(0, 1) : PEOPLE; };
  const days = loadsAhead({ line: LINES[0], lines: LINES, farms: FARMS, rosterOn, from: SAT, days: 3 });
  assert.deepEqual(asked, [SUN, MON, '2026-12-15']);
  assert.deepEqual(days[MON], { stops: 1, people: 1, plates: 2, bags: 1 });
  // Nobody to ask about: nothing, not a crash.
  assert.deepEqual(loadsAhead({ line: LINES[0], lines: LINES, farms: FARMS, rosterOn: () => null, from: SAT, days: 1 }), { [SUN]: NOTHING });
});

test('read on a day: what was foreseen for it, and the next day with something to carry', () => {
  const days = loadsAhead({ line: LINES[0], lines: LINES, farms: FARMS, rosterOn: () => PEOPLE, from: FRI });
  const ahead = { from: FRI, days };

  // Friday night: tomorrow there is a delivery.
  assert.deepEqual(aheadView(ahead, FRI), { today: null, next: { day: SAT, stops: 2, people: 3, plates: 4, bags: 2 } });
  // Saturday: the next one is Monday — Sunday carries nothing and is stepped over.
  assert.deepEqual(aheadView(ahead, SAT).next, { day: MON, stops: 3, people: 4, plates: 5, bags: 3 });
  // Sunday, with no computer of the kitchen opened since Friday: today is known to be a day off.
  assert.deepEqual(aheadView(ahead, SUN), {
    today: { day: SUN, ...NOTHING },
    next: { day: MON, stops: 3, people: 4, plates: 5, bags: 3 },
  });
  // The last day it reaches: today is known, what follows is not.
  assert.deepEqual(aheadView(ahead, '2026-12-18'), { today: { day: '2026-12-18', stops: 3, people: 4, plates: 5, bags: 3 }, next: null });
  // Older than a week: it says nothing about today, and nothing is made up.
  assert.deepEqual(aheadView(ahead, '2026-12-30'), { today: null, next: null });
});

test('a record that is missing, or is not what it should be, says nothing', () => {
  for (const odd of [null, undefined, {}, { days: null }, { days: 'x' }, { days: [] }]) {
    assert.deepEqual(aheadView(odd, SUN), { today: null, next: null }, JSON.stringify(odd));
  }
  // Days that are not days, and figures that are not figures, are not passed on as they came.
  const view = aheadView({ days: { [SUN]: 7, 'next_week': { stops: 9 }, [MON]: { stops: '3', people: -2, plates: 'x', bags: 2.6 } } }, SUN);
  assert.equal(view.today, null);
  assert.deepEqual(view.next, { day: MON, stops: 3, people: 0, plates: 0, bags: 3 });
});

test('two forecasts are the same when every day says the same', () => {
  const days = loadsAhead({ line: LINES[0], lines: LINES, farms: FARMS, rosterOn: () => PEOPLE, from: FRI });
  assert.equal(sameAhead(days, JSON.parse(JSON.stringify(days))), true);
  assert.equal(sameAhead(days, { ...days, [MON]: { ...days[MON], plates: 6 } }), false);
  const shifted = loadsAhead({ line: LINES[0], lines: LINES, farms: FARMS, rosterOn: () => PEOPLE, from: SAT });
  assert.equal(sameAhead(days, shifted), false, 'the same people a day later is another week');
  assert.equal(sameAhead(days, undefined), false);
  assert.equal(sameAhead({}, {}), true);
});

/* --- The people of a later day -------------------------------------------------------------- */

const set = (id, kind, clientId, on, value, extra = {}) => ({
  id, kind, clientId, on, value, until: '', state: 'pending', createdAt: { seconds: 1000, nanoseconds: 0 }, ...extra,
});
const of = (people, id) => people.find((one) => one.id === id);

test('the Programador\'s changes are carried out, in memory, by the day they are for', () => {
  const sets = [
    set('s1', 'meals', 'c2', MON, { mealsPerDay: 2 }),
    set('s2', 'status', 'c3', MON, { status: 'paused' }),
    set('s3', 'days', 'c4', '2026-12-15', { deliveryDays: [2, 4] }),
    // Money and reminders are not about who eats.
    set('s4', 'payment', 'c1', MON, { amount: 140 }),
    set('s5', 'reminder', 'c1', MON, { note: 'x' }),
  ];
  const sunday = clientsBy(SUN, PEOPLE, sets);
  assert.deepEqual(sunday, PEOPLE, 'before their day, nothing has changed');

  const monday = clientsBy(MON, PEOPLE, sets);
  assert.equal(of(monday, 'c2').mealsPerDay, 2);
  assert.equal(of(monday, 'c3').status, 'paused');
  assert.deepEqual(of(monday, 'c4').deliveryDays, [1, 2, 3, 4, 5], 'Tuesday\'s change is not Monday\'s');
  assert.deepEqual(of(clientsBy('2026-12-15', PEOPLE, sets), 'c4').deliveryDays, [2, 4]);
  assert.deepEqual(monday.map((one) => one.id), PEOPLE.map((one) => one.id), 'the same people, in the same order');

  // Nothing here writes: the people handed in are as they were.
  assert.equal(of(PEOPLE, 'c2').mealsPerDay, 1);
  assert.equal(of(PEOPLE, 'c3').status, 'active');
});

test('a change with an "until" goes back the morning after', () => {
  const sets = [set('s1', 'meals', 'c2', MON, { mealsPerDay: 3 }, { until: '2026-12-15' })];
  assert.equal(of(clientsBy(MON, PEOPLE, sets), 'c2').mealsPerDay, 3);
  assert.equal(of(clientsBy('2026-12-15', PEOPLE, sets), 'c2').mealsPerDay, 3, 'its last day still holds');
  assert.equal(of(clientsBy('2026-12-16', PEOPLE, sets), 'c2').mealsPerDay, 1, 'and the day after it is back');

  // One already carried out, waiting to be put back: what it found is on the set.
  const paused = PEOPLE.map((one) => (one.id === 'c3' ? { ...one, status: 'paused' } : one));
  const running = [set('s2', 'status', 'c3', '2026-12-10', { status: 'paused' }, {
    until: SUN, state: 'active', before: { status: 'active' }, applied: { status: 'paused' },
  })];
  assert.equal(of(clientsBy(SUN, paused, running), 'c3').status, 'paused', 'paused through Sunday');
  assert.equal(of(clientsBy(MON, paused, running), 'c3').status, 'active', 'back on Monday');
  // Somebody changed it by hand meanwhile: that was a decision too, and it is left alone.
  const gone = PEOPLE.map((one) => (one.id === 'c3' ? { ...one, status: 'inactive' } : one));
  assert.equal(of(clientsBy(MON, gone, running), 'c3').status, 'inactive');
});

test('two temporary changes back to back: the first comes off before the second goes on', () => {
  // "2 comidas del 14 al 20" and then "3 comidas del 21 al 27", for somebody who eats 1.
  const sets = [
    set('s1', 'meals', 'c2', MON, { mealsPerDay: 2 }, { until: '2026-12-20' }),
    set('s2', 'meals', 'c2', '2026-12-21', { mealsPerDay: 3 }, { until: '2026-12-27' }),
  ];
  const meals = (day, people = PEOPLE, how = sets) => of(clientsBy(day, people, how), 'c2').mealsPerDay;
  assert.deepEqual(['2026-12-13', MON, '2026-12-20', '2026-12-21', '2026-12-27', '2026-12-28'].map((day) => meals(day)),
    [1, 2, 2, 3, 3, 1], 'and when both are over they are back on what they had');

  // The same with the first already carried out, as it is on the morning of the 21st.
  const during = PEOPLE.map((one) => (one.id === 'c2' ? { ...one, mealsPerDay: 2 } : one));
  const running = [
    { ...sets[0], state: 'active', before: { mealsPerDay: 1 }, applied: { mealsPerDay: 2 }, appliedAt: { seconds: 5000, nanoseconds: 0 } },
    sets[1],
  ];
  assert.deepEqual(['2026-12-21', '2026-12-28'].map((day) => meals(day, during, running)), [3, 1]);
});

test('the runner puts back in the order that works: by the day it ends, the last one applied first', async () => {
  const { dueBack } = await import('../../js/lib/schedule.js');
  const stamp = (seconds) => ({ seconds, nanoseconds: 0 });
  const active = (id, until, appliedAt, on = MON) => ({ id, kind: 'meals', clientId: 'c2', on, until, state: 'active', appliedAt: stamp(appliedAt) });
  const sets = [
    active('a', '2026-12-20', 100),
    active('b', '2026-12-18', 300),
    active('c', '2026-12-20', 200),          // put on over «a», and ending the same day: comes off before it
    { ...active('d', '2026-12-30', 50) },    // not over yet
    { id: 'e', kind: 'meals', clientId: 'c2', on: MON, until: '2026-12-15', state: 'pending' },
  ];
  assert.deepEqual(dueBack(sets, '2026-12-21').map((one) => one.id), ['b', 'c', 'a']);
  assert.deepEqual(dueBack(sets, '2026-12-19').map((one) => one.id), ['b']);
  assert.deepEqual(dueBack(null, '2026-12-21'), []);
});

test('a start is for somebody waiting on pause: called off since, they are not put back', async () => {
  const { applyChange } = await import('../../js/lib/schedule.js');
  const start = set('s1', 'start', 'c9', MON, {});
  const waiting = person('c9', 'Nuevo', 'fa', 'a2', { status: 'paused', startsOn: MON, startedOn: MON });
  assert.deepEqual(applyChange(start, waiting).patch, { status: 'active' });
  assert.equal(applyChange(start, { ...waiting, status: 'active' }).skip, 'Ya estaba activo.');
  // Marked «Ya no pide» before their first day: that was the later word.
  const off = applyChange(start, { ...waiting, status: 'inactive' });
  assert.equal(off.skip, 'Se dio de baja antes de empezar.');
  assert.equal(off.patch, undefined);
  assert.equal(of(clientsBy(MON, [...PEOPLE, { ...waiting, status: 'inactive' }], [start]), 'c9').status, 'inactive');
});

test('made active before the day written down as their first, that day is today', async () => {
  const { applyChange } = await import('../../js/lib/schedule.js');
  const back = set('s1', 'status', 'c9', '2026-12-16', { status: 'active' });
  // Registered to start the 21st; the start was cancelled (which blanks `startsOn`), and they are brought in on the 16th.
  const cancelled = person('c9', 'Nuevo', 'fa', 'a2', { status: 'paused', startsOn: '', startedOn: '2026-12-21' });
  assert.deepEqual(applyChange(back, cancelled).patch, { status: 'active', startedOn: '2026-12-16' });
  // Still waiting for the 21st: both days move.
  const ahead = { ...cancelled, startsOn: '2026-12-21' };
  assert.deepEqual(applyChange(back, ahead).patch, { status: 'active', startsOn: '2026-12-16', startedOn: '2026-12-16' });
  // Somebody who has been here for months keeps the day they began.
  const old = person('c1', 'Ana', 'fa', 'a1', { status: 'paused', startedOn: '2026-09-09' });
  assert.deepEqual(applyChange(back, old).patch, { status: 'active' });
});

test('somebody registered ahead starts on their day, and their last day is theirs', () => {
  const people = [...PEOPLE, person('c9', 'Nuevo', 'fa', 'a2', { status: 'paused', startsOn: MON })];
  const sets = [set('s1', 'start', 'c9', MON, {}, { until: '2026-12-16' })];
  assert.equal(of(clientsBy(SUN, people, sets), 'c9').status, 'paused');
  const monday = of(clientsBy(MON, people, sets), 'c9');
  assert.deepEqual([monday.status, monday.endsOn], ['active', '2026-12-16']);
  // A start's "until" is a last day on the record, not something put back.
  assert.equal(of(clientsBy('2026-12-20', people, sets), 'c9').status, 'active');
});

test('two changes to one person on one morning land in the order they were planned', () => {
  const first = { seconds: 1000, nanoseconds: 0 };
  const second = { seconds: 2000, nanoseconds: 0 };
  const sets = [
    set('zz', 'meals', 'c2', MON, { mealsPerDay: 3 }, { createdAt: second }),
    set('aa', 'meals', 'c2', MON, { mealsPerDay: 2 }, { createdAt: first }),
  ];
  assert.equal(of(clientsBy(MON, PEOPLE, sets), 'c2').mealsPerDay, 3, 'the one planned last is the one left');
  assert.equal(of(clientsBy(MON, PEOPLE, [...sets].reverse()), 'c2').mealsPerDay, 3);
});

test('an odd set is left out and the rest goes on', () => {
  const sets = [
    null,
    set('s1', 'meals', 'gone', MON, { mealsPerDay: 2 }),               // nobody by that id
    set('s2', 'meals', '', MON, { mealsPerDay: 2 }),                   // nobody at all
    { id: 's3', kind: 'meals', clientId: 'c1', state: 'pending' },     // no day
    set('s4', 'status', 'c3', MON, { status: 'active' }),              // already active: skipped
    set('s5', 'location', 'c1', MON, { farmId: 'nope', locationId: 'x' }),   // a place that is not there
    set('s6', 'meals', 'c2', MON, { mealsPerDay: 2 }, { state: 'cancelled' }),
    set('s7', 'meals', 'c2', MON, { mealsPerDay: 2 }),
  ];
  const monday = clientsBy(MON, PEOPLE, sets, { farms: FARMS });
  assert.equal(of(monday, 'c2').mealsPerDay, 2);
  assert.deepEqual(monday.filter((one) => one.id !== 'c2'), PEOPLE.filter((one) => one.id !== 'c2'));
  assert.deepEqual(clientsBy(MON, null, sets), []);
  assert.deepEqual(clientsBy(MON, PEOPLE, null), PEOPLE);
});

test('put together: what Monday carries, with what is already planned for it', () => {
  const sets = [
    set('s1', 'status', 'c4', MON, { status: 'paused' }),               // the only one at Campo Sur
    set('s2', 'meals', 'c2', MON, { mealsPerDay: 2 }),
  ];
  const served = (day) => clientsBy(day, PEOPLE, sets, { farms: FARMS }).filter((one) => one.status === 'active');
  const days = loadsAhead({ line: LINES[0], lines: LINES, farms: FARMS, rosterOn: served, from: SUN });
  assert.deepEqual(days[MON], { stops: 2, people: 3, plates: 5, bags: 2 });
  assert.deepEqual(aheadView({ from: SUN, days }, SUN).next, { day: MON, stops: 2, people: 3, plates: 5, bags: 2 });
});
