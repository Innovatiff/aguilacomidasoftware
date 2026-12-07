/**
 * «Guardar este punto» — reading where the phone is, in front of whoever is
 * standing there.
 *
 * It does not save by itself. The first reading a phone gives is rough and
 * gets sharper over a few seconds, so the sheet shows how sure the phone is
 * and the person decides when: at the door where the food is left, not from
 * the road, and not while the van is still rolling.
 */

import { h, mount } from '../../lib/dom.js';
import { icon } from '../../lib/icons.js';
import { sheet } from '../../ui/overlay.js';
import { button, alert } from '../../ui/kit.js';
import { watchGps, gpsMessage, accuracyWords, ROUGH } from '../gps.js';
import { straight, pinUrl } from '../../lib/route.js';
import { t } from '../../lib/i18n.js';

/**
 * @param {object} what
 * @param {string} what.title     the place being saved: "Mucci Farms · Casa 1"
 * @param {object} [what.had]     the point it already has, to say how far off this reading is
 * @param {string} [what.confirm] the button's words
 * @param {string} [what.hint]    where to stand — a house's door by default
 * @param {object} [what.first]   a reading the screen underneath already has, to start from
 * @returns {Promise<object|null>} the reading that was kept, or null when the sheet was closed
 */
export function openCapture({ title, had = null, confirm, hint, first = null }) {
  let watch = null;

  const opened = sheet({
    title,
    build: (close) => {
      const body = h('div.stack.stack-4');
      let fix = null;
      let problem = null;

      function start() {
        problem = null;
        fix = null;
        watch?.stop();
        watch = watchGps({
          first,
          onFix: (best) => { fix = best; draw(); },
          onError: (error) => { problem = error; draw(); },
        });
        draw();
      }

      function draw() {
        if (problem) {
          mount(body,
            alert(gpsMessage(problem), 'bad'),
            button(t('Volver a intentar'), { variant: 'primary', block: true, icon: 'refresh', onClick: start }));
          return;
        }
        const words = fix ? accuracyWords(fix.acc) : null;
        const away = fix && had ? Math.round(straight(had, fix)) : null;

        mount(body,
          h(`div.ent-gps${words ? `.ent-gps--${words.tone}` : ''}`,
            fix
              ? [
                  h('div.ent-gps__acc', words.text),
                  h('div.ent-gps__label', t('Precisión: {how}', { how: words.label })),
                ]
              : [
                  h('div.spinner.spinner--lg'),
                  h('div.ent-gps__label', t('Buscando la señal del GPS…')),
                ]),

          fix && fix.acc > ROUGH
            ? alert(t('La señal todavía es mala. Espera unos segundos; al aire libre mejora sola.'), 'warn')
            : null,

          away !== null
            ? alert(away <= Math.max(30, fix.acc)
              ? t('Coincide con el punto que ya tenía guardado ({n} m).', { n: away })
              : t('El punto que tenía guardado está a {n} m de aquí. Si estás parado en el lugar correcto, guarda éste.', { n: away }),
            away <= Math.max(30, fix.acc) ? 'ok' : 'warn')
            : null,

          h('p.t-sm.c-soft', { style: { lineHeight: '1.5' } },
            hint || t('Párate donde se deja la comida. Entre más esperes, más exacto queda.')),

          button(confirm || (had ? t('Corregir el punto') : t('Guardar este punto')), {
            variant: 'primary', block: true, size: 'lg', icon: 'pin', disabled: !fix,
            onClick: () => close(fix),
          }),
          had
            ? h('a.ent-link', { href: pinUrl(had), target: '_blank', rel: 'noopener noreferrer' },
                icon('pin'), t('Ver en el mapa el punto guardado'))
            : null);
      }

      start();
      return body;
    },
  });

  // However the sheet goes — saved, closed, the screen left — the GPS is let go.
  return opened.then((value) => value || null).finally(() => watch?.stop());
}
