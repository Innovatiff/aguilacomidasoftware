/**
 * Reportes — how the business did, over a span you pick.
 *
 * Everywhere else the panel answers "what do I do next". This screen answers
 * the question that only gets asked sitting down: *how did last month go.*
 *
 * It is built for one person in particular — the manager, who is not young,
 * reads it with her glasses on, and wants an answer rather than a dashboard.
 * Three rules follow from that, and they are worth stating because the first
 * version of this screen broke all three:
 *
 *   **One screen, one job.** The summary is the period, five figures and a way
 *   in to each list. Every list — who paid, who owes, who is behind, day by day
 *   — is its own screen, reached by a big row and left by the back chevron. A
 *   page with ten sections on it is a page nobody reads to the bottom.
 *
 *   **Big.** Larger type than the rest of the panel, more space between the
 *   rows, figures set at a size that is legible across a desk.
 *
 *   **Paper is one page.** The printed sheet is a different document — totals
 *   only, no list of anybody — so it is one sheet whether the kitchen serves
 *   seven people or seven hundred. The lists live here, on screen, for whoever
 *   wants to look.
 *
 * The period lives in the address, so the browser's own back button walks out
 * of a list to the summary and out of the summary to Inicio. It is written with
 * `replace` when only the period changes, so stepping back through a year does
 * not leave a year of history to press back through.
 */

import { h, mount } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { screen, topbarButton, lifetime, noteHref } from '../ui/shell.js';
import {
  card, button, avatar, itemRow, list, badge, searchInput,
  emptyState, skeletonRows, alert, dataErrorCard, field, switchRow,
} from '../ui/kit.js';
import { sheet, toastBad } from '../ui/overlay.js';
import { columnChart } from '../ui/viz.js';
import { reportSheet, listSheet, commentsSheet, libretaSheet } from '../ui/report-sheet.js';
import { printSheet } from '../ui/print.js';
import { go } from '../lib/router.js';
import { session } from '../data/session.js';
import {
  store, subscribe, activeClients, isReady, farmById, owedInvoices,
} from '../data/store.js';
import { servingStatus } from '../data/clients.js';
import { findLocation } from '../data/farms.js';
import { getPacking } from '../data/packing.js';
import { packingSequence } from '../lib/packing.js';
import { loadPeriod, forgetPeriod, cachedPeriod } from '../data/reports.js';
import { buildReport, freshen, debtWord, debtWhy } from '../lib/report.js';
import {
  GRAINS, rangeFor, shiftRange, customRange, rangeTitle, rangeSpan,
  bucketsOf, spanOf, rangeHolds, isFuture, spanIsTitle,
} from '../lib/periods.js';
import {
  today, addDays, formatDayShort, formatDay, formatDayLong, formatTime, humanDelta, daysBetween, capitalize,
} from '../lib/dates.js';
import { money, number, plural, percent, matches } from '../lib/format.js';
import { paymentMethodMeta, clientStatusMeta } from '../lib/model.js';
import { loadMovements, cachedMovements, withMine } from '../data/movements.js';
import {
  KINDS, kindOf, movementsFrom, filterMovements, countByKind, dayHeading,
} from '../lib/movements.js';
import { t } from '../lib/i18n.js';

/** Plain words for the spans, in the order somebody actually asks for them. */
const WHEN = [
  { grain: 'day', label: t('Hoy') },
  { grain: 'week', label: t('Esta semana') },
  { grain: 'month', label: t('Este mes') },
  { grain: 'year', label: t('Este año') },
];

const BUCKET_WORD = { day: 'día', week: 'semana', month: 'mes' };

/* --- The period, read and kept current ------------------------------------- */

/**
 * What both screens need: the span, the documents behind it, and a report.
 *
 * Split out because the summary and every list are separate routes rendering
 * the same numbers, and two copies of "read the period" is two places for them
 * to disagree about what a month is.
 *
 * `paint` is handed the view rather than reaching for it through a variable of
 * the caller's. The first paint happens inside this call — `subscribe` fires
 * immediately — so a caller writing `const view = periodView(…, () => draw())`
 * would be painting a screen whose `view` is still in its dead zone. That has
 * been the shape of three separate bugs in this codebase; making it impossible
 * costs one parameter.
 *
 * @param {object} [state] a bag the caller keeps across paints — a search term.
 * @param {object} [also]  `movements: true` to read the span's movements too.
 */
function periodView(context, paint, state = {}, { movements = false } = {}) {
  const life = lifetime();
  const range = fromQuery(context.query);
  let docs = cachedPeriod(range);
  let failure = null;
  let loading = !docs;
  let moved = movements ? cachedMovements(range) : null;

  // Apart from the period, and never its failure: a missing rule or index for
  // the movements leaves the money where it is and says so in its own section.
  function readMoves({ fresh = false } = {}) {
    if (!movements) return;
    const held = fresh ? null : cachedMovements(range);
    if (held) { moved = held; return; }
    moved = null;
    loadMovements(range, { fresh })
      .catch((error) => ({ logged: [], messages: [], loggedError: error, messagesError: null }))
      .then((found) => {
        if (!life.alive()) return;
        moved = found;
        paint(api);
      });
  }

  function read({ fresh = false } = {}) {
    if (fresh) forgetPeriod(range);
    const held = fresh ? null : cachedPeriod(range);
    if (held) { docs = held; loading = false; failure = null; return; }

    docs = null;
    loading = true;
    failure = null;

    loadPeriod(range, { fresh })
      .then((found) => {
        // The screen may be gone by the time Firestore answers; painting then
        // would write over whatever the reader moved on to.
        if (!life.alive()) return;
        docs = found;
        loading = false;
        paint(api);
      })
      .catch((error) => {
        if (!life.alive()) return;
        failure = error;
        loading = false;
        paint(api);
      });
  }

  function report() {
    if (!docs) return null;
    // What was read, plus everything the panel has seen since — a payment taken
    // while this screen is open is already in the store's live till.
    const now = freshen(docs, { receipts: store.receipts, invoices: store.outstanding }, range);

    return buildReport({
      range,
      receipts: now.receipts,
      invoices: now.invoices,
      clients: store.clients,
      outstanding: store.outstanding,
      owed: owedInvoices(),
      buckets: bucketsOf(range),
      serving: activeClients(),
      runs: docs.runs,
      pricing: store.pricing,
      day: today(),
    });
  }

  /** Every movement of the span, newest first — or null while it is read. */
  function moves() {
    if (!movements || !docs || !moved || !isReady()) return null;
    const now = freshen(docs, { receipts: store.receipts, invoices: store.outstanding }, range);
    return movementsFrom({
      range,
      logged: withMine(moved, range).logged,
      receipts: now.receipts,
      invoices: now.invoices,
      clients: store.clients,
      messages: moved.messages,
    });
  }

  const api = {
    range,
    state,
    report,
    moves,
    movesTrouble: () => (moved ? { logged: moved.loggedError, messages: moved.messagesError } : {}),
    ready: () => !loading && !!docs && isReady(),
    failure: () => failure,
    reload: () => { read({ fresh: true }); readMoves({ fresh: true }); paint(api); },
    repaint: () => paint(api),
  };

  read();
  readMoves();
  return life.ending(subscribe(() => {
    // Somebody is typing in this screen's search box: a full repaint rebuilds
    // the box and the caret is gone mid-word. The screen's own lighter redraw
    // — the list alone — brings the new figures in just the same.
    const typing = document.activeElement?.matches?.('.page input[type="search"]');
    if (typing && state.soft) { state.soft(api); return; }
    paint(api);
  }));
}

