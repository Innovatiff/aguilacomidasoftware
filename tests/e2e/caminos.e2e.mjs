/**
 * The road to every stop, and every stop on the list.
 *
 * Two things a driver must be able to count on in «Entregar»:
 *
 *   **The way there.** With the kitchen's key, the map draws the road to each
 *   stop. One place the map provider cannot get to used to cost the whole
 *   day its roads — they answer «no solution» for the drive, not for the
 *   stretch — and a van that was not standing on the road it had been shown
 *   got a dotted straight line. Now the drive is asked for in pieces until
 *   only that one stretch has no road, and a van off its road has the road
 *   asked for from where it is.
 *
 *   **Nobody left off.** A stop is on the day's list because somebody eats
 *   there, not because it has a point. A house nobody has stood at, a farm
 *   with no houses at all, somebody whose house was taken off the farm's
 *   list: each is a stop, in its turn, and the map says how many it cannot
 *   draw.
 *
 *   tests/e2e/run.sh caminos.e2e.mjs
 */

import {
  startDatabase, stopDatabase, seed, read, account, startSite, open, closeBrowser,
  check, same, section, tally, until, sleep, todayKey,
} from './harness.mjs';
import {
  ADMIN, WHERE, baseSeed, farm, person,
} from './seeds.mjs';
import { phoneLogin, courierCode } from '../../js/lib/pin.js';
import { GOOD_KEY, CREDIT } from '../esri-fake.mjs';

const SHOTS = process.env.SHOTS || '';
const shot = async (app, name) => { if (SHOTS) await app.page.screenshot({ path: `${SHOTS}/${name}.png` }); };
const DAY = todayKey();
const point = (key) => ({ ...WHERE[key], acc: 6, at: Date.now() - 86400000, by: 'Alan Oficina' });

/* --- A kitchen with a key, a route, and three stops nobody has a point for ----------- */

await startDatabase();
const docs = baseSeed();
docs['farms/fA'].geo = { a1: point('fA:a1'), a2: point('fA:a2'), a3: point('fA:a3') };
docs['farms/fB'].geo = { b1: point('fB:b1') };
// A farm with one house nobody has stood at yet, and a farm with no houses at all: its people are «Sin ubicación».
docs['farms/fE'] = farm('Granja Nueva', [['e1', 'Casa Nueva']]);
docs['farms/fD'] = farm('Rancho Solo', []);
docs['clients/c7'] = person('Gema Sola', 'fD', 'Rancho Solo', '', '');
docs['clients/c8'] = person('Hugo Nuevo', 'fE', 'Granja Nueva', 'e1', 'Casa Nueva');
// …and somebody of Mucci whose house was taken off the farm's list.
docs['clients/c9'] = person('Iris Suelta', 'fA', 'Mucci Farms', 'gone', 'Casa 9');
docs['config/packing'].lines[0].placeIds.push('fE:e1', 'fD:');
// And a farm registered yesterday that nobody has put in a libreta: its food is packed by nobody, and rides in no van.
docs['farms/fF'] = farm('Los Pinos', [['f1', 'Casa 1']]);
docs['clients/c10'] = person('Julia Pino', 'fF', 'Los Pinos', 'f1', 'Casa 1');
docs['routes/base'] = { kitchen: point('kitchen') };
docs['routes/maps'] = { esriKey: GOOD_KEY, expires: '2099-01-01', credit: CREDIT, updatedByName: ADMIN.name };
const RIDDEN = ['fA:a1', 'fB:b1', 'fA:a2', 'fA:a3'];
docs['routes/l1'] = {
  lineId: 'l1', order: RIDDEN, roundTrip: true,
  recorded: { at: Date.now() - 86400000, by: 'Alan Oficina', runId: 'r1', order: RIDDEN },
};
const CODE = 'K7M2X9QD';
const login = phoneLogin(CODE);
docs[`deliveryAccounts/${login.email}`] = { email: login.email, code: CODE, label: 'Camioneta 1', account: 'ready' };
docs[`couriers/${courierCode('4821')}`] = { packerId: 'p1', name: 'Juan Reparte', lineId: 'l1', canRoute: false };
await seed(docs);
await account(ADMIN.email, ADMIN.password);
await account(login.email, login.password);
const site = await startSite();

/* --- helpers on a page ------------------------------------------------------------ */

