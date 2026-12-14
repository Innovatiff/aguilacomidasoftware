/**
 * El Programador — changes left for a future day.
 *
 * "Two comidas from Monday." "Casa 3 from the 28th." "No pasta from the 1st
 * to the 10th." "He pays $140 on Friday." The office writes it down once, with
 * its date, and the first computer open on that day — a kitchen machine at six
 * in the morning, or one left on overnight — carries it out. Nothing depends
 * on somebody remembering.
 *
 * This file is the arithmetic: what each kind of change does to a client, and
 * how it is put back when it has an end ("hasta"). It reads nothing and writes
 * nothing; `js/data/schedule.js` does the reading and the writing, in
 * transactions, so two computers waking at once carry a change out once.
 *
 * **A set** is one change, on one day, to one thing:
 *
 *   on      the day it takes effect ("YYYY-MM-DD")
 *   until   optional: the last day it holds. The morning after, it goes back
 *           to what it was — but only what nobody touched in between. If
 *           somebody changed the same thing by hand meanwhile, that was a
 *           decision too, and it is not overwritten; the set says so.
 *   kind    what it does — see KINDS
 *   value   what it sets
 *   before  what was there when it was applied, kept for "until"
 *   state   pending → active (applied, waiting for "until") → done;
 *           or cancelled, failed, remind (a reminder waiting to be seen)
 */

import { addDays, today as todayKey, weekdayShort } from './dates.js';
import { sameDiet } from './diet.js';
import { plural } from './format.js';
import { t } from './i18n.js';

/**
 * Every kind of change, in the order the office is offered them.
 *
 *   client  it is about one person, chosen first
 *   ends    it can have an "until"
 *   group   where it sits on the first screen: the person's plan, their
 *           status, new things, money
 */
/*
 * `label` and `sub` are asked for each time they are shown, not worked out
 * once when this file loads: a caja's journal is written in Spanish whatever
 * language its screen is in (`inSpanish`), and a word translated at load time
 * stays in the screen's language for good — the corte of an English caja read
 * "Meals per day · Juan Pérez".
 */
export const KINDS = {
  meals:    { get label() { return t('Comidas al día'); }, get sub() { return t('1, 2 o 3'); }, icon: 'utensils', client: true, ends: true, group: 'plan' },
  days:     { get label() { return t('Días que come'); }, get sub() { return t('Calendario semanal'); }, icon: 'calendar', client: true, ends: true, group: 'plan' },
  location: { get label() { return t('Cambio de ubicación'); }, get sub() { return t('Otra casa u otra farma'); }, icon: 'pin', client: true, ends: true, group: 'plan' },
  diet:     { get label() { return t('No puede comer'); }, get sub() { return t('Agregar o quitar'); }, icon: 'noEat', client: true, ends: true, group: 'plan' },
  info:     { get label() { return t('Teléfono o notas'); }, get sub() { return t('Sus datos'); }, icon: 'edit', client: true, ends: true, group: 'plan' },
  status:   { get label() { return t('Pausar o reactivar'); }, get sub() { return t('O darlo de baja'); }, icon: 'pause', client: true, ends: true, group: 'who' },
  start:    { get label() { return t('Cliente nuevo'); }, get sub() { return t('Que empieza otro día'); }, icon: 'userPlus', client: false, ends: true, group: 'who' },
  farm:     { get label() { return t('Farma nueva'); }, get sub() { return t('Con sus ubicaciones'); }, icon: 'farm', client: false, ends: false, group: 'new' },
  place:    { get label() { return t('Ubicación nueva'); }, get sub() { return t('En una farma'); }, icon: 'pin', client: false, ends: false, group: 'new' },
  charge:   { get label() { return t('Agregar deuda'); }, get sub() { return t('Un cargo ese día'); }, icon: 'plus', client: true, ends: false, group: 'money' },
  payment:  { get label() { return t('Registrar un pago'); }, get sub() { return t('Con su recibo'); }, icon: 'cash', client: true, ends: false, group: 'money' },
  balance:  { get label() { return t('Corregir saldo'); }, get sub() { return t('Dejarlo en lo correcto'); }, icon: 'edit', client: true, ends: false, group: 'money' },
  reminder: { get label() { return t('Recordatorio'); }, get sub() { return t('Un aviso ese día'); }, icon: 'bell', client: true, ends: false, group: 'money' },
};

