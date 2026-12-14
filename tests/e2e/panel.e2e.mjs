/**
 * Entregas from the office: the panel's own screen. A phone is activated, a
 * kitchen user is made a courier and a new one is created, a route is put in
 * order from a chair — and the phone that was activated really opens with the
 * code and the PIN the panel gave out.
 *
 *   tests/e2e/run.sh panel.e2e.mjs
 */

import {
  startDatabase, stopDatabase, seed, read, readAll, account, startSite, open, closeBrowser,
  check, same, section, tally, until, sleep, todayKey,
} from './harness.mjs';
import { ADMIN, WHERE, baseSeed } from './seeds.mjs';
import { courierCode, phoneLogin, cleanPhoneCode } from '../../js/lib/pin.js';

const SHOTS = process.env.SHOTS || '';
const shot = async (app, name) => { if (SHOTS) await app.page.screenshot({ path: `${SHOTS}/${name}.png` }); };

const point = (key, by = 'Alan Oficina') => ({ ...WHERE[key], acc: 6, at: Date.now() - 86400000, by });
const DAY = todayKey();

await startDatabase();
const docs = baseSeed();
// A route that was ridden yesterday, in a poor order, with every point saved.
docs['farms/fA'].geo = { a1: point('fA:a1'), a2: point('fA:a2'), a3: point('fA:a3') };
docs['farms/fB'].geo = { b1: point('fB:b1') };
docs['farms/fC'].geo = { c1: point('fC:c1') };
docs['routes/base'] = { kitchen: point('kitchen') };
docs['routes/l1'] = {
  lineId: 'l1', order: ['fA:a1', 'fB:b1', 'fA:a2', 'fA:a3'], roundTrip: true,
  recorded: { at: Date.now() - 86400000, by: 'Alan Oficina', runId: 'r1', order: ['fA:a1', 'fB:b1', 'fA:a2', 'fA:a3'] },
};
await seed(docs);
await account(ADMIN.email, ADMIN.password);
const site = await startSite();

async function panelIn(app, where = 'Inicio') {
  const { page } = app;
  await until(async () => (await app.text()).includes('Panel de la cocina'));
  await page.locator('input[name="email"]').fill(ADMIN.email);
  await page.locator('input[name="password"]').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  return until(async () => (await app.text()).includes(where), { ms: 12000 });
}

/* ================================================================================== */
section('The panel still opens as before');

const panel = await open(site, { path: '/', viewport: { width: 1366, height: 768 }, gps: null });
check('the office signs in', await panelIn(panel));
let text = await panel.text();
check('Inicio draws', /Inicio/.test(text) && !/No encontrado/.test(text));
check('the rail has Entregas, and Cajas after it, last', /Programador \| Entregas \| Cajas \| ES/.test(text), text.slice(0, 220));
await shot(panel, 'p01-inicio-1366');
same('the rail\'s places, the language and the version do not overlap at 1366×768',
  await panel.page.evaluate(() => {
    const tabs = [...document.querySelectorAll('.tabbar .tab')];
    const last = tabs[tabs.length - 1].getBoundingClientRect();
    const lang = document.querySelector('.tabbar__lang').getBoundingClientRect();
    return last.bottom <= lang.top;
  }), true);

/* ================================================================================== */
section('Entregas: the screen');

await panel.page.goto(`${site.origin}/#/entregas`);
check('the screen opens with its sections',
  await until(async () => ['La app', 'Hoy', 'Rutas', 'Repartidores', 'Teléfonos'].every((word) => panel.says(word)), { ms: 12000 })
  && await until(() => panel.says('Todavía no hay teléfonos activados')), await panel.text());
text = await panel.text();
check('it gives the app\'s own address', text.includes(`${site.origin}/entregas`), text.slice(0, 500));
check('the kitchen\'s point is reported', await panel.says('Punto guardado (±6 m)'));
check('libreta 1 shows its route complete, libreta 2 with a point missing',
  /Libreta 1 \| Completa \| 4 de 4 paradas/i.test(text) && /Libreta 2 \| Falta 1 punto \| 1 de 2 paradas/i.test(text), text);
check('nobody delivers yet', await panel.says('Nadie entrega todavía'));
await shot(panel, 'p02-entregas-1366');

/* ================================================================================== */
section('Entregas: a phone is activated');

