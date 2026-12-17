/**
 * The map provider, asked: the roads a device has asked for, kept on that
 * device, and the asking itself.
 *
 * The half of js/data/maps.js that needs no database — so the arithmetic of a
 * route can use it, and so it can be tested with a pretend provider and no
 * network (tests/unit/provider.test.mjs). Which key to ask with is told to it
 * (`useMapSetup`) by whoever listens to the kitchen's database.
 *
 * **What is asked, and how often.** The road through the stops of a drive is
 * one question and — as the provider counts — one route, however many stops
 * it has. A device asks once for a drive, keeps each stretch of the answer,
 * and does not ask again for a stretch it already has. There is a ceiling on
 * questions a day (`PER_DAY`) that normal use never comes near: it is there
 * so that a mistake in this app could not use up the month's allowance.
 *
 * **When the answer has a hole in it.** One place their map cannot get to and
 * they answer «no solution» for the whole drive — forty stops with no road
 * because of one. So a drive is asked for until every stretch of it has a
 * road or has been asked for by itself (`askDrive`): the drive whole; then,
 * if it came back with a gap, each gap alone; and if it did not come back at
 * all, its two halves, and theirs, until the stretch that has no road is the
 * only one left without. That one is remembered (`roadTried`) and not asked
 * about for a few days.
 *
 * **Whose the answers are.** Their conditions: what one request returns
 * serves the one who asked. So a road asked of them is kept on the device
 * that asked (`localStorage`) and never written to the kitchen's database for
 * the others — unlike a road a van learned by driving it (`roadLegs`), which
 * is the kitchen's own and is shared.
 */

import {
  ROUTE_URL, MOST_STOPS, routeForm, readRoute, reachPins, esriProblem, esriError, imageryAbout, imagerySquare, tidyKey,
} from '../lib/esri.js';
import {
  encodePolyline, decodePolyline, isPoint, straight,
} from '../lib/route.js';
import { today } from '../lib/dates.js';

/* --- The key in hand ------------------------------------------------------------------ */

/** What the office saved, as this device last heard it. */
let setup = { key: '', expires: '', credit: '', classic: false };

const readSetup = (data) => ({
  key: tidyKey(data?.esriKey),
  expires: /^\d{4}-\d{2}-\d{2}$/.test(String(data?.expires || '')) ? String(data.expires) : '',
  credit: String(data?.credit || '').slice(0, 300),
  // Not about the provider: the office's switch for the delivery map itself (js/data/maps.js, `saveMapTurning`).
  classic: data?.classicMap === true,
});

/** The key in hand, or ''. */
export const mapKey = () => setup.key;

/** `{ key, expires, credit, classic }` as last heard. */
export const mapSetup = () => setup;

/** Told what the database holds (`routes/maps`, or null): `{ esriKey, expires, credit, classicMap }`. */
export function useMapSetup(data) {
  setup = readSetup(data);
  return setup;
}

/** How many days a key has left: negative once it has run out, null when nobody wrote its date down. */
export function daysLeft(expires, day = today()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(expires || ''))) return null;
  const at = (text) => Date.UTC(Number(text.slice(0, 4)), Number(text.slice(5, 7)) - 1, Number(text.slice(8, 10)));
  return Math.round((at(expires) - at(day)) / 86400000);
}

/* --- Asking ------------------------------------------------------------------------- */

const WAIT_MS = 25000;

async function ask(url, form = null) {
  const stop = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = setTimeout(() => stop?.abort(), WAIT_MS);
  try {
    const answer = await fetch(url, form ? {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form).toString(),
      signal: stop?.signal,
    } : { signal: stop?.signal });
    // They answer a refusal with "200 OK" and the reason inside; anything else is the network.
    return await answer.json();
  } catch (error) {
    throw esriError({ kind: 'offline', code: 0, message: error?.message || 'no answer' });
  } finally {
    clearTimeout(timer);
  }
}

/* --- The roads asked for, kept on this device ----------------------------------------- */

const STORE = 'aguila.roads.v1';
const COUNT = 'aguila.roads.asked';
const NONE = 'aguila.roads.none';
/** A road is asked for again after this long: roads change, and so does their map of them. */
const KEEP_DAYS = 60;
const MOST_LEGS = 700;
/**
 * Questions a day from one device. A day's work is one or two; a day with a
 * stop their map cannot reach, or a van that keeps leaving the road it was
 * shown, a dozen or two. Two phones at this ceiling every day of a month are
 * under a fifth of what the provider gives away.
 */
