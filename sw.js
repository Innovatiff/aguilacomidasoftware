/**
 * Service worker.
 *
 * Caches the app shell so it opens on a farm road with no signal. Two rules
 * keep that from turning into a stale app:
 *
 *   - Application code is network-first, so a deployed fix is live on the next
 *     load rather than the one after it. The cache is the offline fallback.
 *   - Firestore and Auth traffic is never touched. The SDK has its own offline
 *     layer, and a stale cached API response is worse than no response.
 *
 * Bump VERSION when the shell list changes; `activate` drops every older cache.
 */

const VERSION = 'aguila-panel-v8';

/*
 * Everything the delivery app is made of, kept from the first time the phone
 * opens it — not one file at a time as each is used. That app is opened once
 * at the kitchen, with Wi-Fi, and the next time is on a farm road: whatever
 * was not kept by then is a screen that does not open. The list is checked
 * against the app's own imports by tests/unit/sw.test.mjs, so a new file
 * cannot be left out of it by forgetting.
 */
const ENTREGAS = [
  './js/data/delivery.js',
  './js/data/farms.js',
  './js/data/map-provider.js',
  './js/data/maps.js',
  './js/data/movements.js',
  './js/data/packing.js',
  './js/data/roads.js',
  './js/entregas/actions.js',
  './js/entregas/awake.js',
  './js/entregas/device.js',
  './js/entregas/frame.js',
  './js/entregas/gps.js',
  './js/entregas/local.js',
  './js/entregas/main.js',
  './js/entregas/map.js',
  './js/entregas/session.js',
  './js/entregas/share.js',
  './js/entregas/state.js',
  './js/entregas/sync.js',
  './js/entregas/trail.js',
  './js/entregas/views/activate.js',
  './js/entregas/views/build.js',
  './js/entregas/views/capture.js',
  './js/entregas/views/deliver.js',
  './js/entregas/views/home.js',
  './js/entregas/views/menu.js',
  './js/entregas/views/pin.js',
  './js/entregas/views/places.js',
  './js/entregas/views/plan.js',
  './js/firebase.js',
  './js/lib/billing.js',
  './js/lib/board.js',
  './js/lib/dates.js',
  './js/lib/diet.js',
  './js/lib/dom.js',
  './js/lib/esri.js',
  './js/lib/format.js',
  './js/lib/i18n-en.js',
  './js/lib/i18n.js',
  './js/lib/icons.js',
  './js/lib/model.js',
  './js/lib/movements.js',
  './js/lib/packing.js',
  './js/lib/pin.js',
  './js/lib/pricing.js',
  './js/lib/route.js',
  './js/ui/kit.js',
  './js/ui/lang.js',
  './js/ui/overlay.js',
  './js/ui/route-plan.js',
  './js/ui/sortable.js',
  './js/vendor/leaflet/leaflet-src.esm.js',
  './js/version.js',
  'https://www.gstatic.com/firebasejs/12.17.1/firebase-app.js',
  'https://www.gstatic.com/firebasejs/12.17.1/firebase-auth.js',
  'https://www.gstatic.com/firebasejs/12.17.1/firebase-firestore.js',
];

const SHELL = [
  './',
  './index.html',
  './empaque.html',
  './entregas.html',
  './manifest.webmanifest',
  './empaque.webmanifest',
  './entregas.webmanifest',
  './css/tokens.css',
  './css/base.css',
  './css/components.css',
  './css/screens.css',
  './css/pos.css',
  './css/print.css',
  './css/entregas.css',
  './js/vendor/leaflet/leaflet.css',
  './assets/icon.svg',
  './assets/icon-180.png',
  './assets/empaque.svg',
  './assets/empaque-180.png',
  './assets/entregas.svg',
  './assets/entregas-180.png',
  './js/app.js',
  ...ENTREGAS,
];

/**
 * Which document answers a navigation nothing else could.
 *
 * There are three entry points and they are not interchangeable: falling back
 * to the panel would drop a kitchen computer, offline, into the manager's app
 * with a rail full of screens it is not supposed to have — and a delivery
 * phone, on a farm road with no signal, onto a sign-in page for an app its
 * account cannot open.
 */
