/**
 * El Águila · Caja — one of the store's tills.
 *
 * Its own door (`caja.html`) and its own code. A cashier has five places and
 * the counter, and no more:
 *
 *   Inicio        the shift that is open on this caja, and the ways in
 *                 (js/caja/home.js)
 *   Libreta       the book, as the office reads it
 *   Ranchos       the farms and their locations
 *   Clientes      the roster and each person's file
 *   Programador   changes left for another day
 *   Acción rápida the counter's own screen: find somebody, take their money,
 *                 change what they eat — reached from Inicio
 *
 * The five are the office's own screens, drawn by the same code, so a cashier
 * and the manager look at the same file. What is not here is the rest of the
 * office: what the business is owed, the reports, the messages, the kitchen,
 * the deliveries, the team, the settings, the other cajas — no menu, no
 * address and no link leads to any of them, and an address typed by hand
 * lands on Inicio. What a caja may read and write is decided by the database
 * (firestore.rules, `isCaja()`); what the manager switched off for this caja
 * stays off on every screen (`allowed` in js/data/station.js); this file
 * decides what there is to open.
 *
 * What it is at any moment:
 *
 *   door      this computer is not a caja. The manager signs in once, with
 *             her office account, to say which one it is — on a connection
 *             of her own that lives in memory: her account is never the one
 *             this computer is signed in with, and never touches its disk.
 *   setup     she is in: «¿Qué caja es esta computadora?». Choosing one
 *             makes an account for the computer alone and signs it in.
 *   pin       the computer is a caja: its keypad. The PIN opens the shift
 *             (or goes on with the one that is open) — the caja's own, or
 *             the one of whoever works it: then what is done at the counter
 *             carries that person's name.
 *   pos       the counter, with the caja's name on everything it does.
 *   locked    the same keypad over the counter, for a break. The shift
 *             stays open; nothing under it can be seen or pressed.
 *   closing   «Cerrar turno»: the figures, the count if the office asks for
 *             it, the printed corte — and back to the keypad.
 *
 * What it was is remembered (js/caja/local.js), so it opens on the keypad at
 * once, and without internet; and it is asked again whenever the database can
 * be reached: a computer the office cut off stops being a caja the moment it
 * has a connection.
 */

import { $, h } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import {
  auth, onAuthStateChanged, signOut, authMessage, errorText, forgetLocalData,
} from '../firebase.js';
import { startSession, session, setAlias } from '../data/session.js';
import { setActor, setMovementEcho } from '../data/movements.js';
import { kindOf } from '../lib/movements.js';
import {
  configureShell, clearShell, splash, notePath, setTabHidden, setTabBadge,
} from '../ui/shell.js';
import {
  register, setNotFound, start as startRouter, stop as stopRouter, go, onNavigate, path,
  resolve as drawAgain,
} from '../lib/router.js';
import {
  startStore, stopStore, store, subscribe, wantRecentReceipts,
} from '../data/store.js';
import { watchBusiness, DEFAULT_BUSINESS } from '../data/business.js';
import { renderCajaHome } from './home.js';
import { renderQuick } from '../screens/quick.js';
import { renderSchedule } from '../screens/schedule.js';
import { renderNotebook } from '../screens/notebook.js';
import { renderFarms } from '../screens/farms.js';
import { renderFarmDetail } from '../screens/farm-detail.js';
import { renderFarmForm } from '../screens/farm-form.js';
import { renderClients } from '../screens/clients.js';
import { renderClientDetail } from '../screens/client-detail.js';
import { renderClientForm } from '../screens/client-form.js';
import { renderInvoice } from '../screens/invoice.js';
import { renderReceipt } from '../screens/receipt.js';
import { closeSheets, toastOk, toastBad } from '../ui/overlay.js';
import { closeFlows } from '../ui/flow.js';
import { printShift } from '../ui/print.js';
import {
  station, setStation, setStationHooks, allowed, journal,
} from '../data/station.js';
import {
  openSetup, watchCajasFor, linkThisComputer, cajaAccountOf, watchCajaKey, watchOpenShift,
  watchShiftReceipts, openShift, noteShift, lockShift, unlockShift, getShift, shiftReceipts, cajasRefused,
} from '../data/cajas.js';
import { isCajaEmail, whoOpens, pinLengths, shiftReport } from '../lib/caja.js';
import {
  viewDoor, viewSetup, viewKeypad, viewFloat, viewNotice, tick,
} from './views.js';
import { runClose } from './closing.js';
import {
  knownCaja, rememberCaja, unlockedShift, unlockedWho, setUnlocked, lastClosed, rememberClosed, forgetCaja,
} from './local.js';
import { today, formatTime } from '../lib/dates.js';
import { t } from '../lib/i18n.js';

