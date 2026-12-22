/**
 * A caja's five menus: Inicio, Libreta, Ranchos, Clientes and Programador.
 *
 * A caja is its counter («Acción rápida») and five places besides it — the
 * office's own screens, with what is the office's left out. This script is
 * one caja's day through all of them: it lands on the shift's own Inicio,
 * looks people up in the libreta, the ranchos and the roster, charges from a
 * client's file, registers somebody, programs a change, locks for a break and
 * closes the shift — and at every step it is checked that nothing of the
 * office is on the screen or within reach, that what the manager switched off
 * for the caja is off everywhere, and that the office's own panel, looking at
 * the same data, is exactly what it was.
 *
 *   tests/e2e/run.sh menus.e2e.mjs
 */

import {
  startDatabase, stopDatabase, seed, read, readAll, account, startSite, open, closeBrowser,
  check, same, section, tally, until, sleep, todayKey,
} from './harness.mjs';
import { ADMIN, baseSeed, person } from './seeds.mjs';
import { cajaCheck, cajaAbilities } from '../../js/lib/caja.js';
import { addDays } from '../../js/lib/dates.js';

const SHOTS = process.env.SHOTS || '';
const shot = async (app, name) => { if (SHOTS) await app.page.screenshot({ path: `${SHOTS}/${name}.png` }); };
const DAY = todayKey();
const DESK = { width: 1366, height: 768 };
const SMALL = { width: 1024, height: 768 };

/** The printer, pretended: what was sent to it is kept for the script to read. */
const fakePrinter = () => {
  window.__prints = [];
  window.print = () => {
    const root = document.getElementById('print-root');
    let text = '';
    if (root) {
      const was = root.getAttribute('style') || '';
      root.setAttribute('style', `${was};visibility:visible!important;display:block!important`);
      text = root.innerText;
      root.setAttribute('style', was);
    }
    window.__prints.push(text);
    setTimeout(() => window.dispatchEvent(new Event('afterprint')), 20);
  };
};

