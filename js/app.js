/**
 * El Águila Cocina — administration app.
 *
 * Boot order: start the auth listener, then react to it. A signed-out visitor
 * gets the login screen; an address on the `staff` list gets the shell, the
 * shared data listeners and the router. Nothing queries Firestore before that
 * is known, so the security rules are never the first line of defence against
 * a screen that should not have rendered.
 */

import { $ } from './lib/dom.js';
import { configureShell, clearShell, setTabBadge, splash, notePath, screen } from './ui/shell.js';
import { register, setNotFound, start, stop as stopRouter, go, onNavigate } from './lib/router.js';
import { startSession, watchSession, session, signOutNow } from './data/session.js';
import { startStore, stopStore, subscribe, unreadCount } from './data/store.js';
import { startLoadPublisher } from './data/delivery-load.js';
import { closeSheets } from './ui/overlay.js';
import { renderAuth, renderNoAccess } from './screens/login.js';
import { renderDashboard } from './screens/dashboard.js';
import { renderNotebook } from './screens/notebook.js';
import { renderFarms } from './screens/farms.js';
import { renderFarmDetail } from './screens/farm-detail.js';
import { renderFarmForm } from './screens/farm-form.js';
import { renderClients } from './screens/clients.js';
import { renderClientForm } from './screens/client-form.js';
import { renderClientDetail } from './screens/client-detail.js';
import { renderBilling } from './screens/billing.js';
import { renderReport, renderReportList, renderMovements } from './screens/report.js';
import { renderPacking } from './screens/packing.js';
import { renderPackingRun } from './screens/packing-run.js';
import { renderPackingSetup } from './screens/packing-setup.js';
import { renderCheckout } from './screens/checkout.js';
import { renderQuick } from './screens/quick.js';
import { renderInvoice } from './screens/invoice.js';
import { renderReceipt } from './screens/receipt.js';
import { renderMessages } from './screens/messages.js';
import { renderChat } from './screens/chat.js';
import { renderSettings } from './screens/settings.js';
import { renderSchedule } from './screens/schedule.js';
import { renderDelivery, renderDeliveryRoute } from './screens/delivery.js';
import { renderCajas } from './screens/cajas.js';
import { cajaAccountOf, startCashierPublisher } from './data/cajas.js';
import { isCajaEmail } from './lib/caja.js';
import { emptyState, button } from './ui/kit.js';
import { kitchen } from './lib/mode.js';
import { seatedPacker } from './data/packing.js';
import { setActor } from './data/movements.js';
import { t } from './lib/i18n.js';

// The window's name, in the language of this computer (the pages are written
// with the Spanish one).
document.title = kitchen() ? t('El Águila · Empaque') : t('El Águila Cocina · Administración');

// Who each movement is written down as: in the kitchen the person who typed
// their number, at the counter the account that is signed in.
setActor(() => (kitchen() ? seatedPacker()?.name : '') || session.displayName || '');

const TABS = [
  { id: 'home',     path: '/',         label: t('Inicio'),   icon: 'home' },
  { id: 'notebook', path: '/libreta',  label: t('Libreta'),  icon: 'clipboard' },
  { id: 'farms',    path: '/farms',    label: t('Ranchos'),  icon: 'farm' },
  { id: 'clients',  path: '/clients',  label: t('Clientes'), icon: 'users' },
  { id: 'messages', path: '/messages', label: t('Mensajes'), icon: 'chat' },
  // These two go last, so nothing above them moves. The counter's staff reach
  // for the same four places a hundred times a day and know where they are by
  // position; Reportes and Empaque are opened once, deliberately, by someone
  // who will read the label before pressing it.
  { id: 'reports',  path: '/reportes', label: t('Reportes'), icon: 'chart' },
  { id: 'packing',  path: '/empaque',  label: t('Empaque'),  icon: 'box' },
  // Last, for the same reason: what is already there does not move.
  { id: 'programador', path: '/programador', label: t('Programador'), icon: 'clock' },
  // The delivery app's office: its phones, who delivers, the routes, today.
  { id: 'delivery', path: '/entregas', label: t('Entregas'), icon: 'truck' },
  // The store's tills: their PINs, their computers, their cortes.
  { id: 'cajas', path: '/cajas', label: t('Cajas'), icon: 'cash' },
];

