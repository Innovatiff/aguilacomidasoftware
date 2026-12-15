/**
 * Security-rule tests.
 *
 * These run against the Firestore emulator, not the real project, so they are
 * free and safe to run as often as you like. They exist because the rules are
 * the only thing standing between one worker and another worker's payments —
 * and a rule that reads correctly can still be wrong.
 *
 *   npm install     (once)
 *   npm test
 *
 * See README.md in this folder.
 */

import fs from 'node:fs';
import {
  initializeTestEnvironment, assertFails, assertSucceeds,
} from '@firebase/rules-unit-testing';
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc, collection, collectionGroup, query, where, getDocs,
  deleteField, runTransaction, arrayUnion,
} from 'firebase/firestore';

const results = [];
const check = async (name, promise, shouldPass) => {
  let passed;
  try { await (shouldPass ? assertSucceeds(promise) : assertFails(promise)); passed = true; }
  catch { passed = false; }
  results.push({ name, passed, shouldPass });
  console.log(`${passed ? 'PASS' : 'FAIL'}  ${shouldPass ? '[allow]' : '[deny] '} ${name}`);
};

const env = await initializeTestEnvironment({
  projectId: 'demo-aguila',
  firestore: {
    rules: fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'),
    host: '127.0.0.1',
    port: 8790,
  },
});

await env.clearFirestore();

const KITCHEN = 'maria@aguila.ca';
// Two people at the *same* farm, plus one at another: the interesting case is
// that working alongside somebody grants nothing about them.
const RAFA  = 'rafa@correo.com';      // Mucci Farms, Casa 1
const SOFIA = 'sofia@correo.com';     // Mucci Farms, Casa 1 — same farm as Rafa
const ANA   = 'ana@correo.com';       // Berry Fields Farm
const OUTSIDER = 'quien@ajeno.com';

/* --- Fixtures, written with rules bypassed --------------------------------- */

await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();

  await setDoc(doc(db, `staff/${KITCHEN}`), { email: KITCHEN, name: 'María' });

  await setDoc(doc(db, 'farms/fA'), {
    name: 'Mucci Farms', pricePerMeal: 9.5, status: 'active', cycleAnchor: '2026-01-05',
    locations: [{ id: 'loc_a', name: 'Casa 1' }, { id: 'loc_b', name: 'Bloque Norte' }],
  });
  await setDoc(doc(db, 'farms/fB'), {
    name: 'Berry Fields Farm', pricePerMeal: 8.75, status: 'active', cycleAnchor: '2026-01-05',
    locations: [{ id: 'loc_c', name: 'Campo Sur' }],
  });

  const person = (id, name, email, farmId, farmName, locationId, locationName) => setDoc(
    doc(db, `clients/${id}`), {
      name, email, farmId, farmName, locationId, locationName,
      mealsPerDay: 2, pricePerMeal: 9.5, status: 'active', cycleAnchor: '2026-01-05',
    });

  await person('cA', 'Rafael Núñez', RAFA, 'fA', 'Mucci Farms', 'loc_a', 'Casa 1');
  await person('cS', 'Sofía Márquez', SOFIA, 'fA', 'Mucci Farms', 'loc_a', 'Casa 1');
  await person('cB', 'Ana Gutiérrez', ANA, 'fB', 'Berry Fields Farm', 'loc_c', 'Campo Sur');

  await setDoc(doc(db, `clientEmails/${RAFA}`), { clientId: 'cA', clientName: 'Rafael Núñez' });
  await setDoc(doc(db, `clientEmails/${SOFIA}`), { clientId: 'cS', clientName: 'Sofía Márquez' });
  await setDoc(doc(db, `clientEmails/${ANA}`), { clientId: 'cB', clientName: 'Ana Gutiérrez' });

  await setDoc(doc(db, 'invoices/cA_2026-08-05'), { clientId: 'cA', farmId: 'fA', amount: 266, paid: 0, settled: false, dueDate: '2026-08-22' });
  await setDoc(doc(db, 'invoices/cS_2026-08-05'), { clientId: 'cS', farmId: 'fA', amount: 133, paid: 0, settled: false, dueDate: '2026-08-22' });
  await setDoc(doc(db, 'invoices/cB_2026-08-05'), { clientId: 'cB', farmId: 'fB', amount: 122, paid: 0, settled: false, dueDate: '2026-08-22' });

  await setDoc(doc(db, 'config/pricing'), {
    tiers: [{ mealsPerDay: 1, price: 75 }, { mealsPerDay: 2, price: 140 }],
  });

  await setDoc(doc(db, 'receipts/rA'), {
    clientId: 'cA', clientName: 'Rafael Núñez', amount: 140, method: 'cash',
    date: '2026-08-20', folio: 'R-260820-AAAA', balanceAfter: 0,
    applied: [{ invoiceId: 'cA_2026-08-05', periodStart: '2026-08-05', periodEnd: '2026-08-18', amount: 140 }],
  });
  await setDoc(doc(db, 'receipts/rB'), {
    clientId: 'cB', clientName: 'Ana Gutiérrez', amount: 75, method: 'cash',
    date: '2026-08-20', folio: 'R-260820-BBBB', balanceAfter: 0, applied: [],
  });

  await setDoc(doc(db, 'conversations/cA'), { clientId: 'cA', unreadAdmin: 3, unreadClient: 0 });
  await setDoc(doc(db, 'conversations/cA/messages/m1'), { text: 'hola', senderUid: 'rafa', senderRole: 'client' });
});

const as = (uid, email) => env.authenticatedContext(uid, email ? { email } : undefined).firestore();

const admin    = as('admin1', KITCHEN);
const rafa     = as('rafa', RAFA);
const sofia    = as('sofia', SOFIA);
const ana      = as('ana', ANA);
const outsider = as('nobody', OUTSIDER);
const anon     = env.unauthenticatedContext().firestore();

/* --- Anonymous -------------------------------------------------------------- */

console.log('\n--- Anonymous -------------------------------------------------');
await check('anon cannot read a client', getDoc(doc(anon, 'clients/cA')), false);
await check('anon cannot read a farm', getDoc(doc(anon, 'farms/fA')), false);
await check('anon cannot read invoices', getDoc(doc(anon, 'invoices/cA_2026-08-05')), false);
await check('anon cannot see who is staff', getDoc(doc(anon, `staff/${KITCHEN}`)), false);

/* --- The kitchen ------------------------------------------------------------ */

console.log('\n--- The kitchen ------------------------------------------------');
await check('admin lists every farm', getDocs(collection(admin, 'farms')), true);
await check('admin lists every client', getDocs(collection(admin, 'clients')), true);
await check('admin reads any invoice', getDoc(doc(admin, 'invoices/cB_2026-08-05')), true);
await check('admin records a payment', updateDoc(doc(admin, 'invoices/cA_2026-08-05'), { paid: 100 }), true);
await check('admin registers a farm',
  setDoc(doc(admin, 'farms/fC'), { name: 'Valle Verde', locations: [], pricePerMeal: 10 }), true);
await check('admin adds a location to a farm',
  updateDoc(doc(admin, 'farms/fC'), { locations: [{ id: 'loc_z', name: 'Casa 9' }] }), true);
await check('admin registers a client at that farm',
  setDoc(doc(admin, 'clients/cC'), {
    name: 'Luis Peña', email: 'luis@correo.com', farmId: 'fC', farmName: 'Valle Verde',
    locationId: 'loc_z', locationName: 'Casa 9',
  }), true);
await check('admin registers that client\'s email', setDoc(doc(admin, 'clientEmails/luis@correo.com'), { clientId: 'cC' }), true);
await check('admin adds a colleague to the team', setDoc(doc(admin, 'staff/jorge@aguila.ca'), { email: 'jorge@aguila.ca', name: 'Jorge' }), true);
await check('admin removes a colleague', deleteDoc(doc(admin, 'staff/jorge@aguila.ca')), true);
await check('admin changes the price list',
  setDoc(doc(admin, 'config/pricing'), { tiers: [{ mealsPerDay: 1, price: 80 }] }), true);
await check('admin answers in a client\'s thread, as the kitchen',
  setDoc(doc(admin, 'conversations/cA/messages/fromKitchen'),
    { text: 'Gracias', senderUid: 'admin1', senderRole: 'admin' }), true);
await check('admin cannot sign a message as the client',
  setDoc(doc(admin, 'conversations/cA/messages/asClient'),
    { text: 'x', senderUid: 'admin1', senderRole: 'client' }), false);
await check('admin writes a receipt',
  setDoc(doc(admin, 'receipts/rNew'), { clientId: 'cA', amount: 140, folio: 'R-1', date: '2026-08-21' }), true);

/* --- A registered client ---------------------------------------------------- */

console.log('\n--- A registered client ----------------------------------------');
await check('client reads their own record', getDoc(doc(rafa, 'clients/cA')), true);
await check('client reads the farm they eat at', getDoc(doc(rafa, 'farms/fA')), true);
await check('client reads their own invoice', getDoc(doc(rafa, 'invoices/cA_2026-08-05')), true);
await check('client queries their own invoices',
  getDocs(query(collection(rafa, 'invoices'), where('clientId', '==', 'cA'))), true);
await check('client queries their own unpaid invoices, however old',
  getDocs(query(collection(rafa, 'invoices'), where('clientId', '==', 'cA'), where('settled', '==', false))), true);
