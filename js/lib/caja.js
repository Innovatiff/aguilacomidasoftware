/**
 * Cajas — the cashier's point of sale.
 *
 * A caja is one till of the store: a name, the PIN that opens it, and the
 * computer it sits on. This file is the part of it that is only arithmetic and
 * naming:
 *
 *   **The computer's own sign-in.** The manager turns a computer into a caja
 *   by signing in on it once. What stays on the machine is not her account —
 *   it is an account made for that computer alone (`cajaLogin`), which the
 *   database lets into the counter's work and nothing else.
 *
 *   **The PIN.** The computer never holds the number. It holds a scramble of
 *   it (`cajaCheck`), tied to its own caja, and compares what is typed.
 *
 *   **Whose PIN.** A caja has a number of its own, and each person who works
 *   the cajas can have theirs — the one they already type in the kitchen.
 *   The computer is given a scramble of each (`cashiersFor`), and tells from
 *   what was typed who is at the counter (`whoOpens`).
 *
 *   **What a caja may do.** Cobrar is what a caja is; everything else on its
 *   screen is a switch the manager can turn off (`CAJA_ACTIONS`).
 *
 *   **The shift.** From the PIN in the morning to «Cerrar turno»: what came
 *   in, how, from how many people, and what should be in the drawer
 *   (`shiftReport`).
 *
 * Pure: no database, no page.
 */

import { sha256, pinDigits, cleanPhoneCode, CODE_LENGTH } from './pin.js';

/* --- The computer's own sign-in ------------------------------------------------ */

/**
 * The account a computer carries once it is a caja.
 *
 * The address is nobody's mailbox: it is the name that computer has in
 * Authentication and on the list of cajas. Made from a code that is drawn on
 * the spot and kept nowhere — the computer stays signed in, and one that
 * loses its sign-in is simply set up again by the manager.
 */
export function cajaLogin(code) {
  const clean = cleanPhoneCode(code);
  if (clean.length !== CODE_LENGTH) return null;
  return {
    email: `caja.${clean.toLowerCase()}@aguilacocina.app`,
    password: `EC-${clean}-${sha256(`aguila-caja-equipo:${clean}`).slice(0, 16)}`,
  };
}

/** Whether an address is one of those — a computer, never a person. */
export const isCajaEmail = (email) =>
  /^caja\.[a-z0-9]{8}@aguilacocina\.app$/.test(String(email ?? '').trim().toLowerCase());

/* --- The PIN --------------------------------------------------------------------- */

export const PIN_SHORTEST = 4;
export const PIN_LONGEST = 8;

/** Whether what was typed can be a caja's PIN: four to eight digits. */
export const isCajaPin = (pin) => {
  const digits = pinDigits(pin);
  return digits.length >= PIN_SHORTEST && digits.length <= PIN_LONGEST
    && digits === String(pin ?? '').trim();
};

/**
 * What the computer keeps instead of the PIN.
 *
 * Tied to the caja it belongs to, so the same four digits on two cajas do not
 * scramble to the same thing — and to this app, so they are not the scramble
 * every table on the internet already has.
 */
export const cajaCheck = (cajaId, pin) => {
  const digits = pinDigits(pin);
  return digits && cajaId ? sha256(`aguila-caja:${cajaId}:${digits}`) : '';
};

/**
 * How long the keypad rests after wrong numbers, in seconds.
 *
 * Nothing for the first four. Half a minute at the fifth, and double at every
 * fifth after that, up to ten minutes: enough to make guessing a till's four
 * digits an afternoon's work, and not enough to lock out somebody who simply
 * forgot it twice.
 */
export const PIN_TRIES = 5;
export function restAfter(misses) {
  const count = Number(misses) || 0;
  if (count < PIN_TRIES || count % PIN_TRIES !== 0) return 0;
  return Math.min(600, 30 * 2 ** (count / PIN_TRIES - 1));
}

/* --- Whose PIN -------------------------------------------------------------------- */

/**
 * Whether one of the kitchen's users opens this caja with their own number.
 *
 * `caja: { enabled, cajaIds }` on the user's record. No list of cajas is every
 * caja: somebody who covers wherever they are needed is registered once.
 */
