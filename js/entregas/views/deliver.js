/**
 * «Entregar» — the map, and one thing to do under it.
 *
 * The top of the screen is the road: the streets, the line to drive, every
 * stop of the libreta with its number, and the van where the phone says it
 * is. The bottom is the stop in hand: which house, what to leave at its door
 * — the bags, as the kitchen counted them this morning — what the office and
 * the other drivers wrote down about it, and one big button: «Confirmar
 * entrega». Pressing it writes the stop down with the time and where the
 * phone was, and the next stop comes up by itself.
 *
 * That is the whole of it on purpose. Somebody driving looks at this for a
 * second at a time; everything that is not the next door — the list of every
 * stop, a stop taken out of order, a house nobody had on the list — is one
 * tap away, behind the button at the top.
 *
 * The point matters more than anything else here. The addresses out there do
 * not go into a map; a pin taken at the door does. A stop nobody has stood at
 * yet says so, and whoever arrives there first saves it.
 *
 * **The line on the map is where a van has been.** Nobody is asked for
 * directions: the first time a stretch is driven the map shows a dotted guide
 * to the next door, the phone keeps the trail of the way it came (trail.js),
 * and from then on that trail is the road drawn there — the farm's own lane
 * included, which no map has.
 *
 * **Unless the kitchen has a key with a map provider** (js/data/maps.js).
 * Then a stretch no van has driven yet is asked for — the whole day's drive
 * in one question, once, kept on this phone — and drawn from the first
 * morning; and the streets can be swapped for the view from above. A road a
 * van drove still comes first: it is the one with the farm's lane in it.
 * A drive that comes back with a stretch missing, or does not come back
 * because of one place the provider cannot reach, is asked for again in
 * pieces until only that one stretch is without a road. And a van that is
 * not on the road to the stop in hand — it left from somewhere else, took
 * another way, or was sent to a stop out of its turn — has the road asked
 * for from where it is.
 *
 * **Where the map looks.** It opens on the van and the stop in hand, framed
 * together: that is the question a driver has standing at the kitchen, or at
 * a door just handed over — where is the next one. Once the van is moving
 * the map goes onto the van and stays on it, close in, the streets sliding
 * under it, as the map of any car does; and at the next door confirmed it
 * shows the way to the one after. A hand on the map leaves it where the hand
 * put it, and «Centrar» puts it back on the van.
 *
 * **Which way is up.** On a phone that can draw it (map.js decides), the map
 * on the van faces the way the van is going and leans back, the road ahead
 * filling the screen; framed, it is north up and seen from above. The compass
 * says where north is, and pressed it keeps north up while driving too — for
 * whoever reads a map better that way — until it is pressed again. On any
 * other phone north is always up and there is no compass to press.
 *
 * With no signal it still works: the roads already learned are on the phone,
 * the squares of map already seen are kept (sw.js), and a stop marked stays
 * on the phone until it can go up.
 */

import { h, mount } from '../../lib/dom.js';
import { icon } from '../../lib/icons.js';
import { button, asyncButton, alert, badge, textarea } from '../../ui/kit.js';
import { sheet, confirm, toastOk, toastBad } from '../../ui/overlay.js';
import { frame, barButton, goBack, calm } from '../frame.js';
import {
  live, subscribe, isReady, lineById, watchLine, dayStops, carrying, sumLoad,
  deliveryRulesMissing, notesRulesMissing, kitchenPoint, routeOf, dayOff,
} from '../state.js';
import { me, canRoute, author } from '../session.js';
import {
  saveStopPoint, addOtherStop, stopTitle, unplacedWords,
} from '../actions.js';
import { followGps, gpsMessage } from '../gps.js';
import { keepAwake } from '../awake.js';
import { createMap } from '../map.js';
import { createTrail } from '../trail.js';
import {
  startDelivery, markDelivered, unmarkDelivered, finishDelivery, savePlaceNote, saveRoadLeg,
} from '../../data/delivery.js';
import { errorText, saved } from '../../firebase.js';
import {
  directionsUrl, appleDirectionsUrl, straight, bearing, alongPath, driveChain, knownLegs, checkedLeg, legId, distanceWords, isPoint,
  unplacedOf, DETOUR, ROAD_SPEED, NOTE_MAX,
} from '../../lib/route.js';
import { isApple } from '../device.js';
import { driveWords, nextDeliveryWords } from '../../ui/route-plan.js';
import {
  roadBetween, roadTried, askRoute, askDrive, asksLeft,
} from '../../data/map-provider.js';
import { imageryTiles } from '../../lib/esri.js';
import { choice, setChoice } from '../local.js';
import { formatTime, formatDayShort, dayOf } from '../../lib/dates.js';
import { t } from '../../lib/i18n.js';

/** Metres. Within this of the saved point the van is at the stop. */
const HERE = 45;
/** Past this from the road it is shown, the van has taken another one. */
const OFF_ROAD = 220;
/** Within this of the kitchen's point, the van is at the kitchen. */
const AT_KITCHEN = 70;
/** Confirming a stop from further than this is asked about: usually the wrong row. */
const FAR = 400;
/** Away from the kitchen by this much, the delivery has started. */
const LEFT_KITCHEN = 300;
/**
 * After a stop is confirmed the button rests this long. The next stop comes
 * up under the same thumb, and a second tap meant for the first would
 * otherwise confirm a house nobody has been to.
 */
const REST = 1300;
/** Metres a second. At this pace or more the van is being driven: the map goes onto it. */
const DRIVING = 2.5;
/** Closer to the stop than this, nobody needs to be shown the way. */
const NEARLY_THERE = 200;
/** The road from where the van is: asked for no more often than this… */
const FROM_HERE_EVERY = 60 * 1000;
/** …no more times than this for one stop… */
const FROM_HERE_MOST = 6;
/** …and never with the day's last questions, which are for the day's drive. */
const FROM_HERE_KEEPS = 10;
/** The day's drive could not be asked for: tried again after this long, and three times as long after each failure. */
const ROADS_AGAIN = 5 * 60 * 1000;
const ROADS_AGAIN_MOST = 60 * 60 * 1000;
/** …and so it is once it is this far from where it stood when the map last showed the way to a stop. */
const PULLED_AWAY = 40;
/** On the open road the map stands back a little; in a yard, or coming up to a door, it comes in close. */
const ZOOM_ROAD = 16;
const ZOOM_CLOSE = 17;

/** "3 bolsas · 10 personas · 14 comidas". */
function loadWords(load) {
  if (!load) return '';
  return [
    load.bags === 1 ? t('1 bolsa') : t('{n} bolsas', { n: load.bags }),
    load.people === 1 ? t('1 persona') : t('{n} personas', { n: load.people }),
    load.plates === 1 ? t('1 comida') : t('{n} comidas', { n: load.plates }),
  ].join(' · ');
}

/** What the office wrote for the people of a stop, one line a person. */
const officeLines = (stop) => (stop.office || []).map((one) => h('span.ent-onote__line',
  one.name ? h('strong', `${one.name}: `) : null,
  one.text || '',
  one.today ? h('span.ent-onote__today', `${one.text ? ' · ' : ''}${t('Hoy: {note}', { note: one.today })}`) : null));