export const PER_DAY = 60;
/** "They have no road for this" stands this long before it is asked again: their map changes a few times a year. */
const NONE_HOURS = 72;
/** …and "they could not say" — an answer that was neither a road nor a refusal — this long. */
const UNSURE_HOURS = 6;

let kept = null;            // Map: 'lat,lng>lat,lng' → { l, m, s, at }
let none = null;            // { pairs: Map(the same name → until when), lost: Map(a place → until when) }
let reached = null;         // Set of the places a kept road leaves from or arrives at

const spot = (point) => `${Number(point.lat).toFixed(5)},${Number(point.lng).toFixed(5)}`;
const pairName = (from, to) => `${spot(from)}>${spot(to)}`;

function load() {
  if (kept) return kept;
  kept = new Map();
  try {
    const raw = JSON.parse(localStorage.getItem(STORE) || 'null');
    const oldest = Date.now() - KEEP_DAYS * 86400000;
    for (const [name, leg] of Object.entries(raw?.legs || {})) {
      if (leg?.l && Number(leg.at) > oldest) kept.set(name, leg);
    }
  } catch { /* a phone that keeps nothing asks again; that is all */ }
  return kept;
}

/**
 * Writes the roads down, now. Once an answer, not once a stretch — and not a
 * moment later: an app closed the second after the road came would ask for
 * it again tomorrow.
 */
function persist() {
  const write = () => localStorage.setItem(STORE, JSON.stringify({ legs: Object.fromEntries(load()) }));
  try { write(); } catch {
    // Full: the older half goes, and what is left is tried once more.
    const byAge = [...load().entries()].sort((a, b) => (a[1].at || 0) - (b[1].at || 0));
    for (const [name] of byAge.slice(0, Math.ceil(byAge.length / 2))) kept.delete(name);
    try { write(); } catch { /* it stays in memory for this visit */ }
  }
}

function keep(from, to, leg) {
  const legs = load();
  legs.set(pairName(from, to), {
    l: encodePolyline(leg.path, 5), m: leg.m, s: leg.s, at: Date.now(),
  });
  reached = null;
  if (legs.size > MOST_LEGS) {
    const byAge = [...legs.entries()].sort((a, b) => (a[1].at || 0) - (b[1].at || 0));
    for (const [name] of byAge.slice(0, legs.size - MOST_LEGS)) legs.delete(name);
  }
}

/* --- The stretches with no road ----------------------------------------------------- */

function loadNone() {
  if (none) return none;
  none = { pairs: new Map(), lost: new Map() };
  try {
    const raw = JSON.parse(localStorage.getItem(NONE) || 'null');
    const now = Date.now();
    for (const [name, until] of Object.entries(raw?.pairs || {})) if (Number(until) > now) none.pairs.set(name, Number(until));
    for (const [name, until] of Object.entries(raw?.lost || {})) if (Number(until) > now) none.lost.set(name, Number(until));
  } catch { /* a phone that keeps nothing asks again; that is all */ }
  return none;
}

function persistNone() {
  const marks = loadNone();
  try {
    localStorage.setItem(NONE, JSON.stringify({ pairs: Object.fromEntries(marks.pairs), lost: Object.fromEntries(marks.lost) }));
  } catch { /* it stays in memory for this visit */ }
}

/** Whether some road this device keeps leaves from, or arrives at, a place: their map gets there. */
function isReached(place) {
  if (!reached) {
    reached = new Set();
    for (const name of load().keys()) for (const end of name.split('>')) reached.add(end);
  }
  return reached.has(spot(place));
}

/**
 * A stretch asked for by itself, and no road came back.
 *
 * Written down, so it is not asked again tomorrow morning, and the morning
 * after. And when one of its two ends is a place their map does get to — some
 * other road kept here leaves from it — the other end is the one it cannot
 * reach: then no stretch to or from *that place* is asked for, whatever stop
 * comes before it on another day.
 *
 * @param {string} kind  'noroute': they looked and there is none · 'other': they could not say
 */
