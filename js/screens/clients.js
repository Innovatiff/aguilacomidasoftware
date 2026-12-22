/**
 * Clientes — the roster, and everything you do to somebody on it.
 *
 * This is where the kitchen spends its day, so it is built to answer the four
 * questions that actually get asked, in the order they get asked:
 *
 *   who owes me money · who is behind · who is active · who is broken
 *
 * Two things happen here that nobody has to remember to do. Fortnights that
 * closed without a bill are found and offered in one tap, because a period
 * that quietly ends unbilled is food already cooked and never charged. And
 * everybody overdue can be reminded at once, because opening twenty chats to
 * type the same sentence is how reminders stop being sent.
 *
 * Every row carries its own actions — charge, pause, message — so managing
 * somebody never costs a round trip through their file and back.
 *
 * On one of the store's cajas the same roster is a place to look somebody up
 * and nothing more: the bills waiting to be issued, who is behind and how
 * much, and the three figures over the list are the office's, and are not
 * drawn there (`caja()`). A row is the same row, and opens the same file.
 */

import { h } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { screen, topbarButton, lifetime } from '../ui/shell.js';
import {
  searchInput, chips, list, avatar, badge, emptyState, button, card, select,
  sectionLabel, statGrid, stat, skeletonRows, alert, dataErrorCard, tagList, noticeCard,
} from '../ui/kit.js';
import { toast, toastOk, toastBad, confirm, sheet } from '../ui/overlay.js';
import { openChargeSheet } from '../ui/charge-sheet.js';
import { openDebtSheet } from '../ui/debt-sheet.js';
import { openAdvanceSheet, openAdvanceReview } from '../ui/advance-sheet.js';
import { openStatusReview } from '../ui/status-review.js';
import { go } from '../lib/router.js';
import { session } from '../data/session.js';
import {
  store, subscribe, roster, invoicesFor, firstError, startStore,
  pendingBills, ensurePendingBills, forgetPendingBills, adoptPendingBills, statusDoubts,
} from '../data/store.js';
import { matchesSearch, setClientStatus, setEndsOn } from '../data/clients.js';
import { issueAll, byFarm, pendingBilling } from '../data/cycles.js';
import { postSystemMessage } from '../data/chat.js';
import { owedWords } from '../lib/billing-words.js';
import { money, moneyFull, number, plural } from '../lib/format.js';
import {
  formatDay, formatDayLong, today, addDays, humanDelta, daysBetween,
} from '../lib/dates.js';
import { errorText } from '../firebase.js';
import { t, inSpanish } from '../lib/i18n.js';
import { caja } from '../lib/mode.js';
import { allowed, journal } from '../data/station.js';

/** What each state looks like on a row, and what to call it. */
const STATE = {
  overdue:  { label: t('Vencido'),     tone: 'bad' },
  due:      { label: t('Por pagar'),   tone: 'warn' },
  // Money on the fortnight still running — left by the old way of taking
  // payments, and waiting to be put on the fortnight it was really for.
  advance:  { label: t('Pago adelantado'), tone: 'warn' },
  clear:    { label: t('Al corriente'), tone: 'ok' },
  paused:   { label: t('En pausa'),    tone: 'warn' },
  inactive: { label: t('Inactivo'),    tone: 'muted' },
};

/** Eating today and owing nothing for what was already served. */
const isCurrent = (row) => row.serving === 'active' && row.owed <= 0.005;

