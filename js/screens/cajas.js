/**
 * Cajas, from the office.
 *
 * Each of the store's tills runs its own app (caja.html): the counter's
 * screen, behind a PIN, and nothing of the office. Everything that decides
 * *which* computers are cajas, *what* opens them and *what* each may do is
 * decided here, by somebody sitting at the panel:
 *
 *   **Cajas** — the name of each, its PIN, what it may do, and the computer
 *   it is on. A computer becomes a caja at its own keyboard (the manager
 *   signs in there once and picks it); taking it off here cuts it off
 *   wherever it is.
 *
 *   **Cajeros** — the people who work the cajas, each with a PIN of their
 *   own: any of them opens a caja with it, and what is done there — a
 *   receipt, the shift, its corte — carries their name. They are the same
 *   users the kitchen has (one person, one PIN, everywhere).
 *
 *   **Ahora** — on each caja: whether its shift is open, since when, whether
 *   it is locked for a break, and what it has taken so far.
 *
 *   **Cortes** — every shift that was closed, with the report it printed:
 *   what came in and how, how many payments, how many clients paid, what the
 *   drawer should have held and what was counted. Any of them can be opened
 *   and printed again.
 *
 * None of it works until the database has been told about the cajas — the
 * new rules pasted in Firebase. Until then this screen says so, and says how.
 */

import { h } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { screen, lifetime } from '../ui/shell.js';
import {
  card, button, asyncButton, input, field, sectionLabel, alert, select, skeletonRows,
  dataErrorCard, emptyState, list, itemRow, badge, switchRow, defList, defRow, avatar,
} from '../ui/kit.js';
import { sheet, confirm, toastOk, toastBad } from '../ui/overlay.js';
import { go } from '../lib/router.js';
import { session } from '../data/session.js';
import { store, subscribe, printContext } from '../data/store.js';
import {
  watchCajas, saveCaja, removeCaja, unlinkComputer, watchOpenShifts, watchShifts, shiftReceipts,
  closeShiftFromOffice, cajasRefused, setPackerCaja,
} from '../data/cajas.js';
import { watchPackers, savePacker } from '../data/packing.js';
import {
  CAJA_ACTIONS, AUTOLOCK_CHOICES, cajaAbilities, shiftReport, lasted, msOf, opensCaja, isCajaPin,
} from '../lib/caja.js';
import { ABILITIES, abilitiesOf, duplicatePins } from '../lib/packing.js';
import { pinDigits } from '../lib/pin.js';
import {
  shiftFigures, shiftLists, shiftWhen, differenceWords, paidWords,
} from '../ui/shift-report.js';
import { printShift, printReceipt } from '../ui/print.js';
import { money, plural } from '../lib/format.js';
import {
  formatTime, formatDayShort, formatDayLong, dayKey, dayOf, capitalize,
} from '../lib/dates.js';
import { errorText } from '../firebase.js';
import { t } from '../lib/i18n.js';

const author = () => ({ name: session.displayName || session.email || '', uid: session.uid || null });

/** A caja's address: this site's own, whatever domain it is served from. */
const cajaUrl = () => new URL('./caja', location.href.split('#')[0]).href;

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch { /* an older browser, or one that wants a gesture it did not get */ }
  try {
    const box = h('textarea', { value: text, style: { position: 'fixed', opacity: '0' } });
    document.body.append(box);
    box.select();
    const done = document.execCommand('copy');
    box.remove();
    return done;
  } catch {
    return false;
  }
}

const copyButton = (label, text, { variant = 'soft', said = t('Copiado') } = {}) =>
  button(label, {
    variant, icon: 'copy',
    onClick: async () => {
      try {
        if (await copyText(typeof text === 'function' ? await text() : text)) toastOk(said);
        else toastBad(t('No se pudo copiar. Selecciónalo y cópialo a mano.'));
      } catch {
        toastBad(t('No se pudo copiar. Selecciónalo y cópialo a mano.'));
      }
    },
  });

