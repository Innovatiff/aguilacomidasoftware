/**
 * js/lib/packing.js — which libreta packs which house, and what an edit to one
 * libreta may and may not do to the other.
 *
 * The rule under test is the one this file exists for: nobody goes without a
 * libreta because of something somebody did to another house.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

const {
  normalizePacking, arrangeLine, keepAdopted, orderedPlaces, freePlaces, placementProblems,
  packingSequence, packingLineOf, duplicatePins, packerByPin, pinTakenBy, kitchenPinLength, ABILITIES, unplacedOn,
} = await import('../../js/lib/packing.js');

const WEEK = [1, 2, 3, 4, 5, 6];
const person = (id, name, farmId, locationId) => ({
  id, name, farmId, locationId, mealsPerDay: 1, deliveryDays: WEEK, status: 'active',
});
const FARMS = [
  { id: 'M', name: 'Mucci', locations: [{ id: 'h1', name: 'Casa 1' }, { id: 'h7', name: 'Casa 7' }, { id: 'h8', name: 'Casa 8' }] },
  { id: 'G', name: 'Georgia', locations: [{ id: 'g1', name: 'Casa Azul' }] },
];
const PEOPLE = [
  person('c1', 'Caro', 'M', 'h1'),
  person('c2', 'Ana', 'M', 'h7'),
  person('c3', 'Beto', 'M', 'h8'),
  person('c4', 'Dani', 'G', 'g1'),
];
// Casa 7 and Casa 8 are new: nobody has put them in a libreta, so they are packed
// with the rest of their farm — by Libreta 2, which has Casa 1.
const setup = () => normalizePacking({ lines: [
  { name: 'Libreta 1', placeIds: ['G:g1'] },
  { name: 'Libreta 2', placeIds: ['M:h1'] },
] }).lines;
const MONDAY = '2026-12-14';

/** Who each libreta packs, by name, in order. */
const packed = (lines, people = PEOPLE, farms = FARMS) => Object.fromEntries(lines.map((line) => [
  line.name,
  packingSequence({ line, lines, farms, clients: people, day: MONDAY }).slides
    .filter((slide) => slide.kind === 'client').map((slide) => slide.client.name),
]));
const nobodyLeftOut = (lines, people = PEOPLE, farms = FARMS) => placementProblems({ lines, farms, clients: people }).unplaced
  .map((one) => one.place.name);

test('before anybody touches anything, the new houses are packed with their farm', () => {
  const lines = setup();
  assert.deepEqual(packed(lines), { 'Libreta 1': ['Dani'], 'Libreta 2': ['Caro', 'Ana', 'Beto'] });
  assert.deepEqual(nobodyLeftOut(lines), []);
  assert.deepEqual(freePlaces(lines, FARMS, PEOPLE).map((one) => one.key), ['M:h7', 'M:h8'],
    'they are free to be taken: nobody chose them');
});

test('taking one new house for a libreta does not leave the farm\'s other new house in none', () => {
  const lines = setup();
  const own = orderedPlaces(lines, 'l1', FARMS, PEOPLE, { adopt: true }).map((one) => one.key);
  // The packer of Libreta 1 takes Casa 8 — only Casa 8 — in «Organizar libreta».
  const next = normalizePacking({
    lines: arrangeLine(lines, 'l1', { order: [...own, 'M:h8'], added: ['M:h8'] }, FARMS, PEOPLE),
  }).lines;

  assert.deepEqual(packed(next), { 'Libreta 1': ['Dani', 'Beto'], 'Libreta 2': ['Caro', 'Ana'] });
  assert.deepEqual(nobodyLeftOut(next), [], 'Ana of Casa 7 still has somebody to pack her');
  // The farm is in both libretas now, so Casa 7 could not go on riding with "the rest of its farm":
  // it is written into the libreta that was packing it.
  assert.deepEqual(next.find((line) => line.id === 'l2').placeIds, ['M:h1', 'M:h7']);
  assert.deepEqual(next.find((line) => line.id === 'l1').placeIds, ['G:g1', 'M:h8']);
});

test('the same from the office\'s picker: what the other libreta packed with a farm, it keeps', () => {
  const lines = setup();
  // «Escoger sus ubicaciones» of Libreta 1 with Casa 8 ticked, as the screen writes it.
  const written = lines.map((row) => (row.id === 'l1' ? { ...row, farmIds: [], placeIds: ['G:g1', 'M:h8'] } : row));
  assert.deepEqual(nobodyLeftOut(normalizePacking({ lines: written }).lines), ['Casa 7'], 'written as it was, Casa 7 is nobody\'s');
  const next = normalizePacking({ lines: keepAdopted(lines, written, 'l1', FARMS, PEOPLE) }).lines;
  assert.deepEqual(packed(next), { 'Libreta 1': ['Dani', 'Beto'], 'Libreta 2': ['Caro', 'Ana'] });
  assert.deepEqual(nobodyLeftOut(next), []);
});

