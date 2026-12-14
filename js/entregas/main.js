/**
 * El Águila · Entregas — the delivery app.
 *
 * Its own door (`entregas.html`), its own icon on the phone, and its own code:
 * nothing of the panel is loaded here — no clients, no bills, no reports, no
 * route that leads to them — and nothing on any of its screens links out to
 * the office. What a delivery phone may read is decided by the database
 * (firestore.rules, `isDelivery()`); this file only decides what to show.
 *
 * Boot order: wait for the sign-in to be known, then work out what kind it
 * is —
 *
 *   nobody          → «Activa este teléfono» (the office's code, once)
 *   the office      → both libretas, and arming their routes
 *   a delivery phone → «¿Quién entrega?» (a person's PIN), then their libreta
 *   anybody else    → a screen that says so, and the way out
 *
 * — and what it was is remembered, so the app opens on a farm road with no
 * signal knowing what it is. It is checked again whenever the database can be
 * reached: a phone the office cut off stops working the moment it has signal.
 */

import { $ } from '../lib/dom.js';
import {
  auth, db, doc, getDoc, onAuthStateChanged, signOut, docData,
} from '../firebase.js';
import { deliveryAccountState, courierByCode } from '../data/delivery.js';
import { setActor } from '../data/movements.js';
import { closeSheets } from '../ui/overlay.js';
import { reset, redraw } from './frame.js';
import { startLive, stopLive } from './state.js';
import { me, setMe } from './session.js';
import { knownRole, rememberRole, seated, sit, stand, forgetSession } from './local.js';
import { retryWaiting } from './sync.js';
import { cleanPhoneCode } from '../lib/pin.js';
import { isCajaEmail } from '../lib/caja.js';
import { viewActivate, viewNoAccess } from './views/activate.js';
import { viewPin } from './views/pin.js';
import { viewHome } from './views/home.js';
import { today } from '../lib/dates.js';
import { t } from '../lib/i18n.js';

document.title = t('El Águila · Entregas');
$('#app').classList.add('ent');

// Lines for Movimientos carry the name of whoever is holding the phone.
setActor(() => me.name || '');

/* --- A code that came in the link ------------------------------------------------ */

/**
 * `entregas#activar=K7M2X9QD` — the link (or the QR) the office shows when it
 * activates a phone. Read once and taken out of the address: it is a key, and
 * it does not belong in the phone's history.
 */
