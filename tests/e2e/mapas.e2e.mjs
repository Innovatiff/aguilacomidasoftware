/**
 * The map provider's key, end to end: with none, nobody is asked for
 * anything; the office pastes one in the panel; the phones show the road from
 * the first morning and the view from above; «Buscar el mejor orden» is
 * measured by road; a key that stops working breaks nothing; and taking it
 * away puts everything back.
 *
 * The provider here is a pretend one (tests/esri-fake.mjs): it answers the way
 * the real one is documented to, and every question put to it is written down
 * (`app.esri`). What the real one does with a real key is checked with a real
 * key, not here.
 *
 *   tests/e2e/run.sh mapas.e2e.mjs
 */

import {
  startDatabase, stopDatabase, seed, read, readAll, account, startSite, open, closeBrowser,
  check, same, section, tally, until, sleep, todayKey,
} from './harness.mjs';
import { ADMIN, WHERE, baseSeed, roadLine } from './seeds.mjs';
import { phoneLogin, courierCode } from '../../js/lib/pin.js';
import { GOOD_KEY, BAD_KEY, MAPS_ONLY_KEY, CREDIT } from '../esri-fake.mjs';

const SHOTS = process.env.SHOTS || '';
const shot = async (app, name) => { if (SHOTS) await app.page.screenshot({ path: `${SHOTS}/${name}.png` }); };
const DAY = todayKey();
const point = (key) => ({ ...WHERE[key], acc: 6, at: Date.now() - 86400000, by: 'Alan Oficina' });
const dayPlus = (days) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto' }).format(new Date(Date.now() + days * 86400000));

/* --- A kitchen with a route ridden in a poor order, and today counted ---------------- */