const panelOf = async (app) => (await app.page.locator('.ent-nav__panel').innerText()).replace(/\s*\n\s*/g, ' | ');
/** The lines on the map as [colour, dashes] — not the circle of doubt round the van. */
const roadsOn = (app) => app.page.locator('.leaflet-overlay-pane path').evaluateAll((paths) => paths
  .map((path) => [path.getAttribute('stroke'), path.getAttribute('stroke-dasharray') || ''])
  .filter(([colour]) => colour && colour !== 'none'));
const dashes = async (app) => (await roadsOn(app)).map(([, dash]) => dash).sort();
/** The roads asked of the map provider: how many places each question had, and where it started. */
const asked = (app) => app.esri.filter((one) => one.kind === 'route');
const sizes = (app) => asked(app).map((one) => one.stops);
const kept = (app) => app.page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('aguila.roads.v1') || '{"legs":{}}').legs).length);
const pinsOn = (app) => app.page.locator('.ent-mark--todo, .ent-mark--next').allInnerTexts();
const typePin = async (app, pin) => {
  for (const digit of pin) await app.page.locator('.ent-key', { hasText: new RegExp(`^${digit}$`) }).click();
};
const go = (app) => app.page.locator('.ent-go');
const ORANGE = '#f2700f';

/* ================================================================================== */
section('The kitchen counts everybody — also where there is no house, and no point');

// Nobody seeded today's count: one of the kitchen's computers is open, and it publishes it.
const panel = await open(site, { path: '/', viewport: { width: 1366, height: 768 }, gps: null });
await until(async () => (await panel.text()).includes('Panel de la cocina'));
await panel.page.locator('input[name="email"]').fill(ADMIN.email);
await panel.page.locator('input[name="password"]').fill(ADMIN.password);
await panel.page.getByRole('button', { name: 'Entrar', exact: true }).click();
await until(async () => (await panel.text()).includes('Inicio'), { ms: 12000 });
const counted = await until(async () => { const day = await read(`deliveryDays/${DAY}_l1`); return day?.load ? day : null; }, { ms: 20000 });
same('today\'s count has seven stops: the four of the route, the house with no point, and the two with no house',
  Object.keys(counted?.load || {}).sort(), ['fA:', 'fA:a1', 'fA:a2', 'fA:a3', 'fB:b1', 'fD:', 'fE:e1']);
same('the farm with no houses carries its one person\'s bag', counted?.load?.['fD:'], { people: 1, plates: 1, bags: 1 });
same('and the totals are everybody', [counted?.totals?.stops, counted?.totals?.people, counted?.totals?.bags], [7, 8, 7]);
same('with the count goes who has food today and is in no libreta: the place and how many, nobody\'s name',
  counted?.unplaced, [{ farm: 'Los Pinos', place: 'Casa 1', people: 1 }]);

/* ================================================================================== */
section('One stop the map provider cannot reach does not cost the others their roads');

const phone = await open(site, { path: '/entregas#activar=K7M2-X9QD', gps: { ...WHERE.kitchen, acc: 6 } });
// Their map has Casa 2 on a road that goes nowhere: any drive through it has «no solution», whole.
phone.provider.cut = [[WHERE['fA:a2'].lat, WHERE['fA:a2'].lng]];
await until(() => phone.says('¿Quién entrega?'), { ms: 20000 });
await typePin(phone, '4821');
await until(() => phone.says('paradas hoy'), { ms: 15000 });
const home = await phone.text();
check('the home counts the seven, and loads the van against all of them',
  /\| 7 \| paradas hoy \| 7 \| bolsas/.test(home) && /HOY, EN ESTE ORDEN \| 7 \|/i.test(home), home.slice(0, 500));
check('it says before leaving that three of today\'s stops are not on the map',
  home.includes('3 paradas de hoy no tienen punto: están en la lista, no en el mapa'), home.slice(0, 500));
check('and that one place with food today is on no van\'s list — where, how many, and what to do',
  home.includes('1 ubicación con pedido hoy no está en ninguna libreta') && home.includes('Los Pinos · Casa 1 (1 persona)')
  && home.includes('Ninguna camioneta lo lleva. Avisa a la cocina antes de salir.') && !home.includes('Julia'), home.slice(0, 500));
