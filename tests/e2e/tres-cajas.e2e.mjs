/**
 * Three cajas, three computers, six-digit PINs: the store as it is set up.
 *
 * The office registers «Caja 1», «Caja 2» and «Caja Rápida», and the people
 * who work them, each with a PIN of six digits of their own. Then, at each of
 * three computers, the manager opens the caja's address, signs in with the
 * office's account and presses the caja that computer is going to be. From
 * then on each computer is that caja and nothing else: it opens with the PIN
 * of whoever works it that day — or with the caja's own — and what is done at
 * it carries that person's name, down to the printed corte.
 *
 *   tests/e2e/run.sh tres-cajas.e2e.mjs
 */

import {
  startDatabase, stopDatabase, seed, read, readAll, account, startSite, open, closeBrowser,
  check, same, section, tally, until, sleep,
} from './harness.mjs';
import { ADMIN, baseSeed } from './seeds.mjs';
import { cajaCheck, isCajaEmail } from '../../js/lib/caja.js';

const SHOTS = process.env.SHOTS || '';
const shot = async (app, name) => { if (SHOTS) await app.page.screenshot({ path: `${SHOTS}/${name}.png` }); };
const DESK = { width: 1366, height: 768 };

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
const prints = (app) => app.page.evaluate(() => window.__prints || []);
const signedInAs = (app) => app.page.evaluate(async () => (await import('/js/firebase.js')).auth.currentUser?.email || '');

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
/** The keypad's tick: «this is the whole number». */
const tick = (app) => app.page.locator('.cajapin__keys .poskey--go').click();
/** Who the counter's bar says is at it, and what is under the name — as written, whatever the stylesheet does to its capitals. */
const onTheBar = async (app) => (await app.page.locator('.pos--home .pos__exit--who').evaluate((el) =>
  [...el.querySelectorAll('strong, em')].map((one) => one.textContent.trim()).join(' | ')));
const dots = (app) => app.page.locator('.cajapin__dots .cajapin__dot').count();
const litDots = (app) => app.page.locator('.cajapin__dots .cajapin__dot.is-on').count();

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
/**
 * The counter is on the screen. A PIN that starts somebody's work lands on
 * the caja's own Inicio — its five places are tests/e2e/menus.e2e.mjs — and
 * the counter is one press from there («Acción rápida»); a PIN that ends a
 * break comes straight back to it.
 */
async function atCounter(app) {
  // One look, and by the address as much as by what is drawn. Three questions asked one after another
  // could be answered either side of a change of screen: «no keypad», and then a counter that was the
  // one of the shift before, a moment from being left for Inicio.
  const where = await until(() => app.page.evaluate(() => {
    if (document.querySelector('.pos.caja')) return '';
    const at = (location.hash.slice(1) || '/').split('?')[0];
    if (at === '/rapido') return document.querySelector('.pos--home .postile') ? 'counter' : '';
    return document.getElementById('caja-quick') ? 'home' : '';
  }), { ms: 20000 });
  if (where === 'home') await app.page.locator('#caja-quick').click();
  return (await until(() => says(app, '¿Qué vas a hacer?'), { ms: 20000 })) && onTiles(app);
}

/**
 * Looks at what the keypad uncovers, in the instant it leaves the page — not a moment later, when
 * whatever was going to be drawn has been. Read afterwards with `uncovered`.
 */
const watchKeypadLeave = (app) => app.page.evaluate(() => {
  window.__uncovered = null;
  new MutationObserver((_changes, watcher) => {
    if (document.querySelector('.pos.caja')) return;
    watcher.disconnect();
    window.__uncovered = {
      address: location.hash,
      inicio: !!document.getElementById('caja-quick'),
      counter: !!document.querySelector('.pos--home'),
    };
  }).observe(document.body, { childList: true });
});
const uncovered = (app) => app.page.evaluate(() => window.__uncovered);

