/**
 * The morning after the update, before anybody has pasted the new rules in
 * Firebase: the database still answers with yesterday's. Nothing may break —
 * the panel and the kitchen work as before — and what the office saves from
 * the delivery app must not be lost: the points go in at once, the route
 * waits on the phone and goes up by itself the moment the rules are published.
 *
 *   tests/e2e/run.sh oldrules.e2e.mjs
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  startDatabase, stopDatabase, seed, read, readAll, account, startSite, open, closeBrowser,
  check, same, section, tally, until, sleep,
} from './harness.mjs';
import { ADMIN, WHERE, baseSeed } from './seeds.mjs';
import { phoneLogin, courierCode } from '../../js/lib/pin.js';

// The rules as they were published the day before Entregas (version 86), kept
// here as they were: what a database answers with until somebody pastes the new ones.
const HERE = path.dirname(fileURLToPath(import.meta.url));
const OLD = path.join(HERE, 'fixtures/rules-before-entregas.rules');
// And as they were published with Entregas itself (version 87): everything of
// Entregas but what came after it — the drivers' notes and the roads the map learns.
const V87 = path.join(HERE, 'fixtures/rules-v87.rules');

await startDatabase({ rulesFile: OLD });
await seed(baseSeed());
await account(ADMIN.email, ADMIN.password);
const CODE = 'K7M2X9QD';
const login = phoneLogin(CODE);
await account(login.email, login.password);
const site = await startSite();

async function panelIn(app) {
  const { page } = app;
  await until(async () => (await app.text()).includes('Panel de la cocina'));
  await page.locator('input[name="email"]').fill(ADMIN.email);
  await page.locator('input[name="password"]').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  return until(async () => (await app.text()).includes('Inicio'), { ms: 12000 });
}

async function officeIn(app) {
  const { page } = app;
  await until(async () => (await app.text()).includes('Activa este teléfono'));
  await page.getByRole('button', { name: 'Soy de la oficina: entrar con mi cuenta' }).click();
  await page.locator('#ent-email').fill(ADMIN.email);
  await page.locator('#ent-pass').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  return until(async () => (await app.text()).includes('Libreta 1'), { ms: 12000 });
}

async function saveStop(app, key, label) {
  await app.moveTo(WHERE[key].lat, WHERE[key].lng, 5);
  await app.page.locator('.ent-stop', { hasText: label }).first().click();
  await until(async () => (await app.sheet().innerText()).includes('±'));
  await app.sheet().getByRole('button', { name: 'Guardar este punto' }).click();
  await until(async () => (await app.toasts()).some((line) => line.includes('Guardado')));
  await sleep(550);
}

/* ================================================================================== */
section('The panel, with yesterday\'s rules');

const panel = await open(site, { path: '/', viewport: { width: 1366, height: 768 }, gps: null });
check('the office signs in and Inicio draws as before', await panelIn(panel));
await panel.page.goto(`${site.origin}/#/entregas`);
check('Entregas says what is missing, and how to do it',
  await until(() => panel.says('Falta un paso: publicar las reglas nuevas en Firebase'), { ms: 12000 }), await panel.text());
check('with the rules one press away', await panel.page.getByRole('button', { name: 'Copiar las reglas' }).count() === 1);
check('and still gives the app\'s address', (await panel.text()).includes(`${site.origin}/entregas`));
await sleep(6000);     // past the load publisher's first try
same('nothing was written where the old rules have nothing', Object.keys(await readAll('deliveryDays')), []);
await panel.page.goto(`${site.origin}/#/empaque`);
check('the rest of the panel is untouched: Empaque opens on its keypad', await until(() => panel.says('¿Quién eres?'), { ms: 10000 }), await panel.text());
same('no errors on the panel', panel.errors, []);

/* ================================================================================== */
section('The office arms a route, with yesterday\'s rules');

