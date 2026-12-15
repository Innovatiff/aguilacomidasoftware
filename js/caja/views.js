/**
 * The screens a caja has of its own, before and around the counter's.
 *
 *   the door     nobody is signed in: the manager, once, with her account
 *   the setup    she is: which of the cajas is this computer
 *   the keypad   every morning, and every time it is locked: the caja's PIN
 *   the float    what the drawer starts with, when the office asks for it
 *
 * Each one covers the whole screen, above whatever is under it — which is the
 * point of the keypad: a locked caja shows nothing of the counter, and takes
 * no key that is not a digit of its PIN.
 *
 * They are drawn like the counter's own screens (css/pos.css), because that
 * is the machine they run on: big targets, hard edges, nothing that needs a
 * good panel to be read.
 */

import { h, mount } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { langSwitch } from '../ui/lang.js';
import { posMoney, posNote, posSummary } from '../ui/pos-kit.js';
import { versionShort } from '../version.js';
import { today, formatDayLong, formatTime, capitalize } from '../lib/dates.js';
import { PIN_SHORTEST, PIN_LONGEST, restAfter } from '../lib/caja.js';
import { pinMisses, setPinMisses } from './local.js';
import { t } from '../lib/i18n.js';

/* --- The frame every one of them stands in ------------------------------------- */

/** "Viernes 11 de diciembre · 8:02 a.m." — the bar's clock, kept going by `tick`. */
const nowWords = () => `${capitalize(formatDayLong(today(), { year: false }))} · ${formatTime(new Date())}`;

/** Puts the time right on every bar that is on screen. Called twice a minute. */
export function tick() {
  for (const el of document.querySelectorAll('.caja__clock')) el.textContent = nowWords();
}

function cover(kind, title, ...body) {
  const el = h(`div.pos.caja.caja--${kind}`,
    h('header.pos__bar',
      h('span.pos__mark', icon('eagle')),
      h('span.pos__title', title),
      h('span.pos__day.caja__clock', nowWords()),
      h('span.pos__ver', versionShort()),
      h('span.pos__lang', langSwitch({ short: true }))),
    h('div.pos__body', ...body));
  document.body.append(el);
  return el;
}

/* --- The door: the manager, once ------------------------------------------------- */

/**
 * @param {object} params
 * @param {string} [params.note]      why this computer is at the door again
 * @param {'warn'|'bad'|'info'} [params.tone]
 * @param {Function} params.onSubmit  async (email, password) — throws with words to show
 */
export function viewDoor({ note = '', tone = 'warn', onSubmit }) {
  const email = h('input.posfield', {
    id: 'caja-email', type: 'email', autocomplete: 'username', inputmode: 'email', spellcheck: 'false',
    placeholder: t('correo@ejemplo.com'),
  });
  const pass = h('input.posfield', {
    id: 'caja-pass', type: 'password', autocomplete: 'current-password', placeholder: t('Contraseña'),
  });
  const said = h('div.caja__said');
  const enter = h('button.posbtn.posbtn--go', { type: 'submit' }, icon('key'), h('span', t('Entrar')));

  let busy = false;
  const form = h('form.caja__form', {
    onsubmit: async (event) => {
      event.preventDefault();
      if (busy) return;
      if (!email.value.trim() || !pass.value) {
        mount(said, posNote(t('Escribe el correo y la contraseña de la oficina.'), 'bad'));
        return;
      }
      busy = true;
      enter.disabled = true;
      mount(enter, h('span.spinner'), h('span', t('Entrando…')));
      mount(said);
      try {
        await onSubmit(email.value, pass.value);
      } catch (error) {
        mount(said, posNote(error?.message || t('No se pudo entrar. Inténtalo de nuevo.'), 'bad'));
        pass.value = '';
        pass.focus();
      } finally {
        busy = false;
        enter.disabled = false;
        mount(enter, icon('key'), h('span', t('Entrar')));
      }
    },
  },
  h('label.poslabel', { for: 'caja-email' }, t('Correo de la oficina')), email,
  h('label.poslabel', { for: 'caja-pass' }, t('Contraseña')), pass,
  said, enter);

  const el = cover('door', t('Caja'),
    h('div.pos__inner.caja__card',
      h('span.caja__badge', icon('lock')),
      h('h2.pos__q', t('Activa esta caja')),
      h('p.pos__hint', t('La gerente entra una sola vez, con su correo y su contraseña de la oficina, para decir qué caja es esta computadora.')),
      note ? posNote(note, tone) : null,
      form,
      h('p.caja__small', t('Su cuenta no se queda aquí: en cuanto escoge la caja, esta computadora abre solo la caja, con el PIN que ella le puso.'))));

  queueMicrotask(() => email.focus({ preventScroll: true }));
  return { el, close: () => el.remove() };
}

