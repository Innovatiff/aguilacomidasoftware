/**
 * Settings — the price list, your own account, and who else can get in.
 *
 * Prices come first because they are the setting anybody actually comes here to
 * change, and because they are the one number the whole business runs on: a
 * fortnight costs what this screen says it costs.
 *
 * The team section is the security surface of the whole product. Adding an
 * address here grants every farm's contact details, every delivery and every
 * payment, so the screen says that plainly rather than making it sound like an
 * invitation.
 */

import { h, mount } from '../lib/dom.js';
import { screen } from '../ui/shell.js';
import { icon } from '../lib/icons.js';
import {
  card, button, badge, avatar, itemRow, list, defList, defRow, sectionLabel,
  alert, emptyState, field, fieldGroup, input, moneyInput, statGrid, stat, asyncButton,
} from '../ui/kit.js';
import { toastOk, toastBad, confirm, sheet } from '../ui/overlay.js';
import { go } from '../lib/router.js';
import { session, signOutNow, updateOwnProfile } from '../data/session.js';
import {
  watchStaff, addStaff, removeStaff, setStaffRole, isValidEmail, normalizeEmail,
} from '../data/staff.js';
import { savePricing } from '../data/pricing.js';
import { saveBusiness, DEFAULT_BUSINESS } from '../data/business.js';
import { copyTagsToPreferences } from '../data/clients.js';
import { printReceipt } from '../ui/print.js';
import { store, subscribe, activeClients, moneyStats, unpriced } from '../data/store.js';
import { money, number, plural } from '../lib/format.js';
import { formatStamp, today, formatDayLong } from '../lib/dates.js';
import { VERSION } from '../version.js';
import { PAY_EVERY, payEveryOf } from '../lib/billing.js';
import { errorText, toDate } from '../firebase.js';
import { t } from '../lib/i18n.js';
import { langSwitch } from '../ui/lang.js';