/** The step that is Firebase's: said once, with the file to paste a press away. */
function rulesCard() {
  const rulesUrl = new URL('./firestore.rules', location.href.split('#')[0]).href;
  return card(h('div.stack.stack-3',
    h('div.row', { style: { gap: 'var(--s3)', alignItems: 'flex-start' } },
      h('span.dv-ico.dv-ico--warn', icon('alert')),
      h('div',
        h('div.w-700', t('Falta un paso: publicar las reglas nuevas en Firebase')),
        h('p.t-sm.c-soft', { style: { lineHeight: '1.5', marginTop: '4px' } },
          t('Las cajas guardan sus PIN, sus computadoras y sus turnos en la base de datos, y la base de datos todavía no las conoce. Se hace una sola vez:')))),
    h('ol.dv-steps',
      h('li', t('Toca «Copiar las reglas».')),
      h('li', t('En la consola de Firebase abre Firestore Database → Reglas.')),
      h('li', t('Borra lo que hay, pega y toca Publicar.'))),
    h('div.btn-group',
      copyButton(t('Copiar las reglas'), async () => {
        const answer = await fetch(rulesUrl, { cache: 'no-store' });
        if (!answer.ok) throw new Error('rules');
        return answer.text();
      }, { variant: 'primary', said: t('Reglas copiadas: pégalas en Firebase.') }),
      h('a.btn.btn--ghost', { href: rulesUrl, target: '_blank', rel: 'noopener' }, icon('globe'), t('Ver el archivo'))),
    alert(t('Nada de lo demás cambia mientras tanto: la oficina, la cocina y las entregas siguen como están. Solo las cajas esperan a este paso.'), 'info')),
  { className: 'dv-rules' });
}