await panel.page.getByRole('button', { name: 'Activar un teléfono' }).first().click();
await panel.sheet().locator('input').fill('Camioneta 1');
await panel.sheet().getByRole('button', { name: 'Crear el código' }).click();
const shown = await until(async () => {
  const words = await panel.sheet().innerText();
  const found = /([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(words);
  return found && /Código creado/.test(words) ? found[1] : '';
}, { ms: 15000 });
check('the panel shows a new code', !!shown, await panel.sheet().innerText());
const CODE = cleanPhoneCode(shown);
const login = phoneLogin(CODE);
const listed = await until(async () => { const found = await read(`deliveryAccounts/${login.email}`); return found?.account === 'ready' ? found : null; }, { ms: 10000 });
same('the phone is on the delivery list, under its code, with its account made',
  [listed?.code, listed?.label, listed?.account, listed?.addedByName], [CODE, 'Camioneta 1', 'ready', ADMIN.name]);
check('the sheet shows the link and a QR for it', await panel.sheet().locator('svg.dv-qr').count() === 1
  && (await panel.sheet().innerText()).includes('Copiar el enlace de activación'));
check('and no warning about an account to create by hand', !(await panel.sheet().innerText()).includes('Falta crear la cuenta'));
await shot(panel, 'p03-phone-code');
await panel.sheet().locator('.sheet__head button').click();
await sleep(500);
check('the phone is in the list', await until(() => panel.says('Camioneta 1')) && await panel.says(`Código ${shown}`));
same('the office is still signed in as itself after making the phone\'s account',
  await panel.page.evaluate(async () => (await import('/js/firebase.js')).auth.currentUser?.email), ADMIN.email);

/* ================================================================================== */
section('Entregas: who delivers');

// A kitchen user becomes a courier.
await panel.page.locator('details.dv-more summary').click();
await panel.page.locator('.item', { hasText: 'Juan Reparte' }).click();
check('their sheet shows the PIN they already have', await until(async () => /PIN\s*4821/.test(await panel.sheet().innerText())));
await panel.sheet().locator('.switch', { hasText: 'Entrega comida' }).click();
await until(async () => (await panel.sheet().innerText()).includes('Libreta que entrega'));
await panel.sheet().locator('select').selectOption('l1');
await panel.sheet().getByRole('button', { name: 'Guardar', exact: true }).click();
const juan = await until(async () => read(`couriers/${courierCode('4821')}`), { ms: 10000 });
same('they are published for the phones under a scramble of their PIN, with their libreta',
  [juan?.name, juan?.lineId, juan?.canRoute, juan?.packerId], ['Juan Reparte', 'l1', false, 'p1']);
check('the published entry does not carry the PIN', !JSON.stringify(juan).includes('4821'));
const p1 = await read('packers/p1');
same('and the kitchen user keeps everything it had', [p1.pin, p1.lineId, p1.can.pack, p1.delivery.enabled, p1.delivery.lineId],
  ['4821', 'l1', true, true, 'l1']);
await sleep(600);
check('the list says who delivers what', await until(async () => /Juan Reparte \| Entrega Libreta 1/.test(await panel.text())), await panel.text());

// Somebody who only delivers.
await panel.page.getByRole('button', { name: 'Nuevo repartidor' }).first().click();
await panel.sheet().locator('input').nth(0).fill('Pedro Ruta');
await panel.sheet().locator('input').nth(1).fill('5566');
await panel.sheet().locator('select').selectOption('l2');
await panel.sheet().locator('.switch', { hasText: 'Puede armar y cambiar la ruta' }).click();
await shot(panel, 'p04-new-courier');
await panel.sheet().getByRole('button', { name: 'Crear repartidor' }).click();
const pedro = await until(async () => read(`couriers/${courierCode('5566')}`), { ms: 10000 });
same('a new person is created and published, with the route theirs to change',
  [pedro?.name, pedro?.lineId, pedro?.canRoute], ['Pedro Ruta', 'l2', true]);
const pedroUser = Object.values(await readAll('packers')).find((one) => one.name === 'Pedro Ruta');
check('as a kitchen user with no kitchen permissions', pedroUser && pedroUser.pin === '5566'
  && Object.values(pedroUser.can).every((value) => value === false) && pedroUser.active === true, JSON.stringify(pedroUser));
await sleep(600);

// A PIN somebody already has is refused.
await panel.page.getByRole('button', { name: 'Nuevo repartidor' }).first().click();
await panel.sheet().locator('input').nth(0).fill('Otro');
await panel.sheet().locator('input').nth(1).fill('4821');
await panel.sheet().getByRole('button', { name: 'Crear repartidor' }).click();
check('a PIN already in use is refused', await until(async () => (await panel.toasts()).some((line) => line.includes('Ese PIN ya lo usa Juan Reparte'))));
await panel.sheet().locator('.sheet__head button').click();
await sleep(500);

/* ================================================================================== */
section('The phone the panel activated');

const phone = await open(site, { path: `/entregas#activar=${shown}`, gps: { ...WHERE['fC:c2'], acc: 5 } });
check('the code from the panel activates a phone', await until(() => phone.says('¿Quién entrega?'), { ms: 15000 }), await phone.text());
const key = (digit) => phone.page.locator('.ent-key', { hasText: new RegExp(`^${digit}$`) }).click();
for (const digit of '5566') await key(digit);
check('the PIN from the panel opens it for that person, on their libreta',
  await until(async () => { const words = await phone.text(); return words.includes('Pedro') && words.includes('Libreta 2') && !words.includes('Libreta 1'); }, { ms: 10000 }),
  await phone.text());
check('with the route theirs to arm, as the office said',
  await phone.page.getByRole('button', { name: 'Armar la ruta' }).count() === 1);

// The office changes that person's PIN from Empaque: the old number must stop opening the app.
await panel.page.evaluate(async (id) => {
  const packing = await import('/js/data/packing.js');
  await packing.savePacker({ id, name: 'Pedro Ruta', pin: '7788', active: true, can: {}, lineId: '' }, { name: 'Alan Oficina' }, []);
}, Object.entries(await readAll('packers')).find(([, one]) => one.name === 'Pedro Ruta')[0]);
const moved = await until(async () => {
  const [old, now] = [await read(`couriers/${courierCode('5566')}`), await read(`couriers/${courierCode('7788')}`)];
  return !old && now ? now : null;
}, { ms: 10000 });
same('a PIN changed in Empaque moves the courier to the new number, and the old one opens nothing',
  [moved?.name, moved?.lineId, moved?.canRoute], ['Pedro Ruta', 'l2', true]);

// And when the office says they no longer deliver, they are gone from the phones.
await panel.page.locator('.item', { hasText: 'Pedro Ruta' }).click();
await panel.sheet().locator('.switch', { hasText: 'Entrega comida' }).click();
await panel.sheet().getByRole('button', { name: 'Guardar', exact: true }).click();
check('somebody who stops delivering is withdrawn from the phones',
  await until(async () => !(await read(`couriers/${courierCode('7788')}`)), { ms: 10000 }));
await sleep(600);
same('no errors on the phone', phone.errors, []);
await phone.close();

/* ================================================================================== */
section('Entregas: a route, from the office');

await panel.page.locator('.card', { hasText: 'Libreta 1' }).getByRole('button', { name: 'Ver y ordenar la ruta' }).click();
check('the route opens in the order it was ridden',
  await until(async () => /Orden de la ruta.*1 \| Mucci Farms \| Casa 1.*2 \| Berry Fields \| Campo Sur.*3 \| Mucci Farms \| Casa 2.*4 \| Mucci Farms \| Bloque Norte/i.test(await panel.text()), { ms: 10000 }),
  await panel.text());
check('it says when it was ridden', await panel.says('Recorrida el'));
await shot(panel, 'p05-route-1366');
await panel.page.getByRole('button', { name: 'Buscar el mejor orden' }).click();
check('a better order is found from the office too', await until(() => panel.says('Mejor orden encontrado'), { ms: 15000 }));
await shot(panel, 'p06-route-suggestion');
await panel.page.getByRole('button', { name: 'Usar este orden' }).click();
let route = await until(async () => { const found = await read('routes/l1'); return found?.optimized?.m ? found : null; }, { ms: 10000 });
check('taking it saves the order, signed by the office',
  route && route.updatedByName === ADMIN.name && route.order.join() !== 'fA:a1,fB:b1,fA:a2,fA:a3' && new Set(route.order).size === 4,
  JSON.stringify(route));
same('the ride stays on record', route?.recorded?.order, ['fA:a1', 'fB:b1', 'fA:a2', 'fA:a3']);

// The office writes a note for the drivers about a door: the same note the phones show.
await sleep(700);
await panel.page.locator('.rp__row', { hasText: 'Casa 1' }).locator('.rp__more').click();
await panel.sheet().getByRole('button', { name: 'Escribir una nota para los repartidores' }).click();
await panel.page.locator('.scrim:not(.scrim--closing) .sheet').last().locator('textarea').fill('Portón azul: tocar el claxon');
await panel.page.locator('.scrim:not(.scrim--closing) .sheet').last().getByRole('button', { name: 'Guardar la nota' }).click();
const officeNote = await until(async () => read('placeNotes/fA:a1'), { ms: 10000 });
same('a note the office writes about a stop is kept where the phones read it, signed',
  [officeNote?.key, officeNote?.text, officeNote?.by], ['fA:a1', 'Portón azul: tocar el claxon', ADMIN.name]);
check('the route marks the stops that have a note', await until(async () => /Casa 1[^|]*\|[^|]*\|[^|]*\| Con nota/.test(await panel.text())), await panel.text());
await sleep(600);
await panel.page.locator('.rp__row', { hasText: 'Casa 1' }).locator('.rp__more').click();
check('and the stop\'s sheet shows it, with who wrote it',
  await until(async () => /Nota rápida de los repartidores\s*Portón azul: tocar el claxon\s*Alan Oficina/i.test(await panel.sheet().innerText())), await panel.sheet().innerText());
await panel.sheet().locator('.sheet__head button').click();

// A point taken in the wrong place is deleted from here.
await sleep(700);
await panel.page.locator('.rp__row', { hasText: 'Bloque Norte' }).locator('.rp__more').click();
check('a stop\'s sheet says who saved its point', await until(async () => /Guardado por\s*Alan Oficina/.test(await panel.sheet().innerText())));
await panel.sheet().getByRole('button', { name: 'Borrar este punto' }).click();
await panel.page.locator('.scrim:not(.scrim--closing) .sheet').last().getByRole('button', { name: 'Borrar', exact: true }).click();
const cleared = await until(async () => { const found = await read('farms/fA'); return found && !found.geo?.a3 ? found : null; }, { ms: 10000 });
check('the point is gone, and only that point', cleared && !!cleared.geo.a1 && !!cleared.geo.a2 && cleared.locations.length === 3);
check('the route says a stop is missing its point', await until(() => panel.says('1 parada sin ubicación guardada')));
await sleep(600);

/* ================================================================================== */
section('Entregas: today');

await panel.page.goto(`${site.origin}/#/entregas`);
await until(() => panel.says('Repartidores'));
const day1 = await until(async () => { const found = await read(`deliveryDays/${DAY}_l1`); return found?.load ? found : null; }, { ms: 20000 });
check('the panel has published today\'s count', !!day1);
check('before anybody leaves, the libreta is "Sin salir" with what it carries',
  await until(async () => /Libreta 1 \| Sin salir \| 4 paradas · 4 bolsas · 5 personas · 7 comidas/i.test(await panel.text())), await panel.text());
// The driver leaves and hands over two stops (written as the phone writes them).
await seed({
  [`deliveryDays/${DAY}_l1`]: {
    ...day1, courier: { name: 'Juan Reparte', packerId: 'p1' }, startedAt: Date.now() - 3600000, updatedAt: Date.now(),
    done: {
      'fA:a1': { at: Date.now() - 1800000, by: 'Juan Reparte', lat: 42.0713, lng: -82.6204, acc: 8 },
      'fA:a2': { at: Date.now() - 1200000, by: 'Juan Reparte' },
    },
  },
});
check('the card follows the van: on its way, two of four',
  // «a las 9:40», and «a la 1:08»: the hour the script is run at must not matter.
  await until(async () => /Libreta 1 \| En camino \|.*2 de 4 entregadas · Juan Reparte · Salió a las? \d/i.test(await panel.text())), await panel.text());
await shot(panel, 'p07-today-1366');
await panel.page.locator('.card', { hasText: 'En camino' }).getByRole('button', { name: 'Ver las paradas de hoy' }).click();
const sheetText = await until(async () => { const words = (await panel.sheet().innerText()).replace(/\s*\n\s*/g, ' | '); return words.includes('Pendiente') ? words : ''; });
check('the day\'s sheet lists each stop: delivered with its time and who, or pending',
  /Casa 1 \|[^|]*\| Se marcó a \d+ m del punto \| [\d:]+ [ap]\.m\. \| Juan Reparte/.test(sheetText) && /Campo Sur \|[^|]*\| Pendiente/.test(sheetText), sheetText);
await shot(panel, 'p08-today-sheet');
await panel.sheet().locator('.sheet__head button').click();
await sleep(500);

/* ================================================================================== */
section('Entregas: a phone is cut off');

await panel.page.locator('.item', { hasText: 'Camioneta 1' }).click();
await panel.sheet().getByRole('button', { name: 'Quitar este teléfono' }).click();
await panel.page.locator('.scrim:not(.scrim--closing) .sheet').last().getByRole('button', { name: 'Quitar', exact: true }).click();
check('removing a phone takes it off the delivery list',
  await until(async () => !(await read(`deliveryAccounts/${login.email}`)), { ms: 10000 }));
check('and the list is empty again', await until(() => panel.says('Todavía no hay teléfonos activados')));

const moves = Object.values(await readAll('movements')).filter((one) => one.kind === 'entrega').map((one) => one.text);
check('Movimientos has the point that was deleted', moves.includes('Entregas: ubicación borrada — Mucci Farms · Bloque Norte'), JSON.stringify(moves));
same('no errors on the panel', panel.errors, []);
same('nothing was asked of any routing server', panel.asked, []);

/* ================================================================================== */
section('Sizes');

for (const [name, viewport] of [['1024', { width: 1024, height: 768 }], ['1366-short', { width: 1366, height: 640 }], ['1024-short', { width: 1024, height: 640 }], ['phone', { width: 390, height: 844 }]]) {
  await panel.page.setViewportSize(viewport);
  await sleep(300);
  const fits = await panel.page.evaluate(() => {
    const wide = document.documentElement.scrollWidth <= window.innerWidth + 1;
    const tabs = [...document.querySelectorAll('.tabbar .tab')];
    const lang = document.querySelector('.tabbar__lang');
    const rail = lang && getComputedStyle(lang).display !== 'none';
    const clear = !rail || tabs[tabs.length - 1].getBoundingClientRect().bottom <= lang.getBoundingClientRect().top;
    const inside = tabs.every((tab) => { const box = tab.getBoundingClientRect(); return box.width > 20 && box.right <= window.innerWidth + 1 && box.bottom <= window.innerHeight + 1; });
    return { wide, clear, inside };
  });
  same(`at ${name} nothing spills sideways, and all nine places are reachable`, fits, { wide: true, clear: true, inside: true });
  await shot(panel, `p09-entregas-${name}`);
}

/* ================================================================================== */
section('A second window');

// Who is signed in is not moved about when a page opens. It used to be — copied to another place of the
// browser, erased, copied back — and a window that was already open took the moment it was erased for
// somebody signing out: it went back to its first screen (a caja to its door, with a payment half taken)
// and came in again a second later.
await panel.page.evaluate(async () => {
  const { auth, onAuthStateChanged } = await import('./js/firebase.js');
  window.seenSignIns = [];
  onAuthStateChanged(auth, (user) => window.seenSignIns.push(user ? 'in' : 'out'));
});
const second = await panel.context.newPage();
await second.goto(`${site.origin}/`);
check('the panel opens in a second window, already signed in',
  await until(async () => (await second.locator('#app').innerText().catch(() => '')).includes('Inicio'), { ms: 15000 }));
await sleep(2000);
same('and the first window never saw anybody sign out', await panel.page.evaluate(() => window.seenSignIns), ['in']);
same('it is where it was', await panel.page.evaluate(() => location.hash), '#/entregas');
await second.close();
await panel.close();

/* ================================================================================== */
section('The kitchen\'s page');

const kitchen = await open(site, { path: '/empaque', viewport: { width: 1366, height: 768 }, gps: null });
check('the kitchen signs in and gets its keypad, as before', await panelIn(kitchen, 'Empaque'), await kitchen.text());
text = await kitchen.text();
check('with no way to Entregas or the panel on it', !/Entregas|Clientes|Reportes/.test(text), text.slice(0, 300));
same('no errors in the kitchen', kitchen.errors, []);
await kitchen.close();

await closeBrowser();
await site.close();
await stopDatabase();
process.exit(tally());
