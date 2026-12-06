// The start page notice "Neue Bände" (GET /api/new-volumes/notice, core/handlers/newVolumesNotice.js): what the daily
// check added or switched to "Fehlt" in series where the account owns volumes, until the account closes it.
import api from './api.js';

export const loadNewVolumesNotice = () => api.get('/api/new-volumes/notice');

export const closeNewVolumesNotice = (runId) => api.post('/api/new-volumes/notice/seen', { run_id: runId });

/**
 * Released (now "Fehlt"), announced ("Erscheint bald") and postponed volumes of a notice, each with its series. A
 * postponed volume carries `moved_from` (the earlier date); one that is only postponed (`moved_only`) is no new volume.
 */
export function splitNotice(series = []) {
  const released = [];
  const announced = [];
  const moved = [];
  for (const s of series) {
    for (const v of s.volumes || []) {
      const item = { ...v, series: s };
      if (v.moved_from) moved.push(item);
      if (v.moved_only) continue;
      (v.status === 'Fehlt' ? released : announced).push(item);
    }
  }
  return { released, announced, moved };
}

/** Volume numbers as short runs: ['9', '10', '11', '13'] → '9–11, 13'; anything not a whole number stays as it is. */
export function volumeRuns(numbers) {
  const out = [];
  let start = null;
  let prev = null;
  const flush = () => {
    if (start === null) return;
    out.push(prev - start >= 2 ? `${start}–${prev}` : (prev === start ? String(start) : `${start}, ${prev}`));
    start = null;
  };
  for (const raw of numbers) {
    const n = /^\d+$/.test(String(raw)) ? Number(raw) : null;
    if (n === null) {
      flush();
      out.push(String(raw));
    } else if (start !== null && n === prev + 1) {
      prev = n;
    } else {
      flush();
      start = n;
      prev = n;
    }
  }
  flush();
  return out.join(', ');
}

/** Up to three "Title 23" labels, "…" when there are more. */
export function shortList(items) {
  const labels = items.slice(0, 3).map((v) => `${v.series.title} ${v.volume_number}`);
  return items.length > 3 ? `${labels.join(', ')} …` : labels.join(', ');
}
