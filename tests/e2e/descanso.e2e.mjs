/**
 * A day nothing goes out.
 *
 * The kitchen serves Monday to Saturday, so every Sunday the delivery app has
 * nothing to deliver — and has to say so, and say what goes out next, instead
 * of "0 paradas hoy · 0 bolsas · 0 comidas", which reads as an app that lost
 * its data. The other scripts could not see it: their people eat every day of
 * the week, and they run on whatever day it happens to be. This one moves the
 * clock of its pages (`clock` in harness.mjs): a Sunday night, a Saturday on
 * which one libreta goes out and the other does not, a Monday morning.
 *
 *   tests/e2e/run.sh descanso.e2e.mjs
 */

import {
  startDatabase, stopDatabase, seed, read, remove, account, startSite, open, closeBrowser,
  check, same, section, tally, until, sleep, dayAt, FIRESTORE,
} from './harness.mjs';
import { ADMIN, WHERE, baseSeed, person } from './seeds.mjs';
import { phoneLogin, courierCode } from '../../js/lib/pin.js';

const SHOTS = process.env.SHOTS || '';
const shot = async (app, name) => { if (SHOTS) await app.page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); };

// The picture this began with: the office looks at the app on a Sunday night.
const SUNDAY = { weekday: 0, hour: 22, minute: 7 };
const SUN = dayAt(SUNDAY);
const MON = dayAt(SUNDAY, 1);
// The Saturday after it, in the morning; and the Monday after that, before the kitchen opens.
const SATURDAY = { weekday: 6, hour: 9, minute: 30, weeks: 1 };
const SAT = dayAt(SATURDAY);
const MONDAY = { weekday: 1, hour: 6, minute: 15, weeks: 2 };
const MON2 = dayAt(MONDAY);
const NOTHING = { stops: 0, people: 0, plates: 0, bags: 0 };

await startDatabase();
const docs = baseSeed();
// The kitchen's own week: Monday to Saturday. Nobody eats on a Sunday.
for (const [where, doc] of Object.entries(docs)) {
  if (where.startsWith('clients/') || where.startsWith('farms/')) doc.deliveryDays = [1, 2, 3, 4, 5, 6];
}
// And the one person of the other libreta, Monday to Friday: on a Saturday libreta 1 goes out and libreta 2 does not.
docs['clients/c6'].deliveryDays = [1, 2, 3, 4, 5];
// Every stop already has its point: the routes are armed.
const at = (key) => ({ ...WHERE[key], acc: 5, by: ADMIN.name, at: 1 });
docs['farms/fA'].geo = { a1: at('fA:a1'), a2: at('fA:a2'), a3: at('fA:a3') };
docs['farms/fB'].geo = { b1: at('fB:b1') };
docs['farms/fC'].geo = { c1: at('fC:c1'), c2: at('fC:c2') };
await seed(docs);
await account(ADMIN.email, ADMIN.password);
const CODE = 'K7M2X9QD';
const login = phoneLogin(CODE);
await account(login.email, login.password);
await seed({
  [`deliveryAccounts/${login.email}`]: { email: login.email, code: CODE, label: 'Camioneta 1', account: 'ready' },
  [`couriers/${courierCode('4821')}`]: { packerId: 'p1', name: 'Juan Reparte', lineId: 'l1', canRoute: false },
});
const site = await startSite();

/* --- helpers on a page ------------------------------------------------------------ */

async function panelIn(app) {
  const { page } = app;
  await until(async () => (await app.text()).includes('Panel de la cocina'));
  await page.locator('input[name="email"]').fill(ADMIN.email);
  await page.locator('input[name="password"]').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  return until(async () => (await app.text()).includes('Inicio'), { ms: 12000 });
}

async function officeIn(app, words = ['Activa este teléfono', 'Soy de la oficina: entrar con mi cuenta', 'Entrar']) {
  const { page } = app;
  await until(async () => (await app.text()).includes(words[0]));
  await page.getByRole('button', { name: words[1] }).click();
  await page.locator('#ent-email').fill(ADMIN.email);
  await page.locator('#ent-pass').fill(ADMIN.password);
  await page.getByRole('button', { name: words[2], exact: true }).click();
  return until(async () => (await app.text()).includes('Libreta 1'), { ms: 12000 });
}