function noRoad(from, to, kind = 'noroute') {
  const marks = loadNone();
  const until = Date.now() + (kind === 'other' ? UNSURE_HOURS : NONE_HOURS) * 3600000;
  marks.pairs.set(pairName(from, to), until);
  if (kind !== 'other') {
    const a = isReached(from);
    const b = isReached(to);
    if (a && !b) marks.lost.set(spot(to), until);
    if (b && !a) marks.lost.set(spot(from), until);
  }
  persistNone();
}

/**
 * The road between two places, if this device has asked for it before — in
 * that direction or the other, which out here is the same road.
 *
 * @returns {null | { path: number[][], m: number, s: number, asked: true }}
 */
export function roadBetween(from, to) {
  if (!isPoint(from) || !isPoint(to)) return null;
  const legs = load();
  const there = legs.get(pairName(from, to));
  const back = there ? null : legs.get(pairName(to, from));
  const found = there || back;
  if (!found) return null;
  const path = decodePolyline(found.l, 5);
  if (path.length < 2) return null;
  return { path: back ? path.reverse() : path, m: Number(found.m) || 0, s: Number(found.s) || 0, asked: true };
}

/**
 * How long and how slow the roads between a set of places are, where this
 * device has asked: a function `(i, j) → { m, s } | null` over the places'
 * own positions in the list. The lines themselves stay packed — a table of
 * sixty stops is looked up in a few milliseconds.
 *
 * @param {{lat:number,lng:number}[]} points
 */
export function roadCosts(points) {
  const legs = load();
  const names = (points || []).map((point) => (isPoint(point) ? spot(point) : ''));
  return (i, j) => {
    if (!names[i] || !names[j]) return null;
    const found = legs.get(`${names[i]}>${names[j]}`) || legs.get(`${names[j]}>${names[i]}`);
    return found && Number(found.m) > 0 ? { m: Number(found.m), s: Number(found.s) || 0 } : null;
  };
}

/**
 * Whether a road between two places was asked for lately and there was none
 * — that stretch by itself, or any stretch to one of the two: a place their
 * map cannot get to.
 */
export function roadTried(from, to) {
  if (!isPoint(from) || !isPoint(to)) return false;
  const marks = loadNone();
  const now = Date.now();
  const stands = (list, name) => (list.get(name) || 0) > now;
  return stands(marks.pairs, pairName(from, to)) || stands(marks.pairs, pairName(to, from))
    || stands(marks.lost, spot(from)) || stands(marks.lost, spot(to));
}

/** Forgets every road this device asked for (the office took the key away; tests). */
export function forgetRoads() {
  kept = new Map();
  none = { pairs: new Map(), lost: new Map() };
  reached = null;
  try {
    localStorage.removeItem(STORE); localStorage.removeItem(COUNT); localStorage.removeItem(NONE);
  } catch { /* nothing kept */ }
}

function countToday() {
  try {
    const found = JSON.parse(localStorage.getItem(COUNT) || 'null');
    return found?.day === today() ? Number(found.n) || 0 : 0;
  } catch { return 0; }
}

function countOne() {
  try { localStorage.setItem(COUNT, JSON.stringify({ day: today(), n: countToday() + 1 })); } catch { /* uncounted */ }
}

/** How many questions this device has left today. */
export const asksLeft = () => Math.max(0, PER_DAY - countToday());

/** The last thing that went wrong with the provider: `{ kind, message, at }` or null. */
let lastProblem = null;
export const mapProblem = () => lastProblem;

/** Places a few steps apart are one place to a road. */
const NEAR = 8;

/**
 * Asks for the road through these places, in this order, and keeps each
 * stretch of the answer on this device. One question.
 *
 * One question a hundred and forty places; a day's drive is one question.
 * What it does not do is go after a stretch that came back empty: that is
 * `askDrive`, which asks with this.
 *
 * @param {{lat:number,lng:number}[]} points
 * @param {object} [how]
 * @param {string}  [how.key]      another key than the one in hand (the panel, trying a new one)
 * @param {boolean} [how.counted]  false: not against the day's ceiling (the office testing a key)
 * @param {boolean} [how.kept]     false: nothing of the answer is written down on this device — a
 *   road from wherever a van happens to be is of no use to anybody tomorrow
 * @returns {Promise<{ legs: (null | object)[], m: number, s: number }>} the stretch between each
 *   two consecutive `points`; a null is a stretch with no road
 * @throws an error with `kind`: 'nokey' | 'cap' | 'offline' | 'key' | 'refused' | 'noroute' | 'other'
 */
