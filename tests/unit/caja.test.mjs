/** js/lib/caja.js — a caja's sign-in, its PIN, what it may do, and the arithmetic of a shift. */

import test from 'node:test';
import assert from 'node:assert/strict';

const {
  cajaLogin, isCajaEmail, isCajaPin, cajaCheck, restAfter, CAJA_ACTIONS, cajaAbilities, cajaCan,
  autoLockOf, msOf, shiftReport, shiftTotals, lasted, journalLine,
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
