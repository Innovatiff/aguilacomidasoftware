/**
 * The same screens in English: nothing new may be left in Spanish. Walks the
 * delivery app and the panel's Entregas screen with the language set to
 * English, and reads the list the app itself keeps of lines it had no English
 * for (`__i18nMissing`, see js/lib/i18n.js).
 *
 *   tests/e2e/run.sh english.e2e.mjs
 */

import {
  startDatabase, stopDatabase, seed, account, startSite, open, closeBrowser,
  check, same, section, tally, until, sleep, todayKey,
} from './harness.mjs';
import { ADMIN, WHERE, baseSeed, fakeRoads } from './seeds.mjs';
import { phoneLogin, courierCode } from '../../js/lib/pin.js';

const SHOTS = process.env.SHOTS || '';
const shot = async (app, name) => { if (SHOTS) await app.page.screenshot({ path: `${SHOTS}/${name}.png` }); };
const point = (key) => ({ ...WHERE[key], acc: 6, at: Date.now() - 86400000, by: 'Alan Oficina' });
const DAY = todayKey();
const missingOn = (app) => app.page.evaluate(() => [...(globalThis.__i18nMissing || [])]);

await startDatabase();
const docs = baseSeed();
docs['farms/fA'].geo = { a1: point('fA:a1'), a2: point('fA:a2') };
docs['farms/fB'].geo = { b1: point('fB:b1') };
docs['routes/base'] = { kitchen: point('kitchen') };
docs['routes/l1'] = { lineId: 'l1', order: ['fA:a1', 'fB:b1', 'fA:a2', 'fA:a3'], roundTrip: true, recorded: { at: Date.now() - 86400000, by: 'Alan Oficina', order: ['fA:a1', 'fB:b1', 'fA:a2', 'fA:a3'] } };
docs[`deliveryDays/${DAY}_l1`] = {
  date: DAY, lineId: 'l1', lineName: 'Libreta 1', loadAt: Date.now(), loadBy: 'x',
  load: { 'fA:a1': { people: 2, plates: 3, bags: 1 }, 'fB:b1': { people: 1, plates: 2, bags: 1 }, 'fA:a3': { people: 1, plates: 1, bags: 1 } },
  totals: { stops: 3, people: 4, plates: 6, bags: 3 },
};
const CODE = 'K7M2X9QD';
const login = phoneLogin(CODE);
docs[`deliveryAccounts/${login.email}`] = { email: login.email, code: CODE, label: 'Van 1', account: 'missing' };
docs[`couriers/${courierCode('4821')}`] = { packerId: 'p1', name: 'Juan Reparte', lineId: 'l1', canRoute: true };
docs['packers/p1'].delivery = { enabled: true, lineId: 'l1', canRoute: true, code: courierCode('4821') };
await seed(docs);
await account(ADMIN.email, ADMIN.password);
await account(login.email, login.password);
const site = await startSite();

/* ================================================================================== */
section('The delivery app in English');

const phone = await open(site, { path: '/entregas', lang: 'en', roads: fakeRoads, gps: { ...WHERE['fA:a3'], acc: 7 } });
check('the first screen is in English', await until(() => phone.says('Activate this phone'), { ms: 12000 }), await phone.text());
await shot(phone, 'en-01-door');
// A wrong code, to see that refusal too.
await phone.page.locator('#ent-code').fill('AAAA-AAAA');
await phone.page.getByRole('button', { name: 'Activate this phone' }).click();
await until(() => phone.says('That code isn’t right'), { ms: 10000 });
await phone.page.locator('#ent-code').fill('K7M2-X9QD');
await phone.page.getByRole('button', { name: 'Activate this phone' }).click();
check('the keypad', await until(() => phone.says('Who’s delivering?'), { ms: 12000 }), await phone.text());
for (const digit of '1111') await phone.page.locator('.ent-key', { hasText: new RegExp(`^${digit}$`) }).click();
await phone.page.locator('.ent-key--go').click();
await until(() => phone.says('doesn’t belong to anyone'));
for (const digit of '4821') await phone.page.locator('.ent-key', { hasText: new RegExp(`^${digit}$`) }).click();
check('home', await until(async () => (await phone.says('stops today')) && (await phone.says('Libreta 1')), { ms: 10000 }), await phone.text());
await shot(phone, 'en-02-home');
await phone.page.getByRole('button', { name: 'This phone' }).click();
await until(async () => (await phone.sheet().innerText()).includes('Switch person'));
await phone.sheet().locator('.sheet__head button').click();
await sleep(500);

