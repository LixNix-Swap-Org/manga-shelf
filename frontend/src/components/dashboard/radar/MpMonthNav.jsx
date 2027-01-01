import { Calendar, ChevronLeft, ChevronRight, ChevronDown, Star, RefreshCw, CalendarCheck } from 'lucide-react';
import { buildYearOptions, isCurrentMonth, shiftMonth } from '../../../utils/radarHelpers';
import { t } from '../../../i18n/index.js';

/** "Nur meine Reihen (n)": on phones next to the month's count, from sm on in the filter bar. */
export function MySeriesButton({ mpData, mpCurrent, mpPrintOnly, mpMySeriesOnly, setMpMySeriesOnly, pill = false }) {
  const count = mpCurrent && mpData ? (mpPrintOnly ? mpData.user_series_print_count : mpData.user_series_count) ?? 0 : null;
  return (
    <button
      type="button"
      aria-pressed={mpMySeriesOnly}
      onClick={() => setMpMySeriesOnly(!mpMySeriesOnly)}
      className={`${pill ? 'hit-44 min-h-[32px] rounded-full' : 'tap py-1.5 rounded-xl shrink-0'} px-3 text-xs font-medium border transition-all flex items-center gap-1.5 ${
        mpMySeriesOnly
          ? 'bg-amber-500/20 text-amber-300 border-amber-500/40 shadow-sm font-semibold'
          : pill ? 'bg-slate-900/80 text-slate-300 border-slate-700 hover:text-white' : 'bg-slate-900/80 text-slate-400 border-slate-800 hover:text-slate-200'
      }`}
    >
      <Star className="w-3.5 h-3.5 text-amber-400 shrink-0" />
      <span>{t('Nur meine Reihen ({count})', { count: count ?? '…' })}</span>
    </button>
  );
}

/**
 * Month / year navigation of the Manga-Passion calendar. `mpCurrent`: mpData is the selected month. `narrow` (phones):
 * month, arrows and reload in one row, below it the count, "Heute" (in another month) and "Nur meine Reihen". Up to
 * 1280 px it takes two rows (month picker over the full width with icon-only arrows, then the counts); from 1280 px one
 * row with labelled arrows.
 */
