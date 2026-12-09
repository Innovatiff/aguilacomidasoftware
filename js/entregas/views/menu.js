/**
 * The few things that are about the phone rather than about the route: who is
 * holding it, the language, which update it is running, and the way out.
 *
 * Deliberately short, and with no door to anywhere else. There is no link to
 * the panel here or on any other screen of this app: a delivery phone has one
 * job, and its account could not open the panel if there were.
 */

import { h } from '../../lib/dom.js';
import { sheet, confirm } from '../../ui/overlay.js';
import { button, defList, defRow } from '../../ui/kit.js';
import { langSwitch } from '../../ui/lang.js';
import { versionLabel } from '../../version.js';
import { auth, signOut } from '../../firebase.js';
import { me } from '../session.js';
import { stand, forgetSession } from '../local.js';
import { isApple, isInstalled } from '../device.js';
import { alert } from '../../ui/kit.js';
import { t } from '../../lib/i18n.js';

/**
 * @param {object} handlers
 * @param {Function} handlers.onStand  the person leaves, the phone stays activated
 */
export function openMenu({ onStand } = {}) {
  return sheet({
    title: t('Este teléfono'),
    build: (close) => h('div.stack.stack-4',
      defList([
        me.office
          ? defRow(t('Entraste como'), me.name || me.email)
          : defRow(t('Entrega'), me.courier?.name || t('Nadie todavía')),
        defRow(t('Versión'), versionLabel()),
      ]),
      h('div.row.row--between', h('span.t-sm.c-soft', t('Idioma')), langSwitch()),

      // An iPhone keeps what a home-screen app stored; a page in Safari it may clear after a week unused.
      isApple() && !isInstalled()
        ? alert(t('En iPhone conviene instalarla: en Safari toca Compartir y luego «Agregar a inicio». Se abre a pantalla completa y el teléfono no borra el mapa ni los caminos que ya guardó.'), 'info')
        : null,

      me.office ? null : (me.courier ? button(t('Cambiar de persona'), {
        variant: 'soft', block: true, icon: 'users',
        onClick: () => { stand(); close(); onStand?.(); },
      }) : null),

      button(me.office ? t('Cerrar sesión') : t('Desactivar este teléfono'), {
        variant: 'ghost', block: true, icon: 'logout',
        onClick: async () => {
          if (!me.office && !await confirm({
            title: t('Desactivar este teléfono'),
            message: t('El teléfono deja de servir para entregas hasta que la oficina lo active otra vez con un código. Lo que ya se guardó no se pierde.'),
            confirmLabel: t('Sí, desactivar'), cancelLabel: t('No, dejarlo'), tone: 'danger', icon: 'logout',
          })) return;
          close();
          forgetSession();
          await signOut(auth).catch(() => {});
        },
      })),
  });
}
