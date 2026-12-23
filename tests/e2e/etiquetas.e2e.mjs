/**
 * The kitchen's stickers, and the notice that the kitchen is closed on a day
 * soon (js/lib/closed-days.js).
 *
 * Every sticker — a person's, a bag's, a bag packed by hand — is sent to the
 * printer the way the packing screen sends it (`printStickers`), and measured
 * at the moment the printer is asked for: with the lines already set by the
 * same fit the kitchen's computer runs. What is checked is what the paper
 * would show:
 *
 *   - the notice is on every sticker, in Spanish, whole — never cut, inside
 *     the paper's margin, on nothing else — and it stops by itself;
 *   - on a person's sticker nothing else moved or changed size for it;
 *   - on a bag's it is beside El Águila, and the farm and the house under it
 *     are still whole and nearly the size they were;
 *   - on a bag packed by hand it is under the names, and every name is still
 *     on the sticker, whole;
 *   - one sticker is one page of 100 × 50 mm, and no allergy is ever on one.
 *
 * Nothing here needs the database: the page is the panel's own, not signed in.
 *
 *   tests/e2e/run.sh etiquetas.e2e.mjs
 */

import fs from 'node:fs';
import {
  startDatabase, stopDatabase, startSite, open, closeBrowser, check, same, section, tally, until,
} from './harness.mjs';

const SHOTS = process.env.SHOTS || '';
const DESK = { width: 1366, height: 768 };

/** The 23rd and the 24th: both days ahead. The 28th: one left. The 4th of January: nothing to say. */
const SOON = '2026-12-23';
const EVE = '2026-12-24';
const BETWEEN = '2026-12-28';
const LAST = '2026-12-31';
const AFTER = '2027-01-04';

/** In two lines, on a person's sticker and a bag's; in one, across a bag packed by hand. */
const BOTH = { box: 'NO HABRÁ SERVICIO | 25 DE DICIEMBRE Y 1 DE ENERO', strip: 'NO HABRÁ SERVICIO: 25 DE DICIEMBRE Y 1 DE ENERO' };
const ONE = { box: 'NO HABRÁ SERVICIO | EL 1 DE ENERO', strip: 'NO HABRÁ SERVICIO EL 1 DE ENERO' };

/* --- The printer, pretended: it measures what it is handed ---------------------------- */

