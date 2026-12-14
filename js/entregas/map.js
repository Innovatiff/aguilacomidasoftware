/**
 * The map of a delivery: the streets, the road to drive, the stops and the van.
 *
 * The screen that uses it («Entregar», views/deliver.js) talks about lines,
 * pins and a van, and about two ways of looking — a few places framed
 * together (`show`), or on the van and moving with it (`drive`). Which map
 * library draws that is decided here, and the screen never knows:
 *
 *   **The map that turns** (map-gl.js) — it faces the way the van is going and
 *   leans back to show the road ahead, as the map of a car does, with every
 *   street name the right way up. It draws the streets itself, on the phone,
 *   which takes a phone from about 2021 on, a large library and a street
 *   service of its own (OpenFreeMap).
 *
 *   **The map with north up** (map-classic.js) — the one this app has always
 *   had. It works on every phone and asks for nothing but pictures.
 *
 * A phone gets the first when it can run it, and the second otherwise —
 * without anybody choosing, and without the screen waiting on it:
 *
 *   - a phone that cannot draw that way is never even sent the library;
 *   - if the library, its description of the streets or the streets
 *     themselves do not come — no signal on the very first day, their service
 *     down — the other map is there within a few seconds, and stays for that
 *     visit;
 *   - if the map that turns takes the page down with it twice running (an
 *     old phone, short of memory), this phone stops trying it until the next
 *     version of the app;
 *   - and it can be switched off: for one phone (the app's own menu), or for
 *     all of them at once from the office (panel → Entregas → Mapa).
 *
 * Whatever was drawn before the map was there, or before one map took over
 * from the other, is remembered here and drawn again on the one that came.
 */

import { createClassicMap } from './map-classic.js';
import { loadStyle } from './map-style.js';
import { choice, setChoice } from './local.js';
import { VERSION } from '../version.js';

/** How long the map that turns is waited for before the other one is put there instead. */
const WAIT = 5000;
/** Up and drawing for this long, it is taken to run on this phone. */
const STEADY = 8000;
/** After the page died twice with it up, it is not tried again for this long — or until the app's next version. */
const REST = 3 * 24 * 60 * 60 * 1000;

/* --- Whether this phone can, and may ------------------------------------------------------ */

let able = null;

