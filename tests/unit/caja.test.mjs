/** js/lib/caja.js — a caja's sign-in, its PIN, what it may do, and the arithmetic of a shift. */

import test from 'node:test';
import assert from 'node:assert/strict';

const {
  cajaLogin, isCajaEmail, isCajaPin, cajaCheck, restAfter, CAJA_ACTIONS, cajaAbilities, cajaCan,
  autoLockOf, msOf, shiftReport, shiftTotals, lasted, journalLine,
  opensCaja, cashiersFor, cajaPinHeld, cashiersMark, cashiersDue, noteSaid, SAY_AGAIN_AFTER, sameNumberAs, whoOpens, pinLengths,
} = await import('../../js/lib/caja.js');
const { phoneLogin } = await import('../../js/lib/pin.js');

test('a code stands for the sign-in of one computer, and of nothing else', () => {
  const login = cajaLogin('k7m2-x9qd');
  assert.equal(login.email, 'caja.k7m2x9qd@aguilacocina.app');
  assert.match(login.password, /^EC-K7M2X9QD-[0-9a-f]{16}$/);
  assert.deepEqual(cajaLogin('K7M2X9QD'), login);
  assert.equal(cajaLogin('K7M2'), null);
  assert.equal(cajaLogin(''), null);
  // The same code as a delivery phone's is another account with another password.
  const phone = phoneLogin('K7M2X9QD');
  assert.notEqual(phone.email, login.email);
  assert.notEqual(phone.password, login.password);
});

test('only a caja\'s address is taken for one', () => {
  assert.equal(isCajaEmail('caja.k7m2x9qd@aguilacocina.app'), true);
  assert.equal(isCajaEmail(' CAJA.K7M2X9QD@AguilaCocina.app '), true);
  assert.equal(isCajaEmail('entregas.k7m2x9qd@aguilacocina.app'), false);
  assert.equal(isCajaEmail('caja.k7m2@aguilacocina.app'), false);
  assert.equal(isCajaEmail('caja.k7m2x9qd@gmail.com'), false);
  assert.equal(isCajaEmail('gerente@aguilacocina.app'), false);
  assert.equal(isCajaEmail(''), false);
  assert.equal(isCajaEmail(null), false);
});

test('a PIN is four to eight digits and nothing else', () => {
  for (const good of ['1234', '00000', '12345678']) assert.equal(isCajaPin(good), true, good);
  for (const bad of ['123', '123456789', '12a4', '12 34', '', null, undefined]) assert.equal(isCajaPin(bad), false, String(bad));
});

test('the scramble of a PIN belongs to one caja', () => {
  const one = cajaCheck('caja1', '4821');
  assert.equal(one.length, 64);
  assert.equal(cajaCheck('caja1', ' 48-21 '), one);
  assert.notEqual(cajaCheck('caja2', '4821'), one);
  assert.notEqual(cajaCheck('caja1', '4822'), one);
  assert.equal(cajaCheck('caja1', ''), '');
  assert.equal(cajaCheck('', '4821'), '');
});

test('the keypad rests at every fifth wrong number, longer each time', () => {
  assert.deepEqual([1, 2, 3, 4].map(restAfter), [0, 0, 0, 0]);
  assert.equal(restAfter(5), 30);
  assert.equal(restAfter(6), 0);
  assert.equal(restAfter(10), 60);
  assert.equal(restAfter(15), 120);
  assert.equal(restAfter(50), 600);
  assert.equal(restAfter(0), 0);
});

test('a caja may do everything until the manager says otherwise', () => {
  const all = cajaAbilities(undefined);
  assert.equal(Object.keys(all).length, CAJA_ACTIONS.length);
  assert.ok(Object.values(all).every((value) => value === true));
  const some = cajaAbilities({ balance: false, debt: false, made: 'up' });
  assert.equal(some.balance, false);
  assert.equal(some.debt, false);
  assert.equal(some.meals, true);
  assert.equal('made' in some, false);
  assert.equal(cajaCan({ balance: false }, 'balance'), false);
  assert.equal(cajaCan({ balance: false }, 'history'), true);
  assert.equal(cajaCan(null, 'history'), true);
});