/** A libreta's card on the app's home, and its words on one line. */
const card = (app, name) => app.page.locator('.ent-trip', { hasText: name }).first();
const cardSays = async (app, name) => (await card(app, name).innerText()).replace(/\s*\n\s*/g, ' | ');
/** The office's card for a libreta under «Hoy». */
const todayCard = async (app, name) => (await app.page.locator('.card', { hasText: name }).first().innerText()).replace(/\s*\n\s*/g, ' | ');
const ahead = (lineId) => read(`deliveryDays/ahead_${lineId}`);
const published = (day, lineId) => until(async () => {
  const found = await read(`deliveryDays/${day}_${lineId}`);
  return found?.load ? found : null;
}, { ms: 20000 });

/* ================================================================================== */
section('A Sunday night, with a computer of the office open');

const panel = await open(site, { path: '/', viewport: { width: 1366, height: 768 }, gps: null, clock: SUNDAY });
check('the office signs in on the panel, on a Sunday', await panelIn(panel));
same('the page believes it is that Sunday', await panel.page.evaluate(() => new Date().getDay()), 0);

const sunday1 = await published(SUN, 'l1');
same('the day\'s count is published, and it is empty: nobody eats on a Sunday', [sunday1?.load, sunday1?.totals], [{}, NOTHING]);
let week1 = await until(async () => { const found = await ahead('l1'); return found?.days ? found : null; }, { ms: 20000 });
same('with it, the week that follows: seven days, from the day it was worked out on',
  [week1?.kind, week1?.lineId, week1?.lineName, week1?.from, Object.keys(week1?.days || {}).sort()],
  ['ahead', 'l1', 'Libreta 1', SUN, [1, 2, 3, 4, 5, 6, 7].map((plus) => dayAt(SUNDAY, plus))]);
same('Monday carries what its morning will count', week1?.days?.[MON], { stops: 4, people: 5, plates: 7, bags: 4 });
same('and the Sunday after carries nothing', week1?.days?.[dayAt(SUNDAY, 7)], NOTHING);
check('it says who worked it out, and when', week1?.by === ADMIN.name && Number(week1?.at) > 0, JSON.stringify([week1?.by, week1?.at]));
const week2 = await until(async () => { const found = await ahead('l2'); return found?.days ? found : null; }, { ms: 20000 });
same('the other libreta has its own week: its one person does not eat on Saturdays either',
  [week2?.days?.[MON], week2?.days?.[dayAt(SUNDAY, 6)]], [{ stops: 1, people: 1, plates: 1, bags: 1 }, NOTHING]);

// The office's own screen.
await panel.page.goto(`${site.origin}/#/entregas`);
check('Entregas → Hoy says there are no deliveries today, and what goes out next',
  await until(async () => /Libreta 1 \| Sin entregas hoy \| Hoy no hay entregas en esta libreta\. \| Próxima entrega: mañana, lunes · 4 paradas · 4 bolsas · 5 personas · 7 comidas/
    .test(await todayCard(panel, 'Libreta 1')), { ms: 12000 }), await todayCard(panel, 'Libreta 1'));
let text = await todayCard(panel, 'Libreta 2');
check('one stop, one bag, one person: each in the singular',
  /Sin entregas hoy \| Hoy no hay entregas en esta libreta\. \| Próxima entrega: mañana, lunes · 1 parada · 1 bolsa · 1 persona · 1 comida/.test(text), text);
text = await panel.text('#page');
check('nothing on it reads as a count that went wrong', !/\b0 paradas|\b0 bolsas|Sin salir/.test(text), text.slice(0, 500));
await shot(panel, 'd01-office-sunday');

// The phone, as the office: the picture this began with.
const office = await open(site, { path: '/entregas', gps: { ...WHERE.kitchen, acc: 5 }, clock: SUNDAY });
check('the office signs in on the phone', await officeIn(office));
check('the home says the day it is', await until(() => office.says('Domingo')), await office.text());
check('libreta 1: no deliveries today, and tomorrow\'s — Monday\'s — stops, bags and meals',
  await until(async () => /Hoy no hay entregas en esta libreta\. \| Próxima entrega: mañana, lunes \| 4 \| paradas \| 4 \| bolsas \| 7 \| comidas/
    .test(await cardSays(office, 'Libreta 1')), { ms: 12000 }), await cardSays(office, 'Libreta 1'));