/** Kinds whose change lives on the client document and goes back on "until". */
const ON_CLIENT = new Set(['meals', 'days', 'location', 'diet', 'info', 'status', 'start']);
export const isClientChange = (kind) => ON_CLIENT.has(kind);

const STATUS_WORD = { active: 'activo', paused: 'en pausa', inactive: 'dado de baja' };
const sorted = (days) => [...new Set((days || []).map(Number))].sort((a, b) => a - b);
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
// The short day names of dates.js, asked at each call (2023-01-01 was a Sunday).
const WEEK = (d) => weekdayShort(addDays('2023-01-01', d));
const daysWord = (days) => {
  const list = sorted(days);
  if (list.join() === '1,2,3,4,5,6') return t('lunes a sábado');
  if (list.join() === '0,1,2,3,4,5,6') return t('todos los días');
  if (list.join() === '1,2,3,4,5') return t('lunes a viernes');
  return [1, 2, 3, 4, 5, 6, 0].filter((d) => list.includes(d)).map((d) => WEEK(d)).join(', ') || t('ningún día');
};
const meals = (n) => plural(n, 'comida', 'comidas');
const dollars = (n) => `$${Number(n || 0).toFixed(2)}`;

/** What a set does, in words: "pasa a 2 comidas". */
export function changeWords(set, farms = []) {
  const v = set.value || {};
  switch (set.kind) {
    case 'meals': return t('pasa a {meals} al día', { meals: meals(v.mealsPerDay) });
    case 'days': return t('come {days}', { days: daysWord(v.deliveryDays) });
    case 'location': {
      const farm = farms.find((one) => one.id === v.farmId);
      const place = (farm?.locations || []).find((one) => one.id === v.locationId);
      return t('se cambia a {place}', {
        place: [farm?.name || v.farmName, place?.name || v.locationName].filter(Boolean).join(' · '),
      });
    }
    case 'diet': return [
      (v.add || []).length ? t('no puede comer: {list}', { list: v.add.join(', ') }) : '',
      (v.remove || []).length ? t('ya puede comer: {list}', { list: v.remove.join(', ') }) : '',
    ].filter(Boolean).join(' · ');
    case 'info': return [
      v.phone !== undefined ? t('teléfono {phone}', { phone: v.phone || t('(sin teléfono)') }) : '',
      v.notes !== undefined ? t('notas: «{notes}»', { notes: v.notes || t('ninguna') }) : '',
    ].filter(Boolean).join(' · ');
    case 'status': return v.status === 'active' ? t('vuelve a estar activo')
      : v.status === 'paused' ? t('se pone en pausa') : t('se da de baja');
    case 'start': return t('empieza');
    case 'farm': return `${t('se da de alta la farma {name}', { name: v.name })}`
      + `${(v.locations || []).length ? ` (${v.locations.join(', ')})` : ''}`;
    case 'place': {
      const words = { names: (v.names || []).join(', '), farm: set.farmName };
      if (set.farmName) {
        return v.names?.length > 1 ? t('se agregan las ubicaciones {names} a {farm}', words)
          : t('se agrega la ubicación {names} a {farm}', words);
      }
      return v.names?.length > 1 ? t('se agregan las ubicaciones {names}', words)
        : t('se agrega la ubicación {names}', words);
    }
    case 'charge': return t('se le carga {amount} — {reason}', { amount: dollars(v.amount), reason: v.reason || '' });
    case 'payment': return t('se registra su pago de {amount}', { amount: dollars(v.amount) });
    case 'balance': return t('su saldo queda en {amount} — {note}', { amount: dollars(v.target), note: v.note || '' });
    case 'reminder':
      if (!v.amount) return t('recordatorio: {note}', { note: v.note || '' });
      return v.note ? t('recordatorio: paga {amount} — {note}', { amount: dollars(v.amount), note: v.note })
        : t('recordatorio: paga {amount}', { amount: dollars(v.amount) });
    default: return '';
  }
}

