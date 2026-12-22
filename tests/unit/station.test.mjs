/**
 * js/data/station.js — what a caja may do on every screen it has, and what
 * it writes on its shift's journal from the ones that are not the counter.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

const {
  station, setStation, setStationHooks, allowed, journal, setActing, noteStation, stationStamp,
} = await import('../../js/data/station.js');
const { cajaAbilities, CAJA_ACTIONS } = await import('../../js/lib/caja.js');

/** A caja as its page hands it to the screens, and everything its journal was given. */
function asCaja(can = {}, shift = { id: 's1' }) {
  const written = [];
  setStationHooks({ note: (entry) => written.push(entry) });
  setStation({ caja: { id: 'k1', name: 'Caja 1', can: cajaAbilities(can) }, shift, who: null });
  setActing(false);
  return written;
}
function asOffice() {
  const written = [];
  setStationHooks({ note: (entry) => written.push(entry) });
  setStation({ caja: null, shift: null, who: null });
  setActing(false);
  return written;
}

test('in the office everything is allowed, whatever is asked about', () => {
  asOffice();
  for (const { key } of CAJA_ACTIONS) assert.equal(allowed(key), true, key);
  assert.equal(allowed('something nobody has heard of'), true);
  assert.equal(station.caja, null);
  assert.equal(stationStamp(), null);
});

test('on a caja, what the office switched off is off — and only that', () => {
  asCaja({ debt: false, balance: false, schedule: false });
  assert.equal(allowed('debt'), false);
  assert.equal(allowed('balance'), false);
  assert.equal(allowed('schedule'), false);
  for (const key of ['history', 'meals', 'week', 'cycle', 'diet', 'newFarm', 'newPlace', 'newClient', 'status', 'lastDay']) {
    assert.equal(allowed(key), true, key);
  }
});

test('a caja registered before a switch existed has it on: nothing is taken away by an update', () => {
  setStationHooks({});
  setStation({ caja: { id: 'k1', name: 'Caja 1', can: { debt: false } }, shift: { id: 's1' } });
  assert.equal(allowed('debt'), false);
  assert.equal(allowed('newClient'), true);
  assert.equal(allowed('schedule'), true);
  setStation({ caja: { id: 'k1', name: 'Caja 1' }, shift: { id: 's1' } });
  assert.equal(allowed('debt'), true);
});

test('the journal: nothing in the office, a line on a caja with a shift open', () => {
  const office = asOffice();
  journal({ k: 'debt', what: 'Agregar deuda', who: 'Deuda de $20.00 · Ana' });
  assert.deepEqual(office, []);

  const caja = asCaja();
  journal({ k: 'debt', what: 'Agregar deuda', who: 'Deuda de $20.00 · Ana' });
  assert.deepEqual(caja, [{ k: 'debt', what: 'Agregar deuda', who: 'Deuda de $20.00 · Ana' }]);
});

test('with no shift open there is no journal to write on', () => {
  const written = asCaja({}, null);
  journal({ k: 'status', what: 'Pausar o reactivar', who: 'En pausa · Ana' });
  assert.deepEqual(written, []);
});

test('while one of the counter\'s own actions runs, what the layers under it say is not written twice', () => {
  const written = asCaja();
  setActing(true);
  journal({ k: 'cambio', what: 'Comidas y días', who: 'Ana · Comidas al día: 1 → 2' });
  assert.deepEqual(written, []);
  // The action's own line goes straight to the journal, as it always did.
  noteStation({ k: 'meals', what: 'Cambiar comidas', who: '2 comidas al día · Ana' });
  assert.equal(written.length, 1);
  setActing(false);
  journal({ k: 'cambio', what: 'Notas', who: 'Ana · Notas: «» → «llega tarde»' });
  assert.equal(written.length, 2);
  assert.equal(written[1].k, 'cambio');
});

test('a journal that fails never stops the thing it describes', () => {
  setStationHooks({ note: () => { throw new Error('no internet'); } });
  setStation({ caja: { id: 'k1', name: 'Caja 1', can: {} }, shift: { id: 's1' } });
  setActing(false);
  assert.doesNotThrow(() => journal({ k: 'debt', what: 'Agregar deuda', who: 'x' }));
});

test('what a receipt taken here carries: the caja and the shift that is open on it', () => {
  asCaja({}, { id: 'turno9' });
  assert.deepEqual(stationStamp(), { cajaId: 'k1', cajaName: 'Caja 1', shiftId: 'turno9' });
  asCaja({}, null);
  assert.equal(stationStamp(), null);
});