check('libreta 2 the same, in the singular',
  await until(async () => /Hoy no hay entregas en esta libreta\. \| Próxima entrega: mañana, lunes \| 1 \| parada \| 1 \| bolsa \| 1 \| comida/
    .test(await cardSays(office, 'Libreta 2')), { ms: 12000 }), await cardSays(office, 'Libreta 2'));
text = await office.text();
check('nowhere does it say "0 paradas hoy"', !/paradas hoy|\| 0 \|/.test(text), text);
check('the stops\' points are still told', /4 paradas, todas con ubicación guardada/.test(text), text);
same('each libreta keeps its three buttons, as they were',
  await card(office, 'Libreta 1').locator('button').allInnerTexts(), ['Entregar', 'Ver la ruta', 'Armar la ruta']);
same('what comes next is drawn as its own block under the sentence, inside the card',
  await card(office, 'Libreta 1').evaluate((trip) => {
    const say = trip.querySelector('.ent-rest__say').getBoundingClientRect();
    const next = trip.querySelector('.ent-next').getBoundingClientRect();
    const box = trip.getBoundingClientRect();
    return [next.top >= say.bottom, next.left >= box.left, next.right <= box.right, trip.querySelectorAll('.ent-next .ent-load__n').length];
  }), [true, true, true, 3]);
await shot(office, 'd02-phone-sunday');

// «Entregar» on such a day.
await card(office, 'Libreta 1').getByRole('button', { name: 'Entregar' }).click();
check('«Entregar» says the libreta carries nothing today, and when it next does',
  await until(() => office.says('Hoy esta libreta no lleva pedidos. Próxima entrega: mañana, lunes.'), { ms: 12000 }), await office.text());
same('and opens no delivery by being looked at', (await read(`deliveryDays/${SUN}_l1`))?.startedAt, undefined);
await office.page.getByRole('button', { name: 'Volver' }).first().click();
check('back on the home', await until(() => office.says('Próxima entrega')));

/* ================================================================================== */
section('What is planned for Monday is in Monday\'s count');

// Left in the Programador: the only person of Bloque Norte pauses on Monday.
await seed({
  'scheduled/s1': {
    kind: 'status', on: MON, until: '', clientId: 'c4', clientName: 'Dani Soto', farmId: 'fA', farmName: 'Mucci Farms',
    value: { status: 'paused' }, state: 'pending', createdAt: new Date(), createdByName: ADMIN.name, createdByUid: null,
  },
});
week1 = await until(async () => { const found = await ahead('l1'); return found?.days?.[MON]?.stops === 3 ? found : null; }, { ms: 20000 });
same('a pause left for Monday takes that stop off Monday', week1?.days?.[MON], { stops: 3, people: 4, plates: 6, bags: 3 });
same('the change itself still waits for its day', [(await read('scheduled/s1'))?.state, (await read('clients/c4'))?.status], ['pending', 'active']);
check('the phone says so a moment later, without being touched',
  await until(async () => /mañana, lunes \| 3 \| paradas \| 3 \| bolsas \| 6 \| comidas/.test(await cardSays(office, 'Libreta 1')), { ms: 12000 }),
  await cardSays(office, 'Libreta 1'));

// And somebody whose last day is today is not on Monday's van.
await seed({ 'clients/c5': { ...docs['clients/c5'], endsOn: SUN } });
week1 = await until(async () => { const found = await ahead('l1'); return found?.days?.[MON]?.stops === 2 ? found : null; }, { ms: 20000 });
same('nor is somebody whose last day was Sunday', week1?.days?.[MON], { stops: 2, people: 3, plates: 4, bags: 2 });
check('the phone follows',
  await until(async () => /mañana, lunes \| 2 \| paradas \| 2 \| bolsas \| 4 \| comidas/.test(await cardSays(office, 'Libreta 1')), { ms: 12000 }),
  await cardSays(office, 'Libreta 1'));
same('today\'s own count was not touched by any of it', (await read(`deliveryDays/${SUN}_l1`))?.load, {});
same('no errors on the panel or on the phone', [panel.errors, office.errors], [[], []]);