const measuringPrinter = () => {
  window.__jobs = [];
  window.print = () => {
    const root = document.getElementById('print-root');
    const mm = (px) => Math.round((px * 25.4 / 96) * 100) / 100;
    const boxOf = (el, sheet) => {
      const a = el.getBoundingClientRect();
      const b = sheet.getBoundingClientRect();
      return { x: mm(a.left - b.left), y: mm(a.top - b.top), w: mm(a.width), h: mm(a.height) };
    };
    /** Where a line's letters are, whatever its box says. */
    const inkOf = (el, sheet) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const rects = [...range.getClientRects()];
      if (!rects.length) return null;
      const b = sheet.getBoundingClientRect();
      const left = Math.min(...rects.map((r) => r.left));
      const top = Math.min(...rects.map((r) => r.top));
      return {
        x: mm(left - b.left), y: mm(top - b.top),
        w: mm(Math.max(...rects.map((r) => r.right)) - left), h: mm(Math.max(...rects.map((r) => r.bottom)) - top),
        rows: new Set(rects.map((r) => Math.round(r.top))).size,
      };
    };
    const LINES = ['.lbl__qr', '.lbl__name', '.lbl__rule', '.lbl__where', '.lbl__pref', '.lbl__note', '.lbl__foot', '.lbl__notice',
      '.ntc__head', '.ntc__days', '.ntc__line', '.place__body', '.place__top', '.place__brand', '.place__farm', '.place__where', '.place__names', '.place__foot'];
    const stickers = [...root.children].map((sheet) => {
      const lines = {};
      for (const name of LINES) {
        const el = sheet.querySelector(name);
        if (!el) continue;
        const style = getComputedStyle(el);
        lines[name] = {
          box: boxOf(el, sheet),
          ink: el.children.length ? null : inkOf(el, sheet),
          size: mm(parseFloat(style.fontSize)),
          text: el.children.length ? null : el.textContent,
          over: el.scrollWidth > el.clientWidth + 1,
          cuts: style.textOverflow === 'ellipsis' || style.overflow !== 'visible',
          wrapped: el.classList.contains('ntc--wrap'),
        };
      }
      const list = sheet.querySelector('.place__names');
      const who = list ? [...list.querySelectorAll('.place__name')] : [];
      return {
        kind: sheet.classList.contains('lbl--special') ? 'special' : sheet.classList.contains('lbl--place') ? 'bag' : 'label',
        noticed: sheet.classList.contains('lbl--noticed'),
        // A bag packed by hand with more names than fit over a box: the notice as a line under a rule.
        tight: !!sheet.querySelector('.lbl__notice--tight'),
        sheet: boxOf(sheet, sheet),
        clips: getComputedStyle(sheet).overflow,
        text: sheet.textContent,
        lines,
        names: list ? {
          count: who.length,
          cut: who.filter((el) => el.scrollWidth > el.clientWidth + 1).length,
          size: mm(parseFloat(getComputedStyle(list).fontSize)),
          lowest: mm(Math.max(...[...list.children].map((row) => row.getBoundingClientRect().bottom)) - sheet.getBoundingClientRect().top),
          floor: mm(list.getBoundingClientRect().bottom - sheet.getBoundingClientRect().top),
        } : null,
        // What the farm, the house and the brand take in the height they are given.
        body: (() => {
          const body = sheet.querySelector('.place__body');
          if (!body) return null;
          const rows = [...body.children].map((el) => el.getBoundingClientRect());
          return { needs: mm(Math.max(...rows.map((r) => r.bottom)) - Math.min(...rows.map((r) => r.top))), has: mm(body.getBoundingClientRect().height) };
        })(),
      };
    });
    window.__jobs.push({
      paper: document.body.dataset.paper || '',
      page: document.getElementById('print-paper')?.textContent || '',
      stickers,
    });
    setTimeout(() => window.dispatchEvent(new Event('afterprint')), 20);
  };
};

