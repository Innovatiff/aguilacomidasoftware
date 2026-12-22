/**
 * Invoices — one per client per bi-weekly cycle.
 *
 * The id is `${clientId}_${periodStart}`, so re-issuing a cycle updates the
 * same document instead of creating a second bill for the same fortnight. It
 * also means a fortnight already served can be billed the moment somebody pays
 * for it, from any screen, without two of them appearing.
 *
 * `settled` is stored as a real boolean because Firestore cannot compare two
 * fields in a query: it is the only way to ask "who still owes money?" in one
 * round trip. Display status is always *derived* (`invoiceStatus`), since
 * "overdue" depends on today's date and would otherwise go stale in the
 * document.
 */

import {
  db, doc, collection, getDoc, getDocs, setDoc, updateDoc, deleteDoc, onSnapshot,
  query, where, orderBy, limit as qLimit, serverTimestamp, runTransaction,
  docData, listData, toDate,
} from '../firebase.js';
import { logMovement, logClientChanges } from './movements.js';
import { folioFor } from './receipts.js';
import {
  invoiceId, draftInvoice, draftCharge, chargeIdFor, isCharge, invoiceTitle,
  balanceOf, invoiceStatus, round2, periodOf, periodOfIndex, cycleFromPayment,
  isPayable, isOwed, isCovered, payDayAfter, periodWord, paymentsOf, unbilledPart, dueOf,
  JOIN_GRACE, payingPeriod,
} from '../lib/billing.js';
import { periodCharge } from '../lib/pricing.js';
import {
  today, addDays, daysBetween, formatRange, formatDay, weekdayName,
} from '../lib/dates.js';
import { money } from '../lib/format.js';
import { t, inSpanish } from '../lib/i18n.js';
import { servingSince, onPlanOn, chargeOf } from './clients.js';
import { stationStamp } from './station.js';

/**
 * How many periods back a payment looks for food served and never billed —
 * the same window the panel's own scan for unbilled periods uses.
 */
const LOOK_BACK = 4;

/**
 * How far ahead money that is not owed yet can be kept: a year of fortnights.
 * Past that — or for somebody with no price on their plan, or who has stopped
 * coming — what is left is recorded on the receipt as "a cuenta", never
 * turned away.
 */
const MAX_AHEAD = 26;

const invoicesRef = () => collection(db, 'invoices');

/* --- Reads ----------------------------------------------------------------- */

/** One farm's bills, newest cycle first. */
export function watchClientInvoices(clientId, onData, onError, count = 24) {
  return onSnapshot(
    query(invoicesRef(), where('clientId', '==', clientId),
      orderBy('periodStart', 'desc'), qLimit(count)),
    (snap) => onData(listData(snap)),
    onError,
  );
}

/**
 * Everything still carrying a balance, across all farms — the admin's worklist.
 *
 * Sorted here rather than in the query. Unpaid invoices are few by definition,
 * and pairing the filter with an `orderBy` would demand a composite index —
 * one more thing to create before the panel works at all.
 */
export function watchOutstanding(onData, onError) {
  return onSnapshot(
    query(invoicesRef(), where('settled', '==', false)),
    // One with no deadline of its own goes last.
    (snap) => onData(listData(snap)
      .sort((a, b) => String(dueOf(a) || '9999').localeCompare(String(dueOf(b) || '9999')))),
    onError,
  );
}

/**
 * Recently settled bills, for the "Pagadas" tab.
 *
 * Ordered by `paidAt` alone, which is an automatic single-field index, and
 * filtered in memory. Only a settled invoice carries a real `paidAt`; the rest
 * hold null, which Firestore sorts lowest, so a descending page fills with
 * settled ones first.
 */
export function watchSettled(onData, onError, count = 40) {
  return onSnapshot(
    query(invoicesRef(), orderBy('paidAt', 'desc'), qLimit(count)),
    (snap) => onData(listData(snap).filter((invoice) => invoice.settled && !invoice.notebookPaid)),
    onError,
  );
}

export function watchInvoice(id, onData, onError) {
  return onSnapshot(doc(db, 'invoices', id), (snap) => onData(docData(snap)), onError);
}

export const getInvoice = async (id) => docData(await getDoc(doc(db, 'invoices', id)));

/**
 * Whether any bill has ever been issued for a farm.
 *
 * One read, asked before letting anybody move that farm's billing anchor. The
 * anchor is what cuts the fortnights: every invoice id ends in the start date
 * of the period it belongs to, and `paidThrough` is the end date of one. Move
 * the anchor after bills exist and none of those dates line up with a period
 * any more — the panel then sees fortnights it has "never billed" that overlap
 * ones it already did, and offers to bill the same food twice.
 */
export async function farmHasInvoices(farmId) {
  if (!farmId) return false;
  const snap = await getDocs(query(invoicesRef(), where('farmId', '==', farmId), qLimit(1)));
  return !snap.empty;
}

export async function listClientInvoices(clientId) {
  const snap = await getDocs(query(invoicesRef(), where('clientId', '==', clientId),
    orderBy('periodStart', 'desc')));
  return listData(snap);
}

/* --- Issuing --------------------------------------------------------------- */

/**
 * Issues (or re-issues) the bill for a cycle.
 *
 * Runs in a transaction so a re-issue can never clobber payments already
 * recorded against the cycle: the meals and amount are refreshed, the money
 * that came in is preserved, and `settled` is recomputed from both.
 */
export async function issueInvoice(client, period, charge, meals, author, extra = {}) {
  const id = invoiceId(client.id, period.start);
  const ref = doc(db, 'invoices', id);
  const draft = { ...draftInvoice(client, period, charge, meals), ...extra };

  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    // Already written — by the cycle, by a payment, or by somebody who then
    // corrected its amount. Writing it again would put back the plan's price
    // over that correction, so the bill that exists stays the bill.
    if (snap.exists()) return { id, ...snap.data(), existed: true };

    const amount = draft.amount;
    const record = {
      ...draft,
      paid: 0,
      payments: [],
      settled: amount <= 0.005,
      issuedAt: serverTimestamp(),
      issuedByName: author?.name || '',
      updatedAt: serverTimestamp(),
    };
    // Nothing to collect: it is not waiting for anybody.
    if (record.settled) record.status = 'paid';
    // A fortnight marked as paid in the notebook was not paid today, and does
    // not belong at the top of "Pagadas" as if it had been.
    if (record.settled && !draft.notebookPaid) record.paidAt = serverTimestamp();

    tx.set(ref, record);
    return { id, ...record };
  });
}

/* --- Hand-written debts ---------------------------------------------------- */

/**
 * Puts a debt on somebody's account that no fortnight produced.
 *
 * The kitchen sells more than the plan: a case of drinks, a plate for a
 * visitor, something broken and replaced, a fortnight the notebook says is
 * short. Before this, the only way to collect any of it was to overcharge the
 * next bill, which leaves nothing on paper explaining why the number moved —
 * and that is the argument that gets had at the counter two weeks later.
 *
 * So it is written as its own bill, with the reason on it. It joins the queue
 * of what they owe like any other, is paid off like any other, and the reason
 * follows it onto the receipt.
 */
export async function addCharge({ client, amount, reason, date }, author) {
  const total = round2(amount);
  if (!(total > 0)) throw new Error(t('El monto debe ser mayor a cero.'));
  if (!String(reason || '').trim()) throw new Error(t('Escribe de qué es la deuda.'));

  const day = date || today();
  // An auto id borrowed only for its uniqueness: two debts on the same day for
  // the same person must not land on the same document.
  const unique = doc(collection(db, 'invoices')).id.slice(0, 10);
  const id = chargeIdFor(client.id, day, unique);
  const ref = doc(db, 'invoices', id);

  const record = {
    ...draftCharge(client, { amount: total, reason, date: day }),
    issuedAt: serverTimestamp(),
    issuedByName: author?.name || '',
    issuedByUid: author?.uid || null,
    updatedAt: serverTimestamp(),
    paidAt: null,
  };

  await landed(setDoc(ref, record));
  return { id, ...record };
}

