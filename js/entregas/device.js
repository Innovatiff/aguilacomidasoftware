/**
 * What kind of phone this is — asked in the two places where it matters.
 *
 * The drivers' phones are iPhones. An iPhone always has Apple's own Maps and
 * may or may not have Google's, so the button that hands a stop over to the
 * phone's map opens the one that is certainly there. And an iPhone treats a
 * page opened in Safari differently from one added to the home screen: the
 * second keeps what it stored, so the app says how to add it.
 */

/** An iPhone or an iPad (which calls itself a Mac, but has a touch screen). */
export function isApple() {
  try {
    const agent = navigator.userAgent || '';
    return /iPhone|iPad|iPod/.test(agent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  } catch { return false; }
}

/** Opened from the home screen, as an app — not as a page in the browser. */
export function isInstalled() {
  try {
    return navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
  } catch { return false; }
}
