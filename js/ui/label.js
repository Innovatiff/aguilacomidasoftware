/**
 * The sticker that goes on a container.
 *
 * 100 × 50 mm, and it is read at arm's length by somebody moving: a 32mm QR on
 * the left, and on the right a column that answers, in this order, whose food
 * this is, where it goes, what they asked for, and what the kitchen wanted to
 * say about it.
 *
 * **No allergies on here.** They are on the packing screen, in red, where a
 * person reads them while the food is still open. A sticker is closed with the
 * lid and travels; an allergy printed on the outside of a container is a
 * medical fact about somebody, stuck to a box, riding in a van.
 *
 * The name is set as large as it fits and shrunk until it stops wrapping,
 * which is a thing only the browser can decide — so the sheet is measured
 * after it is in the document and before the printer is asked for. That is why
 * `#print-root` is parked off the screen instead of being `display: none`: a
 * subtree with no layout has no measurements to take.
 *
 * **A day the kitchen is closed is said on every sticker** for the weeks
 * before it (js/lib/closed-days.js): a box of its own, in Spanish, and the one
 * thing on a sticker that is never cut — see `noticeBox` and `fitNotice`.
 */

import { h, svg } from '../lib/dom.js';
import { qrMatrix } from '../lib/qr.js';
import { formatDayShort } from '../lib/dates.js';
import { plural } from '../lib/format.js';
import { t } from '../lib/i18n.js';
import { closedNotice } from '../lib/closed-days.js';

/* --- The QR ----------------------------------------------------------------- */

/**
 * The code as one SVG path: a rectangle per dark module, drawn on a grid four
 * modules bigger than the code on every side.
 *
 * The four modules are not decoration — without that margin of white a reader
 * cannot tell where the code ends, and a label printed right up to its own
 * border scans about half the time. They are inside the 32mm, so the square on
 * the paper is 32mm including its quiet edge.
 */
export function qrSvg(text, { mm = 32 } = {}) {
  const { size, modules } = qrMatrix(text);
  const quiet = 4;
  const span = size + quiet * 2;

  const parts = [];
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (modules[y][x]) parts.push(`M${x + quiet} ${y + quiet}h1v1h-1z`);
    }
  }

  return svg(`<svg class="lbl__qr" viewBox="0 0 ${span} ${span}"
    width="${mm}mm" height="${mm}mm" shape-rendering="crispEdges"
    xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <rect width="${span}" height="${span}" fill="#fff"/>
    <path d="${parts.join('')}" fill="#000"/>
  </svg>`);
}

