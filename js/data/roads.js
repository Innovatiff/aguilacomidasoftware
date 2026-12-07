/**
 * How far it is from one stop to another, for working out an order.
 *
 * By the straight line, made a little longer for the grid the roads run on
 * (`lineMatrix`): an estimate, and the screen says so wherever it shows one.
 *
 * It used to ask a public routing server for the distances by road. That
 * server is run by volunteers for non-commercial use, and a kitchen's delivery
 * route is not that — so nothing is asked of it any more, here or anywhere
 * else in the app. The roads the map draws are the ones the vans themselves
 * drove (`trailLeg` in js/lib/route.js); no coordinates leave the phone for
 * a routing service.
 */

import { lineMatrix } from '../lib/route.js';

/**
 * Distances (metres) and driving times (seconds) between every pair of points.
 * Asynchronous because whoever calls it once waited for a server, and may
 * again: with a routing service the kitchen has an account for, this is
 * where it would be asked.
 *
 * @param {{lat:number,lng:number}[]} points
 * @returns {Promise<{ dist: number[][], time: number[][], source: 'line' }>}
 */
export async function anyMatrix(points) {
  return lineMatrix(points);
}