const shellFor = (pathname) => {
  if (pathname.includes('entregas')) return './entregas.html';
  return pathname.includes('empaque') ? './empaque.html' : './index.html';
};

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(VERSION)
      // addAll fails the whole install if any single file 404s; tolerate that
      // so a missing optional asset can never brick the app.
      .then((cache) => Promise.allSettled(SHELL.map((url) => cache.add(url))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      // The squares of the map are kept across versions: the roads did not
      // change because the app did.
      .then((keys) => Promise.all(keys.filter((key) => key !== VERSION && key !== MAP_CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

/*
 * The store of a version before this one, come back.
 *
 * The worker being replaced may still be answering a page at the moment it
 * is replaced — and it writes what it fetched into its own store, by name,
 * after `activate` above has dropped that store. What is left is a small
 * store of the old name that nothing would remove until the next version.
 * So each time the app is opened, a store of an *earlier* number goes. Only
 * earlier: one with a later number belongs to a version that is installing
 * right now, and is not this worker's to touch.
 */
const [, FAMILY, NUMBER] = /^(.*-v)(\d+)$/.exec(VERSION) || [];
const isEarlier = (key) => {
  const found = /^(.*-v)(\d+)$/.exec(key);
  return !!FAMILY && !!found && found[1] === FAMILY && Number(found[2]) < Number(NUMBER);
};
const dropEarlier = () => caches.keys()
  .then((keys) => Promise.all(keys.filter(isEarlier).map((key) => caches.delete(key))))
  .catch(() => { /* next time */ });

/* --- The squares of the map -------------------------------------------------
 *
 * The delivery app draws its streets from OpenStreetMap's map tiles
 * (js/entregas/map.js). A van drives the same roads every morning, and part
 * of them has no signal — so a square that has been seen once is kept here
 * and answered from the phone from then on. That is also what their
 * conditions ask for: keep what you were given instead of asking again.
 *
 * Only what somebody actually looked at is kept; nothing is fetched ahead —
 * their conditions forbid "saving an area for later", and this does not: it
 * is the same squares the driver already saw, shown again. After a week a
 * square is asked for again when there is signal (their own answer says a
 * week is how long one may be shown while it is being checked), and the old
 * one is still used when there is none. When there are too many, the ones
 * kept longest ago go first.
 */

const MAP_HOST = 'tile.openstreetmap.org';
const MAP_CACHE = 'aguila-map-v1';
const MAP_MOST = 3000;                              // about 30 MB of squares
const MAP_FRESH = 7 * 24 * 60 * 60 * 1000;
let mapPuts = 0;

const keptAt = (response) => Number(response.headers.get('x-kept')) || 0;

async function mapTile(request) {
  const cache = await caches.open(MAP_CACHE);
  const hit = await cache.match(request);
  if (hit && Date.now() - keptAt(hit) < MAP_FRESH) return hit;
  try {
    const response = await fetch(request);
    if (!response.ok) return hit || response;
    // Kept with the day it was kept on; the answer itself is handed back as it came.
    const copy = await response.clone().blob();
    cache.put(request, new Response(copy, {
      status: 200,
      headers: { 'content-type': response.headers.get('content-type') || 'image/png', 'x-kept': String(Date.now()) },
    })).then(() => {
      mapPuts += 1;
      if (mapPuts % 60 === 0) trimMap(cache);
    }).catch(() => { /* a full phone keeps what it has */ });
    return response;
  } catch (error) {
    if (hit) return hit;
    throw error;
  }
}

async function trimMap(cache) {
  const keys = await cache.keys();
  if (keys.length <= MAP_MOST) return;
  // In the order they were kept: the oldest first.
  await Promise.all(keys.slice(0, keys.length - MAP_MOST + 200).map((key) => cache.delete(key)));
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  const isApi = /googleapis\.com|firebaseio\.com|firebaseapp\.com|identitytoolkit/.test(url.hostname);
  if (isApi) return;   // let the Firebase SDK handle its own offline behaviour

  // The map provider's addresses (the satellite picture, a road asked for —
  // js/data/maps.js) are not this worker's to keep either. Their conditions
  // allow what their own caching headers allow and nothing longer, and the
  // browser's own cache does exactly that without being told.
  if (/(^|\.)arcgis\.com$/.test(url.hostname)) return;

  if (url.hostname === MAP_HOST) {
    event.respondWith(mapTile(request));
    return;
  }

  const sameOrigin = url.origin === self.location.origin;
  const isAppCode = sameOrigin
    && (request.mode === 'navigate' || /\.(?:html|js|css|webmanifest)$/.test(url.pathname));

  /*
   * Application code is network-first.
   *
   * Cache-first was wrong here: a released fix would sit behind the old copy
   * until the *next* load, so people kept using a version that had already
   * been replaced — and a stale bundle is far worse than a slow one. The cache
   * is still the fallback, so the app opens on a farm road with no signal; it
   * is just no longer the preferred answer when the network can reply.
   */
  if (isAppCode) {
    if (request.mode === 'navigate') event.waitUntil(dropEarlier());
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(VERSION).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => caches.match(request)
          .then((hit) => hit || caches.match(shellFor(url.pathname)))),
    );
    return;
  }

  // Fonts, icons and other static assets: cache first, refresh behind it.
  event.respondWith(
    caches.match(request).then((hit) => {
      const network = fetch(request).then((response) => {
        if (response.ok && (sameOrigin || url.hostname.endsWith('gstatic.com'))) {
          const copy = response.clone();
          caches.open(VERSION).then((cache) => cache.put(request, copy));
        }
        return response;
      }).catch(() => hit);
      return hit || network;
    }),
  );
});