/* --- Correcting what somebody owes ----------------------------------------- */

/**
 * Changes the amount of one bill, with the reason attached to it.
 *
 * The notebook years left a lot of numbers that are simply wrong: a fortnight
 * typed at the wrong plan, a debt entered twice, an amount somebody agreed to
 * knock down at the counter. Until now the only tools were to add another debt
 * — which cannot make a number smaller — or to delete a hand-written one, which
 * loses the fact that it ever existed.
 *
 * So a bill's amount is editable, and every edit is kept on the bill: what it
 * was, what it became, who changed it and why. The note is not optional for the
 * same reason a debt's reason is not: a number that moved with no explanation is
 * the argument this whole screen exists to prevent.
 *
 * What it will not do is push a bill below what has already been paid against
 * it. That would mean the kitchen owes the client change, which is a refund —
 * a different thing, with its own record. Cancel the payment first.
 *
 * In a transaction, because a payment landing at the same moment must not be
 * lost, and because `settled` has to be recomputed from both halves.
 */
export async function correctAmount({ invoice, amount, note }, author) {
  const id = invoice?.id;
  if (!id) throw new Error(t('Esa factura ya no existe.'));

  const next = round2(amount);
  const why = String(note || '').trim();
  if (!(next >= 0)) throw new Error(t('El monto no puede ser negativo.'));
  if (!why) throw new Error(t('Escribe por qué cambia el monto.'));

  const ref = doc(db, 'invoices', id);

  let moved = null;
  const result = await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error(t('Esa factura ya no existe.'));

    const data = snap.data();
    if (round2(data.amount || 0) === next) return { id, ...data };
    if (next < round2(data.paid || 0)) {
      throw new Error(t('Ya pagó {amount} de esta cuenta. Para bajarla de ahí hay que cancelar primero el pago.',
        { amount: money(round2(data.paid || 0)) }));
    }

    tx.set(ref, correction(data, next, why, author), { merge: true });
    moved = { from: round2(data.amount || 0), clientId: data.clientId, clientName: data.clientName };
    return { id, ...data, amount: next };
  });
  if (moved) {
    logMovement({
      kind: 'deuda', text: `Corrigió una cuenta: ${money(moved.from)} → ${money(next)} — ${why}`,
      clientId: moved.clientId, clientName: moved.clientName, by: author?.name,
    });
  }
  return result;
}

/**
 * The patch that moves one bill's amount, with the reason on it.
 *
 * Split out because the balance correction below applies several of these in a
 * single transaction, and the rule for what a corrected bill looks like has to
 * be the same whether one bill is being fixed or four.
 */
function correction(data, next, note, author) {
  const before = round2(data.amount || 0);
  const paid = round2(data.paid || 0);
  const settled = paid >= next - 0.005;

  const record = {
    amount: next,
    settled,
    status: settled ? 'paid' : (data.status === 'open' ? 'open' : 'due'),
    // The whole trail, not just the last change: a bill corrected twice has to
    // be able to answer for both times.
    corrections: [...(data.corrections || []), {
      from: before,
      to: next,
      note,
      date: today(),
      byName: author?.name || '',
      byUid: author?.uid || null,
    }],
    updatedAt: serverTimestamp(),
  };

  if (settled && !data.paidAt) record.paidAt = serverTimestamp();
  if (!settled) record.paidAt = null;
  // A fortnight marked "ya pagada en el cuaderno" that is given an amount is
  // a bill like any other from then on: it no longer says it was paid.
  if (data.notebookPaid && next > 0.005) record.notebookPaid = false;
  return record;
}

/**
 * The bills that make up what somebody owes today: hand-written debts, and
 * fortnights already served that are not fully paid. The one rule every
 * balance on screen uses, so a correction moves exactly the number shown.
 */
export function owedBills(bills, client, day = today()) {
  return (bills || []).filter((bill) => balanceOf(bill) > 0.005 && isOwed(bill, client, day));
}

/**
 * Puts somebody's balance on a number, whatever it takes to get there.
 *
 * This is the one the counter actually reaches for. Nobody thinks "invoice
 * c14_2026-08-26 should be $120" — they think "he owes $140 and it should be
 * $120". So the manager types the total and the arithmetic happens here.
 *
 * Down, it comes off the newest bills first. A reduction is nearly always a
 * recent mistake, and taking it off the oldest would quietly settle a fortnight
 * that has been overdue for a month — the age of a debt is information, and
 * clearing it with a correction would erase it.
 *
 * Up, it is one new debt for the difference carrying the note as its reason,
 * which is exactly what a hand-written debt already is.
 *
 * The reductions go in one transaction. Half of a correction applied is worse
 * than none: the balance would sit on a number nobody chose, and the client
 * would have been told a total that never existed.
 */
export async function adjustBalance({ client, target, note }, author) {
  const why = String(note || '').trim();
  if (!why) throw new Error(t('Escribe por qué cambia el saldo.'));

  const wanted = round2(target);
  if (!(wanted >= 0)) throw new Error(t('El saldo no puede ser negativo.'));

  const snap = await getDocs(query(invoicesRef(),
    where('clientId', '==', client.id), where('settled', '==', false)));
  // The same bills the balance on screen counts: a fortnight still running is
  // not owed yet, so it is neither in the number nor lowered by it.
  const open = owedBills(listData(snap), client)
    .sort((a, b) => String(b.periodStart).localeCompare(String(a.periodStart)));

  const balance = round2(open.reduce((sum, invoice) => sum + balanceOf(invoice), 0));
  const difference = round2(wanted - balance);
  if (Math.abs(difference) < 0.005) return { changed: 0, balance, touched: [] };

  if (difference > 0) {
    const charge = await addCharge(
      { client, amount: difference, reason: why, date: today() }, author);
    return { changed: difference, balance: wanted, touched: [charge.id] };
  }

  const refs = open.map((invoice) => doc(db, 'invoices', invoice.id));

  const touched = await runTransaction(db, async (tx) => {
    // Every read before every write, which a Firestore transaction requires and
    // which also means the amounts below are the ones actually stored right
    // now — not the ones the screen was showing when the manager typed.
    const snaps = [];
    for (const ref of refs) snaps.push(await tx.get(ref));

    let left = round2(-difference);
    const done = [];

    for (let i = 0; i < snaps.length && left > 0.005; i += 1) {
      if (!snaps[i].exists()) continue;
      const data = snaps[i].data();
      const owing = round2((Number(data.amount) || 0) - (Number(data.paid) || 0));
      if (owing <= 0.005) continue;

      const give = Math.min(left, owing);
      tx.set(refs[i], correction(data, round2((Number(data.amount) || 0) - give), why, author),
        { merge: true });
      done.push(refs[i].id);
      left = round2(left - give);
    }

    if (left > 0.005) {
      throw new Error(t('Sólo se pueden bajar {amount}: el resto ya está pagado. Para devolverlo hay que cancelar el pago.',
        { amount: money(round2(-difference - left)) }));
    }
    return done;
  });

  logMovement({
    kind: 'deuda', text: `Bajó el saldo: ${money(balance)} → ${money(wanted)} — ${why}`,
    clientId: client.id, clientName: client.name, by: author?.name,
  });
  return { changed: difference, balance: wanted, touched };
}

