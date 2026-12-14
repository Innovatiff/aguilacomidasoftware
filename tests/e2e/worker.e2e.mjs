/**
 * The service worker, in a real browser: what a delivery phone keeps from the
 * first time it opens the app, what it shows on a farm road with no signal,
 * and how today's version takes over from yesterday's.
 *
 * Every other script here runs with the worker switched off, so that it sees
 * the files as they are on disk and never a kept copy. This one is about the
 * worker itself (sw.js).
 *
 *   tests/e2e/run.sh worker.e2e.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  startDatabase, stopDatabase, seed, read, account, startSite, open, closeBrowser,
  check, same, section, tally, until, sleep, todayKey, ROOT,
} from './harness.mjs';
import { ADMIN, WHERE, baseSeed } from './seeds.mjs';
import { phoneLogin, courierCode } from '../../js/lib/pin.js';
import { GOOD_KEY, CREDIT } from '../esri-fake.mjs';

const DAY = todayKey();
const WEEK = 7 * 24 * 60 * 60 * 1000;
const point = (key) => ({ ...WHERE[key], acc: 6, at: Date.now() - 86400000, by: 'Alan Oficina' });

/* --- What sw.js says it keeps ------------------------------------------------------- */

const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
const listed = (name) => [...new RegExp(`const ${name} = \\[([\\s\\S]*?)\\n\\];`).exec(sw)[1].matchAll(/'([^']+)'/g)].map((found) => found[1]);
const VERSION = /const VERSION = '([^']+)'/.exec(sw)[1];
const MAP_CACHE = /const MAP_CACHE = '([^']+)'/.exec(sw)[1];
const STREETS_CACHE = /const STREETS_CACHE = '([^']+)'/.exec(sw)[1];
const MONTH = 30 * 24 * 60 * 60 * 1000;
const SHELL = [...new Set([...listed('SHELL'), ...listed('ENTREGAS')])];

/* --- A kitchen with a route already armed and today already counted ----------------- */

await startDatabase();
const docs = baseSeed();
docs['farms/fA'].geo = { a1: point('fA:a1'), a2: point('fA:a2'), a3: point('fA:a3') };
docs['farms/fB'].geo = { b1: point('fB:b1') };
docs['routes/base'] = { kitchen: point('kitchen') };
docs['routes/l1'] = { lineId: 'l1', order: ['fA:a1', 'fA:a2', 'fA:a3', 'fB:b1'], roundTrip: true };
docs[`deliveryDays/${DAY}_l1`] = {
  date: DAY, lineId: 'l1', lineName: 'Libreta 1', loadAt: Date.now(), loadBy: 'x',
  load: { 'fA:a1': { people: 2, plates: 3, bags: 1 }, 'fA:a2': { people: 1, plates: 1, bags: 1 }, 'fB:b1': { people: 1, plates: 2, bags: 1 } },
  totals: { stops: 3, people: 4, plates: 6, bags: 3 },
  notes: { 'fA:a1': [{ name: 'Ana López', text: 'Dejar con el encargado' }] },
};
// …and a key of its own with a map provider.
docs['routes/maps'] = { esriKey: GOOD_KEY, expires: '2099-01-01', credit: CREDIT, updatedByName: 'Alan Oficina' };
const CODE = 'K7M2X9QD';
const login = phoneLogin(CODE);
docs[`deliveryAccounts/${login.email}`] = { email: login.email, code: CODE, label: 'Camioneta 1', account: 'ready' };
docs[`couriers/${courierCode('4821')}`] = { packerId: 'p1', name: 'Juan Reparte', lineId: 'l1', canRoute: false };
await seed(docs);
await account(ADMIN.email, ADMIN.password);
await account(login.email, login.password);
const site = await startSite();

/* --- helpers on a page ------------------------------------------------------------ */

