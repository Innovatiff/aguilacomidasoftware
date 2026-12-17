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

import zlib from 'node:zlib';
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
 * @param {Array<[number, number]>} [how.lost]  points (lat, lng) their map has no road to: left
 *   out of the drive, which is drawn through the others
 * @param {Array<[number, number]>} [how.cut]   points their map has, on a road that goes nowhere:
 *   a drive with one of them in it has «no solution», whole — as theirs is documented to
 * @param {Array<[number, number]>} [how.broken]  points a drive through which gets an answer that
 *   is neither a road nor a reason: «Error performing solve», as a server having a bad moment says
 * @param {number} [how.speed]  km/h of every road in this pretend country
 */
export function fakeSolve(form, { lost = [], cut = [], broken = [], speed = 48 } = {}) {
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
  if (doors.some((door) => broken.some(([lat, lng]) => Math.abs(lat - door.lat) < 1e-5 && Math.abs(lng - door.lng) < 1e-5))) {
    return { error: { code: 500, message: 'Error performing solve', details: [] } };
  }
  // One place nothing drives to, and there is no drive: not for that stretch, for all of it.
  const at = doors.findIndex((door) => cut.some(([lat, lng]) => Math.abs(lat - door.lat) < 1e-5 && Math.abs(lng - door.lng) < 1e-5));
  if (at !== -1) {
    return {
      error: {
        code: 400,
        message: 'Unable to complete operation.',
        details: [`No solution found. No route from location ${Math.max(1, at)} to location ${Math.max(1, at) + 1}.`],
      },
    };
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

/* The same square as a real picture file. The map that turns hands its
   squares to the graphics card, which takes photographs and not drawings. */

const CRC = Array.from({ length: 256 }, (unused, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (bytes) => {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC[(c ^ byte) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const part = (name, data) => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(name, 4, 'latin1');
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, tail]);
};

let png = null;

/** A square of "satellite" as a PNG, 64 pixels a side: dark green, a road across and one down, a grey roof. */
export function fakeTilePng() {
  if (png) return png;
  const side = 64;
  const rows = [];
  for (let y = 0; y < side; y += 1) {
    const row = Buffer.alloc(1 + side * 3);
    for (let x = 0; x < side; x += 1) {
      const road = Math.abs(y - 22) <= 1 || Math.abs(x - 38) <= 1;
      const roof = x >= 7 && x < 29 && y >= 30 && y < 45;
      const edge = x === side - 1 || y === 0;
      const [r, g, b] = road ? [0x55, 0x66, 0x4c] : roof ? [0x8b, 0x8f, 0x86] : edge ? [0x3a, 0x56, 0x36] : [0x2f, 0x4a, 0x2c];
      row.writeUInt8(r, 1 + x * 3);
      row.writeUInt8(g, 2 + x * 3);
      row.writeUInt8(b, 3 + x * 3);
    }
    rows.push(row);
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(side, 0);
  head.writeUInt32BE(side, 4);
  head.set([8, 2, 0, 0, 0], 8);          // eight bits a colour, red-green-blue
  png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    part('IHDR', head), part('IDAT', zlib.deflateSync(Buffer.concat(rows))), part('IEND', Buffer.alloc(0)),
  ]);
  return png;
}