test('minutes to lock: whole, never negative, never absurd', () => {
  assert.equal(autoLockOf(10), 10);
  assert.equal(autoLockOf('15'), 15);
  assert.equal(autoLockOf(0), 0);
  assert.equal(autoLockOf(-5), 0);
  assert.equal(autoLockOf('x'), 0);
  assert.equal(autoLockOf(100000), 240);
});

test('a moment is read however it was stored', () => {
  assert.equal(msOf(1700000000000), 1700000000000);
  assert.equal(msOf(new Date(1700000000000)), 1700000000000);
  assert.equal(msOf({ toMillis: () => 5 }), 5);
  assert.equal(msOf({ seconds: 2, nanoseconds: 0 }), 2000);
  assert.equal(msOf(null), 0);
});

const at = (h, m = 0) => new Date(2026, 11, 11, h, m).getTime();
const receipt = (id, amount, extra = {}) => ({
  id, amount, method: 'cash', clientId: `c-${id}`, clientName: `Cliente ${id}`, at: new Date(at(9, Number(id) || 0)), ...extra,
});

test('a shift adds up what came in, how, and from how many people', () => {
  const shift = { openedMs: at(8), closedMs: at(16, 30), float: 200, counted: 540, log: [] };
  const report = shiftReport(shift, [
    receipt('1', 140),
    receipt('2', 200, { method: 'debit' }),
    receipt('3', 60.5),
    // The same person paying twice is one client.
    receipt('4', 140, { clientId: 'c-1' }),
  ]);
  assert.equal(report.collected, 540.5);
  assert.equal(report.cash, 340.5);
  assert.equal(report.other, 200);
  assert.equal(report.payments, 4);
  assert.equal(report.clients, 3);
  assert.deepEqual(report.byMethod, [
    { method: 'cash', amount: 340.5, count: 3 },
    { method: 'debit', amount: 200, count: 1 },
  ]);
  assert.equal(report.expected, 540.5);
  assert.equal(report.counted, 540);
  assert.equal(report.difference, -0.5);
  assert.equal(report.lastsMs, 8.5 * 3600 * 1000);
  assert.equal(report.open, false);
  assert.equal(report.rows.length, 4);
});

test('a cancelled payment is told, not counted — neither its money nor its client', () => {
  const report = shiftReport({ openedMs: at(8), closedMs: at(12) }, [
    receipt('1', 140),
    receipt('2', 280),
    { id: 'x', amount: -280, reversalOf: '2', clientId: 'c-2', method: 'cash', at: new Date(at(10)) },
  ]);
  assert.equal(report.collected, 140);
  assert.equal(report.cash, 140);
  assert.equal(report.payments, 1);
  assert.equal(report.clients, 1);
  assert.equal(report.cancelled, 1);
  assert.equal(report.cancelledAmount, 280);
  assert.deepEqual(report.rows.map((row) => [row.id, row.cancelled]), [['1', false], ['2', true]]);
});

