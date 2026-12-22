/**
 * The admin app's live data.
 *
 * Farms, clients, outstanding invoices, recent receipts and the message inbox
 * are needed by several screens at once — the roster, the notebook, the tab
 * badge, a client's file. Opening one listener per screen would mean several
 * copies of the same query and a visible reload on every navigation, so the
 * store keeps a single subscription for each and screens just read from it.
 *
 * Listeners live as long as the signed-in session, and are torn down on
 * sign-out so a second account never sees the previous one's data.
 */

import {
  watchClients, servingStatus, isServing, daysLeft, cycleIsSet,
  pauseAfterLastDay, statusDoubt, servingSince,
} from './clients.js';
import { watchFarms } from './farms.js';
import { watchPricing } from './pricing.js';
import { watchBusiness, DEFAULT_BUSINESS } from './business.js';
import { watchOutstanding, summarizeInvoices, groupByClient } from './invoices.js';
import { watchRecentReceipts, cancelledIds, RECENT_RECEIPTS } from './receipts.js';
import { watchConversations, totalUnread } from './chat.js';
import { pendingBilling } from './cycles.js';
import { watchSchedule, watchScheduleSince, runSchedule } from './schedule.js';
import { setClientLookup, forgetMovements } from './movements.js';
import { session } from './session.js';
import { forgetPeriods } from './reports.js';
import { today, addDays } from '../lib/dates.js';
import {
  summarize, periodOf, payDayAfter, isPayable, isOwed, round2, payingPeriod,
} from '../lib/billing.js';
import { DEFAULT_PRICING, chargeFor, tierFor } from '../lib/pricing.js';
import { clientsWithAdvance } from '../lib/advance.js';
import { clientsBy } from '../lib/schedule.js';

const state = {
  day: today(),
  // The price list starts at the defaults so the first render already quotes a
  // real number instead of $0 while the document loads.
  pricing: { ...DEFAULT_PRICING },
  // What goes at the top of a printed receipt. Defaults until the document
  // loads, so the first print of a session is never headerless.
  business: { ...DEFAULT_BUSINESS },
  farms: [],
  clients: [],
  outstanding: [],
  receipts: [],
  conversations: [],
  // The Programador's sets still to happen or waiting for somebody. Kept
  // apart from `errors`: before its rules are published the read is refused,
  // and that must not turn every other screen into an error card.
  schedule: [],
  // The last week of them and everything ahead, done or not: what Novedades
  // tells the kitchen ("Programado: Juan pasa a 2 comidas").
  scheduleRecent: [],
  scheduleError: null,
  loaded: {
    pricing: false, farms: false, clients: false,
    outstanding: false, receipts: false, conversations: false, schedule: false,
  },
  errors: {},
};

const subscribers = new Set();
let stops = [];
/**
 * This page is one of the store's cajas (js/caja/main.js).
 *
 * A caja is its cashier's hands and nothing else. It does not carry out the
 * Programador — a payment left for today would land on that caja's shift, with
 * no money in its drawer — nor pause anybody on its own; the office's and the
 * kitchen's computers do both, as they always have. And it does not read what
 * its account may not see — the message inbox — nor, until somebody opens the
 * libreta there, the six hundred most recent receipts that page is built
 * from (`wantRecentReceipts`).
 */
let till = false;
/** The caja's own listener on the recent receipts, once its libreta asked. */
let stopRecent = null;
/** …and that it was asked for: a store started again goes on reading them. */
let recentWanted = false;

export const store = state;

// Movimientos compares a client before and after a change: this is where the
// "before" comes from.
setClientLookup((id) => state.clients.find((client) => client.id === id) || null);

/**
 * Subscribe to any store change. Fires immediately with the current state.
 *
 * A first draw that throws is not left subscribed. The caller never receives
 * the function that would remove it, so it would be called — and would throw —
 * on every change from then on, for the life of the page.
 */
export function subscribe(fn) {
  subscribers.add(fn);
  try {
    fn(state);
  } catch (error) {
    subscribers.delete(fn);
    throw error;
  }
  return () => subscribers.delete(fn);
}

