/**
 * Cajas — the store's tills, in the database.
 *
 * Four collections, and who writes each:
 *
 *   cajas/{id}          the office's record of a caja: its name, its PIN, what
 *                       it may do, which computer it is on. Only the office
 *                       reads it — this is where the PINs are.
 *   cajaKeys/{id}       what that caja's computer is given: the name, what it
 *                       may do, and a scramble of the PIN to compare against —
 *                       and of the number of each person who opens it with
 *                       their own (`people`). Written here, with the record.
 *   cajaAccounts/{email} which accounts are cajas. One per computer, written
 *                       when the manager sets it up; deleting it cuts that
 *                       computer off at once.
 *   cajaShifts/{id}     one shift of one caja, from the PIN to «Cerrar turno»:
 *                       when it opened, what was done, what it closed with.
 *
 * The two halves of this file are the two sides of that: what the office does
 * with its cajas, and what a caja's computer does with itself.
 */

import {
  db, auth, doc, collection, getDoc, getDocs, setDoc, updateDoc, onSnapshot, query, where, orderBy,
  limit as qLimit, writeBatch, runTransaction, serverTimestamp, arrayUnion, deleteField, docData, listData, saved,
  createAccount, signInWithEmailAndPassword, openAside,
} from '../firebase.js';
import {
  cajaLogin, cajaCheck, isCajaPin, cajaAbilities, autoLockOf, shiftReport, shiftTotals, journalLine,
  JOURNAL_MOST, msOf, cashiersFor, cajaPinHeld, cashiersMark, cashiersDue, noteSaid, sameNumberAs,
} from '../lib/caja.js';
import { newPhoneCode, pinDigits } from '../lib/pin.js';
import { today } from '../lib/dates.js';
import { t } from '../lib/i18n.js';

const cajasRef = () => collection(db, 'cajas');
const shiftsRef = () => collection(db, 'cajaShifts');
const receiptsRef = () => collection(db, 'receipts');
const keysRef = () => collection(db, 'cajaKeys');
/** The kitchen's users: the people, each with the number they type everywhere. */
const peopleRef = () => collection(db, 'packers');

const tidy = (text) => String(text || '').trim().replace(/\s+/g, ' ');
const sameName = (a, b) => tidy(a).toLowerCase() === tidy(b).toLowerCase();

/* === The office ================================================================== */

/**
 * A change that has to start from what the record says this instant.
 *
 * A sheet in the office is filled in from what the caja was when the sheet
 * was opened, and can stay open for a long time. In that time the caja's
 * computer can be changed for another, or its shift closed by its cashier —
 * and a write made from the sheet's old picture puts the old picture back:
 * the computer that had been cut off was a caja again, a shift already closed
 * and counted was closed a second time with the count thrown away. So these
 * read first and write after, as one thing.
 *
 * Which needs the database there to ask: with no internet nothing is saved,
 * and it is said in those words (see `runTransaction` in js/firebase.js).
 */
const fromNow = (work) => runTransaction(db, work);

/** Every caja, by name. */
export function watchCajas(onData, onError) {
  return onSnapshot(cajasRef(), (snap) => onData(listData(snap)
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'es', { numeric: true }))), onError);
}

/**
 * Registers a caja, or changes one.
 *
 * Everything is written out every time — each switch, each permission — so a
 * record never leans on a default somebody may change later. The key for its
 * computer goes in the same batch: there is no moment when the old PIN still
 * opens a caja whose record already has the new one.
 *
 * @param {object} caja  `{ id?, name, pin, active, autoLock, askFloat, askCount, can }`
 * @param {object[]} [others]  every other caja, to refuse a name already in use
 * @returns {Promise<string>} its id
 */