/**
 * Removes a debt that should not have been written.
 *
 * Only while nothing has been paid against it. Once money has landed on it the
 * mistake is in the payment, not the debt, and undoing it here would leave a
 * receipt pointing at a bill that no longer exists — so the payment is
 * cancelled first, which is a different action with its own record.
 *
 * A charge carries no receipt and nothing was handed to the client, so there is
 * nothing to preserve: unlike a payment, it is deleted rather than reversed.
 */
export async function voidCharge(invoice) {
  if (!invoice?.id) throw new Error(t('Ese cargo ya no existe.'));
  if (!isCharge(invoice)) throw new Error(t('Sólo se pueden quitar los cargos agregados a mano.'));
  if ((Number(invoice.paid) || 0) > 0.005) {
    throw new Error(t('Este cargo ya tiene pagos aplicados. Cancela primero el pago.'));
  }
  // Asked again of the database, in the same breath as it is deleted: the
  // copy on the screen was taken before the question «¿Quitar esta deuda?»,
  // and a payment that landed on it meanwhile went with the debt — leaving a
  // receipt that could never be cancelled.
  const ref = doc(db, 'invoices', invoice.id);
  await runTransaction(db, async (tx) => {
    const now = await tx.get(ref);
    if (!now.exists()) throw new Error(t('Ese cargo ya no existe.'));
    if ((Number(now.data().paid) || 0) > 0.005) {
      throw new Error(t('Este cargo ya tiene pagos aplicados. Cancela primero el pago.'));
    }
    tx.delete(ref);
  });
  logMovement({
    kind: 'deuda', text: `Quitó una deuda de ${money(invoice.amount)}${invoice.reason ? ` — ${invoice.reason}` : ''}`,
    clientId: invoice.clientId, clientName: invoice.clientName,
  });
}


/**
 * Writes down a payment that happened before the software did.
 *
 * The first notebook was typed in before payments could be recorded at all, so
 * a couple of hundred people carry a real history the panel has never seen —
 * their libreta page reads "sin pagos" for money they handed over in cash.
 *
 * This is a record, not a collection: there is no invoice behind it to settle,
 * so it moves nobody's balance. That is the honest behaviour. The fortnights
 * it covered were never billed either, and inventing bills to match a
 * half-remembered date would be worse than leaving the ledger where it is.
 *
 * What it does do is put the payment in the history and on the libreta page,
 * which is where the question "¿cuándo pagó la última vez?" actually gets
 * asked. It is marked `fromNotebook` so a year from now nobody mistakes it for
 * a payment this system took.
 */
export async function recordPastPayment({ client, amount, method, date, note }, author) {
  const total = round2(amount);
  if (!(total > 0)) throw new Error(t('El monto debe ser mayor a cero.'));
  const day = date || today();
  if (day > today()) throw new Error(t('Esa fecha todavía no llega.'));

  const ref = doc(collection(db, 'receipts'));
  const receipt = {
    clientId: client.id,
    clientName: client.name || '',
    farmId: client.farmId || '',
    farmName: client.farmName || '',
    locationName: client.locationName || '',
    amount: total,
    method: method || 'cash',
    reference: '',
    note: note || '',
    date: day,
    applied: [],
    balanceAfter: 0,
    fromNotebook: true,
    takenByName: author?.name || '',
    takenByUid: author?.uid || null,
    folio: folioFor(ref.id, day),
    at: serverTimestamp(),
  };

  await landed(setDoc(ref, receipt));
  return { id: ref.id, ...receipt, at: new Date() };
}

/* --- Payments -------------------------------------------------------------- */

/**
 * What can be paid on `day`, oldest first.
 *
 * Everything still open for food already served — a fortnight's bill, or a
 * debt written by hand — and every fortnight already served that nobody billed
 * yet. **Never the fortnight still running, never one after it**: nobody here
 * pays for food not yet cooked, so there is nothing ahead to put money on.
 *
 * Read from the client's own bills, not from what a screen holds in memory: a
 * fortnight paid in full is not in memory at all, and mistaking it for one
 * never billed would charge it twice.
 *
 * @returns {Promise<{ payer, anchor, rows, total, charge }>}
 *   payer  the client as this payment sees them, with the anchor it would use
 *   rows   `[{ id, title, periodStart, periodEnd, owed, existing, kind, period }]`
 */
export async function payableFor(client, pricing, { day = today(), setCycle = false } = {}) {
  const anchor = setCycle ? cycleFromPayment(day) : (client.cycleAnchor || cycleFromPayment(day));
  const payer = { ...client, cycleAnchor: anchor };
  const bills = await billsOf(client.id);
  return { payer, anchor, bills, ...payableRows(payer, bills, pricing, { day, setCycle }) };
}

/**
 * Every bill one client has, paid or not, in no particular order.
 *
 * No `orderBy`, so it needs no index of its own; whoever reads it sorts.
 */
export async function billsOf(clientId) {
  const snap = await getDocs(query(invoicesRef(), where('clientId', '==', clientId)));
  return snap.docs.map((found) => ({ id: found.id, ...found.data() }));
}

/** Active, or written before there was a status at all. */
const beingServed = (client) => !client?.status || client.status === 'active';

/**
 * The same, from bills already in hand — the arithmetic, kept apart so it can
 * be checked without a database.
 *
 * A fortnight served and never billed is the client's when they were being
 * served in it: not one that began after their last day, and not one already
 * running when they started — the plan is sold whole and there is no half
 * price. The one exception is the payment that *sets* somebody's fortnight:
 * that payment says which fortnight it is for, and it is the one that just
 * ended even if they joined a few days into it — as many as a collection day
 * can fall before the day somebody starts (`JOIN_GRACE`). Somebody who started
 * a week into it and comes to pay has not finished their first fortnight.
 */
export function payableRows(payer, bills, pricing, { day = today(), setCycle = false } = {}) {
  const rows = [];
  for (const bill of bills) {
    const owed = balanceOf(bill);
    if (owed <= 0.005) continue;
    // Not one for a fortnight still running, and not one that began after
    // their last day (`isOwed`): neither is a debt.
    if (!isOwed(bill, payer, day)) continue;
    rows.push({
      id: bill.id,
      title: invoiceTitle(bill),
      periodStart: bill.periodStart,
      periodEnd: bill.periodEnd,
      owed,
      existing: true,
      kind: bill.kind || 'period',
    });
  }

  // Fortnights nobody billed are only worked out for one the person was on the
  // plan for when it began — the cycle's rule (`onPlanOn`). One that began
  // with them paused they did not eat: what they pay goes to the bills they do
  // have, and the rest waits on the receipt.
  const charge = periodCharge(payer, pricing);
  const known = new Set(bills.map((bill) => bill.id));
  const since = servingSince(payer);
  const current = periodOf(payer, day);
  let latest = true;
  for (let back = 0; back <= LOOK_BACK; back += 1) {
    const whole = periodOfIndex(payer, current.index - back);
    if (!isPayable(whole, payer, day)) continue;
    // The exception below is for the fortnight that just ended, and only
    // that one: an older one they joined two days before its end is not
    // theirs, whichever payment it is.
    const justEnded = latest;
    latest = false;
    // What of it is left to bill. All of it, nearly always; one week of it
    // after a change between weeks and fortnights; nothing when a pay day
    // that moved laid it over a bill the old dates already wrote. Asking
    // only "is there a bill with this start?" charged those days twice — and
    // took a fortnight for billed when it began on the same day as a week
    // already paid, so its second week was never charged.
    const period = isCovered(whole, payer.paidThrough)
      ? null
      : unbilledPart(whole, bills, payer.paidThrough);
    if (!period) continue;
    const id = invoiceId(payer.id, period.start);
    if (known.has(id)) continue;
    if (!onPlanOn(payer, period.start)) continue;
    if (payer.endsOn && period.start > payer.endsOn) continue;
    if (since && period.start < since
      && !(setCycle && justEnded && daysBetween(period.start, since) <= JOIN_GRACE)) continue;
    // Priced with the plan they had while they ate it (`chargeOf`), which is
    // not always the one they have the day they come to pay it.
    const priced = chargeOf(payer, period, pricing);
    if (!priced.charge.priced || !(priced.charge.amount > 0)) continue;
    rows.push({
      id,
      title: formatRange(period.start, period.end),
      periodStart: period.start,
      periodEnd: period.end,
      owed: round2(priced.charge.amount),
      existing: false,
      kind: 'period',
      period,
      charge: priced.charge,
      as: priced.as,
    });
  }

  // Oldest first: the id of a bill ends in its date, so it breaks a tie the
  // same way the queue always has.
  rows.sort((a, b) => String(a.periodStart).localeCompare(String(b.periodStart))
    || a.id.localeCompare(b.id));
  return { rows, total: round2(rows.reduce((sum, row) => sum + row.owed, 0)), charge };
}