document.title = t('El Águila · Caja');

const host = $('#app');
splash(host);

// The same session the counter's screens read their author from. On a caja
// it carries the caja's name (`setAlias`), so a receipt says "Caja 1" and not
// the address of a computer.
startSession();
setActor(() => session.displayName || '');

// Whatever is changed here away from the counter's tiles — on a client's
// file, at a rancho, in the Programador — goes on the shift's journal too, in
// the words the office's Movimientos keeps for it, so the corte tells
// everything the shift did. (A tile writes a line of its own when it
// finishes; `journal` keeps quiet while one is at work.)
setMovementEcho((line) => {
  const about = line.clientName || line.farmName || '';
  const text = String(line.text || '');
  journal({
    k: 'cambio',
    what: kindOf(line.kind).label,
    who: about && !text.startsWith(about) ? `${about} · ${text}` : text,
  });
});

/* --- What this computer is, right now ------------------------------------------ */

let phase = 'boot';
let shown = null;          // the screen of its own that is up: { kind, view }
let me = null;             // { email, cajaId, cajaName } once it is a caja
let key = null;            // its key, as the office last wrote it
let keyHeard = false;      // whether the database has answered about the key
let shift;                 // undefined: not heard yet · null: none open · the open one
let wantOpen = null;       // the PIN was right before the shift was known: `{ who }`
let cashier = null;        // { id, name }: whoever is at the counter with a number of their own
let stops = [];            // listeners that belong to being a caja
let stopReceipts = null;
let takingsOf = '';        // the shift the receipts on the station belong to
let takingsLoaded = false;
let stopSetup = null;
let setupTimer = null;
let setup = null;          // the manager's connection while she is choosing: { who, aside }
let linking = false;       // the computer's account is being made and signed in
let posOn = false;         // the caja's screens are mounted
let routed = false;
let stopTabs = null;       // the listener that keeps the rail's Programador in step
let business = { ...DEFAULT_BUSINESS };
let keypadNote = null;     // { text, tone } under the caja's name
let doorNote = null;       // { text, tone } to say once at the door
let lastActive = Date.now();
let checkedAt = 0;
let resumeTimer = null;

const lower = (email) => String(email || '').trim().toLowerCase();

/**
 * The five places a caja has. The same names, icons and order they have in
 * the office, so somebody who has worked both finds them without looking.
 * The counter («Acción rápida») is not one of them: it takes the whole
 * screen, and is opened from Inicio.
 */
const TABS = [
  { id: 'home',        path: '/',            label: t('Inicio'),      icon: 'home' },
  { id: 'notebook',    path: '/libreta',     label: t('Libreta'),     icon: 'clipboard' },
  { id: 'farms',       path: '/farms',       label: t('Ranchos'),     icon: 'farm' },
  { id: 'clients',     path: '/clients',     label: t('Clientes'),    icon: 'users' },
  { id: 'programador', path: '/programador', label: t('Programador'), icon: 'clock' },
];

/**
 * The foot of the rail: who is at the counter, and the caja's two buttons —
 * lock it for a break, close the shift — within reach from every screen.
 * Built once; only its two names are rewritten, so neither button is ever
 * taken from under a finger.
 */
const railWho = h('strong.truncate');
const railCaja = h('em.truncate');
const railFoot = h('div.cajafoot',
  h('div.cajafoot__who', h('span.cajafoot__ico', icon('users')), h('span.cajafoot__names', railWho, railCaja)),
  h('button.cajafoot__btn', {
    type: 'button', id: 'caja-lock', 'aria-label': t('Bloquear la caja'), title: t('Bloquear la caja'),
    onclick: () => lock(),
  }, icon('lock'), h('span', t('Bloquear'))),
  h('button.cajafoot__btn.cajafoot__btn--end', {
    type: 'button', id: 'caja-close', 'aria-label': t('Cerrar turno'), title: t('Cerrar turno'),
    onclick: () => closeNow(),
  }, icon('logout'), h('span', t('Cerrar turno'))));

function paintRail() {
  const caja = me?.cajaName || t('Caja');
  railWho.textContent = cashier?.name || caja;
  railCaja.textContent = cashier?.name ? caja : t('En el mostrador');
}

/**
 * The Programador on the rail: there while this caja may use it — the office
 * can switch it off with the caja open — and with the number of things that
 * are waiting for somebody: a reminder for today, a change that could not be
 * made. The same number the counter's own button carries.
 */
function paintTabs() {
  if (!posOn) return;
  const may = station.can('schedule');
  setTabHidden('programador', !may);
  setTabBadge('programador', may
    ? store.schedule.filter((set) => set.state === 'remind' || set.state === 'failed').length
    : 0);
}

