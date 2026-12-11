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
import { ADMIN, WHERE, baseSeed, person, driveBetween, roadLine } from './seeds.mjs';
import { phoneLogin, courierCode } from '../../js/lib/pin.js';
import { decodePolyline } from '../../js/lib/route.js';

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

/** A libreta's card on the app's home. */
const card = (app, name) => app.page.locator('.ent-trip', { hasText: name }).first();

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

const office = await open(site, { path: '/entregas', gps: { ...WHERE.kitchen, acc: 5 } });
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
check('it is measured by the straight line, and says so', text.includes('en línea recta, estimado') && !text.includes('por carretera'), text.slice(0, 500));
await shot(office, '05-plan-suggestion');
await office.page.getByRole('button', { name: 'Usar este orden' }).click();
await until(async () => (await office.toasts()).some((line) => line.includes('mejor orden')));
route = await until(async () => { const found = await read('routes/l1'); return found?.optimized ? found : null; });
check('taking it saves the new order, and what it was measured at',
  route && route.optimized.source === 'line' && route.optimized.m < route.optimized.fromM
  && new Set(route.order).size === 6 && route.order.join() !== KEYS.join(), JSON.stringify(route?.optimized));
// The two houses that are 150 m apart end up next to each other.
const near = [route.order.indexOf('fA:a1'), route.order.indexOf('fA:a2')];
check('neighbours are visited together', Math.abs(near[0] - near[1]) === 1, JSON.stringify(route.order));
same('the ride is still on record as it was ridden', route.recorded.order, KEYS);
text = await office.text();
check('asked again, the order it now has is the best', await (async () => {
  await office.page.getByRole('button', { name: 'Buscar el mejor orden' }).click();
  return until(async () => (await office.text()).includes('ya es el mejor que encontramos'), { ms: 15000 });
})());
same('nothing was asked of any routing server: no coordinates left the phone for one', office.asked, []);

same('no errors on the office\'s phone', office.errors, []);
await office.close();

// From here on the libreta is driven in the order it was ridden, so the script knows which door is next.
await seed({ 'routes/l1': { ...route, order: KEYS } });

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
// The keypad's screen and the marks on the map once shared a class name, and each was drawn as the other.
same('the keypad is drawn on the page itself: no colour, no border and no shape of its own',
  await phone.page.evaluate(() => {
    const look = getComputedStyle(document.querySelector('.ent-pin'));
    return [look.backgroundColor, look.borderTopWidth, look.borderRadius, look.display];
  }), ['rgba(0, 0, 0, 0)', '0px', '0px', 'flex']);
check('what stood on the page before the app drew anything is gone', (await phone.page.locator('.ent-splash').count()) === 0);
/** Where the keypad's keys are, and the dark block with the question over them. */
const keypad = () => phone.page.evaluate(() => {
  const box = (one) => one.getBoundingClientRect();
  const bar = box(document.querySelector('.ent-top'));
  const hero = box(document.querySelector('.ent-pin__hero'));
  const keys = [...document.querySelectorAll('.ent-key')].map(box);
  return {
    joined: Math.abs(hero.top - bar.bottom) < 1,
    dark: getComputedStyle(document.querySelector('.ent-pin__hero')).backgroundImage.includes('gradient'),
    keys: keys.length,
    big: keys.every((one) => one.height >= 60 && one.width >= 80),
    under: keys.every((one) => one.top >= hero.bottom),
    onScreen: keys.every((one) => one.bottom <= window.innerHeight),
    first: Math.round(keys[0].top),
  };
});
await sleep(600);
const pad = await keypad();
same('the question is on the dark of the bar, and under it twelve keys a thumb can hit, all on the screen',
  [pad.joined, pad.dark, pad.keys, pad.big, pad.under, pad.onScreen], [true, true, 12, true, true, true]);

const key = (digit) => phone.page.locator('.ent-key', { hasText: new RegExp(`^${digit}$`) }).click();
const typePin = async (pin) => { for (const digit of pin) await key(digit); };

await typePin('1111');
check('the screen came in once: a digit typed does not make it come in again',
  !(await phone.page.locator('.ent-page').evaluate((page) => page.classList.contains('ent-page--in'))));
await phone.page.locator('.ent-key--go').click();
check('a number that is nobody\'s is refused',
  await until(() => phone.says('Ese PIN no es de nadie que entregue')));
same('and saying so does not move the keys from under the thumb', (await keypad()).first, pad.first);
check('and nothing of the app opened', !(await phone.says('Libreta 1')));

await typePin('4821');
check('the right number opens the app for that person',
  await until(() => phone.says('Juan'), { ms: 8000 }) && await until(() => phone.says('Libreta 1')));