await startDatabase();
const docs = baseSeed();
docs['farms/fA'].geo = { a1: point('fA:a1'), a2: point('fA:a2'), a3: point('fA:a3') };
docs['farms/fB'].geo = { b1: point('fB:b1') };
docs['routes/base'] = { kitchen: point('kitchen') };
const RIDDEN = ['fA:a1', 'fB:b1', 'fA:a2', 'fA:a3'];
docs['routes/l1'] = {
  lineId: 'l1', order: RIDDEN, roundTrip: true,
  recorded: { at: Date.now() - 86400000, by: 'Alan Oficina', runId: 'r1', order: RIDDEN },
};
docs[`deliveryDays/${DAY}_l1`] = {
  date: DAY, lineId: 'l1', lineName: 'Libreta 1', loadAt: Date.now(), loadBy: 'x',
  load: {
    'fA:a1': { people: 2, plates: 3, bags: 1 }, 'fB:b1': { people: 1, plates: 2, bags: 1 },
    'fA:a2': { people: 1, plates: 1, bags: 1 }, 'fA:a3': { people: 1, plates: 1, bags: 1 },
  },
  totals: { stops: 4, people: 5, plates: 7, bags: 4 },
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
/** The lines on a map as [colour, dashes] — not the circle of doubt round the van. */
const roadsOn = (app) => app.page.locator('.leaflet-overlay-pane path').evaluateAll((paths) => paths
  .map((path) => [path.getAttribute('stroke'), path.getAttribute('stroke-dasharray') || ''])
  .filter(([colour]) => colour && colour !== 'none'));
/** The credit in the map's corner as it stands — and, with the provider's tag pressed, what opens from it. */
const credit = async (app) => (await app.page.locator('.ent-credit').innerText()).replace(/\s+/g, ' ').trim();
const creditOpened = async (app) => {
  await app.page.locator('.ent-credit__more').click();
  const words = (await app.page.locator('.ent-credit__box').innerText()).replace(/\s+/g, ' ').trim();
  await app.page.locator('.ent-credit__more').click();
  return [words, await app.page.locator('.ent-credit__box').count()];
};
const squares = (app) => app.page.evaluate(() => [...document.querySelectorAll('img.leaflet-tile')].map((img) => new URL(img.src).hostname));
const asked = (app, kind) => app.esri.filter((one) => one.kind === kind);
const switchOf = (app) => app.page.locator('.ent-nav__layers');
const typePin = async (app, pin) => {
  for (const digit of pin) await app.page.locator('.ent-key', { hasText: new RegExp(`^${digit}$`) }).click();
};
const toDeliver = async (app) => {
  await until(() => app.says('paradas hoy'), { ms: 15000 });
  await app.page.getByRole('button', { name: 'Entregar', exact: true }).click();
  return until(async () => /siguiente parada \| 1 de 4/i.test(await panelOf(app)), { ms: 15000 });
};
async function officeIn(app) {
  await until(async () => (await app.text()).includes('Activa este teléfono'));
  await app.page.getByRole('button', { name: 'Soy de la oficina: entrar con mi cuenta' }).click();
  await app.page.locator('#ent-email').fill(ADMIN.email);
  await app.page.locator('#ent-pass').fill(ADMIN.password);
  await app.page.getByRole('button', { name: 'Entrar', exact: true }).click();
  return until(async () => (await app.text()).includes('Libreta 1'), { ms: 12000 });
}
async function panelIn(app) {
  await until(async () => (await app.text()).includes('Panel de la cocina'));
  await app.page.locator('input[name="email"]').fill(ADMIN.email);
  await app.page.locator('input[name="password"]').fill(ADMIN.password);
  await app.page.getByRole('button', { name: 'Entrar', exact: true }).click();
  return until(async () => (await app.text()).includes('Inicio'), { ms: 12000 });
}
const lastSheet = (app) => app.page.locator('.scrim:not(.scrim--closing) .sheet').last();

/* ================================================================================== */
section('With no key, nobody is asked for anything');

const phone = await open(site, { path: '/entregas#activar=K7M2-X9QD', gps: { ...WHERE.kitchen, acc: 6 } });
await until(() => phone.says('¿Quién entrega?'), { ms: 20000 });
await typePin(phone, '4821');
check('Entregar opens as it always has', await toDeliver(phone), await phone.text());
await until(async () => (await roadsOn(phone)).length === 6);
same('no road is known and none is asked for: straight guides, one a stretch, and one from the van',
  (await roadsOn(phone)).map(([, dash]) => dash).sort(), ['2 11', '6 9', '6 9', '6 9', '6 9', '6 9']);
check('the distance is an estimate', /≈ \d\.\d km/.test(await panelOf(phone)), await panelOf(phone));
check('there is no switch for another picture of the map', await switchOf(phone).isHidden());
same('the map is credited to OpenStreetMap, and to nobody else', await credit(phone), '© OpenStreetMap');
await sleep(1200);
same('nothing at all was asked of the map provider', phone.esri, []);

/* ================================================================================== */
section('The office pastes the key');

const panel = await open(site, { path: '/', viewport: { width: 1366, height: 768 }, gps: null });
await panelIn(panel);
await panel.page.goto(`${site.origin}/#/entregas`);
check('the panel\'s Entregas has a place for it, said as optional',
  await until(async () => (await panel.says('Mapa: satélite y caminos')) && (await panel.says('Vista de satélite y caminos desde el primer día'))
    && (await panel.says('Opcional')), { ms: 12000 }), await panel.text());
same('before any key, the panel asks the provider nothing either', panel.esri, []);
await shot(panel, 'm01-panel-no-key');

await panel.page.getByRole('button', { name: 'Poner la clave de Esri' }).click();
await until(async () => (await panel.sheet().innerText()).includes('Cómo sacar la clave'));
let words = await panel.sheet().innerText();
check('the sheet says how to get one, step by step, and that no card is to be added',
  /location\.arcgis\.com/.test(words) && /No agregues tarjeta ni actives «pay-as-you-go»/.test(words)
  && /Developer credentials → API key credentials/.test(words) && /«Basemap styles service» y «Static basemap tiles»/.test(words)
  && /En Routing: «Routing»\. Ninguna otra/.test(words), words);
check('and gives this site\'s own address for the key\'s «Referrers»', words.includes(`https://${new URL(site.origin).host}`), words);
same('the key is typed where it cannot be read over a shoulder', await panel.page.locator('#dv-mapkey').getAttribute('type'), 'password');
await shot(panel, 'm02-panel-key-sheet');

const tryKey = async (key, date = '') => {
  await panel.page.locator('#dv-mapkey').fill(key);
  if (date) await panel.page.locator('#dv-mapkey-date').fill(date);
  await lastSheet(panel).getByRole('button', { name: 'Probar y guardar' }).click();
};
await tryKey('hola');
check('something that is not a key is caught before anybody is asked',
  await until(async () => (await panel.toasts()).some((line) => line.includes('Eso no parece una clave de Esri'))) && panel.esri.length === 0);

await tryKey(BAD_KEY);
check('a key the provider does not know is said to be that, and is not saved',
  await until(async () => /Vista de satélite: Esri no reconoce esa clave/.test(await panel.sheet().innerText()), { ms: 10000 })
  && !(await read('routes/maps')), await panel.sheet().innerText());

await tryKey(MAPS_ONLY_KEY, dayPlus(300));
let kept = await until(async () => { const found = await read('routes/maps'); return found?.esriKey ? found : null; }, { ms: 10000 });
same('a key made without the roads box is saved for what it is good for', kept?.esriKey, MAPS_ONLY_KEY);
check('and the card says which half works and which box was left unticked',
  await until(async () => /Vista de satélite: lista\..*Caminos por carretera: Esri la rechazó desde este sitio/s.test(await panel.text())), await panel.text());

await sleep(700);
await panel.page.getByRole('button', { name: 'Cambiar la clave' }).click();
await until(async () => (await panel.sheet().innerText()).includes('Probar y guardar'));
const EXPIRES = dayPlus(364);
await tryKey(GOOD_KEY, EXPIRES);
check('a good key is saved, and said to be ready',
  await until(async () => (await panel.toasts()).some((line) => line.includes('los teléfonos ya pueden ver el satélite y los caminos')), { ms: 10000 }));
kept = await until(async () => { const found = await read('routes/maps'); return found?.esriKey === GOOD_KEY ? found : null; }, { ms: 10000 });
same('with the day it runs out, whose the satellite picture is, and who saved it',
  [kept?.esriKey, kept?.expires, kept?.credit, kept?.updatedByName], [GOOD_KEY, EXPIRES, CREDIT, ADMIN.name]);
check('the card shows the key as saved — its last letters only — and when it runs out',
  await until(async () => new RegExp(`Clave de Esri guardada.*Termina en …${GOOD_KEY.slice(-4)}\\..*Vence el .*faltan 364 días`, 's').test(await panel.text())),
  await panel.text());
check('the key itself is nowhere on the screen', !(await panel.text()).includes(GOOD_KEY));
check('it says what is sent to the provider, and that it cannot charge',
  /no se le envían nombres, clientes ni pedidos/.test(await panel.text()) && /no puede cobrar/.test(await panel.text()));
same('every question the panel put was a plain road, about the picture, or one square of it — never the provider\'s own best order',
  [...new Set(panel.esri.map((one) => `${one.kind}:${one.best ?? ''}`))].sort(), ['about:', 'route:false', 'tile:']);
check('the card shows the short road that was asked for as a trial, and came back',
  /Caminos por carretera: listos\. De prueba se pidió un camino corto junto a la cocina y llegó: [\d.]+ km · \d+ min\./.test(await panel.text()), await panel.text());
check('and said which site was asking', panel.esri.every((one) => one.referer === `${site.origin}/`), JSON.stringify(panel.esri[0]));
await shot(panel, 'm03-panel-key-saved');

/* ================================================================================== */
section('The phone: the road from the first morning');

// The phone was open all along. If it had time to ask with the first key — the one without
// the roads box — it was refused, and that broke nothing; with the key that works it asks once.
check('the phone asks for today\'s drive with the key that works — the whole of it in one question',
  await until(() => asked(phone, 'route').some((one) => one.token === GOOD_KEY), { ms: 12000 }), JSON.stringify(phone.esri));
same('in the order the van drives it: the kitchen, the four stops, the kitchen',
  asked(phone, 'route').filter((one) => one.token === GOOD_KEY).map((one) => [one.stops, one.best]), [[6, 'false']]);
check('a question put with the first key, if there was one, was the same plain drive',
  asked(phone, 'route').filter((one) => one.token !== GOOD_KEY).every((one) => one.token === MAPS_ONLY_KEY && one.stops === 6 && one.best === 'false')
  && asked(phone, 'route').filter((one) => one.token !== GOOD_KEY).length <= 1, JSON.stringify(asked(phone, 'route')));
const questions0 = asked(phone, 'route').length;
check('every stretch is drawn as a road: no straight guide is left',
  await until(async () => { const lines = await roadsOn(phone); return lines.length === 6 && lines.every(([, dash]) => !dash); }, { ms: 10000 }),
  JSON.stringify(await roadsOn(phone)));
check('and the distance to the first stop is by that road, with the minutes',
  await until(async () => /\d\.\d km · \d+ min/.test(await panelOf(phone)) && !/≈/.test(await panelOf(phone))), await panelOf(phone));
same('a road of theirs on the map is credited to them next to the streets\' own credit: a small tag with their name',
  await credit(phone), '© OpenStreetMap Esri');
same('pressed, the tag says it in their words — and folds away again',
  await creditOpened(phone), ['Powered by Esri', 0]);
same('each of the two can be pressed: the tag\'s place to press does not lie over the streets\' credit, nor the other way round',
  await phone.page.evaluate(() => ['.ent-credit__line', '.ent-credit__more'].map((which) => {
    const one = document.querySelector(which);
    const box = one.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return !!hit && (hit === one || one.contains(hit));
  })), [true, true]);
same('nothing of theirs is written to the kitchen\'s database: the road stays on the phone that asked',
  Object.keys(await readAll('roadLegs')), []);
same('…where five stretches are kept', await phone.page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('aguila.roads.v1')).legs).length), 5);
await sleep(700);
await shot(phone, 'm04-phone-roads');

