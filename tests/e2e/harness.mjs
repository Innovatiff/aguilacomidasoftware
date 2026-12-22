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
 *
 * Nor the map provider: its addresses are answered here by a pretend one
 * (tests/esri-fake.mjs) that knows three keys — a good one, one it does not
 * know, and one made without the roads box ticked — and every question put to
 * it is written down for the script to read (`app.esri`).
 *
 * Nor the street service of the map that turns (OpenFreeMap): unless a script
 * asks for it (`vector`), the pages here are phones told to use the map with
 * north up — the one every other script was written against — and that
 * service is never reached. With `vector`, a pretend one answers
 * (tests/ofm-fake.mjs), and what was asked of it is in `app.ofm`.
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import {
  fakeSolve, fakeAbout, fakeTile, fakeTilePng, fakeTileRefusal,
} from '../esri-fake.mjs';
import {
  OFM_HOST, PLANET, fakeStyle, fakePlanet, fakeSquare, fakeSpritePng, ofmKind,
} from '../ofm-fake.mjs';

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
/** A transparent GIF of one pixel: what the SDK's network check is answered with. */
const ONE_PIXEL = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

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

/**
 * Serves the repository the way Netlify does: real files, the three short addresses, the panel for the rest.
 *
 * `site.swap('/sw.js', text)` answers that address with another text from
 * then on — yesterday's version of a file, to see today's take over from it —
 * and `site.swap('/sw.js', null)` goes back to the file on disk.
 */
export function startSite() {
  const swaps = new Map();
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://x');
    let name = decodeURIComponent(url.pathname);
    if (name === '/entregas' || name === '/entregas/') name = '/entregas.html';
    if (name === '/empaque' || name === '/empaque/') name = '/empaque.html';
    if (name === '/caja' || name === '/caja/') name = '/caja.html';
    if (swaps.has(name)) {
      response.writeHead(200, { 'content-type': TYPES[path.extname(name)] || 'application/octet-stream', 'cache-control': 'no-store' });
      response.end(swaps.get(name));
      return;
    }
    let file = path.join(ROOT, name);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(ROOT, 'index.html');
    response.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    response.end(fs.readFileSync(file));
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({
      origin: `http://127.0.0.1:${server.address().port}`,
      swap: (name, text) => { if (text == null) swaps.delete(name); else swaps.set(name, text); },
      close: () => new Promise((done) => server.close(done)),
    }));
  });
}

/* --- The SDK, pointed at the emulators --------------------------------------------- */

const real = (name) => `https://www.gstatic.com/firebasejs/${SDK_VERSION}/${name}`;

/**
 * By what names the emulators are reached.
 *
 * The service worker leaves the database's and the sign-in's traffic alone,
 * and it knows them by the host's name (sw.js): on a phone those are Google's.
 * A page that runs with the worker therefore reaches the emulators by names
 * that say the same thing and still are this machine — otherwise the test's
 * database would be the one thing passing through the worker that never does
 * in production, and a worker that is always busy with it never hands over
 * to the next version.
 */
const reach = (worker) => (worker
  ? { firestore: 'firestore.googleapis.com.localhost', auth: 'identitytoolkit.googleapis.com.localhost' }
  : { firestore: FIRESTORE.host, auth: AUTH.host });

/** What the app's own SDK addresses answer with: the real SDK, wired to this machine. */
const shims = (hosts) => ({
  'firebase-app.js': `
    export * from '${real('firebase-app.js')}';
    import { initializeApp as open } from '${real('firebase-app.js')}';
    export const initializeApp = (config, name) => open({ ...config, projectId: '${PROJECT}' }, name);
  `,
  'firebase-auth.js': `
    export * from '${real('firebase-auth.js')}';
    import { getAuth as get, initializeAuth as init, connectAuthEmulator } from '${real('firebase-auth.js')}';
    const wire = (auth) => { try { connectAuthEmulator(auth, 'http://${hosts.auth}:${AUTH.port}', { disableWarnings: true }); } catch {} return auth; };
    export const getAuth = (app) => wire(get(app));
    export const initializeAuth = (app, deps) => wire(init(app, deps));
  `,
  'firebase-firestore.js': `
    export * from '${real('firebase-firestore.js')}';
    import { getFirestore as get, initializeFirestore as init, connectFirestoreEmulator } from '${real('firebase-firestore.js')}';
    const wire = (db) => { try { connectFirestoreEmulator(db, '${hosts.firestore}', ${FIRESTORE.port}); } catch {} return db; };
    export const getFirestore = (app) => wire(get(app));
    export const initializeFirestore = (app, settings) => wire(init(app, settings));
  `,
});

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
 * @param {boolean|string} [how.map]  false: the map's own squares cannot be had (no signal);
 *                                 'late': each one is "not found" the first time it is asked for, and comes the second
 * @param {string} [how.lang]      'es' | 'en'
 * @param {boolean}  [how.worker]  true: the service worker runs, as on a real phone. Off by default,
 *                                 so every other script sees the files as they are on disk, never a kept copy.
 * @param {string} [how.userAgent] what the browser says it is (an iPhone, to see what an iPhone is shown)
 * @param {boolean|string} [how.vector]  true: the map that turns can be had — its street service answers.
 *                                 'down': the phone would use it, and that service does not answer.
 *                                 Off by default: the phone is one told to use the map with north up.
 * @param {boolean}  [how.touch]   true: a screen that is touched, as a phone's is — fingers, not a mouse
 * @param {Function[]} [how.init]  run in the page before anything of the app, at every load
 * @param {object}   [how.clock]   `{ weekday, hour, minute, weeks }`: the page's clock says it is the
 *                                 next such day at that time, kitchen time, and runs from there (`clockOffset`)
 */
