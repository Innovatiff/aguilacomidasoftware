/**
 * A route, laid out: its stops in order, a picture of them, what it costs to
 * drive — and, on asking, a better order with what it would save.
 *
 * One piece for both places a route is looked at: the delivery app, on the
 * phone of whoever just rode it, and the panel's Entregas screen in the
 * office. It draws; it does not fetch or save. Whoever shows it hands in the
 * stops and is told what to save (`onSave`), because the phone and the office
 * write to the database in different ways.
 *
 * The picture is not a map. There are no roads on it — only the stops where
 * they are in relation to one another, north up, joined in the order they are
 * driven. That is enough to see a route cross itself or go past a house and
 * come back for it, which is the whole question this screen answers; and it
 * needs no map service, so it also draws with no signal.
 */

import { h, mount, svg } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { button, alert, switchRow, badge } from './kit.js';
import { sortable } from './sortable.js';
import {
  routeProblem, suggestRoute, lineMatrix, tourCost, project, pinUrl, isPoint, driveOf, measuredAs,
} from '../lib/route.js';
import {
  anyMatrix, knownMatrix, measureDrives, canAskRoads,
} from '../data/roads.js';
import { mapKey } from '../data/map-provider.js';
import { daysBetween, weekdayName, formatDay } from '../lib/dates.js';
import { t } from '../lib/i18n.js';

/* --- Words -------------------------------------------------------------------- */

/** "12.4 km" — one decimal under a hundred, none past it. */
export function kmWords(metres) {
  const km = (Number(metres) || 0) / 1000;
  return `${km >= 100 ? Math.round(km) : Math.round(km * 10) / 10} km`;
}

