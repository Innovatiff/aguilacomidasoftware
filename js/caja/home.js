/**
 * Inicio, on a caja.
 *
 * What a cashier lands on after the PIN: the shift that is open on this caja
 * — what it has taken, how it was paid, by how many people, since when — the
 * way to the counter («Acción rápida»), and the few places a caja has besides
 * it.
 *
 * None of the business is here. What the clients owe, who is behind, how the
 * fortnight is going: that is the office's Inicio (js/screens/dashboard.js),
 * and it stays in the office. Every figure on this screen is added up from
 * this caja's own shift — the receipts that carry it and its journal — which
 * is money and work the cashier already has in front of them, and the same
 * figures the corte prints when the shift closes (`shiftReport`).
 *
 * One thing the corte keeps back, this screen keeps back too: on a caja whose
 * drawer is counted at closing, what *should* be in the drawer is not said
 * before the count (see js/caja/closing.js — the count is blind).
 */

import { h } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { screen } from '../ui/shell.js';
import {
  card, stat, statGrid, button, itemRow, list, badge, sectionLabel, noticeCard, statusDot, meter,
} from '../ui/kit.js';
import { go } from '../lib/router.js';
import { store, subscribe } from '../data/store.js';
import {
  station, watchStation, lockStation, closeStation, allowed,
} from '../data/station.js';
import { shiftReport, lasted, msOf } from '../lib/caja.js';
import { shiftActionRows, paidWords } from '../ui/shift-report.js';
import { paymentMethodMeta } from '../lib/model.js';
import { money, plural, percent } from '../lib/format.js';
import { formatTime, formatDayLong, today, capitalize } from '../lib/dates.js';
import { t } from '../lib/i18n.js';

/** How many payments, and how many other movements, the screen lists at first. */
const SHOWN = 6;

