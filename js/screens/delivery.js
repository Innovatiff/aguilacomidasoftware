/**
 * Entregas, from the office.
 *
 * The delivery app lives on the drivers' phones (entregas.html) and can do
 * very little on purpose. Everything that decides *who* may use it and *what*
 * they are handed is decided here, by somebody sitting at the panel:
 *
 *   **Teléfonos** — which phones are delivery phones. A phone is activated
 *   once, with a code made here; taking it off this list cuts it off wherever
 *   it is.
 *
 *   **Repartidores** — who delivers, with which libreta, and whether they may
 *   change the route. They are the kitchen's own users: the PIN somebody
 *   types on the phone is the one they type in the kitchen.
 *
 *   **Rutas** — the order each libreta is driven in, looked at from a chair:
 *   the same picture and the same «Buscar el mejor orden» the phone has.
 *
 *   **Hoy** — where each van is: which stops were handed over, when, by whom.
 *
 *   **Mapa** — optional: the kitchen's own key with a map provider, for the
 *   satellite picture and for roads nobody has driven yet. Pasted here, by
 *   whoever made the account, and nowhere else.
 *
 * None of it works until the database has been told about Entregas — the new
 * rules pasted in Firebase. Until then this screen says so, and says how.
 */

import { h, svg } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { screen, lifetime } from '../ui/shell.js';
import {
  card, button, asyncButton, input, field, sectionLabel, alert, select, skeletonRows,
  dataErrorCard, emptyState, list, itemRow, badge, switchRow, avatar, defList, defRow, textarea,
} from '../ui/kit.js';
import { sheet, confirm, toastOk, toastBad } from '../ui/overlay.js';
import { go } from '../lib/router.js';
import { session } from '../data/session.js';
import { store, subscribe, isReady } from '../data/store.js';
import { watchPacking, watchPackers, savePacker } from '../data/packing.js';
import {
  watchPhones, activatePhone, ensurePhoneAccount, removePhone, renamePhone,
  watchRoute, watchBase, watchDay, watchAhead, saveRoute, clearPoint, setPackerDelivery, courierOf,
  watchPlaceNotes, savePlaceNote,
} from '../data/delivery.js';
import {
  routeStops, pointCount, pinUrl, isPoint, dayView, aheadView, carrying, sumLoad, straight, NOTE_MAX,
} from '../lib/route.js';
import { lineOf, ABILITIES, duplicatePins } from '../lib/packing.js';
import { phoneLogin, showPhoneCode } from '../lib/pin.js';
import { qrMatrix } from '../lib/qr.js';
import { routePlan, kmWords, driveWords, nextDeliveryWords } from '../ui/route-plan.js';
import {
  watchMapKey, saveMapKey, removeMapKey, saveMapTurning, checkMapKey, daysLeft, forgetRoads,
} from '../data/maps.js';
import { looksLikeKey, tidyKey } from '../lib/esri.js';
import { formatTime, formatDayShort, formatDayLong, dayOf, today } from '../lib/dates.js';
import { errorText, saved } from '../firebase.js';
import { t } from '../lib/i18n.js';

/* --- Small things both screens use -------------------------------------------------- */

const author = () => ({ name: session.displayName || session.email || '', uid: session.user?.uid || null });

/** The delivery app's address: this site's own, whatever domain it is served from. */
const appUrl = () => new URL('./entregas', location.href.split('#')[0]).href;

/** The link that activates a phone: the app's address with the code after it. */
const activationUrl = (code) => `${appUrl()}#activar=${showPhoneCode(code)}`;

/** A QR code drawn on the page, in pixels. Null when the text does not fit in one. */
function qrNode(text, size = 176) {
  try {
    const { size: side, modules } = qrMatrix(text);
    const quiet = 4;
    const span = side + quiet * 2;
    const parts = [];
    for (let y = 0; y < side; y += 1) {
      for (let x = 0; x < side; x += 1) {
        if (modules[y][x]) parts.push(`M${x + quiet} ${y + quiet}h1v1h-1z`);
      }
    }
    return svg(`<svg class="dv-qr" viewBox="0 0 ${span} ${span}" width="${size}" height="${size}"
      shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${t('Código QR')}">
      <rect width="${span}" height="${span}" fill="#fff"/><path d="${parts.join('')}" fill="#000"/></svg>`);
  } catch {
    return null;
  }
}

/** Puts text on the clipboard, the modern way or the old one. */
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

const copyButton = (label, text, { variant = 'soft', block = false, said = t('Copiado') } = {}) =>
  button(label, {
    variant, block, icon: 'copy',
    onClick: async () => {
      if (await copyText(typeof text === 'function' ? await text() : text)) toastOk(said);
      else toastBad(t('No se pudo copiar. Selecciónalo y cópialo a mano.'));
    },
  });

/** "3 bolsas · 10 personas · 14 comidas". */
function loadWords(load) {
  if (!load) return '';
  return [
    load.bags === 1 ? t('1 bolsa') : t('{n} bolsas', { n: load.bags }),
    load.people === 1 ? t('1 persona') : t('{n} personas', { n: load.people }),
    load.plates === 1 ? t('1 comida') : t('{n} comidas', { n: load.plates }),
  ].join(' · ');
}

/**
 * What Entregas keeps in the database, live: the libretas, where the vans
 * leave from, each libreta's route and its delivery today.
 *
 * `refused` is the database declining to answer — its rules do not know about
 * Entregas yet. It is not an error to show in red: it is a step still to do.
 */
function liveDelivery(paint) {
  const state = {
    setup: null, base: null, routes: {}, days: {}, day: store.day || today(),
    // What each libreta carries on the days that follow, as the phones are told it.
    ahead: {},
    // The drivers' quick notes by stop — and whether the database answered for
    // them at all: its rules can be a version behind the app.
    notes: {}, notesRefused: false,
    // The kitchen's key with the map provider, if it has one.
    maps: { key: '', expires: '', credit: '', classic: false },
    refused: false, failure: null,
  };
  const perLine = new Map();

  const onError = (error) => {
    if (error?.code === 'permission-denied') state.refused = true; else state.failure = error;
    paint();
  };

  function listenLines() {
    for (const line of state.setup?.lines || []) {
      if (perLine.has(line.id)) continue;
      perLine.set(line.id, [
        watchRoute(line.id, (route) => { state.routes[line.id] = route; paint(); }, onError),
        watchDay(state.day, line.id, (found) => { state.days[line.id] = found; paint(); }, onError),
        // Nothing to report if it cannot be read: today is then all the card says.
        watchAhead(line.id, (found) => { state.ahead[line.id] = found; paint(); }, () => {}),
      ]);
    }
  }

  function dropLines() {
    for (const pair of perLine.values()) for (const stop of pair) { try { stop(); } catch { /* gone */ } }
    perLine.clear();
  }

  const stops = [
    watchPacking((found) => { state.setup = found; listenLines(); paint(); },
      (error) => { state.failure = error; paint(); }),
    watchBase((base) => { state.base = base; paint(); }, onError),
    watchPlaceNotes((notes) => { state.notes = notes; state.notesRefused = false; paint(); }, (error) => {
      if (error?.code === 'permission-denied') state.notesRefused = true;
      paint();
    }),
    // No key, or a database that will not say: the map as it has always been.
    watchMapKey((maps) => { state.maps = maps; paint(); }, () => {}),
  ];

  return {
    state,
    /** A panel left open overnight: today's deliveries, not yesterday's. */
    checkDay() {
      const now = store.day || today();
      if (now === state.day) return;
      state.day = now;
      state.days = {};
      dropLines();
      listenLines();
    },
    stop() {
      for (const stop of stops) { try { stop(); } catch { /* gone */ } }
      dropLines();
    },
  };
}