export async function open(site, {
  path: where = '/entregas', viewport = { width: 390, height: 844 }, gps = { lat: 42.05, lng: -82.6, acc: 6 },
  lang = 'es', offlineHosts = [], map = true, worker = false, userAgent = '', vector = false, touch = false, init = [],
  clock = null,
} = {}) {
  browser = browser || await chromium.launch({
    // A second lock under the routing below: no name but this machine's is
    // looked up at all, whoever asks — a page, or a service worker.
    args: ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1 , EXCLUDE localhost , EXCLUDE *.localhost', '--no-proxy-server'],
  });
  const context = await browser.newContext({
    viewport,
    // SCALE=2 for screenshots somebody will look at; 1 is enough for the checks.
    deviceScaleFactor: Number(process.env.SCALE) || 1,
    locale: 'es-MX',
    timezoneId: 'America/Toronto',
    serviceWorkers: worker ? 'allow' : 'block',
    ...(touch ? { hasTouch: true } : {}),
    ...(userAgent ? { userAgent } : {}),
    ...(gps ? { geolocation: { latitude: gps.lat, longitude: gps.lng, accuracy: gps.acc ?? 6 }, permissions: ['geolocation'] } : {}),
  });
  const blocked = [];
  const asked = [];
  const tiles = [];
  const signal = { down: false };
  const SHIMS = shims(reach(worker));
  // The pretend map provider: every question put to it, and two ways to make it misbehave.
  const esri = [];
  const provider = { down: false, lost: [], cut: [] };
  // The pretend street service of the map that turns: what was asked of it, and ways to make it misbehave.
  const ofm = [];
  const streets = { down: vector === 'down', squaresDown: false, squaresHang: false, folder: PLANET };

  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    // No signal: nothing answers — not the site, not the database, not the map.
    if (signal.down) return route.abort('internetdisconnected');
    if (url.origin === site.origin) return route.continue();
    if (url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname.endsWith('.localhost')) {
      if (offlineHosts.includes(`${url.hostname}:${url.port}`)) return route.abort('internetdisconnected');
      return route.continue();
    }
    // The Firestore SDK's own question, not the app's: every time a connection of its fails, it loads a
    // one-pixel image of Google's to tell «there is no network» from «the server is not answering». With
    // no signal that is every few seconds, and refused above with everything else. But one of them can
    // land in the instant the signal comes back — and was then written down as an address the app had
    // asked for, once in many runs (tests/e2e/worker.e2e.mjs). Answered as the internet would answer it.
    if (url.hostname === 'www.google.com' && url.pathname === '/images/cleardot.gif') {
      return route.fulfill({ status: 200, contentType: 'image/gif', body: ONE_PIXEL });
    }
    if (url.hostname === 'www.gstatic.com' && url.pathname.startsWith('/firebasejs/')) {
      const name = path.basename(url.pathname);
      const isReal = url.pathname.includes(`/${SDK_VERSION}/`);
      const body = isReal ? fs.readFileSync(path.join(SDK, name)) : SHIMS[name];
      if (body) return route.fulfill({ status: 200, contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body });
    }
    if (/(^|\.)arcgis\.com$/.test(url.hostname)) {
      const referer = route.request().headers().referer || '';
      const json = (body) => route.fulfill({
        // A refusal comes as "200 OK" with the reason inside, as theirs does.
        status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body),
      });
      if (url.hostname === 'route-api.arcgis.com' && url.pathname.endsWith('/Route_World/solve')) {
        const form = new URLSearchParams(route.request().postData() || url.search);
        let stops = 0;
        let from = null;      // where the drive asked about starts: [lat, lng]
        try {
          const places = JSON.parse(form.get('stops')).features;
          stops = places.length;
          from = [places[0].geometry.y, places[0].geometry.x];
        } catch { /* asked wrong */ }
        esri.push({
          kind: 'route', token: form.get('token') || '', stops, best: form.get('findBestSequence'), referer, from,
        });
        if (provider.down) return route.abort('failed');
        return json(fakeSolve(form, { lost: provider.lost, cut: provider.cut }));
      }
      if (url.hostname === 'ibasemaps-api.arcgis.com') {
        const token = url.searchParams.get('token') || '';
        const square = /\/tile\/(\d+)\/(\d+)\/(\d+)$/.exec(url.pathname);
        esri.push({ kind: square ? 'tile' : 'about', token, referer, path: url.pathname });
        if (provider.down) return route.abort('failed');
        if (!square) return json(fakeAbout(token));
        const refused = fakeTileRefusal(token);
        if (refused) {
          return route.fulfill({ status: 200, contentType: 'text/plain', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(refused) });
        }
        // A drawing for the map with north up, which shows it as it comes; a photograph for the
        // one that turns, which hands its squares to the graphics card.
        return route.fulfill({
          status: 200, contentType: vector ? 'image/png' : 'image/svg+xml',
          headers: { 'access-control-allow-origin': '*', 'cache-control': 'max-age=86400' },
          body: vector ? fakeTilePng() : fakeTile(square[1], square[2], square[3]),
        });
      }
      // Any other address of theirs is one this app has no business asking.
      esri.push({ kind: 'other', token: '', referer, path: url.href });
      return route.abort('blockedbyclient');
    }
    if (/(^|\.)project-osrm\.org$|^routing\.openstreetmap\.de$/.test(url.hostname)) {
      // No routing server is ever asked: anything sent to one is written down, for the script to fail on.
      asked.push({ url: url.href });
      return route.abort('failed');
    }
    if (url.hostname === 'tile.openstreetmap.org') {
      // The squares of the map: a drawn stand-in, so a screenshot shows where the map is.
      const before = tiles.filter((one) => one.url === url.href).length;
      tiles.push({ url: url.href, referer: route.request().headers().referer || '' });
      if (!map) return route.abort('failed');
      // A square nobody had looked at before: the map's servers say "not found" while they draw it.
      if (map === 'late' && !before) {
        return route.fulfill({ status: 404, contentType: 'text/html', headers: { 'access-control-allow-origin': '*' }, body: '<h1>Not Found</h1>' });
      }
      const [z, x, y] = url.pathname.replace(/\.png$/, '').split('/').filter(Boolean);
      return route.fulfill({
        status: 200, contentType: 'image/svg+xml',
        headers: { 'access-control-allow-origin': '*', 'cache-control': 'max-age=604800' },
        body: `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#eef0ea"/>`
          + `<path d="M0 128h256M128 0v256" stroke="#fff" stroke-width="7"/><path d="M0 40h256M60 0v256M200 0v256M0 210h256" stroke="#fff" stroke-width="3"/>`
          + `<path d="M0 0h256v256" fill="none" stroke="#dfe3da"/><text x="8" y="18" font-size="10" fill="#b9c0b2" font-family="sans-serif">${z}/${x}/${y}</text></svg>`,
      });
    }
    if (url.hostname === OFM_HOST && vector) {
      const what = ofmKind(url);
      ofm.push({ ...what, url: url.href, referer: route.request().headers().referer || '' });
      if (streets.down || (streets.squaresDown && what.kind === 'square')) return route.abort('failed');
      // A square asked for and never answered, yes or no: left hanging for as long as the page lives.
      if (streets.squaresHang && what.kind === 'square') return undefined;
      const answer = (contentType, body, cache) => route.fulfill({
        status: 200, contentType, body, headers: { 'access-control-allow-origin': '*', 'cache-control': cache },
      });
      if (what.kind === 'style') return answer('application/json', JSON.stringify(fakeStyle()), 'max-age=86400, public');
      if (what.kind === 'planet') return answer('application/json', JSON.stringify(fakePlanet(streets.folder)), 'max-age=3600, public');
      if (what.kind === 'square') return answer('application/vnd.mapbox-vector-tile', fakeSquare(), 'max-age=315360000, public');
      // The letters of a name: none, and the map is drawn without the name.
      if (what.kind === 'letters') return answer('application/x-protobuf', Buffer.alloc(0), 'max-age=315360000, public');
      if (what.kind === 'signs') {
        return url.pathname.endsWith('.json')
          ? answer('application/json', '{}', 'max-age=86400, public')
          : answer('image/png', fakeSpritePng(), 'max-age=86400, public');
      }
      // Any other address of theirs is one this app has no business asking.
      return route.abort('blockedbyclient');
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
  // Another day, for the whole of the page: before anything of the app asks what day it is.
  if (clock) await page.addInitScript(shiftedClock, clockOffset(clock));
  for (const script of init) await page.addInitScript(script);
  // A phone told to use the map with north up (the app's own menu), unless the script is about the other one.
  if (!vector) {
    await page.addInitScript(() => { try { localStorage.setItem('aguila.entregas.choice.mapEngine', '"classic"'); } catch { /* fine */ } });
  }
  await page.goto(site.origin + where);

  return {
    page, context, errors, blocked, asked, tiles, esri, provider, ofm, streets,
    /** The words on the screen, one line. */
    text: async (selector = '#app') => (await page.locator(selector).innerText()).replace(/\s*\n\s*/g, ' | '),
    /** Whether the screen says this, whatever the stylesheet did to its capitals. */
    says: async (phrase, selector = '#app') => (await page.locator(selector).innerText())
      .replace(/\s*\n\s*/g, ' | ').toLowerCase().includes(String(phrase).toLowerCase()),
    /** The sheet on top, if any. */
    sheet: () => page.locator('.scrim:not(.scrim--closing) .sheet').last(),
    toasts: async () => page.locator('.toast').allInnerTexts(),
    moveTo: (lat, lng, acc = 6) => context.setGeolocation({ latitude: lat, longitude: lng, accuracy: acc }),
    /** From the next load on, the page's clock is this many ms further on: left on overnight, it is tomorrow. */
    later: (ms) => page.addInitScript(shiftedClock, ms),
    /** A farm road: `signal(false)` and nothing outside the phone answers; `signal(true)` and it is back. */
    signal: async (on) => { signal.down = !on; await context.setOffline(!on); },
    close: () => context.close(),
  };
}