const host = $('#app');
let phase = null;          // 'auth' | 'pending' | 'app'
let routerStarted = false;
let stopBadge = null;
let stopLoad = null;
let stopCashiers = null;
let leaveNoAccess = null;

splash(host);
startSession();

watchSession(() => {
  if (!session.ready) return;

  if (!session.user) return enter('auth');
  // A «Solo cocina» account is sent to the kitchen's page from the panel's,
  // whatever address was typed or whatever the back button found.
  if (session.isAdmin && session.kitchenOnly && !kitchen()) {
    location.replace('./empaque.html');
    return undefined;
  }
  if (session.isAdmin) return enter('app');

  // One of the store's cajas: a computer's account, and this is not its page.
  if (isCajaEmail(session.email)) {
    sendToCaja(session.user);
    return undefined;
  }

  // Signed in, but this address is not on the team. The holding screen decides
  // whether that means "claim the first seat" or "ask to be added".
  return enter('pending');
});

/**
 * A caja that opened the office's address goes back to its own.
 *
 * Its account opens nothing here — the database sees to that — so what it
 * would get is a screen saying so; sending it home is kinder and leaves no
 * doubt about where a caja lives. One the office has since cut off is nobody:
 * its account is signed out, and what is left is the ordinary sign-in, which
 * is how that computer becomes an office computer again.
 */
let sendingToCaja = false;
async function sendToCaja(user) {
  if (sendingToCaja) return;
  sendingToCaja = true;
  const found = await cajaAccountOf(session.email);
  sendingToCaja = false;
  if (session.user?.uid !== user?.uid) return;
  if (found.state === 'no' || found.state === 'refused') {
    await signOutNow().catch(() => {});
    return;
  }
  location.replace('./caja.html');
}

function showNoAccess() {
  clearShell(host);
  leaveNoAccess = renderNoAccess(host, {
    // The profile name, not `displayName` — that falls back to the email
    // address, which reads badly in a greeting.
    name: session.profile?.name || session.staff?.name || '',
    email: session.email || '',
    onSignOut: () => signOutNow(),
  });
}

function enter(next) {
  if (phase === next) return;

  leaveNoAccess?.();
  leaveNoAccess = null;

  // Leaving the app phase: drop every listener before the next account starts.
  if (phase === 'app') {
    stopRouter();
    stopBadge?.();
    stopBadge = null;
    stopLoad?.();
    stopLoad = null;
    stopCashiers?.();
    stopCashiers = null;
    stopStore();
    // And whatever was open over the screens: a sheet is hung on the document,
    // not on the page, so it used to stay there over the sign-in form — with
    // the last account's data in it.
    closeSheets();
  }
  phase = next;

  if (next === 'auth') {
    clearShell(host);
    renderAuth(host);
    return;
  }

  if (next === 'pending') {
    showNoAccess();
    return;
  }

  host.replaceChildren();
  configureShell({
    mount: host,
    // The kitchen computers get no navigation at all. That machine has one
    // job, and a rail offering Clientes, Reportes and Mensajes next to it is
    // both a distraction and a way to end up somewhere nobody meant to go.
    tabs: kitchen() ? [] : TABS,
    brand: { name: 'El Águila', sub: kitchen() ? t('Empaque') : t('Administración') },
  });
  startStore();
  if (!kitchen()) stopBadge = subscribe(() => setTabBadge('messages', unreadCount()));
  // What each stop carries today, kept published for the delivery phones —
  // which cannot read the clients and so cannot count it themselves.
  stopLoad = startLoadPublisher(() => (kitchen() ? seatedPacker()?.name : '') || session.displayName || '');
  // Who opens each caja with a number of their own, kept told to the cajas'
  // computers — which know a person by a scramble of that number, and cannot
  // read the users to find out that somebody's changed, or that they left.
  // The office's work, from the panel: the kitchen's page has no cajas.
  if (!kitchen()) stopCashiers = startCashierPublisher();

  // The kitchen's shortcut opens `empaque.html` with no address after it. It
  // is not the panel's home screen that should answer — it is the keypad.
  //
  // `replaceState` rather than setting the hash: assigning to `location.hash`
  // fires `hashchange` a tick later, and the router — which is about to read
  // the address anyway — would draw the screen twice and re-attach its
  // listeners in between.
  if (kitchen() && !location.hash.slice(1)) history.replaceState(null, '', '#/empaque');

  if (!routerStarted) {
    registerRoutes();
    // The full address, not just the path: the chevron has to come back to the
    // roster's filter and the report's period, not to their bare screens.
    onNavigate((context) => notePath(context.path, location.hash.slice(1) || '/'));
    routerStarted = true;
    start();
  } else {
    // Same session, new account: re-render whatever route is on screen.
    start();
  }
}

