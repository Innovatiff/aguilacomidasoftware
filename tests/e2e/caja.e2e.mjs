/**
 * Las cajas: the store's tills, end to end.
 *
 * The office registers two cajas. A computer is turned into each one at its
 * own keyboard — the manager signs in there once — and from then on it is a
 * caja behind a PIN and nothing of the office: a shift is opened, money is
 * taken at the counter, a client's payments are looked up, the caja is locked
 * for a break, and the shift is closed with its printed corte. The office
 * then reads the cortes, closes a shift somebody left open, and cuts a
 * computer off.
 *
 * This script is the counter («Acción rápida») and the shift around it. The
 * five places a caja has besides the counter — Inicio, Libreta, Ranchos,
 * Clientes, Programador — are tests/e2e/menus.e2e.mjs.
 *
 *   tests/e2e/run.sh caja.e2e.mjs
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  startDatabase, stopDatabase, seed, read, readAll, account, startSite, open, closeBrowser,
  check, same, section, tally, until, sleep, todayKey,
} from './harness.mjs';
import { ADMIN, baseSeed } from './seeds.mjs';
import { cajaCheck, isCajaEmail } from '../../js/lib/caja.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SHOTS = process.env.SHOTS || '';
const shot = async (app, name) => { if (SHOTS) await app.page.screenshot({ path: `${SHOTS}/${name}.png` }); };
const DAY = todayKey();
const DESK = { width: 1366, height: 768 };

/** The printer, pretended: what was sent to it is kept for the script to read. */
const fakePrinter = () => {
  window.__prints = [];
  window.print = () => {
    // The print corner is kept out of sight on the screen; shown for the
    // instant it is read, so its lines come out as lines.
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
/** Whether the office's screen says every one of these. */
const saysAll = async (app, phrases) => {
  const text = (await app.text()).toLowerCase();
  return phrases.every((phrase) => text.includes(String(phrase).toLowerCase()));
};
const prints = (app) => app.page.evaluate(() => window.__prints || []);
const signedInAs = (app) => app.page.evaluate(async () => (await import('/js/firebase.js')).auth.currentUser?.email || '');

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

/** At a caja's door: the office's address and password. */
async function atDoor(app, email, password) {
  await until(() => says(app, 'Activa esta caja'), { ms: 15000 });
  await app.page.locator('#caja-email').fill(email);
  await app.page.locator('#caja-pass').fill(password);
  await app.page.locator('.caja--door button[type="submit"]').click();
}

/** The keypad's own keys, pressed with the mouse. */
async function typePin(app, digits) {
  for (const digit of String(digits)) {
    await app.page.locator('.cajapin__keys .poskey', { hasText: new RegExp(`^${digit}$`) }).click();
  }
}

/* --- An action of the counter, one slide at a time ----------------------------------- */

const flowOf = (app) => app.page.locator('.pos--flow').last();
/** The forward button, once it can be pressed — and a beat, for the slide's own guards. */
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
  // A slide that has just come in ignores the pointer for a moment (js/ui/flow.js).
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
/** The caja's own Inicio — where a PIN lands — is on the screen, with nothing over it. */
const onHome = (app) => until(async () => (await app.page.locator('#caja-quick').count()) > 0
  && (await app.page.locator('.pos--home').count()) === 0 && !(await app.page.locator('.pos.caja').count()), { ms: 20000 });
/** From that Inicio to the counter, by its own button. */
async function toCounter(app) {
  if (!(await onHome(app))) return false;
  await app.page.locator('#caja-quick').click();
  return onTiles(app);
}

/** Cobrar: who, how much (or what the screen proposes), how. Returns the done screen's words. */
async function charge(app, name, { amount = null, method = 'Efectivo' } = {}) {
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

/* ================================================================================== */

await startDatabase();
const docs = baseSeed();
docs['config/business'] = { name: 'EL AGUILA COCINA', address: '12 Erie St', city: 'Leamington ON', phone: '519 555 0100', footer: 'GRACIAS' };
await seed(docs);
await account(ADMIN.email, ADMIN.password);
await account('otro@test.com', 'secret123');
const site = await startSite();

/* ================================================================================== */
section('The office: the screen, and two cajas registered');

const panel = await open(site, { path: '/', viewport: DESK, gps: null, init: [fakePrinter] });
check('the office signs in', await panelIn(panel));
let text = await panel.text();
check('the rail has Cajas, last, after Entregas', /Entregas \| Cajas/.test(text), text.slice(0, 220));
same('the rail\'s places, the language and the version do not overlap at 1366×768',
  await panel.page.evaluate(() => {
    const tabs = [...document.querySelectorAll('.tabbar .tab')];
    const last = tabs[tabs.length - 1].getBoundingClientRect();
    const lang = document.querySelector('.tabbar__lang').getBoundingClientRect();
    return last.bottom <= lang.top;
  }), true);

await panel.page.goto(`${site.origin}/#/cajas`);
check('the screen opens with its sections',
  await until(() => saysAll(panel, ['La app', 'Cortes', 'Todavía no hay cajas', 'Todavía no se ha cerrado ningún turno']), { ms: 12000 }),
  await panel.text());
text = await panel.text();
check('it gives the caja\'s own address', text.includes(`${site.origin}/caja`), text.slice(0, 400));
check('and says how a computer becomes one', await panel.says('Entra ahí una vez con tu correo y tu contraseña de la oficina'));
check('no corte yet', await panel.says('Todavía no se ha cerrado ningún turno'));
await shot(panel, 'c01-office-empty');

// The first caja.
await panel.page.getByRole('button', { name: 'Registrar la primera caja' }).click();
let form = panel.sheet();
await form.locator('input').nth(0).fill('Caja 1');
await form.locator('input').nth(1).fill('12');
await form.getByRole('button', { name: 'Registrar la caja' }).click();
check('a PIN of two digits is not taken', await until(async () => (await panel.toasts()).some((one) => one.includes('El PIN son de 4 a 8 números'))));
same('and nothing was written', Object.keys(await readAll('cajas')).length, 0);
await form.locator('input').nth(1).fill('24a6-8');
same('the PIN box keeps only digits', await form.locator('input').nth(1).inputValue(), '2468');
await shot(panel, 'c02-office-new');
await form.getByRole('button', { name: 'Registrar la caja' }).click();
const K1 = await until(async () => Object.keys(await readAll('cajas'))[0], { ms: 10000 });
check('Caja 1 is registered', !!K1 && await until(async () => (await panel.toasts()).some((one) => one.includes('Caja registrada'))));
let stored = await read(`cajas/${K1}`);
same('its record: the name, the PIN, every switch written out',
  [stored.name, stored.pin, stored.active, stored.autoLock, stored.askFloat, stored.askCount, stored.device, stored.can.balance, stored.can.history, stored.updatedByName],
  ['Caja 1', '2468', true, 0, false, false, null, true, true, ADMIN.name]);
let key = await read(`cajaKeys/${K1}`);
same('its key for the computer: a scramble of the PIN and its length, never the PIN',
  [key.name, key.check, key.len, key.active, 'pin' in key, Object.values(key).includes('2468')],
  ['Caja 1', cajaCheck(K1, '2468'), 4, true, false, false]);

// A second one: its own PIN, the float asked, the cash counted, one tile off.
await until(async () => !(await panel.sheet().count()));
await panel.page.getByRole('button', { name: 'Nueva caja' }).click();
form = panel.sheet();
await form.locator('input').nth(0).fill('caja 1');
await form.locator('input').nth(1).fill('13579');
await form.getByRole('button', { name: 'Registrar la caja' }).click();
check('two cajas cannot have the same name', await until(async () => (await panel.toasts()).some((one) => one.includes('Ya hay una caja con ese nombre'))));
await form.locator('input').nth(0).fill('Caja 2');
await form.locator('label.switch', { hasText: 'Preguntar el fondo al abrir' }).click();
await form.locator('label.switch', { hasText: 'Contar el efectivo al cerrar' }).click();
await form.locator('details.dv-more summary').click();
await form.locator('label.switch', { hasText: 'Corregir saldo' }).click();
await shot(panel, 'c03-office-caja2');
await form.getByRole('button', { name: 'Registrar la caja' }).click();
const K2 = await until(async () => Object.keys(await readAll('cajas')).find((id) => id !== K1), { ms: 10000 });
stored = await read(`cajas/${K2}`);
same('Caja 2: five digits, float and count asked, Corregir saldo off',
  [stored.name, stored.pin, stored.askFloat, stored.askCount, stored.can.balance, stored.can.debt],
  ['Caja 2', '13579', true, true, false, true]);
key = await read(`cajaKeys/${K2}`);
same('and its key says the same', [key.len, key.askFloat, key.askCount, key.can.balance, key.check],
  [5, true, true, false, cajaCheck(K2, '13579')]);

await until(async () => !(await panel.sheet().count()));
text = await panel.text();
check('both are listed, with no computer yet', /Caja 1/.test(text) && /Caja 2/.test(text)
  && (text.match(/Sin computadora/g) || []).length === 2 && (text.match(/Todavía no está en ninguna computadora/g) || []).length === 2, text);
check('the PIN is not on the screen until it is asked for', !text.includes('2468') && !text.includes('13579') && text.includes('••••'));
await panel.page.locator('.cj-card', { hasText: 'Caja 1' }).getByRole('button', { name: 'Ver el PIN' }).click();
check('…and is, when it is', await until(() => panel.says('2468')) && !(await panel.says('13579')));
await shot(panel, 'c04-office-two');

/* ================================================================================== */
section('A computer at the door');

const caja = await open(site, { path: '/caja', viewport: DESK, gps: null, init: [fakePrinter] });
check('the caja\'s address opens its door, not the panel', await until(() => says(caja, 'Activa esta caja'), { ms: 15000 })
  && !(await says(caja, 'Panel de la cocina')), await words(caja));
same('the page is the caja\'s own, and says so', [await caja.page.title(), await caja.page.evaluate(() => document.body.dataset.mode)],
  ['El Águila · Caja', 'caja']);
same('nothing on it is a link — to the office or anywhere', await caja.page.locator('a[href]').count(), 0);
await shot(caja, 'c05-door');

await atDoor(caja, ADMIN.email, 'not-the-password');
check('a wrong password is said, and stays at the door',
  await until(() => says(caja, 'incorrect'), { ms: 10000 }) && await says(caja, 'Activa esta caja'), await words(caja));
same('nobody is signed in', await signedInAs(caja), '');

await atDoor(caja, 'otro@test.com', 'secret123');
check('an account that is not the office\'s is told so',
  await until(() => says(caja, 'Esa cuenta no es de la oficina'), { ms: 12000 }), await words(caja));
same('…and was never this computer\'s sign-in', await signedInAs(caja), '');

await atDoor(caja, ADMIN.email, ADMIN.password);
check('the office gets «¿Qué caja es esta computadora?»',
  await until(() => says(caja, '¿Qué caja es esta computadora?'), { ms: 15000 })
  && await until(async () => (await caja.page.locator('.caja--setup .postile--pick').count()) === 2, { ms: 10000 }), await words(caja));
text = await words(caja);
check('with the two cajas, both free, and who is choosing', /Caja 1 \| Libre \| Caja 2 \| Libre/.test(text) && text.includes(`Entraste como ${ADMIN.name}`), text);
same('still no link out of here', await caja.page.locator('a[href]').count(), 0);
same('the manager is signed in apart: this computer itself is signed in as nobody', await signedInAs(caja), '');
await shot(caja, 'c06-setup');

await caja.page.locator('.caja--setup .postile--pick', { hasText: 'Caja 1' }).click();
check('it says what is about to happen', await until(() => says(caja, 'Esta computadora va a ser Caja 1'))
  && await says(caja, 'La oficina no se puede abrir aquí') && await says(caja, 'Sale de esta computadora al confirmar'));
await caja.page.getByRole('button', { name: /Sí, es Caja 1/ }).click();
check('the computer becomes Caja 1, and asks for its PIN',
  await until(async () => (await says(caja, 'Escribe el PIN para empezar el turno')) && (await caja.page.locator('.cajapin__name').innerText()) === 'Caja 1', { ms: 20000 }),
  await words(caja));
await shot(caja, 'c07-keypad');

const CAJA1 = await signedInAs(caja);
check('what is signed in is the computer\'s own account, never the office\'s', isCajaEmail(CAJA1) && CAJA1 !== ADMIN.email, CAJA1);
same('nothing the manager read there was saved on this computer: not the cajas with their PINs, not the team',
  await caja.page.evaluate(async ([k1, k2, admin]) => {
    const fb = await import('/js/firebase.js');
    const sdk = await import('https://www.gstatic.com/firebasejs/12.17.1/firebase-firestore.js');
    const kept = async (where) => {
      try { return (await sdk.getDocFromCache(fb.doc(fb.db, where))).exists() ? 'kept' : 'empty'; } catch { return 'none'; }
    };
    return [await kept(`cajas/${k1}`), await kept(`cajas/${k2}`), await kept(`cajaKeys/${k2}`), await kept(`staff/${admin}`)];
  }, [K1, K2, ADMIN.email]), ['none', 'none', 'none', 'none']);
const entry = await read(`cajaAccounts/${CAJA1}`);
same('that account is on the list of cajas, as Caja 1', [entry?.cajaId, entry?.cajaName, entry?.addedByName], [K1, 'Caja 1', ADMIN.name]);
stored = await read(`cajas/${K1}`);
same('and the office\'s record says which computer it is on', [stored.device?.email, stored.device?.byName], [CAJA1, ADMIN.name]);
same('the office is still signed in as itself, on its own computer', await signedInAs(panel), ADMIN.email);
check('…and sees the caja on its computer', await until(() => panel.says('En su computadora desde el'), { ms: 10000 }));

/* ================================================================================== */
section('The wall, before the PIN and after');

same('the caja cannot read the team', await asks(caja, { list: 'staff' }), 'permission-denied');
same('nor its own record in the office, where its PIN is', await asks(caja, { get: `cajas/${K1}` }), 'permission-denied');
same('nor the other caja\'s key', await asks(caja, { get: `cajaKeys/${K2}` }), 'permission-denied');
same('nor the kitchen\'s users', await asks(caja, { list: 'packers' }), 'permission-denied');
same('nor the messages', await asks(caja, { list: 'conversations' }), 'permission-denied');
same('it cannot change a price', await asks(caja, { set: 'config/pricing', data: { tiers: [] } }), 'permission-denied');
same('nor put itself on the team', await asks(caja, { set: `staff/${CAJA1}`, data: { email: CAJA1 } }), 'permission-denied');
same('nor delete a client', await asks(caja, { del: 'clients/c6' }), 'permission-denied');
same('it reads its own key', await asks(caja, { get: `cajaKeys/${K1}` }), 'allowed');
same('nothing of the counter was read before the PIN: the clients are not on this page yet',
  await caja.page.evaluate(async () => (await import('/js/data/store.js')).store.clients.length), 0);

/* ================================================================================== */
section('The PIN');

await typePin(caja, '1111');
check('a wrong PIN is said, and nothing opens', await until(() => says(caja, 'Ese no es el PIN de esta caja'))
  && (await caja.page.locator('.pos--home').count()) === 0);
same('no shift was opened', Object.keys(await readAll('cajaShifts')).length, 0);
same('the keypad counts it', await caja.page.evaluate(() => JSON.parse(localStorage.getItem('aguila.caja.intentos')).count), 1);

await typePin(caja, '2468');
check('the right one opens the caja, on its own Inicio', await onHome(caja) && await says(caja, 'Turno abierto · Caja 1'), await words(caja));
check('and «Acción rápida», there, opens the counter', await toCounter(caja) && await says(caja, '¿Qué vas a hacer?'), await words(caja));
await until(async () => /6 clientes/.test(await words(caja)), { ms: 12000 });
text = await words(caja);
check('with the way back to Inicio and the caja\'s name where the way out used to be, and «Bloquear» under it',
  /Inicio \| Caja 1 \| BLOQUEAR/i.test(text) && !/Salir/.test(text), text.slice(0, 200));
check('the tiles of the counter, with Historial de pagos among them', ['Cobrar', 'Cambiar comidas', 'Historial de pagos', 'Cambiar días',
  'Cambiar periodo', 'No puede comer', 'Nueva farma', 'Nueva ubicación', 'Nuevo cliente', 'Pausar o reactivar', 'Último día',
  'Agregar deuda', 'Corregir saldo'].every((name) => text.includes(name)), text);
check('Programador and «Cerrar turno» beside the question', /Programador \| Cerrar turno/.test(text));
check('and the takings are the shift\'s, not the day\'s', /COBRADO EN ESTE TURNO \| \$0/i.test(text) && !/Cobrado hoy/i.test(text), text.slice(-200));
same('thirteen tiles: Cobrar, two beside it, ten under', await caja.page.locator('.pos--home .postile').count(), 13);
same('Cobrar takes three of the five columns; every other tile is one, on the same columns',
  await caja.page.evaluate(() => {
    const boxes = [...document.querySelectorAll('.pos--home .postile')].map((el) => el.getBoundingClientRect());
    const unit = boxes[3].width;
    const columns = [...new Set(boxes.slice(3).map((box) => Math.round(box.left)))].sort((a, b) => a - b);
    return [
      Math.round(boxes[0].width / unit), Math.round(boxes[1].width / unit * 10) / 10, Math.round(boxes[2].width / unit * 10) / 10,
      columns.length, columns.includes(Math.round(boxes[1].left)), columns.includes(Math.round(boxes[2].left)),
    ];
  }), [3, 1, 1, 5, true, true]);
same('everything fits a 768px screen: the takings strip is on it',
  await caja.page.evaluate(() => document.querySelector('.postill').getBoundingClientRect().bottom <= window.innerHeight), true);
await shot(caja, 'c08-counter');

let shifts = await readAll('cajaShifts');
const S1 = Object.keys(shifts)[0];
same('a shift was opened for Caja 1, today, with no float asked',
  [Object.keys(shifts).length, shifts[S1].cajaId, shifts[S1].cajaName, shifts[S1].status, shifts[S1].day, shifts[S1].float, shifts[S1].log[0].k],
  [1, K1, 'Caja 1', 'open', DAY, null, 'open']);
check('the office sees it open', await until(async () => /Caja 1[^]*Turno abierto/.test(await panel.text()), { ms: 10000 }), await panel.text());

/* ================================================================================== */
section('No way to the office');

same('still nothing on the page is a link', await caja.page.locator('a[href]').count(), 0);
// The office's places, typed into the address by hand: each of them is the caja's own Inicio.
for (const address of ['#/reportes', '#/settings', '#/cajas', '#/cobrar', '#/billing', '#/messages', '#/empaque', '#/entregas']) {
  await caja.page.evaluate((hash) => { location.hash = hash; }, address);
  await sleep(350);
  same(`the address ${address} is the caja's Inicio`,
    [await caja.page.evaluate(() => location.hash), await onHome(caja), await says(caja, 'Turno abierto · Caja 1')], ['#/', true, true]);
}
await caja.page.goto(`${site.origin}/`);
check('the panel\'s own address sends a caja back to the caja',
  await until(async () => /\/caja(\.html)?(#|$)/.test(caja.page.url()) && await onHome(caja), { ms: 25000 }), caja.page.url());
check('…without a word of the panel', !(await says(caja, 'Administración')) && !(await says(caja, 'Panel de la cocina')) && !(await says(caja, 'Por cobrar')));
await caja.page.goto(`${site.origin}/empaque`);
check('the kitchen\'s address does the same',
  await until(async () => /\/caja(\.html)?(#|$)/.test(caja.page.url()) && await onHome(caja), { ms: 25000 }), caja.page.url());
await caja.page.goto(`${site.origin}/entregas`);
check('and the delivery app\'s',
  await until(async () => /\/caja(\.html)?(#|$)/.test(caja.page.url()) && await onHome(caja), { ms: 25000 }), caja.page.url());
same('it is still the same computer, signed in as itself', await signedInAs(caja), CAJA1);
same('and the same shift: coming back opened no other', Object.keys(await readAll('cajaShifts')).length, 1);
await toCounter(caja);

/* ================================================================================== */
section('Taking money');

let done = await charge(caja, 'Ana López', { amount: '140' });
check('a payment in cash goes in', /Cobrado \$140\.00/.test(done) && /Ana López · Efectivo · R-/.test(done), done);
let receipts = Object.values(await readAll('receipts'));
same('its receipt carries the caja and the shift, and the caja\'s name as who took it',
  [receipts.length, receipts[0].cajaId, receipts[0].cajaName, receipts[0].shiftId, receipts[0].takenByName, receipts[0].amount, receipts[0].method],
  [1, K1, 'Caja 1', S1, 'Caja 1', 140, 'cash']);
check('the strip counts it', await until(async () => /COBRADO EN ESTE TURNO \| \$140 \| Efectivo \$140 \| 1 pago/i.test(await words(caja)), { ms: 8000 }), (await words(caja)).slice(-220));

done = await charge(caja, 'Beto Ruiz', { amount: '50', method: 'Débito' });
check('a payment by debit goes in', /Cobrado \$50\.00/.test(done) && /Beto Ruiz · Débito/.test(done), done);
check('the strip splits what is in the drawer from the rest',
  await until(async () => /\$190 \| Efectivo \$140 \| Otros \$50 \| 2 pagos/i.test(await words(caja)), { ms: 8000 }), (await words(caja)).slice(-220));
check('the office sees what the shift has taken so far',
  await until(async () => /Cobrado en el turno \| \$190\.00 · 2 pagos/i.test(await panel.text()) && /Clientes que pagaron \| 2/i.test(await panel.text()), { ms: 12000 }),
  await panel.text());

// Something that is not money: it goes on the shift's journal.
await tile(caja, 'Cambiar comidas').click();
await pickPerson(caja, 'Carla Díaz');
await next(caja);
await sleep(420);
await flowOf(caja).locator('.postile--pick', { hasText: /^2/ }).click();
await until(async () => /Revisa/.test(await flowOf(caja).innerText()), { ms: 6000 });
await next(caja);
await until(async () => (await flowOf(caja).locator('.posdone').count()) > 0, { ms: 10000 });
await sleep(420);
await flowOf(caja).locator('.pos__next .posbtn').click();
await onTiles(caja);
same('Carla eats two a day now', (await read('clients/c3')).mealsPerDay, 2);
const line = await until(async () => (await read(`cajaShifts/${S1}`)).log.find((one) => one.k === 'meals'), { ms: 8000 });
check('the shift\'s journal has it, in the tile\'s own name', line?.what === 'Cambiar comidas' && /Carla Díaz/.test(line?.who || ''), JSON.stringify(line));
same('a payment is not written there: its receipt already says it',
  (await read(`cajaShifts/${S1}`)).log.filter((one) => one.k === 'charge').length, 0);
const moved = await until(async () => Object.values(await readAll('movements')).find((one) => one.clientId === 'c3'), { ms: 8000 });
same('and the office\'s Movimientos has it under the caja\'s name', moved?.by, 'Caja 1');

/* ================================================================================== */
section('Historial de pagos');

await tile(caja, 'Historial de pagos').click();
await pickPerson(caja, 'Ana López');
await next(caja);
check('her payments are listed', await until(async () => /Pagos de Ana/.test(await flowOf(caja).innerText())
  && (await flowOf(caja).locator('.posresults--paid .posperson').count()) === 1, { ms: 10000 }), await flowOf(caja).innerText());
text = (await flowOf(caja).innerText()).replace(/\s*\n\s*/g, ' | ');
check('with what she owes now, when she last paid, and the payment itself',
  /DEBE AHORA/i.test(text) && /ÚLTIMO PAGO/i.test(text) && /\$140\.00/.test(text) && /Efectivo/.test(text) && /cobró Caja 1/.test(text) && /R-\d{6}-/.test(text), text);
await shot(caja, 'c09-history');
let before = (await prints(caja)).length;
await flowOf(caja).locator('.posresults--paid .posperson').first().click();
check('tapping one prints it again, marked as a copy',
  await until(async () => (await prints(caja)).length > before && (await prints(caja)).slice(before).some((one) => /RECIBO DE PAGO/.test(one) && /COPIA/.test(one) && /ANA LÓPEZ|Ana López/i.test(one)), { ms: 8000 }),
  JSON.stringify((await prints(caja)).slice(before)).slice(0, 300));
await until(async () => /Listo/.test(await flowOf(caja).locator('.pos__next .posbtn').innerText()));
await next(caja);
check('«Listo» goes back to the tiles, with nothing to save', await onTiles(caja));
same('looking is not a movement: the journal has no line for it',
  (await read(`cajaShifts/${S1}`)).log.filter((one) => one.k === 'history').length, 0);

// Somebody who has never paid.
await tile(caja, 'Historial de pagos').click();
await pickPerson(caja, 'Fito Paz');
await next(caja);
check('somebody with no payments is told so', await until(async () => /Fito no tiene pagos registrados/.test(await flowOf(caja).innerText()), { ms: 10000 }),
  await flowOf(caja).innerText());
await next(caja);
await onTiles(caja);

/* ================================================================================== */
section('Locked for a break');

await caja.page.locator('.pos--home .pos__exit--who').click();
check('the keypad comes down over the counter', await until(() => says(caja, 'Bloqueada. Escribe el PIN para seguir'))
  && await says(caja, 'Turno abierto desde la'), await words(caja));
same('nothing of the counter can be reached under it',
  await caja.page.evaluate(() => {
    const at = (x, y) => !!document.elementFromPoint(x, y)?.closest('.pos.caja');
    return [at(300, 250), at(700, 400), at(1100, 600), at(60, 30)];
  }), [true, true, true, true]);
// …nor with the keyboard. Tab used to walk onto the buttons underneath, and the space bar pressed them:
// «Cerrar turno», «Cobrar», with the keypad on the screen and the PIN never asked for.
/** Whether everything of the counter is out of reach: its screen, and the page under it. */
const underCover = (app) => app.page.evaluate(() => [...document.querySelectorAll('body > .pos:not(.caja), #app')].map((el) => el.inert));
same('the counter under the keypad is inert: no key, no focus and no press reaches it', await underCover(caja), [true, true]);
const tabbed = [];
for (let i = 0; i < 14; i += 1) {
  await caja.page.keyboard.press('Tab');
  tabbed.push(await caja.page.evaluate(() => {
    const at = document.activeElement;
    if (at?.closest('.pos.caja--pin')) return 'keypad';
    // The keypad is drawn again whenever its shift has news — the lock itself being acknowledged, for one —
    // and the button that had the keyboard is replaced: for that instant nothing has it. The next Tab is
    // the keypad's again. What must never have it is anything else.
    return !at || at === document.body ? 'nothing' : 'elsewhere';
  }));
}
same('Tab never takes the keyboard onto the counter: it is on a button of the keypad or, for an instant, on nothing',
  tabbed.filter((one) => one === 'elsewhere'), []);
check('and it goes round the keypad\'s own buttons', tabbed.filter((one) => one === 'keypad').length >= 7, JSON.stringify(tabbed));
same('a button of the counter cannot take the keyboard',
  await caja.page.evaluate(() => {
    const under = document.querySelector('.pos--home .posinfo--end');
    under?.focus();
    return [!!under, document.activeElement === under];
  }), [true, false]);
// Pressed by a script, since nothing else can press them any more: the counter itself refuses.
await caja.page.evaluate(() => {
  document.querySelector('.pos--home .posinfo--end').click();
  document.querySelector('.pos--home .postile').click();
});
await sleep(600);
same('«Cerrar turno» and «Cobrar», pressed under the keypad, do nothing: no closing, no action, the shift as it was',
  [await caja.page.locator('.pos--flow').count(), await caja.page.locator('.pos.caja--pin').count(), (await read(`cajaShifts/${S1}`)).status],
  [0, 1, 'open']);
await caja.page.keyboard.press('Escape');
let now = await until(async () => { const found = await read(`cajaShifts/${S1}`); return found.lockedMs ? found : null; }, { ms: 8000 });
check('the shift stays open, and says it is locked', now?.status === 'open' && now.log.some((one) => one.k === 'lock'));
check('the office sees it locked', await until(async () => /Caja 1[^]*Bloqueada/.test(await panel.text()), { ms: 10000 }));
await shot(caja, 'c10-locked');

await caja.page.keyboard.type('9999');
check('a wrong PIN does not unlock it', await until(() => says(caja, 'Ese no es el PIN de esta caja')) && (await caja.page.locator('.pos.caja--pin').count()) === 1);
await caja.page.reload();
check('reloading the page does not unlock it either',
  await until(() => says(caja, 'Escribe el PIN'), { ms: 15000 }) && !(await says(caja, '¿Qué vas a hacer?')), await words(caja));
await caja.page.keyboard.type('2468');
check('the right PIN brings the counter back, on the same shift',
  await until(() => says(caja, '¿Qué vas a hacer?'), { ms: 20000 }) && await onTiles(caja)
  && await until(async () => /\$190 \| Efectivo \$140 \| Otros \$50 \| 2 pagos/i.test(await words(caja)), { ms: 10000 }), (await words(caja)).slice(-220));
same('and no second shift', Object.keys(await readAll('cajaShifts')).length, 1);
same('the counter is in reach again', await underCover(caja), [false, false]);

await caja.page.reload();
check('reloading an unlocked counter comes back to the counter, with no PIN asked',
  await until(() => says(caja, '¿Qué vas a hacer?'), { ms: 20000 }) && await onTiles(caja)
  && (await caja.page.locator('.pos.caja--pin').count()) === 0, await words(caja));

// The line that says «it came back» is written the instant the PIN is typed, and a page reloaded in that
// same instant never gets to write it down: the shift is left saying «locked», and the window comes back
// to its counter all the same. Left exactly so — while the page is away, as it is for the moment of a
// reload — the counter says it again by itself when it comes back.
await caja.page.goto('about:blank');
const leftLocked = await read(`cajaShifts/${S1}`);
await seed({
  [`cajaShifts/${S1}`]: {
    ...leftLocked,
    lockedMs: leftLocked.log.find((one) => one.k === 'lock').ms,
    log: leftLocked.log.filter((one) => one.k !== 'unlock'),
  },
});
check('(left so, the office sees that caja as locked)',
  await until(async () => /Caja 1[^]{0,200}Bloqueada/.test(await panel.text()), { ms: 10000 }), (await panel.text()).slice(0, 400));
await caja.page.goto(`${site.origin}/caja`);
check('a window that was open comes back to its caja, with no PIN asked — its shift saying «locked» or not',
  await onHome(caja) && (await caja.page.locator('.pos.caja--pin').count()) === 0, await words(caja));
await toCounter(caja);
await sleep(1000);
now = await until(async () => {
  const found = await read(`cajaShifts/${S1}`);
  return !('lockedMs' in found) && found.log.filter((one) => one.k === 'unlock').length === 1 ? found : null;
}, { ms: 12000, every: 500 });
check('and the counter puts its shift right: not locked any more, and the line that was lost is on its journal',
  !!now, JSON.stringify((await read(`cajaShifts/${S1}`)).log.map((one) => one.k)));
check('…so the office stops seeing that caja as locked',
  await until(async () => !/Caja 1[^]{0,200}Bloqueada/.test(await panel.text()), { ms: 10000 }), (await panel.text()).slice(0, 400));
same('with the counter still in reach, and no keypad over it',
  [await underCover(caja), await caja.page.locator('.pos.caja--pin').count()], [[false, false], 0]);

// A caja left alone for as long as the office said locks itself.
await seed({ [`cajaKeys/${K1}`]: { ...(await read(`cajaKeys/${K1}`)), autoLock: 1 } });
await sleep(500);
// The minute is counted from the last thing anybody did at it: a key, here and now.
await caja.page.keyboard.press('Shift');
const leftAt = Date.now();
check('left alone for the minute the office set, it locks by itself',
  await until(async () => (await caja.page.locator('.pos.caja--pin').count()) === 1, { ms: 100000, every: 1000 }),
  `${Math.round((Date.now() - leftAt) / 1000)} s`);
check('…not before the minute was up', Date.now() - leftAt >= 55000, `${Math.round((Date.now() - leftAt) / 1000)} s`);
await seed({ [`cajaKeys/${K1}`]: { ...(await read(`cajaKeys/${K1}`)), autoLock: 0 } });
await caja.page.keyboard.type('2468');
await until(() => says(caja, '¿Qué vas a hacer?'), { ms: 20000 });
await onTiles(caja);
now = await until(async () => {
  const found = await read(`cajaShifts/${S1}`);
  return found.log.filter((one) => one.k === 'unlock').length === 2 ? found : null;
}, { ms: 8000 }) || await read(`cajaShifts/${S1}`);
same('each lock and each return is on the journal — the one after a reload too',
  [now.log.filter((one) => one.k === 'lock').length, now.log.filter((one) => one.k === 'unlock').length, 'lockedMs' in now],
  [2, 2, false]);

/* ================================================================================== */
section('Cerrar turno');

before = (await prints(caja)).length;
await caja.page.locator('.pos--home .posinfo--end').click();
check('the first slide is what the shift came to', await until(async () => /El turno de Caja 1/.test(await flowOf(caja).innerText()), { ms: 8000 }));
same('while it is being closed the counter under it is out of reach, and the closing\'s own screens are not',
  await caja.page.evaluate(() => [document.querySelector('.pos--home').inert, document.querySelector('.pos--flow').inert]), [true, false]);
text = (await flowOf(caja).innerText()).replace(/\s*\n\s*/g, ' | ');
check('what came in and how, how many payments, how many clients paid',
  /COBRADO \| \$190\.00/i.test(text) && /EFECTIVO · 1 PAGO \| \$140\.00/i.test(text) && /DÉBITO · 1 PAGO \| \$50\.00/i.test(text)
  && /PAGOS \| 2/i.test(text) && /CLIENTES QUE PAGARON \| 2/i.test(text), text);
check('the other movements and the breaks', /OTROS MOVIMIENTOS \| 1/i.test(text) && /BLOQUEOS \| 2/i.test(text), text);
check('and what the drawer should hold, since nobody is asked to count it', /EFECTIVO QUE DEBE HABER \| \$140\.00/i.test(text), text);
await sleep(350);
await shot(caja, 'c11-close-review');
// Walking out leaves everything as it was.
await flowOf(caja).locator('.pos__exit').click();
check('walking out of it closes nothing', await onTiles(caja) && (await read(`cajaShifts/${S1}`)).status === 'open');

await caja.page.locator('.pos--home .posinfo--end').click();
await until(async () => /El turno de Caja 1/.test(await flowOf(caja).innerText()), { ms: 8000 });
await next(caja);
check('the last slide asks, and says it will print', await until(async () => /¿Cerrar el turno\?/.test(await flowOf(caja).innerText()))
  && /Cerrar turno e imprimir/.test(await flowOf(caja).locator('.pos__next .posbtn').innerText()));
await next(caja);
check('the shift is closed', await until(async () => /Turno cerrado/.test(await flowOf(caja).innerText()), { ms: 15000 }), await flowOf(caja).innerText());
text = (await flowOf(caja).innerText()).replace(/\s*\n\s*/g, ' | ');
check('the last screen says what it came to', /Caja 1 · \$190\.00 · 2 pagos · 2 clientes que pagaron/.test(text), text);
const corte = await until(async () => (await prints(caja)).slice(before).find((one) => /CORTE DE CAJA/.test(one)), { ms: 8000 });
check('the corte went to the printer by itself', !!corte, JSON.stringify((await prints(caja)).slice(before)).slice(0, 200));
const slip = String(corte || '').replace(/\s*\n\s*/g, ' | ');
check('the paper: whose shift', /EL AGUILA COCINA/.test(slip) && /Caja 1/.test(slip) && /ABRIO: \d\d:\d\d\s+CERRO: \d\d:\d\d/.test(slip) && /DURACION:/.test(slip), slip);
check('the paper: what came in, by how it was paid', /COBRADO \| \$190\.00/.test(slip) && /EFECTIVO \(1\) \| \$140\.00/.test(slip) && /DÉBITO \(1\) \| \$50\.00/.test(slip), slip);
check('the paper: the count of payments and of clients that paid', /PAGOS \| 2/.test(slip) && /CLIENTES QUE PAGARON \| 2/.test(slip), slip);
check('the paper: what the drawer should hold', /EFECTIVO COBRADO \| \$140\.00/.test(slip) && /DEBE HABER \| \$140\.00/.test(slip) && !/SE CONTO/.test(slip), slip);
check('the paper: every payment, with its folio', /PAGOS DEL TURNO/.test(slip) && /ANA LÓPEZ \| \$140\.00 EFE/.test(slip) && /BETO RUIZ \| \$50\.00 DÉB/.test(slip)
  && (slip.match(/R-\d{6}-\w{4}/g) || []).length === 2, slip);
check('the paper: everything else that was done, and the breaks',
  /OTROS MOVIMIENTOS \(1\)/.test(slip) && /CAMBIAR COMIDAS/.test(slip) && /Carla Díaz/.test(slip) && /BLOQUEOS: 2/.test(slip), slip);
check('the paper: where the two who hand over the drawer sign', /ENTREGA/.test(slip) && /RECIBE/.test(slip), slip);
await sleep(350);
await shot(caja, 'c12-closed');

before = (await prints(caja)).length;
await flowOf(caja).getByRole('button', { name: 'Imprimir el reporte otra vez' }).click();
check('it can be printed again from there, as a copy',
  await until(async () => (await prints(caja)).slice(before).some((one) => /CORTE DE CAJA/.test(one) && /COPIA/.test(one)), { ms: 8000 }));
await sleep(420);
await flowOf(caja).locator('.pos__next .posbtn').click();
check('and the caja is back at its keypad, saying the shift was closed',
  await until(() => says(caja, 'se cerró el turno'), { ms: 8000 }) && await says(caja, 'Escribe el PIN para empezar el turno'), await words(caja));
now = await read(`cajaShifts/${S1}`);
same('the shift, as it was closed: its figures kept on it',
  [now.status, now.closedBy, now.counted, now.totals.collected, now.totals.cash, now.totals.other, now.totals.payments, now.totals.clients,
    now.totals.actions, now.totals.breaks, now.totals.expected, now.totals.difference, now.log[now.log.length - 1].k],
  ['closed', 'caja', null, 190, 140, 50, 2, 2, 1, 2, 140, null, 'close']);
same('a closed shift is a record: the computer cannot write on it again',
  await asks(caja, { set: `cajaShifts/${S1}`, data: { status: 'open' } }), 'permission-denied');

// A closed caja is closed for the keyboard too: the counter is still drawn under the keypad, and out of reach.
same('with the shift closed, the counter under the keypad is inert', await underCover(caja), [true, true]);
await caja.page.evaluate(() => { for (const tile of document.querySelectorAll('.pos--home .postile')) tile.click(); });
await sleep(500);
same('and none of its tiles starts anything', [await caja.page.locator('.pos--flow').count(), await caja.page.locator('.pos.caja--pin').count()], [0, 1]);

before = (await prints(caja)).length;
await caja.page.getByRole('button', { name: 'Imprimir otra vez el último corte' }).click();
check('the keypad offers the last corte again', await until(async () => (await prints(caja)).slice(before).some((one) => /CORTE DE CAJA/.test(one) && /COPIA/.test(one) && /\$190\.00/.test(one)), { ms: 10000 }));
await shot(caja, 'c13-after-close');

/* ================================================================================== */
section('The office reads the corte');

check('the corte is in the office\'s list', await until(async () => /Caja 1 · [^|]+\| [^|]*2 pagos · 2 clientes que pagaron/.test(await panel.text())
  && /\$190\.00/.test(await panel.text()), { ms: 12000 }), await panel.text());
check('and the caja shows as closed', await until(async () => /Caja 1[^]*?Cerrada/.test(await panel.text()), { ms: 8000 }));
await panel.page.locator('.item', { hasText: '2 clientes que pagaron' }).first().click();
check('opening it shows the whole report', await until(async () => /Clientes que pagaron/i.test(await panel.sheet().innerText())
  && /Ana López/.test(await panel.sheet().innerText()), { ms: 10000 }), await panel.sheet().innerText());
text = (await panel.sheet().innerText()).replace(/\s*\n\s*/g, ' | ');
check('figures, every payment and the other movements',
  /Cobrado \| \$190\.00/i.test(text) && /Pagos \| 2/i.test(text) && /Clientes que pagaron \| 2/i.test(text)
  && /Ana López/.test(text) && /Beto Ruiz/.test(text) && /Cambiar comidas/.test(text) && /Carla Díaz/.test(text), text);
await shot(panel, 'c14-office-corte');
before = (await prints(panel)).length;
await panel.sheet().getByRole('button', { name: 'Imprimir el corte' }).click();
check('and it prints from the office too', await until(async () => (await prints(panel)).slice(before).some((one) => /CORTE DE CAJA/.test(one) && /CLIENTES QUE PAGARON/.test(one)), { ms: 8000 }));
await panel.sheet().locator('.sheet__head button').click();
await until(async () => !(await panel.sheet().count()));

/* ================================================================================== */
section('The next shift, and the office closing one that was left open');

await typePin(caja, '2468');
check('the PIN opens a new shift, on Inicio — the counter that was under the keypad is not where it starts',
  await onHome(caja) && await until(async () => /\$0\.00 \| Cobrado en este turno/i.test(await words(caja)), { ms: 8000 }), await words(caja));
check('and its counter starts from nothing', await toCounter(caja)
  && await until(async () => /COBRADO EN ESTE TURNO \| \$0/i.test(await words(caja)), { ms: 8000 }), (await words(caja)).slice(-200));
const S2 = await until(async () => Object.keys(await readAll('cajaShifts')).find((id) => id !== S1), { ms: 8000 });
shifts = await readAll('cajaShifts');
same('a second one, with nothing in it: the first is not reopened', [Object.keys(shifts).length, shifts[S2].status, shifts[S1].status], [2, 'open', 'closed']);
done = await charge(caja, 'Dani Soto', { amount: '75' });
same('its money is its own', Object.values(await readAll('receipts')).filter((one) => one.shiftId === S2).map((one) => one.amount), [75]);

await until(async () => /Caja 1[^]*?Turno abierto/.test(await panel.text()), { ms: 10000 });
await panel.page.locator('.cj-card', { hasText: 'Caja 1' }).getByRole('button', { name: 'Ver el turno' }).click();
check('the office opens the shift that is running', await until(async () => /Dani Soto/.test(await panel.sheet().innerText()), { ms: 10000 }), await panel.sheet().innerText());
await panel.sheet().getByRole('button', { name: 'Cerrar este turno desde aquí' }).click();
await panel.page.getByRole('button', { name: 'Sí, cerrarlo' }).click();
check('and closes it from there', await until(async () => (await read(`cajaShifts/${S2}`)).status === 'closed', { ms: 10000 }));
now = await read(`cajaShifts/${S2}`);
same('closed by the office, with what it had taken and no cash counted',
  [now.closedBy, now.closedByName, now.counted, now.totals.collected, now.totals.payments, now.totals.clients], ['office', ADMIN.name, null, 75, 1, 1]);
check('the caja is sent back to its keypad, and told why',
  await until(() => says(caja, 'La oficina cerró este turno'), { ms: 12000 }) && (await caja.page.locator('.pos.caja--pin').count()) === 1, await words(caja));
await until(async () => !(await panel.sheet().count()));

/* ================================================================================== */
section('A second computer: float, a tile switched off, and a blind count');

const second = await open(site, { path: '/caja', viewport: DESK, gps: null, init: [fakePrinter] });
await atDoor(second, ADMIN.email, ADMIN.password);
await until(async () => (await second.page.locator('.caja--setup .postile--pick').count()) === 2, { ms: 15000 });
text = await words(second);
check('the setup says Caja 1 is already on a computer, and Caja 2 is free',
  /Caja 1 \| Ya está en otra computadora: se pasa a esta \| Caja 2 \| Libre/.test(text), text);
await second.page.locator('.caja--setup .postile--pick', { hasText: 'Caja 2' }).click();
await second.page.getByRole('button', { name: /Sí, es Caja 2/ }).click();
check('it becomes Caja 2', await until(async () => (await second.page.locator('.cajapin__name').count()) === 1
  && (await second.page.locator('.cajapin__name').innerText()) === 'Caja 2', { ms: 20000 }), await words(second));
const CAJA2 = await signedInAs(second);
check('five dots for a PIN of five', await until(async () => (await second.page.locator('.cajapin__dot').count()) === 5, { ms: 8000 }));
await second.page.keyboard.type('2468');
check('Caja 1\'s PIN does not open Caja 2', (await second.page.locator('.pos--home').count()) === 0 && (await second.page.locator('.cajapin__dot.is-on').count()) === 4);
await second.page.keyboard.press('Escape');
await second.page.keyboard.type('13579');
check('its own PIN asks what the drawer starts with', await until(() => says(second, '¿Con cuánto dinero empieza la caja?'), { ms: 12000 }), await words(second));
await shot(second, 'c15-float');
for (const digit of '200') await second.page.locator('.caja--float .poskeys .poskey', { hasText: new RegExp(`^${digit}$`) }).click();
await second.page.getByRole('button', { name: 'Abrir turno' }).click();
check('and opens with it', await onHome(second) && await says(second, 'Turno abierto · Caja 2'), await words(second));
text = await words(second);
check('this caja\'s drawer is counted at closing: its Inicio does not say what it should hold',
  /EFECTIVO EN EL CAJÓN \| Se cuenta al cerrar/i.test(text) && !/Efectivo que debe haber/i.test(text) && !/Fondo de/i.test(text), text);
check('its counter', await toCounter(second) && await says(second, '¿Qué vas a hacer?'));
const S3 = await until(async () => Object.entries(await readAll('cajaShifts')).find(([, one]) => one.cajaId === K2)?.[0], { ms: 8000 });
same('the shift keeps the float', [(await read(`cajaShifts/${S3}`)).float, (await read(`cajaShifts/${S3}`)).cajaName], [200, 'Caja 2']);
await until(async () => /6 clientes/.test(await words(second)), { ms: 12000 });
text = await words(second);
check('Corregir saldo is not on this caja\'s screen; the rest is', !text.includes('Corregir saldo') && text.includes('Agregar deuda') && text.includes('Historial de pagos'), text);
same('twelve tiles', await second.page.locator('.pos--home .postile').count(), 12);
check('its takings start at nothing: Caja 1\'s money is not here', /COBRADO EN ESTE TURNO \| \$0/i.test(text), text.slice(-200));
await shot(second, 'c16-caja2');

done = await charge(second, 'Eva Mora', { amount: '100' });
check('it takes a payment', /Cobrado \$100\.00/.test(done), done);
same('on its own caja and shift', Object.values(await readAll('receipts')).filter((one) => one.shiftId === S3).map((one) => [one.cajaName, one.takenByName, one.amount]),
  [['Caja 2', 'Caja 2', 100]]);
same('it cannot put a payment on Caja 1',
  await asks(second, { set: 'receipts/forged', data: { clientId: 'c1', amount: 5, cajaId: K1, shiftId: S1 } }), 'permission-denied');
same('nor read Caja 1\'s shifts', await asks(second, { get: `cajaShifts/${S1}` }), 'permission-denied');

before = (await prints(second)).length;
await second.page.locator('.pos--home .posinfo--end').click();
await until(async () => /El turno de Caja 2/.test(await flowOf(second).innerText()), { ms: 8000 });
text = (await flowOf(second).innerText()).replace(/\s*\n\s*/g, ' | ');
check('with a count to come, the first slide does not say what the drawer should hold',
  /COBRADO \| \$100\.00/i.test(text) && !/DEBE HABER/i.test(text) && !/\$300/.test(text) && /Contar el efectivo/.test(text), text);
await next(second);
check('it asks for the cash in the drawer', await until(async () => /¿Cuánto efectivo hay en la caja\?/.test(await flowOf(second).innerText()), { ms: 6000 }));
text = await flowOf(second).innerText();
check('without saying how much there should be', !/300/.test(text) && !/200/.test(text), text);
same('and nothing typed is not a count: it cannot go on', await flowOf(second).locator('.pos__next .posbtn').isDisabled(), true);
await typeMoney(second, '295');
await next(second);
await until(async () => /¿Cerrar el turno\?/.test(await flowOf(second).innerText()), { ms: 6000 });
text = (await flowOf(second).innerText()).replace(/\s*\n\s*/g, ' | ');
check('the confirmation repeats the count, still not the difference', /EFECTIVO CONTADO \| \$295\.00/i.test(text) && !/Faltan/.test(text) && !/300/.test(text), text);
await next(second);
check('closed: and now it says five are missing', await until(async () => /Faltan \$5\.00/.test(await flowOf(second).innerText()), { ms: 15000 }), await flowOf(second).innerText());
const corte2 = String(await until(async () => (await prints(second)).slice(before).find((one) => /CORTE DE CAJA/.test(one)), { ms: 8000 }) || '').replace(/\s*\n\s*/g, ' | ');
check('the paper has the float, what should be there, what was counted and what is missing',
  /FONDO INICIAL \| \$200\.00/.test(corte2) && /EFECTIVO COBRADO \| \$100\.00/.test(corte2) && /DEBE HABER \| \$300\.00/.test(corte2)
  && /SE CONTO \| \$295\.00/.test(corte2) && /FALTAN \| \$5\.00/.test(corte2), corte2);
now = await read(`cajaShifts/${S3}`);
same('and so does the shift', [now.status, now.counted, now.totals.expected, now.totals.difference, now.totals.clients], ['closed', 295, 300, -5, 1]);
await sleep(420);
await flowOf(second).locator('.pos__next .posbtn').click();
await until(() => says(second, 'se cerró el turno'), { ms: 8000 });
check('the office\'s list says it at a glance', await until(async () => /Caja 2 · [^]*?Faltan \$5\.00/.test(await panel.text()), { ms: 12000 }), await panel.text());
await shot(panel, 'c17-office-cortes');

/* ================================================================================== */
section('A payment cancelled after its shift was closed');

const paid = Object.entries(await readAll('receipts')).find(([, one]) => one.shiftId === S1 && one.amount === 50);
await panel.page.evaluate(async ([id]) => {
  const { voidReceipt } = await import('/js/data/invoices.js');
  const { getReceipt } = await import('/js/data/receipts.js');
  await voidReceipt(await getReceipt(id), { uid: null, name: 'Alan Oficina' });
}, paid);
const back = await until(async () => Object.values(await readAll('receipts')).find((one) => one.reversalOf === paid[0]), { ms: 10000 });
same('the cancellation carries the caja and the shift of the payment it cancels', [back?.amount, back?.cajaId, back?.shiftId, back?.takenByName], [-50, K1, S1, 'Alan Oficina']);
same('what the shift printed stays what it printed', (await read(`cajaShifts/${S1}`)).totals.collected, 190);
await panel.page.locator('.item', { hasText: '2 clientes que pagaron' }).first().click();
check('the corte, opened now, says a payment was cancelled since', await until(async () => /después de cerrado se canceló un pago/.test(await panel.sheet().innerText()), { ms: 10000 }),
  await panel.sheet().innerText());
text = (await panel.sheet().innerText()).replace(/\s*\n\s*/g, ' | ');
check('and counts what stands: one payment, one client, the cancelled one marked',
  /Cobrado \| \$140\.00/i.test(text) && /Clientes que pagaron \| 1/i.test(text) && /Pagos cancelados \| 1 · −\$50\.00/i.test(text) && /Beto Ruiz[^]*?Cancelado/.test(text), text);
await panel.sheet().locator('.sheet__head button').click();
await until(async () => !(await panel.sheet().count()));

/* ================================================================================== */
section('The office changes a caja, and cuts a computer off');

// A new PIN reaches the computer at once.
await panel.page.locator('.cj-card', { hasText: 'Caja 1' }).getByRole('button', { name: 'Editar' }).click();
form = panel.sheet();
same('the form opens with what the caja has', [await form.locator('input').nth(0).inputValue(), await form.locator('input').nth(1).inputValue()], ['Caja 1', '2468']);
await form.locator('input').nth(0).fill('Caja Uno');
await form.locator('input').nth(1).fill('8642');
await form.getByRole('button', { name: 'Guardar', exact: true }).click();
check('the office renames it and changes its PIN', await until(async () => (await read(`cajas/${K1}`)).pin === '8642', { ms: 8000 }));
same('the computer\'s entry and key follow', [(await read(`cajaAccounts/${CAJA1}`)).cajaName, (await read(`cajaKeys/${K1}`)).check, (await read(`cajaKeys/${K1}`)).name],
  ['Caja Uno', cajaCheck(K1, '8642'), 'Caja Uno']);
check('the keypad shows the new name without anybody touching it',
  await until(async () => (await caja.page.locator('.cajapin__name').innerText()) === 'Caja Uno', { ms: 10000 }));
await caja.page.keyboard.type('2468');
check('the old PIN no longer opens it', await until(() => says(caja, 'Ese no es el PIN de esta caja')) && (await caja.page.locator('.pos.caja--pin').count()) === 1);
await caja.page.keyboard.type('8642');
check('the new one does, and the caja carries its new name', await onHome(caja) && await says(caja, 'Turno abierto · Caja Uno')
  && await toCounter(caja) && await until(async () => /Caja Uno \| BLOQUEAR/i.test(await words(caja)), { ms: 8000 }), (await words(caja)).slice(0, 160));
await until(async () => !(await panel.sheet().count()));

// Switched off in the office, with the counter open.
await seed({ [`cajaKeys/${K1}`]: { ...(await read(`cajaKeys/${K1}`)), active: false } });
check('a caja switched off in the office locks, and says why',
  await until(() => says(caja, 'Esta caja está desactivada'), { ms: 12000 }) && (await caja.page.locator('.cajapin__keys .poskey:disabled').count()) === 12, await words(caja));
await seed({ [`cajaKeys/${K1}`]: { ...(await read(`cajaKeys/${K1}`)), active: true } });
check('switched back on, it asks for the PIN again', await until(() => says(caja, 'Bloqueada. Escribe el PIN para seguir'), { ms: 12000 }));
await caja.page.keyboard.type('8642');
await until(() => says(caja, '¿Qué vas a hacer?'), { ms: 20000 });
await onTiles(caja);

// The computer of Caja 2 is taken off.
await panel.page.locator('.cj-card', { hasText: 'Caja 2' }).getByRole('button', { name: 'Editar' }).click();
await panel.sheet().getByRole('button', { name: 'Quitar su computadora' }).click();
await panel.page.getByRole('button', { name: 'Sí, quitarla' }).click();
check('the office takes Caja 2\'s computer off', await until(async () => (await read(`cajaAccounts/${CAJA2}`)) === null && (await read(`cajas/${K2}`)).device === null, { ms: 10000 }));
await second.page.reload();
check('that computer is back at the door, and told why',
  await until(() => says(second, 'Esta computadora ya no es una caja'), { ms: 20000 }) && await says(second, 'Activa esta caja'), await words(second));
same('with nobody signed in', await signedInAs(second), '');
same('and nothing kept of what it was', await second.page.evaluate(() => [localStorage.getItem('aguila.caja.equipo'), localStorage.getItem('aguila.caja.ultimo-corte')]), [null, null]);
await second.page.goto(`${site.origin}/`);
check('opening the panel\'s address there now gets the ordinary sign-in', await until(async () => (await second.text()).includes('Panel de la cocina'), { ms: 15000 }), await second.text());
await until(async () => !(await panel.sheet().count()));

// Caja 1's computer, cut off while its counter is open.
await panel.page.locator('.cj-card', { hasText: 'Caja Uno' }).getByRole('button', { name: 'Editar' }).click();
await panel.sheet().getByRole('button', { name: 'Quitar su computadora' }).click();
await panel.page.getByRole('button', { name: 'Sí, quitarla' }).click();
await until(async () => (await read(`cajaAccounts/${CAJA1}`)) === null, { ms: 10000 });
// It finds out the next time something happens at it — here, its other screen
// — and at the latest a couple of minutes on.
await sleep(21000);
await caja.page.evaluate(() => { location.hash = '#/programador'; });
check('a caja cut off with its counter open loses it, and is back at the door',
  await until(() => says(caja, 'Esta computadora ya no es una caja'), { ms: 30000 }) && (await caja.page.locator('.pos--home').count()) === 0, await words(caja));
same('nothing of the counter is left on the page', await caja.page.evaluate(async () => (await import('/js/data/store.js')).store.clients.length), 0);
same('and its account opens nothing any more', await asks(caja, { list: 'clients' }), 'permission-denied');

/* ================================================================================== */
section('An office computer that opens the caja\'s address');

const desk = await open(site, { path: '/', viewport: DESK, gps: null });
await panelIn(desk);
await desk.page.goto(`${site.origin}/caja`);
check('with the office open on that computer, the caja\'s address is still only its door',
  await until(() => says(desk, 'Activa esta caja'), { ms: 15000 }) && !(await says(desk, '¿Qué caja es esta computadora?')), await words(desk));
same('and the office\'s sign-in on that computer is left as it was', await signedInAs(desk), ADMIN.email);
await atDoor(desk, ADMIN.email, ADMIN.password);
check('signing in at the door gets «¿Qué caja es esta computadora?»', await until(() => says(desk, '¿Qué caja es esta computadora?'), { ms: 15000 }), await words(desk));
await desk.page.getByRole('button', { name: 'Cancelar y salir' }).click();
check('«Cancelar y salir» goes back to the door', await until(() => says(desk, 'Activa esta caja'), { ms: 10000 }));
await desk.page.goto(`${site.origin}/`);
check('and the panel on that computer is as it was', await until(async () => (await desk.text()).includes('Inicio'), { ms: 15000 }) && (await signedInAs(desk)) === ADMIN.email);
await desk.close();

/* ================================================================================== */
section('In English');

const english = await open(site, { path: '/caja', viewport: DESK, gps: null, lang: 'en', init: [fakePrinter] });
check('the door', await until(() => says(english, 'Set up this till'), { ms: 15000 }), await words(english));
await english.page.locator('#caja-email').fill(ADMIN.email);
await english.page.locator('#caja-pass').fill(ADMIN.password);
await english.page.locator('.caja--door button[type="submit"]').click();
check('the setup', await until(() => says(english, 'Which till is this computer?'), { ms: 15000 }), await words(english));
await english.page.locator('.caja--setup .postile--pick', { hasText: 'Caja 2' }).click();
await english.page.getByRole('button', { name: /Yes, it is Caja 2/ }).click();
check('the keypad', await until(() => says(english, 'Type the PIN to start the shift'), { ms: 20000 }), await words(english));
await english.page.keyboard.type('13579');
check('the float', await until(() => says(english, 'How much money does the till start with?'), { ms: 12000 }), await words(english));
await english.page.getByRole('button', { name: 'Open shift' }).click();
check('its Inicio', await onHome(english) && await says(english, 'Shift open · Caja 2') && await says(english, 'Quick action'), await words(english));
check('the counter', await toCounter(english) && await says(english, 'What would you like to do?'));
await until(async () => /6 clients/.test(await words(english)), { ms: 12000 });
text = await words(english);
check('its tiles and buttons', ['Collect', 'Payment history', 'Close shift', 'Caja 2 | LOCK', 'COLLECTED THIS SHIFT'].every((word) => text.toLowerCase().includes(word.toLowerCase())), text);
await shot(english, 'c18-english');
const leftover = await english.page.evaluate(() => [...(globalThis.__i18nMissing || [])]);
same('nothing on the way was left in Spanish', leftover, []);
await english.close();

/* ================================================================================== */
section('With the rules of the version before: nothing breaks, and it says what is missing');

same('no caja screen threw', [...caja.errors, ...second.errors], []);
await caja.close();
await second.close();
await startDatabase({ rulesFile: path.join(HERE, 'fixtures/rules-v93.rules'), keep: true });
await panel.page.goto(`${site.origin}/#/`);
await panel.page.reload();
await until(async () => (await panel.text()).includes('Inicio'), { ms: 15000 });
await panel.page.goto(`${site.origin}/#/cajas`);
check('the office\'s screen says the rules are to be published, and how',
  await until(() => panel.says('Falta un paso: publicar las reglas nuevas en Firebase'), { ms: 15000 }) && await panel.says('Copiar las reglas'), await panel.text());
check('the rest of the panel is as it was', await (async () => {
  await panel.page.goto(`${site.origin}/#/clients`);
  return until(() => panel.says('Ana López'), { ms: 12000 });
})());
const late = await open(site, { path: '/caja', viewport: DESK, gps: null });
await atDoor(late, ADMIN.email, ADMIN.password);
check('at a caja\'s door the office is told the same', await until(() => says(late, 'publicar las reglas nuevas'), { ms: 15000 }), await words(late));
await late.close();

same('no screen threw', [...panel.errors], []);

await panel.close();
await closeBrowser();
await site.close();
await stopDatabase();
process.exit(tally());