// Back to how it was, for the days that follow.
await remove('scheduled/s1');
await seed({ 'clients/c5': docs['clients/c5'] });
await until(async () => (await ahead('l1'))?.days?.[MON]?.stops === 4, { ms: 20000 });
await panel.close();

/* ================================================================================== */
section('Somebody who delivers, on that Sunday');

const phone = await open(site, { path: '/entregas#activar=K7M2-X9QD', gps: { ...WHERE.kitchen, acc: 6 }, clock: SUNDAY });
check('the phone is activated and asks who delivers', await until(() => phone.says('¿Quién entrega?'), { ms: 15000 }));
for (const digit of '4821') await phone.page.locator('.ent-key', { hasText: new RegExp(`^${digit}$`) }).click();
check('the PIN opens their libreta', await until(() => phone.says('Juan'), { ms: 8000 }) && await until(() => phone.says('Libreta 1')));
check('which says there is nothing today, and what they carry tomorrow',
  await until(async () => /Hoy no hay entregas en esta libreta\. \| Próxima entrega: mañana, lunes \| 4 \| paradas \| 4 \| bolsas \| 7 \| comidas/
    .test(await cardSays(phone, 'Libreta 1')), { ms: 12000 }), await cardSays(phone, 'Libreta 1'));
same('there is no list of doors for a day with none', await phone.page.locator('.ent-day').count(), 0);
same('they still cannot arm the route', await phone.page.getByRole('button', { name: 'Armar la ruta' }).count(), 0);
same('and still read nothing of the office',
  await phone.page.evaluate(async () => {
    const { db, doc, getDoc } = await import('./js/firebase.js');
    try { await getDoc(doc(db, 'clients', 'c1')); return 'allowed'; } catch (error) { return error.code; }
  }), 'permission-denied');
same('no errors on the phone', phone.errors, []);
await shot(phone, 'd03-courier-sunday');
await phone.close();

/* ================================================================================== */
section('A Sunday on which nobody opened a computer');

// As Saturday's computers left it: the week ahead, and no record of the Sunday at all.
await remove(`deliveryDays/${SUN}_l1`);
await remove(`deliveryDays/${SUN}_l2`);
const saturdayBefore = dayAt(SUNDAY, -1);
await seed({ 'deliveryDays/ahead_l1': { ...(await ahead('l1')), from: saturdayBefore, days: { [SUN]: NOTHING, ...(await ahead('l1')).days } } });
await remove('deliveryDays/ahead_l2');
check('the phone of the office says the same about libreta 1: the week Saturday left says today is a day off',
  await until(async () => /Hoy no hay entregas en esta libreta\. \| Próxima entrega: mañana, lunes \| 4 \| paradas \| 4 \| bolsas \| 7 \| comidas/
    .test(await cardSays(office, 'Libreta 1')), { ms: 12000 }), await cardSays(office, 'Libreta 1'));
check('and of a libreta it was told nothing about, what it always said: the kitchen has not published yet',
  await until(async () => /La cocina todavía no publica lo que lleva hoy cada parada/.test(await cardSays(office, 'Libreta 2')), { ms: 12000 }),
  await cardSays(office, 'Libreta 2'));
text = await office.text();
check('still no zeros', !/paradas hoy|\| 0 \|/.test(text), text);
same('no errors on the phone', office.errors, []);
await office.close();

/* ================================================================================== */
section('A Saturday: one libreta goes out and the other does not');

const panelSat = await open(site, { path: '/', viewport: { width: 1366, height: 768 }, gps: null, clock: SATURDAY });
check('the office signs in on the panel, on a Saturday', await panelIn(panelSat));
const saturday1 = await published(SAT, 'l1');
same('libreta 1 is counted as on any morning', saturday1?.totals, { stops: 4, people: 5, plates: 7, bags: 4 });
same('libreta 2 is counted too, and carries nothing', (await published(SAT, 'l2'))?.load, {});
const weekSat = await until(async () => { const found = await ahead('l2'); return found?.from === SAT ? found : null; }, { ms: 20000 });
same('its week says Sunday nothing, Monday one stop', [weekSat?.days?.[dayAt(SATURDAY, 1)], weekSat?.days?.[dayAt(SATURDAY, 2)]],
  [NOTHING, { stops: 1, people: 1, plates: 1, bags: 1 }]);

