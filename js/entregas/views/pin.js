/**
 * «¿Quién entrega?» — the keypad.
 *
 * The phone is already a delivery phone; this decides *whose hands it is in*.
 * The number is the same one that person types in the kitchen. It opens the
 * libreta the office gave them and no other, and puts their name on every
 * stop they hand over.
 *
 * The phone never holds the list of numbers. It scrambles what was typed and
 * asks the database for the person published under that scramble
 * (`findCourier`): a wrong number is simply nobody. Five wrong ones in a row
 * and the keypad rests for half a minute, then for longer — a found phone is
 * not a thing to sit guessing at.
 */

import { h, mount } from '../../lib/dom.js';
import { icon } from '../../lib/icons.js';
import { alert } from '../../ui/kit.js';
import { frame, barButton } from '../frame.js';
import { findCourier } from '../../data/delivery.js';
import { sit, pinMisses, setPinMisses } from '../local.js';
import { openMenu } from './menu.js';
import { today } from '../../lib/dates.js';
import { t } from '../../lib/i18n.js';

const SHORTEST = 4;
const LONGEST = 8;
/** Wrong numbers in a row before the keypad rests. */
const TRIES = 5;

/** @param {object} params  `{ onIn }` — called with the courier once the number is somebody's */
export function viewPin({ onIn } = {}) {
  let typed = '';
  let checking = false;
  let owed = null;           // a check asked for while another was on its way: { final }
  let problem = '';
  let shake = false;
  let pause = null;
  let ticker = null;
  let alive = true;

  const body = h('div.ent-pin');

  const lockedFor = () => Math.max(0, Math.ceil((pinMisses().until - Date.now()) / 1000));

  function miss() {
    const state = pinMisses();
    const count = state.count + 1;
    // Half a minute after the fifth, then double each time, up to ten minutes.
    const rest = count >= TRIES ? Math.min(600, 30 * 2 ** Math.floor((count - TRIES) / TRIES)) : 0;
    setPinMisses({ count, until: rest && count % TRIES === 0 ? Date.now() + rest * 1000 : state.until });
    typed = '';
    shake = true;
    problem = t('Ese PIN no es de nadie que entregue. Inténtalo otra vez.');
    draw();
    setTimeout(() => { shake = false; if (alive) draw(); }, 450);
  }

  async function check(final) {
    if (typed.length < SHORTEST || lockedFor()) return;
    // One at a time — and one asked for meanwhile is not forgotten. With a
    // weak signal the fifth digit of a PIN arrived while the first four were
    // still being looked up; that check was dropped, the answer about four
    // digits was thrown away as stale, and five lit dots sat there doing
    // nothing until the tick was pressed again.
    if (checking) { owed = { final: !!final || !!owed?.final }; return; }
    const asked = typed;
    checking = true;
    try {
      const courier = await findCourier(asked);
      if (!alive || asked !== typed) return;
      if (courier) {
        setPinMisses({ count: 0, until: 0 });
        sit(courier, today());
        onIn?.(courier);
        return;
      }
      // Not somebody's yet: more digits may be coming. Only a number that is
      // complete — as long as one can be, or sent with the tick — is wrong.
      if (final || asked.length >= LONGEST) miss();
    } catch (error) {
      if (!alive) return;
      problem = error?.code === 'permission-denied'
        ? t('Este teléfono ya no está activado para entregas. Pide un código nuevo en la oficina.')
        : t('Sin conexión: no se puede comprobar el PIN. Busca señal e inténtalo otra vez.');
      typed = '';
      draw();
    } finally {
      checking = false;
      const next = owed;
      owed = null;
      if (next && alive && typed.length >= SHORTEST && !lockedFor()) check(next.final);
    }
  }

  function press(digit) {
    if (lockedFor()) return;
    problem = '';
    typed = (typed + digit).slice(0, LONGEST);
    draw();
    clearTimeout(pause);
    // A beat after the last digit, so a five-digit number is not asked about
    // at four and then again at five.
    if (typed.length >= SHORTEST) pause = setTimeout(() => check(false), typed.length >= LONGEST ? 0 : 320);
  }

  function rub() {
    clearTimeout(pause);
    typed = typed.slice(0, -1);
    problem = '';
    draw();
  }

  function draw() {
    const wait = lockedFor();
    clearInterval(ticker);
    if (wait) ticker = setInterval(() => { if (alive) draw(); }, 1000);

    const key = (label, onClick, extra = '', name = '') => h(`button.ent-key${extra}`, {
      type: 'button', disabled: !!wait, onclick: onClick, ...(name ? { 'aria-label': name } : {}),
    }, label);

    mount(body,
      // The question, on the dark of the bar: it is the first thing read, from arm's length.
      h('div.ent-pin__hero',
        h('span.ent-pin__ico', icon('lock')),
        h('h1.ent-pin__h', t('¿Quién entrega?')),
        h('p.ent-pin__p', t('Escribe tu PIN, el mismo de la cocina.')),
        h(`div.ent-dots${shake ? '.is-wrong' : ''}`, Array.from({ length: Math.max(SHORTEST, typed.length) },
          (unused, i) => h(`span.ent-dot${i < typed.length ? '.is-on' : ''}`)))),
      h('div.ent-pin__keys',
        // One height whether it says something or not: the keys do not move under the thumb.
        h('div.ent-pin__say', wait
          ? alert(wait === 1 ? t('Demasiados intentos. Espera 1 segundo.') : t('Demasiados intentos. Espera {n} segundos.', { n: wait }), 'warn')
          : (problem ? alert(problem, 'bad') : null)),
        h('div.ent-pad',
          ['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => key(digit, () => press(digit))),
          key(icon('arrowLeft'), rub, '.ent-key--soft', t('Borrar')),
          key('0', () => press('0')),
          key(icon('check'), () => { clearTimeout(pause); check(true); }, '.ent-key--go', t('Entrar')))));
  }

  const onKey = (event) => {
    if (document.querySelector('.scrim:not(.scrim--closing)')) return;
    if (/^\d$/.test(event.key)) press(event.key);
    else if (event.key === 'Backspace') rub();
    else if (event.key === 'Enter') { clearTimeout(pause); check(true); }
  };
  document.addEventListener('keydown', onKey);

  frame({
    title: t('El Águila · Entregas'),
    actions: [barButton('more', { label: t('Este teléfono'), onClick: () => openMenu() })],
    body,
  });
  draw();

  return () => {
    alive = false;
    clearTimeout(pause);
    clearInterval(ticker);
    document.removeEventListener('keydown', onKey);
  };
}