export async function saveCaja(caja, author, others = []) {
  const name = tidy(caja.name);
  const pin = pinDigits(caja.pin);
  if (!name) throw new Error(t('Escribe el nombre de la caja.'));
  if (name.length > 40) throw new Error(t('El nombre es muy largo: 40 letras a lo más.'));
  if (!isCajaPin(String(caja.pin ?? '').trim())) throw new Error(t('El PIN son de 4 a 8 números.'));
  if (others.some((one) => one.id !== caja.id && sameName(one.name, name))) {
    throw new Error(t('Ya hay una caja con ese nombre.'));
  }

  const ref = caja.id ? doc(db, 'cajas', caja.id) : doc(cajasRef());
  // Whoever opens the cajas with a number of their own: the computer is told
  // about them in the same key, so the key is whole whenever it is written.
  const people = listData(await getDocs(peopleRef()));
  const same = sameNumberAs(ref.id, pin, people);
  if (same) {
    throw new Error(t('Ese PIN es el de {name}. La caja necesita uno que no sea de nadie.', { name: same.name }));
  }
  const cashiers = cashiersFor(ref.id, people, pin);
  const hold = cajaPinHeld(ref.id, people, pin);
  const shared = {
    name,
    active: caja.active !== false,
    autoLock: autoLockOf(caja.autoLock),
    askFloat: caja.askFloat === true,
    askCount: caja.askCount === true,
    can: cajaAbilities(caja.can),
    updatedAt: serverTimestamp(),
  };

  await fromNow(async (tx) => {
    // The computer it is on *now* — not the one the sheet remembers. Writing
    // the name onto the remembered one made that entry again when it had been
    // deleted, and an entry is all it takes for an account to be a caja.
    let entry = null;
    if (caja.id) {
      const now = await tx.get(ref);
      if (!now.exists()) throw new Error(t('Esa caja ya no existe.'));
      const email = now.data().device?.email || '';
      if (email) {
        const at = doc(db, 'cajaAccounts', email);
        if ((await tx.get(at)).exists()) entry = at;
      }
    }
    tx.set(ref, {
      ...shared,
      pin,
      updatedByName: author?.name || '',
      ...(caja.id ? {} : { createdAt: serverTimestamp(), device: null }),
    }, { merge: true });
    // Whole, not merged: what the computer reads is exactly this.
    tx.set(doc(db, 'cajaKeys', ref.id), {
      ...shared,
      check: cajaCheck(ref.id, pin),
      len: pin.length,
      hold,
      people: cashiers,
    });
    // The name it carries on that computer's entry too, for whoever reads the list.
    if (entry) tx.update(entry, { cajaName: name });
  });
  return ref.id;
}

/* --- Who opens them --------------------------------------------------------------- */

/**
 * Which cajas' computers are not holding who opens them as it stands now:
 * `[{ id, list, hold, mark }]` — what each should be given.
 *
 * Read off the keys themselves, not off a note of what was last sent. A
 * window still running an older version of the panel writes a caja's key
 * whole, as it always did, and the people are gone from it; a number changed
 * from such a window never reaches the computers at all. No note of ours
 * would know of either.
 *
 * @param {object[]} cajas   the office's records
 * @param {object[]} people  the kitchen's users
 * @param {object[]} keys    the keys as they are (`cajaKeys`)
 */
export function cashiersBehind(cajas, people, keys) {
  const held = new Map((keys || []).map((key) => [key.id, key]));
  return (cajas || []).flatMap((caja) => {
    const key = held.get(caja.id);
    // No key, no computer to tell: a key is written whole, people and all,
    // whenever its caja is saved, and goes when its caja does.
    if (!key) return [];
    const list = cashiersFor(caja.id, people, caja.pin);
    const hold = cajaPinHeld(caja.id, people, caja.pin);
    const mark = cashiersMark(list, hold);
    return cashiersMark(key.people, key.hold === true) === mark ? [] : [{ id: caja.id, list, hold, mark }];
  });
}