const officeSat = await open(site, { path: '/entregas', gps: { ...WHERE.kitchen, acc: 5 }, clock: SATURDAY });
check('the office signs in on the phone', await officeIn(officeSat));
check('libreta 1 shows what it carries today, as always',
  await until(async () => /4 \| paradas hoy \| 4 \| bolsas \| 7 \| comidas/.test(await cardSays(officeSat, 'Libreta 1')), { ms: 12000 }),
  await cardSays(officeSat, 'Libreta 1'));
check('with nothing about a next delivery: today is one', !/Próxima entrega|no hay entregas/.test(await cardSays(officeSat, 'Libreta 1')));
const mondayWords = await officeSat.page.evaluate(async (day) => {
  const { weekdayName, formatDay } = await import('./js/lib/dates.js');
  return `${weekdayName(day)} ${formatDay(day)}`;
}, dayAt(SATURDAY, 2));
text = await until(async () => {
  const said = await cardSays(officeSat, 'Libreta 2');
  return said.includes('Próxima entrega') ? said : null;
}, { ms: 12000 }) || await cardSays(officeSat, 'Libreta 2');
check('libreta 2 has no deliveries today, and its next one is named by its day: it is not tomorrow',
  text.includes(`Hoy no hay entregas en esta libreta. | Próxima entrega: ${mondayWords} | 1 | parada | 1 | bolsa | 1 | comida`)
    && /^lunes \d+ de \w+$/.test(mondayWords), `${text} — ${mondayWords}`);
await shot(officeSat, 'd04-phone-saturday');

// The office's screen, the same Saturday.
await panelSat.page.goto(`${site.origin}/#/entregas`);
check('on the panel, libreta 1 is as on any day',
  await until(async () => /Libreta 1 \| Sin salir \| 4 paradas · 4 bolsas · 5 personas · 7 comidas/.test(await todayCard(panelSat, 'Libreta 1')), { ms: 12000 }),
  await todayCard(panelSat, 'Libreta 1'));
text = await todayCard(panelSat, 'Libreta 2');
check('and libreta 2 says when it goes out next',
  text.includes(`Sin entregas hoy | Hoy no hay entregas en esta libreta. | Próxima entrega: ${mondayWords} · 1 parada · 1 bolsa · 1 persona · 1 comida`), text);

// An unfinished ride is counted in words that agree with its number.
await card(officeSat, 'Libreta 2').getByRole('button', { name: 'Armar la ruta' }).click();
await until(() => officeSat.says('Paradas de Libreta 2'));
const saveStop = async (key, label) => {
  await officeSat.moveTo(WHERE[key].lat, WHERE[key].lng, 5);
  await officeSat.page.locator('.ent-stop', { hasText: label }).first().click();
  const sheet = officeSat.sheet();
  await until(async () => (await sheet.innerText()).includes('±'));
  await sheet.locator('button.btn--primary').first().click();
  await until(async () => (await officeSat.toasts()).some((line) => line.includes('Guardado')));
  await sleep(550);
};
await saveStop('fC:c1', 'Casa Azul');
await officeSat.page.getByRole('button', { name: 'Volver' }).first().click();
check('one stop saved on a ride that is not finished: "1 parada guardada"',
  await until(() => officeSat.says('Hay un recorrido sin terminar: 1 parada guardada.'), { ms: 8000 }), await cardSays(officeSat, 'Libreta 2'));
await card(officeSat, 'Libreta 2').getByRole('button', { name: 'Seguir el recorrido' }).click();
await until(() => officeSat.says('Paradas de Libreta 2'));
await saveStop('fC:c2', 'Casa Roja');
await officeSat.page.getByRole('button', { name: 'Volver' }).first().click();
check('two: "2 paradas guardadas"',
  await until(() => officeSat.says('Hay un recorrido sin terminar: 2 paradas guardadas.'), { ms: 8000 }), await cardSays(officeSat, 'Libreta 2'));
