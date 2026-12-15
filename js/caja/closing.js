/**
 * «Cerrar turno» — the end of a caja's day.
 *
 * Three slides at most, in the counter's own one-question-per-screen shape
 * (js/ui/flow.js): what the shift came to, the cash in the drawer when the
 * office asks for it to be counted, and the confirmation. Nothing is written
 * before the last one, so a cashier who pressed it by mistake walks back out
 * with the shift exactly as it was.
 *
 * **The count is blind.** Somebody counting a drawer who has just been told
 * what should be in it tends to find exactly that. So the slide that asks for
 * the count does not say what is expected; the difference is on the paper and
 * on the last screen, once the number can no longer follow it.
 *
 * Closing prints the corte by itself — that is the request this exists for —
 * and offers it again, because a printer out of paper is found out exactly
 * now.
 */

import { h } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { runFlow } from '../ui/flow.js';
import { posMoney, posNote, posSummary } from '../ui/pos-kit.js';
import {
  shiftFigures, shiftWhen, differenceWords, paidWords,
} from '../ui/shift-report.js';
import { printShift } from '../ui/print.js';
import { closeShift } from '../data/cajas.js';
import { shiftReport, lasted } from '../lib/caja.js';
import { money, plural } from '../lib/format.js';
import { formatDayLong } from '../lib/dates.js';
import { t } from '../lib/i18n.js';

/**
 * @param {object} params
 * @param {object} params.caja        `{ name, askCount }`
 * @param {Function} params.shift     () => the open shift, as it is now
 * @param {Function} params.takings   () => its receipts, as the screen has them
 * @param {Function} params.loaded    () => whether those receipts have arrived
 * @param {Function} params.business  () => the header of the store's slips
 * @param {Function} [params.who]     () => `{ id, name }` of whoever is at the counter with their own number, or null
 * @param {boolean} [params.stale]    a shift left open on another day
 * @param {Function} [params.onWritten]  (closed) — the moment the shift is closed in the database
 * @param {Function} params.onClosed  (closed, report) — once the last screen is left
 * @param {Function} params.onCancel  walked out without closing
 */
export function runClose({
  caja, shift, takings, loaded, business, who = () => null, stale = false, onWritten, onClosed, onCancel,
}) {
  const report = () => shiftReport(shift(), takings());
  let outcome = null;
  let waiting = null;

  return runFlow({
    title: t('Cerrar turno'),
    state: { counted: null },
    steps: () => {
      const now = report();
      return [
        {
          id: 'review',
          title: stale
            ? t('Quedó abierto el turno del {day}', { day: formatDayLong(shift().day, { year: false }) })
            : t('El turno de {name}', { name: caja.name }),
          hint: `${shiftWhen(now)} · ${lasted(now.lastsMs)}`,
          ready: () => loaded(),
          next: caja.askCount ? t('Contar el efectivo') : t('Siguiente'),
          build: (st, api) => {
            // Opened before the shift's payments arrived — a slow line, or
            // the PIN typed the instant the page came up: the slide is drawn
            // again when they do. It used to stay on «Leyendo…» with nothing
            // to press but Cancelar.
            clearInterval(waiting);
            if (!loaded()) {
              waiting = setInterval(() => {
                if (!loaded()) return;
                clearInterval(waiting);
                api.refresh();
              }, 400);
            }
            return h('div',
              stale ? posNote(t('Hay que cerrarlo, con su reporte, antes de empezar el de hoy.'), 'warn') : null,
              loaded()
                ? posSummary(shiftFigures(now, { drawer: !caja.askCount }))
                : posNote(t('Leyendo los pagos del turno…'), 'info'));
          },
        },
        caja.askCount ? {
          id: 'count',
          title: t('¿Cuánto efectivo hay en la caja?'),
          hint: t('Cuenta los billetes y las monedas del cajón, con el fondo con el que empezó.'),
          ready: (st) => st.counted !== null && st.counted >= 0,
          build: (st, api) => {
            // The keypad reports once as it is drawn; only a key is a count.
            let drawn = false;
            return posMoney({
              value: st.counted || '',
              onChange: (value) => {
                if (!drawn) { drawn = true; if (st.counted === null) return; }
                st.counted = value;
                api.revalidate();
              },
            });
          },
        } : null,
        {
          id: 'confirm',
          title: t('¿Cerrar el turno?'),
          hint: t('Se imprime el reporte, y la caja queda cerrada hasta que alguien escriba su PIN otra vez.'),
          last: true,
          next: t('Cerrar turno e imprimir'),
          build: (st) => posSummary([
            [t('Caja'), caja.name],
            who()?.name ? [t('Cierra'), who().name] : null,
            [t('Cobrado'), money(now.collected)],
            [t('Pagos'), String(now.payments)],
            [t('Clientes que pagaron'), String(now.clients), { total: true }],
            st.counted !== null ? [t('Efectivo contado'), money(st.counted)] : null,
          ]),
        },
      ].filter(Boolean);
    },
    commit: async (st) => {
      const receipts = takings();
      const closed = await closeShift(shift(), receipts, caja.askCount ? st.counted : null, who());
      const final = shiftReport(closed, receipts);
      outcome = { closed, report: final };
      try { onWritten?.(closed); } catch { /* the closing itself is done */ }
      // Not waited for: a print dialog left open must not hold the closing.
      printShift(closed, final, { business: business() }).catch(() => {});
      return outcome;
    },
    done: (st, { closed, report: final }) => ({
      what: t('Turno cerrado'),
      who: [
        caja.name,
        money(final.collected),
        plural(final.payments, 'pago', 'pagos'),
        paidWords(final.clients),
      ].join(' · '),
      extra: h('button.posbtn.posbtn--go', {
        type: 'button',
        onclick: () => printShift(closed, final, { business: business(), copy: true }).catch(() => {}),
      }, icon('printer'), h('span', t('Imprimir el reporte otra vez'))),
      note: final.counted != null
        ? t('Efectivo contado: {counted}. {difference}.', { counted: money(final.counted), difference: differenceWords(final) })
        : null,
      next: t('Listo'),
    }),
    onExit: (finished) => {
      clearInterval(waiting);
      return finished && outcome ? onClosed(outcome.closed, outcome.report) : onCancel();
    },
  });
}
