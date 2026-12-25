import { useEffect, useRef, useState } from 'react';
import api from '../../utils/api';

const BUSY_WAIT_MS = 4000;
const RETRY_WAIT_MS = 60000;

/**
 * While a set is open, asks the server for its missing or old prices in small steps (core/modules/cards/sets.js prices);
 * after each step `onStep` loads the set again. Resolves nothing: { pending } is what is left, 0 when all is there.
 */
export default function usePriceLoader(setId, pending, { enabled = true, onStep }) {
  const [left, setLeft] = useState(pending);
  const stepRef = useRef(onStep);
  useEffect(() => { stepRef.current = onStep; });
  useEffect(() => { setLeft(pending); }, [setId, pending]);
  const active = enabled && Boolean(setId) && pending > 0;
  useEffect(() => {
    if (!active) return undefined;
    const abort = new AbortController();
    let timer = null;
    const wait = (ms) => new Promise((resolve) => { timer = setTimeout(resolve, ms); });
    (async () => {
      while (!abort.signal.aborted) {
        let answer;
        try {
          answer = await api.post(`/api/cards/sets/${setId}/prices`, {}, { signal: abort.signal, timeout: 60000 });
        } catch (_) {
          return; // offline or gone: the nightly run or the next visit goes on
        }
        if (abort.signal.aborted) return;
        setLeft(answer.pending);
        if (answer.checked) await stepRef.current?.();
        if (!answer.pending) return;
        if (answer.failed) await wait(RETRY_WAIT_MS);
        else if (answer.busy) {
          await wait(BUSY_WAIT_MS);
          await stepRef.current?.();
        }
      }
    })();
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [active, setId]);
  return left;
}