test('a house put back keeps its place in the morning', () => {
  // Libreta 2 has an order of its own, and Casa 7 was riding after the last house of its farm.
  const lines = normalizePacking({ lines: [
    { name: 'Libreta 1', placeIds: ['G:g1'] },
    { name: 'Libreta 2', placeIds: ['M:h1', 'M:h8'], order: ['M:h8', 'M:h1'] },
  ] }).lines;
  const farms = [FARMS[0], FARMS[1], { id: 'B', name: 'Berry', locations: [{ id: 'b1', name: 'Campo' }, { id: 'b2', name: 'Campo 2' }] }];
  const people = [...PEOPLE, person('c5', 'Eva', 'B', 'b1'), person('c6', 'Fito', 'B', 'b2')];
  const before = packed(lines, people, farms)['Libreta 2'];
  assert.deepEqual(before, ['Beto', 'Caro', 'Ana'], 'Casa 7 after Casa 1, the last of its farm');
  const own = orderedPlaces(lines, 'l1', farms, people, { adopt: true }).map((one) => one.key);
  const next = normalizePacking({ lines: arrangeLine(lines, 'l1', { order: own, added: [] }, farms, people) }).lines;
  assert.deepEqual(packed(next, people, farms)['Libreta 2'], before, 'an edit to the other libreta moves nothing here');
});

test('only what the *other* libreta was packing is put back, and only if it would be left with nobody', () => {
  const lines = setup();
  // Nothing changed: nothing is written.
  assert.deepEqual(keepAdopted(lines, lines, 'l1', FARMS, PEOPLE), lines);
  // Libreta 2 edits itself and leaves Casa 1 out: its own business — the houses it packed with the
  // farm are not written into it behind its back.
  const emptied = lines.map((row) => (row.id === 'l2' ? { ...row, placeIds: [] } : row));
  assert.deepEqual(keepAdopted(lines, emptied, 'l2', FARMS, PEOPLE), emptied);
  // A house taken by the libreta being edited is not also put back in the other.
  const both = lines.map((row) => (row.id === 'l1' ? { ...row, placeIds: ['G:g1', 'M:h7', 'M:h8'] } : row));
  const kept = keepAdopted(lines, both, 'l1', FARMS, PEOPLE);
  assert.deepEqual(kept.find((line) => line.id === 'l2').placeIds, ['M:h1']);
  assert.equal(packingLineOf(kept, 'M', 'h7').id, 'l1');
  // Odd input is not a crash.
  assert.deepEqual(keepAdopted(lines, null, 'l1', FARMS, PEOPLE), []);
  assert.deepEqual(keepAdopted(null, lines, 'l1', FARMS, PEOPLE), lines);
});

test('a libreta\'s key of a house that is gone still ties the farm to it', () => {
  // Casa 1 was removed from the farm; its key is all that says Mucci is Libreta 2's.
  const farms = [{ id: 'M', name: 'Mucci', locations: [{ id: 'h7', name: 'Casa 7' }] }, FARMS[1]];
  const people = [person('c2', 'Ana', 'M', 'h7'), person('c4', 'Dani', 'G', 'g1')];
  const lines = setup();
  assert.deepEqual(packed(lines, people, farms), { 'Libreta 1': ['Dani'], 'Libreta 2': ['Ana'] });
  // Putting Libreta 2 in order keeps that key (and writes Casa 7 in for good).
  const own = orderedPlaces(lines, 'l2', farms, people, { adopt: true }).map((one) => one.key);
  const next = normalizePacking({ lines: arrangeLine(lines, 'l2', { order: own, added: [] }, farms, people) }).lines;
  assert.deepEqual(packed(next, people, farms), { 'Libreta 1': ['Dani'], 'Libreta 2': ['Ana'] });
  assert.ok(next.find((line) => line.id === 'l2').placeIds.includes('M:h1'), 'the key of the house that is gone is not dropped');
  assert.deepEqual(nobodyLeftOut(next, people, farms), []);
});

test('a number is "repeated" only among the people who can enter with it', () => {
  const ana = { id: 'p1', name: 'Ana', pin: '1234', active: false };       // switched off
  const luis = { id: 'p2', name: 'Luis', pin: '1234', active: true };
  const eva = { id: 'p3', name: 'Eva', pin: '5678' };
  assert.equal(pinTakenBy([ana, eva], '1234', 'p2'), null, 'a number of somebody switched off is free to give');
  assert.equal(packerByPin([ana, luis, eva], '1234').name, 'Luis', 'and only Luis enters with it');
  assert.deepEqual([...duplicatePins([ana, luis, eva])], [], 'so it is not a clash');
  // Two people who can both enter: that is one.
  assert.deepEqual([...duplicatePins([{ ...ana, active: true }, luis, eva])], ['1234']);
  assert.deepEqual([...duplicatePins(null)], []);
});