await check('client reads the price list', getDoc(doc(rafa, 'config/pricing')), true);
await check('client reads their own receipt', getDoc(doc(rafa, 'receipts/rA')), true);
await check('client lists their own receipts',
  getDocs(query(collection(rafa, 'receipts'), where('clientId', '==', 'cA'))), true);
await check('client posts to their own thread',
  setDoc(doc(rafa, 'conversations/cA/messages/new1'),
    { text: 'buenas', senderUid: 'rafa', senderRole: 'client' }), true);
await check('client saves their own name and phone',
  setDoc(doc(rafa, 'users/rafa'), { name: 'Rafael', phone: '6045550143' }), true);

/* --- A client reaching past their own data ---------------------------------- */

console.log('\n--- A client reaching past their own data ----------------------');
await check('client cannot read another client', getDoc(doc(rafa, 'clients/cB')), false);
await check('client cannot read another client\'s invoice', getDoc(doc(rafa, 'invoices/cB_2026-08-05')), false);
await check('client cannot read another client\'s thread', getDoc(doc(rafa, 'conversations/cB')), false);
await check('client cannot list all invoices', getDocs(collection(rafa, 'invoices')), false);
await check('client cannot query another client\'s invoices',
  getDocs(query(collection(rafa, 'invoices'), where('clientId', '==', 'cB'))), false);
await check('client cannot list all clients', getDocs(collection(rafa, 'clients')), false);
await check('client cannot list all farms', getDocs(collection(rafa, 'farms')), false);
await check('client cannot edit their own price', updateDoc(doc(rafa, 'clients/cA'), { pricePerMeal: 1 }), false);
await check('client cannot move themselves to another farm',
  updateDoc(doc(rafa, 'clients/cA'), { farmId: 'fB' }), false);
await check('client cannot rename a location of their farm',
  updateDoc(doc(rafa, 'farms/fA'), { locations: [{ id: 'loc_a', name: 'Mía' }] }), false);
await check('client cannot change their farm\'s price',
  updateDoc(doc(rafa, 'farms/fA'), { pricePerMeal: 1 }), false);
await check('client cannot change the price list',
  setDoc(doc(rafa, 'config/pricing'), { tiers: [{ mealsPerDay: 2, price: 1 }] }), false);
await check('client cannot write themselves a receipt',
  setDoc(doc(rafa, 'receipts/fake'), { clientId: 'cA', amount: 999, folio: 'R-X' }), false);
await check('nobody edits a receipt, not even to fix it',
  updateDoc(doc(admin, 'receipts/rA'), { amount: 1 }), false);
await check('nobody deletes a receipt', deleteDoc(doc(admin, 'receipts/rA')), false);
await check('client cannot list every receipt', getDocs(collection(rafa, 'receipts')), false);
await check('client cannot read somebody else\'s receipt', getDoc(doc(rafa, 'receipts/rB')), false);
await check('client cannot write off their own invoice',
  updateDoc(doc(rafa, 'invoices/cA_2026-08-05'), { paid: 9999, settled: true }), false);
await check('client cannot post into another client\'s thread',
  setDoc(doc(rafa, 'conversations/cB/messages/x'),
    { text: 'x', senderUid: 'rafa', senderRole: 'client' }), false);
await check('client cannot post as somebody else',
  setDoc(doc(rafa, 'conversations/cA/messages/spoof'),
    { text: 'x', senderUid: 'admin1', senderRole: 'admin' }), false);
await check('client cannot sign a message as the kitchen, even in their own thread',
  setDoc(doc(rafa, 'conversations/cA/messages/asKitchen'),
    { text: 'Ya pagaste todo', senderUid: 'rafa', senderRole: 'admin' }), false);
await check('client cannot post a system note',
  setDoc(doc(rafa, 'conversations/cA/messages/sys'),
    { text: 'Pago recibido', senderUid: null, senderRole: 'system' }), false);
await check('nobody edits a sent message',
  updateDoc(doc(rafa, 'conversations/cA/messages/m1'), { text: 'editado' }), false);

/* --- Two people at the same farm -------------------------------------------- */

// The case the whole restructure introduces: standing in the same field as
// somebody grants nothing about them. Only the farm document is shared.
console.log('\n--- Two people at the same farm ---------------------------------');
await check('a colleague reads the same farm', getDoc(doc(sofia, 'farms/fA')), true);
await check('a colleague cannot read your record', getDoc(doc(sofia, 'clients/cA')), false);
await check('a colleague cannot read your invoice', getDoc(doc(sofia, 'invoices/cA_2026-08-05')), false);
await check('a colleague cannot read your receipt', getDoc(doc(sofia, 'receipts/rA')), false);
await check('a colleague cannot read your thread', getDoc(doc(sofia, 'conversations/cA')), false);
await check('a colleague cannot post in your thread',
  setDoc(doc(sofia, 'conversations/cA/messages/y'),
    { text: 'y', senderUid: 'sofia', senderRole: 'client' }), false);
await check('somebody at another farm cannot read this farm', getDoc(doc(ana, 'farms/fA')), false);
await check('somebody at another farm cannot reach this one\'s people',
  getDoc(doc(ana, 'clients/cA')), false);

/* --- The two lists are the authorisation ------------------------------------ */

console.log('\n--- The two lists are the authorisation ------------------------');
await check('a client cannot make themselves staff',
  setDoc(doc(rafa, `staff/${RAFA}`), { email: RAFA }), false);
await check('a client cannot repoint their own email at another client',
  setDoc(doc(rafa, `clientEmails/${RAFA}`), { clientId: 'cB' }), false);
await check('a client cannot register a new email for themselves',
  setDoc(doc(rafa, 'clientEmails/otro@correo.com'), { clientId: 'cA' }), false);
await check('a client cannot smuggle a role onto their profile',
  setDoc(doc(rafa, 'users/rafa'), { name: 'Rafael', role: 'admin' }), false);
await check('a client cannot invent a farm',
  setDoc(doc(rafa, 'farms/fZ'), { name: 'Mío', locations: [] }), false);

/* --- A signed-in account on neither list ------------------------------------ */

console.log('\n--- A signed-in account on neither list -------------------------');
await check('an outsider reads nothing', getDoc(doc(outsider, 'clients/cA')), false);
await check('an outsider cannot read a farm', getDoc(doc(outsider, 'farms/fA')), false);
await check('an outsider cannot list clients', getDocs(collection(outsider, 'clients')), false);
await check('an outsider cannot make itself staff',
  setDoc(doc(outsider, `staff/${OUTSIDER}`), { email: OUTSIDER }), false);
await check('an outsider cannot register itself as a client',
  setDoc(doc(outsider, `clientEmails/${OUTSIDER}`), { clientId: 'cA' }), false);
await check('an outsider cannot read somebody else\'s staff entry',
  getDoc(doc(outsider, `staff/${KITCHEN}`)), false);
await check('an account may check its own staff entry',
  getDoc(doc(outsider, `staff/${OUTSIDER}`)), true);

/* --- Programador ------------------------------------------------------------ */

console.log('\n--- Programador -------------------------------------------------');

await check('the office leaves a change for a future day',
  setDoc(doc(admin, 'scheduled/s1'), {
    kind: 'meals', on: '2026-10-26', until: '', clientId: 'cA', value: { mealsPerDay: 2 }, state: 'pending',
  }), true);
await check('and reads the list back', getDocs(collection(admin, 'scheduled')), true);
await check('and marks it done, or cancels it',
  updateDoc(doc(admin, 'scheduled/s1'), { state: 'cancelled' }), true);
await check('but never erases it: it is the record of who planned what',
  deleteDoc(doc(admin, 'scheduled/s1')), false);
await check('a worker cannot read what is planned, even about themselves',
  getDoc(doc(rafa, 'scheduled/s1')), false);
await check('nor list it', getDocs(collection(rafa, 'scheduled')), false);
await check('nor plan anything', setDoc(doc(rafa, 'scheduled/s2'), {
  kind: 'payment', on: '2026-10-26', clientId: 'cA', value: { amount: 999 }, state: 'pending',
}), false);
await check('anon neither', getDoc(doc(anon, 'scheduled/s1')), false);

/* --- Movimientos ------------------------------------------------------------ */

console.log('\n--- Movimientos -------------------------------------------------');

await check('the team writes down a change as it makes it',
  setDoc(doc(admin, 'movements/v1'), {
    kind: 'comidas', text: 'Comidas al día: 1 → 2', clientId: 'cA', by: 'María', day: '2026-10-29', ms: 1,
  }), true);
await check('and reads the span back',
  getDocs(query(collection(admin, 'movements'), where('day', '>=', '2026-10-01'))), true);
await check('a line is a record: nobody edits it',
  updateDoc(doc(admin, 'movements/v1'), { text: 'nada' }), false);
await check('nor deletes it', deleteDoc(doc(admin, 'movements/v1')), false);
await check('a line too long to be a line is refused',
  setDoc(doc(admin, 'movements/v2'), { kind: 'nota', text: 'x'.repeat(501) }), false);
await check('a worker cannot read the movements, even their own',
  getDoc(doc(rafa, 'movements/v1')), false);
await check('nor write one', setDoc(doc(rafa, 'movements/v3'), { kind: 'pago', text: 'Pagó' }), false);
await check('the team reads every thread\'s messages at once',
  getDocs(collectionGroup(admin, 'messages')), true);
await check('a worker cannot read every thread at once',
  getDocs(collectionGroup(rafa, 'messages')), false);
await check('but still reads their own thread',
  getDocs(collection(rafa, 'conversations/cA/messages')), true);