/** Sends stickers to the printer as the packing screen does, and returns what the printer was handed. */
const print = (app, job) => app.page.evaluate(async (stickers) => {
  const { printStickers } = await import('/js/ui/print.js');
  const before = window.__jobs.length;
  printStickers(stickers);
  const started = Date.now();
  while (window.__jobs.length === before) {
    if (Date.now() - started > 8000) throw new Error('nothing reached the printer');
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
  return window.__jobs[window.__jobs.length - 1];
}, job);

/* --- What a morning prints, and the awkward ones --------------------------------------- */

const person = (name, more = {}) => ({ name, email: 'alguien@example.com', preferencias: [], notes: '', tags: [], ...more });
const label = (client, more = {}) => ({
  client, farmName: 'Mucci Farms', placeName: 'Casa 2', lineName: 'Libreta 1', lineId: 'l1', sequence: 12,
  appUrl: 'https://example.com/app', copy: null, ...more,
});
const bag = (more = {}) => ({ farmName: 'Mucci Farms', placeName: 'Casa 2', lineName: 'Libreta 1', lineId: 'l1', ...more });
const NAMES = ['María López', 'Juan Pérez', 'Ana Ruiz', 'Luis Hernández', 'Carla Díaz', 'Beto Ruiz', 'Hugo Lara', 'Gil Vega',
  'Rosa Martínez', 'Pedro Sánchez', 'Elena Torres', 'Iván Castillo'];
const LONG = ['María Guadalupe Hernández de la Torre', 'José Francisco Rodríguez Villanueva', 'Ana Cristina Sepúlveda Montemayor',
  'Juan Carlos Echeverría Zamudio', 'Luis Fernando Covarrubias Olvera'];
const crowd = (count, from = NAMES) => Array.from({ length: count }, (unused, at) => ({ name: from[at % from.length], plates: at % 3 === 1 ? 2 : 1 }));
const special = (people, more = {}) => ({ farmName: 'Mucci Farms', placeNames: ['Casa 2'], people, lineName: 'Libreta 1', lineId: 'l1', ...more });

const FULL = { preferencias: ['Sin picante', 'Sin cebolla'], notes: 'Doble tortilla', tags: ['Alergia al cacahuate', 'Sin pollo'] };
/** People's stickers: an ordinary one, the fullest, the longest, the barest. */
const PEOPLE = [
  ['an ordinary one', label(person('María López', FULL), { copy: { at: 1, of: 2 } })],
  ['a short name with everything under it', label(person('Ana Ruiz', FULL))],
  ['the longest of everything', label(person('María Guadalupe Hernández de la Torre', {
    preferencias: ['Sin picante', 'Sin cebolla', 'Sin cilantro', 'Poca sal', 'Sin cerdo'],
    notes: 'Doble tortilla y la salsa aparte, por favor, que no se le olvide a nadie esta vez',
    tags: ['Alergia al cacahuate'],
  }), { farmName: 'Nature Fresh Farms Leamington', placeName: 'Bunkhouse 12 atrás del invernadero', sequence: 128, copy: { at: 2, of: 2 } })],
  ['a name and nothing else, with no address for the code', label(person('Ana Ruiz', { email: '' }), { placeName: '' })],
];
const BAGS = [
  ['an ordinary one', bag()],
  ['the shortest names, at their largest', bag({ farmName: 'Lago', placeName: 'A1' })],
  ['the longest names', bag({ farmName: 'Nature Fresh Farms Leamington', placeName: 'Bunkhouse 12 atrás del invernadero' })],
  ['a farm with no house', bag({ placeName: '' })],
];
const SPECIALS = [
  ['two people', special(crowd(2))],
  ['four', special(crowd(4))],
  ['six', special(crowd(6))],
  ['nine', special(crowd(9))],
  ['twelve', special(crowd(12))],
  ['five long names, from two houses', special(crowd(5, LONG), { farmName: 'Nature Fresh Farms Leamington', placeNames: ['Bunkhouse 12', 'Casa Azul'] })],
];
/** The ones with more names than fit over a box: there the notice is a line under a rule, and the names keep their place. */
const CROWDED = ['five long names, from two houses'];
const on = (day, spec) => ({ ...spec, day });

/* --- What the paper would show ----------------------------------------------------------- */

const PAPER = { x: 0, y: 0, w: 100, h: 50 };
const MARGIN = { x: 2.9, y: 2.9, w: 94.2, h: 44.2 };     // the sticker's own margin is 3mm
const within = (a, b, by = 0.06) => a.x >= b.x - by && a.y >= b.y - by && a.x + a.w <= b.x + b.w + by && a.y + a.h <= b.y + b.h + by;
const touch = (a, b) => a.x < b.x + b.w - 0.05 && b.x < a.x + a.w - 0.05 && a.y < b.y + b.h - 0.05 && b.y < a.y + a.h - 0.05;
const near = (a, b) => Math.abs(a - b) <= 0.06;
const sameBox = (a, b) => (!a && !b) || (!!a && !!b && near(a.x, b.x) && near(a.y, b.y) && near(a.w, b.w) && near(a.h, b.h));

/**
 * Everything wrong with the notice on one sticker — an empty list when it is
 * whole, in its place and in nobody's way.
 */
function noticeFaults(sticker, want) {
  const L = sticker.lines;
  const box = L['.lbl__notice'];
  if (!want) return [box ? 'carries a notice' : '', sticker.noticed ? 'is marked as carrying one' : ''].filter(Boolean);
  if (!box) return ['carries no notice'];
  const faults = [];
  const parts = ['.ntc__head', '.ntc__days', '.ntc__line'].filter((name) => L[name]);
  const said = parts.map((name) => L[name].text).join(' | ');
  const expected = sticker.kind === 'special' ? want.strip : want.box;
  if (said !== expected) faults.push(`says «${said}»`);
  if (!within(box.box, MARGIN)) faults.push(`the box leaves the margin: ${JSON.stringify(box.box)}`);
  // Inside its frame — or, where it gave the frame up for a rule, inside what it has.
  const room = sticker.tight ? box.box : { x: box.box.x + 0.5, y: box.box.y + 0.5, w: box.box.w - 1, h: box.box.h - 1 };
  for (const name of parts) {
    const line = L[name];
    if (!line.ink || !within(line.ink, room, 0.1)) faults.push(`${name} is not whole inside the box: ${JSON.stringify(line.ink)} in ${JSON.stringify(room)}`);
    if (line.over) faults.push(`${name} runs over its line`);
    if (line.cuts) faults.push(`${name} may be cut: its style clips`);
    if (line.ink?.rows !== 1 || line.wrapped) faults.push(`${name} is on ${line.ink?.rows} lines`);
    // 4.4 and 3.4 on a person's, 3.8 and 3.3 on a bag's, 3.3 across one packed by hand — with Arial; a
    // wider face on the machine that runs this may take a few tenths off.
    if (line.size < 2.8) faults.push(`${name} is only ${line.size}mm`);
  }
  for (const [name, line] of Object.entries(L)) {
    if (/notice|ntc__|place__body|place__top|place__names/.test(name)) continue;
    if (touch(box.box, name === '.place__brand' ? line.ink : line.box)) faults.push(`the box is over ${name}`);
  }
  if (sticker.kind === 'bag') {
    const brand = L['.place__brand'].ink;
    if (box.box.x < brand.x + brand.w + 1.5) faults.push(`it is not clear of El Águila: ${box.box.x} / ${brand.x + brand.w}`);
    if (box.box.y + box.box.h > L['.place__farm'].box.y + 0.06) faults.push('the farm is not under it');
  }
  if (sticker.kind === 'special') {
    const names = L['.place__names'];
    if (names.box.y + names.box.h > box.box.y + 0.06) faults.push('the names run into it');
    if (L['.place__foot'].box.y < box.box.y + box.box.h - 0.06) faults.push('the totals are not under it');
    // Under the names there is no pixel to give: the last row ends where the list does.
    if (sticker.names.lowest > sticker.names.floor + 0.06) faults.push(`the last name ends at ${sticker.names.lowest}mm, the list at ${sticker.names.floor}`);
  }
  if (!sticker.noticed) faults.push('is not marked as carrying one');
  return faults;
}

/** Everything wrong with the rest of a sticker: off the paper, squeezed, run over. */
function paperFaults(sticker) {
  const faults = [];
  if (!near(sticker.sheet.w, 100) || !near(sticker.sheet.h, 50)) faults.push(`is ${sticker.sheet.w} × ${sticker.sheet.h} mm`);
  for (const [name, line] of Object.entries(sticker.lines)) {
    if (!within(line.box, PAPER)) faults.push(`${name} is off the paper: ${JSON.stringify(line.box)}`);
  }
  if (sticker.body && sticker.body.needs > sticker.body.has + 0.06) faults.push(`the farm and the house need ${sticker.body.needs}mm of ${sticker.body.has}`);
  // The list of names has always been allowed a pixel and a half past its end — under the letters, where there is none.
  if (sticker.names && sticker.names.lowest > sticker.names.floor + 0.5) faults.push(`the last name ends at ${sticker.names.lowest}mm, the list at ${sticker.names.floor}`);
  return faults;
}

/* ================================================================================== */

await startDatabase();
const site = await startSite();
const kitchen = await open(site, { path: '/', viewport: DESK, gps: null, init: [measuringPrinter] });
check('a page of the kitchen\'s is open', await until(async () => (await kitchen.text()).includes('Panel de la cocina'), { ms: 15000 }));

/* ================================================================================== */
section('A morning\'s stickers: a bag\'s, then a person\'s, one for each container');

const maria = label(person('María López', FULL));
let job = await print(kitchen, {
  bag: on(SOON, bag()),
  labels: [on(SOON, { ...maria, copy: { at: 1, of: 2 } }), on(SOON, { ...maria, copy: { at: 2, of: 2 } })],
});
same('three stickers go to the label printer in one job, the bag\'s first',
  [job.paper, job.stickers.map((one) => one.kind)], ['label', ['bag', 'label', 'label']]);
check('on paper of 100 × 50 mm with no margin', /size:\s*100mm 50mm;\s*margin:\s*0/.test(job.page), job.page);
same('each of them says the kitchen is closed on the 25th of December and the 1st of January, in Spanish',
  job.stickers.map((one) => ['.ntc__head', '.ntc__days', '.ntc__line'].filter((name) => one.lines[name]).map((name) => one.lines[name].text).join(' | ')),
  [BOTH.box, BOTH.box, BOTH.box]);
same('whole, in its box, inside the margin, on nothing else', job.stickers.map((one) => noticeFaults(one, BOTH)), [[], [], []]);
same('and each is a sticker of 100 × 50 mm with everything on it', job.stickers.map(paperFaults), [[], [], []]);
same('what, and under it when — the first no smaller than the second', job.stickers.map((one) => [one.lines['.ntc__head'].size >= 3.3, one.lines['.ntc__days'].size >= 2.8,
  one.lines['.ntc__head'].size >= one.lines['.ntc__days'].size]), [[true, true, true], [true, true, true], [true, true, true]]);
same('on the bag it is beside El Águila, on the first line of the sticker; on a person\'s, over the day',
  [job.stickers[0].lines['.lbl__notice'].box.y < 6, job.stickers[1].lines['.lbl__notice'].box.y > 25], [true, true]);
check('the notice is the one thing on a sticker that cannot be cut: every other line ends in "…" when it is too long',
  job.stickers[1].lines['.lbl__name'].cuts && job.stickers[1].lines['.lbl__note'].cuts && !job.stickers[1].lines['.ntc__days'].cuts);
check('no allergy is on any of them', job.stickers.every((one) => !/cacahuate|sin pollo/i.test(one.text)), job.stickers.map((one) => one.text).join(' || '));
check('what they asked for and the kitchen\'s note still are', /SIN PICANTE · SIN CEBOLLA/.test(job.stickers[1].text) && /Doble tortilla/.test(job.stickers[1].text), job.stickers[1].text);
same('the day, the libreta and which container, along the bottom as ever',
  job.stickers.map((one) => (one.lines['.lbl__foot'] || one.lines['.place__foot']).text), ['23 DIC · R1', '23 DIC · R1 · 012 · 1/2', '23 DIC · R1 · 012 · 2/2']);

// One page each, of the size of the paper: nothing was pushed onto a second one.
const pdf = await kitchen.page.pdf({ preferCSSPageSize: true });
const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page\b(?!s)/g) || []).length;
const sheet = /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(pdf.toString('latin1'));
same('printed, that job is three pages', pages, 3);
check('each of 100 × 50 mm', !!sheet && Math.abs(Number(sheet[1]) - 283.46) < 0.6 && Math.abs(Number(sheet[2]) - 141.73) < 0.6, sheet?.[0]);
if (SHOTS) fs.writeFileSync(`${SHOTS}/etiquetas-23-dic.pdf`, pdf);

