/**
 * The delivery app's home: the libreta in hand, and what to do with it.
 *
 * For somebody delivering that is one libreta — the one the office gave them —
 * and one big button. For the office it is both libretas, each with the three
 * things that can be done to a route: ride it to save where every stop is
 * («Armar la ruta»), look at it and ask for a better order («Ver la ruta»),
 * and deliver it.
 */

import { h } from '../../lib/dom.js';
import { button, alert, card, skeletonRows, badge } from '../../ui/kit.js';
import { toastOk, toastBad } from '../../ui/overlay.js';
import { frame, barButton, go, calm } from '../frame.js';
import {
  live, subscribe, isReady, linesNow, stopsOf, watchLine, dayStops, carrying, sumLoad,
  deliveryRulesMissing, kitchenPoint,
} from '../state.js';
import { me, canRoute, myLines } from '../session.js';
import { rideOf } from '../local.js';
import { watchWaiting, retryWaiting, refused } from '../sync.js';
import { shareText, rideAsText } from '../share.js';
import { pointCount } from '../../lib/route.js';
import { openMenu } from './menu.js';
import { viewBuild } from './build.js';
import { viewPlan } from './plan.js';
import { viewDeliver } from './deliver.js';
import { formatDayLong, capitalize, greeting } from '../../lib/dates.js';
import { plural } from '../../lib/format.js';
import { t } from '../../lib/i18n.js';