/** A libreta's stops as the phones see them: no roster, so no "sin ubicación" bucket. */
const stopsFor = (live, lineId) => routeStops({
  lines: live.setup?.lines || [], lineId, farms: store.farms, route: live.routes[lineId] || null,
});

/** The card that says the database has not been told about Entregas yet. */
/**
 * @param {object} [how]
 * @param {boolean} [how.notesOnly]  Entregas itself is published; what is missing is
 *   what the last update added — the drivers' quick notes
 */
function rulesCard({ notesOnly = false } = {}) {
  const rulesUrl = new URL('./firestore.rules', location.href.split('#')[0]).href;
  return card(h('div.stack.stack-3',
    h('div.row', { style: { gap: 'var(--s3)', alignItems: 'flex-start' } },
      h('span.dv-ico.dv-ico--warn', icon('alert')),
      h('div',
        h('div.w-700', notesOnly
          ? t('Hay reglas nuevas que publicar en Firebase')
          : t('Falta un paso: publicar las reglas nuevas en Firebase')),
        h('p.t-sm.c-soft', { style: { lineHeight: '1.5', marginTop: '4px' } },
          notesOnly
            ? t('Esta versión trae las notas rápidas de los repartidores y el camino que el mapa aprende de cada recorrido, y la base de datos todavía no los conoce: no se guardan hasta que publiques las reglas. El mapa, las rutas y las entregas siguen funcionando igual. Se hace una sola vez:')
            : t('Entregas guarda sus rutas, sus teléfonos y las entregas del día en la base de datos, y la base de datos todavía no los conoce. Se hace una sola vez:')))),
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
    notesOnly ? null : alert(t('Mientras tanto ya puedes abrir la app con tu cuenta de la oficina y guardar la ubicación de cada parada: los puntos se guardan desde ahora, y el orden de la ruta espera en ese teléfono y sube solo cuando publiques las reglas. Los códigos de teléfono y los PIN de los repartidores no funcionan hasta entonces.'), 'info')),
  { className: 'dv-rules' });
}

/* ==================================================================================== */
/* The screen                                                                           */
/* ==================================================================================== */

