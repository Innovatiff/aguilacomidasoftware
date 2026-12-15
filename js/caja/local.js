/**
 * What a caja's computer keeps for itself, outside the database.
 *
 * Three small things, each where it belongs:
 *
 *   - **Which caja this computer is** (`localStorage`): so it opens on the
 *     keypad at once, and on a morning with no internet, instead of asking
 *     the database first. It is what the database said the last time — and
 *     the database is asked again as soon as it can be.
 *   - **Whether this window is unlocked** (`sessionStorage`): reloading the
 *     page — an update arriving in the middle of the day does that by itself —
 *     comes back to the tiles, not to the keypad. It is believed for two
 *     minutes and no longer: a window closed and opened again later, even by
 *     a browser that brings its tabs back as they were, asks for the PIN.
 *   - **Wrong PINs** (`localStorage`): so reloading the page is not a way to
 *     start counting again.
 *
 * None of it is a key. What this computer may read is decided by its account
 * and the rules; this only decides what to show first.
 */

const ME = 'aguila.caja.equipo';
const OPEN = 'aguila.caja.abierta';
const MISSES = 'aguila.caja.intentos';
const LAST = 'aguila.caja.ultimo-corte';

const read = (store, key) => {
  try { return JSON.parse(store.getItem(key) || 'null'); } catch { return null; }
};
const write = (store, key, value) => {
  try {
    if (value == null) store.removeItem(key);
    else store.setItem(key, JSON.stringify(value));
  } catch { /* a locked-down browser simply asks again */ }
};
const local = () => globalThis.localStorage;
const session = () => globalThis.sessionStorage;

/** The caja this account was, the last time the database said. */
export function knownCaja(email) {
  const found = read(local(), ME);
  return found && found.email === email && found.cajaId ? found : null;
}

/** `{ email, cajaId, cajaName }`, or null to forget. */
export const rememberCaja = (found) => write(local(), ME, found);

/** How long ago an unlocked window may have been seen for a reload to trust it. */
const FRESH = 2 * 60 * 1000;

/**
 * The shift this window had open and unlocked a moment ago, or ''.
 * Kept fresh by the page while the counter is open (`setUnlocked`).
 */
export function unlockedShift() {
  const found = read(session(), OPEN);
  return found?.id && Date.now() - (Number(found.at) || 0) < FRESH ? String(found.id) : '';
}
/**
 * …and who was at its counter, when they had come to it with a number of
 * their own: a window that reloads by itself goes on under the same name.
 */
export function unlockedWho() {
  const found = read(session(), OPEN);
  return unlockedShift() && found?.who?.name
    ? { id: String(found.who.id || ''), name: String(found.who.name) }
    : null;
}
export const setUnlocked = (shiftId, who = null) => write(session(), OPEN, shiftId
  ? { id: shiftId, at: Date.now(), ...(who?.name ? { who: { id: who.id || '', name: who.name } } : {}) }
  : null);

/** `{ count, until }` — wrong numbers in a row, and until when the keypad rests. */
export function pinMisses() {
  const found = read(local(), MISSES);
  return { count: Number(found?.count) || 0, until: Number(found?.until) || 0 };
}
export const setPinMisses = (state) => write(local(), MISSES, state?.count ? state : null);

/** The shift this computer closed last, to print its corte again. */
export const lastClosed = () => String(read(local(), LAST) || '');
export const rememberClosed = (shiftId) => write(local(), LAST, shiftId || null);

/** Everything, when the computer stops being a caja. */
export function forgetCaja() {
  for (const key of [ME, MISSES, LAST]) write(local(), key, null);
  write(session(), OPEN, null);
}