await check('and not somebody else\'s',
  getDocs(collection(ana, 'conversations/cA/messages')), false);
await check('anon cannot read any of it', getDocs(collectionGroup(anon, 'messages')), false);

/* --- The first administrator ------------------------------------------------- */

/* --- Empaque ----------------------------------------------------------------- */

console.log('\n--- Empaque ----------------------------------------------------');

// Who packs, and the number each one types. Not a password — the screen it
// opens is already inside the panel — but a list of staff and their numbers is
// not something to leave where every worker's phone can read it.
await check('the kitchen keeps the list of who packs',
  setDoc(doc(admin, 'packers/p1'), { name: 'Lucía Ramos', pin: '4821', active: true }), true);
await check('and reads it back',
  getDocs(collection(admin, 'packers')), true);
await check('a worker cannot read who packs, or their numbers',
  getDoc(doc(rafa, 'packers/p1')), false);
await check('nor list them', getDocs(collection(rafa, 'packers')), false);
await check('anon cannot either', getDoc(doc(anon, 'packers/p1')), false);
await check('a worker cannot invent a packer',
  setDoc(doc(rafa, 'packers/p9'), { name: 'Yo', pin: '0000' }), false);

// The morning's record: who packed which libreta. It may be corrected but
// never deleted — it is the answer to "whose list was this?" when somebody's
// food was missed.
await check('the kitchen opens the morning record',
  setDoc(doc(admin, 'packRuns/2026-09-24_l1'), {
    date: '2026-09-24', lineId: 'l1', lineName: 'Libreta 1',
    packerId: 'p1', packerName: 'Lucía Ramos', people: 34, done: false,
  }), true);
await check('and closes it when the libreta is finished',
  updateDoc(doc(admin, 'packRuns/2026-09-24_l1'), { done: true, packed: 34 }), true);
await check('but nobody can delete a morning that happened',
  deleteDoc(doc(admin, 'packRuns/2026-09-24_l1')), false);
await check('a worker cannot read who packed',
  getDoc(doc(rafa, 'packRuns/2026-09-24_l1')), false);
await check('nor write a morning of their own',
  setDoc(doc(rafa, 'packRuns/2026-09-24_l2'), { date: '2026-09-24' }), false);

// Which farms go in which libreta lives in `config`, which any signed-in
// account may `get` — which is exactly why the numbers do not live there.
await check('the kitchen sets which farms go in which libreta',
  setDoc(doc(admin, 'config/packing'), { lines: [{ id: 'l1', name: 'Libreta 1', farmIds: ['fA'] }] }), true);
await check('a worker cannot rearrange the libretas',
  setDoc(doc(rafa, 'config/packing'), { lines: [] }), false);

/* --- Entregas ------------------------------------------------------------------ */

console.log('\n--- Entregas: a delivery phone --------------------------------------');

const PHONE = 'entregas.k7m2x9qd@aguilacocina.app';
const OTHER_PHONE = 'entregas.zzzz9999@aguilacocina.app';
const CODE = 'a'.repeat(64);          // what a PIN is scrambled into

await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await setDoc(doc(db, `deliveryAccounts/${PHONE}`), { email: PHONE, label: 'Teléfono de Juan' });
  await setDoc(doc(db, `deliveryAccounts/${OTHER_PHONE}`), { email: OTHER_PHONE, label: 'Otro' });
  await setDoc(doc(db, `couriers/${CODE}`), { packerId: 'p1', name: 'Juan', lineId: 'l1', canRoute: false });
  await setDoc(doc(db, 'packers/p1'), { name: 'Juan', pin: '4821', active: true });
  await setDoc(doc(db, 'config/packing'), { lines: [{ id: 'l1', name: 'Libreta 1', placeIds: ['fA:loc_a'] }] });
  await setDoc(doc(db, 'routes/l1'), { lineId: 'l1', order: ['fA:loc_a'] });
  await setDoc(doc(db, 'routeRuns/run1'), { lineId: 'l1', day: '2026-12-08', points: [] });
  await setDoc(doc(db, 'deliveryDays/2026-12-08_l1'), {
    date: '2026-12-08', lineId: 'l1', load: { 'fA:loc_a': { people: 2, plates: 4, bags: 1 } },
  });
  await setDoc(doc(db, 'packRuns/2026-12-08_l1'), { date: '2026-12-08', lineId: 'l1' });
  await setDoc(doc(db, 'scheduled/s1'), { day: '2026-12-09', status: 'pending' });
  await setDoc(doc(db, 'movements/mv1'), { kind: 'plan', text: 'x' });
  // A farm as the kitchen keeps it, for the phone to add to.
  await setDoc(doc(db, 'farms/fD'), {
    name: 'Del Camino', status: 'active', phone: '519 555 0100', deliveryDays: [1, 2, 3, 4, 5],
    locations: [{ id: 'loc_d1', name: 'Casa 1' }],
  });
  await setDoc(doc(db, 'farms/fE'), { name: 'Sin Casas', status: 'active', locations: [] });
});

const phone = as('phone-uid', PHONE);
const POINT = { lat: 42.05, lng: -82.6, acc: 6, at: 1, by: 'Juan' };

// What it is for.
await check('a phone looks itself up on the delivery list', getDoc(doc(phone, `deliveryAccounts/${PHONE}`)), true);
await check('a phone lists the farms', getDocs(collection(phone, 'farms')), true);
await check('a phone reads one farm', getDoc(doc(phone, 'farms/fA')), true);
await check('a phone reads which locations each libreta has', getDoc(doc(phone, 'config/packing')), true);
await check('a phone finds a courier by the scramble of their PIN', getDoc(doc(phone, `couriers/${CODE}`)), true);
await check('a phone reads its route', getDoc(doc(phone, 'routes/l1')), true);
await check('a phone saves the order of its route',
  setDoc(doc(phone, 'routes/l1'), { order: ['fA:loc_a', 'fA:loc_b'] }, { merge: true }), true);
await check('a phone starts a route that had none', setDoc(doc(phone, 'routes/l2'), { lineId: 'l2', order: [] }), true);
await check('a phone writes down a ride', setDoc(doc(phone, 'routeRuns/run2'), { lineId: 'l1', day: '2026-12-08', points: [] }), true);
await check('a phone adds a stop to its ride', updateDoc(doc(phone, 'routeRuns/run2'), { points: [{ key: 'fA:loc_a', ...POINT }] }), true);
await check('a phone reads its own ride back', getDoc(doc(phone, 'routeRuns/run2')), true);
await check('a phone reads today\'s delivery', getDoc(doc(phone, 'deliveryDays/2026-12-08_l1')), true);
await check('a phone marks a stop delivered',
  setDoc(doc(phone, 'deliveryDays/2026-12-08_l1'), {
    courier: { name: 'Juan', packerId: 'p1' }, startedAt: 5, done: { 'fA:loc_a': { at: 6, by: 'Juan' } }, updatedAt: 6,
  }, { merge: true }), true);
await check('a phone opens a day the kitchen has not counted yet',
  setDoc(doc(phone, 'deliveryDays/2026-12-08_l2'), {
    date: '2026-12-08', lineId: 'l2', lineName: 'Libreta 2', courier: { name: 'Juan' }, startedAt: 5, done: {}, updatedAt: 5,
  }), true);
await check('a phone leaves a line in Movimientos for what it changed',
  setDoc(doc(phone, 'movements/mvP'), { kind: 'entrega', text: 'Juan guardó la ubicación de Casa 1', by: 'Juan', day: '2026-12-08', ms: 1 }), true);

// The three things it may write on a farm.
await check('a phone saves the point of a location', updateDoc(doc(phone, 'farms/fA'), { 'geo.loc_a': POINT }), true);
await check('a phone corrects that point', updateDoc(doc(phone, 'farms/fA'), { 'geo.loc_a': { ...POINT, lat: 42.051 } }), true);
await check('a phone adds one location to a farm, with its point',
  updateDoc(doc(phone, 'farms/fD'), {
    locations: [{ id: 'loc_d1', name: 'Casa 1' }, { id: 'loc_d2', name: 'Casa 2' }],
    'geo.loc_d2': POINT, updatedAt: new Date(),
  }), true);
await check('a phone adds the first location of a farm that had none',
  updateDoc(doc(phone, 'farms/fE'), { locations: [{ id: 'loc_e1', name: 'Entrada' }] }), true);
const ROAD_FARM = {
  name: 'Rancho Nuevo', contactName: '', phone: '', address: '', notes: '', status: 'active',
  locations: [{ id: 'loc_n1', name: 'Casa Azul' }], deliveryDays: [1, 2, 3, 4, 5, 6],
  deliveryWindow: '11:00 – 13:00', cycleAnchor: '2026-12-09', defaultPayEvery: 14, graceDays: 3,
  defaultMealsPerDay: 1, geo: { loc_n1: POINT }, fromDelivery: true,
  createdAt: new Date(), updatedAt: new Date(), createdBy: 'phone-uid', createdByName: 'Juan',
};
await check('a phone writes down a farm nobody had registered', setDoc(doc(phone, 'farms/fRoad'), ROAD_FARM), true);

// And nothing else on it.
await check('a phone cannot rename a farm', updateDoc(doc(phone, 'farms/fA'), { name: 'Otra' }), false);
await check('a phone cannot change a farm\'s phone number', updateDoc(doc(phone, 'farms/fD'), { phone: '000' }), false);
await check('a phone cannot change the days a farm is served', updateDoc(doc(phone, 'farms/fD'), { deliveryDays: [1] }), false);
await check('a phone cannot put a farm on pause', updateDoc(doc(phone, 'farms/fA'), { status: 'paused' }), false);
await check('a phone cannot smuggle a change in beside a point',
  updateDoc(doc(phone, 'farms/fA'), { 'geo.loc_a': POINT, notes: 'x' }), false);