export function renderDelivery() {
  const life = lifetime();
  let packers = null;
  let phones = null;
  let failure = null;
  let phonesRefused = false;

  const delivery = liveDelivery(() => paint());
  const live = delivery.state;

  const stops = [
    watchPackers((found) => { packers = found; paint(); }, (error) => { failure = error; paint(); }),
    watchPhones((found) => { phones = found; paint(); }, (error) => {
      if (error?.code === 'permission-denied') phonesRefused = true; else failure = error;
      paint();
    }),
  ];

  const rulesMissing = () => live.refused || phonesRefused;

  /**
   * Sheets that show live data — a phone's account being made, today's stops
   * being handed over — register how to redraw themselves here, and are
   * redrawn with the screen underneath them.
   */
  const sheetDraws = new Set();
  function subscribeSheet(draw) {
    sheetDraws.add(draw);
    return () => sheetDraws.delete(draw);
  }

  function paint() {
    if (!life.alive()) return;
    delivery.checkDay();
    screen({
      title: t('Entregas'),
      subtitle: t('La app de los repartidores, sus rutas y las entregas de hoy'),
      tab: 'delivery',
      sunken: true,
      body: h('div.page__inner.rbig.stack.stack-5', bodyFor()),
    });
    for (const draw of [...sheetDraws]) { try { draw(); } catch { /* a sheet on its way out */ } }
  }

  function bodyFor() {
    const problem = failure || live.failure;
    if (problem) return dataErrorCard(problem, { onRetry: () => go('/entregas') });
    if (!live.setup || !packers || !isReady()) return skeletonRows(5);

    if (rulesMissing()) {
      return h('div.stack.stack-5',
        rulesCard(),
        h('div.stack.stack-3', sectionLabel(t('La app')), appCard()));
    }
    if (!phones) return skeletonRows(5);

    const lines = live.setup.lines || [];
    return h('div.stack.stack-5',
      live.notesRefused ? rulesCard({ notesOnly: true }) : null,
      keyWarning(),
      h('div.stack.stack-3', sectionLabel(t('La app')), appCard()),

      h('div.stack.stack-3',
        sectionLabel(t('Hoy')),
        lines.length ? h('div.dv-grid', lines.map(todayCard)) : noLines()),

      h('div.stack.stack-3',
        sectionLabel(t('Rutas')),
        h('p.rnote', t('La ruta de cada libreta se arma desde la app: alguien la recorre una vez y guarda la ubicación de cada parada parado ahí. Después, aquí o en el teléfono, se pide el mejor orden.')),
        kitchenRow(),
        lines.length ? h('div.dv-grid', lines.map(routeCard)) : null),

      h('div.stack.stack-3',
        sectionLabel(t('Mapa: satélite y caminos')),
        mapCard(),
        turnCard()),

      h('div.stack.stack-3',
        sectionLabel(t('Repartidores · {n}', { n: couriers().length }), h('button.btn.btn--soft.btn--sm', {
          type: 'button', onclick: () => courierSheet(null),
        }, icon('userPlus'), t('Nuevo repartidor'))),
        h('p.rnote', t('Cada persona entra a la app con su PIN —el mismo de la cocina— y ve sólo la libreta que le asignes aquí.')),
        courierList()),

      h('div.stack.stack-3',
        sectionLabel(t('Teléfonos · {n}', { n: phones.length }), h('button.btn.btn--soft.btn--sm', {
          type: 'button', onclick: newPhone,
        }, icon('plus'), t('Activar un teléfono'))),
        h('p.rnote', t('Un teléfono se activa una sola vez con un código. Desde ese momento sólo sirve para Entregas: no puede abrir el panel ni ver clientes, cobros o reportes.')),
        phoneList()),

      roadFarms());
  }

  const noLines = () => alert(t('Todavía no hay libretas armadas. Se arman en Empaque → Configurar.'), 'warn');

  /* --- The app ------------------------------------------------------------------- */

  function appCard() {
    const url = appUrl();
    const code = qrNode(url, 132);
    return card(h('div.dv-app',
      code ? h('div.dv-app__qr', code) : null,
      h('div.stack.stack-3.grow',
        h('div',
          h('div.w-700', t('El Águila · Entregas')),
          h('p.t-sm.c-soft', { style: { lineHeight: '1.5', marginTop: '2px' } },
            t('Una app aparte, para el teléfono. Se abre con esta dirección (o escaneando el código) y se instala desde el navegador con «Agregar a pantalla de inicio».'))),
        h('div.dv-url', url),
        h('div.btn-group',
          copyButton(t('Copiar la dirección'), url),
          h('a.btn.btn--ghost', { href: url, target: '_blank', rel: 'noopener' }, icon('truck'), t('Abrir la app'))))));
  }

  /* --- The map provider's key ------------------------------------------------------- */

  /**
   * What the provider said the last time a key was tried from this screen,
   * and which key that was: `{ key, result }`. Shown only for the key that is
   * saved now — what was said of the one before it is about another key.
   */
  let keyTried = null;
  const triedNow = () => (keyTried && keyTried.key === live.maps.key ? keyTried.result : null);

  /**
   * Waits for a write the office is watching — and, unlike `saved()`, lets a
   * refusal be heard. A key that looked saved and was not would be an
   * afternoon lost wondering why no phone shows the satellite.
   */
  const written = (write, ms = 8000) => Promise.race([write, new Promise((resolve) => { setTimeout(resolve, ms); })]);

  /**
   * The address to write in the key's «Referrers»: this site and nothing else.
   * Their own example: `https://*.your-app.com` covers `your-app.com` too.
   */
  function referrerHint() {
    const host = location.hostname.replace(/^www\./, '');
    return host.split('.').length === 2 ? `https://*.${host}` : `https://${location.host}`;
  }

  /** "Vence el 8 dic 2027 (faltan 364 días)." — or that it already has. */
  function expiryWords(expires) {
    const left = daysLeft(expires, store.day || today());
    if (left === null) return '';
    // With its year: a key lasts a year, and "8 dic" a year from now is not this one.
    const day = formatDayLong(expires);
    if (left < 0) return t('Venció el {day}.', { day });
    if (left === 0) return t('Vence hoy.');
    return left === 1
      ? t('Vence el {day} (falta 1 día).', { day })
      : t('Vence el {day} (faltan {n} días).', { day, n: left });
  }

  /** Said at the top of the screen when the key is about to stop working, or has. */
  function keyWarning() {
    const { key, expires } = live.maps;
    const left = key ? daysLeft(expires, store.day || today()) : null;
    if (left === null || left > 21) return null;
    return alert(left < 0
      ? t('La clave del mapa venció: el satélite y los caminos por carretera dejaron de salir (todo lo demás sigue igual). Haz una nueva en Esri y ponla abajo, en «Mapa».')
      : t('La clave del mapa está por vencer. {when} Haz una nueva en Esri y ponla abajo, en «Mapa», para que el satélite y los caminos no se interrumpan.', { when: expiryWords(expires) }),
    left < 0 ? 'bad' : 'warn');
  }

  /** What the provider said about a key, in the office's words. */
  function tryWords(result) {
    const why = (problem) => {
      if (problem.kind === 'key') return t('Esri no reconoce esa clave. Cópiala completa, sin espacios; si ya venció, haz una nueva.');
      if (problem.kind === 'refused') return t('Esri la rechazó desde este sitio: al crearla faltó marcar esa casilla, en «Referrers» no quedó la dirección de este sitio, o ya se acabó lo gratis de este mes.');
      if (problem.kind === 'offline') return t('no se pudo preguntar a Esri. Revisa la conexión e inténtalo otra vez.');
      if (problem.kind === 'noroute') return t('Esri contestó, pero sin un camino junto a la cocina. Revisa que el punto de la cocina esté bien guardado.');
      return problem.message || t('Esri contestó algo que no se entiende.');
    };
    const lines = [result.satellite === 'ok'
      ? { ok: true, text: t('Vista de satélite: lista.') }
      : { ok: false, text: t('Vista de satélite: {why}', { why: why(result.satellite) }) }];
    if (result.roads === 'ok') {
      // The road that came back, said: it is the proof that they answered, and that the answer was read.
      lines.push({
        ok: true,
        text: result.trial
          ? t('Caminos por carretera: listos. De prueba se pidió un camino corto junto a la cocina y llegó: {km} · {time}.', {
              km: kmWords(result.trial.m), time: driveWords(result.trial.s),
            })
          : t('Caminos por carretera: listos.'),
      });
    }
    else if (result.roads === 'untried') lines.push({ ok: true, text: t('Caminos por carretera: se prueban en cuanto esté guardado el punto de la cocina.') });
    else lines.push({ ok: false, text: t('Caminos por carretera: {why}', { why: why(result.roads) }) });
    return h('div.dv-key__try', lines.map((line) => h(`div.dv-key__line${line.ok ? '.is-ok' : '.is-bad'}`,
      icon(line.ok ? 'check' : 'alert'), h('span', line.text))));
  }

  /**
   * Whether a try says the key is worth saving: something of it works, or what
   * does not work is a box left unticked — not a key they do not know, and not
   * a moment with no connection, when nothing can be told.
   */
  const usable = (result) => [result.satellite, result.roads].some((one) => one === 'ok')
    || ![result.satellite, result.roads].some((one) => one?.kind === 'key' || one?.kind === 'offline');

  /** Where the key is typed. A sheet: the screen under it redraws with every change in the database. */
  function keySheet() {
    const hint = referrerHint();
    const keyBox = input({ id: 'dv-mapkey', type: 'password', autocomplete: 'off', placeholder: t('Pega aquí la clave (API key)') });
    keyBox.setAttribute('autocapitalize', 'off');
    keyBox.setAttribute('spellcheck', 'false');
    const dateBox = input({ id: 'dv-mapkey-date', type: 'date', value: live.maps.expires || '' });
    const said = h('div');

    return sheet({
      title: t('Clave del mapa (Esri)'),
      build: (close) => h('div.stack.stack-4',
        h('details.dv-key__how', { open: !live.maps.key },
          h('summary', t('Cómo sacar la clave (unos 5 minutos)')),
          h('ol.dv-steps',
            h('li', t('Entra a location.arcgis.com y crea la cuenta gratis («Create a free account»). No agregues tarjeta ni actives «pay-as-you-go»: así la cuenta no puede cobrar nada.')),
            h('li', t('En el tablero toca «My portal». Luego: Content → My content → New item → Developer credentials → API key credentials → Next.')),
            h('li', t('«Where will you use these credentials?»: elige «Public application» → Next. Después «No item access» → Next.')),
            h('li', t('«Privileges»: marca sólo tres casillas. En Basemaps: «Basemap styles service» y «Static basemap tiles». En Routing: «Routing». Ninguna otra → Next.')),
            h('li', t('«Expiration date»: la fecha más lejana que deje (un año). «Referrers»: escribe la dirección de abajo → Next.')),
            h('li', t('Ponle un título (El Águila) → Next → Next. Elige «Generate the API key and go to item details page» → Next y copia la clave: sólo se muestra esa vez. Pégala aquí.'))),
          h('div.dv-key__ref',
            h('span.t-xs.c-soft', t('Para «Referrers»:')),
            h('code.dv-url', hint),
            copyButton(t('Copiar'), hint, { variant: 'ghost' }))),
        field({ label: t('Clave de Esri'), control: keyBox, id: 'dv-mapkey' }),
        field({
          label: t('Vence el'), control: dateBox, id: 'dv-mapkey-date',
          hint: t('La fecha que pusiste en «Expiration date». Sirve para avisarte aquí tres semanas antes.'),
        }),
        said,
        asyncButton(t('Probar y guardar'), {
          variant: 'primary', size: 'lg', block: true, icon: 'check', busyLabel: t('Probando…'),
          onClick: async () => {
            const typed = tidyKey(keyBox.value);
            if (!looksLikeKey(typed)) {
              toastBad(t('Eso no parece una clave de Esri: es un texto largo, sin espacios. Cópiala completa.'));
              return;
            }
            const result = await checkMapKey(typed, { near: live.base?.kitchen });
            if (!usable(result)) { said.replaceChildren(tryWords(result)); return; }
            try {
              await written(saveMapKey({ key: typed, expires: dateBox.value, credit: result.credit }, author()));
            } catch (error) { toastBad(errorText(error)); return; }
            keyTried = { key: typed, result };
            close(true);
            toastOk(result.satellite === 'ok' && result.roads === 'ok'
              ? t('Clave guardada: los teléfonos ya pueden ver el satélite y los caminos.')
              : t('Clave guardada. Mira en la tarjeta qué quedó listo y qué no.'));
            paint();
          },
        })),
    });
  }

  function mapCard() {
    const { key, expires } = live.maps;
    if (!key) {
      return card(h('div.stack.stack-3',
        h('div.row', { style: { gap: 'var(--s3)', alignItems: 'flex-start' } },
          h('span.dv-ico', icon('layers')),
          h('div',
            h('div.w-700', t('Vista de satélite y caminos desde el primer día')),
            h('p.t-sm.c-soft', { style: { lineHeight: '1.5', marginTop: '2px' } },
              t('Opcional. Con una cuenta gratis de Esri (un proveedor de mapas) el mapa de Entregar puede mostrar la vista de satélite, dibujar el camino por carretera desde el primer día y medir «Buscar el mejor orden» por carretera. Sin ella todo sigue como hasta ahora.')))),
        h('div.btn-group',
          button(t('Poner la clave de Esri'), { variant: 'soft', icon: 'plus', onClick: keySheet }))));
    }

    const left = daysLeft(expires, store.day || today());
    return card(h('div.stack.stack-3',
      h('div.row', { style: { gap: 'var(--s3)', alignItems: 'flex-start' } },
        h(`span.dv-ico${left !== null && left < 0 ? '.dv-ico--warn' : ''}`, icon('layers')),
        h('div',
          h('div.w-700', t('Clave de Esri guardada')),
          h('p.t-sm.c-soft', { style: { lineHeight: '1.5', marginTop: '2px' } },
            [t('Termina en …{tail}.', { tail: key.slice(-4) }), expiryWords(expires)
              || t('No se anotó cuándo vence: las claves de Esri duran un año como mucho.')].join(' ')))),
      triedNow() ? tryWords(triedNow()) : null,
      h('p.t-xs.c-faint', { style: { lineHeight: '1.5' } },
        t('A Esri se le piden cuadros de mapa y el camino entre las coordenadas de la cocina y de las paradas; no se le envían nombres, clientes ni pedidos. Mientras no actives «pay-as-you-go» en esa cuenta no puede cobrar: si un mes se acaba lo gratis, el satélite y los caminos se detienen hasta el mes siguiente y la app sigue como antes.')),
      h('div.btn-group',
        asyncButton(t('Probar la clave'), {
          variant: 'soft', icon: 'refresh', busyLabel: t('Probando…'),
          onClick: async () => {
            keyTried = { key, result: await checkMapKey(key, { near: live.base?.kitchen }) };
            paint();
          },
        }),
        button(t('Cambiar la clave'), { variant: 'ghost', onClick: keySheet }),
        button(t('Quitar la clave'), {
          variant: 'ghost',
          onClick: async () => {
            const sure = await confirm({
              title: t('Quitar la clave del mapa'),
              message: t('El mapa de Entregar vuelve a las calles de siempre y a los caminos que las camionetas ya aprendieron. Se puede volver a poner cuando quieras.'),
              confirmLabel: t('Sí, quitarla'), cancelLabel: t('Dejarla'),
            });
            if (!sure) return;
            try {
              await written(removeMapKey(author()));
              forgetRoads();
              keyTried = null;
              toastOk(t('Clave quitada.'));
            } catch (error) { toastBad(errorText(error)); }
          },
        }))));
  }

  /* --- Which map the phones use ------------------------------------------------------- */

  /**
   * The office's switch for the map of «Entregar»: the one that turns with
   * the van, on every phone that can draw it, or the one with north up on
   * all of them. On unless somebody turned it off; a phone hears of a change
   * within seconds and changes map where it stands.
   */
  function turnCard() {
    const turning = !live.maps.classic;
    return card(h('div.stack.stack-3',
      switchRow(t('Mapa que gira con la camioneta'), {
        checked: turning,
        hint: t('En Entregar, el mapa mira hacia donde va la camioneta, como el de un coche, con los nombres de las calles siempre derechos. Lo usan los teléfonos que pueden con él; los demás siguen con el mapa de siempre.'),
        onChange: async (on) => {
          try {
            await written(saveMapTurning(on, author()));
            toastOk(on
              ? t('Listo: los teléfonos vuelven a usar el mapa que gira.')
              : t('Listo: todos los teléfonos usan el mapa de siempre, con el norte arriba.'));
          } catch (error) { toastBad(errorText(error)); }
          paint();
        },
      }),
      turning ? null : alert(t('Apagado: todos los teléfonos usan el mapa de siempre, con el norte arriba. Los que tengan Entregar abierto cambian en ese momento.'), 'warn'),
      h('p.t-xs.c-faint', { style: { lineHeight: '1.5' } },
        t('Las calles de ese mapa vienen de OpenFreeMap: gratis, sin cuenta y sin clave. Sólo se le piden los cuadros de mapa que se ven en la pantalla; no se le envían nombres, clientes ni pedidos. Si un día no responde, o un teléfono no puede con ese mapa, el teléfono usa solo el de siempre. Si da problemas en varios, apágalo aquí.'))));
  }

  /* --- Today ---------------------------------------------------------------------- */

  function todayOf(line) {
    return dayView({
      stops: stopsFor(live, line.id), day: live.days[line.id] || null, farms: store.farms, order: live.routes[line.id]?.order,
    });
  }

  function todayCard(line) {
    const view = todayOf(line);
    const mine = carrying(view.stops);
    const delivered = mine.filter((stop) => stop.done).length;
    const load = sumLoad(mine);
    const { day } = view;
    const who = day?.courier?.name || '';
    // A day nothing goes out — a Sunday, in a kitchen that serves Monday to
    // Saturday: said in words, with what goes out next. "0 paradas · 0 bolsas"
    // reads as a count that went wrong.
    const off = view.counted && !mine.length;
    const next = off ? aheadView(live.ahead[line.id] || null, live.day).next : null;

    const state = day?.finishedAt
      ? badge(t('Entregada'), 'ok', 'check')
      : (day?.startedAt ? badge(t('En camino'), 'brand', 'truck')
        : badge(off ? t('Sin entregas hoy') : t('Sin salir'), 'muted'));
    const when = day?.finishedAt
      ? t('{from} – {to}', { from: formatTime(day.startedAt || day.finishedAt), to: formatTime(day.finishedAt) })
      : (day?.startedAt ? t('Salió a las {time}', { time: formatTime(day.startedAt) }) : '');

    return card(h('div.stack.stack-3',
      h('div.row.row--between',
        h('div.rmenu__t', line.name),
        state),
      view.counted
        ? (off
          ? h('div.stack.stack-1',
              h('div.t-sm.c-soft', t('Hoy no hay entregas en esta libreta.')),
              next
                ? h('div.t-sm', h('strong', nextDeliveryWords(next.day, live.day)), h('span.c-soft', ` · ${[
                    next.stops === 1 ? t('1 parada') : t('{n} paradas', { n: next.stops }),
                    loadWords(next),
                  ].join(' · ')}`))
                : null)
          : h('div.t-sm.c-soft', [
              mine.length === 1 ? t('1 parada') : t('{n} paradas', { n: mine.length }),
              loadWords(load),
            ].join(' · ')))
        // This panel is open, so the count is seconds away (js/data/delivery-load.js).
        : h('div.t-sm.c-soft', t('Contando lo que lleva hoy…')),
      day?.startedAt && mine.length
        ? h('div.stack.stack-2',
            h('div.dv-bar', h('span', { style: { width: `${Math.round((delivered / mine.length) * 100)}%` } })),
            h('div.t-sm', h('strong', t('{done} de {total} entregadas', { done: delivered, total: mine.length })),
              [who, when].filter(Boolean).length ? h('span.c-soft', ` · ${[who, when].filter(Boolean).join(' · ')}`) : null))
        : null,
      button(t('Ver las paradas de hoy'), {
        variant: 'soft', block: true, icon: 'route', disabled: !view.stops.length,
        onClick: () => todaySheet(line),
      })));
  }

  function todaySheet(line) {
    const body = h('div.stack.stack-3');
    const draw = () => {
      const view = todayOf(line);
      const mine = carrying(view.stops);
      const off = view.counted ? view.stops.filter((stop) => stop.load === null) : [];
      body.replaceChildren(
        view.counted ? '' : alert(t('La cocina todavía no publica lo que lleva hoy cada parada.'), 'info'),
        mine.length
          ? h('div.dv-stops', mine.map((stop, at) => {
              const far = stop.done && isPoint(stop.done) && stop.point ? Math.round(straight(stop.point, stop.done)) : null;
              return h(`div.dv-stop${stop.done ? '.is-done' : ''}`,
                h('span.dv-stop__n', stop.done ? icon('check') : String(at + 1)),
                h('div.dv-stop__what',
                  h('div.dv-stop__farm', stop.farm.name),
                  h('div.dv-stop__place', stop.place.name || t('Sin ubicación')),
                  h('div.dv-stop__meta',
                    stop.load ? h('span', loadWords(stop.load)) : null,
                    stop.point ? null : badge(t('Sin punto'), 'warn'),
                    stop.done && isPoint(stop.done)
                      ? h('a', { href: pinUrl(stop.done), target: '_blank', rel: 'noopener noreferrer' },
                          far !== null ? t('Se marcó a {n} m del punto', { n: far }) : t('Ver dónde se marcó'))
                      : null)),
                h('div.dv-stop__end', stop.done
                  ? [h('strong', formatTime(stop.done.at)), stop.done.by ? h('span', stop.done.by) : null]
                  : h('span.c-faint', t('Pendiente'))));
            }))
          : alert(view.counted ? t('Hoy esta libreta no lleva pedidos.') : t('Esta libreta todavía no tiene paradas.'), 'info'),
        off.length
          ? h('p.t-sm.c-soft', t('Sin pedido hoy: {list}.', {
              list: off.map((stop) => `${stop.farm.name} · ${stop.place.name || t('Sin ubicación')}`).join(', '),
            }))
          : '');
    };
    draw();
    const stop = subscribeSheet(draw);
    return sheet({ title: t('{line}: hoy', { line: line.name }), build: () => body }).finally(stop);
  }

  /* --- Routes --------------------------------------------------------------------- */

  function kitchenRow() {
    const kitchen = live.base?.kitchen;
    return card(h('div.dv-kitchen',
      h('div.dv-kitchen__what',
        h(`span.dv-ico${isPoint(kitchen) ? '' : '.dv-ico--warn'}`, icon('home')),
        h('div',
          h('div.w-650', t('La cocina: de donde salen las camionetas')),
          h('div.t-sm.c-soft', isPoint(kitchen)
            ? t('Punto guardado (±{n} m){by}', { n: kitchen.acc || 0, by: kitchen.by ? ` · ${kitchen.by}` : '' })
            : t('Falta guardarlo. Se guarda desde la app, en «Armar la ruta», parado en la cocina.')))),
      isPoint(kitchen)
        ? h('a.btn.btn--ghost.btn--sm', { href: pinUrl(kitchen), target: '_blank', rel: 'noopener noreferrer' },
            icon('globe'), t('Ver en el mapa'))
        : null));
  }

  function routeCard(line) {
    const routeStopsNow = stopsFor(live, line.id);
    const points = pointCount(routeStopsNow);
    const route = live.routes[line.id];
    const facts = [];
    if (route?.recorded?.at) {
      facts.push(t('Recorrida el {day}{by}', {
        day: formatDayShort(dayOf(route.recorded.at)), by: route.recorded.by ? ` · ${route.recorded.by}` : '',
      }));
    }
    if (route?.optimized?.m) {
      facts.push(t('Mejor orden aplicado: {km} · {time}', {
        km: kmWords(route.optimized.m), time: driveWords(route.optimized.s),
      }));
    }
    return card(h('div.stack.stack-3',
      h('div.row.row--between',
        h('div.rmenu__t', line.name),
        points.total
          ? (points.missing
            ? badge(points.missing === 1 ? t('Falta 1 punto') : t('Faltan {n} puntos', { n: points.missing }), 'warn')
            : badge(t('Completa'), 'ok', 'check'))
          : null),
      h('div.t-sm.c-soft', points.total
        ? (points.total === 1
          ? (points.withPoint ? t('1 parada, con ubicación guardada') : t('1 parada, todavía sin ubicación guardada'))
          : t('{with} de {total} paradas con ubicación guardada', { with: points.withPoint, total: points.total }))
        : t('Esta libreta todavía no tiene ubicaciones.')),
      facts.length ? h('div.t-sm.c-soft', facts.join(' · ')) : null,
      button(t('Ver y ordenar la ruta'), {
        variant: 'soft', block: true, icon: 'route', disabled: !points.total,
        onClick: () => go(`/entregas/ruta/${line.id}`),
      })));
  }

  /* --- Who delivers ------------------------------------------------------------------ */

  const couriers = () => (packers || []).filter((one) => one.delivery?.enabled);

  function courierList() {
    const lines = live.setup.lines || [];
    const clashes = new Set(duplicatePins(packers));
    const delivering = couriers();
    const rest = packers.filter((one) => !one.delivery?.enabled && one.active !== false);

    const row = (packer) => {
      const on = !!packer.delivery?.enabled;
      const line = lineOf(lines, packer.delivery?.lineId);
      const published = !!courierOf(packer) && packer.delivery?.code === courierOf(packer).code;
      const meta = on
        ? [
            line ? t('Entrega {line}', { line: line.name }) : t('Sin libreta: escógele una'),
            packer.delivery.canRoute ? t('puede armar la ruta') : '',
          ].filter(Boolean).join(' · ')
        : t('No entrega');
      return itemRow({
        lead: avatar(packer.name),
        title: packer.name,
        meta,
        end: packer.active === false ? badge(t('Desactivado'), 'muted')
          : (clashes.has(String(packer.pin || '').trim()) ? badge(t('PIN repetido'), 'bad')
            : (on && !published ? badge(t('Sin publicar'), 'warn') : null)),
        onClick: () => courierSheet(packer),
      });
    };

    if (!packers.length) {
      return emptyState({
        icon: 'users',
        title: t('Todavía no hay nadie'),
        text: t('Crea a cada persona que entrega: su nombre, un PIN y la libreta que le toca.'),
        action: button(t('Nuevo repartidor'), { variant: 'primary', icon: 'userPlus', onClick: () => courierSheet(null) }),
      });
    }
    return h('div.stack.stack-3',
      delivering.length
        ? list(delivering.map(row), { card: true })
        : alert(t('Nadie entrega todavía. Toca a una persona de la lista para darle su libreta, o crea una nueva.'), 'info'),
      rest.length
        ? h('details.dv-more',
            h('summary', t('Usuarios de la cocina que no entregan · {n}', { n: rest.length })),
            list(rest.map(row), { card: true }))
        : null);
  }

  /**
   * One person: whether they deliver, which libreta, and whether the route is
   * theirs to change. A new one is created as a kitchen user with no kitchen
   * permissions — their PIN opens Entregas and nothing on the kitchen's menu.
   */
  async function courierSheet(packer) {
    const lines = live.setup.lines || [];
    const others = packers.filter((one) => one.id !== packer?.id);
    let enabled = packer ? !!packer.delivery?.enabled : true;
    let lineId = lineOf(lines, packer?.delivery?.lineId) ? packer.delivery.lineId
      : (lineOf(lines, packer?.lineId) ? packer.lineId : (lines[0]?.id || ''));
    let canRoute = !!packer?.delivery?.canRoute;

    const name = input({ value: packer?.name || '', placeholder: t('Nombre y apellido'), autocomplete: 'off' });
    const pin = input({
      value: packer?.pin || '', inputmode: 'numeric', maxlength: 8, autocomplete: 'off',
      placeholder: t('4 dígitos'), pattern: '[0-9]*',
      oninput: (event) => { event.target.value = event.target.value.replace(/\D/g, ''); },
    });
    const lineBox = select({
      value: lineId,
      options: lines.map((line) => ({ value: line.id, label: line.name })),
      onchange: (event) => { lineId = event.target.value; },
    });
    const details = h('div.stack.stack-4');
    const paintDetails = () => details.replaceChildren(...(enabled ? [
      h('label.field',
        h('span.field__label', t('Libreta que entrega')),
        lineBox,
        h('span.field__hint', t('En la app ve sólo esta libreta: no puede escoger otra.'))),
      card(switchRow(t('Puede armar y cambiar la ruta'), {
        checked: canRoute,
        onChange: (value) => { canRoute = value; },
        hint: t('Recorrer la ruta para armarla, corregir puntos ya guardados y cambiar el orden. Sin esto sólo entrega; guardar la ubicación de una parada que no la tiene lo puede hacer cualquiera.'),
      })),
    ] : []));
    paintDetails();

    const done = await sheet({
      title: packer ? packer.name : t('Nuevo repartidor'),
      build: (close) => h('div.stack.stack-5',
        packer
          ? h('div.stack.stack-3',
              packer.active === false
                ? alert(t('Está desactivado en Empaque → Configurar: su PIN no abre nada hasta que lo actives ahí.'), 'warn')
                : null,
              defList([defRow(t('PIN'), packer.pin || '—')]),
              h('p.t-sm.c-soft', t('Es el mismo PIN de la cocina. El nombre y el PIN se cambian en Empaque → Configurar.')))
          : h('div.stack.stack-4',
              field({ label: t('Nombre'), control: name }),
              field({
                label: t('PIN'),
                hint: t('Con esto entra a la app de Entregas. De 4 a 8 números, y cada persona tiene el suyo.'),
                control: pin,
              }),
              alert(t('Se crea como usuario de la cocina sin permisos: su PIN sólo abre Entregas. Si también va a empacar o cobrar, dale permisos en Empaque → Configurar.'), 'info')),

        packer
          ? card(switchRow(t('Entrega comida'), {
              checked: enabled,
              onChange: (value) => { enabled = value; paintDetails(); },
              hint: t('Apagado, su PIN no abre la app de Entregas.'),
            }))
          : null,
        details,

        asyncButton(packer ? t('Guardar') : t('Crear repartidor'), {
          variant: 'primary', size: 'lg', block: true,
          onClick: async () => {
            try {
              let who = packer;
              if (!who) {
                if (!lineId) throw new Error(t('Escoge la libreta que va a entregar.'));
                const can = Object.fromEntries(ABILITIES.map(({ key }) => [key, false]));
                who = await savePacker({
                  name: name.value, pin: pin.value, active: true, can, lineId: '',
                }, author(), others);
              }
              await setPackerDelivery(who, { enabled, lineId, canRoute }, author());
              close(true);
            } catch (error) { toastBad(errorText(error)); }
          },
        })),
    });
    if (done) toastOk(packer ? t('Guardado') : t('Repartidor creado'));
  }

  /* --- Phones ------------------------------------------------------------------------ */

  function phoneList() {
    if (!phones.length) {
      return emptyState({
        icon: 'phone',
        title: t('Todavía no hay teléfonos activados'),
        text: t('Activa uno por cada teléfono que salga a entregar. Te da un código para escribir en ese teléfono, una sola vez.'),
        action: button(t('Activar un teléfono'), { variant: 'primary', icon: 'plus', onClick: newPhone }),
      });
    }
    return list(phones.map((phone) => itemRow({
      lead: h('span.dv-ico', icon('phone')),
      title: phone.label || t('Teléfono sin nombre'),
      meta: [
        t('Código {code}', { code: showPhoneCode(phone.code) }),
        phone.addedAt ? t('activado el {day}', { day: formatDayShort(dayOf(phone.addedAt)) }) : '',
      ].filter(Boolean).join(' · '),
      end: phone.account === 'missing' ? badge(t('Falta la cuenta'), 'bad') : null,
      onClick: () => phoneSheet(phone),
    })), { card: true });
  }

  async function newPhone() {
    const label = input({ placeholder: t('Camioneta 1, teléfono de Juan…'), maxlength: 40, autocomplete: 'off' });
    const made = await sheet({
      title: t('Activar un teléfono'),
      build: (close) => h('div.stack.stack-4',
        h('p.t-sm.c-soft', { style: { lineHeight: '1.5' } },
          t('Se crea un código para un teléfono. Con él, ese teléfono queda como teléfono de entregas: abre la ruta y nada más.')),
        field({ label: t('Cómo se llama este teléfono'), hint: t('Para reconocerlo en la lista. Puede quedar vacío.'), control: label }),
        asyncButton(t('Crear el código'), {
          variant: 'primary', size: 'lg', block: true, busyLabel: t('Creando…'),
          onClick: async () => {
            try {
              close(await activatePhone(label.value, author()));
            } catch (error) { toastBad(errorText(error)); }
          },
        })),
    });
    if (!made) return;
    phoneSheet({
      id: made.email, email: made.email, code: made.code, label: label.value.trim(), account: made.account,
    }, { fresh: true, problem: made.error });
  }

  /** What to create by hand in Firebase when the phone's account could not be made from here. */
  function accountByHand(phone, problem, onDone) {
    const login = phoneLogin(phone.code);
    return alert(h('div.stack.stack-3',
      h('div',
        h('strong', t('Falta crear la cuenta de este teléfono.')),
        ' ',
        t('No se pudo crear sola{why}. Puedes reintentar, o crearla a mano: en Firebase → Authentication → Agregar usuario, con estos datos exactos.', {
          why: problem?.code ? ` (${problem.code})` : '',
        })),
      defList([
        defRow(t('Correo'), h('span.dv-mono', login.email)),
        defRow(t('Contraseña'), h('span.dv-mono', login.password)),
      ]),
      h('div.btn-group',
        asyncButton(t('Reintentar'), {
          variant: 'soft', size: 'sm', icon: 'refresh', busyLabel: t('Creando…'),
          onClick: async () => {
            const result = await ensurePhoneAccount(phone.code).catch((error) => ({ account: 'missing', error }));
            if (result.account === 'ready') { toastOk(t('Cuenta creada: el código ya sirve.')); onDone?.(); }
            else toastBad(t('Todavía no se pudo{why}.', { why: result.error?.code ? ` (${result.error.code})` : '' }));
          },
        }),
        copyButton(t('Copiar el correo'), login.email, { variant: 'ghost' }),
        copyButton(t('Copiar la contraseña'), login.password, { variant: 'ghost' }),
        asyncButton(t('Ya la creé a mano'), {
          variant: 'ghost', size: 'sm', icon: 'check',
          onClick: async () => {
            const result = await ensurePhoneAccount(phone.code).catch((error) => ({ account: 'missing', error }));
            if (result.account === 'ready') { toastOk(t('Listo: el código ya sirve.')); onDone?.(); }
            else toastBad(t('Todavía no existe esa cuenta. Revisa el correo y la contraseña.'));
          },
        }))), 'warn');
  }

  function phoneSheet(phone, { fresh = false, problem = null } = {}) {
    const link = activationUrl(phone.code);
    const code = qrNode(link, 184);
    const body = h('div.stack.stack-4');

    const draw = (close) => {
      // The list underneath is live: the account may have been made meanwhile.
      const now = (phones || []).find((one) => one.id === phone.id) || phone;
      body.replaceChildren(
        fresh ? alert(t('Código creado. Escríbelo en el teléfono, o ábrele el enlace.'), 'ok') : '',
        now.account === 'missing' ? accountByHand(now, problem, () => draw(close)) : '',

        h('div.dv-codebox',
          h('div.dv-codebox__l', t('Código de activación')),
          h('div.dv-code', showPhoneCode(now.code))),

        // Installed first, then the code: on an iPhone the installed app does
        // not share what was typed in the browser, so a code entered before
        // installing would have to be entered again.
        h('ol.dv-steps',
          h('li', t('En el teléfono abre {url}', { url: appUrl().replace(/^https?:\/\//, '') })),
          h('li', t('Instálala: en el menú del navegador, «Agregar a pantalla de inicio».')),
          h('li', t('Abre la app desde su icono, escribe el código y toca «Activar este teléfono».')),
          h('li', t('Desde entonces cada quien entra con su PIN.'))),

        code
          ? h('div.dv-scan',
              h('div.dv-scan__qr', code),
              h('div.stack.stack-2',
                h('div.w-650', t('O escanea este código con la cámara del teléfono')),
                h('p.t-sm.c-soft', t('Abre la app ya con el código puesto. En iPhone, instala primero la app y escribe el código dentro de ella.')),
                copyButton(t('Copiar el enlace de activación'), link, { said: t('Enlace copiado: mándaselo a ese teléfono.') })))
          : copyButton(t('Copiar el enlace de activación'), link, { block: true }),

        alert(t('Quien tenga este código puede activar un teléfono de entregas. No abre el panel ni nada de la oficina, pero trátalo como una llave: si un teléfono se pierde, quítalo de la lista.'), 'info'),

        h('div.btn-group',
          button(t('Cambiar el nombre'), {
            variant: 'ghost', icon: 'edit',
            onClick: async () => {
              const box = input({ value: now.label || '', maxlength: 40 });
              const next = await sheet({
                title: t('Nombre del teléfono'),
                build: (shut) => h('div.stack.stack-4',
                  field({ label: t('Cómo se llama'), control: box }),
                  button(t('Guardar'), { variant: 'primary', size: 'lg', block: true, onClick: () => shut(box.value) })),
              });
              if (next == null) return;
              try { await renamePhone(now.id, next); toastOk(t('Listo')); } catch (error) { toastBad(errorText(error)); }
            },
          }),
          button(t('Quitar este teléfono'), {
            variant: 'danger-soft', icon: 'ban',
            onClick: async () => {
              const sure = await confirm({
                title: t('¿Quitar {name}?', { name: now.label || t('este teléfono') }),
                message: t('Ese teléfono deja de servir para Entregas en cuanto tenga señal, y su código ya no activa nada. Lo que guardó no se pierde.'),
                confirmLabel: t('Quitar'), tone: 'danger', icon: 'alert',
              });
              if (!sure) return;
              try { await removePhone(now.id); close(true); toastOk(t('Teléfono quitado')); }
              catch (error) { toastBad(errorText(error)); }
            },
          })));
    };

    let stop = () => {};
    return sheet({
      title: phone.label || t('Teléfono'),
      build: (close) => {
        draw(close);
        stop = subscribeSheet(() => draw(close));
        return body;
      },
    }).finally(() => stop());
  }

  /* --- What came in from the road ------------------------------------------------------ */

  /** Farms a driver wrote down standing there: a name and a point, the rest still to fill in. */
  function roadFarms() {
    const found = store.farms.filter((farm) => farm.fromDelivery === true && !farm.phone && !farm.contactName);
    if (!found.length) return null;
    return h('div.stack.stack-3',
      sectionLabel(t('Farmas nuevas desde el camino · {n}', { n: found.length })),
      h('p.rnote', t('Las anotó un repartidor al llegar. Tienen nombre y ubicación; falta completar sus datos y ponerlas en una libreta.')),
      list(found.map((farm) => itemRow({
        lead: h('span.dv-ico', icon('farm')),
        title: farm.name,
        meta: [
          (farm.locations || []).map((one) => one.name).join(', '),
          farm.createdByName ? t('la anotó {name}', { name: farm.createdByName }) : '',
        ].filter(Boolean).join(' · '),
        onClick: () => go(`/farms/${farm.id}`),
      })), { card: true }));
  }

  const stopStore = subscribe(paint);
  return life.ending(...stops, stopStore, () => delivery.stop());
}

/* ==================================================================================== */
/* One libreta's route                                                                  */
/* ==================================================================================== */

export function renderDeliveryRoute(context) {
  const life = lifetime();
  const lineId = context.params.id;
  let drawn = false;
  let plan = null;
  const intro = h('div.stack.stack-3');

  const delivery = liveDelivery(() => paint());
  const live = delivery.state;

  const line = () => lineOf(live.setup?.lines, lineId);
  const route = () => live.routes[lineId] || null;

  const props = () => ({
    stops: stopsFor(live, lineId).map((stop) => ({ ...stop, hasNote: !!live.notes[stop.key] })),
    kitchen: live.base?.kitchen || null,
    roundTrip: route()?.roundTrip !== false,
    canEdit: true,
  });

  async function save(patch) {
    try {
      await saved(saveRoute(lineId, patch, author()));
      if (patch.order && patch.optimized) toastOk(t('Listo: la ruta quedó en el mejor orden.'));
      else if (patch.order) toastOk(t('Orden guardado.'));
    } catch (error) { toastBad(errorText(error)); }
  }

  /** One stop: where its point came from, and the two things the office may do to it. */
  /** The drivers' note about a stop, written from the office: the same note the phones show. */
  async function noteSheet(stop) {
    const had = live.notes[stop.key] || null;
    const box = textarea({
      value: had?.text || '', rows: 4, maxlength: NOTE_MAX,
      placeholder: t('Portón azul, tocar el claxon, dejar con el encargado…'),
    });
    const write = async (text, close) => {
      try {
        await saved(savePlaceNote(stop, text, author()));
        close(true);
        toastOk(text.trim() ? t('Nota guardada') : t('Nota borrada'));
      } catch (error) { toastBad(errorText(error)); }
    };
    return sheet({
      title: t('Nota rápida'),
      build: (close) => h('div.stack.stack-4',
        h('p.t-sm.c-soft', { style: { lineHeight: '1.5' } },
          t('Para {name}. La ven todos los que entregan, en cualquier teléfono.', {
            name: `${stop.farm.name} · ${stop.place.name || t('Sin ubicación')}`,
          })),
        box,
        had?.at
          ? h('p.t-xs.c-faint', t('La escribió {by} el {day}.', { by: had.by || t('alguien'), day: formatDayShort(dayOf(had.at)) }))
          : null,
        asyncButton(t('Guardar la nota'), {
          variant: 'primary', size: 'lg', block: true, icon: 'check', onClick: () => write(box.value, close),
        }),
        had ? asyncButton(t('Borrar la nota'), { variant: 'ghost', block: true, onClick: () => write('', close) }) : null),
    });
  }

  function stopSheet(stop) {
    const { point } = stop;
    const note = live.notes[stop.key] || null;
    return sheet({
      title: `${stop.farm.name} · ${stop.place.name || t('Sin ubicación')}`,
      build: (close) => h('div.stack.stack-4',
        // What the drivers wrote about this door — and the office may write it too.
        live.notesRefused ? null : h('div.stack.stack-2',
          note
            ? h('div.dv-note',
                h('div.dv-note__head', icon('note'), t('Nota rápida de los repartidores')),
                h('div.dv-note__text', note.text),
                h('div.dv-note__by', [note.by, note.at ? formatDayShort(dayOf(note.at)) : ''].filter(Boolean).join(' · ')))
            : null,
          button(note ? t('Cambiar la nota') : t('Escribir una nota para los repartidores'), {
            variant: 'ghost', block: true, icon: 'note', onClick: () => { close(); noteSheet(stop); },
          })),

        point
          ? h('div.stack.stack-3',
              defList([
                defRow(t('Precisión'), `±${point.acc || 0} m`),
                defRow(t('Guardado por'), point.by || '—'),
                defRow(t('Cuándo'), point.at ? `${formatDayShort(dayOf(point.at))} · ${formatTime(point.at)}` : '—'),
              ]),
              h('a.btn.btn--soft.btn--block', { href: pinUrl(point), target: '_blank', rel: 'noopener noreferrer' },
                icon('globe'), t('Ver el punto en el mapa')))
          : alert(t('Todavía no tiene ubicación guardada. Se guarda desde la app de Entregas, parado en el lugar.'), 'warn'),

        stop.extra
          ? alert(t('Se agregó en el camino: va en esta ruta aunque la libreta todavía no la empaca.'), 'info')
          : null,

        point
          ? button(t('Borrar este punto'), {
              variant: 'danger-soft', block: true, icon: 'ban',
              onClick: async () => {
                const sure = await confirm({
                  title: t('¿Borrar el punto?'),
                  message: t('La parada se queda sin ubicación hasta que alguien la guarde otra vez desde la app, parado ahí.'),
                  confirmLabel: t('Borrar'), tone: 'danger', icon: 'alert',
                });
                if (!sure) return;
                try {
                  await saved(clearPoint(stop.farm, stop.place, author()));
                  close(true);
                  toastOk(t('Punto borrado'));
                } catch (error) { toastBad(errorText(error)); }
              },
            })
          : null,

        stop.extra
          ? button(t('Quitar de esta ruta'), {
              variant: 'ghost', block: true,
              onClick: async () => {
                const now = route() || {};
                await save({
                  extra: (now.extra || []).filter((key) => key !== stop.key),
                  ...(Array.isArray(now.order) ? { order: now.order.filter((key) => key !== stop.key) } : {}),
                });
                close(true);
              },
            })
          : null),
    });
  }

  function paintIntro() {
    const recorded = route()?.recorded;
    intro.replaceChildren(
      live.refused ? rulesCard() : (live.notesRefused ? rulesCard({ notesOnly: true }) : ''),
      recorded?.order?.length
        ? h('div.row.row--between.dv-recorded',
            h('span.t-sm.c-soft', t('Recorrida el {day}{by}.', {
              day: formatDayShort(dayOf(recorded.at)), by: recorded.by ? ` · ${recorded.by}` : '',
            })),
            button(t('Volver al orden del recorrido'), {
              variant: 'ghost', size: 'sm', icon: 'refresh',
              onClick: async () => {
                const sure = await confirm({
                  title: t('¿Volver al orden del recorrido?'),
                  message: t('La ruta queda en el orden en que se recorrió ese día. El orden actual se pierde.'),
                  confirmLabel: t('Sí, volver'),
                });
                if (sure) save({ order: recorded.order, optimized: null });
              },
            }))
        : '');
  }

  function paint() {
    if (!life.alive()) return;
    const ready = !!live.setup && isReady();
    const problem = live.failure;

    if (!ready || problem || !line()) {
      drawn = false;
      screen({
        title: t('Ruta'),
        backTo: '/entregas',
        tab: 'delivery',
        sunken: true,
        body: h('div.page__inner.rbig.stack.stack-5',
          problem ? dataErrorCard(problem, { onRetry: () => go(`/entregas/ruta/${lineId}`) })
            : (!ready ? skeletonRows(5)
              : emptyState({
                  icon: 'search', title: t('Esa libreta no existe'),
                  action: button(t('Volver a Entregas'), { onClick: () => go('/entregas') }),
                }))),
      });
      return;
    }

    if (!plan) plan = routePlan({ ...props(), onSave: save, onStop: stopSheet });
    else plan.update(props());
    paintIntro();

    // Drawn once: redrawing the frame under somebody who is dragging a stop
    // would drop it. After that only the plan and the lines above it change.
    if (drawn) return;
    drawn = true;
    screen({
      title: t('Ruta de {line}', { line: line().name }),
      subtitle: t('El orden en que se recorren las paradas'),
      backTo: '/entregas',
      tab: 'delivery',
      sunken: true,
      body: h('div.page__inner.rbig.stack.stack-4', intro, plan.node),
    });
  }

  const stopStore = subscribe(() => paint());
  return life.ending(stopStore, () => delivery.stop());
}