/* --- The summary ------------------------------------------------------------ */

export const renderReport = (context) => periodView(context, drawSummary, {}, { movements: true });

function drawSummary(view) {
  const report = view.report();

  screen({
    title: t('Reportes'),
    subtitle: rangeTitle(view.range),
    // No back chevron: it is a tab now, like Inicio or Clientes, and the way
    // out of a tab is another tab.
    tab: 'reports',
    sunken: true,
    actions: [topbarButton('refresh', { label: t('Volver a leer'), onClick: view.reload })],
    body: h('div.page__inner.rbig.stack.stack-5',
      picker(view.range, '', undefined, otherPrintsButton()),
      view.failure()
        ? dataErrorCard(view.failure(), { onRetry: view.reload })
        : view.ready() && report ? summary(report, view) : skeletonRows(4)),
  });
}

/** The money, the lists, the movements and the print button. Nothing else. */
function summary(report, view) {
  const { money: cash, counts, standing, people, range } = report;

  return h('div.stack.stack-5',
    takings(report),

    h('div.rgrid',
      smallBox(t('Se facturó'), money(cash.billed, { round: true }),
        t('{invoices} de este periodo', { invoices: plural(counts.bills, 'factura', 'facturas') })),
      smallBox(debtWord(cash.change), money(Math.abs(cash.change), { round: true }),
        debtWhy(cash.change)),
      smallBox(t('Deben hoy'), money(standing.owed, { round: true }),
        t('{clients} · {amount} vencido', {
          clients: plural(standing.debtors.length, 'cliente', 'clientes'),
          amount: money(standing.overdue, { round: true }),
        }), 'warn'),
      // Lo que la cocina pone en la estufa un día cualquiera del periodo: el
      // promedio de lo que se empacó. El pie dice de dónde sale.
      smallBox(t('Comidas al día'), people.meals === null ? '—' : number(people.meals), dailyNote(people))),

    counts.refunds
      ? alert((counts.refunds === 1
        ? t('Se canceló {payments} por {amount}. Ya está descontado de lo que se cobró.', {
          payments: plural(counts.refunds, 'pago', 'pagos'), amount: money(Math.abs(cash.refunds)),
        })
        : t('Se cancelaron {payments} por {amount}. Ya está descontado de lo que se cobró.', {
          payments: plural(counts.refunds, 'pago', 'pagos'), amount: money(Math.abs(cash.refunds)),
        })), 'warn', 'alert')
      : null,

    report.pricingChanged
      ? alert((report.pricingChanged.byName
        ? t('Los precios cambiaron el {day}, los cambió {name}. Las facturas de antes de ese día conservan el precio que tenían.', {
          day: formatDayShort(report.pricingChanged.date), name: report.pricingChanged.byName,
        })
        : t('Los precios cambiaron el {day}. Las facturas de antes de ese día conservan el precio que tenían.', {
          day: formatDayShort(report.pricingChanged.date),
        })), 'info', 'info')
      : null,

    h('div.stack.stack-3',
      h('h2.rhead', t('Ver las listas')),
      h('div.rmenu', LIST_ORDER
        .map((key) => ({ key, ...LISTS[key] }))
        .filter((entry) => entry.count(report) > 0 || !entry.onlyWhenSome)
        .map((entry) => h('a.rmenu__item', { href: `#${urlFor(range, entry.key)}` },
          h('span.rmenu__ico', icon(entry.icon)),
          h('span.rmenu__main',
            h('span.rmenu__t', entry.title),
            h('span.rmenu__s', entry.note(report))),
          icon('chevronR', 'rmenu__chev'))))),

    movesSection(view),

    h('div.stack.stack-2',
      button(t('Imprimir esta hoja'), {
        variant: 'primary', size: 'lg', block: true, icon: 'printer',
        onClick: () => printReport(report),
      }),
      h('p.rfoot',
        t('Sale en una sola hoja tamaño carta, con los totales de este periodo. Las listas de personas se quedan aquí en la pantalla.'))));
}

/**
 * Where the clients and the plates of the period come from, under the figure:
 * the average of the days packed, today's roster, or nothing to go on.
 */
function dailyNote(people) {
  if (people.from === 'packed') {
    return t('{clients} · promedio de {days}', {
      clients: plural(people.active, 'cliente activo', 'clientes activos'),
      days: plural(people.days, 'día de empaque', 'días de empaque'),
    });
  }
  if (people.from === 'today') {
    return t('{clients} hoy', { clients: plural(people.active, 'cliente activo', 'clientes activos') });
  }
  return t('No hay empaque registrado en este periodo');
}

/** The one figure the screen exists for, set as large as it deserves. */
function takings(report) {
  const { money: cash, counts } = report;
  const of = (key) => report.methods.find((m) => m.key === key)?.takings || 0;
  const others = report.methods
    .filter((m) => m.key !== 'cash' && m.key !== 'debit')
    .reduce((total, m) => total + m.takings, 0);

  return h('div.rmoney',
    h('div.rmoney__k', rangeHolds(report.range) ? t('Se ha cobrado') : t('Se cobró')),
    h('div.rmoney__v', money(cash.collected, { round: true })),
    h('div.rmoney__n', counts.payments
      ? t('{payments} de {people}', {
        payments: plural(counts.payments, 'pago', 'pagos'), people: plural(counts.payers, 'persona', 'personas'),
      })
      : t('No se recibió ningún pago')),

    // Cash against card: the two figures the counter is squared with at the end
    // of the day, and the reason the kitchen started recording how people pay.
    cash.takings > 0
      ? h('div.rmoney__split',
          tillCell(t('Efectivo'), of('cash'), cash.takings),
          tillCell(t('Débito'), of('debit'), cash.takings),
          others ? tillCell(t('Otras formas'), others, cash.takings) : null)
      : null);
}

const tillCell = (label, amount, whole) => h('div.rcell',
  h('div.rcell__k', label),
  h('div.rcell__v', money(amount, { round: true })),
  h('div.rcell__n', t('{percent}% de lo que entró', { percent: percent(amount, whole) })));

const smallBox = (label, value, note, tone) =>
  h(`div.rbox${tone ? `.rbox--${tone}` : ''}`,
    h('div.rbox__k', label),
    h('div.rbox__v', value),
    h('div.rbox__n', note));

/* --- Choosing the span ------------------------------------------------------ */

/**
 * @param {string} [list]  the screen the picker sits on, so a new period opens
 *   that screen again rather than the summary
 * @param {Function} [keep]  more of the address to carry along — a filter —
 *   asked at the moment of the click, since the filter changes under it
 * @param {Node} [aside]  something small to sit beside the question, on the
 *   right — the summary's "Otras impresiones"
 */