/* ================================================================================== */
section('A person\'s sticker: nothing on it moves for the notice');

const KEPT = ['.lbl__qr', '.lbl__name', '.lbl__rule', '.lbl__where', '.lbl__pref', '.lbl__note', '.lbl__foot'];
for (const [what, spec] of PEOPLE) {
  const [withIt] = (await print(kitchen, { labels: [on(SOON, spec)] })).stickers;
  const [plain] = (await print(kitchen, { labels: [on(AFTER, spec)] })).stickers;
  same(`${what}: the notice is whole, in its box, in nobody's way`, [noticeFaults(withIt, BOTH), paperFaults(withIt)], [[], []]);
  same(`${what}: the code, the name and every line under it are where they are with no notice, and the size they are`,
    KEPT.filter((name) => !sameBox(withIt.lines[name]?.box, plain.lines[name]?.box) || withIt.lines[name]?.size !== plain.lines[name]?.size)
      .map((name) => `${name}: ${JSON.stringify(withIt.lines[name])} / ${JSON.stringify(plain.lines[name])}`), []);
  same(`${what}: and after the days have passed there is no notice on it`, [noticeFaults(plain, null), paperFaults(plain)], [[], []]);
}

/* ================================================================================== */
section('A bag\'s sticker: the notice beside El Águila, the farm and the house as they were');