await phone.page.getByRole('button', { name: 'Volver' }).click();
await toDeliver(phone);
await sleep(1500);
await phone.page.reload();
await toDeliver(phone);
check('opened again, and again after a restart, the roads are there',
  await until(async () => { const lines = await roadsOn(phone); return lines.length === 6 && lines.every(([, dash]) => !dash); }, { ms: 10000 }));
await sleep(1500);
same('and were not asked for again', asked(phone, 'route').length, questions0);

// A road a van really drove comes first: it has the farm's own lane in it. This one took a
// quarter of an hour — nothing like the provider's five minutes — so the screen shows whose it is.
check('(by the provider\'s road the first stop is about five minutes away)', /3\.\d km · 5 min/.test(await panelOf(phone)), await panelOf(phone));
await seed({
  'roadLegs/kitchen>fA:a1': {
    from: 'kitchen', to: 'fA:a1', line: roadLine(WHERE.kitchen, WHERE['fA:a1']), m: 3830, s: 900,
    at: Date.now(), by: 'Juan Reparte', day: DAY,
  },
});
check('once a van has driven a stretch, its own road replaces the one that was asked for',
  await until(async () => /3\.\d km · 15 min/.test(await panelOf(phone)), { ms: 10000 }), await panelOf(phone));
same('still without asking again', asked(phone, 'route').length, questions0);