const controlled = (app) => until(() => app.page.evaluate(() => !!navigator.serviceWorker.controller), { ms: 30000 });
const cacheNames = (app) => app.page.evaluate(async () => (await caches.keys()).sort());
const keptIn = (app, name) => app.page.evaluate(async (which) => {
  const cache = await caches.open(which);
  return (await cache.keys()).map((request) => request.url);
}, name);
/** The squares of the map kept on the phone: `[{ url, kept }]`. */
const squares = (app) => app.page.evaluate(async (which) => {
  const cache = await caches.open(which);
  const keys = await cache.keys();
  return Promise.all(keys.map(async (request) => {
    const hit = await cache.match(request);
    return { url: request.url, kept: Number(hit.headers.get('x-kept')) || 0, type: hit.headers.get('content-type') || '' };
  }));
}, MAP_CACHE);
/** Makes one kept square look as if it had been kept that long ago. */
const age = (app, url, ms) => app.page.evaluate(async ([which, address, when]) => {
  const cache = await caches.open(which);
  const hit = await cache.match(address);
  await cache.put(address, new Response(await hit.blob(), {
    status: 200, headers: { 'content-type': hit.headers.get('content-type'), 'x-kept': String(when) },
  }));
}, [MAP_CACHE, url, Date.now() - ms]);
/** The squares on the screen: how many, and whether every one of them has its picture. */
const drawn = (app) => app.page.evaluate(() => {
  const box = document.querySelector('.ent-nav__mapwrap').getBoundingClientRect();
  const onScreen = [...document.querySelectorAll('img.leaflet-tile')].filter((img) => {
    const at = img.getBoundingClientRect();
    return at.right > box.left && at.left < box.right && at.bottom > box.top && at.top < box.bottom;
  });
  return {
    count: onScreen.length,
    whole: onScreen.length > 0 && onScreen.every((img) => img.complete && img.naturalWidth > 0),
    urls: onScreen.map((img) => img.src),
  };
});
const allDrawn = (app) => until(async () => { const now = await drawn(app); return now.whole ? now : null; }, { ms: 15000 });
const panelText = async (app) => (await app.page.locator('.ent-nav__panel').innerText()).replace(/\s*\n\s*/g, ' | ');
const typePin = async (app, pin) => {
  for (const digit of pin) await app.page.locator('.ent-key', { hasText: new RegExp(`^${digit}$`) }).click();
};
const toTheMap = async (app) => {
  if (!await until(() => app.says('paradas hoy'), { ms: 15000 })) return false;
  await app.page.getByRole('button', { name: 'Entregar', exact: true }).click();
  return until(async () => /siguiente parada \| 1 de 3/i.test(await panelText(app)), { ms: 15000 });
};
/** What the console said that is not simply "there is no signal". */
const realErrors = (app) => app.errors.filter((text) => !/offline|Could not reach Cloud Firestore|ERR_INTERNET_DISCONNECTED|ERR_FAILED|Failed to fetch/i.test(text));

/* ================================================================================== */
section('The first opening keeps the whole app');

const phone = await open(site, { path: '/entregas#activar=K7M2-X9QD', gps: { ...WHERE.kitchen, acc: 6 }, worker: true });
check('the phone is activated with the worker running', await until(() => phone.says('¿Quién entrega?'), { ms: 20000 }), await phone.text());
check('the worker takes the page over without a reload', await controlled(phone));
same('one store of the app, named after this version', await cacheNames(phone), [VERSION]);
const kept = await keptIn(phone, VERSION);
const address = (file) => (/^https?:/.test(file) ? file : new URL(file, `${site.origin}/`).href);
same('every file the worker is told to keep was kept — the map and the Firebase SDK among them',
  SHELL.map(address).filter((url) => !kept.includes(url)), []);
check('that is the map\'s own program and its stylesheet too',
  kept.includes(`${site.origin}/js/vendor/leaflet/leaflet-src.esm.js`) && kept.includes(`${site.origin}/js/vendor/leaflet/leaflet.css`)
  && kept.includes(`${site.origin}/js/entregas/map.js`));
check('and the map that turns, which is loaded only when it is used: its library, the half that runs as a worker, its stylesheet',
  ['maplibre-gl.js', 'maplibre-gl-worker.js', 'maplibre-gl.css'].every((name) => kept.includes(`${site.origin}/js/vendor/maplibre/${name}`))
  && kept.includes(`${site.origin}/js/entregas/map-gl.js`) && kept.includes(`${site.origin}/js/entregas/map-classic.js`));

/* ================================================================================== */
section('The squares of the map are kept as they are seen');