export const opensCaja = (person, cajaId) => !!person?.caja?.enabled
  && (!(person.caja.cajaIds || []).length || person.caja.cajaIds.includes(cajaId));

/**
 * Whether a caja's computer is told about this user: somebody still working
 * here, registered for that caja, with a number a keypad can take. The one
 * test for everything below — who is published, whose number holds another
 * back, whose number a caja may not take — so the three never disagree.
 */
const toldAbout = (cajaId) => (one) => !!one?.id && one.active !== false && opensCaja(one, cajaId)
  && isCajaPin(String(one.pin ?? '').trim());

const personName = (text) => String(text || '').trim().replace(/\s+/g, ' ').slice(0, 60);
const nameOrder = (a, b) => a.name.localeCompare(b.name, 'es', { numeric: true }) || String(a.id).localeCompare(String(b.id));

/** Whether one number is the other, or begins it. */
const beginsLike = (one, other) => one !== other && other.startsWith(one);

/**
 * The people a caja's computer is told about, by name: `[{ id, name, check, len, hold? }]`.
 *
 * Never a number. Each is the scramble of theirs *for this caja* — the same
 * six digits scramble differently on Caja 2 — and how long it is, so the
 * keypad knows how many dots to draw.
 *
 * `hold` marks a number that begins somebody else's longer one. The keypad
 * lets a person in the moment what they typed is a number; without the mark
 * 1234 would open before the last two digits of 123456 were pressed. A number
 * that is held waits for the ✓ key instead.
 *
 * @param {string} cajaId
 * @param {object[]} people   the kitchen's users, as stored (with their `pin`)
 * @param {string} [cajaPin]  the caja's own number, to hold against as well
 */
export function cashiersFor(cajaId, people, cajaPin = '') {
  const own = pinDigits(cajaPin);
  const able = (people || [])
    .filter(toldAbout(cajaId))
    .map((one) => ({ id: String(one.id), name: personName(one.name), pin: pinDigits(one.pin) }))
    .sort(nameOrder);
  const numbers = [...able.map((one) => one.pin), ...(own ? [own] : [])];
  return able.map((one) => ({
    id: one.id,
    name: one.name,
    check: cajaCheck(cajaId, one.pin),
    len: one.pin.length,
    ...(numbers.some((other) => beginsLike(one.pin, other)) ? { hold: true } : {}),
  }));
}

/** Whether the caja's own number begins one of its people's: it waits for ✓ too. */
export const cajaPinHeld = (cajaId, people, cajaPin) => {
  const own = pinDigits(cajaPin);
  return !!own && (people || []).filter(toldAbout(cajaId)).some((one) => beginsLike(own, pinDigits(one.pin)));
};

/**
 * A short mark of a list as a computer holds it, to tell two apart without
 * laying them side by side: what a key has against what it should have. Says
 * nothing of the numbers themselves.
 */
export const cashiersMark = (people, held = false) => sha256(JSON.stringify([
  (Array.isArray(people) ? people : []).map((one) => [one?.id, one?.name, one?.check, one?.len, !!one?.hold]), !!held,
])).slice(0, 24);

/**
 * How often a computer may be told the very same thing: twice in five minutes.
 */
export const SAY_AGAIN_AFTER = 5 * 60 * 1000;
export const SAY_AGAIN_TIMES = 2;

/**
 * Which of the computers that are behind are told now, and how long until
 * the others are looked at again.
 *
 * The office tells a caja's computer by itself whenever what it holds is not
 * what it should (`startCashierPublisher` in js/data/cajas.js). Something
 * that writes by itself needs a brake: should another window ever keep
 * undoing it, the two would answer each other at the speed of the network,
 * on a database with a daily allowance. So the same thing is said to the same
 * computer twice at most in five minutes — once, and once more for the window
 * left open on an older version that undid it — and after that it waits.
 * Something *different* — somebody's number changed again — is said at once.
 *
 * @param {object[]} behind  `[{ id, mark }]`: who is behind, and the mark of what each should hold
 * @param {Map} said         what each was told from here, and when (`noteSaid`)
 * @returns {{ due: object[], again: number }}  `again`: ms until the first one
 *   waiting has its turn — 0 when nobody is waiting
 */
