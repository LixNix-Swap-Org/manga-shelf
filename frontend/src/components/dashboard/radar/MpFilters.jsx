import { useId, useState } from 'react';
import { ChevronDown, Search, X, BookOpen, BuildingComplex, SlidersHorizontal } from 'lucide-react';
import { publisherOptions } from '../../../utils/radarHelpers';
import { MySeriesButton } from './MpMonthNav';
import { t } from '../../../i18n/index.js';

/**
 * Search, publisher and print / my-series filters of the Manga-Passion calendar. `mpCurrent`: mpData is the selected month.
 * `narrow` (phones): search and the button "Filter", which opens "Nur Print-Bände" and the publisher below; its badge
 * counts the ones that are on ("Nur meine Reihen" stands in MpMonthNav).
 */
export default function MpFilters({
  mpData,
  mpCurrent,
  mpPrintOnly,
  setMpPrintOnly,
  mpMySeriesOnly,
  setMpMySeriesOnly,
  mpPublisherFilter,
  setMpPublisherFilter,
  mpSearch,
  setMpSearch,
  filtersActive,
  onResetFilters,
  narrow = false
}) {
  const [panelOpen, setPanelOpen] = useState(false);
  const panelId = useId();
  // the previous month's list stays visible (disabled) while the next month loads
  const options = publisherOptions(mpData?.publishers, 'name', mpPublisherFilter);

  const searchField = (
    <div className={`flex items-center gap-2 bg-slate-950/70 border border-slate-800 rounded-xl px-3 ${narrow ? 'flex-1 min-w-0 min-h-[44px]' : 'py-2 w-full md:w-80'} shadow-inner focus-within:ring-2 focus-within:ring-brand-400 focus-within:border-brand-400`}>
      <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
      <input
        type="text"
        placeholder={t('Reihe, Band oder Verlag...')}
        aria-label={t('Neuerscheinungen durchsuchen')}
        className="w-full bg-transparent border-0 p-0 text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-0 text-base sm:text-xs"
        value={mpSearch}
        onChange={e => setMpSearch(e.target.value)}
      />
      {mpSearch && (
        <button type="button" onClick={() => setMpSearch('')} className="p-1.5 -m-1 rounded text-slate-400 hover:text-white" aria-label={t('Suche leeren')}>
          <X className="w-3 h-3" />
        </button>
      )}
    </div>
  );
  const printButton = (
    <button
      type="button"
      aria-pressed={mpPrintOnly}
      onClick={() => setMpPrintOnly(!mpPrintOnly)}
      className={`tap px-3 py-1.5 rounded-xl text-xs font-medium border transition-all flex items-center gap-1.5 shrink-0 ${
        mpPrintOnly
          ? 'bg-sky-500/20 text-sky-300 border-sky-500/40 shadow-sm font-semibold'
          : 'bg-slate-900/80 text-slate-400 border-slate-800 hover:text-slate-200'
      }`}
    >
      <BookOpen className="w-3.5 h-3.5 text-sky-400" />
      <span>{t('Nur Print-Bände')}</span>
    </button>
  );
  const publisherSelect = (options.length > 0 || mpPublisherFilter !== 'ALL') && (
    <label className={`${narrow ? 'flex-1 basis-40' : ''} min-w-0 max-w-full flex items-center gap-1.5 bg-slate-950/70 hover:bg-slate-900 border border-slate-800 hover:border-slate-700 rounded-xl px-3 py-2 text-xs cursor-pointer transition-all shadow-sm group`}>
      <BuildingComplex className="w-3.5 h-3.5 text-brand-400 shrink-0" />
      <select
        value={mpPublisherFilter}
        onChange={e => setMpPublisherFilter(e.target.value)}
        disabled={Boolean(mpData) && !mpCurrent}
        aria-label={t('Verlag')}
        className="seamless-select filter-chip-select flex-1 min-w-0 truncate font-medium text-slate-200 group-hover:text-white cursor-pointer"
      >
        <option value="ALL" className="bg-slate-900 text-white">{t('Alle Verlage')}</option>
        {options.map(o => (
          // i18n-ignore: publisher name and count
          <option key={o.value} value={o.value} className="bg-slate-900 text-white">
            {o.label}
          </option>
        ))}
      </select>
      <ChevronDown className="w-3 h-3 text-slate-400 group-hover:text-slate-200 pointer-events-none shrink-0" />
    </label>
  );
  const resetButton = filtersActive && (
    <button
      type="button"
      onClick={onResetFilters}
      className="btn-secondary text-xs py-2 px-3 text-slate-400 hover:text-white"
    >
      {t('Filter zurücksetzen')}
    </button>
  );

  if (narrow) {
    const active = [mpPrintOnly, mpPublisherFilter !== 'ALL'].filter(Boolean).length;
    return (
      <div>
        <div className="flex items-stretch gap-2">
          {searchField}
          <button
            type="button"
            id="btn-mp-filters"
            aria-expanded={panelOpen}
            aria-controls={panelId}
            aria-label={active ? t('Filter ({n} aktiv)', { n: active }) : t('Filter')}
            onClick={() => setPanelOpen((v) => !v)}
            className={`shrink-0 min-h-[44px] flex items-center gap-1.5 rounded-xl border px-3 text-[13px] font-semibold ${panelOpen || active ? 'border-sky-700 bg-sky-950/70 text-sky-300' : 'border-slate-700 bg-slate-900/90 text-slate-200'}`}
          >
            <SlidersHorizontal className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{t('Filter')}</span>
            {active > 0 && (
              <span className="min-w-[18px] text-center text-[11px] px-1 py-0.5 rounded-full font-mono font-bold leading-none bg-sky-700 text-white" aria-hidden="true">{active}</span>
            )}
          </button>
        </div>
        <div id={panelId} className={`${panelOpen ? 'flex' : 'hidden'} flex-wrap items-stretch gap-2 pt-2 [&>*]:min-h-[44px]`}>
          {printButton}
          {publisherSelect}
          {resetButton}
        </div>
      </div>
    );
  }

  return (
    <div className="glass-panel p-3.5 sm:p-4 rounded-2xl border border-slate-800/80 flex flex-col md:flex-row justify-between items-stretch md:items-center gap-3">
      {searchField}

      <div className="flex flex-wrap items-center gap-2 min-w-0">
        {printButton}
        <MySeriesButton mpData={mpData} mpCurrent={mpCurrent} mpPrintOnly={mpPrintOnly} mpMySeriesOnly={mpMySeriesOnly} setMpMySeriesOnly={setMpMySeriesOnly} />
        {publisherSelect}
        {resetButton}
      </div>
    </div>
  );
}
