/**
 * What `t()` puts right once a sentence has its numbers in it (js/lib/i18n.js):
 * «a la 1:05», not «a las 1:05» — and one full stop after «a.m.», not two.
 *
 * Sentences are written once, with a hole for the time; these two things
 * depend on what goes in the hole, so they are settled after it is filled.
 * A script that looked for «Salió a las» passed all day and failed between
 * one and two o'clock: that hour is in here, whatever time this is run at.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

const { t } = await import('../../js/lib/i18n.js');

test('one o\'clock is «la una»: «a la 1:08», in whatever sentence', () => {
  assert.equal(t('Salió a las {time}', { time: '1:08 a.m.' }), 'Salió a la 1:08 a.m.');
  assert.equal(t('Turno abierto desde las {time}', { time: '1:59 p.m.' }), 'Turno abierto desde la 1:59 p.m.');
  assert.equal(t('A las {time} se cerró el turno, y su reporte se mandó a imprimir.', { time: '1:00 a.m.' }),
    'A la 1:00 a.m. se cerró el turno, y su reporte se mandó a imprimir.');
});

test('every other hour keeps «las»: ten, eleven and twelve start with a one and are not one', () => {
  for (const time of ['2:08 a.m.', '9:40 a.m.', '10:15 a.m.', '11:59 p.m.', '12:00 p.m.']) {
    assert.equal(t('Salió a las {time}', { time }), `Salió a las ${time}`);
  }
});

test('a sentence that ends on «a.m.» ends with one full stop', () => {
  assert.equal(t('Terminó a las {time}.', { time: '11:40 a.m.' }), 'Terminó a las 11:40 a.m.');
  assert.equal(t('Terminó a las {time}.', { time: '1:40 p.m.' }), 'Terminó a la 1:40 p.m.');
});

test('and nothing else is touched', () => {
  assert.equal(t('Hoy no hay entregas en esta libreta.'), 'Hoy no hay entregas en esta libreta.');
  assert.equal(t('Las {n} paradas', { n: 1 }), 'Las 1 paradas');
});
