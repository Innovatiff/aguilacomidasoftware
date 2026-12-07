/**
 * How far it really is by road.
 *
 * A straight line between two farms says little out here: there is a drain, a
 * highway with one crossing, a field with no way through. So when an order is
 * being worked out, the distances and driving times between every pair of
 * stops are asked of a routing service that knows the roads (OSRM, built on
 * OpenStreetMap — its public server, which needs no account).
 *
 * **What leaves the phone:** the coordinates of the stops, and nothing else —
 * no names, no farm, no account, not even the address of this app. And only
 * at the moment somebody asks for the best order; delivering never calls it.
 *
 * **It is never needed.** No signal, the service down, an answer that makes no
 * sense: the straight-line estimate is used instead (`lineMatrix`), and the
 * screen says which of the two it is showing.
 */

import { lineMatrix, isPoint } from '../lib/route.js';

const SERVICE = 'https://router.project-osrm.org/table/v1/driving/';

/** The public server answers for at most a hundred places at a time. */
const MOST = 100;

/**
 * Distances (metres) and driving times (seconds) between every pair of points.
 *
 * @param {{lat:number,lng:number}[]} points
 * @returns {Promise<{ dist: number[][], time: number[][], source: 'road' }>}
 * @throws when the service cannot be reached or its answer cannot be used
 */
export async function roadMatrix(points, { timeout = 12000, fetcher = globalThis.fetch } = {}) {
  const n = points.length;
  if (n < 2 || n > MOST || !points.every(isPoint)) throw new Error('not-askable');

  const coords = points.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
  const control = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = setTimeout(() => control?.abort(), timeout);
  try {
    const response = await fetcher(`${SERVICE}${coords}?annotations=duration,distance`, {
      signal: control?.signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    });
    if (!response.ok) throw new Error(`http-${response.status}`);
    const body = await response.json();
    const { durations, distances } = body || {};
    const square = (grid) => Array.isArray(grid) && grid.length === n
      && grid.every((row) => Array.isArray(row) && row.length === n);
    if (body?.code !== 'Ok' || !square(durations) || !square(distances)) throw new Error('bad-answer');

    // A pair the service found no road between comes back empty: that one leg
    // falls back to the straight line, the rest keep their road.
    const line = lineMatrix(points);
    const fill = (grid, spare) => grid.map((row, i) => row.map((value, j) => (
      typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : spare[i][j])));
    return { dist: fill(distances, line.dist), time: fill(durations, line.time), source: 'road' };
  } finally {
    clearTimeout(timer);
  }
}

/** By road when it can be had, by straight line when it cannot. Never throws. */
export async function anyMatrix(points, { byRoad = true, ...rest } = {}) {
  if (byRoad) {
    try { return await roadMatrix(points, rest); } catch { /* the estimate, then */ }
  }
  return lineMatrix(points);
}