/* ================================================================================== */
section('The view from above');

check('the map has a switch now, offering the satellite picture', !(await switchOf(phone).isHidden())
  && (await switchOf(phone).innerText()).trim() === 'Satélite');
same('until it is touched, not one square of it is asked for', asked(phone, 'tile').length, 0);
const streetsBefore = phone.tiles.length;
await switchOf(phone).click();
check('touching it puts the satellite picture under the map',
  await until(async () => { const hosts = await squares(phone); return hosts.length > 0 && hosts.every((host) => host === 'ibasemaps-api.arcgis.com'); }, { ms: 10000 }),
  JSON.stringify(await squares(phone)));
check('asked for with the key, by row and column as theirs are named',
  asked(phone, 'tile').length > 0 && asked(phone, 'tile').every((one) => one.token === GOOD_KEY && /\/tile\/1\d\/60\d\d\/44\d\d$/.test(one.path)),
  JSON.stringify(asked(phone, 'tile').slice(0, 2)));
same('the switch now offers the way back', (await switchOf(phone).innerText()).trim(), 'Calles');
same('the picture is credited to them with the same small tag, and the streets\' credit is gone with the streets',
  await credit(phone), 'Esri');
same('pressed, it says whose the picture is, in their own words',
  await creditOpened(phone), [`Powered by Esri ${CREDIT}`, 0]);
