/**
 * The map of a delivery: the streets, the road to drive, the stops and the van.
 *
 * A thin layer over Leaflet (js/vendor/leaflet), so the screen that uses it
 * talks about lines, pins and a van rather than about layers and icons — and
 * so the map library is named in exactly one file.
 *
 * **Where the streets come from.** OpenStreetMap's own map tiles: no account
 * and no key. Their conditions (operations.osmfoundation.org/policies/tiles)
 * allow a small tool like this one and are met here: the credit is on the
 * map and never under anything, the browser says which site is asking, a
 * square that has been seen is kept (sw.js) instead of being asked for again,
 * and nothing is fetched ahead of what somebody is looking at. What is asked
 * of them is the squares of map on the screen and nothing else: no names, no
 * stops, no account. They promise nothing in return — on a day their servers
 * do not answer, the pins, the roads already learned and the van are drawn
 * on a grey page, and the delivery goes on.
 *
 * North is always up. The streets are pictures with their names painted on
 * them, and a map turned to face the way the van is going would have half of
 * them upside down.
 *
 * **The view from above.** When the kitchen has a key of its own with a map
 * provider (js/data/maps.js), the streets can be swapped for the satellite
 * picture — the greenhouse, the lane, the yard, as they look. That picture
 * is theirs and says so on the map; it is not kept by this app (their
 * conditions allow what their own caching headers allow, and the browser
 * does exactly that by itself); and if it will not load, the streets come
 * back by themselves.
 */

import {
  Map as LeafletMap, TileLayer, Marker, DivIcon, Polyline, Circle, LayerGroup, LatLngBounds, Control,
} from '../vendor/leaflet/leaflet-src.esm.js';

/** The streets. Also named in sw.js, which keeps the squares already seen. */
export const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

const CREDIT = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>';

/** The map provider's own credit: on the map whenever a picture or a road of theirs is. */
const THEIRS = '<a href="https://www.esri.com" target="_blank" rel="noopener noreferrer">Powered by Esri</a>';

