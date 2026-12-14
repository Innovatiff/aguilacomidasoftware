/**
 * What this phone remembers by itself.
 *
 * Three things, and each is here because the database is the wrong place for
 * it or cannot be counted on at the moment it matters:
 *
 *   **Who is holding the phone** — the person whose PIN opened it today. Kept
 *   for the day, so the app does not ask again every time the screen locks
 *   between two farms; forgotten the next morning, and at once on «Salir».
 *
 *   **The ride in progress** — every stop saved so far, in order. Written
 *   here before anything is sent anywhere: half of a route is out of signal,
 *   a phone gets locked, a browser gets closed, and a ride that is only in
 *   the air is a morning's work lost. What the database holds is a copy.
 *
 *   **What has not gone up yet** — the order of a route, a finished ride — kept
 *   until the database says it has it (see sync.js).
 *
 * All of it in `localStorage`, under one prefix, wrapped so a phone that
 * refuses storage (private mode, full disk) simply forgets instead of
 * breaking.
 */

const PREFIX = 'aguila.entregas.';

function read(key, fallback = null) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw === null ? fallback : JSON.parse(raw);
  } catch { return fallback; }
}

function write(key, value) {
  try {
    if (value === null || value === undefined) localStorage.removeItem(PREFIX + key);
    else localStorage.setItem(PREFIX + key, JSON.stringify(value));
    return true;
  } catch { return false; }
}

/* --- What kind of sign-in this phone has ------------------------------------- */

/**
 * `{ email, mode, name }` — 'office' or 'device' — as it was last checked, so the
 * app opens with no signal knowing what it is. Checked again against the
 * database whenever it can be reached.
 */
export const knownRole = (email) => {
  const found = read('role');
  return found && found.email === email ? found : null;
};
export const rememberRole = (email, mode, name = '') => write('role', mode ? { email, mode, name } : null);

/* --- Who is holding the phone -------------------------------------------------- */

/** The courier whose PIN opened the app today, or null. */
export function seated(day) {
  const who = read('who');
  return who && who.day === day && who.name ? who : null;
}

export const sit = (courier, day) => write('who', courier ? { ...courier, day } : null);
export const stand = () => write('who', null);

/* --- Wrong PINs ------------------------------------------------------------------ */

/** `{ count, until }`: how many misses in a row, and when the keypad wakes up. */
export const pinMisses = () => read('misses', { count: 0, until: 0 });
export const setPinMisses = (state) => write('misses', state);

/* --- The ride in progress ---------------------------------------------------------- */

/**
 * A ride: `{ id, lineId, lineName, day, by, startedAt, finishedAt, kitchen, points }`
 * with `points` as `[{ key, farmName, placeName, lat, lng, acc, at }]` in the
 * order the stops were reached.
 */
export const rideOf = (lineId) => read(`ride.${lineId}`);
/**
 * The ride in progress on this phone for a libreta, on `day`: today's, and
 * not closed. One begun on another day is over — the points it saved are on
 * their farms, and a ride is one morning's order, not something to pick up
 * on Tuesday where Monday left it. The home and «Armar la ruta» ask the same
 * question here, so one cannot announce a ride the other will not open.
 */
export const openRide = (lineId, day) => {
  const ride = rideOf(lineId);
  return ride && ride.day === day && !ride.finishedAt ? ride : null;
};
export const keepRide = (ride) => write(`ride.${ride.lineId}`, ride);
export const dropRide = (lineId) => write(`ride.${lineId}`, null);

/* --- What has not gone up yet --------------------------------------------------------- */

/** `[{ id, kind, lineId, data, at, error }]`, oldest first. */
export const waiting = () => read('waiting', []);
export const setWaiting = (list) => write('waiting', list);

/* --- Small choices -------------------------------------------------------------------- */

export const choice = (name, fallback) => read(`choice.${name}`, fallback);
export const setChoice = (name, value) => write(`choice.${name}`, value);

/** Forgets everything about the person and the phone's sign-in. Not the rides: those are work. */
export function forgetSession() {
  write('who', null);
  write('role', null);
}