function picker(range, list = '', keep = () => ({}), aside = null) {
  const ahead = isFuture(shiftRange(range, 1));
  const open = (next) => go(urlFor(next, list, keep()), { replace: true });
  // Changing the span keeps the day you are looking at, so "este mes" from a
  // week in March is March, not today.
  const anchor = () => (rangeHolds(range) ? today() : range.start);

  const ask = h('h2.rhead', t('¿Qué quieres ver?'));

  return h('div.rwhen',
    aside ? h('div.rwhen__head', ask, aside) : ask,
    h('div.rwhen__opts',
      WHEN.map((option) => h(
        `button.ropt${range.grain === option.grain ? '.is-active' : ''}`,
        { type: 'button', onclick: () => open(rangeFor(option.grain, anchor())) },
        option.label)),
      h(`button.ropt${range.grain === 'custom' ? '.is-active' : ''}`,
        { type: 'button', onclick: () => pickDates(range).then((next) => next && open(next)) }, t('Otras fechas'))),

    h('div.rper',
      h('button.rper__nav', {
        type: 'button', 'aria-label': t('El periodo anterior'),
        onclick: () => open(shiftRange(range, -1)),
      }, icon('chevronL')),

      h('button.rper__now', {
        type: 'button',
        'aria-label': t('Regresar al periodo de ahora'),
        onclick: () => open(nowLike(range)),
      },
        h('span.rper__t', rangeTitle(range)),
        // The exact days under the name — unless the name is the days already,
        // and then only what is left to say: that it is the one in progress,
        // or how long it was.
        h('span.rper__s', spanIsTitle(range)
          ? (rangeHolds(range) ? t('En curso') : plural(spanOf(range), 'día', 'días'))
          : (rangeHolds(range) ? t('{span} · en curso', { span: rangeSpan(range) }) : rangeSpan(range)))),

      h('button.rper__nav', {
        type: 'button', 'aria-label': t('El periodo siguiente'),
        disabled: ahead,
        onclick: () => open(shiftRange(range, 1)),
      }, icon('chevronR'))));
}

/*
 * Moving to another period writes over the address (`replace`), so walking
 * six months back leaves one history entry rather than six — the back button
 * has to mean "salir del reporte", not "deshacer el último clic seis veces".
 */

/** The same shape of span, ending now. */
function nowLike(range) {
  if (range.grain !== 'custom') return rangeFor(range.grain);
  return customRange(addDays(today(), -(spanOf(range) - 1)), today());
}

/** Asks for two dates; the span they make, or null. */
async function pickDates(range) {
  const from = h('input.input.input--big', { type: 'date', value: range.start, max: today() });
  const to = h('input.input.input--big', { type: 'date', value: range.end, max: today() });
  const note = h('p.t-sm.c-soft');

  /*
   * How long a span they have chosen, live.
   *
   * Not a limit: every period read here reads the payments and bills inside it,
   * and only the reader knows whether they meant three years. Saying the size
   * of the question before it is asked is what lets somebody notice they typed
   * 2020 instead of 2026.
   */
  const measure = () => {
    if (!from.value || !to.value) { note.textContent = ''; return; }
    const picked = customRange(from.value, to.value);
    note.textContent = spanOf(picked) === 1
      ? t('Es 1 día: {span}.', { span: rangeSpan(picked) })
      : t('Son {days}: {span}.', { days: plural(spanOf(picked), 'día', 'días'), span: rangeSpan(picked) });
  };
  from.addEventListener('change', measure);
  to.addEventListener('change', measure);
  measure();

  const picked = await sheet({
    title: t('Escoge las fechas'),
    build: (close) => h('div.stack.stack-4',
      field({ label: t('Desde el día'), control: from }),
      field({ label: t('Hasta el día'), control: to }),
      note,
      button(t('Ver este periodo'), {
        variant: 'primary', size: 'lg', block: true, onClick: () => close([from.value, to.value]),
      })),
  });

  if (!picked) return null;
  const [start, end] = picked;
  if (!start || !end) { toastBad(t('Faltan las fechas.')); return null; }
  return customRange(start, end);
}

/* --- Paper ------------------------------------------------------------------ */

function printReport(report) {
  if (!report) { toastBad(t('Todavía se está leyendo el periodo.')); return; }
  printSheet(reportSheet(report, {
    business: store.business,
    by: session.displayName || session.email || '',
  }));
}

/* --- Other prints ------------------------------------------------------------ */

/*
 * Sheets that have nothing to do with the period — what the clients have
 * written down about themselves, today's libretas. A small button rather than another
 * row in the menu of lists, because they are asked for now and then, not every
 * time somebody sits down with the month.
 */
function otherPrintsButton() {
  return button(t('Otras impresiones'), {
    variant: 'soft', size: 'sm', icon: 'printer', onClick: otherPrints,
  });
}

function otherPrints() {
  if (!isReady()) { toastBad(t('Todavía se están leyendo los clientes.')); return; }
  const day = today();
  const now = commentsOf({ day });
  const all = commentsOf({ day, everyone: true });
  let everyone = false;

  const sub = (rows) => (rows.length
    ? t('{clients} con comentarios, por rancho y ubicación', { clients: plural(rows.length, 'cliente', 'clientes') })
    : t('Ningún cliente tiene comentarios'));

  sheet({
    title: t('Otras impresiones'),
    build: (close) => {
      const note = h('span.rmenu__s', sub(now));
      return h('div.stack.stack-4',
        h('button.rmenu__item', {
          type: 'button',
          onclick: () => { close(); printComments(everyone ? all : now, { day, everyone }); },
        },
          h('span.rmenu__ico', icon('note')),
          h('span.rmenu__main', h('span.rmenu__t', t('Comentarios de los clientes')), note),
          icon('printer', 'rmenu__chev')),

        // Only offered when it would change the sheet: somebody who no longer
        // orders and still has something written on their file.
        all.length > now.length
          ? switchRow(t('Incluir a los que ya no piden'), {
            hint: t('{clients} más, con comentarios', { clients: plural(all.length - now.length, 'cliente', 'clientes') }),
            onChange: (on) => { everyone = on; note.textContent = sub(on ? all : now); },
          })
          : null,

        libretas(close, day),

        h('p.rfoot', t('Salen en hojas tamaño carta, en el idioma de esta pantalla.')));
    },
  });
}

/**
 * Today's libretas, one row each, to print the one chosen: its farms, its
 * locations and its people, with how many comidas each takes, in the order
 * it is packed. Worked out by the same code the packing screen walks, so the
 * paper and the screen cannot disagree about who comes next. No money on it:
 * it goes to the kitchen.
 *
 * The setup is read when the menu opens — it is not part of what the panel
 * keeps loaded — so the rows arrive a moment after the rest.
 */