/*
 * Every listener hears every change, whatever happened to the one before it.
 * The loop used to stop at the first draw that threw: one screen tripping over
 * one odd record froze the tab badge, the dashboard and every screen opened
 * afterwards on what they had last painted, with nothing on the screen to say
 * so. The error still reaches the console.
 */
const emit = () => {
  for (const fn of [...subscribers]) {
    if (!subscribers.has(fn)) continue;
    try { fn(state); } catch (error) { console.error(error); }
  }
};

/*
 * The date moves on by itself. A kitchen computer is left on overnight with
 * the panel open, and everything worked out "for today" — who eats, what is
 * owed, which fortnight is running — has to be about the morning it is now,
 * not the one the page was opened on.
 */
function checkDay() {
  const now = today();
  if (now === state.day) return;
  state.day = now;
  forgetPendingBills();
  pauseFinished();
  runDue();
  emit();
}

/*
 * El Programador, carried out: every computer of the team runs the sets whose
 * day has come (see js/data/schedule.js). Once the clients, the farms and the
 * sets are all in — a change is worked out from what they are now.
 */
function runDue() {
  if (till) return;
  const { loaded } = state;
  if (!loaded.clients || !loaded.farms || !loaded.schedule || !loaded.pricing) return;
  runSchedule({
    sets: state.schedule, clients: state.clients, farms: state.farms, pricing: state.pricing,
    day: state.day, by: session.displayName || session.email || '',
  }).catch(() => {});
}

/*
 * "Hasta cuándo come", carried out: the morning after somebody's last day they
 * are put in pause (`pauseAfterLastDay`). Asked once per person per last day —
 * the write comes back through the same listener, by then as paused.
 *
 * Remembered by the day itself, not just by the person: somebody brought back
 * and given a new last day has to be paused again when that one goes by, also
 * on a computer that has stayed open since the first.
 *
 * A write that is refused — no permission, the day's allowance spent — is
 * tried again after a while and not at once: the refusal comes back through
 * this same listener, and answering it with another attempt is a loop.
 */
const pausing = new Map();        // client id → the last day it was done for
const PAUSE_AGAIN_AFTER = 5 * 60 * 1000;
function pauseFinished() {
  if (till) return;
  for (const client of state.clients) {
    if (client.status !== 'active' || !client.endsOn || client.endsOn >= state.day) continue;
    if (pausing.get(client.id) === client.endsOn) continue;
    const { id, endsOn } = client;
    pausing.set(id, endsOn);
    pauseAfterLastDay(client).catch(() => {
      setTimeout(() => { if (pausing.get(id) === endsOn) pausing.delete(id); }, PAUSE_AGAIN_AFTER);
    });
  }
}
if (typeof document !== 'undefined') {
  // Once a minute: the date, and anything the Programador could not do the
  // last time it tried (no internet) — it tries again by itself.
  setInterval(() => { checkDay(); runDue(); }, 60 * 1000);
  document.addEventListener('visibilitychange', checkDay);
}

/**
 * Records a listener's failure and stops waiting on it.
 *
 * Marking it loaded is the important half. Screens gate their skeletons on
 * `loaded`, so a listener that errors and never reports would leave the app
 * shimmering forever with nothing said — which is exactly the shape of failure
 * that is hardest to diagnose from the outside. Better to render, and render
 * the reason.
 */
const failed = (key) => (error) => {
  state.errors[key] = error;
  state.loaded[key] = true;
  emit();
};

/**
 * Alphabetical the way Spanish is: Álvaro with the A's and Ñ after N. The
 * database sorts by the bytes of the name, which puts every accented capital
 * and every name typed in lower case after Zoila — at the bottom of a farm's
 * list, where nobody looks for them.
 */
const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'es');

/** The first listener failure, if any — what the screens surface. */
export const firstError = () => {
  const [key] = Object.keys(state.errors);
  return key ? { key, error: state.errors[key] } : null;
};

/**
 * @param {object} [options]
 * @param {boolean} [options.till]  this page is a caja — see `till` above. Left
 *   out, the store starts again as what it already was: «Reintentar» on a
 *   screen's error card says nothing about which page this is, and on a caja
 *   it must not bring the office's reads — or its Programador — with it.
 */
