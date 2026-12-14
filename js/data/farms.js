/**
 * Farms.
 *
 * A farm is the place — Mucci Farm — and the commercial agreement made with
 * it: price per meal, which weekdays are served, the delivery window and the
 * billing cycle. The people who actually eat are `clients`, and every one of
 * them belongs to a farm and to one of its locations.
 *
 * Locations live on the farm document as a small array rather than a
 * subcollection. A farm has a handful of them (Casa 1, Bloque Norte,
 * Invernadero 3), they are read every single time the farm is, and keeping
 * them inline means the route screen can group by location without a second
 * listener.
 *
 * Terms are copied onto each client when they are written. That is deliberate
 * denormalisation: a worker's app reads one document and has everything it
 * needs, and the security rules stay a single id comparison. The cost is a
 * fan-out when terms change, which `applyTermsToClients` handles in batches.
 */

import {
  db, doc, collection, getDoc, getDocs, setDoc, updateDoc, deleteDoc, onSnapshot,
  query, where, orderBy, serverTimestamp, writeBatch, docData, listData, saved,
} from '../firebase.js';
import { logMovement } from './movements.js';
import { today } from '../lib/dates.js';
import {
  DEFAULT_DELIVERY_DAYS, DEFAULT_GRACE_DAYS, DEFAULT_PAY_EVERY, payDayOnOrAfter,
} from '../lib/billing.js';
import { matches } from '../lib/format.js';
import { t } from '../lib/i18n.js';

const farmsRef = () => collection(db, 'farms');
const clientsRef = () => collection(db, 'clients');

/** Firestore caps a batch at 500 writes. */
const BATCH_LIMIT = 450;

/**
 * The fields a client inherits from its farm — and keeps inheriting.
 *
 * No price: what a fortnight costs is one list for the whole business, kept in
 * `config/pricing`. A farm decides *when* food arrives, not what it costs.
 *
 * No serving days either, though the farm still supplies them as the starting
 * point for somebody new. Once a client exists their week is theirs — some
 * eat Monday to Friday, some take an extra plate on Saturdays — and a farm-wide
 * change that quietly overwrote all of that would undo real decisions and
 * silently rewrite what those people are charged.
 */
/*
 * `cycleAnchor` is deliberately not here.
 *
 * A person's fortnight turns over on the collection day their own cycle
 * started on, which is where their last payment put them — two people at the
 * same rancho can be a week apart. Copying the farm's cycle down would drag
 * every one of them onto the same day, re-cutting fortnights that already have
 * bills against them. The farm still carries one, as the starting point for
 * somebody newly registered there, and nothing more.
 */
export const TERM_FIELDS = [
  'deliveryWindow', 'graceDays',
];

export const emptyFarm = () => ({
  name: '',
  contactName: '',
  phone: '',
  address: '',
  notes: '',
  status: 'active',
  locations: [],
  // Terms every worker at this farm inherits.
  deliveryDays: [...DEFAULT_DELIVERY_DAYS],
  deliveryWindow: '11:00 – 13:00',
  cycleAnchor: payDayOnOrAfter(today()),
  // How often somebody registered here pays, by default. It is only a starting
  // value: cadence belongs to the person — two brothers at the same rancho can
  // pay weekly and fortnightly — so it is never fanned out over the roster.
  defaultPayEvery: DEFAULT_PAY_EVERY,
  graceDays: DEFAULT_GRACE_DAYS,
  defaultMealsPerDay: 1,
});