export async function askRoute(points, { key = setup.key, counted = true, kept: keeping = true } = {}) {
  const places = (points || []).filter(isPoint);
  if (!tidyKey(key)) throw esriError({ kind: 'nokey', code: 0, message: 'no key' });
  if (places.length < 2 || places.length !== (points || []).length) {
    throw esriError({ kind: 'noroute', code: 0, message: 'not enough places' });
  }

  // Two doors a few steps apart go out as one: a road of no length is not a road.
  const sent = [];
  const turnOf = [];
  for (const place of places) {
    const last = sent[sent.length - 1];
    if (!last || straight(last, place) > NEAR) sent.push(place);
    turnOf.push(sent.length - 1);
  }
  const legs = new Array(places.length - 1).fill(null);
  if (sent.length < 2) return { legs, m: 0, s: 0 };

  let m = 0;
  let s = 0;
  const found = new Array(sent.length - 1).fill(null);
  for (let from = 0; from < sent.length - 1; from += MOST_STOPS - 1) {
    const part = sent.slice(from, from + MOST_STOPS);
    // A question about one stretch and nothing else: what it says of that stretch is final.
    const alone = keeping && part.length === 2;
    if (counted && asksLeft() <= 0) throw esriError({ kind: 'cap', code: 0, message: 'enough for one day' });
    if (counted) countOne();
    let read;
    try {
      read = readRoute(await ask(ROUTE_URL, routeForm(part, key)), part);
    } catch (error) {
      lastProblem = { kind: error.kind || 'other', message: error.message || '', at: Date.now() };
      // No road for this one stretch: not asked about again for a while. A
      // longer drive with no answer says only that *some* stretch of it has
      // none — which one is for `askDrive` to find.
      if (alone && (error.kind === 'noroute' || error.kind === 'other')) noRoad(part[0], part[1], error.kind);
      throw error;
    }
    lastProblem = null;
    m += read.m;
    s += read.s;
    read.legs.forEach((leg, i) => {
      const a = part[i];
      const b = part[i + 1];
      if (!leg) { if (alone) noRoad(a, b); return; }
      const whole = reachPins(leg, a, b);
      if (keeping) keep(a, b, whole);
      found[from + i] = { ...whole, asked: true };
    });
    if (keeping) persist();
  }

  for (let i = 0; i < places.length - 1; i += 1) {
    // The same place twice in a row has no road between its two selves, and needs none.
    legs[i] = turnOf[i] === turnOf[i + 1] ? null : found[turnOf[i]];
  }
  return { legs, m, s };
}

/** The most questions one drive is asked about in one go, pieces and all. */
export const MEND_MOST = 16;

/**
 * The roads of a drive this device does not have yet, asked for until every
 * stretch has one or has been asked for by itself.
 *
 *   1. One question: the drive from the first stretch that needs a road to
 *      the last. On an ordinary morning that is all there is.
 *   2. It came back with a gap — a place they found no road to, in a drive
 *      they could otherwise draw: each gap is asked for alone, once. What
 *      comes back empty then is a stretch with no road (`roadTried`).
 *   3. It did not come back at all («no solution»: somewhere in it is a
 *      stretch they cannot drive): its two halves are asked for, and theirs,
 *      until the one stretch is alone — and every other has its road.
 *
 * Always in the order the van drives it; never their own re-ordering.
 *
 * @param {{lat:number,lng:number}[]} points  the places of the drive, in order
 * @param {object} [how]
 * @param {Function} [how.wanted]  (i) => whether the stretch from place `i` to the next is one to
 *   ask about at all (a van may have driven it: then it has a better road than theirs)
 * @param {number}  [how.most]     the most questions this may take
 * @returns {Promise<{ asked: number, left: number }>} how many questions went out, and how many
 *   stretches are still to be asked about (the questions ran out first)
 * @throws what `askRoute` throws when they cannot be asked at all: 'nokey' | 'cap' | 'offline' |
 *   'key' | 'refused'
 */
