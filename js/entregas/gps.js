/**
 * Where this phone is, read carefully enough to be kept.
 *
 * A point saved here is what a driver will be sent to for years, so one quick
 * reading is not good enough: the first answer a phone gives is often the
 * cell tower's guess, hundreds of metres off, and it only sharpens as the GPS
 * finds its satellites. So the phone is *watched* for a few seconds and the
 * sharpest reading wins; the screen shows how sure it is ("±8 m") while it
 * improves, and whoever is standing there decides when it is good.
 */

import { t } from '../lib/i18n.js';

/** Metres. At or under this a reading is as good as a phone gives. */
export const SHARP = 10;
/** Past this the point could be the wrong house; it is said, and can still be kept. */
export const ROUGH = 60;

export const hasGps = () => typeof navigator !== 'undefined' && 'geolocation' in navigator;

/** Why the phone could not say where it is, in words somebody can act on. */
export function gpsMessage(error) {
  const code = error?.code;
  if (code === 1) {
    return t('Este teléfono no dio permiso para ver su ubicación. Ábrelo en Ajustes → Privacidad → Localización, permítelo para el navegador (o para esta app) y vuelve a intentar.');
  }
  if (code === 2) return t('El teléfono no encuentra su ubicación. Sal a cielo abierto y vuelve a intentar.');
  if (code === 3) return t('El GPS tardó demasiado. Vuelve a intentar; al aire libre es más rápido.');
  if (error?.message === 'no-gps') return t('Este aparato no tiene GPS, o el navegador no lo deja usar.');
  return t('No se pudo leer la ubicación de este teléfono.');
}

const fixOf = (position) => ({
  lat: position.coords.latitude,
  lng: position.coords.longitude,
  acc: Number.isFinite(position.coords.accuracy) ? position.coords.accuracy : 9999,
  at: Date.now(),
});

/** After this long a reading about as sharp as the one in hand replaces it. */
const STALE = 4000;

/**
 * Whether a new reading should replace the one in hand.
 *
 * A sharper one always does. So does one that is *about* as sharp and a few
 * seconds newer: the sheet is sometimes opened while the van is still rolling
 * up to the door, and the sharpest reading of the whole watch would then be
 * one taken twenty metres back. Where the phone is now wins over where it
 * was, as long as it knows it nearly as well.
 */
export function isBetter(fix, best) {
  if (fix.acc <= best.acc) return true;
  return fix.at - best.at >= STALE && fix.acc <= Math.max(best.acc * 1.5, SHARP * 1.5);
}

/**
 * Watches the phone's position and keeps the best reading: the sharpest, and
 * of two about as sharp, the newer.
 *
 * @param {object}   handlers
 * @param {Function} handlers.onFix    (fix, count) — each time the best reading improves
 * @param {Function} handlers.onError  (error) — the phone gave up; nothing more will come
 * @param {object}   [handlers.first]  a reading already in hand — the map's, a moment old —
 *   to start from, so the sheet does not open on "searching" when the phone already knows
 * @returns {{ best: () => object|null, stop: () => void }}
 */
export function watchGps({ onFix, onError, first = null } = {}) {
  let best = first && Number.isFinite(first.lat) && Number.isFinite(first.lng)
    ? { lat: first.lat, lng: first.lng, acc: Number.isFinite(first.acc) ? first.acc : 9999, at: first.at || Date.now() }
    : null;
  let count = 0;
  let id = null;
  let stopped = false;
  if (best) queueMicrotask(() => { if (!stopped) onFix?.(best, 0); });

  const stop = () => {
    stopped = true;
    if (id !== null) { try { navigator.geolocation.clearWatch(id); } catch { /* already gone */ } }
    id = null;
  };

  if (!hasGps()) {
    queueMicrotask(() => { if (!stopped) onError?.(new Error('no-gps')); });
    return { best: () => null, stop };
  }

  id = navigator.geolocation.watchPosition((position) => {
    if (stopped) return;
    const fix = fixOf(position);
    count += 1;
    if (!best || isBetter(fix, best)) {
      best = fix;
      onFix?.(best, count);
    }
  }, (error) => {
    if (stopped) return;
    // A reading already in hand outlives a later hiccup: only a phone that
    // never answered at all is an error to show.
    if (!best) { stop(); onError?.(error); }
  }, { enableHighAccuracy: true, maximumAge: 0, timeout: 25000 });

  return { best: () => best, stop };
}

/**
 * Follows the phone for as long as a map is open: every reading as it comes,
 * the rough ones too — a dot that is forty metres off is still the van, and a
 * map with no dot is no help at all.
 *
 * Each reading is `{ lat, lng, acc, at, heading, speed }`; `heading` is
 * degrees from north and only there while the van is moving.
 *
 * @param {object}   handlers
 * @param {Function} handlers.onFix    (fix)
 * @param {Function} handlers.onError  (error) — the phone could not answer; it keeps trying
 *   unless the answer was "no permission"
 * @returns {{ stop: () => void }}
 */
export function followGps({ onFix, onError } = {}) {
  let id = null;
  let stopped = false;
  const stop = () => {
    stopped = true;
    if (id !== null) { try { navigator.geolocation.clearWatch(id); } catch { /* already gone */ } }
    id = null;
  };
  if (!hasGps()) {
    queueMicrotask(() => { if (!stopped) onError?.(new Error('no-gps')); });
    return { stop };
  }
  id = navigator.geolocation.watchPosition((position) => {
    if (stopped) return;
    const { heading, speed } = position.coords;
    onFix?.({
      ...fixOf(position),
      heading: typeof heading === 'number' && Number.isFinite(heading) ? heading : null,
      speed: typeof speed === 'number' && Number.isFinite(speed) ? speed : null,
    });
  }, (error) => {
    if (!stopped) onError?.(error);
  }, { enableHighAccuracy: true, maximumAge: 3000, timeout: 30000 });
  return { stop };
}

/**
 * One reading, for where a tap happened: the sharpest the phone gives within
 * a few seconds, or null. Never an error — it is a detail on a record, not
 * the point of it.
 */
export function quickFix(ms = 6000) {
  return new Promise((resolve) => {
    if (!hasGps()) { resolve(null); return; }
    let done = false;
    const finish = (fix) => { if (done) return; done = true; watch.stop(); clearTimeout(timer); resolve(fix); };
    const watch = watchGps({
      onFix: (fix) => { if (fix.acc <= SHARP * 2) finish(fix); },
      onError: () => finish(null),
    });
    const timer = setTimeout(() => finish(watch.best()), ms);
  });
}

/** "±8 m", and how good that is. */
export function accuracyWords(acc) {
  const metres = Math.round(Number(acc) || 0);
  if (metres <= SHARP) return { text: `±${metres} m`, tone: 'ok', label: t('Muy buena') };
  if (metres <= 25) return { text: `±${metres} m`, tone: 'ok', label: t('Buena') };
  if (metres <= ROUGH) return { text: `±${metres} m`, tone: 'warn', label: t('Regular') };
  return { text: `±${metres} m`, tone: 'bad', label: t('Mala') };
}
