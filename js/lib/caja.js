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
export function journalLine({ k, what = '', who = '', ms = Date.now() }) {
  return {
    k: String(k || '').slice(0, 24),
    what: String(what || '').slice(0, 120),
    who: String(who || '').slice(0, 160),
    ms: Number(ms) || Date.now(),
  };
}

/** How many lines a shift's journal takes before it stops growing. */
export const JOURNAL_MOST = 1500;
