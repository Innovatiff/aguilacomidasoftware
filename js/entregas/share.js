/**
 * Getting what the phone knows out of the phone, by hand.
 *
 * Everything here normally travels by itself: a point is in the database the
 * moment there is signal. This is for the morning when it cannot — the day's
 * allowance spent, a rule not published yet — and a route somebody just spent
 * three hours riding sits on one phone. It can be sent to the office as plain
 * text, by whatever the phone has: a message, an email, a note.
 */

import { pinUrl } from '../lib/route.js';
import { formatTime } from '../lib/dates.js';

/**
 * Hands text to the phone's own share sheet, or — where there is none — puts
 * it on the clipboard.
 *
 * @returns {Promise<'shared'|'copied'|'cancelled'|'failed'>}
 */
export async function shareText(title, text) {
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, text });
      return 'shared';
    } catch (error) {
      // Closing the share sheet is an answer, not a failure.
      if (error?.name === 'AbortError') return 'cancelled';
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    return 'copied';
  } catch {
    return 'failed';
  }
}

const line6 = (point) => `${point.lat.toFixed(6)}, ${point.lng.toFixed(6)}`;

/**
 * A route as text: one line a stop, in order, with its point.
 *
 *   Libreta 1
 *   Cocina: 42.050000, -82.600000
 *   1. Mucci Farms · Casa 1 — 42.051200, -82.611000 (±6 m) https://…
 *   2. Berry Fields · Campo Sur — sin ubicación
 */
export function rideAsText(line, stops, kitchen = null) {
  const rows = [line?.name || ''];
  if (kitchen) rows.push(`Cocina: ${line6(kitchen)}`);
  stops.forEach((stop, i) => {
    const name = `${i + 1}. ${stop.farm.name} · ${stop.place.name || 'Sin ubicación'}`;
    rows.push(stop.point
      ? `${name} — ${line6(stop.point)} (±${stop.point.acc || 0} m) ${pinUrl(stop.point)}`
      : `${name} — sin ubicación`);
  });
  return rows.join('\n');
}

/** A ride as it was ridden: each stop with the time it was reached. */
export function runAsText(run) {
  const rows = [`${run.lineName || run.lineId} · ${run.day}${run.by ? ` · ${run.by}` : ''}`];
  if (run.kitchen) rows.push(`Cocina: ${line6(run.kitchen)}`);
  (run.points || []).forEach((point, i) => {
    rows.push(`${i + 1}. ${point.farmName} · ${point.placeName} — ${line6(point)} (±${point.acc || 0} m) ${formatTime(point.at)}`);
  });
  return rows.join('\n');
}