await check('a phone cannot remove a location',
  updateDoc(doc(phone, 'farms/fD'), { locations: [{ id: 'loc_d1', name: 'Casa 1' }] }), false);
await check('a phone cannot rename a location while adding one',
  updateDoc(doc(phone, 'farms/fD'), {
    locations: [{ id: 'loc_d1', name: 'CAMBIADA' }, { id: 'loc_d2', name: 'Casa 2' }, { id: 'loc_d3', name: 'Casa 3' }],
  }), false);
await check('a phone cannot add two locations in one go',
  updateDoc(doc(phone, 'farms/fD'), {
    locations: [{ id: 'loc_d1', name: 'Casa 1' }, { id: 'loc_d2', name: 'Casa 2' }, { id: 'loc_d3', name: 'Casa 3' }, { id: 'loc_d4', name: 'Casa 4' }],
  }), false);
await check('a phone cannot add a location carrying anything but a name',
  updateDoc(doc(phone, 'farms/fD'), {
    locations: [{ id: 'loc_d1', name: 'Casa 1' }, { id: 'loc_d2', name: 'Casa 2' }, { id: 'loc_d3', name: 'Casa 3', price: 1 }],
  }), false);
await check('a phone cannot add a location with no name',
  updateDoc(doc(phone, 'farms/fD'), {
    locations: [{ id: 'loc_d1', name: 'Casa 1' }, { id: 'loc_d2', name: 'Casa 2' }, { id: 'loc_d3', name: '' }],
  }), false);
await check('a phone cannot delete a farm', deleteDoc(doc(phone, 'farms/fE')), false);
await check('a phone cannot register a farm as if the office had',
  setDoc(doc(phone, 'farms/fFake'), { ...ROAD_FARM, fromDelivery: false }), false);
await check('a phone cannot register a farm with fields of its own',
  setDoc(doc(phone, 'farms/fFake'), { ...ROAD_FARM, pricePerMeal: 1 }), false);
await check('a phone cannot register a farm with no location',
  setDoc(doc(phone, 'farms/fFake'), { ...ROAD_FARM, locations: [] }), false);
await check('a phone cannot overwrite a farm by "registering" it again', setDoc(doc(phone, 'farms/fA'), ROAD_FARM), false);

await check('a phone cannot turn a farm\'s points into something that is not points',
  updateDoc(doc(phone, 'farms/fA'), { geo: 'x' }), false);
await check('a phone cannot put a field of its own on a route',
  setDoc(doc(phone, 'routes/l1'), { anything: 1 }, { merge: true }), false);
await check('a phone cannot start a route with a field of its own',
  setDoc(doc(phone, 'routes/l9'), { lineId: 'l9', order: [], price: 1 }), false);
await check('a phone saves where the vans leave from',
  setDoc(doc(phone, 'routes/base'), { kitchen: POINT, updatedAt: new Date() }, { merge: true }), true);
await check('a phone saves a route whole: its order, what was ridden, what was measured',
  setDoc(doc(phone, 'routes/l1'), {
    lineId: 'l1', order: ['fA:loc_a'], extra: [], roundTrip: true,
    recorded: { at: 1, by: 'Juan', runId: 'run2', order: ['fA:loc_a'] },
    optimized: { at: 2, source: 'road', m: 10, s: 5, fromM: 12, fromS: 6 },
    updatedAt: new Date(), updatedByName: 'Juan',
  }, { merge: true }), true);
await check('a phone cannot put a field of its own on a ride',
  setDoc(doc(phone, 'routeRuns/run2'), { anything: 1 }, { merge: true }), false);
await check('a phone writes a ride whole, as the app does',
  setDoc(doc(phone, 'routeRuns/run3'), {
    lineId: 'l1', lineName: 'Libreta 1', day: '2026-12-08', by: 'Juan', startedAt: 1, finishedAt: null,
    kitchen: POINT, points: [{ key: 'fA:loc_a', ...POINT }], updatedAt: new Date(),
  }, { merge: true }), true);

// Notes about a stop, between drivers.
const NOTE = { key: 'fA:loc_a', farmId: 'fA', locationId: 'loc_a', text: 'Portón azul, tocar el claxon', at: 5, by: 'Juan' };
await check('a phone writes a quick note about a stop', setDoc(doc(phone, 'placeNotes/fA:loc_a'), NOTE), true);
await check('a phone reads the note of a stop', getDoc(doc(phone, 'placeNotes/fA:loc_a')), true);
await check('a phone reads every stop\'s note at once', getDocs(collection(phone, 'placeNotes')), true);
await check('another phone rewrites that note', setDoc(doc(as('phone2-uid', OTHER_PHONE), 'placeNotes/fA:loc_a'), { ...NOTE, text: 'Portón verde', by: 'Lupe' }), true);
await check('a phone cannot file a note under another stop\'s name', setDoc(doc(phone, 'placeNotes/fA:loc_b'), NOTE), false);
await check('a phone cannot put a field of its own on a note', setDoc(doc(phone, 'placeNotes/fA:loc_a'), { ...NOTE, pinned: true }), false);
await check('a phone cannot write a note with no words', setDoc(doc(phone, 'placeNotes/fA:loc_a'), { ...NOTE, text: '' }), false);
await check('a phone cannot write a note the size of a letter', setDoc(doc(phone, 'placeNotes/fA:loc_a'), { ...NOTE, text: 'x'.repeat(501) }), false);
await check('a phone cannot write a note that is not words', setDoc(doc(phone, 'placeNotes/fA:loc_a'), { ...NOTE, text: 5 }), false);
await check('the office writes a note about a stop', setDoc(doc(admin, 'placeNotes/fD:loc_d1'), { key: 'fD:loc_d1', text: 'Dejar en la oficina' }), true);
await check('a phone erases a note', deleteDoc(doc(phone, 'placeNotes/fA:loc_a')), true);
await check('a phone cannot change the office\'s notes on today\'s delivery',
  updateDoc(doc(phone, 'deliveryDays/2026-12-08_l1'), { notes: { 'fA:loc_a': [{ name: 'x', text: 'y' }] } }), false);

// The road a van drove, kept for the map.
const LEG = { from: 'kitchen', to: 'fA:loc_a', line: '_p~iF~ps|U_ulLnnqC', m: 1200, s: 140, at: 5, by: 'Juan', day: '2026-12-08' };
await check('a phone writes down the road it drove between two places', setDoc(doc(phone, 'roadLegs/kitchen>fA:loc_a'), LEG), true);
await check('a phone reads the roads already driven', getDocs(collection(phone, 'roadLegs')), true);
await check('a phone replaces a road with a better one', setDoc(doc(phone, 'roadLegs/kitchen>fA:loc_a'), { ...LEG, m: 1100 }), true);
await check('a phone cannot file a road under another pair of places', setDoc(doc(phone, 'roadLegs/kitchen>fA:loc_b'), LEG), false);
await check('a phone cannot put a field of its own on a road', setDoc(doc(phone, 'roadLegs/kitchen>fA:loc_a'), { ...LEG, toll: 5 }), false);
await check('a phone cannot write a road with no line', setDoc(doc(phone, 'roadLegs/kitchen>fA:loc_a'), { ...LEG, line: '' }), false);
await check('a phone cannot write a road the size of a book', setDoc(doc(phone, 'roadLegs/kitchen>fA:loc_a'), { ...LEG, line: 'x'.repeat(20001) }), false);
await check('a phone cannot delete a road', deleteDoc(doc(phone, 'roadLegs/kitchen>fA:loc_a')), false);

// The wall: nothing of the office.
console.log('\n--- Entregas: the wall between a phone and the office ---------------');
await check('a phone cannot list the clients', getDocs(collection(phone, 'clients')), false);
await check('a phone cannot read one client', getDoc(doc(phone, 'clients/cA')), false);
await check('a phone cannot find a farm\'s clients', getDocs(query(collection(phone, 'clients'), where('farmId', '==', 'fA'))), false);
await check('a phone cannot change a client', updateDoc(doc(phone, 'clients/cA'), { mealsPerDay: 9 }), false);
await check('a phone cannot list the bills', getDocs(collection(phone, 'invoices')), false);
await check('a phone cannot read one bill', getDoc(doc(phone, 'invoices/cA_2026-08-05')), false);
await check('a phone cannot settle a bill', updateDoc(doc(phone, 'invoices/cA_2026-08-05'), { paid: 266 }), false);
await check('a phone cannot list the receipts', getDocs(collection(phone, 'receipts')), false);
await check('a phone cannot read one receipt', getDoc(doc(phone, 'receipts/rA')), false);
await check('a phone cannot write a receipt', setDoc(doc(phone, 'receipts/rFake'), { clientId: 'cA', amount: 1 }), false);
await check('a phone cannot read a conversation', getDoc(doc(phone, 'conversations/cA')), false);
await check('a phone cannot read a message', getDoc(doc(phone, 'conversations/cA/messages/m1')), false);
await check('a phone cannot read every thread at once', getDocs(collectionGroup(phone, 'messages')), false);
await check('a phone cannot see who is on the team', getDocs(collection(phone, 'staff')), false);
await check('a phone cannot read one team entry', getDoc(doc(phone, `staff/${KITCHEN}`)), false);
await check('a phone cannot add itself to the team', setDoc(doc(phone, `staff/${PHONE}`), { email: PHONE }), false);
await check('a phone cannot point a client\'s email at itself', setDoc(doc(phone, `clientEmails/${PHONE}`), { clientId: 'cA' }), false);
await check('a phone cannot read the kitchen\'s users and their PINs', getDocs(collection(phone, 'packers')), false);
await check('a phone cannot read one user\'s PIN', getDoc(doc(phone, 'packers/p1')), false);
await check('a phone cannot read the packing record', getDoc(doc(phone, 'packRuns/2026-12-08_l1')), false);
await check('a phone cannot read what is programmed', getDocs(collection(phone, 'scheduled')), false);
await check('a phone cannot read Movimientos', getDocs(collection(phone, 'movements')), false);
await check('a phone cannot write a movement as if it were the office',
  setDoc(doc(phone, 'movements/mvQ'), { kind: 'pago', text: 'Pago de $100' }), false);
