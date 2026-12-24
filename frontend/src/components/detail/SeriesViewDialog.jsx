import { useId } from 'react';
import { RotateCcw, SlidersHorizontal } from 'lucide-react';
import ToolDialog from '../modals/ToolDialog';
import { SERIES_VIEW_PARTS } from '../../hooks/useSeriesView';
import { t } from '../../i18n/index.js';

// i18n
const STYLES = [
  { id: 'classic', label: 'Klassisch', hint: 'Großes Cover mit allen Angaben und Knöpfen.' },
  { id: 'compact', label: 'Kompakt', hint: 'Kleines Cover, die Bände stehen weiter oben.' }
];

/** "Ansicht anpassen" of the series page on a phone (hooks/useSeriesView.js); every change shows at once behind it. */
export default function SeriesViewDialog({ view, onClose }) {
  const ids = useId();
  const compact = view.style === 'compact';
  return (
    <ToolDialog
      id="series-view-dialog"
      title={t('Ansicht anpassen')}
      subtitle={t('Für alle Reihen, nur für dich und auf diesem Gerät.')}
      Icon={SlidersHorizontal}
      width="max-w-md"
      onClose={onClose}
      footer={compact && (
        <button type="button" id="btn-series-view-reset" onClick={view.resetParts} className="btn-secondary text-xs px-4 py-2 inline-flex items-center gap-1.5">
          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" /> {t('Zurücksetzen')}
        </button>
      )}
    >
      <div className="space-y-5">
        <fieldset className="space-y-2">
          <legend className="text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2">{t('Kopf der Reihe')}</legend>
          {STYLES.map((style) => (
            <label
              key={style.id}
              htmlFor={`${ids}-${style.id}`}
              className={`flex items-start gap-3 rounded-xl border px-3.5 py-3 cursor-pointer ${view.style === style.id ? 'border-brand-500/60 bg-brand-500/10' : 'border-slate-800 bg-slate-950/50'}`}
            >
              <input
                id={`${ids}-${style.id}`}
                type="radio"
                name={`${ids}-style`}
                value={style.id}
                checked={view.style === style.id}
                onChange={() => view.setStyle(style.id)}
                aria-labelledby={`${ids}-${style.id}-name`}
                aria-describedby={`${ids}-${style.id}-hint`}
                className="mt-0.5 h-4 w-4 accent-brand-500"
              />
              <span className="min-w-0">
                <span id={`${ids}-${style.id}-name`} className="block text-sm font-semibold text-slate-100">{t(style.label)}</span>
                <span id={`${ids}-${style.id}-hint`} className="block text-xs text-slate-400">{t(style.hint)}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {compact && (
          <fieldset>
            <legend className="text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1">{t('Das zeigen')}</legend>
            {SERIES_VIEW_PARTS.map((part) => (
              <label key={part.id} htmlFor={`${ids}-part-${part.id}`} className="flex items-center gap-3 min-h-[44px] text-sm text-slate-200 cursor-pointer">
                <input
                  id={`${ids}-part-${part.id}`}
                  type="checkbox"
                  data-part={part.id}
                  checked={view.parts[part.id]}
                  onChange={(e) => view.setPart(part.id, e.target.checked)}
                  className="h-4 w-4 accent-brand-500"
                />
                {t(part.label)}
              </label>
            ))}
          </fieldset>
        )}
      </div>
    </ToolDialog>
  );
}