const FILTERS = [
  { value: 'all',      label: t('Todos'),      match: () => true },
  { value: 'overdue',  label: t('Vencidos'),   match: (row) => row.state === 'overdue' },
  { value: 'debt',     label: t('Deben'),      match: (row) => row.owed > 0 },
  /*
   * "Al corriente" is owing nothing for food already served — the only kind of
   * paid there is, since nothing is paid ahead. Inicio's tile counts this one
   * and links here; when the two disagreed, the number on the dashboard opened
   * a list that contradicted it.
   */
  { value: 'current',  label: t('Al corriente'), match: (row) => isCurrent(row) },
  { value: 'advance',  label: t('Pago adelantado'), match: (row) => row.advance },
  { value: 'active',   label: t('Activos'),    match: (row) => row.serving === 'active' },
  { value: 'paused',   label: t('En pausa'),   match: (row) => row.client.status === 'paused' },
  { value: 'inactive', label: t('Inactivos'),  match: (row) => row.client.status === 'inactive' },
  { value: 'diet',     label: t('Con restricciones'),
    match: (row) => (row.client.tags || []).length > 0 },
  // The migration list: everybody still on their rancho's placeholder cycle
  // rather than on a day somebody confirmed. It empties as payments come in.
  { value: 'nocycle',  label: t('Sin periodo fijo'),
    match: (row) => row.serving !== 'inactive' && !row.cycleSet },
  { value: 'gaps',     label: t('Revisar'),    match: (row) => row.hasGap },
];

/** Filters about money list the biggest debt first; the rest go alphabetical. */
const MONEY_FILTERS = new Set(['overdue', 'debt', 'pending']);

/**
 * The lists a caja has. Who owes, who is behind, who is square and the
 * office's lists of things to put right are how the business is doing, and
 * that is the office's; a cashier looks for a person.
 */
const CAJA_FILTERS = new Set(['all', 'paused', 'inactive', 'diet']);
const filtersHere = () => (caja() ? FILTERS.filter((one) => CAJA_FILTERS.has(one.value)) : FILTERS);

/** A status, as the shift's journal says it — in Spanish, as everything kept is. */
const STATUS_SAID = { active: 'Activo', paused: 'En pausa', inactive: 'Inactivo' };