test('a payment kept whole and later spread onto its fortnights is one payment, not a payment and a cancelled one', () => {
  const shift = { openedMs: at(8), closedMs: at(16), float: 100, counted: 315 };
  const held = receipt('1', 140, { held: true });
  const other = receipt('2', 75);
  const closing = shiftReport(shift, [held, other]);
  assert.deepEqual([closing.collected, closing.payments, closing.clients, closing.held, closing.cancelled], [215, 2, 2, 1, 0]);

  // The next morning the office spreads it: the books cancel it and take the same money again, on the same shift.
  const again = { id: '3', amount: 140, method: 'cash', clientId: 'c-1', clientName: 'Cliente 1', at: new Date(at(33)), note: 'Repartido del recibo R-1.' };
  for (const undo of [
    // As `spreadHeld` marks it now…
    { id: 'void_1', amount: -140, reversalOf: '1', clientId: 'c-1', method: 'cash', at: new Date(at(33)), respread: true },
    // …and as the ones written before the mark existed say it, in their note.
    { id: 'void_1', amount: -140, reversalOf: '1', clientId: 'c-1', method: 'cash', at: new Date(at(33)),
      note: 'Se repartió en sus quincenas: el recibo R-1 se volvió a registrar.' },
  ]) {
    const report = shiftReport(shift, [held, other, undo, again]);
    assert.deepEqual([report.collected, report.cash, report.payments, report.clients, report.held], [215, 215, 2, 2, 0]);
    assert.deepEqual([report.cancelled, report.cancelledAmount], [0, 0], 'no money went back to anybody');
    assert.deepEqual(report.rows.map((row) => [row.id, row.cancelled]), [['2', false], ['3', false]], 'and the person is listed once');
    assert.deepEqual([report.expected, report.difference], [315, 0]);
  }

  // A cancellation that is a cancellation is still told.
  const real = { id: 'void_1', amount: -140, reversalOf: '1', clientId: 'c-1', method: 'cash', at: new Date(at(33)), note: 'Cancelación del recibo R-1.' };
  const report = shiftReport(shift, [held, other, real]);
  assert.deepEqual([report.collected, report.payments, report.cancelled, report.cancelledAmount], [75, 1, 1, 140]);
});

test('with no float and nothing counted, the drawer is what came in cash', () => {
  const report = shiftReport({ openedMs: at(8) }, [receipt('1', 100), receipt('2', 50, { method: 'transfer' })], { now: at(9) });
  assert.equal(report.float, null);
  assert.equal(report.expected, 100);
  assert.equal(report.counted, null);
  assert.equal(report.difference, null);
  assert.equal(report.open, true);
  assert.equal(report.lastsMs, 3600 * 1000);
});

test('an empty shift is zeros, not an error', () => {
  const report = shiftReport({ openedMs: at(8), closedMs: at(9) }, []);
  assert.equal(report.collected, 0);
  assert.equal(report.payments, 0);
  assert.equal(report.clients, 0);
  assert.deepEqual(report.byMethod, []);
  assert.equal(report.expected, 0);
  assert.equal(shiftReport(null, null, { now: 5 }).payments, 0);
});

test('a payment with no client on it counts by its name; an unknown way of paying is "other"', () => {
  const report = shiftReport({ openedMs: at(8), closedMs: at(9) }, [
    receipt('1', 10, { clientId: '', clientName: 'Juan Pérez' }),
    receipt('2', 10, { clientId: '', clientName: 'juan pérez ' }),
    receipt('3', 10, { clientId: '', clientName: 'Otra Persona', method: 'bitcoin', held: true }),
    receipt('4', 10, { method: undefined }),
  ]);
  assert.equal(report.clients, 3);
  assert.equal(report.held, 1);
  assert.deepEqual(report.byMethod.map((one) => [one.method, one.count]), [['cash', 3], ['other', 1]]);
});

test('breaks are counted from the journal, and one left open rests until the end', () => {
  const log = [
    { k: 'open', ms: at(8) },
    { k: 'lock', ms: at(10) }, { k: 'unlock', ms: at(10, 15) },
    { k: 'meals', what: 'Cambiar comidas', who: 'Ana · 2 comidas', ms: at(11) },
    { k: 'lock', ms: at(13) }, { k: 'unlock', ms: at(13, 30) },
    { k: 'lock', ms: at(16) },
  ];
  const report = shiftReport({ openedMs: at(8), closedMs: at(16, 10), log }, []);
  assert.equal(report.breaks, 3);
  assert.equal(report.breakMs, (15 + 30 + 10) * 60000);
  assert.deepEqual(report.actions.map((line) => line.k), ['meals']);
});

test('what a closed shift keeps is figures only', () => {
  const report = shiftReport({ openedMs: at(8), closedMs: at(9), float: 50, counted: 190 }, [receipt('1', 140)]);
  const kept = shiftTotals(report);
  assert.equal(kept.collected, 140);
  assert.equal(kept.clients, 1);
  assert.equal(kept.expected, 190);
  assert.equal(kept.difference, 0);
  assert.equal('rows' in kept, false);
  assert.doesNotThrow(() => JSON.stringify(kept));
});