/** @param {object} params `{ onStand }` — the person hands the phone to somebody else */
export function viewHome({ onStand } = {}) {
  let waitingNow = [];

  function lineCard(line) {
    const stops = stopsOf(line.id);
    const points = pointCount(stops);
    const today = dayStops(line.id);
    const mine = carrying(today.stops);
    const load = sumLoad(mine);
    const delivered = mine.filter((stop) => stop.done).length;
    const ride = rideOf(line.id);
    const riding = ride && !ride.finishedAt;

    const facts = [];
    facts.push(points.total
      ? (points.missing
        ? t('{with} de {total} paradas con ubicación guardada', { with: points.withPoint, total: points.total })
        : t('{total} paradas, todas con ubicación guardada', { total: points.total }))
      : t('Esta libreta todavía no tiene ubicaciones.'));

    return card(h('div.stack.stack-3',
      h('div.row.row--between',
        h('div.ent-line__name', line.name),
        today.day?.finishedAt
          ? badge(t('Entregada hoy'), 'ok', 'check')
          : (today.day?.startedAt ? badge(t('En camino'), 'brand', 'truck') : null)),

      today.counted
        ? h('div.ent-load',
            h('div.ent-load__n', h('strong', String(mine.length)), h('span', mine.length === 1 ? t('parada hoy') : t('paradas hoy'))),
            h('div.ent-load__n', h('strong', String(load.bags)), h('span', load.bags === 1 ? t('bolsa') : t('bolsas'))),
            h('div.ent-load__n', h('strong', String(load.plates)), h('span', load.plates === 1 ? t('comida') : t('comidas'))))
        : h('p.t-sm.c-soft', t('La cocina todavía no publica lo que lleva hoy cada parada. Se ve aquí en cuanto abran el empaque.')),

      today.day?.startedAt && mine.length
        ? h('div.ent-progress',
            h('div.ent-progress__bar', h('span', { style: { width: `${Math.round((delivered / mine.length) * 100)}%` } })),
            h('div.t-sm.c-soft', t('{done} de {total} entregadas', { done: delivered, total: mine.length })))
        : null,

      h('p.t-sm.c-soft', facts.join(' · ')),

      riding ? alert(t('Hay un recorrido sin terminar: {n} guardadas.', {
        n: plural(ride.points.length, 'parada', 'paradas'),
      }), 'info') : null,

      actions(line, {
        points, riding,
        going: !!today.day?.startedAt && !today.day?.finishedAt,
        over: !!today.day?.finishedAt,
      })));
  }

  /**
   * The big button is whatever comes next for this route. A route nobody has
   * ridden yet has nothing to deliver *to* — no stop has a point — so for
   * whoever may arm it, arming it is the thing to do; after that, delivering.
   */
  function actions(line, { points, riding, going, over }) {
    // Delivered already: the day is there to look at, not a thing left to do.
    const deliver = (primary) => button(over ? t('Ver la entrega de hoy') : (going ? t('Seguir entregando') : t('Entregar')), {
      variant: primary ? (over ? 'soft' : 'primary') : 'ghost', block: primary, size: primary ? 'lg' : undefined,
      icon: over ? 'check' : 'truck',
      disabled: !points.total,
      onClick: () => go(viewDeliver, { lineId: line.id }),
    });
    const build = (primary) => button(riding ? t('Seguir el recorrido') : t('Armar la ruta'), {
      variant: primary ? 'primary' : 'soft', block: primary, size: primary ? 'lg' : undefined, icon: 'pin',
      onClick: () => go(viewBuild, { lineId: line.id }),
    });
    const look = button(t('Ver la ruta'), { variant: 'ghost', icon: 'route', onClick: () => go(viewPlan, { lineId: line.id }) });

    const armFirst = canRoute() && (riding || points.withPoint === 0) && !going;
    return h('div.stack.stack-2',
      armFirst ? build(true) : deliver(true),
      h('div.btn-group', look, canRoute() ? (armFirst ? deliver(false) : build(false)) : null));
  }

  function waitingCard() {
    if (!waitingNow.length) return null;
    const stuck = refused(waitingNow) || deliveryRulesMissing();
    return alert(h('div.stack.stack-2',
      h('span', stuck
        ? t('Lo que guardaste está en este teléfono, pero la base de datos todavía no lo acepta: falta publicar las reglas nuevas en Firebase. No se pierde, y sube solo en cuanto estén.')
        : t('Hay cambios esperando señal para subir. No cierres sesión en este teléfono hasta que suban.')),
      h('div.btn-group',
        button(t('Intentar ahora'), { variant: 'soft', size: 'sm', icon: 'refresh', onClick: () => { retryWaiting(); toastOk(t('Intentando…')); } }),
        button(t('Compartir lo guardado'), {
          variant: 'ghost', size: 'sm', icon: 'send',
          onClick: async () => {
            const text = linesNow().map((line) => rideAsText(line, stopsOf(line.id), kitchenPoint())).join('\n\n');
            const how = await shareText(t('Rutas de El Águila'), text);
            if (how === 'copied') toastOk(t('Copiado: pégalo en un mensaje.'));
            else if (how === 'failed') toastBad(t('No se pudo compartir desde este teléfono.'));
          },
        }))), stuck ? 'warn' : 'info');
  }

  function body() {
    if (!isReady()) return h('div.ent-inner', skeletonRows(3));
    if (live.errors.farms && !live.farms.length) {
      return h('div.ent-inner', alert(live.errors.farms.code === 'permission-denied'
        ? t('Este teléfono ya no está activado para entregas. Pide un código nuevo en la oficina.')
        : t('No se pudieron leer las farmas. Revisa la señal y vuelve a abrir la app.'), 'bad'));
    }
    const lines = myLines(linesNow());
    for (const line of lines) watchLine(line.id);

    return h('div.ent-inner.stack.stack-4',
      h('div',
        h('div.ent-hello', me.name ? `${greeting()}, ${me.name.split(' ')[0]}` : greeting()),
        h('div.t-sm.c-soft', capitalize(formatDayLong(live.day)))),
      waitingCard(),
      lines.length
        ? lines.map(lineCard)
        : alert(me.office
          ? t('Todavía no hay libretas armadas. Se arman en el panel, en Empaque → Configurar.')
          : t('No tienes una libreta asignada. Pide en la oficina que te asignen la que vas a entregar.'), 'warn'));
  }

  const draw = () => frame({
    title: t('El Águila · Entregas'),
    subtitle: me.office ? t('Oficina') : (me.courier?.name || ''),
    actions: [barButton('more', { label: t('Este teléfono'), onClick: () => openMenu({ onStand }) })],
    body: body(),
  });

  const paint = calm(draw);
  const stops = [
    subscribe(paint),
    watchWaiting((list) => { waitingNow = list; paint(); }),
  ];
  return () => { stops.forEach((stop) => stop()); paint.cancel(); };
}
