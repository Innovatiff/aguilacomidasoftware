/**
 * Sending up what the phone has decided, and not losing it when it cannot.
 *
 * A point saved on a farm goes straight to the database: Firestore keeps it
 * on the phone until there is signal and nothing is lost on the way. The
 * *route* is different. Its order, the kitchen's point and the record of a
 * ride are documents the office has to have allowed first — and a write the
 * database refuses is simply dropped by Firestore, with nothing left to try
 * again. So those three are kept here until the database says it has them:
 *
 *   put on the list → tried → gone from the list only on a yes.
 *
 * A refusal leaves it waiting, says so on the screen, and it is tried again
 * every time the app opens or the signal comes back. Each one replaces the
 * one before it for the same thing: only the latest order of a route matters.
 */

import { saveRoute, saveKitchen, saveRun } from '../data/delivery.js';
import { waiting, setWaiting } from './local.js';

const listeners = new Set();
const flying = new Set();

const emit = () => { for (const fn of listeners) fn(waiting()); };

/** Tells `fn` whenever what is waiting changes. Returns the way to stop. */
export function watchWaiting(fn) {
  listeners.add(fn);
  fn(waiting());
  return () => listeners.delete(fn);
}

const WRITES = {
  route: (item) => saveRoute(item.lineId, item.data, { name: item.by }),
  kitchen: (item) => saveKitchen(item.data, { name: item.by }),
  run: (item) => saveRun(item.data),
};

/** What one of these replaces: the same kind, for the same thing. */
const slot = (item) => `${item.kind}:${item.kind === 'run' ? item.data.id : (item.lineId || '')}`;

function settle(id, error) {
  const list = waiting();
  const next = error
    ? list.map((item) => (item.id === id ? { ...item, error: String(error.code || error.message || 'error') } : item))
    : list.filter((item) => item.id !== id);
  setWaiting(next);
  emit();
}

function send(item) {
  if (flying.has(item.id)) return;
  flying.add(item.id);
  let write;
  try { write = WRITES[item.kind](item); } catch (error) { write = Promise.reject(error); }
  write.then(() => settle(item.id, null), (error) => settle(item.id, error))
    .finally(() => flying.delete(item.id));
}

/**
 * Queues one thing to go up, and tries it now.
 *
 * @param {'route'|'kitchen'|'run'} kind
 * @param {object} what  `{ lineId, data, by }`
 */
export function sendUp(kind, { lineId = '', data, by = '' }) {
  const item = {
    id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
    kind, lineId, data, by, at: Date.now(), error: '',
  };
  // A route's order merges: an order saved after "it comes back to the
  // kitchen" must not forget that. Everything else is simply replaced.
  const list = waiting();
  const same = list.find((old) => slot(old) === slot(item));
  if (same && kind === 'route') item.data = { ...same.data, ...data };
  setWaiting([...list.filter((old) => slot(old) !== slot(item)), item]);
  emit();
  send(item);
  return item.id;
}

/** Tries again everything still waiting. */
export function retryWaiting() {
  for (const item of waiting()) send(item);
}

/** Whether anything waiting was refused outright — the rules are not published yet. */
export const refused = (list = waiting()) => list.some((item) => item.error === 'permission-denied');

if (typeof window !== 'undefined') {
  window.addEventListener('online', retryWaiting);
}