test('how long something lasted, in words', () => {
  assert.equal(lasted(0), '0 min');
  assert.equal(lasted(45 * 60000), '45 min');
  assert.equal(lasted(8 * 3600000 + 5 * 60000), '8 h 05 min');
  assert.equal(lasted(-5), '0 min');
});

test('a line of the journal is short enough to keep hundreds', () => {
  const line = journalLine({ k: 'meals', what: 'x'.repeat(500), who: 'y'.repeat(500), ms: 7 });
  assert.equal(line.what.length, 120);
  assert.equal(line.who.length, 160);
  assert.equal(line.ms, 7);
  assert.ok(journalLine({ k: 'lock' }).ms > 0);
});

/* --- Whose PIN: the people who work the cajas, each with a number of their own --------- */

/** The kitchen's users, as stored: some work the cajas, some do not. */
const PEOPLE = [
  { id: 'p1', name: 'María  Pérez ', pin: '246810', active: true, caja: { enabled: true, cajaIds: [] } },
  { id: 'p2', name: 'Ana Gómez', pin: '135790', active: true, caja: { enabled: true, cajaIds: ['k3'] } },
  { id: 'p3', name: 'Lupe Cocina', pin: '7310', active: true },                                          // packs, does not work the cajas
  { id: 'p4', name: 'Zoe Baja', pin: '222222', active: false, caja: { enabled: true, cajaIds: [] } },    // stopped working here
  { id: 'p5', name: 'Sin Número', pin: '12', active: true, caja: { enabled: true, cajaIds: [] } },        // a number nobody could type
  { id: 'p6', name: 'Beto Corto', pin: '5566', active: true, caja: { enabled: true, cajaIds: [] } },
];

test('somebody opens every caja, or only the ones they were given', () => {
  assert.equal(opensCaja(PEOPLE[0], 'k1'), true);
  assert.equal(opensCaja(PEOPLE[0], 'a-caja-registered-next-year'), true);
  assert.equal(opensCaja(PEOPLE[1], 'k3'), true);
  assert.equal(opensCaja(PEOPLE[1], 'k1'), false);
  assert.equal(opensCaja(PEOPLE[2], 'k1'), false);
  assert.equal(opensCaja({ caja: { enabled: false, cajaIds: ['k1'] } }, 'k1'), false);
  assert.equal(opensCaja(null, 'k1'), false);
});

test('a caja\'s computer is told who opens it by a scramble of their number for that caja, never the number', () => {
  const k1 = cashiersFor('k1', PEOPLE, '410726');
  // By name; the one who stopped, the one who only packs, the one with no real number and the one of another caja are not there.
  assert.deepEqual(k1.map((one) => [one.id, one.name, one.len]), [['p6', 'Beto Corto', 4], ['p1', 'María Pérez', 6]]);
  assert.equal(k1[1].check, cajaCheck('k1', '246810'));
  assert.equal(JSON.stringify(k1).includes('246810'), false);
  assert.equal(JSON.stringify(k1).includes('5566'), false);
  // The same six digits are another scramble on another caja.
  const k3 = cashiersFor('k3', PEOPLE, '906235');
  assert.deepEqual(k3.map((one) => one.name), ['Ana Gómez', 'Beto Corto', 'María Pérez']);
  assert.notEqual(k3.find((one) => one.id === 'p1').check, k1[1].check);
  assert.deepEqual(cashiersFor('k1', [], '410726'), []);
  assert.deepEqual(cashiersFor('k1', null), []);
});