export function startStore({ till: asTill } = {}) {
  const next = asTill === undefined ? till : !!asTill;
  // Started again as what it was: what its screens had asked for is read again.
  const again = asTill === undefined && next && recentWanted;
  stopStore();
  till = next;
  state.errors = {};
  if (till) {
    // Nothing to wait for: neither is read here.
    state.loaded.receipts = true;
    state.loaded.conversations = true;
  }

  stops = [
    // Not fatal if it fails: a receipt with the default header still prints,
    // and nothing else on the panel depends on it.
    watchBusiness((row) => { state.business = row; emit(); }, () => {}),

    watchPricing((pricing) => {
      state.pricing = pricing;
      state.loaded.pricing = true;
      emit();
    }, failed('pricing')),

    watchFarms((rows) => {
      state.farms = [...rows].sort(byName);
      state.loaded.farms = true;
      emit();
    }, failed('farms')),

    watchClients((rows) => {
      state.clients = [...rows].sort(byName);
      state.loaded.clients = true;
      // An answer about somebody's past (js/ui/status-review.js) changes which
      // fortnights the scan bills. It is written in a transaction, which this
      // listener hears of a moment after the sheet does — so the scan is
      // thrown away here, when the answer has really arrived, and not only
      // when the sheet closes. Nothing else about a client does this: a scan
      // on every payment would spend the day's reads.
      const answers = answersOf(state.clients);
      if (answersSeen !== null && answers !== answersSeen) forgetPendingBills();
      answersSeen = answers;
      pauseFinished();
      runDue();
      emit();
    }, failed('clients')),

    watchSchedule((rows) => {
      state.schedule = rows;
      state.loaded.schedule = true;
      state.scheduleError = null;
      runDue();
      emit();
    }, (error) => {
      state.scheduleError = error;
      state.loaded.schedule = true;
      emit();
    }),

    watchScheduleSince(addDays(today(), -7), (rows) => {
      state.scheduleRecent = rows;
      emit();
    }, () => {}),

    watchOutstanding((rows) => {
      state.outstanding = rows;
      state.loaded.outstanding = true;
      emit();
    }, failed('outstanding')),

    ...(till ? [] : [
      // Enough of the till to answer "when did this one last pay?" for everybody
      // on the notebook page, in one query instead of one per client.
      watchRecentReceipts((rows) => {
        state.receipts = rows;
        state.loaded.receipts = true;
        emit();
      }, failed('receipts')),

      watchConversations((rows) => {
        state.conversations = rows;
        state.loaded.conversations = true;
        emit();
      }, failed('conversations')),
    ]),
  ];
  if (again) wantRecentReceipts();
}

/**
 * The recent receipts, on a caja: asked for by its libreta the first time it
 * is opened, and kept from then on like everywhere else. A caja that only
 * ever charges never reads them. In the office this does nothing — they are
 * read from the start.
 */
export function wantRecentReceipts() {
  if (!till || stopRecent) return;
  recentWanted = true;
  // Being read from now: `loaded.receipts` says when they are in, so a page
  // that tells what somebody has paid can wait for them instead of saying
  // «Sin pagos registrados» about a person who paid yesterday.
  state.loaded.receipts = false;
  stopRecent = watchRecentReceipts((rows) => {
    state.receipts = rows;
    state.loaded.receipts = true;
    emit();
  }, failed('receipts'));
  stops.push(stopRecent);
}

export function stopStore() {
  for (const stop of stops) { try { stop(); } catch { /* already detached */ } }
  stops = [];
  stopRecent = null;
  recentWanted = false;
  till = false;
  // The scan belongs to the account that asked for it. Leaving it behind means
  // the next person to sign in gets the last one's bills — and, because a
  // finished scan never runs again on its own, gets them for good. The report's
  // periods are the same kind of borrowed answer.
  forgetPendingBills();
  answersSeen = null;
  forgetPeriods();
  forgetMovements();
  Object.assign(state, {
    pricing: { ...DEFAULT_PRICING },
    business: { ...DEFAULT_BUSINESS },
    farms: [], clients: [], outstanding: [], receipts: [], conversations: [],
    schedule: [], scheduleRecent: [], scheduleError: null,
    loaded: {
      pricing: false, farms: false, clients: false,
      outstanding: false, receipts: false, conversations: false, schedule: false,
    },
    errors: {},
  });
}

