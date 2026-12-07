/**
 * The road, learned by driving it.
 *
 * No map knows the lane that goes round the back of the second greenhouse.
 * The van does, the day after it has driven it. So while a delivery is being
 * made the phone keeps the trail of where it has been since the last place
 * it stopped at, and on arriving at the next one that trail *is* the road
 * between the two: it is checked (`trailLeg` — does it start and end where it
 * should, is there a hole in it, is it a sane length) and written down for
 * every phone, for every morning after.
 *
 * Nothing is asked of anybody for this and nothing leaves the kitchen's own
 * database: the line on the map is where the van went.
 *
 * It only sees what the phone sees. With the app in the background — another
 * app on the screen, the phone locked — there are no readings; the trail has
 * a hole in it and is thrown away, and that stretch is learned another day.
 */

import { straight, trailLeg } from '../lib/route.js';

/** A reading rougher than this says too little about which road it was. */
const SHARP_ENOUGH = 45;
/** Readings closer together than this are the same spot. */
const STEP = 12;
/** Within this of the place it left, the van has not left yet. */
const STILL_THERE = 60;

/**
 * @returns {{ add: Function, arrive: Function, at: () => string }}
 */
export function createTrail() {
  let anchor = null;      // { key, point } — the place the van last was at
  let points = [];        // readings since it left there
  let broken = false;     // the readings stopped and started again somewhere else

  return {
    /** The place the next road starts from, or ''. */
    at: () => anchor?.key || '',

    /** A reading from the GPS, as it comes. */
    add(fix) {
      if (!fix || fix.acc > SHARP_ENOUGH) return;
      const last = points[points.length - 1];
      if (anchor && straight(fix, anchor.point) <= STILL_THERE) {
        // Still at the door: the road starts when the van pulls out.
        points = [{ lat: fix.lat, lng: fix.lng, at: fix.at }];
        broken = false;
        return;
      }
      if (last) {
        const moved = straight(last, fix);
        if (moved > 400) broken = true;
        if (moved < STEP) return;
      }
      points.push({ lat: fix.lat, lng: fix.lng, at: fix.at });
    },

    /**
     * The van is at a place — a stop just confirmed, or the kitchen.
     *
     * @param {string} key    the place's key ('kitchen' for the kitchen)
     * @param {object} point  where that place is
     * @param {object} [fix]  the reading at this moment
     * @returns {null | { from: string, to: string, path: number[][], m: number, s: number }}
     *   the road just driven to it from the place before, when the trail makes one
     */
    arrive(key, point, fix = null) {
      let leg = null;
      if (anchor && anchor.key !== key && !broken) {
        const trail = fix && fix.acc <= SHARP_ENOUGH
          ? [...points, { lat: fix.lat, lng: fix.lng, at: fix.at }]
          : points;
        const made = trailLeg(trail, anchor.point, point);
        if (made) leg = { from: anchor.key, to: key, ...made };
      }
      anchor = { key, point };
      points = fix ? [{ lat: fix.lat, lng: fix.lng, at: fix.at }] : [];
      broken = false;
      return leg;
    },
  };
}
