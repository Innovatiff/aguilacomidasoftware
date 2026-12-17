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
 *
 * **The days ahead.** With today's count it keeps one more thing published
 * for each libreta: the totals of the week that follows (`loadsAhead`). A
 * kitchen that serves Monday to Saturday carries nothing on a Sunday, and a
 * phone that was only ever told about today could say no more than "0 paradas
 * hoy" — which reads as a broken app, not as a day off. Told about the week,
 * it says that nothing goes out today and what goes out on Monday; and it can
 * say so on a Sunday when no computer of the kitchen is opened at all, because
 * Saturday's computers wrote it. It is made with the people as they will be
 * that day — whoever has their last day before it left out, and what the
 * Programador holds for the days in between carried out (`servedOn`). This
 * part is a courtesy and is treated as one: whatever goes wrong with it, the
 * count of today is not touched.
 */

import {
  store, subscribe, activeClients, servedOn, isReady,
} from './store.js';
import { watchPacking } from './packing.js';
import {
  watchDay, publishLoad, watchAhead, publishAhead,
} from './delivery.js';
import {
  stopLoads, sameLoad, sameNotes, loadsAhead, sameAhead, sameUnplaced,
} from '../lib/route.js';
import { unplacedOn } from '../lib/packing.js';

/** A burst of changes — a set of El Programador, a farm moved — is one write. */
const WAIT = 4000;
/** A write that failed for want of signal is tried again by itself. */
const AGAIN = 60 * 1000;
/** A libreta's week is written from one computer at most this many times in this long (see `weekRest`). */
const WEEK_MOST = 6;
const WEEK_WINDOW = 10 * 60 * 1000;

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
  const aheads = new Map();      // lineId → { stop, doc, known }: the days ahead, as published
  const sending = new Set();     // lineIds with their days ahead on their way
  let foreseen = null;           // the days ahead as last worked out, and what from
  const wrote = new Map();       // lineId → when this computer wrote that libreta's week, lately
  let weekTimer = null;

  /** Refused: the rules are not published. Nothing here will work until they are. */
  function giveUp() {
    alive = false;
    clearTimeout(timer);
    for (const one of days.values()) { try { one.stop(); } catch { /* already detached */ } }
    days.clear();
    for (const one of aheads.values()) { try { one.stop(); } catch { /* already detached */ } }
    aheads.clear();
    clearTimeout(weekTimer);
    stopStore();
    stopSetup();
  }

  const refused = (error) => error?.code === 'permission-denied';

  function listen(lineId) {
    const entry = { stop: () => {}, doc: null, known: false };
    days.set(lineId, entry);
    entry.stop = watchDay(day, lineId, (found, fresh) => {
      entry.doc = found;
      // Known once the database itself has said it. What this computer
      // remembers is not that: started with no internet, it remembers
      // "nothing published yet" and would write its own count — made from
      // people it also only remembers — over the real one.
      entry.known = fresh;
      soon();
    }, (error) => { if (refused(error)) giveUp(); }, { fresh: true });
  }

  function publish() {
    if (!alive || !setup || !isReady()) return;
    // A list that could not be read is an empty list, and a count made from
    // it says nobody eats today — on every driver's phone, over the count of
    // a computer that reads fine. This one stays out of it.
    if (store.errors.clients || store.errors.farms) return;

    // A new morning: yesterday's records are closed, today's are opened.
    if (store.day !== day) {
      day = store.day;
      for (const one of days.values()) { try { one.stop(); } catch { /* already detached */ } }
      days.clear();
    }
    const lines = setup.lines || [];
    for (const line of lines) if (!days.has(line.id)) listen(line.id);

    const clients = activeClients();
    // Who has food today and is in no libreta: packed by nobody, on no van's
    // list. The kitchen's own screens say it; told to the vans too, with each
    // libreta's count, it is said once more before anybody drives off.
    let adrift = [];
    try { adrift = unplacedOn({ lines, farms: store.farms, clients, day }); } catch (error) { console.error(error); }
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
        && sameUnplaced(adrift, entry.doc.unplaced)
        && (entry.doc.lineName || '') === (line.name || '')) continue;

      busy.add(line.id);
      publishLoad(day, line, { ...count, unplaced: adrift }, by() || '')
        .then(() => { busy.delete(line.id); }, (error) => {
          busy.delete(line.id);
          if (refused(error)) giveUp(); else again();
        });
    }

    // And the week that follows — after today's count, and never in its way.
    try { publishWeek(lines); } catch (error) { console.error(error); }
  }

  /* --- The days ahead --------------------------------------------------------- */

  function listenAhead(lineId) {
    const entry = { stop: () => {}, doc: null, known: false };
    aheads.set(lineId, entry);
    entry.stop = watchAhead(lineId, (found, fresh) => {
      entry.doc = found;
      entry.known = fresh;      // as with today's count: only on the database's own word
      soon();
    // Not being told what is published is no reason to stop today's count:
    // this libreta's week simply is not written from here.
    }, () => { entry.known = false; }, { fresh: true });
  }

  /**
   * Each libreta's week, worked out again only when something it is made of
   * has changed — the people, the Programador, the farms, the libretas, the
   * day. Every change of any of them arrives as a new list, so comparing the
   * lists themselves is enough.
   */
  function foresee(lines) {
    const from = [store.clients, store.schedule, store.farms, setup, day];
    if (foreseen && from.every((one, i) => one === foreseen.from[i])) return foreseen.byLine;
    const rosters = new Map();
    const rosterOn = (on) => {
      if (!rosters.has(on)) rosters.set(on, servedOn(on));
      return rosters.get(on);
    };
    const byLine = new Map();
    for (const line of lines) {
      try {
        byLine.set(line.id, loadsAhead({
          line, lines, farms: store.farms, rosterOn, from: day,
        }));
      } catch (error) {
        // One odd record must not stop the other libreta's week.
        console.error(error);
      }
    }
    foreseen = { from, byLine };
    return byLine;
  }

  /**
   * How long before this computer may write a libreta's week again: 0 for now.
   *
   * Today's count is one record a day, so two computers that disagree about
   * something never meet for long. The week is one record for every day —
   * and two that keep disagreeing would write it over each other every few
   * seconds, for ever, each write read by every phone: the database's daily
   * allowance, gone by noon. So however things stand, a libreta's week is
   * written from here a handful of times in ten minutes and no more. Nothing
   * in a working kitchen comes near that; it is there for the day something
   * is wrong.
   */
  function weekRest(lineId) {
    const at = Date.now();
    const lately = (wrote.get(lineId) || []).filter((when) => at - when < WEEK_WINDOW);
    wrote.set(lineId, lately);
    if (lately.length >= WEEK_MOST) return lately[0] + WEEK_WINDOW - at;
    lately.push(at);
    return 0;
  }

  function publishWeek(lines) {
    // The Programador's sets change the days to come: not before they are in.
    if (!store.loaded.schedule) return;
    const byLine = foresee(lines);
    for (const line of lines) {
      if (!aheads.has(line.id)) listenAhead(line.id);
      const entry = aheads.get(line.id);
      const week = byLine.get(line.id);
      if (!entry.known || !week || sending.has(line.id)) continue;
      const had = entry.doc;
      if (had && had.from === day && sameAhead(week, had.days)
        && (had.lineName || '') === (line.name || '')) continue;
      // Worked out on a later day than this computer believes it is — its
      // clock is behind, or it is the hour between two midnights: the later
      // day's word stands. Writing "yesterday" back over it is how two
      // computers with two dates would take turns at this record all night.
      if (had && typeof had.from === 'string' && had.from > day) continue;
      const rest = weekRest(line.id);
      if (rest > 0) {
        clearTimeout(weekTimer);
        weekTimer = setTimeout(soon, rest + 250);
        continue;
      }
      sending.add(line.id);
      const sent = () => { sending.delete(line.id); };
      // Refused or lost, it is tried again at the next change: nothing waits on it.
      publishAhead(line, { from: day, days: week }, by() || '').then(sent, sent);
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
