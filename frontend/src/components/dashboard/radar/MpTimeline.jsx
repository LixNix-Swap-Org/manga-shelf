import { useState } from 'react';
import { mpDayLabel, radarViewState, relativeDayTag, shiftMonth, splitMpGroups, isCurrentMonth } from '../../../utils/radarHelpers';
import { Calendar, RefreshCw, CircleCheck, CircleExclamationPoint, ChevronDown, ChevronRight } from 'lucide-react';
import { formatCount, formatShortDay } from '../../../utils/format';
import MpCard, { isDroppedSeries } from './MpCard';
import { t, tn } from '../../../i18n/index.js';

export { isDroppedSeries };

const EMPTY_SET = new Set();
// i18n
const LOADING_TEXT = 'Lade Neuerscheinungen von Manga Passion...';
const GRID = 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-2.5 sm:gap-4';
// phones: of a longer group without a day only the first entry shows, so the way to the next month stays short
const UNDATED_ALL = 3;
const isUndated = (group) => !/^\d{4}-\d{2}-\d{2}$/.test(group.dateKey);
const bandCount = (n) => formatCount(n, 'Band', 'Bände');

/** Heading and cards of one release day. */
function DayGroup({ group, narrow, cards, folds }) {
  const [all, setAll] = useState(false);
  const tag = relativeDayTag(group.dateKey);
  const folded = narrow && folds && !all && isUndated(group) && group.items.length > UNDATED_ALL;
  return (
    <div className="space-y-2.5 sm:space-y-3.5">
      <div className="flex items-center gap-2.5 pb-2 border-b border-slate-800/80">
        <div className="w-8 h-8 shrink-0 rounded-xl bg-gradient-to-tr from-sky-500/20 to-brand-500/20 border border-sky-500/30 flex items-center justify-center text-sky-400 shadow-sm">
          <Calendar className="w-4 h-4" />
        </div>
        <h3 className="flex-1 min-w-0 text-[15px] sm:text-base font-bold text-white flex items-center gap-2">
          <span>{narrow ? mpDayLabel(group) : group.dateLabel}</span>
          {tag && <span className="shrink-0 text-[11px] font-bold rounded-full border border-sky-400/45 bg-sky-500/20 text-sky-300 px-2 py-px">{tag}</span>}
          <span className={`text-xs font-mono font-normal text-slate-400 whitespace-nowrap ${narrow ? 'ml-auto' : ''}`}>
            {narrow ? bandCount(group.items.length) : `(${bandCount(group.items.length)})`}
          </span>
        </h3>
      </div>
      <div className={GRID}>{(folded ? group.items.slice(0, 1) : group.items).map(cards)}</div>
      {folded && (
        <button type="button" onClick={() => setAll(true)} className="w-full min-h-[44px] text-[13px] font-semibold text-sky-300 hover:text-white">
          {tn('{n} weiteren Band zeigen', '{n} weitere Bände zeigen', group.items.length - 1)}
        </button>
      )}
    </div>
  );
}

