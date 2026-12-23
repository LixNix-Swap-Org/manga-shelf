import { useEffect, useState } from 'react';
import api from '../utils/api';

const NONE = Object.freeze([]);

/** "Dazu gehört" of a series (GET /api/related/mangas/:id, module `related`); [] while off, loading, failed or empty. */
export default function useRelatedEntries(mangaId, enabled) {
  const [answer, setAnswer] = useState({ id: null, items: NONE });
  useEffect(() => {
    if (!enabled || !mangaId) return undefined;
    const controller = new AbortController();
    // an addition to the page: without an answer it stays away, the page itself needs nothing from it
    api.get(`/api/related/mangas/${mangaId}`, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setAnswer({ id: mangaId, items: Array.isArray(data?.items) ? data.items : NONE }); })
      .catch(() => {});
    return () => controller.abort();
  }, [mangaId, enabled]);
  return enabled && answer.id === mangaId ? answer.items : NONE;
}
