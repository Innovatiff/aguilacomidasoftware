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
/** A road is asked for again after this long: roads change, and so does their map of them. */
const KEEP_DAYS = 60;
const MOST_LEGS = 700;
/** Questions a day from one device. A day's work is one or two. */
export const PER_DAY = 40;

let kept = null;            // Map: 'lat,lng>lat,lng' → { l, m, s, at }
const tried = new Map();    // the same name → the day it was asked and no road came back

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
  if (legs.size > MOST_LEGS) {
    const byAge = [...legs.entries()].sort((a, b) => (a[1].at || 0) - (b[1].at || 0));
    for (const [name] of byAge.slice(0, legs.size - MOST_LEGS)) legs.delete(name);
  }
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

/** Whether a road between two places was asked for today and there was none. */
export const roadTried = (from, to) => isPoint(from) && isPoint(to)
  && (tried.get(pairName(from, to)) === today() || tried.get(pairName(to, from)) === today());

/** Forgets every road this device asked for (the office took the key away; tests). */
export function forgetRoads() {
  kept = new Map();
  tried.clear();
  try { localStorage.removeItem(STORE); localStorage.removeItem(COUNT); } catch { /* nothing kept */ }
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
 * stretch of the answer on this device.
 *
 * One question a hundred and forty places; a day's drive is one question.
 *
 * @param {{lat:number,lng:number}[]} points
 * @param {object} [how]
 * @param {string}  [how.key]      another key than the one in hand (the panel, trying a new one)
 * @param {boolean} [how.counted]  false: not against the day's ceiling (the office testing a key)
 * @returns {Promise<{ legs: (null | object)[], m: number, s: number }>} the stretch between each
 *   two consecutive `points`; a null is a stretch with no road
 * @throws an error with `kind`: 'nokey' | 'cap' | 'offline' | 'key' | 'refused' | 'noroute' | 'other'
 */
export async function askRoute(points, { key = setup.key, counted = true } = {}) {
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
    if (counted && asksLeft() <= 0) throw esriError({ kind: 'cap', code: 0, message: 'enough for one day' });
    if (counted) countOne();
    let read;
    try {
      read = readRoute(await ask(ROUTE_URL, routeForm(part, key)), part);
    } catch (error) {
      lastProblem = { kind: error.kind || 'other', message: error.message || '', at: Date.now() };
      // No road at all for this drive: not asked again today.
      if (error.kind === 'noroute') {
        for (let i = 0; i < part.length - 1; i += 1) tried.set(pairName(part[i], part[i + 1]), today());
      }
      throw error;
    }
    lastProblem = null;
    m += read.m;
    s += read.s;
    read.legs.forEach((leg, i) => {
      const a = part[i];
      const b = part[i + 1];
      if (!leg) { tried.set(pairName(a, b), today()); return; }
      const whole = reachPins(leg, a, b);
      keep(a, b, whole);
      found[from + i] = { ...whole, asked: true };
    });
    persist();
  }

  for (let i = 0; i < places.length - 1; i += 1) {
    // The same place twice in a row has no road between its two selves, and needs none.
    legs[i] = turnOf[i] === turnOf[i + 1] ? null : found[turnOf[i]];
  }
  return { legs, m, s };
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
