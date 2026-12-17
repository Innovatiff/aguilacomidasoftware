/**
 * Entregas, in Firestore.
 *
 * Read from two very different places: the office's panel, signed in as
 * staff, and a delivery phone, signed in with an account that opens this and
 * nothing else (see `isDelivery()` in firestore.rules). So every write here is
 * shaped to pass as the *phone* — the narrower of the two — and the office
 * simply passes too.
 *
 * Where each thing lives:
 *
 *   `farms/{id}.geo`      the point of each location, on its farm: where the
 *                         house is belongs to the house, whichever libreta
 *                         carries its food this month.
 *   `routes/{lineId}`     the order a libreta's stops are driven in.
 *   `routes/base`         where the vans leave from: the kitchen's own point.
 *   `routeRuns/{id}`      one ride along a route, written stop by stop.
 *   `deliveryDays/{id}`   one libreta's delivery on one day: what the kitchen
 *                         counted for each stop, and what the driver did.
 *   `deliveryDays/ahead_{lineId}`  what that libreta carries on the days that
 *                         follow, as far as the kitchen can tell today: the
 *                         totals only. It is how a phone knows that nothing
 *                         goes out on a Sunday, and what goes out on Monday.
 *   `placeNotes/{stop}`   what the drivers wrote for one another about a stop.
 *   `roadLegs/{from>to}`  the road between two places, as a van drove it.
 *   `couriers/{code}`     who may deliver, published under a scramble of
 *                         their PIN (the PINs themselves stay in `packers`).
 *   `deliveryAccounts/…`  which accounts are delivery phones.
 *
 * Writes come back as promises that are **not** awaited to the server here:
 * out on a farm road there is often no signal, Firestore keeps the change on
 * the phone and sends it later, and a screen waiting for that would freeze on
 * the one tap that matters. Callers bound the wait with `saved()` or watch the
 * promise themselves.
 */

import {
  db, doc, collection, getDoc, setDoc, updateDoc, deleteDoc, onSnapshot,
  serverTimestamp, arrayUnion, deleteField, FieldPath, writeBatch,
  docData, listData, createAccount,
} from '../firebase.js';
import {
  geoKey, pointFrom, isPoint, NOTE_MAX, encodePolyline, legId,
} from '../lib/route.js';
import { placeKey } from '../lib/packing.js';
import { courierCode, newPhoneCode, phoneLogin } from '../lib/pin.js';
import { emptyFarm, newLocationId } from './farms.js';
import { logMovement } from './movements.js';
import { t, inSpanish } from '../lib/i18n.js';

const tidy = (text) => String(text ?? '').trim().replace(/\s+/g, ' ');
const sameLabel = (a, b) => tidy(a).toLowerCase() === tidy(b).toLowerCase();

/* --- The route ---------------------------------------------------------------- */

const routeRef = (lineId) => doc(db, 'routes', lineId);
const baseRef = () => doc(db, 'routes', 'base');

/** One libreta's route, live. `null` until somebody saves one. */
export function watchRoute(lineId, onData, onError) {
  return onSnapshot(routeRef(lineId), (snap) => onData(docData(snap)), onError);
}

/** Where the vans leave from, live: `{ kitchen: point }` or null. */
export function watchBase(onData, onError) {
  return onSnapshot(baseRef(), (snap) => onData(docData(snap)), onError);
}

/**
 * Saves part of a route — its order, usually.
 *
 * Merged, so saving the order does not forget whether the van comes back to
 * the kitchen, and the other way round. Lists (`order`, `extra`) are replaced
 * whole, which is what an order is.
 *
 * @param {string} lineId
 * @param {object} patch   any of `{ order, extra, roundTrip, recorded, optimized }`
 * @param {object} [author] `{ name }`
 * @returns {Promise<void>} settles when the server has it
 */
export function saveRoute(lineId, patch, author) {
  return setDoc(routeRef(lineId), {
    lineId,
    ...patch,
    updatedAt: serverTimestamp(),
    updatedByName: author?.name || '',
  }, { merge: true });
}

/** Puts one more place on a route that its libreta does not pack (yet). */
export function addRouteStop(lineId, key, author) {
  return setDoc(routeRef(lineId), {
    lineId,
    extra: arrayUnion(key),
    updatedAt: serverTimestamp(),
    updatedByName: author?.name || '',
  }, { merge: true });
}