/**
 * Who is at the counter from here on.
 *
 * A person, when the number typed was theirs: what they do is written down
 * under their name and the caja's («María · Caja 1») — a receipt, a line in
 * Movimientos, the shift's own journal. Nobody in particular when it was the
 * caja's own number: then it is the caja's name alone, as it always was.
 */
function seat(person) {
  cashier = person?.name ? { id: String(person.id || ''), name: String(person.name) } : null;
  const caja = me?.cajaName || '';
  setAlias(cashier && caja ? `${cashier.name} · ${caja}` : (cashier?.name || caja));
  if (station.who?.id !== cashier?.id || station.who?.name !== cashier?.name) setStation({ who: cashier });
  paintRail();
}

const RULES_OFFICE = t('Falta un paso en Firebase: publicar las reglas nuevas (Firestore → Reglas, pegar el archivo firestore.rules completo y Publicar). Hasta entonces no se puede activar una caja.');
/**
 * How often an open caja asks the database whether it still is one.
 *
 * What it is already listening to goes on answering for a while after the
 * office cuts a computer off — only what it asks anew is refused at once. So
 * it asks outright: every couple of minutes, and whenever something happens
 * at it (the PIN, a lock, moving from one of its screens to another).
 */
const CHECK_EVERY = 2 * 60 * 1000;
/** …and no more often than this, however much happens at it. */
const CHECK_APART = 20 * 1000;
/** How long the setup waits for a choice before signing the manager out. */
const SETUP_WAIT = 10 * 60 * 1000;

function show(kind, view) {
  shown?.view.close();
  shown = view ? { kind, view } : null;
  guard();
}

/**
 * Whatever is under a cover is out of reach — for a finger, and for a keyboard.
 *
 * The keypad, the float's question and the closing of a shift are drawn *over*
 * the caja's screens, which stay where they were. Being over them stops a
 * mouse. It did not stop the Tab key: with the caja locked, Tab walked through
 * the buttons underneath and the space bar pressed them — «Cerrar turno»,
 * «Cobrar» — and the PIN was never asked for. So while the caja is not in
 * use, everything of it is made inert: the page with its rail, the counter,
 * and any sheet a screen left open — none of it can be focused, clicked or
 * typed into by any means. A shift being closed has its own screens over it,
 * and those stay in use.
 *
 * Asked again whenever the page gains something (see the observer below): the
 * counter redraws itself at midnight, and the new one must be born covered.
 */
function guard() {
  const open = phase === 'pos';
  const cover = shown?.view?.el || null;
  for (const el of document.body.children) {
    if (el === cover) { el.inert = false; continue; }
    const isFlow = el.classList?.contains('pos--flow');
    if (el === host || (el.classList?.contains('pos') && !isFlow) || el.classList?.contains('scrim')) el.inert = !open;
    else if (isFlow) el.inert = !(open || phase === 'closing');
  }
  // And nothing under it keeps the keyboard it had.
  const held = document.activeElement;
  if (!open && held && held !== document.body && held.closest?.('[inert]')) held.blur?.();
  // The counter is told as well, and starts nothing while it is covered.
  if (station.covered !== (posOn && !open)) setStation({ covered: posOn && !open });
}
new MutationObserver(() => guard()).observe(document.body, { childList: true });

/* --- The door, and the manager ----------------------------------------------------- */

/** Ends the manager's part: her connection is closed, and with it her sign-in. */
function endSetup() {
  stopSetup?.();
  stopSetup = null;
  clearTimeout(setupTimer);
  const had = setup;
  setup = null;
  had?.aside.close();
}

function showDoor() {
  endSetup();
  phase = 'door';
  const note = doorNote;
  doorNote = null;
  show('door', viewDoor({
    note: note?.text || '',
    tone: note?.tone || 'warn',
    onSubmit: async (email, password) => {
      let found;
      try {
        found = await openSetup(email, password);
      } catch (error) {
        throw new Error(String(error?.code || '').startsWith('auth/')
          ? authMessage(error)
          : t('Sin conexión: no se pudo comprobar la cuenta. Inténtalo de nuevo.'));
      }
      if (!found.ok) {
        throw new Error(found.kitchen
          ? t('Esa cuenta es de la cocina. Para activar una caja hay que entrar con una cuenta de la oficina.')
          : t('Esa cuenta no es de la oficina. Para activar una caja hay que entrar con el correo y la contraseña de la gerente.'));
      }
      // Somebody else got here first — the page moved on while she typed.
      if (phase !== 'door') { found.aside.close(); return; }
      showSetup(found);
    },
  }));
}

/**
 * «¿Qué caja es esta computadora?» — with the manager signed in on her own
 * connection (`openSetup`), not on this page's.
 */
