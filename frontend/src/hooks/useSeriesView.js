// How the head of a series page looks on a phone: compact or classic, and which parts the compact one shows. Each
// account chooses for itself; the choice stays on this device like the other view settings (utils/viewReset.js).
import { useMemo, useSyncExternalStore } from 'react';
import { useIsNarrow } from '../components/common/BottomNav';

export const SERIES_VIEW_KEY = 'mangashelf_series_view';
const EVENT = 'mangashelf:series-view';

// i18n
export const SERIES_VIEW_PARTS = [
  { id: 'credits', label: 'Autor und Verlag', on: true },
  { id: 'status', label: 'Status und Sammelstatus', on: true },
  { id: 'progress', label: 'Fortschritt', on: true },
  { id: 'value', label: 'Sammlungswert', on: true },
  { id: 'actions', label: 'Große Knöpfe „gelesen“ und „fehlen“', on: true },
  { id: 'description', label: 'Beschreibung', on: false }
];

export const seriesViewKey = (userId) => `${SERIES_VIEW_KEY}:${userId ?? 'anon'}`;

/** `{ style: 'compact' | 'classic', parts: { id: boolean } }` of a stored value; anything unreadable is the default. */
export function parseSeriesView(raw) {
  let stored = null;
  try { stored = JSON.parse(raw); } catch (_) { /* damaged entry: the default */ }
  const chosen = stored && typeof stored.parts === 'object' && stored.parts ? stored.parts : {};
  return {
    style: stored?.style === 'classic' ? 'classic' : 'compact',
    parts: Object.fromEntries(SERIES_VIEW_PARTS.map(({ id, on }) => [id, typeof chosen[id] === 'boolean' ? chosen[id] : on]))
  };
}

// with a blocked storage the choice holds until the page is reloaded
const unsaved = new Map();

function readRaw(key) {
  if (unsaved.has(key)) return unsaved.get(key);
  try { return window.localStorage.getItem(key); } catch (_) { return null; }
}

function writeRaw(key, raw) {
  unsaved.delete(key);
  try {
    if (raw === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, raw);
  } catch (_) {
    unsaved.set(key, raw);
  }
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(onChange) {
  window.addEventListener(EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}

/** `{ phone, compact, style, parts, setStyle, setPart, reset }`; `compact` is only ever true on a phone-sized screen. */
export default function useSeriesView(userId) {
  const phone = useIsNarrow();
  const key = seriesViewKey(userId);
  const raw = useSyncExternalStore(subscribe, () => readRaw(key), () => null);
  return useMemo(() => {
    const view = parseSeriesView(raw);
    const save = (next) => writeRaw(key, JSON.stringify({ ...view, ...next }));
    return {
      ...view,
      phone,
      compact: phone && view.style === 'compact',
      setStyle: (style) => save({ style }),
      setPart: (id, on) => save({ parts: { ...view.parts, [id]: Boolean(on) } }),
      reset: () => writeRaw(key, null)
    };
  }, [raw, key, phone]);
}