/**
 * Tells the cajas' computers who opens them with a number of their own.
 *
 * Only the ones holding something else are written, and only that part of
 * their key: the rest — the caja's own number, its switches — is the caja's,
 * and is written whole when the caja is saved.
 *
 * @param {object} [known]  `{ cajas, people, keys }` as the caller already has
 *   them (each is read here when it is not given), and `only`: a Set of the
 *   cajas to tell, when not every one that is behind
 * @returns {Promise<number>} how many computers were told something new
 */
export async function publishCashiers({ cajas, people, keys, only } = {}) {
  const [allCajas, allPeople, allKeys] = await Promise.all([
    cajas || getDocs(cajasRef()).then(listData),
    people || getDocs(peopleRef()).then(listData),
    keys || getDocs(keysRef()).then(listData),
  ]);
  const behind = cashiersBehind(allCajas, allPeople, allKeys).filter((one) => !only || only.has(one.id));
  // One by one, and as a change to a key that is there: a caja removed this
  // instant takes its key with it — nothing is to be left behind in its
  // place — and the others are told all the same.
  await Promise.all(behind.map((one) => updateDoc(doc(db, 'cajaKeys', one.id), { people: one.list, hold: one.hold })
    .catch((error) => { if (error?.code !== 'not-found') throw error; })));
  return behind.length;
}

/** How long the three lists are given to arrive together before they are compared. */
const SETTLE = 300;

/**
 * Keeps the cajas' computers told, for as long as the office is open.
 *
 * A computer knows each person by a scramble of their number, and cannot read
 * the kitchen's users: it has to be told when somebody's name or number is
 * changed, when they stop working here, when they are registered for the
 * cajas or taken off them. This watches the three things that decide it — the
 * cajas, the users, and what the computers hold — and says it again whenever
 * they stop agreeing, whoever made the change and from which screen.
 *
 * Two cautions, because it writes by itself:
 *
 *   - It goes by what the database says, never by what this computer
 *     remembers of it. Acting on a remembered list would put an old number
 *     back for the moment it takes the real one to arrive.
 *   - It says the same thing to the same computer twice at most in five
 *     minutes (`cashiersDue`). Should another window ever keep undoing it,
 *     that is a write now and then — not a fight at the speed of the
 *     network, on a database with a daily allowance.
 *
 * @returns {Function} stops it
 */
export function startCashierPublisher() {
  let cajas = null;
  let people = null;
  let keys = null;
  let busy = false;
  let stopped = false;
  let timer = null;
  const said = new Map();     // caja id -> what it was told from here, and when (`noteSaid`)

  const look = (after) => {
    clearTimeout(timer);
    if (!stopped) timer = setTimeout(check, after);
  };

  async function check() {
    if (stopped || busy || !cajas || !people || !keys) return;
    const now = Date.now();
    const { due, again } = cashiersDue(cashiersBehind(cajas, people, keys), said, now);
    if (!due.length) {
      // Told twice a moment ago, and holding something else again: when its turn comes.
      if (again) look(Math.max(again, 1000));
      return;
    }
    for (const one of due) noteSaid(said, one, now);
    busy = true;
    try {
      await publishCashiers({ cajas, people, keys, only: new Set(due.map((one) => one.id)) });
    } catch { /* not said: the look below finds it still behind, and its turn comes again */ }
    busy = false;
    // Whatever changed while that was being written, and whoever is waiting.
    look(SETTLE);
  }

  // With the rules for the cajas not published yet there is nothing to keep,
  // and the Cajas screen is where that is said.
  const quiet = () => {};
  const hear = (keep) => (snap) => {
    if (snap.metadata.fromCache) return;
    keep(listData(snap));
    look(SETTLE);
  };
  const fresh = { includeMetadataChanges: true };
  const stops = [
    onSnapshot(cajasRef(), fresh, hear((rows) => { cajas = rows; }), quiet),
    onSnapshot(peopleRef(), fresh, hear((rows) => { people = rows; }), quiet),
    onSnapshot(keysRef(), fresh, hear((rows) => { keys = rows; }), quiet),
  ];
  return () => {
    stopped = true;
    clearTimeout(timer);
    stops.forEach((stop) => stop());
  };
}