export function renderCajaHome() {
  // Asked for with «Ver todos»; back to the short lists on the next visit.
  let allPayments = false;
  let allActions = false;

  const draw = () => {
    screen({
      title: t('Inicio'),
      subtitle: [station.name, capitalize(formatDayLong(today()))].filter(Boolean).join(' · '),
      tab: 'home',
      body: body(),
    });
  };

  function body() {
    const shift = station.shift;
    // Not a state the page stays in: the keypad is over it by the time a
    // shift is gone. Drawn anyway, so nothing ever shows a blank.
    if (!shift) {
      return h('div.page__inner.stack.stack-4',
        card(h('p.t-sm.c-soft.center', t('No hay un turno abierto en esta caja.'))),
        actions());
    }

    const report = shiftReport(shift, station.takings);
    return h('div.page__inner.stack.stack-4.cajahome',
      hero(report),
      figures(report),
      // The ways in before anything that can grow: however many reminders
      // today has, the counter is where it was yesterday, above the fold.
      actions(),
      flags(report),
      reminders(),
      h('div.cajahome__cols',
        payments(report),
        h('div.stack.stack-4', methods(report), others(report))),
      ending(report));
  }

  /* --- The shift, at a glance ------------------------------------------------ */

  function hero(report) {
    const who = station.who?.name || '';
    return h('div.hero.hero--money.hero--shift',
      h('div.hero__main',
        h('div.hero__eyebrow.cajahome__live',
          statusDot('ok', true),
          h('span', t('Turno abierto · {caja}', { caja: station.name || t('Caja') }))),
        h('div.hero__title', { id: 'caja-collected' }, money(report.collected)),
        h('div.hero__note', who
          ? t('Cobrado en este turno · en el mostrador, {name}', { name: who })
          : t('Cobrado en este turno'))),

      h('div.hero__stats',
        heroStat(money(report.cash), t('En efectivo')),
        heroStat(money(report.other), t('Otras formas de pago')),
        heroStat(h('span', { id: 'caja-lasts' }, lasted(report.lastsMs)),
          t('Abierto desde las {time}', { time: formatTime(new Date(report.openedMs)) }))));
  }

  const heroStat = (value, label) =>
    h('div', h('div.hero__stat-v', value), h('div.hero__stat-l', label));

  /** The four numbers under the money: the same ones the corte leads with. */
  function figures(report) {
    const last = report.rows.filter((row) => !row.cancelled).slice(-1)[0];
    const blind = station.caja?.askCount === true;

    return statGrid([
      stat({
        label: t('Pagos'),
        value: String(report.payments),
        foot: last
          ? t('El último, a las {time}', { time: formatTime(new Date(msOf(last.at) || Date.now())) })
          : t('Sin pagos todavía'),
        tone: report.payments ? 'accent' : undefined,
      }),
      stat({
        label: t('Clientes que pagaron'),
        value: String(report.clients),
        foot: report.payments > report.clients
          ? t('{count} pagaron más de una vez', { count: report.payments - report.clients })
          : t('Personas, no pagos'),
      }),
      // What the drawer should hold — unless it is counted at closing: then
      // the count is the cashier's, and the number waits for it.
      blind
        ? stat({
          label: t('Efectivo en el cajón'),
          value: h('span.cajahome__words', t('Se cuenta al cerrar')),
          foot: t('La oficina pide contarlo sin ver la cuenta'),
        })
        : stat({
          label: t('Efectivo que debe haber'),
          value: money(report.expected),
          foot: report.float != null
            ? t('Fondo de {float} + efectivo cobrado', { float: money(report.float) })
            : t('El efectivo cobrado en este turno'),
          tone: 'ok',
        }),
      stat({
        label: t('Otros movimientos'),
        value: String(report.actions.length),
        foot: report.breaks
          ? t('{breaks} · {time}', { breaks: plural(report.breaks, 'bloqueo', 'bloqueos'), time: lasted(report.breakMs) })
          : t('Cambios, altas y programados'),
      }),
    ], 4);
  }

  /** What the shift has that somebody should look at: said only when it has. */
  function flags(report) {
    const rows = [];
    if (report.held) {
      rows.push(noticeCard({
        tone: 'warn', icon: 'alert',
        title: plural(report.held, 'pago por revisar', 'pagos por revisar'),
        text: t('Entraron completos, sin repartirse en sus quincenas, porque no había internet. El dinero está registrado; la oficina los reparte.'),
      }));
    }
    if (report.cancelled) {
      rows.push(noticeCard({
        tone: 'bad', icon: 'ban',
        title: plural(report.cancelled, 'pago cancelado', 'pagos cancelados'),
        text: t('{amount} que ya no cuentan en este turno.', { amount: money(report.cancelledAmount) }),
      }));
    }
    return rows.length ? h('div.stack.stack-2', rows) : null;
  }

  /** The Programador's reminders for today — the one thing here that is not the shift. */
  function reminders() {
    if (!allowed('schedule')) return null;
    const rows = [];
    for (const set of store.schedule.filter((one) => one.state === 'remind')) {
      const v = set.value || {};
      rows.push(noticeCard({
        tone: 'info', icon: 'bell',
        title: t('Recordatorio: {name}', { name: set.clientName || t('para hoy') }),
        text: [v.amount ? money(v.amount) : '', v.note].filter(Boolean).join(' · '),
        cta: t('Ver'), onClick: () => go('/programador'),
      }));
    }
    const failed = store.schedule.filter((one) => one.state === 'failed');
    if (failed.length) {
      rows.push(noticeCard({
        tone: 'bad', icon: 'clock',
        title: t('{changes} hacer', {
          changes: plural(failed.length, 'cambio programado no se pudo', 'cambios programados no se pudieron'),
        }),
        text: failed.map((one) => one.clientName || one.value?.name || '').filter(Boolean).slice(0, 3).join(', ')
          || t('Revísalo en el Programador.'),
        cta: t('Revisar'), onClick: () => go('/programador'),
      }));
    }
    return rows.length ? h('div.stack.stack-2', rows) : null;
  }

  /* --- Where to go ------------------------------------------------------------ */

  function actions() {
    return h('div.stack.stack-3',
      sectionLabel(t('Acciones')),
      h('div.stack.stack-2',
        // The counter. The loudest thing on the page, as it is in the office:
        // on this computer it is where the day is spent.
        h('button.quickcta', { type: 'button', id: 'caja-quick', onclick: () => go('/rapido') },
          h('span.quickcta__ico', icon('bolt')),
          h('span.grow',
            h('span.quickcta__t', { style: { display: 'block' } }, t('Acción rápida')),
            h('span.quickcta__s', t('La pantalla del mostrador: cobrar, comidas, días…'))),
          icon('chevronR')),
        h('div.shortcuts.shortcuts--caja',
          shortcut(t('Abrir la libreta'), 'clipboard', '/libreta'),
          shortcut(t('Ver los ranchos'), 'farm', '/farms'),
          shortcut(t('Buscar un cliente'), 'users', '/clients'),
          allowed('newClient') ? shortcut(t('Registrar un cliente'), 'userPlus', '/clients/new') : null,
          allowed('schedule') ? shortcut(t('Programar un cambio'), 'clock', '/programador') : null)));
  }

  const shortcut = (label, ico, path) =>
    h('button.shortcut', { type: 'button', onclick: () => go(path) },
      h('span.shortcut__ico', icon(ico)),
      h('span.shortcut__t', label));

  /* --- What came in ------------------------------------------------------------ */

  /** The shift's payments, newest first — each one opens its receipt. */
  function payments(report) {
    const rows = [...report.rows].reverse();
    const shown = allPayments ? rows : rows.slice(0, SHOWN);

    return h('div.stack.stack-3',
      sectionLabel(t('Pagos de este turno'), rows.length > SHOWN
        ? h('button.btn.btn--quiet.btn--sm', {
            type: 'button', onclick: () => { allPayments = !allPayments; draw(); },
          }, allPayments ? t('Ver menos') : t('Ver los {count}', { count: rows.length }))
        : null),
      rows.length
        ? list(shown.map((row) => {
            const method = paymentMethodMeta(row.method);
            return itemRow({
              lead: h('div.avatar.avatar--sm', {
                style: row.cancelled
                  ? { background: 'var(--bad-50)', color: 'var(--bad-600)' }
                  : { background: 'var(--ok-50)', color: 'var(--ok-600)' },
              }, icon(row.cancelled ? 'refresh' : method.icon)),
              title: row.clientName || '—',
              meta: [formatTime(new Date(msOf(row.at) || report.openedMs)), method.label, row.folio,
                row.takenByName && row.takenByName !== station.name ? row.takenByName : '']
                .filter(Boolean).join(' · '),
              end: row.cancelled
                ? badge(t('Cancelado'), 'bad')
                : [h('span.w-700', money(row.amount)), row.held ? badge(t('Por revisar'), 'warn') : null].filter(Boolean),
              onClick: () => go(`/receipts/${row.id}`),
            });
          }), { card: true })
        : card(h('div.cajahome__none',
            h('span.cajahome__noneico', icon('cash')),
            h('p.t-sm.c-soft', t('Todavía no se cobra nada en este turno. Los pagos aparecen aquí conforme entran.')))));
  }

  /** How it was paid: one line a way, and how much of the shift each one is. */
  function methods(report) {
    if (!report.byMethod.length) return null;
    return h('div.stack.stack-3',
      sectionLabel(t('Cómo pagaron')),
      card(h('div.stack.stack-3', report.byMethod.map((one) => {
        const meta = paymentMethodMeta(one.method);
        return h('div.cajahome__method',
          h('div.row.row--between',
            h('div.row', { style: { gap: 'var(--s2)', minWidth: 0 } },
              h('span.c-faint', icon(meta.icon)),
              h('span.w-650.truncate', meta.label),
              h('span.t-sm.c-soft', plural(one.count, 'pago', 'pagos'))),
            h('span.w-700', money(one.amount))),
          meter(percent(one.amount, report.collected), { tone: one.method === 'cash' ? 'ok' : null }));
      }))));
  }

  /** Everything else the shift did, newest first: the journal the corte prints. */
  function others(report) {
    const rows = shiftActionRows(report).reverse();
    const shown = allActions ? rows : rows.slice(0, SHOWN);

    return h('div.stack.stack-3',
      sectionLabel(t('Otros movimientos'), rows.length > SHOWN
        ? h('button.btn.btn--quiet.btn--sm', {
            type: 'button', onclick: () => { allActions = !allActions; draw(); },
          }, allActions ? t('Ver menos') : t('Ver los {count}', { count: rows.length }))
        : null),
      rows.length
        ? card(h('div.shiftlist.cajahome__journal', shown.map((row) => h('div.shiftrow',
            h('span.shiftrow__t', row.time),
            h('span.shiftrow__who', h('strong', row.what), row.who ? h('em', row.who) : null)))))
        : card(h('p.t-sm.c-soft', t('Lo que se haga además de cobrar —un cambio de comidas, un cliente nuevo, una deuda— queda anotado aquí y sale en el reporte del turno.'))));
  }

  /* --- The end of it ------------------------------------------------------------ */

  /** The two buttons a caja has that the office does not. */
  function ending(report) {
    return h('div.cajahome__end',
      h('div.cajahome__endtext',
        h('div.w-650', t('¿Sales un momento, o ya terminaste?')),
        h('div.t-sm.c-soft', t('Bloquear deja el turno abierto y pide el PIN para seguir. Cerrar turno imprime el reporte: lo cobrado y {clients}.', {
          clients: paidWords(report.clients),
        }))),
      h('div.cajahome__endbtns',
        button(t('Bloquear la caja'), {
          variant: 'ghost', icon: 'lock', onClick: () => lockStation(),
        }),
        button(t('Cerrar turno'), {
          variant: 'dark', icon: 'logout', onClick: () => closeStation(),
        })));
  }

  // How long it has been open moves by itself; the rest moves when something
  // happens. Only the two words are rewritten — drawing the page again every
  // minute would take a button from under a finger for nothing.
  const clock = setInterval(() => {
    const node = document.getElementById('caja-lasts');
    if (node && station.shift) node.textContent = lasted(shiftReport(station.shift, []).lastsMs);
  }, 30 * 1000);

  const stops = [subscribe(draw), watchStation(draw)];
  return () => {
    clearInterval(clock);
    for (const stop of stops) { try { stop(); } catch { /* already gone */ } }
  };
}