/**
 * Where money goes once everything owed is paid: the fortnight still running,
 * then the ones after it — as many as the money reaches.
 *
 * Nobody here pays ahead, so this is not something the counter offers. It is
 * where a payment lands when the system has nothing left for that person to
 * owe — and that happens: a cycle a few days off the one they really have, a
 * start date typed wrong, a fortnight the system thinks was paid that was
 * not. The money changed hands, so it goes into the software; it waits on the
 * fortnight being served, and the roster flags it for a look
 * (js/lib/advance.js) instead of the counter turning somebody away.
 *
 * Not past their last day, and not for a plan with no price: what does not
 * fit stays on the receipt as "a cuenta".
 *
 * @returns {object[]} rows like `payableRows`, each with `ahead: true`
 */
export function aheadRows(payer, bills, pricing, { day = today(), amount = 0 } = {}) {
  const charge = periodCharge(payer, pricing);
  const byId = new Map((bills || []).map((bill) => [bill.id, bill]));
  const first = periodOf(payer, day);
  const rows = [];
  let left = round2(amount);

  // Bills already written for food not served yet, with something still to
  // pay on them — whatever dates they were cut with. They are found by the
  // days they cover, not by their id: a week billed while somebody paid by the
  // week has the id of the fortnight that starts the same day and is not that
  // fortnight. Asked for by id, it was either paid twice in one go, or passed
  // over while new money went to the fortnights after it.
  const waiting = (bills || [])
    .filter((bill) => !isCharge(bill) && bill.periodStart && bill.periodEnd
      && balanceOf(bill) > 0.005
      && !isPayable({ start: bill.periodStart, end: bill.periodEnd }, payer, day)
      && !(payer.endsOn && bill.periodStart > payer.endsOn))
    .sort((a, b) => String(a.periodStart).localeCompare(String(b.periodStart)));
  const taken = new Set();

  const since = servingSince(payer);
  for (let i = 0; i < MAX_AHEAD && left > 0.005; i += 1) {
    const period = periodOfIndex(payer, first.index + i);
    // Already among what is owed: their service ended inside it.
    if (isPayable(period, payer, day)) continue;
    if (payer.endsOn && period.start > payer.endsOn) break;

    // What is already billed over these days comes first.
    for (const bill of waiting) {
      if (left <= 0.005) break;
      if (taken.has(bill.id) || bill.periodStart > period.end || bill.periodEnd < period.start) continue;
      taken.add(bill.id);
      const owed = balanceOf(bill);
      rows.push({
        id: bill.id,
        title: invoiceTitle(bill),
        periodStart: bill.periodStart,
        periodEnd: bill.periodEnd,
        owed,
        existing: true,
        kind: bill.kind || 'period',
        ahead: true,
      });
      left = round2(left - owed);
    }
    if (left <= 0.005) break;

    // Then what of the period nobody has billed: all of it, one week of it
    // after a change between weeks and fortnights, or nothing when it lies
    // across a bill cut from other dates.
    const part = unbilledPart(period, bills, payer.paidThrough);
    if (!part) continue;
    // Already running when they started: not charged to them (`paysPeriod`),
    // so their money does not wait on it either — it goes to the first
    // fortnight that is theirs, which is the one every screen tells them.
    if (since && part.start < since) continue;
    if (!beingServed(payer) || !(charge.priced && charge.amount > 0)) break;
    const partId = invoiceId(payer.id, part.start);
    if (byId.has(partId)) continue;
    const priced = part === period
      ? { as: payer, charge }
      : { as: { ...payer, payEvery: part.every }, charge: periodCharge({ ...payer, payEvery: part.every }, pricing) };
    if (!(priced.charge.amount > 0)) continue;
    rows.push({
      id: partId,
      title: formatRange(part.start, part.end),
      periodStart: part.start,
      periodEnd: part.end,
      owed: round2(priced.charge.amount),
      existing: false,
      kind: 'period',
      period: part,
      charge: priced.charge,
      as: priced.as,
      ahead: true,
    });
    left = round2(left - priced.charge.amount);
  }
  return rows;
}

/**
 * What to say when somebody owes nothing for food already served — which is
 * everybody who pays a few days early.
 *
 * Information, never a refusal, and worded so it cannot be read as one: the
 * counter used to say "no debe nada", and a cashier reading that with the
 * button greyed out sent people home with their money. The payment goes to
 * the fortnight they are eating now.
 */
export function nothingOwedYet(client, day = today()) {
  const running = periodOf(client, day);
  // The one their money waits on (`aheadRows`): the one being served, unless
  // they started with it already under way — that one is not charged to them.
  const paying = payingPeriod(client, servingSince(client), day);
  const payDay = payDayAfter(paying);
  const said = {
    period: t(periodWord(client)),
    range: formatRange(paying.start, paying.end),
    weekday: weekdayName(payDay),
    day: formatDay(payDay),
  };
  return paying.start === running.start
    ? t('Está al corriente con lo ya servido. Lo que pague hoy queda para su {period} en curso ({range}), la que se paga el {weekday} {day}.', said)
    : t('No debe nada: empezó con la {period} ya corriendo, y esa no se le cobra. Lo que pague hoy queda para su primera {period} completa ({range}), la que se paga el {weekday} {day}.', said);
}

/**
 * Takes a payment at the counter and returns the receipt.
 *
 * Somebody walks in with cash for what they have eaten. The money goes to what
 * they owe, oldest first: bills still open, then fortnights already served and
 * not yet billed, each billed as it is paid for.
 *
 * **Every payment goes in, always.** Whatever the system thinks this person
 * owes — nothing, or less than they are handing over, a few days early or a
 * few days late, active, paused or gone — the money changed hands, and the
 * manager counts what came in. Dates on a client can be wrong. What is left
 * once the debts are paid waits on the fortnight being served and the ones
 * after it (`aheadRows`); what does not fit even there is kept on the receipt
 * as "a cuenta" (`unapplied`). The day is the day it was paid, as given.
 *
 * Applied in a single transaction, because the alternative is a payment that
 * half-applied. And if applying it fails — a client whose record the
 * arithmetic cannot read, no internet at the counter, the database's daily
 * allowance spent — the payment is kept anyway, whole, as its own receipt
 * (`keepPayment`), and marked for somebody to look at. The only thing refused
 * is an amount of zero, which is not a payment.
 */
