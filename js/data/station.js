/**
 * The till this page is, when it is one.
 *
 * The counter's screen (js/screens/quick.js) is the same screen in the office
 * and on a caja — and so are the five screens a caja has besides it: the
 * libreta, the ranchos, the clients and their files, the Programador. What
 * differs on a caja is small and all of it is here: whose name goes on a
 * receipt, which shift the money belongs to, what this caja was allowed
 * (`allowed`), what it did (`journal`), and the two buttons a caja has that
 * the office does not — lock it, close the shift.
 *
 * The caja's own page (js/caja/main.js) fills this in; the screens only read
 * it. In the office nothing ever does, and every answer is "not a till".
 */

import { cajaCan } from '../lib/caja.js';

const state = {
  caja: null,       // { id, name, can, autoLock, askFloat, askCount }
  who: null,        // { id, name }: whoever is at the counter with a number of their own
  shift: null,      // the open shift, as stored
  takings: [],      // every receipt of that shift, newest first
  covered: false,   // the keypad, or another of the caja's own screens, is over the counter
};
const listeners = new Set();
let hooks = {};

export const station = {
  /** The caja this computer is, or null. */
  get caja() { return state.caja; },
  get name() { return state.caja?.name || ''; },
  /**
   * Who is at the counter, when they came to it with their own number — or
   * null, when it was opened with the caja's.
   */
  get who() { return state.who; },
  /** The shift that is open on it, or null. */
  get shift() { return state.shift; },
  /** What this shift has taken, newest first — cancellations among them. */
  get takings() { return state.takings; },
  /** Whether this caja shows one of its tiles. Cobrar is not asked about. */
  can(key) { return cajaCan(state.caja?.can, key); },
  /**
   * Whether the counter is under a cover — locked, closed, being closed. The
   * cover keeps hands off it; this is the counter itself not starting
   * anything while it is there, whoever or whatever asks.
   */
  get covered() { return state.covered; },
};

/** What a receipt taken here carries: the caja and its shift. */
export const stationStamp = () => (state.caja && state.shift
  ? { cajaId: state.caja.id, cajaName: state.caja.name, shiftId: state.shift.id }
  : null);

export function setStation(patch) {
  Object.assign(state, patch);
  for (const fn of [...listeners]) {
    try { fn(station); } catch (error) { console.error(error); }
  }
}

/** Hears every change; returns the way to stop. */
export function watchStation(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** What the caja's page does when the screen asks: `{ lock, close, note }`. */
export const setStationHooks = (next) => { hooks = next || {}; };

/** Covers the screen until the PIN is typed again. */
export const lockStation = () => hooks.lock?.();

/** Starts «Cerrar turno». */
export const closeStation = () => hooks.close?.();

/**
 * Writes one line on the shift's journal: something that was done at this
 * caja, for the report it prints when it closes. Never in the way of the
 * thing it describes.
 */
export const noteStation = (entry) => { try { hooks.note?.(entry); } catch { /* the journal serves the work */ } };

/**
 * Whether something may be done on this computer.
 *
 * In the office, always. On a caja, what the office switched off for it
 * (Cajas → «Qué puede hacer») stays off on every screen it has: a tile that
 * is not on the counter is not a button on a client's file either. The keys
 * are the counter's own (`CAJA_ACTIONS` in js/lib/caja.js).
 */
export const allowed = (key) => !state.caja || cajaCan(state.caja.can, key);

/*
 * The counter's own actions (js/screens/quick.js) write one line on the
 * journal when they finish, in their own words. While one is running, what
 * the layer under it says about the same change is not written a second time.
 */
let acting = false;
export const setActing = (on) => { acting = !!on; };

/**
 * Something done on this caja away from the counter's tiles — a change saved
 * on a client's file, a rancho, something left in the Programador — for the
 * same journal, so the corte tells everything the shift did and not only what
 * went through the tiles. Nothing at all in the office.
 *
 * @param {object} entry  `{ k, what, who }`, in Spanish as everything kept is
 */
export const journal = (entry) => {
  if (state.caja && state.shift && !acting) noteStation(entry);
};
