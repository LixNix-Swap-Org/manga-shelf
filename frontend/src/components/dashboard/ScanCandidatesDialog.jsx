import { useState } from 'react';
import { BookOpen, ChevronRight, Plus, Search, X } from 'lucide-react';
import useDialogA11y from '../../hooks/useDialogA11y';
import CoverImage from '../common/CoverImage';
import SeriesPicker from '../scan/SeriesPicker';
import { langFor } from '../common/lang';
import { t } from '../../i18n/index.js';

const ROW = 'w-full min-h-[52px] flex items-center gap-3 p-2 rounded-xl border border-slate-800 bg-slate-900/60 hover:border-brand-500/60 hover:bg-slate-800/60 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400';

/**
 * Barcode scan with one or more series that may fit: the user picks one or another one of the collection, or, as an
 * editor, creates a new one (`newTitle`: the name it would get). Every row goes on at once.
 */
export default function ScanCandidatesDialog({ candidates, bookTitle, newTitle, mangas = [], canEdit, onChoose, onCreateNew, onClose }) {
  const open = Boolean(candidates && candidates.length);
  const dialogRef = useDialogA11y(open);
  const [searching, setSearching] = useState(false);
  if (!open) return null;

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="scan-candidates-title"
      tabIndex={-1}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        onClose();
      }}
      className="outline-none dialog-overlay z-50 bg-black/75 backdrop-blur-sm animate-fade-in"
    >
      <div className="dialog-box glass-panel max-w-md rounded-2xl sm:rounded-3xl p-5 sm:p-6 short:p-4 border border-slate-700/80 shadow-2xl space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id="scan-candidates-title" className="text-lg font-bold text-white">{candidates.length > 1 ? t('Mehrere Reihen passen – bitte auswählen') : t('Welche Reihe ist es?')}</h2>
            {bookTitle && <p className="text-xs text-slate-400 mt-1 truncate">{t('Gescannt: {bookTitle}', { bookTitle })}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('Schließen')}
            className="hit-44 text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-slate-800 transition-colors shrink-0"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <ul className="space-y-2">
          {candidates.map((c, i) => (
            <li key={c.id}>
              <button type="button" onClick={() => onChoose(c)} data-autofocus={i === 0 || undefined} className={ROW}>
                <span className="w-9 h-12 rounded-md overflow-hidden bg-slate-950 border border-slate-800 shrink-0 flex items-center justify-center">
                  <CoverImage
                    src={c.cover_image}
                    alt=""
                    className="w-full h-full object-cover"
                    fallback={<BookOpen className="w-4 h-4 text-slate-400" aria-hidden="true" />}
                  />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-white truncate">{c.title}</span>
                  <span className="block text-xs text-slate-400 truncate">
                    {c.alt_title && <span lang={langFor(c.alt_title)}>{c.alt_title}</span>}
                    {c.alt_title && ' · '}
                    {[c.publisher, t('in deiner Sammlung')].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
              </button>
            </li>
          ))}
          {canEdit && onCreateNew && (
            <li>
              <button type="button" onClick={onCreateNew} className={ROW}>
                <span className="w-9 shrink-0 flex items-center justify-center"><Plus className="w-5 h-5 text-sky-300" aria-hidden="true" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-white">{t('Neue Reihe anlegen')}</span>
                  {newTitle && <span className="block text-xs text-slate-400 line-clamp-2 break-words">{newTitle}</span>}
                </span>
                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
              </button>
            </li>
          )}
          <li>
            <button type="button" aria-expanded={searching} onClick={() => setSearching(!searching)} className={ROW}>
              <span className="w-9 shrink-0 flex items-center justify-center"><Search className="w-5 h-5 text-sky-300" aria-hidden="true" /></span>
              <span className="min-w-0 flex-1 text-sm font-semibold text-white">{t('Andere Reihe aus der Sammlung')}</span>
              <ChevronRight className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${searching ? 'rotate-90' : ''}`} aria-hidden="true" />
            </button>
            {searching && <div className="pt-2"><SeriesPicker mangas={mangas} onPick={onChoose} arrows /></div>}
          </li>
        </ul>
      </div>
    </div>
  );
}