await check('a phone cannot change the price list', setDoc(doc(phone, 'config/pricing'), { tiers: [] }), false);
await check('a phone cannot change which locations a libreta has',
  setDoc(doc(phone, 'config/packing'), { lines: [] }), false);
await check('a phone cannot list everybody\'s profile', getDocs(collection(phone, 'users')), false);

// And of the delivery lists themselves, only what it needs.
await check('a phone cannot list who may deliver', getDocs(collection(phone, 'couriers')), false);
await check('a phone cannot make itself a courier', setDoc(doc(phone, `couriers/${'b'.repeat(64)}`), { name: 'Yo', lineId: 'l2' }), false);
await check('a phone cannot change a courier\'s libreta', updateDoc(doc(phone, `couriers/${CODE}`), { lineId: 'l2' }), false);
await check('a phone cannot list the other phones', getDocs(collection(phone, 'deliveryAccounts')), false);
await check('a phone cannot read another phone\'s entry', getDoc(doc(phone, `deliveryAccounts/${OTHER_PHONE}`)), false);
await check('a phone cannot activate another phone',
  setDoc(doc(phone, 'deliveryAccounts/yo@ajeno.com'), { email: 'yo@ajeno.com' }), false);
await check('a phone cannot delete a route', deleteDoc(doc(phone, 'routes/l1')), false);
await check('a phone cannot list every route', getDocs(collection(phone, 'routes')), false);
await check('a phone cannot list every ride', getDocs(collection(phone, 'routeRuns')), false);
await check('a phone cannot delete a ride', deleteDoc(doc(phone, 'routeRuns/run1')), false);
await check('a phone cannot change what the kitchen counted for a stop',
  setDoc(doc(phone, 'deliveryDays/2026-12-08_l1'), { load: { 'fA:loc_a': { people: 0, plates: 0, bags: 0 } } }, { merge: true }), false);
await check('a phone cannot open a day with a count of its own',
  setDoc(doc(phone, 'deliveryDays/2026-12-09_l1'), { date: '2026-12-09', lineId: 'l1', load: {} }), false);
await check('a phone cannot open a day under another day\'s name',
  setDoc(doc(phone, 'deliveryDays/2026-12-10_l1'), { date: '2026-12-11', lineId: 'l1', lineName: 'x', done: {}, updatedAt: 1 }), false);
await check('a phone cannot move a day to another libreta',
  setDoc(doc(phone, 'deliveryDays/2026-12-08_l1'), { lineId: 'l2' }, { merge: true }), false);
await check('a phone still marks a stop when the libreta was renamed meanwhile',
  setDoc(doc(phone, 'deliveryDays/2026-12-08_l1'), {
    date: '2026-12-08', lineId: 'l1', lineName: 'Ruta Norte', done: { 'fA:loc_b': { at: 7, by: 'Juan' } }, updatedAt: 7,
  }, { merge: true }), true);
await check('a phone takes a stop back', updateDoc(doc(phone, 'deliveryDays/2026-12-08_l1'), { 'done.fA:loc_b': deleteField() }), true);
await check('a phone cannot delete a day', deleteDoc(doc(phone, 'deliveryDays/2026-12-08_l1')), false);
await check('a phone cannot list every day', getDocs(collection(phone, 'deliveryDays')), false);

console.log('\n--- Entregas: everybody else ------------------------------------------');
await check('the office activates a phone', setDoc(doc(admin, 'deliveryAccounts/nuevo@aguilacocina.app'), { email: 'nuevo@aguilacocina.app' }), true);
await check('the office lists the phones', getDocs(collection(admin, 'deliveryAccounts')), true);
await check('the office publishes a courier', setDoc(doc(admin, `couriers/${'c'.repeat(64)}`), { packerId: 'p2', name: 'Ana', lineId: 'l2' }), true);
await check('the office lists the couriers', getDocs(collection(admin, 'couriers')), true);
await check('the office withdraws a courier', deleteDoc(doc(admin, `couriers/${'c'.repeat(64)}`)), true);
await check('the office reads every route', getDocs(collection(admin, 'routes')), true);
await check('the office changes a route', setDoc(doc(admin, 'routes/l1'), { order: [] }, { merge: true }), true);
await check('the office cannot delete a route either', deleteDoc(doc(admin, 'routes/l1')), false);
await check('the office reads every ride', getDocs(collection(admin, 'routeRuns')), true);
await check('the office deletes a ride taken by mistake', deleteDoc(doc(admin, 'routeRuns/run1')), true);
await check('the kitchen writes what goes to each stop',
  setDoc(doc(admin, 'deliveryDays/2026-12-08_l1'), { load: { 'fA:loc_a': { people: 3, plates: 5, bags: 1 } } }, { merge: true }), true);
await check('the office reads every delivery day', getDocs(collection(admin, 'deliveryDays')), true);

await check('the office reads the drivers\' notes', getDocs(collection(admin, 'placeNotes')), true);
await check('the office erases a note', deleteDoc(doc(admin, 'placeNotes/fD:loc_d1')), true);
await check('the kitchen writes the office\'s notes for a stop on today\'s delivery',
  setDoc(doc(admin, 'deliveryDays/2026-12-08_l1'), { notes: { 'fA:loc_a': [{ name: 'Ana', text: 'Dejar con el encargado' }] } }, { merge: true }), true);

await check('the office deletes a road that was learned wrong', deleteDoc(doc(admin, 'roadLegs/kitchen>fA:loc_a')), true);

// The kitchen's key with its map provider: `routes/maps`. The office writes
// it, the phones read it, nobody else comes near it.
const MAPKEY = { esriKey: 'AAPTkey', expires: '2027-12-01', credit: 'Source: Esri', updatedAt: new Date(), updatedByName: 'Alan' };
await check('the office saves the map provider\'s key', setDoc(doc(admin, 'routes/maps'), MAPKEY), true);
await check('a phone reads the map provider\'s key', getDoc(doc(phone, 'routes/maps')), true);
await check('a phone cannot put a key of its own in its place', setDoc(doc(phone, 'routes/maps'), { ...MAPKEY, esriKey: 'mine' }), false);
await check('a phone cannot change the key', updateDoc(doc(phone, 'routes/maps'), { esriKey: 'mine' }), false);
await check('a phone cannot wipe the key by writing a route over it',
  setDoc(doc(phone, 'routes/maps'), { lineId: 'maps', order: [], updatedAt: new Date(), updatedByName: 'Juan' }), false);
await check('a phone cannot list the routes, the key among them', getDocs(collection(phone, 'routes')), false);
// The same document holds the office's switch for the map the phones use (the
// one that turns with the van, or the one with north up). No rule of its own:
// it is the office's to write and the phones' to read, as the key is.
await check('the office switches the map the phones use, leaving the key as it is',
  setDoc(doc(admin, 'routes/maps'), { classicMap: true, updatedAt: new Date(), updatedByName: 'Alan' }, { merge: true }), true);
await check('a phone cannot switch it back', updateDoc(doc(phone, 'routes/maps'), { classicMap: false }), false);
await check('nor by merging its own word into it',
  setDoc(doc(phone, 'routes/maps'), { classicMap: false }, { merge: true }), false);
await check('the office takes the key away by writing over it', setDoc(doc(admin, 'routes/maps'), { ...MAPKEY, esriKey: '' }), true);
await check('…because nothing in routes is deleted, the key\'s document included', deleteDoc(doc(admin, 'routes/maps')), false);
await check('a client cannot read the map provider\'s key', getDoc(doc(rafa, 'routes/maps')), false);
await check('an account on no list cannot read the map provider\'s key', getDoc(doc(outsider, 'routes/maps')), false);
await check('anon cannot read the map provider\'s key', getDoc(doc(anon, 'routes/maps')), false);
await check('a client cannot read the roads the vans drive', getDocs(collection(rafa, 'roadLegs')), false);
await check('an account on no list cannot read the roads the vans drive', getDocs(collection(outsider, 'roadLegs')), false);
await check('a client cannot read the drivers\' notes about their own house', getDoc(doc(rafa, 'placeNotes/fA:loc_a')), false);
await check('a client cannot list the drivers\' notes', getDocs(collection(rafa, 'placeNotes')), false);
await check('a client cannot write a note for the drivers', setDoc(doc(rafa, 'placeNotes/fA:loc_a'), { key: 'fA:loc_a', text: 'x' }), false);
await check('a client cannot read the route', getDoc(doc(rafa, 'routes/l1')), false);
await check('a client cannot read a delivery day', getDoc(doc(rafa, 'deliveryDays/2026-12-08_l1')), false);
await check('a client cannot look up a courier', getDoc(doc(rafa, `couriers/${CODE}`)), false);
await check('a client cannot read the phones', getDoc(doc(rafa, `deliveryAccounts/${PHONE}`)), false);
await check('a client cannot move their own farm\'s point', updateDoc(doc(rafa, 'farms/fA'), { 'geo.loc_a': POINT }), false);
await check('a client still reads their own farm', getDoc(doc(rafa, 'farms/fA')), true);
await check('a client cannot write a movement as a phone', setDoc(doc(rafa, 'movements/mvR'), { kind: 'entrega', text: 'x' }), false);
await check('an account on no list cannot read the route', getDoc(doc(outsider, 'routes/l1')), false);
await check('an account on no list cannot list the farms', getDocs(collection(outsider, 'farms')), false);
await check('an account on no list cannot look up a courier', getDoc(doc(outsider, `couriers/${CODE}`)), false);
await check('an account on no list cannot put itself on the delivery list',
  setDoc(doc(outsider, `deliveryAccounts/${OUTSIDER}`), { email: OUTSIDER }), false);
