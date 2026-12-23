import { useEffect, useRef, useState } from 'react';
import api from '../utils/api';
import { cacheOwner, readCache, writeCache } from '../utils/dataCache';

// The own budget (module "Mein Budget", GET /api/budget): limit, this month and the next three, history. One copy for
// the radar, the shopping list and the statistics, kept with the in-memory server copies per account (utils/dataCache,
// a logout drops it).
const KEY = 'budget';

const listeners = new Set();
let running = null; // { owner, again }

const stored = (owner) => readCache(owner, KEY)?.data ?? null;

function remember(owner, data) {
  writeCache(owner, KEY, data);
  for (const listener of [...listeners]) listener();
}

/** Asks the server again; a call while one is running asks once more afterwards, so the last change always counts. */
async function load(owner) {
  if (running && running.owner === owner) {
    running.again = true;
    return;
  }
  const mine = { owner, again: false };
  running = mine;
  let data = null;
  try {
    data = await api.get('/api/budget');
  } catch (_) {
    // offline or switched off meanwhile: the last figures stay, useModules hides the parts
  }
  // a newer load (another account) took over: this answer is nobody's any more
  if (running !== mine) return;
  running = null;
  if (mine.again) {
    load(owner);
    return;
  }
  if (data && Array.isArray(data.months)) remember(owner, data);
}

/**
 * `{ budget, save, reload }`; `budget` is null while unknown. `enabled: false` (module off, offline) gives null and asks
 * nothing. `refreshKey`: loads again whenever it changes (the shopping list or radar data, which follow every purchase).
 * `save(changes)` stores `{ limit?, orders?, upcoming?, missing? }` and rejects with an ApiError.
 */
export default function useBudget({ user, enabled = true, refreshKey = null }) {
  const owner = cacheOwner(user);
  const [, setTick] = useState(0);
  useEffect(() => {
    const listener = () => setTick((n) => n + 1);
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, []);
  const keyRef = useRef(undefined);
  useEffect(() => {
    if (!enabled || owner === null) {
      keyRef.current = undefined;
      return;
    }
    // the list that is still loading its first data would only ask twice
    if (keyRef.current !== undefined && refreshKey === null) return;
    keyRef.current = refreshKey;
    load(owner);
  }, [enabled, owner, refreshKey]);
  return {
    budget: enabled && owner !== null ? stored(owner) : null,
    reload: () => { if (enabled && owner !== null) load(owner); },
    save: async (changes) => {
      const data = await api.put('/api/budget', changes);
      remember(owner, data);
      return data;
    }
  };
}
