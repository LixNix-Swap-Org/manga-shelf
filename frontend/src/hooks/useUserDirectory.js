import { useEffect, useState } from 'react';
import { apiFetch, readJson } from '../utils/api';
import { cacheOwner, readCache, writeCache } from '../utils/dataCache';

// The accounts the signed-in user may see by name (GET /api/users/directory: people sharing a shelf with them, every
// account for an admin). "Verleihen an" on a shelf with one person offers them, since the shelf has nobody else.
const KEY = 'users-directory';
// a new account shows up after this long without a reload
export const DIRECTORY_MAX_AGE_MS = 10 * 60 * 1000;

const inFlight = new Map();

function load(owner) {
  if (inFlight.has(owner)) return inFlight.get(owner);
  const request = apiFetch('/api/users/directory')
    .then((res) => (res.ok ? readJson(res) : null))
    .catch(() => null)
    .then((data) => {
      inFlight.delete(owner);
      const users = Array.isArray(data?.users) ? data.users : [];
      writeCache(owner, KEY, users);
      return users;
    });
  inFlight.set(owner, request);
  return request;
}

/** `[{ id, username }]` for `user`, asked once per DIRECTORY_MAX_AGE_MS; `enabled: false` asks nothing and gives []. */
export default function useUserDirectory(user, { enabled = true } = {}) {
  const owner = cacheOwner(user);
  const [users, setUsers] = useState(() => (enabled ? readCache(owner, KEY)?.data ?? [] : []));

  useEffect(() => {
    if (!enabled || owner === null) { setUsers([]); return undefined; }
    let live = true;
    const cached = readCache(owner, KEY);
    setUsers(cached?.data ?? []);
    if (!cached || Date.now() - cached.at > DIRECTORY_MAX_AGE_MS) {
      load(owner).then((next) => { if (live) setUsers(next); });
    }
    return () => { live = false; };
  }, [owner, enabled]);

  return users;
}