text = await phone.text();
check('they see the libreta the office gave them and not the other', text.includes('Libreta 1') && !text.includes('Libreta 2'), text);
check('with what it carries today',
  await until(async () => /4 \| paradas hoy \| 4 \| bolsas \| 8 \| comidas/i.test(await phone.text())), await phone.text());
same('and cannot arm or change the route',
  [await phone.page.getByRole('button', { name: 'Armar la ruta' }).count(),
    await phone.page.getByRole('button', { name: 'Entregar', exact: true }).count()], [0, 1]);
same('nothing on the screen leads to the panel',
  await phone.page.locator('a[href]').evaluateAll((links) => links.map((a) => a.getAttribute('href'))), []);
same('the greeting is on the dark of the bar, the libreta\'s card comes up over its edge, and its one big button is a thumb tall',
  await phone.page.evaluate(() => {
    const box = (one) => one.getBoundingClientRect();
    const hero = document.querySelector('.ent-hero');
    const trip = box(document.querySelector('.ent-trip'));
    const big = box(document.querySelector('.ent-trip .ent-cta'));
    return [getComputedStyle(hero).backgroundImage.includes('gradient'), getComputedStyle(hero.querySelector('.ent-hello')).color,
      trip.top < box(hero).bottom && trip.top > box(hero.querySelector('.ent-hero__day')).bottom, big.height >= 60, big.width > 300];
  }), [true, 'rgb(255, 255, 255)', true, true, true]);
/** The day on the home screen, a line a door. */
const dayRows = (app) => app.page.locator('.ent-day__stop').evaluateAll((rows) => rows
  .map((row) => `${row.className.replace('ent-day__stop', '').trim()}: ${row.innerText.replace(/\s*\n\s*/g, ' | ')}`));
same('under it, the morning door by door in the order it is driven, with the bags for each — the first one marked as next',
  await dayRows(phone), ['is-next: 1 | Mucci Farms | Casa 1 | 1 bolsa', ': 2 | Berry Fields | Campo Sur | 1 bolsa',
    ': 3 | Mucci Farms | Casa 2 | 1 bolsa', ': 4 | Mucci Farms | Bloque Norte | 1 bolsa']);
same('that list is read, not pressed: nothing in it is a button or a link',
  await phone.page.locator('.ent-day button, .ent-day a').count(), 0);
await shot(phone, '06-courier-home');

// The route, looked at: read only.
await phone.page.getByRole('button', { name: 'Ver la ruta' }).click();
await until(() => phone.says('Orden de la ruta'));
same('the route can be looked at but not dragged', await phone.page.locator('.rp__grip').count(), 0);
await phone.page.getByRole('button', { name: 'Volver' }).click();
await until(() => phone.says('paradas hoy'));

/* ================================================================================== */
section('Delivering: the map');

const go = () => phone.page.locator('.ent-go');
/** The lines on a map as [colour, dashes] — the roads and guides, not the circle of doubt round the van. */
const roadsOn = (app) => app.page.locator('.leaflet-overlay-pane path').evaluateAll((paths) => paths
  .map((path) => [path.getAttribute('stroke'), path.getAttribute('stroke-dasharray') || ''])
  .filter(([colour]) => colour && colour !== 'none'));
const panelText = async () => (await phone.page.locator('.ent-nav__panel').innerText()).replace(/\s*\n\s*/g, ' | ');
const dayNow = () => read(`deliveryDays/${DAY}_l1`);
/** Whether the map is on the stop in hand by its own doing: its pin and the van framed together, and nothing to press to get the map back. */
const inView = (app) => until(() => app.page.evaluate(() => {
  const box = document.querySelector('.ent-nav__mapwrap').getBoundingClientRect();
  const pin = document.querySelector('.ent-mark--next')?.getBoundingClientRect();
  const van = document.querySelector('.ent-van')?.getBoundingClientRect();
  const inside = (one) => one && one.left >= box.left && one.right <= box.right && one.top >= box.top && one.bottom <= box.bottom;
  return inside(pin) && (!van || inside(van)) && document.querySelector('.ent-nav').dataset.view === 'both'
    && document.querySelector('.ent-nav__locate').hidden;
}), { ms: 5000 });
/** Where the map is looking, and where the van and the stop in hand are drawn in its box — 0 to 1, across and down. */
const camera = (app) => app.page.evaluate(() => {
  const box = document.querySelector('.ent-nav__mapwrap').getBoundingClientRect();
  const at = (one) => {
    const drawn = one?.getBoundingClientRect();
    return drawn ? [(drawn.left + drawn.width / 2 - box.left) / box.width, (drawn.top + drawn.height / 2 - box.top) / box.height] : null;
  };
  return {
    view: document.querySelector('.ent-nav').dataset.view,
    van: at(document.querySelector('.ent-van')),
    pin: at(document.querySelector('.ent-mark--next')),
    centrar: !document.querySelector('.ent-nav__locate').hidden,
    whole: !document.querySelector('.ent-nav__whole').hidden,
    arrow: !!document.querySelector('.ent-van.is-moving'),
    squares: [...new Set([...document.querySelectorAll('img.leaflet-tile')].map((img) => new URL(img.src).pathname.split('/').filter(Boolean)[0]))],
  };
});
/** Whether the map is on the van: the van near the middle, close in, and the whole way one button off. */
const onVan = (app) => until(async () => {
  const now = await camera(app);
  return now.view === 'drive' && now.van && Math.abs(now.van[0] - 0.5) <= 0.25 && Math.abs(now.van[1] - 0.5) <= 0.25
    && !now.centrar && now.whole && now.squares.includes('17');
}, { ms: 8000 });