export async function takePayment(params, author) {
  const total = round2(params.amount);
  if (!(total > 0)) throw new Error(t('El monto debe ser mayor a cero.'));
  const day = params.date || today();
  // Made here so the receipt keeps one id and one folio whichever way it is
  // saved — and so a retry can tell it was saved already.
  const receiptRef = doc(collection(db, 'receipts'));
  try {
    return await applyPayment({ ...params, total, day, receiptRef }, author);
  } catch (error) {
    return keepPayment({ ...params, total, day, receiptRef }, author, error);
  }
}

/**
 * Which till took it.
 *
 * One of the store's cajas says so on every receipt it writes — the caja, and
 * the shift it was open on — and the database checks the name against that
 * computer's own account (firestore.rules). It is what a shift's report is
 * added up from. A payment taken in the office carries none.
 */
const tillOf = (source) => (source?.cajaId
  ? {
      cajaId: String(source.cajaId),
      cajaName: String(source.cajaName || ''),
      shiftId: String(source.shiftId || ''),
    }
  : {});

/**
 * The till a payment being taken right now belongs to.
 *
 * Whoever calls says so (the counter does, and a payment being spread again
 * names the till it was first taken on). When nobody does and this computer
 * is a caja, it is this caja and the shift open on it: a payment taken from a
 * client's file there is money in that drawer like any other, and without
 * the caja's name on it the database would refuse the receipt.
 */
const tillNow = (author) => tillOf(author?.till || stationStamp());