await check('an account on no list cannot read the drivers\' notes', getDocs(collection(outsider, 'placeNotes')), false);
await check('anon cannot read the drivers\' notes', getDoc(doc(anon, 'placeNotes/fA:loc_a')), false);
await check('anon cannot read the route', getDoc(doc(anon, 'routes/l1')), false);
await check('anon cannot look up a courier', getDoc(doc(anon, `couriers/${CODE}`)), false);

// Cutting a phone off is one delete, and it is immediate.
await check('the office cuts a phone off', deleteDoc(doc(admin, `deliveryAccounts/${PHONE}`)), true);
await check('a phone that was cut off no longer lists the farms', getDocs(collection(phone, 'farms')), false);
await check('a phone that was cut off no longer reads the route', getDoc(doc(phone, 'routes/l1')), false);
await check('a phone that was cut off can no longer save a point', updateDoc(doc(phone, 'farms/fA'), { 'geo.loc_a': POINT }), false);
await check('a phone that was cut off no longer reads or writes notes', setDoc(doc(phone, 'placeNotes/fA:loc_a'), NOTE), false);
await check('a phone that was cut off no longer reads the map provider\'s key', getDoc(doc(phone, 'routes/maps')), false);

/* --- Cajas ---------------------------------------------------------------------- */

console.log('\n--- Cajas: a computer that is one of the store\'s tills ---------------');

const CAJA = 'caja.k7m2x9qd@aguilacocina.app';     // the computer that is Caja 1
const CAJA2 = 'caja.w2x3y4z5@aguilacocina.app';    // the one that is Caja 2
const PHONE2 = 'entregas.b2c3d4e5@aguilacocina.app';

await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await setDoc(doc(db, 'cajas/k1'), { name: 'Caja 1', pin: '4821', active: true, device: { email: CAJA } });
  await setDoc(doc(db, 'cajas/k2'), { name: 'Caja 2', pin: '7733', active: true, device: { email: CAJA2 } });
  await setDoc(doc(db, 'cajaKeys/k1'), { name: 'Caja 1', check: 'a'.repeat(64), len: 4, active: true });
  await setDoc(doc(db, 'cajaKeys/k2'), { name: 'Caja 2', check: 'b'.repeat(64), len: 4, active: true });
  await setDoc(doc(db, `cajaAccounts/${CAJA}`), { email: CAJA, cajaId: 'k1', cajaName: 'Caja 1' });
  await setDoc(doc(db, `cajaAccounts/${CAJA2}`), { email: CAJA2, cajaId: 'k2', cajaName: 'Caja 2' });
  await setDoc(doc(db, 'cajaShifts/s1'), { cajaId: 'k1', cajaName: 'Caja 1', status: 'open', day: '2026-12-11', openedMs: 1, log: [] });
  await setDoc(doc(db, 'cajaShifts/s0'), { cajaId: 'k1', cajaName: 'Caja 1', status: 'closed', day: '2026-12-10', openedMs: 1, closedMs: 2 });
  await setDoc(doc(db, 'cajaShifts/s2'), { cajaId: 'k2', cajaName: 'Caja 2', status: 'open', day: '2026-12-11', openedMs: 1, log: [] });
  await setDoc(doc(db, `deliveryAccounts/${PHONE2}`), { email: PHONE2 });
  await setDoc(doc(db, 'packers/p1'), { name: 'Juan', pin: '4821', active: true });
  await setDoc(doc(db, 'scheduled/s1'), { on: '2026-12-14', state: 'pending', kind: 'meals', clientId: 'cA' });
  await setDoc(doc(db, 'movements/mv1'), { kind: 'plan', text: 'x' });
  await setDoc(doc(db, 'config/packing'), { lines: [] });
  await setDoc(doc(db, 'config/business'), { name: 'El Águila' });
  await setDoc(doc(db, 'packRuns/2026-12-11_l1'), { lineId: 'l1' });
  await setDoc(doc(db, 'routes/l1'), { lineId: 'l1', order: [] });
  await setDoc(doc(db, `deliveryAccounts/otro@aguilacocina.app`), { email: 'otro@aguilacocina.app' });
  await setDoc(doc(db, 'users/admin1'), { name: 'María', email: KITCHEN });
});

const caja = as('caja-uid', CAJA);
const caja2 = as('caja2-uid', CAJA2);
const phone2 = as('phone2-uid', PHONE2);

const RECEIPT = {
  clientId: 'cA', clientName: 'Rafael Núñez', amount: 140, method: 'cash', date: '2026-12-11',
  folio: 'R-261211-CAJA', applied: [], balanceAfter: 0, takenByName: 'Caja 1',
  cajaId: 'k1', cajaName: 'Caja 1', shiftId: 's1', at: new Date(),
};

// What it is, and what it works with.
await check('a caja looks itself up', getDoc(doc(caja, `cajaAccounts/${CAJA}`)), true);
await check('a caja reads its own key', getDoc(doc(caja, 'cajaKeys/k1')), true);
await check('a caja lists the clients', getDocs(collection(caja, 'clients')), true);
await check('a caja reads one client', getDoc(doc(caja, 'clients/cA')), true);
await check('a caja lists the farms', getDocs(collection(caja, 'farms')), true);
await check('a caja reads one farm', getDoc(doc(caja, 'farms/fA')), true);
await check('a caja lists what is owed', getDocs(query(collection(caja, 'invoices'), where('settled', '==', false))), true);
await check('a caja reads one person\'s bills', getDocs(query(collection(caja, 'invoices'), where('clientId', '==', 'cA'))), true);
await check('a caja reads a receipt', getDoc(doc(caja, 'receipts/rA')), true);
await check('a caja reads one person\'s payments', getDocs(query(collection(caja, 'receipts'), where('clientId', '==', 'cA'))), true);
await check('a caja reads a day\'s receipts', getDocs(query(collection(caja, 'receipts'), where('date', '==', '2026-08-20'))), true);
await check('a caja reads its shift\'s receipts', getDocs(query(collection(caja, 'receipts'), where('shiftId', '==', 's1'))), true);
await check('a caja reads the price list', getDoc(doc(caja, 'config/pricing')), true);
await check('a caja reads the libretas, to say where somebody new is packed', getDoc(doc(caja, 'config/packing')), true);
await check('a caja reads the header of the receipt', getDoc(doc(caja, 'config/business')), true);
await check('a caja reads what is programmed', getDocs(collection(caja, 'scheduled')), true);

// The counter's work.
await check('a caja registers a client',
  setDoc(doc(caja, 'clients/cNew'), { name: 'Nuevo', farmId: 'fA', locationId: 'loc_a', mealsPerDay: 1, status: 'active' }), true);
await check('a caja changes what a client eats', updateDoc(doc(caja, 'clients/cA'), { mealsPerDay: 1 }), true);
await check('a caja pauses a client', updateDoc(doc(caja, 'clients/cA'), { status: 'paused' }), true);
await check('a caja registers a farm',
  setDoc(doc(caja, 'farms/fNew'), { name: 'Nueva', status: 'active', locations: [{ id: 'loc_n', name: 'Casa' }] }), true);
await check('a caja adds a location to a farm',
  updateDoc(doc(caja, 'farms/fA'), { locations: [{ id: 'loc_a', name: 'Casa 1' }, { id: 'loc_b', name: 'Bloque Norte' }, { id: 'loc_z', name: 'Casa 9' }] }), true);
await check('a caja adds a debt', setDoc(doc(caja, 'invoices/cA_charge1'), { clientId: 'cA', kind: 'charge', amount: 20, paid: 0, settled: false }), true);
await check('a caja corrects a bill', updateDoc(doc(caja, 'invoices/cA_2026-08-05'), { amount: 200 }), true);
await check('a caja removes a bill emptied by a correction', deleteDoc(doc(caja, 'invoices/cA_charge1')), true);
await check('a caja takes a payment, with its own name on the receipt', setDoc(doc(caja, 'receipts/rC1'), RECEIPT), true);
await check('a caja takes a payment in one go: the bill, the receipt and the person',
  runTransaction(caja, async (tx) => {
    const bill = await tx.get(doc(caja, 'invoices/cA_2026-08-05'));
    tx.set(doc(caja, 'invoices/cA_2026-08-05'), { ...bill.data(), paid: 140 }, { merge: true });
    tx.set(doc(caja, 'invoices/cA_2026-08-19'), { clientId: 'cA', amount: 140, paid: 0, settled: false });
    tx.set(doc(caja, 'receipts/rC2'), { ...RECEIPT, folio: 'R-261211-CAJ2' });
    tx.update(doc(caja, 'clients/cA'), { paidThrough: '2026-08-18' });
  }), true);
