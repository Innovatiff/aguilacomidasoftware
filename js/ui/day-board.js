/**
 * Tablero de hoy — the kitchen's whiteboards, on the kitchen computer.
 *
 * Opened from the kitchen's menu, over it, and closed back to it. Three
 * numbers across the top — how many medias, how many completas, how many
 * comidas in all, each split by libreta — and under them one board per group,
 * the way the two whiteboards on the wall have them: a line for each thing
 * somebody cannot eat, and how many plates of each libreta go without it.
 *
 * **Every number carries its own label.** The first version was a table —
 * "Cerdo  —  1  1" under small grey column heads — and a table asks the reader
 * to look up and across to know what a number means. The whiteboard never did
 * that: it says "Cerdo: Monse 5, Clau 6", the name right beside the number. So
 * each line here reads the same way, as a sentence — "Sin cerdo · Libreta 1: 0
 * · Libreta 2: 1 · Total 1" — a zero is written as 0 rather than left blank,
 * each libreta keeps one colour everywhere on the screen, and tapping a line
 * shows who the people are, so a number can be checked rather than trusted.
 *
 * Nothing on it is typed in. Every number is counted from the clients each
 * time it is drawn (see js/lib/board.js), and it is drawn again whenever a
 * client changes — so the board on the screen is never a week behind the way
 * the one on the wall gets. It changes nothing; it is for reading.
 *
 * Laid out for the kitchen's screens, 1024 × 768 at the smallest: the three
 * numbers in one row, the two boards side by side, and the page scrolls when a
 * board is longer than the screen rather than shrinking the type.
 */

import { h, mount } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { posNote } from './pos-kit.js';
import { store, subscribe, activeClients, isReady } from '../data/store.js';
import { watchPacking, noteBoardSeen } from '../data/packing.js';
import { dayBoard, NO_LINE } from '../lib/board.js';
import { today, formatDayLong, capitalize } from '../lib/dates.js';
import { number, plural } from '../lib/format.js';
import { errorText } from '../firebase.js';
import { t } from '../lib/i18n.js';

/**
 * @param {object} [options]
 * @param {string} [options.by]  who is looking — written down with what the
 *   board said, so the menu can later say "desde que Lucía vio el tablero".
 */
