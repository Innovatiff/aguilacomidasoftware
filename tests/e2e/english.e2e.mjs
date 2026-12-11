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
import { ADMIN, WHERE, baseSeed, roadLine } from './seeds.mjs';
import { phoneLogin, courierCode } from '../../js/lib/pin.js';
import { GOOD_KEY, CREDIT } from '../esri-fake.mjs';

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
  notes: { 'fA:a1': [{ name: 'Ana López', text: 'Dejar con el encargado', today: 'Recoge su hermano' }] },
};
docs['placeNotes/fB:b1'] = { key: 'fB:b1', farmId: 'fB', locationId: 'b1', text: 'Portón azul', at: Date.now() - 86400000, by: 'Juan Reparte' };
docs['roadLegs/fA:a1>fB:b1'] = { from: 'fA:a1', to: 'fB:b1', line: roadLine(WHERE['fA:a1'], WHERE['fB:b1']), m: 7160, s: 560, at: Date.now() - 86400000, by: 'Juan Reparte' };
// The kitchen has a key with the map provider, and it runs out in ten days.
const inTenDays = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto' }).format(new Date(Date.now() + 10 * 86400000));
docs['routes/maps'] = { esriKey: GOOD_KEY, expires: inTenDays, credit: CREDIT, updatedByName: 'Alan Oficina' };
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

const phone = await open(site, { path: '/entregas', lang: 'en', gps: { ...WHERE['fA:a3'], acc: 7 } });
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

// Deliver: the map and the stop in hand.
const panelText = async () => (await phone.page.locator('.ent-nav__panel').innerText()).replace(/\s*\n\s*/g, ' | ');
await phone.page.getByRole('button', { name: 'Deliver', exact: true }).click();
check('the delivery screen', await until(async () => /next stop \| 1 of 3 \|.*1 \| bag \| 2 \| people \| 3 \| meals.*office note \| Ana López: Dejar con el encargado · Today: Recoge su hermano.*Confirm drop-off \| Quick note \| Google Maps/i.test(await panelText()), { ms: 10000 }), await panelText());
await sleep(700);
await shot(phone, 'en-03-deliver');
// The view from above, and back.
const layers = phone.page.locator('.ent-nav__layers');
check('the switch for the satellite view', await until(async () => (await layers.innerText()).trim() === 'Satellite'), await layers.innerText());
await layers.click();
check('and the way back to the streets', await until(async () => (await layers.innerText()).trim() === 'Streets'));
await phone.page.locator('.ent-credit__more').click();
check('the picture\'s credit opens from its tag', /Powered by Esri/.test(await phone.page.locator('.ent-credit__box').innerText()));
await phone.page.locator('.ent-credit__more').click();
await shot(phone, 'en-03b-satellite');
// A hand on the map, and the way back onto the van.
await phone.page.mouse.move(195, 250);
await phone.page.mouse.down();
await phone.page.mouse.move(120, 180, { steps: 6 });
await phone.page.mouse.up();
check('moved by hand, the map offers the way back in English',
  await until(async () => !(await phone.page.locator('.ent-nav__locate').isHidden()))
  && (await phone.page.locator('.ent-nav__locate').innerText()).trim() === 'Re-center', await phone.page.locator('.ent-nav__locate').innerText());
await phone.page.locator('.ent-nav__locate').click();
check('and from the van, the way to the stop', await until(async () => !(await phone.page.locator('.ent-nav__whole').isHidden()))
  && (await phone.page.locator('.ent-nav__whole').getAttribute('aria-label')) === 'Show the way to the stop');