/** Where the vans leave from: the kitchen, as read standing at its door. */
export function saveKitchen(fix, author) {
  const point = pointFrom(fix, author?.name);
  if (!point) return Promise.reject(new Error(t('No se pudo leer la ubicación de este teléfono.')));
  return setDoc(baseRef(), { kitchen: point, updatedAt: serverTimestamp() }, { merge: true });
}

/* --- The point of a place -------------------------------------------------------- */

/** Lines for Movimientos are Spanish whatever this screen reads. */
const note = (text, farm, by) => logMovement({
  kind: 'entrega', text: inSpanish(() => text), farmId: farm?.id || '', farmName: farm?.name || '', by: by || '',
});

/**
 * Saves where a location is.
 *
 * One field of the farm, and only that one: `geo.<location>`. Written as a
 * path, not as the farm with its point changed, so two phones saving two
 * houses of the same farm in the same minute do not undo each other — and so
 * it passes the rule that lets a delivery phone write a point and nothing else.
 *
 * @param {object} farm
 * @param {object} place   `{ id, name }` — id '' for the farm's "sin ubicación"
 * @param {object} fix     `{ lat, lng, acc, at }` from the phone
 * @param {object} [author] `{ name }`
 */
export function savePoint(farm, place, fix, author) {
  const point = pointFrom(fix, author?.name);
  if (!farm?.id || !point) return Promise.reject(new Error(t('No se pudo leer la ubicación de este teléfono.')));
  const key = geoKey(place?.id);
  const had = isPoint(farm.geo?.[key]);
  const write = updateDoc(doc(db, 'farms', farm.id), new FieldPath('geo', key), point);
  note(`Entregas: ubicación ${had ? 'corregida' : 'guardada'} — ${farm.name} · ${place?.name || ''} (±${point.acc} m)`,
    farm, author?.name);
  return write;
}

/** Forgets a point taken in the wrong place. The office's to do. */
export function clearPoint(farm, place, author) {
  const write = updateDoc(doc(db, 'farms', farm.id), new FieldPath('geo', geoKey(place?.id)), deleteField());
  note(`Entregas: ubicación borrada — ${farm.name} · ${place?.name || ''}`, farm, author?.name);
  return write;
}

/**
 * A location nobody had written down, added from where the van is standing.
 *
 * Added to the end of the farm's list by the database itself (`arrayUnion`),
 * not by sending the list back with one more on it: a phone that has been out
 * of signal all morning holds an old copy of that list, and sending it back
 * would erase a house the kitchen added meanwhile.
 *
 * @returns {{ place: {id:string,name:string}, key: string, write: Promise<void> }}
 */
export function addRoadPlace(farm, name, fix, author) {
  const label = tidy(name);
  if (!farm?.id) throw new Error(t('Escoge la farma.'));
  if (!label) throw new Error(t('Escribe el nombre de la ubicación.'));
  if (label.length > 80) throw new Error(t('Ese nombre es demasiado largo.'));
  if ((farm.locations || []).some((one) => sameLabel(one.name, label))) {
    throw new Error(t('{farm} ya tiene una ubicación que se llama {name}.', { farm: farm.name, name: label }));
  }
  const place = { id: newLocationId(), name: label };
  const point = pointFrom(fix, author?.name);
  const write = updateDoc(doc(db, 'farms', farm.id),
    'locations', arrayUnion(place),
    'updatedAt', serverTimestamp(),
    ...(point ? [new FieldPath('geo', place.id), point] : []));
  note(`Entregas: ubicación nueva — ${farm.name} · ${label}${point ? ` (±${point.acc} m)` : ''}`, farm, author?.name);
  return { place, key: placeKey(farm.id, place.id), write };
}

/**
 * A farm nobody had registered, written down from the road: a name, the
 * location the van is at, and its point. Everything else a farm has — who to
 * call, its hours, how its people pay — starts at the kitchen's defaults and
 * is completed from the panel, exactly as with the kitchen's own «Nueva farma».
 *
 * @returns {{ farm: object, place: object, key: string, write: Promise<void> }}
 */