// …and only today's is offered. The same ride, as if it had been left unfinished the day before: this
// morning's stops are other people's, and «Seguir el recorrido» would go on with yesterday's order.
await officeSat.page.evaluate((yesterday) => {
  const key = 'aguila.entregas.ride.l2';
  const ride = JSON.parse(localStorage.getItem(key));
  localStorage.setItem(key, JSON.stringify({ ...ride, day: yesterday }));
}, dayAt(SATURDAY, -1));
await officeSat.page.reload();
text = await until(async () => {
  const said = await cardSays(officeSat, 'Libreta 2').catch(() => '');
  return said.includes('Próxima entrega') ? said : null;
}, { ms: 20000 }) || await cardSays(officeSat, 'Libreta 2');
check('a ride left unfinished on another day is not offered today: nothing about it, and the button arms a new route',
  !/recorrido sin terminar/.test(text) && /Armar la ruta/.test(text) && !/Seguir el recorrido/.test(text), text);
same('no errors on the panel or on the phone', [panelSat.errors, officeSat.errors], [[], []]);
await panelSat.close();
await officeSat.close();

/* ================================================================================== */
section('Monday morning, before and after the kitchen opens');

// Saturday's computers left the week; nobody has opened one today.
const early = await open(site, { path: '/entregas', gps: { ...WHERE.kitchen, acc: 5 }, clock: MONDAY });
check('the office signs in on the phone, early on Monday', await officeIn(early));
same('there is no count for this Monday yet', await read(`deliveryDays/${MON2}_l1`), null);
check('the phone says the kitchen has not published today\'s count — a forecast is not passed off as the morning\'s count',
  await until(async () => /La cocina todavía no publica lo que lleva hoy cada parada/.test(await cardSays(early, 'Libreta 1')), { ms: 12000 }),
  await cardSays(early, 'Libreta 1'));
check('and does not call a working day a day off', !/no hay entregas|Próxima entrega/.test(await cardSays(early, 'Libreta 1')));

const panelMon = await open(site, { path: '/', viewport: { width: 1366, height: 768 }, gps: null, clock: MONDAY });
check('the kitchen\'s computer is opened', await panelIn(panelMon));
same('and counts the morning', (await published(MON2, 'l1'))?.totals, { stops: 4, people: 5, plates: 7, bags: 4 });
check('the phone shows it at once: what it carries today',
  await until(async () => /4 \| paradas hoy \| 4 \| bolsas \| 7 \| comidas/.test(await cardSays(early, 'Libreta 1')), { ms: 15000 }),
  await cardSays(early, 'Libreta 1'));
const weekMon = await until(async () => { const found = await ahead('l1'); return found?.from === MON2 ? found : null; }, { ms: 20000 });
same('the week ahead moved on with the day: it starts tomorrow, and nothing of last week is left in it',
  Object.keys(weekMon?.days || {}).sort(), [1, 2, 3, 4, 5, 6, 7].map((plus) => dayAt(MONDAY, plus)));
same('no errors', [panelMon.errors, early.errors], [[], []]);
await panelMon.close();
await early.close();

/* ================================================================================== */
section('A computer that starts with no internet writes nothing over the real count');

/*
 * The other way a phone came to say "0 paradas": not a day off, but a count
 * written by a computer that did not know what it was counting. One left on
 * overnight that wakes with no internet remembers yesterday — yesterday's
 * people, and no record at all of today — and used to write its own count of
 * today from that memory, to land on top of the real one when the internet
 * came back. Now it waits for the database's own word.
 */
const TUESDAY = { weekday: 2, hour: 8, minute: 0, weeks: 3 };
const TUE = dayAt(TUESDAY);
const WED = dayAt(TUESDAY, 1);
const dead = [];
const stale = await open(site, { path: '/', viewport: { width: 1366, height: 768 }, gps: null, clock: TUESDAY, offlineHosts: dead });
check('a computer of the kitchen is opened on a Tuesday', await panelIn(stale));
same('and counts that morning', (await published(TUE, 'l1'))?.totals, { stops: 4, people: 5, plates: 7, bags: 4 });