await typePin(phone, '4821');
check('Entregar opens on the map', await toTheMap(phone), await phone.text());
const first = await allDrawn(phone);
check('the squares are drawn, through the worker', first && first.count >= 4, JSON.stringify(first));
await sleep(900);     // the last of them being written down
const afterFirst = await squares(phone);
const askedFirst = new Set(phone.tiles.map((one) => one.url));
check('each square seen is kept on the phone, with the moment it was kept',
  afterFirst.length >= first.count
  && afterFirst.every((one) => /^https:\/\/tile\.openstreetmap\.org\/\d+\/\d+\/\d+\.png$/.test(one.url) && Math.abs(Date.now() - one.kept) < 120000 && one.type),
  JSON.stringify(afterFirst.slice(0, 2)));
check('nothing is kept that was not asked for by the screen: no map is fetched ahead',
  afterFirst.every((one) => askedFirst.has(one.url)));
check('the map\'s servers are still told which site is asking, through the worker',
  phone.tiles.length > 0 && phone.tiles.every((one) => one.referer === `${site.origin}/`), JSON.stringify(phone.tiles.slice(0, 2)));

/* ================================================================================== */
section('The second time, they come from the phone');

let asked = phone.tiles.length;
let keptUrls = new Set(afterFirst.map((one) => one.url));
await phone.page.reload();
check('reopened, the phone still knows who is delivering', await toTheMap(phone), await phone.text());
const second = await allDrawn(phone);
check('the same squares are drawn again', second && second.count >= 4, JSON.stringify(second));
same('and the map\'s servers were not asked again for any square the phone already had',
  phone.tiles.slice(asked).map((one) => one.url).filter((url) => keptUrls.has(url)), []);
check('a kept square is a picture the map can use (it is not refused for coming from the phone)',
  second && second.urls.some((url) => keptUrls.has(url)));

// A week on, a square is asked for again — and the new one replaces the old.
const stale = second.urls.find((url) => keptUrls.has(url));
await age(phone, stale, WEEK + 3600000);
asked = phone.tiles.length;
await phone.page.reload();
await toTheMap(phone);
await allDrawn(phone);
check('a square kept more than a week ago is asked for again when there is signal',
  await until(() => phone.tiles.slice(asked).some((one) => one.url === stale)), stale);
check('and kept anew',
  await until(async () => Math.abs(Date.now() - (await squares(phone)).find((one) => one.url === stale).kept) < 120000));
same('the others were left alone',
  phone.tiles.slice(asked).map((one) => one.url).filter((url) => url !== stale && keptUrls.has(url)), []);

/* ================================================================================== */
section('The map provider\'s picture is not this app\'s to keep');

// The view from above: asked for, shown — and left to the browser's own cache, as their conditions say.
const layers = phone.page.locator('.ent-nav__layers');
await until(async () => !(await layers.isHidden()), { ms: 10000 });
await layers.click();
check('the satellite picture is shown, through a page the worker controls',
  await until(async () => phone.page.evaluate(() => {
    const all = [...document.querySelectorAll('img.leaflet-tile')];
    return all.length > 0 && all.every((img) => new URL(img.src).hostname === 'ibasemaps-api.arcgis.com' && img.complete && img.naturalWidth > 0);
  }), { ms: 12000 }));
// The question goes out once the screen has been quiet for a moment; the visits above were shorter than that.
check('the road for today\'s drive is asked for, through a page the worker controls',
  await until(() => phone.esri.filter((one) => one.kind === 'route').length === 1, { ms: 10000 }),
  JSON.stringify(phone.esri.filter((one) => one.kind === 'route')));
await sleep(2500);
same('once', phone.esri.filter((one) => one.kind === 'route').length, 1);
same('and nothing of the provider\'s is in anything the worker keeps',
  await phone.page.evaluate(async () => {
    const found = [];
    for (const name of await caches.keys()) {
      for (const request of await (await caches.open(name)).keys()) if (/arcgis\.com/.test(request.url)) found.push(request.url);
    }
    return found;
  }), []);
await layers.click();
await until(async () => (await drawn(phone)).urls.every((url) => url.includes('tile.openstreetmap.org')) && (await drawn(phone)).count > 0);
await allDrawn(phone);

/* ================================================================================== */
section('On a farm road, with no signal');

