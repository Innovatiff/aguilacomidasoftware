/**
 * The map provider (Esri's ArcGIS Location Platform), in words this app uses.
 *
 * Optional, and switched on only by the office pasting a key of its own
 * (js/data/maps.js). With it the delivery map can show the satellite picture
 * and draw the road to a stop before any van has driven it; without it
 * nothing here is ever called and the app is exactly what it was.
 *
 * Nothing in this file talks to anybody: it builds what is sent and reads
 * what comes back, so both can be checked without a network
 * (tests/unit/esri.test.mjs).
 *
 * **What is asked of them, and only this:**
 *
 *   - squares of the satellite picture, by their place on the map;
 *   - "the road through these points, in this order" — the coordinates of the
 *     kitchen and of the stops, and nothing else: no names, no people.
 *
 * **What is never asked**, whatever a caller does: their own "best order" and
 * their table of distances. Neither has a free allowance, and this kitchen's
 * account is one that cannot be charged. A road is always asked for in the
 * order the van would drive it — `findBestSequence` goes out as `false`, in
 * so many letters — and what is billed is one route per answer.
 *
 * Their conditions, as this app keeps them (ArcGIS Location Platform
 * Agreement, 3.1.d): what one request returns serves the one phone that
 * asked, so nothing of theirs is written to the kitchen's database for the
 * other phones; a road may be kept "for internal business use", and is — on
 * the phone that asked for it; a square of map is kept no longer than their
 * own caching headers say, which is why the service worker leaves their
 * addresses alone (sw.js) and the browser's own cache does exactly that.
 */

import { straight, pathLength, isPoint } from './route.js';

/** "The road through these points, in this order." */
export const ROUTE_URL = 'https://route-api.arcgis.com/arcgis/rest/services/World/Route/NAServer/Route_World/solve';

/** The satellite picture of the world, as map squares. */
export const IMAGERY_URL = 'https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer';

/** Their site, for the credit every map of theirs carries. */
export const ESRI_SITE = 'https://www.esri.com';

/** The most places one road may be asked through. Theirs is 150. */
export const MOST_STOPS = 140;

