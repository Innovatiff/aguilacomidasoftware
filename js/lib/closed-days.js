/**
 * Days the kitchen is closed, said ahead of time on every sticker.
 *
 * A day with no food is news for the people who eat it, and the one thing of
 * the kitchen's that reaches every one of them, every day, is the sticker on
 * their container. So for the three weeks before a closed day every sticker
 * that is printed — a person's, a bag's, a bag packed by hand — carries a box
 * that says so, and stops saying it by itself once the day has passed.
 *
 * In Spanish, whatever language the kitchen's screen is in: it is not for the
 * packer, it is for whoever opens the container.
 *
 * Only the notice. The libretas, the packing lists and what a period costs
 * know nothing of these days.
 */

import { addDays } from './dates.js';

/** The closed days, 'YYYY-MM-DD'. Another one is another line here. */
export const CLOSED_DAYS = [
  '2026-12-25', // Navidad
  '2027-01-01', // Año Nuevo
];

/** How long before a closed day the stickers start to say it, in days. */
export const NOTICE_AHEAD = 21;

const MONTHS = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

const isDay = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''));

/** "25 DE DICIEMBRE" — with no year: it is always the next one. */
function spoken(day) {
  const [, month, date] = day.split('-').map(Number);
  return `${date} DE ${MONTHS[month - 1].toUpperCase()}`;
}

/**
 * The closed days a sticker for `day` announces: the ones after it, and no
 * further off than the three weeks. Not `day` itself — a sticker printed that
 * day is on food that is being served.
 *
 * @param {string} day  'YYYY-MM-DD', the day the food is for
 * @returns {string[]} in order
 */
export function closedAhead(day, closed = CLOSED_DAYS) {
  if (!isDay(day)) return [];
  const until = addDays(day, NOTICE_AHEAD);
  return [...new Set(closed.filter(isDay))].filter((one) => one > day && one <= until).sort();
}

/**
 * What a sticker for `day` says about them, or null when there is nothing to
 * say.
 *
 * `head` and `days` are the two lines of the box on a person's sticker;
 * `line` is the same thing on one line, for the strip across a bag's.
 *
 * @returns {{ head: string, days: string, line: string } | null}
 */
export function closedNotice(day, closed = CLOSED_DAYS) {
  const names = closedAhead(day, closed).map(spoken);
  if (!names.length) return null;
  const head = 'NO HABRÁ SERVICIO';
  if (names.length === 1) {
    const days = `EL ${names[0]}`;
    return { head, days, line: `${head} ${days}` };
  }
  const days = `${names.slice(0, -1).join(', ')} Y ${names[names.length - 1]}`;
  return { head, days, line: `${head}: ${days}` };
}