same('nothing of the credit is long enough to lie across the map',
  await phone.page.locator('.ent-credit').evaluate((one) => Math.round(one.getBoundingClientRect().width) < 80), true);
check('the lines that were slate are white over the dark picture',
  (await roadsOn(phone)).some(([colour]) => colour === '#ffffff') && !(await roadsOn(phone)).some(([colour]) => colour === '#3b4654'),
  JSON.stringify(await roadsOn(phone)));
await sleep(1200);
same('and no more squares of streets are asked for while it is on', phone.tiles.length, streetsBefore);
await shot(phone, 'm05-phone-satellite');

await phone.page.reload();
await toDeliver(phone);
check('the phone remembers which picture it was showing',
  await until(async () => (await switchOf(phone).innerText()).trim() === 'Calles' && (await squares(phone)).every((host) => host === 'ibasemaps-api.arcgis.com')
    && (await squares(phone)).length > 0, { ms: 10000 }));

// The provider does not answer (no signal for it, a bad day of theirs).
phone.provider.down = true;
await phone.page.reload();
await toDeliver(phone);
check('when the satellite picture will not load, the streets come back by themselves, and it says so',
  await until(async () => (await phone.toasts()).some((line) => line.includes('No se pudo cargar la vista de satélite. Se muestran las calles.')), { ms: 12000 })
  && await until(async () => { const hosts = await squares(phone); return hosts.length > 0 && hosts.every((host) => host === 'tile.openstreetmap.org'); }),
  JSON.stringify(await squares(phone)));
check('the stop, the roads already kept and the button are all still there',
  /siguiente parada \| 1 de 4/i.test(await panelOf(phone)) && (await phone.page.locator('.ent-go').count()) === 1
  && (await roadsOn(phone)).every(([, dash]) => !dash));
phone.provider.down = false;
await sleep(4500);     // the message goes away
await switchOf(phone).click();
check('and the switch tries again when asked',
  await until(async () => (await squares(phone)).every((host) => host === 'ibasemaps-api.arcgis.com') && (await squares(phone)).length > 0, { ms: 10000 }));
await switchOf(phone).click();
check('back to the streets', await until(async () => (await squares(phone)).every((host) => host === 'tile.openstreetmap.org')
  && (await switchOf(phone).innerText()).trim() === 'Satélite'));
same('no errors on the phone', phone.errors, []);

/* ================================================================================== */
section('An iPhone is handed over to the map it certainly has');

const iphone = await open(site, {
  path: '/entregas', gps: { ...WHERE.kitchen, acc: 6 },
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1',
});
await officeIn(iphone);
await iphone.page.locator('.ent-trip', { hasText: 'Libreta 1' }).first().getByRole('button', { name: 'Entregar', exact: true }).click();
await until(async () => /siguiente parada \| 1 de 4 \|.*Mucci Farms \| Casa 1/i.test(await panelOf(iphone)), { ms: 15000 });
const small = iphone.page.locator('.ent-nav__more a.btn');
same('on an iPhone the small button opens Apple\'s Maps, driving, to the stop',
  [(await small.innerText()).trim(), await small.getAttribute('href')],
  ['Mapas', `https://maps.apple.com/?daddr=${WHERE['fA:a1'].lat},${WHERE['fA:a1'].lng}&dirflg=d`]);
await iphone.page.locator('.ent-mark--next').click();
await until(async () => (await iphone.sheet().innerText()).includes('Abrir en Google Maps'));
same('and the stop\'s own sheet offers both maps',
  await iphone.sheet().locator('a.btn').evaluateAll((links) => links.map((a) => [a.innerText.trim(), new URL(a.href).hostname])),
  [['Abrir en Mapas', 'maps.apple.com'], ['Abrir en Google Maps', 'www.google.com']]);
await iphone.sheet().locator('.sheet__head button').click();
await sleep(500);
check('this second phone asked for the drive itself: an answer is not passed from one phone to another',
  await until(() => asked(iphone, 'route').length === 1, { ms: 10000 }), JSON.stringify(iphone.esri));
await sleep(2500);
same('once — not once for every piece of the route as it arrived on the screen', asked(iphone, 'route').length, 1);
await iphone.page.getByRole('button', { name: 'Volver' }).click();
await until(() => iphone.says('Libreta 1'));
await iphone.page.getByRole('button', { name: 'Este teléfono' }).click();
check('and it is told how to add the app to its home screen',
  await until(async () => (await iphone.sheet().innerText()).includes('«Agregar a inicio»')), await iphone.sheet().innerText());
