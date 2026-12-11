/**
 * A pretend OpenFreeMap: what the map that turns (js/entregas/map-gl.js) asks
 * its street service for, answered on this machine.
 *
 * Small, and shaped like theirs where this app looks at it: a description of
 * the map with the same kinds of layers under the same names (a background,
 * roads, buildings flat and tall, names), the note that says where the
 * squares are — under a dated folder, as theirs are — and squares that hold
 * real shapes: two roads crossing in the middle of each, one of them named.
 * So the library does here everything it does there: it reads the note,
 * fetches squares, hands them to its worker, and asks for the letters to
 * write a name with.
 */

export const OFM_HOST = 'tiles.openfreemap.org';

/** The folder their squares are under today; a newer map of the world gets a newer one. */
export const PLANET = '20261122_001001_pt';

export const fakeStyle = () => ({
  version: 8,
  sources: {
    ne2_shaded: { maxzoom: 6, tileSize: 256, tiles: [`https://${OFM_HOST}/natural_earth/ne2sr/{z}/{x}/{y}.png`], type: 'raster' },
    openmaptiles: { type: 'vector', url: `https://${OFM_HOST}/planet` },
  },
  sprite: `https://${OFM_HOST}/sprites/ofm_f384/ofm`,
  glyphs: `https://${OFM_HOST}/fonts/{fontstack}/{range}.pbf`,
  layers: [
    { id: 'background', type: 'background', paint: { 'background-color': '#f8f4f0' } },
    {
      id: 'road_minor_casing', type: 'line', source: 'openmaptiles', 'source-layer': 'transportation',
      filter: ['==', ['get', 'class'], 'minor'], layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#cfcdca', 'line-width': 8 },
    },
    {
      id: 'road_minor', type: 'line', source: 'openmaptiles', 'source-layer': 'transportation',
      filter: ['==', ['get', 'class'], 'minor'], layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#fff', 'line-width': 5 },
    },
    {
      id: 'road_trunk_primary', type: 'line', source: 'openmaptiles', 'source-layer': 'transportation',
      filter: ['==', ['get', 'class'], 'primary'], layout: { 'line-join': 'round' },
      paint: { 'line-color': '#fea', 'line-width': 7 },
    },
    {
      id: 'building', type: 'fill', source: 'openmaptiles', 'source-layer': 'building', minzoom: 13, maxzoom: 14,
      paint: { 'fill-color': 'hsl(35,8%,85%)' },
    },
    {
      id: 'building-3d', type: 'fill-extrusion', source: 'openmaptiles', 'source-layer': 'building', minzoom: 14,
      paint: { 'fill-extrusion-color': 'hsl(35,8%,85%)', 'fill-extrusion-height': ['get', 'render_height'], 'fill-extrusion-opacity': 0.8 },
    },
    {
      id: 'highway-name-minor', type: 'symbol', source: 'openmaptiles', 'source-layer': 'transportation_name', minzoom: 12,
      layout: {
        'symbol-placement': 'line', 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'],
        'text-rotation-alignment': 'map', 'text-size': 13,
      },
      paint: { 'text-color': '#666', 'text-halo-width': 1 },
    },
  ],
});

export const fakePlanet = (folder = PLANET) => ({
  tilejson: '3.0.0',
  tiles: [`https://${OFM_HOST}/planet/${folder}/{z}/{x}/{y}.pbf`],
  minzoom: 0,
  maxzoom: 14,
  bounds: [-180, -85.05113, 180, 85.05113],
  attribution: '<a href="https://openfreemap.org" target="_blank">OpenFreeMap</a> <a href="https://www.openmaptiles.org/" target="_blank">&copy; OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a>',
});

/* --- A square of streets, as the real ones are written ------------------------------------
   (Mapbox Vector Tile 2.1: protocol buffers, by hand — it is forty lines.) */

const varint = (value) => {
  const out = [];
  let left = value >>> 0;
  while (left > 127) { out.push((left & 127) | 128); left >>>= 7; }
  out.push(left);
  return out;
};
const field = (number, wire) => varint((number << 3) | wire);
const chunk = (number, bytes) => [...field(number, 2), ...varint(bytes.length), ...bytes];
const text = (number, words) => chunk(number, [...Buffer.from(words, 'utf8')]);
const number = (index, value) => [...field(index, 0), ...varint(value)];
const zigzag = (value) => (value << 1) ^ (value >> 31);
const packed = (index, values) => chunk(index, values.flatMap((value) => varint(value)));

/** A line through these places of the square (0–4096 each way), as its commands. */
function path(points) {
  const out = [9];                        // move to, once
  let [x, y] = [0, 0];
  points.forEach(([px, py], i) => {
    if (i === 1) out.push(2 | ((points.length - 1) << 3));     // line to, for the rest
    out.push(zigzag(px - x), zigzag(py - y));
    [x, y] = [px, py];
  });
  return out;
}

/** A layer of lines: `[{ points, tags: { key: 'value' } }]`. */
function layer(name, lines) {
  const keys = [];
  const values = [];
  const index = (list, one) => { if (!list.includes(one)) list.push(one); return list.indexOf(one); };
  const features = lines.map((one) => chunk(2, [
    ...packed(2, Object.entries(one.tags).flatMap(([key, value]) => [index(keys, key), index(values, value)])),
    ...number(3, 2),                       // a line
    ...packed(4, path(one.points)),
  ]));
  return chunk(3, [
    ...number(15, 2),
    ...text(1, name),
    ...features.flat(),
    ...keys.flatMap((key) => text(3, key)),
    ...values.flatMap((value) => chunk(4, text(1, value))),
    ...number(5, 4096),
  ]);
}

/** One square: a road across and a road down, crossing in the middle, and a wider one near the top. */
export function fakeSquare() {
  return Buffer.from([
    ...layer('transportation', [
      { points: [[-64, 2048], [4160, 2048]], tags: { class: 'minor' } },
      { points: [[2048, -64], [2048, 4160]], tags: { class: 'minor' } },
      { points: [[-64, 700], [4160, 700]], tags: { class: 'primary' } },
    ]),
    ...layer('transportation_name', [
      { points: [[200, 2048], [3900, 2048]], tags: { class: 'minor', name: 'Calle de Prueba' } },
    ]),
  ]);
}

/** One transparent pixel: the page of little signs, with no signs on it. */
export const fakeSpritePng = () => Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64',
);

/**
 * What kind of thing an address of theirs is: 'style' | 'planet' | 'square' |
 * 'letters' | 'signs' | 'other' — and for a square, which one.
 */
export function ofmKind(url) {
  const where = url.pathname;
  if (/^\/styles\//.test(where)) return { kind: 'style' };
  if (where === '/planet') return { kind: 'planet' };
  const square = /^\/planet\/([^/]+)\/(\d+)\/(\d+)\/(\d+)\.pbf$/.exec(where);
  if (square) return { kind: 'square', folder: square[1], z: Number(square[2]), x: Number(square[3]), y: Number(square[4]) };
  if (/^\/fonts\//.test(where)) return { kind: 'letters' };
  if (/^\/sprites\//.test(where)) return { kind: 'signs' };
  return { kind: 'other' };
}