/**
 * The kitchen's page knows the kitchen's screens and no others.
 *
 * It used to register the whole panel and simply not show the rail, so the
 * back button — or any address that slipped in — drew the panel's Inicio, with
 * the money owed and the takings, on the computer where they pack. Now every
 * other address goes back to the kitchen: the menu for whoever is sitting
 * there, or the keypad. Configurar el empaque too: the libretas, the users and
 * their PINs are the manager's, from the panel.
 */
function registerKitchenRoutes() {
  const home = () => { go(seatedPacker() ? '/rapido' : '/empaque', { replace: true }); };
  register('/empaque', renderPacking);
  // Before ':id', so it is never read as the name of a libreta.
  register('/empaque/ajustes', home);
  register('/empaque/:id', renderPackingRun);
  register('/rapido', renderQuick);
  setNotFound(home);
}

function registerRoutes() {
  if (kitchen()) { registerKitchenRoutes(); return; }
  register('/', renderDashboard);
  register('/libreta', renderNotebook);

  // A farm holds the terms and the locations; its people are `clients`.
  register('/farms', renderFarms);
  // Registered before '/farms/:id' so "new" is never read as an id.
  register('/farms/new', renderFarmForm);
  register('/farms/:id', renderFarmDetail);
  register('/farms/:id/edit', renderFarmForm);

  register('/clients', renderClients);
  register('/clients/new', renderClientForm);
  register('/clients/:id', renderClientDetail);
  register('/clients/:id/edit', renderClientForm);
  register('/billing', renderBilling);
  // What the business did over a span somebody chooses, and can print.
  register('/reportes', renderReport);
  // Each of the report's lists is its own screen, so the back chevron out of
  // one goes to the report rather than out of it.
  // Every movement of the span, with a filter; before `:lista`, which would
  // otherwise take the name for a list.
  register('/reportes/movimientos', renderMovements);
  register('/reportes/:lista', renderReportList);

  // Empaque: the morning's two lists. "ajustes" is registered before ':id' so
  // it is never read as the name of a libreta.
  register('/empaque', renderPacking);
  register('/empaque/ajustes', renderPackingSetup);
  register('/empaque/:id', renderPackingRun);
  // The counter: find somebody and take their money.
  register('/cobrar', renderCheckout);
  register('/rapido', renderQuick);
  register('/invoices/:id', renderInvoice);
  register('/receipts/:id', renderReceipt);
  register('/messages', renderMessages);
  register('/chat/:id', renderChat);
  register('/settings', renderSettings);
  register('/programador', renderSchedule);
  // Entregas, from the office. The drivers' own app is another page
  // (entregas.html); this is where it is set up and watched.
  register('/entregas', renderDelivery);
  register('/entregas/ruta/:id', renderDeliveryRoute);
  // The store's cajas, from the office. The cajas' own app is another page
  // (caja.html); this is where they are registered and their cortes read.
  register('/cajas', renderCajas);

  setNotFound(() => {
    screen({
      title: t('No encontrado'),
      body: emptyState({
        icon: 'search',
        title: t('Esta pantalla no existe'),
        text: t('El enlace puede estar mal escrito o la pantalla ya no está disponible.'),
        action: button(t('Ir al inicio'), { onClick: () => go('/') }),
      }),
    });
  });
}
