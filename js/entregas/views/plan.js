/**
 * «Ver la ruta» on the phone: the stops in order, the picture of them, and the
 * question this whole app was built to answer — is there a better order?
 *
 * The screen itself is the shared piece (js/ui/route-plan.js), the same one
 * the office sees in the panel. What is this file's is where the stops come
 * from and where a new order goes: through the phone's own queue (sync.js),
 * so an order chosen with no signal is not lost.
 */

import { h } from '../../lib/dom.js';
import { alert } from '../../ui/kit.js';
import { toastOk, toastBad } from '../../ui/overlay.js';
import { frame, barButton } from '../frame.js';
import {
  subscribe, isReady, lineById, stopsOf, routeOf, kitchenPoint, watchLine,
} from '../state.js';
import { me, canRoute } from '../session.js';
import { sendUp } from '../sync.js';
import { shareText, rideAsText } from '../share.js';
import { routePlan } from '../../ui/route-plan.js';
import { t } from '../../lib/i18n.js';

/** @param {object} params `{ lineId, justRode }` — `justRode` when it opens straight from a finished ride */
export function viewPlan({ lineId, justRode = false }) {
  watchLine(lineId);
  const line = () => lineById(lineId) || { id: lineId, name: '' };

  const props = () => ({
    stops: stopsOf(lineId),
    kitchen: kitchenPoint(),
    roundTrip: routeOf(lineId)?.roundTrip !== false,
    canEdit: canRoute(),
  });

  const plan = routePlan({
    ...props(),
    onSave: (patch) => {
      sendUp('route', { lineId, data: patch, by: me.name });
      if (patch.order && patch.optimized) toastOk(t('Listo: la ruta quedó en el mejor orden.'));
      else if (patch.order) toastOk(t('Orden guardado.'));
    },
  });

  const intro = h('div');
  const body = h('div.ent-inner.stack.stack-4', intro, plan.node);

  frame({
    title: t('Ruta'),
    subtitle: line().name,
    back: true,
    actions: [barButton('send', {
      label: t('Compartir la ruta'),
      onClick: async () => {
        const how = await shareText(t('Ruta de {line}', { line: line().name }),
          rideAsText(line(), stopsOf(lineId), kitchenPoint()));
        if (how === 'copied') toastOk(t('Copiado: pégalo en un mensaje.'));
        else if (how === 'failed') toastBad(t('No se pudo compartir desde este teléfono.'));
      },
    })],
    body,
  });

  const stop = subscribe(() => {
    if (!isReady()) return;
    intro.replaceChildren(justRode
      ? alert(t('Éste es el orden en que la recorriste. Toca «Buscar el mejor orden» para ver si hay uno más corto.'), 'info')
      : '');
    plan.update(props());
  });
  return () => stop();
}