function libretas(close, day) {
  const host = h('div.stack.stack-2', h('p.rnote', t('Cargando las libretas…')));
  const roster = activeClients();

  getPacking().then((setup) => {
    const rows = (setup?.lines || []).map((line) => {
      const plan = packingSequence({ line, lines: setup.lines, farms: store.farms, clients: roster, day });
      return h('button.rmenu__item', {
        type: 'button',
        disabled: !plan.people,
        onclick: () => { close(); printLibreta(line, plan, day); },
      },
        h('span.rmenu__ico', icon('clipboard')),
        h('span.rmenu__main',
          h('span.rmenu__t', line.name),
          h('span.rmenu__s', plan.people
            ? t('{people} · {meals} · {farms}', {
              people: plural(plan.people, 'persona', 'personas'),
              meals: plural(plan.plates, 'comida', 'comidas'),
              farms: plural(plan.farmCount, 'farma', 'farmas'),
            })
            : t('No hay nada que empacar hoy'))),
        icon('printer', 'rmenu__chev'));
    });
    mount(host,
      h('div.rsub', t('Libretas de hoy, en el orden en que se empacan')),
      ...rows);
  }).catch(() => {
    mount(host, h('p.rnote', t('No se pudieron leer las libretas. Revisa el internet y vuelve a abrir este menú.')));
  });

  return host;
}

function printLibreta(line, plan, day) {
  printSheet(libretaSheet({
    line,
    plan,
    day,
    business: store.business,
    by: session.displayName || session.email || '',
  }));
}

/**
 * Everybody with something written on their file: the note that stays with
 * them, and today's note when there is one. Yesterday's is gone — it was for
 * yesterday. In the kitchen's order: farm by farm, the farm's locations in
 * the order it keeps them, and the people at each by name.
 *
 * @param {boolean} [everyone]  also the people who no longer order
 */
function commentsOf({ day = today(), everyone = false } = {}) {
  const byText = (a, b) => String(a).localeCompare(String(b), 'es', { sensitivity: 'base' });
  const rows = [];

  for (const client of store.clients) {
    const status = servingStatus(client, day);
    if (status === 'inactive' && !everyone) continue;
    const note = String(client.notes || '').trim();
    const todays = client.notaDelDiaOn === day ? String(client.notaDelDia || '').trim() : '';
    if (!note && !todays) continue;

    const farm = farmById(client.farmId);
    const place = findLocation(farm, client.locationId);
    const spot = farm && place ? farm.locations.indexOf(place) : Number.MAX_SAFE_INTEGER;
    rows.push({
      name: client.name || '—',
      farm: farm?.name || client.farmName || '',
      where: place?.name || client.locationName || '',
      status: status === 'active' ? '' : clientStatusMeta(status).label,
      note,
      todays,
      spot,
    });
  }

  return rows.sort((a, b) => (!a.farm - !b.farm) || byText(a.farm, b.farm)
    || a.spot - b.spot || byText(a.where, b.where) || byText(a.name, b.name));
}

function printComments(rows, { day, everyone }) {
  printSheet(commentsSheet(rows, {
    day,
    everyone,
    business: store.business,
    by: session.displayName || session.email || '',
  }));
}

/* --- The lists -------------------------------------------------------------- */

/**
 * Each list is its own screen.
 *
 * Which means each one gets the whole width, a search box when it needs one,
 * and a back chevron that goes exactly one place. On the summary they are seven
 * rows with a count on each, which is a menu — and a menu is the one long thing
 * that is easy to read.
 */