export function cashiersDue(behind, said, now = Date.now()) {
  const due = [];
  let again = 0;
  for (const one of behind || []) {
    const times = saidLately(said, one, now);
    if (times.length < SAY_AGAIN_TIMES) { due.push(one); continue; }
    const wait = Math.min(...times) + SAY_AGAIN_AFTER - now;
    again = again ? Math.min(again, wait) : wait;
  }
  return { due, again };
}

/** When, in the last five minutes, this computer was told exactly this. */
function saidLately(said, one, now) {
  const last = said?.get(one.id);
  return last && last.mark === one.mark ? last.at.filter((at) => now - at < SAY_AGAIN_AFTER) : [];
}

/** Writes down that a computer is being told: what `cashiersDue` goes by the next time. */
export function noteSaid(said, one, now = Date.now()) {
  said.set(one.id, { mark: one.mark, at: [...saidLately(said, one, now), now] });
}

/** The person whose number this is too, among those who open that caja — or null. */
export const sameNumberAs = (cajaId, pin, people) => {
  const digits = pinDigits(pin);
  return (digits && (people || []).filter(toldAbout(cajaId)).find((one) => pinDigits(one.pin) === digits)) || null;
};

/**
 * Whose number was typed at a caja's keypad.
 *
 * A person's before the caja's own: if the two were ever the same number, the
 * one who typed it is somebody, and is written down as that somebody.
 *
 * @param {object} key     what the computer holds: `{ check, len, hold, people }`
 * @returns {{ id: string, name: string, hold: boolean }|null}  `id` and `name`
 *   are empty for the caja's own number; null when it is nobody's
 */
export function whoOpens(key, cajaId, typed) {
  const digits = pinDigits(typed);
  if (!key || !cajaId || digits.length < PIN_SHORTEST || digits.length > PIN_LONGEST) return null;
  const check = cajaCheck(cajaId, digits);
  const person = (Array.isArray(key.people) ? key.people : []).find((one) => one?.check === check);
  if (person) return { id: String(person.id || ''), name: String(person.name || ''), hold: person.hold === true };
  return key.check && key.check === check ? { id: '', name: '', hold: key.hold === true } : null;
}

/**
 * How long a number that opens this caja can be, shortest first: `[4, 6]`.
 * Empty when the computer has not been told (an older key, or none yet).
 */
export function pinLengths(key) {
  const all = [key?.len, ...(Array.isArray(key?.people) ? key.people.map((one) => one?.len) : [])]
    .map((n) => Math.round(Number(n) || 0))
    .filter((n) => n >= PIN_SHORTEST && n <= PIN_LONGEST);
  return [...new Set(all)].sort((a, b) => a - b);
}

/* --- What a caja may do --------------------------------------------------------- */

/**
 * Everything on a caja's screen besides Cobrar, in the order of the screen.
 *
 * The names are the tiles' own. A caja that was registered before one of these
 * existed has no word about it, and that reads as "yes": a new tile shows up
 * on every caja until the manager says otherwise, the same as it does in the
 * office.
 */
export const CAJA_ACTIONS = [
  { key: 'history', label: 'Historial de pagos' },
  { key: 'meals', label: 'Cambiar comidas' },
  { key: 'week', label: 'Cambiar días' },
  { key: 'cycle', label: 'Cambiar periodo' },
  { key: 'diet', label: 'No puede comer' },
  { key: 'newFarm', label: 'Nueva farma' },
  { key: 'newPlace', label: 'Nueva ubicación' },
  { key: 'newClient', label: 'Nuevo cliente' },
  { key: 'status', label: 'Pausar o reactivar' },
  { key: 'lastDay', label: 'Último día' },
  { key: 'debt', label: 'Agregar deuda' },
  { key: 'balance', label: 'Corregir saldo' },
  { key: 'schedule', label: 'Programador' },
];

/** Every switch written out, so a record never leans on a default. */
export function cajaAbilities(can) {
  const out = {};
  for (const { key } of CAJA_ACTIONS) out[key] = can?.[key] !== false;
  return out;
}