/* --- Derived views --------------------------------------------------------- */

export const farmById = (id) => state.farms.find((farm) => farm.id === id) || null;

export const clientById = (id) => state.clients.find((client) => client.id === id) || null;

/**
 * Everybody still being served today.
 *
 * `isServing`, not `status === 'active'`: somebody whose last day has passed
 * is finished, and the count, the libreta and the billing scan all have to
 * agree about that on the same morning without anybody flipping a switch.
 */
export const activeClients = () => state.clients.filter((client) => isServing(client, state.day));

/**
 * Everybody who will be served on a later day, as far as is known now: the
 * people as the Programador will have left them by that morning (`clientsBy`),
 * less whoever has had their last day by then. For today, and any day gone
 * by, it is who is being served today.
 *
 * What the count of the days ahead is made with (js/data/delivery-load.js).
 */
export const servedOn = (day) => (!day || day <= state.day
  ? activeClients()
  : clientsBy(day, state.clients, state.schedule, { farms: state.farms })
      .filter((client) => isServing(client, day)));

/** Everyone registered at one farm, alphabetical. */
export const clientsOfFarm = (farmId) =>
  state.clients.filter((client) => client.farmId === farmId);

/** Everyone standing at one location of one farm. */
export const clientsAtLocation = (farmId, locationId) =>
  state.clients.filter((client) => client.farmId === farmId && client.locationId === locationId);

/** Head-count and money for one farm, from data already in memory. */
export function farmStats(farmId) {
  const roster = clientsOfFarm(farmId);
  const active = roster.filter((client) => isServing(client, state.day));
  const balance = roster.reduce((sum, client) => sum + (billingFor(client)?.balance || 0), 0);
  return {
    total: roster.length,
    active: active.length,
    meals: active.reduce((sum, client) => sum + (Number(client.mealsPerDay) || 0), 0),
    balance: Math.round(balance * 100) / 100,
  };
}

/**
 * Unsettled bills for food already served, and hand-written debts: what is
 * owed today. A bill for the fortnight still running is not money anybody owes
 * yet — it is paid the day the fortnight ends — so it is left out of every
 * "por cobrar" the same way it is left out of each person's balance.
 */
const owedBills = () => state.outstanding.filter(
  (invoice) => isOwed(invoice, clientById(invoice.clientId), state.day));

export const moneyStats = () => summarizeInvoices(owedBills());

/** The same bills, for whoever adds them up another way (Reportes). */
export const owedInvoices = () => owedBills();

export const debtors = () => groupByClient(owedBills());

export const unreadCount = () => totalUnread(openThreads(), 'admin');

/**
 * The threads somebody can open: those of a client who exists.
 *
 * A file entered by mistake can be deleted, and if that person had written by
 * then, their thread stays behind with its "1 sin leer". The inbox is built
 * from the clients, so there was no row to open it from — and the badge on
 * Mensajes, and «1 mensaje sin leer» on Inicio, could never be cleared.
 */
export function openThreads() {
  if (!state.loaded.clients) return state.conversations;
  const here = new Set(state.clients.map((client) => client.id));
  return state.conversations.filter((row) => here.has(row.id));
}

/** Outstanding invoices for one client. */
export const invoicesFor = (clientId) =>
  state.outstanding.filter((invoice) => invoice.clientId === clientId);

/** Billing summary for one client, from data already in memory. */
export const billingFor = (client) =>
  (client ? summarize(client, invoicesFor(client.id)) : null);

/**
 * Everything the roster needs to say about one person, in one object.
 *
 * The screens used to each work this out again — one asking "does this client
 * owe money", another "is this one overdue", a third counting the same people
 * for a filter chip. Deriving it once means a row, its badge, its filter and
 * the count on that filter's chip can never disagree.
 *
 *   state   what to show and what to filter on, in one word
 *   owed    money outstanding right now
 *   behind  fortnights with an unpaid bill
 *   advance whether money sits on the fortnight still running — see below
 *   gaps    the things that stop this person being served or billed at all
 */