export function openDayBoard({ by = '' } = {}) {
  const day = today();
  let setup = null;
  let failure = null;
  let open = true;
  // What was on screen, to write down as seen: once when the numbers first
  // show, and again on closing, since the board redraws while it is open.
  let shown = null;
  let noted = false;
  const note = () => {
    // Only about its own day. A board left open through the night is still
    // yesterday's when it is finally closed, and its "seen" written then
    // landed on top of this morning's — the one the menu compares with to say
    // «El tablero cambió».
    if (!shown || day !== today()) return;
    noteBoardSeen({ day, plates: shown.plates.total, plan: shown.plan }, by).catch(() => {});
  };
  // Lines somebody opened to see who is in them. Kept across redraws: the
  // board redraws when a client changes, and a line should not snap shut
  // under the finger that opened it.
  const opened = new Set();

  const body = h('div.pos__body');
  const exit = h('button.pos__exit', { type: 'button', onclick: () => close() },
    icon('x'), h('span', t('Cerrar')));
  const panel = h('div.pos.pos--board', {
    role: 'dialog', 'aria-modal': 'true', 'aria-label': t('Tablero de hoy'),
  },
  h('header.pos__bar',
    exit,
    h('span.pos__mark', icon('eagle')),
    h('span.pos__title', t('Tablero de hoy')),
    h('span.pos__day', capitalize(formatDayLong(day)))),
  body);

  const onKey = (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    close();
  };
  // Appended to the document rather than the page, so it would outlive a
  // route change — somebody switched off mid-morning is sent back to the
  // keypad, and the board has to go with the menu it was opened from.
  const onLeave = () => close();

  document.body.append(panel);
  document.addEventListener('keydown', onKey);
  window.addEventListener('hashchange', onLeave);

  const stops = [
    watchPacking((found) => { setup = found; paint(); },
      (error) => { failure = error; paint(); }),
    subscribe(() => paint()),
  ];
  exit.focus({ preventScroll: true });

  function close() {
    if (!open) return;
    open = false;
    note();
    stops.forEach((stop) => stop?.());
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('hashchange', onLeave);
    panel.remove();
  }

  function paint() {
    if (!open) return;
    // The day turned over with the board open (the store says so the minute
    // it happens): what it shows is yesterday's cooking under yesterday's
    // date, on the screen the cooks read first. It closes; the menu under it
    // is already today's.
    if (day !== today()) { close(); return; }
    // Kept where it was: the board is redrawn when a client changes, and a
    // redraw should not throw somebody back to the top of a long list.
    const kept = body.scrollTop;
    mount(body, h('div.pos__inner.dboard', content()));
    body.scrollTop = kept;
  }

  function content() {
    // Only what the board counts can stop it: the farms and the people. It
    // used to refuse over any listener that had failed — the chat inbox, the
    // receipts — with the count the cooks came for sitting right there.
    const broken = failure || store.errors.farms || store.errors.clients || null;
    if (broken) {
      return posNote(t('No se pudieron leer los clientes: {error}', { error: errorText(broken) }), 'bad');
    }
    if (!setup || !isReady()) return h('p.pos__hint', t('Contando…'));

    const board = dayBoard({
      lines: setup.lines, farms: store.farms, clients: activeClients(), day,
    });
    const [medias, completas] = board.kinds;
    shown = board;
    if (!noted) { noted = true; note(); }

    const adrift = board.outside;
    const adriftPlates = adrift.reduce((n, one) => n + one.plates, 0);
    const adriftWords = {
      people: plural(adrift.length, 'persona come', 'personas comen'),
      list: adrift.map((one) => `${one.name} (${[one.farmName, one.locationName].filter(Boolean).join(' · ') || t('sin farma')})`).join(', '),
      meals: plural(adriftPlates, 'comida', 'comidas'),
    };

    return [
      // Counted, and said in red: their food is in every number below, so it
      // gets cooked — but nobody packs it until their location is in a libreta.
      adrift.length
        ? posNote(adriftPlates === 1
          // One meal is «su comida», not «sus 1 comida».
          ? t('{people} hoy y no está en ninguna libreta: {list}. Su comida ya está en estas cuentas, en «Sin libreta», para que se cocine — pero nadie la va a empacar hasta que su ubicación entre a una libreta, desde Organizar libreta.', adriftWords)
          : adrift.length === 1
          ? t('{people} hoy y no está en ninguna libreta: {list}. Sus {meals} ya están en estas cuentas, en «Sin libreta», para que se cocinen — pero nadie las va a empacar hasta que su ubicación entre a una libreta, desde Organizar libreta.', adriftWords)
          : t('{people} hoy y no están en ninguna libreta: {list}. Sus {meals} ya están en estas cuentas, en «Sin libreta», para que se cocinen — pero nadie las va a empacar hasta que su ubicación entre a una libreta, desde Organizar libreta.', adriftWords), 'bad')
        : null,

      h('div.dboard__stats',
        stat({
          title: t('Medias'), note: t('todos: 1 o 2 comidas'),
          big: plural(medias.people.total, 'persona', 'personas'),
          tally: medias.people, lines: board.lines,
        }),
        stat({
          title: t('Completas'), note: t('solo los de 2 comidas'),
          big: plural(completas.people.total, 'persona', 'personas'),
          tally: completas.people, lines: board.lines,
          extra: completas.more
            ? (completas.more === 1
              ? t('Una de ellas lleva 3 comidas o más.')
              : t('{n} de ellas llevan 3 comidas o más.', { n: number(completas.more) }))
            : null,
        }),
        stat({
          title: t('Comidas'), note: t('para empacar hoy'),
          big: plural(board.plates.total, 'comida', 'comidas'),
          tally: board.plates, lines: board.lines, dark: true,
        })),

      board.kinds.map((kind) => whiteboard(kind, board.lines, opened)),

      h('p.dboard__foot',
        t('Cuenta a cada persona que come hoy, en su libreta —y en «Sin libreta» a quien todavía no está en ninguna—. Las medias son todos —los de una comida y los de dos—; las completas, solo los de dos comidas (o más). Por eso siempre hay más medias que completas. Lo que no pueden comer sale de su ficha: «No puede comer», y lo de sus preferencias que dice «sin».')),
    ];
  }

  return close;
}