same('and which: each is marked on the list',
  await phone.page.locator('.ent-day__stop').evaluateAll((rows) => rows.map((row) => [
    row.querySelector('.ent-day__farm').textContent.trim(), row.querySelector('.ent-day__place').textContent.trim(),
    row.querySelector('.ent-day__nopin')?.textContent.trim() || '',
  ]).filter(([, , mark]) => mark)),
  [['Mucci Farms', 'Sin ubicación', 'Sin punto'], ['Granja Nueva', 'Casa Nueva', 'Sin punto'], ['Rancho Solo', 'Sin ubicación', 'Sin punto']]);
if (SHOTS) {
  await phone.page.locator('.ent-day__nopin').first().scrollIntoViewIfNeeded();
  await sleep(300);
  await shot(phone, 'k00-home-says-what-is-not-on-the-map');
}
await phone.page.getByRole('button', { name: 'Entregar', exact: true }).click();
check('Entregar opens on the first of seven', await until(async () => /siguiente parada \| 1 de 7/i.test(await panelOf(phone)), { ms: 15000 }), await panelOf(phone));

// The kitchen, Casa 1, Campo Sur, Casa 2, Bloque Norte, the kitchen: asked for whole — no answer;
// its first half — two roads; its second half — no answer; Campo Sur to Casa 2 alone — none, and
// so it is Casa 2 that has no road; and what is left that can have one: Bloque Norte to the kitchen.
check('the drive is asked for whole, and then in pieces until the one stretch is found',
  await until(() => JSON.stringify(sizes(phone)) === JSON.stringify([6, 3, 4, 2, 2]), { ms: 15000 }), JSON.stringify(sizes(phone)));
check('every question in the order the van drives, never their own re-ordering', asked(phone).every((one) => one.best === 'false' && one.token === GOOD_KEY));
check('the three stretches that have a road are drawn as roads, and only the two that touch that stop are guides',
  await until(async () => JSON.stringify(await dashes(phone)) === JSON.stringify(['', '', '', '', '6 9', '6 9']), { ms: 10000 }),
  JSON.stringify(await roadsOn(phone)));
check('the way to the first stop is by road, with its minutes', await until(async () => /\d\.\d km · \d+ min/.test(await panelOf(phone)) && !/≈/.test(await panelOf(phone))), await panelOf(phone));
same('three roads are kept on the phone', await kept(phone), 3);
const none = await phone.page.evaluate(() => JSON.parse(localStorage.getItem('aguila.roads.none') || 'null'));
same('and what has no road is written down: the one stretch that was asked for alone, and the place',
  [Object.keys(none?.pairs || {}).length, Object.keys(none?.lost || {})], [1, ['42.07190,-82.62170']]);
await shot(phone, 'k01-one-stop-without-a-road');

await sleep(2500);
same('nothing more is asked while the screen stays open', sizes(phone).length, 5);
await phone.page.reload();
await until(() => phone.says('paradas hoy'), { ms: 15000 });
await phone.page.getByRole('button', { name: 'Entregar', exact: true }).click();
await until(async () => /siguiente parada \| 1 de 7/i.test(await panelOf(phone)), { ms: 15000 });
check('opened again, the roads are there', await until(async () => JSON.stringify(await dashes(phone)) === JSON.stringify(['', '', '', '', '6 9', '6 9']), { ms: 10000 }), JSON.stringify(await roadsOn(phone)));
await sleep(2500);
same('and nothing is asked a second time — not the drive, not the stretch that has no road', sizes(phone).length, 5);

/* ================================================================================== */
section('A van that is not on the road it was shown has the road asked for from where it is');

// A kilometre and a quarter east of the kitchen: somebody who left from home, or took another way.
const AWAY = { lat: 42.0530, lng: -82.5840 };
await phone.moveTo(AWAY.lat, AWAY.lng, 8);
check('the road to the stop in hand is asked for from the van: one question, two places, starting where it is',
  await until(() => sizes(phone).length === 6, { ms: 12000 }), JSON.stringify(asked(phone).slice(-2)));
const fromHere = asked(phone)[5];
same('…from the van\'s own position', [fromHere?.stops, fromHere?.best, fromHere?.from?.[0], fromHere?.from?.[1]], [2, 'false', AWAY.lat, AWAY.lng]);
check('it is drawn as the road in hand — a line, not dots — and the road from the kitchen steps back',
  await until(async () => {
    const lines = await roadsOn(phone);
    return lines.filter(([colour, dash]) => colour === ORANGE && !dash).length === 1 && !lines.some(([, dash]) => dash === '2 11');
  }, { ms: 10000 }), JSON.stringify(await roadsOn(phone)));
