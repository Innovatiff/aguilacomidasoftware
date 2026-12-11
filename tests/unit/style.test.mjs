/**
 * The map that turns is drawn from somebody else's description of their
 * streets (OpenFreeMap's), fetched each time and adjusted on the phone
 * (js/entregas/map-style.js). These check what is done to it — and that a
 * description shaped another way than today's is still a map, or is turned
 * down cleanly, never half-drawn.
 *
 *   node --test tests/unit/*.test.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  STYLE, LINES_ID, REACH_ID, ABOVE_ID, DRAWN, lineLayer, paintOf, tune, loadStyle,
} from '../../js/entregas/map-style.js';
import { LINES, LINES_ABOVE, LINE_ORDER, markOf, sortedLines, plain } from '../../js/entregas/map-parts.js';
import { fakeStyle } from '../ofm-fake.mjs';

const ids = (style) => style.layers.map((layer) => layer.id);

test('the lines of a delivery go over every road and under every name', () => {
  const { style, streets } = tune(fakeStyle());
  assert.equal(streets, 'openmaptiles');
  const order = ids(style);
  const own = DRAWN.map(lineLayer);
  assert.deepEqual(order.filter((id) => id.startsWith('ent-line-')), own, 'all of them, in the order they are drawn');
  assert.ok(order.indexOf(own[0]) > order.indexOf('road_trunk_primary'), 'over the roads');
  assert.ok(order.indexOf(own[own.length - 1]) < order.indexOf('highway-name-minor'), 'under the names');
  // The road in hand is the last drawn, over its white edge.
  assert.deepEqual(own.slice(-2), ['ent-line-nowEdge', 'ent-line-now']);
  assert.deepEqual(style.sources[LINES_ID], { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  // The dotted line from the van is another one at every reading: it is kept apart from the roads.
  assert.deepEqual(style.sources[REACH_ID], { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  assert.notEqual(style.sources[REACH_ID].data, style.sources[LINES_ID].data, 'two sources, not one handed out twice');
  assert.equal(style.sources[ABOVE_ID], undefined, 'the picture from above is not there until it is asked for');
});

test('a sign among the roads does not pull the lines down under the bridges', () => {
  // Their real description has arrows on one-way streets in the middle of the roads, long before the names.
  const theirs = fakeStyle();
  theirs.layers.splice(2, 0, { id: 'road_one_way_arrow', type: 'symbol', source: 'openmaptiles', 'source-layer': 'transportation', layout: { 'icon-image': 'arrow' } });
  const order = ids(tune(theirs).style);
  assert.ok(order.indexOf('ent-line-gone') > order.indexOf('building'), 'still over the last thing that is not a name');
  assert.ok(order.indexOf('ent-line-now') < order.indexOf('highway-name-minor'));
});

test('buildings are drawn flat, at every zoom', () => {
  const { style } = tune(fakeStyle());
  assert.equal(style.layers.some((layer) => layer.type === 'fill-extrusion'), false, 'none standing up');
  const flat = style.layers.find((layer) => layer.id === 'building');
  assert.equal(flat.type, 'fill');
  assert.equal('maxzoom' in flat, false, 'theirs stopped where the tall ones began');
  assert.equal(flat.minzoom, 13);
});

test('with no flat buildings to fall back on, the tall ones are made flat', () => {
  const theirs = fakeStyle();
  theirs.layers = theirs.layers.filter((layer) => layer.id !== 'building');
  const { style } = tune(theirs);
  const made = style.layers.find((layer) => layer.id === 'building-3d');
  assert.equal(made.type, 'fill');
  assert.equal(made['source-layer'], 'building');
  assert.equal(made.minzoom, 14);
  assert.equal(style.layers.some((layer) => layer.type === 'fill-extrusion'), false);
});

test('the names of the roads are a little bigger, and nothing else about them changes', () => {
  const before = fakeStyle().layers.find((layer) => layer.id === 'highway-name-minor');
  const after = tune(fakeStyle()).style.layers.find((layer) => layer.id === 'highway-name-minor');
  assert.deepEqual(after.layout['text-size'], ['interpolate', ['linear'], ['zoom'], 13, 13, 15, 15, 18, 17]);
  assert.deepEqual({ ...after.layout, 'text-size': 0 }, { ...before.layout, 'text-size': 0 });
  assert.deepEqual(after.paint, before.paint);
});

test('what is theirs is handed on as it came', () => {
  const theirs = fakeStyle();
  const { style } = tune(theirs);
  assert.equal(style.glyphs, theirs.glyphs);
  assert.equal(style.sprite, theirs.sprite);
  assert.deepEqual(style.sources.openmaptiles, theirs.sources.openmaptiles);
  assert.deepEqual(style.layers.find((layer) => layer.id === 'road_minor'), theirs.layers.find((layer) => layer.id === 'road_minor'));
  // …and their own object is not written on.
  assert.equal(theirs.layers.some((layer) => String(layer.id).startsWith('ent-')), false);
  assert.equal(LINES_ID in theirs.sources, false);
  assert.equal(REACH_ID in theirs.sources, false);
});

test('a description under other names is still a map', () => {
  const theirs = {
    version: 8,
    sources: { streets_v9: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' } },
    layers: [
      { id: 'land', type: 'background', paint: { 'background-color': '#eee' } },
      { id: 'ways', type: 'line', source: 'streets_v9', 'source-layer': 'transportation' },
      { id: 'names', type: 'symbol', source: 'streets_v9', 'source-layer': 'transportation_name', layout: { 'text-field': ['get', 'name'] } },
    ],
  };
  const { style, streets } = tune(theirs);
  assert.equal(streets, 'streets_v9');
  assert.deepEqual(ids(style), ['land', 'ways', ...DRAWN.map(lineLayer), 'names']);
});

test('a description with no names at all gets the lines on top of everything', () => {
  const theirs = { version: 8, sources: { s: { type: 'vector', url: 'x' } }, layers: [{ id: 'land', type: 'background' }] };
  assert.deepEqual(ids(tune(theirs).style), ['land', ...DRAWN.map(lineLayer)]);
});

test('what is not a description of a map is turned down', () => {
  assert.equal(tune(null), null);
  assert.equal(tune('<html>Sign in to the hotel Wi-Fi</html>'), null);
  assert.equal(tune({ error: 'not found' }), null);
  assert.equal(tune({ version: 8, sources: {}, layers: [] }), null, 'no streets to draw');
  assert.equal(tune({ version: 8, sources: { photo: { type: 'raster', tiles: ['x'] } }, layers: [] }), null, 'pictures are the other map\'s business');
});

test('each kind of line is painted as the other map paints it', () => {
  assert.deepEqual(paintOf(LINES.now), { 'line-color': '#f2700f', 'line-width': 7, 'line-opacity': 0.95 });
  // Dashes are counted in widths of the line: "6 on, 9 off" on a line 3 wide.
  assert.deepEqual(paintOf(LINES.guess)['line-dasharray'], [2, 3]);
  assert.deepEqual(paintOf(LINES.reach)['line-dasharray'], [0.5, 2.75]);
  const { style } = tune(fakeStyle());
  for (const kind of DRAWN) {
    const layer = style.layers.find((one) => one.id === lineLayer(kind));
    assert.deepEqual(layer.paint, paintOf(LINES[kind]), kind);
    assert.deepEqual(layer.filter, ['==', ['get', 'kind'], kind]);
    assert.equal(layer.source, kind === 'reach' ? REACH_ID : LINES_ID);
  }
  // Over the picture from above every kind has a look too.
  for (const kind of DRAWN) assert.ok(LINES_ABOVE[kind]?.color, kind);
  assert.deepEqual(LINE_ORDER, ['gone', 'guess', 'plan', 'reach', 'now']);
});

test('lines are drawn in order, the road in hand last, and a line of one point not at all', () => {
  const list = [
    { kind: 'now', path: [[1, 1], [2, 2]] }, { kind: 'gone', path: [[1, 1], [2, 2]] },
    { kind: 'plan', path: [[1, 1]] }, { kind: 'reach', path: [[1, 1], [2, 2]] }, null,
    { kind: 'guess', path: [[1, 1], [2, 2]] },
  ];
  assert.deepEqual(sortedLines(list).map((one) => one.kind), ['gone', 'guess', 'reach', 'now']);
  assert.deepEqual(sortedLines(null), []);
});

test('a place is drawn by what it is', () => {
  assert.match(markOf({ state: 'next', label: 3 }).html, /ent-mark--next">3</);
  assert.equal(markOf({ state: 'next', label: 3 }).size, 46);
  assert.match(markOf({ state: 'todo', label: 12 }).html, /ent-mark--todo">12</);
  assert.match(markOf({ state: 'done', label: 1 }).html, /ent-mark--done"><svg/);
  assert.match(markOf({ state: 'home' }).html, /ent-mark--home">C</);
  // The stop in hand goes over the others, one already handed over under them.
  assert.ok(markOf({ state: 'next' }).rank > markOf({ state: 'todo' }).rank);
  assert.ok(markOf({ state: 'done' }).rank < markOf({ state: 'todo' }).rank);
  // Whatever a label is, it goes into the page as text.
  assert.match(markOf({ state: 'todo', label: '<b>' }).html, /&lt;b&gt;/);
  assert.equal(plain('"a" & <b>'), '&quot;a&quot; &amp; &lt;b&gt;');
});

test('the description is asked of their server, and a wrong answer is not taken for a map', async () => {
  const real = globalThis.fetch;
  const asked = [];
  const answer = (body, ok = true) => async (url) => {
    asked.push(String(url));
    return { ok, status: ok ? 200 : 503, json: async () => { if (typeof body === 'string') throw new SyntaxError('Unexpected token <'); return body; } };
  };
  try {
    globalThis.fetch = answer(fakeStyle());
    const got = await loadStyle();
    assert.equal(got.streets, 'openmaptiles');
    assert.deepEqual(asked, [STYLE]);
    assert.match(STYLE, /^https:\/\/tiles\.openfreemap\.org\/styles\//);

    globalThis.fetch = answer(fakeStyle(), false);
    await assert.rejects(loadStyle(), /style 503/);
    globalThis.fetch = answer('<html>');
    await assert.rejects(loadStyle(), SyntaxError);
    globalThis.fetch = answer({ hello: 'world' });
    await assert.rejects(loadStyle(), /not a style/);
    globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
    await assert.rejects(loadStyle(), TypeError);
    // One that never answers is given up on.
    globalThis.fetch = (url, { signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    });
    await assert.rejects(loadStyle({ ms: 30 }), /abort/i);
  } finally {
    globalThis.fetch = real;
  }
});