test('the kitchen\'s keypad waits for the kitchen\'s numbers, not for a cashier\'s or a driver\'s', () => {
  const nothing = Object.fromEntries(ABILITIES.map(({ key }) => [key, false]));
  const ana = { id: 'p1', name: 'Ana', pin: '1234' };                                  // from before permissions: may do everything
  const luis = { id: 'p2', name: 'Luis', pin: '5678', active: true, can: { ...nothing, pack: true } };
  const cashier = { id: 'p3', name: 'María', pin: '246810', active: true, can: nothing, caja: { enabled: true, cajaIds: [] } };
  const driver = { id: 'p4', name: 'Beto', pin: '13579', active: true, can: nothing, delivery: { enabled: true } };
  assert.equal(kitchenPinLength([ana, luis]), 4);
  // Six digits that open a caja and nothing on the kitchen's menu: the kitchen's four are still four.
  assert.equal(kitchenPinLength([ana, luis, cashier, driver]), 4);
  // The day she is given something to do in the kitchen, her six are waited for.
  assert.equal(kitchenPinLength([ana, luis, { ...cashier, can: { ...nothing, pack: true } }]), 6);
  // Somebody switched off is not waited for either, whatever they could do.
  assert.equal(kitchenPinLength([ana, { ...luis, pin: '56781234', active: false }]), 4);
  assert.equal(kitchenPinLength([ana, { ...luis, pin: '56781234' }]), 8);
  // Never fewer than four: with nobody yet, or with numbers shorter than a keypad takes.
  assert.equal(kitchenPinLength([]), 4);
  assert.equal(kitchenPinLength(null), 4);
  assert.equal(kitchenPinLength([{ id: 'p9', name: 'Corto', pin: '12' }]), 4);
});

test('who has food today and is in no libreta is said for the vans: the place and how many — nobody\'s name', () => {
  const farms = [
    { id: 'M', name: 'Mucci', locations: [{ id: 'h1', name: 'Casa 1' }, { id: 'h2', name: 'Casa 2' }] },
    { id: 'N', name: 'Los Pinos', locations: [{ id: 'n1', name: 'Casa 1' }] },
    { id: 'S', name: 'Rancho Solo', locations: [] },
  ];
  const lines = [{ id: 'l1', name: 'Libreta 1', farmIds: [], placeIds: ['M:h1'], order: [] }, { id: 'l2', name: 'Libreta 2', farmIds: [], placeIds: [], order: [] }];
  const eats = (id, name, farmId, locationId, deliveryDays = [1, 2, 3, 4, 5, 6]) => ({
    id, name, farmId, locationId, mealsPerDay: 1, deliveryDays, status: 'active',
  });
  const clients = [
    eats('c1', 'Ana', 'M', 'h1'),
    eats('c2', 'Beto', 'M', 'h2'),                       // a new house of a farm libreta 1 has: packed with it, on its route
    eats('c3', 'Carla', 'N', 'n1'), eats('c4', 'Dani', 'N', 'n1'),     // a farm no libreta has
    eats('c5', 'Eva', 'S', ''),                          // a farm with no houses, in no libreta
    eats('c6', 'Fito', 'gone', 'x'),                     // a farm that no longer exists
    eats('c7', 'Gil', 'N', 'n1', [1, 2, 4, 5]),          // not on Wednesdays
  ];
  // A Wednesday.
  const said = unplacedOn({ lines, farms, clients, day: '2026-12-09' });
  assert.deepEqual(said, [
    { farm: 'Los Pinos', place: 'Casa 1', people: 2 },
    { farm: 'Rancho Solo', place: '', people: 1 },
    { farm: '', place: '', people: 1 },
  ]);
  assert.equal(JSON.stringify(said).includes('Carla'), false);
  // A Thursday, Gil eats too.
  assert.equal(unplacedOn({ lines, farms, clients, day: '2026-12-10' })[0].people, 3);
  // Put in a libreta, they are on its route and no longer said.
  const placed = [{ ...lines[0], placeIds: ['M:h1', 'N:n1', 'S:'] }, lines[1]];
  assert.deepEqual(unplacedOn({ lines: placed, farms, clients, day: '2026-12-09' }), [{ farm: '', place: '', people: 1 }]);
  assert.deepEqual(unplacedOn({ lines: placed, farms, clients: clients.filter((one) => one.id !== 'c6'), day: '2026-12-09' }), []);
  assert.deepEqual(unplacedOn({}), []);
});