/* --- The setup: which caja this computer is ---------------------------------------- */

/**
 * @param {object} params
 * @param {string} params.who        the manager's name or address
 * @param {Function} params.onPick   async (caja) — turns this computer into it
 * @param {Function} params.onCancel signs her out
 */
export function viewSetup({ who, onPick, onCancel }) {
  let cajas = null;
  let failure = null;
  let chosen = null;
  let busy = false;
  let said = '';
  const inner = h('div.pos__inner.caja__setup');
  const el = cover('setup', t('Caja'), inner);

  function draw() {
    if (chosen) { drawConfirm(); return; }
    const open = (cajas || []).filter((one) => one.active !== false);
    mount(inner,
      h('h2.pos__q', t('¿Qué caja es esta computadora?')),
      h('p.pos__hint', t('Entraste como {who}. Escoge la caja: tu cuenta no se queda en esta computadora.', { who })),
      failure
        ? posNote(failure, 'bad')
        : cajas === null
          ? posNote(t('Buscando las cajas…'), 'info')
          : open.length
            ? h(`div.postiles.postiles--${Math.min(3, Math.max(2, open.length))}`, open.map((one) => h('button.postile.postile--pick', {
                type: 'button', onclick: () => { chosen = one; said = ''; draw(); },
              },
              h('span.postile__ico', icon('cash')),
              h('span.postile__name', one.name),
              h('span.postile__sub', one.device?.email
                ? t('Ya está en otra computadora: se pasa a esta')
                : t('Libre')))))
            : posNote(t('Todavía no hay cajas registradas. Se registran en la oficina, en Cajas, cada una con su nombre y su PIN. Esta lista se actualiza sola.'), 'warn'),
      h('div.caja__row',
        h('button.posbtn', { type: 'button', onclick: onCancel }, icon('x'), h('span', t('Cancelar y salir')))));
  }

  function drawConfirm() {
    const go = h('button.posbtn.posbtn--done', {
      type: 'button',
      disabled: busy,
      onclick: async () => {
        if (busy) return;
        busy = true;
        said = '';
        draw();
        try {
          await onPick(chosen);
        } catch (error) {
          busy = false;
          said = error?.message || t('No se pudo activar. Inténtalo de nuevo.');
          draw();
        }
      },
    }, busy ? [h('span.spinner.spinner--light'), h('span', t('Preparando esta computadora…'))]
      : [icon('check'), h('span', t('Sí, es {name}', { name: chosen.name }))]);

    mount(inner,
      h('h2.pos__q', t('Esta computadora va a ser {name}', { name: chosen.name })),
      h('p.pos__hint', t('Desde ahora abre solo la caja, con el PIN de {name}. La oficina no se puede abrir aquí.', { name: chosen.name })),
      posSummary([
        [t('Caja'), chosen.name],
        [t('Se abre con'), t('El PIN que le pusiste en la oficina')],
        [t('Tu cuenta'), t('Sale de esta computadora al confirmar')],
      ]),
      chosen.device?.email
        ? posNote(t('{name} ya estaba en otra computadora. Esa deja de funcionar como caja en cuanto confirmes. Si cobró algo sin internet y todavía no lo ha subido, esos pagos se pierden: conéctala primero y espera a que suban.', { name: chosen.name }), 'warn')
        : null,
      said ? posNote(said, 'bad') : null,
      h('div.caja__row',
        h('button.posbtn', { type: 'button', disabled: busy, onclick: () => { chosen = null; draw(); } },
          icon('chevronL'), h('span', t('Atrás'))),
        go));
  }

  draw();
  return {
    el,
    /** The list from the office, or why it could not be read. */
    update({ list, problem }) {
      if (list !== undefined) cajas = list;
      if (problem !== undefined) failure = problem;
      // A caja removed in the office while it was being confirmed is not one any more.
      if (chosen && cajas && !cajas.some((one) => one.id === chosen.id) && !busy) chosen = null;
      else if (chosen && cajas) chosen = cajas.find((one) => one.id === chosen.id) || chosen;
      if (!busy) draw();
    },
    close: () => el.remove(),
  };
}

/* --- The keypad: every morning, and every break -------------------------------------- */

