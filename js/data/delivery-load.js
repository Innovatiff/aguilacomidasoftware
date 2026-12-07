/**
 * What each stop gets today, published for the drivers.
 *
 * A delivery phone cannot read the clients — that is the wall between it and
 * the office — so it cannot count for itself how many bags go to Casa 3. The
 * computers that *can* read them do the counting: the panel and the kitchen's
 * own, from the very list the libreta is packed from (`stopLoads`), and they
 * leave the answer where the phones may look (`deliveryDays`).
 *
 * With the count goes what the office wrote down for the people of each stop
 * — the «Notas» of their file — for the same reason: the driver is shown it
 * at that door, and has no other way to read it.
 *
 * It needs nobody to press anything. Whichever of the team's computers is
 * open keeps the day's count up to date: somebody is added at seven, a house
 * cancels at eight, and the driver's list says so a few seconds later. Every
 * computer works out the same numbers from the same data, so they do not
 * argue: the count is written only when what is published differs from it.
 *
 * And it gets out of the way. Until the delivery rules are published in
 * Firebase the database refuses this collection; the publisher takes that
 * for what it is — "not yet" — and stops, with nothing on anybody's screen.
 */

import { store, subscribe, activeClients, isReady } from './store.js';
import { watchPacking } from './packing.js';
import { watchDay, publishLoad } from './delivery.js';
import { stopLoads, sameLoad, sameNotes } from '../lib/route.js';

/** A burst of changes — a set of El Programador, a farm moved — is one write. */
const WAIT = 4000;
/** A write that failed for want of signal is tried again by itself. */
const AGAIN = 60 * 1000;

/**
 * Starts keeping today's count published.
 *
 * @param {Function} by  () => the name to put on a count
 * @returns {Function}   the way to stop
 */
export function startLoadPublisher(by = () => '') {
  let alive = true;
  let setup = null;              // config/packing, once it is in
  let day = store.day;
  let timer = null;
  const days = new Map();        // lineId → { stop, doc, known }
  const busy = new Set();        // lineIds with a write on its way

  /** Refused: the rules are not published. Nothing here will work until they are. */
  function giveUp() {
    alive = false;
    clearTimeout(timer);
    for (const one of days.values()) { try { one.stop(); } catch { /* already detached */ } }
    days.clear();
    stopStore();
    stopSetup();
  }

  const refused = (error) => error?.code === 'permission-denied';

  function listen(lineId) {
    const entry = { stop: () => {}, doc: null, known: false };
    days.set(lineId, entry);
    entry.stop = watchDay(day, lineId, (found) => {
      entry.doc = found;
      entry.known = true;
      soon();
    }, (error) => { if (refused(error)) giveUp(); });
  }

  function publish() {
    if (!alive || !setup || !isReady()) return;

    // A new morning: yesterday's records are closed, today's are opened.
    if (store.day !== day) {
      day = store.day;
      for (const one of days.values()) { try { one.stop(); } catch { /* already detached */ } }
      days.clear();
    }
    const lines = setup.lines || [];
    for (const line of lines) if (!days.has(line.id)) listen(line.id);

    const clients = activeClients();
    for (const line of lines) {
      const entry = days.get(line.id);
      // Not until what is published is known: writing blind would write on
      // every start of every computer.
      if (!entry?.known || busy.has(line.id)) continue;
      // A delivery that is over stays as it was delivered: somebody signed up
      // in the afternoon was not on the van.
      if (entry.doc?.finishedAt) continue;

      let count;
      try {
        count = stopLoads({ line, lines, farms: store.farms, clients, day });
      } catch (error) {
        // One odd record must not stop the other libreta's count.
        console.error(error);
        continue;
      }
      const had = entry.doc?.load;
      if (had && typeof had === 'object' && sameLoad(count.load, had)
        // A note written at the counter at ten reaches the van at ten.
        && sameNotes(count.notes, entry.doc.notes)
        && (entry.doc.lineName || '') === (line.name || '')) continue;

      busy.add(line.id);
      publishLoad(day, line, count, by() || '')
        .then(() => { busy.delete(line.id); }, (error) => {
          busy.delete(line.id);
          if (refused(error)) giveUp(); else again();
        });
    }
  }

  function soon() {
    if (!alive) return;
    clearTimeout(timer);
    timer = setTimeout(publish, WAIT);
  }

  function again() {
    if (!alive) return;
    clearTimeout(timer);
    timer = setTimeout(publish, AGAIN);
  }

  const stopStore = subscribe(soon);
  const stopSetup = watchPacking((found) => { setup = found; soon(); }, () => {});

  return () => {
    if (!alive) return;
    giveUp();
  };
}
