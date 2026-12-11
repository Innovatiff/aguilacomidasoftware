/**
 * The map of a delivery that turns with the van.
 *
 * One of the two engines map.js chooses between, and the one a phone gets
 * when it can run it. The other (map-classic.js) shows the streets as
 * pictures, with their names painted on them — turned, half of those names
 * would be upside down, so that map never turns. This one is given the
 * *shapes* of the streets and draws them itself (MapLibre, js/vendor/maplibre):
 * it can face the way the van is going and lean back to show the road ahead,
 * as the map of a car does, and every name is still the right way up.
 *
 * **Where the streets come from.** OpenFreeMap (openfreemap.org): the same
 * OpenStreetMap streets as the other map, as shapes; free, with no account
 * and no key. What is asked of them is the squares of map on the screen, the
 * letters to write the names with and the little signs — no names of ours, no
 * stops, no account. Their conditions are met here: the credit is on the map
 * (theirs opens from the tag in the corner); a square that has been seen is
 * kept on the phone (sw.js) and nothing is fetched ahead of what somebody is
 * looking at. They promise nothing in return, and say so. So this file never
 * holds the screen: if their map does not come, or stops coming, it says so
 * (`onDead`) and map.js puts the other map in its place.
 *
 * **Two ways of looking**, as on the other map. Framed (`show`): a few places
 * brought into view together, north up and seen from straight above — where
 * is the next door. Or on the van (`drive`): close in and moving with it —
 * facing the way it is going and leaning back, with the van low on the screen
 * and the road ahead of it filling the rest; or, for whoever prefers it,
 * north up and flat. Nothing jumps from one to the other: the map turns,
 * leans and closes in a little each frame until it is there.
 *
 * It costs what it has to and no more. A frame is drawn only when the map
 * would move by a pixel of the phone's own; with the van standing and the
 * map where it should be, nothing runs until the next reading.
 *
 * **The view from above.** The map provider's picture (js/data/maps.js) goes
 * under the roads and the names, which stay — so from above the streets still
 * say what they are called. The picture is theirs and says so; it is not kept
 * by this app; and if it will not load, whoever asked for it is told.
 */

import * as gl from '../vendor/maplibre/maplibre-gl.js';
import {
  VAN, VAN_SIZE, TOO_FAR_TO_GLIDE, LINES, LINES_ABOVE, markOf, sortedLines, creditCorner,
} from './map-parts.js';
import {
  LINES_ID, REACH_ID, ABOVE_ID, DRAWN, lineLayer, paintOf,
} from './map-style.js';

// The half of the library that runs off the page's own thread, and where it is.
gl.setWorkerUrl(new URL('../vendor/maplibre/maplibre-gl-worker.js', import.meta.url).href);
// «Entregar» is opened many times a morning: what the library starts is started once and kept.
try { gl.prewarm(); } catch { /* it starts with the first map instead */ }

/** Degrees the map leans back while it faces the way the van is going. */
const TILT = 50;
/** How far down its box the van sits then: the road ahead gets the rest. */
const VAN_AT = 0.7;
/** North up, the map looks this much of its box ahead of the van instead. */
const LEAD = 0.2;
/** Milliseconds for the map to close most of the way: onto the van · round to its course · to its tilt and zoom. */
const GLUE = 160;
const TURN = 650;
const LEAN = 450;
/** …and when it was asked to by hand — put on the van, or told which way is up — for this long it does both in this time. */
const ASKED = 1400;
const BRISK = 240;
/** A course that changed by less than this is the same course: the map does not fidget. */
const SAME_COURSE = 2;
/** Milliseconds a framed view takes to arrive. */
const ARRIVE = 700;
/** With signal, the first square of streets is on the map within this of the map being ready — or this map is not working here. */
const STREETS_BY = 15000;

const NO_PAD = { top: 0, bottom: 0, left: 0, right: 0 };

/**
 * The other map counts its zoom in squares 256 pixels wide, this one in
 * squares of 512: the same view is one less here. The screen that uses both
 * says it the first way.
 */
const zoomOf = (theirs) => theirs - 1;

/** Metres one pixel of the map covers, at a latitude and a zoom (this map's). */
const metresPerPixel = (lat, zoom) => (40075016.686 * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** zoom);