export function createRoadFarm({ name, placeName }, fix, author, farms = []) {
  const farmName = tidy(name);
  const label = tidy(placeName);
  if (!farmName) throw new Error(t('Escribe el nombre de la farma.'));
  if (!label) throw new Error(t('Escribe el nombre de la ubicación.'));
  if (farmName.length > 80 || label.length > 80) throw new Error(t('Ese nombre es demasiado largo.'));
  const twin = farms.find((one) => sameLabel(one.name, farmName));
  if (twin) throw new Error(t('Ya hay una farma que se llama {name}. Escógela de la lista y agrégale la ubicación.', { name: twin.name }));

  const ref = doc(collection(db, 'farms'));
  const place = { id: newLocationId(), name: label };
  const point = pointFrom(fix, author?.name);
  const record = {
    ...emptyFarm(),
    name: farmName,
    locations: [place],
    ...(point ? { geo: { [place.id]: point } } : {}),
    // So the office can tell it from one it registered itself, and complete it.
    fromDelivery: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: author?.uid || null,
    createdByName: author?.name || '',
  };
  const write = setDoc(ref, record);
  const farm = { id: ref.id, ...record };
  note(`Entregas: farma nueva — ${farmName} · ${label}`, farm, author?.name);
  return { farm, place, key: placeKey(ref.id, place.id), write };
}

/* --- A ride along a route ---------------------------------------------------------- */

