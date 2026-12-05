// The start page notice "Neue Bände" (GET /api/new-volumes/notice, core/handlers/newVolumesNotice.js): what the daily
// check added or switched to "Fehlt" in series where the account owns volumes, until the account closes it.
import api from './api.js';

export const loadNewVolumesNotice = () => api.get('/api/new-volumes/notice');

export const closeNewVolumesNotice = (runId) => api.post('/api/new-volumes/notice/seen', { run_id: runId });

/** Released (now "Fehlt") and announced ("Erscheint bald") volumes of a notice, each with its series. */
export function splitNotice(series = []) {
  const released = [];
  const announced = [];
  for (const s of series) {
    for (const v of s.volumes || []) (v.status === 'Fehlt' ? released : announced).push({ ...v, series: s });
  }
  return { released, announced };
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