function showSetup(found) {
  setup = found;
  phase = 'setup';
  const { who, aside } = found;
  const view = viewSetup({
    who,
    onPick: async (caja) => {
      linking = true;
      let email;
      try {
        email = await linkThisComputer(aside, caja, { name: who });
      } catch (error) {
        linking = false;
        const code = String(error?.code || '');
        const words = cajasRefused(error) ? RULES_OFFICE
          // The project does not let the app make accounts: said as what it is.
          : code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation'
            ? t('No se pudo crear la cuenta de esta computadora: en Firebase → Authentication → Método de acceso, «Correo electrónico/contraseña» tiene que estar habilitado y permitir crear cuentas.')
            : code.startsWith('auth/') ? authMessage(error) : errorText(error);
        throw new Error(words);
      }
      // It is a caja now. What it is goes down first, so it opens on its
      // keypad; whatever this browser had kept of the database before —
      // the office's, if this computer ran the office — is emptied; and the
      // page starts again as the caja and nothing else.
      rememberCaja({ email, cajaId: caja.id, cajaName: caja.name });
      setUnlocked(null);
      endSetup();
      if (await forgetLocalData()) { location.reload(); return; }
      // The browser would not let go of what it had kept: this computer has
      // the office open in another window, and what that window saved is
      // still on the disk a caja is about to use. Said, with the way to put
      // it right — it used to start again as the caja with nothing said.
      phase = 'wait';
      show('wait', viewNotice({
        title: t('Cierra las otras ventanas de El Águila'),
        text: t('Esta computadora ya es {name}. Pero tiene El Águila abierto en otra ventana, y lo que esa ventana guardó de la oficina no se pudo borrar. Cierra todas las otras ventanas y pestañas de El Águila en esta computadora, y después toca «Listo».', { name: caja.name }),
        action: {
          label: t('Listo'),
          icon: 'check',
          // Tried once more; either way the page starts again as the caja.
          onClick: async () => { await forgetLocalData(); location.reload(); },
        },
      }));
    },
    onCancel: () => showDoor(),
  });
  show('setup', view);

  stopSetup = watchCajasFor(aside,
    (list) => view.update({ list, problem: '' }),
    (error) => view.update({
      problem: cajasRefused(error) ? RULES_OFFICE : t('No se pudieron leer las cajas. Revisa el internet.'),
    }));

  // An office account typed in here and then forgotten is not left open.
  clearTimeout(setupTimer);
  setupTimer = setTimeout(() => {
    if (phase !== 'setup' || setup !== found) return;
    doorNote = { text: t('Pasó mucho rato sin escoger la caja y la cuenta de la oficina se cerró. Entra otra vez.'), tone: 'warn' };
    showDoor();
  }, SETUP_WAIT);
}

/* --- Being a caja ------------------------------------------------------------------- */

/** Asks again whether this computer is a caja, unless it was asked a moment ago. */
function recheck(apart = CHECK_APART) {
  const user = auth.currentUser;
  if (user && me && Date.now() - checkedAt > apart) verify(user);
}

/** The caja as the screens read it: the office's key over what is remembered. */
const cajaOf = (found, held) => ({
  id: found.cajaId,
  name: held?.name || found.cajaName || t('Caja'),
  can: held?.can || {},
  autoLock: Number(held?.autoLock) || 0,
  askFloat: held?.askFloat === true,
  askCount: held?.askCount === true,
  active: held?.active !== false,
});

function enterCaja(found) {
  me = found;
  key = null;
  keyHeard = false;
  shift = undefined;
  wantOpen = null;
  seat(null);
  setStation({ caja: cajaOf(found, null), shift: null, takings: [] });

  // A refusal here is the database saying this computer is not a caja any
  // more: ask it outright, and act on the answer.
  const refused = (error) => { if (cajasRefused(error) && auth.currentUser) verify(auth.currentUser); };
  stops = [
    watchCajaKey(found.cajaId, onKey, refused),
    watchOpenShift(found.cajaId, onShift, refused),
    watchBusiness((row) => { business = row; }, () => {}),
  ];
  phase = 'pin';
  // A window that was unlocked a moment ago is very likely about to go
  // straight back to the counter (see `onShift`): it waits on the splash for
  // that answer instead of flashing a keypad nobody will use.
  if (unlockedShift()) {
    show(null);
    clearTimeout(resumeTimer);
    resumeTimer = setTimeout(() => { if (phase === 'pin' && !shown) showKeypad(); }, 2500);
  } else {
    showKeypad();
  }
}

