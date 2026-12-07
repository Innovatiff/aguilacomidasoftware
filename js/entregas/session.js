/**
 * Who is using the delivery app, and what they may do in it.
 *
 * Two things are true at once here, and they are kept apart:
 *
 *   **The phone's sign-in** decides what the database will answer. It is
 *   either an account of the office (`staff`) — which sees everything, here
 *   as in the panel — or a delivery phone's own account, which the database
 *   lets read the route and nothing else. That is the wall, and it does not
 *   depend on anything in this file.
 *
 *   **The person holding the phone** decides what the *app* offers. On a
 *   delivery phone that is whoever typed their PIN: their name goes on what
 *   they do, the libreta the office gave them is the only one they see, and
 *   changing the route is theirs only if the office said so.
 */

import { seated } from './local.js';
import { today } from '../lib/dates.js';

const state = {
  user: null,       // the Firebase account
  email: '',
  mode: null,       // 'office' | 'device' | 'none' | null while it is being worked out
  name: '',         // the office person's name
};

export const me = {
  get user() { return state.user; },
  get email() { return state.email; },
  get mode() { return state.mode; },
  /** An account of the office: every libreta, and the route is theirs to change. */
  get office() { return state.mode === 'office'; },
  /** The person whose PIN opened this phone today, or null. */
  get courier() { return state.mode === 'device' ? seated(today()) : null; },
  /** The name that goes on what is done from this phone. */
  get name() { return state.mode === 'office' ? state.name : (this.courier?.name || ''); },
};

export function setMe(patch) { Object.assign(state, patch); }

/** Who a write is signed as. */
export const author = () => ({ name: me.name, uid: me.user?.uid || null });

/** Whether whoever holds the phone may arm a route and change its order. */
export const canRoute = () => me.office || me.courier?.canRoute === true;

/** The libretas this person may open: all of them from the office, their own otherwise. */
export const myLines = (lines) => (me.office
  ? lines
  : lines.filter((line) => line.id === me.courier?.lineId));