// One square is old enough to be asked for again; there is nobody to ask.
keptUrls = new Set((await squares(phone)).map((one) => one.url));
const old = (await drawn(phone)).urls.find((url) => keptUrls.has(url) && url !== stale);
await age(phone, old, WEEK + 3600000);
await phone.page.getByRole('button', { name: 'Volver' }).click();
await until(() => phone.says('paradas hoy'));
const before = phone.errors.length;
await phone.signal(false);
let reopened = true;
try { await phone.page.reload({ timeout: 20000 }); } catch { reopened = false; }
check('the app opens with no signal at all', reopened && await until(() => phone.says('paradas hoy'), { ms: 20000 }), reopened ? await phone.text() : 'the page did not load');
check('with the libreta and what it carries today', /3 \| paradas hoy \| 3 \| bolsas \| 6 \| comidas/i.test(await phone.text()), await phone.text());
await phone.page.getByRole('button', { name: 'Entregar', exact: true }).click();
check('Entregar opens: the stop, what to leave, and the office\'s note',
  await until(async () => /siguiente parada \| 1 de 3 \|.*Mucci Farms \| Casa 1 \| 1 \| bolsa \| 2 \| personas \| 3 \| comidas.*nota de la oficina \| Ana López: Dejar con el encargado/i.test(await panelText(phone)), { ms: 15000 }),
  await panelText(phone));
const dark = await allDrawn(phone);
check('the map of that road is drawn from what the phone kept', dark && dark.count >= 4, JSON.stringify(await drawn(phone)));
check('the square that was due to be asked for again is still shown: an old map is better than none',
  dark && dark.urls.includes(old));
same('the pins and the van are on it', [await phone.page.locator('.ent-mark--next').count(), await phone.page.locator('.ent-mark--todo').count(),
  await until(async () => await phone.page.locator('.ent-van').count())], [1, 2, 1]);

// At the door, with no signal: confirmed on the phone, sent when there is signal again.
await phone.moveTo(WHERE['fA:a1'].lat, WHERE['fA:a1'].lng, 6);
await until(async () => /llegaste/i.test(await panelText(phone)));
await phone.page.locator('.ent-go').click();
check('a stop is confirmed with no signal, and the screen moves on to the next',
  await until(async () => /1 de 3 entregadas.*siguiente parada \| 2 de 3 \|.*Casa 2/i.test(await panelText(phone))), await panelText(phone));
check('the office does not have it yet', !(await read(`deliveryDays/${DAY}_l1`))?.done?.['fA:a1']);
await phone.signal(true);
check('when the signal is back it reaches the office, by whom and where',
  await until(async () => (await read(`deliveryDays/${DAY}_l1`))?.done?.['fA:a1']?.by === 'Juan Reparte', { ms: 30000 }),
  JSON.stringify((await read(`deliveryDays/${DAY}_l1`))?.done));
same('nothing went wrong on the phone, signal or not', realErrors(phone).slice(0, 3), []);
check('and before the signal was lost the console was clean', phone.errors.slice(0, before).length === 0, JSON.stringify(phone.errors.slice(0, before)));
same('no address but the map\'s and this machine\'s was asked for, by the page or by the worker', phone.blocked.map((url) => new URL(url).hostname)
  .filter((host) => !/^fonts\.(googleapis|gstatic)\.com$/.test(host)), []);
await phone.close();

/* ================================================================================== */
section('The map that turns: its streets are kept as they are seen');

// A morning like the first one: nothing delivered yet.
await seed({ [`deliveryDays/${DAY}_l1`]: docs[`deliveryDays/${DAY}_l1`] });

const HOST = 'https://tiles.openfreemap.org';
/** What the worker keeps of that map's street service: `[{ url, kept, type }]`. */
const streetsKept = (app) => app.page.evaluate(async (which) => {
  const cache = await caches.open(which);
  const keys = await cache.keys();
  return Promise.all(keys.map(async (request) => {
    const hit = await cache.match(request);
    return { url: request.url, kept: Number(hit.headers.get('x-kept')) || 0, type: hit.headers.get('content-type') || '' };
  }));
}, STREETS_CACHE);
const ageStreet = (app, url, ms) => app.page.evaluate(async ([which, address, when]) => {
  const cache = await caches.open(which);
  const hit = await cache.match(address);
  await cache.put(address, new Response(await hit.blob(), {
    status: 200, headers: { 'content-type': hit.headers.get('content-type'), 'x-kept': String(when) },
  }));
}, [STREETS_CACHE, url, Date.now() - ms]);
/** A square's place on the map, from its address — theirs, or the one it is kept under. */
const place = (url) => /\/(\d+\/\d+\/\d+)\.pbf$/.exec(url)?.[1] || '';
const engineOf = (app) => until(() => app.page.evaluate(() => {
  const name = document.querySelector('.ent-nav__map')?.dataset.engine;
  return name && name !== 'wait' ? name : null;
}), { ms: 15000 });
/** Asks for an address of theirs from the page, as the map does: what came back, or that nothing did. */
const fetched = (app, url) => app.page.evaluate(async (address) => {
  try {
    const answer = await fetch(address);
    return { ok: answer.ok, type: answer.headers.get('content-type') || '', size: (await answer.arrayBuffer()).byteLength };
  } catch (error) { return { ok: false, failed: String(error?.name || error) }; }
}, url);