/** Cobrar: who and how much, in cash. Returns the done screen's words. */
async function charge(app, name, amount) {
  await tile(app, 'Cobrar').click();
  await pickPerson(app, name);
  await next(app);
  await until(async () => (await flowOf(app).locator('.posmoney').count()) > 0, { ms: 10000 });
  await typeMoney(app, amount);
  await next(app);
  await sleep(420);
  await flowOf(app).locator('.postile--pick', { hasText: 'Efectivo' }).click();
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
const site = await startSite();

/** The three, as the store has them: name and the six digits that open each. */
const STORE = [
  { name: 'Caja 1', pin: '410726' },
  { name: 'Caja 2', pin: '583914' },
  { name: 'Caja Rápida', pin: '906235' },
];

/* ================================================================================== */
section('The office registers the three cajas, each with a PIN of six digits');

const panel = await open(site, { path: '/', viewport: DESK, gps: null, init: [fakePrinter] });
check('the office signs in', await panelIn(panel));
await panel.page.goto(`${site.origin}/#/cajas`);
await until(() => panel.says('Todavía no hay cajas'), { ms: 12000 });

for (const [at, one] of STORE.entries()) {
  await until(async () => !(await panel.sheet().count()));
  await panel.page.getByRole('button', { name: at === 0 ? 'Registrar la primera caja' : 'Nueva caja' }).click();
  const form = panel.sheet();
  await form.locator('input').nth(0).fill(one.name);
  await form.locator('input').nth(1).fill(one.pin);
  same(`${one.name}: the PIN box takes all six digits`, await form.locator('input').nth(1).inputValue(), one.pin);
  await form.getByRole('button', { name: 'Registrar la caja' }).click();
  one.id = await until(async () => {
    const all = await readAll('cajas');
    return Object.keys(all).find((id) => all[id].name === one.name);
  }, { ms: 10000 });
  check(`${one.name} is registered`, !!one.id, JSON.stringify(await panel.toasts()));
  const stored = one.id ? await read(`cajas/${one.id}`) : {};
  const key = one.id ? await read(`cajaKeys/${one.id}`) : {};
  same(`${one.name}: its record has the six digits, and its computer's key only a scramble of them`,
    [stored.pin, stored.active, stored.device, key.len, key.check, 'pin' in key],
    [one.pin, true, null, 6, cajaCheck(one.id, one.pin), false]);
}
await until(async () => !(await panel.sheet().count()));
let text = await panel.text();
check('the three are listed, by name, none on a computer yet',
  /Caja 1[^]*Caja 2[^]*Caja Rápida/.test(text) && (text.match(/Sin computadora/g) || []).length === 3, text.slice(0, 900));
check('a PIN of six digits is shown as six dots until it is asked for',
  (text.match(/••••••/g) || []).length === 3 && !STORE.some((one) => text.includes(one.pin)), text.slice(0, 900));
await shot(panel, 't01-office-three');

/* ================================================================================== */
section('The office registers who works them, each with six digits of their own');

/** The people of the cajas: who, their six digits, and which cajas they open (none named: all). */
const PEOPLE = {
  maria: { name: 'María Pérez', pin: '246810', only: null },
  ana: { name: 'Ana Gómez', pin: '135790', only: null },
  luis: { name: 'Luis Rápido', pin: '864209', only: 'Caja Rápida' },
};
const peopleNow = async () => Object.entries(await readAll('packers')).map(([id, one]) => ({ id, ...one }));
const keyOf = (one) => read(`cajaKeys/${one.id}`);

text = await panel.text();
check('the screen has a place for them, empty, and says what a PIN of their own is for',
  /Cajeros · 0/i.test(text) && text.includes('Todavía nadie tiene su propio PIN para las cajas')
  && text.includes('lleva su nombre'), text.slice(0, 1400));
check('the kitchen\'s users are offered, as people who do not work the cajas yet', text.includes('Usuarios de la cocina que no cobran · 2'), text.slice(0, 1400));

/** Fills «Nuevo cajero» and presses the button; the sheet is left as it ends up. */
async function newCashier(one) {
  await until(async () => !(await panel.sheet().count()));
  await panel.page.getByRole('button', { name: 'Nuevo cajero' }).click();
  const form = panel.sheet();
  await form.locator('input').nth(0).fill(one.name);
  await form.locator('input').nth(1).fill(one.pin);
  if (one.only) {
    await form.locator('label.switch', { hasText: 'Abre todas las cajas' }).click();
    await form.locator('label.switch', { hasText: one.only }).click();
  }
  await form.getByRole('button', { name: 'Crear cajero' }).click();
  return form;
}
const closeSheet = async () => {
  await panel.page.keyboard.press('Escape');
  await until(async () => !(await panel.sheet().count()));
};
const refused = async (words) => until(async () => (await panel.toasts()).some((one) => one.includes(words)), { ms: 8000 });

const before = (await peopleNow()).length;
await newCashier({ name: 'Nadie', pin: '123' });
check('a PIN of three digits is not taken', await refused('El PIN debe tener al menos 4 dígitos'), JSON.stringify(await panel.toasts()));
await closeSheet();
await newCashier({ name: 'Nadie', pin: STORE[0].pin });
check('nor one that is a caja\'s own number: each person has theirs', await refused('Ese PIN es el de Caja 1'), JSON.stringify(await panel.toasts()));
await closeSheet();
same('and nobody was written', (await peopleNow()).length, before);

for (const one of Object.values(PEOPLE)) {
  await newCashier(one);
  const made = await until(async () => (await peopleNow()).find((each) => each.name === one.name && each.caja?.enabled), { ms: 10000 });
  check(`${one.name} is registered`, !!made, JSON.stringify(await panel.toasts()));
  one.id = made?.id;
  same(`${one.name}: the six digits, the cajas they open, and nothing of the kitchen's menu`,
    [made?.pin, made?.active, made?.caja?.cajaIds, Object.values(made?.can || { x: true }).some(Boolean)],
    [one.pin, true, one.only ? [STORE.find((caja) => caja.name === one.only).id] : [], false]);
}
await until(async () => !(await panel.sheet().count()));

await newCashier({ name: 'Otra María', pin: PEOPLE.maria.pin });
check('two people cannot have the same PIN', await refused('Ese PIN ya lo usa María Pérez'), JSON.stringify(await panel.toasts()));
await closeSheet();

// What each computer is going to be given: who opens it, by a scramble of their number for that caja.
for (const caja of STORE) {
  const want = Object.values(PEOPLE).filter((one) => !one.only || one.only === caja.name)
    .sort((a, b) => a.name.localeCompare(b.name, 'es'))
    .map((one) => [one.id, one.name, cajaCheck(caja.id, one.pin), 6]);
  const key = await until(async () => {
    const found = await keyOf(caja);
    return (found.people || []).length === want.length ? found : null;
  }, { ms: 10000 }) || await keyOf(caja);
  same(`${caja.name}: its key names who opens it, each by a scramble of their six digits`,
    (key.people || []).map((one) => [one.id, one.name, one.check, one.len]), want);
  check(`${caja.name}: and holds nobody's number — not theirs, not its own`,
    !Object.values(PEOPLE).some((one) => JSON.stringify(key).includes(one.pin)) && !JSON.stringify(key).includes(caja.pin)
    && key.check === cajaCheck(caja.id, caja.pin) && key.len === 6, JSON.stringify(key).slice(0, 300));
}
text = await panel.text();
check('the three are listed with what they open',
  /Cajeros · 3/i.test(text) && /Ana Gómez \| Abre todas las cajas · PIN de 6 números/.test(text)
  && /Luis Rápido \| Abre Caja Rápida · PIN de 6 números/.test(text) && /María Pérez \| Abre todas las cajas · PIN de 6 números/.test(text), text.slice(0, 1600));
check('nobody\'s PIN is on the screen', !Object.values(PEOPLE).some((one) => text.includes(one.pin)));
if (SHOTS) {
  await sleep(4500);     // the toasts gone
  await panel.page.getByRole('button', { name: 'Nuevo cajero' }).scrollIntoViewIfNeeded();
  await panel.page.evaluate(() => document.querySelector('.page, main, #app')?.scrollBy?.(0, 0));
  await panel.page.mouse.wheel(0, 260);
  await sleep(300);
  await shot(panel, 't01b-office-people');
  await panel.page.getByRole('button', { name: 'Nuevo cajero' }).click();
  await panel.sheet().locator('input').nth(0).fill('Rosa Ejemplo');
  await panel.sheet().locator('input').nth(1).fill('112233');
  await sleep(300);
  await shot(panel, 't01c-office-new-cashier');
  await closeSheet();
}

/* ================================================================================== */
section('The kitchen\'s own keypad is as it was');

// The cashiers are kept with the kitchen's users — it is the one list of people with a PIN — and theirs
// are six digits where the kitchen's are four. The kitchen's keypad still waits for four: a wrong number
// is said to be wrong at its fourth digit, not swallowed until a sixth.
const kitchen = await open(site, { path: '/empaque', viewport: { width: 1024, height: 768 }, gps: null });
await until(async () => (await kitchen.page.locator('input[name="email"]').count()) === 1, { ms: 15000 });
await kitchen.page.locator('input[name="email"]').fill(ADMIN.email);
await kitchen.page.locator('input[name="password"]').fill(ADMIN.password);
await kitchen.page.getByRole('button', { name: 'Entrar', exact: true }).click();
check('the kitchen\'s computer asks who is there', await until(() => kitchen.says('¿Quién eres?'), { ms: 15000 }), (await kitchen.text()).slice(0, 300));
const kitchenKey = (digit) => kitchen.page.locator('.pk__pad .pk__key', { hasText: new RegExp(`^${digit}$`) }).click();
const kitchenDots = () => kitchen.page.locator('.pk__dots .pk__dot').count();
same('four dots, with three six-digit cashiers among the users', await kitchenDots(), 4);
for (const digit of '9999') await kitchenKey(digit);
check('a wrong number is wrong at its fourth digit', await until(() => kitchen.says('Ese número no es de nadie')), (await kitchen.text()).slice(0, 300));
for (const digit of PEOPLE.maria.pin.slice(0, 4)) await kitchenKey(digit);
check('a cashier\'s number opens nothing here: her first four are nobody\'s',
  await until(() => kitchen.says('Ese número no es de nadie')) && await kitchen.says('¿Quién eres?'), (await kitchen.text()).slice(0, 300));
for (const digit of '4821') await kitchenKey(digit);
// (The menu is drawn over the page, not in it: read off the whole window.)
check('and the kitchen\'s four digits enter as always', await until(() => says(kitchen, '¿Qué vas a hacer, Juan?'), { ms: 12000 }), (await words(kitchen)).slice(0, 300));
same('the kitchen\'s screen threw nothing', kitchen.errors, []);
await kitchen.close();

/* ================================================================================== */
section('Three computers: the manager signs in on each and presses its caja');

const computers = [];
for (const [at, one] of STORE.entries()) {
  const pc = await open(site, { path: '/caja', viewport: DESK, gps: null, init: [fakePrinter] });
  computers.push(pc);
  check(`computer ${at + 1}: the caja's address opens its door`, await until(() => says(pc, 'Activa esta caja'), { ms: 15000 }), await words(pc));
  await atDoor(pc, ADMIN.email, ADMIN.password);
  check(`computer ${at + 1}: the same office account is asked «¿Qué caja es esta computadora?»`,
    await until(() => says(pc, '¿Qué caja es esta computadora?'), { ms: 15000 })
    && await until(async () => (await pc.page.locator('.caja--setup .postile--pick').count()) === 3, { ms: 10000 }), await words(pc));
  text = await words(pc);
  // Those already given to a computer say so; the rest are free.
  const want = STORE.map((each, i) => `${each.name} | ${i < at ? 'Ya está en otra computadora: se pasa a esta' : 'Libre'}`).join(' | ');
  check(`computer ${at + 1}: the three cajas, with which are still free`, text.includes(want), text);
  if (at === 0) await shot(pc, 't02-setup-three');
  await pc.page.locator('.postile--pick', { hasText: one.name }).click();
  check(`computer ${at + 1}: it says what is about to happen, with the name`,
    await until(() => says(pc, `Esta computadora va a ser ${one.name}`)) && await says(pc, `Sí, es ${one.name}`), await words(pc));
  await pc.page.getByRole('button', { name: `Sí, es ${one.name}` }).click();
  check(`computer ${at + 1}: it is ${one.name} now, at its keypad`,
    await until(async () => (await says(pc, 'Escribe el PIN para empezar el turno')) && (await words(pc)).includes(one.name), { ms: 25000 }), await words(pc));
  one.email = await signedInAs(pc);
  check(`computer ${at + 1}: signed in as an account of its own, not as the office`, isCajaEmail(one.email) && one.email !== ADMIN.email, one.email);
  const stored = await until(async () => { const found = await read(`cajas/${one.id}`); return found.device?.email ? found : null; }, { ms: 8000 });
  same(`computer ${at + 1}: the office's record says which computer ${one.name} is on`,
    [stored?.device?.email, stored?.device?.byName, (await read(`cajaAccounts/${one.email}`))?.cajaId],
    [one.email, ADMIN.name, one.id]);
}
same('three computers, three accounts, three cajas: no two share one',
  [new Set(STORE.map((one) => one.email)).size, Object.keys(await readAll('cajaAccounts')).length], [3, 3]);
check('the office sees each caja on its computer',
  await until(async () => (((await panel.text()).match(/En su computadora desde el/g) || []).length === 3), { ms: 10000 }), (await panel.text()).slice(0, 900));
await shot(computers[2], 't03-keypad-rapida');

/* ================================================================================== */
section('Each opens with six digits: somebody\'s own, or the caja\'s');

const [pc1, pc2, pc3] = computers;
for (const [at, one] of STORE.entries()) {
  same(`${one.name}: the keypad waits for six digits`, await until(async () => ((await dots(computers[at])) === 6 ? 6 : null), { ms: 8000 }), 6);
}

// Caja 1: María, with her own number.
await typePin(pc1, STORE[1].pin);
check('Caja 1: the PIN of Caja 2 does not open it',
  await until(() => says(pc1, 'Ese no es el PIN de esta caja')) && (await pc1.page.locator('.pos.caja--pin').count()) === 1, await words(pc1));
await typePin(pc1, PEOPLE.luis.pin);
check('Caja 1: nor the PIN of somebody who only works Caja Rápida',
  await until(() => says(pc1, 'Ese no es el PIN de esta caja')) && (await pc1.page.locator('.pos.caja--pin').count()) === 1, await words(pc1));
await typePin(pc1, PEOPLE.maria.pin.slice(0, 5));
same('Caja 1: five of María\'s six digits and it is still waiting', [await litDots(pc1), await pc1.page.locator('.pos.caja--pin').count()], [5, 1]);
await typePin(pc1, PEOPLE.maria.pin.slice(5));
check('Caja 1: her sixth digit opens the shift', await atCounter(pc1), await words(pc1));
same('Caja 1: the counter says who is at it, and which caja', await onTheBar(pc1), 'María Pérez | Caja 1 · Bloquear');
await shot(pc1, 't04-counter-maria');

// Caja 2: nobody in particular — the caja's own number, as before.
await typePin(pc2, STORE[1].pin);
check('Caja 2: its own six digits open it, as they always did', await atCounter(pc2), await words(pc2));
same('Caja 2: the counter carries the caja\'s name alone', await onTheBar(pc2), 'Caja 2 | Bloquear');

// Caja Rápida: Luis, who works only that one.
await typePin(pc3, STORE[0].pin);
check('Caja Rápida: the PIN of Caja 1 does not open it',
  await until(() => says(pc3, 'Ese no es el PIN de esta caja')) && (await pc3.page.locator('.pos.caja--pin').count()) === 1, await words(pc3));
await typePin(pc3, PEOPLE.luis.pin);
check('Caja Rápida: Luis opens it with his', await atCounter(pc3), await words(pc3));
same('Caja Rápida: the counter says so', await onTheBar(pc3), 'Luis Rápido | Caja Rápida · Bloquear');

const shiftOf = async (one) => Object.entries(await readAll('cajaShifts')).map(([id, each]) => ({ id, ...each }))
  .filter((each) => each.cajaId === one.id).sort((a, b) => a.openedMs - b.openedMs).pop();
const opened = await until(async () => {
  const all = await Promise.all(STORE.map(shiftOf));
  return all.every(Boolean) ? all : null;
}, { ms: 10000 });
same('three shifts are open, and each says whose number opened it — nobody\'s, for the caja\'s own',
  (opened || []).map((one) => [one.cajaName, one.status, one.openedByName || null, one.openedById || null, one.log[0].k, one.log[0].by || null]),
  [['Caja 1', 'open', 'María Pérez', PEOPLE.maria.id, 'open', 'María Pérez'],
    ['Caja 2', 'open', null, null, 'open', null],
    ['Caja Rápida', 'open', 'Luis Rápido', PEOPLE.luis.id, 'open', 'Luis Rápido']]);
check('the office sees the three open, and who has each',
  await until(async () => {
    const said = await panel.text();
    return (said.match(/Turno abierto/g) || []).length >= 3 && /Abierto desde las? [^|]*· María Pérez/.test(said) && /Abierto desde las? [^|]*· Luis Rápido/.test(said);
  }, { ms: 10000 }), (await panel.text()).slice(0, 1200));

/* ================================================================================== */
section('Each payment says who took it');

const payers = ['Ana López', 'Beto Ruiz', 'Carla Díaz'];
for (const [at, one] of STORE.entries()) {
  const said = await charge(computers[at], payers[at], String(40 + at * 10));
  check(`${one.name}: the payment is taken`, /\$\d+\.00/.test(said), said);
}
const receiptsNow = async (count) => Object.values(await until(async () => {
  const all = await readAll('receipts');
  return Object.keys(all).length === count ? all : null;
}, { ms: 10000 }) || await readAll('receipts'));
same('each receipt says which caja took it, for how much, and who was at it',
  (await receiptsNow(3)).map((one) => `${one.clientName}:${one.cajaName}:${one.amount}:${one.takenByName}`).sort(),
  [`Ana López:Caja 1:40:María Pérez · Caja 1`, `Beto Ruiz:Caja 2:50:Caja 2`, `Carla Díaz:Caja Rápida:60:Luis Rápido · Caja Rápida`].sort());
// Her payments, looked up at the counter: who took each, and the slip printed again.
await tile(pc1, 'Historial de pagos').click();
await pickPerson(pc1, 'Ana López');
await next(pc1);
await until(async () => (await flowOf(pc1).locator('.posresults--paid .posperson').count()) === 1, { ms: 10000 });
check('the history of a client says who took each payment', /cobró María Pérez · Caja 1/.test((await flowOf(pc1).innerText()).replace(/\s*\n\s*/g, ' | ')),
  (await flowOf(pc1).innerText()).replace(/\s*\n\s*/g, ' | '));
const printedBefore = (await prints(pc1)).length;
await flowOf(pc1).locator('.posresults--paid .posperson').first().click();
const slipNow = (await until(async () => { const all = await prints(pc1); return all.length > printedBefore ? all[all.length - 1] : null; }, { ms: 8000 }) || '')
  .replace(/\s*\n\s*/g, ' | ');
check('and the slip the client is handed names who served them', /RECIBO DE PAGO/.test(slipNow) && /ATENDIO: María Pérez · Caja 1/.test(slipNow), slipNow);
await next(pc1);
await onTiles(pc1);

/* ================================================================================== */
section('A break: one locks it, another comes back to it');

await pc3.page.locator('.pos--home .pos__exit--who').click();
check('Luis locks Caja Rápida for his break', await until(() => says(pc3, 'Bloqueada. Escribe el PIN para seguir')), await words(pc3));
await pc3.page.keyboard.type(STORE[0].pin);
check('the PIN of Caja 1, typed on the keyboard, does not unlock Caja Rápida',
  await until(() => says(pc3, 'Ese no es el PIN de esta caja')) && (await pc3.page.locator('.pos.caja--pin').count()) === 1, await words(pc3));
await pc3.page.keyboard.type(PEOPLE.maria.pin);
check('María covers it: her six digits unlock it', await atCounter(pc3), await words(pc3));
same('and the counter is hers from there', await onTheBar(pc3), 'María Pérez | Caja Rápida · Bloquear');
let rapida = await until(async () => { const found = await shiftOf(STORE[2]); return found.log.some((one) => one.k === 'unlock') ? found : null; }, { ms: 8000 });
same('the shift is the same one, and its journal says who left and who came back',
  [rapida?.id === opened?.[2]?.id, (rapida?.log || []).map((one) => `${one.k}:${one.by || ''}`), 'lockedMs' in (rapida || {})],
  [true, ['open:Luis Rápido', 'lock:Luis Rápido', 'unlock:María Pérez'], false]);
check('a payment taken now is under her name', /\$\d+\.00/.test(await charge(pc3, 'Dani Soto', '25')));
same('…on Caja Rápida, on Luis\'s shift',
  (await receiptsNow(4)).filter((one) => one.clientName === 'Dani Soto').map((one) => [one.cajaName, one.takenByName, one.shiftId === rapida?.id]),
  [['Caja Rápida', 'María Pérez · Caja Rápida', true]]);

/* ================================================================================== */
section('Turned off and on again: each computer is still its caja');

for (const [at, one] of STORE.entries()) {
  const pc = computers[at];
  await pc.page.goto('about:blank');
  await sleep(300);
  await pc.page.goto(`${site.origin}/caja`);
  check(`${one.name}: opens as itself — on its own screens or its keypad — never at the door`,
    await until(async () => { const said = await words(pc); return said.toLowerCase().includes(one.name.toLowerCase()) && (/¿Qué vas a hacer\?|Turno abierto ·|Escribe el PIN/i.test(said)); }, { ms: 20000 })
    && !(await says(pc, 'Activa esta caja')), await words(pc));
  same(`${one.name}: still signed in as its own account`, await signedInAs(pc), one.email);
}
// A window that comes back by itself within a moment goes on under the same name.
await atCounter(pc1);
same('Caja 1 came back to its counter, still María\'s', await onTheBar(pc1), 'María Pérez | Caja 1 · Bloquear');

/* ================================================================================== */
section('Closing: each prints its own corte, with who had the drawer');

const closers = [PEOPLE.maria, null, PEOPLE.maria];
for (const [at, one] of STORE.entries()) {
  const pc = computers[at];
  if ((await pc.page.locator('.pos.caja--pin').count()) === 1) {
    await typePin(pc, closers[at] ? closers[at].pin : one.pin);
  }
  await atCounter(pc);
  const was = (await prints(pc)).length;
  await pc.page.locator('.pos--home .posinfo--end').click();
  await until(async () => new RegExp(`El turno de ${one.name}`).test(await flowOf(pc).innerText()), { ms: 8000 });
  const review = (await flowOf(pc).innerText()).replace(/\s*\n\s*/g, ' | ');
  if (at === 0) check('Caja 1: the review names who was at it', /EN LA CAJA \| María Pérez/i.test(review), review);
  if (at === 1) check('Caja 2: opened with the caja\'s own number, it names nobody', !/EN LA CAJA \|/i.test(review), review);
  if (at === 2) check('Caja Rápida: it names both, in the order they came to it', /EN LA CAJA \| Luis Rápido, María Pérez/i.test(review), review);
  await next(pc);
  await until(async () => /¿Cerrar el turno\?/.test(await flowOf(pc).innerText()), { ms: 8000 });
  const asked = (await flowOf(pc).innerText()).replace(/\s*\n\s*/g, ' | ');
  check(`${one.name}: the last question says who is closing — when it is somebody`,
    closers[at] ? /CIERRA \| María Pérez/i.test(asked) : !/CIERRA \|/i.test(asked), asked);
  await next(pc);
  check(`${one.name}: the shift is closed`, await until(async () => /Turno cerrado/.test(await flowOf(pc).innerText()), { ms: 15000 }), await flowOf(pc).innerText());
  const slip = (await until(async () => { const all = await prints(pc); return all.length > was ? all[all.length - 1] : null; }, { ms: 8000 }) || '').replace(/\s*\n\s*/g, ' | ');
  check(`${one.name}: its corte went to the printer, with its name, what it took and who paid`,
    /CORTE DE CAJA/.test(slip) && slip.includes(one.name) && slip.includes(`$${40 + at * 10}.00`) && slip.toUpperCase().includes(payers[at].toUpperCase()), slip);
  if (at === 0) check('Caja 1: the paper says who opened and who closed', /ABRIO EL TURNO: MARÍA PÉREZ \| CERRO EL TURNO: MARÍA PÉREZ/.test(slip) && !/EN LA CAJA:/.test(slip), slip);
  if (at === 1) check('Caja 2: the paper names nobody', !/ABRIO EL TURNO|CERRO EL TURNO|EN LA CAJA/.test(slip), slip);
  if (at === 2) check('Caja Rápida: Luis opened, María closed', /ABRIO EL TURNO: LUIS RÁPIDO \| CERRO EL TURNO: MARÍA PÉREZ/.test(slip), slip);
}
const closed = await Promise.all(STORE.map(shiftOf));
same('the three shifts are closed, each with what it took, who closed it and the journal\'s last line',
  closed.map((one) => [one.cajaName, one.status, one.totals?.collected, one.closedBy, one.closedByName || null, `${one.log[one.log.length - 1].k}:${one.log[one.log.length - 1].by || ''}`]),
  [['Caja 1', 'closed', 40, 'caja', 'María Pérez', 'close:María Pérez'],
    ['Caja 2', 'closed', 50, 'caja', null, 'close:'],
    ['Caja Rápida', 'closed', 85, 'caja', 'María Pérez', 'close:María Pérez']]);
check('the office\'s cortes say whose each was',
  await until(async () => {
    const said = await panel.text();
    const cortes = said.slice(said.search(/\| Cortes \|/i));
    return (cortes.match(/· María Pérez/g) || []).length === 2 && /Caja 2 · [^|]*\| [^|]*\d pagos? · 1 cliente que pagó \|/.test(cortes);
  }, { ms: 10000 }), (await panel.text()).slice((await panel.text()).search(/\| Cortes \|/i)));
// «Listo»: back to the keypad. (A moment first: the last screen does not take a press in the instant it comes up.)
await sleep(450);
for (const [at, pc] of computers.entries()) {
  await flowOf(pc).locator('.pos__next .posbtn').click();
  check(`${STORE[at].name}: back at its keypad, saying its shift was closed`,
    await until(async () => (await says(pc, 'se cerró el turno')) && (await pc.page.locator('.pos.caja--pin').count()) === 1, { ms: 8000 }), (await words(pc)).slice(-300));
}

/* ================================================================================== */
section('The office changes its mind: a new number, and somebody who stops');

const personRow = (name) => panel.page.locator('.item', { hasText: name }).first();
// María gets a new number.
await personRow('María Pérez').click();
let sheetNow = panel.sheet();
same('her sheet opens with her name and her number, to change either', [await sheetNow.locator('input').nth(0).inputValue(), await sheetNow.locator('input').nth(1).inputValue()],
  ['María Pérez', PEOPLE.maria.pin]);
await sheetNow.locator('input').nth(1).fill('975310');
await sheetNow.getByRole('button', { name: 'Guardar' }).click();
check('her new number reaches every caja\'s key, and the old one is gone from them',
  await until(async () => {
    const keys = await Promise.all(STORE.map(keyOf));
    return keys.every((key, at) => key.people.some((one) => one.check === cajaCheck(STORE[at].id, '975310'))
      && !key.people.some((one) => one.check === cajaCheck(STORE[at].id, PEOPLE.maria.pin)));
  }, { ms: 10000 }), JSON.stringify((await keyOf(STORE[0])).people));
await until(async () => !(await panel.sheet().count()));
await typePin(pc1, PEOPLE.maria.pin);
check('Caja 1: her old number does not open it any more',
  await until(() => says(pc1, 'Ese no es el PIN de esta caja')) && (await pc1.page.locator('.pos.caja--pin').count()) === 1, await words(pc1));
// Under the keypad is the counter the shift before was closed from.
await watchKeypadLeave(pc1);
await typePin(pc1, '975310');
check('her new one does, and starts a new shift under her name',
  await atCounter(pc1) && (await onTheBar(pc1)) === 'María Pérez | Caja 1 · Bloquear', await words(pc1));
same('on Inicio, which is what the keypad uncovered: the counter of the shift before is not shown again, not for an instant',
  await uncovered(pc1), { address: '#/', inicio: true, counter: false });

// Ana stops working the cajas; she is still one of the kitchen's users.
await personRow('Ana Gómez').click();
sheetNow = panel.sheet();
await sheetNow.locator('label.switch', { hasText: 'Cobra en las cajas' }).click();
await sheetNow.getByRole('button', { name: 'Guardar' }).click();
check('Ana is taken off every caja\'s key',
  await until(async () => (await Promise.all(STORE.map(keyOf))).every((key) => !key.people.some((one) => one.name === 'Ana Gómez')), { ms: 10000 }));
await until(async () => !(await panel.sheet().count()));
await typePin(pc2, PEOPLE.ana.pin);
check('Caja 2: her number does not open it', await until(() => says(pc2, 'Ese no es el PIN de esta caja')) && (await pc2.page.locator('.pos.caja--pin').count()) === 1, await words(pc2));
text = await panel.text();
check('the office lists two, and Ana with the users who do not work the cajas', /Cajeros · 2/i.test(text) && /Usuarios de la cocina que no cobran · 3/.test(text), text.slice(0, 1800));

// A name or a number changed in the kitchen's own screen reaches the cajas too.
await panel.page.evaluate(async ([id, others]) => {
  const { savePacker } = await import('/js/data/packing.js');
  await savePacker({ id, name: 'Luis Rapidísimo', pin: '864209', active: true, can: {}, lineId: '' }, { name: 'Alan Oficina' }, others);
}, [PEOPLE.luis.id, (await peopleNow()).filter((one) => one.id !== PEOPLE.luis.id)]);
check('renamed among the kitchen\'s users, Luis is renamed on Caja Rápida\'s key',
  await until(async () => (await keyOf(STORE[2])).people.some((one) => one.id === PEOPLE.luis.id && one.name === 'Luis Rapidísimo'), { ms: 10000 }),
  JSON.stringify((await keyOf(STORE[2])).people));
await panel.page.evaluate(async (id) => {
  const { removePacker } = await import('/js/data/packing.js');
  await removePacker(id);
}, PEOPLE.luis.id);
check('removed from the kitchen\'s users, he is gone from it',
  await until(async () => !(await keyOf(STORE[2])).people.some((one) => one.id === PEOPLE.luis.id), { ms: 10000 }), JSON.stringify((await keyOf(STORE[2])).people));
await typePin(pc3, PEOPLE.luis.pin);
check('Caja Rápida: his number does not open it', await until(() => says(pc3, 'Ese no es el PIN de esta caja')) && (await pc3.page.locator('.pos.caja--pin').count()) === 1, await words(pc3));

/* ================================================================================== */
section('A window of the office left open on the last version');

// A panel that was open since before this version knows nothing of people with numbers of their own.
// Saving a caja from it writes that caja's key whole, the way it always did — and the people are gone
// from it. Whatever window of the office is open on this version puts them back by itself.
const knowsMaria = async (one) => ((await keyOf(one))?.people || []).some((each) => each.check === cajaCheck(one.id, '975310'));
const theRest = ({ people: _people, hold: _hold, updatedAt: _at, ...rest }) => rest;
async function asBefore(one) {
  const old = theRest(await keyOf(one));
  await seed({ [`cajaKeys/${one.id}`]: old });
  return old;
}

const oldKey = await asBefore(STORE[2]);
check('Caja Rápida\'s key written the old way: the office puts its people back on it by itself',
  await until(() => knowsMaria(STORE[2]), { ms: 10000 }), JSON.stringify(await keyOf(STORE[2])));
same('…and touches nothing else on it', theRest(await keyOf(STORE[2])), oldKey);
await typePin(pc3, '975310');
check('Caja Rápida: María\'s number opens it',
  await atCounter(pc3) && (await onTheBar(pc3)) === 'María Pérez | Caja Rápida · Bloquear', await words(pc3));

// Not a thing of the Cajas screen: the panel does it wherever it is. And undone again and again — two
// windows that disagreed would do this to each other for ever — it is not answered at the speed of the
// network: the same thing is said to a computer twice at most in five minutes.
await panel.page.goto(`${site.origin}/#/clients`);
await until(() => panel.says('Clientes'), { ms: 12000 });
let answers = 0;
let waits = false;
for (let round = 0; round < 3 && !waits; round += 1) {
  await asBefore(STORE[1]);
  if (await until(() => knowsMaria(STORE[1]), { ms: 5000 })) answers += 1; else waits = true;
}
check('with the panel on another screen, Caja 2\'s key is put right all the same', answers >= 1, `answers: ${answers}`);
check('undone again and again, the office stops answering: it has said it twice', waits && answers <= 2 && !(await knowsMaria(STORE[1])),
  `answers: ${answers} · ${JSON.stringify(await keyOf(STORE[1]))}`);
// A panel opened now starts from what the database says.
await panel.page.goto(`${site.origin}/#/cajas`);
await panel.page.reload();
check('the next panel that is opened puts it right',
  await until(() => knowsMaria(STORE[1]), { ms: 15000 }), JSON.stringify(await keyOf(STORE[1])));
check('and the Cajas screen is as it was', await until(async () => /Cajeros · 1/i.test(await panel.text()), { ms: 12000 }), (await panel.text()).slice(0, 600));

/* ================================================================================== */
section('A caja whose own number begins somebody\'s');

// Caja 2 gets four digits that are the first four of María's six. The keypad lets a number in the moment
// it is one — so the short one waits for the tick, and hers opens at its sixth digit.
await panel.page.locator('.cj-card', { hasText: 'Caja 2' }).getByRole('button', { name: 'Editar' }).click();
sheetNow = panel.sheet();
await sheetNow.locator('input').nth(1).fill('975310');
await sheetNow.getByRole('button', { name: 'Guardar' }).click();
check('a caja cannot take a number that is somebody\'s', await refused('Ese PIN es el de María Pérez'), JSON.stringify(await panel.toasts()));
await sheetNow.locator('input').nth(1).fill('9753');
await sheetNow.getByRole('button', { name: 'Guardar' }).click();
const held = await until(async () => { const key = await keyOf(STORE[1]); return key.len === 4 ? key : null; }, { ms: 10000 });
same('Caja 2\'s key: four digits of its own, marked as the beginning of a longer number', [held?.len, held?.hold, held?.check], [4, true, cajaCheck(STORE[1].id, '9753')]);
await until(async () => !(await panel.sheet().count()));
await until(async () => (await dots(pc2)) === 6, { ms: 8000 });
await typePin(pc2, '9753');
await sleep(700);
same('Caja 2: its four digits typed, and it waits — they could be the start of hers', [await litDots(pc2), await pc2.page.locator('.pos.caja--pin').count()], [4, 1]);
await typePin(pc2, '10');
check('the two more that make María\'s number open it as María',
  await atCounter(pc2) && (await onTheBar(pc2)) === 'María Pérez | Caja 2 · Bloquear', await words(pc2));
await pc2.page.locator('.pos--home .pos__exit--who').click();
await until(() => says(pc2, 'Bloqueada. Escribe el PIN para seguir'));
await typePin(pc2, '9753');
await tick(pc2);
check('and the caja\'s own four, with the tick, open it as the caja',
  await atCounter(pc2) && (await onTheBar(pc2)) === 'Caja 2 | Bloquear', await words(pc2));

same('no screen threw', [panel.errors, ...computers.map((pc) => pc.errors)], [[], [], [], []]);
for (const pc of computers) await pc.close();
await panel.close();
await closeBrowser();
await site.close();
await stopDatabase();
process.exit(tally());
