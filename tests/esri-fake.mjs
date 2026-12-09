/**
 * A pretend map provider, for the tests.
 *
 * It answers the way the real one is documented to (developers.arcgis.com,
 * "Route service: direct request") and the way its servers were seen to
 * answer a question with no key: a refusal comes back as "200 OK" with the
 * reason inside. What it knows about roads is made up — between two places
 * the "road" is two sides of a block, along a street that passes some thirty
 * metres from every door — which is all a test needs: a line that is not the
 * straight one, with a length and a time, that does not quite reach the pins.
 *
 * It is a stand-in for what the real service was *read* to do. Whether the
 * real one does exactly this is checked against it with a real key, not here.
 */

import { driveBetween } from './e2e/seeds.mjs';

/** A key the pretend provider knows. Shaped like theirs: long, no spaces. */
export const GOOD_KEY = 'AAPTtestKEY1x9BH1VEsoebNVZXo8HurStandInForTheRealThing0123456789abcdefABCDEFxyz';
/** …and one it does not. */
export const BAD_KEY = 'AAPTwrongKEY0000000000000000000000000000000000000000000000000000000000000000000';
/** …and one that is theirs but was made without the roads box ticked. */
export const MAPS_ONLY_KEY = 'AAPTmapsONLYkey1111111111111111111111111111111111111111111111111111111111111111';

export const CREDIT = 'Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community';

const metres = (a, b) => Math.hypot((b.lat - a.lat) * 110540,
  (b.lng - a.lng) * 111320 * Math.cos((a.lat * Math.PI) / 180));

/** Where the street is, for a door: a few steps to the east of it. */
const onStreet = (point) => ({ lat: point.lat, lng: point.lng + 0.00036 });

/** Their words for a key they do not know. */
const refusal = (key, { needs = 'roads' } = {}) => {
  if (!key) return { error: { code: 499, message: 'Token Required', details: [] } };
  if (key === GOOD_KEY) return null;
  if (key === MAPS_ONLY_KEY) {
    return needs === 'roads'
      ? { error: { code: 403, message: 'You do not have permissions to access this resource or perform this operation.', details: [] } }
      : null;
  }
  return { error: { code: 498, message: 'Invalid token.', details: [] } };
};

/**
 * What `solve` answers.
 *
 * @param {URLSearchParams|object|string} form  what was sent
 * @param {object} [how]
 * @param {Array<[number, number]>} [how.lost]  points (lat, lng) their map has no road to
 * @param {number} [how.speed]  km/h of every road in this pretend country
 */
export function fakeSolve(form, { lost = [], speed = 48 } = {}) {
  const fields = typeof form === 'string' || !(form instanceof URLSearchParams) ? new URLSearchParams(form) : form;
  const no = refusal(fields.get('token') || '');
  if (no) return no;
  // The plain road is all this key was made for.
  if (fields.get('findBestSequence') === 'true') {
    return { error: { code: 403, message: 'You do not have permissions to access this resource or perform this operation.', details: [] } };
  }
  let stops;
  try { stops = JSON.parse(fields.get('stops')).features; } catch { stops = null; }
  if (!Array.isArray(stops) || stops.length < 2) {
    return { error: { code: 400, extendedCode: -2147024809, message: 'Invalid or missing input parameters.', details: [] } };
  }
  const doors = stops.map((stop) => ({ lat: Number(stop.geometry.y), lng: Number(stop.geometry.x) }));
  const isLost = (door) => lost.some(([lat, lng]) => Math.abs(lat - door.lat) < 1e-5 && Math.abs(lng - door.lng) < 1e-5);
  if (doors.every(isLost) || doors.filter((door) => !isLost(door)).length < 2) {
    return { error: { code: 400, message: 'Unable to complete operation.', details: ['No solution found.'] } };
  }

  // The drive: along the street from each door they could find to the next.
  const found = doors.map((door, i) => ({ door, i })).filter(({ door }) => !isLost(door));
  const path = [];
  const kmAt = new Array(doors.length).fill(null);
  let km = 0;
  found.forEach(({ door, i }, at) => {
    if (at === 0) { path.push(onStreet(door)); kmAt[i] = 0; return; }
    const from = onStreet(found[at - 1].door);
    const piece = driveBetween(from, onStreet(door), 90);
    for (let k = 1; k < piece.length; k += 1) {
      km += metres(piece[k - 1], piece[k]) / 1000;
      path.push(piece[k]);
    }
    kmAt[i] = km;
  });
  const minutes = (value) => (value / speed) * 60;

  return {
    messages: [],
    requestID: 'pretend',
    routes: {
      geometryType: 'esriGeometryPolyline',
      spatialReference: { wkid: 4326, latestWkid: 4326 },
      features: [{
        attributes: {
          ObjectID: 1,
          Name: `${stops[found[0].i].attributes?.Name} - ${stops[found[found.length - 1].i].attributes?.Name}`,
          FirstStopID: found[0].i + 1,
          LastStopID: found[found.length - 1].i + 1,
          StopCount: found.length,
          Total_TravelTime: minutes(km),
          Total_Miles: km * 0.621371,
          Total_Kilometers: km,
          Shape_Length: km / 111,
        },
        geometry: { paths: [path.map((point) => [point.lng, point.lat])] },
      }],
    },
    stops: {
      geometryType: 'esriGeometryPoint',
      spatialReference: { wkid: 4326, latestWkid: 4326 },
      features: stops.map((stop, i) => ({
        attributes: {
          ObjectID: i + 1,
          Name: stop.attributes?.Name ?? `Location ${i + 1}`,
          RouteName: null,
          Sequence: kmAt[i] === null ? null : found.findIndex((one) => one.i === i) + 1,
          Status: kmAt[i] === null ? 1 : 0,
          Cumul_TravelTime: kmAt[i] === null ? null : minutes(kmAt[i]),
          Cumul_Miles: kmAt[i] === null ? null : kmAt[i] * 0.621371,
          Cumul_Kilometers: kmAt[i],
        },
        geometry: stop.geometry,
      })),
    },
  };
}

/** What the satellite picture says about itself, or a refusal. */
export function fakeAbout(key) {
  return refusal(key, { needs: 'maps' }) || {
    currentVersion: 11.4,
    mapName: 'World Imagery',
    copyrightText: CREDIT,
    singleFusedMapCache: true,
    tileInfo: { rows: 256, cols: 256 },
  };
}

/** Whether a square of the satellite picture is given for this key. */
export const fakeTileRefusal = (key) => refusal(key, { needs: 'maps' });

/** A square of "satellite", as a picture: dark, so a screenshot shows which map is on. */
export function fakeTile(z, y, x) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#2f4a2c"/>`
    + `<path d="M0 90h256M150 0v256" stroke="#55664c" stroke-width="9"/><rect x="26" y="120" width="92" height="60" fill="#8b8f86"/>`
    + `<rect x="170" y="20" width="60" height="46" fill="#6d7a63"/><path d="M0 0h256v256" fill="none" stroke="#3a5636"/>`
    + `<text x="8" y="18" font-size="10" fill="#9db191" font-family="sans-serif">${z}/${y}/${x}</text></svg>`;
}