const LISTS = {
  pagaron: {
    title: t('Quién pagó'),
    unit: ['persona', 'personas'],
    icon: 'wallet',
    count: (r) => r.payers.length,
    note: (r) => (r.payers.length
      ? t('{paid} en este periodo', { paid: plural(r.payers.length, 'persona pagó', 'personas pagaron') })
      : t('Nadie pagó en este periodo')),
    empty: { icon: 'wallet', title: t('Nadie pagó en este periodo'), text: t('Prueba con otro periodo arriba.') },
    // La columna de lo devuelto sólo aparece cuando hay algo devuelto: una
    // columna de rayas en toda la hoja es una columna que estorba.
    print: (rows) => {
      const back = rows.some((row) => row.refunds);
      return {
        columns: [t('Cliente'), t('Rancho'), t('Pagos'), ...(back ? [t('Devuelto')] : []), t('Pagó')],
        text: [1],
        body: rows.map((row) => [
          row.name, row.farmName || '—', number(row.count),
          ...(back ? [row.refunds ? `−${money(Math.abs(row.refunds))}` : '—'] : []),
          money(row.amount),
        ]),
        total: [t('Total'), '', number(total(rows, (row) => row.count)),
          ...(back ? [`−${money(Math.abs(total(rows, (row) => row.refunds)))}`] : []),
          money(total(rows, (row) => row.amount))],
      };
    },
    search: (row) => [row.name, row.farmName],
    rows: (r) => r.payers,
    render: (row) => itemRow({
      lead: avatar(row.name, { size: 'sm' }),
      title: row.name,
      meta: [row.farmName, row.count > 1 ? plural(row.count, 'pago', 'pagos') : null,
        row.last ? t('el {day}', { day: formatDay(row.last) }) : null,
        // Said on the row rather than taken off the figure beside it: money
        // given back is a different event from money handed over.
        row.refunds ? t('se le regresaron {amount}', { amount: money(Math.abs(row.refunds)) }) : null,
      ].filter(Boolean).join(' · '),
      end: h('div.rlist__money', money(row.amount, { round: true })),
      chevron: !!row.clientId,
      onClick: () => row.clientId && go(`/clients/${row.clientId}`),
    }),
  },

  deben: {
    title: t('Quién debe'),
    unit: ['cliente', 'clientes'],
    icon: 'users',
    count: (r) => r.standing.debtors.length,
    note: (r) => (r.standing.debtors.length
      ? t('{owe} {amount} al día de hoy', {
        owe: plural(r.standing.debtors.length, 'cliente debe', 'clientes deben'),
        amount: money(r.standing.owed, { round: true }),
      })
      : t('Nadie debe nada')),
    empty: { icon: 'shield', title: t('Nadie debe nada'), text: t('Todas las facturas emitidas están pagadas.') },
    print: (rows) => ({
      columns: [t('Cliente'), t('Rancho'), t('Facturas'), t('Atrasadas'), t('Debe')],
      text: [1],
      body: rows.map((row) => [
        row.name, row.farmName || '—', number(row.bills),
        row.late ? number(row.late) : '—', money(row.balance),
      ]),
      total: [t('Total'), '', number(total(rows, (row) => row.bills)),
        number(total(rows, (row) => row.late)), money(total(rows, (row) => row.balance))],
    }),
    head: () => t('Esto no es del periodo: es lo que se debe en este momento, de cualquier fecha.'),
    search: (row) => [row.name, row.farmName],
    rows: (r) => r.standing.debtors,
    render: (row) => itemRow({
      lead: avatar(row.name, { size: 'sm' }),
      title: row.name,
      meta: [row.farmName, plural(row.bills, 'factura', 'facturas')].filter(Boolean).join(' · '),
      end: [
        h('div.rlist__money', money(row.balance, { round: true })),
        row.late ? badge(t('Atrasado'), 'bad') : null,
      ],
      onClick: () => go(`/clients/${row.clientId}`),
    }),
  },

  atrasados: {
    title: t('Quién está atrasado'),
    unit: ['cliente', 'clientes'],
    icon: 'alert',
    count: (r) => r.standing.late.length,
    note: (r) => (r.standing.late.length
      ? t('{clients} su fecha de pago', { clients: plural(r.standing.late.length, 'cliente pasó', 'clientes pasaron') })
      : t('Nadie está atrasado')),
    empty: { icon: 'shield', title: t('Nadie está atrasado'), text: t('Nadie ha pasado su fecha de pago.') },
    print: (rows) => ({
      columns: [t('Cliente'), t('Rancho'), t('Venció'), t('Facturas'), t('Atrasado')],
      text: [1, 2],
      body: rows.map((row) => [
        row.name, row.farmName || '—',
        `${formatDayShort(row.oldest)} · ${humanDelta(daysBetween(today(), row.oldest))}`,
        number(row.late), money(row.lateBalance),
      ]),
      total: [t('Total'), '', '', number(total(rows, (row) => row.late)),
        money(total(rows, (row) => row.lateBalance))],
    }),
    head: () => t('Al día de hoy. Los más viejos primero.'),
    search: (row) => [row.name, row.farmName],
    rows: (r) => r.standing.late,
    render: (row) => itemRow({
      lead: avatar(row.name, { size: 'sm' }),
      title: row.name,
      meta: [row.farmName, t('venció {when}', { when: humanDelta(daysBetween(today(), row.oldest)) })]
        .filter(Boolean).join(' · '),
      end: h('div.rlist__money.c-bad', money(row.lateBalance, { round: true })),
      onClick: () => go(`/clients/${row.clientId}`),
    }),
  },

  ranchos: {
    title: t('Por rancho'),
    unit: ['rancho', 'ranchos'],
    icon: 'farm',
    count: (r) => r.farms.length,
    note: (r) => (r.farms.length > 1
      ? t('Cuánto entró de cada uno de los {count} ranchos', { count: number(r.farms.length) })
      : t('Cuánto entró de cada rancho')),
    empty: { icon: 'farm', title: t('Sin movimiento por rancho'), text: t('No hubo pagos ni facturas en este periodo.') },
    print: (rows) => ({
      columns: [t('Rancho'), t('Pagaron'), t('Cobrado'), t('Facturado')],
      body: rows.map((row) => [
        row.name, number(row.payers), money(row.collected), money(row.billed),
      ]),
      total: [t('Total'), number(total(rows, (row) => row.payers)),
        money(total(rows, (row) => row.collected)), money(total(rows, (row) => row.billed))],
    }),
    rows: (r) => r.farms,
    render: (row) => itemRow({
      lead: h('span.c-faint', icon('farm')),
      title: row.name,
      meta: t('{count} · {amount} facturado', {
        count: plural(row.payers, 'persona pagó', 'personas pagaron'), amount: money(row.billed, { round: true }),
      }),
      end: h('div.rlist__money', money(row.collected, { round: true })),
      chevron: !!row.farmId,
      onClick: () => row.farmId && go(`/farms/${row.farmId}`),
    }),
  },

  dias: {
    title: t('Día por día'),
    // Named after whatever the period is cut into, which is days for a month
    // and months for a year.
    unit: (r) => (BUCKET_WORD[r.buckets[0]?.grain] === 'mes'
      ? ['mes', 'meses']
      : [BUCKET_WORD[r.buckets[0]?.grain] || 'día', `${BUCKET_WORD[r.buckets[0]?.grain] || 'día'}s`]),
    icon: 'chart',
    // A single day has nothing to compare against itself, so the row does not
    // appear on the menu at all rather than opening an empty list.
    count: (r) => (r.buckets.length > 1 ? r.buckets.length : 0),
    onlyWhenSome: true,
    note: (r) => t('Cómo fue cada {unit} del periodo', { unit: t(BUCKET_WORD[r.buckets[0]?.grain] || 'día') }),
    // Only a span of several days gets here (one day has no row on the menu),
    // so what there is to say about an empty one is that nothing happened.
    empty: { icon: 'chart', title: t('Sin movimiento'), text: t('No hubo pagos ni facturas en este periodo.') },
    print: (rows) => ({
      columns: [t('Periodo'), t('Pagos'), t('Cobrado'), t('Facturado')],
      body: rows.map((row) => [
        row.label, number(row.count), money(row.amount), money(row.billed),
      ]),
      total: [t('Total'), number(total(rows, (row) => row.count)),
        money(total(rows, (row) => row.amount)), money(total(rows, (row) => row.billed))],
    }),
    chart: true,
    rows: (r) => (r.buckets.length > 1
      ? r.buckets.filter((row) => row.amount || row.billed || row.count)
      : []),
    render: (row) => itemRow({
      title: row.label,
      meta: row.count
        ? (row.billed
          ? t('{count} · {amount} facturado', { count: plural(row.count, 'pago', 'pagos'), amount: money(row.billed, { round: true }) })
          : plural(row.count, 'pago', 'pagos'))
        : (row.billed ? t('{amount} facturado', { amount: money(row.billed, { round: true }) }) : t('Sin pagos')),
      end: h('div.rlist__money', money(row.amount, { round: true })),
      chevron: false,
    }),
  },

  pagos: {
    title: t('Todos los pagos'),
    unit: ['pago', 'pagos'],
    icon: 'receipt',
    count: (r) => r.movements.length,
    note: (r) => (r.movements.length
      ? t('{payments} uno por uno, con su folio', { payments: plural(r.movements.length, 'pago', 'pagos') })
      : t('No hubo pagos')),
    empty: { icon: 'receipt', title: t('No hubo pagos'), text: t('No se registró ningún pago en este periodo.') },
    print: (rows) => ({
      columns: [t('Cliente'), t('Fecha'), t('Forma'), t('Cobró'), t('Folio'), t('Monto')],
      text: [1, 2, 3, 4],
      body: rows.map((row) => [
        row.clientName || t('Sin cliente'), formatDayShort(row.date),
        paymentMethodMeta(row.method).label, row.takenByName || '—', row.folio || '—',
        `${Number(row.amount) < 0 ? '−' : ''}${money(Math.abs(Number(row.amount) || 0))}`,
      ]),
      total: [t('Total'), '', '', '', '', money(total(rows, (row) => row.amount))],
    }),
    search: (row) => [row.clientName, row.folio, row.takenByName, row.farmName],
    rows: (r) => r.movements,
    render: (row) => {
      const back = Number(row.amount) < 0;
      return itemRow({
        lead: avatar(row.clientName || '—', { size: 'sm' }),
        title: row.clientName || t('Sin cliente'),
        meta: [formatDay(row.date), paymentMethodMeta(row.method).label,
          row.takenByName ? t('cobró {name}', { name: row.takenByName }) : null,
          row.folio || null].filter(Boolean).join(' · '),
        end: [
          h(`div.rlist__money${back ? '.c-bad' : ''}`,
            `${back ? '−' : ''}${money(Math.abs(Number(row.amount) || 0), { round: true })}`),
          back ? badge(t('Cancelado'), 'bad') : null,
        ],
        onClick: () => go(`/receipts/${row.id}`),
      });
    },
  },

  ajustes: {
    title: t('Ajustes de saldo'),
    unit: ['ajuste', 'ajustes'],
    icon: 'edit',
    count: (r) => r.corrections.length,
    onlyWhenSome: true,
    note: (r) => t('{accounts} a mano', { accounts: plural(r.corrections.length, 'cuenta se corrigió', 'cuentas se corrigieron') }),
    empty: { icon: 'edit', title: t('Sin ajustes'), text: t('Nadie cambió un saldo a mano en este periodo.') },
    print: (rows) => ({
      columns: [t('Cliente'), t('Motivo'), t('Quién'), t('Fecha'), t('Antes'), t('Después')],
      text: [1, 2, 3],
      body: rows.map((row) => [
        row.clientName, row.note || '—', row.byName || '—', formatDayShort(row.date),
        money(row.from), money(row.to),
      ]),
    }),
    head: () => t('Cambios hechos a las facturas de este periodo, con el motivo que se escribió.'),
    rows: (r) => r.corrections,
    render: (row) => itemRow({
      lead: avatar(row.clientName, { size: 'sm' }),
      title: row.clientName,
      meta: `${row.note || t('Sin motivo')} · ${row.byName || t('sin registrar')} · ${formatDay(row.date)}`,
      end: [
        h(`div.rlist__money${row.delta > 0 ? '' : '.c-ok'}`,
          `${row.delta > 0 ? '+' : '−'}${money(Math.abs(row.delta), { round: true })}`),
        badge(`${money(row.from, { round: true })} → ${money(row.to, { round: true })}`, 'muted'),
      ],
      onClick: () => go(`/invoices/${row.invoiceId}`),
    }),
  },
};