export function renderCajas() {
  const life = lifetime();
  let cajas = null;
  let people = null;          // the kitchen's users: whoever has a PIN
  let open = [];
  let shifts = null;
  let refused = false;
  let failure = null;
  const shown = new Set();    // cajas whose PIN is being shown

  const fail = (error) => {
    if (cajasRefused(error)) refused = true; else failure = error;
    paint();
  };
  const stops = [
    watchCajas((rows) => { cajas = rows; refused = false; paint(); }, fail),
    // Not being able to read the users is not a reason to hide the cajas.
    watchPackers((rows) => { people = rows; paint(); }, () => { people = people || []; paint(); }),
    watchOpenShifts((rows) => { open = rows; paint(); }, fail),
    watchShifts((rows) => { shifts = rows; paint(); }, fail),
    // What an open shift has taken so far is read off the panel's own till.
    subscribe(() => paint()),
  ];

  function paint() {
    if (!life.alive()) return;
    screen({
      title: t('Cajas'),
      subtitle: t('Las cajas de la tienda, sus PIN y sus cortes'),
      tab: 'cajas',
      sunken: true,
      body: h('div.page__inner.rbig.stack.stack-5', bodyFor()),
    });
  }

  function bodyFor() {
    if (refused) return h('div.stack.stack-5', rulesCard(), h('div.stack.stack-3', sectionLabel(t('La app')), appCard()));
    if (failure) return dataErrorCard(failure, { onRetry: () => go('/cajas') });
    if (!cajas) return skeletonRows(5);

    const closed = (shifts || []).filter((shift) => shift.status === 'closed');
    return h('div.stack.stack-5',
      h('div.stack.stack-3', sectionLabel(t('La app')), appCard()),

      h('div.stack.stack-3',
        sectionLabel(t('Cajas'), button(t('Nueva caja'), {
          variant: 'primary', size: 'sm', icon: 'plus', onClick: () => editCaja(null),
        })),
        cajas.length
          ? h('div.dv-grid', cajas.map(cajaCard))
          : emptyState({
              icon: 'cash',
              title: t('Todavía no hay cajas'),
              text: t('Registra cada caja de la tienda con su nombre y el PIN con el que se abre. Después se activa en su computadora.'),
              action: button(t('Registrar la primera caja'), {
                variant: 'primary', size: 'lg', icon: 'plus', onClick: () => editCaja(null),
              }),
            })),

      h('div.stack.stack-3',
        sectionLabel(t('Cajeros · {n}', { n: cashiers().length }), button(t('Nuevo cajero'), {
          variant: 'soft', size: 'sm', icon: 'userPlus', onClick: () => cashierSheet(null),
        })),
        h('p.rnote', t('Cada persona abre la caja con su propio PIN, y lo que hace ahí —un cobro, el turno, su corte— lleva su nombre. El PIN de cada caja la sigue abriendo, para quien no tenga uno.')),
        people === null ? skeletonRows(2) : cashierList()),

      h('div.stack.stack-3',
        sectionLabel(t('Cortes')),
        h('p.rnote', t('Cada turno que se cerró, con el reporte que imprimió. Toca uno para verlo completo o imprimirlo otra vez.')),
        shifts === null
          ? skeletonRows(3)
          : closed.length
            ? list(closed.map(corteRow), { card: true })
            : h('p.t-sm.c-soft', t('Todavía no se ha cerrado ningún turno.'))));
  }

  /* --- The app ---------------------------------------------------------------- */

  function appCard() {
    const url = cajaUrl();
    return card(h('div.stack.stack-3',
      h('div',
        h('div.w-700', t('La caja se abre en su propia dirección')),
        h('p.t-sm.c-soft', { style: { lineHeight: '1.5', marginTop: '4px' } },
          t('Ahí está la pantalla del mostrador —cobrar, cambiar comidas, el historial de pagos— y nada de la oficina. Quien la usa no puede abrir el panel.'))),
      h('div.dv-url', url),
      h('div.btn-group', copyButton(t('Copiar la dirección'), url)),
      h('ol.dv-steps',
        h('li', t('Registra aquí la caja, con su nombre y su PIN.')),
        h('li', t('En la computadora de esa caja abre la dirección de arriba.')),
        h('li', t('Entra ahí una vez con tu correo y tu contraseña de la oficina, y escoge qué caja es. Tu cuenta no se queda en esa computadora.')),
        h('li', t('Desde entonces se abre cada día con un PIN: el de la caja, o el de cada persona que registres abajo, en Cajeros.')))));
  }

  /* --- One caja ----------------------------------------------------------------- */

  const shiftOf = (caja) => open.find((shift) => shift.cajaId === caja.id) || null;

  /** What an open shift has taken, from the receipts the panel already holds. */
  const soFar = (shift) => shiftReport(shift, store.receipts.filter((row) => row.shiftId === shift.id));

  function cajaCard(caja) {
    const shift = shiftOf(caja);
    const now = shift ? soFar(shift) : null;
    const state = caja.active === false ? badge(t('Desactivada'), 'muted', 'ban')
      : shift?.lockedMs ? badge(t('Bloqueada'), 'warn', 'lock')
        : shift ? badge(t('Turno abierto'), 'ok', 'check')
          : caja.device?.email ? badge(t('Cerrada'), 'muted')
            : badge(t('Sin computadora'), 'warn', 'alert');
    const seen = shown.has(caja.id);

    return card(h('div.stack.stack-3',
      h('div.row', { style: { justifyContent: 'space-between', gap: 'var(--s3)', alignItems: 'flex-start' } },
        h('div.row', { style: { gap: 'var(--s3)', minWidth: 0 } },
          h('span.dv-ico', icon('cash')),
          h('div', { style: { minWidth: 0 } },
            h('div.w-700.truncate', caja.name),
            h('div.t-sm.c-soft', caja.device?.email
              ? t('En su computadora desde el {day}', { day: formatDayShort(dayOf(caja.device.at) || dayKey()) })
              : t('Todavía no está en ninguna computadora')))),
        state),

      defList([
        defRow(t('PIN'), h('span.row', { style: { gap: 'var(--s2)', justifyContent: 'flex-end' } },
          h('span.cj-pin', seen ? caja.pin : '•'.repeat(String(caja.pin || '').length || 4)),
          h('button.btn.btn--ghost.btn--sm', {
            type: 'button',
            'aria-label': seen ? t('Ocultar el PIN') : t('Ver el PIN'),
            onclick: () => { if (seen) shown.delete(caja.id); else shown.add(caja.id); paint(); },
          }, icon(seen ? 'eyeOff' : 'eye')))),
        shift ? defRow(t('Turno'), t('Abierto desde las {time}', { time: formatTime(new Date(shift.openedMs)) })
          + (shift.day !== dayKey() ? ` · ${formatDayShort(shift.day)}` : '')
          + (shift.openedByName ? ` · ${shift.openedByName}` : '')) : null,
        shift?.lockedMs ? defRow(t('Bloqueada'), t('Desde las {time}', { time: formatTime(new Date(shift.lockedMs)) })) : null,
        now ? defRow(t('Cobrado en el turno'), `${money(now.collected)} · ${plural(now.payments, 'pago', 'pagos')}`, { total: true }) : null,
        now ? defRow(t('Clientes que pagaron'), String(now.clients)) : null,
      ].filter(Boolean)),

      h('div.btn-group',
        button(t('Editar'), { variant: 'soft', icon: 'edit', onClick: () => editCaja(caja) }),
        shift ? button(t('Ver el turno'), { variant: 'soft', icon: 'receipt', onClick: () => showShift(shift) }) : null)),
    { className: 'cj-card' });
  }

  /* --- Registering and changing one ------------------------------------------------ */

  function editCaja(caja) {
    const draft = {
      id: caja?.id || '',
      name: caja?.name || '',
      pin: caja?.pin || '',
      active: caja?.active !== false,
      autoLock: Number(caja?.autoLock) || 0,
      askFloat: caja?.askFloat === true,
      askCount: caja?.askCount === true,
      can: cajaAbilities(caja?.can),
      device: caja?.device || null,
    };
    const name = input({ value: draft.name, maxlength: 40, placeholder: t('Ej. Caja 1'), autocomplete: 'off' });
    const pin = input({
      value: draft.pin, inputmode: 'numeric', maxlength: 8, autocomplete: 'off', placeholder: t('4 a 8 números'),
    });
    pin.oninput = () => { pin.value = pin.value.replace(/\D/g, '').slice(0, 8); };
    const lock = select({
      value: String(draft.autoLock),
      options: AUTOLOCK_CHOICES.map((minutes) => ({
        value: String(minutes),
        label: minutes ? t('A los {n} minutos sin usarse', { n: minutes }) : t('Nunca: solo cuando la bloqueen'),
      })),
    });

    return sheet({
      title: caja ? t('Editar {name}', { name: caja.name }) : t('Nueva caja'),
      build: (close) => h('div.stack.stack-4',
        field({ label: t('Nombre'), hint: t('Como sale en los recibos y en los cortes.'), control: name }),
        field({
          label: t('PIN'),
          hint: t('Con este número se abre la caja cada día, y se desbloquea después de un descanso.'),
          control: pin,
        }),
        switchRow(t('Caja activa'), {
          checked: draft.active,
          hint: t('Apagada, su PIN deja de abrirla; lo que cobró se queda en sus cortes.'),
          onChange: (value) => { draft.active = value; },
        }),
        field({ label: t('Bloqueo automático'), control: lock }),
        switchRow(t('Preguntar el fondo al abrir'), {
          checked: draft.askFloat,
          hint: t('Con cuánto dinero empieza el cajón, para dar cambio. Se suma al efectivo que debe haber al cerrar.'),
          onChange: (value) => { draft.askFloat = value; },
        }),
        switchRow(t('Contar el efectivo al cerrar'), {
          checked: draft.askCount,
          hint: t('Quien cierra cuenta el cajón sin ver cuánto debe haber, y el corte dice si cuadra, falta o sobra.'),
          onChange: (value) => { draft.askCount = value; },
        }),

        h('details.dv-more',
          h('summary', t('Lo que puede hacer esta caja')),
          h('div.stack.stack-2', { style: { marginTop: 'var(--s3)' } },
            h('p.t-sm.c-soft', t('Cobrar siempre puede. Lo que apagues aquí no aparece en su pantalla.')),
            CAJA_ACTIONS.map((one) => switchRow(t(one.label), {
              checked: draft.can[one.key] !== false,
              onChange: (value) => { draft.can[one.key] = value; },
            })))),

        asyncButton(caja ? t('Guardar') : t('Registrar la caja'), {
          variant: 'primary', size: 'lg', block: true, icon: 'check',
          onClick: async () => {
            try {
              await saveCaja({
                ...draft, name: name.value, pin: pin.value, autoLock: Number(lock.value) || 0,
              }, author(), cajas || []);
              close(true);
              toastOk(caja ? t('Caja guardada') : t('Caja registrada. Ahora actívala en su computadora.'));
            } catch (error) { toastBad(errorText(error)); }
          },
        }),

        caja?.device?.email
          ? button(t('Quitar su computadora'), {
              variant: 'ghost', block: true, icon: 'ban',
              onClick: async () => {
                if (!await confirm({
                  title: t('Quitar la computadora de {name}', { name: caja.name }),
                  message: t('Esa computadora deja de ser una caja en cuanto tenga internet: ya no abre con el PIN ni puede cobrar. Para volver a usarla hay que activarla otra vez desde ella. Si cobró algo sin internet y todavía no lo ha subido, esos pagos se pierden: conéctala primero y espera a que suban.'),
                  confirmLabel: t('Sí, quitarla'), tone: 'danger', icon: 'ban',
                })) return;
                try {
                  await unlinkComputer(caja);
                  close(true);
                  toastOk(t('Computadora quitada'));
                } catch (error) { toastBad(errorText(error)); }
              },
            })
          : null,
        caja
          ? button(t('Eliminar la caja'), {
              variant: 'danger-soft', block: true, icon: 'ban',
              onClick: async () => {
                if (!await confirm({
                  title: t('Eliminar {name}', { name: caja.name }),
                  message: t('Se borra la caja, su PIN y su computadora. Sus cortes y los recibos que cobró se quedan. Si su computadora cobró algo sin internet y todavía no lo ha subido, esos pagos se pierden: conéctala primero y espera a que suban.'),
                  confirmLabel: t('Sí, eliminarla'), tone: 'danger', icon: 'ban',
                })) return;
                try {
                  await removeCaja(caja, open);
                  close(true);
                  toastOk(t('Caja eliminada'));
                } catch (error) { toastBad(errorText(error)); }
              },
            })
          : null),
    });
  }

  /* --- Who works them ---------------------------------------------------------------- */

  const cashiers = () => (people || []).filter((one) => one.caja?.enabled);
  const namesOf = (rows) => {
    const names = rows.map((one) => one.name);
    return names.length > 1 ? `${names.slice(0, -1).join(', ')} ${t('y')} ${names[names.length - 1]}` : (names[0] || '');
  };
  /** The caja whose own number is this person's too, among those they open. */
  const sameAsCaja = (person, ids = person.caja?.cajaIds || []) => (cajas || []).find((caja) =>
    (!ids.length || ids.includes(caja.id)) && pinDigits(caja.pin) && pinDigits(caja.pin) === pinDigits(person.pin)) || null;

  function cashierList() {
    const clashes = new Set(duplicatePins(people));
    const working = cashiers();
    const rest = people.filter((one) => !one.caja?.enabled && one.active !== false);

    const row = (person) => {
      const on = !!person.caja?.enabled;
      const theirs = (cajas || []).filter((caja) => opensCaja(person, caja.id));
      const digits = pinDigits(person.pin).length;
      const meta = on
        ? [
            !(person.caja.cajaIds || []).length ? t('Abre todas las cajas')
              : (theirs.length ? t('Abre {names}', { names: namesOf(theirs) }) : t('Sin caja: escógele una')),
            digits === 1 ? t('PIN de 1 número') : t('PIN de {n} números', { n: digits }),
          ].join(' · ')
        : t('No cobra en las cajas');
      return itemRow({
        lead: avatar(person.name),
        title: person.name,
        meta,
        end: person.active === false ? badge(t('Desactivado'), 'muted')
          : clashes.has(String(person.pin || '').trim()) ? badge(t('PIN repetido'), 'bad')
            : (on && !isCajaPin(String(person.pin ?? '').trim())) ? badge(t('PIN no válido'), 'bad')
              : (on && sameAsCaja(person)) ? badge(t('Mismo PIN que una caja'), 'bad')
                : null,
        onClick: () => cashierSheet(person),
      });
    };

    return h('div.stack.stack-3',
      working.length
        ? list(working.map(row), { card: true })
        : alert(t('Todavía nadie tiene su propio PIN para las cajas: cada caja se abre con el suyo. Crea a cada persona con «Nuevo cajero», o toca a alguien de la lista.'), 'info'),
      rest.length
        ? h('details.dv-more',
            h('summary', t('Usuarios de la cocina que no cobran · {n}', { n: rest.length })),
            list(rest.map(row), { card: true }))
        : null);
  }

  /**
   * One person: their name, their PIN, and which cajas it opens.
   *
   * A new one is created as a kitchen user with no kitchen permissions — their
   * PIN opens the cajas and nothing on the kitchen's menu. Somebody who is
   * already a user keeps everything they had: this only adds the cajas.
   */
  async function cashierSheet(person) {
    const others = (people || []).filter((one) => one.id !== person?.id);
    // Somebody tapped on the list of those who do not is about to.
    let enabled = person ? (person.caja ? !!person.caja.enabled : true) : true;
    let everywhere = !(person?.caja?.cajaIds || []).length;
    const picked = new Set((person?.caja?.cajaIds || []).filter((id) => (cajas || []).some((one) => one.id === id)));

    const name = input({ value: person?.name || '', placeholder: t('Nombre y apellido'), autocomplete: 'off', maxlength: 60 });
    const pin = input({
      value: person?.pin || '', inputmode: 'numeric', maxlength: 8, autocomplete: 'off', placeholder: t('4 a 8 números'),
    });
    pin.oninput = () => { pin.value = pin.value.replace(/\D/g, '').slice(0, 8); };

    const where = h('div.stack.stack-3');
    const paintWhere = () => where.replaceChildren(...(enabled ? [
      card(h('div.stack.stack-2',
        switchRow(t('Abre todas las cajas'), {
          checked: everywhere,
          onChange: (value) => { everywhere = value; paintWhere(); },
          hint: t('También las que se registren después.'),
        }),
        everywhere ? null : (cajas || []).map((caja) => switchRow(caja.name, {
          checked: picked.has(caja.id),
          onChange: (value) => { if (value) picked.add(caja.id); else picked.delete(caja.id); },
        })))),
    ] : []));
    paintWhere();

    const done = await sheet({
      title: person ? person.name : t('Nuevo cajero'),
      build: (close) => h('div.stack.stack-4',
        person?.active === false
          ? alert(t('Está desactivado en Empaque → Configurar: su PIN no abre nada hasta que lo actives ahí.'), 'warn')
          : null,
        field({ label: t('Nombre'), hint: t('Como sale en los recibos y en los cortes.'), control: name }),
        field({
          label: t('PIN'),
          hint: person
            ? t('De 4 a 8 números. Es su PIN en todo: si también empaca o entrega, cambia ahí también.')
            : t('De 4 a 8 números, y cada persona tiene el suyo. Con él abre la caja y vuelve de un descanso.'),
          control: pin,
        }),
        person
          ? card(switchRow(t('Cobra en las cajas'), {
              checked: enabled,
              onChange: (value) => { enabled = value; paintWhere(); },
              hint: t('Apagado, su PIN no abre ninguna caja.'),
            }))
          : alert(t('Se crea como usuario de la cocina sin permisos: su PIN sólo abre las cajas. Si también va a empacar, dale permisos en Empaque → Configurar.'), 'info'),
        where,

        asyncButton(person ? t('Guardar') : t('Crear cajero'), {
          variant: 'primary', size: 'lg', block: true, icon: 'check',
          onClick: async () => {
            try {
              const number = pin.value.replace(/\D/g, '');
              const ids = everywhere ? [] : [...picked];
              if (enabled && !everywhere && !ids.length) throw new Error(t('Escoge al menos una caja, o deja «Abre todas las cajas».'));
              // Said before anything is written: the two halves below are two writes.
              if (enabled) {
                const taken = sameAsCaja({ pin: number }, ids);
                if (taken) throw new Error(t('Ese PIN es el de {caja}. Cada persona tiene el suyo: escoge otro.', { caja: taken.name }));
              }
              let who = person;
              if (!who) {
                const can = Object.fromEntries(ABILITIES.map(({ key }) => [key, false]));
                who = await savePacker({
                  name: name.value, pin: number, active: true, can, lineId: '',
                }, author(), others);
              } else if (name.value.trim().replace(/\s+/g, ' ') !== String(who.name || '') || number !== String(who.pin || '')) {
                // Everything else they had — what they may do in the kitchen, their libreta — stays as it is.
                who = { ...who, ...await savePacker({
                  id: who.id, name: name.value, pin: number, active: who.active !== false,
                  can: abilitiesOf(who), lineId: who.lineId || '',
                }, author(), others) };
              }
              await setPackerCaja(who, { enabled, cajaIds: ids }, author());
              close(true);
            } catch (error) { toastBad(errorText(error)); }
          },
        })),
    });
    if (done) toastOk(person ? t('Guardado') : t('Cajero creado. Ya puede abrir la caja con su PIN.'));
  }

  /* --- A shift: open now, or a corte ------------------------------------------------- */

  function corteRow(shift) {
    const totals = shift.totals || {};
    const opened = new Date(Number(shift.openedMs) || msOf(shift.openedAt));
    const closedAt = shift.closedMs ? formatTime(new Date(shift.closedMs)) : '';
    const off = shift.counted != null && Math.abs(Number(totals.difference) || 0) >= 0.005;
    return itemRow({
      lead: h('span.dv-ico', icon('receipt')),
      title: `${shift.cajaName || t('Caja')} · ${capitalize(formatDayLong(dayKey(opened), { year: false }))}`,
      meta: [
        `${formatTime(opened)}${closedAt ? ` – ${closedAt}` : ''}`,
        plural(Number(totals.payments) || 0, 'pago', 'pagos'),
        paidWords(totals.clients),
        shift.closedBy === 'office' ? t('cerrado desde la oficina') : (shift.closedByName || shift.openedByName || ''),
      ].filter(Boolean).join(' · '),
      end: h('div.cj-total',
        h('strong', money(Number(totals.collected) || 0)),
        shift.counted != null
          ? badge(off ? differenceWords({ counted: shift.counted, difference: totals.difference }) : t('Cuadra'), off ? 'bad' : 'ok')
          : null),
      className: 'item--wrap',
      onClick: () => showShift(shift),
    });
  }

  /**
   * One shift, whole: the figures, every payment, everything else that was
   * done — read from its receipts as they are now.
   */
  function showShift(shift) {
    let receipts = null;
    let problem = null;
    let redraw = () => {};
    shiftReceipts(shift.id)
      .then((rows) => { receipts = rows; })
      .catch((error) => { problem = error; })
      .finally(() => redraw());

    const isOpen = shift.status === 'open';
    return sheet({
      title: `${shift.cajaName || t('Caja')} · ${isOpen ? t('turno abierto') : t('corte')}`,
      wide: true,
      build: (close) => {
        const host = h('div.stack.stack-4');
        redraw = () => {
          if (problem) { host.replaceChildren(dataErrorCard(problem, {})); return; }
          if (!receipts) { host.replaceChildren(skeletonRows(4)); return; }
          const report = shiftReport(shift, receipts);
          // Closed, and a payment of it was cancelled since: the paper said
          // one thing and the receipts now say another. Said, not hidden.
          const kept = shift.totals;
          const moved = !isOpen && kept && Math.abs((Number(kept.collected) || 0) - report.collected) >= 0.005;
          host.replaceChildren(...[
            h('p.t-sm.c-soft', `${shiftWhen(report)} · ${lasted(report.lastsMs)}`
              + (shift.closedBy === 'office' ? ` · ${t('cerrado desde la oficina')}${shift.closedByName ? ` (${shift.closedByName})` : ''}` : '')),
            moved
              ? alert(t('Al cerrarse este turno llevaba {then} cobrados, y hoy sus recibos suman {now}: después de cerrado se canceló un pago, o entró uno que se había cobrado sin internet.', {
                then: money(kept.collected), now: money(report.collected),
              }), 'warn')
              : null,
            defList(shiftFigures(report).map(([key, value, options]) => defRow(key, value, options || {}))),
            shiftLists(report, {
              onReceipt: (receipt) => printReceipt(receipt, { ...printContext(receipt), copy: true, copies: 1 }),
            }),
            h('div.btn-group',
              button(isOpen ? t('Imprimir cómo va') : t('Imprimir el corte'), {
                variant: 'primary', icon: 'printer',
                onClick: () => printShift(shift, report, { ...printContext(), copy: !isOpen }).catch(() => {}),
              }),
              isOpen
                ? asyncButton(t('Cerrar este turno desde aquí'), {
                    variant: 'danger-soft', icon: 'lock',
                    onClick: async () => {
                      if (!await confirm({
                        title: t('Cerrar el turno de {name}', { name: shift.cajaName || t('Caja') }),
                        message: t('Para un turno que alguien dejó abierto. Se cierra con lo cobrado hasta ahora, sin contar el efectivo, y la caja pide su PIN para empezar otro.'),
                        confirmLabel: t('Sí, cerrarlo'), tone: 'danger', icon: 'lock',
                      })) return;
                      try {
                        await closeShiftFromOffice(shift, author());
                        close(true);
                        toastOk(t('Turno cerrado'));
                      } catch (error) { toastBad(errorText(error)); }
                    },
                  })
                : null),
          ].filter(Boolean));
        };
        redraw();
        return host;
      },
    });
  }

  paint();
  return life.ending(...stops);
}
