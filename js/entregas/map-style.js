/**
 * How the map that turns is drawn: OpenFreeMap's own description of their
 * streets, fetched and made into the one a driver needs.
 *
 * Apart from the map itself (map-gl.js) because it needs no map library: the
 * description can be asked for while the library is still loading, and what
 * is done to it can be checked without a browser (tests/unit/style.test.mjs).
 *
 * The description is theirs and is asked for each time, not copied here: it
 * names where their squares, their letters and their signs are, and those
 * addresses are theirs to change. The service worker keeps the last one it
 * saw (sw.js), so the map opens with no signal.
 */

import { LINES, LINE_ORDER } from './map-parts.js';

/** How the streets are drawn: OpenFreeMap's «liberty». Their host is also named in sw.js, which keeps what it sends. */
export const STYLE = 'https://tiles.openfreemap.org/styles/liberty';

/** The roads of a delivery, as this app adds them to the map. */
export const LINES_ID = 'ent-lines';
/**
 * The dotted line from the van to a stop it is not on a known road to. Apart
 * from the roads: it changes at every reading of the GPS, and the roads —
 * thousands of points of them — should not be handed over again each time.
 */
export const REACH_ID = 'ent-reach';
/** The map provider's picture from above, while it is showing. */
export const ABOVE_ID = 'ent-above';

export const lineLayer = (kind) => `ent-line-${kind}`;

/** The kinds of line as layers, in the order they are drawn: the road in hand last, over its white edge. */
export const DRAWN = [...LINE_ORDER.slice(0, -1), 'nowEdge', 'now'];

/** How a kind of line is painted. Dashes are counted in widths of the line here. */
export const paintOf = (look) => ({
  'line-color': look.color,
  'line-width': look.weight,
  'line-opacity': look.opacity,
  ...(look.dash ? { 'line-dasharray': look.dash.map((px) => px / look.weight) } : {}),
});

/**
 * Their description of the map, made into the one a driver needs.
 *
 * Little is changed, and nothing that would break if they change theirs: the
 * buildings are drawn flat (a van is not looking at the skyline, and an old
 * phone draws them far more easily), the names of the roads a little bigger,
 * and the lines of a delivery are put where they belong — over every road
 * and under every name, so a name on the road in hand can still be read.
 *
 * @param {object} theirs  a map description (a "style") as their server sends it
 * @returns {{ style: object, streets: string } | null} the description, and
 *   the name it gives the source of its streets — or null when it is not a
 *   description of a map this app can draw
 */
export function tune(theirs) {
  if (!theirs || typeof theirs !== 'object' || !Array.isArray(theirs.layers) || !theirs.sources) return null;
  const streets = Object.keys(theirs.sources).find((id) => theirs.sources[id]?.type === 'vector') || '';
  if (!streets) return null;
  const flatOnes = theirs.layers.some((layer) => layer?.type === 'fill' && layer['source-layer'] === 'building');
  const layers = [];
  for (const layer of theirs.layers) {
    if (!layer || typeof layer !== 'object') continue;
    if (layer.type === 'fill-extrusion') {
      // With no flat drawing of them to fall back on, they are made flat here.
      if (!flatOnes) {
        layers.push({
          id: layer.id, type: 'fill', source: layer.source, 'source-layer': layer['source-layer'],
          ...(layer.minzoom === undefined ? {} : { minzoom: layer.minzoom }),
          paint: { 'fill-color': 'hsl(35,8%,85%)' },
        });
      }
    } else if (layer.type === 'fill' && layer['source-layer'] === 'building') {
      // Theirs stops where the tall ones begin: here it goes on to the closest view.
      const { maxzoom, ...rest } = layer;
      layers.push(rest);
    } else if (layer.type === 'symbol' && /^highway-name/.test(String(layer.id)) && layer.layout) {
      layers.push({ ...layer, layout: { ...layer.layout, 'text-size': ['interpolate', ['linear'], ['zoom'], 13, 13, 15, 15, 18, 17] } });
    } else layers.push(layer);
  }
  // Over the last thing that is not a name or a sign; the names that follow stay on top.
  let at = layers.length;
  while (at > 0 && layers[at - 1].type === 'symbol') at -= 1;
  layers.splice(at, 0, ...DRAWN.map((kind) => ({
    id: lineLayer(kind),
    type: 'line',
    source: kind === 'reach' ? REACH_ID : LINES_ID,
    filter: ['==', ['get', 'kind'], kind],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: paintOf(LINES[kind]),
  })));
  const none = () => ({ type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  return {
    style: { ...theirs, sources: { ...theirs.sources, [LINES_ID]: none(), [REACH_ID]: none() }, layers },
    streets,
  };
}

/**
 * Asks for their description and makes it ours. Rejects when it does not
 * come in time, is refused, or is not a description of a map — a hotel's
 * sign-in page answers "200 OK" too.
 *
 * @param {object} [how]
 * @param {number} [how.ms]  how long to wait for it
 * @returns {Promise<{ style: object, streets: string }>}
 */
export async function loadStyle({ ms = 8000 } = {}) {
  const stop = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = setTimeout(() => stop?.abort(), ms);
  try {
    const answer = await fetch(STYLE, { signal: stop?.signal });
    if (!answer.ok) throw new Error(`style ${answer.status}`);
    const tuned = tune(await answer.json());
    if (!tuned) throw new Error('not a style');
    return tuned;
  } finally {
    clearTimeout(timer);
  }
}
