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
import { icon } from '../../lib/icons.js';
import { button, alert, skeletonRows, badge } from '../../ui/kit.js';
import { toastOk, toastBad } from '../../ui/overlay.js';
import { frame, barButton, go, calm } from '../frame.js';
import {
  live, subscribe, isReady, linesNow, stopsOf, watchLine, dayStops, dayOff, carrying, sumLoad,
  deliveryRulesMissing, kitchenPoint,
} from '../state.js';
import { me, canRoute, myLines } from '../session.js';
import { openRide } from '../local.js';
import { watchWaiting, retryWaiting, refused } from '../sync.js';
import { shareText, rideAsText } from '../share.js';
import { pointCount, unplacedOf } from '../../lib/route.js';
import { unplacedWords } from '../actions.js';
import { openMenu } from './menu.js';
import { viewBuild } from './build.js';
import { viewPlan } from './plan.js';
import { viewDeliver } from './deliver.js';
import { nextDeliveryWords } from '../../ui/route-plan.js';
import { formatDayLong, formatTime, capitalize, greeting } from '../../lib/dates.js';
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
    // A day nothing goes out — a Sunday, in a kitchen that serves Monday to Saturday.
    const off = dayOff(line.id);
    // A ride of today with at least one stop in it: that is what «Armar la
    // ruta» will open (see `openRide`). One left from another day is over.
    const ride = openRide(line.id, live.day);
    const riding = !!ride && ride.points?.length > 0;

    // Whether the stops have a place on the map: said in a line, and in its colour.
    const placed = points.total
      ? (points.missing
        ? { tone: 'warn', mark: 'pin', text: points.total === 1
          ? t('1 parada, todavía sin ubicación guardada')
          : t('{with} de {total} paradas con ubicación guardada', { with: points.withPoint, total: points.total }) }
        : { tone: 'ok', mark: 'check', text: points.total === 1
          ? t('1 parada, con ubicación guardada')
          : t('{total} paradas, todas con ubicación guardada', { total: points.total }) })
      : { tone: 'warn', mark: 'pin', text: t('Esta libreta todavía no tiene ubicaciones.') };
    // …and, of the stops that carry something today, the ones the map cannot
    // draw. Said before the van leaves: they are on the list, in their turn —
    // people of a farm with no house of their own among them, whom the route
    // above does not count — and somebody has to know where they are.
    const unpinned = today.counted ? mine.filter((stop) => !stop.done && !stop.point).length : 0;
    const fact = unpinned
      ? { tone: 'warn', mark: 'pin', text: unpinned === 1
        ? t('1 parada de hoy no tiene punto: está en la lista, no en el mapa')
        : t('{n} paradas de hoy no tienen punto: están en la lista, no en el mapa', { n: unpinned }) }
      : placed;

    const count = (number, label, mark) => h('div.ent-load__n',
      h('strong', String(number)), h('span', icon(mark), label));

    return h('section.ent-trip',
      h('div.ent-trip__head',
        h('div.ent-line__name', line.name),
        today.day?.finishedAt
          ? badge(t('Entregada hoy'), 'ok', 'check')
          : (today.day?.startedAt ? badge(t('En camino'), 'brand', 'truck') : null)),

      off.rest
        // Said in words, with what goes out next: three zeros under "paradas
        // hoy" read as an app that lost its data, not as a day off.
        ? h('div.ent-rest',
            h('p.ent-rest__say', icon('calendar'), h('span', t('Hoy no hay entregas en esta libreta.'))),
            off.next
              ? h('div.ent-next',
                  h('div.ent-next__when', nextDeliveryWords(off.next.day, live.day)),
                  h('div.ent-load',
                    count(off.next.stops, off.next.stops === 1 ? t('parada') : t('paradas'), 'pin'),
                    count(off.next.bags, off.next.bags === 1 ? t('bolsa') : t('bolsas'), 'bag'),
                    count(off.next.plates, off.next.plates === 1 ? t('comida') : t('comidas'), 'utensils')))
              : null)
        : (today.counted
          ? h('div.ent-load',
              count(mine.length, mine.length === 1 ? t('parada hoy') : t('paradas hoy'), 'pin'),
              count(load.bags, load.bags === 1 ? t('bolsa') : t('bolsas'), 'bag'),
              count(load.plates, load.plates === 1 ? t('comida') : t('comidas'), 'utensils'))
          : h('p.ent-trip__wait', icon('clock'),
              h('span', t('La cocina todavía no publica lo que lleva hoy cada parada. Se ve aquí en cuanto abran el empaque.')))),

      today.day?.startedAt && mine.length
        ? h('div.ent-progress',
            h('div.ent-progress__bar', h('span', { style: { width: `${Math.round((delivered / mine.length) * 100)}%` } })),
            h('div.ent-progress__say', t('{done} de {total} entregadas', { done: delivered, total: mine.length })))
        : null,

      h(`p.ent-trip__fact.is-${fact.tone}`, icon(fact.mark), h('span', fact.text)),

      riding ? alert(ride.points.length === 1
        ? t('Hay un recorrido sin terminar: 1 parada guardada.')
        : t('Hay un recorrido sin terminar: {n} paradas guardadas.', { n: ride.points.length }), 'info') : null,

      actions(line, {
        points, riding,
        // Something to deliver: a stop of the route — or one only today's count knows of.
        stops: points.total + mine.length,
        going: !!today.day?.startedAt && !today.day?.finishedAt,
        over: !!today.day?.finishedAt,
      }));
  }

  /**
   * The morning, stop by stop: what goes to each door, in the order it is
   * driven. It is what the van is loaded against — the last door's bags go in
   * first — and during the day it is where the day stands. Shown for the one
   * libreta of whoever delivers; read here, done in «Entregar».
   */
  function dayList(line) {
    const today = dayStops(line.id);
    const mine = carrying(today.stops);
    if (!today.counted || !mine.length) return null;
    const next = mine.find((stop) => !stop.done);
    return h('section.stack.stack-2',
      h('div.ent-h', t('Hoy, en este orden'), h('span.ent-h__n', String(mine.length))),
      h('ol.ent-day', mine.map((stop, i) => h(`li.ent-day__stop${stop.done ? '.is-done' : (stop === next ? '.is-next' : '')}`,
        h('span.ent-day__n', stop.done ? icon('check') : String(i + 1)),
        h('span.ent-day__what',
          h('span.ent-day__farm', stop.farm.name),
          h('span.ent-day__place', stop.place.name || t('Sin ubicación')),
          // Not on the map: said on the list the van is loaded against, before it leaves.
          stop.done || stop.point ? null : h('span.ent-day__nopin', icon('pin'), t('Sin punto'))),
        stop.done
          ? h('span.ent-day__at', formatTime(stop.done.at))
          : h('span.ent-day__load', stop.load?.bags === 1 ? t('1 bolsa') : t('{n} bolsas', { n: Number(stop.load?.bags) || 0 }))))));
  }

  /**
   * The big button is whatever comes next for this route. A route nobody has
   * ridden yet has nothing to deliver *to* — no stop has a point — so for
   * whoever may arm it, arming it is the thing to do; after that, delivering.
   */
  function actions(line, { points, riding, stops, going, over }) {
    // The one thing to do next is the one big button: as wide as the card and a thumb tall.
    const big = (primary) => (primary ? { block: true, size: 'lg', className: 'ent-cta' } : {});
    // Delivered already: the day is there to look at, not a thing left to do.
    const deliver = (primary) => button(over ? t('Ver la entrega de hoy') : (going ? t('Seguir entregando') : t('Entregar')), {
      variant: primary ? (over ? 'soft' : 'primary') : 'ghost', ...big(primary),
      icon: over ? 'check' : 'truck',
      disabled: !stops,
      onClick: () => go(viewDeliver, { lineId: line.id }),
    });
    const build = (primary) => button(riding ? t('Seguir el recorrido') : t('Armar la ruta'), {
      variant: primary ? 'primary' : 'soft', ...big(primary), icon: 'pin',
      onClick: () => go(viewBuild, { lineId: line.id }),
    });
    const look = button(t('Ver la ruta'), { variant: 'ghost', icon: 'route', onClick: () => go(viewPlan, { lineId: line.id }) });

    const armFirst = canRoute() && (riding || points.withPoint === 0) && !going;
    return h('div.stack.stack-2',
      armFirst ? build(true) : deliver(true),
      h('div.btn-group', look, canRoute() ? (armFirst ? deliver(false) : build(false)) : null));
  }

  /**
   * People with food today in a location no libreta packs: on no van's list.
   * The same for every libreta — it is about what none of them carries — so it
   * is said once, above them, and before the button that drives off.
   */
  function leftOutCard(lines) {
    const found = lines.map((line) => unplacedOf(dayStops(line.id).day)).find((list) => list.length) || [];
    const words = unplacedWords(found);
    if (!words) return null;
    return h('div.ent-leftout', alert(h('div.stack.stack-1',
      h('strong', words.head),
      words.where ? h('span', words.where) : null,
      h('span', words.tail)), 'bad'));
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

  /**
   * Who is here and what day it is, on the dark of the bar — and whatever the
   * screen has to show coming up over its edge, the first card first.
   */
  const page = (...parts) => h('div.ent-home',
    h('div.ent-hero',
      h('div.ent-hello', me.name ? `${greeting()}, ${me.name.split(' ')[0]}` : greeting()),
      h('div.ent-hero__day', capitalize(formatDayLong(live.day)))),
    h('div.ent-home__body', parts));

  function body() {
    if (!isReady()) return page(h('div.ent-trip', skeletonRows(3)));
    if (live.errors.farms && !live.farms.length) {
      return page(h('div.ent-trip', alert(live.errors.farms.code === 'permission-denied'
        ? t('Este teléfono ya no está activado para entregas. Pide un código nuevo en la oficina.')
        : t('No se pudieron leer las farmas. Revisa la señal y vuelve a abrir la app.'), 'bad')));
    }
    const lines = myLines(linesNow());
    for (const line of lines) watchLine(line.id);

    return page(
      waitingCard(),
      leftOutCard(lines),
      lines.length
        ? lines.map(lineCard)
        : h('div.ent-trip', alert(me.office
          ? t('Todavía no hay libretas armadas. Se arman en el panel, en Empaque → Configurar.')
          : t('No tienes una libreta asignada. Pide en la oficina que te asignen la que vas a entregar.'), 'warn')),
      // One libreta in hand — somebody delivering: its morning, door by door.
      lines.length === 1 ? dayList(lines[0]) : null);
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