const turning = await open(site, { path: '/entregas#activar=K7M2-X9QD', gps: { ...WHERE.kitchen, acc: 6 }, worker: true, vector: true });
// Which squares the screen itself asks for each time the map opens — from the worker's store or from
// their servers, the page cannot tell. The ones it stands on are asked for every time; the wider ones
// behind them only while those are slow to come, which is a matter of luck.
const opened = [];
let asking = new Set();
turning.page.on('request', (request) => {
  const address = request.url();
  if (address.startsWith(HOST) && place(address)) asking.add(place(address));
});
/** Closes the list of one opening — once the screen has asked for its squares. */
const mapOpened = async () => {
  await until(() => asking.size > 0, { ms: 10000 });
  await sleep(400);
  opened.push(asking);
  asking = new Set();
};
check('a phone that can draw it, with the worker running', await until(() => turning.says('¿Quién entrega?'), { ms: 20000 }) && await controlled(turning));
await typePin(turning, '4821');
check('Entregar opens on the map that turns', await toTheMap(turning) && await engineOf(turning) === 'gl', await turning.text());
check('its squares are asked for through the worker', await until(() => turning.ofm.filter((one) => one.kind === 'square').length >= 2, { ms: 10000 }));
await sleep(1500);     // the last of them being written down
await mapOpened();
let street = await streetsKept(turning);
const keptSquares = () => street.filter((one) => place(one.url));
check('how the map is drawn and where its squares are were kept',
  street.some((one) => one.url === `${HOST}/styles/liberty`) && street.some((one) => one.url === `${HOST}/planet`), JSON.stringify(street.map((one) => one.url)));
check('and each square seen, with the moment it was kept, as the kind of thing it is',
  keptSquares().length >= 2 && keptSquares().every((one) => Math.abs(Date.now() - one.kept) < 120000 && one.type === 'application/vnd.mapbox-vector-tile'),
  JSON.stringify(keptSquares().slice(0, 2)));
check('a square is kept under its place on the map, not under the folder of the day it came from',
  keptSquares().every((one) => one.url === `${HOST}/planet/-/${place(one.url)}.pbf`), JSON.stringify(keptSquares().map((one) => one.url).slice(0, 3)));
const askedPlaces = () => new Set(turning.ofm.filter((one) => one.kind === 'square').map((one) => place(one.url)));
check('nothing is kept that the screen did not ask for: no map is fetched ahead',
  keptSquares().every((one) => askedPlaces().has(place(one.url))));
check('their servers are told which site is asking, through the worker',
  turning.ofm.every((one) => one.referer === `${site.origin}/`), JSON.stringify([...new Set(turning.ofm.map((one) => one.referer))]));
same('the stores on the phone: the app, and this map\'s streets', await cacheNames(turning), [STREETS_CACHE, VERSION].sort());
same('nothing of this map is in the other map\'s store, nor the other way round',
  street.filter((one) => !one.url.startsWith(HOST)).length, 0);

// Opened again: from the phone.
let streetAsked = turning.ofm.length;
let havePlaces = new Set(keptSquares().map((one) => place(one.url)));
await turning.page.reload();
check('reopened, Entregar is the map that turns again', await toTheMap(turning) && await engineOf(turning) === 'gl', await turning.text());
await sleep(1500);
await mapOpened();
same('and no square the phone already had was asked for again',
  turning.ofm.slice(streetAsked).filter((one) => one.kind === 'square' && havePlaces.has(place(one.url))).map((one) => one.url), []);