/** Where the QR sends somebody: their own app, on the page that installs it. */
export function installUrl(appUrl, email) {
  const base = String(appUrl || '').trim().replace(/[#/]+$/, '');
  if (!base) return '';
  // The address goes in the fragment, which browsers never send to a server:
  // whoever hosts the app cannot end up with a log of who was handed which
  // container, and neither can anybody in between.
  const who = String(email || '').trim();
  return `${base}/#/instalar${who ? `?e=${encodeURIComponent(who)}` : ''}`;
}

/* --- The sticker ------------------------------------------------------------ */

const upper = (value) => String(value || '').trim().toUpperCase();

/** "02 OCT": the footer's day always takes two digits, so every label reads alike. */
function footerDay(day) {
  // "2 oct" in Spanish, "Oct 2" in English: the number and the month, in
  // whichever order the screen's language says them.
  const parts = formatDayShort(day).split(' ');
  const date = parts.find((part) => /^\d+$/.test(part)) || '';
  const month = parts.find((part) => !/^\d+$/.test(part)) || '';
  return t('{date} {month}', { date: date.padStart(2, '0'), month: upper(month) });
}

/**
 * "R1" for Libreta 1: the number in the libreta's name — or, renamed to a
 * word ("Norte"), the one it was made with, so two libretas never print the
 * same route.
 */
const routeOf = (lineName, lineId) => String(lineName || '').match(/\d+/)?.[0]
  || String(lineId || '').match(/\d+/)?.[0] || '1';

/** "Sentence case": the kitchen types in whatever case it likes. */
function sentence(value) {
  const text = String(value || '').trim().replace(/\s+/g, ' ');
  if (!text) return '';
  return text[0].toUpperCase() + text.slice(1);
}

/**
 * The box that says the kitchen is closed on a day soon, or nothing when no
 * such day is ahead of the one the sticker is for.
 *
 * Two lines — what, and when — wherever a sticker has white for them: in the
 * column of a person's, above the day; beside El Águila on a bag's. A bag
 * packed by hand has no such white, and there it is one line (`line`) across
 * the sticker, under the names.
 */
function noticeBox(day, { line = false } = {}) {
  try {
    const notice = closedNotice(day);
    if (!notice) return null;
    return line
      ? h('div.lbl__notice.lbl__notice--line', h('div.ntc__line', notice.line))
      : h('div.lbl__notice',
        h('div.ntc__head', notice.head),
        h('div.ntc__days', notice.days));
  } catch {
    // Nothing of the notice's may stop a sticker: one without it is still
    // somebody's name on their food, and one that never came out is not.
    return null;
  }
}

/** `.lbl--noticed`, on a sticker that carries one: its lines are measured against the height as well. */
const noticed = (notice) => (notice ? '.lbl--noticed' : '');

/**
 * @param {object} spec
 * @param {object} spec.client      the person this container is for
 * @param {string} spec.farmName
 * @param {string} spec.placeName   the house, block or greenhouse
 * @param {string} spec.day         'YYYY-MM-DD'
 * @param {string} spec.lineName    which libreta, for the "R1" in the footer
 * @param {string} [spec.lineId]    its id, for the number when the name has none
 * @param {number} spec.sequence    their position in that libreta, from 1
 * @param {string} spec.appUrl      where the QR points
 * @param {{ at: number, of: number }} [spec.copy]  which of their containers,
 *   for somebody who takes two comidas and so gets two stickers
 */
export function labelSheet({
  client, farmName, placeName, day, lineName, lineId, sequence, appUrl, copy,
}) {
  const preferences = (client?.preferencias || []).filter(Boolean).map(upper);
  // Today's note wins over the standing one, and disappears with the day.
  const note = sentence(noteFor(client, day));
  const route = routeOf(lineName, lineId);
  const where = [farmName, placeName].filter(Boolean).map(upper).join(' · ');

  const url = installUrl(appUrl, client?.email);
  // In the white there always is between their note and the day: nothing
  // else on the sticker moves for it.
  const notice = noticeBox(day);

  return h(`div.lbl${noticed(notice)}`,
    url ? qrSvg(url) : h('div.lbl__qr.lbl__qr--none'),

    h('div.lbl__col',
      h('div.lbl__name', upper(client?.name)),
      h('div.lbl__rule'),
      h('div.lbl__where', where),
      preferences.length ? h('div.lbl__pref', preferences.join(' · ')) : null,
      note ? h('div.lbl__note', note) : null,
      notice,
      h('div.lbl__foot',
        `${footerDay(day)} · R${route} · ${String(sequence).padStart(3, '0')}`
        + `${copy?.of > 1 ? ` · ${copy.at}/${copy.of}` : ''}`)));
}

/* --- The bag ---------------------------------------------------------------- */

/** Whose bag it is, across the top of every bag's sticker. */
const BRAND = 'EL ÁGUILA';

/**
 * The sticker that goes on a bag: the farm and the house, and nothing else.
 *
 * A bag holds four people's containers, all for the same house, and each
 * container already has its own sticker with the person's name on it. This
 * one is for whoever carries the bag, and it answers one question — where it
 * goes — as large as the paper allows: the farm, the ubicación under it, and
 * above both, smaller, whose bag it is — El Águila. The day and the libreta
 * run small along the bottom, as on every other sticker, so yesterday's bag is
 * not mistaken for today's.
 *
 * @param {object} spec
 * @param {string} spec.farmName
 * @param {string} [spec.placeName]  the house, block or greenhouse; without
 *   one the bag says only the farm
 * @param {string} spec.day          'YYYY-MM-DD'
 * @param {string} spec.lineName     which libreta, for the "R1"
 */
export function placeSheet({
  farmName, placeName, day, lineName, lineId,
}) {
  const place = upper(placeName);
  // Beside El Águila, in the white to its right: a strip of its own across
  // the sticker would be taken out of the farm's height, and the farm is what
  // a bag's sticker is for.
  const notice = noticeBox(day);
  return h(`div.lbl.lbl--place${noticed(notice)}`,
    h('div.place__body',
      notice
        ? h('div.place__top', h('div.place__brand', BRAND), notice)
        : h('div.place__brand', BRAND),
      h('div.place__farm', upper(farmName)),
      place ? h('div.lbl__rule') : null,
      place ? h('div.place__where', place) : null),
    h('div.place__foot', `${footerDay(day)} · R${routeOf(lineName, lineId)}`));
}

/**
 * A bag packed by hand: the farm, the house — or houses — and the people the
 * packer says went in it, with ×2 beside whoever takes two, and along the
 * bottom how many people and containers that makes, which is what whoever
 * closes the bag counts against.
 *
 * Most bags are the libreta's: four people of one house, labelled by
 * `placeSheet`. This is for the ones that are not — two people's food in a
 * bag, or three, because that is how it fitted or how the van is going.
 *
 * @param {object} spec
 * @param {string} spec.farmName
 * @param {string[]} [spec.placeNames]  the houses of the people in it, in order
 * @param {{ name: string, plates: number }[]} spec.people
 * @param {string} spec.day          'YYYY-MM-DD'
 * @param {string} spec.lineName     which libreta, for the "R1"
 */
export function specialSheet({
  farmName, placeNames = [], people = [], day, lineName, lineId,
}) {
  const places = placeNames.map(upper).filter(Boolean);
  const plates = people.reduce((sum, one) => sum + (Number(one.plates) || 0), 0);
  const notice = noticeBox(day, { line: true });
  return h(`div.lbl.lbl--place.lbl--special${noticed(notice)}`,
    h('div.place__brand', BRAND),
    h('div.place__farm', upper(farmName)),
    places.length ? h('div.place__where', places.join(' · ')) : null,
    h('div.lbl__rule'),
    h('div.place__names', people.map((one) => h('div.place__who',
      h('span.place__name', String(one.name || '').trim().replace(/\s+/g, ' ')),
      one.plates > 1 ? h('b.place__x', `×${one.plates}`) : null))),
    notice,
    h('div.place__foot',
      h('span', `${footerDay(day)} · R${routeOf(lineName, lineId)}`),
      h('b', `${plural(people.length, 'persona', 'personas')} · ${plural(plates, 'comida', 'comidas')}`)));
}

/**
 * The line at the bottom of the sticker: today's note if the kitchen wrote one
 * this morning, otherwise the standing one on their file.
 *
 * Today's note carries the day it was written for, so it expires by itself. A
 * field that has to be cleared by somebody is a field that says "doble
 * tortilla" for a week.
 */
export function noteFor(client, day) {
  const today = String(client?.notaDelDia || '').trim();
  if (today && client?.notaDelDiaOn === day) return today;
  return String(client?.notes || '').trim();
}

/* --- Making it fit ---------------------------------------------------------- */

/**
 * Shrinks a line until it stops overflowing its column.
 *
 * Steps down in quarter-millimetres and stops at `min`, where the line is cut
 * off with an ellipsis instead. The floor is the point: measured, a name like
 * "María Guadalupe Hernández de la Torre" shrank all the way down and came out
 * the same size as the farm underneath it — a complete name nobody can read
 * across a kitchen, which is worse than "MARÍA GUADALUPE HERN…" set large. The
 * name's floor is above the preferences' ceiling, so it is always the biggest
 * thing on the sticker no matter whose it is.
 *
 * @returns {number} the size it settled on, in millimetres
 */
function fitLine(el, { max, min, step = 0.25 }) {
  if (!el) return 0;
  let size = max;
  el.style.fontSize = `${size}mm`;
  // A guard, not a condition: this converges, and an infinite loop here would
  // hang the machine at the moment somebody is waiting for a label.
  for (let guard = 0; guard < 80 && size > min; guard += 1) {
    if (el.scrollWidth <= el.clientWidth + 1) break;
    size = Math.max(min, size - step);
    el.style.fontSize = `${size}mm`;
  }
  return size;
}

/**
 * Measures a sticker that is already in the document and sets the two lines
 * that are allowed to shrink. Called by the printer, after mounting and before
 * asking for paper.
 */
export function fitLabel(root) {
  fitLine(root?.querySelector('.lbl__name'), { max: 7, min: 4.5 });
  fitLine(root?.querySelector('.lbl__pref'), { max: 3.8, min: 3 });
  // The notice stands in the white under them. Measured, there is always
  // enough of it — and were there ever not, it is the notice that gives way,
  // not the day and the route under it.
  withNotice(root, (notice) => {
    fitNotice(root, { head: 4.4, days: 3.4 });
    const col = root.querySelector('.lbl__col');
    shrinkTogether([
      { el: notice.querySelector('.ntc__head'), min: 2.4 },
      { el: notice.querySelector('.ntc__days'), min: 2 },
    ], () => holds(col));
  });
}

/* --- The notice --------------------------------------------------------------- */

/**
 * Lays out what a notice asks of a sticker — and if anything of that goes
 * wrong, takes the notice off and has the sticker laid out as it is without
 * one (`plain`). The notice is news; the sticker is whose food it is, and
 * the printer must be handed it either way.
 *
 * @param {Element|null} sheet
 * @param {(notice: Element) => void} lay
 * @param {() => void} [plain]  what puts the sticker back as it is with no notice
 */
function withNotice(sheet, lay, plain = () => {}) {
  const notice = sheet?.querySelector('.lbl__notice');
  if (!notice) return;
  try {
    lay(notice);
  } catch {
    notice.remove();
    sheet.classList.remove('lbl--noticed');
    plain();
  }
}

/**
 * A line of the notice, as large as it fits whole.
 *
 * The one kind of line on a sticker that is never cut. Every other one ends
 * in "…" at its smallest size, and a notice that ends in "…" has not said
 * when. One still too long at its smallest — a typeface this was never
 * measured with — runs onto a second line instead.
 */
function fitWhole(el, { max, min }) {
  if (!el) return 0;
  el.classList.remove('ntc--wrap');
  const size = fitLine(el, { max, min, step: 0.1 });
  if (el.scrollWidth > el.clientWidth + 1) el.classList.add('ntc--wrap');
  return size;
}

/**
 * Sets the notice's own lines on a sticker that is already in the document:
 * each as large as it fits whole, and no larger than the sticker has height
 * for — `head` and `days`, in millimetres, are how large that is on the kind
 * of sticker it is. No larger for having less to say, either: a notice with
 * one day left on it takes the room it took with two.
 *
 * @returns {Element|null} its box, or null on a sticker with no notice
 */
function fitNotice(sheet, { head = 4.4, days = 3.4, line = 3.3 } = {}) {
  const box = sheet?.querySelector('.lbl__notice');
  if (!box) return null;
  fitWhole(box.querySelector('.ntc__head'), { max: head, min: 2.8 });
  fitWhole(box.querySelector('.ntc__days'), { max: days, min: 2.4 });
  fitWhole(box.querySelector('.ntc__line'), { max: line, min: 2.4 });
  return box;
}

/**
 * Whether what is in a column fits in its height: what its lines take, each
 * with its margins, against what there is — to the tenth of a pixel, where
 * `scrollHeight` rounds and would let a line sit a hair over the next.
 *
 * Only true to its name on a sticker with a notice (`.lbl--noticed` in
 * css/print.css): there no line may be squeezed, so every one is the height
 * it wants to be.
 *
 * @param {Element|null} el
 * @param {number} [spare]  pixels that must be left over, for air
 */
function holds(el, spare = 0) {
  if (!el) return true;
  let needs = spare;
  for (const line of el.children) {
    const style = getComputedStyle(line);
    if (style.display === 'none') continue;
    needs += line.getBoundingClientRect().height
      + (parseFloat(style.marginTop) || 0) + (parseFloat(style.marginBottom) || 0);
  }
  return needs <= el.getBoundingClientRect().height + 0.1;
}

/** The size a line was last set to, in millimetres. */
const sizeOf = (el) => parseFloat(el?.style.fontSize) || 0;

/**
 * Takes lines down together, two hundredths of their size at a time, until
 * `done` — the same sticker, a size smaller. Each stops at its own floor.
 *
 * @param {{ el: Element|null, min: number }[]} lines
 * @param {() => boolean} done
 */
function shrinkTogether(lines, done) {
  const set = lines.filter(({ el }) => el).map((line) => ({ ...line, from: sizeOf(line.el) }));
  for (let step = 1; step <= 40 && !done(); step += 1) {
    const scale = 1 - step * 0.02;
    for (const { el, min, from } of set) el.style.fontSize = `${Math.max(min, from * scale)}mm`;
  }
}

/** A millimetre, in the pixels the browser measures in: what a bag's lines leave free with a notice over them. */
const BAG_AIR = 96 / 25.4;

/**
 * Measures a bag's sticker that is already in the document: the farm and the
 * house each as large as it fits on its one line, and the house never larger
 * than the farm above it — a short house under a long farm would otherwise
 * come out as the biggest thing on the bag.
 */
export function fitPlace(sheet) {
  const lines = () => {
    const farm = fitLine(sheet?.querySelector('.place__farm'), { max: 14, min: 5 });
    fitLine(sheet?.querySelector('.place__where'), { max: Math.min(10, farm || 10), min: 4.5 });
  };
  lines();
  // The notice is beside El Águila and taller than it, so the lines under it
  // have that much less height: where the farm and the house were at their
  // largest they come down together, a tenth, until they are in it. Without
  // a notice they are in it as they are.
  withNotice(sheet, () => {
    fitNotice(sheet, { head: 3.8, days: 3.3 });
    const body = sheet.querySelector('.place__body');
    // …with a millimetre to spare, so the house does not sit on the day.
    shrinkTogether([
      { el: sheet.querySelector('.place__farm'), min: 5 },
      { el: sheet.querySelector('.place__where'), min: 4.5 },
    ], () => holds(body, BAG_AIR));
  }, lines);
}

/*
 * The names on a special bag, in millimetres: as large as they fit, and never
 * smaller than a thermal head still prints cleanly — 2.6mm is about 7½
 * points, twenty dots of letter at 203 dpi.
 */
const NAMES_MAX = 5;
const NAMES_MIN = 2.6;
const NAMES_STEP = 0.1;
const NAMES_COLUMNS = 3;

/**
 * Lays out a special bag's sticker that is already in the document: the farm
 * and the houses on their lines, and the names as large as they can be in as
 * few columns as hold all of them whole.
 *
 * Larger letters win over fewer columns; at the same size, fewer columns win,
 * because each column is a list read from the top. If nothing holds every
 * name whole, the smallest letters are used and a name too long for its
 * column ends in "…" rather than pushing the totals off the paper.
 */
export function fitSpecial(sheet) {
  const notice = sheet?.querySelector('.lbl__notice');
  // First as the sticker is with no notice on it…
  if (notice) notice.style.display = 'none';
  fitSpecialBare(sheet);
  // …and then the same sticker a size down, with the notice under the names.
  withNotice(sheet, () => {
    const list = sheet.querySelector('.place__names');
    const names = namesOf(list);
    // What the first pass came to: where the second starts from, and what
    // it has to match.
    const was = {
      farm: sizeOf(sheet.querySelector('.place__farm')),
      where: sizeOf(sheet.querySelector('.place__where')),
      names: sizeOf(list),
      whole: allWhole(names),
    };
    notice.style.display = '';
    notice.classList.remove('lbl__notice--tight');
    fitNotice(sheet);
    if (fitSpecialUnder(sheet, was)) return;
    // Not even with the farm at its smallest. The notice gives up its box
    // for a rule over it — a line less of height, and whole all the same —
    // and the names are tried once more.
    notice.classList.add('lbl__notice--tight');
    if (fitSpecialUnder(sheet, was)) return;
    // Nothing held them: the smallest letters, as on a sticker with no
    // notice and too many names.
    for (let columns = 1; columns <= NAMES_COLUMNS; columns += 1) {
      if (layNames(list, names, NAMES_MIN, columns).short) return;
    }
  }, () => fitSpecialBare(sheet));
}

/** The names of a special bag's sticker, and whether each is on it whole. */
const namesOf = (list) => [...list.querySelectorAll('.place__name')];
const allWhole = (names) => names.every((name) => name.scrollWidth <= name.clientWidth + 1);

/**
 * Whether the last row of names ends inside the list — to the hair, where
 * `short` allows a pixel. The notice is right under it.
 */
function rowsIn(list) {
  const floor = list.getBoundingClientRect().bottom + 0.1;
  return [...list.children].every((row) => row.getBoundingClientRect().bottom <= floor);
}

/** Sets the names at a size, in so many columns, and says how that went. */
function layNames(list, names, size, columns) {
  list.style.fontSize = `${size}mm`;
  list.style.gridTemplateColumns = `repeat(${columns}, minmax(0, 1fr))`;
  list.style.gridTemplateRows = `repeat(${Math.max(1, Math.ceil(names.length / columns))}, auto)`;
  return {
    short: list.scrollHeight <= list.clientHeight + 1,
    whole: allWhole(names),
  };
}

/** A special bag's sticker as it is laid out with no notice on it — and as it always was. */
function fitSpecialBare(sheet) {
  const farm = fitLine(sheet?.querySelector('.place__farm'), { max: 9, min: 5 });
  fitLine(sheet?.querySelector('.place__where'), { max: Math.min(6, farm || 6), min: 3.4 });
  const list = sheet?.querySelector('.place__names');
  if (!list) return;
  const names = namesOf(list);
  const lay = (size, columns) => layNames(list, names, size, columns);

  // Counted in steps rather than by subtracting a decimal, which drifts.
  const steps = Math.round((NAMES_MAX - NAMES_MIN) / NAMES_STEP);
  for (let step = 0; step <= steps; step += 1) {
    const size = Math.round((NAMES_MAX - step * NAMES_STEP) * 100) / 100;
    for (let columns = 1; columns <= NAMES_COLUMNS; columns += 1) {
      const fit = lay(size, columns);
      if (fit.short && fit.whole) return;
      // Short enough but a name is cut: another column only narrows them all,
      // so the next thing worth trying is smaller letters.
      if (fit.short) break;
    }
  }
  for (let columns = 1; columns <= NAMES_COLUMNS; columns += 1) {
    if (lay(NAMES_MIN, columns).short) return;
  }
}

/**
 * A special bag's sticker with a notice on it: the farm, the houses and the
 * names come down together from where `fitSpecialBare` left them (`was`),
 * until the names are on it as they were — every one whole, if every one was.
 *
 * Together, so it is the same sticker a size smaller and not one with its
 * names crushed under a farm as large as ever — and no smaller than it has to
 * be: once the names are set, the farm and the houses take back what height
 * is left over. Down, if need be, to the floors they have anyway, which
 * gives the names back most of the height the notice took.
 *
 * @returns {boolean} whether the names are on it as they were
 */
function fitSpecialUnder(sheet, was) {
  const list = sheet.querySelector('.place__names');
  const names = namesOf(list);
  const farm = sheet.querySelector('.place__farm');
  const where = sheet.querySelector('.place__where');
  const head = (scale) => {
    if (farm) farm.style.fontSize = `${Math.max(5, was.farm * scale)}mm`;
    if (where) where.style.fontSize = `${Math.max(3.4, was.where * scale)}mm`;
  };
  /** The names at a size in so many columns: on it, to the hair, and as whole as they were. */
  const held = (size, columns) => {
    const fit = layNames(list, names, size, columns);
    return { ...fit, good: fit.short && rowsIn(list) && (fit.whole || !was.whole) };
  };

  for (let step = 0; step <= 30; step += 1) {
    const scale = 1 - step * 0.02;
    head(scale);
    const size = Math.max(NAMES_MIN, Math.round(was.names * scale * 100) / 100);
    for (let columns = 1; columns <= NAMES_COLUMNS; columns += 1) {
      const fit = held(size, columns);
      if (fit.good) {
        // The names are set. It may have been their width that asked for
        // smaller letters and not the height — three across where there
        // were two down — and then the farm came down with them for
        // nothing: it takes back whatever height they leave over.
        for (let back = 0; back < step; back += 1) {
          head(1 - back * 0.02);
          if (held(size, columns).good) return true;
        }
        head(scale);
        return held(size, columns).good;
      }
      // As above: short enough with a name cut, and another column only cuts more.
      if (fit.short) break;
    }
  }
  return false;
}