await layers.click();
await until(async () => (await layers.innerText()).trim() === 'Satellite');
await phone.page.locator('.ent-nav__panel .ent-onote').click();
await until(async () => (await phone.sheet().innerText()).includes('It can’t be changed from here'));
await phone.sheet().locator('.sheet__head button').click();
await sleep(500);
// Two kilometres from the first door: it asks.
await phone.page.locator('.ent-go').click();
await until(async () => (await phone.sheet().innerText()).includes('Confirm from here?'));
await phone.sheet().getByRole('button', { name: 'Yes, it was delivered' }).click();
check('confirmed, with the way to take it back', await until(async () => /1 of 3 delivered \| 2 bags left \| Delivered: Mucci Farms · Casa 1 \| Undo \| next stop \| 2 of 3/i.test(await panelText())), await panelText());
check('the drivers\' note is on the next stop', /quick note \| Portón azul.*Change the note/i.test(await panelText()), await panelText());
await phone.page.locator('.ent-nav__more').getByRole('button', { name: 'Change the note' }).click();
await until(async () => { const words = await phone.sheet().innerText(); return words.includes('Save the note') && words.includes('Delete the note') && words.includes('Written by Juan Reparte on'); });
await phone.sheet().locator('.sheet__head button').click();
await sleep(500);
// At the door of the second one: by the road somebody already drove.
await phone.moveTo(WHERE['fA:a1'].lat, WHERE['fA:a1'].lng, 6);
check('the distance by a learned road', await until(async () => /7\.\d km · \d+ min/.test(await panelText())), await panelText());
await phone.moveTo(WHERE['fB:b1'].lat, WHERE['fB:b1'].lng, 6);
check('at the door', await until(async () => /You’re here/.test(await panelText())), await panelText());
// Everything else, behind the button at the top.
await phone.page.getByRole('button', { name: 'All stops' }).click();
check('the list of stops', await until(async () => /to deliver[\s\S]*delivered[\s\S]*1 stop has no order today/i.test(await phone.sheet().innerText())), await phone.sheet().innerText());
await phone.sheet().locator('.ent-stop', { hasText: 'Bloque Norte' }).click();
await until(async () => { const words = await phone.sheet().innerText(); return words.includes('Go to this stop now') && words.includes('Save location: I’m here') && words.includes('Confirm drop-off') && words.includes('Quick note'); });
await phone.sheet().getByRole('button', { name: 'Save location: I’m here' }).click();
await until(async () => (await phone.sheet().innerText()).includes('±'));
await shot(phone, 'en-04-capture');
await phone.sheet().getByRole('button', { name: 'Save this point' }).click();
await until(async () => (await phone.toasts()).some((line) => line.includes('Saved')));
await sleep(600);
await phone.page.getByRole('button', { name: 'All stops' }).click();
await phone.sheet().getByRole('button', { name: 'Another stop: new farm or location' }).click();
await until(async () => (await phone.sheet().innerText()).includes('New farm'));
await phone.sheet().getByRole('button', { name: 'New farm' }).click();
await until(async () => (await phone.sheet().innerText()).includes('Continue: save its location'));
await phone.sheet().locator('.sheet__head button').click();
await sleep(500);
await phone.page.getByRole('button', { name: 'All stops' }).click();
await phone.sheet().getByRole('button', { name: /Finish the delivery \(2 left\)/ }).click();
await until(async () => (await phone.page.locator('.scrim:not(.scrim--closing) .sheet').last().innerText()).includes('Finish anyway?'));
await phone.page.locator('.scrim:not(.scrim--closing) .sheet').last().getByRole('button', { name: 'Keep delivering' }).click();
await sleep(500);
// The last two, and the end.
await phone.page.locator('.ent-go').click();
await until(async () => /2 of 3 delivered/.test(await panelText()));
await sleep(1400);
await phone.page.locator('.ent-go').click();
check('all delivered', await until(async () => /3 of 3 delivered \|.*All delivered \| Today’s 3 stops are confirmed\. \| Finish the delivery/i.test(await panelText())), await panelText());
await shot(phone, 'en-04b-all-delivered');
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

const panel = await open(site, { path: '/', lang: 'en', viewport: { width: 1366, height: 768 }, gps: null });
await until(async () => (await panel.text()).includes('Sign in'));
await panel.page.locator('input[name="email"]').fill(ADMIN.email);
await panel.page.locator('input[name="password"]').fill(ADMIN.password);
await panel.page.getByRole('button', { name: 'Sign in', exact: true }).click();
await until(() => panel.says('Deliveries'), { ms: 12000 });
const before = await missingOn(panel);
await panel.page.goto(`${site.origin}/#/entregas`);
check('the screen', await until(async () => (await panel.says('Drivers')) && (await panel.says('Phones')), { ms: 12000 }), await panel.text());
await shot(panel, 'en-07-panel');
// The map provider's key: about to run out, tried, and how to make another.
check('a key about to run out is announced',
  await until(async () => /The map key is about to run out\. It runs out on .*\(10 days left\)\./.test(await panel.text()), { ms: 10000 }), await panel.text());
check('the key\'s card', /Map: satellite and roads/i.test(await panel.text()) && (await panel.says('Esri key saved')) && (await panel.says('It ends in …')));
await panel.page.getByRole('button', { name: 'Try the key' }).click();
check('trying the key says what it is good for',
  await until(async () => /Satellite view: ready\..*Roads: ready\. As a trial a short road next to the kitchen was asked for and it came back: [\d.]+ km · \d+ min\./s.test(await panel.text()), { ms: 10000 }), await panel.text());
await panel.page.getByRole('button', { name: 'Change the key' }).click();
await until(async () => { const words = await panel.sheet().innerText(); return words.includes('How to get the key') && words.includes('Try it and save') && words.includes('Don’t add a card'); });
await shot(panel, 'en-07b-key-sheet');
await panel.sheet().locator('.sheet__head button').click();
await sleep(500);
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
check('a stop with a note says so', await until(async () => /Campo Sur[^|]*\|[^|]*\|[^|]*\| Has a note/.test(await panel.text())), await panel.text());
await panel.page.getByRole('button', { name: 'Find the best order' }).click();
check('the best order, measured by road', await until(async () => /\(by road\)/.test(await panel.text()), { ms: 20000 }), await panel.text());
await panel.page.locator('.rp__row', { hasText: 'Campo Sur' }).locator('.rp__more').click();
await until(async () => { const words = await panel.sheet().innerText(); return words.includes('Saved by') && /drivers’ quick note/i.test(words) && words.includes('Change the note'); });
await panel.sheet().locator('.sheet__head button').click();
await sleep(500);
await panel.page.locator('.rp__row', { hasText: 'Casa 1' }).locator('.rp__more').click();
await until(async () => (await panel.sheet().innerText()).includes('Write a note for the drivers'));
await panel.sheet().getByRole('button', { name: 'Write a note for the drivers' }).click();
await until(async () => (await panel.page.locator('.scrim:not(.scrim--closing) .sheet').last().innerText()).includes('Save the note'));
await panel.page.locator('.scrim:not(.scrim--closing) .sheet').last().locator('.sheet__head button').click();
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