export const cajaCan = (can, key) => can?.[key] !== false;

/** Minutes without a hand on it before a caja locks itself; 0 is never. */
export const AUTOLOCK_CHOICES = [0, 5, 10, 15, 30];
export const autoLockOf = (value) => {
  const minutes = Math.round(Number(value) || 0);
  return minutes > 0 ? Math.min(240, minutes) : 0;
};

/* --- The shift -------------------------------------------------------------------- */

const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100;

/** A moment, however it was stored: a number, a Date, a database timestamp. */
export function msOf(value) {
  if (!value) return 0;
  if (typeof value === 'number') return value;
  if (value instanceof Date) return value.getTime();
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (typeof value.seconds === 'number') return value.seconds * 1000;
  return 0;
}

/** The order the ways of paying are told in: what is in the drawer first. */
const METHOD_ORDER = ['cash', 'debit', 'card', 'transfer', 'cheque', 'other'];
const methodOf = (receipt) => (METHOD_ORDER.includes(receipt?.method) ? receipt.method : (receipt?.method ? 'other' : 'cash'));

/** Lines of the journal that are the caja resting, not somebody's request. */
const HOUSEKEEPING = new Set(['open', 'lock', 'unlock', 'close']);

/**
 * A shift, added up.
 *
 * `receipts` is every receipt that carries this shift: the payments taken in
 * it, and any cancellation the office wrote against one of them (a negative
 * receipt pointing back at it). A cancelled payment is told and not counted —
 * the money went back over the counter, so it is not in the drawer and its
 * client did not pay.
 *
 * **Clients that paid** is people, not payments: somebody who paid twice in a
 * shift is one client. A payment kept without a client on it (a record the
 * arithmetic could not read) counts by its name.
 *
 * @param {object} shift     `{ openedMs, closedMs, float, counted, log }`
 * @param {object[]} receipts
 * @param {object} [options]
 * @param {number} [options.now]  until when an open shift is measured
 */
/**
 * Whether a cancellation is only the first half of spreading a payment that
 * had been kept whole: marked as such, or — the ones written before the mark
 * existed — saying so in its note, in the words `spreadHeld` has always used.
 */
const isRespread = (row) => row?.respread === true
  || /^Se repartió en sus quincenas\b/.test(String(row?.note || ''));

