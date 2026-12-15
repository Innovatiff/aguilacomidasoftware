/**
 * A caja's shift, on the screen.
 *
 * The same figures the printed corte carries (`shiftSheet` in js/ui/print.js),
 * said in the same order, for the two places that show them: the caja itself,
 * when it closes, and the office, when somebody opens a corte.
 */

import { h } from '../lib/dom.js';
import { money, plural } from '../lib/format.js';
import { paymentMethodMeta } from '../lib/model.js';
import { lasted, msOf } from '../lib/caja.js';
import { formatTime, formatDayLong, dayKey, capitalize } from '../lib/dates.js';
import { t, tx } from '../lib/i18n.js';

/** "viernes 11 de diciembre · 8:02 a.m. – 4:31 p.m." */
export function shiftWhen(report) {
  if (!report.openedMs) return '';
  const opened = new Date(report.openedMs);
  const day = capitalize(formatDayLong(dayKey(opened), { year: false }));
  const until = report.closedMs ? ` – ${formatTime(new Date(report.closedMs))}` : '';
  return `${day} · ${formatTime(opened)}${until}`;
}

/** "1 cliente que pagó", "23 clientes que pagaron". */
export const paidWords = (count) => (Number(count) === 1
  ? t('1 cliente que pagó')
  : t('{n} clientes que pagaron', { n: Number(count) || 0 }));

/** "Faltan $7.00", "Sobran $2.00", "Cuadra" — what the count came to. */
export function differenceWords(report) {
  if (report.counted == null) return '';
  if (Math.abs(report.difference) < 0.005) return t('Cuadra');
  return report.difference < 0
    ? t('Faltan {amount}', { amount: money(Math.abs(report.difference)) })
    : t('Sobran {amount}', { amount: money(report.difference) });
}

/**
 * The figures of a shift, as rows: `[label, value, { total }]`.
 *
 * @param {object} report  `shiftReport(...)`
 * @param {object} [options]
 * @param {boolean} [options.drawer]  with what should be in the drawer — left
 *   out while somebody is still to count it, so the count is theirs
 */
export function shiftFigures(report, { drawer = true } = {}) {
  const people = report.cashiers || [];
  return [
    // Who was at the counter, when they came to it with a number of their own.
    people.length ? [t('En la caja'), people.join(', ')] : null,
    [t('Cobrado'), money(report.collected), { total: true }],
    ...report.byMethod.map((one) => [
      `${paymentMethodMeta(one.method).label} · ${plural(one.count, 'pago', 'pagos')}`, money(one.amount),
    ]),
    [t('Pagos'), String(report.payments)],
    [t('Clientes que pagaron'), String(report.clients), { total: true }],
    report.cancelled
      ? [t('Pagos cancelados'), `${report.cancelled} · −${money(report.cancelledAmount)}`] : null,
    report.held ? [t('Pagos por revisar'), String(report.held)] : null,
    report.actions.length ? [t('Otros movimientos'), String(report.actions.length)] : null,
    report.breaks ? [t('Bloqueos'), `${report.breaks} · ${lasted(report.breakMs)}`] : null,
    ...(drawer ? [
      report.float != null ? [t('Fondo inicial'), money(report.float)] : null,
      [t('Efectivo que debe haber'), money(report.expected)],
      report.counted != null ? [t('Efectivo contado'), money(report.counted)] : null,
      report.counted != null ? [t('Diferencia'), differenceWords(report), { total: true }] : null,
    ] : []),
  ].filter(Boolean);
}

/** Every payment of the shift, oldest first, as plain rows for a list. */
export function shiftPaymentRows(report) {
  return report.rows.map((row) => ({
    id: row.id,
    receipt: row,
    time: formatTime(new Date(msOf(row.at) || report.openedMs)),
    name: row.clientName || '—',
    folio: row.folio || '',
    method: paymentMethodMeta(row.method).label,
    amount: money(row.amount),
    cancelled: row.cancelled,
    held: !!row.held,
  }));
}

/** Everything else that was done, oldest first. */
export function shiftActionRows(report) {
  return report.actions.map((one) => ({
    time: formatTime(new Date(one.ms)),
    what: tx(one.what),
    who: tx(one.who),
  }));
}

/**
 * The two lists under the figures, for a screen with room: the payments and
 * the other movements. Plain markup both the panel and the caja can dress.
 */
export function shiftLists(report, { onReceipt } = {}) {
  const payments = shiftPaymentRows(report);
  const actions = shiftActionRows(report);
  return h('div.shiftlists',
    h('div.shiftlist',
      h('h3.shiftlist__h', t('Pagos del turno')),
      payments.length
        ? payments.map((row) => h(`${onReceipt ? 'button' : 'div'}.shiftrow${row.cancelled ? '.is-void' : ''}`,
            onReceipt ? { type: 'button', onclick: () => onReceipt(row.receipt) } : {},
            h('span.shiftrow__t', row.time),
            h('span.shiftrow__who',
              h('strong', row.name),
              h('em', [row.folio, row.method, row.held ? t('por revisar') : ''].filter(Boolean).join(' · '))),
            h('span.shiftrow__v', row.cancelled ? t('Cancelado') : row.amount)))
        : h('p.shiftlist__none', t('Sin pagos en este turno.'))),
    actions.length
      ? h('div.shiftlist',
          h('h3.shiftlist__h', t('Otros movimientos')),
          actions.map((row) => h('div.shiftrow',
            h('span.shiftrow__t', row.time),
            h('span.shiftrow__who', h('strong', row.what), row.who ? h('em', row.who) : null))))
      : null);
}