/** Adds a column of a list up, for the totals row on its printed sheet. */
const total = (rows, pick) =>
  Math.round(rows.reduce((sum, row) => sum + (Number(pick(row)) || 0), 0) * 100) / 100;

/** The order they appear in the menu: what came in, then who owes, then detail. */
const LIST_ORDER = ['pagaron', 'deben', 'atrasados', 'dias', 'ranchos', 'pagos', 'ajustes'];

/** How many rows before the list offers a search box. */
const SEARCH_FROM = 8;

export const renderReportList = (context) =>
  periodView(context, drawList, { which: context.params.lista, term: '' });

function drawList(view) {
  const spec = LISTS[view.state.which];
  const report = view.report();
  view.state.soft = (now) => {
    const fresh = now.report();
    if (spec && fresh && now.ready() && !now.failure()) refresh(now, spec, fresh);
    else now.repaint();
  };

  screen({
    title: spec ? spec.title : t('Lista'),
    subtitle: rangeTitle(view.range),
    // The way back is the report on the same period, so the chevron out of a
    // list never loses the span somebody chose to get here.
    backTo: urlFor(view.range),
    tab: 'reports',
    sunken: true,
    actions: spec && report
      ? [topbarButton('printer', { label: t('Imprimir la lista'), onClick: () => printList(view, spec, report) })]
      : [],
    body: h('div.page__inner.rbig.stack.stack-4',
      !spec
        ? emptyState({
            icon: 'search', title: t('Esta lista no existe'),
            text: t('Regresa al reporte y escoge una de la lista.'),
            action: button(t('Ir al reporte'), { onClick: () => go(urlFor(view.range)) }),
          })
        : view.failure()
          ? dataErrorCard(view.failure(), { onRetry: view.reload })
          : view.ready() && report ? listBody(view, spec, report) : skeletonRows(5)),
  });
}

function listBody(view, spec, report) {
  const { state, range } = view;
  const all = spec.rows(report);
  const shown = state.term && spec.search
    ? all.filter((row) => matches(spec.search(row), state.term))
    : all;

  return h('div.stack.stack-4',
    spec.head ? h('p.rnote', spec.head(report)) : null,

    spec.chart && report.buckets.length > 1
      ? card(columnChart(report.buckets, {
          today: rangeHolds(range) ? today() : null,
          tick: (row) => row.short,
          label: (row) => row.label,
          axis: [report.buckets[0].label, report.buckets[report.buckets.length - 1].label],
        }))
      : null,

    all.length >= SEARCH_FROM && spec.search
      ? searchInput({
          placeholder: t('Buscar por nombre…'),
          value: state.term,
          onInput: (value) => { state.term = value; refresh(view, spec, report); },
        })
      : null,

    all.length
      ? h('div.stack.stack-2',
          h('p.rcount', state.term
            ? t('{results} de {total}', { results: plural(shown.length, 'resultado', 'resultados'), total: all.length })
            : plural(all.length, ...(typeof spec.unit === 'function' ? spec.unit(report) : spec.unit))),
          shown.length
            ? list(shown.map(spec.render), { card: true })
            : emptyState({ icon: 'search', title: t('Nada con ese nombre'), text: t('Prueba escribiendo menos letras.') }))
      : emptyState(spec.empty),

    all.length
      ? h('div.stack.stack-2',
          button(t('Imprimir esta lista'), {
            variant: 'primary', size: 'lg', block: true, icon: 'printer',
            onClick: () => printList(view, spec, report),
          }),
          h('p.rfoot', state.term
            ? t('Se imprime sólo lo que dice «{term}». Borra la búsqueda para la lista completa.', { term: state.term })
            : t('Sale en hoja tamaño carta, con esta lista completa y su total.')))
      : null,

    button(t('Regresar al reporte'), {
      variant: 'ghost', size: 'lg', block: true, icon: 'chevronL',
      onClick: () => go(urlFor(range)),
    }));
}

/**
 * Prints the list that is on screen, as it is on screen.
 *
 * Including the search box: if she typed a name, the sheet is that search, and
 * says so on the paper rather than letting somebody file a list with people
 * quietly missing from it.
 */
function printList(view, spec, report) {
  if (!spec?.print || !report) { toastBad(t('Esta lista no se puede imprimir.')); return; }

  const all = spec.rows(report);
  const rows = view.state.term && spec.search
    ? all.filter((row) => matches(spec.search(row), view.state.term))
    : all;

  const sheet = spec.print(rows, report);
  printSheet(listSheet(report, {
    title: spec.title,
    note: spec.note(report),
    columns: sheet.columns,
    rows: sheet.body,
    total: sheet.total,
    text: sheet.text,
    filter: view.state.term || '',
    business: store.business,
    by: session.displayName || session.email || '',
  }));
}

/**
 * Redraws the list alone while somebody is typing in the search box.
 *
 * A full `screen()` would rebuild the box and take the caret with it, which on
 * a long name means retyping from the third letter. Only the page body is
 * replaced, and the caret is put back where it was.
 */
function refresh(view, spec, report) {
  const host = document.querySelector('.page__inner.rbig');
  if (!host) { view.repaint(); return; }
  const box = host.querySelector('input[type="search"]');
  const caret = box ? box.selectionStart : null;

  host.replaceChildren(listBody(view, spec, report));

  const next = host.querySelector('input[type="search"]');
  if (next && box) {
    next.focus();
    if (caret != null) next.setSelectionRange(caret, caret);
  }
}