/** Today as the app's pages see it: the browsers here are set to the kitchen's time zone. */
export const todayKey = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto' }).format(new Date());

/* --- Another day ------------------------------------------------------------------ */

/*
 * What a screen says depends on the day it is — a kitchen that serves Monday
 * to Saturday has a Sunday every week — and a script that can only run "today"
 * checks the Sundays one day in seven. So a page can be opened with its clock
 * moved: `open(site, { clock: { weekday: 0, hour: 10 } })` is the next Sunday
 * at ten, kitchen time, and the clock runs on from there. Only the page's own
 * idea of the time moves; the database's stays where it is.
 */

const ZONE = 'America/Toronto';

/** How far to move a clock so it is that weekday (0 = Sunday) and time in the kitchen, `weeks` weeks on. */
export function clockOffset({ weekday, hour = 10, minute = 0, weeks = 0 }) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: ZONE, weekday: 'short', hour: 'numeric', minute: 'numeric', hour12: false,
  }).formatToParts(new Date()).map((part) => [part.type, part.value]));
  const today = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday);
  const days = ((weekday - today + 7) % 7) + 7 * weeks;
  const minutes = (hour * 60 + minute) - ((Number(parts.hour) % 24) * 60 + Number(parts.minute));
  return days * 86400000 + minutes * 60000;
}