for (const [what, spec] of BAGS) {
  const [withIt] = (await print(kitchen, { bag: on(SOON, spec) })).stickers;
  const [plain] = (await print(kitchen, { bag: on(AFTER, spec) })).stickers;
  same(`${what}: the notice is whole, beside El Águila, over the farm`, [noticeFaults(withIt, BOTH), paperFaults(withIt)], [[], []]);
  const farm = [withIt.lines['.place__farm'], plain.lines['.place__farm']];
  const house = [withIt.lines['.place__where'], plain.lines['.place__where']];
  check(`${what}: the farm is still by far the largest thing on it, and no less than seven eighths of what it is with no notice`,
    farm[0].size >= farm[1].size * 0.875 && farm[0].size > withIt.lines['.ntc__head'].size * 1.3 && (!house[0] || house[0].size <= farm[0].size + 0.01),
    `${farm[0].size} / ${farm[1].size}mm; house ${house[0]?.size} / ${house[1]?.size}`);
  check(`${what}: the house too`, !house[0] || house[0].size >= house[1].size * 0.875, `${house[0]?.size} / ${house[1]?.size}mm`);
  same(`${what}: El Águila is the size it was`, withIt.lines['.place__brand'].size, plain.lines['.place__brand'].size);
  same(`${what}: a farm or a house that fitted on its line still does`, [farm[0].over && !farm[1].over, !!house[0] && house[0].over && !house[1].over], [false, false]);
  same(`${what}: and after the days have passed it is the sticker it was`, [noticeFaults(plain, null), paperFaults(plain)], [[], []]);
}