export function shiftReport(shift, receipts, { now = Date.now() } = {}) {
  const all = [...(receipts || [])].sort((a, b) => msOf(a.at) - msOf(b.at));
  const voids = all.filter((row) => row.reversalOf);
  const voided = new Set(voids.map((row) => row.reversalOf));
  // A payment taken with no internet is kept whole, and the office later
  // spreads it onto the fortnights it was for — which the books do by
  // cancelling it and taking the same money again (`spreadHeld`). Nothing
  // went back to anybody: on a corte it is one payment, not a payment and a
  // cancelled one.
  const respread = new Set(voids.filter(isRespread).map((row) => row.reversalOf));
  const taken = all.filter((row) => !row.reversalOf && Number(row.amount) > 0 && !respread.has(row.id));
  const live = taken.filter((row) => !voided.has(row.id));
  const gone = taken.filter((row) => voided.has(row.id));

  const methods = new Map();
  for (const row of live) {
    const key = methodOf(row);
    const held = methods.get(key) || { method: key, amount: 0, count: 0 };
    held.amount = round2(held.amount + Number(row.amount));
    held.count += 1;
    methods.set(key, held);
  }
  const byMethod = METHOD_ORDER.filter((key) => methods.has(key)).map((key) => methods.get(key));

  const people = new Set(live.map((row) => row.clientId || `name:${String(row.clientName || '').trim().toLowerCase()}`));
  const collected = round2(live.reduce((sum, row) => sum + Number(row.amount), 0));
  const cash = methods.get('cash')?.amount || 0;

  const openedMs = Number(shift?.openedMs) || msOf(shift?.openedAt);
  const closedMs = Number(shift?.closedMs) || msOf(shift?.closedAt) || 0;
  const until = closedMs || now;

  // The drawer: what it started with, plus the cash that came in.
  const float = shift?.float == null ? null : round2(shift.float);
  const expected = round2((float || 0) + cash);
  const counted = shift?.counted == null ? null : round2(shift.counted);

  const log = [...(shift?.log || [])].sort((a, b) => (Number(a.ms) || 0) - (Number(b.ms) || 0));
  const breaks = breaksOf(log, until);
  const actions = log.filter((line) => line?.k && !HOUSEKEEPING.has(line.k));
  // Everybody who was at this counter with a number of their own, in the
  // order they came to it: who opened, who came back from each break, who
  // did each thing, who closed.
  const cashiers = [...new Set([
    shift?.openedByName,
    ...log.map((line) => line?.by),
    shift?.closedBy === 'office' ? '' : shift?.closedByName,
  ].map(personName).filter(Boolean))];

  return {
    openedMs,
    closedMs,
    open: !closedMs,
    lastsMs: Math.max(0, until - openedMs),
    collected,
    cash,
    other: round2(collected - cash),
    byMethod,
    payments: live.length,
    clients: people.size,
    held: live.filter((row) => row.held).length,
    cancelled: gone.length,
    cancelledAmount: round2(gone.reduce((sum, row) => sum + Number(row.amount), 0)),
    float,
    expected,
    counted,
    difference: counted == null ? null : round2(counted - expected),
    breaks: breaks.count,
    breakMs: breaks.ms,
    actions,
    cashiers,
    openedBy: personName(shift?.openedByName),
    closedBy: shift?.closedBy === 'office' ? '' : personName(shift?.closedByName),
    // Every payment in the order it came in, each saying whether it stands.
    rows: taken.map((row) => ({ ...row, cancelled: voided.has(row.id) })),
  };
}

/**
 * How many times the caja was locked, and for how long in all.
 *
 * A lock with no unlock after it — the shift was closed from the lock screen,
 * or the computer was switched off — rests until `until`.
 */
function breaksOf(log, until) {
  let count = 0;
  let ms = 0;
  let since = 0;
  for (const line of log) {
    if (line.k === 'lock' && !since) { since = Number(line.ms) || 0; count += 1; }
    if (line.k === 'unlock' && since) { ms += Math.max(0, (Number(line.ms) || 0) - since); since = 0; }
  }
  if (since) ms += Math.max(0, until - since);
  return { count, ms };
}

/**
 * What a closed shift keeps of its own report: the figures, not the lists.
 *
 * Written on the shift when it closes, so the office's list of cortes reads
 * one document per shift instead of every receipt of every one — and so a
 * corte says what the drawer held when it was closed, also after a payment of
 * that day is cancelled a week later.
 */
export function shiftTotals(report) {
  return {
    collected: report.collected,
    cash: report.cash,
    other: report.other,
    payments: report.payments,
    clients: report.clients,
    cancelled: report.cancelled,
    cancelledAmount: report.cancelledAmount,
    held: report.held,
    byMethod: report.byMethod.map((one) => ({ method: one.method, amount: one.amount, count: one.count })),
    expected: report.expected,
    difference: report.difference,
    actions: report.actions.length,
    breaks: report.breaks,
    breakMs: report.breakMs,
    lastsMs: report.lastsMs,
  };
}

/** "8 h 29 min", "45 min" — how long something lasted. */
export function lasted(ms) {
  const minutes = Math.max(0, Math.round((Number(ms) || 0) / 60000));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`;
}

/** One line of the journal, trimmed to what a shift can carry hundreds of. */
export function journalLine({ k, what = '', who = '', by = '', ms = Date.now() }) {
  const line = {
    k: String(k || '').slice(0, 24),
    what: String(what || '').slice(0, 120),
    who: String(who || '').slice(0, 160),
    ms: Number(ms) || Date.now(),
  };
  // Who was at the counter, when they came to it with a number of their own.
  // Left out otherwise: a line written by the caja itself is as it always was.
  const name = personName(by);
  return name ? { ...line, by: name } : line;
}

/** How many lines a shift's journal takes before it stops growing. */
export const JOURNAL_MOST = 1500;