function codeInLink() {
  const found = /[#&?]activar=([A-Za-z0-9-]+)/.exec(location.hash) || /[?&]activar=([A-Za-z0-9-]+)/.exec(location.search);
  if (!found) return '';
  try { history.replaceState(history.state, '', location.pathname); } catch { /* it stays; harmless */ }
  return cleanPhoneCode(found[1]);
}
// Used once. Handed to the activation screen at every sign-out, it activated
// the phone again by itself a second after somebody pressed «Desactivar este
// teléfono» — and with a code the office had removed, it brought «Esta cuenta
// no puede usar Entregas» straight back, with no way to the box for another.
let linked = codeInLink();

/* --- What kind of sign-in this is ---------------------------------------------------- */

/**
 * 'office', 'device', 'none' — or null when the database could not be asked.
 *
 * The office's «Solo cocina» accounts count as a device: they are for the
 * computers where the food is packed, and whoever sits at one is a person
 * with a PIN, not the manager.
 */
async function roleOf(email) {
  let staff;
  try {
    staff = docData(await getDoc(doc(db, 'staff', email)));
  } catch (error) {
    // Refused means "not staff"; unreachable means nobody can tell yet.
    if (error?.code !== 'permission-denied') return null;
    staff = null;
  }
  if (staff) return { mode: staff.role === 'cocina' ? 'device' : 'office', name: staff.name || '' };
  const listed = await deliveryAccountState(email);
  if (listed === 'yes') return { mode: 'device', name: '' };
  if (listed === 'unknown') return null;
  // 'refused': the database would not even say — its delivery rules are not
  // published yet, and no phone can be a delivery phone until they are.
  return { mode: 'none', name: '', rulesMissing: listed === 'refused' };
}

let entered = null;      // the mode the screens were last started for
let rulesMissing = false; // the database refused to say whether this is a delivery phone

function enter(mode) {
  if (entered === mode) return;
  entered = mode;
  closeSheets();

  if (mode === 'office' || mode === 'device') {
    startLive();
    retryWaiting();
    showInside();
    return;
  }
  stopLive();
  if (mode === 'none' || mode === 'unknown') {
    reset(viewNoAccess, {
      email: me.email,
      offline: mode === 'unknown',
      rulesMissing,
      onRetry: () => { entered = null; check(auth.currentUser); },
      onLeave: () => { forgetSession(); signOut(auth).catch(() => {}); },
    });
    return;
  }
  const code = linked;
  linked = '';
  reset(viewActivate, { code });
}

let atKeypad = false;     // the keypad is what is on the screen

/** Inside: the home screen — or, on a delivery phone nobody has opened today, the keypad. */
function showInside() {
  const home = () => { atKeypad = false; reset(viewHome, { onStand: showInside }); };
  if (me.office || seated(today())) { home(); return; }
  atKeypad = true;
  reset(viewPin, { onIn: home });
}

// The day turned with the screen on — a phone in its cradle, «Entregar» open,
// which keeps the screen awake. Whoever typed their PIN yesterday is not who
// delivers today: the keypad comes up, as it does for a phone taken out of a
// pocket. Without it the morning's stops were marked under nobody's name.
setInterval(() => {
  if (entered === 'device' && !atKeypad && !seated(today())) showInside();
}, 60 * 1000);

/** When the database was last asked what this phone is. */
let checkedAt = 0;
const CHECK_EVERY = 5 * 60 * 1000;

async function check(user) {
  if (!user) return;
  checkedAt = Date.now();
  const email = (user.email || '').trim().toLowerCase();
  const found = email ? await roleOf(email) : { mode: 'none', name: '' };
  // Signed out, or somebody else, while the answer was on its way.
  if (auth.currentUser?.uid !== user.uid) return;

  if (!found) {
    // Could not be asked. What it was last time stands; a phone never seen
    // before has to wait for signal.
    if (!knownRole(email)) enter('unknown');
    return;
  }
  const name = found.name || user.displayName || email;
  const renamed = name !== me.name && found.mode === 'office';
  rememberRole(email, found.mode === 'none' ? null : found.mode, name);
  setMe({ mode: found.mode, name });
  rulesMissing = !!found.rulesMissing;
  if (found.mode !== entered) { entered = null; enter(found.mode); } else if (renamed) redraw();
  if (found.mode === 'device') checkSeat();
}

/**
 * Whoever is holding the phone, checked against what the office says now.
 *
 * A PIN opens the app for the day, so the phone does not ask again at every
 * farm. But the office may change its mind during that day — another libreta,
 * the route no longer theirs to change, somebody who does not deliver any
 * more — and that has to reach a phone that is already open. With no signal
 * nothing can be asked, and whoever was sitting stays.
 */
async function checkSeat() {
  const who = seated(today());
  if (entered !== 'device' || !who?.code) return;
  let now;
  try { now = await courierByCode(who.code); } catch { return; }
  // Somebody else sat down, or the phone was signed out, while the answer came.
  if (entered !== 'device' || seated(today())?.code !== who.code) return;
  if (!now) {
    stand();
    closeSheets();
    showInside();
    return;
  }
  if (now.lineId !== who.lineId || now.canRoute !== who.canRoute || now.name !== who.name) {
    sit(now, today());
    closeSheets();
    showInside();
  }
}

onAuthStateChanged(auth, (user) => {
  entered = null;
  if (!user) {
    setMe({ user: null, email: '', mode: null, name: '' });
    enter('out');
    return;
  }
  const email = (user.email || '').trim().toLowerCase();
  // One of the store's cajas, on its own computer: this is not its app, and
  // the way out of here («Cerrar sesión») would close the caja. Sent home.
  if (isCajaEmail(email)) {
    location.replace('./caja.html');
    return;
  }
  const known = knownRole(email);
  setMe({ user, email, mode: known?.mode || null, name: known?.name || user.displayName || email });
  // What this phone was the last time it had signal, at once; the database's
  // word for it follows.
  if (known) enter(known.mode);
  check(user);
});

// Back in view after an hour in a pocket: a new day asks for the PIN again,
// and the database is asked again what this phone is — one the office cut
// off while it was asleep finds out now, not at its next restart.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (entered === 'device' && !seated(today())) showInside();
  retryWaiting();
  if (auth.currentUser && Date.now() - checkedAt > CHECK_EVERY) check(auth.currentUser);
});