export function clientState(client) {
  const billing = billingFor(client);
  const period = periodOf(client);
  const paying = payingPeriod(client, servingSince(client), state.day);
  const paidThrough = client.paidThrough || null;
  const serving = servingStatus(client, state.day);
  /*
   * Money sitting on a fortnight before it was served.
   *
   * Nobody pays ahead here — every payment is for food already served — so
   * this is never somebody's choice: it is what the old way of taking money
   * left behind, when a payment with nothing billed to put it on went to the
   * fortnight just starting. It is flagged rather than shown as "paid", so it
   * gets moved to the fortnight it was really for (`fixAdvance`). Two ways to
   * see it: "paid up to" inside the fortnight still running, or a receipt
   * taken before the fortnight it went to had ended. Somebody who has stopped
   * coming can settle their last fortnight early; that is neither — and it
   * still is not when they then stay after all and the last day comes off
   * their file (`finalPaid`, written by the payment that settled it).
   */
  // …nor is it somebody whose pay day was moved after they paid: the new
  // fortnight then begins on days the old one had already covered — paid in
  // their time, behind us, not ahead. That read as «Pago por adelantado» with
  // nothing for «Revisar y corregir» to correct (`cycleSetOn` is the day the
  // pay day was last set).
  const advance = (!!paidThrough && paidThrough >= period.start
    && !isPayable(period, client, state.day)
    && client.finalPaid !== paidThrough
    && !(client.cycleSetOn && client.cycleSetOn > paidThrough))
    || aheadIds().has(client.id);

  // A gap is something that stops this person being served or billed. Not
  // having an email is neither — most workers do not have one the day they are
  // registered, and flagging every one of them would make the flag meaningless.
  const gaps = {
    noPlan: !tierFor(state.pricing, client.mealsPerDay),
    noPlace: !client.locationId,
    noAccess: !client.email,
  };

  return {
    client,
    billing,
    period,
    paidThrough,
    advance,
    owed: billing?.balance || 0,
    behind: billing?.outstanding?.length || 0,
    overdue: billing?.overdueCount || 0,
    gaps,
    hasGap: gaps.noPlan || gaps.noPlace,
    // The day they pay next, which is the first day of the fortnight after
    // the one they pay — not the invoice's due date, which adds the grace
    // days. For somebody who started with this fortnight already under way
    // that is the next one (`payingPeriod`): this one is not charged to them.
    payDay: payDayAfter(paying),
    paysRunning: paying.start === period.start,
    // Whether their fortnight is a day somebody confirmed, or still the
    // rancho's placeholder. The roster filters on it while the notebook is
    // being migrated across.
    cycleSet: cycleIsSet(client),
    serving,
    endsOn: client.endsOn || null,
    startsOn: client.startsOn || null,
    daysLeft: daysLeft(client, state.day),
    state: nameState(client, billing, advance, serving),
  };
}

/**
 * Clients with a receipt taken before the fortnight it went to had ended.
 *
 * Worked out once per change of receipts or clients rather than once per row:
 * the roster asks it for every person on every paint.
 */
let ahead = { receipts: null, clients: null, ids: new Set() };
function aheadIds() {
  if (ahead.receipts !== state.receipts || ahead.clients !== state.clients) {
    ahead = {
      receipts: state.receipts,
      clients: state.clients,
      ids: clientsWithAdvance(state.receipts, {
        cancelled: cancelledIds(state.receipts),
        clients: new Map(state.clients.map((client) => [client.id, client])),
      }),
    };
  }
  return ahead.ids;
}

/** Everybody with money sitting on a fortnight before it was served. */
export const withAdvance = () => state.clients.filter((client) => clientState(client).advance);

/**
 * One word for where this client stands, in the order the kitchen cares.
 *
 * Money first: somebody who left the service still owes what they owe, and a
 * roster that hides that behind "Inactivo" is how debts get written off by
 * accident.
 */
function nameState(client, billing, advance, serving) {
  if ((billing?.overdueCount || 0) > 0) return 'overdue';
  if ((billing?.balance || 0) > 0) return 'due';
  if (serving === 'inactive') return 'inactive';
  if (serving === 'paused') return 'paused';
  if (advance) return 'advance';
  return 'clear';
}

/** The whole roster, each with its derived state. Computed once per render. */
export const roster = () => state.clients.map(clientState);

/**
 * What one of this person's periods costs: their plan, scaled to how often
 * they pay, adjusted for the week they actually eat and the extra plates.
 */