// Deliver.
await phone.page.getByRole('button', { name: 'Deliver', exact: true }).click();
check('the delivery screen', await until(() => phone.says('Next stop'), { ms: 8000 }), await phone.text());
await shot(phone, 'en-03-deliver');
await phone.page.getByRole('button', { name: 'Leaving the kitchen: start the delivery' }).click();
await phone.page.locator('.ent-next').getByRole('button', { name: 'Delivered' }).click();
await until(() => phone.says('1 of 3 delivered'));
await phone.page.locator('.ent-stop', { hasText: 'Bloque Norte' }).click();
await until(async () => (await phone.sheet().innerText()).includes('Save location: I’m here'));
await phone.sheet().getByRole('button', { name: 'Save location: I’m here' }).click();
await until(async () => (await phone.sheet().innerText()).includes('±'));
await shot(phone, 'en-04-capture');
await phone.sheet().getByRole('button', { name: 'Save this point' }).click();
await until(async () => (await phone.toasts()).some((line) => line.includes('Saved')));
await sleep(600);
await phone.page.getByRole('button', { name: 'Another stop: new farm or location' }).click();
await until(async () => (await phone.sheet().innerText()).includes('New farm'));
await phone.sheet().getByRole('button', { name: 'New farm' }).click();
await until(async () => (await phone.sheet().innerText()).includes('Continue: save its location'));
await phone.sheet().locator('.sheet__head button').click();
await sleep(500);
await phone.page.getByRole('button', { name: /Finish the delivery/ }).click();
await until(async () => (await phone.sheet().innerText()).includes('Finish anyway?'));
await phone.sheet().getByRole('button', { name: 'Keep delivering' }).click();
await sleep(500);
await phone.page.getByRole('button', { name: 'Back' }).click();
await until(() => phone.says('stops today'));

// Build, and the plan.
await phone.page.getByRole('button', { name: 'Build the route' }).click();
check('the build screen', await until(() => phone.says('Start: the kitchen'), { ms: 8000 }), await phone.text());
await shot(phone, 'en-05-build');
await phone.page.locator('.ent-stop', { hasText: 'Casa 1' }).first().click();
await until(async () => (await phone.sheet().innerText()).includes('±'));
await phone.sheet().locator('.sheet__head button').click();
await sleep(500);
await phone.page.getByRole('button', { name: 'Back' }).click();
await until(() => phone.says('stops today'));
await phone.page.getByRole('button', { name: 'See the route' }).click();
check('the route', await until(() => phone.says('Route order'), { ms: 8000 }), await phone.text());
await phone.page.getByRole('button', { name: 'Find the best order' }).click();
await until(async () => (await phone.says('Better order found')) || (await phone.says('already the best we found')), { ms: 15000 });
await shot(phone, 'en-06-plan');

same('no line of the delivery app was left in Spanish', await missingOn(phone), []);
same('no errors', phone.errors, []);
await phone.close();

/* ================================================================================== */
section('The panel\'s Entregas in English');

const panel = await open(site, { path: '/', lang: 'en', viewport: { width: 1366, height: 768 }, gps: null, roads: fakeRoads });
await until(async () => (await panel.text()).includes('Sign in'));
await panel.page.locator('input[name="email"]').fill(ADMIN.email);
await panel.page.locator('input[name="password"]').fill(ADMIN.password);
await panel.page.getByRole('button', { name: 'Sign in', exact: true }).click();
await until(() => panel.says('Deliveries'), { ms: 12000 });
const before = await missingOn(panel);
await panel.page.goto(`${site.origin}/#/entregas`);
check('the screen', await until(async () => (await panel.says('Drivers')) && (await panel.says('Phones')), { ms: 12000 }), await panel.text());
await shot(panel, 'en-07-panel');
await panel.page.locator('.item', { hasText: 'Van 1' }).click();
await until(async () => (await panel.sheet().innerText()).includes('Activation code'));
check('a phone whose account is missing says what to create by hand',
  (await panel.sheet().innerText()).includes('Firebase → Authentication → Add user') && (await panel.sheet().innerText()).includes(login.email));
await shot(panel, 'en-08-phone-missing');
await panel.sheet().locator('.sheet__head button').click();
await sleep(500);
await panel.page.locator('.item', { hasText: 'Juan Reparte' }).click();
await until(async () => (await panel.sheet().innerText()).includes('Delivers food'));
await panel.sheet().locator('.sheet__head button').click();
await sleep(500);
await panel.page.getByRole('button', { name: 'New driver' }).first().click();
await until(async () => (await panel.sheet().innerText()).includes('Create driver'));
await panel.sheet().locator('.sheet__head button').click();
await sleep(500);
await panel.page.getByRole('button', { name: 'Activate a phone' }).first().click();
await until(async () => (await panel.sheet().innerText()).includes('Create the code'));
await panel.sheet().locator('.sheet__head button').click();
await sleep(500);
await panel.page.locator('.card', { hasText: 'On the way' }).getByRole('button', { name: 'See today’s stops' }).click();
await until(async () => (await panel.sheet().innerText()).includes('Pending'));
await panel.sheet().locator('.sheet__head button').click();
await sleep(500);
await panel.page.locator('.card', { hasText: 'Libreta 1' }).getByRole('button', { name: 'See and order the route' }).click();
check('a route', await until(() => panel.says('Route order'), { ms: 10000 }), await panel.text());
await panel.page.locator('.rp__row', { hasText: 'Casa 1' }).locator('.rp__more').click();
await until(async () => (await panel.sheet().innerText()).includes('Saved by'));
await panel.sheet().locator('.sheet__head button').click();
await sleep(500);
await panel.page.goto(`${site.origin}/#/reportes/movimientos`);
check('Movimientos shows what the phone did, in English',
  await until(() => panel.says('Deliveries: location saved — Mucci Farms · Bloque Norte'), { ms: 12000 }), (await panel.text()).slice(0, 900));
const after = (await missingOn(panel)).filter((line) => !before.includes(line));
same('no line of the panel\'s Entregas was left in Spanish', after, []);
same('no errors', panel.errors, []);
await panel.close();

await closeBrowser();
await site.close();
await stopDatabase();
process.exit(tally());