await phone.page.getByRole('button', { name: 'Entregar', exact: true }).click();
check('Entregar opens on a map, with the first stop of the route under it and what to carry to its door',
  await until(async () => /siguiente parada \| 1 de 4 \|.*Mucci Farms \| Casa 1 \| 1 \| bolsa \| 2 \| personas \| 3 \| comidas/i.test(await panelText())),
  await panelText());
check('the map is there', await phone.page.locator('.ent-nav__map .leaflet-container').count() === 1);
same('one pin a stop of today — the next one marked — and the kitchen; the houses with no order today are not on it',
  [await phone.page.locator('.ent-mark--next').innerText(), await phone.page.locator('.ent-mark--todo').count(),
    await phone.page.locator('.ent-mark--home').count(), await phone.page.locator('.ent-mark').count()], ['1', 3, 1, 5]);
check('the van is on it', await until(async () => await phone.page.locator('.ent-van').count() === 1));
same('the marks are round and the size they are meant to be: the next stop the biggest',
  await phone.page.evaluate(() => ['next', 'todo', 'home'].map((kind) => {
    const box = document.querySelector(`.ent-mark--${kind}`).getBoundingClientRect();
    return [kind, Math.round(box.width), Math.round(box.height)];
  })), [['next', 46, 46], ['todo', 32, 32], ['home', 30, 30]]);
// Nobody has driven this libreta with the app yet: no road is known, and none is invented.
same('with no road driven yet, the drive is drawn as straight guides — one a stretch, and one from the van to the door',
  await until(async () => {
    const dashes = (await roadsOn(phone)).map(([, dash]) => dash);
    return dashes.length === 6 ? dashes.sort() : null;
  }), ['2 11', '6 9', '6 9', '6 9', '6 9', '6 9']);
check('and the distance is an estimate, said as one', await until(async () => /≈ 3\.\d km/.test(await panelText())), await panelText());
check('the map\'s squares are asked for by their place on the map and nothing else',
  phone.tiles.length > 0 && phone.tiles.every((one) => /^https:\/\/tile\.openstreetmap\.org\/\d+\/\d+\/\d+\.png$/.test(one.url)
    && (!one.referer || one.referer === `${site.origin}/`)), JSON.stringify(phone.tiles.slice(0, 2)));
same('what leads off the screen: the phone\'s own map for this stop, and the map\'s credit',
  await phone.page.locator('a[href]').evaluateAll((links) => links.map((a) => a.getAttribute('href')).sort()),
  ['https://www.google.com/maps/dir/?api=1&destination=42.0712,-82.6204&travelmode=driving', 'https://www.openstreetmap.org/copyright']);
check('the screen is simple: one big button and two small ones',
  await go().count() === 1 && await phone.page.locator('.ent-nav__more .btn').count() === 2
  && await phone.page.evaluate(() => {
    const big = document.querySelector('.ent-go').getBoundingClientRect();
    const small = [...document.querySelectorAll('.ent-nav__more .btn')].map((one) => one.getBoundingClientRect().height);
    return big.height >= 60 && big.width > 300 && small.every((height) => height < big.height);
  }));
check('the map frames the van and the first stop by itself', await inView(phone));
same('the stop in hand wears the number, the colour and the size of its mark on the map',
  await phone.page.evaluate(() => {
    const badge = document.querySelector('.ent-nav__num');
    const mark = document.querySelector('.ent-mark--next');
    const box = badge.getBoundingClientRect();
    return [badge.dataset.n, mark.innerText.trim(), getComputedStyle(badge, '::before').content,
      getComputedStyle(badge).backgroundColor === getComputedStyle(mark).backgroundColor, Math.round(box.width), Math.round(box.height)];
  }), ['1', '1', '"1"', true, 46, 46]);