export default function MpMonthNav({
  mpData,
  mpCurrent,
  loadingMp,
  fetchMangaPassionReleases,
  mpYear,
  setMpYear,
  mpMonth,
  setMpMonth,
  handlePrevMonth,
  handleNextMonth,
  handleCurrentMonth,
  mpPrintOnly,
  mpMySeriesOnly = false,
  setMpMySeriesOnly,
  narrow = false,
  GERMAN_MONTHS
}) {
  const now = new Date();
  const yearOptions = buildYearOptions(now.getFullYear(), mpYear);
  const onCurrentMonth = isCurrentMonth(mpYear, mpMonth, now);
  const shown = mpCurrent ? mpData : null;
  const countOrPlaceholder = (value) => (loadingMp ? '...' : shown ? (value ?? 0) : '–');

  const arrowClass = narrow
    ? 'btn-secondary w-11 h-11 !p-0 text-slate-300 flex items-center justify-center shrink-0'
    : 'btn-secondary text-xs p-2.5 text-slate-300 flex items-center justify-center gap-1 shrink-0 sm:w-11 sm:h-11 sm:p-0 xl:w-auto xl:h-auto xl:p-2.5';
  const total = countOrPlaceholder(mpPrintOnly ? shown?.print_count : shown?.total_items);
  const totalUnit = mpPrintOnly ? t('Print') : t('Gesamt');

  const previous = (
    <button
      type="button"
      onClick={handlePrevMonth}
      disabled={loadingMp || !shiftMonth(mpYear, mpMonth, -1)}
      className={arrowClass}
      title={t('Vorheriger Monat')}
      aria-label={t('Vorheriger Monat')}
    >
      <ChevronLeft className="w-4 h-4" aria-hidden="true" />
      <span className="hidden xl:inline">{t('Vorheriger Monat')}</span>
    </button>
  );
  const picker = (
    <div className="flex flex-1 xl:flex-initial min-w-0 justify-center items-center gap-1.5 sm:gap-2 px-2 sm:px-3 py-1.5 [@media(pointer:coarse)]:py-0.5 bg-slate-950/80 border border-slate-800 rounded-xl shadow-inner">
      {!narrow && <Calendar className="w-4 h-4 text-sky-400 shrink-0" aria-hidden="true" />}

      <label className="relative inline-flex items-center cursor-pointer group">
        <select
          value={mpMonth}
          disabled={loadingMp}
          aria-label={t('Monat')}
          onChange={(e) => {
            const m = Number(e.target.value);
            setMpMonth(m);
            fetchMangaPassionReleases(mpYear, m);
          }}
          className="seamless-select text-base font-bold text-white group-hover:text-sky-300 pr-4 py-0.5 cursor-pointer transition-colors [@media(pointer:coarse)]:min-h-[40px]"
        >
          {GERMAN_MONTHS.map((name, idx) => (
            <option key={idx + 1} value={idx + 1} className="bg-slate-900 text-white">
              {name}
            </option>
          ))}
        </select>
        <ChevronDown className="w-3 h-3 text-slate-400 group-hover:text-sky-300 pointer-events-none absolute right-0 transition-colors" />
      </label>

      <label className="relative inline-flex items-center cursor-pointer group">
        <select
          value={mpYear}
          disabled={loadingMp}
          aria-label={t('Jahr')}
          onChange={(e) => {
            const y = Number(e.target.value);
            setMpYear(y);
            fetchMangaPassionReleases(y, mpMonth);
          }}
          className="seamless-select text-base font-bold text-sky-400 group-hover:text-sky-300 pr-4 py-0.5 cursor-pointer transition-colors [@media(pointer:coarse)]:min-h-[40px]"
        >
          {yearOptions.map(y => (
            <option key={y} value={y} className="bg-slate-900 text-white">
              {y}
            </option>
          ))}
        </select>
        <ChevronDown className="w-3 h-3 text-sky-400/70 group-hover:text-sky-300 pointer-events-none absolute right-0 transition-colors" />
      </label>
    </div>
  );
  const next = (
    <button
      type="button"
      onClick={handleNextMonth}
      disabled={loadingMp || !shiftMonth(mpYear, mpMonth, 1)}
      className={arrowClass}
      title={t('Nächster Monat')}
      aria-label={t('Nächster Monat')}
    >
      <span className="hidden xl:inline">{t('Nächster Monat')}</span>
      <ChevronRight className="w-4 h-4" aria-hidden="true" />
    </button>
  );
  const reload = (
    <button
      type="button"
      onClick={() => fetchMangaPassionReleases(mpYear, mpMonth, true)}
      disabled={loadingMp}
      className={narrow ? arrowClass : 'btn-secondary text-xs p-2.5 text-slate-300 flex items-center gap-1.5 shrink-0'}
      title={t('Manga-Passion-Daten neu laden (Cache umgehen)')}
      aria-label={t('Manga-Passion-Daten neu laden')}
    >
      <RefreshCw className={`w-4 h-4 ${loadingMp ? 'animate-spin' : ''}`} />
    </button>
  );
  // back to the current month, whose list starts at the next date
  const today = !onCurrentMonth && handleCurrentMonth && (
    <button
      type="button"
      id="btn-mp-today"
      onClick={handleCurrentMonth}
      disabled={loadingMp}
      className={narrow
        ? 'hit-44 min-h-[32px] rounded-full border border-sky-700 bg-sky-950/70 px-3 text-xs font-semibold text-sky-300 flex items-center gap-1.5 disabled:opacity-60'
        : 'btn-secondary text-xs p-2.5 text-slate-300 flex items-center gap-1 shrink-0'}
      title={t('Zum aktuellen Monat')}
    >
      <CalendarCheck className={narrow ? 'w-3.5 h-3.5' : 'w-4 h-4'} aria-hidden="true" />
      <span>{t('Heute')}</span>
    </button>
  );

  if (narrow) {
    return (
      <div className="space-y-1.5">
        <div id="mp-month-nav" className="flex flex-nowrap items-center gap-1.5">
          {previous}
          {picker}
          {next}
          {reload}
        </div>
        <div className="min-h-[36px] flex flex-wrap items-center justify-end gap-x-2 gap-y-3">
          <p id="mp-month-count" className="mr-auto text-xs text-slate-400">
            <span className="font-mono text-sm font-extrabold text-sky-400">{total}</span> {totalUnit}
          </p>
          {today}
          {setMpMySeriesOnly && (
            <MySeriesButton mpData={mpData} mpCurrent={mpCurrent} mpPrintOnly={mpPrintOnly} mpMySeriesOnly={mpMySeriesOnly} setMpMySeriesOnly={setMpMySeriesOnly} pill />
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="glass-panel p-4 sm:p-5 rounded-2xl border border-slate-800/80 flex flex-col xl:flex-row justify-between items-stretch xl:items-center gap-4 bg-gradient-to-r from-slate-900/90 via-slate-900/70 to-sky-950/30">
      <div className="flex flex-wrap items-center gap-2 w-full xl:w-auto">
        <div id="mp-month-nav" className="flex flex-nowrap items-center gap-2 w-full xl:w-auto">
          {previous}
          {picker}
          {next}
        </div>

        {today}
      </div>

      <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
        <div className="bg-slate-950/70 border border-slate-800 px-3.5 py-2 rounded-xl text-right flex-1 sm:flex-initial">
          <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">{t('Neuerscheinungen')}</p>
          <p className="text-base sm:text-lg font-extrabold text-sky-400 font-mono">
            {total}
            <span className="text-xs text-slate-400 font-normal ml-1">
              {totalUnit}
            </span>
          </p>
        </div>

        <div className="bg-slate-950/70 border border-slate-800 px-3.5 py-2 rounded-xl text-right flex-1 sm:flex-initial">
          <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold flex items-center justify-end gap-1">
            <Star className="w-3 h-3 text-amber-400" /> {t('Aus deinen Reihen')}
          </p>
          <p className="text-base sm:text-lg font-extrabold text-amber-400 font-mono">
            {countOrPlaceholder(mpPrintOnly ? shown?.user_series_print_count : shown?.user_series_count)}
            <span className="text-xs text-slate-400 font-normal ml-1">{t('Bände')}</span>
          </p>
        </div>

        {reload}
      </div>
    </div>
  );
}