/** Where a point is on the flat map of the world: `{ x, y }`, each from 0 to 1. */
const flat = (point) => {
  const lat = (Math.max(-85, Math.min(85, point.lat)) * Math.PI) / 180;
  return { x: (point.lng + 180) / 360, y: (1 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / Math.PI) / 2 };
};
const unflat = ({ x, y }) => ({
  lng: x * 360 - 180,
  lat: (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI,
});

/** The short way round from one compass direction to another, in degrees: −180 to 180. */
const round = (from, to) => ((to - from) % 360 + 540) % 360 - 180;

/**
 * @param {HTMLElement} host   an element with a size; the map fills it
 * @param {object}   how
 * @param {object}   how.style         how the streets are drawn (map-style.js, `loadStyle`)…
 * @param {string}   how.streets       …and the name it gives the source of its streets
 * @param {object}   [how.center]      `{ lat, lng }` to open on
 * @param {Function} [how.onPick]      (stopKey) — a pin was tapped
 * @param {Function} [how.onUserMove]  the map was moved, zoomed or turned by hand
 * @param {Function} [how.onResize]    the box the map lives in changed size
 * @param {Function} [how.onTurn]      ({ bearing, pitch }) — which way the map faces and how far it leans, as they change
 * @param {Function} [how.onReady]     the streets can be drawn: the map can be used from here on
 * @param {Function} [how.onDead]      (why) — it cannot go on: 'streets' | 'squares' | 'lost'
 */
export function createGlMap(host, {
  style, streets, center = null, onPick, onUserMove, onResize, onTurn, onReady, onDead,
}) {
  let gone = false;
  let ready = false;
  let dead = false;

  const map = new gl.Map({
    container: host,
    style,
    center: center ? [center.lng, center.lat] : [-40, 23],
    zoom: center ? zoomOf(14) : 1,
    minZoom: zoomOf(4),
    maxZoom: zoomOf(19),
    maxPitch: 60,
    // The credit is this app's own corner (map-parts.js), the same on both maps.
    attributionControl: false,
    maplibreLogo: false,
    // Told by this file, which also has to tell whoever is framing things on it.
    trackResize: false,
    // One finger moves it, two zoom and turn it. Nothing else: no leaning it by hand, no keys.
    dragRotate: false,
    touchPitch: false,
    pitchWithRotate: false,
    keyboard: false,
    boxZoom: false,
    // A phone with three pixels to the page's one draws more than twice as much for a difference nobody sees from a van.
    pixelRatio: Math.min(globalThis.devicePixelRatio || 1, 2),
  });

  /* --- Whether it can go on --------------------------------------------------------- */

  /** Says, once, that this map cannot go on. Not from inside the map's own doings: a moment later. */
  const giveUp = (why) => {
    if (dead || gone) return;
    dead = true;
    setTimeout(() => { if (!gone) onDead?.(why); }, 0);
  };

  let squaresCame = 0;          // squares of streets that arrived
  let squaresFailed = 0;        // …and that could not be had
  let above = null;             // the picture from above, while it is showing: { came, failed, told, onFail }

  map.on('error', (event) => {
    const from = event?.sourceId;
    if (above && from === ABOVE_ID) {
      above.failed += 1;
      // Not one square came and several were refused: the key, or the signal.
      if (!above.came && above.failed >= 4 && !above.told) { above.told = true; above.onFail?.(); }
      return;
    }
    if (!ready) {
      // Where the squares of streets are did not come: there is nothing to draw them from.
      // (A sign or a letter that did not come is not that: the map is drawn without it.)
      if (from === streets && !event.tile) giveUp('streets');
      return;
    }
    if (from === streets && event.tile) {
      squaresFailed += 1;
      // With signal, and not one square of streets: their map is not answering. (With none, the other map would have nothing either.)
      if (!squaresCame && squaresFailed >= 3 && navigator.onLine !== false) giveUp('squares');
    }
  });

  map.on('sourcedata', (event) => {
    if (event.sourceId === streets) {
      if (event.tile) squaresCame += 1;
      else if (!ready && event.sourceDataType === 'metadata') arrive();
    } else if (above && event.sourceId === ABOVE_ID && event.tile) above.came += 1;
  });
  // However it got there: a map that says it is whole can be used.
  map.once('load', () => arrive());

  let streetsTimer = null;
  function arrive() {
    if (ready || dead || gone) return;
    ready = true;
    // Said a moment later, not from inside the map's own doings: whoever hears it starts drawing on the map at once.
    setTimeout(() => { if (!gone && !dead) onReady?.(); }, 0);
    // Ready is not drawn. A square that fails says so (above); one that never comes at all says
    // nothing — a connection that hangs, or the half of the library that reads the squares not
    // running on this phone. So the map is given a while to show its first street, and no more.
    streetsTimer = setTimeout(() => {
      if (!squaresCame && navigator.onLine !== false) giveUp('squares');
    }, STREETS_BY);
  }

  // The phone took the drawing surface away (it does, from a page left in the
  // background for long). It usually gives it back; a map that stays blank
  // with the screen on is one that did not get it back.
  let lost = false;
  let lostTimer = null;
  const mindLost = () => {
    clearTimeout(lostTimer);
    if (lost && !gone && document.visibilityState === 'visible') lostTimer = setTimeout(() => { if (lost) giveUp('lost'); }, 4000);
  };
  map.on('webglcontextlost', () => { lost = true; mindLost(); });
  map.on('webglcontextrestored', () => {
    lost = false;
    clearTimeout(lostTimer);
    // Whatever it kept of the roads through that, it is handed them again.
    linesSaid = '';
    reachSaid = '';
    try { putLines(); } catch { /* at the next reading, then */ }
  });
  document.addEventListener('visibilitychange', mindLost);

  /* --- Whose map it is ------------------------------------------------------------------ */

  // In the corner, outside what the map listens to: a tap on it is not a tap on the map.
  const creditBox = document.createElement('div');
  creditBox.className = 'ent-credit ent-credit--own';
  host.appendChild(creditBox);
  const corner = creditCorner(creditBox);
  let theirWords = '';          // whose the picture showing is, as its own service says it
  let roadsTheirs = false;      // a road on the map was drawn by the provider
  const drawCredit = () => corner.draw({
    streets: true, drawn: true, theirs: !!above || roadsTheirs, words: above ? theirWords : '',
  });
  map.on('click', () => corner.fold());

  /* --- A hand on the map --------------------------------------------------------------- */

  // What the map does by itself carries no finger with it; what a hand does, does.
  map.on('movestart', (event) => {
    if (!event.originalEvent) return;
    corner.fold();
    onUserMove?.();
  });

  // Which way it faces and how far it leans, said as it changes — to whoever draws the compass.
  const said = { bearing: 0, pitch: 0 };
  const sayTurn = () => {
    const bearing = map.getBearing();
    const pitch = map.getPitch();
    // Every half degree — and always the moment it is exactly north up and flat again, or stops being.
    const straight = bearing === 0 && pitch === 0;
    const wasStraight = said.bearing === 0 && said.pitch === 0;
    if (straight === wasStraight && Math.abs(round(said.bearing, bearing)) < 0.5 && Math.abs(pitch - said.pitch) < 1) return;
    said.bearing = bearing;
    said.pitch = pitch;
    onTurn?.({ bearing, pitch });
  };
  map.on('rotate', sayTurn);
  map.on('pitch', sayTurn);

  // Where the map is looking, written on its box a few times a second: for whoever checks the screen.
  let noteTimer = null;
  let notedAt = 0;
  const note = () => {
    noteTimer = null;
    if (gone) return;
    notedAt = performance.now();
    const at = map.getCenter();
    host.dataset.cam = [map.getZoom().toFixed(2), map.getBearing().toFixed(1), map.getPitch().toFixed(1),
      at.lat.toFixed(5), at.lng.toFixed(5)].join(',');
  };
  map.on('move', () => {
    if (!noteTimer) noteTimer = setTimeout(note, Math.max(0, 150 - (performance.now() - notedAt)));
  });
  note();

  /* --- The van, and the map on it ------------------------------------------------------ */

  let vanMark = null;
  let vanBox = null;
  let vanRing = null;
  let ringMetres = 0;           // the size of the doubt, as a radius
  let shown = null;             // where the van is drawn now: { lat, lng }
  let slide = null;             // { from, to, t0, ms } while it is being slid
  let turn = 0;                 // the arrow's direction as drawn…
  let turnTo = 0;               // …and the one it is turning to
  let driving = null;           // { zoom, heading, facing, turn } while the map is kept on the van
  let cam = null;               // where the map is easing to, a little each frame
  let put = null;               // …and what it was last told
  let briskUntil = 0;           // until when it turns and leans briskly: somebody just asked
  let loop = 0;
  let lastFrame = 0;

  /** The camera as the map has it. */
  const read = () => {
    const at = map.getCenter();
    const pad = map.getPadding() || {};
    return {
      lng: at.lng, lat: at.lat, zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch(),
      top: pad.top || 0, bottom: pad.bottom || 0, left: pad.left || 0, right: pad.right || 0,
    };
  };

  /** The circle the size of the doubt, in the pixels it takes at this zoom. */
  const sizeRing = () => {
    if (!vanRing || !shown) return;
    const wide = ringMetres > 0 ? (2 * ringMetres) / metresPerPixel(shown.lat, map.getZoom()) : 0;
    vanRing.style.width = `${wide.toFixed(1)}px`;
    vanRing.style.height = `${wide.toFixed(1)}px`;
  };
  map.on('zoom', sizeRing);

  /** Where the map on the van is headed: which way up, how far back, how close, and where on the screen the van sits. */
  function aim() {
    const high = host.clientHeight || 1;
    const wide = host.clientWidth || 1;
    const zoom = zoomOf(driving.zoom);
    if (driving.turn) {
      // Facing the way it is going; standing, the way it was going last. With nothing known yet, as it is.
      const course = driving.heading ?? driving.facing;
      const bearing = typeof course === 'number' && Math.abs(round(cam.wanted ?? cam.bearing, course)) >= SAME_COURSE
        ? course : (cam.wanted ?? cam.bearing);
      return { bearing, pitch: TILT, zoom, top: high * 2 * (VAN_AT - 0.5), bottom: 0, left: 0, right: 0 };
    }
    // North up and flat, looking a little ahead of the van the way it is going.
    const reach = typeof driving.heading === 'number' ? Math.min(wide, high) * LEAD : 0;
    const way = ((driving.heading || 0) * Math.PI) / 180;
    const x = Math.sin(way) * reach;
    const y = -Math.cos(way) * reach;
    return {
      bearing: 0, pitch: 0, zoom,
      top: y < 0 ? -2 * y : 0, bottom: y > 0 ? 2 * y : 0, left: x < 0 ? -2 * x : 0, right: x > 0 ? 2 * x : 0,
    };
  }

  function frame(now) {
    loop = 0;
    if (gone) return;
    const dt = Math.min(120, Math.max(1, now - lastFrame));
    lastFrame = now;
    const ease = (ms) => 1 - Math.exp(-dt / ms);
    let busy = false;

    if (slide) {
      const part = Math.min(1, (now - slide.t0) / slide.ms);
      shown = {
        lat: slide.from.lat + (slide.to.lat - slide.from.lat) * part,
        lng: slide.from.lng + (slide.to.lng - slide.from.lng) * part,
      };
      vanMark?.setLngLat([shown.lng, shown.lat]);
      if (part < 1) busy = true; else slide = null;
    }

    if (vanMark && Math.abs(turnTo - turn) > 0.4) {
      turn += (turnTo - turn) * ease(180);
      if (Math.abs(turnTo - turn) <= 0.4) turn = turnTo;
      vanMark.setRotation(turn);
      busy = true;
    }

    if (driving && shown && cam) {
      const to = aim();
      cam.wanted = to.bearing;
      cam.lng += (shown.lng - cam.lng) * ease(GLUE);
      cam.lat += (shown.lat - cam.lat) * ease(GLUE);
      // A course that changes as the van turns a corner is followed unhurried; a button is answered at once.
      const brisk = now < briskUntil;
      const lean = ease(brisk ? BRISK : LEAN);
      cam.bearing += round(cam.bearing, to.bearing) * ease(brisk ? BRISK : TURN);
      cam.pitch += (to.pitch - cam.pitch) * lean;
      cam.zoom += (to.zoom - cam.zoom) * lean;
      for (const side of ['top', 'bottom', 'left', 'right']) cam[side] += (to[side] - cam[side]) * lean;

      // What is left to close, in the pixels it would show as.
      const scale = metresPerPixel(cam.lat, cam.zoom);
      const metres = (a, b) => Math.hypot((a.lat - b.lat) * 111320, (a.lng - b.lng) * 111320 * Math.cos((a.lat * Math.PI) / 180));
      const left = Math.max(
        metres(cam, shown) / scale, Math.abs(round(cam.bearing, to.bearing)) * 4, Math.abs(to.pitch - cam.pitch) * 4,
        Math.abs(to.zoom - cam.zoom) * 300,
        Math.abs(to.top - cam.top), Math.abs(to.bottom - cam.bottom), Math.abs(to.left - cam.left), Math.abs(to.right - cam.right),
      );
      if (left < 0.3) Object.assign(cam, to, { lng: shown.lng, lat: shown.lat, wanted: to.bearing });
      else busy = true;

      // The map is told only when it would show: a pixel of the phone's own, or a fraction of a degree.
      const grain = 1 / (map.getPixelRatio() || 1);
      const moved = !put ? Infinity : Math.max(
        (metres(cam, put) / scale) / grain, Math.abs(round(put.bearing, cam.bearing)) * 10, Math.abs(cam.pitch - put.pitch) * 10,
        Math.abs(cam.zoom - put.zoom) * 400,
        Math.abs(cam.top - put.top), Math.abs(cam.bottom - put.bottom), Math.abs(cam.left - put.left), Math.abs(cam.right - put.right),
      );
      if (moved >= 1 || (!busy && moved > 0)) {
        put = { ...cam };
        map.jumpTo({
          center: [cam.lng, cam.lat], zoom: cam.zoom, bearing: cam.bearing, pitch: cam.pitch,
          padding: { top: cam.top, bottom: cam.bottom, left: cam.left, right: cam.right },
        });
        // Drawn now, in step with the pins: they are moved with the map, and would otherwise be a frame ahead of it.
        try { map.redraw(); } catch { /* it draws at its own next frame instead */ }
      }
    }
    if (busy) loop = requestAnimationFrame(frame);
  }
  const wake = () => {
    if (loop || gone) return;
    lastFrame = performance.now();
    loop = requestAnimationFrame(frame);
  };

  /* --- The box the map lives in ---------------------------------------------------------- */

  // The panel under the map grows and shrinks with what it has to say, and
  // the map's box with it. The map is told, and so is whoever is framing
  // things on it: what was in view may now be behind the panel.
  let observer = null;
  let seen = null;
  const fitBox = () => {
    const size = `${host.clientWidth}x${host.clientHeight}`;
    if (size === seen) return false;
    seen = size;
    map.resize();
    return true;
  };
  if (typeof ResizeObserver === 'function') {
    observer = new ResizeObserver(() => {
      const first = seen === null;
      if (!fitBox()) return;
      if (driving) wake();
      if (!first) onResize?.();
    });
    observer.observe(host);
  }

  /* --- Lines, pins --------------------------------------------------------------------- */

  let lastLines = [];
  let linesSaid = '';
  let reachSaid = '';
  const marks = new Map();      // a place's name → { marker, look }

  /** Enough of a line to tell it from another: its kind, how long it is, where it starts, ends and passes. */
  const tell = (one) => {
    const path = one.path;
    return [one.kind, path.length, path[0], path[path.length - 1], path[path.length >> 1]].join(':');
  };

  /** Hands the map the lines — when they are not the ones it already has: this is said again at every reading of the GPS. */
  function putLines() {
    const sorted = sortedLines(lastLines);
    const shape = (one, kind) => ({
      type: 'Feature', properties: { kind }, geometry: { type: 'LineString', coordinates: one.path.map(([lat, lng]) => [lng, lat]) },
    });
    // The roads…
    const roads = sorted.filter((one) => one.kind !== 'reach');
    const saying = roads.map(tell).join('|');
    if (saying !== linesSaid) {
      linesSaid = saying;
      const features = [];
      for (const one of roads) {
        if (one.kind === 'now') features.push(shape(one, 'nowEdge'));
        features.push(shape(one, LINES[one.kind] ? one.kind : 'plan'));
      }
      map.getSource(LINES_ID)?.setData({ type: 'FeatureCollection', features });
    }
    // …and, apart, the dotted line from the van, which is another one at every reading.
    const reach = sorted.filter((one) => one.kind === 'reach');
    const reaching = reach.map(tell).join('|');
    if (reaching !== reachSaid) {
      reachSaid = reaching;
      map.getSource(REACH_ID)?.setData({ type: 'FeatureCollection', features: reach.map((one) => shape(one, 'reach')) });
    }
    // A road the provider drew is credited to them, like their picture is.
    const theirs = sorted.some((one) => one.theirs);
    if (theirs !== roadsTheirs) { roadsTheirs = theirs; drawCredit(); }
  }

  /** The lines take the colours that read over what is under them. */
  function paintLines() {
    const look = above ? LINES_ABOVE : LINES;
    for (const kind of DRAWN) {
      const id = lineLayer(kind);
      if (!map.getLayer(id)) continue;
      for (const [name, value] of Object.entries(paintOf(look[kind]))) map.setPaintProperty(id, name, value);
    }
  }

  /*
   * While the picture from above is showing, the streets' own drawing under
   * it is not drawn at all — it would be work nobody sees — and the names
   * over it are written light on dark instead of dark on light: a photograph
   * of fields and roofs is a dark page. Both are put back as they were.
   */
  const OVER_PHOTO = { 'text-color': '#ffffff', 'text-halo-color': 'rgba(12, 16, 20, 0.85)', 'text-halo-width': 1.4 };
  let hidden = [];              // the layers switched off under the picture
  let relit = [];               // the names written light: [id, { what it was }]
  function coverStreets(on) {
    if (!on) {
      for (const id of hidden) { if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'visible'); }
      for (const [id, was] of relit) {
        if (!map.getLayer(id)) continue;
        for (const name of Object.keys(was)) map.setPaintProperty(id, name, was[name]);
      }
      hidden = [];
      relit = [];
      return;
    }
    let under = true;
    for (const id of map.getLayersOrder()) {
      if (id === ABOVE_ID) { under = false; continue; }
      const layer = map.getLayer(id);
      if (!layer) continue;
      if (under) {
        if (layer.type === 'background' || map.getLayoutProperty(id, 'visibility') === 'none') continue;
        map.setLayoutProperty(id, 'visibility', 'none');
        hidden.push(id);
      } else if (layer.type === 'symbol') {
        const was = {};
        for (const name of Object.keys(OVER_PHOTO)) {
          was[name] = map.getPaintProperty(id, name);
          map.setPaintProperty(id, name, OVER_PHOTO[name]);
        }
        relit.push([id, was]);
      }
    }
  }

  drawCredit();

  return {
    /**
     * The roads. `list` is `[{ path: [[lat, lng], …], kind }]` with `kind` one
     * of 'now' | 'plan' | 'gone' | 'guess' | 'reach'; the road in hand goes on top.
     */
    drawLines(list) {
      lastLines = list || [];
      putLines();
    },

    /**
     * Which picture is under the roads and the names: 'streets', or 'above' —
     * the satellite picture, which needs where its squares are (`url`), whose
     * it is (`credit`, their own words) and what to do if it will not load
     * (`onFail`, told once).
     *
     * @returns {string} the picture now showing
     */
    setBase(kind, { url = '', credit = '', onFail = null } = {}) {
      if (map.getLayer(ABOVE_ID)) map.removeLayer(ABOVE_ID);
      if (map.getSource(ABOVE_ID)) map.removeSource(ABOVE_ID);
      coverStreets(false);
      above = null;
      if (kind === 'above' && url) {
        // Past this their picture is the same one stretched; out here it often stops sooner.
        map.addSource(ABOVE_ID, { type: 'raster', tiles: [url], tileSize: 256, maxzoom: 18 });
        map.addLayer({ id: ABOVE_ID, type: 'raster', source: ABOVE_ID }, lineLayer(DRAWN[0]));
        above = { came: 0, failed: 0, told: false, onFail };
        theirWords = credit || '';
        coverStreets(true);
      }
      host.classList.toggle('is-above', !!above);
      drawCredit();
      paintLines();
      return above ? 'above' : 'streets';
    },

    /**
     * The places. `list` is `[{ key, point, label, state }]` with `state` one
     * of 'next' | 'todo' | 'done' | 'home'. Only what changed is touched: this
     * is said again at every reading of the GPS.
     */
    drawPins(list) {
      const now = new Set();
      for (const one of list || []) {
        if (!one?.point) continue;
        const name = String(one.key || `${one.state}@${one.point.lat},${one.point.lng}`);
        const look = markOf(one);
        now.add(name);
        let had = marks.get(name);
        if (had && had.look !== look.html) { had.marker.remove(); had = null; }
        if (!had) {
          const box = document.createElement('div');
          box.className = 'ent-markbox';
          box.style.width = `${look.size}px`;
          box.style.height = `${look.size}px`;
          box.style.zIndex = String(look.rank > 0 ? 6 : (look.rank < 0 ? 2 : 4));
          box.innerHTML = look.html;
          if (one.state === 'home' || !one.key) box.style.pointerEvents = 'none';
          else box.addEventListener('click', (event) => { event.stopPropagation(); onPick?.(one.key); });
          had = { marker: new gl.Marker({ element: box, anchor: 'center' }).setLngLat([one.point.lng, one.point.lat]).addTo(map), look: look.html };
          marks.set(name, had);
        } else had.marker.setLngLat([one.point.lng, one.point.lat]);
      }
      for (const [name, had] of marks) {
        if (!now.has(name)) { had.marker.remove(); marks.delete(name); }
      }
    },

    /**
     * Where the van is: `{ lat, lng, acc, heading }`, or null to take it off
     * the map. `heading` — degrees from north — only while it is moving: with
     * it the dot is an arrow that way. With `glide` (milliseconds) it slides
     * there from where it is drawn, rather than being put there.
     */
    drawVan(fix, { glide = 0 } = {}) {
      if (!fix) {
        vanMark?.remove();
        vanMark = null;
        vanBox = null;
        vanRing = null;
        shown = null;
        slide = null;
        return;
      }
      const to = { lat: fix.lat, lng: fix.lng };
      if (!vanMark) {
        vanBox = document.createElement('div');
        vanBox.className = 'ent-markbox ent-vanbox';
        vanBox.style.width = `${VAN_SIZE}px`;
        vanBox.style.height = `${VAN_SIZE}px`;
        vanBox.style.zIndex = '8';
        vanBox.innerHTML = `<i class="ent-van__ring"></i>${VAN}`;
        vanRing = vanBox.querySelector('.ent-van__ring');
        // Lying on the map and turning with it: the arrow points along the road whichever way the map faces.
        vanMark = new gl.Marker({
          element: vanBox, anchor: 'center', rotationAlignment: 'map', pitchAlignment: 'map', subpixelPositioning: true,
        }).setLngLat([to.lng, to.lat]).addTo(map);
        shown = to;
      }
      const hop = Math.hypot((to.lat - shown.lat) * 111000, (to.lng - shown.lng) * 111000 * Math.cos((to.lat * Math.PI) / 180));
      if (glide > 0 && hop > 0.2 && hop < TOO_FAR_TO_GLIDE) {
        slide = { from: shown, to, t0: performance.now(), ms: glide };
      } else {
        slide = null;
        shown = to;
        vanMark.setLngLat([to.lng, to.lat]);
      }
      // A circle the size of the doubt — not drawn when the phone is sure.
      ringMetres = fix.acc > 12 ? Math.min(fix.acc, 400) : 0;
      sizeRing();
      const moving = typeof fix.heading === 'number';
      vanBox.querySelector('.ent-van').classList.toggle('is-moving', moving);
      // It turns the short way round, and not in one jump.
      if (moving) turnTo = turn + round(turn, fix.heading);
      wake();
    },

    /**
     * Keeps the map on the van: close in (`zoom`, counted as the other map
     * counts it) and moving with it. With `turn`, facing the way the van is
     * going and leaning back — `heading` while it moves (degrees from north),
     * and standing, the way it was going last (`facing`). Without, north up
     * and flat, looking a little ahead along `heading`. Said again at every
     * reading. Until `release`, or until something else is shown.
     */
    drive({ zoom = 17, heading = null, facing = null, turn: turning = false } = {}) {
      const entering = !driving;
      if (entering || driving.turn !== !!turning) briskUntil = performance.now() + ASKED;
      driving = {
        zoom,
        heading: typeof heading === 'number' ? heading : null,
        facing: typeof facing === 'number' ? facing : null,
        turn: !!turning,
      };
      if (entering) {
        // From wherever the map is, and whatever it was in the middle of.
        map.stop();
        fitBox();
        cam = read();
        put = null;
      }
      wake();
    },

    /** Lets go of the van: the map stays where it is, facing as it faces. */
    release() {
      driving = null;
      cam = null;
      put = null;
    },

    /**
     * Brings these points into view, north up and from straight above — one
     * point is centred, several are framed. `head` and `foot`: more room, in
     * pixels, at the top and at the bottom, when a button is sitting over a
     * corner there. `maxZoom` is counted as the other map counts it.
     */
    show(points, { animate = true, maxZoom = 17, pad = 56, head = 0, foot = 0 } = {}) {
      const usable = (points || []).filter((point) => point && Number.isFinite(point.lat) && Number.isFinite(point.lng));
      if (!usable.length) return;
      this.release();
      // The box may have just changed size (the panel under it did): framed
      // against the old one, a stop could end up behind the panel.
      fitBox();
      const duration = animate ? ARRIVE : 0;
      if (usable.length === 1) {
        map.easeTo({
          center: [usable[0].lng, usable[0].lat], zoom: Math.max(map.getZoom(), zoomOf(Math.min(16, maxZoom))),
          bearing: 0, pitch: 0, padding: NO_PAD, duration,
        });
        return;
      }
      const wide = host.clientWidth || 1;
      const high = host.clientHeight || 1;
      // A little more room at the foot: the panel's rounded top comes up over the map there.
      const room = { top: pad + head, bottom: pad + 18 + foot, left: pad, right: pad };
      // A box too small for the room asked: the room gives way, not the stops.
      const squeeze = Math.min(1, (high * 0.6) / (room.top + room.bottom), (wide * 0.6) / (room.left + room.right));
      for (const side of Object.keys(room)) room[side] *= squeeze;
      const spots = usable.map(flat);
      const west = Math.min(...spots.map((spot) => spot.x));
      const east = Math.max(...spots.map((spot) => spot.x));
      const north = Math.min(...spots.map((spot) => spot.y));
      const south = Math.max(...spots.map((spot) => spot.y));
      const zoom = Math.min(
        zoomOf(maxZoom),
        Math.log2((wide - room.left - room.right) / (512 * Math.max(east - west, 1e-9))),
        Math.log2((high - room.top - room.bottom) / (512 * Math.max(south - north, 1e-9))),
      );
      const middle = unflat({ x: (west + east) / 2, y: (north + south) / 2 });
      map.easeTo({
        center: [middle.lng, middle.lat], zoom: Math.max(zoom, zoomOf(4)), bearing: 0, pitch: 0, padding: room, duration,
      });
    },

    /** Turns the map north up and flat again, where it is. */
    north() {
      if (driving) return;
      map.easeTo({ bearing: 0, pitch: 0, duration: 450 });
    },

    /** After the box the map lives in changed size. */
    resize() { seen = null; fitBox(); },

    /** Takes the map away, and everything it started. */
    destroy() {
      gone = true;
      driving = null;
      clearTimeout(lostTimer);
      clearTimeout(noteTimer);
      clearTimeout(streetsTimer);
      document.removeEventListener('visibilitychange', mindLost);
      if (loop) cancelAnimationFrame(loop);
      observer?.disconnect();
      corner.stop();
      try { map.remove(); } catch { /* already gone, or it never came to be */ }
    },
  };
}