/** The day at the top of the panel: one piece a stop. */
const pieces = () => phone.page.locator('.ent-nav__segs span').evaluateAll((all) => all.map((one) => one.className || 'todo'));
same('the day is a row of pieces, one a stop: nothing handed over yet, the first one in hand', await pieces(), ['is-now', 'todo', 'todo', 'todo']);
same('the list of every stop is behind a button that says what it is',
  [await phone.page.getByRole('button', { name: 'Todas las paradas' }).innerText(),
    await phone.page.getByRole('button', { name: 'Todas las paradas' }).evaluate((one) => Math.round(one.getBoundingClientRect().height) >= 40)],
  ['Paradas', true]);
await sleep(700);
await shot(phone, '07-deliver-map');

// The van pulls out and drives to the first door: nobody presses anything.
let today = await dayNow();
check('nothing says the van has left while it is still at the kitchen', !today.startedAt);
const drive = async (from, to) => {
  for (const at of driveBetween(from, to)) { await phone.moveTo(at.lat, at.lng, 6); await sleep(45); }
};
same('standing at the kitchen the map shows the way to the first door, and offers nothing to press on it',
  [(await camera(phone)).view, (await camera(phone)).centrar, (await camera(phone)).whole, (await camera(phone)).arrow], ['both', false, false, false]);
await drive(WHERE.kitchen, WHERE['fA:a1']);
check('driving, the van is an arrow the way it is going', (await camera(phone)).arrow, JSON.stringify(await camera(phone)));
check('and the map has gone onto the van and come three kilometres with it: the van near the middle, close in, the whole way one button off',
  await onVan(phone), JSON.stringify(await camera(phone)));
today = await until(async () => { const found = await dayNow(); return found?.startedAt ? found : null; });
same('leaving the kitchen is written down by itself, with who is driving',
  [today?.courier?.name, today?.courier?.packerId], ['Juan Reparte', 'p1']);

// At the door.
check('at the door the screen says so', await until(async () => /llegaste/i.test(await panelText())), await panelText());
await shot(phone, '08-deliver-here');
await go().click();
today = await until(async () => { const found = await dayNow(); return found?.done?.['fA:a1'] ? found : null; });
check('confirming writes the stop down: when, by whom, and where the phone was',
  today && today.done['fA:a1'].by === 'Juan Reparte' && Math.abs(today.done['fA:a1'].at - Date.now()) < 60000
  && today.done['fA:a1'].lat === WHERE['fA:a1'].lat && today.done['fA:a1'].lng === WHERE['fA:a1'].lng, JSON.stringify(today?.done));
check('and the next stop comes up by itself, with what is left',
  await until(async () => /1 de 4 entregadas \| Quedan 3 bolsas.*siguiente parada \| 2 de 4 \|.*Berry Fields \| Campo Sur/i.test(await panelText())),
  await panelText());
same('the row of the day moved on with it, and so did the number on the stop', [await pieces(),
  await phone.page.locator('.ent-nav__num').getAttribute('data-n')], [['is-done', 'is-now', 'todo', 'todo'], '2']);
// A second tap meant for the first stop must not confirm the second.
await go().click();
await sleep(400);
same('a second tap straight after does nothing: not the next stop, not a question',
  [!!(await dayNow()).done['fB:b1'], await phone.page.locator('.scrim').count()], [false, 0]);
same('the kitchen\'s count is untouched by the phone', today.load['fA:a1'], { people: 2, plates: 3, bags: 1 });
check('and the map moves to show the van and that next stop', await inView(phone));

// The way it came is the road to that door from now on.
const learned = await until(async () => read('roadLegs/kitchen>fA:a1'));
const drawn = learned ? decodePolyline(learned.line, 5) : [];
check('the road just driven is written down: from the kitchen to that door, as the van went',
  learned && learned.from === 'kitchen' && learned.to === 'fA:a1' && learned.by === 'Juan Reparte'
  && learned.m > 3600 && learned.m < 4000 && drawn.length >= 3
  && Math.abs(drawn[0][0] - WHERE.kitchen.lat) < 0.001 && Math.abs(drawn[drawn.length - 1][1] - WHERE['fA:a1'].lng) < 0.001
  // …round the corner, not across the field.
  && drawn.some((point) => Math.abs(point[0] - WHERE.kitchen.lat) < 0.0005 && Math.abs(point[1] - WHERE['fA:a1'].lng) < 0.0005),
  JSON.stringify(learned));