/** Ids only have to be unique within one farm. */
export const newLocationId = () =>
  `loc_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/* --- Reads ----------------------------------------------------------------- */

export function watchFarms(onData, onError) {
  return onSnapshot(
    query(farmsRef(), orderBy('name')),
    (snap) => onData(listData(snap)),
    onError,
  );
}

export function watchFarm(farmId, onData, onError) {
  return onSnapshot(doc(db, 'farms', farmId), (snap) => onData(docData(snap)), onError);
}

export const getFarm = async (farmId) => docData(await getDoc(doc(db, 'farms', farmId)));

/** The workers registered at one farm. */
export function watchFarmClients(farmId, onData, onError) {
  return onSnapshot(
    query(clientsRef(), where('farmId', '==', farmId)),
    (snap) => onData(listData(snap).sort(byName)),
    onError,
  );
}

/* --- Writes ---------------------------------------------------------------- */

export async function createFarm(data, author) {
  const name = String(data.name || '').trim();
  if (!name) throw new Error(t('Escribe el nombre del rancho.'));

  const ref = doc(farmsRef());
  await saved(setDoc(ref, {
    ...emptyFarm(),
    ...sanitize(data),
    name,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: author?.uid || null,
    createdByName: author?.name || '',
  }));
  const places = (data.locations || []).map((one) => one.name).filter(Boolean);
  logMovement({
    kind: 'farma', text: `Farma nueva: ${name}${places.length ? ` (${places.join(', ')})` : ''}`,
    farmId: ref.id, farmName: name, by: author?.name,
  });

  return { id: ref.id };
}

/** What changed on a farm, said field by field. */
const FARM_WORDS = {
  name: 'Nombre', contactName: 'Contacto', phone: 'Teléfono', address: 'Dirección', notes: 'Notas',
  deliveryWindow: 'Horario de entrega', graceDays: 'Días de gracia', defaultMealsPerDay: 'Comidas por defecto',
  defaultPayEvery: 'Paga por defecto', status: 'Estado',
};
const shown = (value) => (value === undefined || value === null || value === '' ? '—' : value);
function logFarmChanges(farmId, previous, clean) {
  const name = clean.name || previous?.name || '';
  const lines = Object.entries(FARM_WORDS)
    .filter(([field]) => clean[field] !== undefined && !same(clean[field] ?? '', previous?.[field] ?? ''))
    // Zero is a value — "Días de gracia: 3 → 0" — and only nothing is a dash.
    .map(([field, label]) => `${label}: ${shown(previous?.[field])} → ${shown(clean[field])}`);
  if (clean.deliveryDays !== undefined && !same(clean.deliveryDays, previous?.deliveryDays)) {
    lines.push('Días de entrega cambiados');
  }
  for (const line of lines) logMovement({ kind: 'farma', text: `${name}: ${line}`, farmId, farmName: name });
}

/**
 * Updates a farm and pushes anything the workers depend on down to them.
 *
 * The name and the terms are copied onto each client, so changing them here
 * without the fan-out would leave the roster quoting yesterday's price.
 */
export async function updateFarm(farmId, patch, previous) {
  const clean = sanitize(patch);

  await saved(updateDoc(doc(db, 'farms', farmId), { ...clean, updatedAt: serverTimestamp() }));
  logFarmChanges(farmId, previous, clean);

  const nameChanged = clean.name !== undefined && clean.name !== previous?.name;
  const termsChanged = TERM_FIELDS.some(
    (field) => clean[field] !== undefined && !same(clean[field], previous?.[field]),
  );

  if (nameChanged || termsChanged) {
    await applyTermsToClients(farmId, { ...previous, ...clean });
  }
}

export async function setFarmStatus(farmId, status, farmName = '') {
  await saved(updateDoc(doc(db, 'farms', farmId), { status, updatedAt: serverTimestamp() }));
  // With the farm's name: a line that says only «Farma inactiva» was filed in
  // Movimientos under nobody, and nobody could tell which farm it was.
  logMovement({ kind: 'farma', text: `Farma ${status === 'active' ? 'activa' : 'inactiva'}`, farmId, farmName });
}

/**
 * A farm is only deletable once nobody is registered at it.
 *
 * Cascading would silently take a worker's deliveries, invoices and history
 * with it — never what someone tidying up a farm list intends.
 */
export async function deleteFarm(farmId) {
  const roster = await getDocs(query(clientsRef(), where('farmId', '==', farmId)));
  if (!roster.empty) {
    throw new Error(roster.size === 1
      ? t('Primero mueve o elimina al cliente de este rancho.')
      : t('Primero mueve o elimina los {count} clientes de este rancho.', { count: roster.size }));
  }
  await deleteDoc(doc(db, 'farms', farmId));
  logMovement({ kind: 'farma', text: 'Borró una farma sin clientes', farmId });
}

/* --- Locations -------------------------------------------------------------- */

export async function addLocation(farm, name) {
  const label = String(name || '').trim();
  if (!label) throw new Error(t('Escribe el nombre de la ubicación.'));
  if ((farm.locations || []).some((loc) => sameLabel(loc.name, label))) {
    throw new Error(t('Ese rancho ya tiene una ubicación con ese nombre.'));
  }

  const locations = [...(farm.locations || []), { id: newLocationId(), name: label }];
  await saved(updateDoc(doc(db, 'farms', farm.id), { locations, updatedAt: serverTimestamp() }));
  logMovement({ kind: 'farma', text: `${farm.name}: ubicación nueva ${label}`, farmId: farm.id, farmName: farm.name });
}

/**
 * Several new locations at once — Nueva ubicación, at the counter.
 *
 * One write with all of them, against the farm as it is now: adding them one
 * by one would read the farm before each and keep only the last.
 */
export async function addLocations(farm, names) {
  const have = [...(farm?.locations || [])];
  const labels = (names || []).map((name) => String(name || '').trim().replace(/\s+/g, ' ')).filter(Boolean);
  if (!labels.length) throw new Error(t('Escribe el nombre de la ubicación.'));
  for (const label of labels) {
    if (have.some((loc) => sameLabel(loc.name, label))) {
      throw new Error(t('{farm} ya tiene una ubicación que se llama {name}.', { farm: farm.name, name: label }));
    }
    have.push({ id: newLocationId(), name: label });
  }
  await saved(updateDoc(doc(db, 'farms', farm.id), { locations: have, updatedAt: serverTimestamp() }));
  logMovement({
    kind: 'farma', text: `${farm.name}: ${labels.length > 1 ? 'ubicaciones nuevas' : 'ubicación nueva'} ${labels.join(', ')}`,
    farmId: farm.id, farmName: farm.name,
  });
  return have.slice(-labels.length);
}

/** Renames a location and carries the new label to everyone standing in it. */
export async function renameLocation(farm, locationId, name) {
  const label = String(name || '').trim();
  if (!label) throw new Error(t('Escribe el nombre de la ubicación.'));
  if ((farm.locations || []).some((loc) => loc.id !== locationId && sameLabel(loc.name, label))) {
    throw new Error(t('Ese rancho ya tiene una ubicación con ese nombre.'));
  }

  const locations = (farm.locations || []).map(
    (loc) => (loc.id === locationId ? { ...loc, name: label } : loc),
  );
  await saved(updateDoc(doc(db, 'farms', farm.id), { locations, updatedAt: serverTimestamp() }));
  const was = (farm.locations || []).find((loc) => loc.id === locationId)?.name || '';
  logMovement({ kind: 'farma', text: `${farm.name}: ${was} → ${label}`, farmId: farm.id, farmName: farm.name });

  await eachClient(
    query(clientsRef(), where('farmId', '==', farm.id), where('locationId', '==', locationId)),
    (batch, ref) => batch.update(ref, { locationName: label, updatedAt: serverTimestamp() }),
  );
}

/**
 * Removes a location. Refused while anyone is still assigned to it — a client
 * without a location is exactly the state the whole feature exists to prevent.
 */
export async function removeLocation(farm, locationId) {
  const standing = await getDocs(query(
    clientsRef(),
    where('farmId', '==', farm.id),
    where('locationId', '==', locationId),
  ));
  if (!standing.empty) {
    throw new Error(standing.size === 1
      ? t('Primero mueve al cliente que está en esa ubicación.')
      : t('Primero mueve los {count} clientes que están en esa ubicación.', { count: standing.size }));
  }

  const locations = (farm.locations || []).filter((loc) => loc.id !== locationId);
  await saved(updateDoc(doc(db, 'farms', farm.id), { locations, updatedAt: serverTimestamp() }));
  const was = (farm.locations || []).find((loc) => loc.id === locationId)?.name || '';
  logMovement({ kind: 'farma', text: `${farm.name}: quitó la ubicación ${was}`, farmId: farm.id, farmName: farm.name });
}

export const findLocation = (farm, locationId) =>
  (farm?.locations || []).find((loc) => loc.id === locationId) || null;

/* --- Fan-out ---------------------------------------------------------------- */

/** Copies the farm's name and terms onto every worker registered there. */
export async function applyTermsToClients(farmId, farm) {
  const terms = { farmName: farm.name };
  for (const field of TERM_FIELDS) {
    if (farm[field] !== undefined) terms[field] = farm[field];
  }

  return eachClient(
    query(clientsRef(), where('farmId', '==', farmId)),
    (batch, ref) => batch.update(ref, { ...terms, updatedAt: serverTimestamp() }),
  );
}

/** Applies `write` to every client the query returns, in batches. */
async function eachClient(clientQuery, write) {
  const snap = await getDocs(clientQuery);
  let batch = writeBatch(db);
  let pending = 0;
  let total = 0;

  for (const found of snap.docs) {
    write(batch, doc(db, 'clients', found.id));
    pending += 1;
    total += 1;
    if (pending >= BATCH_LIMIT) {
      await saved(batch.commit());
      batch = writeBatch(db);
      pending = 0;
    }
  }

  if (pending) await saved(batch.commit());
  return total;
}

/* --- Shaping ---------------------------------------------------------------- */

const NUMERIC = new Set(['graceDays', 'defaultMealsPerDay', 'defaultPayEvery']);

function sanitize(data) {
  const out = {};
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined) continue;
    if (NUMERIC.has(key)) out[key] = Number(value) || 0;
    else if (key === 'deliveryDays') out[key] = (value || []).map(Number).sort((a, b) => a - b);
    else if (key === 'locations') out[key] = value;
    else if (typeof value === 'string') out[key] = value.trim();
    else out[key] = value;
  }
  return out;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const sameLabel = (a, b) =>
  String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'es');

/** Case- and accent-insensitive search over the fields staff actually type. */
export const matchesFarm = (farm, term) => matches(
  [farm.name, farm.contactName, farm.phone, farm.address], term);