const office = await open(site, { path: '/entregas', gps: { ...WHERE.kitchen, acc: 5 } });
check('the office signs in to the delivery app', await officeIn(office));
await office.page.locator('.ent-trip', { hasText: 'Libreta 1' }).getByRole('button', { name: 'Armar la ruta' }).click();
await until(() => office.says('Salida: la cocina'));
await office.page.locator('.ent-start').getByRole('button', { name: 'Guardar aquí' }).click();
await until(async () => (await office.sheet().innerText()).includes('±'));
await office.sheet().getByRole('button', { name: 'Guardar la cocina aquí' }).click();
check('the kitchen shows as saved on the phone', await until(() => office.says('Guardada (±5 m)')));
await sleep(550);
await saveStop(office, 'fA:a1', 'Casa 1');
await saveStop(office, 'fB:b1', 'Campo Sur');
await saveStop(office, 'fA:a3', 'Bloque Norte');

const farmA = await read('farms/fA');
same('each point is in the database at once: the office may already write its farms',
  [farmA.geo?.a1?.lat, farmA.geo?.a3?.lat, (await read('farms/fB')).geo?.b1?.lng], [42.0712, 42.0884, -82.6542]);

await office.page.getByRole('button', { name: /Terminar el recorrido/ }).click();
await office.sheet().getByRole('button', { name: 'Sí: guardarlo como el orden de la ruta' }).click();
check('the route opens in the order it was ridden, though the database has not taken it',
  await until(async () => /1 \| Mucci Farms \| Casa 1.*2 \| Berry Fields \| Campo Sur.*3 \| Mucci Farms \| Bloque Norte/i.test(await office.text()), { ms: 10000 }),
  await office.text());
await sleep(1500);
same('the database, with the old rules, has no route', [await read('routes/l1'), await read('routes/base'), Object.keys(await readAll('routeRuns')).length], [null, null, 0]);

// A better order is still found and chosen.
await office.page.getByRole('button', { name: 'Buscar el mejor orden' }).click();
const offered = await until(async () => (await office.says('Mejor orden encontrado')) || (await office.says('ya es el mejor que encontramos')), { ms: 15000 });
check('a better order can still be asked for', offered);

await office.page.getByRole('button', { name: 'Volver' }).click();
check('home says the work is safe on the phone and what is missing',
  await until(() => office.says('falta publicar las reglas nuevas en Firebase'), { ms: 8000 }), await office.text());
const waiting = await office.page.evaluate(() => JSON.parse(localStorage.getItem('aguila.entregas.waiting') || '[]').map((item) => item.kind).sort());
same('the route, the kitchen and the ride are kept on the phone', waiting, ['kitchen', 'route', 'run']);

// The phone is closed and opened again: nothing is forgotten.
await office.page.reload();
await until(() => office.says('Libreta 1'), { ms: 12000 });
check('after closing and opening the app the work is still there',
  await until(() => office.says('falta publicar las reglas nuevas en Firebase'), { ms: 8000 }));
same('no errors on the phone', office.errors, []);

/* ================================================================================== */
section('A delivery phone, with yesterday\'s rules');

const phone = await open(site, { path: '/entregas#activar=K7M2-X9QD' });
check('a code cannot work yet, and the phone says why',
  await until(() => phone.says('Falta un paso en la oficina'), { ms: 15000 }), await phone.text());

/* ================================================================================== */
section('The rules of Entregas are published (version 87\'s)');

await startDatabase({ rulesFile: V87, keep: true });
await seed({
  [`deliveryAccounts/${login.email}`]: { email: login.email, code: CODE, label: 'Camioneta 1', account: 'ready' },
  [`couriers/${courierCode('4821')}`]: { packerId: 'p1', name: 'Juan Reparte', lineId: 'l1', canRoute: false },
});

await office.page.getByRole('button', { name: 'Intentar ahora' }).click();
const route = await until(async () => { const found = await read('routes/l1'); return found?.order ? found : null; }, { ms: 15000 });
same('what waited on the phone goes up: the route, in the order it was ridden',
  route?.order?.slice(0, 3), ['fA:a1', 'fB:b1', 'fA:a3']);
const base = await until(async () => read('routes/base'), { ms: 10000 });
same('the kitchen', [base?.kitchen?.lat, base?.kitchen?.lng], [WHERE.kitchen.lat, WHERE.kitchen.lng]);
const runs = await until(async () => { const found = Object.values(await readAll('routeRuns')); return found.length ? found : null; }, { ms: 10000 });
check('and the ride itself', runs?.length === 1 && runs[0].points.length === 3 && !!runs[0].finishedAt);
check('and the phone stops saying anything is waiting',
  await until(async () => !(await office.says('falta publicar las reglas'))), await office.text());