await check('a caja keeps a payment that could not be applied', setDoc(doc(caja, 'receipts/rC3'), { ...RECEIPT, held: true, unapplied: 140 }), true);
await check('a caja leaves a change for another day',
  setDoc(doc(caja, 'scheduled/sC'), { on: '2026-12-14', state: 'pending', kind: 'meals', clientId: 'cA', value: { mealsPerDay: 2 }, createdByName: 'Caja 1' }), true);
await check('a caja cancels a programmed change', updateDoc(doc(caja, 'scheduled/sC'), { state: 'cancelled' }), true);
await check('a caja writes down what it changed',
  setDoc(doc(caja, 'movements/mvC'), { kind: 'plan', text: 'Rafael pasa a 1 comida', by: 'Caja 1', day: '2026-12-11', ms: 1 }), true);

// Its shift.
await check('a caja opens its shift',
  setDoc(doc(caja, 'cajaShifts/sNew'), { cajaId: 'k1', cajaName: 'Caja 1', status: 'open', day: '2026-12-12', openedMs: 5, log: [] }), true);
await check('a caja finds its open shift',
  getDocs(query(collection(caja, 'cajaShifts'), where('cajaId', '==', 'k1'), where('status', '==', 'open'))), true);
await check('a caja reads one of its shifts', getDoc(doc(caja, 'cajaShifts/s0')), true);
await check('a caja lists its own shifts', getDocs(query(collection(caja, 'cajaShifts'), where('cajaId', '==', 'k1'))), true);
await check('a caja writes on its open shift what was done',
  updateDoc(doc(caja, 'cajaShifts/s1'), { log: arrayUnion({ k: 'lock', ms: 9 }) }), true);
await check('a caja closes its shift',
  updateDoc(doc(caja, 'cajaShifts/s1'), { status: 'closed', closedMs: 10, totals: { collected: 420, payments: 3, clients: 1 } }), true);

console.log('\n--- Cajas: the wall between a caja and the office ---------------------');
await check('a caja cannot read the team', getDocs(collection(caja, 'staff')), false);
await check('a caja cannot read one member of the team', getDoc(doc(caja, `staff/${KITCHEN}`)), false);
await check('a caja cannot put itself on the team', setDoc(doc(caja, `staff/${CAJA}`), { email: CAJA, name: 'Caja' }), false);
await check('a caja cannot read the kitchen\'s users and their PINs', getDocs(collection(caja, 'packers')), false);
await check('a caja cannot read the cajas and their PINs', getDocs(collection(caja, 'cajas')), false);
await check('a caja cannot read its own record in the office, where its PIN is', getDoc(doc(caja, 'cajas/k1')), false);
await check('a caja cannot change its own record', setDoc(doc(caja, 'cajas/k1'), { pin: '0000' }, { merge: true }), false);
await check('a caja cannot read another caja\'s key', getDoc(doc(caja, 'cajaKeys/k2')), false);
await check('a caja cannot list the keys', getDocs(collection(caja, 'cajaKeys')), false);
await check('a caja cannot change its key', setDoc(doc(caja, 'cajaKeys/k1'), { check: 'c'.repeat(64) }, { merge: true }), false);
// Who opens a caja with a number of their own is the office's to say: the people are the kitchen's users,
// and the computer is only handed a scramble of each one's number, on its key.
await check('a caja cannot read one user\'s PIN', getDoc(doc(caja, 'packers/p1')), false);
await check('a caja cannot register somebody for the cajas',
  setDoc(doc(caja, 'packers/p9'), { name: 'Yo', pin: '000000', active: true, caja: { enabled: true, cajaIds: [] } }), false);
await check('nor name somebody on its own key',
  updateDoc(doc(caja, 'cajaKeys/k1'), { people: [{ id: 'p9', name: 'Yo', check: 'e'.repeat(64), len: 6 }] }), false);
await check('a caja cannot list the computers that are cajas', getDocs(collection(caja, 'cajaAccounts')), false);
await check('a caja cannot read another computer\'s entry', getDoc(doc(caja, `cajaAccounts/${CAJA2}`)), false);
await check('a caja cannot make itself another caja', setDoc(doc(caja, `cajaAccounts/${CAJA}`), { cajaId: 'k2' }, { merge: true }), false);
await check('a caja cannot make another account a caja', setDoc(doc(caja, `cajaAccounts/${OUTSIDER}`), { email: OUTSIDER, cajaId: 'k1' }), false);
await check('a caja cannot change a price', setDoc(doc(caja, 'config/pricing'), { tiers: [] }), false);
await check('a caja cannot change the header of the receipts', setDoc(doc(caja, 'config/business'), { name: 'Otra' }, { merge: true }), false);
await check('a caja cannot change the libretas', setDoc(doc(caja, 'config/packing'), { lines: [] }), false);
await check('a caja cannot list the settings', getDocs(collection(caja, 'config')), false);
await check('a caja cannot delete a client', deleteDoc(doc(caja, 'clients/cB')), false);
await check('a caja cannot delete a farm', deleteDoc(doc(caja, 'farms/fB')), false);
await check('a caja cannot rewrite a receipt, its own included', updateDoc(doc(caja, 'receipts/rC1'), { amount: 1 }), false);
await check('a caja cannot delete a receipt', deleteDoc(doc(caja, 'receipts/rC1')), false);
await check('a caja cannot write a receipt with no caja on it',
  setDoc(doc(caja, 'receipts/rC4'), { clientId: 'cA', amount: 50, method: 'cash', date: '2026-12-11' }), false);
await check('a caja cannot put a payment on another caja',
  setDoc(doc(caja, 'receipts/rC5'), { ...RECEIPT, cajaId: 'k2', cajaName: 'Caja 2', shiftId: 's2' }), false);
await check('a caja cannot delete a programmed change', deleteDoc(doc(caja, 'scheduled/s1')), false);
await check('a caja cannot read the movements', getDocs(collection(caja, 'movements')), false);
await check('a caja cannot rewrite a movement', updateDoc(doc(caja, 'movements/mvC'), { text: 'nada' }), false);
await check('a caja cannot read the conversations', getDocs(collection(caja, 'conversations')), false);
await check('a caja cannot read a client\'s messages', getDocs(collection(caja, 'conversations/cA/messages')), false);
await check('a caja cannot read every thread at once', getDocs(collectionGroup(caja, 'messages')), false);
await check('a caja cannot write to a client', setDoc(doc(caja, 'conversations/cA/messages/mC'), { text: 'hola', senderRole: 'admin', senderUid: 'caja-uid' }), false);
await check('a caja cannot read the access of the clients\' app', getDoc(doc(caja, `clientEmails/${RAFA}`)), false);
await check('a caja cannot give an address access to a client', setDoc(doc(caja, `clientEmails/${CAJA}`), { clientId: 'cA' }), false);
await check('a caja cannot read the morning\'s packing records', getDocs(collection(caja, 'packRuns')), false);
await check('a caja cannot read the delivery phones', getDocs(collection(caja, 'deliveryAccounts')), false);
await check('a caja cannot read a route', getDoc(doc(caja, 'routes/l1')), false);
await check('a caja cannot read somebody else\'s profile', getDoc(doc(caja, 'users/admin1')), false);
await check('a caja cannot read another caja\'s shift', getDoc(doc(caja, 'cajaShifts/s2')), false);
await check('a caja cannot list every shift', getDocs(collection(caja, 'cajaShifts')), false);
await check('a caja cannot list another caja\'s shifts', getDocs(query(collection(caja, 'cajaShifts'), where('cajaId', '==', 'k2'))), false);
await check('a caja cannot open a shift for another caja',
  setDoc(doc(caja, 'cajaShifts/sX'), { cajaId: 'k2', cajaName: 'Caja 2', status: 'open', openedMs: 5 }), false);
await check('a caja cannot write a shift that was never open',
  setDoc(doc(caja, 'cajaShifts/sY'), { cajaId: 'k1', cajaName: 'Caja 1', status: 'closed', openedMs: 5, closedMs: 6 }), false);
await check('a caja cannot write on another caja\'s shift', updateDoc(doc(caja, 'cajaShifts/s2'), { log: [] }), false);
await check('a caja cannot rewrite a shift that is closed', updateDoc(doc(caja, 'cajaShifts/s1'), { totals: { collected: 0 } }), false);
await check('a caja cannot open a closed shift again', updateDoc(doc(caja, 'cajaShifts/s0'), { status: 'open' }), false);
await check('a caja cannot hand its open shift to another caja', updateDoc(doc(caja, 'cajaShifts/sNew'), { cajaId: 'k2' }), false);
await check('a caja cannot delete a shift', deleteDoc(doc(caja, 'cajaShifts/sNew')), false);
await check('the other caja has its own shift and not this one\'s', getDoc(doc(caja2, 'cajaShifts/sNew')), false);
await check('…and writes on its own', updateDoc(doc(caja2, 'cajaShifts/s2'), { log: arrayUnion({ k: 'lock', ms: 9 }) }), true);

