/**
 * End-to-end harness: the real pages, the real Firebase SDK and the real
 * security rules, against emulators.
 *
 * What is real: every file of the app as it is on disk, served over HTTP; the
 * Firebase browser SDK (the copy in tests/rules/node_modules); and
 * firestore.rules, loaded into the Firestore emulator — so a screen that asks
 * for something its account may not read is refused here exactly as it would
 * be in production.
 *
 * What is not: the project. The SDK is handed the project id `demo-aguila`
 * and connected to the emulators the moment it starts, and every address that
 * is not this machine is blocked outright. A mistake in a test cannot touch
 * anybody's data.
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '../..');
const SDK = path.join(HERE, '../rules/node_modules/firebase');

const fromRules = createRequire(path.join(HERE, '../rules/package.json'));
const { initializeTestEnvironment } = fromRules('@firebase/rules-unit-testing');

/** Playwright: this folder's, the machine's, or wherever PLAYWRIGHT_DIR says. */
function loadPlaywright() {
  const roots = [
    process.env.PLAYWRIGHT_DIR,
    path.join(HERE, 'package.json'),
    path.join(path.dirname(process.execPath), '../lib/node_modules/x'),
  ].filter(Boolean);
  for (const root of roots) {
    try { return createRequire(root)('playwright'); } catch { /* next */ }
  }
  throw new Error('Playwright not found. Install it, or set PLAYWRIGHT_DIR to a folder that has it.');
}
const { chromium } = loadPlaywright();

export const PROJECT = 'demo-aguila';
export const FIRESTORE = { host: '127.0.0.1', port: 8791 };
export const AUTH = { host: '127.0.0.1', port: 9098 };
const SDK_VERSION = fromRules('firebase/package.json').version;

/* --- The database --------------------------------------------------------------- */

let env = null;

/**
 * Loads the rules, or — with `rulesFile` — some other version of them.
 *
 * `keep` leaves the documents and the accounts as they are and changes only
 * the rules: what happens in production when somebody publishes new ones.
 */
export async function startDatabase({ rulesFile = path.join(ROOT, 'firestore.rules'), keep = false } = {}) {
  await env?.cleanup();
  env = await initializeTestEnvironment({
    projectId: PROJECT,
    firestore: { rules: fs.readFileSync(rulesFile, 'utf8'), ...FIRESTORE },
  });
  if (keep) return env;
  await env.clearFirestore();
  await fetch(`http://${AUTH.host}:${AUTH.port}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });
  return env;
}

export const stopDatabase = async () => { await env?.cleanup(); env = null; };

/** Writes documents with the rules out of the way: `{ 'farms/fA': {...}, ... }`. */
export async function seed(docs) {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const [where, data] of Object.entries(docs)) await db.doc(where).set(data);
  });
}

/** Deletes one document, the rules out of the way. */
export async function remove(where) {
  await env.withSecurityRulesDisabled(async (ctx) => { await ctx.firestore().doc(where).delete(); });
}

/** One document as it is stored, or null. */
export async function read(where) {
  let found = null;
  await env.withSecurityRulesDisabled(async (ctx) => {
    const snap = await ctx.firestore().doc(where).get();
    found = snap.exists ? snap.data() : null;
  });
  return found;
}

/** Every document of a collection: `{ id: data }`. */
export async function readAll(collection) {
  const out = {};
  await env.withSecurityRulesDisabled(async (ctx) => {
    const snap = await ctx.firestore().collection(collection).get();
    snap.forEach((one) => { out[one.id] = one.data(); });
  });
  return out;
}

/** An account in the Authentication emulator. */
export async function account(email, password) {
  const made = await fetch(
    `http://${AUTH.host}:${AUTH.port}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=test`,
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }) },
  );
  if (!made.ok) throw new Error(`account ${email}: ${await made.text()}`);
  return (await made.json()).localId;
}

/* --- The site ----------------------------------------------------------------------- */

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
};

/** Serves the repository the way Netlify does: real files, the two short addresses, the panel for the rest. */
export function startSite() {
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://x');
    let name = decodeURIComponent(url.pathname);
    if (name === '/entregas' || name === '/entregas/') name = '/entregas.html';
    if (name === '/empaque' || name === '/empaque/') name = '/empaque.html';
    let file = path.join(ROOT, name);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(ROOT, 'index.html');
    response.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    response.end(fs.readFileSync(file));
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({
      origin: `http://127.0.0.1:${server.address().port}`,
      close: () => new Promise((done) => server.close(done)),
    }));
  });
}

/* --- The SDK, pointed at the emulators --------------------------------------------- */

const real = (name) => `https://www.gstatic.com/firebasejs/${SDK_VERSION}/${name}`;

/** What the app's own SDK addresses answer with: the real SDK, wired to this machine. */
const SHIMS = {
  'firebase-app.js': `
    export * from '${real('firebase-app.js')}';
    import { initializeApp as open } from '${real('firebase-app.js')}';
    export const initializeApp = (config, name) => open({ ...config, projectId: '${PROJECT}' }, name);
  `,
  'firebase-auth.js': `
    export * from '${real('firebase-auth.js')}';
    import { getAuth as get, initializeAuth as init, connectAuthEmulator } from '${real('firebase-auth.js')}';
    const wire = (auth) => { try { connectAuthEmulator(auth, 'http://${AUTH.host}:${AUTH.port}', { disableWarnings: true }); } catch {} return auth; };
    export const getAuth = (app) => wire(get(app));
    export const initializeAuth = (app, deps) => wire(init(app, deps));
  `,
  'firebase-firestore.js': `
    export * from '${real('firebase-firestore.js')}';
    import { getFirestore as get, initializeFirestore as init, connectFirestoreEmulator } from '${real('firebase-firestore.js')}';
    const wire = (db) => { try { connectFirestoreEmulator(db, '${FIRESTORE.host}', ${FIRESTORE.port}); } catch {} return db; };
    export const getFirestore = (app) => wire(get(app));
    export const initializeFirestore = (app, settings) => wire(init(app, settings));
  `,
};