/** An id made on the phone, so a ride begun without signal already has its name. */
export const newRunId = (day, lineId) =>
  `${day}_${lineId}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/**
 * Writes a ride down as it stands — the whole of it, every time.
 *
 * The phone keeps the ride itself (js/entregas/local.js) and this is its copy
 * for the office: sending all of it again after each stop means a copy that
 * missed a write is put right by the next one, with nothing to reconcile.
 */
export function saveRun(run) {
  return setDoc(doc(db, 'routeRuns', run.id), {
    lineId: run.lineId,
    lineName: run.lineName || '',
    day: run.day,
    by: run.by || '',
    startedAt: run.startedAt || null,
    finishedAt: run.finishedAt || null,
    kitchen: run.kitchen || null,
    points: run.points || [],
    updatedAt: serverTimestamp(),
  }, { merge: true });
}

/* --- One day's delivery ---------------------------------------------------------------- */

export const dayId = (day, lineId) => `${day}_${lineId}`;
const dayRef = (day, lineId) => doc(db, 'deliveryDays', dayId(day, lineId));

/*
 * A listener for whoever is about to *write* over what it hears. Asked with
 * `{ fresh: true }` it also says, as a second word, whether the answer came
 * from the database itself or only from what this computer remembers of it —
 * and says so again when that changes, even if the record did not. A computer
 * starting up with no internet remembers yesterday; a count written over
 * "there is nothing published yet" on that memory's word lands on top of the
 * real one the moment the internet comes back.
 */
const heard = (ref, onData, onError, { fresh = false } = {}) => (fresh
  ? onSnapshot(ref, { includeMetadataChanges: true },
      (snap) => onData(docData(snap), !snap.metadata.fromCache), onError)
  : onSnapshot(ref, (snap) => onData(docData(snap)), onError));

/**
 * One libreta's delivery today, live: the kitchen's count and what was handed over.
 *
 * @param {object} [how]  `{ fresh: true }`: `onData(found, fromTheDatabase)` — see `heard`
 */
export function watchDay(day, lineId, onData, onError, how) {
  return heard(dayRef(day, lineId), onData, onError, how);
}

/**
 * What the kitchen counted for each stop, published for the driver.
 *
 * Only its own half of the day: the count and when it was taken. Named field
 * by field so the stops are *replaced* — merged, a house that had people at
 * six and none at seven would stay on the driver's list with the six o'clock
 * number — and so nothing the driver has written is touched.
 */
export function publishLoad(day, line, {
  load, totals, notes = {}, unplaced = [],
}, by = '') {
  return setDoc(dayRef(day, line.id), {
    date: day,
    lineId: line.id,
    lineName: line.name || '',
    load,
    totals,
    // What the office wrote for the people of each stop (see `stopLoads`).
    // Replaced whole with the count: a note taken out of somebody's file at
    // nine must not still be on the driver's screen at ten.
    notes,
    // Who has food today and is in no libreta, and so on no van's list (`unplacedOn`).
    unplaced,
    loadAt: Date.now(),
    loadBy: String(by || ''),
  }, { mergeFields: ['date', 'lineId', 'lineName', 'load', 'totals', 'notes', 'unplaced', 'loadAt', 'loadBy'] });
}

/** The driver's half: who is taking this libreta out, and since when. */
export function startDelivery(day, line, courier) {
  return setDoc(dayRef(day, line.id), {
    date: day,
    lineId: line.id,
    lineName: line.name || '',
    courier: { name: courier?.name || '', packerId: courier?.packerId || '' },
    startedAt: Date.now(),
    updatedAt: Date.now(),
  }, { merge: true });
}

/**
 * A stop handed over.
 *
 * The time is the phone's, taken at the tap — not the server's, which on a
 * farm road could be an hour later, when the signal comes back.
 *
 * @param {object} [where]  the phone's position at that moment, when it has one
 */
export function markDelivered(day, line, key, by, where = null) {
  const point = where ? pointFrom(where) : null;
  return setDoc(dayRef(day, line.id), {
    date: day,
    lineId: line.id,
    lineName: line.name || '',
    done: {
      [key]: {
        at: Date.now(),
        by: String(by || ''),
        ...(point ? { lat: point.lat, lng: point.lng, acc: point.acc } : {}),
      },
    },
    updatedAt: Date.now(),
  }, { merge: true });
}

/**
 * Where the phone was when a stop was handed over, added once the GPS answers.
 * Merged into the mark already there: the time of the tap stays the time.
 */
export function noteDeliveredAt(day, line, key, where) {
  const point = pointFrom(where);
  if (!point) return Promise.resolve();
  return setDoc(dayRef(day, line.id), {
    date: day,
    lineId: line.id,
    lineName: line.name || '',
    done: { [key]: { lat: point.lat, lng: point.lng, acc: point.acc } },
  }, { merge: true });
}

/** Takes that back: pressed on the wrong house. */
export function unmarkDelivered(day, line, key) {
  return updateDoc(dayRef(day, line.id), new FieldPath('done', key), deleteField(), 'updatedAt', Date.now());
}

export function finishDelivery(day, line) {
  return setDoc(dayRef(day, line.id), {
    date: day, lineId: line.id, lineName: line.name || '', finishedAt: Date.now(), updatedAt: Date.now(),
  }, { merge: true });
}

/* --- The days ahead --------------------------------------------------------------------- */

/*
 * Kept with the days, under a name no day can have, so the rules that already
 * guard them guard this too: the office and the kitchen write it, a delivery
 * phone may look at it and cannot change what it says.
 */
const aheadRef = (lineId) => doc(db, 'deliveryDays', `ahead_${lineId}`);

/**
 * What one libreta carries on the coming days, live: `{ from, days }` or null.
 *
 * @param {object} [how]  `{ fresh: true }`: `onData(found, fromTheDatabase)` — see `heard`
 */
export function watchAhead(lineId, onData, onError, how) {
  return heard(aheadRef(lineId), onData, onError, how);
}

/**
 * The coming days of one libreta, published for the phones.
 *
 * Written whole: a day that has gone by is not left behind in it.
 *
 * @param {object} line
 * @param {object} ahead  `{ from, days }` — the day it was worked out on, and
 *   the totals of each day after it (`loadsAhead` in js/lib/route.js)
 */
export function publishAhead(line, { from, days }, by = '') {
  return setDoc(aheadRef(line.id), {
    kind: 'ahead',
    lineId: line.id,
    lineName: line.name || '',
    from,
    days,
    at: Date.now(),
    by: String(by || ''),
  });
}

/* --- Notes about a stop, between drivers ------------------------------------------------ */

const notesRef = () => collection(db, 'placeNotes');

/**
 * Every stop's quick note, live: `{ [stopKey]: { text, at, by } }`.
 *
 * All of them in one listener: there is one short document per stop that has
 * a note, and a route is a dozen stops.
 */
export function watchPlaceNotes(onData, onError) {
  return onSnapshot(notesRef(), (snap) => {
    const out = {};
    snap.forEach((one) => {
      const found = one.data();
      const text = String(found.text || '').trim();
      if (text) out[one.id] = { text, at: Number(found.at) || 0, by: String(found.by || '') };
    });
    onData(out);
  }, onError);
}

/** A quick note as it is kept: one paragraph, no longer than a note should be. */
export const cleanPlaceNote = (text) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, NOTE_MAX);

/**
 * Writes what the drivers should know about a stop — or, with nothing
 * written, takes the note away.
 *
 * The whole note, every time, under the stop's own name: the last one to
 * write is what stays, with who and when.
 *
 * @param {object} stop    `{ key, farm, place }`
 * @param {string} text
 * @param {object} [author] `{ name }`
 */
export function savePlaceNote(stop, text, author) {
  const clean = cleanPlaceNote(text);
  if (!stop?.key) return Promise.reject(new Error(t('Escoge la parada.')));
  if (!clean) return deleteDoc(doc(db, 'placeNotes', stop.key));
  return setDoc(doc(db, 'placeNotes', stop.key), {
    key: stop.key,
    farmId: stop.farm?.id || '',
    locationId: stop.place?.id || '',
    text: clean,
    at: Date.now(),
    by: author?.name || '',
    updatedAt: serverTimestamp(),
  });
}

/* --- The road, learned by driving it ---------------------------------------------------- */

/**
 * Every road a van has driven between two places, live:
 * `{ [legId]: { from, to, line, m, s, at, by } }` — `line` is the path as
 * short text (`encodePolyline(path, 5)`).
 *
 * One listener over all of them: a road is a kilobyte or two, there is one
 * per pair of neighbouring stops, and after the first read the phone keeps
 * them — which is what puts the line on the map where there is no signal.
 */
export function watchRoadLegs(onData, onError) {
  return onSnapshot(collection(db, 'roadLegs'), (snap) => {
    const out = {};
    snap.forEach((one) => { out[one.id] = one.data(); });
    onData(out);
  }, onError);
}

/**
 * Writes down the road just driven from one place to the next.
 *
 * @param {object} leg     `{ from, to, path, m, s }` — the two places' keys and what `trailLeg` made
 * @param {object} [author] `{ name }`
 * @param {string} [day]
 */
export function saveRoadLeg(leg, author, day = '') {
  const line = encodePolyline(leg.path, 5);
  if (!leg?.from || !leg?.to || !line || line.length > 20000) return Promise.resolve();
  return setDoc(doc(db, 'roadLegs', legId(leg.from, leg.to)), {
    from: leg.from,
    to: leg.to,
    line,
    m: Math.round(Number(leg.m) || 0),
    s: Math.round(Number(leg.s) || 0),
    at: Date.now(),
    by: author?.name || '',
    day: String(day || ''),
    updatedAt: serverTimestamp(),
  });
}

/* --- Who may deliver ---------------------------------------------------------------- */

/**
 * The courier whose PIN this is, or null.
 *
 * Asked for by the scramble of what was typed — the only way a phone can ask.
 * Throws when it cannot tell (no signal and never seen on this phone), which
 * is a different thing from "nobody has that number".
 */
export const findCourier = async (pin) => courierByCode(courierCode(pin));

/**
 * The courier published under a code, as the office has them *now* — or null
 * when there is nobody there (never was, or the office withdrew them).
 *
 * The phone asks again with the code of whoever is holding it each time it
 * opens: a libreta the office changed, a permission it took away, somebody
 * who no longer delivers — the phone finds out then, not the next morning.
 */
export async function courierByCode(code) {
  if (!code) return null;
  const snap = await getDoc(doc(db, 'couriers', String(code)));
  if (!snap.exists()) return null;
  const found = snap.data();
  return {
    code: String(code),
    packerId: found.packerId || '',
    name: found.name || '',
    lineId: found.lineId || '',
    canRoute: found.canRoute === true,
  };
}

/** What a kitchen user is as a courier, or null when they do not deliver. */
export function courierOf(packer) {
  const delivery = packer?.delivery;
  if (!packer || packer.active === false || !delivery?.enabled || !delivery.lineId) return null;
  const code = courierCode(packer.pin);
  return code ? {
    code, packerId: packer.id, name: packer.name || '', lineId: delivery.lineId, canRoute: delivery.canRoute === true,
  } : null;
}

/**
 * Publishes one kitchen user for the phones — or withdraws them.
 *
 * Called after anything about that user changes: their PIN (the scramble
 * changes with it, so the old entry has to go), their name, whether they are
 * active, their libreta. One batch, so there is never a moment with both the
 * old number and the new one opening the app.
 *
 * @param {object} packer  the user as stored now, with `delivery`
 * @returns {Promise<string>} the code they are published under, or ''
 */
export async function syncCourier(packer) {
  if (!packer?.id) return '';
  const want = courierOf(packer);
  const had = String(packer.delivery?.code || '');
  if (!want && !had) return '';

  const batch = writeBatch(db);
  if (had && had !== want?.code) batch.delete(doc(db, 'couriers', had));
  if (want) {
    batch.set(doc(db, 'couriers', want.code), {
      packerId: want.packerId, name: want.name, lineId: want.lineId, canRoute: want.canRoute,
      updatedAt: serverTimestamp(),
    });
  }
  if (had !== (want?.code || '')) {
    batch.update(doc(db, 'packers', packer.id), { 'delivery.code': want?.code || '' });
  }
  await batch.commit();
  return want?.code || '';
}

/**
 * Says whether a kitchen user delivers, which libreta, and whether they may
 * change the route — and publishes it to the phones.
 */
export async function setPackerDelivery(packer, { enabled, lineId, canRoute }, author) {
  if (!packer?.id) throw new Error(t('Escoge a la persona.'));
  if (enabled && !lineId) throw new Error(t('Escoge la libreta que va a entregar.'));
  const delivery = {
    enabled: !!enabled,
    lineId: enabled ? String(lineId) : '',
    canRoute: !!enabled && !!canRoute,
    code: String(packer.delivery?.code || ''),
  };
  await setDoc(doc(db, 'packers', packer.id), {
    delivery,
    updatedAt: serverTimestamp(),
    updatedByName: author?.name || '',
  }, { merge: true });
  return syncCourier({ ...packer, delivery });
}

/* --- Which accounts are delivery phones ------------------------------------------------- */

const phonesRef = () => collection(db, 'deliveryAccounts');

export function watchPhones(onData, onError) {
  return onSnapshot(phonesRef(), (snap) => onData(listData(snap)
    .sort((a, b) => String(a.label || '').localeCompare(String(b.label || ''), 'es'))), onError);
}

/**
 * Whether the account signed in here is on the delivery list.
 *
 * @returns {Promise<'yes'|'no'|'refused'|'unknown'>} 'refused' is the database
 *   declining to say — an account may always look itself up, so that only
 *   happens while the delivery rules have not been published; 'unknown' is no
 *   signal and nothing saved to go by.
 */
export async function deliveryAccountState(email) {
  if (!email) return 'no';
  try {
    const found = await getDoc(doc(db, 'deliveryAccounts', String(email).trim().toLowerCase()));
    return found.exists() ? 'yes' : 'no';
  } catch (error) {
    return error?.code === 'permission-denied' ? 'refused' : 'unknown';
  }
}

/**
 * Makes a new activation code for one phone.
 *
 * The entry on the list first, then the account: an account that is on no
 * list opens nothing, so the order that can be interrupted safely is this
 * one. `account` on the entry says how far it got — the panel offers to try
 * again, or shows what to create by hand in Firebase, when it reads 'missing'.
 *
 * @returns {Promise<{ code: string, email: string, account: 'ready'|'missing', error?: Error }>}
 */
export async function activatePhone(label, author) {
  const code = newPhoneCode();
  const login = phoneLogin(code);
  const ref = doc(db, 'deliveryAccounts', login.email);
  await setDoc(ref, {
    email: login.email,
    code,
    label: tidy(label),
    account: 'missing',
    addedByName: author?.name || '',
    addedAt: serverTimestamp(),
  });
  return { code, email: login.email, ...(await ensurePhoneAccount(code)) };
}

/** Creates the sign-in behind a code, if it is not there yet. */
export async function ensurePhoneAccount(code) {
  const login = phoneLogin(code);
  if (!login) throw new Error(t('Ese código no es válido.'));
  const ref = doc(db, 'deliveryAccounts', login.email);
  try {
    await createAccount(login.email, login.password);
  } catch (error) {
    // Already made — by an earlier try, or by hand in Firebase: that is "ready".
    if (error?.code !== 'auth/email-already-in-use') return { account: 'missing', error };
  }
  await updateDoc(ref, { account: 'ready' }).catch(() => {});
  return { account: 'ready' };
}

/** Cuts a phone off: from the next thing it asks, it is nobody. */
export const removePhone = (email) => deleteDoc(doc(db, 'deliveryAccounts', email));

export const renamePhone = (email, label) => updateDoc(doc(db, 'deliveryAccounts', email), { label: tidy(label) });