/** A key as it is pasted: no spaces, no line breaks, no quotes around it. */
export const tidyKey = (text) => String(text ?? '').replace(/\s+/g, '').replace(/^["'“”]+|["'“”]+$/g, '');

/**
 * Whether a text could be one of their keys at all. They are long runs of
 * letters, digits, dots, dashes and underscores; this only catches a slip of
 * the hand — an address pasted instead, half a key — before anybody is asked.
 */
export const looksLikeKey = (text) => /^[A-Za-z0-9._-]{40,1024}$/.test(tidyKey(text));

/** The address of the satellite squares for a map that fills in `{z}/{y}/{x}`. */
export const imageryTiles = (key) => `${IMAGERY_URL}/tile/{z}/{y}/{x}?token=${encodeURIComponent(tidyKey(key))}`;

/** What that picture says about itself: whose it is (`copyrightText`), or that the key is refused. */
export const imageryAbout = (key) => `${IMAGERY_URL}?f=json&token=${encodeURIComponent(tidyKey(key))}`;

/**
 * Which square of the map a point is in, at a zoom: `{ x, y }` — column and
 * row, as every web map counts them.
 */
export function squareOf(point, zoom) {
  const n = 2 ** zoom;
  const lat = (Math.max(-85, Math.min(85, Number(point?.lat) || 0)) * Math.PI) / 180;
  const x = Math.floor((((Number(point?.lng) || 0) + 180) / 360) * n);
  const y = Math.floor(((1 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / Math.PI) / 2) * n);
  return { x: Math.max(0, Math.min(n - 1, x)), y: Math.max(0, Math.min(n - 1, y)) };
}

/** The address of the one satellite square a point is in — to try a key with a real picture. */
export function imagerySquare(key, point = null, zoom = 15) {
  const at = point ? squareOf(point, zoom) : { x: 0, y: 0 };
  return imageryTiles(key).replace('{z}', String(point ? zoom : 0)).replace('{y}', String(at.y)).replace('{x}', String(at.x));
}

const six = (value) => Math.round(Number(value) * 1e6) / 1e6;

/**
 * What is sent to ask for the road through `points`, in that order.
 *
 * @param {{lat:number,lng:number}[]} points  two at least, `MOST_STOPS` at most
 * @param {string} key
 * @returns {Object<string,string>} the fields of the form
 */
export function routeForm(points, key) {
  return {
    f: 'json',
    token: tidyKey(key),
    stops: JSON.stringify({
      spatialReference: { wkid: 4326 },
      // Each place carries its turn as its name, so the answer can be read
      // back against the question whatever order it comes in.
      features: points.map((point, i) => ({
        geometry: { x: six(point.lng), y: six(point.lat) },
        attributes: { Name: String(i) },
      })),
    }),
    // In the order given. Their re-ordering is another product, with another price.
    findBestSequence: 'false',
    returnRoutes: 'true',
    returnStops: 'true',
    returnDirections: 'false',
    outSR: '4326',
    outputLines: 'esriNAOutputLineTrueShape',
    outputGeometryPrecision: '5',
    outputGeometryPrecisionUnits: 'esriMeters',
  };
}

/**
 * Why they did not answer the question, in the three ways that matter here —
 * or null when the answer is an answer.
 *
 *   'key'      the key is not one of theirs, or no longer is (it expired, it
 *              was replaced): nothing will work until the office pastes another
 *   'refused'  the key is theirs but may not do this: it was made without
 *              this permission, the site is not on its list, or the month's
 *              free allowance is used up
 *   'noroute'  they looked and there is no road: a point in a lake, a farm
 *              their map does not reach. One such place in a drive and they
 *              answer this for the whole drive — which is why a drive that
 *              gets this answer is asked for again in pieces (`askDrive` in
 *              js/data/map-provider.js), until the one stretch is found
 *   'other'    anything else, with their own words
 *
 * @returns {null | { kind: string, code: number, message: string }}
 */
export function esriProblem(json) {
  const error = json?.error;
  if (!error) return null;
  const code = Number(error.code) || 0;
  const details = Array.isArray(error.details) ? error.details.filter(Boolean).join(' ') : '';
  const message = [error.message, details].filter(Boolean).join(' ').trim();
  let kind = 'other';
  if (code === 498 || code === 499 || /invalid token|token required|token expired/i.test(message)) kind = 'key';
  else if (code === 401 || code === 403 || /permission|privilege|not allowed|referr?er|quota|limit/i.test(message)) kind = 'refused';
  // "No solution found" has been seen under more than one number: their words decide too.
  else if (code === 400 || code === 404
    || /no solution|no route|not located|unlocated|unreachable|cannot be reached|invalid locations/i.test(message)) kind = 'noroute';
  return { kind, code, message };
}

/** An error with the kind of problem on it, for whoever asked. */
export function esriError(problem) {
  const error = new Error(problem?.message || 'esri');
  error.kind = problem?.kind || 'other';
  error.code = problem?.code || 0;
  return error;
}

/* --- Reading the road that came back ---------------------------------------------- */

const asPair = (point) => ({ lat: point[0], lng: point[1] });

/**
 * Further than this from the line, a place is not on the road that was drawn
 * — when nothing else is known about it.
 */
export const FAR_FROM_ROAD = 400;

/**
 * …but a place they say they *did* find may be a long way up its own lane:
 * a greenhouse half a kilometre from the concession road is still at the end
 * of that road, and the line to it ends at its gate.
 */
export const FAR_UP_A_LANE = 3000;

/** What they say of a place they could not put on a road, or could not get to. */
const NOT_ON_A_ROAD = [1, 2, 3, 4, 5];

/**
 * A long line cut at the places it was asked through: the road from each one
 * to the next.
 *
 * The answer is one line for the whole drive. Where along it each stop is
 * comes from two things together: how far along they say the stop is
 * (`along`, metres from the start — when they say), and where the line
 * actually passes closest to the stop's own point near there. Either alone
 * goes wrong on a farm lane driven in and back out, where the line passes
 * the same door twice.
 *
 * @param {number[][]} path    `[[lat, lng], …]`, the whole drive
 * @param {{lat:number,lng:number}[]} points  the places, in order
 * @param {number[]} [along]   metres from the start to each place, or nothing
 * @param {number[]} [reach]   how far from the line each place may be and still be on it
 *   (`FAR_FROM_ROAD` each when not given)
 * @returns {(null | number[][])[]} one piece a pair of consecutive places;
 *   null where the line never comes near one of its two ends
 */
export function cutLegs(path, points, along = null, reach = null) {
  const n = (points || []).length;
  if (n < 2) return [];
  if (!Array.isArray(path) || path.length < 2) return new Array(n - 1).fill(null);

  // How far along the line each of its corners is.
  const acc = [0];
  for (let i = 1; i < path.length; i += 1) acc.push(acc[i - 1] + straight(asPair(path[i - 1]), asPair(path[i])));
  const total = acc[acc.length - 1];
  const said = Array.isArray(along) && along.length === n && along.every((value) => Number.isFinite(value))
    && along[n - 1] > 0;
  // Their kilometres and this line's are measured a little differently: theirs are scaled to it.
  const expect = said ? along.map((value) => (value / along[n - 1]) * total) : null;

  /** The spot on the line closest to `point` between two distances along it. */
  const nearest = (point, from, to) => {
    const east = Math.cos((point.lat * Math.PI) / 180) * 111320;
    let best = null;
    for (let i = 0; i < path.length - 1; i += 1) {
      if (acc[i + 1] < from || acc[i] > to) continue;
      const ax = (path[i][1] - point.lng) * east;
      const ay = (path[i][0] - point.lat) * 110540;
      const dx = (path[i + 1][1] - path[i][1]) * east;
      const dy = (path[i + 1][0] - path[i][0]) * 110540;
      const size = dx * dx + dy * dy;
      const length = acc[i + 1] - acc[i];
      let part = size ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / size)) : 0;
      // Not before where the last place was, nor past the end of the stretch being looked at.
      if (length > 0) part = Math.max((from - acc[i]) / length, Math.min((to - acc[i]) / length, part));
      part = Math.max(0, Math.min(1, part));
      const off = Math.hypot(ax + part * dx, ay + part * dy);
      if (!best || off < best.off - 0.5) best = { off, segment: i, part, at: acc[i] + part * length };
    }
    return best;
  };

  // Where each place is on the line. The first and the last are its two ends.
  const cuts = [{ off: straight(points[0], asPair(path[0])), segment: 0, part: 0, at: 0 }];
  for (let k = 1; k < n - 1; k += 1) {
    const before = cuts[k - 1].at;
    let from = before;
    let to = total;
    if (expect) {
      const slack = Math.max(400, (expect[k] - expect[k - 1]) * 0.25, total * 0.02);
      from = Math.max(before, expect[k] - slack);
      to = Math.min(total, expect[k] + slack);
      if (to < from) to = from;
    }
    const found = nearest(points[k], from, to) || nearest(points[k], before, total);
    cuts.push(found || { off: Infinity, segment: 0, part: 0, at: before });
  }
  cuts.push({
    off: straight(points[n - 1], asPair(path[path.length - 1])), segment: path.length - 2, part: 1, at: total,
  });

  const spot = (cut) => {
    const a = path[cut.segment];
    const b = path[cut.segment + 1];
    return [a[0] + (b[0] - a[0]) * cut.part, a[1] + (b[1] - a[1]) * cut.part];
  };
  const same = (a, b) => Math.abs(a[0] - b[0]) < 1e-7 && Math.abs(a[1] - b[1]) < 1e-7;

  const legs = [];
  for (let k = 0; k < n - 1; k += 1) {
    const a = cuts[k];
    const b = cuts[k + 1];
    // A place the line never comes near was not found on any road: no road to or from it.
    const far = (k2) => (Array.isArray(reach) && reach[k2] > 0 ? reach[k2] : FAR_FROM_ROAD);
    if (a.off > far(k) || b.off > far(k + 1) || b.at < a.at) { legs.push(null); continue; }
    const piece = [spot(a)];
    for (let i = a.segment + 1; i <= b.segment; i += 1) {
      if (!same(piece[piece.length - 1], path[i])) piece.push(path[i]);
    }
    const end = spot(b);
    if (!same(piece[piece.length - 1], end)) piece.push(end);
    legs.push(piece.length >= 2 ? piece : null);
  }
  return legs;
}

