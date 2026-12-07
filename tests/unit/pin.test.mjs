/** js/lib/pin.js — the scramble of a PIN and a phone's activation code. */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const {
  sha256, courierCode, pinDigits, newPhoneCode, cleanPhoneCode, showPhoneCode, isPhoneCode, phoneLogin, CODE_LENGTH,
} = await import('../../js/lib/pin.js');

test('SHA-256 agrees with the reference implementation', () => {
  const truth = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
  for (const text of ['', 'abc', '1234', 'aguila-entregas:4821', 'ñandú ✓', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'x'.repeat(1000)]) {
    assert.equal(sha256(text), truth(text), JSON.stringify(text.slice(0, 20)));
  }
});

test('a PIN is scrambled the same way however it was typed', () => {
  assert.equal(courierCode('4821'), courierCode(' 48-21 '));
  assert.equal(courierCode(4821), courierCode('4821'));
  assert.equal(courierCode('4821').length, 64);
  assert.notEqual(courierCode('4821'), courierCode('4822'));
  assert.equal(courierCode(''), '');
  assert.equal(pinDigits('a1b2'), '12');
});

test('a phone code has eight characters nobody can misread', () => {
  for (let i = 0; i < 200; i += 1) {
    const code = newPhoneCode();
    assert.equal(code.length, CODE_LENGTH);
    assert.match(code, /^[ABCDEFGHJKMNPQRSTWXYZ23456789]{8}$/);
  }
  let n = 0;
  assert.equal(newPhoneCode(() => (n++ % 29) / 29), 'ABCDEFGH');
});

test('what is typed is tidied: case, dashes and spaces do not matter', () => {
  assert.equal(cleanPhoneCode('k7m2-x9qd'), 'K7M2X9QD');
  assert.equal(cleanPhoneCode(' K7M2 X9QD '), 'K7M2X9QD');
  assert.equal(showPhoneCode('k7m2x9qd'), 'K7M2-X9QD');
  assert.equal(showPhoneCode('k7m'), 'K7M');
  assert.equal(isPhoneCode('K7M2-X9QD'), true);
  assert.equal(isPhoneCode('K7M2'), false);
});

test('a code stands for one sign-in, always the same', () => {
  const a = phoneLogin('K7M2-X9QD');
  assert.equal(a.email, 'entregas.k7m2x9qd@aguilacocina.app');
  assert.match(a.password, /^EA-K7M2X9QD-[0-9a-f]{12}$/);
  assert.deepEqual(phoneLogin('k7m2x9qd'), a);
  assert.notEqual(phoneLogin('K7M2X9QE').password, a.password);
  assert.equal(phoneLogin('short'), null);
});

/* --- Which GPS reading is kept ---------------------------------------------------------------- */

const { isBetter } = await import('../../js/entregas/gps.js');

test('of two GPS readings the sharper wins; of two about as sharp, the newer', () => {
  const at = (acc, ms) => ({ lat: 42, lng: -82, acc, at: ms });
  assert.equal(isBetter(at(8, 1000), at(30, 0)), true, 'sharper');
  assert.equal(isBetter(at(30, 1000), at(8, 0)), false, 'rougher, a moment later');
  assert.equal(isBetter(at(9, 1000), at(8, 0)), false, 'about as sharp but not newer enough to matter');
  assert.equal(isBetter(at(9, 5000), at(8, 0)), true, 'about as sharp, and where the phone is now');
  assert.equal(isBetter(at(14, 5000), at(5, 0)), true, 'still a very good reading: the phone has moved on');
  assert.equal(isBetter(at(40, 9000), at(5, 0)), false, 'a rough reading never replaces a sharp one');
  assert.equal(isBetter(at(60, 9000), at(45, 0)), true, 'both rough: the newer, within half again');
});
