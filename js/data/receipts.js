/**
 * Receipts — proof that money changed hands.
 *
 * People pay at the counter, in cash, and walk out. What they get is a folio on
 * their phone: who took the payment, how much, what fortnight it covers and
 * what is left. It exists because the alternative is a paper slip that gets
 * lost, and because "I already paid" has to be answerable by both sides from
 * the same record.
 *
 * A receipt is written once and never touched again — not edited, not deleted,
 * not even by an administrator. A payment taken in error is corrected by
 * reversing it on the invoice, which leaves both the receipt and the reversal
 * visible. That is the point of a record.
 */

import {
  db, doc, collection, getDoc, getDocs, onSnapshot, query, where, orderBy,
  limit as qLimit, docData, listData,
} from '../firebase.js';

const receiptsRef = () => collection(db, 'receipts');

/** Human folio: readable over the phone, unique without a shared counter. */
export function folioFor(id, day) {
  const short = String(id || '').replace(/[^a-zA-Z0-9]/g, '').slice(-4).toUpperCase();
  return `R-${String(day || '').replace(/-/g, '').slice(2)}-${short || '0000'}`;
}

/* --- Reads ----------------------------------------------------------------- */

/** One person's receipts, newest first. */
export function watchClientReceipts(clientId, onData, onError, count = 30) {
  return onSnapshot(
    query(receiptsRef(), where('clientId', '==', clientId), orderBy('at', 'desc'), qLimit(count)),
    (snap) => onData(listData(snap)),
    onError,
  );
}

/**
 * Everything one person has paid, newest first, read once.
 *
 * For the counter's «Historial de pagos»: somebody asking "¿cuándo pagué?"
 * is answered and gone, so nothing is left listening. Asked for by the
 * person alone and put in order here — a few dozen receipts at most — so it
 * needs no index of its own to exist in the database.
 *
 * `partial` says the answer did not come from the database: with no internet
 * a read like this does not fail — it is answered from whatever this computer
 * happens to remember, which for a caja is the payments of its own shift and
 * little else. Shown as the whole history, that told somebody who has paid
 * for months «Ninguno registrado». The list is still worth showing; it has to
 * say what it is.
 *
 * @returns {Promise<{ rows: object[], partial: boolean }>}
 */
export async function clientReceipts(clientId) {
  const snap = await getDocs(query(receiptsRef(), where('clientId', '==', clientId)));
  return { rows: listData(snap).sort(byTimeDesc), partial: snap.metadata.fromCache === true };
}

/**
 * How far back the shared till reaches.
 *
 * One query stands behind every payment line in the panel; loading them per
 * client would be one listener per person. The size is a trade: it has to
 * cover more than a full billing cycle for a business of a few hundred people
 * — otherwise the notebook goes blank for anybody who paid three weeks ago —
 * without turning every panel load into a thousand reads on the free tier.
 * `tillIsWindowed` in the store is how screens know they are looking at a
 * window rather than at everything.
 */
export const RECENT_RECEIPTS = 600;

/**
 * The most recent payments across the whole business.
 *
 * One query behind every client's payment line on the notebook page. Loading
 * them per client would be one listener per person; this is one for everybody.
 */
export function watchRecentReceipts(onData, onError, count = RECENT_RECEIPTS) {
  return onSnapshot(
    query(receiptsRef(), orderBy('at', 'desc'), qLimit(count)),
    (snap) => onData(listData(snap)),
    onError,
  );
}

/** Everything taken at the counter today — the till, in the order it came in. */
export function watchReceiptsOn(day, onData, onError) {
  return onSnapshot(
    query(receiptsRef(), where('date', '==', day)),
    (snap) => onData(listData(snap).sort(byTimeDesc)),
    onError,
  );
}

/**
 * The cancellation written against a receipt, if there is one.
 *
 * A receipt cannot be edited — the rules forbid it — so "was this cancelled?"
 * is answered by looking for the negative receipt that points back at it,
 * rather than by a flag on the receipt itself.
 */
export function watchReversal(receiptId, onData, onError) {
  return onSnapshot(
    query(receiptsRef(), where('reversalOf', '==', receiptId)),
    (snap) => onData(listData(snap)[0] || null),
    onError,
  );
}

/** Ids of the receipts that some other receipt cancels. */
export const cancelledIds = (receipts) =>
  new Set((receipts || []).map((row) => row.reversalOf).filter(Boolean));

export function watchReceipt(id, onData, onError) {
  return onSnapshot(doc(db, 'receipts', id), (snap) => onData(docData(snap)), onError);
}

export const getReceipt = async (id) => docData(await getDoc(doc(db, 'receipts', id)));

/** Total taken in a set of receipts, ignoring the ones that were reversed. */
export const totalOf = (receipts) =>
  Math.round((receipts || []).reduce((sum, row) => sum + (Number(row.amount) || 0), 0) * 100) / 100;

const byTimeDesc = (a, b) => {
  const at = (row) => (row.at?.toMillis ? row.at.toMillis() : 0);
  return at(b) - at(a);
};