export function renderClients(context) {
  // The billing scan below outlives a quick visit, so the screen has to be able
  // to say it is gone.
  const life = lifetime();
  let term = '';
  let filter = context.query.filter || 'all';
  // A list this computer does not have — typed into the address by hand on a
  // caja — is the whole roster, with nothing added up over it.
  if (!filtersHere().some((one) => one.value === filter)) filter = 'all';
  let farmId = context.query.farm || '';

  const author = () => ({ uid: session.uid, name: session.displayName });

  const draw = () => {
    const failure = firstError();

    screen({
      title: t('Clientes'),
      subtitle: t('{clients} en {farms}', { clients: store.clients.length, farms: plural(store.farms.length, 'rancho', 'ranchos') }),
      tab: 'clients',
      // A caja charges at its counter, and has no Cobranza to open.
      actions: caja()
        ? [topbarButton('bolt', { label: t('Acción rápida'), onClick: () => go('/rapido') })]
        : [
            topbarButton('cash', { label: t('Cobrar en la tienda'), onClick: () => go('/cobrar') }),
            topbarButton('receipt', { label: t('Cobranza'), onClick: () => go('/billing') }),
          ],
      sticky: h('div.searchbar.searchbar--tall',
        // Wraps rather than squeezing: on a phone the farm picker drops under
        // the search box instead of leaving it three words wide.
        h('div.row.row--wrap',
          h('div', { style: { flex: '3 1 220px', minWidth: 0 } }, searchInput({
            placeholder: t('Buscar por nombre, rancho o ubicación…'),
            value: term,
            onInput: (value) => { term = value; redraw(); },
          })),
          store.farms.length > 1
            ? h('div', { style: { flex: '1 1 200px', minWidth: 0 } }, select({
                value: farmId,
                options: [
                  { value: '', label: t('Todos los ranchos') },
                  ...store.farms.map((farm) => ({ value: farm.id, label: farm.name })),
                ],
                onchange: (event) => { farmId = event.target.value; draw(); },
              }))
            : null),
        h('div', { style: { marginTop: '10px' } },
          chips(filterChips(), filter, (value) => { filter = value; draw(); }))),
      body: failure
        ? h('div.page__inner', dataErrorCard(failure.error, { onRetry: () => startStore() }))
        : store.loaded.clients ? body() : skeletonRows(6),
      fab: allowed('newClient')
        ? h('button.fab', { type: 'button', onclick: () => go('/clients/new') },
            icon('userPlus'), t('Cliente'))
        : null,
    });
  };

  /** Redraws the results only, so typing never steals focus from the box. */
  function redraw() {
    const host = document.getElementById('roster');
    if (!host) return draw();
    host.replaceWith(results());
  }

  /* --- Data ---------------------------------------------------------------- */

  const all = () => roster().filter((row) => !farmId || row.client.farmId === farmId);

  function visible() {
    const rule = filtersHere().find((f) => f.value === filter) || FILTERS[0];
    const rows = all()
      .filter((row) => matchesSearch(row.client, term))
      .filter(rule.match);

    return MONEY_FILTERS.has(filter)
      ? rows.sort((a, b) => b.owed - a.owed || byName(a, b))
      : rows.sort(byName);
  }

  const byName = (a, b) =>
    String(a.client.name).localeCompare(String(b.client.name), 'es');

  function filterChips() {
    const rows = all();
    return filtersHere().map((f) => ({
      value: f.value,
      label: f.label,
      count: rows.filter(f.match).length,
    }));
  }

  /* --- Body ---------------------------------------------------------------- */

  function body() {
    // On a caja, the list and only the list: what is waiting to be billed,
    // who is behind and the totals over it are the office's to see.
    if (caja()) return h('div.page__inner.stack.stack-4', results());

    const rows = all();
    const owed = rows.reduce((sum, row) => sum + row.owed, 0);
    const overdue = rows.filter((row) => row.state === 'overdue');

    const ahead = rows.filter((row) => row.advance);

    return h('div.page__inner.stack.stack-4',
      ahead.length ? advanceBanner(ahead) : null,
      statusBanner(),
      billingBanner(),
      overdue.length ? remindBanner(overdue) : null,

      statGrid([
        stat({
          label: t('Activos'),
          value: number(rows.filter((row) => row.serving === 'active').length),
          foot: t('{count} en total', { count: rows.length }),
          onClick: () => { filter = 'active'; draw(); },
        }),
        stat({
          label: t('Deben'),
          value: money(owed, { round: true }),
          foot: `${plural(rows.filter((row) => row.owed > 0).length, 'cliente', 'clientes')}`,
          tone: owed > 0 ? 'accent' : 'ok',
          onClick: () => { filter = 'debt'; draw(); },
        }),
        stat({
          label: t('Al corriente'),
          // The same people its list shows: counted with the paused ones in,
          // the tile said 41 and opened a list of 38.
          value: number(rows.filter(isCurrent).length),
          foot: rows.some((row) => row.advance)
            ? t('{clients} por corregir', { clients: plural(rows.filter((row) => row.advance).length, 'con pago adelantado', 'con pago adelantado') })
            : t('Sin deber nada de lo ya servido'),
          tone: 'ok',
          onClick: () => { filter = rows.some((row) => row.advance) ? 'advance' : 'current'; draw(); },
        }),
      ], 3),

      results());
  }

  function results() {
    const rows = visible();
    if (!rows.length) return h('div', { id: 'roster' }, empty());

    return h('div.stack.stack-3', { id: 'roster' },
      sectionLabel(`${plural(rows.length, 'cliente', 'clientes')}`,
        MONEY_FILTERS.has(filter)
          ? h('span.t-sm.c-soft', money(rows.reduce((sum, row) => sum + row.owed, 0), { round: true }))
          : null),
      list(rows.map(clientRow), { card: true }));
  }

  function empty() {
    if (term) {
      return emptyState({
        icon: 'search', title: t('Sin resultados'),
        text: t('Ningún cliente coincide con “{term}”.', { term }),
      });
    }
    if (!store.clients.length) {
      return emptyState({
        icon: 'users',
        title: t('Todavía no hay clientes'),
        text: store.farms.length
          ? t('Entra a un rancho y registra a su gente ahí.')
          : t('Registra primero un rancho: los clientes viven dentro de uno.'),
        action: allowed(store.farms.length ? 'newClient' : 'newFarm')
          ? button(store.farms.length ? t('Registrar cliente') : t('Registrar rancho'), {
              icon: 'userPlus',
              onClick: () => go(store.farms.length ? '/clients/new' : '/farms/new'),
            })
          : null,
      });
    }
    return emptyState({
      icon: 'check', title: t('Nadie en este filtro'),
      text: filter === 'overdue' ? t('Nadie tiene pagos vencidos.') : t('Prueba con otro filtro.'),
    });
  }

  /* --- Row ----------------------------------------------------------------- */

  /**
   * Not a single tappable row: the name opens the file, but charging and
   * managing are right here, because those are what the row is usually opened
   * for and a round trip through the file costs four taps.
   */
  function clientRow(row) {
    const { client } = row;
    const meta = STATE[row.state] || STATE.clear;
    const owes = row.owed > 0;

    return h('div.crow',
      h('button.crow__main', {
        type: 'button',
        onclick: () => go(`/clients/${client.id}`),
      },
      avatar(client.name),
      h('div.item__main',
        h('div.item__title.truncate', client.name),
        h('div.item__meta.truncate',
          [client.farmName, client.locationName].filter(Boolean).join(' · ') || t('Sin ubicación')),
        // What they cannot eat, on the row itself: the kitchen asks this far
        // more often than it opens anybody's file.
        tagList(client.tags, { max: 3 })),
      h('div.crow__state',
        owes
          ? h('span.w-700', money(row.owed, { round: true }))
          : null,
        badge(meta.label, meta.tone),
        h('span.t-xs.c-faint.truncate', standing(row)))),

      h('div.crow__acts',
        client.status === 'inactive' ? null : button('', {
          variant: owes ? 'primary' : 'soft', size: 'sm', icon: 'cash',
          className: 'crow__pay', onClick: () => charge(row),
        }),
        button('', { variant: 'quiet', size: 'sm', icon: 'more', onClick: () => manage(row) })));
  }

  /** The one line under the badge: what this person's fortnight looks like. */
  function standing(row) {
    if (row.hasGap) {
      const [first] = [
        row.gaps.noPlace && t('sin ubicación'),
        row.gaps.noPlan && t('sin precio en su plan'),
      ].filter(Boolean);
      return t('Revisar: {issue}', { issue: first });
    }
    // A last day already written down is the most important thing about this
    // person today: it changes who cooks for them tomorrow.
    if (row.endsOn && row.serving === 'active') {
      return t('Termina {when} · {day}', { when: humanDelta(row.daysLeft), day: formatDay(row.endsOn) });
    }
    if (row.owed > 0) {
      const due = row.billing?.dueDate;
      // A bill saved long ago with no deadline: what they owe, and no date
      // that is not its own.
      if (row.billing?.hasDeadline === false) return owedWords(row.billing?.outstanding);
      return `${owedWords(row.billing?.outstanding)} · ${row.state === 'overdue'
        ? t('venció {when}', { when: humanDelta(daysBetween(today(), due)) })
        : t('vence {day}', { day: formatDay(due) })}`;
    }
    if (row.serving === 'inactive') {
      return row.endsOn ? t('Terminó el {day}', { day: formatDay(row.endsOn) }) : t('Ya no recibe comida');
    }
    if (row.serving === 'paused') {
      // Registered ahead (Programador): the day they start is what anybody asks.
      if (row.startsOn && row.startsOn > today()) return t('Empieza el {day}', { day: formatDay(row.startsOn) });
      // Paused by their last day: when it was is what anybody asks.
      return row.endsOn && row.endsOn < today()
        ? t('Terminó el {day} · en pausa', { day: formatDay(row.endsOn) })
        : t('Sin entregas por ahora');
    }
    if (row.advance) return t('Pago por adelantado · por corregir');
    return t('Paga el {day}', { day: formatDay(row.payDay) });
  }

  /* --- Automation ---------------------------------------------------------- */

  /**
   * Fortnights that ended without a bill.
   *
   * Looked for when the roster opens rather than waiting to be asked: this is
   * the money most easily lost, and the only reason it was ever lost is that
   * pressing the button was somebody's job to remember.
   *
   * The scan itself lives in the store and runs once a session, because it is
   * expensive — over a thousand document reads at this kitchen's size — and
   * re-running it on every visit to this screen is what exhausted Firestore's
   * daily quota and stopped the counter taking payments.
   */
  function billingBanner() {
    if (!store.loaded.clients || !store.loaded.pricing) return null;

    const pending = pendingBills();
    if (!pending) { ensurePendingBills(); return null; }
    if (!pending.rows.length) return null;

    return noticeCard({
      tone: 'brand', icon: 'receipt',
      title: `${plural(pending.rows.length, 'factura por emitir', 'facturas por emitir')}`,
      text: t('{periods} sin facturar · {amount} que todavía no se cobran.', {
        periods: plural(pending.periods, 'periodo cerrado', 'periodos cerrados'),
        amount: moneyFull(pending.total),
      }),
      cta: t('Revisar y emitir'),
      onClick: reviewPending,
    });
  }

  /**
   * Changes of status the system is only guessing about, where the guess is
   * moving somebody's bills today (js/ui/status-review.js). Above the bills
   * waiting to be issued, because the answer changes which ones those are.
   */
  function statusBanner() {
    if (!store.loaded.clients) return null;
    const doubts = statusDoubts();
    if (!doubts.length) return null;
    return noticeCard({
      tone: 'warn', icon: 'alert',
      title: plural(doubts.length, 'cambio de estado por revisar', 'cambios de estado por revisar'),
      text: t('El sistema no sabe cómo estaban antes, y de eso depende qué quincenas se les cobran.'),
      cta: t('Revisar'),
      onClick: async () => {
        const answered = await openStatusReview({ author: author() });
        // Which fortnights are theirs has changed: the scan looks again.
        if (answered) { forgetPendingBills(); if (life.alive()) draw(); }
      },
    });
  }

  /**
   * Money that went to a fortnight before it was served — what the old way of
   * taking payments did. First on the page because until it is put right, the
   * counter cannot take these people's next payment: the fortnight they come
   * to pay looks paid already.
   */
  function advanceBanner(ahead) {
    return noticeCard({
      tone: 'warn', icon: 'alert',
      title: plural(ahead.length, 'cliente con pago por adelantado', 'clientes con pago por adelantado'),
      text: t('Su pago quedó en una quincena antes de que se sirviera. Va a la quincena anterior, que es la que pagaron. Revisa y corrige.'),
      cta: t('Revisar'),
      onClick: () => reviewAdvance(ahead),
    });
  }

  async function reviewAdvance(ahead) {
    const fixed = await openAdvanceReview({
      clients: ahead.map((row) => row.client),
      author: author(),
    });
    // What was covered and what was not has changed; the scan for fortnights
    // never billed has to look again.
    if (fixed) forgetPendingBills();
  }

  function remindBanner(overdue) {
    const total = overdue.reduce((sum, row) => sum + row.owed, 0);
    return noticeCard({
      tone: 'bad', icon: 'alert',
      title: `${plural(overdue.length, 'cliente con pago vencido', 'clientes con pago vencido')}`,
      text: t('{amount} vencidos. Puedes recordarles a todos de una vez.', { amount: money(total) }),
      cta: t('Recordar a todos'),
      onClick: () => remindAll(overdue),
    });
  }

  /** Shows the whole run before writing a single bill. */
  async function reviewPending() {
    const { rows, total, unpriced, skipped } = pendingBills() || {};
    if (!rows) return;
    const left = (skipped?.paid || 0) + (skipped?.notYet || 0) + (skipped?.ended || 0)
      + (skipped?.off || 0);

    const ok = await sheet({
      title: t('Periodos sin facturar'),
      build: (close) => h('div.stack.stack-4',
        alert(rows.length === 1
          ? t('Se emitirá 1 factura por {amount}, al precio del plan de cada quien.', { amount: moneyFull(total) })
          : t('Se emitirán {invoices} por {amount}, al precio del plan de cada quien.', {
            invoices: plural(rows.length, 'factura', 'facturas'), amount: moneyFull(total),
          }), 'brand', 'receipt'),
        unpriced.length
          ? alert(t('{clients} fuera por no tener precio en su plan. Ponlo en Ajustes → Precios.', {
            clients: plural(unpriced.length, 'cliente queda', 'clientes quedan'),
          }), 'warn')
          : null,
        card(h('div.stack.stack-2', byFarm(rows).map((farm) => h('div.row.row--between',
          h('span.truncate', farm.name),
          h('span.w-600', `${plural(farm.count, 'factura', 'facturas')} · ${money(farm.amount)}`))))),

        // What the scan chose not to bill, and why. A run that quietly drops
        // half its work reads as if there was never anything there.
        left
          ? h('div.stack.stack-1',
              h('div.t-xs.upper.c-faint.w-700', t('Se dejaron fuera')),
              skipped.paid
                ? h('p.t-sm.c-soft', t('{periods} por lo que pagaron antes del sistema.', {
                  periods: plural(skipped.paid, 'periodo ya cubierto', 'periodos ya cubiertos'),
                }))
                : null,
              skipped.notYet
                ? h('p.t-sm.c-soft', t('{periods} a la fecha en que esas personas empezaron a comer aquí.', {
                  periods: plural(skipped.notYet, 'periodo anterior', 'periodos anteriores'),
                }))
                : null,
              skipped.ended
                ? h('p.t-sm.c-soft', t('{periods} al último día de personas que ya terminaron.', {
                  periods: plural(skipped.ended, 'periodo posterior', 'periodos posteriores'),
                }))
                : null,
              skipped.off
                ? h('p.t-sm.c-soft', t('{periods} que empezaron con esas personas en pausa.', {
                  periods: plural(skipped.off, 'periodo', 'periodos'),
                }))
                : null)
          : null,

        h('p.t-xs.c-faint', t('Sólo se factura a quien recibió comida en el periodo, cada quien con el suyo: semanal o quincenal. Un periodo que ya tenía factura no se toca.')),
        button(t('Emitir las facturas'), {
          variant: 'primary', block: true, onClick: () => close(true),
        })),
    });
    if (!ok) return;

    try {
      // The list she reviewed was worked out when this computer opened
      // Clientes, which can be hours ago. A payment, a pay day that moved, a
      // balance brought over from the notebook since then all change what is
      // left to bill — and bills written from the old list were charged on
      // top of them. So it is worked out again now, and only issued if it is
      // still the list she said yes to.
      const fresh = await pendingBilling(store.clients, store.pricing);
      if (fresh.rows.length !== rows.length || Math.abs(fresh.total - total) > 0.005) {
        adoptPendingBills(fresh);
        toast(t('La lista cambió desde que se calculó. Revísala otra vez antes de emitir.'), '', 7000);
        if (life.alive()) draw();
        return;
      }
      const issued = await issueAll(fresh.rows, author());
      // Issuing is the one thing that makes the scan's answer stale, so it is
      // the one thing that asks for it again.
      forgetPendingBills();
      toastOk(`${plural(issued, 'factura emitida', 'facturas emitidas')}`);
      // Writing a few hundred bills takes a while; the toast still belongs to
      // her wherever she is, but the roster only paints if it is still hers.
      if (life.alive()) draw();
    } catch (error) {
      toastBad(errorText(error));
    }
  }

  /** One message each, sent in one go, saying what they owe and by when. */
  async function remindAll(overdue) {
    const ok = await confirm({
      title: t('Recordar a todos'),
      message: t('Se enviará un mensaje a {clients} con su saldo y su fecha vencida. Les llega en su app, en su propio chat.', {
        clients: plural(overdue.length, 'cliente', 'clientes'),
      }),
      confirmLabel: t('Enviar recordatorios'),
      icon: 'chat',
    });
    if (!ok) return;

    let sent = 0;
    for (const row of overdue) {
      const due = row.billing?.dueDate;
      try {
        await postSystemMessage(row.client.id, inSpanish(() =>
          `Recordatorio: tiene ${money(row.owed)} pendientes de pago`
          + `${due ? `, vencidos desde el ${formatDay(due)}` : ''}. `
          + 'Puede pagar en la cocina cuando guste; ahí mismo le damos su recibo.'),
          { meta: { kind: 'reminder', amount: row.owed }, notify: true });
        sent += 1;
      } catch {
        // One failed message must not stop the other nineteen.
      }
    }
    toastOk(`${plural(sent, 'recordatorio enviado', 'recordatorios enviados')}`);
  }

  /* --- Per-client actions --------------------------------------------------- */

  async function charge(row) {
    const receipt = await openChargeSheet({
      client: row.client,
      pricing: store.pricing,
      author: author(),
    });
    if (receipt) go(`/receipts/${receipt.id}`);
  }

  /** Money they owe that no fortnight produced — a bag of something, a repair. */
  async function addDebt(row) {
    await openDebtSheet({
      client: row.client,
      invoices: invoicesFor(row.client.id),
      author: author(),
    });
  }

  /** Everything you can do to somebody without leaving the list. */
  async function manage(row) {
    const { client } = row;

    await sheet({
      title: client.name,
      build: (close) => h('div.stack.stack-3',
        h('p.t-sm.c-soft',
          [client.farmName, client.locationName].filter(Boolean).join(' · ')
          + ` · ${t('{meals}/día', { meals: plural(client.mealsPerDay, 'comida', 'comidas') })}`),

        row.owed > 0
          ? alert(t('Debe {amount} en {owed}.', { amount: money(row.owed), owed: owedWords(row.billing?.outstanding) }),
              row.state === 'overdue' ? 'bad' : 'warn')
          : row.advance
            ? alert(t('Tiene un pago puesto en una quincena antes de que se sirviera. Aquí no se paga por adelantado: va a la quincena anterior, que es la que pagó.'), 'warn')
            : alert(row.paysRunning
              ? t('Al corriente. Su quincena en curso se paga el {day}, cuando termine.', { day: formatDay(row.payDay) })
              // Started with it already under way: it is not charged to them.
              : t('Al corriente. La que está en curso no se le cobra: su primer pago es el {day}.', { day: formatDay(row.payDay) }), 'ok'),

        row.advance
          ? button(t('Revisar y corregir'), {
              variant: 'soft', block: true, icon: 'check',
              onClick: async () => {
                close();
                const done = await openAdvanceSheet({ client, author: author() });
                if (done) forgetPendingBills();
              },
            })
          : null,

        button(t('Cobrar'), {
          variant: 'primary', block: true, icon: 'cash',
          onClick: () => { close(); charge(row); },
        }),
        // From here down, what a caja shows is what the office left switched
        // on for it (Cajas → «Qué puede hacer»); in the office, all of it.
        allowed('debt')
          ? button(t('Agregar una deuda'), {
              variant: 'ghost', block: true, icon: 'plus',
              onClick: () => { close(); addDebt(row); },
            })
          : null,
        button(t('Ver ficha completa'), {
          variant: 'ghost', block: true, icon: 'users',
          onClick: () => { close(); go(`/clients/${client.id}`); },
        }),
        // The messages are the office's: a caja has no inbox to answer from.
        caja() ? null : button(t('Enviar mensaje'), {
          variant: 'ghost', block: true, icon: 'chat',
          onClick: () => { close(); go(`/chat/${client.id}`); },
        }),
        button(t('Editar'), {
          variant: 'ghost', block: true, icon: 'edit',
          onClick: () => { close(); go(`/clients/${client.id}/edit`); },
        }),

        allowed('lastDay') ? h('div.divider') : null,

        // "Pagó y se va el jueves" — two taps, from the list, without opening
        // anybody's file. It is the thing a manager is told at the gate.
        allowed('lastDay') ? h('div.stack.stack-2',
          h('div.t-xs.upper.c-faint.w-700',
            client.endsOn ? t('Termina el {day}', { day: formatDay(client.endsOn) }) : t('Último día que se le sirve')),
          h('div.row.row--wrap', { style: { gap: '6px' } },
            [[t('Hoy'), 0], [t('Mañana'), 1], [t('En 2 días'), 2], [t('En 3 días'), 3], [t('En 7 días'), 7]].map(
              ([label, days]) => button(label, {
                variant: 'soft', size: 'sm',
                onClick: async () => { close(); await lastDay(client, addDays(today(), days)); },
              })),
            client.endsOn
              ? button(t('Quitar'), {
                  variant: 'ghost', size: 'sm',
                  onClick: async () => { close(); await lastDay(client, ''); },
                })
              : null)) : null,

        allowed('status') ? h('div.divider') : null,
        allowed('status') ? statusButton(client, close) : null),
    });
  }

  async function lastDay(client, endsOn) {
    try {
      await setEndsOn(client.id, endsOn);
      toastOk(endsOn
        ? t('{name} termina el {day}', { name: client.name, day: formatDayLong(endsOn) })
        : t('{name} sigue sin fecha de término', { name: client.name }));
    } catch (error) { toastBad(errorText(error)); }
  }

  /**
   * Pausing and reactivating, from the row.
   *
   * Paused is the one that matters day to day — somebody goes home for three
   * weeks — and it is reversible, so it does not ask for confirmation.
   * Inactive ends the relationship, so it does.
   */
  function statusButton(client, close) {
    if (client.status === 'active') {
      return h('div.stack.stack-2',
        button(t('Poner en pausa'), {
          variant: 'ghost', block: true, icon: 'pause',
          onClick: async () => { close(); await setStatus(client, 'paused', t('Cliente en pausa')); },
        }),
        button(t('Marcar inactivo'), {
          variant: 'danger-soft', block: true, icon: 'ban',
          onClick: async () => {
            close();
            if (!await confirm({
              title: t('Marcar inactivo a {name}', { name: client.name }),
              message: t('Deja de aparecer en las rutas y no se le vuelve a facturar. Lo que deba sigue registrado y su historial se conserva.'),
              confirmLabel: t('Marcar inactivo'), tone: 'danger', icon: 'ban',
            })) return;
            await setStatus(client, 'inactive', t('Cliente inactivo'));
          },
        }));
    }

    return button(client.status === 'paused' ? t('Reactivar') : t('Volver a activar'), {
      variant: 'ok', block: true, icon: 'play',
      onClick: async () => { close(); await setStatus(client, 'active', t('Cliente activo')); },
    });
  }

  async function setStatus(client, status, message) {
    try {
      await setClientStatus(client.id, status, client);
      // On a caja, for its corte. (Nothing, in the office.)
      journal({ k: 'status', what: 'Pausar o reactivar', who: `${STATUS_SAID[status] || status} · ${client.name}` });
      toastOk(message);
    } catch (error) { toastBad(errorText(error)); }
  }

  // Data arrives all day — a payment, a message. While somebody is typing in
  // the search box only the list follows it, or the box would be rebuilt
  // under their fingers and lose the cursor.
  // (This screen's box: the first call always draws the whole screen, or
  // arriving with the cursor in another screen's search box would leave that
  // screen standing here.)
  let drawn = false;
  return life.ending(subscribe(() => {
    if (drawn && document.activeElement?.closest?.('.searchbar')) { redraw(); return; }
    drawn = true;
    draw();
  }));
}