function leaveCaja() {
  for (const stop of stops) { try { stop(); } catch { /* already detached */ } }
  stops = [];
  stopReceipts?.();
  stopReceipts = null;
  takingsOf = '';
  takingsLoaded = false;
  if (posOn) {
    closeFlows();
    closeSheets();
    stopTabs?.();
    stopTabs = null;
    stopRouter();
    stopStore();
    clearShell(host);
    splash(host);
    posOn = false;
  }
  clearTimeout(resumeTimer);
  me = null;
  key = null;
  keyHeard = false;
  shift = undefined;
  wantOpen = null;
  keypadNote = null;
  cashier = null;
  setAlias('');
  setStation({ caja: null, who: null, shift: null, takings: [] });
}

/**
 * Asks the database what this computer is.
 *
 * 'yes' keeps it (or makes it) a caja. 'no' is the office having removed it:
 * everything it held is dropped and it is back at the door. No answer at all
 * — no internet — leaves a computer that was a caja as it was.
 */
async function verify(user) {
  checkedAt = Date.now();
  const email = lower(user.email);
  const found = await cajaAccountOf(email);
  if (auth.currentUser?.uid !== user.uid) return;

  if (found.state === 'yes') {
    const next = { email, cajaId: found.cajaId, cajaName: found.cajaName || me?.cajaName || '' };
    if (!me || me.cajaId !== next.cajaId) {
      rememberCaja(next);
      leaveCaja();
      enterCaja(next);
    }
    return;
  }

  if (found.state === 'unknown') {
    if (!me) {
      phase = 'wait';
      show('wait', viewNotice({
        title: t('Sin conexión'),
        text: t('Esta computadora necesita internet la primera vez que abre la caja. Revisa la conexión.'),
        action: { label: t('Reintentar'), onClick: () => verify(user) },
      }));
    }
    return;
  }

  forgetCaja();
  leaveCaja();
  doorNote = {
    text: found.state === 'refused'
      ? t('La base de datos no reconoce las cajas todavía: falta publicar las reglas nuevas desde la oficina.')
      : t('Esta computadora ya no es una caja. Para volver a usarla, alguien de la oficina tiene que activarla otra vez.'),
    tone: 'warn',
  };
  await signOut(auth).catch(() => {});
}

function onKey(found) {
  keyHeard = true;
  if (!found) {
    // No key: removed in the office, or never reached this computer.
    key = null;
    if (auth.currentUser) verify(auth.currentUser);
    paintKeypad();
    return;
  }
  key = found;
  if (me && found.name && found.name !== me.cajaName) {
    me = { ...me, cajaName: found.name };
    rememberCaja(me);
  }
  // The same person, under the caja's name as it is now.
  seat(cashier);
  const could = JSON.stringify(station.caja?.can || {});
  if (me) setStation({ caja: cajaOf(me, found) });
  // What the office just switched on or off: the rail follows, a screen that
  // was switched off under somebody is left for Inicio, and the one that is
  // open is drawn again — it was drawn with the buttons of a moment ago. (Not
  // the counter: it follows by itself, and may have an action open on it.)
  paintTabs();
  if (posOn && JSON.stringify(station.caja?.can || {}) !== could) {
    if (!station.can('schedule') && path() === '/programador') go('/', { replace: true });
    else if (path() !== '/rapido') drawAgain();
  }
  // Switched off in the office with the counter open: it locks, and the
  // keypad says why.
  if (found.active === false && phase === 'pos') lock();
  paintKeypad();
}

function onShift(found) {
  const first = shift === undefined;
  shift = found;
  setStation({ shift: found });
  followReceipts(found?.id || '');

  if (phase === 'pos' && !found) {
    // Closed from the office, under this screen.
    closeFlows();
    closeSheets();
    setUnlocked(null);
    phase = 'pin';
    seat(null);
    keypadNote = { text: t('La oficina cerró este turno. Escribe el PIN para empezar otro.'), tone: 'warn' };
    showKeypad();
    return;
  }
  if (phase === 'locked' && !found) phase = 'pin';
  // Asking for the float, and the shift was opened from another window.
  if (phase === 'float' && found) { enterPos(); return; }

  // A window that was open and unlocked a moment ago — reloaded by an update,
  // or by somebody's F5 — goes back to the counter without asking again.
  if (phase === 'pin' && first && found && unlockedShift() === found.id && found.day === today()
    && key?.active !== false) {
    // Under the name it was working under a moment ago — and on the screen
    // it was on: nobody typed a PIN, so nothing has started over.
    seat(unlockedWho());
    backIfLeftLocked(found);
    enterPos({ keep: true });
    return;
  }
  if (wantOpen) {
    const { who } = wantOpen;
    wantOpen = null;
    pinOk(who);
    return;
  }
  // It was waiting to go back to the counter, and is not going to.
  if (phase === 'pin' && !shown) { showKeypad(); return; }
  if (phase === 'pos') backIfLeftLocked(found);
  paintKeypad();
}

