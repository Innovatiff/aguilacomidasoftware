/**
 * The delivery app, end to end: the office rides a route and saves every
 * stop; the app finds a better order; a delivery phone is activated, somebody
 * enters with their PIN and delivers — and at no point can that phone read
 * anything of the office.
 *
 *   tests/e2e/run.sh entregas.e2e.mjs
 */

import {
  startDatabase, stopDatabase, seed, read, readAll, remove, account, startSite, open, closeBrowser,
  check, same, section, tally, until, sleep, todayKey,
} from './harness.mjs';
import { ADMIN, WHERE, baseSeed, fakeRoads, person } from './seeds.mjs';
import { phoneLogin, courierCode } from '../../js/lib/pin.js';

const SHOTS = process.env.SHOTS || '';
const shot = async (app, name) => { if (SHOTS) await app.page.screenshot({ path: `${SHOTS}/${name}.png` }); };

await startDatabase();
await seed(baseSeed());
await account(ADMIN.email, ADMIN.password);
const site = await startSite();

/* --- helpers on a page ------------------------------------------------------------ */

async function officeIn(app) {
  const { page } = app;
  await until(async () => (await app.text()).includes('Activa este teléfono'));
  await page.getByRole('button', { name: 'Soy de la oficina: entrar con mi cuenta' }).click();
  await page.locator('#ent-email').fill(ADMIN.email);
  await page.locator('#ent-pass').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  return until(async () => (await app.text()).includes('Libreta 1'), { ms: 12000 });
}

const card = (app, name) => app.page.locator('.card', { hasText: name }).first();

/** Stands at a place and saves it from the list on the build screen. */
async function saveStop(app, key, label, button = 'Guardar este punto') {
  await app.moveTo(WHERE[key].lat, WHERE[key].lng, 5);
  await app.page.locator('.ent-stop', { hasText: label }).first().click();
  const sheet = app.sheet();
  await until(async () => (await sheet.innerText()).includes('±'));
  await sheet.getByRole('button', { name: button }).click();
  await until(async () => (await app.toasts()).some((text) => text.includes('Guardado')));
  await sleep(550);      // the sheet's own closing time
}

/* ================================================================================== */
section('The office arms a route');