console.log('\n--- Cajas: the office, and everybody else ------------------------------');
await check('the office registers a caja', setDoc(doc(admin, 'cajas/k3'), { name: 'Caja 3', pin: '1111', active: true }), true);
await check('the office lists the cajas', getDocs(collection(admin, 'cajas')), true);
await check('the office publishes a caja\'s key', setDoc(doc(admin, 'cajaKeys/k3'), { name: 'Caja 3', check: 'd'.repeat(64), len: 4, active: true }), true);
await check('the office names on a caja\'s key who opens it with their own number',
  setDoc(doc(admin, 'cajaKeys/k3'), { people: [{ id: 'p1', name: 'Juan', check: 'f'.repeat(64), len: 6 }], hold: false }, { merge: true }), true);
await check('the office says which computer is which caja',
  setDoc(doc(admin, 'cajaAccounts/caja.nueva123@aguilacocina.app'), { email: 'caja.nueva123@aguilacocina.app', cajaId: 'k3', cajaName: 'Caja 3' }), true);
await check('the office lists the computers', getDocs(collection(admin, 'cajaAccounts')), true);
await check('the office reads every shift', getDocs(collection(admin, 'cajaShifts')), true);
await check('the office closes a shift somebody left open',
  updateDoc(doc(admin, 'cajaShifts/s2'), { status: 'closed', closedMs: 20, closedBy: 'office' }), true);
await check('the office cannot delete a shift either', deleteDoc(doc(admin, 'cajaShifts/s0')), false);
await check('the office removes a caja', deleteDoc(doc(admin, 'cajas/k3')), true);
await check('the office still takes a payment with no caja on it',
  setDoc(doc(admin, 'receipts/rOffice'), { clientId: 'cA', amount: 10, method: 'cash', date: '2026-12-11' }), true);

await check('a client cannot read the cajas', getDocs(collection(rafa, 'cajas')), false);
await check('a client cannot read a caja\'s key', getDoc(doc(rafa, 'cajaKeys/k1')), false);
await check('a client cannot read a shift', getDoc(doc(rafa, 'cajaShifts/s0')), false);
await check('a client cannot read which computers are cajas', getDoc(doc(rafa, `cajaAccounts/${CAJA}`)), false);
await check('a client cannot write a receipt by naming a caja', setDoc(doc(rafa, 'receipts/rR'), RECEIPT), false);
await check('a delivery phone cannot read a caja\'s key', getDoc(doc(phone2, 'cajaKeys/k1')), false);
await check('a delivery phone cannot read a shift', getDoc(doc(phone2, 'cajaShifts/s0')), false);
await check('a delivery phone still cannot read a client', getDoc(doc(phone2, 'clients/cA')), false);
await check('a caja cannot do a delivery phone\'s work', updateDoc(doc(caja, 'deliveryDays/2026-12-08_l1'), { done: {} }), false);

// The days ahead: what each libreta carries on the days that follow, kept with
// the days under a name no day can have (`ahead_{lineId}`). The kitchen's
// computers write it; a phone looks and changes nothing of what it says.
// (`phone2`: the first phone of this file has been taken off the list by now.)
const AHEAD = {
  kind: 'ahead', lineId: 'l1', lineName: 'Libreta 1', from: '2026-12-08', at: 1, by: 'Ana',
  days: { '2026-12-09': { stops: 3, people: 4, plates: 5, bags: 3 }, '2026-12-13': { stops: 0, people: 0, plates: 0, bags: 0 } },
};
await check('the kitchen writes what a libreta carries on the days ahead', setDoc(doc(admin, 'deliveryDays/ahead_l1'), AHEAD), true);
await check('and writes it again when the week changes',
  setDoc(doc(admin, 'deliveryDays/ahead_l1'), { ...AHEAD, from: '2026-12-09', days: { '2026-12-10': { stops: 2, people: 2, plates: 2, bags: 2 } } }), true);
await check('a phone reads the days ahead', getDoc(doc(phone2, 'deliveryDays/ahead_l1')), true);
await check('a phone cannot change what the days ahead say',
  setDoc(doc(phone2, 'deliveryDays/ahead_l1'), { days: { '2026-12-10': { stops: 9, people: 9, plates: 9, bags: 9 } } }, { merge: true }), false);
await check('nor move the day they were worked out on', updateDoc(doc(phone2, 'deliveryDays/ahead_l1'), { from: '2026-12-01' }), false);
await check('nor write them for a libreta that has none yet', setDoc(doc(phone2, 'deliveryDays/ahead_l2'), { ...AHEAD, lineId: 'l2' }), false);
await check('a client cannot read the days ahead', getDoc(doc(rafa, 'deliveryDays/ahead_l1')), false);
await check('a caja cannot read the days ahead', getDoc(doc(caja, 'deliveryDays/ahead_l1')), false);
await check('an account on no list cannot read the days ahead', getDoc(doc(outsider, 'deliveryDays/ahead_l1')), false);
await check('an account on no list cannot read a caja\'s key', getDoc(doc(outsider, 'cajaKeys/k1')), false);
await check('an account on no list cannot make itself a caja',
  setDoc(doc(outsider, `cajaAccounts/${OUTSIDER}`), { email: OUTSIDER, cajaId: 'k1' }), false);
await check('an account on no list cannot open a shift',
  setDoc(doc(outsider, 'cajaShifts/sO'), { cajaId: 'k1', status: 'open', openedMs: 1 }), false);
await check('an account on no list cannot write a receipt by naming a caja', setDoc(doc(outsider, 'receipts/rO'), RECEIPT), false);
await check('an entry with no caja on it opens nothing',
  (async () => {
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), `cajaAccounts/${OUTSIDER}`), { email: OUTSIDER }));
    return setDoc(doc(outsider, 'receipts/rO2'), { ...RECEIPT, cajaId: '' });
  })(), false);
await check('anon cannot read a caja\'s key', getDoc(doc(anon, 'cajaKeys/k1')), false);
await check('anon cannot read a shift', getDoc(doc(anon, 'cajaShifts/s0')), false);

// Cutting a computer off is one delete, and it is immediate.
await check('the office cuts a computer off', deleteDoc(doc(admin, `cajaAccounts/${CAJA}`)), true);
await check('a computer that was cut off no longer lists the clients', getDocs(collection(caja, 'clients')), false);
await check('a computer that was cut off no longer takes a payment', setDoc(doc(caja, 'receipts/rC9'), RECEIPT), false);
await check('a computer that was cut off no longer reads its key', getDoc(doc(caja, 'cajaKeys/k1')), false);
await check('a computer that was cut off no longer writes on its shift', updateDoc(doc(caja, 'cajaShifts/sNew'), { log: [] }), false);
await check('…and still learns that it is nobody', getDoc(doc(caja, `cajaAccounts/${CAJA}`)), true);

console.log('\n--- The first administrator ------------------------------------');

// A fresh project: clear everything so no staff exists.
await env.clearFirestore();

const FIRST = 'primero@aguila.ca';
const SECOND = 'segundo@aguila.ca';
const first = as('first-uid', FIRST);
const second = as('second-uid', SECOND);

await check('nobody can add themselves to staff before claiming the seat',
  setDoc(doc(first, `staff/${FIRST}`), { email: FIRST }), false);

await check('the seat cannot be claimed for another uid',
  setDoc(doc(second, 'config/bootstrap'), { ownerUid: 'first-uid', at: new Date() }), false);

await check('the first caller claims the seat',
  setDoc(doc(first, 'config/bootstrap'), { ownerUid: 'first-uid', ownerEmail: FIRST, at: new Date() }), true);

await check('the founder then adds themselves to staff',
  setDoc(doc(first, `staff/${FIRST}`), { email: FIRST, name: 'Primero' }), true);

await check('the founder really is an admin now',
  getDocs(collection(first, 'clients')), true);

await check('a second caller cannot claim the seat',
  setDoc(doc(second, 'config/bootstrap'), { ownerUid: 'second-uid', at: new Date() }), false);

await check('a second account cannot add itself to staff',
  setDoc(doc(second, `staff/${SECOND}`), { email: SECOND }), false);

await check('the founder record cannot be overwritten, even by an admin',
  updateDoc(doc(first, 'config/bootstrap'), { ownerUid: 'second-uid' }), false);

await check('an admin may still write other settings',
  setDoc(doc(first, 'config/pricing'), { tiers: [{ mealsPerDay: 1, price: 75 }] }), true);

await check('the founder record cannot be deleted',
  deleteDoc(doc(first, 'config/bootstrap')), false);

await check('the founder adds the second account from the panel',
  setDoc(doc(first, `staff/${SECOND}`), { email: SECOND, name: 'Segundo' }), true);

await check('the second account can now run the panel',
  getDocs(collection(second, 'clients')), true);

await check('the founder cannot claim the seat twice to re-grant itself',
  setDoc(doc(first, 'config/bootstrap'), { ownerUid: 'first-uid', at: new Date() }), false);

/* --- Case handling ----------------------------------------------------------- */

console.log('\n--- Case handling ------------------------------------------------');
const shouty = as('first-uid-caps', FIRST.toUpperCase());
await check('a listed address matches regardless of case',
  getDocs(collection(shouty, 'clients')), true);

await env.cleanup();

const failed = results.filter((r) => !r.passed);
console.log(`\n${results.length - failed.length}/${results.length} rule checks behaved as intended`);
if (failed.length) {
  console.log('\nNOT AS INTENDED:');
  failed.forEach((f) => console.log(
    `  ${f.shouldPass ? 'was denied but should be allowed' : 'was ALLOWED but should be denied'}: ${f.name}`));
}
process.exit(failed.length ? 1 : 0);
