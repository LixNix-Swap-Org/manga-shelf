import { useId } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import useDialogA11y from '../../hooks/useDialogA11y';
import { t } from '../../i18n/index.js';

/** The dialog frame of the module "Karten": title, close button, Escape and a tap beside it close. */
export default function CardFrame({ title, titleClass = '', onClose, size = 'max-w-xl', testId, children }) {
  const id = useId();
  const ref = useDialogA11y(true, { onClose });
  return createPortal(
    <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} tabIndex={-1}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}
      className="outline-none dialog-overlay z-50 bg-black/80 backdrop-blur-sm animate-fade-in">
      <div data-testid={testId} className={`dialog-box glass-panel ${size} rounded-2xl sm:rounded-3xl border border-slate-700/80 shadow-2xl p-4 sm:p-6 space-y-4`}>
        <div className="flex items-start justify-between gap-3">
          <h2 id={`${id}-title`} className={`text-lg font-bold text-white min-w-0 break-words ${titleClass}`}>{title}</h2>
          <button type="button" onClick={onClose} aria-label={t('Schließen')} className="hit-44 text-slate-400 hover:text-white p-1 shrink-0"><X className="w-5 h-5" aria-hidden="true" /></button>
        </div>
        {children}
      </div>
    </div>,
    document.body
  );
}
