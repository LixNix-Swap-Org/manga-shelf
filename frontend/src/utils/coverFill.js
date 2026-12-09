// Volume covers the server fetches after POST /api/mangas/:id/autofill-volumes (answer covers_pending, server side
// core/mangaPassion/coverFill.js): the answer does not wait for them, so the detail page of that series reloads quietly a
// few times while they arrive (useCoverFillReload in hooks/useMangaData.js). Module state: the page may open only after
// the answer ("Neuer Manga" from a scan leads to the new series).

export const COVER_FILL_EVENT = 'mangashelf:cover-fill';
// one reload every RELOAD_EVERY_MS for a time that grows with the number of covers
export const RELOAD_EVERY_MS = 3000;
const MIN_WAIT_MS = 6000;
const MAX_WAIT_MS = 30000;
const PER_COVER_MS = 750;

const pending = new Map(); // series id (string) -> time until which the page reloads (ms)

/** How long the page keeps reloading for `count` covers. */
export function coverFillWindow(count) {
  return Math.min(MAX_WAIT_MS, Math.max(MIN_WAIT_MS, count * PER_COVER_MS));
}

/** Notes the covers_pending of an autofill answer for the series `mangaId`; tells an open detail page. */
export function noteCoverFill(mangaId, data, now = Date.now()) {
  const count = Number(data?.covers_pending) || 0;
  if (count <= 0 || mangaId === null || mangaId === undefined || mangaId === '') return;
  const key = String(mangaId);
  pending.set(key, Math.max(pending.get(key) || 0, now + coverFillWindow(count)));
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(COVER_FILL_EVENT, { detail: { mangaId: key } }));
}

/** Until when the page of `mangaId` reloads (ms), or 0 when no covers are on their way. */
export function coverFillUntil(mangaId, now = Date.now()) {
  const key = String(mangaId);
  const until = pending.get(key) || 0;
  if (until <= now) {
    pending.delete(key);
    return 0;
  }
  return until;
}

/** Tests only. */
export function resetCoverFills() {
  pending.clear();
}