// Taken back, from the strip that says what was just confirmed.
await phone.page.locator('.ent-nav__undo button').click();
today = await until(async () => { const found = await dayNow(); return found && !found.done?.['fA:a1'] ? found : null; });
check('«Deshacer» takes the stop back, and it is the one in hand again',
  today && await until(async () => /siguiente parada \| 1 de 4/i.test(await panelText())), await panelText());
await sleep(1400);
await go().click();
await until(async () => (await dayNow())?.done?.['fA:a1']);
await until(async () => /2 de 4/.test(await panelText()));

// From five kilometres away, it asks.
await sleep(1400);
await go().click();
check('confirming a stop from far away is asked about first',
  await until(async () => (await phone.sheet().innerText()).includes('¿Confirmar desde aquí?')), await phone.text('body'));
await phone.sheet().getByRole('button', { name: 'No', exact: true }).click();
await sleep(600);
check('and "No" leaves it unconfirmed', !(await dayNow()).done['fB:b1']);

// Every stop, behind the button at the top; one of them taken out of its turn.
await phone.page.getByRole('button', { name: 'Todas las paradas' }).click();
let listed = await until(async () => { const words = (await phone.sheet().innerText()).replace(/\s*\n\s*/g, ' | '); return /por entregar/i.test(words) ? words : ''; });
check('the list has what is left, what was handed over, and what carries nothing today',
  /por entregar \| 3 \|.*Campo Sur.*Casa 2.*Bloque Norte.*entregadas \| 1 \|.*Casa 1.*2 paradas no llevan pedido hoy/i.test(listed), listed);
await phone.sheet().locator('.ent-stop', { hasText: 'Bloque Norte' }).click();
await until(async () => (await phone.sheet().innerText()).includes('Ir a esta parada ahora'));
check('somebody who only delivers is not offered to move a saved point',
  !(await phone.sheet().innerText()).includes('Corregir la ubicación'));
await phone.sheet().getByRole('button', { name: 'Ir a esta parada ahora' }).click();
check('a stop can be taken out of its turn: it becomes the one in hand',
  await until(async () => /parada escogida \| 4 de 4 \|.*Mucci Farms \| Bloque Norte/i.test(await panelText())), await panelText());
same('and the pin that is marked is its own', await phone.page.locator('.ent-mark--next').innerText(), '4');
check('with the map on it', await inView(phone));
await sleep(600);
await phone.moveTo(WHERE['fA:a3'].lat, WHERE['fA:a3'].lng, 6);
await until(async () => /llegaste/i.test(await panelText()));
await go().click();
check('a stretch the phone did not see the whole of is not kept as a road', !(await read('roadLegs/fA:a1>fA:a3')));
check('after it, the route picks up where it was',
  await until(async () => (await dayNow())?.done?.['fA:a3'])
  && await until(async () => /2 de 4 entregadas.*siguiente parada \| 2 de 4 \|.*Campo Sur/i.test(await panelText())), await panelText());

check('and the map is on the next stop again, five kilometres off, without anybody touching it', await inView(phone));

// A hand on the map stops it following; one button brings it back.
await phone.page.mouse.move(195, 250);
await phone.page.mouse.down();
await phone.page.mouse.move(120, 180, { steps: 6 });
await phone.page.mouse.up();
check('dragging the map leaves it where it was put, and offers the way back by name',
  await until(async () => { const now = await camera(phone); return now.view === 'free' && now.centrar && !now.whole; })
  && (await phone.page.locator('.ent-nav__locate').innerText()).trim() === 'Centrar', JSON.stringify(await camera(phone)));
await phone.page.locator('.ent-nav__locate').click();
check('«Centrar» puts the map on the van, close in, and the way back is gone again', await onVan(phone), JSON.stringify(await camera(phone)));
await phone.page.locator('.ent-nav__whole').click();
check('from there the way to the stop in hand, whole, is one button off: the van and the door both on the screen, until the map is centred again',
  await until(async () => {
    const now = await camera(phone);
    const inside = (at) => !!at && at.every((part) => part > 0.04 && part < 0.96);
    return now.view === 'both' && now.centrar && !now.whole && inside(now.van) && inside(now.pin);
  }), JSON.stringify(await camera(phone)));
await phone.page.locator('.ent-nav__locate').click();
check('and «Centrar» again goes back to the van', await onVan(phone), JSON.stringify(await camera(phone)));

/* ================================================================================== */
section('Delivering: the notes');

