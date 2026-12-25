// A button that disappears with its first tap (the toast with "Rückgängig", a bought volume of the shopping list) lets the
// second tap of a double tap fall on whatever moved into its place: the next volume was bought as well.
export const DOUBLE_TAP_MS = 350;
const REACH = 24; // px: a finger does not hit the same spot twice

/**
 * Swallows one more click on the spot of `event` within DOUBLE_TAP_MS. Clicks elsewhere pass, and so do the ones of a
 * keyboard (detail 0).
 */
export function swallowSecondTap(event) {
  if (!event?.detail || typeof window === 'undefined') return;
  const { clientX: x, clientY: y } = event;
  let timer = null;
  const stop = () => {
    clearTimeout(timer);
    window.removeEventListener('click', onClick, true);
  };
  function onClick(e) {
    if (!e.detail || Math.hypot(e.clientX - x, e.clientY - y) > REACH) return;
    e.preventDefault();
    e.stopPropagation();
    stop();
  }
  window.addEventListener('click', onClick, true);
  timer = setTimeout(stop, DOUBLE_TAP_MS);
}
