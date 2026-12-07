/**
 * «Entregar» — the libreta's stops, in the order of the route, one after
 * another.
 *
 * What a driver needs at each of them is short, and it is all on one card:
 * which house is next, what to carry to its door — the bags, as the kitchen
 * counted them this morning — a button that opens the phone's map on the
 * exact point, and a button to say it was handed over.
 *
 * The point matters more than anything else on this screen. The addresses out
 * here do not go into a map; a pin taken at the door does. A stop nobody has
 * stood at yet says so, and whoever arrives there first saves it — after that
 * every driver, on any morning, is taken to the door.
 *
 * Marking a stop writes it down with the time of the tap, and that is the
 * office's answer to "did the food get to Casa 3, and when?". With no signal
 * the mark stays on the phone and goes up by itself.
 */

import { h } from '../../lib/dom.js';
import { icon } from '../../lib/icons.js';
import { button, alert, badge } from '../../ui/kit.js';
import { sheet, confirm, toastOk, toastBad } from '../../ui/overlay.js';
import { frame, goBack, calm } from '../frame.js';
import {
  live, subscribe, isReady, lineById, watchLine, dayStops, carrying, sumLoad, deliveryRulesMissing,
} from '../state.js';
import { me, canRoute } from '../session.js';
import { saveStopPoint, addOtherStop, stopTitle } from '../actions.js';
import { quickFix } from '../gps.js';
import {
  startDelivery, markDelivered, unmarkDelivered, noteDeliveredAt, finishDelivery,
} from '../../data/delivery.js';
import { errorText } from '../../firebase.js';
import { directionsUrl, pinUrl } from '../../lib/route.js';
import { formatTime } from '../../lib/dates.js';
import { t } from '../../lib/i18n.js';

/** Whether the phone already lets this app see where it is — never asked for here. */
async function gpsAllowed() {
  try {
    return (await navigator.permissions.query({ name: 'geolocation' })).state === 'granted';
  } catch {
    return false;
  }
}

/** "3 bolsas · 10 personas · 14 comidas", or what is known when the kitchen has not counted. */
function loadWords(load) {
  if (load === undefined) return '';
  if (!load) return t('Hoy no lleva pedido');
  return [
    load.bags === 1 ? t('1 bolsa') : t('{n} bolsas', { n: load.bags }),
    load.people === 1 ? t('1 persona') : t('{n} personas', { n: load.people }),
    load.plates === 1 ? t('1 comida') : t('{n} comidas', { n: load.plates }),
  ].join(' · ');
}