/* ================================================================================== */
section('A bag packed by hand: the notice under the names, and every name still on it');

for (const [what, spec] of SPECIALS) {
  const [withIt] = (await print(kitchen, { special: on(SOON, spec) })).stickers;
  const [plain] = (await print(kitchen, { special: on(AFTER, spec) })).stickers;
  same(`${what}: the notice is whole, under the names, above the totals`, [noticeFaults(withIt, BOTH), paperFaults(withIt)], [[], []]);
  same(`${what}: every name is on it, whole, as with no notice`, [withIt.names.count, withIt.names.cut, plain.names.cut], [spec.people.length, 0, 0]);
  same(`${what}: ${CROWDED.includes(what) ? 'so many that the notice gives up its box for a rule — and is whole all the same' : 'and the notice has its box'}`,
    withIt.tight, CROWDED.includes(what));
  check(`${what}: the names are no smaller than the smallest a thermal head prints cleanly`, withIt.names.size >= 2.6 - 0.01, `${withIt.names.size}mm`);
  check(`${what}: how many people and containers it carries is still along the bottom`,
    new RegExp(`${spec.people.length} personas · ${spec.people.reduce((sum, one) => sum + one.plates, 0)} comidas`).test(withIt.text), withIt.text);
  same(`${what}: and after the days have passed it is the sticker it was`, [noticeFaults(plain, null), paperFaults(plain)], [[], []]);
}

// Fourteen: more names than a sticker of these has ever held whole. With the notice on it the farm and
// the houses give way, down to the smallest they are ever printed, and all fourteen are there.
const [crowded] = (await print(kitchen, { special: on(SOON, special(crowd(14))) })).stickers;
same('fourteen people in one bag: the notice is whole, and so is every one of the fourteen',
  [noticeFaults(crowded, BOTH), paperFaults(crowded), crowded.names.count, crowded.names.cut], [[], [], 14, 0]);

/* ================================================================================== */
section('Day by day: both days, then the one that is left, then nothing');