/**
 * What applying a set does to its client.
 *
 * @param {object} set
 * @param {object} client   as it is now
 * @param {object} [ctx]
 * @param {object[]} [ctx.farms]
 * @returns {{ patch: object, before: object, log?: object } | { skip: string }}
 *   `patch` goes on the client; `before` is kept on the set for "until";
 *   `log` is a status entry to append. `skip` says why nothing happens.
 */
export function applyChange(set, client, { farms = [] } = {}) {
  if (!client) return { skip: 'Ese cliente ya no existe.' };
  const v = set.value || {};

  switch (set.kind) {
    case 'meals': {
      const n = Math.max(1, Math.min(6, Math.round(Number(v.mealsPerDay) || 0)));
      return { patch: { mealsPerDay: n }, before: { mealsPerDay: Number(client.mealsPerDay) || 1 } };
    }
    case 'days': {
      return {
        patch: { deliveryDays: sorted(v.deliveryDays) },
        before: { deliveryDays: sorted(client.deliveryDays) },
      };
    }
    case 'location': {
      const farm = farms.find((one) => one.id === v.farmId);
      const place = (farm?.locations || []).find((one) => one.id === v.locationId);
      if (!farm || !place) return { skip: 'Esa ubicación ya no existe.' };
      const patch = {
        farmId: farm.id, farmName: farm.name || '', locationId: place.id, locationName: place.name,
      };
      // Another farm brings that farm's delivery window and days of grace, as
      // moving somebody by hand does; their pay day and their days stay theirs.
      if (farm.id !== client.farmId) {
        patch.deliveryWindow = farm.deliveryWindow || client.deliveryWindow || '';
        if (farm.graceDays !== undefined) patch.graceDays = farm.graceDays;
      }
      const before = Object.fromEntries(Object.keys(patch).map((key) => [key, client[key] ?? '']));
      return { patch, before };
    }
    case 'diet': {
      const tags = Array.isArray(client.tags) ? client.tags : [];
      const remove = (v.remove || []).filter(Boolean);
      const add = (v.add || []).filter(Boolean);
      const kept = tags.filter((tag) => !remove.some((one) => sameDiet(one, tag)));
      // Written the way it is already written on them, if it is already there.
      const added = add.filter((one) => !kept.some((tag) => sameDiet(tag, one)));
      const removed = tags.filter((tag) => remove.some((one) => sameDiet(one, tag)));
      return {
        patch: { tags: [...kept, ...added] },
        // What this set itself added and took away, so "until" undoes exactly that.
        before: { added, removed },
      };
    }
    case 'info': {
      const patch = {};
      if (v.phone !== undefined) patch.phone = String(v.phone || '').trim();
      if (v.notes !== undefined) patch.notes = String(v.notes || '').trim();
      const before = Object.fromEntries(Object.keys(patch).map((key) => [key, client[key] ?? '']));
      return { patch, before };
    }
    case 'status': {
      const status = ['active', 'paused', 'inactive'].includes(v.status) ? v.status : 'paused';
      if (client.status === status) return { skip: `Ya estaba ${STATUS_WORD[status]}.` };
      const patch = { status };
      // Brought back after a last day that went by: that day is over.
      if (status === 'active' && client.endsOn && client.endsOn < set.on) patch.endsOn = '';
      // Made active before the day they were going to start: this is the day
      // they start. Left on the later one, billing went on reading that as
      // their first day and never charged the fortnight they began eating in
      // (see `startingEarly` in js/data/clients.js, which is the same by hand).
      if (status === 'active') {
        if (client.startsOn && client.startsOn > set.on) patch.startsOn = set.on;
        if (client.startedOn && client.startedOn > set.on) patch.startedOn = set.on;
      }
      return {
        patch, before: { status: client.status || 'active' },
        log: { on: set.on, status, prog: set.id || '' },
      };
    }
    case 'start': {
      // Registered ahead, on pause, waiting for this morning.
      if (client.status === 'active') return { skip: 'Ya estaba activo.' };
      // Called off before their first day: the office marked them «Ya no
      // pide». That was the later word, and a start left on the books must
      // not put them back in the libreta — packed, and billed from then on.
      if (client.status === 'inactive') return { skip: 'Se dio de baja antes de empezar.' };
      const patch = { status: 'active' };
      // With an end, the last day is the "until": the morning after, the pause
      // that "Hasta cuándo come" already does puts them on pause by itself.
      if (set.until) patch.endsOn = set.until;
      return {
        patch, before: { status: client.status || 'paused' },
        log: { on: set.on, status: 'active', prog: set.id || '' },
      };
    }
    default:
      return { skip: 'No es un cambio de cliente.' };
  }
}