check('where the squares are is asked each time: a folder from last month may be gone',
  turning.ofm.slice(streetAsked).some((one) => one.kind === 'planet'));

// Their map of the world is made anew, and its squares move to a new folder.
turning.streets.folder = '20261129_001001_pt';
streetAsked = turning.ofm.length;
await turning.page.reload();
check('after their weekly move to a new folder, Entregar is the map that turns', await toTheMap(turning) && await engineOf(turning) === 'gl');
await sleep(1500);
check('the phone heard of the new folder', await until(async () => (await turning.page.evaluate(async (which) => {
  const hit = await (await caches.open(which)).match('https://tiles.openfreemap.org/planet');
  return hit ? JSON.stringify(await hit.json()) : '';
}, STREETS_CACHE)).includes('20261129_001001_pt')));
await mapOpened();
same('and still asks for no square it has: a square kept is shown, whichever folder is asked for',
  turning.ofm.slice(streetAsked).filter((one) => one.kind === 'square' && havePlaces.has(place(one.url))).map((one) => one.url), []);

// A month on, a square is asked for again. One the screen asks for every time it opens here — it did
// all three times so far — and the closest in: the square the van stands on, not one of the wide ones.
street = await streetsKept(turning);
const zoomOf = (one) => Number(place(one.url).split('/')[0]);
const everyTime = keptSquares().filter((one) => opened.every((asked) => asked.has(place(one.url)))).sort((a, b) => zoomOf(b) - zoomOf(a));
const staleSquare = everyTime[0] || keptSquares()[0];
if (process.env.SHOW_SQUARES) {
  console.log(`      asked each time: ${JSON.stringify(opened.map((asked) => [...asked].sort()))} · kept first: ${place(keptSquares()[0].url)} · chosen: ${place(staleSquare.url)}`);
}
await ageStreet(turning, staleSquare.url, MONTH + 3600000);
streetAsked = turning.ofm.length;
await turning.page.reload();
await toTheMap(turning);
check('a square kept more than a month ago is asked for again when there is signal, from the folder of today',
  await until(() => turning.ofm.slice(streetAsked).some((one) => one.kind === 'square' && place(one.url) === place(staleSquare.url)
    && one.folder === '20261129_001001_pt'), { ms: 10000 }),
  `${place(staleSquare.url)} :: asked of their servers ${JSON.stringify(turning.ofm.slice(streetAsked).map((one) => one.url))} :: asked by the screen ${JSON.stringify([...asking])}`);
check('and kept anew', await until(async () => Math.abs(Date.now() - (await streetsKept(turning)).find((one) => one.url === staleSquare.url).kept) < 120000));

// On a farm road.
street = await streetsKept(turning);
havePlaces = new Set(keptSquares().map((one) => place(one.url)));
const oldSquare = keptSquares().find((one) => one.url !== staleSquare.url);
await ageStreet(turning, oldSquare.url, MONTH + 3600000);
await turning.page.getByRole('button', { name: 'Volver' }).click();
await until(() => turning.says('paradas hoy'));
const cleanBefore = turning.errors.length;
await turning.signal(false);
let reopenedDark = true;
try { await turning.page.reload({ timeout: 20000 }); } catch { reopenedDark = false; }
check('with no signal at all the app opens', reopenedDark && await until(() => turning.says('paradas hoy'), { ms: 20000 }), reopenedDark ? await turning.text() : 'the page did not load');
await turning.page.getByRole('button', { name: 'Entregar', exact: true }).click();
check('and Entregar is still the map that turns: its library, how it is drawn and where its squares are all came from the phone',
  await until(async () => /siguiente parada \| 1 de 3/i.test(await panelText(turning)), { ms: 15000 }) && await engineOf(turning) === 'gl',
  `${await turning.text()} :: ${JSON.stringify(turning.errors.slice(cleanBefore))}`);
same('the pins and the van are on it', [await turning.page.locator('.ent-mark--next').count(), await turning.page.locator('.ent-mark--todo').count(),
  await until(async () => await turning.page.locator('.ent-van').count())], [1, 2, 1]);