/** "Schon erschienen": the days of this month before today behind one row; open it lists the days, a tap opens one. */
function PastDays({ groups, open, cards, narrow }) {
  const [shown, setShown] = useState(open);
  // the days that differ from `open`: a search shows them open, otherwise they start closed
  const [flipped, setFlipped] = useState(EMPTY_SET);
  const toggle = (key) => setFlipped((prev) => {
    const next = new Set(prev);
    if (!next.delete(key)) next.add(key);
    return next;
  });
  const count = groups.reduce((sum, group) => sum + group.items.length, 0);
  return (
    <div id="mp-past" className="rounded-2xl border border-slate-800 bg-slate-900/60 overflow-hidden">
      <button
        type="button"
        id="btn-mp-past"
        aria-expanded={shown}
        aria-controls="mp-past-days"
        onClick={() => setShown((v) => !v)}
        className="w-full min-h-[48px] px-3.5 py-2 flex items-center gap-2.5 text-left text-[13px] sm:text-sm hover:bg-slate-800/40 transition-colors"
      >
        <CircleCheck className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
        <span className="flex-1 min-w-0 flex flex-wrap items-baseline gap-x-2.5">
          <span className="font-semibold text-slate-200">{t('Schon erschienen')}</span>
          <span className="text-xs text-slate-400">
            {t('{volumes} bis {date}', { volumes: bandCount(count), date: formatShortDay(groups[groups.length - 1].dateKey) })}
          </span>
        </span>
        <ChevronDown className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${shown ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
      <div id="mp-past-days" className={shown ? '' : 'hidden'}>
        {shown && groups.map((group) => {
          const dayOpen = open !== flipped.has(group.dateKey);
          return (
            <div key={group.dateKey} className="border-t border-slate-800">
              <button
                type="button"
                aria-expanded={dayOpen}
                onClick={() => toggle(group.dateKey)}
                className="w-full min-h-[44px] px-3.5 py-1.5 flex items-center gap-2.5 text-left text-[13px] sm:text-sm font-semibold text-slate-200 hover:bg-slate-800/40 transition-colors"
              >
                <Calendar className="w-3.5 h-3.5 text-sky-400 shrink-0" aria-hidden="true" />
                <span className="flex-1 min-w-0">{narrow ? mpDayLabel(group) : group.dateLabel}</span>
                <span className="text-xs font-mono font-normal text-slate-400 whitespace-nowrap">{bandCount(group.items.length)}</span>
                <ChevronDown className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${dayOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
              </button>
              {dayOpen && <div className={`${GRID} px-2 sm:px-3.5 pt-1 pb-3`}>{group.items.map(cards)}</div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Calendar entries grouped by release day, with loading, error and empty states. The current month starts at the next
 * date: its past days wait behind "Schon erschienen" (`searching`: open, so every hit shows). `narrow`: flat phone cards.
 */
export default function MpTimeline({
  mpData,
  loadingMp,
  mpError,
  onRetry,
  mpYear,
  mpMonth,
  canEdit,
  onImport,
  importingMpIds = EMPTY_SET,
  GERMAN_MONTHS,
  mpDateGroups,
  filtersActive,
  onResetFilters,
  narrow = false,
  searching = false,
  onNextMonth = null
}) {
  const view = radarViewState({ loading: loadingMp, error: mpError, hasData: Boolean(mpData), count: mpDateGroups.length });
  const monthLabel = `${GERMAN_MONTHS[mpMonth - 1]} ${mpYear}`;

  // one live region that stays mounted whatever the view, so the loading text is announced
  const status = <div role="status" className="sr-only">{view === 'loading' ? t(LOADING_TEXT) : ''}</div>;

  if (view === 'idle') return <>{status}</>;

  if (view === 'loading') {
    return (
      <>
        {status}
        <div aria-hidden="true" className="glass-panel p-12 rounded-2xl border border-slate-800/80 text-center">
          <RefreshCw className="w-8 h-8 text-sky-400 animate-spin mx-auto mb-3" />
          <p className="text-sm font-semibold text-white">{t(LOADING_TEXT)}</p>
          <p className="text-xs text-slate-400 mt-1">{t('Erscheinungstermine, Bände und Preise werden abgeglichen')}</p>
        </div>
      </>
    );
  }

  if (view === 'error') {
    return (
      <>
        {status}
        <div role="alert" className="glass-panel p-10 rounded-2xl border border-rose-500/30 text-center">
          <div className="w-16 h-16 rounded-2xl bg-rose-500/10 border border-rose-500/20 flex items-center justify-center mx-auto mb-4 text-rose-400">
            <CircleExclamationPoint className="w-8 h-8" />
          </div>
          <h3 className="text-base font-bold text-white mb-1">{t('Neuerscheinungen für {month} nicht verfügbar', { month: monthLabel })}</h3>
          <p className="text-xs text-slate-400 max-w-md mx-auto mb-5 leading-relaxed">{mpError}</p>
          <button type="button" onClick={onRetry} className="btn-primary text-xs px-4 py-2">
            {t('Erneut versuchen')}
          </button>
        </div>
      </>
    );
  }

  const nothingThisMonth = (mpData.items || []).length === 0;
  const { past, next } = splitMpGroups(mpDateGroups, { current: isCurrentMonth(mpYear, mpMonth) });
  const following = onNextMonth && shiftMonth(mpYear, mpMonth, 1);
  const cards = (item) => (
    <MpCard key={item.id} item={item} canEdit={canEdit} busy={importingMpIds.has(item.id)} onImport={onImport} flat={narrow} />
  );

  return (
    <>
      {status}
      {mpData.stale && (
        <div className="p-3 rounded-xl border border-amber-500/40 bg-amber-500/10 text-xs text-amber-200">
          {t('Manga Passion ist gerade nicht erreichbar – angezeigt werden die zuletzt gespeicherten Daten dieses Monats.')}
        </div>
      )}
      {mpData.truncated && !mpData.stale && (
        <div className="p-3 rounded-xl border border-amber-500/40 bg-amber-500/10 text-xs text-amber-200">
          {t('Manga Passion hat nicht alle Einträge dieses Monats geliefert – die Liste kann unvollständig sein.')}
        </div>
      )}

      {view === 'empty' && (
        <div className="glass-panel p-10 rounded-2xl border border-slate-800/80 text-center">
          <div className="w-16 h-16 rounded-2xl bg-sky-500/10 border border-sky-500/20 flex items-center justify-center mx-auto mb-4 text-sky-400">
            <Calendar className="w-8 h-8" />
          </div>
          <h3 className="text-base font-bold text-white mb-1">{t('Keine Neuerscheinungen für diese Auswahl')}</h3>
          <p className="text-xs text-slate-400 max-w-md mx-auto mb-5 leading-relaxed">
            {nothingThisMonth
              ? t('Für {month} sind bei Manga Passion keine Neuerscheinungen eingetragen. Probiere einen anderen Monat.', { month: monthLabel })
              : t('Für {month} wurden mit den aktiven Filtern keine Bände gefunden. Probiere einen anderen Monat oder setze die Filter zurück.', { month: monthLabel })}
          </p>
          {filtersActive && !nothingThisMonth && (
            <button type="button" onClick={onResetFilters} className="btn-primary text-xs px-4 py-2">
              {t('Filter zurücksetzen')}
            </button>
          )}
        </div>
      )}

      {view === 'list' && (
        <div className="space-y-5 sm:space-y-8">
          {past.length > 0 && <PastDays key={searching ? 'search' : 'all'} groups={past} open={searching} cards={cards} narrow={narrow} />}
          {next.map((group) => <DayGroup key={group.dateKey} group={group} narrow={narrow} cards={cards} folds={!searching} />)}
          {next.length === 0 && (
            <p id="mp-nothing-left" className="text-sm text-slate-400 text-center py-2">
              {filtersActive
                ? t('Bis zum Monatsende kommt mit diesen Filtern nichts mehr.')
                : t('Bis zum Monatsende kommt nichts mehr.')}
            </p>
          )}
        </div>
      )}

      {following && (
        <div className="flex justify-center">
          <button
            type="button"
            id="btn-mp-next-month"
            onClick={onNextMonth}
            className="w-full sm:w-auto min-h-[48px] sm:px-8 rounded-2xl border border-sky-700 bg-sky-950/70 hover:bg-sky-900/70 text-sm font-bold text-sky-300 hover:text-white flex items-center justify-center gap-2 transition-colors"
          >
            {t('Weiter mit {month}', { month: `${GERMAN_MONTHS[following.month - 1]} ${following.year}` })}
            <ChevronRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}
    </>
  );
}