/**
 * @param {object} params
 * @param {Function} params.check    (digits) => whose number this is — `{ hold }`, for the
 *                                   caja's own or a person's — false when it is nobody's, or
 *                                   null while that cannot be told yet (the computer has not
 *                                   heard from the office): what was typed is kept, and asked
 *                                   again when it can. `hold` is a number that begins somebody
 *                                   else's longer one: it waits for the ✓ key
 * @param {Function} params.lengths  () => how many digits a number that opens it can have,
 *                                   shortest first — `[6]`, `[4, 6]` — or `[]` when not known
 * @param {Function} params.onOpen   (digits) — called once a right number is typed
 * @param {Function} [params.onReprint]  prints the last corte again
 */
export function viewKeypad({ check, lengths, onOpen, onReprint }) {
  let typed = '';
  let wrong = '';
  let shake = false;
  let ticker = null;
  let alive = true;
  let pending = false;      // a whole number was typed before it could be checked
  let words = { name: '', say: '', note: '', tone: 'ok', reprint: false, closed: false };

  const side = h('div.cajapin__side');
  const dots = h('div.cajapin__dots');
  const msg = h('div.cajapin__msg', { 'aria-live': 'polite' });
  const pad = h('div.poskeys.cajapin__keys');
  const el = cover('pin', t('Caja'),
    h('div.pos__inner.cajapin', side, h('div.cajapin__pad', dots, msg, pad)));

  const restingFor = () => Math.max(0, Math.ceil((pinMisses().until - Date.now()) / 1000));

  function drawSide() {
    mount(side,
      h(`span.caja__badge${words.closed ? '.caja__badge--off' : ''}`, icon(words.closed ? 'ban' : 'lock')),
      h('h2.cajapin__name', words.name || t('Caja')),
      h('p.cajapin__say', words.say),
      words.note ? posNote(words.note, words.tone) : null,
      words.reprint && onReprint
        ? h('button.posbtn.cajapin__again', { type: 'button', onclick: (event) => { onReprint(); event.currentTarget.blur(); } },
            icon('printer'), h('span', t('Imprimir otra vez el último corte')))
        : null);
  }

  function drawPad() {
    const wait = restingFor();
    clearInterval(ticker);
    if (wait) ticker = setInterval(() => { if (alive) drawPad(); }, 1000);
    const off = !!wait || words.closed;

    const known = lengths();
    const slots = Math.max(known.length ? known[known.length - 1] : PIN_SHORTEST, typed.length);
    mount(dots, Array.from({ length: slots }, (unused, i) => h(`span.cajapin__dot${i < typed.length ? '.is-on' : ''}`)));
    dots.classList.toggle('is-wrong', shake);

    mount(msg, wait
      ? (wait === 1 ? t('Demasiados intentos. Espera 1 segundo.') : t('Demasiados intentos. Espera {n} segundos.', { n: wait }))
      : wrong);
    msg.classList.toggle('is-bad', !!wait || !!wrong);

    const key = (label, action, extra = '', name = '') => h(`button.poskey${extra}`, {
      type: 'button', disabled: off, ...(name ? { 'aria-label': name } : {}),
      onclick: (event) => { action(); event.currentTarget.blur(); },
    }, label);
    mount(pad,
      ...['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => key(digit, () => press(digit))),
      key('←', rub, '.poskey--wipe', t('Borrar')),
      key('0', () => press('0')),
      key(icon('check'), attempt, '.poskey--go', t('Entrar')));
  }

  function success() {
    const digits = typed;
    setPinMisses(null);
    typed = '';
    wrong = '';
    onOpen(digits);
  }

  function miss() {
    const count = pinMisses().count + 1;
    const rest = restAfter(count);
    setPinMisses({ count, until: rest ? Date.now() + rest * 1000 : 0 });
    typed = '';
    wrong = t('Ese no es el PIN de esta caja.');
    shake = true;
    drawPad();
    setTimeout(() => { shake = false; if (alive) dots.classList.remove('is-wrong'); }, 450);
  }

  function attempt() {
    if (restingFor() || words.closed || typed.length < PIN_SHORTEST) return;
    const answer = check(typed);
    // Not known yet: neither right nor wrong. It waits with what was typed.
    if (answer === null) { pending = true; return; }
    pending = false;
    if (answer) success(); else miss();
  }

  /**
   * Tries by itself the moment the number could be whole: nobody should have
   * to look for a tick.
   *
   * A caja's own number and each person's can be of different lengths. At
   * the longest of them what was typed is either a number or wrong. Before
   * that, at a length some number has, it opens if it is one — unless that
   * number begins somebody else's longer one, which waits for the tick. With
   * the lengths not known yet it opens as soon as what is typed is right, and
   * only calls it wrong when asked to or when it cannot grow.
   */
  function tryNow() {
    const known = lengths();
    const longest = known.length ? known[known.length - 1] : PIN_LONGEST;
    if (typed.length >= longest) { attempt(); return; }
    if (typed.length < PIN_SHORTEST || (known.length && !known.includes(typed.length))) return;
    const answer = check(typed);
    if (answer && !answer.hold) success();
  }

  function press(digit) {
    if (restingFor() || words.closed) return;
    wrong = '';
    typed = (typed + digit).slice(0, PIN_LONGEST);
    drawPad();
    tryNow();
  }

  function rub() {
    typed = typed.slice(0, -1);
    wrong = '';
    pending = false;
    drawPad();
  }

  /*
   * Every key, before anything under this screen hears it. A locked caja has
   * the counter's screen behind it, and that screen listens to the keyboard —
   * digits go to its money keypad, Enter to its next button. None of that
   * while this is up: the keys are this keypad's or nobody's.
   */
  const onKey = (event) => {
    if (!el.isConnected) return;
    event.stopPropagation();
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (/^\d$/.test(event.key)) press(event.key);
    else if (event.key === 'Backspace') rub();
    else if (event.key === 'Enter') attempt();
    else if (event.key === 'Escape' || event.key === 'Delete') { typed = ''; wrong = ''; drawPad(); }
    else if (event.key === 'Tab') {
      // Tab goes round this keypad's own buttons and nowhere else: it is the
      // key that used to walk out of here onto the counter underneath.
      const stops = [...el.querySelectorAll('button, [href], input, select, [tabindex]:not([tabindex="-1"])')]
        .filter((one) => !one.disabled && one.getClientRects().length);
      const at = stops.indexOf(document.activeElement);
      const to = event.shiftKey
        ? (at <= 0 ? stops.length - 1 : at - 1)
        : (at === -1 || at === stops.length - 1 ? 0 : at + 1);
      stops[to]?.focus();
    // Any other key is its own business only on something of this keypad's.
    } else if (el.contains(event.target)) return;
    event.preventDefault();
  };
  window.addEventListener('keydown', onKey, true);

  drawSide();
  drawPad();

  return {
    el,
    /** What it says: whose caja, why it is asking, a note under it. */
    update(next) {
      words = { ...words, ...next };
      if (words.closed) { typed = ''; pending = false; }
      drawSide();
      drawPad();
      // Something changed — the office's word may have arrived: a number
      // typed before it could be checked is checked now. One somebody had
      // already pressed the tick on is tried as that: right or wrong.
      if (pending) attempt();
      else if (typed.length >= PIN_SHORTEST) tryNow();
    },
    close() {
      alive = false;
      clearInterval(ticker);
      window.removeEventListener('keydown', onKey, true);
      el.remove();
    },
  };
}

/* --- The float: what the drawer starts with ------------------------------------------ */

/**
 * @param {object} params
 * @param {string} params.name      the caja's
 * @param {Function} params.onOpen  (amount) — opens the shift with it
 * @param {Function} params.onBack  back to the keypad
 */
export function viewFloat({ name, onOpen, onBack }) {
  let amount = 0;
  const el = cover('float', name || t('Caja'),
    h('div.pos__inner',
      h('h2.pos__q', t('¿Con cuánto dinero empieza la caja?')),
      h('p.pos__hint', t('El fondo para dar cambio. Si empieza vacía, déjalo en cero.')),
      posMoney({ value: '', onChange: (value) => { amount = value; } })),
    h('div.pos__foot',
      h('button.posbtn', { type: 'button', onclick: onBack }, icon('chevronL'), h('span', t('Atrás'))),
      h('div.pos__next', h('button.posbtn.posbtn--done', {
        type: 'button', onclick: () => onOpen(amount),
      }, icon('check'), h('span', t('Abrir turno'))))));
  return { el, close: () => el.remove() };
}

/* --- Waiting, with a reason ------------------------------------------------------------ */

/** A screen that only says something: no signal yet, or a step that is the office's. */
export function viewNotice({ title, text, action = null }) {
  const el = cover('notice', t('Caja'),
    h('div.pos__inner.caja__card',
      h('span.caja__badge', icon('info')),
      h('h2.pos__q', title),
      h('p.pos__hint', text),
      action
        ? h('div.caja__row', h('button.posbtn.posbtn--go', { type: 'button', onclick: action.onClick },
            icon(action.icon || 'refresh'), h('span', action.label)))
        : null));
  return { el, close: () => el.remove() };
}