/** The day ("YYYY-MM-DD") a page opened with that clock believes it is; `plus` days after it. */
export const dayAt = (clock, plus = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: ZONE })
  .format(new Date(Date.now() + clockOffset(clock) + plus * 86400000));

/** Run in the page: `Date` moved by `offset` ms, and running. */
function shiftedClock(offset) {
  const Real = Date;
  function Shifted(...args) {
    if (!new.target) return new Real(Real.now() + offset).toString();
    return Reflect.construct(Real, args.length ? args : [Real.now() + offset], new.target);
  }
  Object.setPrototypeOf(Shifted, Real);
  Shifted.prototype = Real.prototype;
  Shifted.now = () => Real.now() + offset;
  globalThis.Date = Shifted;
}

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

/* --- One day to a script ------------------------------------------------------------- */

/**
 * A script takes the day when it starts (`todayKey()`), and the pages take it
 * from their own clock as they go. One that straddles midnight in the
 * kitchen's time zone sees two days — a caja's shift "left open yesterday", a
 * route "of another day" — and fails with nothing wrong in the code. The
 * longest script runs about five minutes: one that would start in the last
 * ten of the day waits for the next day instead.
 *
 * Here, as this file is loaded: before the script that loads it has asked
 * what day it is.
 */
async function clearOfMidnight() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: ZONE, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date());
  const of = (type) => Number(parts.find((part) => part.type === type)?.value) || 0;
  const left = 24 * 3600 - (of('hour') * 3600 + of('minute') * 60 + of('second'));
  if (left > 10 * 60) return;
  console.log(`(the kitchen's day ends in ${left} s: waiting for the next one, so that this script sees a single day)`);
  await sleep((left + 5) * 1000);
}
await clearOfMidnight();