/** @param {object} params `{ lineId }` */
export function viewDeliver({ lineId }) {
  watchLine(lineId);
  const line = () => lineById(lineId) || { id: lineId, name: '' };
  const who = () => ({ name: me.name, packerId: me.courier?.packerId || '' });
  /** A day nothing goes out, in words — with the day something does, when the kitchen has said. */
  const restWords = () => {
    const { next } = dayOff(lineId);
    return next
      ? `${t('Hoy esta libreta no lleva pedidos.')} ${nextDeliveryWords(next.day, live.day)}.`
      : t('Hoy esta libreta no lleva pedidos.');
  };

  /* --- What is on the screen for as long as it is open ----------------------------- */

  const mapHost = h('div.ent-nav__map');
  const gpsPill = h('button.ent-nav__gps', { type: 'button', hidden: true });
  // Back onto the van, after the map was moved by hand or the whole way was asked for.
  const locate = h('button.ent-nav__locate', { type: 'button', hidden: true, title: t('Volver a mi ubicación') },
    icon('navigate'), h('span', t('Centrar')));
  // …and, while the map is on the van, the way to the stop in hand, whole.
  const whole = h('button.ent-nav__whole', {
    type: 'button', hidden: true, 'aria-label': t('Ver el camino hasta la parada'), title: t('Ver el camino hasta la parada'),
  }, icon('route'));
  // Streets, or the view from above — there only when the kitchen has a key for it.
  const layers = h('button.ent-nav__layers', { type: 'button', hidden: true });
  // Where north is, on the map that turns — and, pressed, north up or facing the way the van goes.
  const needle = h('span.ent-nav__needle', { 'aria-hidden': 'true' });
  needle.innerHTML = '<svg viewBox="0 0 24 24"><path class="ent-nav__n" d="M12 2.5 16.4 12H7.6z"/><path class="ent-nav__s" d="M12 21.5 7.6 12h8.8z"/></svg>';
  const north = h('button.ent-nav__north', { type: 'button', hidden: true }, needle);
  // Stops still to do that nobody has saved a point for: they are on the list and not on the map, and the map says so.
  const unpinned = h('button.ent-nav__unpinned', { type: 'button', hidden: true });
  const panel = h('div.ent-nav__panel');
  const root = h('div.ent-nav', h('div.ent-nav__mapwrap', mapHost, layers, north, unpinned, gpsPill, locate, whole), panel);

  frame({
    title: t('Entregar'),
    subtitle: line().name,
    back: true,
    actions: [barButton('list', { label: t('Todas las paradas'), text: t('Paradas'), onClick: () => openList() })],
    body: root,
  });

  // While this screen is open, messages come up over the map, not over the button.
  document.body.classList.add('ent-mapping');

  // Where the map looks: 'both' — the van and the stop in hand, framed · 'drive' — on
  // the van, moving with it · 'free' — wherever a hand left it.
  let view = 'both';
  let engine = 'wait';        // which map is on the screen (map.js): only 'gl' turns
  let turned = false;         // it is facing somewhere other than north, or leaning
  let held = false;           // 'both' because somebody asked to see the whole way: it stays until they centre again
  let restAt = null;          // where the van stood when the map last turned to a stop: pulling away from there is driving
  let pace = 0;               // metres a second, as well as the phone can tell
  let paceFrom = null;        // the reading the pace is being measured from
  let course = null;          // the way the van is going, degrees from north
  let courseFrom = null;      // the reading that was last measured from
  let movedAt = 0;            // when it was last seen moving
  let slowSince = 0;          // since when it has been going slowly — 0 while it is not
  let drawnAt = null;         // where the van was last drawn
  let driveZoom = ZOOM_CLOSE;
  let stillTimer = null;      // no reading for a while: the van is taken to be standing
  let picked = '';            // a stop chosen out of its order
  let fix = null;             // where the phone last said it was
  let gpsProblem = null;
  let framedAt = null;        // where the van was when the map last moved to it
  let framedFor = '';         // …and for which stop
  let lastDone = null;        // { key, title } — the stop just confirmed, for «Deshacer»
  let undoTimer = null;
  let started = '';           // the day this phone already said "the van has left" for
  let listDraw = null;        // the open list, to keep it in step with what arrives
  let restUntil = 0;          // the big button does not answer before this
  let restTimer = null;
  let shownFor = null;        // the stop the panel last showed: another one comes in, it is not just there
  let swapTimer = null;
  let alive = true;
  const trail = createTrail();    // where the van has been since the last place it stopped at

  const map = createMap(mapHost, {
    center: kitchenPoint(),
    // The office's switch: the map with north up, on every phone (panel → Entregas → Mapa).
    classic: live.maps.classic,
    onPick: (key) => {
      const stop = now().mine.find((one) => one.key === key);
      if (stop) openStop(stop);
    },
    onUserMove: () => { map.release(); look('free'); },
    // The panel changed height: what the map was showing is framed again. (On the van, the map sees to it itself.)
    onResize: () => { if (view === 'both' && isReady()) { framedAt = null; reframe(true); } },
    onEngine: (kind) => { engine = kind; root.dataset.engine = kind; showNorth(); },
    onTurn: ({ bearing, pitch }) => {
      turned = Math.abs(bearing) > 1 || pitch > 1;
      needle.style.transform = `rotate(${(-bearing).toFixed(1)}deg)`;
      showNorth();
    },
  });
  locate.onclick = () => toVan();
  whole.onclick = () => toStop(true);
  north.onclick = () => {
    // On the van: north up from here on, or back to facing the way it goes. Anywhere else: straight again, where it is.
    if (view === 'drive') {
      setChoice('mapTurn', turns() ? 'north' : 'course');
      map.drive(onVan());
    } else map.north();
    showNorth();
  };
  gpsPill.onclick = () => { if (gpsProblem) toastBad(gpsMessage(gpsProblem)); };
  unpinned.onclick = () => openList();

  /* --- Where the map looks ----------------------------------------------------------- */

  /**
   * Says where the map is looking — to the two buttons, and to whoever styles
   * or tests the screen. `asked`: the whole way was asked for by hand.
   */
  function look(next, asked = false) {
    view = next;
    held = next === 'both' && asked;
    root.dataset.view = view;
    // One way back at a time: onto the van when the map is not on it by its own doing…
    locate.hidden = !(view === 'free' || (view === 'both' && held));
    // …and to the whole way when it is.
    whole.hidden = view !== 'drive';
    showNorth();
  }

  /** This phone's choice for the map on the van: facing the way it goes (true), or north up. */
  const turns = () => choice('mapTurn', 'course') !== 'north';

  /**
   * The compass: on the map that turns, and only where it has something to
   * say or to do — on the van, and wherever a hand left the map facing some
   * other way. Framed, the map is north up by itself.
   */
  let northSaid = '';
  function showNorth() {
    const there = engine === 'gl' && (view === 'drive' || (view === 'free' && turned));
    const fixed = !turns();
    const saying = `${there}|${fixed}|${view === 'drive'}`;
    if (saying === northSaid) return;
    northSaid = saying;
    north.hidden = !there;
    north.classList.toggle('is-fixed', fixed);
    const words = view === 'drive' && fixed ? t('Girar el mapa con la camioneta') : t('Poner el norte arriba');
    north.setAttribute('aria-label', words);
    north.title = words;
  }

  /** How the map follows the van, as it stands now. */
  const onVan = (zoom = zoomNow()) => ({
    zoom,
    heading: moving() ? course : null,
    // Standing, the map that turns keeps facing the way the van was going.
    facing: course,
    turn: turns(),
  });

  /** The van and the stop in hand, framed. `asked`: by hand — it stays until the map is centred again. */
  function toStop(asked = false) {
    map.release();
    look('both', asked);
    restAt = fix;
    framedAt = null;
    reframe(true);
  }

  /** Onto the van, and with it from here on. Without a reading there is no van to go to. */
  function toVan() {
    if (!fix) { toStop(false); return; }
    look('drive');
    map.drive(onVan());
  }

  /**
   * Whether the van is drawn as an arrow, with the map looking ahead of it:
   * while it moves, and through a stop sign or a gate — it is still facing
   * the way it was going. Not at the door it came for, where it is a dot
   * again and the number of the stop under it can be read; and not once it
   * has stood for a while.
   */
  const moving = () => typeof course === 'number'
    && (pace >= 1 || (Date.now() - movedAt < 90000 && !panel.classList.contains('is-here')));

  /**
   * How close in the map follows: close in a yard and coming up to the door,
   * a little further back at road speed. Every change is a new set of squares
   * to fetch, so it does not change its mind at a stop sign: it comes in
   * close again only near the stop, or once the van has been slow for a while.
   */
  function zoomNow(state = now()) {
    const target = state.target;
    const far = fix && target?.point ? straight(fix, target.point) : Infinity;
    if (driveZoom === ZOOM_CLOSE) {
      if (pace >= 12 && far > 500) driveZoom = ZOOM_ROAD;
    } else if (far <= 350 || (slowSince && Date.now() - slowSince >= 10000)) driveZoom = ZOOM_CLOSE;
    return driveZoom;
  }

  /**
   * The pace and the course, from the phone when it gives them and from the
   * last readings when it does not (it only does while it is sure it moves).
   */
  function readMotion(next) {
    if (!paceFrom) paceFrom = next;
    if (typeof next.speed === 'number') {
      pace = next.speed;
      paceFrom = next;
    } else if (next.at - paceFrom.at >= 700) {
      pace = Math.min(45, straight(paceFrom, next) / ((next.at - paceFrom.at) / 1000));
      paceFrom = next;
    }
    if (pace >= 1) movedAt = next.at;
    if (pace > 5) slowSince = 0; else if (!slowSince) slowSince = next.at;
    if (!courseFrom) courseFrom = next;
    if (typeof next.heading === 'number' && pace >= 1.5) {
      course = next.heading;
      courseFrom = next;
    } else if (straight(courseFrom, next) >= Math.max(10, Math.min(next.acc, 40))) {
      course = bearing(courseFrom, next);
      courseFrom = next;
    }
  }
  look('both');

  /* --- Which picture is under the map ---------------------------------------------- */

  let base = 'streets';       // what the map is showing: 'streets' | 'above'
  let baseKey = '';           // the key the view from above was asked for with
  let aboveBroken = false;    // it would not load on this visit: not tried again until asked

  function showBase(kind) {
    const key = live.maps.key;
    baseKey = key;
    base = map.setBase(kind === 'above' && key ? 'above' : 'streets', {
      url: key ? imageryTiles(key) : '',
      credit: live.maps.credit,
      onFail: () => {
        if (!alive) return;
        aboveBroken = true;
        showBase('streets');
        toastBad(t('No se pudo cargar la vista de satélite. Se muestran las calles.'));
      },
    });
    mount(layers, icon('layers'), h('span', base === 'above' ? t('Calles') : t('Satélite')));
    layers.setAttribute('aria-label', base === 'above' ? t('Ver las calles') : t('Ver desde arriba, por satélite'));
  }

  /**
   * Keeps the picture in step with the key the office has now, and with what
   * this phone last chose. With no signal the view from above is not even
   * tried — it cannot come, and the streets already seen are on the phone —
   * and it is back by itself when the signal is.
   */
  function syncBase() {
    const key = live.maps.key;
    layers.hidden = !key;
    const wanted = key && !aboveBroken && navigator.onLine !== false && choice('mapBase', 'streets') === 'above'
      ? 'above' : 'streets';
    if (wanted !== base || (base === 'above' && key !== baseKey)) showBase(wanted);
  }

  layers.onclick = () => {
    const next = base === 'above' ? 'streets' : 'above';
    aboveBroken = false;
    setChoice('mapBase', next);
    showBase(next);
  };
  showBase('streets');

  /* --- The road to a stop nobody has driven to yet ----------------------------------- */

  let roadsAsking = false;
  let roadsAskedFor = '';     // the drive last asked about
  let roadsAgainAt = 0;       // …and when the same drive may be asked about again
  let roadsWait = ROADS_AGAIN;  // …and how long that is, which grows while they do not answer
  let roadsKey = '';          // …and the key it was asked with
  let roadsTimer = null;
  let roadsLooked = false;    // whether the day's drive has been looked at since this screen opened
  let quietUntil = 0;         // they would not answer — refused, no signal, enough for one day: nothing is asked before this

  const canAskNow = () => alive && !!live.maps.key && !roadsAsking && navigator.onLine !== false
    // Not before this libreta's route and today's count have been heard of — once
    // each, even if only to say there is none. A drive asked for a second too
    // early is yesterday's order with every stop in it: another drive, and
    // another question.
    && lineId in live.routes && lineId in live.days;

  /**
   * Has the map provider asked for today's drive when a stretch of it is not
   * known — after a moment of quiet. The route, the count and the points of
   * the stops arrive one after another when the screen opens, and each of
   * them changes the drive; the question goes out once they have stopped.
   */
  function wantRoads(after = 1500) {
    clearTimeout(roadsTimer);
    if (canAskNow()) roadsTimer = setTimeout(askRoads, after);
  }

  /**
   * The question itself: the day's drive, once — and then whatever stretch of
   * it came back empty, by itself (`askDrive`). Nothing is asked without a
   * key, without signal, for a stretch a van has driven or this phone already
   * has, or for one that was asked lately and has no road.
   */
  function askRoads() {
    if (!canAskNow() || !isReady()) return;
    const road = drive();
    // Another key (the office replaced one that was refused): what the old one was told no longer counts.
    if (live.maps.key !== roadsKey) { roadsKey = live.maps.key; roadsAskedFor = ''; roadsWait = ROADS_AGAIN; quietUntil = 0; }
    const from = (i) => road.chain[i].point;
    // A stretch to ask about: nobody has driven it, and it is long enough to be a road.
    const wanted = (i) => !road.legs[i] && straight(from(i), from(i + 1)) > 60;
    const missing = road.legs.some((leg, i) => wanted(i) && !roadTried(from(i), from(i + 1)));
    roadsLooked = true;
    if (!missing) { wantHere(); return; }
    const asked = road.chain.map((place) => `${place.point.lat},${place.point.lng}`).join('|');
    // Not while they are not answering; nor the very same drive again before its turn.
    const until = Math.max(quietUntil, asked === roadsAskedFor ? roadsAgainAt : 0);
    if (Date.now() < until) {
      // Again when the wait is over, whether or not anything else changes in the meantime.
      wantRoads(until - Date.now() + 500);
      wantHere();
      return;
    }
    if (asked !== roadsAskedFor) roadsWait = ROADS_AGAIN;
    roadsAskedFor = asked;
    roadsAsking = true;
    askDrive(road.chain.map((place) => place.point), { wanted })
      .then(({ left }) => {
        // Some of it still to ask about — the questions for one go ran out: soon. All of it: no hurry.
        roadsWait = ROADS_AGAIN;
        roadsAgainAt = Date.now() + (left ? 20 * 1000 : ROADS_AGAIN);
      }, () => {
        // Refused, no signal, enough for one day: the map stays as it was — guides, and the roads
        // already learned — and they are asked again later, each time after a longer wait.
        roadsAgainAt = notAnswering();
      })
      .finally(() => { roadsAsking = false; if (alive) paint(); });
  }

  /**
   * They could not be asked, or would not answer: nothing more is asked of
   * them for a while — neither the day's drive nor the road from the van —
   * and for three times as long after each time it happens again. A key they
   * no longer know is a key they will not know a minute from now either.
   *
   * @returns {number} when they may be asked again
   */
  function notAnswering() {
    quietUntil = Date.now() + roadsWait;
    roadsWait = Math.min(roadsWait * 3, ROADS_AGAIN_MOST);
    return quietUntil;
  }

  /* --- The road from where the van is -------------------------------------------------- */

  let hereRoad = null;        // { key, to, path, m, s }: the road asked for from where the van was, to a stop
  let hereAsking = false;
  let hereAskedAt = 0;
  const hereAsked = new Map();   // stop → how many times it was asked for

  /** The road asked for from the van to this stop, while its point is the one it was asked to. */
  const hereTo = (target) => (hereRoad && target?.point && hereRoad.key === target.key
    && straight(hereRoad.to, target.point) <= 8 ? hereRoad : null);

  /**
   * Has the road to the stop in hand asked for *from where the van is*, when
   * the van is on no road this phone knows to that stop: it left from
   * somewhere that is not the kitchen, it took another way, the stop was
   * picked out of its turn, or nobody has a road for that stretch.
   *
   * Sparingly: with a key and signal, a reading worth trusting, not when the
   * door is a few steps away, not more than once a minute, a handful of times
   * a stop — and never with the day's last questions. The answer is drawn and
   * forgotten: nothing of it is kept on the phone.
   */
  function wantHere(state = null) {
    if (!alive || hereAsking || roadsAsking || !roadsLooked || !live.maps.key || navigator.onLine === false) return;
    if (Date.now() < quietUntil) return;
    if (!fix || fix.acc > 60 || Date.now() - fix.at > 30000 || !isReady()) return;
    if (document.visibilityState === 'hidden') return;
    const seen = state || now();
    const target = seen.target;
    if (!target?.point || straight(fix, target.point) < NEARLY_THERE) return;
    if (Date.now() - hereAskedAt < FROM_HERE_EVERY) return;
    if ((hereAsked.get(target.key) || 0) >= FROM_HERE_MOST || asksLeft() <= FROM_HERE_KEEPS) return;
    if (roadTo(target, drive(seen))?.on) return;

    const key = target.key;
    const to = target.point;
    hereAsking = true;
    hereAskedAt = Date.now();
    hereAsked.set(key, (hereAsked.get(key) || 0) + 1);
    askRoute([{ lat: fix.lat, lng: fix.lng }, to], { kept: false })
      .then((answer) => {
        const leg = answer.legs[0];
        if (leg) hereRoad = { key, to, path: leg.path, m: leg.m, s: leg.s };
        // They looked, and there is no road to that door from here: asking again from the next corner will not find one.
        else hereAsked.set(key, FROM_HERE_MOST);
      }, (error) => {
        if (error?.kind === 'noroute') hereAsked.set(key, FROM_HERE_MOST);
        // Anything else is not about this stop: it is them, or the signal.
        else if (error?.kind !== 'other') notAnswering();
      })
      .finally(() => { hereAsking = false; if (alive) paint(); });
  }

  /* --- Read off the data ----------------------------------------------------------- */

  /** Today, as this screen needs it. */
  function now() {
    const found = dayStops(lineId);
    const { stops, day } = found;
    // A day off the kitchen foresaw and never had to count — a Sunday on which
    // none of its computers was opened: nothing is carried, as the home says.
    // Without this every stop of the route was "to do" on such a day.
    const rest = !found.counted && dayOff(lineId).rest;
    const counted = found.counted || rest;
    const mine = rest ? [] : carrying(stops);
    const numberOf = new Map(mine.map((stop, i) => [stop.key, i + 1]));
    const todo = mine.filter((stop) => !stop.done);
    const done = mine.filter((stop) => stop.done);
    const target = todo.find((stop) => stop.key === picked) || todo[0] || null;
    return {
      stops, counted, day, mine, numberOf, todo, done, target,
    };
  }

  /** Today's drive as a chain of places, and the road somebody already drove between each two. */
  function drive(state = now()) {
    const chain = driveChain(state.mine, kitchenPoint(), routeOf(lineId)?.roundTrip !== false);
    // A road a van drove first; then one this phone asked the map provider for, when the kitchen has a key.
    return { chain, ...knownLegs(chain, live.roadLegs, live.maps.key ? roadBetween : null) };
  }

  /** The road that arrives at a stop — or null when nobody has driven it yet. */
  function legInto(road, key) {
    const at = road.chain.findIndex((place, i) => i > 0 && place.key === key);
    return at > 0 ? road.legs[at - 1] : null;
  }

  /**
   * The known road to the stop in hand, and where the van is along it — `on`
   * is null with no GPS. Null altogether when there is no such road, or the
   * van is not on it: it came from somewhere else, or took another way.
   *
   * The road of the day's drive first — the one from the stop before. When
   * the van is not on that one, the road that was asked for from where the
   * van was (`fromHere`), for as long as the van keeps to it.
   */
  function roadTo(target, road) {
    if (!target?.point) return null;
    const known = legInto(road, target.key);
    if (known) {
      if (!fix) return { leg: known, on: null };
      const on = alongPath(known.path, fix);
      if (on && on.off <= OFF_ROAD) return { leg: known, on };
    }
    const mine = fix ? hereTo(target) : null;
    if (mine) {
      const on = alongPath(mine.path, fix);
      if (on && on.off <= OFF_ROAD) return { leg: mine, on, fromHere: true };
    }
    return null;
  }

  /** Where a place of the drive is: the kitchen, or a stop of today. */
  function pointOfPlace(key, state = now()) {
    if (key === 'kitchen') return kitchenPoint();
    return state.stops.find((stop) => stop.key === key)?.point || null;
  }

  /**
   * The van is at a place. If the trail since the last one makes a road, it
   * is written down — the first time, or when it is clearly shorter than the
   * one already there: somebody found a better way.
   */
  function arrivedAt(key, point, reading) {
    const leg = trail.arrive(key, point, reading);
    if (!leg) return;
    const had = checkedLeg(live.roadLegs[legId(leg.from, leg.to)], pointOfPlace(leg.from), point);
    if (had && leg.m >= had.m * 0.9) return;
    saveRoadLeg(leg, author(), live.day).catch(() => { /* learned another day */ });
  }

  /* --- Doing ------------------------------------------------------------------------- */

  const complain = (error) => toastBad(errorText(error));

  /** The phone's position, when it is fresh enough to say where a tap happened. */
  const whereNow = () => (fix && Date.now() - fix.at < 20000 ? fix : null);
  /** …and fresh enough to start a careful reading from: the van may still have been rolling. */
  const justNow = () => (fix && Date.now() - fix.at < 6000 ? fix : null);

  function begin() {
    // For today. A screen left open overnight had said it yesterday, and so
    // never said it again: the day went on with stops being marked and no
    // word that anybody had left.
    const day = live.day;
    if (started === day) return;
    started = day;
    startDelivery(day, line(), who()).catch(() => { if (started === day) started = ''; });
  }

  async function confirmDrop(stop) {
    if (Date.now() < restUntil) return;
    const here = whereNow();
    if (here && stop.point && here.acc <= 100) {
      const away = straight(here, stop.point);
      if (away > FAR) {
        const sure = await confirm({
          title: t('¿Confirmar desde aquí?'),
          message: t('Estás a {far} de {name}. Si ya dejaste la comida ahí, confírmalo; si tocaste por error, no.', {
            far: distanceWords(away), name: stopTitle(stop),
          }),
          confirmLabel: t('Sí, ya se entregó'), cancelLabel: t('No'),
        });
        if (!sure) return;
      }
    }
    if (!now().day?.startedAt) begin();
    markDelivered(live.day, line(), stop.key, me.name, here).catch(complain);
    // The way here is the road to this door from now on, and the next one starts here.
    if (stop.point) arrivedAt(stop.key, stop.point, here);
    try { navigator.vibrate?.(60); } catch { /* a phone that does not buzz */ }

    // On to the next one: the stop in hand is whatever comes first now, and the map turns to it.
    picked = '';
    map.release();
    look('both');
    restAt = fix;
    framedAt = null;
    lastDone = { key: stop.key, title: stopTitle(stop) };
    clearTimeout(undoTimer);
    undoTimer = setTimeout(() => { lastDone = null; if (alive) paint(); }, 9000);
    restUntil = Date.now() + REST;
    clearTimeout(restTimer);
    restTimer = setTimeout(() => { if (alive) panel.classList.remove('is-resting'); }, REST);
    panel.classList.add('is-resting');
  }

  function undo(stop) {
    if (lastDone?.key === stop.key) lastDone = null;
    unmarkDelivered(live.day, line(), stop.key).catch(complain);
  }

  async function finish(left) {
    if (left && !await confirm({
      title: t('Terminar la entrega'),
      message: left === 1
        ? t('Falta 1 parada por marcar. ¿Terminar de todos modos?')
        : t('Faltan {n} paradas por marcar. ¿Terminar de todos modos?', { n: left }),
      confirmLabel: t('Sí, terminar'), cancelLabel: t('Seguir entregando'),
    })) return;
    finishDelivery(live.day, line()).catch(complain);
    toastOk(t('Entrega terminada. Buen trabajo.'));
    goBack();
  }

  function goTo(stop) {
    picked = stop.key;
    map.release();
    look('both');
    restAt = fix;
    framedAt = null;
    paint();
  }

  /* --- Sheets: everything that is not the next door ----------------------------------- */

  /** What the office wrote, whole. Read here, changed only in the office. */
  function openOffice(stop) {
    return sheet({
      title: t('Nota de la oficina'),
      build: () => h('div.stack.stack-4',
        h('p.t-sm.c-soft', stopTitle(stop)),
        h('div.ent-onote.ent-onote--whole', officeLines(stop)),
        h('p.ent-locked', icon('lock'),
          h('span', t('La escribe la oficina en la ficha de cada cliente. Desde aquí no se puede cambiar.')))),
    });
  }

  /** The drivers' own note about a stop: read, written, or taken away. */
  function openNote(stop) {
    if (notesRulesMissing()) {
      return sheet({
        title: t('Nota rápida'),
        build: () => alert(t('Para usar las notas rápidas falta publicar las reglas nuevas en Firebase. Se hace desde el panel, en Entregas.'), 'warn'),
      });
    }
    const box = textarea({
      value: stop.note?.text || '', rows: 4, maxlength: NOTE_MAX, id: 'ent-note',
      placeholder: t('Portón azul, tocar el claxon, dejar con el encargado…'),
    });
    const write = async (text, close, said) => {
      try {
        await saved(savePlaceNote(stop, text, author()));
        close(true);
        toastOk(said);
      } catch (error) { toastBad(errorText(error)); }
    };
    return sheet({
      title: t('Nota rápida'),
      build: (close) => h('div.stack.stack-4',
        h('p.t-sm.c-soft', { style: { lineHeight: '1.5' } },
          t('Para {name}. La ven todos los que entregan, en cualquier teléfono.', { name: stopTitle(stop) })),
        box,
        stop.note?.at
          ? h('p.t-xs.c-faint', t('La escribió {by} el {day}.', {
              by: stop.note.by || t('alguien'), day: formatDayShort(dayOf(stop.note.at)),
            }))
          : null,
        asyncButton(t('Guardar la nota'), {
          variant: 'primary', size: 'lg', block: true, icon: 'check',
          onClick: () => write(box.value, close, box.value.trim() ? t('Nota guardada') : t('Nota borrada')),
        }),
        stop.note
          ? asyncButton(t('Borrar la nota'), {
              variant: 'ghost', block: true, onClick: () => write('', close, t('Nota borrada')),
            })
          : null),
    });
  }

  /** One stop: go to it now, confirm it, take it back, its notes, its point. */
  function openStop(stop) {
    const state = now();
    const number = state.numberOf.get(stop.key) || 0;
    const isTarget = state.target?.key === stop.key;
    return sheet({
      title: stopTitle(stop),
      build: (close) => h('div.stack.stack-3',
        h('p.t-sm.c-soft', [number ? t('Parada {n}', { n: number }) : '',
          stop.load ? loadWords(stop.load) : (stop.load === null ? t('Hoy no lleva pedido') : '')].filter(Boolean).join(' · ')),
        stop.done
          ? alert(t('Entregada a las {time}{by}.', {
              time: formatTime(stop.done.at), by: stop.done.by ? ` · ${stop.done.by}` : '',
            }), 'ok')
          : null,
        stop.office?.length
          ? h('div.ent-onote.ent-onote--whole', h('span.ent-onote__head', icon('lock'), t('Nota de la oficina')), officeLines(stop))
          : null,
        stop.note
          ? h('button.ent-qnote', { type: 'button', onclick: () => { close(); openNote(stop); } },
              h('span.ent-qnote__head', icon('note'), t('Nota rápida')),
              h('span.ent-qnote__text', stop.note.text))
          : null,

        !stop.done && !isTarget && stop.load !== null
          ? button(t('Ir a esta parada ahora'), {
              variant: 'primary', block: true, size: 'lg', icon: 'route', onClick: () => { close(); goTo(stop); },
            })
          : null,
        stop.done
          ? button(t('Deshacer: no se entregó'), {
              variant: 'ghost', block: true, icon: 'refresh', onClick: () => { close(); undo(stop); },
            })
          : (stop.load !== null
            ? button(t('Confirmar entrega'), {
                variant: isTarget ? 'primary' : 'soft', block: true, size: 'lg', icon: 'check',
                onClick: () => { close(); confirmDrop(stop); },
              })
            : null),
        stop.note ? null : button(t('Nota rápida'), {
          variant: 'ghost', block: true, icon: 'note', onClick: () => { close(); openNote(stop); },
        }),
        stop.point && isApple()
          ? h('a.btn.btn--ghost.btn--block', {
              href: appleDirectionsUrl(stop.point), target: '_blank', rel: 'noopener noreferrer',
            }, icon('globe'), t('Abrir en Mapas'))
          : null,
        stop.point
          ? h('a.btn.btn--ghost.btn--block', {
              href: directionsUrl(stop.point), target: '_blank', rel: 'noopener noreferrer',
            }, icon('globe'), t('Abrir en Google Maps'))
          : alert(t('Esta parada todavía no tiene ubicación guardada. Cuando llegues, guárdala.'), 'warn'),
        !stop.point || canRoute()
          ? button(stop.point ? t('Corregir la ubicación: estoy aquí') : t('Guardar ubicación: estoy aquí'), {
              variant: stop.point ? 'ghost' : 'soft', block: true, icon: 'pin',
              onClick: () => { close(); saveStopPoint(stop, { first: justNow() }); },
            })
          : null),
    });
  }

  /** Every stop of today: what is left, what was handed over, what carries nothing. */
  function openList() {
    const body = h('div.stack.stack-4');
    let shut = () => {};
    const row = (stop, number, cls = '') => h(`button.ent-stop${cls}`, {
      type: 'button', onclick: () => { shut(); openStop(stop); },
    },
    h(`span.ent-stop__n${stop.done ? '.ent-stop__n--ok' : ''}`, stop.done ? icon('check') : String(number || '·')),
    h('span.ent-stop__what',
      h('span.ent-stop__farm', stop.farm.name),
      h('span.ent-stop__place', stop.place.name || t('Sin ubicación')),
      stop.load ? h('span.ent-stop__load', loadWords(stop.load)) : null),
    stop.done
      ? h('span.ent-stop__meta', formatTime(stop.done.at))
      : (stop.point ? icon('chevronR') : badge(t('Sin punto'), 'warn')));

    const draw = () => {
      const state = now();
      const done = [...state.done].sort((a, b) => (a.done.at || 0) - (b.done.at || 0));
      const off = state.counted ? state.stops.filter((stop) => stop.load === null) : [];
      // People with food today whom no libreta carries: not a stop of this list, nor of any other.
      const adrift = unplacedWords(unplacedOf(state.day));
      mount(body,
        adrift
          ? alert(h('div.stack.stack-1', h('strong', adrift.head), adrift.where ? h('span', adrift.where) : null, h('span', adrift.tail)), 'bad')
          : null,
        state.todo.length
          ? h('div.stack.stack-2',
              h('div.ent-h', t('Por entregar'), h('span.ent-h__n', String(state.todo.length))),
              h('div.ent-list', state.todo.map((stop) => row(stop, state.numberOf.get(stop.key)))))
          : null,
        done.length
          ? h('div.stack.stack-2',
              h('div.ent-h', t('Entregadas'), h('span.ent-h__n', String(done.length))),
              h('div.ent-list', done.map((stop) => row(stop, state.numberOf.get(stop.key), '.is-done'))))
          : null,
        off.length
          ? h('details.ent-off',
              h('summary', off.length === 1
                ? t('1 parada no lleva pedido hoy')
                : t('{n} paradas no llevan pedido hoy', { n: off.length })),
              h('div.ent-list', off.map((stop) => row(stop, 0, '.is-off'))))
          : null,
        !state.mine.length && !off.length ? alert(t('Esta libreta todavía no tiene paradas.'), 'info') : null,

        button(t('Otra parada: farma o ubicación nueva'), {
          variant: 'ghost', block: true, icon: 'plus', onClick: () => { shut(); addOtherStop(lineId, { first: justNow() }); },
        }),
        state.day?.startedAt && !state.day?.finishedAt && state.todo.length
          ? button(state.todo.length === 1 ? t('Terminar la entrega (falta 1)') : t('Terminar la entrega (faltan {n})', { n: state.todo.length }), {
              variant: 'ghost', block: true, icon: 'check', onClick: () => { shut(); finish(state.todo.length); },
            })
          : null);
    };
    draw();
    listDraw = draw;
    return sheet({
      title: t('Todas las paradas'),
      build: (close) => { shut = () => close(); return body; },
    }).finally(() => { if (listDraw === draw) listDraw = null; });
  }

  /* --- The panel: the stop in hand ------------------------------------------------------ */

  const distance = h('span.ent-nav__far');      // patched by the GPS, never redrawn by it

  /** What the panel says about the stop in hand. */
  function stopCard(state) {
    const stop = state.target;
    const number = state.numberOf.get(stop.key);
    return [
      h('div.ent-nav__top',
        h('span.ent-nav__tag', picked && state.todo[0]?.key !== stop.key ? t('Parada escogida') : t('Siguiente parada')),
        h('span.ent-nav__of', t('{n} de {total}', { n: number, total: state.mine.length })),
        distance),
      // The same number, in the same orange, as the mark on the map: one glance joins the two.
      h('div.ent-nav__who',
        h('span.ent-nav__num', { 'data-n': String(number || ''), 'aria-hidden': 'true' }),
        h('div.ent-nav__name',
          h('div.ent-nav__farm', stop.farm.name),
          h('div.ent-nav__place', stop.place.name || t('Sin ubicación')))),

      stop.load
        ? h('div.ent-nav__qty',
            h('span.ent-nav__bags', icon('bag'), h('strong', String(stop.load.bags)), stop.load.bags === 1 ? t('bolsa') : t('bolsas')),
            h('span', h('strong', String(stop.load.people)), stop.load.people === 1 ? t('persona') : t('personas')),
            h('span', h('strong', String(stop.load.plates)), stop.load.plates === 1 ? t('comida') : t('comidas')))
        : (state.counted ? null : h('p.ent-nav__nocount', t('La cocina todavía no publica lo que lleva hoy: lo dicen las etiquetas de las bolsas.'))),

      // What the office wrote for the people of this door. Read, never changed here.
      stop.office?.length
        ? h('button.ent-onote', { type: 'button', onclick: () => openOffice(stop) },
            h('span.ent-onote__head', icon('lock'), t('Nota de la oficina')),
            h('span.ent-onote__body', officeLines(stop)))
        : null,
      // What the drivers wrote for one another.
      stop.note
        ? h('button.ent-qnote', { type: 'button', onclick: () => openNote(stop) },
            h('span.ent-qnote__head', icon('note'), t('Nota rápida')),
            h('span.ent-qnote__text', stop.note.text))
        : null,

      stop.point ? null : alert(t('Todavía no tiene ubicación guardada. Cuando llegues, guárdala: la próxima vez el mapa te trae directo.'), 'warn'),
      // The dotted line is explained where it is the only line there is: nobody has a road for this stretch.
      noRoadTo(stop, state)
        ? h('p.ent-nav__noroad', icon('route'),
            h('span', t('El mapa no tiene camino hasta esta parada: la línea punteada es sólo una guía recta. Usa el botón de mapas; cuando una camioneta lo recorra, queda guardado.')))
        : null,
    ];
  }

  /**
   * Whether the stretch into a stop has no road and is not going to get one
   * by asking: the kitchen has a key, the map provider was asked for that
   * stretch by itself and has none, no van has driven it, and the van is not
   * on a road asked for from where it was. Said in words then — a dotted line
   * with no explanation reads as a map that is broken.
   */
  function noRoadTo(stop, state) {
    if (!stop.point || !live.maps.key) return false;
    const road = drive(state);
    const at = road.chain.findIndex((place, i) => i > 0 && place.key === stop.key);
    if (at < 1 || road.legs[at - 1] || !roadTried(road.chain[at - 1].point, stop.point)) return false;
    return !roadTo(stop, road)?.on;
  }

  /** …and what is done about it: the one big button, and the two small ones under it. */
  function stopActions(state) {
    const stop = state.target;
    return [
      h('button.btn.btn--primary.btn--block.ent-go', { type: 'button', onclick: () => confirmDrop(stop) },
        icon('check'), t('Confirmar entrega')),

      h('div.ent-nav__more',
        button(stop.note ? t('Cambiar la nota') : t('Nota rápida'), {
          variant: 'ghost', icon: 'note', onClick: () => openNote(stop),
        }),
        stop.point
          // The phone's own map, with its voice. An iPhone always has Apple's; Google's is in the stop's own sheet.
          ? h('a.btn.btn--ghost', {
              href: isApple() ? appleDirectionsUrl(stop.point) : directionsUrl(stop.point),
              target: '_blank', rel: 'noopener noreferrer',
            }, icon('globe'), isApple() ? t('Mapas') : t('Google Maps'))
          : button(t('Guardar ubicación'), { variant: 'soft', icon: 'pin', onClick: () => saveStopPoint(stop, { first: justNow() }) })),
    ];
  }

  /**
   * The day as a row: one piece a stop — green the ones handed over, orange
   * the one in hand — so "3 of 7" is seen before it is read. Past a couple of
   * dozen stops the pieces would be slivers, and it is one bar again.
   */
  function dayBar(total, delivered, inHand) {
    if (total > 24) {
      return h('div.ent-nav__barline', h('span', { style: { width: `${Math.round((delivered / total) * 100)}%` } }));
    }
    return h('div.ent-nav__segs', Array.from({ length: total },
      (unused, i) => h(`span${i < delivered ? '.is-done' : (i === delivered && inHand ? '.is-now' : '')}`)));
  }

  function drawPanel(state) {
    const total = state.mine.length;
    const delivered = state.done.length;
    const left = sumLoad(state.todo);
    const undoing = lastDone && state.done.some((stop) => stop.key === lastDone.key) ? lastDone : null;

    // Another stop in hand than the one that was showing: it comes in, so the
    // eye catches that the panel moved on by itself. Not on the first drawing.
    const showing = state.target?.key || '';
    if (shownFor !== null && showing && showing !== shownFor) {
      panel.classList.add('is-swapping');
      clearTimeout(swapTimer);
      swapTimer = setTimeout(() => { if (alive) panel.classList.remove('is-swapping'); }, 420);
    }
    shownFor = showing;

    // Two parts. What there is to read — and on a small phone, with two notes
    // on a stop, that part is what scrolls — and under it what there is to
    // press, which is never anywhere but under the thumb.
    mount(panel,
      h('div.ent-nav__info',
        total
          ? h('div.ent-nav__bar',
              dayBar(total, delivered, !!state.target),
              h('div.ent-nav__count',
                h('strong', t('{done} de {total} entregadas', { done: delivered, total })),
                state.counted && state.todo.length
                  ? h('span', left.bags === 1 ? t('Queda 1 bolsa') : t('Quedan {n} bolsas', { n: left.bags }))
                  : null))
          : null,

        undoing
          ? h('div.ent-nav__undo',
              h('span.ent-nav__undone', icon('check'), h('span.truncate', t('Entregado: {name}', { name: undoing.title }))),
              h('button', {
                type: 'button',
                onclick: () => { const stop = state.done.find((one) => one.key === undoing.key); if (stop) undo(stop); },
              }, t('Deshacer')))
          : null,

        deliveryRulesMissing()
          ? alert(t('Para registrar las entregas falta publicar las reglas nuevas en Firebase. Mientras tanto se puede ver la ruta y abrir el mapa, pero «Entregado» no se guarda.'), 'warn')
          : null,

        state.target
          ? stopCard(state)
          : (total
            ? h('div.ent-nav__alldone',
                h('span.ent-nav__doneico', icon('check')),
                h('div',
                  h('div.ent-nav__place', state.day?.finishedAt ? t('Entrega terminada') : t('Todo entregado')),
                  h('div.ent-nav__farm', state.day?.finishedAt
                    ? t('Terminó a las {time}.', { time: formatTime(state.day.finishedAt) })
                    : (total === 1 ? t('La parada de hoy está confirmada.') : t('Las {n} paradas de hoy están confirmadas.', { n: total })))))
            : alert(state.counted ? restWords() : t('Esta libreta todavía no tiene paradas.'), 'info'))),

      state.target || total
        ? h('div.ent-nav__act', state.target
          ? stopActions(state)
          : (state.day?.finishedAt
            ? button(t('Volver'), { variant: 'soft', block: true, size: 'lg', onClick: () => goBack() })
            : h('button.btn.btn--primary.btn--block.ent-go', { type: 'button', onclick: () => finish(0) },
                icon('check'), t('Terminar la entrega'))))
        : null);
    patchDistance(state);
  }

  /* --- The map --------------------------------------------------------------------------- */

  function drawMap(state) {
    const road = drive(state);
    const target = state.target;
    const mine = roadTo(target, road);
    const lines = [];

    road.chain.forEach((place, i) => {
      if (i === 0) return;
      const from = road.chain[i - 1];
      const leg = road.legs[i - 1];
      const arrived = place.key !== 'kitchen' && !!state.mine.find((stop) => stop.key === place.key)?.done;
      // The road in hand: the one into the stop — or, with everything handed over, the one home.
      const inHand = target ? place.key === target.key : (place.key === 'kitchen' && i === road.chain.length - 1);
      if (!leg) {
        // Nobody has driven this stretch yet: a straight guide, drawn as one.
        if (!arrived) lines.push({ kind: 'guess', path: [[from.point.lat, from.point.lng], [place.point.lat, place.point.lng]] });
        return;
      }
      // The road in hand is the one drawn as such — unless the van is coming another way, and then that one is.
      lines.push({ kind: arrived ? 'gone' : (inHand && !mine?.fromHere ? 'now' : 'plan'), path: leg.path, theirs: !!leg.asked });
    });
    // On the road that was asked for from where the van was: that is the way in hand.
    if (mine?.fromHere) lines.push({ kind: 'now', path: mine.leg.path, theirs: true });
    // Not on a known road to the stop: a dotted line from the van, so the eye finds the door.
    else if (fix && target?.point && !mine?.on) {
      lines.push({ kind: 'reach', path: [[fix.lat, fix.lng], [target.point.lat, target.point.lng]] });
    }
    map.drawLines(lines);

    // A stop with no point cannot be drawn. So that the map is never taken for
    // the whole of the day, it says how many of the stops still to do are not on it.
    const missing = state.todo.filter((stop) => !stop.point).length;
    const said = missing ? (missing === 1 ? t('1 parada sin punto') : t('{n} paradas sin punto', { n: missing })) : '';
    if (unpinned.dataset.said !== said) {
      unpinned.dataset.said = said;
      unpinned.hidden = !missing;
      unpinned.title = t('No salen en el mapa: están en «Paradas».');
      mount(unpinned, icon('alert'), h('span', said));
    }

    map.drawPins([
      ...(isPoint(kitchenPoint()) ? [{ key: 'kitchen', point: kitchenPoint(), state: 'home' }] : []),
      ...state.mine.filter((stop) => stop.point).map((stop) => ({
        key: stop.key,
        point: stop.point,
        label: state.numberOf.get(stop.key),
        state: stop.done ? 'done' : (target?.key === stop.key ? 'next' : 'todo'),
      })),
    ]);
  }

  /**
   * Keeps the van and the stop in hand on the screen, without the map
   * twitching at every reading — while that is what the map is showing. On
   * the van it is map.js that keeps it there; left by a hand, nobody moves it.
   */
  function reframe(force = false) {
    if (view === 'free') return;
    const state = now();
    const target = state.target;
    const key = target?.key || '';
    // Another stop in hand — handed over from another phone, or taken back:
    // the map turns to it, as it does when this phone confirms one.
    if (key !== framedFor && view === 'drive') { map.release(); look('both'); restAt = fix; }
    if (view !== 'both') return;
    const moved = fix && framedAt ? straight(fix, framedAt) : Infinity;
    const far = fix && target?.point ? straight(fix, target.point) : 0;
    if (!force && key === framedFor && moved < Math.max(20, far * 0.07)) return;
    framedFor = key;
    framedAt = fix;

    // Clear of the buttons over the map's corners: the picture's at the top, «Centrar» at the foot.
    const room = { head: layers.hidden ? 0 : 30, foot: locate.hidden ? 0 : 44 };
    if (fix && target?.point) map.show([fix, target.point], room);
    else if (target?.point) {
      // No GPS: the stop, and where the van is coming from.
      const road = drive(state);
      const at = road.chain.findIndex((place, i) => i > 0 && place.key === target.key);
      map.show([at > 0 ? road.chain[at - 1].point : null, target.point], room);
    } else if (fix) map.show([fix]);
    else map.show(state.mine.map((stop) => stop.point).concat(kitchenPoint()), room);
  }

  /** "850 m · 2 min", "Llegaste" — written into the panel without redrawing it. */
  function patchDistance(state = now()) {
    const target = state.target;
    let words = '';
    let here = false;
    if (target?.point && fix) {
      const direct = straight(fix, target.point);
      here = direct <= Math.max(HERE, Math.min(fix.acc, 90));
      if (here) words = t('Llegaste');
      else {
        const mine = roadTo(target, drive(state));
        if (mine?.on) {
          const seconds = mine.leg.s && mine.leg.m ? mine.leg.s * (mine.on.left / mine.leg.m) : mine.on.left / ROAD_SPEED;
          words = `${distanceWords(Math.max(mine.on.left, direct))} · ${driveWords(seconds)}`;
        } else {
          words = `≈ ${distanceWords(direct * DETOUR)}`;
        }
      }
    } else if (target && !target.point) {
      words = t('Sin ubicación');
    }
    distance.textContent = words;
    panel.classList.toggle('is-here', here);
  }

  /* --- Where the van is ---------------------------------------------------------------------- */

  function onFix(next) {
    const first = !fix;
    // The van slides to where it now is over about the time the phone took to say so.
    const since = fix ? next.at - fix.at : 0;
    fix = next;
    if (gpsProblem) { gpsProblem = null; gpsPill.hidden = true; }
    readMotion(next);
    const state = isReady() ? now() : null;
    // How far it is, and whether this is the door — known before the van is
    // drawn, because at the door it is a dot and not an arrow.
    if (state) patchDistance(state);
    // A phone that is standing still never says the same place twice: it
    // wanders a few metres round where it is. A van that is not moving is
    // drawn where it was, until a reading puts it clearly somewhere else.
    if (!(drawnAt && pace < 1 && straight(drawnAt, fix) < Math.max(4, Math.min(fix.acc, 25)))) drawnAt = fix;
    map.drawVan({ ...fix, lat: drawnAt.lat, lng: drawnAt.lng, heading: moving() ? course : null },
      { glide: first ? 0 : Math.max(250, Math.min(since, 1500)) });
    if (!restAt) restAt = fix;
    // Some phones say nothing more once they stop moving. A van nobody has
    // heard from for a few seconds is taken to be standing — for how it is
    // drawn. Not for how close the map is: silence on the open road is a
    // phone that lost the sky for a moment, not a van in a yard.
    clearTimeout(stillTimer);
    stillTimer = setTimeout(() => {
      if (!alive || !fix || pace === 0) return;
      pace = 0;
      paceFrom = null;
      drawnAt = fix;
      map.drawVan({ ...fix, heading: moving() ? course : null }, { glide: 400 });
      if (view === 'drive') map.drive(onVan(driveZoom));
    }, 4000);
    if (!state) return;

    const kitchen = kitchenPoint();
    // The trail of the way the van is coming; at the kitchen, a road ends and the next begins.
    trail.add(fix);
    if (isPoint(kitchen) && fix.acc <= 45 && trail.at() !== 'kitchen' && straight(fix, kitchen) <= AT_KITCHEN) {
      arrivedAt('kitchen', kitchen, fix);
    }
    // The van has left: said once, by whoever is driving it, with nobody pressing anything.
    // Left *the kitchen*: seen there on this screen, and now away from it. Being far from
    // the kitchen is not leaving it — somebody who opened «Entregar» at home at half past
    // six to look at the day was put down as on the road since half past six. Opened only
    // once on the road, the first stop confirmed says the van is out.
    if (started !== live.day && !state.day?.startedAt && me.courier && state.todo.length
      && isPoint(kitchen) && fix.acc <= 60 && trail.at() === 'kitchen'
      && straight(fix, kitchen) > LEFT_KITCHEN) begin();

    // The dotted line follows the van; the roads themselves do not change with it.
    if (first || !roadTo(state.target, drive(state))?.on) {
      drawMap(state);
      // …and the road from here is asked for, when there is somebody to ask.
      wantHere(state);
    }

    // Being driven — at a driving pace, or well away from where it stood: the map goes onto the van.
    if (view === 'both' && !held && ((fix.acc <= 60 && pace >= DRIVING)
      || (fix.acc <= 40 && straight(fix, restAt) >= PULLED_AWAY))) look('drive');
    if (view === 'drive') map.drive(onVan(zoomNow(state)));
    reframe(first);
  }

  function onGpsError(error) {
    // A reading in hand outlives a hiccup; a phone that will not say is told about.
    if (error?.code !== 1 && fix && Date.now() - fix.at < 60000) return;
    gpsProblem = error;
    gpsPill.textContent = error?.code === 1 ? t('Sin permiso de ubicación') : t('Sin GPS');
    gpsPill.hidden = false;
    if (error?.code === 1) {
      fix = null;
      drawnAt = null;
      map.drawVan(null);
      // No van to stay on: back to the stop in hand.
      if (view === 'drive') toStop(false);
      if (isReady()) patchDistance();
    }
  }

  /* --- Putting it together ---------------------------------------------------------------------- */

  function draw() {
    if (!isReady()) {
      mount(panel, h('div.ent-nav__info', h('div.loading', h('div.spinner.spinner--lg'))));
      return;
    }
    const state = now();
    // A stop chosen out of order that is no longer waiting: back to the route.
    if (picked && !state.todo.some((stop) => stop.key === picked)) picked = '';
    // The office switched the map that turns off while this one was open: the other takes its place now.
    if (live.maps.classic) map.prefer('classic');
    syncBase();
    drawPanel(state);
    drawMap(state);
    reframe(false);
    listDraw?.();
    wantRoads();
  }

  // Not under an open sheet: a note being typed must not lose its place
  // because a mark from the other van just arrived.
  const paint = calm(draw);
  const gps = followGps({ onFix, onError: onGpsError });
  // Signal again: a road that could not be asked for a moment ago can be now.
  const onSignal = () => { roadsAgainAt = 0; quietUntil = 0; roadsWait = ROADS_AGAIN; if (alive) paint(); };
  window.addEventListener('online', onSignal);
  const stops = [
    // The screen waits for an open sheet to close before it is drawn again;
    // the list of every stop *is* a sheet, so it is told directly — it used
    // to go on showing what it showed when it was opened, while the other
    // van's marks arrived under it.
    subscribe(() => { paint(); listDraw?.(); }),
    keepAwake(),
    () => gps.stop(),
    () => window.removeEventListener('online', onSignal),
  ];

  return () => {
    alive = false;
    clearTimeout(undoTimer);
    clearTimeout(restTimer);
    clearTimeout(swapTimer);
    clearTimeout(stillTimer);
    clearTimeout(roadsTimer);
    paint.cancel();
    for (const stop of stops) { try { stop(); } catch { /* one teardown must not block the rest */ } }
    map.destroy();
    document.body.classList.remove('ent-mapping');
  };
}