/**
 * The counter is in use, and its shift still says it is locked: said again
 * that it came back.
 *
 * The line that says so is written the moment the PIN is typed, and never
 * waited for. A page reloaded in that same instant — before the browser had
 * written it down — lost it: the shift went on saying «locked» over a caja
 * that was taking payments, the office saw «Bloqueada», and the corte counted
 * a break that never ended. Once for each lock, so a line that cannot be
 * written is not tried for ever.
 */
const answeredLocks = new Set();
let ownLock = 0;           // when this window last locked the shift
function backIfLeftLocked(found) {
  const since = Number(found?.lockedMs) || 0;
  if (!since || answeredLocks.has(since)) return;
  answeredLocks.add(since);
  unlockShift(found, cashier);
}
/**
 * The PIN was typed after a lock: that lock is answered for. Both the one the
 * shift shows and the one this window wrote itself — typed fast enough, the
 * PIN comes before the database has shown this window its own lock, and when
 * it then does, that is not a shift left locked.
 */
function lockAnswered() {
  if (Number(shift?.lockedMs)) answeredLocks.add(Number(shift.lockedMs));
  if (ownLock) answeredLocks.add(ownLock);
}

/** Keeps the station's takings on the shift that is open. */
function followReceipts(id) {
  if (id === takingsOf) return;
  stopReceipts?.();
  stopReceipts = null;
  takingsOf = id;
  takingsLoaded = false;
  setStation({ takings: [] });
  if (!id) return;
  stopReceipts = watchShiftReceipts(id, (rows) => {
    if (takingsOf !== id) return;
    takingsLoaded = true;
    setStation({ takings: rows });
  }, () => { takingsLoaded = true; });
}

/* --- The keypad ------------------------------------------------------------------------ */

function showKeypad() {
  show('pin', viewKeypad({
    // Whose number it is: the caja's own, or that of somebody who works it.
    check: (digits) => (key && me ? (whoOpens(key, me.cajaId, digits) || false) : null),
    lengths: () => pinLengths(key),
    onOpen: (digits) => pinOk(key && me ? whoOpens(key, me.cajaId, digits) : null),
    onReprint: reprintLast,
  }));
  paintKeypad();
}

function paintKeypad() {
  if (shown?.kind !== 'pin') return;
  const locked = phase === 'locked';
  const off = !!key && key.active === false;
  const since = shift?.openedMs ? formatTime(new Date(shift.openedMs)) : '';
  shown.view.update({
    name: me?.cajaName || '',
    closed: off,
    say: off ? t('Esta caja está desactivada. Habla con la gerente.')
      // Asked and not answered: no internet, on a computer that has never
      // opened this caja before. Said only then — on every other start the
      // answer is here before a finger reaches the keys.
      : !key && keyHeard ? t('Esperando a la oficina: sin internet no se puede comprobar el PIN.')
        : locked ? t('Bloqueada. Escribe el PIN para seguir.')
          : shift ? t('Escribe el PIN para seguir con el turno.')
            : t('Escribe el PIN para empezar el turno.'),
    note: keypadNote?.text || (shift && since ? t('Turno abierto desde las {time}', { time: since }) : ''),
    tone: keypadNote?.tone || 'info',
    reprint: !shift && !!lastClosed(),
  });
}

/**
 * A right number was typed: the caja's own, or somebody's.
 *
 * @param {object|null} who  `{ id, name }` — both empty for the caja's own number
 */
function pinOk(who) {
  if (!me || key?.active === false || !who) return;
  recheck();
  // Not heard about the shift yet: the answer is a moment away, and opening
  // a second one over a shift that is already open is the thing to avoid.
  if (shift === undefined) {
    wantOpen = { who };
    return;
  }
  // Whoever typed it is at the counter from here on — also when somebody
  // else opened the shift, and this is who comes back from the break.
  seat(who);
  // Back from a break — also when the page was reloaded while it was locked,
  // which the shift itself remembers. Behind the keypad everything is where
  // it was left, and that is where the break ends.
  if (shift && shift.day >= today() && (phase === 'locked' || shift.lockedMs)) {
    lockAnswered();
    unlockShift(shift, cashier);
    enterPos({ keep: true });
    return;
  }
  // Left open on another day: closed first, with its own report.
  if (shift && shift.day < today()) {
    closeNow({ stale: true });
    return;
  }
  if (shift) {
    enterPos();
    return;
  }
  startShift();
}