/** "48 min", "1 h 20 min" — driving time, never under a minute. */
export function driveWords(seconds) {
  const minutes = Math.max(1, Math.round((Number(seconds) || 0) / 60));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

/**
 * When a libreta goes out next, read on `from`: "Próxima entrega: mañana,
 * lunes" · "Próxima entrega: martes 15 de diciembre".
 */
export const nextDeliveryWords = (day, from) => (daysBetween(from, day) === 1
  ? t('Próxima entrega: mañana, {weekday}', { weekday: weekdayName(day) })
  : t('Próxima entrega: {weekday} {date}', { weekday: weekdayName(day), date: formatDay(day) }));

const sourceWords = (source) => {
  if (source === 'road') return t('por carretera');
  if (source === 'mixed') return t('por carretera, con tramos estimados');
  return t('en línea recta, estimado');
};

/** Why a drive could not be measured by road this time, for whoever asked. */
function roadTrouble(error) {
  switch (error?.kind) {
    case 'offline': return t('Sin señal no se puede medir por carretera: esta vez es un estimado.');
    case 'key': return t('La clave del mapa ya no sirve (venció o se cambió): hay que poner otra en el panel, en Entregas. Esta vez es un estimado.');
    case 'refused': return t('El servicio de mapas no dejó medir por carretera: puede haberse acabado lo gratis de este mes. Esta vez es un estimado.');
    case 'cap': return t('Hoy ya se midió muchas veces por carretera desde este equipo. Esta vez es un estimado.');
    default: return t('No se pudo medir por carretera. Esta vez es un estimado.');
  }
}

/** How many times the arithmetic may change its mind and have another drive measured. */
const ROUNDS = 5;

/* --- The picture ---------------------------------------------------------------- */

const BOX = { width: 340, height: 230, pad: 22 };

/**
 * @param {object[]} stops    in the order to draw, each with `point`
 * @param {object}   kitchen  or null
 * @param {boolean}  loop     whether the line comes back to the kitchen
 * @param {object[]} [ghost]  another order, drawn faint underneath
 */
function picture(stops, kitchen, loop, ghost = null) {
  const placed = stops.filter((stop) => stop.point);
  const hasKitchen = isPoint(kitchen);
  if (placed.length + (hasKitchen ? 1 : 0) < 2) return null;

  const points = [...(hasKitchen ? [kitchen] : []), ...placed.map((stop) => stop.point)];
  const xy = project(points, BOX);
  const home = hasKitchen ? xy[0] : null;
  const dots = xy.slice(hasKitchen ? 1 : 0);
  const at = new Map(placed.map((stop, i) => [stop.key, dots[i]]));

  const path = (list) => {
    const line = [...(home ? [home] : []), ...list.map((stop) => at.get(stop.key)).filter(Boolean)];
    if (loop && home && line.length > 1) line.push(home);
    return line.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  };

  const marks = placed.map((stop, i) => {
    const p = dots[i];
    const label = String(i + 1);
    return `<g><circle class="rp__dot" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${label.length > 1 ? 9.5 : 8.5}"/>`
      + `<text class="rp__num" x="${p.x.toFixed(1)}" y="${(p.y + 3.4).toFixed(1)}" text-anchor="middle">${label}</text></g>`;
  }).join('');

  const house = home
    ? `<g><rect class="rp__home" x="${(home.x - 8).toFixed(1)}" y="${(home.y - 8).toFixed(1)}" width="16" height="16" rx="4"/>`
      + `<text class="rp__homet" x="${home.x.toFixed(1)}" y="${(home.y + 3.6).toFixed(1)}" text-anchor="middle">C</text></g>`
    : '';

  return svg(`<svg class="rp__map" viewBox="0 0 ${BOX.width} ${BOX.height}" role="img" aria-label="${t('Dibujo de la ruta')}">`
    + (ghost ? `<path class="rp__ghost" d="${path(ghost.filter((stop) => stop.point))}"/>` : '')
    + `<path class="rp__line" d="${path(placed)}"/>${house}${marks}</svg>`);
}

/* --- The piece -------------------------------------------------------------------- */

/**
 * @param {object}   props
 * @param {object[]} props.stops      as `routeStops` gives them, in today's order
 * @param {object}   [props.kitchen]  where the vans leave from
 * @param {boolean}  [props.roundTrip]
 * @param {boolean}  [props.canEdit]  may change the order (drag, or take the suggestion)
 * @param {Function} [props.onSave]   ({ order?, roundTrip?, optimized? }) → Promise|void
 * @param {Function} [props.onStop]   (stop) → void: a stop was asked about. With it each
 *   row gets a button of its own — the office's screen opens the point's details there
 * @param {boolean}  [props.byRoad]   ask the routing service (default true)
 * @returns {{ node: HTMLElement, update: (props: object) => void }}
 */
export function routePlan(props) {
  let now = { roundTrip: true, canEdit: false, byRoad: true, ...props };
  let found = null;        // the suggestion, once asked for
  let showing = 'now';     // which order the picture and the list show
  let busy = false;
  let trouble = '';        // why the last search could not be measured by road
  let stopSort = null;
  let owed = false;        // a redraw asked for while a stop was being dragged

  const node = h('div.rp.stack.stack-4');

  const signature = (stops, kitchen) => JSON.stringify([
    isPoint(kitchen) ? [kitchen.lat, kitchen.lng] : null,
    ...stops.map((stop) => [stop.key, stop.point?.lat ?? null, stop.point?.lng ?? null]),
  ]);

  /** The roads between these points as this device knows them — asking nobody. */
  const table = (points) => (now.byRoad !== false && mapKey() ? knownMatrix(points) : lineMatrix(points));

  /** What an order costs: by road where its stretches were measured, and said as what it is. */
  function measure(stops) {
    const problem = routeProblem(stops, now.kitchen);
    if (problem.points.length < 2) return null;
    const matrix = table(problem.points);
    const how = { start: problem.start, roundTrip: now.roundTrip && problem.start >= 0 };
    return {
      m: Math.round(tourCost(matrix.dist, problem.current, how)),
      s: Math.round(tourCost(matrix.time, problem.current, how)),
      source: matrix.measured ? measuredAs(matrix, [problem.current], how) : matrix.source,
    };
  }

  async function search() {
    if (busy) return;
    busy = true;
    trouble = '';
    draw();
    try {
      const byRoad = now.byRoad !== false;
      const problem = routeProblem(now.stops, now.kitchen);
      const how = { start: problem.start, roundTrip: now.roundTrip && problem.start >= 0 };
      const weigh = async (pick = null) => suggestRoute(now.stops, now.kitchen,
        await anyMatrix(problem.points, { byRoad }), { roundTrip: now.roundTrip, pick });

      let pick = await weigh();
      if (byRoad && canAskRoads()) {
        // Measure the drive as it is and the drive the arithmetic likes; what
        // those teach about the roads may change what it likes; measure that.
        const measured = [];
        try {
          for (let round = 0; round < ROUNDS; round += 1) {
            const asked = await measureDrives(problem.points,
              [driveOf(problem.current, how), driveOf(pick.indexes, how)]);
            measured.push(pick.indexes);
            if (!asked) break;
            pick = await weigh();
          }
        } catch (error) {
          trouble = roadTrouble(error);
          pick = await weigh();
        }
        // Out of turns with an order nobody measured still in hand: the best
        // of the ones that were measured is the answer that can be stood behind.
        if (pick.source !== 'road') {
          let best = null;
          for (const order of measured) {
            const tried = await weigh(order);
            if (tried.source === 'road' && (!best || tried.best.s < best.best.s)) best = tried;
          }
          if (best) pick = best;
        }
      }
      found = pick;
      showing = found.changed ? 'best' : 'now';
    } finally {
      busy = false;
      draw();
    }
  }

  async function take() {
    if (!found?.changed || busy) return;
    busy = true;
    draw();
    try {
      await now.onSave?.({
        order: found.keys,
        optimized: {
          at: Date.now(),
          source: found.source,
          m: found.best.m, s: found.best.s,
          fromM: found.now.m, fromS: found.now.s,
        },
      });
    } finally {
      busy = false;
      // The stops come back in the new order through `update`, which clears
      // the suggestion; until then the screen keeps showing what was chosen.
      draw();
    }
  }

  /* --- Drawing ------------------------------------------------------------------ */

  function summary() {
    const placed = now.stops.filter((stop) => stop.point).length;
    const missing = now.stops.length - placed;
    const cost = measure(now.stops);

    return h('div.rp__sum',
      h('div.rp__big',
        h('span.rp__count', String(now.stops.length)),
        h('span.rp__countl', now.stops.length === 1 ? t('parada') : t('paradas'))),
      h('div.rp__facts',
        cost
          ? h('div.rp__fact',
              h('strong', `${kmWords(cost.m)} · ${driveWords(cost.s)}`),
              h('span', t('manejando, {how}', { how: sourceWords(cost.source) })))
          : h('div.rp__fact', h('span', t('Todavía no hay puntos para medir la ruta.'))),
        missing
          ? h('div.rp__fact.rp__fact--warn', icon('alert'),
              h('span', missing === 1
                ? t('1 parada sin ubicación guardada')
                : t('{n} paradas sin ubicación guardada', { n: missing })))
          : (placed ? h('div.rp__fact.rp__fact--ok', icon('check'), h('span', t('Todas con ubicación guardada'))) : null)));
  }

  function suggestion() {
    if (!found) return null;
    const warning = trouble ? alert(trouble, 'warn') : null;
    if (!found.changed) {
      return h('div.stack.stack-3', alert(t('El orden actual ya es el mejor que encontramos: {km} · {time} manejando ({how}).', {
        km: kmWords(found.now.m), time: driveWords(found.now.s), how: sourceWords(found.source),
      }), 'ok'), warning);
    }
    return h('div.stack.stack-3', warning, offer());
  }

  function offer() {
    return h('div.rp__offer',
      h('div.rp__offert', t('Mejor orden encontrado')),
      h('div.rp__offern',
        h('strong', `${kmWords(found.best.m)} · ${driveWords(found.best.s)}`),
        h('span', ` ${t('en vez de')} ${kmWords(found.now.m)} · ${driveWords(found.now.s)}`)),
      h('div.rp__save', t('Ahorra {km} y {time} en cada recorrido ({how}).', {
        km: kmWords(found.saved.m), time: driveWords(found.saved.s), how: sourceWords(found.source),
      })),
      h('div.segmented.rp__seg',
        h(`button.segmented__item${showing === 'best' ? '.is-active' : ''}`,
          { type: 'button', onclick: () => { showing = 'best'; draw(); } }, t('Mejor orden')),
        h(`button.segmented__item${showing === 'now' ? '.is-active' : ''}`,
          { type: 'button', onclick: () => { showing = 'now'; draw(); } }, t('Orden actual'))),
      now.canEdit
        ? h('div.btn-group',
            button(busy ? t('Guardando…') : t('Usar este orden'), {
              variant: 'primary', icon: 'check', disabled: busy, onClick: take,
            }),
            button(t('Dejar el actual'), {
              variant: 'ghost', disabled: busy, onClick: () => { found = null; showing = 'now'; draw(); },
            }))
        : alert(t('Para cambiar el orden hace falta el permiso de armar la ruta. Pídelo en la oficina.'), 'info'));
  }

  function actions() {
    const placed = now.stops.filter((stop) => stop.point).length;
    if (placed < 2) {
      return alert(t('Guarda la ubicación de al menos dos paradas para poder calcular el mejor orden.'), 'info');
    }
    return h('div.stack.stack-3',
      !isPoint(now.kitchen)
        ? alert(t('Falta guardar el punto de la cocina. Mientras tanto el cálculo empieza en la primera parada, no en la cocina.'), 'warn')
        : null,
      found?.changed ? null : button(busy ? t('Calculando…') : t('Buscar el mejor orden'), {
        variant: found ? 'soft' : 'primary', block: true, size: 'lg', icon: 'route', disabled: busy, onClick: search,
      }),
      now.canEdit && isPoint(now.kitchen)
        ? switchRow(t('El recorrido regresa a la cocina'), {
            checked: now.roundTrip !== false,
            hint: t('Apágalo si la camioneta no vuelve a la cocina al terminar.'),
            onChange: (on) => { found = null; showing = 'now'; now.onSave?.({ roundTrip: !!on }); now = { ...now, roundTrip: !!on }; draw(); },
          })
        : null);
  }

  function row(stop, index) {
    const moved = found?.changed && showing === 'best'
      ? index - now.stops.findIndex((one) => one.key === stop.key)
      : 0;
    return h('div.rp__row', { dataset: { key: stop.key } },
      h(`span.rp__n${stop.point ? '' : '.rp__n--none'}`, stop.point ? String(index + 1) : '?'),
      h('div.rp__what',
        h('div.rp__farm', stop.farm.name),
        h('div.rp__place', stop.place.name || t('Sin ubicación')),
        h('div.rp__meta',
          stop.point
            ? [
                h('span', `±${stop.point.acc || 0} m`),
                h('a', { href: pinUrl(stop.point), target: '_blank', rel: 'noopener noreferrer' }, t('Ver en el mapa')),
              ]
            : badge(t('Sin ubicación guardada'), 'warn'),
          stop.extra ? badge(t('Agregada en el camino'), 'info') : null,
          // Only where whoever shows the route says so: the office's screen.
          stop.hasNote ? badge(t('Con nota'), 'warn', 'note') : null,
          moved ? h('span.rp__moved', moved < 0
            ? t('sube {n}', { n: -moved })
            : t('baja {n}', { n: moved })) : null)),
      now.onStop
        ? h('button.rp__more', {
            type: 'button', 'aria-label': t('Detalles de esta parada'), title: t('Detalles de esta parada'),
            onclick: () => now.onStop(stop),
          }, icon('more'))
        : null,
      now.canEdit && showing === 'now'
        ? h('button.rp__grip', { type: 'button', dataset: { grip: '' }, 'aria-label': t('Mover esta parada') }, icon('grip'))
        : null);
  }

  function draw() {
    owed = false;
    stopSort?.();
    stopSort = null;

    const shown = found?.changed && showing === 'best' ? found.order : now.stops;
    const ghost = found?.changed ? (showing === 'best' ? now.stops : found.order) : null;
    const drawing = picture(shown, now.kitchen, now.roundTrip !== false, ghost);
    const list = h('div.rp__list', shown.map(row));

    // Two halves: what the route is and what can be done about it, and the
    // list of its stops. One under the other on a phone; side by side on the
    // office's screen, where a picture as wide as the page would be all there is.
    mount(node,
      h('div.rp__side.stack.stack-4',
        summary(),
        drawing
          ? h('div.rp__frame', drawing,
              h('div.rp__legend',
                isPoint(now.kitchen) ? h('span', h('i.rp__key.rp__key--home'), t('Cocina')) : null,
                h('span', h('i.rp__key'), t('Paradas, en el orden en que se recorren')),
                ghost ? h('span', h('i.rp__key.rp__key--ghost'), showing === 'best' ? t('Orden actual') : t('Mejor orden')) : null))
          : null,
        suggestion(),
        actions()),
      h('div.rp__main.stack.stack-2',
        h('div.rp__listh',
          h('span', found?.changed && showing === 'best' ? t('Mejor orden') : t('Orden de la ruta')),
          now.canEdit && showing === 'now' && now.stops.length > 1
            ? h('span.rp__hint', t('Arrastra para cambiar el orden')) : null),
        list));

    if (now.canEdit && showing === 'now' && now.stops.length > 1) {
      stopSort = sortable(list, {
        onChange: (keys) => {
          found = null;
          // An order put by hand is no longer the one that was suggested: the
          // note of its kilometres goes with it, or the card went on saying
          // «Mejor orden aplicado: 12.4 km» about a route nobody drives.
          now.onSave?.({ order: keys, optimized: null });
        },
        // What arrived while a stop was being carried is drawn once it lands.
        onEnd: () => { if (owed) draw(); },
      });
    }
  }

  draw();

  return {
    node,
    /** New stops, kitchen or permissions: redrawn; a suggestion for other stops is dropped. */
    update(next) {
      const before = signature(now.stops, now.kitchen);
      now = { ...now, ...next };
      if (signature(now.stops, now.kitchen) !== before) { found = null; showing = 'now'; }
      // A stop in somebody's fingers is not taken out of them because a van
      // confirmed a delivery or the counter took a payment: the list is drawn
      // again when the stop is let go.
      if (stopSort?.dragging?.()) { owed = true; return; }
      draw();
    },
  };
}
