import { useCallback, useEffect, useState } from 'react';
import { apiFetch, readJson } from '../utils/api';
import { cacheOwner, readCache, writeCache } from '../utils/dataCache';

// Whom the account lent to last (GET /api/lend/recent, lend_recent on the server): the same on every device of the
// account, and nobody else sees it. Kept with the in-memory server copies (utils/dataCache), so a logout drops it.
const KEY = 'lend-recent';
// names without an account offered in the lists ("Tom", "ohne Konto")
export const RECENT_NAMES = 3;

const listeners = new Set();
const inFlight = new Map();

/**
 * `{ last, names }` from the items of GET /api/lend/recent (newest first): `last` = the newest person ({ user_id, name },
 * user_id null for a person without an account), `names` = up to RECENT_NAMES names without an account, newest first.
 */
export function lendRecentSummary(items) {
  const list = (Array.isArray(items) ? items : []).filter((i) => i && typeof i.name === 'string' && i.name.trim());
  const last = list[0] ? { user_id: list[0].user_id ?? null, name: list[0].name } : null;
  const names = list.filter((i) => i.user_id === null || i.user_id === undefined).slice(0, RECENT_NAMES).map((i) => i.name);
  return { last, names };
}

function load(owner) {
  if (inFlight.has(owner)) return inFlight.get(owner);
  const request = apiFetch('/api/lend/recent')
    .then((res) => (res.ok ? readJson(res) : null))
    .catch(() => null)
    .then((data) => {
      inFlight.delete(owner);
      // an older server has no such route: nothing to offer, as before
      const items = Array.isArray(data?.items) ? data.items : [];
      writeCache(owner, KEY, items);
      for (const listener of [...listeners]) listener(owner, items);
      return items;
    });
  inFlight.set(owner, request);
  return request;
}

/**
 * `{ last, names, refresh }` for the signed-in `user`; asks the server once per session (and after `refresh()`, which a
 * lending calls). `enabled: false` asks nothing (offline, read-only).
 */
export default function useLendRecent(user, { enabled = true } = {}) {
  const owner = cacheOwner(user);
  const [items, setItems] = useState(() => readCache(owner, KEY)?.data ?? []);

  useEffect(() => {
    const listener = (who, next) => { if (who === owner) setItems(next); };
    listeners.add(listener);
    setItems(readCache(owner, KEY)?.data ?? []);
    if (enabled && owner !== null && !readCache(owner, KEY)) load(owner);
    return () => { listeners.delete(listener); };
  }, [owner, enabled]);

  const refresh = useCallback(() => (owner !== null && enabled ? load(owner) : Promise.resolve([])), [owner, enabled]);
  return { ...lendRecentSummary(items), refresh };
}