/** A new shift: with the drawer's float asked for, when the office wants it. */
function startShift() {
  if (!station.caja?.askFloat) {
    begin(null);
    return;
  }
  phase = 'float';
  show('float', viewFloat({
    name: me.cajaName,
    onOpen: (amount) => begin(amount),
    onBack: () => { phase = 'pin'; showKeypad(); },
  }));
}

function begin(float) {
  // Opened meanwhile from another window of this same caja: that one is the
  // shift. A second one, open and empty, would want a corte of its own.
  if (shift) { enterPos(); return; }
  const opened = openShift({ id: me.cajaId, name: me.cajaName }, float, cashier);
  shift = opened;
  setStation({ shift: opened });
  followReceipts(opened.id);
  toastOk(t('Turno abierto a las {time}', { time: formatTime(new Date(opened.openedMs)) }));
  enterPos();
}

/* --- The caja's screens ------------------------------------------------------------------ */

/**
 * The PIN was right, or the page came back to a shift it had open: the caja
 * is in use.
 *
 * A PIN typed to start working lands on Inicio — the shift, and the way to
 * the counter. Coming back from a break, or from a reload nobody asked a PIN
 * for (`keep`), is coming back to the screen that was there.
 *
 * Inicio is drawn *before* the keypad is lifted, in this same step. Asked for
 * the usual way (`go`), it is drawn when the browser says the address has
 * changed — one turn later, with the keypad already gone: for that instant
 * the screen the shift before was closed from was on show again, and in use,
 * under the name of whoever had just typed the PIN. And it is shown from its
 * top, not from wherever the last person had scrolled it to.
 */
function enterPos({ keep = false } = {}) {
  if (posOn && !keep) {
    if (path() !== '/') {
      history.replaceState(null, '', '#/');
      drawAgain();
    }
    const page = document.getElementById('page');
    if (page) page.scrollTop = 0;
  }
  show(null);
  phase = 'pos';
  guard();
  keypadNote = null;
  lastActive = Date.now();
  setUnlocked(shift?.id || '', cashier);
  if (!posOn) mountPos(keep);
}

/**
 * The caja's screens, mounted once — after the first right PIN, not before:
 * a caja that nobody has opened has not read a single client.
 *
 * The addresses below and no more. Anything else that is typed, or that a
 * back button finds — the office's reports, its messages, its settings — is
 * Inicio.
 */
function mountPos(keep = false) {
  posOn = true;
  host.replaceChildren();
  configureShell({
    mount: host, tabs: TABS, brand: { name: 'El Águila', sub: t('Caja') }, foot: railFoot,
  });
  paintRail();
  startStore({ till: true });
  stopTabs = subscribe(paintTabs);
  if (!routed) {
    registerRoutes();
    onNavigate((context) => {
      notePath(context.path, location.hash.slice(1) || '/');
      recheck();
    });
    routed = true;
  }
  if (!keep && path() !== '/') history.replaceState(null, '', '#/');
  startRouter();
}

function registerRoutes() {
  const home = () => { go('/', { replace: true }); return undefined; };
  /** A screen the office can switch off on this caja: Inicio, when it has. */
  const gated = (key, render) => (context) => (allowed(key) ? render(context) : home());
  /**
   * A screen that says what somebody has paid lately: the recent receipts
   * are read the first time one of them is opened, and kept from then on. A
   * caja that only ever charges never reads them.
   */
  const withReceipts = (render) => (context) => { wantRecentReceipts(); return render(context); };

  register('/', renderCajaHome);
  register('/rapido', renderQuick);
  register('/libreta', withReceipts(renderNotebook));
  register('/farms', renderFarms);
  register('/farms/new', gated('newFarm', renderFarmForm));
  register('/farms/:id', renderFarmDetail);
  register('/farms/:id/edit', renderFarmForm);
  register('/clients', withReceipts(renderClients));
  register('/clients/new', gated('newClient', renderClientForm));
  register('/clients/:id', withReceipts(renderClientDetail));
  register('/clients/:id/edit', renderClientForm);
  register('/invoices/:id', renderInvoice);
  register('/receipts/:id', renderReceipt);
  register('/programador', gated('schedule', renderSchedule));
  setNotFound(home);
}

/** For a break: the keypad over everything, the shift left open. */
function lock() {
  if (phase !== 'pos') return;
  // Whatever was half-asked is dropped — nothing is written before an
  // action's last step, nor before a sheet's button — so what comes back
  // after the PIN is the screen itself, with nothing open over it.
  closeFlows();
  closeSheets();
  setUnlocked(null);
  phase = 'locked';
  ownLock = lockShift(shift, cashier) || 0;
  showKeypad();
  recheck();
}