const words = async (app) => (await app.page.locator('body').innerText()).replace(/\s*\n\s*/g, ' | ');
const says = async (app, phrase) => (await words(app)).toLowerCase().includes(String(phrase).toLowerCase());
/** The page under the top bar: what a screen itself says, without the rail. */
const pageText = async (app) => (await app.page.locator('#page').innerText()).replace(/\s*\n\s*/g, ' | ');
const pageSays = async (app, phrase) => (await pageText(app)).toLowerCase().includes(String(phrase).toLowerCase());
/** The address after the page's own: '#/' for the root, whether or not the browser wrote it. */
const hashOf = (app) => app.page.evaluate(() => location.hash.replace(/^#?\/?$/, '#/'));
const goTo = async (app, hash) => { await app.page.evaluate((to) => { location.hash = to; }, hash); await sleep(250); };
const prints = (app) => app.page.evaluate(() => window.__prints || []);
const title = (app) => app.page.locator('.topbar__title span').first().innerText();

/** What the database answers this page for one question: 'allowed', or the refusal's code. */
const asks = (app, how) => app.page.evaluate(async (what) => {
  const fb = await import('/js/firebase.js');
  try {
    if (what.list) await fb.getDocs(fb.collection(fb.db, what.list));
    if (what.get) await fb.getDoc(fb.doc(fb.db, what.get));
    if (what.set) await fb.setDoc(fb.doc(fb.db, what.set), what.data || { x: 1 }, { merge: true });
    if (what.del) await fb.deleteDoc(fb.doc(fb.db, what.del));
    return 'allowed';
  } catch (error) { return error.code || String(error); }
}, how);

async function panelIn(app, where = 'Inicio') {
  const { page } = app;
  await until(async () => (await app.text()).includes('Panel de la cocina'));
  await page.locator('input[name="email"]').fill(ADMIN.email);
  await page.locator('input[name="password"]').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  return until(async () => (await app.text()).includes(where), { ms: 12000 });
}

/** At a caja's door: the office's address and password, and which caja this computer is. */
async function becomeCaja(app, name) {
  await until(() => says(app, 'Activa esta caja'), { ms: 15000 });
  await app.page.locator('#caja-email').fill(ADMIN.email);
  await app.page.locator('#caja-pass').fill(ADMIN.password);
  await app.page.locator('.caja--door button[type="submit"]').click();
  await until(async () => (await app.page.locator('.caja--setup .postile--pick').count()) > 0, { ms: 15000 });
  await app.page.locator('.caja--setup .postile--pick', { hasText: name }).click();
  await app.page.getByRole('button', { name: new RegExp(`Sí, es ${name}`) }).click();
  return until(async () => (await says(app, 'Escribe el PIN para empezar el turno'))
    && (await app.page.locator('.cajapin__name').innerText()) === name, { ms: 20000 });
}

/** The keypad's own keys, pressed with the mouse. */
async function typePin(app, digits) {
  for (const digit of String(digits)) {
    await app.page.locator('.cajapin__keys .poskey', { hasText: new RegExp(`^${digit}$`) }).click();
  }
}

/** The caja's Inicio is on the screen, with nothing over it. */
const onHome = (app) => until(async () => (await app.page.locator('#caja-quick').count()) > 0
  && !(await app.page.locator('.pos.caja').count()) && (await hashOf(app)) === '#/', { ms: 20000 });
/** The keypad is over everything. */
const onKeypad = (app) => until(async () => (await app.page.locator('.pos.caja .cajapin__keys').count()) > 0, { ms: 10000 });

/* --- The counter's own actions, one slide at a time ------------------------------------ */

const flowOf = (app) => app.page.locator('.pos--flow').last();
async function next(app) {
  const button = flowOf(app).locator('.pos__next .posbtn');
  await until(async () => await button.isEnabled(), { ms: 8000 });
  await sleep(420);
  await button.click();
  await sleep(120);
}
async function pickPerson(app, name) {
  const flow = flowOf(app);
  await flow.locator('input.posfield').first().fill(name.split(' ')[0]);
  await sleep(420);
  await flow.locator('.posperson', { hasText: name }).first().click();
}
async function typeMoney(app, amount) {
  const flow = flowOf(app);
  for (const key of String(amount)) {
    await flow.locator('.poskeys .poskey', { hasText: key === '.' ? /^\.$/ : new RegExp(`^${key}$`) }).click();
  }
}
const tile = (app, name) => app.page.locator('.pos--home .postile', { hasText: name }).first();
const onTiles = (app) => until(async () => (await app.page.locator('.pos--flow').count()) === 0
  && (await app.page.locator('.pos--home .postile').count()) > 0 && !(await app.page.locator('.pos.caja').count()), { ms: 10000 });

/** Cobrar at the counter. Returns the done screen's words. */
async function chargeAtCounter(app, name, { amount = null, method = 'Efectivo' } = {}) {
  await tile(app, 'Cobrar').click();
  await pickPerson(app, name);
  await next(app);
  await until(async () => (await flowOf(app).locator('.posmoney').count()) > 0, { ms: 10000 });
  if (amount !== null) await typeMoney(app, amount);
  await next(app);
  await sleep(420);
  await flowOf(app).locator('.postile--pick', { hasText: method }).click();
  await until(async () => /Revisa antes de cobrar/.test(await flowOf(app).innerText()), { ms: 6000 });
  await next(app);
  await until(async () => (await flowOf(app).locator('.posdone').count()) > 0, { ms: 15000 });
  const said = (await flowOf(app).locator('.posdone').innerText()).replace(/\s*\n\s*/g, ' | ');
  await sleep(420);
  await flowOf(app).locator('.pos__next .posbtn').click();
  await onTiles(app);
  return said;
}

/** The rail, as a list of what its tabs say — the ones that are there. */
const railTabs = (app) => app.page.evaluate(() => [...document.querySelectorAll('.tabbar .tab')]
  .filter((tab) => !tab.hidden).map((tab) => tab.querySelector('span').textContent.trim()));
const tab = (app, name) => app.page.locator('.tabbar .tab', { hasText: name }).first();

/**
 * The words nothing on a caja may say: the business, as the office's Inicio
 * and Clientes tell it — whatever the stylesheet did to their capitals — and
 * the office's other places, by the names its rail gives them.
 */
const OFFICE_FIGURES = [
  'Por cobrar', 'De eso, vencido', 'Todavía en plazo', 'Hoy y el negocio', 'Cobrado hoy',
  'Cobrado por día', 'Cómo va la cartera', 'Quién debe', 'facturas por emitir', 'factura por emitir',
  'con pago vencido', 'Recordar a todos',
];
const OFFICE_PLACES = ['Cobranza', 'Reportes', 'Mensajes', 'Empaque', 'Entregas', 'Ajustes', 'Cajas'];
const officeWordsOn = async (app) => {
  const text = await words(app);
  const low = text.toLowerCase();
  return [
    ...OFFICE_FIGURES.filter((phrase) => low.includes(phrase.toLowerCase())),
    ...OFFICE_PLACES.filter((name) => new RegExp(`(^|[^\\p{L}])${name}([^\\p{L}]|$)`, 'u').test(text)),
  ];
};

/* ================================================================================== */

await startDatabase();
const docs = baseSeed();
docs['config/business'] = { name: 'EL AGUILA COCINA', address: '12 Erie St', city: 'Leamington ON', phone: '519 555 0100', footer: 'GRACIAS' };

// One caja, as the office registers it: every switch on.
const K1 = 'cajaUno';
const PIN = '2468';
const keyOf = (can = {}, more = {}) => ({
  name: 'Caja 1', active: true, autoLock: 0, askFloat: false, askCount: false, can: cajaAbilities(can),
  check: cajaCheck(K1, PIN), len: PIN.length, hold: false, people: [], ...more,
});
docs[`cajas/${K1}`] = {
  name: 'Caja 1', active: true, autoLock: 0, askFloat: false, askCount: false, can: cajaAbilities({}),
  pin: PIN, device: null, updatedByName: ADMIN.name,
};
docs[`cajaKeys/${K1}`] = keyOf();

// A business with something in it for the office to say — and for a caja not to:
// somebody behind on a bill, somebody in pause, somebody with a restriction, an
// address that opens somebody's app, and a reminder that came up today.
const LATE_FROM = addDays(DAY, -40);
docs['invoices/c2_late'] = {
  clientId: 'c2', clientName: 'Beto Ruiz', farmId: 'fA', farmName: 'Mucci Farms', locationName: 'Casa 1',
  periodStart: LATE_FROM, periodEnd: addDays(LATE_FROM, 13), payEvery: 14, dueDate: addDays(LATE_FROM, 16),
  mealsPerDay: 1, meals: 12, amount: 75, planPrice: 75, adjustment: 0, plannedMeals: 12, plannedDays: 12,
  extraMeals: 0, extras: [], mealPrice: 6.25, deliveryDays: [0, 1, 2, 3, 4, 5, 6],
  paid: 0, payments: [], status: 'due', settled: false,
};
docs['clients/c3'] = { ...docs['clients/c3'], tags: ['sin pollo'], notes: 'Deja en la puerta de atrás' };
docs['clients/c4'] = { ...docs['clients/c4'], status: 'paused' };
docs['clients/c5'] = { ...docs['clients/c5'], email: 'eva@correo.com' };
docs['clientEmails/eva@correo.com'] = { clientId: 'c5', clientName: 'Eva Mora' };
docs['clients/c7'] = person('Gil Vega', 'fC', 'Del Lago', 'c2', 'Casa Roja');
docs['scheduled/s1'] = {
  kind: 'reminder', on: DAY, until: '', clientId: 'c3', clientName: 'Carla Díaz', farmId: 'fA', farmName: 'Mucci Farms',
  value: { note: 'Preguntarle por su hermano' }, state: 'remind', createdAt: new Date(), createdByName: ADMIN.name,
};
await seed(docs);
await account(ADMIN.email, ADMIN.password);
const site = await startSite();

/* ================================================================================== */
section('A computer becomes Caja 1, and the PIN lands on Inicio');

const caja = await open(site, { path: '/caja', viewport: DESK, gps: null, init: [fakePrinter] });
check('the computer becomes Caja 1 and asks for its PIN', await becomeCaja(caja, 'Caja 1'), await words(caja));
same('nothing of the caja was read before the PIN', await caja.page.evaluate(async () => (await import('/js/data/store.js')).store.clients.length), 0);

await typePin(caja, PIN);
check('the PIN lands on Inicio — the caja\'s own', await onHome(caja), `${await hashOf(caja)} · ${await words(caja)}`);
same('its address is the root, and its title says so', [await hashOf(caja), await title(caja)], ['#/', 'Inicio']);
await until(async () => (await railTabs(caja)).length === 5, { ms: 8000 });
same('the rail has five places and no more, in the office\'s order', await railTabs(caja),
  ['Inicio', 'Libreta', 'Ranchos', 'Clientes', 'Programador']);
same('Inicio is the one lit', await caja.page.locator('.tabbar .tab.is-active').innerText(), 'Inicio');
let text = await words(caja);
check('the rail\'s foot says whose counter it is, with its two buttons',
  /Caja 1 \| En el mostrador \| Bloquear \| Cerrar turno/.test(text), text.slice(0, 300));
await shot(caja, 'm01-home-empty');

const S1 = await until(async () => Object.keys(await readAll('cajaShifts'))[0], { ms: 10000 });
const opened = await read(`cajaShifts/${S1}`);
same('a shift was opened for Caja 1', [Object.keys(await readAll('cajaShifts')).length, opened.cajaId, opened.status, opened.day], [1, K1, 'open', DAY]);

/* ================================================================================== */
section('Inicio: the shift, and nothing of the business');

text = await pageText(caja);
check('the shift is said to be open, on this caja', /TURNO ABIERTO · CAJA 1/i.test(text), text.slice(0, 200));
check('what it has taken, in cash and otherwise, and since when',
  // «desde las 11:40», and «desde la 1:05»: one o'clock is "la una" (js/lib/i18n.js).
  /\$0\.00 \| Cobrado en este turno \| \$0\.00 \| En efectivo \| \$0\.00 \| Otras formas de pago \| \d+ min \| Abierto desde las? \d/i.test(text), text.slice(0, 300));
check('its four figures: payments, people, the drawer, everything else',
  /PAGOS \| 0 \| Sin pagos todavía \| CLIENTES QUE PAGARON \| 0 \| Personas, no pagos \| EFECTIVO QUE DEBE HABER \| \$0\.00 \| El efectivo cobrado en este turno \| OTROS MOVIMIENTOS \| 0/i.test(text), text);
check('the reminder the Programador has for today', /Recordatorio: Carla Díaz \| Preguntarle por su hermano \| Ver/.test(text), text);
check('«Acción rápida», and the simple menu under it',
  /ACCIONES \| Acción rápida \| La pantalla del mostrador: cobrar, comidas, días… \| Abrir la libreta \| Ver los ranchos \| Buscar un cliente \| Registrar un cliente \| Programar un cambio/i.test(text), text);
check('the two ends of a shift, at the foot of the page', /Bloquear la caja \| Cerrar turno/.test(text), text.slice(-260));
same('none of the office\'s figures, lists or places — on the page or on the rail', await officeWordsOn(caja), []);
check('no chart is drawn', (await caja.page.locator('#page svg.chart, #page .chart, #page .colchart, #page .sharebar').count()) === 0);
same('everything a cashier reaches for fits a 768px screen without scrolling: the way to the counter and the menu',
  await caja.page.evaluate(() => {
    const page = document.getElementById('page').getBoundingClientRect();
    const quick = document.getElementById('caja-quick').getBoundingClientRect();
    const menu = document.querySelector('.shortcuts--caja').getBoundingClientRect();
    return [quick.bottom <= page.bottom, menu.bottom <= page.bottom];
  }), [true, true]);
same('the rail\'s places, its foot, the language and the version do not overlap',
  await caja.page.evaluate(() => {
    const tabs = [...document.querySelectorAll('.tabbar .tab')].filter((one) => !one.hidden);
    const last = tabs[tabs.length - 1].getBoundingClientRect();
    const foot = document.querySelector('.tabbar__foot').getBoundingClientRect();
    const lang = document.querySelector('.tabbar__lang').getBoundingClientRect();
    return [last.bottom <= foot.top, foot.bottom <= lang.top, foot.height > 60];
  }), [true, true, true]);

/* ================================================================================== */
section('Acción rápida: from Inicio to the counter and back');

await caja.page.locator('#caja-quick').click();
check('the button on Inicio opens the counter', await until(() => says(caja, '¿Qué vas a hacer?'), { ms: 12000 }) && await onTiles(caja)
  && (await hashOf(caja)) === '#/rapido', await words(caja));
text = await words(caja);
check('with «Inicio» before the caja\'s own button, where the office has «Salir»',
  /\| Inicio \| Caja 1 \| BLOQUEAR \| Caja \|/i.test(text) && !/Salir/.test(text), text.slice(0, 160));
same('thirteen tiles, as ever', await caja.page.locator('.pos--home .postile').count(), 13);
await shot(caja, 'm02-counter');

let done = await chargeAtCounter(caja, 'Ana López', { amount: '140' });
check('a payment taken at the counter goes in', /Cobrado \$140\.00/.test(done), done);
await caja.page.locator('#quick-home').click();
check('«Inicio» goes back to the caja\'s Inicio', await onHome(caja) && (await caja.page.locator('.pos--home').count()) === 0, await words(caja));
check('which has counted it: the total, in cash, one payment, one person',
  await until(async () => /\$140\.00 \| Cobrado en este turno \| \$140\.00 \| En efectivo \| \$0\.00 \| Otras formas de pago/i.test(await pageText(caja))
    && /PAGOS \| 1 \| El último, a las? [^|]+ \| CLIENTES QUE PAGARON \| 1 \|/i.test(await pageText(caja))
    && /EFECTIVO QUE DEBE HABER \| \$140\.00/i.test(await pageText(caja)), { ms: 10000 }), await pageText(caja));
text = await pageText(caja);
check('the payment is on the list, with how it was paid and its folio', /PAGOS DE ESTE TURNO \| Ana López \| [^|]+ · Efectivo · R-[^|]+ \| \$140\.00/i.test(text), text);
check('and «Cómo pagaron» says all of it was cash', /CÓMO PAGARON \| Efectivo \| 1 pago \| \$140\.00/i.test(text), text);

/* ================================================================================== */
section('Libreta: the book, as the office reads it');

await tab(caja, 'Libreta').click();
check('the rail opens the libreta', await until(async () => (await hashOf(caja)) === '#/libreta' && await pageSays(caja, 'Mucci Farms'), { ms: 12000 }), await pageText(caja));
text = await pageText(caja);
check('farm, then location, then people — everybody being served', ['Mucci Farms', 'Casa 1', 'Ana López', 'Beto Ruiz', 'Casa 2', 'Carla Díaz',
  'Berry Fields', 'Campo Sur', 'Eva Mora', 'Del Lago', 'Casa Azul', 'Fito Paz', 'Casa Roja', 'Gil Vega']
  .every((name) => text.toLowerCase().includes(name.toLowerCase())), text);
check('somebody in pause is not in the book', !text.includes('Dani Soto'));
check('what somebody cannot eat, and the note in the margin', /sin pollo/.test(text) && /Deja en la puerta de atrás/.test(text));
check('who is behind and who is square, in the book\'s two words', /ATRASADO/.test(text) && /AL CORRIENTE/.test(text));
check('the payment just taken is on Ana\'s line: the recent receipts are read here',
  await until(async () => /Ana López[^]*?Pagos \| \$140/i.test(await pageText(caja)), { ms: 10000 }), await pageText(caja));
same('and nothing of the office is on it', await officeWordsOn(caja), []);
await shot(caja, 'm03-libreta');
await caja.page.locator('.person', { hasText: 'Carla Díaz' }).click();
check('a person in the book opens their file', await until(async () => (await hashOf(caja)) === '#/clients/c3' && (await title(caja)) === 'Carla Díaz', { ms: 10000 }), await hashOf(caja));

/* ================================================================================== */
section('Ranchos: the farms and their locations');

await tab(caja, 'Ranchos').click();
check('the rail opens the ranchos', await until(async () => (await hashOf(caja)) === '#/farms' && await pageSays(caja, 'Berry Fields'), { ms: 10000 }), await pageText(caja));
text = await pageText(caja);
check('the three of them, with their people', /Berry Fields/.test(text) && /Del Lago/.test(text) && /Mucci Farms/.test(text), text);
await shot(caja, 'm04-ranchos');
await caja.page.locator('.item', { hasText: 'Mucci Farms' }).click();
check('a rancho opens: its locations and its people', await until(async () => (await hashOf(caja)) === '#/farms/fA'
  && (await Promise.all(['Ubicaciones', 'Casa 1', 'Casa 2', 'Bloque Norte', 'Ana López', 'Servicio del rancho'].map((one) => pageSays(caja, one)))).every(Boolean),
{ ms: 10000 }), await pageText(caja));
same('the figure of what it owes is only a figure here: Cobranza is the office\'s',
  await caja.page.evaluate(() => [...document.querySelectorAll('#page .stat')].map((one) => one.tagName)), ['DIV', 'DIV']);
await shot(caja, 'm05-rancho');

// A location added from here: on the farm, and on the shift's journal.
await caja.page.locator('.section-label', { hasText: 'Ubicaciones' }).getByRole('button', { name: 'Agregar' }).click();
await caja.sheet().locator('input').fill('Casa 9');
await caja.sheet().getByRole('button', { name: 'Guardar' }).click();
check('a location is added', await until(async () => ((await read('farms/fA')).locations || []).some((one) => one.name === 'Casa 9'), { ms: 8000 }));

await caja.page.locator('.topbar__btn--end').click();
check('the rancho can be edited', await until(async () => (await hashOf(caja)) === '#/farms/fA/edit' && await pageSays(caja, 'Guardar cambios'), { ms: 8000 }));
text = await pageText(caja);
check('it can be paused — and not deleted: that is the office\'s', /Poner el rancho en pausa/.test(text) && !/Eliminar rancho/.test(text), text.slice(-300));

/* ================================================================================== */
section('Clientes: the roster, without the office\'s notices and totals');

await tab(caja, 'Clientes').click();
check('the rail opens the roster', await until(async () => (await hashOf(caja)) === '#/clients' && await pageSays(caja, 'Gil Vega'), { ms: 10000 }), await pageText(caja));
text = await pageText(caja);
check('no «facturas por emitir», no «clientes con pago vencido»', !/por emitir/i.test(text) && !/pago vencido/i.test(text) && !/Recordar a todos/.test(text), text.slice(0, 400));
same('no tiles over the list — Activos, Deben, Al corriente', await caja.page.locator('#page .stat').count(), 0);
same('the lists a caja has: everybody, in pause, inactive, with restrictions',
  await caja.page.evaluate(() => [...document.querySelectorAll('#page .chip')].map((one) => one.firstChild.textContent.trim())),
  ['Todos', 'En pausa', 'Inactivos', 'Con restricciones']);
check('every person is on it, with their own line', ['Ana López', 'Beto Ruiz', 'Carla Díaz', 'Dani Soto', 'Eva Mora', 'Fito Paz', 'Gil Vega'].every((name) => text.includes(name)), text);
check('a row still says where its person stands — that is the person\'s, not the business\'s', /Beto Ruiz[^]*?\$75[^]*?Vencido/.test(text), text);
same('the top bar has the way to the counter, and no Cobranza',
  await caja.page.evaluate(() => [...document.querySelectorAll('.topbar__btn--end')].map((one) => one.getAttribute('aria-label'))), ['Acción rápida']);
same('and nothing else of the office is on the screen', await officeWordsOn(caja), []);
await shot(caja, 'm06-clientes');

await goTo(caja, '#/clients?filter=overdue');
await until(async () => (await pageSays(caja, 'Gil Vega')), { ms: 6000 });
text = await pageText(caja);
check('a list of the office\'s typed into the address is the whole roster, with nothing added up over it',
  ['Ana López', 'Gil Vega'].every((name) => text.includes(name)) && /7 clientes \| AL \|/i.test(text), text.slice(0, 300));
await goTo(caja, '#/clients');

// What a row offers.
await caja.page.locator('.crow', { hasText: 'Beto Ruiz' }).locator('.crow__acts .btn').last().click();
text = (await caja.sheet().innerText()).replace(/\s*\n\s*/g, ' | ');
check('a row\'s menu: charge, a debt, the file, edit, the last day, a pause — and no message',
  ['Cobrar', 'Agregar una deuda', 'Ver ficha completa', 'Editar', 'Último día que se le sirve', 'Poner en pausa']
    .every((one) => text.toLowerCase().includes(one.toLowerCase())) && !/Enviar mensaje/i.test(text), text);
await caja.sheet().getByRole('button', { name: 'Ver ficha completa' }).click();
check('…and the file', await until(async () => (await hashOf(caja)) === '#/clients/c2' && (await title(caja)) === 'Beto Ruiz', { ms: 8000 }));

/* ================================================================================== */
section('A client\'s file, as it is in the office — less what a caja cannot do');

await until(() => pageSays(caja, 'Condiciones del servicio'), { ms: 8000 });
text = await pageText(caja);
check('the whole file: who, what is planned, where, the account, the payments, the app, the terms',
  ['Beto Ruiz', 'Programado', 'Ubicación', 'Cobro', 'Saldo pendiente', 'Historial de pagos', 'Acceso a su app', 'Condiciones del servicio']
    .every((one) => text.toLowerCase().includes(one.toLowerCase())), text);
check('its buttons: the note of the day, the last day, a change to program, a move, charge, a debt, the balance, a bill',
  ['Nota de hoy', 'Poner último día', 'Programar un cambio', 'Cambiar de ubicación', 'Cobrar', 'Agregar deuda', 'Corregir saldo', 'Cerrar y facturar']
    .every((one) => text.includes(one)), text);
check('no message to send: the chats are the office\'s', !/Mensaje/.test(text)
  && (await caja.page.evaluate(() => [...document.querySelectorAll('.topbar__btn--end')].map((one) => one.getAttribute('aria-label')))).join() === 'Editar', text);
check('the address of their app is shown, and is the office\'s to give', /Sin correo/.test(text) && /El correo de acceso lo pone o lo cambia la oficina/.test(text)
  && !/Agregar correo/.test(text) && !/Cambiar correo de acceso/.test(text), text);
check('nothing is typed in from the paper notebook here', !/Registrar un pago anterior/.test(text) && !/Traer saldo del cuaderno/.test(text));
await shot(caja, 'm07-ficha');

// Money in, from the file: it is the caja's money like any other.
await caja.page.locator('#page').getByRole('button', { name: 'Cobrar', exact: true }).click();
await until(async () => (await caja.sheet().count()) > 0 && /Cobrar/.test(await caja.sheet().innerText()), { ms: 8000 });
await until(async () => await caja.sheet().locator('button[type="submit"]').isEnabled(), { ms: 10000 });
// Only the bill that is behind: what he is handing over.
await caja.sheet().locator('input[type="number"], input[inputmode="decimal"]').first().fill('75');
await sleep(300);
await shot(caja, 'm08-cobrar');
await caja.sheet().locator('button[type="submit"]').click();
check('a payment taken from the file goes in, and its receipt opens',
  await until(async () => /^#\/receipts\//.test(await hashOf(caja)) && await pageSays(caja, 'Pago recibido'), { ms: 15000 }), `${await hashOf(caja)} · ${await pageText(caja)}`);
let receipts = Object.values(await readAll('receipts'));
const fromFile = receipts.find((one) => one.clientId === 'c2');
same('that receipt carries the caja and its shift, as one taken at the counter does',
  [receipts.length, fromFile?.cajaId, fromFile?.cajaName, fromFile?.shiftId, fromFile?.takenByName, fromFile?.amount], [2, K1, 'Caja 1', S1, 'Caja 1', 75]);
same('nothing was sent to the client\'s chat: the messages are the office\'s', Object.keys(await readAll('conversations')).length, 0);
text = await pageText(caja);
check('the receipt can be printed again, and the next person charged at the counter', /Imprimir recibo/.test(text) && /Ver la ficha del cliente/.test(text) && /Cobrar a alguien más/.test(text), text);
check('a payment is not cancelled from a caja: the screen says where it is', !/Cancelar este pago/.test(text)
  && /Un pago se cancela en la oficina/.test(text), text.slice(-400));
await shot(caja, 'm09-recibo');
await caja.page.getByRole('button', { name: 'Cobrar a alguien más' }).click();
check('«Cobrar a alguien más» is the counter', await until(async () => (await hashOf(caja)) === '#/rapido', { ms: 8000 }) && await onTiles(caja));
await caja.page.locator('#quick-home').click();
await onHome(caja);
check('Inicio has both payments: two people, $215 in the drawer',
  await until(async () => /\$215\.00 \| Cobrado en este turno/i.test(await pageText(caja)) && /PAGOS \| 2 \|/i.test(await pageText(caja))
    && /CLIENTES QUE PAGARON \| 2 \|/i.test(await pageText(caja)) && /EFECTIVO QUE DEBE HABER \| \$215\.00/i.test(await pageText(caja)), { ms: 10000 }), await pageText(caja));
check('and what was done besides charging: the location added at the rancho',
  /OTROS MOVIMIENTOS \| [^|]+ \| Farmas y precios \| Mucci Farms: ubicación nueva Casa 9/i.test(await pageText(caja)), await pageText(caja));
await shot(caja, 'm10-home-busy');

/* ================================================================================== */
section('Registering somebody, and changing them');

const journalOf = async () => ((await read(`cajaShifts/${S1}`)).log || []).filter((line) => !['open', 'lock', 'unlock', 'close'].includes(line.k));

await goTo(caja, '#/clients');
await until(() => pageSays(caja, 'Gil Vega'), { ms: 8000 });
await caja.page.locator('.fab').click();
check('«Cliente» opens the form', await until(async () => (await hashOf(caja)) === '#/clients/new' && await pageSays(caja, 'Registrar cliente'), { ms: 8000 }), await hashOf(caja));
text = await pageText(caja);
check('the same form as the office\'s: where, who, the plan, the week, the pay day', ['Dónde come', 'Rancho', 'La persona', 'Nombre', 'Teléfono',
  'No puede comer', 'Preferencias', 'Notas', 'Su servicio', 'Plan', 'Su semana', '¿Cada cuánto paga?', 'Día de pago', 'Estado']
  .every((one) => text.toLowerCase().includes(one.toLowerCase())), text);
check('without the address that opens their app: that one is the office\'s to give', !/Correo para la app/i.test(text));
await caja.page.locator('#page form select').nth(0).selectOption('fC');
await until(async () => (await caja.page.locator('#page form select').nth(1).locator('option').count()) > 1, { ms: 6000 });
await caja.page.locator('#page form select').nth(1).selectOption('c1');
await caja.page.locator('#page form input[placeholder="Nombre y apellido"]').fill('Hugo Lara');
await shot(caja, 'm11-nuevo');
await caja.page.getByRole('button', { name: 'Registrar cliente' }).click();
const HUGO = await until(async () => Object.entries(await readAll('clients')).find(([, one]) => one.name === 'Hugo Lara')?.[0], { ms: 10000 });
check('the person is registered', !!HUGO);
check('…and their file opens, with nothing asked about a paper notebook',
  await until(async () => (await hashOf(caja)) === `#/clients/${HUGO}` && (await title(caja)) === 'Hugo Lara', { ms: 10000 })
    && (await caja.sheet().count()) === 0, `${await hashOf(caja)} · ${await words(caja)}`);
let stored = await read(`clients/${HUGO}`);
same('as the form said: where, the plan, no address, and the caja\'s name as who registered them',
  [stored.farmId, stored.locationId, stored.locationName, stored.mealsPerDay, stored.email, stored.createdByName, stored.status],
  ['fC', 'c1', 'Casa Azul', 1, '', 'Caja 1', 'active']);
same('no thread was started for them, and no address was given', [Object.keys(await readAll('conversations')).length, Object.keys(await readAll('clientEmails'))],
  [0, ['eva@correo.com']]);
check('the shift\'s journal has it', await until(async () => (await journalOf()).some((line) => line.k === 'newClient'
  && line.what === 'Nuevo cliente' && /Cliente dado de alta · Hugo Lara · Del Lago · Casa Azul/.test(line.who)), { ms: 8000 }), JSON.stringify(await journalOf()));

// Two comidas, from their file.
await caja.page.locator('.topbar__btn--end').click();
check('«Editar» opens the same form on them', await until(async () => (await hashOf(caja)) === `#/clients/${HUGO}/edit` && await pageSays(caja, 'Guardar cambios'), { ms: 8000 }));
text = await pageText(caja);
check('with the pause in its delicate corner — and no way to delete: that is the office\'s', /Zona delicada/i.test(text) && /Poner en pausa/.test(text) && !/Eliminar cliente/.test(text), text.slice(-300));
same('nothing on it is switched off: every switch of this caja is on', await caja.page.locator('#page fieldset.lockset').count(), 0);
await caja.page.locator('#page form select').nth(2).selectOption('2');
await caja.page.getByRole('button', { name: 'Guardar cambios' }).click();
check('the plan is changed', await until(async () => (await read(`clients/${HUGO}`)).mealsPerDay === 2, { ms: 8000 })
  && await until(async () => (await hashOf(caja)) === `#/clients/${HUGO}`, { ms: 8000 }));
check('the journal says it, in the words the office\'s Movimientos keeps', await until(async () => (await journalOf()).some((line) => line.k === 'cambio'
  && line.what === 'Comidas y días' && /Hugo Lara/.test(line.who) && /2/.test(line.who)), { ms: 8000 }), JSON.stringify(await journalOf()));
const moved = () => readAll('movements').then((all) => Object.values(all).filter((one) => one.clientId === HUGO).map((one) => [one.kind, one.by]));
same('and Movimientos has the same line, signed by the caja', await until(async () => ((await moved()).length ? moved() : null), { ms: 8000 }),
  [['comidas', 'Caja 1']]);

// A debt, from the file: no message is offered.
await until(() => pageSays(caja, 'Agregar deuda'), { ms: 8000 });
await caja.page.locator('#page').getByRole('button', { name: 'Agregar deuda' }).click();
await until(async () => (await caja.sheet().count()) > 0, { ms: 6000 });
text = (await caja.sheet().innerText()).replace(/\s*\n\s*/g, ' | ');
check('the debt\'s sheet has no «Avisarle por mensaje»', /Agregar deuda/.test(text) && !/Avisarle por mensaje/.test(text), text);
await caja.sheet().locator('input[type="number"]').first().fill('20');
await caja.sheet().locator('input:not([type="number"]):not([type="date"])').first().fill('Refrescos');
await until(async () => await caja.sheet().locator('button[type="submit"]').isEnabled(), { ms: 6000 });
await caja.sheet().locator('button[type="submit"]').click();
check('the debt is written', await until(async () => Object.values(await readAll('invoices')).some((one) => one.clientId === HUGO && one.amount === 20 && one.reason === 'Refrescos'), { ms: 8000 }));
check('and is on the journal', await until(async () => (await journalOf()).some((line) => line.k === 'debt' && /Deuda de \$20\.00 · Hugo Lara · Refrescos/.test(line.who)), { ms: 8000 }), JSON.stringify(await journalOf()));
same('still nothing in anybody\'s chat', Object.keys(await readAll('conversations')).length, 0);

// A pause, from the roster.
await goTo(caja, '#/clients');
await until(() => pageSays(caja, 'Gil Vega'), { ms: 8000 });
await caja.page.locator('.crow', { hasText: 'Gil Vega' }).locator('.crow__acts .btn').last().click();
await caja.sheet().getByRole('button', { name: 'Poner en pausa' }).click();
check('a pause from the row', await until(async () => (await read('clients/c7')).status === 'paused', { ms: 8000 }));
check('is on the journal too', await until(async () => (await journalOf()).some((line) => line.k === 'status' && line.who === 'En pausa · Gil Vega'), { ms: 8000 }), JSON.stringify(await journalOf()));

/* ================================================================================== */
section('Programador');

await tab(caja, 'Programador').click();
check('the rail opens the Programador', await until(async () => (await hashOf(caja)) === '#/programador' && (await title(caja)) === 'Programador', { ms: 10000 }), await hashOf(caja));
check('with the reminder that came up today', await until(() => pageSays(caja, 'Carla Díaz'), { ms: 8000 }), await pageText(caja));
same('the rail carries how many are waiting', await caja.page.locator('.tabbar .tab', { hasText: 'Programador' }).locator('.tab__dot').innerText(), '1');
await shot(caja, 'm12-programador');
same('nothing of the office is on it', await officeWordsOn(caja), []);

// The office takes the Programador from this caja, with the screen open on it.
await seed({ [`cajaKeys/${K1}`]: keyOf({ schedule: false }) });
check('switched off in the office, the screen is left for Inicio', await onHome(caja), await hashOf(caja));
same('and the rail has four places', await until(async () => ((await railTabs(caja)).length === 4 ? railTabs(caja) : null), { ms: 8000 }),
  ['Inicio', 'Libreta', 'Ranchos', 'Clientes']);
text = await pageText(caja);
check('Inicio no longer offers it, nor its reminders', !/Programar un cambio/.test(text) && !/Recordatorio/.test(text), text);
await goTo(caja, '#/programador');
check('its address, typed by hand, is Inicio', await onHome(caja), await hashOf(caja));
await goTo(caja, '#/clients/c2');
await until(() => pageSays(caja, 'Condiciones del servicio'), { ms: 8000 });
check('a file still says what is planned, with no button to plan', await pageSays(caja, 'Programado') && !(await pageSays(caja, 'Programar un cambio')));

/* ================================================================================== */
section('What the office switches off for a caja is off on every screen');

await seed({
  [`cajaKeys/${K1}`]: keyOf({
    schedule: false, history: false, meals: false, week: false, cycle: false, diet: false, newFarm: false, newPlace: false,
    newClient: false, status: false, lastDay: false, debt: false, balance: false,
  }),
});
await until(async () => !(await pageSays(caja, 'Agregar deuda')), { ms: 8000 });
text = await pageText(caja);
check('a file: charge, the note of the day, a move, a bill — and nothing that was switched off',
  ['Cobrar', 'Nota de hoy', 'Cambiar de ubicación', 'Cerrar y facturar'].every((one) => text.includes(one))
    && !['Poner último día', 'Agregar deuda', 'Corregir saldo', 'Programar un cambio', 'Historial de pagos'].some((one) => text.toLowerCase().includes(one.toLowerCase())), text);
await shot(caja, 'm13-ficha-apagado');

await caja.page.locator('.topbar__btn--end').click();
await until(async () => (await hashOf(caja)) === '#/clients/c2/edit' && await pageSays(caja, 'Guardar cambios'), { ms: 8000 });
same('the form shows what is switched off, and none of it can be changed: restrictions, plan, week, period, pay day, last day, status',
  await caja.page.evaluate(() => {
    const sets = [...document.querySelectorAll('#page fieldset.lockset')];
    return [sets.length, sets.every((one) => one.disabled && [...one.querySelectorAll('input, select, button')].every((el) => el.matches(':disabled'))),
      sets.every((one) => /Apagado en esta caja/.test(one.innerText))];
  }), [7, true, true]);
text = await pageText(caja);
check('and has no delicate corner at all', !/Zona delicada/i.test(text) && !/Poner en pausa/.test(text) && !/Eliminar cliente/.test(text), text.slice(-300));
await shot(caja, 'm14-form-apagado');
await caja.page.locator('#page form input[type="tel"]').fill('519 555 0177');
await caja.page.getByRole('button', { name: 'Guardar cambios' }).click();
check('what is not switched off is still saved: a phone number', await until(async () => (await read('clients/c2')).phone === '519 555 0177', { ms: 8000 }));
same('and the plan, the week and the status are as they were', await (async () => {
  const one = await read('clients/c2');
  return [one.mealsPerDay, one.deliveryDays.length, one.status, one.payEvery];
})(), [1, 7, 'active', 14]);

await goTo(caja, '#/clients');
await until(() => pageSays(caja, 'Gil Vega'), { ms: 8000 });
same('the roster has no «Cliente» button', await caja.page.locator('.fab').count(), 0);
await caja.page.locator('.crow', { hasText: 'Fito Paz' }).locator('.crow__acts .btn').last().click();
text = (await caja.sheet().innerText()).replace(/\s*\n\s*/g, ' | ');
check('a row\'s menu is charge, the file and edit', ['Cobrar', 'Ver ficha completa', 'Editar'].every((one) => text.includes(one))
  && !['Agregar una deuda', 'Último día', 'Poner en pausa', 'Marcar inactivo', 'Enviar mensaje'].some((one) => text.toLowerCase().includes(one.toLowerCase())), text);
await caja.page.keyboard.press('Escape');
await until(async () => (await caja.sheet().count()) === 0, { ms: 4000 });
for (const address of ['#/clients/new', '#/farms/new', '#/programador']) {
  await goTo(caja, address);
  check(`the address ${address}, typed by hand, is Inicio`, await onHome(caja), await hashOf(caja));
}
check('Inicio offers neither', !(await pageSays(caja, 'Registrar un cliente')) && !(await pageSays(caja, 'Programar un cambio')), await pageText(caja));
await goTo(caja, '#/farms');
await until(() => pageSays(caja, 'Berry Fields'), { ms: 8000 });
same('Ranchos has no «Rancho» button', await caja.page.locator('.fab').count(), 0);
await goTo(caja, '#/farms/fA');
await until(() => pageSays(caja, 'Servicio del rancho'), { ms: 8000 });
check('a rancho has no «Agregar» for a location, and no «Cliente»',
  (await caja.page.locator('.section-label', { hasText: 'Ubicaciones' }).getByRole('button').count()) === 0 && (await caja.page.locator('.fab').count()) === 0);
await goTo(caja, '#/rapido');
await onTiles(caja);
same('and the counter is down to Cobrar', await caja.page.locator('.pos--home .postile').count(), 1);
await caja.page.locator('#quick-home').click();
await onHome(caja);

await seed({ [`cajaKeys/${K1}`]: keyOf() });
check('switched on again, it is all back: the rail has its five places',
  await until(async () => (await railTabs(caja)).length === 5, { ms: 8000 }) && await until(() => pageSays(caja, 'Registrar un cliente'), { ms: 8000 }));

/* ================================================================================== */
section('No way to the office');

for (const address of ['#/reportes', '#/reportes/movimientos', '#/settings', '#/cajas', '#/cobrar', '#/billing', '#/messages', '#/chat/c1',
  '#/empaque', '#/entregas', '#/no/such/place']) {
  await goTo(caja, '#/clients');
  await goTo(caja, address);
  check(`the address ${address} is Inicio`, await onHome(caja), await hashOf(caja));
}
const linksOn = async (hash, ready) => {
  await goTo(caja, hash);
  await until(() => pageSays(caja, ready), { ms: 8000 });
  return caja.page.evaluate(() => [...document.querySelectorAll('a[href]')].map((one) => one.getAttribute('href')).filter((href) => !/^tel:/.test(href)));
};
same('no link on any of its screens leads anywhere: the only ones there are dial a phone',
  [await linksOn('#/', 'Acciones'), await linksOn('#/libreta', 'Mucci Farms'), await linksOn('#/farms/fA', 'Servicio del rancho'),
    await linksOn('#/clients', 'Gil Vega'), await linksOn('#/clients/c2', 'Condiciones del servicio'), await linksOn('#/programador', 'Carla Díaz')],
  [[], [], [], [], [], []]);
await caja.page.goto(`${site.origin}/`);
check('the panel\'s own address sends a caja back to the caja',
  await until(async () => /\/caja(\.html)?(#|$)/.test(caja.page.url()) && await onHome(caja), { ms: 25000 }), caja.page.url());
same('with the same shift: coming back opened no other', Object.keys(await readAll('cajaShifts')).length, 1);

same('the caja cannot read the messages', await asks(caja, { list: 'conversations' }), 'permission-denied');
same('nor give an address somebody\'s app', await asks(caja, { set: 'clientEmails/x@y.com', data: { clientId: 'c2' } }), 'permission-denied');
same('nor read whose address is whose', await asks(caja, { get: 'clientEmails/eva@correo.com' }), 'permission-denied');
same('nor delete a client', await asks(caja, { del: 'clients/c6' }), 'permission-denied');
same('nor a rancho', await asks(caja, { del: 'farms/fB' }), 'permission-denied');
same('nor write a receipt that does not carry its own name', await asks(caja, { set: 'receipts/zz', data: { clientId: 'c2', amount: 5 } }), 'permission-denied');
same('nor read the team, the reports\' movements or the other cajas',
  [await asks(caja, { list: 'staff' }), await asks(caja, { list: 'movements' }), await asks(caja, { list: 'cajas' })],
  ['permission-denied', 'permission-denied', 'permission-denied']);

/* ================================================================================== */
section('A break: the lock covers every screen, and gives it back');

await goTo(caja, '#/clients');
await until(() => pageSays(caja, 'Gil Vega'), { ms: 8000 });
// With a row's menu left open: the lock takes it away.
await caja.page.locator('.crow', { hasText: 'Fito Paz' }).locator('.crow__acts .btn').last().click();
await until(async () => (await caja.sheet().count()) > 0, { ms: 6000 });
await caja.page.evaluate(() => document.getElementById('caja-lock').click());
check('«Bloquear», on the rail, brings the keypad down', await onKeypad(caja) && await says(caja, 'Bloqueada. Escribe el PIN para seguir'), await words(caja));
same('nothing under it answers: the page with its rail is inert, and the menu that was open is gone',
  await caja.page.evaluate(() => [document.getElementById('app').inert, document.querySelectorAll('.scrim').length,
    [...document.querySelectorAll('.tabbar .tab, #caja-lock, #caja-close, .crow__acts .btn')].every((el) => el.closest('[inert]'))]),
  [true, 0, true]);
await caja.page.keyboard.press('Tab');
await caja.page.keyboard.press('Tab');
same('the keyboard cannot walk into it either', await caja.page.evaluate(() => !!document.activeElement?.closest('#app')), false);
check('the shift says it is locked', await until(async () => !!(await read(`cajaShifts/${S1}`)).lockedMs, { ms: 8000 }));
await shot(caja, 'm15-locked');
await typePin(caja, PIN);
check('the PIN gives back the screen that was there — the roster, not Inicio',
  await until(async () => (await caja.page.locator('.pos.caja').count()) === 0 && (await hashOf(caja)) === '#/clients' && await pageSays(caja, 'Gil Vega'), { ms: 12000 })
    && (await caja.page.evaluate(() => document.getElementById('app').inert)) === false, `${await hashOf(caja)} · ${await words(caja)}`);
check('and the shift is unlocked', await until(async () => !(await read(`cajaShifts/${S1}`)).lockedMs, { ms: 8000 }));

// The same from Inicio's own button; and a reload nobody typed a PIN for comes back where it was.
await goTo(caja, '#/');
await onHome(caja);
await caja.page.locator('#page').getByRole('button', { name: 'Bloquear la caja' }).click();
check('«Bloquear la caja», on Inicio, does the same', await onKeypad(caja));
await typePin(caja, PIN);
check('…and comes back to Inicio', await onHome(caja));
await goTo(caja, '#/farms/fA');
await until(() => pageSays(caja, 'Servicio del rancho'), { ms: 8000 });
await caja.page.reload();
check('a reload with the caja open comes back to the same screen, with no PIN asked',
  await until(async () => (await hashOf(caja)) === '#/farms/fA' && await pageSays(caja, 'Servicio del rancho') && (await caja.page.locator('.pos.caja').count()) === 0, { ms: 20000 }),
  `${await hashOf(caja)} · ${await words(caja)}`);

// Inicio, left scrolled down: within a shift, going back to it finds it where it was left.
const scrollOf = (app) => app.page.evaluate(() => document.getElementById('page').scrollTop);
await goTo(caja, '#/');
await onHome(caja);
const scrolledTo = await caja.page.evaluate(() => { const page = document.getElementById('page'); page.scrollTop = 400; return page.scrollTop; });
await goTo(caja, '#/farms/fA');
await until(() => pageSays(caja, 'Servicio del rancho'), { ms: 8000 });
await goTo(caja, '#/');
await onHome(caja);
same('Inicio, left scrolled down and come back to in the same shift, is where it was left', [scrolledTo > 0, await scrollOf(caja)], [true, scrolledTo]);
await goTo(caja, '#/farms/fA');
await until(() => pageSays(caja, 'Servicio del rancho'), { ms: 8000 });

/* ================================================================================== */
section('Closing the shift: the corte tells everything the five screens did');

await caja.page.locator('#caja-close').click();
check('«Cerrar turno», on the rail, opens the closing over the screen', await until(async () => (await caja.page.locator('.pos--flow').count()) > 0
  && /El turno de Caja 1/.test(await flowOf(caja).innerText()), { ms: 10000 }), await words(caja));
same('with the screen under it out of reach', await caja.page.evaluate(() => document.getElementById('app').inert), true);
text = (await flowOf(caja).innerText()).replace(/\s*\n\s*/g, ' | ');
check('its figures: both payments, both people, and the six other things that were done', /Cobrado \| \$215\.00/i.test(text)
  && /Efectivo · 2 pagos \| \$215\.00/i.test(text) && /Clientes que pagaron \| 2/i.test(text) && /Otros movimientos \| 6/i.test(text), text);
await next(caja);
await until(async () => /¿Cerrar el turno\?/.test(await flowOf(caja).innerText()), { ms: 6000 });
await next(caja);
check('the shift is closed', await until(async () => (await read(`cajaShifts/${S1}`)).status === 'closed', { ms: 12000 }));
const corte = await until(async () => (await prints(caja)).find((one) => /Caja 1/.test(one) && /Beto Ruiz/.test(one)), { ms: 10000 });
const printed = String(corte || '').replace(/\s*\n\s*/g, ' | ');
check('the corte is printed, with the payment taken from a client\'s file beside the one from the counter',
  /ANA LÓPEZ \| \$140\.00 EFE/i.test(printed) && /BETO RUIZ \| \$75\.00 EFE/i.test(printed) && /COBRADO \| \$215\.00/i.test(printed)
    && /CLIENTES QUE PAGARON \| 2/i.test(printed), printed);
check('and every other thing the shift did, wherever it was done: the location, the new client, the plan, the debt, the pause, the phone',
  /OTROS MOVIMIENTOS \(6\)/i.test(printed) && ['FARMAS Y PRECIOS | Mucci Farms: ubicación nueva Casa 9', 'NUEVO CLIENTE | Cliente dado de alta · Hugo Lara · Del Lago · Casa Azul',
    'COMIDAS Y DÍAS | Hugo Lara · Comidas al día: 1 → 2', 'AGREGAR DEUDA | Deuda de $20.00 · Hugo Lara · Refrescos', 'PAUSAR O REACTIVAR | En pausa · Gil Vega',
    'DATOS | Beto Ruiz · Teléfono: — → 519 555 0177'].every((one) => printed.toLowerCase().includes(one.toLowerCase())), printed);
const closed = await read(`cajaShifts/${S1}`);
same('the shift keeps its totals', [closed.totals.collected, closed.totals.cash, closed.totals.payments, closed.totals.clients, closed.totals.actions], [215, 215, 2, 2, 6]);
await sleep(450);
await flowOf(caja).locator('.pos__next .posbtn').click();
check('and the caja is back at its keypad', await onKeypad(caja) && await says(caja, 'Escribe el PIN para empezar el turno'), await words(caja));

// The screen under the keypad is the one the shift before was closed from: a rancho's. What the keypad
// uncovers is looked at in the instant it leaves the page, not a moment later.
await caja.page.evaluate(() => {
  window.__uncovered = null;
  new MutationObserver((_changes, watcher) => {
    if (document.querySelector('.pos.caja')) return;
    watcher.disconnect();
    window.__uncovered = {
      address: location.hash,
      inicio: !!document.getElementById('caja-quick'),
      title: document.querySelector('.topbar__title span')?.textContent || '',
      scrolled: document.getElementById('page').scrollTop,
    };
  }).observe(document.body, { childList: true });
});
await typePin(caja, PIN);
check('the next PIN opens a new shift, on Inicio — whatever screen was under the keypad', await onHome(caja), await hashOf(caja));
same('and Inicio is what the keypad uncovers, drawn already: the screen of the shift before is not shown again, not for an instant',
  await caja.page.evaluate(() => { const { scrolled: _scrolled, ...seen } = window.__uncovered || {}; return seen; }), { address: '#/', inicio: true, title: 'Inicio' });
same('…from its top, not from where the shift before had left it scrolled to', await caja.page.evaluate(() => window.__uncovered?.scrolled), 0);
check('which starts from nothing', await until(async () => /\$0\.00 \| Cobrado en este turno/i.test(await pageText(caja)) && /PAGOS \| 0 \|/i.test(await pageText(caja)), { ms: 10000 }), await pageText(caja));
const statuses = () => readAll('cajaShifts').then((all) => Object.values(all).map((one) => one.status).sort());
same('two shifts now, one open', await until(async () => ((await statuses()).length === 2 ? statuses() : null), { ms: 10000 }), ['closed', 'open']);
same('no caja screen threw', caja.errors, []);

/* ================================================================================== */
section('A smaller screen: 1024×768');

await caja.page.setViewportSize(SMALL);
await sleep(400);
same('the rail keeps its five places, its foot, the language and the version apart',
  await caja.page.evaluate(() => {
    const tabs = [...document.querySelectorAll('.tabbar .tab')].filter((one) => !one.hidden);
    const last = tabs[tabs.length - 1].getBoundingClientRect();
    const foot = document.querySelector('.tabbar__foot').getBoundingClientRect();
    const lang = document.querySelector('.tabbar__lang').getBoundingClientRect();
    const buttons = [...document.querySelectorAll('.cajafoot__btn')].map((one) => one.getBoundingClientRect());
    return [tabs.length, last.bottom <= foot.top, foot.bottom <= lang.top, buttons.every((box) => box.width >= 44 && box.height >= 38)];
  }), [5, true, true, true]);
same('and the way to the counter is still on the first screen, with nothing running off the side',
  await caja.page.evaluate(() => {
    const page = document.getElementById('page');
    const quick = document.getElementById('caja-quick').getBoundingClientRect();
    return [quick.bottom <= page.getBoundingClientRect().bottom, page.scrollWidth <= page.clientWidth + 1];
  }), [true, true]);
await shot(caja, 'm16-small-home');
await caja.page.locator('#caja-quick').click();
await onTiles(caja);
same('the counter\'s bar fits too, with the way back to Inicio on it',
  await caja.page.evaluate(() => {
    const bar = document.querySelector('.pos--home .pos__bar');
    const home = document.getElementById('quick-home').getBoundingClientRect();
    return [bar.scrollWidth <= bar.clientWidth + 1, home.width >= 44];
  }), [true, true]);
await shot(caja, 'm17-small-counter');
await caja.page.locator('#quick-home').click();
await onHome(caja);
await caja.page.setViewportSize(DESK);

/* ================================================================================== */
section('The office, looking at the same data: its panel is what it was');

const panel = await open(site, { path: '/', viewport: DESK, gps: null, init: [fakePrinter] });
check('the office signs in', await panelIn(panel));
await until(async () => (await panel.says('Cómo va la cartera')) && (await panel.says('Quién debe')), { ms: 15000 });
text = await panel.text();
check('its Inicio: what is owed, the four figures, the chart, the book, who owes, the actions',
  ['Por cobrar', 'De eso, vencido', 'Todavía en plazo', 'Hoy y el negocio', 'Cobrado hoy', 'Clientes activos', 'Al corriente', 'Vencidos',
    'Cobrado por día', 'Cómo va la cartera', 'Quién debe', 'Acciones', 'Acción rápida', 'Pantalla grande para la tienda: cobrar, comidas, días…',
    'Cobrar en la tienda', 'Empacar la comida de hoy', 'Ver reportes', 'Abrir la libreta', 'Registrar un cliente']
    .every((one) => text.toLowerCase().includes(one.toLowerCase())), text);
same('its rail: the ten places, and no caja\'s foot',
  [await panel.page.evaluate(() => [...document.querySelectorAll('.tabbar .tab')].filter((one) => !one.hidden).map((one) => one.querySelector('span').textContent.trim())),
    await panel.page.locator('.tabbar__foot').count()],
  [['Inicio', 'Libreta', 'Ranchos', 'Clientes', 'Mensajes', 'Reportes', 'Empaque', 'Programador', 'Entregas', 'Cajas'], 0]);

await panel.page.goto(`${site.origin}/#/clients`);
check('its Clientes: the notices, the three figures, every list',
  await until(async () => /por emitir/i.test(await panel.text()) && /con pago vencido/i.test(await panel.text()), { ms: 25000 }), await panel.text());
same('the three tiles, and the eleven lists', [await panel.page.locator('#page .stat').count(),
  await panel.page.evaluate(() => [...document.querySelectorAll('#page .chip')].map((one) => one.firstChild.textContent.trim()))],
  [3, ['Todos', 'Vencidos', 'Deben', 'Al corriente', 'Pago adelantado', 'Activos', 'En pausa', 'Inactivos', 'Con restricciones', 'Sin periodo fijo', 'Revisar']]);
same('Cobrar en la tienda and Cobranza on its top bar',
  await panel.page.evaluate(() => [...document.querySelectorAll('.topbar__btn--end')].map((one) => one.getAttribute('aria-label'))), ['Cobrar en la tienda', 'Cobranza']);
await panel.page.locator('.crow', { hasText: 'Fito Paz' }).locator('.crow__acts .btn').last().click();
text = (await panel.sheet().innerText()).replace(/\s*\n\s*/g, ' | ');
check('a row\'s menu with all of it, the message included', ['Cobrar', 'Agregar una deuda', 'Ver ficha completa', 'Enviar mensaje', 'Editar', 'Poner en pausa', 'Marcar inactivo']
  .every((one) => text.includes(one)), text);
await panel.page.keyboard.press('Escape');

await panel.page.goto(`${site.origin}/#/clients/c2`);
await until(() => panel.says('Condiciones del servicio'), { ms: 10000 });
text = await panel.text();
check('a file with its message, its address and the paper notebook', ['Mensaje', 'Agregar correo', 'Registrar un pago anterior', 'Programar un cambio',
  'Agregar deuda', 'Corregir saldo', 'Poner último día'].every((one) => text.includes(one)), text);
same('and Mensajes beside Editar on its top bar',
  await panel.page.evaluate(() => [...document.querySelectorAll('.topbar__btn--end')].map((one) => one.getAttribute('aria-label'))), ['Mensajes', 'Editar']);
await panel.page.goto(`${site.origin}/#/clients/c2/edit`);
await until(() => panel.says('Guardar cambios'), { ms: 10000 });
text = await panel.text();
check('a form with the address for the app, and the delete', /Correo para la app/.test(text) && /Eliminar cliente/.test(text) && /Poner en pausa/.test(text)
  && (await panel.page.locator('fieldset.lockset').count()) === 0, text.slice(-300));
await panel.page.goto(`${site.origin}/#/farms/fA/edit`);
await until(() => panel.says('Guardar cambios'), { ms: 10000 });
check('a rancho that can be deleted', await panel.says('Eliminar rancho'));
const aReceipt = Object.entries(await readAll('receipts')).find(([, one]) => one.clientId === 'c2')[0];
await panel.page.goto(`${site.origin}/#/receipts/${aReceipt}`);
await until(() => panel.says('Pago recibido'), { ms: 10000 });
text = await panel.text();
check('a receipt that can be cancelled — and says which caja took it', /Cancelar este pago/.test(text) && !/Un pago se cancela en la oficina/.test(text) && /Caja 1/.test(text), text);
same('no office screen threw', panel.errors, []);
await panel.close();

/* ================================================================================== */
section('In English');

const K2 = 'cajaDos';
await seed({
  [`cajas/${K2}`]: { name: 'Caja 2', active: true, autoLock: 0, askFloat: false, askCount: true, can: cajaAbilities({ balance: false }), pin: '13579', device: null, updatedByName: ADMIN.name },
  [`cajaKeys/${K2}`]: {
    name: 'Caja 2', active: true, autoLock: 0, askFloat: false, askCount: true, can: cajaAbilities({ balance: false }),
    check: cajaCheck(K2, '13579'), len: 5, hold: false, people: [],
  },
});
const english = await open(site, { path: '/caja', viewport: DESK, gps: null, lang: 'en', init: [fakePrinter] });
await until(() => says(english, 'Set up this till'), { ms: 15000 });
await english.page.locator('#caja-email').fill(ADMIN.email);
await english.page.locator('#caja-pass').fill(ADMIN.password);
await english.page.locator('.caja--door button[type="submit"]').click();
await until(async () => (await english.page.locator('.caja--setup .postile--pick').count()) > 0, { ms: 15000 });
await english.page.locator('.caja--setup .postile--pick', { hasText: 'Caja 2' }).click();
await english.page.getByRole('button', { name: /Yes, it is Caja 2/ }).click();
await until(() => says(english, 'Type the PIN to start the shift'), { ms: 20000 });
await english.page.keyboard.type('13579');
check('the PIN lands on Home', await onHome(english), await words(english));
same('the five places, by their English names', await until(async () => ((await railTabs(english)).length === 5 ? railTabs(english) : null), { ms: 8000 }),
  ['Home', 'Logbook', 'Farms', 'Clients', 'Scheduler']);
text = await words(english);
check('the shift, the way to the counter and the two ends of a shift',
  ['Shift open · Caja 2', 'Collected this shift', 'In cash', 'Other ways of paying', 'Clients who paid', 'Quick actions', 'Open the logbook',
    'See the farms', 'Find a client', 'Register a client', 'Schedule a change', 'This shift’s payments', 'At the counter', 'Lock the till', 'Close shift']
    .every((one) => text.toLowerCase().includes(one.toLowerCase())), text);
check('this caja\'s drawer is counted at closing: its Home keeps what it should hold to itself',
  /CASH IN THE DRAWER \| Counted at closing/i.test(text) && !/Cash there should be/i.test(text), text);
await shot(english, 'm18-english-home');
for (const [hash, ready] of [['#/libreta', 'Mucci Farms'], ['#/farms', 'Berry Fields'], ['#/farms/fA', 'Casa 1'], ['#/farms/fA/edit', 'Save changes'],
  ['#/clients', 'Fito Paz'], ['#/clients/c2', 'Beto Ruiz'], ['#/clients/c2/edit', 'Save changes'], ['#/clients/new', 'Register client'],
  ['#/invoices/c2_late', 'Beto Ruiz'], [`#/receipts/${aReceipt}`, 'Beto Ruiz'], ['#/programador', 'Scheduler'], ['#/rapido', 'What would you like to do?']]) {
  await goTo(english, hash);
  await until(() => says(english, ready), { ms: 10000 });
  await sleep(500);
}
await english.page.locator('#quick-home').click();
await onHome(english);
await goTo(english, '#/clients/c2');
await until(() => pageSays(english, 'App access'), { ms: 8000 });
text = await pageText(english);
check('a file says, in English, what is the office\'s: the address of the app, and no balance to correct on this caja',
  /The access email is set or changed by the office/.test(text) && !/Correct balance/i.test(text) && /Add debt/.test(text), text);
same('nothing on the way was left in Spanish', await english.page.evaluate(() => [...(globalThis.__i18nMissing || [])]), []);
same('no screen threw', english.errors, []);
await english.close();

await stopDatabase();
await closeBrowser();
await site.close();
process.exit(tally());
