/**
 * The two things both working screens do to a place: save where it is, and
 * add one nobody had on the list. Riding a route and delivering one each need
 * them, and they must not come to differ — a point saved while delivering is
 * the same point as one saved while arming the route.
 */

import { toastOk, toastBad } from '../ui/overlay.js';
import { live, stopsOf, routeOf } from './state.js';
import { me, author } from './session.js';
import { sendUp } from './sync.js';
import { savePoint, addRoadPlace, createRoadFarm } from '../data/delivery.js';
import { saved, errorText } from '../firebase.js';
import { pointFrom, pointOf } from '../lib/route.js';
import { placeKey } from '../lib/packing.js';
import { openCapture } from './views/capture.js';
import { pickOtherPlace } from './views/places.js';
import { t } from '../lib/i18n.js';

export const stopTitle = (stop) => `${stop.farm.name} · ${stop.place.name || t('Sin ubicación')}`;

/**
 * Writes a reading as a stop's point, and says so.
 *
 * The screen is not kept waiting for the network: the point is on the phone
 * at once and Firestore sends it when it can. Only a refusal is an error.
 *
 * @returns {Promise<object|null>} the point as stored, or null when it was refused
 */
export async function writePoint(stop, fix) {
  const point = pointFrom(fix, me.name);
  try {
    await saved(savePoint(stop.farm, stop.place, fix, author()));
    toastOk(t('Guardado: {name} (±{n} m)', { name: stopTitle(stop), n: point.acc }));
    return point;
  } catch (error) {
    toastBad(errorText(error));
    return null;
  }
}

/**
 * Reads the phone's position for one stop and saves it. Null when the sheet was closed.
 *
 * @param {object} stop
 * @param {object} [how]  `{ first }` — a reading the screen already has, to start from
 */
export async function saveStopPoint(stop, { first = null } = {}) {
  const fix = await openCapture({ title: stopTitle(stop), had: stop.point, first });
  if (!fix) return null;
  return writePoint(stop, fix);
}

/**
 * A place that is not on this route's list: picked from another farm, or
 * written down for the first time — with its point, and put on this route.
 *
 * @returns {Promise<null | { key: string, farm: object, place: object, point: object }>}
 */
export async function addOtherStop(lineId, { first = null } = {}) {
  const onRoute = new Set(stopsOf(lineId).map((stop) => stop.key));
  const picked = await pickOtherPlace({ onRoute });
  if (!picked) return null;

  const title = picked.kind === 'newFarm'
    ? `${picked.name} · ${picked.placeName}`
    : `${picked.farm.name} · ${picked.kind === 'existing' ? picked.place.name : picked.name}`;
  const fix = await openCapture({
    title, had: picked.kind === 'existing' ? pointOf(picked.farm, picked.place.id) : null, first,
  });
  if (!fix) return null;

  try {
    let farm; let place; let key; let write;
    if (picked.kind === 'existing') {
      ({ farm, place } = picked);
      key = placeKey(farm.id, place.id);
      write = savePoint(farm, place, fix, author());
    } else if (picked.kind === 'newPlace') {
      farm = picked.farm;
      ({ place, key, write } = addRoadPlace(farm, picked.name, fix, author()));
    } else {
      ({ farm, place, key, write } = createRoadFarm(
        { name: picked.name, placeName: picked.placeName }, fix, author(), live.farms,
      ));
    }
    // It rides this route from now on, whether or not the libreta packs it yet.
    const extra = [...new Set([...(routeOf(lineId)?.extra || []), key])];
    sendUp('route', { lineId, data: { extra }, by: me.name });
    await saved(write);
    toastOk(t('Guardado: {name}', { name: title }));
    return { key, farm, place, point: pointFrom(fix, me.name) };
  } catch (error) {
    // A phone's copy of a farm can be an hour old; the database will not let
    // it add a location on top of a list that has changed since.
    toastBad(error?.code === 'permission-denied'
      ? t('La farma cambió mientras tanto y no se pudo agregar. Vuelve a intentarlo.')
      : errorText(error));
    return null;
  }
}