export function renderSettings() {
  let team = [];

  const stops = [
    watchStaff((rows) => { team = rows; draw(); }, () => {}),
    subscribe(() => draw()),
  ];

  function draw() {
    screen({
      title: t('Ajustes'),
      subtitle: session.displayName,
      tab: 'settings',
      sunken: true,
      body: h('div.page__inner.page__inner--flow.stack.stack-4',
        languageCard(),
        pricesCard(),
        receiptCard(),
        profileCard(),
        teamCard(),
        numbersCard(),
        aboutCard(),
        button(t('Cerrar sesión'), { variant: 'danger-soft', block: true, icon: 'logout', onClick: leave })),
    });
  }

  /* --- Cards --------------------------------------------------------------- */

  /**
   * The price of a fortnight, by plan.
   *
   * One meal a day is one price, two is another; that is the whole price list.
   * Changing a number here changes what the next fortnight costs everywhere —
   * the counter, the bills issued from now on, what each client's app quotes —
   * and changes nothing about the fortnights already billed.
   */
  function pricesCard() {
    const missing = unpriced();

    return h('div.stack.stack-3',
      sectionLabel(t('Precios por quincena'), h('button.btn.btn--soft.btn--sm', {
        type: 'button', onclick: editPrices,
      }, t('Cambiar'))),

      list(store.pricing.tiers.map((tier) => itemRow({
        lead: h('span.item__ico', icon('utensils')),
        title: t('{meals} al día', { meals: plural(tier.mealsPerDay, 'comida', 'comidas') }),
        meta: t('{clients} con este plan', { clients: countOn(tier.mealsPerDay) }),
        end: h('span.t-lg.w-700', money(tier.price)),
        chevron: false,
      })), { card: true }),

      card(defList([
        defRow(t('Semana estándar'), t('{days} días de servicio', { days: store.pricing.referenceDays })),
        defRow(t('Comida extra o de menos'), money(store.pricing.extraMealPrice)),
        defRow(t('Pagan cada semana'), t('{count} de {total}', { count: weeklyCount(), total: store.clients.length })),
      ])),

      h('p.t-xs.c-faint',
        t('El precio del plan cubre {days} días de servicio. Quien come menos días paga menos, y quien lleva comidas extra paga más, a ese precio por comida.',
          { days: store.pricing.referenceDays })),

      missing.length
        ? alert(t('{clients} sin plan: {plans}. Agrega ese precio o cámbiales las comidas por día; mientras tanto no se les puede cobrar.', {
          clients: plural(missing.length, 'cliente', 'clientes'),
          plans: [...new Set(missing.map((client) => client.mealsPerDay))].sort((a, b) => a - b)
            .map((meals) => t('{meals} al día', { meals })).join(', '),
        }), 'warn')
        : h('p.t-xs.c-faint',
            t('Es lo que cuesta una quincena completa. Quien paga cada semana paga la mitad, dos veces: es la misma comida al mismo precio por plato. Las facturas ya emitidas conservan el precio con el que se emitieron.')));
  }

  /**
   * How many people are on the weekly cadence — context for a fortnightly list.
   *
   * A declaration, for the same reason `draw` is one: the listeners above call
   * `draw()` while they are being set up, and a `const` down here would still
   * be in its dead zone when `pricesCard` reaches for it.
   */
  function weeklyCount() {
    return store.clients.filter((client) => payEveryOf(client) === PAY_EVERY.WEEK).length;
  }

  // A declaration, not a const: the listeners fire `draw()` the moment they are
  // set up, which is before a `const` further down this function would exist.
  function countOn(mealsPerDay) {
    return plural(
      store.clients.filter((client) => Number(client.mealsPerDay) === Number(mealsPerDay)).length,
      'cliente', 'clientes');
  }

  /**
   * The heading printed on every receipt.
   *
   * Here rather than in the source because it is the kitchen's information,
   * not the software's: a phone number that changes should be something
   * somebody types on a Tuesday, not a release. The sample print is the point
   * of the card — nobody should have to take a real payment to find out that
   * the address has a typo.
   */
  function receiptCard() {
    const info = store.business || DEFAULT_BUSINESS;

    return h('div.stack.stack-3',
      sectionLabel(t('Recibo impreso'), h('button.btn.btn--soft.btn--sm', {
        type: 'button', onclick: editReceipt,
      }, icon('edit'), t('Editar'))),
      card(h('div.stack.stack-3',
        defList([
          defRow(t('Negocio'), info.name),
          info.address ? defRow(t('Dirección'), info.address) : null,
          info.city ? defRow(t('Ciudad'), info.city) : null,
          info.phone ? defRow(t('Teléfono'), info.phone) : null,
          info.email ? defRow(t('Correo'), info.email) : null,
          defRow(t('Pie'), info.footer),
        ].filter(Boolean)),
        h('p.t-xs.c-faint',
          t('Es lo que se imprime arriba de cada recibo, en la impresora del mostrador (papel de 3 pulgadas).')),
        button(t('Imprimir una prueba'), {
          variant: 'ghost', block: true, size: 'sm', icon: 'receipt', onClick: testPrint,
        }))));
  }

  function editReceipt() {
    const draft = { ...(store.business || DEFAULT_BUSINESS) };
    const set = (key) => (event) => { draft[key] = event.target.value; };

    sheet({
      title: t('Recibo impreso'),
      build: (close) => h('form.stack.stack-4', {
        onsubmit: async (event) => {
          event.preventDefault();
          try {
            await saveBusiness(draft, { name: session.displayName });
            toastOk(t('Recibo actualizado'));
            close(true);
          } catch (error) { toastBad(errorText(error)); }
        },
      },
      field({ label: t('Nombre del negocio'), control: input({ value: draft.name, oninput: set('name') }) }),
      field({ label: t('Dirección'), control: input({ value: draft.address, oninput: set('address') }) }),
      field({ label: t('Ciudad, provincia y código'), control: input({ value: draft.city, oninput: set('city') }) }),
      field({ label: t('Teléfono'), control: input({ value: draft.phone, oninput: set('phone') }) }),
      field({
        label: t('Correo'),
        hint: t('Déjalo vacío si no quieres que salga en el recibo.'),
        control: input({ value: draft.email, oninput: set('email') }),
      }),
      field({
        label: t('Pie del recibo'),
        hint: t('La línea de despedida. Ej. GRACIAS POR SU PAGO.'),
        control: input({ value: draft.footer, oninput: set('footer') }),
      }),
      field({
        label: t('Dirección de la app del cliente'),
        hint: t('A donde lleva el código QR de las etiquetas de empaque: la página donde el trabajador instala su propia app.'),
        control: input({ value: draft.appUrl, oninput: set('appUrl'), type: 'url' }),
      }),
      h('button.btn.btn--primary.btn--block.btn--lg', { type: 'submit' }, t('Guardar'))),
    });
  }

  /**
   * A receipt with made-up numbers, so the paper can be checked for free.
   *
   * One slip, not the pair a real payment prints: this is here to see whether
   * the printer is on and the header is right, and it should not cost twice the
   * paper to find that out.
   */
  function testPrint() {
    printReceipt({
      id: 'prueba',
      folio: t('R-PRUEBA-0000'),
      clientName: t('PRUEBA DE IMPRESION'),
      farmName: t('Rancho de prueba'),
      locationName: t('Casa 1'),
      amount: 75,
      method: 'cash',
      date: today(),
      applied: [{ title: t('Quincena de prueba'), amount: 75, kind: 'period' }],
      balanceAfter: 0,
      takenByName: session.displayName || '',
      at: new Date(),
    }, { business: store.business || DEFAULT_BUSINESS, copies: 1 });
  }

  function profileCard() {
    return card(h('div.stack.stack-3',
      h('div.row',
        avatar(session.displayName, { size: 'lg' }),
        h('div.grow',
          h('div.t-lg.w-700', session.displayName || t('Sin nombre')),
          h('div.t-sm.c-soft', session.email || ''),
          h('div', { style: { marginTop: '6px' } }, badge(t('Administrador'), 'brand', 'shield')))),
      button(t('Editar mi perfil'), { variant: 'ghost', size: 'sm', block: true, icon: 'edit', onClick: editProfile })));
  }

  function teamCard() {
    return h('div.stack.stack-3',
      sectionLabel(t('Equipo · {count}', { count: team.length }), h('button.btn.btn--soft.btn--sm', {
        type: 'button', onclick: addMember,
      }, t('Agregar'))),

      team.length
        ? list(team.map(memberRow), { card: true })
        : emptyState({ icon: 'users', title: t('Sólo tú'), text: t('Nadie más puede entrar al panel.') }),

      h('p.t-xs.c-faint',
        t('Quien esté en esta lista con «Panel completo» ve todos los ranchos, sus datos de contacto, sus entregas y todos los pagos. Una cuenta «Solo cocina» abre únicamente Empaque: es la que va en las computadoras de la cocina. Toca a alguien para cambiarlo.')));
  }

  function memberRow(person) {
    const isMe = normalizeEmail(person.email) === session.email;
    const seen = toDate(person.lastSeenAt);

    const cocina = person.role === 'cocina';
    return itemRow({
      lead: avatar(person.name || person.email),
      title: person.name || person.email,
      meta: [cocina ? t('Solo cocina') : t('Panel completo'), person.email,
        seen ? t('visto {when}', { when: formatStamp(seen) }) : t('nunca ha entrado')]
        .filter(Boolean).join(' · '),
      // Not yourself: an account that turns itself into a kitchen one is
      // sent out of the panel on the spot, with nobody left to undo it.
      onClick: isMe ? undefined : () => changeAccess(person),
      end: isMe
        ? badge(t('Tú'), 'brand')
        : h('button.btn.btn--sm.btn--ghost', {
            type: 'button',
            onclick: async (event) => {
              event.stopPropagation();
              if (!await confirm({
                title: t('Quitar a {name}', { name: person.name || person.email }),
                message: t('Dejará de poder entrar al panel de inmediato. Su cuenta de acceso sigue existiendo; puedes volver a agregar el correo cuando quieras.'),
                confirmLabel: t('Quitar del equipo'), tone: 'danger', icon: 'ban',
              })) return;
              try {
                await removeStaff(person.email);
                toastOk(t('Acceso retirado'));
              } catch (error) { toastBad(errorText(error)); }
            },
          }, t('Quitar')),
      chevron: false,
    });
  }

  function numbersCard() {
    const cash = moneyStats();
    const active = activeClients().length;

    return h('div.stack.stack-3',
      sectionLabel(t('Resumen')),
      statGrid([
        stat({ label: t('Clientes activos'), value: number(active), foot: t('en {farms}', { farms: plural(store.farms.length, 'rancho', 'ranchos') }) }),
        stat({ label: t('Por cobrar'), value: money(cash.outstanding, { round: true }), foot: plural(store.outstanding.length, 'factura', 'facturas') }),
      ]));
  }

  // A declaration, not a const: the listeners below fire `draw()` the moment
  // they are set up, which is before a `const` further down would exist.
  /*
   * The language of this computer. First on the page, so whoever cannot read
   * the one it is in finds the way out without reading anything else.
   */
  function languageCard() {
    return h('div.stack.stack-3',
      sectionLabel(t('Idioma')),
      h('div.card.row', { style: { justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' } },
        h('div',
          h('div.w-650', t('Idioma de esta computadora')),
          h('p.t-sm.c-soft', { style: { margin: '2px 0 0' } },
            t('La pantalla, los reportes, los recibos y las etiquetas salen en este idioma.'))),
        langSwitch()));
  }

  function aboutCard() {
    return h('div.stack.stack-3',
      sectionLabel(t('Empaque')),
      list([
        itemRow({
          lead: h('span.c-faint', icon('box')),
          title: t('Libretas y usuarios de empaque'),
          meta: t('Qué ubicaciones van en cada libreta, y quién entra a la cocina con qué PIN y qué puede hacer'),
          onClick: () => go('/empaque/ajustes'),
        }),
        // Only while there is anybody left to copy. Once it is done it stops
        // being an option, because it is not a thing to run twice.
        pendingPreferences().length
          ? itemRow({
            lead: h('span.c-faint', icon('utensils')),
            title: t('Copiar restricciones a preferencias'),
            meta: t('{people} sin lista de preferencias. Se copia lo que ya tienen en «No puede comer».',
              { people: plural(pendingPreferences().length, 'persona', 'personas') }),
            onClick: seedPreferences,
          })
          : null,
      ].filter(Boolean), { card: true }),

      sectionLabel(t('Acerca de')),
      card(defList([
        defRow(t('Aplicación'), t('El Águila Cocina · Administración')),
        defRow(t('Versión'), `${VERSION.n} · ${formatDayLong(VERSION.day)}`),
        defRow(t('Qué trae'), VERSION.what),
        defRow(t('Moneda'), 'CAD'),
        defRow(t('Ciclo de cobro'), t('Semanal o quincenal, por cliente')),
      ])));
  }

  /* --- Actions -------------------------------------------------------------- */

  /**
   * Who has never had a preferences list — the people the copy is for.
   *
   * A declaration for the same reason as `aboutCard` above it: `draw()` runs
   * the instant the listeners are attached, which is before a `const` down
   * here would have a value.
   */
  function pendingPreferences() {
    return (store.clients || []).filter((row) => row.preferencias === undefined);
  }

  /**
   * The one-time copy, with the warning it deserves.
   *
   * What comes out of this is printed on a sticker that travels, so the sheet
   * says plainly what is about to be copied and what the manager has to do
   * afterwards: take the real allergies back out. Nothing here can tell them
   * apart, and pretending otherwise would put somebody's medical information
   * on the outside of a box.
   */
  async function seedPreferences() {
    const waiting = pendingPreferences();
    await sheet({
      title: t('Copiar restricciones a preferencias'),
      build: (close) => h('div.stack.stack-3',
        h('p.t-sm.c-soft',
          waiting.length === 1
            ? t('1 persona tiene su lista de «No puede comer» pero todavía no tiene preferencias. Esto copia una a la otra, una sola vez, sin borrar nada.')
            : t('{people} su lista de «No puede comer» pero todavía no tienen preferencias. Esto copia una a la otra, una sola vez, sin borrar nada.',
              { people: plural(waiting.length, 'persona tiene', 'personas tienen') })),
        alert(t('Después hay que revisarlas. Las preferencias se imprimen en la etiqueta y las alergias no: lo que de verdad sea una alergia hay que quitarlo de preferencias en la ficha de esa persona.'), 'warn', 'alert'),
        asyncButton(t('Copiar a {people}', { people: plural(waiting.length, 'persona', 'personas') }), {
          variant: 'primary', block: true, size: 'lg',
          onClick: async () => {
            try {
              const done = await copyTagsToPreferences(waiting);
              toastOk(t('Copiado a {people}', { people: plural(done, 'persona', 'personas') }));
              close(true);
            } catch (error) { toastBad(errorText(error)); }
          },
        })),
    });
  }

  /**
   * Editing the price list.
   *
   * Rows can be added because plans do change — somebody starts taking three
   * meals a day — but a plan that people are on cannot be removed out from
   * under them, so the sheet says how many are on each before letting it go.
   */
  async function editPrices() {
    const result = await sheet({
      title: t('Precios por quincena'),
      build: (close) => {
        const draft = store.pricing.tiers.map((tier) => ({ ...tier }));
        let draftDays = store.pricing.referenceDays;
        let draftRate = store.pricing.extraMealPrice;
        const rows = h('div.stack.stack-3');
        const rate = h('p.t-xs.c-faint');

        // The rate is arithmetic, so show the arithmetic: nobody should have to
        // wonder where $6.25 came from when a client asks at the counter.
        const paintRate = () => {
          const first = draft[0];
          const suggested = first && draftDays
            ? Math.round((first.price / (draftDays * first.mealsPerDay)) * 100) / 100
            : 0;
          mount(rate, suggested
            ? t('{price} ÷ {days} días = {rate} por comida.', { price: money(first.price), days: draftDays, rate: money(suggested) })
            : t('Escribe el primer plan para ver el cálculo.'));
        };

        const paint = () => mount(rows, draft.map((tier, index) => h('div.card.card--tight',
          h('div.row',
            h('div.grow',
              field({
                label: t('Comidas al día'),
                control: input({
                  value: tier.mealsPerDay, type: 'number', inputmode: 'numeric', min: '1', step: '1',
                  oninput: (event) => { draft[index].mealsPerDay = Number(event.target.value); },
                }),
              })),
            h('div.grow',
              field({
                label: t('Precio por quincena'),
                control: moneyInput({
                  value: tier.price,
                  oninput: (event) => { draft[index].price = Number(event.target.value); },
                }),
              })),
            h('button.btn.btn--ghost.btn--sm.btn--icon', {
              type: 'button', 'aria-label': t('Quitar plan'),
              style: { marginTop: '18px' },
              onclick: () => {
                const onIt = store.clients.filter(
                  (client) => Number(client.mealsPerDay) === Number(draft[index].mealsPerDay)).length;
                if (onIt) {
                  toastBad(t('{clients} en ese plan.', { clients: plural(onIt, 'cliente está', 'clientes están') }));
                  return;
                }
                draft.splice(index, 1);
                paint();
              },
            }, icon('x'))),
          h('div.t-xs.c-faint', t('{clients} en este plan', { clients: countOn(tier.mealsPerDay) })))));
        paint();
        paintRate();

        return h('div.stack.stack-4',
          h('p.t-sm.c-soft', t('Lo que cuesta una quincena completa en cada plan. A quien paga cada semana se le cobra la mitad, cada semana. Se aplica a las facturas que se emitan de aquí en adelante.')),
          rows,

          h('div.divider'),

          h('div.row', { style: { gap: '12px', alignItems: 'flex-start' } },
            h('div.grow', field({
              label: t('Días de la semana estándar'),
              hint: t('Los días que cubre el precio del plan.'),
              control: input({
                value: draftDays, type: 'number', inputmode: 'numeric', min: '1', max: '14', step: '1',
                oninput: (event) => { draftDays = Number(event.target.value); paintRate(); },
              }),
            })),
            h('div.grow', field({
              label: t('Comida extra'),
              hint: t('Lo que suma o resta una comida.'),
              control: moneyInput({
                value: draftRate,
                oninput: (event) => { draftRate = Number(event.target.value); },
              }),
            }))),
          rate,
          button(t('Agregar un plan'), {
            variant: 'ghost', block: true, icon: 'plus',
            onClick: () => {
              const next = Math.max(0, ...draft.map((tier) => Number(tier.mealsPerDay) || 0)) + 1;
              draft.push({ mealsPerDay: next, price: 0 });
              paint();
            },
          }),
          button(t('Guardar precios'), {
            variant: 'primary', block: true,
            onClick: () => close({ tiers: draft, referenceDays: draftDays, extraMealPrice: draftRate }),
          }));
      },
    });
    if (!result) return;

    try {
      const saved = await savePricing(result, { name: session.displayName }, store.pricing);
      toastOk(`${plural(saved.tiers.length, 'plan guardado', 'planes guardados')}`);
    } catch (error) { toastBad(errorText(error)); }
  }

  /** Panel completo or Solo cocina, for somebody already on the team. */
  async function changeAccess(person) {
    const cocina = person.role === 'cocina';
    const role = await sheet({
      title: t('Acceso de {name}', { name: person.name || person.email }),
      build: (close) => h('div.stack.stack-3',
        h('p.t-sm.c-soft', cocina
          ? t('Ahora solo abre Empaque.')
          : t('Ahora tiene el panel completo.')),
        button(t('Panel completo'), {
          variant: cocina ? 'primary' : 'soft', block: true, icon: 'home',
          onClick: () => close('panel'),
        }),
        button(t('Solo cocina (Empaque)'), {
          variant: cocina ? 'soft' : 'primary', block: true, icon: 'box',
          onClick: () => close('cocina'),
        }),
        h('p.t-xs.c-faint', t('Solo cocina: al entrar con esta cuenta, el panel manda la computadora a Empaque. No ve cobros, clientes ni el equipo.'))),
    });
    if (!role || role === (cocina ? 'cocina' : 'panel')) return;
    try {
      await setStaffRole(person.email, role);
      toastOk(role === 'cocina' ? t('Ahora solo abre Empaque') : t('Ahora tiene el panel completo'));
    } catch (error) { toastBad(errorText(error)); }
  }

  async function addMember() {
    const result = await sheet({
      title: t('Agregar al equipo'),
      build: (close) => {
        let email = '';
        let name = '';
        let role = 'panel';
        const warning = h('div');
        const paintWarning = () => mount(warning, role === 'cocina'
          ? alert(t('Solo abre Empaque: es la cuenta para las computadoras de la cocina. No verá cobros, clientes ni el equipo.'), 'info')
          : alert(t('Tendrá acceso completo: todos los ranchos, sus datos de contacto, sus entregas y todos los pagos.'), 'warn'));
        paintWarning();
        const choice = h('div.row.row--wrap', { style: { gap: '8px' } });
        const paintChoice = () => mount(choice,
          ['panel', 'cocina'].map((value) => h(`button.btn.btn--sm${role === value ? '.btn--primary' : '.btn--soft'}`, {
            type: 'button',
            'aria-pressed': role === value ? 'true' : 'false',
            onclick: () => { role = value; paintChoice(); paintWarning(); },
          }, value === 'cocina' ? t('Solo cocina (Empaque)') : t('Panel completo'))));
        paintChoice();
        return h('div.stack.stack-4',
          fieldGroup({ label: t('Acceso'), control: choice }),
          warning,
          field({
            label: t('Correo'),
            hint: t('Con ese correo entra al panel. No necesita nada más.'),
            control: input({
              type: 'email', inputmode: 'email', placeholder: t('persona@aguila.ca'),
              autofocus: true,
              oninput: (event) => { email = event.target.value; },
            }),
          }),
          field({
            label: t('Nombre'),
            control: input({
              placeholder: t('Cómo aparecerá en el equipo'),
              oninput: (event) => { name = event.target.value; },
            }),
          }),
          button(t('Agregar'), {
            variant: 'primary', block: true,
            onClick: () => close({ email: email.trim(), name: name.trim(), role }),
          }));
      },
    });
    if (!result?.email) return;

    if (!isValidEmail(result.email)) {
      toastBad(t('Ese correo no tiene un formato válido.'));
      return;
    }
    if (team.some((person) => normalizeEmail(person.email) === normalizeEmail(result.email))) {
      toastBad(t('Ese correo ya está en el equipo.'));
      return;
    }

    try {
      await addStaff(result.email, result.name, { name: session.displayName }, result.role);
      toastOk(t('Agregado al equipo'));
    } catch (error) { toastBad(errorText(error)); }
  }

  async function editProfile() {
    const result = await sheet({
      title: t('Mi perfil'),
      build: (close) => {
        let name = session.profile?.name || session.staff?.name || '';
        let phone = session.profile?.phone || '';
        return h('div.stack.stack-4',
          field({ label: t('Nombre'), control: input({ value: name, oninput: (e) => { name = e.target.value; } }) }),
          field({ label: t('Teléfono'), control: input({ value: phone, type: 'tel', oninput: (e) => { phone = e.target.value; } }) }),
          field({
            label: t('Correo'),
            hint: t('Es tu correo de acceso y no se puede cambiar desde aquí.'),
            control: input({ value: session.email || '', disabled: true }),
          }),
          button(t('Guardar'), {
            variant: 'primary', block: true,
            onClick: () => close({ name: name.trim(), phone: phone.trim() }),
          }));
      },
    });
    if (!result) return;

    try {
      await updateOwnProfile(result);
      toastOk(t('Perfil actualizado'));
    } catch (error) { toastBad(errorText(error)); }
  }

  async function leave() {
    if (!await confirm({
      title: t('Cerrar sesión'),
      message: t('¿Seguro que quieres salir del panel?'),
      confirmLabel: t('Cerrar sesión'), tone: 'danger', icon: 'logout',
    })) return;
    await signOutNow();
  }

  draw();
  return () => stops.forEach((stop) => stop?.());
}
