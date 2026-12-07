/**
 * Keeps the phone's screen on while a map is open.
 *
 * A phone on a dashboard that dims and locks after thirty seconds is a map
 * nobody can use: the driver would have to unlock it at every turn. Where
 * the phone lets a page ask (most do), the screen is held on for as long as
 * the map is showing, and let go the moment it is not. Where it does not,
 * nothing happens here and the phone's own "auto-lock" setting decides.
 *
 * The phone takes the hold away whenever the app goes to the background, so
 * it is asked for again each time the app comes back.
 */

/** @returns {Function} the way to let the screen go */
export function keepAwake() {
  let lock = null;
  let wanted = true;

  const ask = async () => {
    if (!wanted || document.visibilityState !== 'visible') return;
    if (typeof navigator === 'undefined' || !navigator.wakeLock?.request) return;
    try {
      lock = await navigator.wakeLock.request('screen');
      // Asked for and let go in the same breath: the map closed meanwhile.
      if (!wanted) { lock.release().catch(() => {}); lock = null; }
    } catch { /* battery saver, or a phone that says no: its own setting decides */ }
  };
  const onShow = () => { if (document.visibilityState === 'visible') ask(); };

  document.addEventListener('visibilitychange', onShow);
  ask();

  return () => {
    wanted = false;
    document.removeEventListener('visibilitychange', onShow);
    try { lock?.release()?.catch?.(() => {}); } catch { /* already gone */ }
    lock = null;
  };
}