same('with the day\'s roads still there', await dashes(phone), ['', '', '', '', '', '6 9', '6 9']);
check('the distance is by that road, with its minutes', await until(async () => /\d\.\d km · \d+ min/.test(await panelOf(phone)) && !/≈/.test(await panelOf(phone))), await panelOf(phone));
same('nothing of it is kept on the phone: tomorrow the van will be somewhere else', await kept(phone), 3);
if (SHOTS) await sleep(1800);     // the map has finished coming in on the van
await shot(phone, 'k02-road-from-the-van');

// Driving along it: it is the road, and nobody is asked again.
await phone.moveTo(AWAY.lat, -82.5905, 7);
await sleep(2500);
same('on that road, nothing more is asked', sizes(phone).length, 6);
check('and the distance follows the van', /\d\.\d km · \d+ min/.test(await panelOf(phone)) && !/≈/.test(await panelOf(phone)), await panelOf(phone));
// Off it again a moment later: dots while it waits — not a question at every corner.
await phone.moveTo(42.0462, -82.5905, 7);
check('off it, the dotted line is back', await until(async () => (await roadsOn(phone)).some(([colour, dash]) => colour === ORANGE && dash === '2 11'), { ms: 8000 }), JSON.stringify(await roadsOn(phone)));
await sleep(3000);
same('and it is not asked for again within the minute', sizes(phone).length, 6);

/* ================================================================================== */
section('Every stop of the day is on the list — with or without a point');

const pill = phone.page.locator('.ent-nav__unpinned');
same('the map says how many of the stops still to do it cannot draw', (await pill.innerText()).trim(), '3 paradas sin punto');
same('the four that have a point are on it, numbered as on the list', (await pinsOn(phone)).sort(), ['1', '2', '3', '4']);
check('the count at the top is of all seven', /0 de 7 entregadas/.test(await panelOf(phone)), await panelOf(phone));
await pill.click();
const rows = () => phone.sheet().locator('.ent-stop').evaluateAll((list) => list.map((row) => [
  row.querySelector('.ent-stop__n')?.textContent.trim(),
  row.querySelector('.ent-stop__farm')?.textContent.trim(),
  row.querySelector('.ent-stop__place')?.textContent.trim(),
  row.querySelector('.badge')?.textContent.trim() || '',
]));
await until(async () => (await rows()).length === 7);
same('pressed, it opens the list: the seven, in the order they are driven',
  await rows(), [
    ['1', 'Mucci Farms', 'Casa 1', ''],
    ['2', 'Berry Fields', 'Campo Sur', ''],
    ['3', 'Mucci Farms', 'Casa 2', ''],
    ['4', 'Mucci Farms', 'Bloque Norte', ''],
    // Somebody of Mucci in none of its houses: with the rest of Mucci, not at the end of the day.
    ['5', 'Mucci Farms', 'Sin ubicación', 'Sin punto'],
    ['6', 'Granja Nueva', 'Casa Nueva', 'Sin punto'],
    ['7', 'Rancho Solo', 'Sin ubicación', 'Sin punto'],
  ]);
check('the list says it too: the place no libreta carries is not one of its stops, and is not forgotten',
  /1 ubicación con pedido hoy no está en ninguna libreta.*Los Pinos · Casa 1 \(1 persona\)/s.test(await phone.sheet().innerText()), (await phone.sheet().innerText()).slice(0, 300));
await shot(phone, 'k03-list-with-stops-without-a-point');
await phone.page.keyboard.press('Escape');
await until(async () => !(await phone.sheet().count()));

// The four with a point, each from its door.
for (const [n, key, name] of [[1, 'fA:a1', 'Casa 1'], [2, 'fB:b1', 'Campo Sur'], [3, 'fA:a2', 'Casa 2'], [4, 'fA:a3', 'Bloque Norte']]) {
  await until(async () => new RegExp(`${n} de 7 \\|.*${name}`, 'i').test(await panelOf(phone)), { ms: 10000 });
  // The stop the map provider has no road to says so in words: a dotted line and nothing else reads as a broken map.
  const saysNoRoad = /El mapa no tiene camino hasta esta parada: la línea punteada es sólo una guía recta/.test(await panelOf(phone));
  if (n === 2) check('a stop with its road says nothing about roads', !saysNoRoad, await panelOf(phone));
  if (n === 3) check('the stop their map cannot reach says why its line is dotted, and what to do', saysNoRoad, await panelOf(phone));
  if (n === 3 && SHOTS) { await sleep(1500); await shot(phone, 'k04-no-road-says-so'); }
  await phone.moveTo(WHERE[key].lat, WHERE[key].lng, 6);
  await until(async () => /llegaste/i.test(await panelOf(phone)), { ms: 10000 });
  await sleep(1400);     // the button rests a moment after each stop
  await go(phone).click();
}

