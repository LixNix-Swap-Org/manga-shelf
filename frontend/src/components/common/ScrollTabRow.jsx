import { Children, useCallback, useEffect, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';

/**
 * A row of tabs that scrolls sideways on phones and wraps from 640 px. While more tabs follow on the right, the row fades
 * out there and an arrow moves it on. The arrow is for fingers only: every tab stays reachable by keyboard and screen
 * reader. `active` is the chosen tab: when it changes, its button (aria-pressed) is brought into view.
 */
export default function ScrollTabRow({ active, className = '', children, ...props }) {
  const rowRef = useRef(null);
  const [more, setMore] = useState(false);
  const count = Children.toArray(children).length;
  const update = useCallback(() => {
    const row = rowRef.current;
    if (row) setMore(row.scrollWidth - row.clientWidth - row.scrollLeft > 8);
  }, []);

  useEffect(() => {
    const row = rowRef.current;
    const chosen = row?.querySelector('[aria-pressed="true"]');
    if (chosen && row.scrollWidth > row.clientWidth) row.scrollLeft = chosen.offsetLeft - (row.clientWidth - chosen.offsetWidth) / 2;
    update();
  }, [active, count, update]);

  useEffect(() => {
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
    observer?.observe(rowRef.current);
    return () => observer?.disconnect();
  }, [update]);

  const next = () => {
    const row = rowRef.current;
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    row.scrollBy({ left: row.clientWidth * 0.7, behavior: calm ? 'auto' : 'smooth' });
  };

  return (
    <div className="relative">
      <div ref={rowRef} role="group" onScroll={update} className={`relative flex flex-nowrap sm:flex-wrap items-center gap-2 overflow-x-auto sm:overflow-visible no-scrollbar ${className}`} {...props}>
        {children}
      </div>
      {more && (
        <div data-testid="more-tabs" aria-hidden="true" className="sm:hidden pointer-events-none absolute inset-y-px right-0 w-24 flex items-center justify-end bg-gradient-to-l from-slate-950 from-40% to-transparent">
          <button type="button" tabIndex={-1} onClick={next} className="hit-44 pointer-events-auto w-8 h-8 rounded-full border border-slate-700 bg-slate-800 text-slate-200 flex items-center justify-center active:scale-95 transition">
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}