/* --- A browser ------------------------------------------------------------------------ */

let browser = null;

/**
 * Opens a page of the site in a fresh browser profile.
 *
 * @param {object} site        from `startSite()`
 * @param {object} [how]
 * @param {string} [how.path]      '/entregas', '/', '/empaque'
 * @param {object} [how.viewport]  a phone by default
 * @param {object} [how.gps]       `{ lat, lng, acc }`; null for a device with location refused
 * @param {Function} [how.roads]   (coords[]) → the routing service's answer, or null for "down"
 * @param {string} [how.lang]      'es' | 'en'
 */
export async function open(site, {
  path: where = '/entregas', viewport = { width: 390, height: 844 }, gps = { lat: 42.05, lng: -82.6, acc: 6 },
  roads = null, lang = 'es', offlineHosts = [],
} = {}) {
  browser = browser || await chromium.launch();
  const context = await browser.newContext({
    viewport,
    // SCALE=2 for screenshots somebody will look at; 1 is enough for the checks.
    deviceScaleFactor: Number(process.env.SCALE) || 1,
    locale: 'es-MX',
    timezoneId: 'America/Toronto',
    serviceWorkers: 'block',
    ...(gps ? { geolocation: { latitude: gps.lat, longitude: gps.lng, accuracy: gps.acc ?? 6 }, permissions: ['geolocation'] } : {}),
  });
  const blocked = [];
  const asked = [];

  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === site.origin) return route.continue();
    if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') {
      if (offlineHosts.includes(`${url.hostname}:${url.port}`)) return route.abort('internetdisconnected');
      return route.continue();
    }
    if (url.hostname === 'www.gstatic.com' && url.pathname.startsWith('/firebasejs/')) {
      const name = path.basename(url.pathname);
      const isReal = url.pathname.includes(`/${SDK_VERSION}/`);
      const body = isReal ? fs.readFileSync(path.join(SDK, name)) : SHIMS[name];
      if (body) return route.fulfill({ status: 200, contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body });
    }
    if (url.hostname === 'router.project-osrm.org') {
      const coords = decodeURIComponent(url.pathname.split('/').pop()).split(';').map((pair) => {
        const [lng, lat] = pair.split(',').map(Number);
        return { lat, lng };
      });
      asked.push({ url: url.href, coords });
      const answer = roads ? roads(coords) : null;
      if (!answer) return route.abort('failed');
      return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(answer) });
    }
    // Fonts, and anything else that is not this machine: not needed, not reached.
    blocked.push(url.href);
    return route.abort('blockedbyclient');
  });

  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    // The fonts are blocked on purpose, and Firestore reports a refused read on the console as well as to the app.
    if (/net::ERR_|Failed to load resource|permission-denied|Missing or insufficient permissions|WebChannelConnection/.test(text)) return;
    errors.push(`console: ${text}`);
  });
  await page.addInitScript((choice) => { try { localStorage.setItem('aguila.lang', choice); } catch { /* fine */ } }, lang);
  await page.goto(site.origin + where);

  return {
    page, context, errors, blocked, asked,
    /** The words on the screen, one line. */
    text: async (selector = '#app') => (await page.locator(selector).innerText()).replace(/\s*\n\s*/g, ' | '),
    /** Whether the screen says this, whatever the stylesheet did to its capitals. */
    says: async (phrase, selector = '#app') => (await page.locator(selector).innerText())
      .replace(/\s*\n\s*/g, ' | ').toLowerCase().includes(String(phrase).toLowerCase()),
    /** The sheet on top, if any. */
    sheet: () => page.locator('.scrim:not(.scrim--closing) .sheet').last(),
    toasts: async () => page.locator('.toast').allInnerTexts(),
    moveTo: (lat, lng, acc = 6) => context.setGeolocation({ latitude: lat, longitude: lng, accuracy: acc }),
    close: () => context.close(),
  };
}

/** Today as the app's pages see it: the browsers here are set to the kitchen's time zone. */
export const todayKey = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto' }).format(new Date());

export const closeBrowser = async () => { await browser?.close(); browser = null; };

/* --- Checking ------------------------------------------------------------------------- */

const results = [];

export function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`);
  return !!ok;
}

export const same = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want),
  `got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`);

export const section = (title) => console.log(`\n--- ${title} ${'-'.repeat(Math.max(3, 70 - title.length))}`);

/** Prints the tally and gives the exit code. */
export function tally() {
  const failed = results.filter((one) => !one.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  for (const one of failed) console.log(`  FAILED: ${one.name}`);
  return failed.length ? 1 : 0;
}

export const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Waits until `probe()` is truthy, or gives up and returns its last answer. */
export async function until(probe, { ms = 6000, every = 100 } = {}) {
  const end = Date.now() + ms;
  let last;
  for (;;) {
    try { last = await probe(); } catch { last = undefined; }
    if (last || Date.now() > end) return last;
    await sleep(every);
  }
}
