/**
 * «Armar la ruta» — riding a libreta's route once and saving where every stop
 * is.
 *
 * This is how the kitchen's routes get built at all. Somebody rides along with
 * the driver, and at each place the van stops they pick which location it is
 * and save the point. Two things come out of that one ride:
 *
 *   **where each location is** — saved on its farm the moment it is taken, so
 *   it is already useful to the next delivery;
 *
 *   **the order they are driven in today** — the ride itself, stop by stop,
 *   with the time of each. That is what a better order is later measured
 *   against (see «Ver la ruta»).
 *
 * Built for a phone in a moving van with one bar of signal: every stop is on
 * the phone before it is anywhere else (local.js), the screen never waits for
 * the network, and closing the app in the middle loses nothing — it opens
 * again on the same ride.
 */

import { h, mount } from '../../lib/dom.js';
import { icon } from '../../lib/icons.js';
import { button, alert, searchInput, badge } from '../../ui/kit.js';
import { sheet, confirm, toastOk, toastBad } from '../../ui/overlay.js';
import { frame, replace, calm } from '../frame.js';
import {
  live, subscribe, isReady, lineById, stopsOf, kitchenPoint, watchLine,
} from '../state.js';
import { me } from '../session.js';
import { rideOf, openRide, keepRide, dropRide } from '../local.js';
import { sendUp } from '../sync.js';
import { shareText, runAsText } from '../share.js';
import { writePoint, addOtherStop, stopTitle } from '../actions.js';
import { newRunId } from '../../data/delivery.js';
import { pointFrom, pinUrl, straight } from '../../lib/route.js';
import { matches } from '../../lib/format.js';
import { formatTime } from '../../lib/dates.js';
import { openCapture } from './capture.js';
import { viewPlan } from './plan.js';
import { t } from '../../lib/i18n.js';

/** A stop taken twice by mistake is usually two taps a few metres apart. */
const SAME_SPOT = 15;