const folderNow = '20261129_001001_pt';
const darkSquare = await fetched(turning, `${HOST}/planet/${folderNow}/${place(keptSquares().find((one) => one.url !== oldSquare.url).url)}.pbf`);
check('a square the phone kept is given to the map with no signal', darkSquare.ok && darkSquare.size > 50 && darkSquare.type === 'application/vnd.mapbox-vector-tile',
  JSON.stringify(darkSquare));
const darkOld = await fetched(turning, `${HOST}/planet/${folderNow}/${place(oldSquare.url)}.pbf`);
check('one that was due to be asked for again too: old streets are better than none', darkOld.ok && darkOld.size > 50, JSON.stringify(darkOld));
const darkNever = await fetched(turning, `${HOST}/planet/${folderNow}/3/1/1.pbf`);
check('one nobody ever looked at is simply not there', darkNever.ok === false, JSON.stringify(darkNever));
const darkStyle = await fetched(turning, `${HOST}/styles/liberty`);
const darkPlanet = await fetched(turning, `${HOST}/planet`);
check('how the map is drawn and where its squares are, too', darkStyle.ok && darkStyle.size > 500 && darkPlanet.ok && darkPlanet.size > 100,
  JSON.stringify([darkStyle, darkPlanet]));
await turning.moveTo(WHERE['fA:a1'].lat, WHERE['fA:a1'].lng, 6);
await until(async () => /llegaste/i.test(await panelText(turning)));
await turning.page.locator('.ent-go').click();
check('a stop is confirmed on it with no signal, and the screen moves on',
  await until(async () => /1 de 3 entregadas.*siguiente parada \| 2 de 3/i.test(await panelText(turning))), await panelText(turning));
await turning.signal(true);
check('and reaches the office when the signal is back',
  await until(async () => (await read(`deliveryDays/${DAY}_l1`))?.done?.['fA:a1']?.by === 'Juan Reparte', { ms: 30000 }));
same('nothing went wrong on the phone, signal or not', realErrors(turning).slice(0, 3), []);
check('and before the signal was lost the console was clean', turning.errors.slice(0, cleanBefore).length === 0, JSON.stringify(turning.errors.slice(0, cleanBefore)));
same('no address but the two maps\' and this machine\'s was asked for', turning.blocked.map((url) => new URL(url).hostname)
  .filter((host) => !/^fonts\.(googleapis|gstatic)\.com$/.test(host)), []);
await turning.close();

/* ================================================================================== */
section('Today\'s version takes over from yesterday\'s');

// A morning like the first one: nothing delivered yet.
await seed({ [`deliveryDays/${DAY}_l1`]: docs[`deliveryDays/${DAY}_l1`] });

// A phone that already has the app as it was: yesterday's worker and its store.
const yesterday = fs.readFileSync(new URL('./fixtures/sw-v87.js', import.meta.url), 'utf8');
const BEFORE = /const VERSION = '([^']+)'/.exec(yesterday)[1];
site.swap('/sw.js', yesterday);
const used = await open(site, { path: '/entregas#activar=K7M2-X9QD', gps: { ...WHERE.kitchen, acc: 6 }, worker: true });
await until(() => used.says('¿Quién entrega?'), { ms: 20000 });
await controlled(used);
same('the phone starts with yesterday\'s store', await cacheNames(used), [BEFORE]);
check('(the two versions are not the same one)', BEFORE !== VERSION);
// …and a square of each map somebody kept, to see that an update leaves them alone.
await used.page.evaluate(async ([which, streetsStore]) => {
  const cache = await caches.open(which);
  await cache.put('https://tile.openstreetmap.org/14/4433/6062.png', new Response('x', { headers: { 'content-type': 'image/png', 'x-kept': String(Date.now()) } }));
  const other = await caches.open(streetsStore);
  await other.put('https://tiles.openfreemap.org/planet/-/14/4433/6062.pbf', new Response('x', {
    headers: { 'content-type': 'application/vnd.mapbox-vector-tile', 'x-kept': String(Date.now()) },
  }));
}, [MAP_CACHE, STREETS_CACHE]);

// The new version is published; the phone is opened again.
site.swap('/sw.js', null);
await used.page.reload();
check('the new worker takes over, with its own store',
  await until(async () => (await cacheNames(used)).includes(VERSION), { ms: 30000 }), JSON.stringify(await cacheNames(used)));