/*
 * Each libreta keeps one colour on this screen — the dot beside its name on
 * the cards and on every line — so after the first look the eye goes to its
 * own libreta's numbers without reading the name.
 */
const tone = (lines, id) => (id === NO_LINE
  ? 'dot--none'
  : `dot--${Math.max(0, lines.findIndex((line) => line.id === id)) + 1}`);

/** "● Libreta 1: 2" — the libreta's name right beside its number. */
function perLine(lines, line, n) {
  return h(`span.dcount${n ? '' : '.is-zero'}`,
    h(`span.dot.${tone(lines, line.id)}`),
    h('span.dcount__name', `${line.name}:`),
    h('b.dcount__n', number(n || 0)));
}

/** One of the three numbers across the top, said in words, split by libreta. */
function stat({ title, note, big, tally, lines, extra, dark = false }) {
  return h(`div.dstat${dark ? '.dstat--dark' : ''}`,
    h('div.dstat__head',
      h('span.dstat__title', title),
      h('span.dstat__note', note)),
    h('div.dstat__n', big),
    h('div.dstat__lines', lines.map((line) => perLine(lines, line, tally.byLine[line.id]))),
    extra ? h('div.dstat__extra', extra) : null);
}

/**
 * One whiteboard: who in the group cannot eat what, a line per thing.
 *
 * Each line is a `<details>`: the line is what you read, and opening it shows
 * the names behind its numbers, libreta by libreta.
 */
function whiteboard(kind, lines, opened) {
  const word = kind.title.toLowerCase();
  const people = plural(kind.people.total, 'persona', 'personas');
  const one = kind.people.total === 1;
  const who = kind.id === 'medias'
    ? (one ? t('1 persona que lleva 1 o 2 comidas') : t('{people} que llevan 1 o 2 comidas', { people }))
    : (one ? t('1 persona que lleva 2 comidas o más') : t('{people} que llevan 2 comidas o más', { people }));

  return h(`section.dwb.dwb--${kind.id}`, { 'aria-label': kind.title },
    h('div.dwb__head',
      h('h3.dwb__title', kind.title),
      h('span.dwb__who', who)),

    !kind.people.total
      ? h('p.dwb__empty', t('Hoy no hay {kind}.', { kind: word }))
      : !kind.rows.length
        ? h('p.dwb__empty', t('Todas las {kind} pueden comer de todo.', { kind: word }))
        : [
          h('p.dwb__lead', t('Cuántas NO pueden comer'),
            h('span.dwb__tip', t('Toca una línea para ver quiénes son'))),
          h('div.dwb__lines', kind.rows.map((row) => {
            const key = `${kind.id}:${row.key}`;
            const line = h('details.dline', {
              open: opened.has(key),
              ontoggle: () => { if (line.open) opened.add(key); else opened.delete(key); },
            },
            h('summary.dline__sum',
              h('span.dline__what', h('span.dline__sin', t('Sin ')), lowerFirst(row.label)),
              h('span.dline__counts', lines.map((libreta) => perLine(lines, libreta, row.byLine[libreta.id]))),
              h('span.dline__total', h('span', t('Total')), h('b', number(row.total))),
              h('span.dline__more', icon('chevronD'))),
            h('div.dline__who', lines
              .filter((libreta) => (row.names?.[libreta.id] || []).length)
              .map((libreta) => h('div.dline__group',
                h(`span.dot.${tone(lines, libreta.id)}`),
                h('span.dline__groupname', `${libreta.name}:`),
                h('span', row.names[libreta.id].join(', '))))));
            return line;
          })),
        ]);
}

/** "Pollo" → "pollo", for "Sin pollo"; the rest of what was typed is kept. */
function lowerFirst(text) {
  const value = String(text || '');
  return value ? value[0].toLocaleLowerCase('es') + value.slice(1) : value;
}