/**
 * Says whether one of the kitchen's users opens the cajas with their own
 * number, and which — and tells the computers.
 *
 * @param {object} person   the user as stored (`id`, `pin`)
 * @param {object} how      `{ enabled, cajaIds }` — no cajas named is all of them
 */
export async function setPackerCaja(person, { enabled, cajaIds = [] }, author) {
  if (!person?.id) throw new Error(t('Escoge a la persona.'));
  const [cajas, people] = await Promise.all([
    getDocs(cajasRef()).then(listData),
    getDocs(peopleRef()).then(listData),
  ]);
  const stored = people.find((one) => one.id === person.id);
  if (!stored) throw new Error(t('Esa persona ya no existe.'));
  const ids = enabled ? [...new Set((cajaIds || []).map(String))].filter((id) => cajas.some((one) => one.id === id)) : [];
  if (enabled) {
    if (!isCajaPin(String(stored.pin ?? '').trim())) throw new Error(t('Su PIN son de 4 a 8 números.'));
    const taken = cajas.find((one) => (!ids.length || ids.includes(one.id)) && pinDigits(one.pin) === pinDigits(stored.pin));
    if (taken) {
      throw new Error(t('Ese PIN es el de {caja}. Cada persona tiene el suyo: escoge otro.', { caja: taken.name }));
    }
  }
  const caja = { enabled: !!enabled, cajaIds: ids };
  await setDoc(doc(db, 'packers', person.id), {
    caja,
    updatedAt: serverTimestamp(),
    updatedByName: author?.name || '',
  }, { merge: true });
  await publishCashiers({ cajas, people: people.map((one) => (one.id === person.id ? { ...one, caja } : one)) });
  return caja;
}

/**
 * Removes a caja: its record, its key, and the computer it was on.
 *
 * Its shifts stay — they are the record of money that came in — and keep the
 * name it had. One with a shift still open is not removed: close it first, so
 * what it took is on a report.
 */
export async function removeCaja(caja, openShifts = []) {
  if (openShifts.some((shift) => shift.cajaId === caja.id)) {
    throw new Error(t('Esta caja tiene un turno abierto. Ciérralo primero, para que lo cobrado quede en su reporte.'));
  }
  await fromNow(async (tx) => {
    // Whichever computer it is on at this moment is the one cut off with it.
    const now = await tx.get(doc(db, 'cajas', caja.id));
    const email = (now.exists() ? now.data().device?.email : '') || caja.device?.email || '';
    tx.delete(doc(db, 'cajas', caja.id));
    tx.delete(doc(db, 'cajaKeys', caja.id));
    if (email) tx.delete(doc(db, 'cajaAccounts', email));
    if (caja.device?.email && caja.device.email !== email) tx.delete(doc(db, 'cajaAccounts', caja.device.email));
  });
}

/* --- At a caja's door: the manager, on a connection of her own ------------------- */

/**
 * The manager signs in at a caja's door.
 *
 * Not on this page's own connection: on a second one that lives in memory
 * (`openAside`). Her account is never the one this computer is signed in
 * with, is never written to its disk, and is gone when the setup ends — and
 * the same goes for what she reads there.
 *
 * @returns {Promise<{ ok: true, who: string, aside: object } | { ok: false, kitchen: boolean }>}
 *   `ok: false` for an account that is not the office's (`kitchen` when it is
 *   one of the kitchen's). A wrong password, or no internet, is thrown.
 */
