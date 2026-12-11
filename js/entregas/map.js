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
 * **Two ways of looking.** Framed — a few places brought into view together,
 * the van and the door it is going to (`show`). Or on the van — close in, the
 * map sliding under it as it drives, the way the map of a car does (`drive`).
 * The van itself never jumps from one reading of the GPS to the next: it
 * glides there, and while the map is on it the two move as one.
 *
 * **Whose map it is** is said on the map, small. The streets' own credit is
 * always there in full — their conditions ask for exactly that. The map
 * provider's is a tag with their name, and their own words — «Powered by
 * Esri», and whose the pictures are — open from it: their rules for a small
 * screen (developers.arcgis.com/documentation/esri-and-data-attribution) ask
 * for the first to be on the map or one button away, and for the list of
 * names to be there to unfold.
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
  Map as LeafletMap, TileLayer, Marker, DivIcon, Polyline, Circle, LayerGroup, LatLngBounds, Control, DomEvent,
} from '../vendor/leaflet/leaflet-src.esm.js';
import { t } from '../lib/i18n.js';

/** The streets. Also named in sw.js, which keeps the squares already seen. */
export const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

const CREDIT = '<a class="ent-credit__line" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap</a>';

/** The map provider's own credit, in their words: one tap from the map whenever a picture or a road of theirs is on it. */
const THEIRS = '<a href="https://www.esri.com" target="_blank" rel="noopener noreferrer">Powered by Esri</a>';

const INFO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.5v.2"/></svg>';

/** The van: a dot while it stands, and an arrow the way it is going while it drives. */
const VAN = '<span class="ent-van"><i class="ent-van__dot"></i><i class="ent-van__way">'
  + '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.2 19 19.6 12 16 5 19.6z"/></svg></i></span>';