export const periodPrice = (client) => chargeFor(client, state.pricing);

/** The period they are in right now. */
export const currentPeriodFor = (client) => periodOf(client);

/** Clients whose meals-per-day has no plan — they cannot be billed as they are. */
export const unpriced = () =>
  state.clients.filter((client) => servingStatus(client, state.day) !== 'inactive'
    && !tierFor(state.pricing, client.mealsPerDay));

export const conversationFor = (clientId) =>
  state.conversations.find((row) => row.id === clientId) || null;

/**
 * One client's payments, newest first, out of the recent till.
 *
 * Cancellations are resolved here rather than by each screen, because the two
 * screens that forgot to do it both ended up showing money the kitchen had
 * already taken back as if it were still paid. `standing` is what a payment
 * line should show: the ones that still count.
 */
export const receiptsFor = (clientId) =>
  state.receipts.filter((row) => row.clientId === clientId);

export function paymentsFor(clientId) {
  const voided = cancelledIds(state.receipts);
  return state.receipts.filter((row) => row.clientId === clientId
    && Number(row.amount) > 0
    && !voided.has(row.id));
}

/**
 * True when the till window is full, so "no payments here" might only mean
 * "none recently".
 *
 * The window is one query for the whole business. At a couple of hundred
 * clients paying every fortnight it does not reach back forever, and a screen
 * that prints "Sin pagos registrados" from an exhausted window is stating
 * something it does not know.
 */
export const tillIsWindowed = () => state.receipts.length >= RECENT_RECEIPTS;

/* --- The billing scan, once ------------------------------------------------
   `pendingBilling` reads every recent period of every client to find the ones
   that closed without a bill. At three hundred and fifty people with a few
   months of history behind them that is upwards of a thousand document reads,
   measured — and the roster used to start it again on *every* mount. Twenty
   visits to Clientes in a working day was the whole of Firestore's free daily
   allowance, and once it is gone nothing works: not the roster, not the
   dashboard, and not taking a payment, because a payment reads before it
   writes. The kitchen found that out at the counter with somebody's cash in
   their hand.

   So it is asked once, kept here, and thrown away only when something could
   have changed the answer — which is bills being issued, and nothing else. A
   reload asks again. */

let scan = { rows: [], total: 0, periods: 0, unpriced: [], skipped: {}, doubts: [] };
// Who has a first change of status with no word on what they were before it
// (`statusDoubt`), as one string to compare: it changes when somebody answers
// for one of them, or takes an answer back — and not when a client is added,
// renamed, paused or paid.
let answersSeen = null;
const answersOf = (clients) => clients.filter((client) => statusDoubt(client))
  .map((client) => client.id).sort().join('|');
let scanState = 'idle';     // idle | running | done
let scanRound = 0;          // which ask an answer belongs to

/** The last scan, or null while nobody has asked yet. */
export const pendingBills = () => (scanState === 'done' ? scan : null);

/**
 * Runs the scan if it has not run this session. Safe to call on every render:
 * the second call while one is in flight joins the first rather than starting
 * a second.
 */
export function ensurePendingBills() {
  if (scanState !== 'idle') return;
  if (!state.loaded.clients || !state.loaded.pricing) return;

  scanState = 'running';
  const round = scanRound;
  pendingBilling(state.clients, state.pricing, state.day)
    .then((found) => { if (round === scanRound) scan = found; })
    .catch(() => {
      if (round === scanRound) scan = { rows: [], total: 0, periods: 0, unpriced: [], skipped: {}, doubts: [] };
    })
    .finally(() => {
      // Forgotten while it ran — bills were issued meanwhile: this answer is
      // already stale, and the next look asks again.
      if (round !== scanRound) return;
      scanState = 'done';
      emit();
    });
}

/* --- Changes of status nobody is sure about ---------------------------------
   Billing asks whether a fortnight was somebody's by reading their record of
   pauses, and for the first change on a record it has to assume what they
   were before it (`onPlanOn`, `statusDoubt`). Where that assumption is moving
   money today — fortnights left out of the bills, or offered and billed that
   may not be theirs — it is put in front of somebody who knows, instead of
   being acted on in silence.

   Worked out by the scan itself (`doubtOf` in js/data/cycles.js), which has
   every recent bill in hand: from what is in memory here, a fortnight paid
   early looked like one never billed. So there is nothing to show until the
   scan has run, and nothing more to read when it has. */