/* --- Movimientos ------------------------------------------------------------ */

/**
 * Everything that happened to anybody, with its day and its hour: a payment,
 * a debt, one comida that became two, a note, a pause, a message.
 *
 * On the summary it is a short section — the last few, and a way into each
 * kind — because the summary is for figures. The whole list is its own screen,
 * with the filter: only the notes, only the payments, only one person.
 */
const MOVES_ON_SUMMARY = 6;

/**
 * How many rows the screen draws before it asks to be shown more. A month of
 * messages can run to thousands, and a page that long is a page that hangs.
 */
const MOVES_PAGE = 150;

function movesSection(view) {
  const all = view.moves();
  const to = (kind) => `#${urlFor(view.range, 'movimientos', { k: kind })}`;
  const counts = all ? countByKind(all) : {};

  return h('section.rmoves.stack.stack-3',
    h('div.rmoves__top',
      h('h2.rhead', t('Movimientos')),
      all ? h('span.rcount', plural(all.length, 'movimiento', 'movimientos')) : null),
    movesTrouble(view),
    !all
      ? skeletonRows(3)
      : !all.length
        ? h('p.rnote', t('No hubo movimientos en este periodo.'))
        : h('div.stack.stack-3',
            h('div.rkinds',
              KINDS.filter((kind) => counts[kind.key]).map((kind) => h('a.chip', { href: to(kind.key) },
                t(kind.label), h('span.chip__count', number(counts[kind.key]))))),
            h('div.rmoves__list', all.slice(0, MOVES_ON_SUMMARY).map((one) => moveRow(one, { withDay: true }))),
            h('a.btn.btn--soft.btn--lg.btn--block', { href: to('') },
              t('Ver todos los movimientos ({count})', { count: number(all.length) }), icon('chevronR'))));
}

/**
 * One movement: the hour, what kind, about whom, what happened, who did it.
 * It opens what it is about — the receipt, the bill, the client, the farm.
 */
function moveRow(one, { withDay = false } = {}) {
  const kind = kindOf(one.kind);
  const where = one.receiptId ? `/receipts/${one.receiptId}`
    : one.invoiceId ? `/invoices/${one.invoiceId}`
      : one.clientId ? `/clients/${one.clientId}`
        : one.farmId ? `/farms/${one.farmId}` : '';
  const who = one.clientName || one.farmName || (one.kind === 'farma' ? t('Precios') : t('Sin cliente'));

  return h(where ? 'a.rmove.rmove--link' : 'div.rmove', where ? { href: `#${where}` } : {},
    h('div.rmove__when',
      // An old record may only know its day; it says so rather than "12:00".
      h('span.rmove__time', one.exact ? formatTime(one.ms) : t('sin hora')),
      withDay ? h('span.rmove__day', dayHeading(one.day)) : null),
    h(`span.rmove__ico.rmove__ico--${kind.key}`, icon(kind.icon)),
    h('div.rmove__main',
      h('div.rmove__who', who),
      h('div.rmove__what', one.text),
      h('div.rmove__by', [t(kind.label), one.by ? t('por {name}', { name: one.by }) : null].filter(Boolean).join(' · '))),
    where ? icon('chevronR', 'rmove__chev') : null);
}

/**
 * What kept part of the list from being read, in words and with the fix.
 * Never a failure of the page: the rest of the movements still show.
 */
function movesTrouble(view) {
  const { logged, messages } = view.movesTrouble();
  const code = (error) => String(error?.code || '');
  const linkOf = (error) => (String(error?.message || '').match(/https:\/\/console\.firebase\.google\.com\S+/) || [])[0]
    ?.replace(/[.,)\]]+$/, '');
  const out = [];

  if (logged) {
    out.push(alert(code(logged) === 'permission-denied'
      ? t('Los cambios de comidas, notas, días y datos no se están guardando: falta pegar las reglas nuevas (firestore.rules) en Firebase. Los pagos, deudas, altas, pausas y mensajes sí se ven.')
      : t('No se pudieron leer los cambios guardados ({code}). Prueba «Volver a leer».', { code: code(logged) || t('sin conexión') }),
    'warn', 'alert'));
  }
  if (messages) {
    const link = code(messages) === 'failed-precondition' ? linkOf(messages) : '';
    out.push(h('div.stack.stack-2',
      alert(code(messages) === 'failed-precondition'
        ? t('Para ver aquí los mensajes, Firebase necesita un índice. Créalo una sola vez con el botón; tarda unos minutos en quedar listo. Lo demás ya se ve.')
        : code(messages) === 'permission-denied'
          ? t('Para ver aquí los mensajes falta pegar las reglas nuevas (firestore.rules) en Firebase.')
          : t('No se pudieron leer los mensajes ({code}).', { code: code(messages) || t('sin conexión') }),
      'info', 'info'),
      link
        ? h('a.btn.btn--secondary.btn--block', { href: link, target: '_blank', rel: 'noopener' },
            icon('shield'), t('Crear el índice de mensajes en Firebase'))
        : null));
  }
  return out.length ? h('div.stack.stack-2', out) : null;
}

export const renderMovements = (context) => periodView(context, drawMovements, {
  kind: KINDS.some((kind) => kind.key === context.query.k) ? context.query.k : '',
  term: context.query.q || '',
  shown: MOVES_PAGE,
}, { movements: true });

function drawMovements(view) {
  const all = view.moves();
  view.state.soft = refreshMoves;

  screen({
    title: t('Movimientos'),
    subtitle: rangeTitle(view.range),
    backTo: urlFor(view.range),
    tab: 'reports',
    sunken: true,
    actions: [
      topbarButton('refresh', { label: t('Volver a leer'), onClick: view.reload }),
      ...(all?.length ? [topbarButton('printer', { label: t('Imprimir'), onClick: () => printMoves(view) })] : []),
    ],
    body: h('div.page__inner.rbig.stack.stack-5',
      picker(view.range, 'movimientos', () => ({ k: view.state.kind })),
      view.failure()
        ? dataErrorCard(view.failure(), { onRetry: view.reload })
        : h('div.rmoves-host.stack.stack-4', movesBody(view))),
  });
}

