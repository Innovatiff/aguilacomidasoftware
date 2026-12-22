/**
 * Which update this computer is running.
 *
 * There is no build step to stamp it, so it is written by hand with every
 * change that is pushed: `n` goes up by one — it is the number of commits on
 * the branch, so it can be checked against git — `day` is the day it was
 * pushed, and `what` says what that update brought.
 *
 * When a screen shows a lower number than the last update announced, the
 * change is not the problem: that computer, or the deploy, is behind. Reload
 * it, or check that Netlify published the latest push.
 */

import { formatDayShort } from './lib/dates.js';
import { t } from './lib/i18n.js';

export const VERSION = { n: 99, day: '2026-12-22', what: t('Cada caja tiene cinco menús —Inicio, Libreta, Ranchos, Clientes y Programador— y su Inicio es el turno de esa caja, con el botón de Acción rápida. La oficina sigue igual') };

/** "Versión 75" — for the corners with room for a word and a number. */
export const versionShort = () => t('Versión {n}', { n: VERSION.n });

/** "21 oct" — the day it was pushed. */
export const versionDay = () => formatDayShort(VERSION.day);

/** "Versión 75 · 21 oct" */
export const versionLabel = () => `${versionShort()} · ${versionDay()}`;