check('after the last stop on the map comes the fifth of seven: the people of Mucci with no house — it says it has no point, and offers to save it',
  await until(async () => /siguiente parada \| 5 de 7 \| sin ubicación \|.*Mucci Farms \| Sin ubicación.*Todavía no tiene ubicación guardada.*Guardar ubicación/i.test(await panelOf(phone)), { ms: 10000 }),
  await panelOf(phone));
same('nothing on the map is the stop in hand', await phone.page.locator('.ent-mark--next').count(), 0);
await phone.moveTo(42.0871, -82.6049, 9);
await sleep(1400);
await phone.page.locator('.ent-nav__more').getByRole('button', { name: 'Guardar ubicación' }).click();
await until(async () => (await phone.sheet().innerText()).includes('±'));
await phone.sheet().getByRole('button', { name: 'Guardar este punto' }).click();
const mucci = await until(async () => { const found = await read('farms/fA'); return found?.geo?._ ? found : null; });
same('whoever gets there saves where it is — the farm\'s own point for people in none of its houses',
  [mucci?.geo?._?.lat, mucci?.geo?._?.lng, mucci?.geo?._?.by, mucci?.locations?.length], [42.0871, -82.6049, 'Juan Reparte', 3]);
check('and it is on the map at once, with its number', await until(async () => (await phone.page.locator('.ent-mark--next').allInnerTexts()).join() === '5'));
same('two are left that the map cannot draw', (await pill.innerText()).trim(), '2 paradas sin punto');
await go(phone).click();

check('the sixth: the new farm\'s house nobody has stood at',
  await until(async () => /6 de 7 \| sin ubicación \|.*Granja Nueva \| Casa Nueva/i.test(await panelOf(phone)), { ms: 10000 }), await panelOf(phone));
await sleep(1400);
await go(phone).click();     // handed over without a point: nothing stands in the way of that
check('the seventh: the farm with no houses at all',
  await until(async () => /7 de 7 \| sin ubicación \|.*Rancho Solo \| Sin ubicación/i.test(await panelOf(phone)), { ms: 10000 }), await panelOf(phone));
same('one left', (await pill.innerText()).trim(), '1 parada sin punto');
await phone.moveTo(42.1203, -82.6411, 7);
await sleep(1400);
await phone.page.locator('.ent-nav__more').getByRole('button', { name: 'Guardar ubicación' }).click();
await until(async () => (await phone.sheet().innerText()).includes('±'));
await phone.sheet().getByRole('button', { name: 'Guardar este punto' }).click();
const solo = await until(async () => { const found = await read('farms/fD'); return found?.geo?._ ? found : null; });
same('a farm with no houses has its point from now on', [solo?.geo?._?.lat, solo?.geo?._?.lng, (solo?.locations || []).length], [42.1203, -82.6411, 0]);
check('the map has nothing left it cannot draw', await until(() => pill.isHidden()));
await go(phone).click();
check('all seven are handed over', await until(async () => /7 de 7 entregadas/.test(await panelOf(phone)) && /Todo entregado/i.test(await panelOf(phone)), { ms: 10000 }), await panelOf(phone));
const day = await until(async () => { const found = await read(`deliveryDays/${DAY}_l1`); return Object.keys(found?.done || {}).length === 7 ? found : null; }, { ms: 10000 });
same('and each is written down as delivered, by whom — the ones with no house among them',
  Object.keys(day?.done || {}).sort().map((key) => [key, day.done[key].by]),
  ['fA:', 'fA:a1', 'fA:a2', 'fA:a3', 'fB:b1', 'fD:', 'fE:e1'].map((key) => [key, 'Juan Reparte']));

same('no screen threw', [phone.errors, panel.errors], [[], []]);
await phone.close();
await panel.close();
await closeBrowser();
await site.close();
await stopDatabase();
process.exit(tally());