export async function openSetup(email, password) {
  const aside = openAside();
  try {
    const { user } = await signInWithEmailAndPassword(aside.auth, String(email || '').trim(), password);
    const key = String(user.email || '').trim().toLowerCase();
    let staff = null;
    try {
      staff = key ? docData(await getDoc(doc(aside.db, 'staff', key))) : null;
    } catch (error) {
      // Refused is "not staff"; anything else is the database not answering.
      if (error?.code !== 'permission-denied') throw error;
    }
    if (!staff || staff.role === 'cocina') {
      await aside.close();
      return { ok: false, kitchen: !!staff };
    }
    return { ok: true, who: staff.name || user.email || '', aside };
  } catch (error) {
    await aside.close();
    throw error;
  }
}

/**
 * The cajas, as the setup shows them: the name of each and whether it is on
 * a computer already. Never a PIN — what the screen is not handed, it cannot
 * leave lying around.
 */
export function watchCajasFor(aside, onData, onError) {
  return onSnapshot(collection(aside.db, 'cajas'), (snap) => onData(listData(snap)
    .map((one) => ({
      id: one.id,
      name: one.name || '',
      active: one.active !== false,
      device: one.device?.email ? { email: one.device.email } : null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'es', { numeric: true }))), onError);
}

/**
 * Turns the computer this is running on into `caja`.
 *
 * An account is made for the computer alone, put on the list of cajas, and
 * written on the caja's record — by the manager, on her own connection; a
 * computer the caja was on before is cut off in the same batch, so one caja
 * is never two computers. Then this page signs in as the computer's account,
 * which is the only sign-in it ever keeps.
 *
 * In that order on purpose. The account first: one that is on no list opens
 * nothing, so an interruption there leaves nothing behind that matters. The
 * list next. The sign-in last, when everything it will ask for is there.
 *
 * @param {object} aside   the manager's connection, from `openSetup`
 * @returns {Promise<string>} the computer's address
 */
export async function linkThisComputer(aside, caja, author) {
  const login = cajaLogin(newPhoneCode());
  await createAccount(login.email, login.password);

  const batch = writeBatch(aside.db);
  batch.set(doc(aside.db, 'cajaAccounts', login.email), {
    email: login.email,
    cajaId: caja.id,
    cajaName: caja.name || '',
    addedByName: author?.name || '',
    addedAt: serverTimestamp(),
  });
  batch.set(doc(aside.db, 'cajas', caja.id), {
    device: { email: login.email, byName: author?.name || '', at: serverTimestamp() },
    updatedAt: serverTimestamp(),
  }, { merge: true });
  if (caja.device?.email && caja.device.email !== login.email) {
    batch.delete(doc(aside.db, 'cajaAccounts', caja.device.email));
  }
  // Waited for: until the database has it, the computer's account is nobody.
  await batch.commit();

  await signInWithEmailAndPassword(auth, login.email, login.password);
  return login.email;
}

/** Cuts a caja's computer off: from the next thing it asks, it is nobody. */
export async function unlinkComputer(caja) {
  await fromNow(async (tx) => {
    // The computer it is on now, which may not be the one the sheet was
    // opened with: cutting off only the remembered one left the new one a
    // working caja while the office showed none.
    const ref = doc(db, 'cajas', caja.id);
    const now = await tx.get(ref);
    if (!now.exists()) throw new Error(t('Esa caja ya no existe.'));
    const email = now.data().device?.email || '';
    if (email) tx.delete(doc(db, 'cajaAccounts', email));
    if (caja.device?.email && caja.device.email !== email) tx.delete(doc(db, 'cajaAccounts', caja.device.email));
    tx.update(ref, { device: null, updatedAt: serverTimestamp() });
  });
}

/** The shifts that are open right now, on every caja. */
export function watchOpenShifts(onData, onError) {
  return onSnapshot(query(shiftsRef(), where('status', '==', 'open')),
    (snap) => onData(listData(snap).sort(byOpened)), onError);
}

/** The most recent shifts of every caja, newest first: the cortes. */
export function watchShifts(onData, onError, count = 60) {
  return onSnapshot(query(shiftsRef(), orderBy('openedMs', 'desc'), qLimit(count)),
    (snap) => onData(listData(snap)), onError);
}

/** Every receipt that carries a shift: its payments, and what cancelled any. */
export async function shiftReceipts(shiftId) {
  return listData(await getDocs(query(receiptsRef(), where('shiftId', '==', shiftId)))).sort(byTimeDesc);
}

export function watchShiftReceipts(shiftId, onData, onError) {
  return onSnapshot(query(receiptsRef(), where('shiftId', '==', shiftId)),
    (snap) => onData(listData(snap).sort(byTimeDesc)), onError);
}

/**
 * Closes a shift from the office — one somebody went home without closing.
 *
 * Added up from its receipts as they are now, and marked as closed by the
 * office, with no cash counted: nobody was at the drawer.
 */
export async function closeShiftFromOffice(shift, author) {
  const receipts = await shiftReceipts(shift.id);
  const ref = doc(db, 'cajaShifts', shift.id);
  await fromNow(async (tx) => {
    // Only one that is still open. The sheet this is pressed on shows the
    // shift as it was when it was opened; closed since by its own cashier,
    // with the drawer counted, it must not be closed again over that.
    const now = await tx.get(ref);
    if (!now.exists()) throw new Error(t('Ese turno ya no existe.'));
    const fresh = { id: now.id, ...now.data() };
    if (fresh.status !== 'open') throw new Error(t('Ese turno ya estaba cerrado: lo cerró su caja. No se cambió nada.'));
    const closedMs = Date.now();
    const report = shiftReport({ ...fresh, closedMs }, receipts);
    tx.update(ref, {
      status: 'closed',
      closedAt: serverTimestamp(),
      closedMs,
      closedBy: 'office',
      closedByName: author?.name || '',
      counted: null,
      totals: shiftTotals(report),
    });
  });
}

/** Whether a refusal means the rules for the cajas are not published yet. */
export const cajasRefused = (error) => error?.code === 'permission-denied';

/* === A caja's computer =========================================================== */

/**
 * What the account signed in here is, as a caja.
 *
 * @returns {Promise<{ state: 'yes'|'no'|'refused'|'unknown', cajaId?: string, cajaName?: string }>}
 *   'refused' is the database declining to say — an account may always look
 *   itself up, so that only happens while the rules for the cajas have not
 *   been published; 'unknown' is no internet and nothing saved to go by.
 */
export async function cajaAccountOf(email) {
  const key = String(email || '').trim().toLowerCase();
  if (!key) return { state: 'no' };
  try {
    const found = docData(await getDoc(doc(db, 'cajaAccounts', key)));
    return found?.cajaId
      ? { state: 'yes', cajaId: String(found.cajaId), cajaName: String(found.cajaName || '') }
      : { state: 'no' };
  } catch (error) {
    return { state: error?.code === 'permission-denied' ? 'refused' : 'unknown' };
  }
}

/** The computer's own key, live: a new PIN or a switch reaches it at once. */
export function watchCajaKey(cajaId, onData, onError) {
  return onSnapshot(doc(db, 'cajaKeys', cajaId), (snap) => onData(docData(snap)), onError);
}

/**
 * The shift open on a caja, or null.
 *
 * The oldest, if there were ever two (two windows opened in the same second):
 * it is closed first and the other one is then found here, so nothing is left
 * open behind anybody's back.
 */
export function watchOpenShift(cajaId, onData, onError) {
  return onSnapshot(query(shiftsRef(), where('cajaId', '==', cajaId), where('status', '==', 'open')),
    (snap) => onData(listData(snap).sort(byOpened)[0] || null), onError);
}

/**
 * Opens a shift.
 *
 * Its id is made here and the document is written without waiting for the
 * internet: the till opens at once, also on a morning when the connection is
 * late, and the receipts taken meanwhile already carry the id.
 *
 * @param {object} caja  `{ id, name }`
 * @param {number|null} float  what the drawer starts with, or null when not asked
 * @param {object|null} [who]  `{ id, name }` of whoever typed their own number
 */
export function openShift(caja, float = null, who = null) {
  const ref = doc(shiftsRef());
  const openedMs = Date.now();
  const by = String(who?.name || '').trim();
  const shift = {
    cajaId: caja.id,
    cajaName: caja.name || '',
    status: 'open',
    day: today(),
    openedMs,
    float: float == null ? null : Math.max(0, Math.round(Number(float) * 100) / 100),
    log: [journalLine({ k: 'open', ms: openedMs, by })],
    // Whose number opened it, when it was a person's and not the caja's own.
    ...(by ? { openedByName: by, openedById: String(who.id || '') } : {}),
  };
  setDoc(ref, { ...shift, openedAt: serverTimestamp() }).catch(() => {});
  return { id: ref.id, ...shift };
}

/** One line on an open shift's journal. Never throws, never waited for. */
export function noteShift(shift, entry) {
  if (!shift?.id || (shift.log?.length || 0) >= JOURNAL_MOST) return;
  updateDoc(doc(db, 'cajaShifts', shift.id), { log: arrayUnion(journalLine(entry)) }).catch(() => {});
}

/**
 * Locked, and unlocked: written on the shift, so its report can say how many
 * times and for how long, and the office can see a caja that is resting.
 */
export function lockShift(shift, who = null) {
  if (!shift?.id) return 0;
  const ms = Date.now();
  updateDoc(doc(db, 'cajaShifts', shift.id), {
    lockedMs: ms, log: arrayUnion(journalLine({ k: 'lock', ms, by: who?.name })),
  }).catch(() => {});
  return ms;
}

export function unlockShift(shift, who = null) {
  if (!shift?.id) return;
  updateDoc(doc(db, 'cajaShifts', shift.id), {
    lockedMs: deleteField(), log: arrayUnion(journalLine({ k: 'unlock', ms: Date.now(), by: who?.name })),
  }).catch(() => {});
}

/** One shift, read once — for printing a corte again. */
export const getShift = async (id) => docData(await getDoc(doc(db, 'cajaShifts', id)));

/**
 * Closes a shift, keeping the figures of its report on it.
 *
 * @param {object} shift
 * @param {object[]} receipts  every receipt of the shift, as the screen has them
 * @param {number|null} counted  the cash somebody counted in the drawer, or null
 * @param {object|null} [who]  `{ id, name }` of whoever is at the counter with their own number
 * @returns {Promise<object>} the shift as it was closed
 */
export async function closeShift(shift, receipts, counted = null, who = null) {
  const closedMs = Date.now();
  const by = String(who?.name || '').trim();
  const closed = {
    ...shift,
    status: 'closed',
    closedMs,
    counted: counted == null ? null : Math.max(0, Math.round(Number(counted) * 100) / 100),
    closedBy: 'caja',
    ...(by ? { closedByName: by } : {}),
  };
  closed.log = [...(shift.log || []), journalLine({ k: 'close', ms: closedMs, by })];
  const report = shiftReport(closed, receipts);
  closed.totals = shiftTotals(report);
  await saved(updateDoc(doc(db, 'cajaShifts', shift.id), {
    status: 'closed',
    closedAt: serverTimestamp(),
    closedMs,
    closedBy: 'caja',
    ...(by ? { closedByName: by } : {}),
    counted: closed.counted,
    totals: closed.totals,
    log: arrayUnion(closed.log[closed.log.length - 1]),
    // Set while it was locked, and of no use to a shift that is over.
    lockedMs: deleteField(),
  }));
  return closed;
}

const byOpened = (a, b) => (Number(a.openedMs) || 0) - (Number(b.openedMs) || 0);
const byTimeDesc = (a, b) => msOf(b.at) - msOf(a.at);