/**
 * The answer to `routeForm`, read: the road from each place to the next.
 *
 * @param {object} json     what they sent back
 * @param {{lat:number,lng:number}[]} points  what was asked, in order
 * @returns {{ legs: (null | { path: number[][], m: number, s: number })[], m: number, s: number }}
 *   metres and seconds; a leg is null when there is no road for it
 * @throws an `esriError` when the answer is a refusal
 */
export function readRoute(json, points) {
  const problem = esriProblem(json);
  if (problem) throw esriError(problem);

  const route = json?.routes?.features?.[0];
  const parts = route?.geometry?.paths;
  if (!Array.isArray(parts) || !parts.length) {
    // Said with what the answer did have in it: the first thing anybody fixing this will ask.
    const had = json && typeof json === 'object' ? Object.keys(json).join(', ') : typeof json;
    throw esriError({ kind: 'noroute', code: 0, message: `no route in the answer (it had: ${had})` });
  }
  // Longitude first is their way; latitude first is this app's.
  const path = [];
  for (const part of parts) {
    for (const corner of part || []) {
      const point = [Number(corner[1]), Number(corner[0])];
      if (!Number.isFinite(point[0]) || !Number.isFinite(point[1])) continue;
      const last = path[path.length - 1];
      if (!last || last[0] !== point[0] || last[1] !== point[1]) path.push(point);
    }
  }
  if (path.length < 2) throw esriError({ kind: 'noroute', code: 0, message: 'an empty route' });

  // What they say of each place: how far along it is, and how long it took to get there.
  const told = new Array(points.length).fill(null);
  for (const feature of json?.stops?.features || []) {
    const about = feature?.attributes || {};
    const turn = Number(about.Name);
    if (Number.isInteger(turn) && turn >= 0 && turn < points.length) told[turn] = about;
  }
  const column = (name, scale) => {
    const values = told.map((about) => (about && Number.isFinite(Number(about[name])) && about[name] !== null
      ? Number(about[name]) * scale : NaN));
    const whole = values.every((value) => Number.isFinite(value))
      && values.every((value, i) => i === 0 || value >= values[i - 1] - 1e-6);
    return whole ? values : null;
  };
  const metresAt = column('Cumul_Kilometers', 1000);
  const secondsAt = column('Cumul_TravelTime', 60);

  const about = route.attributes || {};
  const drawn = pathLength(path);
  const totalM = Number(about.Total_Kilometers) > 0 ? Number(about.Total_Kilometers) * 1000 : drawn;
  const totalS = Number(about.Total_TravelTime) > 0 ? Number(about.Total_TravelTime) * 60 : 0;

  // A place they say they found is on the drive however far up its lane it
  // is; one they say nothing about is only trusted close to the line.
  const reach = told.map((one) => (one && !NOT_ON_A_ROAD.includes(Number(one.Status)) ? FAR_UP_A_LANE : FAR_FROM_ROAD));
  const pieces = cutLegs(path, points, metresAt, reach);
  const legs = pieces.map((piece, i) => {
    if (!piece) return null;
    // A place they could not put on a road is not one the road leads to.
    if ([told[i], told[i + 1]].some((one) => one && NOT_ON_A_ROAD.includes(Number(one.Status)))) return null;
    const length = pathLength(piece);
    const m = metresAt ? metresAt[i + 1] - metresAt[i] : length * (drawn ? totalM / drawn : 1);
    let s = secondsAt ? secondsAt[i + 1] - secondsAt[i] : 0;
    if (!(s > 0) && totalS > 0 && totalM > 0) s = totalS * (m / totalM);
    return { path: piece, m: Math.max(0, Math.round(m)), s: Math.max(0, Math.round(s)) };
  });
  return { legs, m: Math.round(totalM), s: Math.round(totalS) };
}

/**
 * A road as it came back, made to reach the two places it joins.
 *
 * They draw the road to the spot on the street nearest a point. The last
 * metres — the farm's own lane, the yard — are not on their map; a short
 * straight piece is added at each end so the line on the screen arrives at
 * the pin, the way a learned road does.
 */
export function reachPins(leg, from, to) {
  if (!leg?.path?.length || !isPoint(from) || !isPoint(to)) return leg;
  const path = [...leg.path];
  if (straight(from, asPair(path[0])) > 8) path.unshift([from.lat, from.lng]);
  if (straight(to, asPair(path[path.length - 1])) > 8) path.push([to.lat, to.lng]);
  return { ...leg, path };
}
