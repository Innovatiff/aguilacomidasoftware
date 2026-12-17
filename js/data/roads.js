/**
 * How far it is from one stop to another, for working out an order.
 *
 * Two ways, and the screen always says which one a number came from.
 *
 * **By the straight line**, made a little longer for the grid the roads run
 * on (`lineMatrix`): an estimate. It is all there is until the kitchen has a
 * key of its own with a map provider, and it is what is left whenever that
 * provider does not answer.
 *
 * **By road**, with that key (js/data/map-provider.js). Not by asking for a table of
 * distances — the provider sells that apart, with no free allowance — but the
 * way a person would: *measure this drive*. The order being driven now is
 * measured; the order the arithmetic likes best is measured; what those two
 * drives teach about the roads between their stops goes back into the
 * arithmetic, which may now like another order, and that one is measured
 * too. A few drives in, the best order it can find is one whose every
 * stretch was measured on a road, compared against today's measured the same
 * way. Each drive measured is one question to the provider.
 *
 * The public routing server this once asked (router.project-osrm.org) is run
 * by volunteers for non-commercial use, and a kitchen's delivery route is not
 * that: nothing is asked of it any more, here or anywhere else in the app.
 */

import {
  lineMatrix, straight, ROAD_SPEED,
} from '../lib/route.js';
import {
  mapKey, roadBetween, roadCosts, roadTried, askDrive,
} from './map-provider.js';

const online = () => typeof navigator === 'undefined' || navigator.onLine !== false;

/** Metres. Closer than this, two places are one place to a road (as js/data/map-provider.js sends them). */
const SAME_PLACE = 8;

/** Whether a road can be asked for at this moment: there is a key, and there is signal. */
export const canAskRoads = () => !!mapKey() && online();

/**
 * Distances (metres) and driving times (seconds) between every pair of
 * points, with what this device knows of the roads between them: measured
 * where it has asked, estimated everywhere else.
 *
 * The estimates are fitted to the roads already measured. Out here a road is
 * about 1.3 times the straight line, but a river or a highway with one bridge
 * makes that 1.8 for a whole libreta — and three measured stretches say so.
 *
 * @param {{lat:number,lng:number}[]} points
 * @returns {{ dist: number[][], time: number[][], measured: boolean[][], source: 'road'|'line' }}
 */
export function knownMatrix(points) {
  const { dist, time } = lineMatrix(points);
  const n = points.length;
  const measured = Array.from({ length: n }, () => new Array(n).fill(false));
  let roadM = 0;
  let lineM = 0;
  let roadS = 0;
  let roadMTimed = 0;
  let count = 0;

  const cost = roadCosts(points);
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const leg = cost(i, j);
      if (!leg) {
        // Two stops at the same door — two houses saved from the same parking
        // spot — have no road between them to measure, and need none: that
        // stretch is known, and it is nothing.
        if (straight(points[i], points[j]) <= SAME_PLACE) { measured[i][j] = true; measured[j][i] = true; }
        continue;
      }
      const seconds = leg.s > 0 ? leg.s : leg.m / ROAD_SPEED;
      dist[i][j] = leg.m; dist[j][i] = leg.m;
      time[i][j] = seconds; time[j][i] = seconds;
      measured[i][j] = true; measured[j][i] = true;
      count += 1;
      roadM += leg.m;
      lineM += straight(points[i], points[j]);
      if (leg.s > 0) { roadS += leg.s; roadMTimed += leg.m; }
    }
  }

  if (count >= 3 && lineM > 0) {
    const stretch = Math.max(1, Math.min(2.4, roadM / lineM));
    const speed = roadS > 0 ? Math.max(5, Math.min(30, roadMTimed / roadS)) : ROAD_SPEED;
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        if (measured[i][j]) continue;
        const metres = straight(points[i], points[j]) * stretch;
        dist[i][j] = metres; dist[j][i] = metres;
        time[i][j] = metres / speed; time[j][i] = metres / speed;
      }
    }
  }
  return { dist, time, measured, source: count ? 'road' : 'line' };
}

/**
 * Distances and driving times between every pair of points, as well as this
 * device knows them. Asks nobody: what was measured before is used, the rest
 * is estimated (`measureDrives` is what asks).
 *
 * @param {{lat:number,lng:number}[]} points
 * @param {object} [how]  `{ byRoad }` — false: the straight line and nothing else
 * @returns {Promise<{ dist: number[][], time: number[][], source: 'road'|'line', measured?: boolean[][] }>}
 */
export async function anyMatrix(points, { byRoad = true } = {}) {
  return byRoad && mapKey() ? knownMatrix(points) : lineMatrix(points);
}

/**
 * Measures drives by road: for each one that has a stretch this device has
 * not measured yet, the drive is asked for — one question a drive, and a few
 * more when a place on it has no road (`askDrive`): the rest of that drive is
 * measured all the same, and the one stretch is estimated and said to be.
 *
 * @param {{lat:number,lng:number}[]} points
 * @param {number[][]} drives   each a run of indexes into `points`, in driving order
 * @returns {Promise<boolean>} whether anything was asked (and so the matrix is worth reading again)
 * @throws what `askDrive` throws, when the provider cannot be asked or refuses
 */
export async function measureDrives(points, drives) {
  let asked = false;
  for (const drive of drives) {
    const places = drive.map((index) => points[index]);
    let unknown = false;
    for (let i = 0; i < places.length - 1; i += 1) {
      const a = places[i];
      const b = places[i + 1];
      if (straight(a, b) <= SAME_PLACE) continue;
      if (!roadBetween(a, b) && !roadTried(a, b)) { unknown = true; break; }
    }
    if (!unknown) continue;
    if ((await askDrive(places)).asked) asked = true;
  }
  return asked;
}