/** Whether this browser can draw the map that turns at all. Asked once. */
export function canTurn() {
  if (able !== null) return able;
  able = false;
  try {
    if (typeof Worker === 'function' && typeof WebGL2RenderingContext !== 'undefined') {
      const surface = document.createElement('canvas').getContext('webgl2');
      able = !!surface;
      surface?.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch { able = false; }
  return able;
}

/*
 * A page that dies with the map up cannot say so. So it is written down that
 * the map is being tried, and crossed out when it turns out well — it ran for
 * a while, or the screen was closed, or the page was left in the ordinary
 * way. A note still there the next time is a page that died in between.
 */
const TRY = 'mapTurnTry';
const tries = () => {
  const had = choice(TRY, null);
  return had && had.v === VERSION.n ? had : null;
};
/** How many times running the page died with it up. */
const deaths = (had = tries()) => (had ? (had.n || 0) + (had.open ? 1 : 0) : 0);
const noteTry = () => setChoice(TRY, { v: VERSION.n, n: deaths() >= 2 ? 0 : deaths(), open: true, at: Date.now() });
const noteWell = () => setChoice(TRY, null);
const noteClosed = () => {
  const had = tries();
  if (!had?.open) return;
  // With no death on the books there is nothing left to remember.
  setChoice(TRY, had.n ? { ...had, open: false } : null);
};

/** This phone's own choice: 'auto' — the map that turns when it can — or 'classic'. */
export const mapChoice = () => (choice('mapEngine', 'auto') === 'classic' ? 'classic' : 'auto');
export const setMapChoice = (kind) => setChoice('mapEngine', kind === 'classic' ? 'classic' : null);

function mayTurn(classic) {
  if (classic || mapChoice() === 'classic') return false;
  const had = tries();
  if (had && deaths(had) >= 2 && Date.now() - (had.at || 0) < REST) return false;
  return canTurn();
}

/* --- What the map that turns is made of ------------------------------------------------------ */

let sheet = null;

/** The library's own stylesheet, put on the page once — before this app's, which has the last word. */
function sheetIn() {
  sheet = sheet || new Promise((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = new URL('../vendor/maplibre/maplibre-gl.css', import.meta.url).href;
    link.onload = () => resolve();
    link.onerror = () => { link.remove(); sheet = null; reject(new Error('stylesheet')); };
    const own = document.querySelector('link[rel="stylesheet"][href*="entregas.css"]');
    if (own) own.before(link); else document.head.appendChild(link);
  });
  return sheet;
}

/**
 * @param {HTMLElement} host   an element with a size; the map fills it
 * @param {object}   [how]
 * @param {object}   [how.center]      `{ lat, lng }` to open on
 * @param {boolean}  [how.classic]     the office said: the map with north up, on every phone
 * @param {Function} [how.onPick]      (stopKey) — a pin was tapped
 * @param {Function} [how.onUserMove]  the map was moved, zoomed or turned by hand
 * @param {Function} [how.onResize]    the box the map lives in changed size
 * @param {Function} [how.onEngine]    ('wait' | 'gl' | 'classic') — which map is on the screen, as it changes
 * @param {Function} [how.onTurn]      ({ bearing, pitch }) — which way the map faces and how far it leans, as they change
 */
export function createMap(host, {
  center = null, classic = false, onPick, onUserMove, onResize, onEngine, onTurn,
} = {}) {
  let engine = null;            // the map on the screen, once there is one
  let name = '';                // 'wait' | 'gl' | 'classic'
  let layer = null;             // the element that map lives in
  let trying = null;            // the map that turns, while it is still coming: { map, layer }
  let tried = false;            // this visit put the map that turns up, or began to
  let gone = false;
  let waitTimer = null;
  let steadyTimer = null;

  // What was last drawn, to draw it again on a map that comes later.
  const memo = { lines: [], pins: [], van: null, base: null, view: null };

  /**
   * Says which map is on the screen. A moment later, not in the same breath:
   * the first time is while this map is still being made, and whoever is
   * listening does not have it in hand yet.
   */
  const say = (next) => {
    name = next;
    host.dataset.engine = next;
    queueMicrotask(() => {
      if (gone || name !== next) return;
      // A map with north up neither turns nor leans.
      if (next !== 'gl') onTurn?.({ bearing: 0, pitch: 0 });
      onEngine?.(next);
    });
  };

  const newLayer = () => {
    const box = document.createElement('div');
    box.className = 'ent-map__layer';
    host.appendChild(box);
    return box;
  };

  /** Everything said so far, said to the map that is there now. */
  function replay() {
    if (memo.base) engine.setBase(memo.base.kind, memo.base.how);
    engine.drawLines(memo.lines);
    engine.drawPins(memo.pins);
    if (memo.van) engine.drawVan(memo.van, { glide: 0 });
    if (memo.view?.kind === 'drive') engine.drive(memo.view.how);
    else if (memo.view) engine.show(memo.view.points, { ...memo.view.how, animate: false });
  }

  // Left in the ordinary way — closed, or put behind another app: whatever becomes of the page then, the map did not do it.
  const onPageHide = () => noteClosed();
  const onHidden = () => { if (document.visibilityState === 'hidden') noteClosed(); };

  function dropTurning() {
    clearTimeout(waitTimer);
    clearTimeout(steadyTimer);
    const was = trying || (name === 'gl' ? { map: engine, layer } : null);
    trying = null;
    if (!was) return;
    try { was.map?.destroy(); } catch { /* it is going either way */ }
    was.layer?.remove();
    if (name === 'gl') { engine = null; layer = null; }
  }

  function useClassic() {
    if (gone || name === 'classic') return;
    dropTurning();
    // Crossed out only by a visit that was trying it — one the map that turns
    // did not take down. A visit that came straight here because the page
    // died twice has nothing to cross out: it used to, which wiped the second
    // death off the books, and the phone went back to the map that kills it
    // on every other opening instead of resting from it.
    if (tried) noteClosed();
    layer = newLayer();
    engine = createClassicMap(layer, { center, onPick, onUserMove, onResize });
    say('classic');
    replay();
  }

  async function tryTurning() {
    say('wait');
    noteTry();
    tried = true;
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onHidden);
    // Should it not be there in time, the other map is.
    waitTimer = setTimeout(useClassic, WAIT);
    try {
      const [made, drawn] = await Promise.all([import('./map-gl.js'), loadStyle({ ms: WAIT }), sheetIn()]);
      if (gone || name !== 'wait') return;
      const box = newLayer();
      trying = { map: null, layer: box };
      trying.map = made.createGlMap(box, {
        ...drawn,
        center,
        onPick,
        onUserMove,
        onResize,
        onTurn: (turn) => { if (name === 'gl') onTurn?.(turn); },
        onReady: () => {
          if (gone || name !== 'wait' || !trying) return;
          clearTimeout(waitTimer);
          engine = trying.map;
          layer = trying.layer;
          trying = null;
          say('gl');
          replay();
          steadyTimer = setTimeout(noteWell, STEADY);
        },
        // It could not start, or cannot go on: the other map takes its place.
        onDead: () => useClassic(),
      });
    } catch {
      // The library, its stylesheet or the description of the streets did not come — or this phone cannot draw it after all.
      useClassic();
    }
  }

  if (mayTurn(classic)) tryTurning();
  else useClassic();

  return {
    /** Which map is on the screen: 'wait' (none yet) | 'gl' (the one that turns) | 'classic'. */
    engine: () => name,

    /**
     * The office's word, heard after the map was made: 'classic' puts the
     * map with north up there now. Back to 'auto' waits for the next time the
     * screen is opened — a map is not swapped twice under somebody driving.
     */
    prefer(kind) { if (kind === 'classic') useClassic(); },

    /**
     * The roads. `list` is `[{ path: [[lat, lng], …], kind, theirs }]` with
     * `kind` one of 'now' | 'plan' | 'gone' | 'guess' | 'reach'; the road in
     * hand goes on top. `theirs`: the map provider drew it, and is credited.
     */
    drawLines(list) {
      memo.lines = list || [];
      engine?.drawLines(memo.lines);
    },

    /**
     * Which picture is under everything: 'streets', or 'above' — the
     * satellite picture, which needs where its squares are (`url`), whose it
     * is (`credit`, their own words) and what to do if it will not load
     * (`onFail`, told once).
     *
     * @returns {string} the picture now showing
     */
    setBase(kind, how = {}) {
      const real = kind === 'above' && how.url ? 'above' : 'streets';
      memo.base = { kind: real, how };
      engine?.setBase(real, how);
      return real;
    },

    /**
     * The places. `list` is `[{ key, point, label, state }]` with `state` one
     * of 'next' | 'todo' | 'done' | 'home'.
     */
    drawPins(list) {
      memo.pins = list || [];
      engine?.drawPins(memo.pins);
    },

    /**
     * Where the van is: `{ lat, lng, acc, heading }`, or null to take it off
     * the map. `heading` — degrees from north — only while it is moving: with
     * it the dot is an arrow that way. With `glide` (milliseconds) it slides
     * there from where it is drawn, rather than being put there.
     */
    drawVan(fix, how) {
      memo.van = fix ? { ...fix } : null;
      engine?.drawVan(fix, how);
    },

    /**
     * Keeps the map on the van: close in (`zoom`) and moving with it, looking
     * ahead of it the way it is going (`heading`, degrees from north, or null
     * when it is standing). On the map that turns, and with `turn`, the map
     * also faces that way and leans back — and while the van stands, the way
     * it was going last (`facing`). Said again at every reading. Until
     * `release`, or until something else is shown.
     */
    drive(how = {}) {
      memo.view = { kind: 'drive', how };
      engine?.drive(how);
    },

    /** Lets go of the van: the map stays where it is. */
    release() {
      if (memo.view?.kind === 'drive') memo.view = null;
      engine?.release();
    },

    /**
     * Brings these points into view, north up — one point is centred,
     * several are framed. `head` and `foot`: more room, in pixels, at the top
     * and at the bottom, when a button is sitting over a corner there.
     */
    show(points, how = {}) {
      memo.view = { kind: 'show', points, how };
      engine?.show(points, how);
    },

    /** Turns the map north up and flat again, where it is. (The map with north up already is.) */
    north() { engine?.north?.(); },

    /** After the box the map lives in changed size. */
    resize() { engine?.resize(); },

    /** Takes the map away, whichever it is and however far it got. */
    destroy() {
      gone = true;
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onHidden);
      const turning = name === 'gl' || name === 'wait';
      dropTurning();
      // Closed by hand: whatever it was doing, the page did not die of it.
      if (turning) noteClosed();
      if (name === 'classic') { try { engine?.destroy(); } catch { /* it is going either way */ } }
      engine = null;
    },
  };
}