export async function askDrive(points, { wanted = null, most = MEND_MOST, key = setup.key, counted = true } = {}) {
  const places = points || [];
  const need = (i) => {
    const a = places[i];
    const b = places[i + 1];
    return isPoint(a) && isPoint(b) && straight(a, b) > NEAR && (!wanted || wanted(i))
      && !roadBetween(a, b) && !roadTried(a, b);
  };
  /** The places from the first stretch that needs a road to the last, between two of them — or null. */
  const span = (from, to) => {
    let first = -1;
    let last = -1;
    for (let i = from; i < to; i += 1) if (need(i)) { if (first === -1) first = i; last = i; }
    return first === -1 ? null : [first, last + 1];
  };

  let asked = 0;
  const queue = [[0, places.length - 1]];
  while (queue.length) {
    // What an earlier answer brought is not asked for twice.
    const range = span(...queue.shift());
    if (!range) continue;
    if (asked >= most) { queue.unshift(range); break; }
    const [from, to] = range;
    asked += 1;
    try {
      await askRoute(places.slice(from, to + 1), { key, counted });
    } catch (error) {
      // Not theirs to answer today — no key, no signal, refused, enough for one day: nothing more is asked.
      if (error.kind !== 'noroute' && error.kind !== 'other') throw error;
      // One stretch, and no road for it: written down by `askRoute`. More than one: in halves.
      if (to - from > 1) {
        const mid = from + Math.floor((to - from) / 2);
        queue.push([from, mid], [mid, to]);
      }
      continue;
    }
    // It came back. A stretch of it with nothing in it is asked for by itself.
    if (to - from > 1) for (let i = from; i < to; i += 1) if (need(i)) queue.push([i, i + 1]);
  }
  let left = 0;
  for (const [from, to] of queue) for (let i = from; i < to; i += 1) if (need(i)) left += 1;
  return { asked, left };
}

/**
 * Tries a key, for the office — with the real things, not with a guess: what
 * the satellite picture says about itself, one square of it actually fetched,
 * and one short road actually asked for and read. What comes back is shown
 * to whoever pasted the key, so they see the provider answering.
 *
 * @param {string} key
 * @param {object} [how]  `{ near }` — a point to try next to (the kitchen's)
 * @returns {Promise<{ satellite: 'ok'|object, roads: 'ok'|'untried'|object, credit: string,
 *   trial: null | { m: number, s: number } }>}
 *   a problem is `{ kind, message }`; `trial` is the short road that came back
 */
export async function checkMapKey(key, { near = null } = {}) {
  const out = { satellite: 'ok', roads: 'untried', credit: '', trial: null };
  try {
    const about = await ask(imageryAbout(key));
    const problem = esriProblem(about);
    if (problem) out.satellite = { kind: problem.kind, message: problem.message };
    else out.credit = String(about?.copyrightText || '').trim();
  } catch (error) {
    out.satellite = { kind: error.kind || 'other', message: error.message || '' };
  }
  // The picture itself: a square is a picture, or it is a refusal dressed as "200 OK".
  if (out.satellite === 'ok') {
    try {
      const answer = await fetch(imagerySquare(key, isPoint(near) ? near : null));
      const type = String(answer.headers?.get?.('content-type') || '');
      if (!/^image\//i.test(type)) {
        let said = null;
        try { said = await answer.json(); } catch { /* not even that */ }
        const problem = esriProblem(said) || { kind: 'other', message: `a square came back that is not a picture (${type || 'no type'})` };
        out.satellite = { kind: problem.kind, message: problem.message };
      }
    } catch (error) {
      out.satellite = { kind: 'offline', message: error?.message || '' };
    }
  }
  if (isPoint(near)) {
    try {
      // Six or seven hundred metres from the kitchen: far enough to be a road, near enough to be on their map.
      const answer = await askRoute([near, { lat: near.lat + 0.004, lng: near.lng + 0.006 }], { key, counted: false });
      const leg = answer.legs[0];
      if (leg) { out.roads = 'ok'; out.trial = { m: leg.m, s: leg.s }; }
      else out.roads = { kind: 'noroute', message: 'the answer had no road in it' };
    } catch (error) {
      out.roads = { kind: error.kind || 'other', message: error.message || '' };
    }
  }
  return out;
}