/** @param {object} params `{ lineId }` */
export function viewBuild({ lineId }) {
  watchLine(lineId);
  let term = '';
  // Yesterday's ride, or one already closed: today's starts clean — and what
  // is left of the old one is thrown away, so nothing goes on announcing it.
  let ride = openRide(lineId, live.day);
  if (!ride && rideOf(lineId)) dropRide(lineId);

  const line = () => lineById(lineId) || { id: lineId, name: '' };

  function ensureRide() {
    if (ride) return ride;
    ride = {
      id: newRunId(live.day, lineId),
      lineId,
      lineName: line().name,
      day: live.day,
      by: me.name,
      startedAt: Date.now(),
      finishedAt: null,
      // Where it left from, as known when it began: saved a minute ago at the
      // kitchen's door, or on an earlier day.
      kitchen: kitchenPoint(),
      points: [],
    };
    return ride;
  }

  /** On the phone first, then up: the ride is never only in the air. */
  function keep() {
    keepRide(ride);
    sendUp('run', { data: ride, by: me.name });
  }

  /* --- Saving ------------------------------------------------------------------ */

  /** Adds a stop to the ride, or refreshes its point if it is already on it. */
  function noteStop(key, farm, place, point) {
    ensureRide();
    const entry = {
      key, farmId: farm.id, farmName: farm.name, placeId: place.id, placeName: place.name,
      lat: point.lat, lng: point.lng, acc: point.acc, at: point.at,
    };
    const at = ride.points.findIndex((one) => one.key === key);
    // Taken again: the point is the new one, its place in the ride the old
    // one — it was reached when it was first reached.
    if (at >= 0) ride.points[at] = { ...entry, at: ride.points[at].at };
    else ride.points.push(entry);
    keep();
  }

  async function capture(stop) {
    const fix = await openCapture({ title: stopTitle(stop), had: stop.point });
    if (!fix) return;

    // The same spot as the stop before, a moment later: asked about, because
    // it is nearly always a second tap on the wrong row.
    const last = ride?.points[ride.points.length - 1];
    if (last && last.key !== stop.key && straight(last, fix) <= SAME_SPOT && fix.at - last.at < 3 * 60 * 1000) {
      const sure = await confirm({
        title: t('¿Es otra parada?'),
        message: t('Este punto está a {n} m del que acabas de guardar para {name}. Si son dos casas pegadas, guárdalo; si te equivocaste de fila, mejor no.', {
          n: Math.round(straight(last, fix)), name: `${last.farmName} · ${last.placeName}`,
        }),
        confirmLabel: t('Sí, es otra parada'), cancelLabel: t('No guardar'),
      });
      if (!sure) return;
    }

    // On the ride first — that is on the phone — then to the farm.
    noteStop(stop.key, stop.farm, stop.place, pointFrom(fix, me.name));
    draw();
    await writePoint(stop, fix);
  }

  async function otherPlace() {
    const added = await addOtherStop(lineId);
    if (!added) return;
    noteStop(added.key, added.farm, added.place, added.point);
    draw();
  }

  async function saveKitchenHere() {
    const fix = await openCapture({
      title: t('La cocina: de donde sale la ruta'),
      had: kitchenPoint(),
      confirm: kitchenPoint() ? t('Corregir el punto de la cocina') : t('Guardar la cocina aquí'),
      hint: t('Párate donde se carga la camioneta. Entre más esperes, más exacto queda.'),
    });
    if (!fix) return;
    const point = pointFrom(fix, me.name);
    sendUp('kitchen', { data: point, by: me.name });
    if (ride) { ride.kitchen = point; keep(); }
    toastOk(t('Cocina guardada (±{n} m)', { n: point.acc }));
    draw();
  }

  function stopMenu(entry, index) {
    const stop = stopsOf(lineId).find((one) => one.key === entry.key);
    return sheet({
      title: `${entry.farmName} · ${entry.placeName}`,
      build: (close) => h('div.stack.stack-2',
        h('p.t-sm.c-soft', t('Parada {n} de este recorrido · {time} · ±{acc} m', {
          n: index + 1, time: formatTime(entry.at), acc: entry.acc,
        })),
        stop ? button(t('Volver a tomar el punto'), {
          variant: 'soft', block: true, icon: 'pin', onClick: () => { close(); capture(stop); },
        }) : null,
        h('a.btn.btn--ghost.btn--block', { href: pinUrl(entry), target: '_blank', rel: 'noopener noreferrer' },
          icon('globe'), t('Ver en el mapa')),
        button(t('Quitar de este recorrido'), {
          variant: 'danger-soft', block: true, icon: 'x',
          onClick: () => {
            ride.points = ride.points.filter((one) => one.key !== entry.key);
            keep();
            close();
            draw();
            toastOk(t('Quitada del recorrido. Su ubicación sigue guardada.'));
          },
        })),
    });
  }

  async function finish() {
    if (!ride?.points.length) return;
    const all = stopsOf(lineId);
    const ridden = ride.points.map((point) => point.key);
    const share = ridden.length / Math.max(1, all.length);

    // Whether this ride is *the* route. A whole morning's ride is; going out to
    // fix two points is not, and must not put those two at the head of the list.
    const asOrder = await sheet({
      title: t('Terminar el recorrido'),
      build: (close) => h('div.stack.stack-4',
        h('p.t-base.c-soft', { style: { lineHeight: '1.5' } },
          // A libreta of one stop: «la única parada», not «1 de las 1 paradas».
          all.length === 1
            ? t('Guardaste la única parada de {line}. ¿Ese es también el orden de la ruta?', { line: line().name })
            : t('Guardaste {n} de las {total} paradas de {line}. ¿El orden en que las recorriste es el orden de la ruta?', {
              n: ridden.length, total: all.length, line: line().name,
            })),
        button(t('Sí: guardarlo como el orden de la ruta'), {
          variant: share >= 0.6 ? 'primary' : 'soft', block: true, icon: 'route', onClick: () => close('order'),
        }),
        button(t('No: sólo guardar las ubicaciones'), {
          variant: share >= 0.6 ? 'ghost' : 'primary', block: true, icon: 'pin', onClick: () => close('points'),
        })),
    });
    if (!asOrder) return;

    ride.finishedAt = Date.now();
    keep();
    if (asOrder === 'order') {
      const rest = all.map((stop) => stop.key).filter((key) => !ridden.includes(key));
      sendUp('route', {
        lineId,
        by: me.name,
        data: {
          order: [...ridden, ...rest],
          recorded: { at: ride.finishedAt, by: me.name, runId: ride.id, order: ridden },
          // The order as it was ridden is not "the best order applied": that
          // note, and its kilometres, belonged to the order this replaces.
          optimized: null,
        },
      });
    }
    toastOk(ridden.length === 1
      ? t('Recorrido terminado: 1 parada guardada.')
      : t('Recorrido terminado: {n} paradas guardadas.', { n: ridden.length }));
    replace(viewPlan, { lineId, justRode: asOrder === 'order' });
  }

  async function discard() {
    if (!await confirm({
      title: t('Empezar de nuevo'),
      message: t('Se olvida el orden de este recorrido. Las ubicaciones que ya guardaste no se borran.'),
      confirmLabel: t('Sí, empezar de nuevo'), cancelLabel: t('No'), tone: 'danger',
    })) return;
    dropRide(lineId);
    ride = null;
    draw();
  }

  /* --- Drawing --------------------------------------------------------------------- */

  function kitchenCard() {
    const point = kitchenPoint();
    return h('div.ent-start',
      h('span.ent-start__ico', icon('home')),
      h('div.grow',
        h('div.w-600', t('Salida: la cocina')),
        h('div.t-sm.c-soft', point
          ? t('Guardada (±{n} m)', { n: point.acc || 0 })
          : t('Guárdala estando ahí, antes de salir o al volver.'))),
      button(point ? t('Corregir') : t('Guardar aquí'), {
        variant: point ? 'ghost' : 'soft', size: 'sm', icon: 'pin', onClick: saveKitchenHere,
      }));
  }

  function body() {
    if (!isReady()) return h('div.ent-inner', h('div.loading', h('div.spinner.spinner--lg')));
    const all = stopsOf(lineId);
    const taken = new Map((ride?.points || []).map((point, i) => [point.key, i]));
    const show = (stop) => matches([stop.farm.name, stop.place.name], term);
    const left = all.filter((stop) => !taken.has(stop.key)).filter(show);
    const done = (ride?.points || []).map((entry, i) => ({ entry, i }))
      .filter(({ entry }) => matches([entry.farmName, entry.placeName], term));

    return h('div.ent-inner.stack.stack-4',
      alert(t('En cada parada: toca la ubicación en la que estás y guarda el punto. El orden en que las guardes es el orden del recorrido.'), 'info'),
      kitchenCard(),

      all.length > 6 || term
        ? searchInput({ placeholder: t('Buscar farma o ubicación…'), value: term, onInput: (value) => { term = value; redrawLists(); } })
        : null,

      h('div#ent-lists.stack.stack-4', lists(left, done)),

      button(t('Otra parada: farma o ubicación nueva'), {
        variant: 'ghost', block: true, icon: 'plus', onClick: otherPlace,
      }),
      ride?.points.length
        ? h('div.btn-group',
            button(t('Compartir'), {
              variant: 'ghost', size: 'sm', icon: 'send',
              onClick: async () => {
                const how = await shareText(t('Recorrido de {line}', { line: line().name }), runAsText(ride));
                if (how === 'copied') toastOk(t('Copiado: pégalo en un mensaje.'));
                else if (how === 'failed') toastBad(t('No se pudo compartir desde este teléfono.'));
              },
            }),
            button(t('Empezar de nuevo'), { variant: 'ghost', size: 'sm', icon: 'refresh', onClick: discard }))
        : null);
  }

  function lists(left, done) {
    return [
      done.length || ride?.points.length
        ? h('div.stack.stack-2',
            h('div.ent-h', t('En este recorrido'), h('span.ent-h__n', String(ride.points.length))),
            done.length
              ? h('div.ent-list', done.map(({ entry, i }) => h('button.ent-stop.is-done', {
                  type: 'button', onclick: () => stopMenu(entry, i),
                },
                h('span.ent-stop__n', String(i + 1)),
                h('span.ent-stop__what',
                  h('span.ent-stop__farm', entry.farmName),
                  h('span.ent-stop__place', entry.placeName || t('Sin ubicación'))),
                h('span.ent-stop__meta', formatTime(entry.at), h('br'), `±${entry.acc} m`))))
              : h('p.t-sm.c-soft', t('Ninguna con ese nombre.')))
        : null,

      h('div.stack.stack-2',
        h('div.ent-h', ride?.points.length ? t('Faltan') : t('Paradas de {line}', { line: line().name }),
          h('span.ent-h__n', String(left.length))),
        left.length
          ? h('div.ent-list', left.map((stop) => h('button.ent-stop', { type: 'button', onclick: () => capture(stop) },
              h('span.ent-stop__n.ent-stop__n--todo', icon('pin')),
              h('span.ent-stop__what',
                h('span.ent-stop__farm', stop.farm.name),
                h('span.ent-stop__place', stop.place.name || t('Sin ubicación'))),
              stop.point ? badge(t('Tiene punto'), 'ok') : badge(t('Sin punto'), 'warn'))))
          : h('p.t-sm.c-soft', term
            ? t('Ninguna con ese nombre.')
            : (stopsOf(lineId).length
              ? t('Ya pasaste por todas las paradas de esta libreta.')
              : t('Esta libreta todavía no tiene ubicaciones. Agrega la primera con «Otra parada».')))),
    ];
  }

  /** Only the lists: typing in the search box must not rebuild the box being typed in. */
  function redrawLists() {
    const host = document.getElementById('ent-lists');
    if (!host) { draw(); return; }
    const all = stopsOf(lineId);
    const taken = new Set((ride?.points || []).map((point) => point.key));
    const left = all.filter((stop) => !taken.has(stop.key)).filter((stop) => matches([stop.farm.name, stop.place.name], term));
    const done = (ride?.points || []).map((entry, i) => ({ entry, i }))
      .filter(({ entry }) => matches([entry.farmName, entry.placeName], term));
    mount(host, lists(left, done));
  }

  function draw() {
    const count = ride?.points.length || 0;
    frame({
      title: t('Armar la ruta'),
      subtitle: line().name,
      back: true,
      body: body(),
      foot: button(count
        ? t('Terminar el recorrido ({n})', { n: count })
        : t('Terminar el recorrido'), {
        variant: 'primary', block: true, size: 'lg', icon: 'check', disabled: !count, onClick: finish,
      }),
    });
  }

  // A sheet open over the screen — the GPS reading, a picker — is not redrawn
  // under: the list behind it waits until it closes.
  const paint = calm(draw);
  const stop = subscribe(paint);
  return () => { stop(); paint.cancel(); };
}