const morning = (day) => ({ bag: on(day, bag()), special: on(day, special(crowd(3))), labels: [on(day, maria)] });
for (const [day, want, said] of [[SOON, BOTH, 'both days'], [EVE, BOTH, 'both days'], [BETWEEN, ONE, 'the 1st of January alone'], [LAST, ONE, 'the 1st of January alone']]) {
  job = await print(kitchen, morning(day));
  same(`${day}: a bag's, a bag's by hand and a person's all say ${said}, whole`,
    job.stickers.map((one) => [one.kind, noticeFaults(one, want), paperFaults(one)]), [['bag', [], []], ['special', [], []], ['label', [], []]]);
}
// With one day left to say it is no larger: the box takes the room it took with two, and nothing around it changes for that.
const two = (await print(kitchen, morning(EVE))).stickers;
const one = (await print(kitchen, morning(BETWEEN))).stickers;
same('with one day left to say the box is no taller than with two, on any of them',
  one.map((sticker, at) => sticker.lines['.lbl__notice'].box.h <= two[at].lines['.lbl__notice'].box.h + 0.06), [true, true, true]);
same('and the farm on the bag is the size it was with two', one[0].lines['.place__farm'].size, two[0].lines['.place__farm'].size);
for (const day of ['2027-01-01', '2027-01-02', AFTER, '2027-06-15']) {
  job = await print(kitchen, morning(day));
  same(`${day}: no sticker says anything of it — nobody had to take it off`,
    job.stickers.map((one) => [noticeFaults(one, null), paperFaults(one), /SERVICIO/.test(one.text)]), [[[], [], false], [[], [], false], [[], [], false]]);
}
/* ================================================================================== */
section('The notice can never cost anybody their sticker');

// What the notice measures itself with, broken for the instant a job is laid out — a browser that will
// not answer, a mistake of ours. The stickers must reach the printer all the same: without the notice,
// laid out as they are on a day with nothing to say.
const sabotaged = await kitchen.page.evaluate(async (stickers) => {
  const { printStickers } = await import('/js/ui/print.js');
  const before = window.__jobs.length;
  const real = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = () => { throw new Error('the notice cannot be measured'); };
  try { printStickers(stickers); } finally { Element.prototype.getBoundingClientRect = real; }
  const started = Date.now();
  while (window.__jobs.length === before) {
    if (Date.now() - started > 8000) throw new Error('nothing reached the printer');
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
  return window.__jobs[window.__jobs.length - 1];
}, morning(SOON));
const plainly = await print(kitchen, morning(AFTER));
same('all three stickers still go to the printer', sabotaged.stickers.map((sticker) => sticker.kind), ['bag', 'special', 'label']);
same('without the notice, and with nothing off the paper', sabotaged.stickers.map((sticker) => [noticeFaults(sticker, null), paperFaults(sticker)]), [[[], []], [[], []], [[], []]]);
same('each laid out as it is on a day with nothing to say: the farm, the house, the names, the name',
  sabotaged.stickers.map((sticker) => ['.place__farm', '.place__where', '.place__names', '.lbl__name'].map((name) => sticker.lines[name]?.size ?? null)),
  plainly.stickers.map((sticker) => ['.place__farm', '.place__where', '.place__names', '.lbl__name'].map((name) => sticker.lines[name]?.size ?? null)));
check('and the next job has its notice again', noticeFaults((await print(kitchen, { labels: [on(SOON, maria)] })).stickers[0], BOTH).length === 0);

same('nothing went wrong on the page', kitchen.errors, []);
await kitchen.close();

/* ================================================================================== */
section('A kitchen whose screen is in English: the notice is for whoever opens the container');

const english = await open(site, { path: '/', viewport: DESK, gps: null, lang: 'en', init: [measuringPrinter] });
await until(async () => (await english.text()).length > 40, { ms: 15000 });
job = await print(english, morning(SOON));
same('the day along the bottom is said the way the screen says it', job.stickers.map((one) => /DEC 23 · R1/.test(one.text)), [true, true, true]);
same('and the notice is in Spanish all the same, whole', job.stickers.map((one) => noticeFaults(one, BOTH)), [[], [], []]);
same('nothing went wrong on that page', english.errors, []);
await english.close();

await closeBrowser();
await site.close();
await stopDatabase();
process.exit(tally());
