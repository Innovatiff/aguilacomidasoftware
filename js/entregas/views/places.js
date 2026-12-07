/**
 * «Otra parada» — a place that is not on this route's list.
 *
 * Two cases, and the sheet asks which by asking for the farm first:
 *
 *   a location the kitchen already has, on a farm that rides in the other
 *   van or in none yet — picked from its farm;
 *
 *   a location, or a whole farm, nobody has written down — the driver is the
 *   first one there, types its name, and it exists from then on: in the
 *   office's panel, in the kitchen's list of new locations, and on this route.
 *
 * It only asks. Reading the point and writing anything is the caller's,
 * because a new place is written together with its point, in one go.
 */

import { h, mount } from '../../lib/dom.js';
import { icon } from '../../lib/icons.js';
import { sheet } from '../../ui/overlay.js';
import { button, field, input, searchInput, alert } from '../../ui/kit.js';
import { live } from '../state.js';
import { placeKey } from '../../lib/packing.js';
import { matches } from '../../lib/format.js';
import { pointOf } from '../../lib/route.js';
import { t } from '../../lib/i18n.js';

const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

/**
 * @param {object} what
 * @param {Set<string>} what.onRoute  keys already on this route — offered on its own list, not here
 * @returns {Promise<null
 *   | { kind: 'existing', farm: object, place: object }
 *   | { kind: 'newPlace', farm: object, name: string }
 *   | { kind: 'newFarm', name: string, placeName: string }>}
 */
export function pickOtherPlace({ onRoute = new Set() } = {}) {
  return sheet({
    title: t('Otra parada'),
    build: (close) => {
      const body = h('div.stack.stack-4');
      let step = 'farm';       // 'farm' | 'place' | 'newFarm'
      let farm = null;
      let term = '';
      let draft = '';          // the new location's name, kept across redraws
      let problem = '';

      function farmStep() {
        const list = h('div.ent-pick');
        const paint = () => {
          const shown = live.farms.filter((one) => matches([one.name], term));
          mount(list,
            shown.map((one) => h('button.ent-pick__row', {
              type: 'button', onclick: () => { farm = one; step = 'place'; draft = ''; problem = ''; draw(); },
            },
            h('span.ent-pick__main', one.name),
            h('span.ent-pick__sub', (one.locations || []).length === 1
              ? t('1 ubicación')
              : t('{n} ubicaciones', { n: (one.locations || []).length })),
            icon('chevronR'))),
            shown.length ? null : h('p.t-sm.c-soft.center', t('Ninguna farma con ese nombre.')));
        };
        paint();
        return [
          h('p.t-sm.c-soft', t('¿De qué farma es? Escógela, o dala de alta si es nueva.')),
          searchInput({ placeholder: t('Buscar farma…'), value: term, onInput: (value) => { term = value; paint(); } }),
          button(t('Farma nueva'), {
            variant: 'soft', block: true, icon: 'plus',
            onClick: () => { step = 'newFarm'; problem = ''; draw(); },
          }),
          list,
        ];
      }

      function placeStep() {
        const places = farm.locations || [];
        const name = input({
          id: 'ent-newplace', value: draft, placeholder: t('Casa 3, Bodega, Invernadero 2…'), maxLength: 80, autocomplete: 'off',
          oninput: (event) => { draft = event.target.value; },
          onkeydown: (event) => { if (event.key === 'Enter') { event.preventDefault(); useNew(); } },
        });
        function useNew() {
          const label = name.value.trim().replace(/\s+/g, ' ');
          if (!label) { problem = t('Escribe el nombre de la ubicación.'); draw(); return; }
          if (places.some((one) => same(one.name, label))) {
            problem = t('{farm} ya tiene una ubicación que se llama {name}. Escógela de la lista.', { farm: farm.name, name: label });
            draw();
            return;
          }
          close({ kind: 'newPlace', farm, name: label });
        }
        return [
          h('button.ent-link', { type: 'button', onclick: () => { step = 'farm'; farm = null; problem = ''; draw(); } },
            icon('chevronL'), t('Otra farma')),
          h('div.ent-pick__title', farm.name),
          places.length
            ? h('div.ent-pick', places.map((place) => {
                const here = onRoute.has(placeKey(farm.id, place.id));
                return h('button.ent-pick__row', {
                  type: 'button', disabled: here,
                  onclick: () => close({ kind: 'existing', farm, place }),
                },
                h('span.ent-pick__main', place.name),
                h('span.ent-pick__sub', here
                  ? t('Ya está en esta ruta')
                  : (pointOf(farm, place.id) ? t('Con ubicación guardada') : t('Sin ubicación guardada'))),
                here ? null : icon('chevronR'));
              }))
            : h('p.t-sm.c-soft', t('Esta farma todavía no tiene ubicaciones.')),
          field({
            label: t('O una ubicación nueva de esta farma'), id: 'ent-newplace',
            control: name,
            hint: t('Como le dicen ahí: el nombre que va a salir en la etiqueta de la bolsa.'),
          }),
          problem ? alert(problem, 'bad') : null,
          button(t('Agregar esta ubicación'), { variant: 'primary', block: true, icon: 'plus', onClick: useNew }),
        ];
      }

      function newFarmStep() {
        const farmName = input({ id: 'ent-farmname', placeholder: t('Como se llama la farma'), maxLength: 80, autocomplete: 'off' });
        const placeName = input({ id: 'ent-farmplace', placeholder: t('Casa 1, Entrada, Bodega…'), maxLength: 80, autocomplete: 'off' });
        function use() {
          const name = farmName.value.trim().replace(/\s+/g, ' ');
          const place = placeName.value.trim().replace(/\s+/g, ' ');
          if (!name) { problem = t('Escribe el nombre de la farma.'); draw({ name, place }); return; }
          if (!place) { problem = t('Escribe el nombre de la ubicación.'); draw({ name, place }); return; }
          const twin = live.farms.find((one) => same(one.name, name));
          if (twin) {
            problem = t('Ya hay una farma que se llama {name}. Escógela de la lista y agrégale la ubicación.', { name: twin.name });
            draw({ name, place });
            return;
          }
          close({ kind: 'newFarm', name, placeName: place });
        }
        return {
          nodes: [
            h('button.ent-link', { type: 'button', onclick: () => { step = 'farm'; problem = ''; draw(); } },
              icon('chevronL'), t('Escoger una farma que ya existe')),
            field({ label: t('Farma nueva'), id: 'ent-farmname', control: farmName }),
            field({
              label: t('Ubicación donde estás'), id: 'ent-farmplace', control: placeName,
              hint: t('Lo demás de la farma —contacto, horario, su gente— se completa después en la oficina.'),
            }),
            problem ? alert(problem, 'bad') : null,
            button(t('Seguir: guardar su ubicación'), { variant: 'primary', block: true, icon: 'pin', onClick: use }),
          ],
          fill: (typed) => { if (typed) { farmName.value = typed.name; placeName.value = typed.place; } },
        };
      }

      /** @param {object} [typed] what was in the boxes, put back after a message is shown */
      function draw(typed) {
        if (step === 'newFarm') {
          const made = newFarmStep();
          mount(body, made.nodes);
          made.fill(typed);
          return;
        }
        mount(body, step === 'place' ? placeStep() : farmStep());
      }

      draw();
      return body;
    },
  }).then((value) => value || null);
}