/**
 * What putting a set back does, the morning after its "until".
 *
 * Only what is still as the set left it. A field somebody changed by hand in
 * the meantime is skipped, and named, so the office can see why it did not go
 * back.
 *
 * @returns {{ patch: object, skipped: string[], log?: object }}
 */
export function revertChange(set, client, { farms = [] } = {}) {
  const b = set.before || {};
  const back = addDays(set.until, 1);
  if (!client) return { patch: {}, skipped: ['el cliente ya no existe'] };
  const skipped = [];
  const patch = {};
  const keep = (field, now, was, label) => {
    if (same(now, set.applied?.[field])) patch[field] = was;
    else skipped.push(label);
  };

  switch (set.kind) {
    case 'meals': keep('mealsPerDay', Number(client.mealsPerDay), b.mealsPerDay, 'las comidas'); break;
    case 'days': keep('deliveryDays', sorted(client.deliveryDays), sorted(b.deliveryDays), 'los días'); break;
    case 'location': {
      const still = client.farmId === set.applied?.farmId && client.locationId === set.applied?.locationId;
      const farm = farms.find((one) => one.id === b.farmId);
      const place = (farm?.locations || []).find((one) => one.id === b.locationId);
      if (!still) skipped.push('la ubicación');
      else if (!farm || !place) skipped.push('la ubicación de antes, que ya no existe');
      else Object.assign(patch, b, { farmName: farm.name || b.farmName, locationName: place.name });
      break;
    }
    case 'diet': {
      const tags = Array.isArray(client.tags) ? client.tags : [];
      const kept = tags.filter((tag) => !(b.added || []).some((one) => sameDiet(one, tag)));
      const returned = (b.removed || []).filter((one) => !kept.some((tag) => sameDiet(tag, one)));
      patch.tags = [...kept, ...returned];
      break;
    }
    case 'info':
      if ('phone' in b) keep('phone', client.phone ?? '', b.phone, 'el teléfono');
      if ('notes' in b) keep('notes', client.notes ?? '', b.notes, 'las notas');
      break;
    case 'status': {
      if (client.status === set.applied?.status) {
        patch.status = b.status;
        return { patch, skipped, log: { on: back, status: b.status, prog: set.id || '' } };
      }
      skipped.push('el estado');
      break;
    }
    default: break;
  }
  return { patch, skipped };
}

/** A moment the database wrote, in ms; 0 when there is none. */
const stampOf = (at) => {
  if (at && typeof at.toMillis === 'function') return at.toMillis();
  if (at && typeof at.seconds === 'number') return at.seconds * 1000 + (at.nanoseconds || 0) / 1e6;
  return Number(at) || 0;
};

/** When a set was written down, in ms. One still on its way to the server is the newest there is. */
const madeAt = (set) => {
  const at = set?.createdAt;
  if (at && typeof at.toMillis === 'function') return at.toMillis();
  if (at && typeof at.seconds === 'number') return at.seconds * 1000 + (at.nanoseconds || 0) / 1e6;
  return Number.MAX_SAFE_INTEGER;
};

/**
 * Sets whose day has come and that have not been carried out — by their day,
 * and within a day in the order they were planned. (It was by their id, which
 * is random: "2 comidas" and then "3 comidas" for the same morning could be
 * applied the other way round, and the first one planned was the one left.)
 */
export const dueNow = (sets, day = todayKey()) => (sets || [])
  .filter((set) => set.state === 'pending' && set.on && set.on <= day)
  .sort((a, b) => a.on.localeCompare(b.on) || madeAt(a) - madeAt(b)
    || String(a.id).localeCompare(String(b.id)));

/**
 * Sets carried out whose "until" has passed: to be put back — by the day they
 * end, and of those that end together the last one applied first. Each goes
 * back only over what it left (`revertChange`), so two changes that were put
 * one on top of the other come off like two coats.
 */