/** The payment, spread over what they owe and what they are eating now. */
async function applyPayment({
  client, pricing, total, day, receiptRef, method, reference, note, setCycle = false,
}, author) {

  /*
   * When this payment sets the cycle, it has to set it *before* anything else
   * happens here.
   *
   * The fortnights this money is applied to are cut from the anchor, and every
   * invoice id ends in the start date of the period it belongs to. Re-anchoring
   * afterwards would leave the bills this very payment just wrote sitting on
   * dates that no period lands on any more — the same way moving a rancho's
   * cycle used to. So the new anchor is decided first and everything below is
   * built from it. It snaps back to the collection day the fortnight being
   * paid ended at (see `cycleFromPayment`).
   */
  // Read outside the transaction: a query cannot run inside one.
  const {
    payer, anchor, bills, rows, total: owedNow, charge,
  } = await payableFor(client, pricing, { day, setCycle });
  const extra = round2(total - owedNow);
  // Each bill once. Two rows for one bill would both be worked out from what
  // it held before the payment, and the second would overwrite the first.
  const listed = new Set();
  const targets = [
    ...rows,
    ...(extra > 0.005 ? aheadRows(payer, bills, pricing, { day, amount: extra }) : []),
  ].filter((row) => !listed.has(row.id) && listed.add(row.id));

  const clientRef = doc(db, 'clients', client.id);

  return runTransaction(db, async (tx) => {
    // Every read first — Firestore refuses a read after a write in the same
    // transaction.
    const read = [];
    for (const row of targets) {
      const ref = doc(db, 'invoices', row.id);
      const snap = await tx.get(ref);
      read.push({ ...row, ref, data: snap.exists() ? snap.data() : null });
    }

    let left = total;
    const applied = [];
    // The bills that exist because of this payment. Written on the receipt so
    // cancelling it can take back all it did, not only the money (see
    // `voidReceipt`).
    const created = [];
    let balanceAfter = 0;
    // The last day of food this payment leaves paid for. Stamped on the client
    // so the roster can answer "is this one up to date?" by reading one field,
    // instead of every screen re-deriving it from the invoice history.
    let paidThrough = client.paidThrough || null;
    // The end of a fortnight settled while its dates were still running —
    // their last one, paid on or after their last day. See `final` below.
    let finalPaid = null;

    for (const row of read) {
      // Each fortnight with its own price and its own plan — the one they
      // were on while they ate it (see `chargeOf`).
      const rowCharge = row.charge || charge;
      const draft = row.data
        || (row.period
          // With the meals the plan gives that period, as the billing scan
          // writes them. A bill written here said 0 — «Comidas de la quincena
          // 0» on the invoice, and that many fewer in the reports.
          ? {
            ...draftInvoice(row.as || payer, row.period, rowCharge, Number(rowCharge?.meals) || 0),
            issuedByName: author?.name || '',
          }
          : null);
      if (!draft) continue;

      const owed = round2((Number(draft.amount) || 0) - (Number(draft.paid) || 0));
      const take = left > 0.005 ? Math.min(left, Math.max(0, owed)) : 0;

      // A fortnight not served yet that this payment did not reach is left
      // alone: it is not a debt, and it is not billed.
      if (row.ahead && take <= 0.005) continue;

      if (take > 0.005) {
        left = round2(left - take);
        const paid = round2((Number(draft.paid) || 0) + take);
        const settled = paid >= (Number(draft.amount) || 0) - 0.005;
        // Owed today although its dates have not run out: the last fortnight
        // of somebody who is leaving, paid from their last day on. Said on
        // the payment, because the last day can be taken off afterwards —
        // they stayed — and the payment then reads exactly like the old
        // mistake of paying a fortnight before it was served. It was not:
        // js/lib/advance.js leaves a payment marked like this where it is.
        const final = !row.ahead && !isCharge(draft) && !!draft.periodEnd
          && String(draft.periodEnd) > day;
        const entry = {
          amount: take,
          method: method || 'cash',
          date: day,
          reference: reference || '',
          note: note || '',
          byName: author?.name || '',
          byUid: author?.uid || null,
          receiptId: receiptRef.id,
          at: new Date(),
          // Kept on a fortnight not served yet because nothing else was owed —
          // on purpose, not the old misplacement js/lib/advance.js looks for.
          ...(row.ahead ? { ahead: true } : {}),
          ...(final ? { final: true } : {}),
        };

        const record = {
          ...draft,
          paid,
          payments: [...paymentsOf(draft), entry],
          settled,
          status: settled ? 'paid' : 'due',
          ...(settled ? { paidAt: serverTimestamp() } : { paidAt: null }),
          updatedAt: serverTimestamp(),
          ...(row.data ? {} : { issuedAt: serverTimestamp() }),
        };
        tx.set(row.ref, record, { merge: true });
        if (!row.data) created.push(row.id);

        applied.push({
          invoiceId: row.id,
          // A bill from before dates were kept on every one — a debt typed by
          // hand years ago — has none to copy.
          periodStart: record.periodStart || '',
          periodEnd: record.periodEnd || '',
          // Stamped now so the receipt keeps saying what it paid for even if
          // the bill behind it is later removed.
          title: inSpanish(() => invoiceTitle(record)),
          kind: record.kind || 'period',
          amount: take,
          ...(row.ahead ? { ahead: true } : {}),
          ...(final ? { final: true } : {}),
        });
        if (final && settled) finalPaid = record.periodEnd;
        // Only a fortnight of food already served moves "paid up to". Settling
        // a hand-written debt says nothing about which fortnights are covered,
        // and money waiting on a fortnight still running is not one paid for.
        if (!row.ahead && !isCharge(record) && settled
          && (!paidThrough || record.periodEnd > paidThrough)) {
          paidThrough = record.periodEnd;
        }
        // What is left on a fortnight still running is not owed yet.
        if (!row.ahead) balanceAfter = round2(balanceAfter + Math.max(0, round2(record.amount - paid)));
      } else {
        // Served, owed, and not paid by this payment. A fortnight already
        // served is a debt whether or not anybody pressed a button to bill it,
        // so it is billed now, unpaid, and the receipt's "queda debiendo"
        // includes it — rather than the slip saying "al corriente" about food
        // still owed.
        if (!row.data) {
          tx.set(row.ref, {
            ...draft,
            settled: false,
            status: 'due',
            paidAt: null,
            issuedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          created.push(row.id);
        }
        balanceAfter = round2(balanceAfter + Math.max(0, owed));
      }
    }

    // Whatever found no fortnight to wait on is still money received.
    const unapplied = round2(left);

    const receipt = {
      clientId: client.id,
      clientName: client.name || '',
      farmId: client.farmId || '',
      farmName: client.farmName || '',
      locationName: client.locationName || '',
      amount: total,
      method: method || 'cash',
      reference: reference || '',
      note: note || '',
      date: day,
      applied,
      ...(unapplied > 0.005 ? { unapplied } : {}),
      balanceAfter,
      // How things stood before this payment, for the day it is cancelled: a
      // receipt cannot be rewritten later, so it carries this from the start.
      ...(created.length ? { created } : {}),
      paidThroughWas: client.paidThrough || '',
      ...(finalPaid ? { finalPaidWas: client.finalPaid || '' } : {}),
      ...(setCycle
        ? { setCycleTo: anchor, cycleWas: { anchor: client.cycleAnchor || '', setOn: client.cycleSetOn || '' } }
        : {}),
      takenByName: author?.name || '',
      takenByUid: author?.uid || null,
      ...tillNow(author),
      folio: folioFor(receiptRef.id, day),
      at: serverTimestamp(),
    };
    tx.set(receiptRef, receipt);

    // One write for whatever actually changed about this person.
    const patch = {};
    if (paidThrough && paidThrough !== (client.paidThrough || null)) patch.paidThrough = paidThrough;
    if (finalPaid && finalPaid !== (client.finalPaid || null)) patch.finalPaid = finalPaid;
    if (setCycle) {
      patch.cycleAnchor = anchor;
      // The day the cycle was fixed, and from which payment. Its absence is
      // how every screen knows a client is still on the rancho's inherited
      // default rather than on a cycle somebody confirmed.
      patch.cycleSetOn = day;
    }
    if (Object.keys(patch).length) {
      tx.update(clientRef, { ...patch, updatedAt: serverTimestamp() });
    }

    return { id: receiptRef.id, ...receipt, at: new Date() };
  });
}

/**
 * Keeps a payment that could not be applied — the money in, on its own.
 *
 * The receipt says who, how much, how and when, exactly as it was paid, and
 * holds all of it "a cuenta" (`unapplied`): nothing is moved on their bills,
 * so nothing can be moved wrongly. `held` marks it for the manager — the
 * counter's list and the receipt itself say so — with the reason, so it can
 * be looked at and put where it goes.
 *
 * One plain write, no reads, so it goes through where the transaction could
 * not: Firestore keeps it on this computer when there is no internet and
 * sends it when there is, and it needs none of the daily reading allowance.
 * Not waited on past a few seconds for the same reason — the person at the
 * counter is not kept standing while a write waits for the internet.
 */
async function keepPayment({
  client, total, day, receiptRef, method, reference, note,
}, author, error) {
  // A transaction that reached the server before the connection dropped may
  // have saved it already; one receipt per payment, never two.
  try {
    const already = await Promise.race([getDoc(receiptRef), wait(3000)]);
    if (already?.exists?.()) return { id: receiptRef.id, ...already.data() };
  } catch { /* not readable: write it */ }

  const receipt = {
    clientId: client?.id || '',
    clientName: client?.name || '',
    farmId: client?.farmId || '',
    farmName: client?.farmName || '',
    locationName: client?.locationName || '',
    amount: total,
    method: method || 'cash',
    reference: reference || '',
    note: note || '',
    date: day,
    applied: [],
    unapplied: total,
    balanceAfter: null,
    held: true,
    heldWhy: String(error?.code || error?.message || error || '').slice(0, 300),
    takenByName: author?.name || '',
    takenByUid: author?.uid || null,
    ...tillNow(author),
    folio: folioFor(receiptRef.id, day),
    at: serverTimestamp(),
  };
  await landed(setDoc(receiptRef, receipt));
  return { id: receiptRef.id, ...receipt, at: new Date() };
}

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * Waits for a write to reach the server, but not forever.
 *
 * Offline, Firestore keeps the write on this computer and sends it when the
 * internet is back, and its promise only settles then — a screen awaiting it
 * would spin until somebody reloaded. A refusal still comes back within the
 * wait; one that comes later must not surface as an unhandled error.
 */
async function landed(write, ms = 4000) {
  write.catch(() => {});
  await Promise.race([write, wait(ms)]);
}

/**
 * Cancels a whole payment — every fortnight it touched, in one go.
 *
 * This is the unit a mistake is actually made in. A cashier takes $280, and
 * that one act may settle two fortnights; undoing it invoice by invoice means
 * finding both, remembering there were two, and leaving two separate negative
 * receipts for what was one error. So the receipt is what gets cancelled, and
 * everything it paid for reopens together.
 *
 * The receipt handed over is not edited or deleted — a record of what happened
 * has to keep saying what happened, and it is the only copy the client holds.
 * Instead a second, negative receipt is written against it, the way a cash book
 * is corrected. Both stay visible to both sides, and the two cancel out.
 *
 * **Cancelling takes back everything the payment did, not only the money.**
 * Two things used to stay behind:
 *
 *   - the bills it wrote. $1,400 typed for $140 goes to the fortnights ahead,
 *     a bill for each; cancelled, those nine bills stayed, unpaid, and each
 *     became a debt the day its dates went by. A bill for food not served yet
 *     with nothing left on it is nobody's debt, so it goes with the payment;
 *   - the pay day it set. A payment taken with «fijar su quincena» moves the
 *     person's cycle; cancelled, the cycle stayed moved. The receipt now
 *     carries where the cycle was (`cycleWas`), and it goes back there —
 *     unless somebody has moved it again, or has paid or been billed on it
 *     since, in which case it is left alone and the screen says so
 *     (`cycleKept`).
 *
 * And "paid up to" never falls below where it stood before this payment
 * (`paidThroughWas`): what was paid before it still is.
 */
export async function voidReceipt(receipt, author, { date = '', note = '', respread = false } = {}) {
  if (!receipt?.id) throw new Error(t('Ese recibo ya no existe.'));
  if (Number(receipt.amount) < 0) throw new Error(t('Un recibo de cancelación no se puede cancelar.'));

  // One cancellation per receipt, whoever presses and however many times: the
  // id is the receipt's, so a second one finds the first already there. The
  // folio comes from a fresh id, or a cancellation on the day of the payment
  // would carry the payment's own folio.
  const counterRef = doc(db, 'receipts', `void_${receipt.id}`);
  const folioId = doc(collection(db, 'receipts')).id;
  const clientRef = receipt.clientId ? doc(db, 'clients', receipt.clientId) : null;
  // The bills this payment went to, as the receipt says — and any bill holding
  // a part of it now. Money that was paid onto a fortnight before it had been
  // served is moved to the fortnight it was really for (js/data/advance.js),
  // and the receipt, which nobody may rewrite, still names the first one.
  const all = receipt.clientId ? await billsOf(receipt.clientId) : [];
  const holding = all
    .filter((bill) => paymentsOf(bill).some((payment) => payment.receiptId === receipt.id))
    .map((bill) => bill.id);
  const paidOn = [...new Set([...(receipt.applied || []).map((row) => row.invoiceId), ...holding])];
  // And the ones it wrote without paying anything on them: fortnights already
  // served that it billed as it went.
  const created = Array.isArray(receipt.created) ? receipt.created : [];
  const targets = [...new Set([...paidOn, ...created])];
  // Somebody has paid since: the cycle this payment set is the one those
  // payments were taken on, and it is not this cancellation's to move. Later
  // by its day — or on the same day, by its moment; with no moment to compare,
  // a payment of the same day counts as later, which only means the pay day
  // is left for a person to look at.
  const moment = (value) => toDate(value)?.getTime?.() || 0;
  const mine = all.flatMap((bill) => paymentsOf(bill).filter((payment) => payment.receiptId === receipt.id));
  // When this payment was taken: as its entries on the bills say, or — kept
  // whole "a cuenta", with no bill holding any of it — as the receipt does.
  const stamps = mine.map((payment) => moment(payment.at)).filter(Boolean);
  const takenAt = stamps.length ? Math.min(...stamps) : (moment(receipt.at) || Infinity);
  const paidSince = all.some((bill) => paymentsOf(bill).some((payment) => {
    if (payment.receiptId === receipt.id) return false;
    const day = String(payment.date || '');
    if (day !== String(receipt.date || '')) return day > String(receipt.date || '');
    const at = moment(payment.at);
    return !at || !Number.isFinite(takenAt) || at >= takenAt;
  }));
  // …or billed since: a fortnight's bill written after this payment, and not
  // by it, was cut on the dates it set. Those dates are in use — taking them
  // back would leave that bill lying across two fortnights of the old ones.
  // Both moments are the server's — the receipt's and the bill's — so a
  // computer with its clock wrong does not change the answer; a receipt that
  // has not reached the server yet has none, and then nothing counts as later.
  const writtenAt = moment(receipt.at);
  const billedSince = !!writtenAt && all.some((bill) => !isCharge(bill)
    && !created.includes(bill.id) && !paidOn.includes(bill.id)
    && moment(bill.issuedAt) > writtenAt);
  const told = {};

  const result = await runTransaction(db, async (tx) => {
    // Every read before any write — Firestore refuses the other order.
    if ((await tx.get(counterRef)).exists()) throw new Error(t('Este pago ya estaba cancelado.'));
    const clientSnap = clientRef ? await tx.get(clientRef) : null;
    const rows = [];
    for (const invoiceId of targets) {
      const ref = doc(db, 'invoices', invoiceId);
      rows.push({ ref, snap: await tx.get(ref) });
    }

    const person = clientSnap?.exists() ? { ...clientSnap.data(), id: receipt.clientId } : null;
    const day = date || today();
    // Whether the cycle this payment set goes back with it: only while their
    // file still carries it exactly as this payment left it — the same day,
    // stamped on the day of this payment — and nobody has paid on it, or
    // been billed on it, since.
    const was = receipt.cycleWas;
    const setHere = !!receipt.setCycleTo && !!person && person.cycleAnchor === receipt.setCycleTo
      && (person.cycleSetOn || '') === (receipt.date || '');
    const undo = setHere && !!was && !paidSince && !billedSince;
    // Whether the receipt carries how things stood before it.
    const stamped = receipt.paidThroughWas !== undefined;
    // …and whether that moves any date: a payment can "set" the cycle to the
    // day it already had, and then only the mark that it was confirmed goes.
    const uncycle = undo && !!was.anchor && was.anchor !== receipt.setCycleTo;

    let removed = 0;
    let unfinal = false;
    const undone = [];
    const gone = [];
    // The earliest fortnight that stops being settled: everything from there
    // on is open again, so that is where "paid up to" has to fall back to.
    let reopened = null;

    for (const { ref, snap } of rows) {
      if (!snap.exists()) continue;
      const data = snap.data();

      const kept = paymentsOf(data).filter((payment) => payment.receiptId !== receipt.id);
      const dropped = paymentsOf(data).filter((payment) => payment.receiptId === receipt.id);
      const wrote = created.includes(snap.id);
      if (!dropped.length && !wrote) continue;

      const back = round2(dropped.reduce((sum, payment) => sum + (Number(payment.amount) || 0), 0));
      removed = round2(removed + back);

      const paid = round2(kept.reduce((sum, payment) => sum + (Number(payment.amount) || 0), 0));
      const settled = paid >= (Number(data.amount) || 0) - 0.005;

      // Nothing left on it and nobody has touched it: a bill like that goes
      // with the payment when it is for food not served yet — it is nobody's
      // debt — or when this payment wrote it on a cycle that is being undone,
      // and it sits on dates no fortnight of theirs will land on again.
      const bare = !isCharge(data) && !kept.length && !data.fromNotebook
        && !(Array.isArray(data.corrections) && data.corrections.length);
      // A bill from before dates were kept on every one has no end to judge
      // by: it is taken as served, and stays.
      const served = !data.periodEnd
        || isPayable({ start: data.periodStart, end: data.periodEnd }, person, today());
      // A receipt that says what it wrote (from version 86 on) takes only
      // those; an older one cannot say, so of the bills it paid, the ones for
      // food not served yet go — nothing else here writes such a bill.
      const leaves = bare && (stamped ? wrote && (!served || uncycle) : !served);
      // Their last fortnight, settled as they left: the mark on their file
      // goes with the payment that put it there.
      if (dropped.some((payment) => payment.final) && person?.finalPaid === data.periodEnd) unfinal = true;

      if (leaves) {
        tx.delete(ref);
        gone.push(snap.id);
      } else if (dropped.length) {
        tx.update(ref, {
          paid,
          payments: kept,
          settled,
          status: settled ? 'paid' : 'due',
          paidAt: settled ? data.paidAt || serverTimestamp() : null,
          updatedAt: serverTimestamp(),
        });
      }
      if (!dropped.length) continue;

      undone.push({
        invoiceId: snap.id,
        periodStart: data.periodStart,
        periodEnd: data.periodEnd,
        title: inSpanish(() => invoiceTitle({ ...data, id: snap.id })),
        kind: data.kind || 'period',
        amount: -back,
      });

      // Same reasoning in reverse: reopening a hand-written debt does not
      // un-pay any fortnight, so it must not walk "paid up to" backwards.
      if (!isCharge(data) && (leaves || !settled) && (!reopened || data.periodStart < reopened)) {
        reopened = data.periodStart;
      }
    }

    // A receipt from the notebook settled no invoice, so there is nothing to
    // give back — but it still has to be cancellable, or a wrong figure typed
    // in during the migration is stuck on the record forever.
    const historic = !paidOn.length;
    if (!removed && !historic) throw new Error(t('Este pago ya estaba cancelado.'));

    const patch = {};
    if (person) {
      const stood = person.paidThrough || '';
      let target = null;
      if (uncycle || (stamped && !paidSince)) {
        // Nobody has paid since, and the receipt says where "paid up to"
        // stood before it: exactly there. Working it out from the first bill
        // that reopens is a guess, and a wrong one when the cycle goes back
        // with the payment — that bill was cut from the cycle being undone,
        // the day before it is no boundary of the one they return to, and the
        // returning fortnights then read as half paid: a week of food that
        // was never asked for.
        target = receipt.paidThroughWas || '';
      } else if (reopened) {
        const before = addDays(reopened, -1);
        // Not below where it was before this payment: that much was paid already.
        const floor = receipt.paidThroughWas || '';
        target = floor && floor > before ? floor : before;
      }
      // Only ever back, never forward.
      if (target !== null && stood && stood > target) patch.paidThrough = target;
      if (unfinal) patch.finalPaid = receipt.finalPaidWas || '';
    }
    if (undo) {
      if (uncycle) patch.cycleAnchor = was.anchor;
      if ((person.cycleSetOn || '') !== (was.setOn || '')) patch.cycleSetOn = was.setOn || '';
    }
    if (clientRef && Object.keys(patch).length) {
      tx.update(clientRef, { ...patch, updatedAt: serverTimestamp() });
    }
    Object.assign(told, { person, uncycle });

    const counter = {
      clientId: receipt.clientId,
      clientName: receipt.clientName || '',
      farmId: receipt.farmId || '',
      farmName: receipt.farmName || '',
      locationName: receipt.locationName || '',
      // What came off the bills, and whatever was kept "a cuenta" with no
      // bill to come off — the whole of what the receipt took in.
      amount: -(round2(removed + (Number(receipt.unapplied) || 0)) || round2(receipt.amount)),
      method: receipt.method || 'cash',
      reference: '',
      note: note || `Cancelación del recibo ${receipt.folio || receipt.id}.`,
      date: day,
      applied: undone,
      balanceAfter: 0,
      reversalOf: receipt.id,
      reversalOfFolio: receipt.folio || '',
      // The first half of spreading a payment that had been kept whole
      // (`spreadHeld`): the same money is taken again straight after, so a
      // caja's corte does not count it as a payment cancelled.
      ...(respread ? { respread: true } : {}),
      takenByName: author?.name || '',
      takenByUid: author?.uid || null,
      // The till and the shift of the payment it cancels: that shift's report
      // is where a cancelled payment has to stop counting.
      ...tillOf(receipt),
      folio: folioFor(folioId, day),
      at: serverTimestamp(),
    };
    tx.set(counterRef, counter);

    return {
      id: counterRef.id,
      ...counter,
      undone,
      // For the screen: the bills that went with the payment, and what became
      // of the pay day it had set.
      removedBills: gone,
      cycleRestored: uncycle,
      // Set by this payment and still theirs, and not this cancellation's to
      // move: somebody has paid or been billed on it since, or the receipt is
      // from before receipts carried where the cycle was.
      cycleKept: setHere && !undo,
    };
  });

  // The pay day going back is a change to the person, and is said as one.
  if (told.uncycle && told.person) {
    logClientChanges(receipt.clientId, { cycleAnchor: receipt.cycleWas.anchor }, {
      prefix: `Al cancelar el recibo ${receipt.folio || receipt.id} · `,
      before: told.person,
      by: author?.name,
    });
  }
  return result;
}

/**
 * Puts a payment that was kept whole onto the fortnights it was for.
 *
 * A payment taken while the bills could not be read — no internet, a bad
 * record — went in entire, "a cuenta", so it was never lost. Its receipt
 * cannot be rewritten, so it is settled the way a cash book is: cancelled on
 * the day it was taken, and the same money taken again on that same day, this
 * time spread over what they owed then. The day's total does not move, and
 * the second receipt says which one it came from.
 */
export async function spreadHeld(receipt, client, pricing, author) {
  if (!receipt?.held) throw new Error(t('Este pago ya está repartido.'));
  if (!client?.id) throw new Error(t('No encontramos al cliente de este pago.'));
  const day = receipt.date || today();
  await voidReceipt(receipt, author, {
    date: day,
    note: `Se repartió en sus quincenas: el recibo ${receipt.folio || receipt.id} se volvió a registrar.`,
    respread: true,
  });
  return takePayment({
    client,
    pricing,
    amount: receipt.amount,
    method: receipt.method,
    reference: receipt.reference || '',
    note: [`Repartido del recibo ${receipt.folio || receipt.id}.`, receipt.note].filter(Boolean).join(' '),
    date: day,
    // Taken again as what it was: a payment a caja took stays on that caja's
    // shift — its cash is in that drawer — whoever spreads it afterwards.
  }, receipt.cajaId ? { ...author, till: tillOf(receipt) } : author);
}

/**
 * Removes one payment entry from one invoice.
 *
 * Only for a payment with no receipt behind it. Everything the counter takes
 * has one, and is cancelled whole through `voidReceipt`.
 *
 * The receipt that was handed over is not edited or deleted — a record of what
 * happened has to keep saying what happened. Instead a second, negative receipt
 * is written against it, the way a cash book is corrected. Both show in the
 * client's app, and the two cancel out.
 */
export async function reversePayment(id, index, author) {
  const ref = doc(db, 'invoices', id);
  const counterRef = doc(collection(db, 'receipts'));

  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error(t('La factura ya no existe.'));

    const data = snap.data();
    const clientRef = data.clientId ? doc(db, 'clients', data.clientId) : null;
    const clientSnap = clientRef ? await tx.get(clientRef) : null;
    const payments = [...paymentsOf(data)];
    const [removed] = payments.splice(index, 1);
    if (!removed) throw new Error(t('Ese pago ya no existe.'));

    const paid = round2(payments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0));
    const settled = paid >= (Number(data.amount) || 0) - 0.005;

    tx.update(ref, {
      paid, payments, settled,
      status: settled ? 'paid' : 'due',
      paidAt: settled ? data.paidAt || serverTimestamp() : null,
      updatedAt: serverTimestamp(),
    });

    // If this fortnight is no longer settled, the client is no longer paid up
    // through it — walk the marker back to the day before it started. A
    // hand-written debt is not a fortnight: reopening it un-pays no food.
    if (clientSnap?.exists() && !settled && !isCharge(data)) {
      const was = clientSnap.data().paidThrough || null;
      if (was && was >= data.periodEnd) {
        tx.update(clientRef, {
          paidThrough: addDays(data.periodStart, -1),
          updatedAt: serverTimestamp(),
        });
      }
    }

    const day = today();
    tx.set(counterRef, {
      clientId: data.clientId,
      clientName: data.clientName || '',
      farmId: data.farmId || '',
      farmName: data.farmName || '',
      locationName: data.locationName || '',
      amount: -round2(removed.amount),
      method: removed.method || 'cash',
      reference: '',
      note: 'Cancelación de un pago registrado por error.',
      date: day,
      applied: [{
        invoiceId: id,
        periodStart: data.periodStart,
        periodEnd: data.periodEnd,
        amount: -round2(removed.amount),
      }],
      balanceAfter: round2((Number(data.amount) || 0) - paid),
      reversalOf: removed.receiptId || null,
      takenByName: author?.name || '',
      takenByUid: author?.uid || null,
      folio: folioFor(counterRef.id, day),
      at: serverTimestamp(),
    });

    return { removed, paid };
  });
}

