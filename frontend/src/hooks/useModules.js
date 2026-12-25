import { useCallback, useEffect, useState } from 'react';
import api, { MODULE_OFF_EVENT } from '../utils/api';
import { dropCache, readCache, writeCache } from '../utils/dataCache';

// The built-in modules ("Bereiche", core/modules/index.js) from GET /api/modules: which parts of the app the server has
// switched on and which this account hides for itself. Kept with the in-memory server copies (utils/dataCache), so a
// logout drops them. A server without the endpoint (before the module system) answers 404: then Anime counts as on and
// every other module as off, as before.
const KEY = 'modules';
const LOADING_KEY = 'modules:loading';
export const FALLBACK = Object.freeze({ modules: [{ id: 'anime', name: 'Anime', beta: false, enabled: true, hidden: false, shown: true }], can_manage: false }); // i18n-ignore: ids and the server's own name

const listeners = new Set();
let loading = false;

const stored = () => readCache(null, KEY)?.data ?? null;

function emit() {
  const data = stored();
  for (const listener of [...listeners]) listener(data);
}

/** Takes an answer of GET/PUT /api/modules. */
export function rememberModules(data) {
  if (!data || !Array.isArray(data.modules)) return;
  writeCache(null, KEY, { modules: data.modules, can_manage: Boolean(data.can_manage) });
  emit();
}

function load(fresh) {
  if (loading || (!fresh && stored())) return;
  loading = true;
  const ticket = writeCache(null, LOADING_KEY, true);
  // no answer (offline, timeout) says nothing about the switches: the last list stays
  api.get('/api/modules')
    .catch((err) => (err?.status === 404 ? null : stored()) || FALLBACK)
    .then((data) => {
      loading = false;
      if (readCache(null, LOADING_KEY) !== ticket) {
        if (listeners.size) load(false);
        return;
      }
      dropCache(null, LOADING_KEY);
      rememberModules(data?.modules ? data : FALLBACK);
    });
}

/** Sets the server switches (admins): `{ films: true }`. Resolves with the new list; rejects with an ApiError. */
export async function setModulesEnabled(enabled) {
  const data = await api.put('/api/modules', { enabled });
  rememberModules(data);
  return data;
}

/** The modules this account hides for itself. Resolves with the new list; rejects with an ApiError. */
export async function setModulesHidden(hidden) {
  const data = await api.put('/api/modules/me', { hidden });
  rememberModules(data);
  return data;
}

/**
 * `{ modules, canManage, loaded, shown(id), enabled(id), reload }`. `shown`: switched on and not hidden by this account;
 * while unknown, Anime counts as shown (it was always there) and the rest as hidden. `enabled: false` asks nothing.
 * `watch`: asks again when the window comes back to the front and when a request ran into a switched-off module, so an
 * open page follows a switch made elsewhere.
 */
export default function useModules({ enabled = true, fresh = false, watch = false } = {}) {
  const [data, setData] = useState(() => stored());

  useEffect(() => {
    const listener = (next) => setData(next);
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, []);

  useEffect(() => {
    if (enabled) load(fresh);
  }, [enabled, fresh]);

  useEffect(() => {
    if (!enabled || !watch) return undefined;
    const again = () => load(true);
    const front = () => { if (document.visibilityState === 'visible') load(true); };
    document.addEventListener('visibilitychange', front);
    window.addEventListener('focus', front);
    window.addEventListener(MODULE_OFF_EVENT, again);
    return () => {
      document.removeEventListener('visibilitychange', front);
      window.removeEventListener('focus', front);
      window.removeEventListener(MODULE_OFF_EVENT, again);
    };
  }, [enabled, watch]);

  const list = (data || FALLBACK).modules;
  const find = useCallback((id) => list.find((m) => m.id === id) || null, [list]);
  return {
    modules: list,
    canManage: Boolean(data?.can_manage),
    loaded: Boolean(data),
    shown: (id) => (find(id) ? Boolean(find(id).shown) : false),
    enabled: (id) => Boolean(find(id)?.enabled),
    reload: () => load(true)
  };
}