test('whose number was typed: a person\'s, the caja\'s own, or nobody\'s', () => {
  const key = { check: cajaCheck('k1', '410726'), len: 6, people: cashiersFor('k1', PEOPLE, '410726') };
  assert.deepEqual(whoOpens(key, 'k1', '246810'), { id: 'p1', name: 'María Pérez', hold: false });
  assert.deepEqual(whoOpens(key, 'k1', '5566'), { id: 'p6', name: 'Beto Corto', hold: false });
  assert.deepEqual(whoOpens(key, 'k1', '410726'), { id: '', name: '', hold: false });
  assert.equal(whoOpens(key, 'k1', '135790'), null, 'Ana only works another caja');
  assert.equal(whoOpens(key, 'k1', '222222'), null, 'Zoe stopped working here');
  assert.equal(whoOpens(key, 'k1', '2468'), null, 'part of a number is not a number');
  assert.equal(whoOpens(key, 'k1', '24681099'), null);
  assert.equal(whoOpens(key, 'k1', '12'), null);
  assert.equal(whoOpens(key, 'k1', ''), null);
  assert.equal(whoOpens(null, 'k1', '246810'), null);
  assert.equal(whoOpens(key, '', '246810'), null);
  // Her number on the keypad of another caja's computer is nobody's there.
  assert.equal(whoOpens(key, 'k2', '246810'), null);
  // A key from before people had numbers of their own: the caja's own still opens it.
  assert.deepEqual(whoOpens({ check: cajaCheck('k9', '2468'), len: 4 }, 'k9', '2468'), { id: '', name: '', hold: false });
  assert.equal(whoOpens({ len: 4 }, 'k9', '2468'), null, 'a key with no scramble opens with nothing');
});

test('were a person\'s number ever the caja\'s own too, it is the person who typed it', () => {
  const people = [{ id: 'p1', name: 'María', pin: '410726', active: true, caja: { enabled: true, cajaIds: [] } }];
  const key = { check: cajaCheck('k1', '410726'), len: 6, people: cashiersFor('k1', people, '410726') };
  assert.deepEqual(whoOpens(key, 'k1', '410726'), { id: 'p1', name: 'María', hold: false });
  assert.equal(sameNumberAs('k1', '410726', people).name, 'María');
  assert.equal(sameNumberAs('k1', '410727', people), null);
  assert.equal(sameNumberAs('k1', '', people), null);
  // …and not somebody who does not open that caja, or who stopped working here.
  assert.equal(sameNumberAs('k1', '135790', PEOPLE), null);
  assert.equal(sameNumberAs('k3', '135790', PEOPLE).name, 'Ana Gómez');
  assert.equal(sameNumberAs('k1', '222222', PEOPLE), null);
});

test('a number that begins somebody else\'s longer one waits for the tick', () => {
  // The caja's own four digits are the first four of María's six.
  const people = [
    { id: 'p1', name: 'María', pin: '975310', active: true, caja: { enabled: true, cajaIds: [] } },
    { id: 'p2', name: 'Ana', pin: '1357', active: true, caja: { enabled: true, cajaIds: [] } },
    { id: 'p3', name: 'Beto', pin: '135799', active: true, caja: { enabled: true, cajaIds: [] } },
  ];
  assert.equal(cajaPinHeld('k2', people, '9753'), true);
  assert.equal(cajaPinHeld('k2', people, '975310'), false, 'the same number is not the beginning of itself');
  assert.equal(cajaPinHeld('k2', people, '8642'), false);
  assert.equal(cajaPinHeld('k2', [], '9753'), false);
  const list = cashiersFor('k2', people, '9753');
  assert.deepEqual(list.map((one) => [one.name, one.hold === true]), [['Ana', true], ['Beto', false], ['María', false]]);
  const key = { check: cajaCheck('k2', '9753'), len: 4, hold: cajaPinHeld('k2', people, '9753'), people: list };
  assert.equal(whoOpens(key, 'k2', '9753').hold, true);
  assert.equal(whoOpens(key, 'k2', '975310').hold, false);
  assert.equal(whoOpens(key, 'k2', '1357').hold, true);
  // Somebody who stopped working here holds nobody back.
  assert.equal(cajaPinHeld('k2', [{ ...people[0], active: false }], '9753'), false);
  // Nor does somebody whose number no keypad takes: the computer is not told about them at all.
  const tooLong = [{ id: 'p9', name: 'Largo', pin: '975310246', active: true, caja: { enabled: true, cajaIds: [] } }];
  assert.deepEqual(cashiersFor('k2', tooLong, '9753'), []);
  assert.equal(cajaPinHeld('k2', tooLong, '9753'), false);
  assert.equal(sameNumberAs('k2', '975310246', tooLong), null);
});

