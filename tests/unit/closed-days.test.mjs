/** js/lib/closed-days.js — the days the kitchen is closed, and what a sticker says about them. */

import test from 'node:test';
import assert from 'node:assert/strict';

const {
  CLOSED_DAYS, NOTICE_AHEAD, closedAhead, closedNotice,
} = await import('../../js/lib/closed-days.js');

test('Christmas and New Year are on the list, as days', () => {
  assert.deepEqual(CLOSED_DAYS, ['2026-12-25', '2027-01-01']);
  for (const day of CLOSED_DAYS) assert.match(day, /^\d{4}-\d{2}-\d{2}$/);
});

test('the days before Christmas, a sticker says both', () => {
  for (const day of ['2026-12-12', '2026-12-22', '2026-12-23', '2026-12-24']) {
    assert.deepEqual(closedNotice(day), {
      head: 'NO HABRÁ SERVICIO',
      days: '25 DE DICIEMBRE Y 1 DE ENERO',
      line: 'NO HABRÁ SERVICIO: 25 DE DICIEMBRE Y 1 DE ENERO',
    }, day);
  }
});

test('once Christmas is here it says only the day still to come', () => {
  for (const day of ['2026-12-25', '2026-12-26', '2026-12-28', '2026-12-31']) {
    assert.deepEqual(closedNotice(day), {
      head: 'NO HABRÁ SERVICIO',
      days: 'EL 1 DE ENERO',
      line: 'NO HABRÁ SERVICIO EL 1 DE ENERO',
    }, day);
  }
});

test('and from the first of January it says nothing: nobody has to take it off', () => {
  for (const day of ['2027-01-01', '2027-01-02', '2027-01-15', '2027-06-01', '2027-12-24']) {
    assert.equal(closedNotice(day), null, day);
  }
});

test('a closed day is announced for three weeks, not all year', () => {
  assert.equal(NOTICE_AHEAD, 21);
  // Christmas is 21 days after the 4th; New Year, 21 after the 11th.
  assert.equal(closedNotice('2026-12-03'), null);
  assert.equal(closedNotice('2026-12-04').days, 'EL 25 DE DICIEMBRE');
  assert.equal(closedNotice('2026-12-10').days, 'EL 25 DE DICIEMBRE');
  assert.equal(closedNotice('2026-12-11').days, '25 DE DICIEMBRE Y 1 DE ENERO');
  assert.deepEqual(closedAhead('2026-12-11'), ['2026-12-25', '2027-01-01']);
  assert.deepEqual(closedAhead('2026-11-01'), []);
});

test('a list of the kitchen\'s own: in order, said once, three in a row with commas', () => {
  const closed = ['2027-04-02', '2027-03-29', '2027-04-02', 'no es un día', '', null, '2027-04-05'];
  assert.deepEqual(closedAhead('2027-03-20', closed), ['2027-03-29', '2027-04-02', '2027-04-05']);
  assert.deepEqual(closedNotice('2027-03-20', closed), {
    head: 'NO HABRÁ SERVICIO',
    days: '29 DE MARZO, 2 DE ABRIL Y 5 DE ABRIL',
    line: 'NO HABRÁ SERVICIO: 29 DE MARZO, 2 DE ABRIL Y 5 DE ABRIL',
  });
  // The day itself is not announced on its own stickers: that food is being served.
  assert.deepEqual(closedAhead('2027-03-29', closed), ['2027-04-02', '2027-04-05']);
});

test('a day that is not one says nothing, and breaks nothing', () => {
  for (const day of ['', null, undefined, 'mañana', '2026-12', 20261223]) {
    assert.deepEqual(closedAhead(day), []);
    assert.equal(closedNotice(day), null);
  }
});

test('every month has its name, in Spanish and in capitals', () => {
  const names = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];
  names.forEach((name, at) => {
    const month = String(at + 1).padStart(2, '0');
    assert.equal(closedNotice(`2027-${month}-01`, [`2027-${month}-09`]).days, `EL 9 DE ${name}`);
  });
});