export async function updateInvoice(id, patch) {
  await updateDoc(doc(db, 'invoices', id), { ...patch, updatedAt: serverTimestamp() });
}

export const deleteInvoice = (id) => deleteDoc(doc(db, 'invoices', id));

/* --- Aggregation ----------------------------------------------------------- */

/** Totals for the billing dashboard. */
export function summarizeInvoices(invoices, day = today()) {
  let outstanding = 0, overdue = 0, overdueCount = 0, dueSoon = 0, billed = 0, collected = 0;

  for (const invoice of invoices) {
    const balance = balanceOf(invoice);
    billed += Number(invoice.amount) || 0;
    collected += Number(invoice.paid) || 0;
    if (balance <= 0.005) continue;

    outstanding += balance;
    if (invoiceStatus(invoice, day) === 'overdue') { overdue += balance; overdueCount += 1; }
    else dueSoon += balance;
  }

  return {
    outstanding: round2(outstanding),
    overdue: round2(overdue),
    overdueCount,
    dueSoon: round2(dueSoon),
    billed: round2(billed),
    collected: round2(collected),
  };
}

/** Groups outstanding invoices by farm — the admin's "who owes what" view. */
export function groupByClient(invoices) {
  const map = new Map();
  for (const invoice of invoices) {
    const entry = map.get(invoice.clientId)
      || { clientId: invoice.clientId, clientName: invoice.clientName, invoices: [], balance: 0 };
    entry.invoices.push(invoice);
    entry.balance = round2(entry.balance + balanceOf(invoice));
    map.set(invoice.clientId, entry);
  }
  return [...map.values()].sort((a, b) => b.balance - a.balance);
}

export { balanceOf, invoiceStatus, invoiceId };