test('how many digits the keypad waits for: every length a number of this caja has', () => {
  assert.deepEqual(pinLengths({ len: 6, people: cashiersFor('k1', PEOPLE, '410726') }), [4, 6]);
  assert.deepEqual(pinLengths({ len: 6, people: [] }), [6]);
  assert.deepEqual(pinLengths({ len: 4 }), [4], 'a key from before people had numbers of their own');
  assert.deepEqual(pinLengths({ len: 6, people: [{ len: 6 }, { len: 6 }, { len: 8 }] }), [6, 8]);
  assert.deepEqual(pinLengths({ len: 2, people: [{ len: 99 }, { len: 'x' }, null] }), [], 'lengths no number can have are not waited for');
  assert.deepEqual(pinLengths(null), []);
  assert.deepEqual(pinLengths({}), []);
});

test('the mark of what a computer holds changes when — and only when — what it should hold does', () => {
  const told = cashiersFor('k1', PEOPLE, '410726');
  const mark = cashiersMark(told, false);
  assert.match(mark, /^[0-9a-f]{24}$/);
  assert.equal(cashiersMark(cashiersFor('k1', [...PEOPLE].reverse(), '410726'), false), mark, 'the order they were read in does not matter');
  const renamed = PEOPLE.map((one) => (one.id === 'p1' ? { ...one, name: 'María P.' } : one));
  const renumbered = PEOPLE.map((one) => (one.id === 'p1' ? { ...one, pin: '975310' } : one));
  const gone = PEOPLE.filter((one) => one.id !== 'p6');
  for (const [why, people] of [['a new name', renamed], ['a new number', renumbered], ['somebody gone', gone]]) {
    assert.notEqual(cashiersMark(cashiersFor('k1', people, '410726'), false), mark, why);
  }
  assert.notEqual(cashiersMark(told, true), mark, 'the caja\'s own number now waits for the tick');
  // Somebody who does not work this caja changing is no news for it.
  assert.equal(cashiersMark(cashiersFor('k1', PEOPLE.map((one) => (one.id === 'p2' ? { ...one, pin: '999999' } : one)), '410726'), false), mark);
  assert.equal(JSON.stringify(mark).includes('246810'), false);
  // A key from before people had numbers of their own — or one written whole by a window still on that
  // version — holds nobody: the same as an empty list, and not what this caja should have.
  assert.equal(cashiersMark(undefined, false), cashiersMark([], false));
  assert.equal(cashiersMark(null), cashiersMark([], false));
  assert.equal(cashiersMark({ not: 'a list' }, false), cashiersMark([], false));
  assert.notEqual(cashiersMark(undefined, false), mark);
  // Read back from the database, a list is the list that was written.
  assert.equal(cashiersMark(JSON.parse(JSON.stringify(told)), false), mark);
});