/** Text of somebody else's, made safe to put in the credit line. */
const plain = (text) => String(text ?? '').replace(/[&<>"']/g, (ch) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

/** How each kind of line is drawn over the streets. */
const LINES = {
  // The road to the stop in hand.
  now: { color: '#f2700f', weight: 7, opacity: 0.95 },
  // Its white edge, so it reads over any colour of map.
  nowEdge: { color: '#ffffff', weight: 11, opacity: 0.9 },
  // The rest of today's drive.
  plan: { color: '#3b4654', weight: 4, opacity: 0.45 },
  // What is already behind.
  gone: { color: '#7a8694', weight: 3, opacity: 0.3 },
  // Two places nobody has driven between yet: a straight guide, drawn as one.
  guess: { color: '#3b4654', weight: 3, opacity: 0.45, dashArray: '6 9' },
  // From the van to a stop it is not on a known road to.
  reach: { color: '#f2700f', weight: 4, opacity: 0.9, dashArray: '2 11' },
};

/** …and over the picture from above, which is dark: what was slate is white. */
const LINES_ABOVE = {
  ...LINES,
  plan: { color: '#ffffff', weight: 4, opacity: 0.8 },
  gone: { color: '#ffffff', weight: 3, opacity: 0.4 },
  guess: { color: '#ffffff', weight: 3, opacity: 0.85, dashArray: '6 9' },
  reach: { color: '#ffb061', weight: 4, opacity: 0.95, dashArray: '2 11' },
};

const pin = (cls, label, size) => new DivIcon({
  className: 'ent-markbox',
  html: `<span class="ent-mark ${cls}">${label}</span>`,
  iconSize: [size, size],
  iconAnchor: [size / 2, size / 2],
});

const CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';

/**
 * @param {HTMLElement} host   an element with a size; the map fills it
 * @param {object}   [how]
 * @param {object}   [how.center]      `{ lat, lng }` to open on
 * @param {Function} [how.onPick]      (stopKey) — a pin was tapped
 * @param {Function} [how.onUserMove]  the map was dragged or zoomed by hand
 * @param {Function} [how.onResize]    the box the map lives in changed size
 */
export function createMap(host, { center = null, onPick, onUserMove, onResize } = {}) {
  const map = new LeafletMap(host, {
    zoomControl: false,
    attributionControl: false,
    zoomSnap: 0.25,
    minZoom: 4,
    maxZoom: 19,
    bounceAtZoomLimits: false,
  });
  map.setView(center ? [center.lat, center.lng] : [23, -40], center ? 14 : 2, { animate: false });
  const credits = new Control.Attribution({ prefix: false, position: 'bottomleft' }).addTo(map);
  const streets = new TileLayer(TILES, {
    maxZoom: 19,
    attribution: CREDIT,
    // Asked for in the open, so the squares can be kept on the phone.
    crossOrigin: true,
  }).addTo(map);

  /*
   * A square that did not come is asked for again — once after a few
   * seconds, once more a little later, and then left alone.
   *
   * Out on the farm roads that is usually a square nobody had ever looked at
   * this close: the map's servers draw it the first time it is asked for,
   * and answer "not found" while they do. Left as it was, that square would
   * stay a grey patch until the map was moved. Twice and unhurried, because
   * their conditions ask for patience and a phone with no signal should not
   * keep knocking.
   */
  const AGAIN = [4000, 12000];
  streets.on('tileerror', ({ tile }) => {
    const tries = Number(tile?.dataset?.again || 0);
    const src = tile?.getAttribute?.('src');
    if (!src || tries >= AGAIN.length) return;
    tile.dataset.again = String(tries + 1);
    setTimeout(() => { if (!gone && tile.isConnected) tile.src = src; }, AGAIN[tries]);
  });

  const lines = new LayerGroup().addTo(map);
  const pins = new LayerGroup().addTo(map);
  const vanLayer = new LayerGroup().addTo(map);
  let vanMark = null;
  let vanRing = null;
  let above = null;           // the satellite picture, while it is the one showing
  let roadsTheirs = false;    // a road on the map was drawn by the provider
  let lastLines = [];

  /** The provider's credit for a road of theirs — unless their picture already carries it. */
  const creditRoads = () => {
    credits.removeAttribution(THEIRS);
    if (roadsTheirs && !above) credits.addAttribution(THEIRS);
  };

  /*
   * A move the map makes by itself is not somebody taking the map in hand.
   *
   * Told apart by the clock, not by waiting for the move to end: asking for a
   * new view while the last one is still gliding makes Leaflet end the old
   * glide first — "the move is over" — and only then start the new zoom,
   * which would look exactly like a hand on the map and switch off following
   * the van. A zoom that begins within a second of one this file asked for
   * is this file's. Dragging is always a hand.
   */
  let ownUntil = 0;
  const mine = (move) => { ownUntil = Date.now() + 1000; move(); };
  map.on('dragstart', () => onUserMove?.());

  /*
   * One view at a time.
   *
   * While a zoom is gliding Leaflet does not take a new view: it drops the
   * request without a word. Confirming a stop in that quarter of a second
   * would leave the map on the door just left, with the panel already on the
   * next one. So a view asked for during a glide is kept — only the last one —
   * and given the moment the glide ends. Should that end never be heard of,
   * it is given anyway, a little later.
   */
  let gliding = false;
  let waiting = null;
  let waitTimer = null;
  let gone = false;
  const settle = () => {
    clearTimeout(waitTimer);
    gliding = false;
    const move = waiting;
    waiting = null;
    // Not from inside Leaflet's own "the zoom is over": it is still finishing that move.
    if (move) setTimeout(() => { if (!gone) move(); }, 0);
  };
  map.on('zoomstart', () => {
    gliding = true;
    if (Date.now() > ownUntil) onUserMove?.();
  });
  map.on('zoomend', settle);

  // The panel under the map grows and shrinks with what it has to say, and
  // the map's box with it. The map is told, and so is whoever is framing
  // things on it: what was in view may now be behind the panel.
  let observer = null;
  let seen = null;
  if (typeof ResizeObserver === 'function') {
    observer = new ResizeObserver(() => {
      const size = `${host.clientWidth}x${host.clientHeight}`;
      if (size === seen) return;
      const first = seen === null;
      seen = size;
      map.invalidateSize({ pan: false, animate: false });
      if (!first) onResize?.();
    });
    observer.observe(host);
  }

  return {
    /**
     * The roads. `list` is `[{ path: [[lat, lng], …], kind }]` with `kind` one
     * of 'now' | 'plan' | 'gone' | 'guess' | 'reach'; drawn in that order, so
     * the road in hand goes last and on top.
     */
    drawLines(list) {
      lastLines = list || [];
      lines.clearLayers();
      const look = above ? LINES_ABOVE : LINES;
      const order = ['gone', 'guess', 'plan', 'reach', 'now'];
      const sorted = [...lastLines].filter((one) => one?.path?.length >= 2)
        .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
      for (const one of sorted) {
        if (one.kind === 'now') new Polyline(one.path, { ...look.nowEdge, interactive: false }).addTo(lines);
        new Polyline(one.path, { ...(look[one.kind] || look.plan), interactive: false }).addTo(lines);
      }
      // A road the provider drew is credited to them, like their picture is.
      roadsTheirs = sorted.some((one) => one.theirs);
      creditRoads();
    },

    /**
     * Which picture is under everything: 'streets', or 'above' — the
     * satellite picture, which needs where its squares are (`url`), whose it
     * is (`credit`, their own words) and what to do if it will not load
     * (`onFail`, told once).
     *
     * @returns {string} the picture now showing
     */
    setBase(kind, { url = '', credit = '', onFail = null } = {}) {
      if (above) { map.removeLayer(above); above = null; }
      if (kind === 'above' && url) {
        let came = 0;
        let failed = 0;
        let told = false;
        above = new TileLayer(url, {
          maxZoom: 19,
          // Past this their picture is the same one stretched; out here it often stops sooner.
          maxNativeZoom: 18,
          attribution: `${THEIRS}${credit ? ` · ${plain(credit)}` : ''}`,
        });
        above.on('tileload', () => { came += 1; });
        above.on('tileerror', () => {
          failed += 1;
          // Not one square came and several were refused: the key, or the signal.
          if (!came && failed >= 4 && !told) { told = true; onFail?.(); }
        });
        if (map.hasLayer(streets)) map.removeLayer(streets);
        above.addTo(map);
      } else if (!map.hasLayer(streets)) {
        streets.addTo(map);
      }
      host.classList.toggle('is-above', !!above);
      creditRoads();
      // The lines change colour with what is under them.
      this.drawLines(lastLines);
      return above ? 'above' : 'streets';
    },

    /**
     * The places. `list` is `[{ key, point, label, state }]` with `state` one
     * of 'next' | 'todo' | 'done' | 'home'.
     */
    drawPins(list) {
      pins.clearLayers();
      for (const one of list || []) {
        if (!one?.point) continue;
        const icon = one.state === 'home' ? pin('ent-mark--home', 'C', 30)
          : one.state === 'done' ? pin('ent-mark--done', CHECK, 26)
            : one.state === 'next' ? pin('ent-mark--next', String(one.label ?? ''), 46)
              : pin('ent-mark--todo', String(one.label ?? ''), 32);
        const mark = new Marker([one.point.lat, one.point.lng], {
          icon,
          keyboard: false,
          interactive: one.state !== 'home',
          zIndexOffset: one.state === 'next' ? 600 : (one.state === 'done' ? -200 : 0),
        });
        if (one.state !== 'home' && one.key) mark.on('click', () => onPick?.(one.key));
        mark.addTo(pins);
      }
    },

    /** Where the van is: `{ lat, lng, acc, heading }`, or null to take it off the map. */
    drawVan(fix) {
      if (!fix) {
        vanLayer.clearLayers();
        vanMark = null;
        vanRing = null;
        return;
      }
      const at = [fix.lat, fix.lng];
      if (!vanMark) {
        vanRing = new Circle(at, {
          radius: 1, stroke: false, fillColor: '#1a73e8', fillOpacity: 0.14, interactive: false,
        }).addTo(vanLayer);
        vanMark = new Marker(at, {
          icon: new DivIcon({
            className: 'ent-markbox',
            html: '<span class="ent-van"><i class="ent-van__dir"></i><i class="ent-van__dot"></i></span>',
            iconSize: [44, 44],
            iconAnchor: [22, 22],
          }),
          keyboard: false,
          interactive: false,
          zIndexOffset: 1000,
        }).addTo(vanLayer);
      }
      vanMark.setLatLng(at);
      vanRing.setLatLng(at);
      // A circle the size of the doubt — not drawn when the phone is sure.
      vanRing.setRadius(fix.acc > 12 ? Math.min(fix.acc, 400) : 0.1);
      const arrow = vanMark.getElement()?.querySelector('.ent-van__dir');
      if (arrow) {
        const moving = typeof fix.heading === 'number';
        arrow.style.opacity = moving ? '1' : '0';
        if (moving) arrow.style.transform = `rotate(${Math.round(fix.heading)}deg)`;
      }
    },

    /** Brings these points into view — one point is centred, several are framed. */
    show(points, { animate = true, maxZoom = 17, pad = 56 } = {}) {
      const usable = (points || []).filter((point) => point && Number.isFinite(point.lat) && Number.isFinite(point.lng))
        .map((point) => [point.lat, point.lng]);
      if (!usable.length) return;
      const move = () => {
        // The box may have just changed size (the panel under it did): framed
        // against the old one, a stop could end up behind the panel.
        map.invalidateSize({ pan: false, animate: false });
        mine(() => {
          if (usable.length === 1) {
            map.setView(usable[0], Math.max(map.getZoom(), Math.min(16, maxZoom)), { animate });
          } else {
            // A little more room at the foot: the panel's rounded top comes up over the map there.
            map.fitBounds(new LatLngBounds(usable), {
              paddingTopLeft: [pad, pad], paddingBottomRight: [pad, pad + 18], maxZoom, animate,
            });
          }
        });
      };
      if (!gliding) { move(); return; }
      waiting = move;
      clearTimeout(waitTimer);
      waitTimer = setTimeout(settle, 600);
    },

    /** After the box the map lives in changed size. */
    resize() { map.invalidateSize({ pan: false, animate: false }); },

    /**
     * Takes the map away. Not in the same breath: a zoom still gliding when
     * its map is removed finishes on a map that is no longer there, and
     * Leaflet trips over it. So everything is stopped and let go now, and the
     * map itself is removed once any glide has had time to end — by then its
     * box is already off the screen.
     */
    destroy() {
      gone = true;
      waiting = null;
      clearTimeout(waitTimer);
      observer?.disconnect();
      map.off();
      try { map.stop(); } catch { /* nothing was moving */ }
      setTimeout(() => { try { map.remove(); } catch { /* already gone */ } }, 450);
    },
  };
}
