// The small dialog over the scan list: a sheet from the bottom edge on phones, a card elsewhere. The content scrolls, what
// stands in <SheetFooter> (the main button) stays in view, also above the on-screen keyboard.
import { createContext, useContext, useEffect, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import useDialogA11y from '../../hooks/useDialogA11y';
import { t } from '../../i18n/index.js';

const FooterContext = createContext(null);
// a keyboard takes more than this off the screen, a collapsing address bar less
const KEYBOARD_MIN_PX = 150;

/** The part of the screen the on-screen keyboard leaves free; null where the browser does not tell and while zoomed in. */
function useVisibleBox() {
  const [box, setBox] = useState(null);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport?.addEventListener) return undefined;
    const read = () => setBox((viewport.scale || 1) > 1.01 ? null : { top: viewport.offsetTop || 0, height: viewport.height });
    read();
    viewport.addEventListener('resize', read);
    viewport.addEventListener('scroll', read);
    return () => {
      viewport.removeEventListener('resize', read);
      viewport.removeEventListener('scroll', read);
    };
  }, []);
  return box;
}

/** The fixed bottom of the sheet. A submit button in it names its form (`form={id}`), it stands outside of the form. */
export function SheetFooter({ children }) {
  const target = useContext(FooterContext);
  return target ? createPortal(children, target) : null;
}

export default function ScanSheet({ title, onClose, children }) {
  const dialogRef = useDialogA11y(true, { onClose });
  const titleId = useId();
  const [footer, setFooter] = useState(null);
  const box = useVisibleBox();
  const typing = Boolean(box) && box.height < window.innerHeight - KEYBOARD_MIN_PX;
  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      tabIndex={-1}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key !== 'Escape') return;
        e.preventDefault();
        onClose();
      }}
      style={box ? { top: box.top, height: box.height, bottom: 'auto' } : undefined}
      data-typing={typing || undefined}
      className={`group outline-none fixed inset-0 z-[70] flex justify-center items-end sm:items-center sm:p-4 bg-black/70 animate-fade-in ${typing ? 'pt-1' : 'pt-3'}`}
    >
      <div className="w-full max-w-md max-h-full flex flex-col glass-panel rounded-t-3xl sm:rounded-2xl border border-slate-700/80 shadow-2xl overflow-hidden">
        <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3 short:pt-3 group-data-[typing]:pt-3 group-data-[typing]:pb-2 shrink-0">
          <h2 id={titleId} className="text-lg font-bold text-white min-w-0 break-words line-clamp-3 group-data-[typing]:line-clamp-1 group-data-[typing]:text-base">{title}</h2>
          <button type="button" onClick={onClose} aria-label={t('Schließen')} className="hit-44 text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-slate-800 transition-colors shrink-0">
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>
        <FooterContext.Provider value={footer}>
          <div className="min-h-0 overflow-y-auto overscroll-contain px-5 pb-5 space-y-4">{children}</div>
        </FooterContext.Provider>
        <div ref={setFooter} className="shrink-0 px-5 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))] group-data-[typing]:py-2 border-t border-slate-800 bg-slate-950/60 empty:hidden" />
      </div>
    </div>
  );
}