test('a computer is told the same thing twice at most in five minutes — something new, at once', () => {
  const now = 1_000_000_000;
  const k1 = { id: 'k1', mark: 'aaa' };
  const behind = [k1, { id: 'k2', mark: 'bbb' }, { id: 'k3', mark: 'ccc' }];
  // Never told from here: all three, now.
  assert.deepEqual(cashiersDue(behind, new Map(), now), { due: behind, again: 0 });
  assert.deepEqual(cashiersDue([], new Map(), now), { due: [], again: 0 });
  assert.deepEqual(cashiersDue(null, null, now), { due: [], again: 0 });

  // Told once, and undone — a window left open on the last version: said again at once.
  const said = new Map();
  noteSaid(said, k1, now);
  assert.deepEqual(cashiersDue([k1], said, now + 2000), { due: [k1], again: 0 });
  noteSaid(said, k1, now + 2000);
  // Undone a second time: now it waits, until five minutes after the first.
  assert.deepEqual(cashiersDue([k1], said, now + 3000), { due: [], again: SAY_AGAIN_AFTER - 3000 });
  assert.deepEqual(cashiersDue([k1], said, now + SAY_AGAIN_AFTER - 1), { due: [], again: 1 });
  assert.deepEqual(cashiersDue([k1], said, now + SAY_AGAIN_AFTER), { due: [k1], again: 0 });
  // Something else to say — her number changed again — is not held back by any of that.
  assert.deepEqual(cashiersDue([{ id: 'k1', mark: 'new' }], said, now + 3000).due.length, 1);
  noteSaid(said, { id: 'k1', mark: 'new' }, now + 3000);
  assert.deepEqual(said.get('k1'), { mark: 'new', at: [now + 3000] }, 'and what was said before it is forgotten');
  // One computer waiting does not hold the others back; the wait is the shortest one.
  const some = new Map();
  noteSaid(some, behind[0], now - 240_000); noteSaid(some, behind[0], now - 200_000);
  noteSaid(some, behind[1], now - 100_000); noteSaid(some, behind[1], now - 50_000);
  assert.deepEqual(cashiersDue(behind, some, now), { due: [behind[2]], again: 60_000 });

  // At the pace of an argument between two windows — one answer every fifth of a second, for an hour —
  // that is two writes to a computer every five minutes, and not eighteen thousand.
  let writes = 0;
  const told = new Map();
  for (let at = now; at < now + 60 * 60 * 1000; at += 200) {
    for (const one of cashiersDue([k1], told, at).due) { noteSaid(told, one, at); writes += 1; }
  }
  assert.equal(writes, 24);
});

test('a line of the journal says who was at the counter — only when it was somebody', () => {
  assert.deepEqual(journalLine({ k: 'unlock', ms: 7, by: '  María   Pérez ' }), { k: 'unlock', what: '', who: '', ms: 7, by: 'María Pérez' });
  assert.equal('by' in journalLine({ k: 'lock', ms: 7 }), false);
  assert.equal('by' in journalLine({ k: 'lock', ms: 7, by: '   ' }), false);
  assert.equal(journalLine({ k: 'meals', ms: 7, by: 'x'.repeat(200) }).by.length, 60);
});

test('a shift says who had the drawer: who opened, who came back, who closed', () => {
  const shift = {
    openedMs: 1000, closedMs: 9000, closedBy: 'caja', openedByName: 'Luis Rápido', closedByName: 'María Pérez',
    log: [
      { k: 'open', ms: 1000, by: 'Luis Rápido' },
      { k: 'lock', ms: 2000, by: 'Luis Rápido' },
      { k: 'unlock', ms: 3000, by: 'María Pérez' },
      { k: 'meals', what: 'Cambiar comidas', who: '2 comidas · Carla', ms: 4000, by: 'María Pérez' },
      { k: 'lock', ms: 5000, by: 'María Pérez' },
      { k: 'unlock', ms: 6000, by: 'Ana Gómez' },
      { k: 'close', ms: 9000, by: 'María Pérez' },
    ],
  };
  const report = shiftReport(shift, []);
  assert.deepEqual(report.cashiers, ['Luis Rápido', 'María Pérez', 'Ana Gómez'], 'everybody, in the order they came to it');
  assert.equal(report.openedBy, 'Luis Rápido');
  assert.equal(report.closedBy, 'María Pérez');
  assert.equal(report.breaks, 2);
  // Opened and closed with the caja's own number: nobody in particular.
  const plain = shiftReport({ openedMs: 1000, closedMs: 9000, closedBy: 'caja', log: [{ k: 'open', ms: 1000 }, { k: 'close', ms: 9000 }] }, []);
  assert.deepEqual([plain.cashiers, plain.openedBy, plain.closedBy], [[], '', '']);
  // Closed from the office: the name there is the office's, not somebody at the counter.
  const fromOffice = shiftReport({ openedMs: 1000, closedMs: 9000, closedBy: 'office', closedByName: 'Alan Oficina', openedByName: 'Luis Rápido', log: [] }, []);
  assert.deepEqual([fromOffice.cashiers, fromOffice.closedBy], [['Luis Rápido'], '']);
});