// It loses the internet and is left on. Somebody signs up in the evening, and
// on Wednesday morning another computer counts the day — with that person in it.
await stale.page.evaluate(async () => {
  // The line it already has open is cut too, not only the ones it would open from now on.
  const sdk = await import('https://www.gstatic.com/firebasejs/12.17.1/firebase-firestore.js');
  const { db } = await import('./js/firebase.js');
  await sdk.disableNetwork(db);
});
dead.push(`${FIRESTORE.host}:${FIRESTORE.port}`);
await seed({ 'clients/c8': { ...person('Hugo Lara', 'fA', 'Mucci Farms', 'a2', 'Casa 2'), deliveryDays: [1, 2, 3, 4, 5, 6] } });
const REAL = {
  date: WED, lineId: 'l1', lineName: 'Libreta 1', notes: {}, loadAt: 111, loadBy: 'La otra computadora',
  load: {
    'fB:b1': { people: 1, plates: 2, bags: 1 }, 'fA:a1': { people: 2, plates: 3, bags: 1 },
    'fA:a3': { people: 1, plates: 1, bags: 1 }, 'fA:a2': { people: 2, plates: 2, bags: 1 },
  },
  totals: { stops: 4, people: 6, plates: 8, bags: 4 },
};
await seed({ [`deliveryDays/${WED}_l1`]: REAL });

// Wednesday on that computer: started again with no internet, it has only what it remembers.
await stale.later(86400000);
await stale.page.reload();
check('it opens on Wednesday from what it remembers', await until(() => stale.says('Inicio'), { ms: 30000 }), await stale.text());
// Asked once the store says it has read them. The screen says «Inicio» some fifty milliseconds before
// what the computer remembers has been read off its disk, and a question put in between was answered
// «nobody» — once in many runs.
same('and remembers the people of yesterday: not the one who signed up since',
  await until(() => stale.page.evaluate(async () => {
    const { store } = await import('./js/data/store.js');
    return store.loaded.clients ? [store.day, store.clients.length, store.clients.some((one) => one.name === 'Hugo Lara')] : null;
  }), { ms: 20000 }), [WED, 6, false]);
// Long enough for a count to have been made and left waiting for the internet, were one going to be.
await sleep(9000);

// The internet comes back.
dead.length = 0;
await stale.page.evaluate(async () => {
  const sdk = await import('https://www.gstatic.com/firebasejs/12.17.1/firebase-firestore.js');
  const { db } = await import('./js/firebase.js');
  await sdk.disableNetwork(db);
  await sdk.enableNetwork(db);
});
check('and it hears of the person who signed up',
  await until(() => stale.page.evaluate(async () => {
    const { store } = await import('./js/data/store.js');
    return store.clients.some((one) => one.name === 'Hugo Lara');
  }), { ms: 60000 }));
// Whatever it was going to publish, it has by now.
await sleep(7000);
const kept = await read(`deliveryDays/${WED}_l1`);
same('the count the other computer made is still that computer\'s: nothing was written over it',
  [kept?.loadBy, kept?.loadAt, kept?.totals], ['La otra computadora', 111, REAL.totals]);
// The one thing it has to say on the console is the database's own notice that it could not be reached.
same('no errors on that computer', stale.errors.filter((line) => !/Could not reach Cloud Firestore backend/.test(line)), []);
await stale.close();
await remove('clients/c8');

/* ================================================================================== */
section('In English');

// As the Sunday was left: a day off for libreta 1, known from the week ahead.
await seed({ 'deliveryDays/ahead_l1': { kind: 'ahead', lineId: 'l1', lineName: 'Libreta 1', from: saturdayBefore, at: 1, by: 'x',
  days: { [SUN]: NOTHING, [MON]: { stops: 1, people: 2, plates: 3, bags: 1 }, [dayAt(SUNDAY, 2)]: { stops: 4, people: 5, plates: 7, bags: 4 } } } });
const english = await open(site, { path: '/entregas', gps: { ...WHERE.kitchen, acc: 5 }, clock: SUNDAY, lang: 'en' });
check('the office signs in on the phone, in English',
  await officeIn(english, ['Activate this phone', 'I’m from the office: sign in with my account', 'Sign in']), await english.text());
check('the day off and the next delivery are said in English, each word in its number',
  await until(async () => /No deliveries today for this logbook\. \| Next delivery: tomorrow, Monday \| 1 \| stop \| 1 \| bag \| 3 \| meals/
    .test(await cardSays(english, 'Libreta 1')), { ms: 12000 }), await cardSays(english, 'Libreta 1'));
same('no errors', english.errors, []);
await english.close();

await closeBrowser();
await site.close();
await stopDatabase();
process.exit(tally());