/** @param {object} params `{ lineId }` */
export function viewDeliver({ lineId }) {
  watchLine(lineId);
  const line = () => lineById(lineId) || { id: lineId, name: '' };
  const who = () => ({ name: me.name, packerId: me.courier?.packerId || '' });

  /* --- Doing -------------------------------------------------------------------- */

  const complain = (error) => toastBad(errorText(error));

  function start() {
    startDelivery(live.day, line(), who()).catch(complain);
  }

  function deliver(stop) {
    const { day } = dayStops(lineId);
    if (!day?.startedAt) startDelivery(live.day, line(), who()).catch(() => {});
    markDelivered(live.day, line(), stop.key, me.name).catch(complain);
    // Where the phone was, added quietly — and only when the phone already
    // lets this app see it: a permission question popping up over "Entregado"
    // at every door would be worse than not knowing.
    gpsAllowed().then((allowed) => (allowed ? quickFix() : null)).then((fix) => {
      if (fix) noteDeliveredAt(live.day, line(), stop.key, fix).catch(() => {});
    });
  }

  function undo(stop) {
    unmarkDelivered(live.day, line(), stop.key).catch(complain);
  }

  async function finish(left) {
    if (left && !await confirm({
      title: t('Terminar la entrega'),
      message: left === 1
        ? t('Falta 1 parada por marcar. ¿Terminar de todos modos?')
        : t('Faltan {n} paradas por marcar. ¿Terminar de todos modos?', { n: left }),
      confirmLabel: t('Sí, terminar'), cancelLabel: t('Seguir entregando'),
    })) return;
    finishDelivery(live.day, line()).catch(complain);
    toastOk(t('Entrega terminada. Buen trabajo.'));
    goBack();
  }

  async function otherStop() {
    await addOtherStop(lineId);
  }

  /** Everything that can be done to one stop, for the ones that are not the next. */
  function stopSheet(stop, number) {
    return sheet({
      title: stopTitle(stop),
      build: (close) => h('div.stack.stack-3',
        h('p.t-sm.c-soft', [number ? t('Parada {n}', { n: number }) : '', loadWords(stop.load)].filter(Boolean).join(' · ')),
        stop.done
          ? alert(t('Entregada a las {time}{by}.', {
              time: formatTime(stop.done.at), by: stop.done.by ? ` · ${stop.done.by}` : '',
            }), 'ok')
          : null,
        stop.point
          ? h('a.btn.btn--soft.btn--block.btn--lg', {
              href: directionsUrl(stop.point), target: '_blank', rel: 'noopener noreferrer',
            }, icon('route'), t('Ir: abrir el mapa'))
          : alert(t('Esta parada todavía no tiene ubicación guardada. Cuando llegues, guárdala.'), 'warn'),
        stop.done
          ? button(t('Deshacer: no se entregó'), {
              variant: 'ghost', block: true, icon: 'refresh', onClick: () => { close(); undo(stop); },
            })
          : button(t('Entregado'), {
              variant: 'primary', block: true, size: 'lg', icon: 'check', onClick: () => { close(); deliver(stop); },
            }),
        !stop.point || canRoute()
          ? button(stop.point ? t('Corregir la ubicación: estoy aquí') : t('Guardar ubicación: estoy aquí'), {
              variant: stop.point ? 'ghost' : 'soft', block: true, icon: 'pin',
              onClick: () => { close(); saveStopPoint(stop); },
            })
          : null,
        stop.point
          ? h('a.ent-link', { href: pinUrl(stop.point), target: '_blank', rel: 'noopener noreferrer' },
              icon('globe'), t('Ver el punto en el mapa'))
          : null),
    });
  }

  /* --- Drawing -------------------------------------------------------------------- */

  function nextCard(stop, number, total) {
    return h('div.ent-next',
      h('div.ent-next__top',
        h('span.ent-next__tag', t('Siguiente parada')),
        h('span.ent-next__of', t('{n} de {total}', { n: number, total }))),
      h('div.ent-next__farm', stop.farm.name),
      h('div.ent-next__place', stop.place.name || t('Sin ubicación')),
      stop.load
        ? h('div.ent-next__load',
            h('span', h('strong', String(stop.load.bags)), stop.load.bags === 1 ? t('bolsa') : t('bolsas')),
            h('span', h('strong', String(stop.load.people)), stop.load.people === 1 ? t('persona') : t('personas')),
            h('span', h('strong', String(stop.load.plates)), stop.load.plates === 1 ? t('comida') : t('comidas')))
        : null,
      stop.point
        ? null
        : h('div.ent-next__nopoint',
            alert(t('Todavía no tiene ubicación guardada. Cuando llegues, guárdala: la próxima vez el mapa te trae directo.'), 'warn'),
            button(t('Guardar ubicación: estoy aquí'), {
              variant: 'soft', block: true, icon: 'pin', onClick: () => saveStopPoint(stop),
            })),
      h('div.ent-next__go',
        stop.point
          ? h('a.btn.btn--dark.btn--lg', {
              href: directionsUrl(stop.point), target: '_blank', rel: 'noopener noreferrer',
            }, icon('route'), t('Ir'))
          : null,
        button(t('Entregado'), {
          variant: 'primary', size: 'lg', icon: 'check', onClick: () => deliver(stop),
        })),
      canRoute() && stop.point
        ? h('button.ent-link', { type: 'button', onclick: () => saveStopPoint(stop) },
            icon('pin'), t('Corregir la ubicación de esta parada'))
        : null);
  }

  const row = (stop, number, cls = '') => h(`button.ent-stop${cls}`, {
    type: 'button', onclick: () => stopSheet(stop, number),
  },
  h(`span.ent-stop__n${stop.done ? '.ent-stop__n--ok' : ''}`, stop.done ? icon('check') : String(number)),
  h('span.ent-stop__what',
    h('span.ent-stop__farm', stop.farm.name),
    h('span.ent-stop__place', stop.place.name || t('Sin ubicación')),
    stop.load ? h('span.ent-stop__load', loadWords(stop.load)) : null),
  stop.done
    ? h('span.ent-stop__meta', formatTime(stop.done.at))
    : (stop.point ? icon('chevronR') : badge(t('Sin punto'), 'warn')));

  function body() {
    if (!isReady()) return h('div.ent-inner', h('div.loading', h('div.spinner.spinner--lg')));
    const { stops, counted, day } = dayStops(lineId);
    const mine = carrying(stops);
    const numberOf = new Map(mine.map((stop, i) => [stop.key, i + 1]));
    const todo = mine.filter((stop) => !stop.done);
    const done = mine.filter((stop) => stop.done).sort((a, b) => (a.done.at || 0) - (b.done.at || 0));
    const off = counted ? stops.filter((stop) => stop.load === null) : [];
    const left = sumLoad(todo);
    const [next, ...later] = todo;

    return h('div.ent-inner.stack.stack-4',
      deliveryRulesMissing()
        ? alert(t('Para registrar las entregas falta publicar las reglas nuevas en Firebase. Mientras tanto se puede ver la ruta y abrir el mapa, pero «Entregado» no se guarda.'), 'warn')
        : null,

      mine.length
        ? h('div.ent-progress',
            h('div.row.row--between',
              h('strong', t('{done} de {total} entregadas', { done: done.length, total: mine.length })),
              counted && todo.length
                ? h('span.t-sm.c-soft', left.bags === 1 ? t('Queda 1 bolsa') : t('Quedan {n} bolsas', { n: left.bags }))
                : null),
            h('div.ent-progress__bar', h('span', { style: { width: `${Math.round((done.length / mine.length) * 100)}%` } })))
        : null,

      counted ? null : alert(t('La cocina todavía no publica lo que lleva hoy cada parada. Aquí está la ruta completa; lo que va en cada una te lo dicen las etiquetas de las bolsas.'), 'info'),

      next
        ? nextCard(next, numberOf.get(next.key), mine.length)
        : (mine.length
          ? alert(day?.finishedAt ? t('Entrega terminada. Todas las paradas están marcadas.') : t('Todas las paradas están marcadas. Toca «Terminar la entrega».'), 'ok')
          : alert(counted ? t('Hoy esta libreta no lleva pedidos.') : t('Esta libreta todavía no tiene paradas.'), 'info')),

      later.length
        ? h('div.stack.stack-2',
            h('div.ent-h', t('Después', { ctx: 'later' }), h('span.ent-h__n', String(later.length))),
            h('div.ent-list', later.map((stop) => row(stop, numberOf.get(stop.key)))))
        : null,

      done.length
        ? h('div.stack.stack-2',
            h('div.ent-h', t('Entregadas'), h('span.ent-h__n', String(done.length))),
            h('div.ent-list', done.map((stop) => row(stop, numberOf.get(stop.key), '.is-done'))))
        : null,

      off.length
        ? h('details.ent-off',
            h('summary', off.length === 1
              ? t('1 parada no lleva pedido hoy')
              : t('{n} paradas no llevan pedido hoy', { n: off.length })),
            h('div.ent-list', off.map((stop) => row(stop, 0, '.is-off'))))
        : null,

      button(t('Otra parada: farma o ubicación nueva'), {
        variant: 'ghost', block: true, icon: 'plus', onClick: otherStop,
      }));
  }

  function foot() {
    const { stops, day } = dayStops(lineId);
    const mine = carrying(stops);
    const todo = mine.filter((stop) => !stop.done).length;
    if (!mine.length || day?.finishedAt) return null;
    if (!day?.startedAt) {
      return button(t('Salgo de la cocina: empezar la entrega'), {
        variant: 'primary', block: true, size: 'lg', icon: 'truck', onClick: start,
      });
    }
    return button(todo ? t('Terminar la entrega (faltan {n})', { n: todo }) : t('Terminar la entrega'), {
      variant: todo ? 'ghost' : 'primary', block: true, size: 'lg', icon: 'check', onClick: () => finish(todo),
    });
  }

  const draw = () => frame({
    title: t('Entregar'),
    subtitle: line().name,
    back: true,
    body: body(),
    foot: isReady() ? foot() : null,
  });

  // Not under an open sheet: the reading of a point must not be torn down
  // because a mark from the other van just arrived.
  const paint = calm(draw);
  const stop = subscribe(paint);
  return () => { stop(); paint.cancel(); };
}