// The drivers' own note about a door.
await phone.page.locator('.ent-nav__more').getByRole('button', { name: 'Nota rápida' }).click();
await phone.sheet().locator('#ent-note').fill('  Portón azul,   tocar el claxon ');
await phone.sheet().getByRole('button', { name: 'Guardar la nota' }).click();
let note = await until(async () => read('placeNotes/fB:b1'));
same('a quick note is kept for that stop, tidy, with who wrote it',
  [note?.key, note?.farmId, note?.locationId, note?.text, note?.by], ['fB:b1', 'fB', 'b1', 'Portón azul, tocar el claxon', 'Juan Reparte']);
check('and is on the stop from then on', await until(async () => /nota rápida \| Portón azul, tocar el claxon/i.test(await panelText())), await panelText());
await sleep(600);
await shot(phone, '09-deliver-note');
await phone.page.locator('.ent-nav__more').getByRole('button', { name: 'Cambiar la nota' }).click();
await until(async () => await phone.sheet().locator('#ent-note').inputValue() === 'Portón azul, tocar el claxon');
check('it says who wrote it', (await phone.sheet().innerText()).includes('La escribió Juan Reparte'));
await phone.sheet().getByRole('button', { name: 'Borrar la nota' }).click();
check('and can be taken away', await until(async () => !(await read('placeNotes/fB:b1')))
  && await until(async () => !/nota rápida \| Portón/i.test(await panelText())));
await sleep(600);

// What the office wrote in a client's file reaches the stop that person eats at.
const office2 = await open(site, { path: '/', viewport: { width: 1366, height: 768 }, gps: null });
await panelIn(office2);
const eva = await read('clients/c5');
await seed({ 'clients/c5': { ...eva, notes: 'Dejar con el encargado, no en la puerta' } });
today = await until(async () => { const found = await dayNow(); return found?.notes?.['fB:b1']?.length ? found : null; }, { ms: 20000 });
same('a note written in a client\'s file goes out with the day\'s count, under that person\'s stop',
  today?.notes, { 'fB:b1': [{ name: 'Eva Mora', text: 'Dejar con el encargado, no en la puerta' }] });
check('and shows on the phone at that stop, as the office\'s',
  await until(async () => /nota de la oficina \| Eva Mora: Dejar con el encargado, no en la puerta/i.test(await panelText())), await panelText());
same('the phone cannot change it: the database refuses',
  await phone.page.evaluate(async (day) => {
    const fb = await import('/js/firebase.js');
    try { await fb.updateDoc(fb.doc(fb.db, 'deliveryDays', `${day}_l1`), { notes: {} }); return 'ok'; } catch (error) { return error.code; }
  }, DAY), 'permission-denied');
await phone.page.locator('.ent-nav__panel .ent-onote').click();
check('opened, it says where it is written and that it is not changed here',
  await until(async () => (await phone.sheet().innerText()).includes('Desde aquí no se puede cambiar')));
same('with nothing to type into', await phone.sheet().locator('textarea, input').count(), 0);
await phone.sheet().locator('.sheet__head button').click();
await sleep(500);
await shot(phone, '10-deliver-office-note');

// A small phone, and a stop with a lot to say: what is read is what scrolls, never the button.
await phone.page.setViewportSize({ width: 360, height: 470 });
await sleep(500);
same('on a small phone the note may have to be scrolled to, but the big button and the two small ones are whole and on the screen',
  await phone.page.evaluate(() => {
    const box = (one) => one.getBoundingClientRect();
    const info = document.querySelector('.ent-nav__info');
    const panel = box(document.querySelector('.ent-nav__panel'));
    const big = box(document.querySelector('.ent-go'));
    const small = [...document.querySelectorAll('.ent-nav__more .btn')].map(box);
    const whole = (one) => one.top >= panel.top && one.bottom <= window.innerHeight && one.left >= 0 && one.right <= window.innerWidth;
    return [info.scrollHeight > info.clientHeight, getComputedStyle(info).overflowY, whole(big), small.length, small.every(whole),
      big.height >= 60, box(document.querySelector('.ent-nav__mapwrap')).height >= 100];
  }), [true, 'auto', true, 2, true, true, true]);
await phone.page.setViewportSize({ width: 390, height: 844 });
await sleep(500);
// A note for today only, and then none at all.
await seed({ 'clients/c5': { ...eva, notes: '', notaDelDia: 'Recoge su hermano', notaDelDiaOn: DAY } });
check('a note for today is said as today\'s',
  await until(async () => /Eva Mora: Hoy: Recoge su hermano/.test(await panelText()), { ms: 20000 }), await panelText());
await seed({ 'clients/c5': eva });
check('a note taken out of the file leaves the phone', await until(async () => !/nota de la oficina/i.test(await panelText()), { ms: 20000 }), await panelText());
same('no errors on the panel that published them', office2.errors, []);
await office2.close();