export const dueBack = (sets, day = todayKey()) => (sets || [])
  .filter((set) => set.state === 'active' && set.until && set.until < day)
  .sort((a, b) => a.until.localeCompare(b.until) || stampOf(b.appliedAt) - stampOf(a.appliedAt)
    || String(b.on || '').localeCompare(String(a.on || '')));

/** Waiting for somebody: a reminder that came up, or one that failed. */
export const needsEyes = (sets) => (sets || [])
  .filter((set) => set.state === 'remind' || set.state === 'failed');

/**
 * What the kitchen should hear about ahead: changes to who eats, what and
 * where, coming in the next `days` days — newest day last.
 */
export const comingUp = (sets, day = todayKey(), days = 7) => (sets || [])
  .filter((set) => set.state === 'pending' && set.on > day && set.on <= addDays(day, days)
    && isClientChange(set.kind) && set.kind !== 'info')
  .sort((a, b) => a.on.localeCompare(b.on));

/**
 * The people as the Programador will have left them by the morning of `day`.
 *
 * A count for a day that has not come — what the vans carry tomorrow — has to
 * be made with the people of that day: "two comidas from Monday" is written
 * down today and carried out on Monday. This carries out, in memory and in
 * the order the runner would, every change to a client still waiting whose
 * day comes on or before `day`, and puts back every one whose "until" ends
 * before it. Nothing is read and nothing is written.
 *
 * It is a forecast, and says what is known now: a change somebody makes by
 * hand in between is not in it, and neither is a change whose client has been
 * deleted. One that cannot be worked out is left out rather than stopping the
 * rest — the morning itself, with the real runner, has the last word.
 *
 * @param {string}   day      "YYYY-MM-DD", later than today
 * @param {object[]} clients  everybody, as they are now
 * @param {object[]} sets     the Programador's open sets
 * @param {object}   [ctx]    `{ farms }`
 * @returns {object[]} the same people in the same order, changed where a set changes them
 */
export function clientsBy(day, clients, sets, { farms = [] } = {}) {
  const people = new Map((clients || []).map((client) => [client.id, client]));
  const steps = [];
  for (const set of sets || []) {
    if (!set || !isClientChange(set.kind) || !set.clientId || !set.on) continue;
    // A new client's "until" is their last day, which is on their record: nothing to put back.
    const ends = !!set.until && set.kind !== 'start';
    if (set.state === 'pending' && set.on <= day) {
      steps.push({ on: set.on, back: false, set });
      if (ends && set.until < day) steps.push({ on: addDays(set.until, 1), back: true, set });
    } else if (set.state === 'active' && ends && set.until < day) {
      steps.push({ on: addDays(set.until, 1), back: true, set });
    }
  }
  // Day by day; within a day what goes back before what starts, as the runner
  // does it (`runSchedule`): "2 comidas this week, 3 the next" is two changes
  // meeting on one morning, and the first has to come off before the second
  // goes on. Of those going back together, the last one put on first.
  steps.sort((a, b) => a.on.localeCompare(b.on) || Number(b.back) - Number(a.back)
    || (a.back
      ? String(b.set.on).localeCompare(String(a.set.on)) || madeAt(b.set) - madeAt(a.set)
      : madeAt(a.set) - madeAt(b.set))
    || String(a.set.id).localeCompare(String(b.set.id)));

  const done = new Map();      // set id → what carrying it out here left on it
  for (const { set, back } of steps) {
    const client = people.get(set.clientId);
    if (!client) continue;
    try {
      if (!back) {
        const result = applyChange(set, client, { farms });
        if (result.skip) continue;
        people.set(client.id, { ...client, ...result.patch });
        done.set(set.id, { before: result.before, applied: result.patch });
      } else {
        // One still pending that was skipped above has nothing to go back to.
        if (set.state === 'pending' && !done.has(set.id)) continue;
        const { patch } = revertChange({ ...set, ...(done.get(set.id) || {}) }, client, { farms });
        if (patch && Object.keys(patch).length) people.set(client.id, { ...client, ...patch });
      }
    } catch { /* an odd set: the count goes on without it */ }
  }
  return (clients || []).map((client) => people.get(client.id) || client);
}
