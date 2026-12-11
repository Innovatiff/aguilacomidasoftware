/**
 * What the two maps of a delivery are both made of.
 *
 * The map of «Entregar» is drawn by one of two engines (map.js chooses): one
 * that turns with the van (map-gl.js) and the one with north always up
 * (map-classic.js). Whichever it is, a stop, the kitchen and the van look the
 * same, the roads have the same colours, and the corner that says whose map
 * it is says it the same way. Those are here, once.
 *
 * Nothing in this file knows about either map library.
 */

import { t } from '../lib/i18n.js';

/** Text of somebody else's, made safe to put into the page as HTML. */
export const plain = (text) => String(text ?? '').replace(/[&<>"']/g, (ch) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

/** Readings further apart than this are not a van driving: the dot is put there, not slid. */
export const TOO_FAR_TO_GLIDE = 600;

/* --- The marks ------------------------------------------------------------------------ */

const CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';

/** The van: a dot while it stands, and an arrow the way it is going while it drives. */
export const VAN = '<span class="ent-van"><i class="ent-van__dot"></i><i class="ent-van__way">'
  + '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.2 19 19.6 12 16 5 19.6z"/></svg></i></span>';

/** The box the van is drawn in, in pixels. */
export const VAN_SIZE = 44;

/**
 * How a place is drawn. `one` is `{ label, state }` with `state` one of
 * 'next' | 'todo' | 'done' | 'home'.
 *
 * @returns {{ html: string, size: number, rank: number }} what goes in the
 *   box, how many pixels wide and tall the box is, and which mark goes over
 *   which where two overlap (the stop in hand over the rest, one already
 *   handed over under them)
 */
export function markOf(one) {
  const label = plain(one?.label ?? '');
  if (one?.state === 'home') return { html: '<span class="ent-mark ent-mark--home">C</span>', size: 30, rank: 0 };
  if (one?.state === 'done') return { html: `<span class="ent-mark ent-mark--done">${CHECK}</span>`, size: 26, rank: -200 };
  if (one?.state === 'next') return { html: `<span class="ent-mark ent-mark--next">${label}</span>`, size: 46, rank: 600 };
  return { html: `<span class="ent-mark ent-mark--todo">${label}</span>`, size: 32, rank: 0 };
}

/* --- The roads ------------------------------------------------------------------------ */

/** How each kind of line is drawn over the streets. `dash` is in pixels: so much drawn, so much not. */
export const LINES = {
  // The road to the stop in hand.
  now: { color: '#f2700f', weight: 7, opacity: 0.95 },
  // Its white edge, so it reads over any colour of map.
  nowEdge: { color: '#ffffff', weight: 11, opacity: 0.9 },
  // The rest of today's drive.
  plan: { color: '#3b4654', weight: 4, opacity: 0.45 },
  // What is already behind.
  gone: { color: '#7a8694', weight: 3, opacity: 0.3 },
  // Two places nobody has driven between yet: a straight guide, drawn as one.
  guess: { color: '#3b4654', weight: 3, opacity: 0.45, dash: [6, 9] },
  // From the van to a stop it is not on a known road to.
  reach: { color: '#f2700f', weight: 4, opacity: 0.9, dash: [2, 11] },
};

/** …and over the picture from above, which is dark: what was slate is white. */
export const LINES_ABOVE = {
  ...LINES,
  plan: { color: '#ffffff', weight: 4, opacity: 0.8 },
  gone: { color: '#ffffff', weight: 3, opacity: 0.4 },
  guess: { color: '#ffffff', weight: 3, opacity: 0.85, dash: [6, 9] },
  reach: { color: '#ffb061', weight: 4, opacity: 0.95, dash: [2, 11] },
};

/** The order the kinds are drawn in: the road in hand last, and so on top. */
export const LINE_ORDER = ['gone', 'guess', 'plan', 'reach', 'now'];

/** The lines worth drawing, in the order they are drawn. */
export const sortedLines = (list) => [...(list || [])].filter((one) => one?.path?.length >= 2)
  .sort((a, b) => LINE_ORDER.indexOf(a.kind) - LINE_ORDER.indexOf(b.kind));

/* --- Whose map it is ------------------------------------------------------------------- */

const STREETS = '<a class="ent-credit__line" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap</a>';

/** The map provider's own credit, in their words: one tap from the map whenever a picture or a road of theirs is on it. */
const THEIRS = '<a href="https://www.esri.com" target="_blank" rel="noopener noreferrer">Powered by Esri</a>';

/** Who the streets come from when they are drawn on the phone, as their own service says it. */
const DRAWN = '<span><a href="https://openfreemap.org" target="_blank" rel="noopener noreferrer">OpenFreeMap</a> '
  + '<a href="https://www.openmaptiles.org/" target="_blank" rel="noopener noreferrer">© OpenMapTiles</a> Data from '
  + '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a></span>';

const INFO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.5v.2"/></svg>';

/**
 * The corner of the map that says whose it is.
 *
 * The streets' own credit is always there in full — their conditions ask for
 * exactly that. Everything else is a small tag, and what it stands for opens
 * from it: the map provider's «Powered by Esri» and whose their picture is
 * (their rules for a small screen —
 * developers.arcgis.com/documentation/esri-and-data-attribution — ask for the
 * first to be on the map or one button away, and for the list of names to be
 * there to unfold), and, when the streets are drawn on the phone, who their
 * shapes come from. Opened, it folds itself away again: it was asked for and
 * read, and it is not what the map is for.
 *
 * @param {HTMLElement} box  the element in the map's corner
 * @returns {{ draw: Function, fold: Function, stop: Function }}
 *   `draw(what)` with `what` as
 *   `{ streets, drawn, theirs, words }`: OpenStreetMap's streets or names are
 *   on the map · they were drawn here from OpenFreeMap's shapes · a picture or
 *   a road on it is the map provider's · and whose that picture is, as its own
 *   service says it. `fold()` closes what was opened. `stop()` when the map goes.
 */
export function creditCorner(box) {
  let what = { streets: true, drawn: false, theirs: false, words: '' };
  let open = false;
  let timer = null;
  let gone = false;

  function draw(next = what) {
    if (gone) return;
    what = next;
    const more = !!(what.theirs || what.drawn);
    if (!more) open = false;
    clearTimeout(timer);
    box.innerHTML = [
      what.streets ? STREETS : '',
      more
        ? `<button type="button" class="ent-credit__more" aria-expanded="${open}" aria-label="${plain(t('Créditos del mapa'))}">${what.theirs ? 'Esri' : ''}${INFO}</button>`
        : '',
      more && open
        ? `<div class="ent-credit__box">${what.theirs ? THEIRS : ''}${what.theirs && what.words ? `<span>${plain(what.words)}</span>` : ''}${what.drawn ? DRAWN : ''}</div>`
        : '',
    ].join('');
    const tag = box.querySelector('.ent-credit__more');
    // Kept from the map: redrawn here, the tag that was pressed is no longer on
    // the page, and a map would take the press for one on itself and fold this.
    if (tag) tag.onclick = (event) => { event.stopPropagation(); open = !open; draw(); };
    if (open) timer = setTimeout(() => { open = false; draw(); }, 9000);
  }

  return {
    draw,
    fold() { if (open) { open = false; draw(); } },
    stop() { gone = true; clearTimeout(timer); },
  };
}