function movesBody(view) {
  const { state, range } = view;
  const all = view.moves();
  if (!all) return [movesTrouble(view), skeletonRows(5)];

  const counts = countByKind(all);
  const shown = filterMovements(all, { kinds: state.kind ? [state.kind] : [], term: state.term });
  const perDay = countBy(shown, (one) => one.day);
  const kind = state.kind ? kindOf(state.kind) : null;
  const change = (patch) => {
    Object.assign(state, { shown: MOVES_PAGE }, patch);
    remember(view);
    refreshMoves(view);
  };
  const chip = (label, count, active, onClick) => h(
    `button.chip${active ? '.is-active' : ''}${count ? '' : '.is-none'}`,
    { type: 'button', 'aria-pressed': String(active), onclick: onClick },
    label, h('span.chip__count', number(count)));

  return [
    movesTrouble(view),

    h('div.stack.stack-3',
      h('h2.rhead', t('¿Qué tipo de movimiento?')),
      h('div.rkinds',
        chip(t('Todo'), all.length, !state.kind, () => change({ kind: '' })),
        KINDS.map((one) => chip(t(one.label), counts[one.key] || 0, state.kind === one.key,
          () => change({ kind: one.key }))))),

    searchInput({
      placeholder: t('Buscar por cliente, palabra o quién lo hizo…'),
      value: state.term,
      onInput: (value) => change({ term: value }),
    }),

    h('p.rcount', state.kind || state.term
      ? countLine({
        entries: plural(shown.length, 'movimiento', 'movimientos'),
        kind: kind ? t(kind.label).toLowerCase() : '',
        term: state.term,
        total: number(all.length),
      })
      : plural(all.length, 'movimiento', 'movimientos')),

    shown.length
      ? h('div.stack.stack-5', daysOf(shown.slice(0, state.shown), perDay))
      : emptyState(all.length
        ? { icon: 'search', title: t('Nada con este filtro'), text: t('Prueba con «Todo» o borra la búsqueda.') }
        : { icon: 'clock', title: t('No hubo movimientos'), text: t('Prueba con otro periodo arriba.') }),

    shown.length > state.shown
      ? button(shown.length - state.shown === 1
        ? t('Ver 1 más (falta 1)')
        : t('Ver {count} más (faltan {left})', {
          count: number(Math.min(MOVES_PAGE, shown.length - state.shown)), left: number(shown.length - state.shown),
        }), {
        variant: 'secondary', size: 'lg', block: true,
        onClick: () => { state.shown += MOVES_PAGE; refreshMoves(view); },
      })
      : null,

    shown.length
      ? h('div.stack.stack-2',
          button(t('Imprimir esta lista'), {
            variant: 'primary', size: 'lg', block: true, icon: 'printer', onClick: () => printMoves(view),
          }),
          h('p.rfoot', state.kind || state.term
            ? t('Se imprime sólo lo que se ve con este filtro.')
            : t('Sale en hoja tamaño carta, con todos los movimientos del periodo.')))
      : null,

    button(t('Regresar al reporte'), {
      variant: 'ghost', size: 'lg', block: true, icon: 'chevronL', onClick: () => go(urlFor(range)),
    }),
  ];
}

/**
 * "12 movimientos de notas con «Juan» · de 300" — what the filter left, of how many.
 */
function countLine({ entries, kind, term, total }) {
  if (kind && term) return t('{entries} de {kind} con «{term}» · de {total}', { entries, kind, term, total });
  if (kind) return t('{entries} de {kind} · de {total}', { entries, kind, total });
  return t('{entries} con «{term}» · de {total}', { entries, term, total });
}

const countBy = (rows, key) => rows.reduce((acc, row) => acc.set(key(row), (acc.get(key(row)) || 0) + 1), new Map());

/** The rows under a heading per day: "Hoy · Jueves 29 de octubre". */
function daysOf(rows, perDay) {
  const groups = [];
  for (const one of rows) {
    const last = groups[groups.length - 1];
    if (last && last.day === one.day) last.rows.push(one);
    else groups.push({ day: one.day, rows: [one] });
  }
  return groups.map((group) => {
    const word = dayHeading(group.day);
    // The year only when it is not this one.
    const long = capitalize(formatDayLong(group.day, { year: group.day.slice(0, 4) !== today().slice(0, 4) }));
    const near = group.day === today() || group.day === addDays(today(), -1);
    return h('section.stack.stack-2',
      h('h3.rday',
        h('span', near ? `${word} · ${long}` : long),
        h('span.rday__n', plural(perDay.get(group.day) || group.rows.length, 'movimiento', 'movimientos'))),
      h('div.rmoves__list', group.rows.map((one) => moveRow(one))));
  });
}

/**
 * Keeps the filter in the address without going anywhere, so "Atrás" from a
 * client comes back to the same filter rather than to everything.
 */
function remember(view) {
  const address = urlFor(view.range, 'movimientos', { k: view.state.kind, q: view.state.term });
  try {
    history.replaceState(history.state, '', `#${address}`);
  } catch { /* the address is a convenience */ }
  // And the shell is told, because `replaceState` tells nobody: the chevron on
  // the receipt opened from here goes back to this address, not to the one
  // the screen was first opened with.
  noteHref(address);
}

/** Redraws the list alone, keeping the caret in the search box. */
function refreshMoves(view) {
  const host = document.querySelector('.rmoves-host');
  if (!host) { view.repaint(); return; }
  const box = host.querySelector('input[type="search"]');
  const typing = box && document.activeElement === box;
  const caret = typing ? box.selectionStart : null;

  host.replaceChildren(...movesBody(view).filter(Boolean));

  const next = host.querySelector('input[type="search"]');
  if (next && typing) {
    next.focus();
    if (caret != null) next.setSelectionRange(caret, caret);
  }
}

function printMoves(view) {
  const all = view.moves();
  if (!all) { toastBad(t('Todavía se están leyendo los movimientos.')); return; }
  const { kind, term } = view.state;
  const rows = filterMovements(all, { kinds: kind ? [kind] : [], term });
  printSheet(listSheet({ range: view.range, day: today() }, {
    title: kind ? t('Movimientos · {kind}', { kind: t(kindOf(kind).label) }) : t('Movimientos'),
    note: t('{entries}, del más nuevo al más viejo.', { entries: plural(rows.length, 'movimiento', 'movimientos') }),
    columns: [t('Día'), t('Hora'), t('Cliente'), t('Qué pasó'), t('Quién')],
    text: [1, 2, 3, 4],
    rows: rows.map((one) => [
      formatDayShort(one.day), one.exact ? formatTime(one.ms) : '—',
      one.clientName || one.farmName || '—', `${t(kindOf(one.kind).label)}: ${one.text}`, one.by || '—',
    ]),
    filter: term || '',
    business: store.business,
    by: session.displayName || session.email || '',
  }));
}

/* --- Addresses -------------------------------------------------------------- */

/**
 * Where a period lives.
 *
 * In the address rather than in a closure, so the browser's own back button
 * does the right thing: out of a list to the summary, out of the summary to
 * Inicio. A link in may choose the period — Inicio's "cobrado hoy" arrives
 * asking for today.
 */
function urlFor(range, list, keep = {}) {
  const base = list ? `/reportes/${list}` : '/reportes';
  const query = range.grain === 'custom'
    ? `p=custom&d=${range.start}&h=${range.end}`
    : `p=${range.grain}&d=${range.start}`;
  const more = Object.entries(keep).filter(([, value]) => value)
    .map(([key, value]) => `&${key}=${encodeURIComponent(value)}`).join('');
  return `${base}?${query}${more}`;
}

function fromQuery(query = {}) {
  const isDay = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value || '');
  const anchor = isDay(query.d) ? query.d : today();
  if (query.p === 'custom' && isDay(query.h)) return customRange(anchor, query.h);
  // A month by default: the span somebody sitting down to read a report has in
  // mind, and a twelfth of the reading a year would cost on an idle open.
  return rangeFor(GRAINS.includes(query.p) ? query.p : 'month', anchor);
}