/** The doubts worth asking about, each with what it is doing today. */
export function statusDoubts() {
  const found = pendingBills()?.doubts || [];
  return [...found].sort((a, b) => String(a.client.name || '')
    .localeCompare(String(b.client.name || ''), 'es'));
}

/**
 * A scan somebody has just run for themselves — before issuing, to be sure of
 * the list — kept as the answer, so nobody reads it all again.
 */
export function adoptPendingBills(found) {
  scanRound += 1;
  scan = found;
  scanState = 'done';
  emit();
}

/** Issuing bills is the one thing that makes the answer stale. */
export function forgetPendingBills() {
  scanRound += 1;
  scanState = 'idle';
  scan = { rows: [], total: 0, periods: 0, unpriced: [], skipped: {}, doubts: [] };
}

/* --- What was actually collected ------------------------------------------
   Money taken is a fact about receipts, not about invoices. The dashboard used
   to read "Cobrado" off `summarizeInvoices`, which sums the `paid` field of the
   bills that are *still unpaid* — a number that means "part-payments sitting on
   open accounts" and goes down when somebody finishes paying. Nobody wants that
   number, and it was under a label that promised a different one.

   **A day's takings are the receipts dated that day, added up, negatives and
   all.** The kitchen undoes a payment by writing a second, negative receipt
   against it rather than by editing the first, so the arithmetic of a cash book
   is already the arithmetic of this collection: a payment taken on Wednesday
   and given back on Saturday is $140 in on Wednesday and $140 out on Saturday.

   The alternative — striking both halves off the day the money first came in —
   sounds tidier and is worse in two ways. It rewrites a day that has already
   been read, closed and in one case printed; and it is not the rule the report
   screen can use, because that screen shows spans the till window does not
   reach and would have no way of knowing a cancellation existed. One rule, so
   Inicio and the report can never quote different numbers for the same day.

   Lists are a different question and keep a different rule: `paymentsFor` still
   hides a cancelled payment, because "when did this person last pay?" must not
   answer with a payment that was undone. */

/** Everything taken on one day, less anything given back that day. */
export function collectedOn(day = today()) {
  return round2(state.receipts
    .filter((row) => row.date === day)
    .reduce((sum, row) => sum + (Number(row.amount) || 0), 0));
}

/**
 * The last `days` days of takings, oldest first, one entry per day including
 * the empty ones — a chart with the quiet days missing is a chart that lies
 * about the rhythm of a business that only collects twice a week.
 */
export function dailyCollections(days = 14, from = today()) {
  const byDay = new Map();
  const paidOn = new Map();
  for (const row of state.receipts) {
    if (!row.date) continue;
    byDay.set(row.date, (byDay.get(row.date) || 0) + (Number(row.amount) || 0));
    // The count is payments, not movements: a cancellation is not somebody
    // walking up to the counter, and counting it as one would overstate how
    // busy the day was.
    if (Number(row.amount) > 0) paidOn.set(row.date, (paidOn.get(row.date) || 0) + 1);
  }

  return Array.from({ length: days }, (unused, i) => {
    const day = addDays(from, i - (days - 1));
    return { day, amount: round2(byDay.get(day) || 0), count: paidOn.get(day) || 0 };
  });
}

/**
 * What `printReceipt` needs: the store's header.
 *
 * It used to add the client's next collection day, the one live figure on an
 * otherwise frozen slip. It is not printed any more — a date on a receipt read
 * as what the money had paid up to, and nothing here is ever paid ahead — so
 * the header is all that is left. Kept as a function so every place that
 * prints keeps asking the same question in the same way.
 */
export function printContext() {
  return { business: state.business };
}

/** True once the screens have enough to render without skeletons. */
export const isReady = () => state.loaded.farms && state.loaded.clients;

/** Resolves once the farms and the people have loaded — or failed to. */
export function whenReady() {
  if (isReady()) return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const stop = subscribe(() => {
      if (done || !isReady()) return;
      done = true;
      queueMicrotask(() => stop());
      resolve();
    });
  });
}
