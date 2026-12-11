/**
 * The kitchen's own key for the map provider: where it is kept.
 *
 * Optional from end to end. Until the office pastes a key (panel → Entregas →
 * Mapa) nothing asks anybody for anything, and the delivery map is the one it
 * has always been: OpenStreetMap's streets, and the roads the vans themselves
 * drove. With a key there are three things more — the satellite picture, the
 * road to a stop nobody has driven to yet, and «Buscar el mejor orden»
 * measured by road — and each of them falls back to the old way by itself the
 * moment the provider does not answer. What is asked with the key, and what
 * is kept of the answers, is js/data/map-provider.js.
 *
 * **Where the key is kept.** `routes/maps`, in the kitchen's database: a
 * place the office writes and the delivery phones read, and that a client of
 * the kitchen cannot reach at all (firestore.rules, `routes`). It is a key
 * that lives in every phone that uses it, so what protects it is not secrecy
 * but what it is good for: it is made for this site's address only, for maps
 * and plain roads only, on an account that cannot be charged.
 */

import {
  db, doc, onSnapshot, setDoc, serverTimestamp, docData,
} from '../firebase.js';
import { tidyKey } from '../lib/esri.js';
import { useMapSetup } from './map-provider.js';

export * from './map-provider.js';

const keyRef = () => doc(db, 'routes', 'maps');

/**
 * The key, live: `onData({ key, expires, credit, classic })` now and whenever
 * the office changes it. A database that will not say (rules not published,
 * no such document) is simply "no key".
 */
export function watchMapKey(onData, onError) {
  return onSnapshot(keyRef(), (snap) => {
    onData?.(useMapSetup(docData(snap)));
  }, (error) => {
    useMapSetup(null);
    onError?.(error);
  });
}

/**
 * Saves the key. All three of its fields at once, always: a key and the day
 * it runs out belong together. (Merged into the document only so that the
 * other thing kept there — which map the phones use, below — stays as it is.)
 *
 * @param {object} what   `{ key, expires, credit }`
 * @param {object} [author] `{ name }`
 */
export function saveMapKey({ key, expires = '', credit = '' }, author) {
  return setDoc(keyRef(), {
    esriKey: tidyKey(key),
    expires: /^\d{4}-\d{2}-\d{2}$/.test(expires) ? expires : '',
    credit: String(credit || '').slice(0, 300),
    updatedAt: serverTimestamp(),
    updatedByName: author?.name || '',
  }, { merge: true });
}

/** Takes the key away: from the next moment no phone asks the provider for anything. */
export function removeMapKey(author) {
  // Written over, not deleted: nothing in `routes` is ever deleted (firestore.rules).
  return setDoc(keyRef(), {
    esriKey: '', expires: '', credit: '', updatedAt: serverTimestamp(), updatedByName: author?.name || '',
  }, { merge: true });
}

/**
 * Which map the delivery phones use: the one that turns with the van
 * (`true`, and what they do when nobody has said anything), or the one with
 * north always up. The office's switch for all of them at once, for the day
 * the first gives trouble: a phone hears of it within seconds, and changes
 * map where it stands.
 *
 * Kept in the same document as the key — it is the one place about the map
 * that the office writes and every phone reads — and it has nothing to do
 * with the key: there with one or without.
 */
export function saveMapTurning(turning, author) {
  return setDoc(keyRef(), {
    classicMap: !turning, updatedAt: serverTimestamp(), updatedByName: author?.name || '',
  }, { merge: true });
}