/** Readings further apart than this are not a van driving: the dot is put there, not slid. */
const TOO_FAR_TO_GLIDE = 600;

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
  const streets = new TileLayer(TILES, {
    maxZoom: 19,
    // Asked for in the open, so the squares can be kept on the phone.
    crossOrigin: true,
  }).addTo(map);

  // Whose map it is, in the corner. A tap on it is not a tap on the map.
  const creditBox = document.createElement('div');
  creditBox.className = 'ent-credit';
  new (Control.extend({ onAdd: () => creditBox }))({ position: 'bottomleft' }).addTo(map);
  DomEvent.disableClickPropagation(creditBox);
  DomEvent.disableScrollPropagation(creditBox);
  let creditOpen = false;
  let creditTimer = null;
  let theirWords = '';        // whose the picture showing is, as its own service says it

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

  /**
   * Draws the credit. The streets' own, whenever the streets are showing. And
   * whenever the picture or a road is the provider's, a tag with their name
   * that opens what they ask to have said — and folds itself away again: it
   * was asked for and read, and it is not what the map is for.
   */
  function drawCredit() {
    const theirs = !!above || roadsTheirs;
    if (!theirs) creditOpen = false;
    clearTimeout(creditTimer);
    creditBox.innerHTML = [
      above ? '' : CREDIT,
      theirs
        ? `<button type="button" class="ent-credit__more" aria-expanded="${creditOpen}" aria-label="${plain(t('Créditos del mapa'))}">Esri${INFO}</button>`
        : '',
      theirs && creditOpen
        ? `<div class="ent-credit__box">${THEIRS}${above && theirWords ? `<span>${plain(theirWords)}</span>` : ''}</div>`
        : '',
    ].join('');
    const more = creditBox.querySelector('.ent-credit__more');
    // Kept from the map: redrawn here, the tag that was pressed is no longer on
    // the page, and the map would take the press for one on itself and fold this.
    if (more) more.onclick = (event) => { event.stopPropagation(); creditOpen = !creditOpen; drawCredit(); };
    if (creditOpen) creditTimer = setTimeout(() => { creditOpen = false; if (!gone) drawCredit(); }, 9000);
  }
  const foldCredit = () => { if (creditOpen) { creditOpen = false; drawCredit(); } };
  map.on('click dragstart', foldCredit);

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
   * The van, and the map on it.
   *
   * A phone says where it is about once a second. Drawn as said, the van
   * would hop along the road; so it is slid from where it is drawn to where
   * the phone now says it is, over the time between two readings. And while
   * the map is on the van (`drive`), every frame of that slide moves the map
   * by the same step — the van stays put on the screen and the streets go
   * past it. The map does not chase it rigidly: it closes most of what is
   * left each frame, so a turn, a new zoom or the panel changing height under
   * it are all eased into rather than snapped to. And it looks a little
   * ahead: the van sits just behind the middle, with more of the road it is
   * driving into than of the road behind it.
   *
   * Nothing runs when nothing moves: with the van standing and the map where
   * it should be, the frames stop until the next reading. And a frame costs
   * little: the map's page is slid, and only every few pixels is the map told
   * it has moved — which is when it fetches the squares coming into view and
   * redraws the roads for where it now is.
   */
  let shown = null;           // where the van is drawn now: { lat, lng }
  let slide = null;           // { from, to, t0, ms } while it is being slid
  let driving = null;         // { zoom } while the map is kept on the van
  const lead = { x: 0, y: 0 };      // how far ahead of the van the middle of the map looks, in pixels…
  const leadTo = { x: 0, y: 0 };    // …and where that is easing to
  const owed = { x: 0, y: 0 };      // the part of a pixel not moved yet
  let turn = 0;               // the arrow's angle as drawn: it turns the short way round
  let unsaid = 0;             // pixels slid since the map was last told it moved
  let loop = 0;
  let lastFrame = 0;

  /*
   * The smallest step the screen can show: a whole pixel of the phone's own,
   * which on an iPhone is a half or a third of one of the page's. At a van's
   * pace the map creeps a few of the page's pixels a second, and stepping by
   * those would be a twitch every few frames. (On a screen whose pixels are
   * not a whole number to the page's, a part of a pixel would blur the
   * squares where they meet: there it steps by whole ones.)
   */
  const DENSITY = globalThis.devicePixelRatio || 1;
  const GRAIN = Number.isInteger(DENSITY) && DENSITY >= 2 ? 1 / Math.min(DENSITY, 3) : 1;
  const whole = (px) => Math.trunc(px / GRAIN) * GRAIN;

  /** Slides the map's page, telling the map about it only now and then. */
  const nudge = (x, y) => {
    if (typeof map._rawPanBy !== 'function') { map.panBy([x, y], { animate: false, noMoveStart: true }); return; }
    map._rawPanBy([x, y]);
    map.fire('move');
    unsaid += Math.abs(x) + Math.abs(y);
    // Often enough that the squares at the edge the van is driving towards are asked for before they are needed.
    if (unsaid >= 8) { unsaid = 0; map.fire('moveend'); }
  };
  /** The map has come to rest: whatever it was not told yet, it is told now. */
  const rest = () => { if (unsaid) { unsaid = 0; map.fire('moveend'); } };

  const place = () => {
    if (!vanMark || !shown) return;
    vanMark.setLatLng([shown.lat, shown.lng]);
    vanRing.setLatLng([shown.lat, shown.lng]);
  };

  function frame(now) {
    loop = 0;
    if (gone) return;
    const dt = Math.min(120, Math.max(1, now - lastFrame));
    lastFrame = now;
    let busy = false;

    if (slide) {
      const part = Math.min(1, (now - slide.t0) / slide.ms);
      shown = {
        lat: slide.from.lat + (slide.to.lat - slide.from.lat) * part,
        lng: slide.from.lng + (slide.to.lng - slide.from.lng) * part,
      };
      place();
      if (part < 1) busy = true; else slide = null;
    }

    if (driving && shown) {
      // A zoom that never said it was over is over all the same.
      if (gliding && now - glidingSince > 1500) settle();
      if (gliding) busy = true;
      else {
        const ease = 1 - Math.exp(-dt / 700);
        lead.x += (leadTo.x - lead.x) * ease;
        lead.y += (leadTo.y - lead.y) * ease;
        const size = map.getSize();
        const at = map.latLngToContainerPoint([shown.lat, shown.lng]);
        const dx = at.x + lead.x - size.x / 2;
        const dy = at.y + lead.y - size.y / 2;
        const close = 1 - Math.exp(-dt / 130);
        owed.x += dx * close;
        owed.y += dy * close;
        const step = [whole(owed.x), whole(owed.y)];
        owed.x -= step[0];
        owed.y -= step[1];
        if (step[0] || step[1]) nudge(step[0], step[1]);
        if (Math.abs(dx) > 0.75 || Math.abs(dy) > 0.75
          || Math.abs(leadTo.x - lead.x) > 0.5 || Math.abs(leadTo.y - lead.y) > 0.5) busy = true;
      }
    }
    if (busy) loop = requestAnimationFrame(frame);
    else rest();
  }
  const wake = () => {
    if (loop || gone) return;
    lastFrame = performance.now();
    loop = requestAnimationFrame(frame);
  };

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
  let glidingSince = 0;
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
    // The map may be on the van: it goes back to it from wherever the zoom left it.
    if (driving) wake();
  };
  map.on('zoomstart', () => {
    gliding = true;
    glidingSince = performance.now();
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
      if (driving) wake();
      if (!first) onResize?.();
    });
    observer.observe(host);
  }

  drawCredit();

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
      const theirs = sorted.some((one) => one.theirs);
      if (theirs !== roadsTheirs) { roadsTheirs = theirs; drawCredit(); }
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
        });
        theirWords = credit || '';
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
      drawCredit();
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

    /**
     * Where the van is: `{ lat, lng, acc, heading }`, or null to take it off
     * the map. `heading` — degrees from north — only while it is moving: with
     * it the dot is an arrow that way. With `glide` (milliseconds) it slides
     * there from where it is drawn, rather than being put there.
     */
    drawVan(fix, { glide = 0 } = {}) {
      if (!fix) {
        vanLayer.clearLayers();
        vanMark = null;
        vanRing = null;
        shown = null;
        slide = null;
        return;
      }
      const to = { lat: fix.lat, lng: fix.lng };
      if (!vanMark) {
        vanRing = new Circle([to.lat, to.lng], {
          radius: 1, stroke: false, fillColor: '#1a73e8', fillOpacity: 0.14, interactive: false,
        }).addTo(vanLayer);
        vanMark = new Marker([to.lat, to.lng], {
          icon: new DivIcon({ className: 'ent-markbox', html: VAN, iconSize: [44, 44], iconAnchor: [22, 22] }),
          keyboard: false,
          interactive: false,
          zIndexOffset: 1000,
        }).addTo(vanLayer);
        shown = to;
      }
      const hop = Math.hypot((to.lat - shown.lat) * 111000, (to.lng - shown.lng) * 111000 * Math.cos((to.lat * Math.PI) / 180));
      if (glide > 0 && hop > 0.2 && hop < TOO_FAR_TO_GLIDE) {
        slide = { from: shown, to, t0: performance.now(), ms: glide };
      } else {
        slide = null;
        shown = to;
        place();
      }
      // A circle the size of the doubt — not drawn when the phone is sure.
      vanRing.setRadius(fix.acc > 12 ? Math.min(fix.acc, 400) : 0.1);
      const van = vanMark.getElement()?.querySelector('.ent-van');
      if (van) {
        const moving = typeof fix.heading === 'number';
        van.classList.toggle('is-moving', moving);
        if (moving) {
          turn += ((fix.heading - turn) % 360 + 540) % 360 - 180;
          van.querySelector('.ent-van__way').style.transform = `rotate(${Math.round(turn)}deg)`;
        }
      }
      if (slide || driving) wake();
    },

    /**
     * Keeps the map on the van: close in (`zoom`), moving with it, and looking
     * a little ahead of it the way it is going (`heading`, degrees from north,
     * or null when it is standing). Said again at every reading — the zoom and
     * the heading change as it drives. Until `release`, or until something
     * else is shown.
     */
    drive({ zoom = 17, heading = null } = {}) {
      driving = { zoom };
      const enter = () => {
        if (!driving || !shown || gone) return;
        const size = map.getSize();
        const reach = typeof heading === 'number' ? Math.min(size.x, size.y) * 0.2 : 0;
        const way = ((heading || 0) * Math.PI) / 180;
        leadTo.x = Math.sin(way) * reach;
        leadTo.y = -Math.cos(way) * reach;
        const off = map.latLngToContainerPoint([shown.lat, shown.lng]).subtract(size.divideBy(2));
        // Another zoom, or the van nowhere near the middle: not something to
        // slide to. The map goes there in one move and settles on the van.
        if (Math.abs(map.getZoom() - driving.zoom) > 0.01 || Math.abs(off.x) > size.x * 0.8 || Math.abs(off.y) > size.y * 0.8) {
          owed.x = 0;
          owed.y = 0;
          mine(() => map.setView([shown.lat, shown.lng], driving.zoom, { animate: true }));
        }
        wake();
      };
      if (!gliding) { enter(); return; }
      waiting = enter;
      clearTimeout(waitTimer);
      waitTimer = setTimeout(settle, 600);
    },

    /** Lets go of the van: the map stays where it is. */
    release() {
      driving = null;
      lead.x = 0;
      lead.y = 0;
      owed.x = 0;
      owed.y = 0;
      rest();
    },

    /**
     * Brings these points into view — one point is centred, several are
     * framed. `head` and `foot`: more room, in pixels, at the top and at the
     * bottom, when a button is sitting over a corner there.
     */
    show(points, { animate = true, maxZoom = 17, pad = 56, head = 0, foot = 0 } = {}) {
      const usable = (points || []).filter((point) => point && Number.isFinite(point.lat) && Number.isFinite(point.lng))
        .map((point) => [point.lat, point.lng]);
      if (!usable.length) return;
      this.release();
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
              paddingTopLeft: [pad, pad + head], paddingBottomRight: [pad, pad + 18 + foot], maxZoom, animate,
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
      driving = null;
      clearTimeout(waitTimer);
      clearTimeout(creditTimer);
      if (loop) cancelAnimationFrame(loop);
      observer?.disconnect();
      map.off();
      try { map.stop(); } catch { /* nothing was moving */ }
      setTimeout(() => { try { map.remove(); } catch { /* already gone */ } }, 450);
    },
  };
}