await phone.page.getByRole('button', { name: 'Volver a intentar' }).click();
check('the delivery phone\'s code now works', await until(() => phone.says('¿Quién entrega?'), { ms: 15000 }), await phone.text());

await panel.page.goto(`${site.origin}/#/entregas`);
await panel.page.reload();
check('and the panel\'s Entregas opens in full',
  await until(async () => (await panel.says('Repartidores')) && (await panel.says('Camioneta 1')), { ms: 15000 }), await panel.text());
check('with today\'s count published at last',
  !!(await until(async () => { const found = await readAll('deliveryDays'); return Object.values(found).some((one) => one.load) ? found : null; }, { ms: 20000 })));

/* ================================================================================== */
section('…but not yet the ones this version adds: the map works, the notes wait');

check('the panel says there are new rules to publish, and what does not work without them',
  await until(() => panel.says('Hay reglas nuevas que publicar en Firebase'), { ms: 12000 })
  && await panel.says('las notas rápidas'), await panel.text());
check('with the rest of Entregas still on the screen', await panel.says('Repartidores') && await panel.says('Teléfonos'));
check('and the rules one press away', await panel.page.getByRole('button', { name: 'Copiar las reglas' }).count() === 1);

for (const digit of '4821') await phone.page.locator('.ent-key', { hasText: new RegExp(`^${digit}$`) }).click();
await until(() => phone.says('Libreta 1'), { ms: 10000 });
await phone.page.getByRole('button', { name: 'Entregar', exact: true }).click();
check('the map opens and the first stop is there to confirm',
  await until(async () => (await phone.page.locator('.ent-go').count()) === 1 && (await phone.page.locator('.ent-mark--next').count()) === 1, { ms: 12000 }), await phone.text());
await phone.page.locator('.ent-nav__more').getByRole('button', { name: 'Nota rápida' }).click();
check('the quick note says what is missing instead of failing',
  await until(async () => (await phone.sheet().innerText()).includes('falta publicar las reglas nuevas')), await phone.sheet().innerText());
same('with nothing to type into', await phone.sheet().locator('textarea').count(), 0);
await phone.sheet().locator('.sheet__head button').click();
await sleep(500);
await phone.moveTo(WHERE['fA:a1'].lat, WHERE['fA:a1'].lng, 6);
await until(async () => /llegaste/i.test(await phone.page.locator('.ent-nav__panel').innerText()));
await phone.page.locator('.ent-go').click();
check('confirming a stop works as before',
  !!(await until(async () => { const days = Object.values(await readAll('deliveryDays')); return days.find((one) => one.done?.['fA:a1']); }, { ms: 10000 })));
same('nothing was written where these rules have nothing', [Object.keys(await readAll('placeNotes')), Object.keys(await readAll('roadLegs'))], [[], []]);
same('no errors on the phone or the panel', [phone.errors, panel.errors], [[], []]);

/* ================================================================================== */
section('This version\'s rules are published');

await startDatabase({ keep: true });
await phone.page.reload();
await until(() => phone.says('Libreta 1'), { ms: 12000 });
await phone.page.getByRole('button', { name: /Entregar|Seguir entregando/ }).click();
await until(async () => (await phone.page.locator('.ent-go').count()) === 1, { ms: 12000 });
await phone.page.locator('.ent-nav__more').getByRole('button', { name: 'Nota rápida' }).click();
await phone.sheet().locator('#ent-note').fill('Tocar el claxon');
await phone.sheet().getByRole('button', { name: 'Guardar la nota' }).click();
check('now the quick note saves', !!(await until(async () => Object.values(await readAll('placeNotes')).find((one) => one.text === 'Tocar el claxon'), { ms: 10000 })));
await panel.page.reload();
check('and the panel no longer asks for anything',
  await until(async () => (await panel.says('Repartidores')) && !(await panel.says('Hay reglas nuevas que publicar')), { ms: 15000 }), await panel.text());

same('no errors anywhere', [panel.errors, office.errors, phone.errors], [[], [], []]);
same('nothing was asked of any routing server', [panel.asked, office.asked, phone.asked], [[], [], []]);
await panel.close(); await office.close(); await phone.close();

await closeBrowser();
await site.close();
await stopDatabase();
process.exit(tally());