const office = await open(site, { path: '/entregas', roads: fakeRoads, gps: { ...WHERE.kitchen, acc: 5 } });
check('the office signs in from the activation screen', await officeIn(office));
same('nothing on the screen leads to the panel',
  await office.page.locator('a[href]').evaluateAll((links) => links.map((a) => a.getAttribute('href'))
    .filter((href) => !/^https:\/\/www\.google\.com\/maps\//.test(href))), []);

await card(office, 'Libreta 1').getByRole('button', { name: 'Armar la ruta' }).click();
await until(async () => (await office.text()).includes('Salida: la cocina'));
let text = await office.text();
check('the build screen lists the libreta\'s four stops, none ridden yet',
  await office.says('Paradas de Libreta 1') && ['Campo Sur', 'Casa 1', 'Bloque Norte', 'Casa 2'].every((name) => text.includes(name)));
check('it does not list the other libreta\'s stops', !text.includes('Casa Azul'));
await shot(office, '01-build-empty');

// The kitchen first.
await office.page.locator('.ent-start').getByRole('button', { name: 'Guardar aquí' }).click();
await until(async () => (await office.sheet().innerText()).includes('±'));
await shot(office, '02-capture');
await office.sheet().getByRole('button', { name: 'Guardar la cocina aquí' }).click();
check('the kitchen\'s point is saved', await until(async () => (await office.text()).includes('Guardada (±5 m)')));
await sleep(550);

// Four stops, in a deliberately bad order: near, far north, back, far north-west.
await saveStop(office, 'fA:a1', 'Casa 1');
await saveStop(office, 'fB:b1', 'Campo Sur');
await saveStop(office, 'fA:a2', 'Casa 2');
await saveStop(office, 'fA:a3', 'Bloque Norte');
text = await office.text();
check('the ride lists them in the order they were saved',
  /en este recorrido \| 4 \|.*1 \| Mucci Farms \| Casa 1.*2 \| Berry Fields \| Campo Sur.*3 \| Mucci Farms \| Casa 2.*4 \| Mucci Farms \| Bloque Norte/i.test(text), text.slice(0, 600));
await shot(office, '03-build-four');

let farmA = await read('farms/fA');
same('each point is on its farm, rounded, with who took it',
  [farmA.geo.a1.lat, farmA.geo.a1.lng, farmA.geo.a1.acc, farmA.geo.a1.by], [42.0712, -82.6204, 5, ADMIN.name]);
same('saving points changed nothing else about the farm',
  [farmA.name, farmA.phone, farmA.locations.length, farmA.status], ['Mucci Farms', '519 555 0100', 3, 'active']);

// A location nobody had written down, on a farm that exists.
await office.moveTo(42.0731, -82.6240, 7);
await office.page.getByRole('button', { name: 'Otra parada: farma o ubicación nueva' }).click();
await office.sheet().locator('.ent-pick__row', { hasText: 'Mucci Farms' }).click();
await office.sheet().locator('#ent-newplace').fill('Casa 9');
await office.sheet().getByRole('button', { name: 'Agregar esta ubicación' }).click();
await until(async () => (await office.sheet().innerText()).includes('±'));
await office.sheet().getByRole('button', { name: 'Guardar este punto' }).click();
await until(async () => (await office.toasts()).some((line) => line.includes('Casa 9')));
await sleep(550);
farmA = await read('farms/fA');
const casa9 = farmA.locations.find((one) => one.name === 'Casa 9');
check('a new location is added to its farm, with its point', casa9 && farmA.geo[casa9.id]?.lat === 42.0731 && farmA.locations.length === 4);

// A farm nobody had registered.
await office.moveTo(42.0950, -82.5800, 8);
await office.page.getByRole('button', { name: 'Otra parada: farma o ubicación nueva' }).click();
await office.sheet().getByRole('button', { name: 'Farma nueva' }).click();
await office.sheet().locator('#ent-farmname').fill('Rancho Nuevo');
await office.sheet().locator('#ent-farmplace').fill('Entrada');
await office.sheet().getByRole('button', { name: 'Seguir: guardar su ubicación' }).click();
await until(async () => (await office.sheet().innerText()).includes('±'));
await office.sheet().getByRole('button', { name: 'Guardar este punto' }).click();
await until(async () => (await office.toasts()).some((line) => line.includes('Rancho Nuevo')));
await sleep(550);
const farms = await readAll('farms');
const [roadId, road] = Object.entries(farms).find(([, farm]) => farm.name === 'Rancho Nuevo') || [];
check('a new farm is written down from the road, marked as such, with the kitchen\'s defaults',
  road && road.fromDelivery === true && road.status === 'active' && road.locations.length === 1
  && road.geo[road.locations[0].id].lat === 42.095 && Array.isArray(road.deliveryDays));
text = await office.text();
check('both ride on this route now', /5 \| Mucci Farms \| Casa 9/.test(text) && /6 \| Rancho Nuevo \| Entrada/.test(text), text.slice(0, 900));

// Finish: this ride is the route.
await office.page.getByRole('button', { name: /Terminar el recorrido/ }).click();
await office.sheet().getByRole('button', { name: 'Sí: guardarlo como el orden de la ruta' }).click();
check('finishing opens the route, in the order it was ridden',
  await until(async () => (await office.text()).includes('Éste es el orden en que la recorriste')));
await sleep(600);
const KEYS = ['fA:a1', 'fB:b1', 'fA:a2', 'fA:a3', `fA:${casa9.id}`, `${roadId}:${road.locations[0].id}`];
let route = await until(async () => { const found = await read('routes/l1'); return found?.order ? found : null; });
same('the route is stored in the order of the ride', route?.order, KEYS);
same('the two new places ride it though no libreta packs them yet', route?.extra, KEYS.slice(4));
same('the ride is remembered as how it was recorded', route?.recorded?.order, KEYS);
const base = await read('routes/base');
same('the kitchen is where the vans leave from', [base?.kitchen?.lat, base?.kitchen?.lng], [WHERE.kitchen.lat, WHERE.kitchen.lng]);
const runs = Object.values(await readAll('routeRuns'));
check('the ride itself is on record, stop by stop, closed',
  runs.length === 1 && runs[0].points.length === 6 && runs[0].finishedAt && runs[0].kitchen?.lat === WHERE.kitchen.lat
  && runs[0].points[1].placeName === 'Campo Sur');
const moves = Object.values(await readAll('movements')).filter((one) => one.kind === 'entrega').map((one) => one.text);
check('Movimientos has a line for each point, in Spanish',
  moves.some((line) => line === 'Entregas: ubicación guardada — Mucci Farms · Casa 1 (±5 m)')
  && moves.some((line) => line === 'Entregas: ubicación nueva — Mucci Farms · Casa 9 (±7 m)')
  && moves.some((line) => line === 'Entregas: farma nueva — Rancho Nuevo · Entrada'), JSON.stringify(moves));
await shot(office, '04-plan-ridden');

/* ================================================================================== */
section('A better order');

text = await office.text();
check('the route says what it costs to drive as it is', /6 \| paradas \| [\d.]+ km · \d+ min/.test(text), text.slice(0, 300));
await office.page.getByRole('button', { name: 'Buscar el mejor orden' }).click();
check('a better order is offered, with what it saves',
  await until(() => office.says('Mejor orden encontrado'), { ms: 15000 }));
text = await office.text();
check('it was measured by road', text.includes('por carretera') && office.asked.length === 1);
same('the routing service was sent coordinates and nothing else',
  [office.asked[0].coords.length, /^https:\/\/router\.project-osrm\.org\/table\/v1\/driving\/[-\d.,;]+\?annotations=duration,distance$/.test(office.asked[0].url)], [7, true]);
await shot(office, '05-plan-suggestion');
await office.page.getByRole('button', { name: 'Usar este orden' }).click();
await until(async () => (await office.toasts()).some((line) => line.includes('mejor orden')));
route = await until(async () => { const found = await read('routes/l1'); return found?.optimized ? found : null; });
check('taking it saves the new order, and what it was measured at',
  route && route.optimized.source === 'road' && route.optimized.m < route.optimized.fromM
  && new Set(route.order).size === 6 && route.order.join() !== KEYS.join());
// The two houses that are 150 m apart end up next to each other.
const near = [route.order.indexOf('fA:a1'), route.order.indexOf('fA:a2')];
check('neighbours are visited together', Math.abs(near[0] - near[1]) === 1, JSON.stringify(route.order));
same('the ride is still on record as it was ridden', route.recorded.order, KEYS);
text = await office.text();
check('asked again, the order it now has is the best', await (async () => {
  await office.page.getByRole('button', { name: 'Buscar el mejor orden' }).click();
  return until(async () => (await office.text()).includes('ya es el mejor que encontramos'), { ms: 15000 });
})());

same('no errors on the office\'s phone', office.errors, []);
await office.close();

/* ================================================================================== */
section('With no routing service: the straight-line estimate');

const noRoads = await open(site, { path: '/entregas', roads: null });
await officeIn(noRoads);
await card(noRoads, 'Libreta 1').getByRole('button', { name: 'Ver la ruta' }).click();
await until(() => noRoads.says('Orden de la ruta'));
// Put it back in a bad order by hand, from the database, and ask again.
await seed({ 'routes/l1': { ...route, order: KEYS } });
await until(async () => /1 \| Mucci Farms \| Casa 1/.test(await noRoads.text()));
await noRoads.page.getByRole('button', { name: 'Buscar el mejor orden' }).click();
check('with the service down an order is still found, and it says it is an estimate',
  await until(async () => (await noRoads.says('Mejor orden encontrado')) && (await noRoads.says('en línea recta, estimado')), { ms: 20000 }));
same('no errors', noRoads.errors, []);
await noRoads.close();

/* ================================================================================== */
section('The kitchen counts what each stop carries');

const DAY = todayKey();

/** Signs the office in on the panel itself. */
async function panelIn(app) {
  const { page } = app;
  await until(async () => (await app.text()).includes('Panel de la cocina'));
  await page.locator('input[name="email"]').fill(ADMIN.email);
  await page.locator('input[name="password"]').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  return until(async () => (await app.text()).includes('Inicio'), { ms: 12000 });
}

const panel = await open(site, { path: '/', viewport: { width: 1366, height: 768 }, gps: null });
check('the office signs in on the panel', await panelIn(panel));
let day1 = await until(async () => { const found = await read(`deliveryDays/${DAY}_l1`); return found?.load ? found : null; }, { ms: 20000 });
same('an open panel publishes today\'s count for libreta 1, stop by stop', day1?.load, {
  'fB:b1': { people: 1, plates: 2, bags: 1 },
  'fA:a1': { people: 2, plates: 3, bags: 1 },
  'fA:a3': { people: 1, plates: 1, bags: 1 },
  'fA:a2': { people: 1, plates: 1, bags: 1 },
});
same('with its totals', day1?.totals, { stops: 4, people: 5, plates: 7, bags: 4 });
same('under the day and the libreta', [day1?.date, day1?.lineId, day1?.lineName], [DAY, 'l1', 'Libreta 1']);
const day2 = await until(async () => { const found = await read(`deliveryDays/${DAY}_l2`); return found?.load ? found : null; }, { ms: 20000 });
same('and for libreta 2', day2?.load, { 'fC:c1': { people: 1, plates: 1, bags: 1 } });

// Somebody signs up during the morning.
await seed({ 'clients/c7': person('Gina Vela', 'fA', 'Mucci Farms', 'a2', 'Casa 2') });
day1 = await until(async () => {
  const found = await read(`deliveryDays/${DAY}_l1`);
  return found?.load?.['fA:a2']?.people === 2 ? found : null;
}, { ms: 20000 });
same('a person added during the morning is counted a few seconds later',
  [day1?.load?.['fA:a2'], day1?.totals], [{ people: 2, plates: 2, bags: 1 }, { stops: 4, people: 6, plates: 8, bags: 4 }]);
same('no errors on the panel', panel.errors, []);
await panel.close();

/* ================================================================================== */
section('A delivery phone: activation and PIN');

const CODE = 'K7M2X9QD';
const login = phoneLogin(CODE);
await account(login.email, login.password);
await seed({
  [`deliveryAccounts/${login.email}`]: { email: login.email, code: CODE, label: 'Camioneta 1', account: 'ready' },
  [`couriers/${courierCode('4821')}`]: { packerId: 'p1', name: 'Juan Reparte', lineId: 'l1', canRoute: false },
});

const phone = await open(site, { path: '/entregas#activar=K7M2-X9QD', gps: { ...WHERE.kitchen, acc: 6 } });
check('the link from the office activates the phone and asks who delivers',
  await until(() => phone.says('¿Quién entrega?'), { ms: 15000 }));
check('the code does not stay in the address', !phone.page.url().includes('activar'));

const key = (digit) => phone.page.locator('.ent-key', { hasText: new RegExp(`^${digit}$`) }).click();
const typePin = async (pin) => { for (const digit of pin) await key(digit); };

await typePin('1111');
await phone.page.locator('.ent-key--go').click();
check('a number that is nobody\'s is refused',
  await until(() => phone.says('Ese PIN no es de nadie que entregue')));
check('and nothing of the app opened', !(await phone.says('Libreta 1')));

await typePin('4821');
check('the right number opens the app for that person',
  await until(() => phone.says('Juan'), { ms: 8000 }) && await until(() => phone.says('Libreta 1')));
text = await phone.text();
check('they see the libreta the office gave them and not the other', text.includes('Libreta 1') && !text.includes('Libreta 2'), text);
check('with what it carries today', /4 \| paradas hoy \| 4 \| bolsas \| 8 \| comidas/i.test(text), text);
same('and cannot arm or change the route',
  [await phone.page.getByRole('button', { name: 'Armar la ruta' }).count(),
    await phone.page.getByRole('button', { name: 'Entregar', exact: true }).count()], [0, 1]);
same('nothing on the screen leads to the panel',
  await phone.page.locator('a[href]').evaluateAll((links) => links.map((a) => a.getAttribute('href'))), []);
await shot(phone, '06-courier-home');

// The route, looked at: read only.
await phone.page.getByRole('button', { name: 'Ver la ruta' }).click();
await until(() => phone.says('Orden de la ruta'));
same('the route can be looked at but not dragged', await phone.page.locator('.rp__grip').count(), 0);
await phone.page.getByRole('button', { name: 'Volver' }).click();
await until(() => phone.says('paradas hoy'));

/* ================================================================================== */
section('Delivering');

await phone.page.getByRole('button', { name: 'Entregar', exact: true }).click();
check('the first stop of the route is up, with what to carry to its door',
  await until(async () => /siguiente parada \| 1 de 4 \| Mucci Farms \| Casa 1 \| 1 \| bolsa \| 2 \| personas \| 3 \| comidas/i.test(await phone.text())),
  await phone.text());
same('«Ir» opens the phone\'s map on the saved point',
  await phone.page.locator('.ent-next a.btn').getAttribute('href'),
  'https://www.google.com/maps/dir/?api=1&destination=42.0712,-82.6204&travelmode=driving');
check('stops with nobody eating today are set apart', await phone.says('2 paradas no llevan pedido hoy'));
check('somebody who only delivers is not offered to move a saved point',
  !(await phone.says('Corregir la ubicación')));
await shot(phone, '07-deliver-start');

await phone.page.getByRole('button', { name: 'Salgo de la cocina: empezar la entrega' }).click();
let today = await until(async () => { const found = await read(`deliveryDays/${DAY}_l1`); return found?.startedAt ? found : null; });
same('leaving the kitchen is written down, with who is driving',
  [today?.courier?.name, today?.courier?.packerId], ['Juan Reparte', 'p1']);

await phone.moveTo(WHERE['fA:a1'].lat, WHERE['fA:a1'].lng, 6);
await phone.page.locator('.ent-next').getByRole('button', { name: 'Entregado' }).click();
today = await until(async () => { const found = await read(`deliveryDays/${DAY}_l1`); return found?.done?.['fA:a1']?.lat ? found : null; });
check('a stop handed over is written down: when, by whom, and where the phone was',
  today && today.done['fA:a1'].by === 'Juan Reparte' && Math.abs(today.done['fA:a1'].at - Date.now()) < 60000
  && today.done['fA:a1'].lat === WHERE['fA:a1'].lat, JSON.stringify(today?.done));
check('the next stop comes up, and the count of what is left',
  await until(async () => /1 de 4 entregadas \| Quedan 3 bolsas.*siguiente parada \| 2 de 4 \| Berry Fields \| Campo Sur/i.test(await phone.text())),
  await phone.text());
same('the kitchen\'s count is untouched by the phone', today.load['fA:a1'], { people: 2, plates: 3, bags: 1 });

// A stop further down, out of order; then taken back.
await phone.page.locator('.ent-stop', { hasText: 'Bloque Norte' }).click();
await phone.sheet().getByRole('button', { name: 'Entregado' }).click();
today = await until(async () => { const found = await read(`deliveryDays/${DAY}_l1`); return found?.done?.['fA:a3'] ? found : null; });
check('any stop can be marked from the list', !!today);
await sleep(600);
await phone.page.locator('.ent-stop.is-done', { hasText: 'Bloque Norte' }).click();
check('a delivered stop says when and by whom', await until(async () => /Entregada a las .* · Juan Reparte/.test(await phone.sheet().innerText())));
await phone.sheet().getByRole('button', { name: 'Deshacer: no se entregó' }).click();
today = await until(async () => { const found = await read(`deliveryDays/${DAY}_l1`); return found && !found.done?.['fA:a3'] ? found : null; });
check('and can be taken back', today && !!today.done['fA:a1'] && !today.done['fA:a3'], JSON.stringify(today?.done));
await sleep(600);

// A stop nobody has stood at: whoever gets there saves it, permission or not.
const farmNow = await read('farms/fA');
const { a3: gone, ...restGeo } = farmNow.geo;
await seed({ 'farms/fA': { ...farmNow, geo: restGeo } });
check('a stop with no point says so', await until(async () => /Bloque Norte[^|]*\|[^|]*\| Sin punto/i.test(await phone.text())), await phone.text());
await phone.moveTo(WHERE['fA:a3'].lat, WHERE['fA:a3'].lng, 9);
await phone.page.locator('.ent-stop', { hasText: 'Bloque Norte' }).click();
await phone.sheet().getByRole('button', { name: 'Guardar ubicación: estoy aquí' }).click();
await until(async () => (await phone.sheet().innerText()).includes('±'));
await shot(phone, '08-deliver-capture');
await phone.sheet().getByRole('button', { name: 'Guardar este punto' }).click();
const saved3 = await until(async () => { const found = await read('farms/fA'); return found?.geo?.a3 ? found : null; });
same('the driver saves it from where they stand, under their name',
  [saved3?.geo?.a3?.lat, saved3?.geo?.a3?.lng, saved3?.geo?.a3?.acc, saved3?.geo?.a3?.by], [42.0884, -82.6031, 9, 'Juan Reparte']);
same('and nothing else about the farm moved', [saved3?.name, saved3?.locations?.length, saved3?.geo?.a1?.by], ['Mucci Farms', 4, ADMIN.name]);
await sleep(600);

// A house that was not on anybody's list.
await phone.moveTo(42.0744, -82.6190, 7);
await phone.page.getByRole('button', { name: 'Otra parada: farma o ubicación nueva' }).click();
await phone.sheet().locator('.ent-pick__row', { hasText: 'Mucci Farms' }).click();
await phone.sheet().locator('#ent-newplace').fill('Casa 12');
await phone.sheet().getByRole('button', { name: 'Agregar esta ubicación' }).click();
await until(async () => (await phone.sheet().innerText()).includes('±'));
await phone.sheet().getByRole('button', { name: 'Guardar este punto' }).click();
const with12 = await until(async () => { const found = await read('farms/fA'); return found?.locations?.some((one) => one.name === 'Casa 12') ? found : null; });
const casa12 = with12?.locations?.find((one) => one.name === 'Casa 12');
check('the driver adds a location found on the road, with its point',
  casa12 && with12.locations.length === 5 && with12.geo[casa12.id]?.by === 'Juan Reparte');
route = await until(async () => { const found = await read('routes/l1'); return found?.extra?.includes(`fA:${casa12?.id}`) ? found : null; });
check('and it rides this route from now on', !!route, JSON.stringify((await read('routes/l1'))?.extra));
await sleep(600);
await shot(phone, '09-deliver-mid');

// The rest, and done.
for (const name of ['Campo Sur', 'Casa 2', 'Bloque Norte']) {
  await until(async () => (await phone.page.locator('.ent-next').innerText()).includes(name));
  await phone.page.locator('.ent-next').getByRole('button', { name: 'Entregado' }).click();
}
check('with every stop marked the screen says so',
  await until(() => phone.says('Todas las paradas están marcadas')), await phone.text());
await phone.page.getByRole('button', { name: 'Terminar la entrega', exact: true }).click();
today = await until(async () => { const found = await read(`deliveryDays/${DAY}_l1`); return found?.finishedAt ? found : null; });
check('finishing closes the day\'s delivery', today && Object.keys(today.done).length === 4 && today.finishedAt >= today.startedAt,
  JSON.stringify(today));
check('and goes back to the libreta, marked as delivered', await until(() => phone.says('Entregada hoy')), await phone.text());
await shot(phone, '10-courier-done');

/* ================================================================================== */
section('The wall: what a delivery phone cannot reach');

const reach = await phone.page.evaluate(async () => {
  const fb = await import('/js/firebase.js');
  const tryIt = async (ask) => { try { await ask(); return 'ok'; } catch (error) { return error?.code || String(error); } };
  const one = (name, id) => tryIt(() => fb.getDoc(fb.doc(fb.db, name, id)));
  const all = (name) => tryIt(() => fb.getDocs(fb.collection(fb.db, name)));
  return {
    'clients (one)': await one('clients', 'c1'),
    'clients (all)': await all('clients'),
    'invoices': await all('invoices'),
    'receipts': await all('receipts'),
    'conversations': await all('conversations'),
    'staff': await all('staff'),
    'staff (one)': await one('staff', 'admin@test.com'),
    'packers (the PINs)': await all('packers'),
    'packRuns': await all('packRuns'),
    'scheduled': await all('scheduled'),
    'movements': await all('movements'),
    'couriers (all)': await all('couriers'),
    'deliveryAccounts (all)': await all('deliveryAccounts'),
    'rename a farm': await tryIt(() => fb.updateDoc(fb.doc(fb.db, 'farms', 'fA'), { name: 'Otra' })),
    'delete a farm': await tryIt(() => fb.deleteDoc(fb.doc(fb.db, 'farms', 'fB'))),
    'change the kitchen\'s count': await tryIt(() => fb.updateDoc(fb.doc(fb.db, 'deliveryDays', `${new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto' }).format(new Date())}_l1`), { load: {} })),
    'make itself staff': await tryIt(() => fb.setDoc(fb.doc(fb.db, 'staff', fb.auth.currentUser.email), { role: 'panel' })),
    'farms (allowed)': await all('farms'),
    // Not the office's secret: the price of each plan, which every client's own app shows them.
    'the price list (allowed)': await one('config', 'pricing'),
    'its route (allowed)': await one('routes', 'l1'),
  };
});
const refusedAll = Object.entries(reach).filter(([what]) => !what.includes('(allowed)'));
check('every read of the office\'s data, and every write outside its own, is refused by the database',
  refusedAll.every(([, how]) => how === 'permission-denied'), JSON.stringify(reach, null, 1));
same('while what it needs is answered', [reach['farms (allowed)'], reach['its route (allowed)']], ['ok', 'ok']);

// The same sign-in, pointed at the panel and at the kitchen.
for (const [where, name] of [['/', 'the panel'], ['/empaque', 'the kitchen\'s page']]) {
  const tab = await phone.context.newPage();
  await tab.goto(site.origin + where);
  const words = await until(async () => {
    const found = (await tab.locator('#app').innerText()).replace(/\s*\n\s*/g, ' | ');
    return /Sin acceso al panel/.test(found) ? found : '';
  }, { ms: 12000 });
  check(`${name}, opened with the phone's sign-in, shows nothing but "no access"`,
    words && !/Mucci|Ana López|Cobrar|Clientes \|/.test(words), words || await tab.locator('#app').innerText());
  await tab.close();
}

same('no errors on the delivery phone', phone.errors, []);

// The office changes its mind while the phone is already open for the day.
await seed({ [`couriers/${courierCode('4821')}`]: { packerId: 'p1', name: 'Juan Reparte', lineId: 'l2', canRoute: true } });
await phone.page.reload();
check('a libreta the office changed reaches a phone that was already open, with its new permission',
  await until(async () => {
    const words = await phone.text();
    return words.includes('Libreta 2') && !words.includes('Libreta 1')
      && await phone.page.getByRole('button', { name: 'Armar la ruta' }).count() === 1;
  }, { ms: 15000 }), await phone.text());
await remove(`couriers/${courierCode('4821')}`);
await phone.page.reload();
check('somebody the office withdrew is put back at the keypad', await until(() => phone.says('¿Quién entrega?'), { ms: 15000 }), await phone.text());
await typePin('4821');
await phone.page.locator('.ent-key--go').click();
check('and their PIN no longer opens the app', await until(() => phone.says('Ese PIN no es de nadie que entregue')), await phone.text());
same('still no errors on the delivery phone', phone.errors, []);

// Cut off from the office: gone the next time it asks.
await remove(`deliveryAccounts/${login.email}`);
await phone.page.reload();
check('a phone the office removed stops being a delivery phone',
  await until(() => phone.says('Esta cuenta no puede usar Entregas'), { ms: 15000 }), await phone.text());
await phone.close();

await closeBrowser();
await site.close();
await stopDatabase();
process.exit(tally());