// It reloads the page it took over, once. Until that has happened, the page is the old one.
await until(() => used.page.evaluate(() => performance.getEntriesByType('navigation')[0]?.type === 'reload'
  && !!navigator.serviceWorker.controller && document.readyState === 'complete'), { ms: 20000 });
await sleep(1500);
check('the page it took over is the app again', await until(() => used.says('¿Quién entrega?'), { ms: 20000 }), await used.text());
// The worker that was replaced was still answering that page, and may have
// written its store back after it was dropped. The next opening clears it.
await used.page.reload();
await until(() => used.says('¿Quién entrega?'), { ms: 20000 });
same('opened again, yesterday\'s store is gone for good and the map\'s squares are where they were',
  await until(async () => { const names = await cacheNames(used); return names.includes(BEFORE) ? null : names; }, { ms: 15000 })
    || await cacheNames(used), [MAP_CACHE, STREETS_CACHE, VERSION].sort());
const keptNew = await keptIn(used, VERSION);
same('with every file of the new version kept', SHELL.map(address).filter((url) => !keptNew.includes(url)), []);
same('the square of map is still there', (await squares(used)).map((one) => one.url), ['https://tile.openstreetmap.org/14/4433/6062.png']);
same('and so is the one of the map that turns', await keptIn(used, STREETS_CACHE), ['https://tiles.openfreemap.org/planet/-/14/4433/6062.pbf']);
// Said as a check, with what the phone shows, instead of stopping the whole run.
let noKeypad = '';
try { await typePin(used, '4821'); } catch (error) { noKeypad = `${String(error.message).split('\n')[0]} :: ${used.page.url()} :: ${await used.text()} :: ${JSON.stringify(used.errors).slice(0, 600)}`; }
check('the keypad is there to type on', !noKeypad, noKeypad);
check('and the map opens on it', await toTheMap(used) && !!(await allDrawn(used)), `${await used.text()} :: ${JSON.stringify(used.errors)}`);
if (process.env.SHOTS) await used.page.screenshot({ path: `${process.env.SHOTS}/worker-updated.png` });
same('no errors on the updated phone', realErrors(used).slice(0, 3), []);

/* ================================================================================== */
section('Reloaded the moment it opens');

// Who is signed in is kept in one place and stays there. It used to be moved
// every time a page opened — copied to the browser's database, erased, copied
// back — and a page reloaded while it was in neither place came back signed
// out: this phone, asking for its activation code in the middle of a route.
// (An update does exactly that: it reloads the page just after it opens.)
const keptSignIn = (app) => app.page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('firebase:authUser')).length);
await used.page.addInitScript(() => {
  const kind = Object.getPrototypeOf(window.localStorage);
  const erase = kind.removeItem;
  kind.removeItem = function removeItem(key, ...rest) {
    if (this === window.localStorage && String(key).startsWith('firebase:authUser')) {
      try { sessionStorage.setItem('test.erased', String((Number(sessionStorage.getItem('test.erased')) || 0) + 1)); } catch { /* counted or not */ }
    }
    return erase.call(this, key, ...rest);
  };
});
await used.page.reload();
await until(() => used.says('paradas hoy'), { ms: 20000 });
await sleep(1200);
same('opening the app does not move the sign-in: it is never erased from where it is kept',
  [await keptSignIn(used), await used.page.evaluate(() => sessionStorage.getItem('test.erased'))], [1, null]);
// Reloaded again and again, each time a little later after the page starts.
const seen = [];
for (const wait of [0, 60, 120, 180, 240, 300, 360, 420, 480, 560, 640, 720]) {
  await used.page.reload({ waitUntil: 'commit' });
  await sleep(wait);
  // (asked again if the page was between two documents when it was asked)
  seen.push(await keptSignIn(used).catch(() => sleep(300).then(() => keptSignIn(used))).catch(() => 'gone'));
}
await used.page.reload();
check('reloaded twelve times in a row, at every moment of its start, the phone is still signed in',
  await until(() => used.says('paradas hoy'), { ms: 20000 }) && !(await used.says('Activa este teléfono')),
  `${JSON.stringify(seen)} :: ${await used.text()}`);
same('and the sign-in was there every time it was looked for, never erased',
  [seen.filter((one) => one !== 1), await used.page.evaluate(() => sessionStorage.getItem('test.erased'))], [[], null]);
await used.close();

await closeBrowser();
await site.close();
await stopDatabase();
process.exit(tally());