/* ================================================================================== */
section('Delivering: places nobody had saved');

await phone.moveTo(WHERE['fB:b1'].lat, WHERE['fB:b1'].lng, 6);
await until(async () => /llegaste/i.test(await panelText()));
await go().click();
await until(async () => /siguiente parada \| 3 de 4 \|.*Casa 2/i.test(await panelText()));

// A stop nobody has stood at: whoever gets there saves it, permission or not.
const farmNow = await read('farms/fA');
const { a2: gone, ...restGeo } = farmNow.geo;
await seed({ 'farms/fA': { ...farmNow, geo: restGeo } });
check('a stop with no point says so, and offers to save it',
  await until(async () => /sin ubicación \|.*Casa 2.*Todavía no tiene ubicación guardada.*Guardar ubicación/i.test(await panelText())), await panelText());
same('it is not on the map', await phone.page.locator('.ent-mark--next').count(), 0);
await phone.moveTo(WHERE['fA:a2'].lat, WHERE['fA:a2'].lng, 9);
await phone.page.locator('.ent-nav__more').getByRole('button', { name: 'Guardar ubicación' }).click();
await until(async () => (await phone.sheet().innerText()).includes('±'));
await phone.sheet().getByRole('button', { name: 'Guardar este punto' }).click();
const saved2 = await until(async () => { const found = await read('farms/fA'); return found?.geo?.a2 ? found : null; });
same('the driver saves it from where they stand, under their name',
  [saved2?.geo?.a2?.lat, saved2?.geo?.a2?.lng, saved2?.geo?.a2?.acc, saved2?.geo?.a2?.by], [42.0719, -82.6217, 9, 'Juan Reparte']);
same('and nothing else about the farm moved', [saved2?.name, saved2?.locations?.length, saved2?.geo?.a1?.by], ['Mucci Farms', 4, ADMIN.name]);
check('and it is on the map at once', await until(async () => await phone.page.locator('.ent-mark--next').count() === 1));
await sleep(600);

// A house that was not on anybody's list.
await phone.moveTo(42.0744, -82.6190, 7);
await phone.page.getByRole('button', { name: 'Todas las paradas' }).click();
await phone.sheet().getByRole('button', { name: 'Otra parada: farma o ubicación nueva' }).click();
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

// The last one, and done.
await phone.moveTo(WHERE['fA:a2'].lat, WHERE['fA:a2'].lng, 6);
await until(async () => /llegaste/i.test(await panelText()));
await go().click();
check('with every stop confirmed the screen says so, and the one button is "finish"',
  await until(async () => /4 de 4 entregadas \| .*Todo entregado.*Terminar la entrega/i.test(await panelText())), await panelText());
await shot(phone, '11-deliver-all-done');
await sleep(1400);
await go().click();
today = await until(async () => { const found = await dayNow(); return found?.finishedAt ? found : null; });
check('finishing closes the day\'s delivery', today && Object.keys(today.done).length === 4 && today.finishedAt >= today.startedAt,
  JSON.stringify(today));
check('and goes back to the libreta, marked as delivered', await until(() => phone.says('Entregada hoy')), await phone.text());
check('with the morning, door by door, all of it ticked and timed',
  await until(async () => {
    const rows = await dayRows(phone);
    return rows.length === 4 && rows.every((row) => /^is-done: [^|]+ \| [^|]+ \| \d{1,2}:\d{2}/.test(row));
  }), JSON.stringify(await dayRows(phone)));
await shot(phone, '12-courier-done');

// Opened again: the road is on the phone, nobody is asked for it twice.
await phone.page.getByRole('button', { name: 'Ver la entrega de hoy' }).click();
check('the finished delivery can be looked at', await until(async () => /Entrega terminada/i.test(await panelText())), await panelText());
same('all morning, nothing was asked of any routing server', phone.asked, []);
await phone.page.getByRole('button', { name: 'Volver', exact: true }).first().click();
await until(() => phone.says('Entregada hoy'));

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

/* ================================================================================== */
section('The road, once somebody has driven it');

// Libreta 2: its one door of today has a point, and a van has already driven there from the kitchen.
const farmC = await read('farms/fC');
await seed({
  'farms/fC': { ...farmC, geo: { c1: { ...WHERE['fC:c1'], acc: 6, at: Date.now() - 86400000, by: 'Lupe Cocina' } } },
  'roadLegs/kitchen>fC:c1': {
    from: 'kitchen', to: 'fC:c1', line: roadLine(WHERE.kitchen, WHERE['fC:c1']), m: 4930, s: 380,
    at: Date.now() - 86400000, by: 'Lupe Cocina', day: '2026-12-01',
  },
});
const second = await open(site, { path: '/entregas', gps: { ...WHERE.kitchen, acc: 5 } });
await officeIn(second);
same('the office, with both libretas in hand, sees a card for each and no door-by-door list',
  [await second.page.locator('.ent-trip').count(), await second.page.locator('.ent-day').count()], [2, 0]);
