/**
 * The delivery app's frame: a bar on top, a page that scrolls, and — on the
 * screens that have one thing to do — that one button fixed at the bottom,
 * under the thumb.
 *
 * And the way from one screen to the next. There are no addresses here to
 * type or to mistype: a screen is opened by the one before it and closed by
 * the phone's own back gesture, which is all the navigation a driver should
 * have to think about. Nothing in this frame links anywhere outside the app.
 */

import { h, mount, $ } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { t } from '../lib/i18n.js';

const host = () => $('#app');

/**
 * Draws one screen.
 *
 * @param {object} view
 * @param {string} view.title
 * @param {string} [view.subtitle]
 * @param {boolean} [view.back]      show the chevron (the phone's back does the same)
 * @param {Node[]}  [view.actions]   buttons at the right of the bar
 * @param {Node}    view.body
 * @param {Node}    [view.foot]      fixed at the bottom
 * @param {boolean} [view.bare]      the bar says nothing: the screen under it carries the name
 *                                   itself, large (the door). With no buttons either, the bar is
 *                                   only the room the phone's own clock needs.
 */
export function frame({ title, subtitle, back = false, actions = [], body, foot = null, bare = false }) {
  const root = host();
  // The page keeps its place when the same screen is drawn again — a list
  // that jumps to the top every time a stop is saved is a list nobody can use.
  const was = root.querySelector('.ent-page');
  const same = root.dataset.screen === title;
  const keep = was && same ? was.scrollTop : 0;
  root.dataset.screen = title;
  // A screen that was not the one showing comes in; one drawn again — a stop
  // saved, a mark from the other van — is simply there, with nothing moving.
  const page = h(`main.ent-page${same ? '' : '.ent-page--in'}`, body);

  mount(root,
    h(`header.ent-top${bare ? '.ent-top--bare' : ''}${bare && !actions.length ? '.ent-top--empty' : ''}`,
      bare ? null : (back
        ? h('button.ent-top__btn', { type: 'button', 'aria-label': t('Volver'), onclick: () => goBack() }, icon('chevronL'))
        : h('span.ent-top__mark', icon('truck'))),
      bare
        ? h('span.sr-only', title)
        : h('div.ent-top__title',
            h('span.truncate', title),
            subtitle ? h('span.ent-top__sub.truncate', subtitle) : null),
      bare ? h('span.ent-top__gap') : null,
      actions),
    page,
    foot ? h('footer.ent-foot', foot) : null);
  if (keep) page.scrollTop = keep;
  // Coming in happens once. A screen that fills itself in again without
  // passing through here — the keypad at every digit — must not do it again.
  if (!same) setTimeout(() => page.classList.remove('ent-page--in'), 480);
}

/**
 * A way to redraw a screen that waits for any sheet open over it to close.
 *
 * Data arrives whenever it arrives — a mark from the other van, a farm the
 * office just renamed — and redrawing the screen underneath would tear down
 * the sheet somebody is in the middle of: the GPS reading, a picker. So the
 * redraw is put off until the sheet is gone, and then it happens.
 *
 * @param {Function} draw
 * @returns {Function & { cancel: Function }}
 */
export function calm(draw) {
  let timer = null;
  const attempt = () => {
    clearTimeout(timer);
    if (document.querySelector('.scrim:not(.scrim--closing)')) {
      timer = setTimeout(attempt, 400);
      return;
    }
    draw();
  };
  attempt.cancel = () => clearTimeout(timer);
  return attempt;
}

/**
 * A button for the right of the bar. With `text` it says what it is as well
 * as showing it — for the one on a screen that somebody has to find while
 * driving.
 */
export const barButton = (name, { label, text = '', onClick }) =>
  h(`button.ent-top__btn${text ? '.ent-top__btn--text' : ''}`, {
    type: 'button', 'aria-label': label, title: label, onclick: onClick,
  }, icon(name), text ? h('span', text) : null);

/* --- From one screen to the next ---------------------------------------------- */

const stack = [];        // [{ open, params, close }]

function show(entry) {
  entry.close = entry.open(entry.params) || null;
}

function closeTop() {
  const top = stack[stack.length - 1];
  try { top?.close?.(); } catch { /* a screen that fails to tidy up still has to go */ }
  if (top) top.close = null;
}

/** Opens a screen on top of the one showing. `open(params)` draws it and may return how to tidy up. */
export function go(open, params = {}) {
  closeTop();
  const entry = { open, params, close: null };
  stack.push(entry);
  try { history.pushState({ dl: stack.length }, ''); } catch { /* no history: the chevron still works */ }
  show(entry);
}

/** Starts over from one screen: signing in, signing out. */
export function reset(open, params = {}) {
  closeTop();
  stack.length = 0;
  const entry = { open, params, close: null };
  stack.push(entry);
  try { history.replaceState({ dl: 1 }, ''); } catch { /* as above */ }
  show(entry);
}

/** Puts another screen in the place of the one showing: back goes to the one before both. */
export function replace(open, params = {}) {
  closeTop();
  const entry = { open, params, close: null };
  if (stack.length) stack[stack.length - 1] = entry; else stack.push(entry);
  show(entry);
}

/** Draws the screen showing again, from scratch. */
export function redraw() {
  const top = stack[stack.length - 1];
  if (!top) return;
  closeTop();
  show(top);
}

function pop() {
  if (stack.length <= 1) return false;
  closeTop();
  stack.pop();
  show(stack[stack.length - 1]);
  return true;
}

/** Back one screen — what the chevron does, and the phone's back gesture. */
export function goBack() {
  if (stack.length <= 1) return;
  // Through the browser, so its own history stays in step with the screens.
  if (history.state?.dl) history.back(); else pop();
}

/** How many screens are open. */
export const depth = () => stack.length;

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    // A sheet open over the screen is what "back" closes first.
    const sheet = document.querySelector('.scrim:not(.scrim--closing)');
    if (sheet) {
      try { history.pushState({ dl: stack.length }, ''); } catch { /* fine */ }
      sheet.querySelector('.sheet__head button')?.click();
      return;
    }
    pop();
  });
}