same('the other phone, which is not an iPhone, still says Google Maps',
  (await phone.page.locator('.ent-nav__more a.btn').innerText()).trim(), 'Google Maps');
same('no errors on the iPhone', iphone.errors, []);
await iphone.close();

/* ================================================================================== */
section('The best order, measured by road, from the office');

await panel.page.locator('.card', { hasText: 'Libreta 1' }).getByRole('button', { name: 'Ver y ordenar la ruta' }).click();
await until(() => panel.says('Orden de la ruta'), { ms: 10000 });
check('before anything is measured the route\'s length is an estimate, and says so', await panel.says('manejando, en línea recta, estimado'), await panel.text());
const before = asked(panel, 'route').length;
await panel.page.getByRole('button', { name: 'Buscar el mejor orden' }).click();
check('a better order is found', await until(() => panel.says('Mejor orden encontrado'), { ms: 20000 }), await panel.text());
words = await panel.text();
check('and it is measured by road — both what it costs and what it saves', /Ahorra [\d.]+ km y .* en cada recorrido \(por carretera\)/.test(words)
  && /manejando, por carretera/.test(words) && !/estimado/.test(words.replace(/Calculando…/g, '')), words.slice(0, 700));
const questions = asked(panel, 'route').slice(before);
check('by measuring drives: a handful of questions, not a table of every pair',
  questions.length >= 2 && questions.length <= 6, `${questions.length} questions`);
check('each of them a drive in an order — the first from the kitchen through the four stops and back, the next the part of theirs not yet measured — never "find me the best one"',
  questions[0]?.stops === 6 && questions.every((one) => one.stops >= 2 && one.stops <= 6 && one.best === 'false' && one.token === GOOD_KEY),
  JSON.stringify(questions));
await shot(panel, 'm06-panel-best-by-road');
await panel.page.getByRole('button', { name: 'Usar este orden' }).click();
const route = await until(async () => { const found = await read('routes/l1'); return found?.optimized ? found : null; }, { ms: 10000 });
check('taking it saves the order as measured by road, shorter than it was',
  route?.optimized?.source === 'road' && route.optimized.m < route.optimized.fromM && route.order.join() !== RIDDEN.join(), JSON.stringify(route?.optimized));
const near = [route.order.indexOf('fA:a1'), route.order.indexOf('fA:a2')];
check('the two houses 150 m apart are next to each other in it', Math.abs(near[0] - near[1]) === 1, JSON.stringify(route.order));
await sleep(600);
const again = asked(panel, 'route').length;
await panel.page.getByRole('button', { name: 'Buscar el mejor orden' }).click();
check('asked again, the order it now has is the best — by road',
  await until(async () => /ya es el mejor que encontramos: .* manejando \(por carretera\)/.test(await panel.text()), { ms: 15000 }), await panel.text());
same('without a single new question: what was measured is kept on that computer', asked(panel, 'route').length, again);

/* ================================================================================== */
section('A key that stops working breaks nothing');

// It ran out (or was replaced on their side): they no longer know it.
await seed({ 'routes/maps': { esriKey: BAD_KEY, expires: dayPlus(-2), credit: CREDIT, updatedByName: ADMIN.name } });
await panel.page.goto(`${site.origin}/#/entregas`);
check('the panel says at the top that the key ran out, and what still works',
  await until(async () => /La clave del mapa venció: el satélite y los caminos por carretera dejaron de salir \(todo lo demás sigue igual\)/.test(await panel.text()), { ms: 10000 }),
  await panel.text());
check('and on the card, the day it did', /Venció el /.test(await panel.text()));
await panel.page.getByRole('button', { name: 'Probar la clave' }).click();
check('trying it says the provider no longer knows it',
  await until(async () => /Vista de satélite: Esri no reconoce esa clave/.test(await panel.text()), { ms: 10000 }), await panel.text());