await card(second, 'Libreta 2').getByRole('button', { name: 'Entregar', exact: true }).click();
const secondPanel = async () => (await second.page.locator('.ent-nav__panel').innerText()).replace(/\s*\n\s*/g, ' | ');
check('on any phone, any morning after, the stop comes with the distance by that road and the time it takes',
  await until(async () => /siguiente parada \| 1 de 1 \| 4\.9 km · 6 min \| Del Lago \| Casa Azul/i.test(await secondPanel()), { ms: 12000 }), await secondPanel());
const strokes = await roadsOn(second);
check('the road is drawn solid, there and back, with no guide lines left',
  strokes.some(([colour, dash]) => colour === '#f2700f' && !dash) && strokes.every(([, dash]) => !dash) && strokes.length === 3,
  JSON.stringify(strokes));
check('framed by itself: the van and the door both on the screen', await inView(second));
await sleep(700);
await shot(second, '13-learned-road');
// Half-way along it.
await second.moveTo(WHERE.kitchen.lat, WHERE['fC:c1'].lng, 6);
check('along the way the distance left is counted along the road', await until(async () => /2\.[67] km · 3 min/.test(await secondPanel())), await secondPanel());
// Off it, the screen says it is guessing.
await second.moveTo(42.0450, -82.5500, 6);
check('off that road the distance goes back to an estimate, with a dotted line to the door',
  await until(async () => /≈ \d\.\d km/.test(await secondPanel()))
  && await until(async () => (await second.page.locator('.leaflet-overlay-pane path[stroke-dasharray="2 11"]').count()) === 1), await secondPanel());
check('the office looking at the map does not start anybody\'s delivery', !(await read(`deliveryDays/${DAY}_l2`))?.startedAt);

// With no signal for the map's squares: everything but the picture of the streets.
const dark = await open(site, { path: '/entregas', gps: { ...WHERE.kitchen, acc: 5 }, map: false });
await officeIn(dark);
await card(dark, 'Libreta 2').getByRole('button', { name: 'Entregar', exact: true }).click();
check('with the streets\' picture not loading, the stop, its pin, the road and the button are all still there',
  await until(async () => (await dark.page.locator('.ent-go').count()) === 1 && (await dark.page.locator('.ent-mark--next').count()) === 1
    && (await roadsOn(dark)).length === 3, { ms: 12000 }), await dark.text());
same('no errors on either', [second.errors, dark.errors], [[], []]);
same('and still nothing asked of a routing server', [second.asked, dark.asked], [[], []]);
// A phone with no signal does not keep knocking: a square is asked for three times at the very most.
const most = (app) => Math.max(0, ...Object.values(app.tiles.reduce((count, one) => ({ ...count, [one.url]: (count[one.url] || 0) + 1 }), {})));
await second.close();

// A road nobody had looked at this close: the map's servers say "not found" for a square while they draw it.
const late = await open(site, { path: '/entregas', gps: { ...WHERE.kitchen, acc: 5 }, map: 'late' });
await officeIn(late);
await card(late, 'Libreta 2').getByRole('button', { name: 'Entregar', exact: true }).click();
await until(async () => (await late.page.locator('.ent-mark--next').count()) === 1, { ms: 12000 });
const squaresOn = (app) => app.page.evaluate(() => {
  const all = [...document.querySelectorAll('img.leaflet-tile')];
  return { all: all.length, drawn: all.filter((img) => img.classList.contains('leaflet-tile-loaded') && img.naturalWidth > 0).length };
});
await sleep(2500);
const atFirst = await squaresOn(late);
check('a square that did not come the first time is a grey patch at first', atFirst.all > 0 && atFirst.drawn === 0, JSON.stringify(atFirst));
check('and is asked for again by itself a few seconds later, and drawn',
  await until(async () => { const now = await squaresOn(late); return now.all > 0 && now.drawn === now.all; }, { ms: 12000 }), JSON.stringify(await squaresOn(late)));
same('asked for twice, not more', most(late), 2);
check('while the phone with no signal at all gave up after three', await until(() => most(dark) === 3, { ms: 20000 }) && (await sleep(1500), most(dark) === 3), String(most(dark)));
same('no errors on that phone', late.errors, []);
await late.close();
await dark.close();

await closeBrowser();
await site.close();
await stopDatabase();
process.exit(tally());