/** «Cerrar turno» — from the counter, or for a shift left open another day. */
function closeNow({ stale = false } = {}) {
  if (!shift || !me || phase === 'closing') return;
  // From the caja in use — or, for a shift left open another day, from the
  // PIN just typed. Never from under a cover.
  if (!stale && phase !== 'pos') return;
  const from = phase;
  const first = shift;
  // A sheet left open on the screen underneath is not part of closing a shift.
  closeSheets();
  phase = 'closing';
  show(null);
  runClose({
    caja: station.caja,
    shift: () => shift || first,
    takings: () => station.takings,
    loaded: () => takingsLoaded,
    business: () => business,
    who: () => cashier,
    stale,
    // Written: from here on it is the last corte of this computer, and the
    // window is not one to come back into without the PIN — whether or not
    // anybody stays to press «Listo».
    onWritten: (closed) => {
      rememberClosed(closed.id);
      setUnlocked(null);
    },
    onClosed: (closed) => {
      rememberClosed(closed.id);
      setUnlocked(null);
      phase = 'pin';
      // Somebody who typed the PIN to start today, and had yesterday's to
      // close first, is not asked for it twice.
      if (stale && key?.active !== false) {
        startShift();
        return;
      }
      // The shift is over, and nobody is at the counter until the next number.
      seat(null);
      keypadNote = {
        text: t('A las {time} se cerró el turno, y su reporte se mandó a imprimir.', { time: formatTime(new Date(closed.closedMs)) }),
        tone: 'ok',
      };
      showKeypad();
    },
    onCancel: () => {
      if (from === 'pos' && shift) {
        phase = 'pos';
        lastActive = Date.now();
        guard();
        return;
      }
      phase = 'pin';
      showKeypad();
    },
  });
}

/** The corte of the last shift this computer closed, on paper again. */
async function reprintLast() {
  const id = lastClosed();
  if (!id) return;
  try {
    const [found, receipts] = await Promise.all([getShift(id), shiftReceipts(id)]);
    if (!found) throw new Error('gone');
    await printShift(found, shiftReport(found, receipts), { business, copy: true });
  } catch {
    toastBad(t('No se pudo leer el último corte. Revisa el internet.'));
  }
}

setStationHooks({
  lock,
  close: () => closeNow(),
  note: (entry) => { if (shift) noteShift(shift, { ...entry, by: cashier?.name }); },
});

/* --- Who is signed in --------------------------------------------------------------------- */

/*
 * Only one kind of account makes this page anything: a caja's own. Whatever
 * else this browser is signed in with — nothing, or the office on a computer
 * that also runs the panel, or the kitchen — is not this page's business and
 * is left exactly as it is: the page is at its door, where the manager signs
 * in apart (see `openSetup`).
 */
onAuthStateChanged(auth, (user) => {
  // The setup is signing the computer in and about to start the page again.
  if (linking) return;

  const email = lower(user?.email);
  if (!user || !isCajaEmail(email)) {
    leaveCaja();
    setUnlocked(null);
    // The manager, half-way through choosing, is not interrupted by it.
    if (phase !== 'setup') showDoor();
    return;
  }

  endSetup();
  const known = knownCaja(email);
  if (known && me?.cajaId !== known.cajaId) {
    leaveCaja();
    enterCaja(known);
  } else if (!known) {
    phase = 'wait';
    show('wait', viewNotice({ title: t('Un momento…'), text: t('Abriendo la caja.') }));
  }
  verify(user);
});

/* --- Time passing --------------------------------------------------------------------------- */

for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart']) {
  window.addEventListener(type, () => { lastActive = Date.now(); }, { capture: true, passive: true });
}

setInterval(() => {
  tick();
  // Still open and unlocked: said again, so a reload in the next moments
  // comes back here and one much later does not.
  if (phase === 'pos' && shift) setUnlocked(shift.id, cashier);
  // Left alone for as long as the office said: it locks itself. Also with
  // «Cerrar turno» half done, or the float's question on the screen — both
  // used to stay there for hours, one press away from the counter.
  const minutes = station.caja?.autoLock || 0;
  if (minutes > 0 && Date.now() - lastActive > minutes * 60 * 1000) {
    // Walking out of the closing puts the counter back (or, for a shift of
    // another day, the keypad): then it locks like any other.
    if (phase === 'closing') closeFlows();
    if (phase === 'pos') lock();
    else if (phase === 'float') { phase = 'pin'; showKeypad(); }
  }
  // Nothing under a cover is in reach, whatever has been drawn since.
  guard();
  // Still a caja? Asked while somebody can see the answer.
  if (document.visibilityState === 'visible') recheck(CHECK_EVERY);
}, 15 * 1000);

// Back in view after a while: the clock, and the same question.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  tick();
  recheck(CHECK_EVERY);
});