const late = await open(site, { path: '/entregas', gps: { ...WHERE.kitchen, acc: 6 } });
await officeIn(late);
await late.page.locator('.ent-trip', { hasText: 'Libreta 1' }).first().getByRole('button', { name: 'Entregar', exact: true }).click();
await until(async () => /siguiente parada \| 1 de 4/i.test(await panelOf(late)), { ms: 15000 });
check('a phone with that key asks once, is refused, and goes on with what it has: the learned road and straight guides',
  await until(() => asked(late, 'route').length === 1, { ms: 10000 })
  && await until(async () => { const dashes = (await roadsOn(late)).map(([, dash]) => dash); return dashes.filter((dash) => dash === '6 9').length === 4; }),
  JSON.stringify(await roadsOn(late)));
await sleep(2500);
same('it does not keep asking', asked(late, 'route').length, 1);
await switchOf(late).click();
check('and its satellite switch falls back to the streets',
  await until(async () => (await late.toasts()).some((line) => line.includes('Se muestran las calles')), { ms: 12000 })
  && await until(async () => (await squares(late)).every((host) => host === 'tile.openstreetmap.org')));
check('confirming a stop works as ever', await (async () => {
  await late.moveTo(WHERE['fA:a2'].lat, WHERE['fA:a2'].lng, 6);
  return until(async () => (await late.page.locator('.ent-go').count()) === 1);
})());
same('no errors on that phone', late.errors, []);
await late.close();

// Three weeks before it runs out, the panel says so.
await seed({ 'routes/maps': { esriKey: GOOD_KEY, expires: dayPlus(10), credit: CREDIT, updatedByName: ADMIN.name } });
check('a key about to run out is announced at the top of Entregas',
  await until(async () => /La clave del mapa está por vencer\. Vence el .*\(faltan 10 días\)\./.test(await panel.text()), { ms: 10000 }), await panel.text());
await seed({ 'routes/maps': { esriKey: GOOD_KEY, expires: EXPIRES, credit: CREDIT, updatedByName: ADMIN.name } });
check('and one with months left is not', await until(async () => !/La clave del mapa (está por vencer|venció)/.test(await panel.text()), { ms: 10000 }));
check('what was said of the key before it is not shown under this one', !/Esri no reconoce esa clave/.test(await panel.text()), await panel.text());

/* ================================================================================== */
section('Taking the key away puts everything back');

await until(async () => !(await switchOf(phone).isHidden()), { ms: 10000 });
const total = phone.esri.length;
await panel.page.getByRole('button', { name: 'Quitar la clave' }).click();
await until(async () => (await panel.sheet().innerText()).includes('Quitar la clave del mapa'));
await panel.sheet().getByRole('button', { name: 'Sí, quitarla' }).click();
check('the office takes the key away', await until(async () => (await read('routes/maps'))?.esriKey === '', { ms: 10000 }));
check('the card offers to put one again', await until(() => panel.says('Poner la clave de Esri'), { ms: 10000 }));
check('the phone loses the switch, by itself', await until(async () => switchOf(phone).isHidden(), { ms: 10000 }));
// The route is in its new order by now, and the one stretch a van drove is the last of it: back to the kitchen.
same('and its map is what it was before any key: the road a van learned, straight guides for the rest, and one from the van',
  await until(async () => {
    const lines = (await roadsOn(phone)).map(([colour, dash]) => `${colour} ${dash}`.trim()).sort();
    return lines.filter((line) => line.endsWith('6 9')).length === 4 ? lines : null;
  }, { ms: 10000 }) || await roadsOn(phone),
  ['#3b4654', '#3b4654 6 9', '#3b4654 6 9', '#3b4654 6 9', '#3b4654 6 9', '#f2700f 2 11']);
same('credited to OpenStreetMap alone again', await credit(phone), '© OpenStreetMap');
await sleep(1500);
same('with nothing more asked of the provider', phone.esri.length, total);

same('nobody ever asked the provider for anything but the plain road, the picture, and what the picture is',
  [...new Set([...phone.esri, ...panel.esri].map((one) => one.kind))].sort(), ['about', 'route', 'tile']);
same('nothing was asked of a routing server either', [phone.asked, panel.asked], [[], []]);
same('no errors on the phone or on the panel', [phone.errors, panel.errors], [[], []]);
await phone.close();
await panel.close();

await closeBrowser();
await site.close();
await stopDatabase();
process.exit(tally());
