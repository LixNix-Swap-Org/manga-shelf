import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { getVolumeDisplayTitle } from '../../../utils/volumeHelpers';
import {
  selectVisibleRadarGroups, radarViewState, isOrderedStatus, UPCOMING_STATUS, deliveredLabel, formatReleaseDate,
  radarGroupLabel, radarCountdownLabel
} from '../../../utils/radarHelpers';
import { Package, Calendar, RefreshCw, Check, BuildingComplex, Coins, Clock, CircleExclamationPoint, SearchX } from 'lucide-react';
import RadarCover from './RadarCover';
import { formatCount, formatEuro, formatMoney } from '../../../utils/format';
import LanguagePill from '../../common/LanguagePill';
import { editionCurrency } from '../../../utils/editions';
import { t, tn } from '../../../i18n/index.js';
import { rich } from '../../../i18n/react.jsx';
import { statusLabel } from '../../../utils/enumLabels.js';

const EMPTY_SET = new Set();
// items per month before 'Alle N anzeigen'; long months otherwise mount hundreds of cards at once
export const GROUP_PREVIEW = 24;

// i18n
const LOADING_TEXT = 'Lade deine Vorbestellungen...';

/** Personal pre-orders grouped by month, with loading, error, empty and no-match states. */
export default function PersonalTimeline({
  setRadarSubView,
  radarData,
  loadingRadar,
  radarError,
  onRetry,
  radarPublisherFilter,
  radarStatusFilter,
  radarSearch,
  onResetFilters,
  canEdit,
  onMarkDelivered,
  markingDeliveredIds = EMPTY_SET,
  budget = null
}) {
  const view = radarViewState({
    loading: loadingRadar && !radarData,
    error: radarError,
    hasData: Boolean(radarData),
    count: radarData?.total_releases || 0
  });
  const [expandedGroups, setExpandedGroups] = useState(() => new Set());
  const visibleGroups = useMemo(
    () => selectVisibleRadarGroups(radarData?.groups, { radarPublisherFilter, radarStatusFilter, radarSearch }),
    [radarData, radarPublisherFilter, radarStatusFilter, radarSearch]
  );

  return (
    <>
      {/* mounted in every state and empty until a load starts, so the loading text is announced */}
      <p role="status" className="sr-only">{view === 'loading' ? t(LOADING_TEXT) : ''}</p>

      {view === 'loading' && (
        <div aria-hidden="true" className="glass-panel p-12 rounded-2xl border border-slate-800/80 text-center">
          <RefreshCw className="w-8 h-8 text-sky-400 animate-spin mx-auto mb-3" />
          <p className="text-sm font-semibold text-white">{t(LOADING_TEXT)}</p>
        </div>
      )}

      {view === 'error' && (
        <div role="alert" className="glass-panel p-10 rounded-2xl border border-rose-500/30 text-center">
          <div className="w-16 h-16 rounded-2xl bg-rose-500/10 border border-rose-500/20 flex items-center justify-center mx-auto mb-4 text-rose-400">
            <CircleExclamationPoint className="w-8 h-8" />
          </div>
          <h3 className="text-base font-bold text-white mb-1">{t('Vorbestellungen konnten nicht geladen werden')}</h3>
          <p className="text-xs text-slate-400 max-w-md mx-auto mb-5 leading-relaxed">{radarError}</p>
          <button type="button" onClick={onRetry} className="btn-primary text-xs px-4 py-2">
            {t('Erneut laden')}
          </button>
        </div>
      )}

      {(view === 'empty' || view === 'list') && radarError && (
        <div role="alert" className="p-3 rounded-xl border border-amber-500/40 bg-amber-500/10 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-2">
          <span>{t('Aktualisieren fehlgeschlagen ({error}) – angezeigt wird der zuletzt geladene Stand.', { error: radarError })}</span>
          <button type="button" onClick={onRetry} className="btn-secondary text-xs px-3 py-1.5">{t('Erneut laden')}</button>
        </div>
      )}

      {view === 'empty' && (
        <div className="glass-panel p-10 rounded-2xl border border-slate-800/80 text-center">
          <div className="w-16 h-16 rounded-2xl bg-sky-500/10 border border-sky-500/20 flex items-center justify-center mx-auto mb-4 text-sky-400">
            <Package className="w-8 h-8" />
          </div>
          <h3 className="text-base font-bold text-white mb-1">{t('Keine anstehenden Vorbestellungen eingetragen')}</h3>
          <p className="text-xs text-slate-400 max-w-md mx-auto mb-5 leading-relaxed">
            {rich('Hier erscheinen vorbestellte und bestellte Bände, Bände mit dem Status {status} sowie fehlende Bände mit einem Erscheinungstermin ab diesem Monat. Wechsle zum Reiter {tab}, um Neuerscheinungen mit 1 Klick vorzubestellen!', {
              status: <strong>{t('„Erscheint bald“')}</strong>,
              tab: <strong>{t('„Deutsche Neuheiten“')}</strong>
            })}
          </p>
          <button
            type="button"
            onClick={() => setRadarSubView('passion')}
            className="btn-primary text-xs px-4 py-2"
          >
            {t('Zu den deutschen Neuheiten')}
          </button>
        </div>
      )}

      {view === 'list' && visibleGroups.length === 0 && (
        <div className="glass-panel p-10 rounded-2xl border border-slate-800/80 text-center">
          <div className="w-16 h-16 rounded-2xl bg-sky-500/10 border border-sky-500/20 flex items-center justify-center mx-auto mb-4 text-sky-400">
            <SearchX className="w-8 h-8" />
          </div>
          <h3 className="text-base font-bold text-white mb-1">{t('Keine Bände für diese Filter')}</h3>
          <p className="text-xs text-slate-400 max-w-md mx-auto mb-5 leading-relaxed">
            {tn('Keiner deiner {n} anstehenden Bände passt zu Suche, Status oder Verlag.', 'Keiner deiner {n} anstehenden Bände passt zu Suche, Status oder Verlag.', radarData.total_releases, { n: radarData.total_releases })}
          </p>
          <button type="button" onClick={onResetFilters} className="btn-primary text-xs px-4 py-2">
            {t('Filter zurücksetzen')}
          </button>
        </div>
      )}

      {view === 'list' && visibleGroups.length > 0 && (
        <div className="space-y-8">
          {visibleGroups.map(group => {
            const { visibleItems } = group;
            const capped = !expandedGroups.has(group.key) && visibleItems.length > GROUP_PREVIEW;
            const shownItems = capped ? visibleItems.slice(0, GROUP_PREVIEW) : visibleItems;
            // euro only: other edition currencies are not converted
            const groupTotalVisible = visibleItems.reduce((sum, it) => sum + (editionCurrency(it) === 'EUR' ? (it.price || 0) : 0), 0);
            // the whole month of the own budget (every shelf, purchases included), whatever the filters show
            const budgetMonth = budget && budget.limit !== null ? budget.months.find(m => m.month === group.key) : null;
            const groupPreorderedVisible = visibleItems.filter(it => isOrderedStatus(it.status)).length;
            // pre-orders and orders, named "bestellt" like the filter chip and the summary

            return (
              <div key={group.key} className="space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-2 border-b border-slate-800/80">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-sky-500/20 to-brand-500/20 border border-sky-500/30 flex items-center justify-center text-sky-400 shadow-sm">
                      <Calendar className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-base font-bold text-white flex items-center gap-2">
                        <span>{radarGroupLabel(group)}</span>
                        <span className="text-xs font-mono font-normal text-slate-400">
                          ({formatCount(visibleItems.length, 'Band', 'Bände')})
                        </span>
                      </h3>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    {groupPreorderedVisible > 0 && (
                      <span className="inline-flex items-center gap-1 bg-sky-500/15 border border-sky-500/30 text-sky-300 font-semibold px-2.5 py-1 rounded-xl">
                        <Package className="w-3 h-3 text-sky-400" />
                        <span>{t('{count} bestellt', { count: groupPreorderedVisible })}</span>
                      </span>
                    )}
                    {budgetMonth && (
                      <span data-testid="group-budget" className={`font-mono ${budgetMonth.free < 0 ? 'text-amber-400' : 'text-slate-300'}`}>
                        {t('Budget: {amount} von {limit}', { amount: formatEuro(budgetMonth.spent + budgetMonth.expected), limit: formatEuro(budget.limit) })}
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1 bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-mono font-bold px-2.5 py-1 rounded-xl">
                      <Coins className="w-3 h-3 text-emerald-400" />
                      <span>{formatEuro(groupTotalVisible)}</span>
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
                  {shownItems.map(item => {
                    const isPreordered = isOrderedStatus(item.status);
                    const isComingSoon = item.status === UPCOMING_STATUS;
                    const busy = markingDeliveredIds.has(item.id);
                    const actionLabel = deliveredLabel(item.status);

                    return (
                      <div
                        key={item.id}
                        className={`glass-card rounded-2xl p-3.5 border transition-all flex flex-col justify-between group relative ${
                          isPreordered
                            ? 'border-sky-500/40 bg-gradient-to-b from-sky-950/20 via-slate-900/60 to-slate-900/80 hover:border-sky-500/70 shadow-lg shadow-sky-950/20'
                            : isComingSoon
                            ? 'border-purple-500/40 bg-gradient-to-b from-purple-950/20 via-slate-900/60 to-slate-900/80 hover:border-purple-500/70 shadow-lg shadow-purple-950/20'
                            : 'border-slate-800/80 hover:border-slate-700 bg-slate-900/60'
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between gap-1.5 mb-2.5">
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-lg border flex items-center gap-1 shrink-0 ${
                              isPreordered
                                ? 'bg-sky-500/20 text-sky-300 border-sky-500/50'
                                : isComingSoon
                                ? 'bg-purple-500/20 text-purple-300 border-purple-500/50'
                                : 'bg-slate-800 text-slate-300 border-slate-700'
                            }`}>
                              {isPreordered ? <Package className="w-2.5 h-2.5" /> : <Clock className="w-2.5 h-2.5" />}
                              <span>{statusLabel(item.status)}</span>
                            </span>

                            {item.countdown_label && (
                              <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-lg border truncate ${
                                item.days_until === 0
                                  ? 'bg-emerald-500/25 border-emerald-500/60 text-emerald-300 animate-pulse'
                                  : item.days_until > 0 && item.days_until <= 7
                                  ? 'bg-sky-500/20 border-sky-500/40 text-sky-200'
                                  : item.days_until < 0
                                  ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                                  : 'bg-slate-800/80 border-slate-700/60 text-slate-400'
                              }`}>
                                {radarCountdownLabel(item.countdown_label)}
                              </span>
                            )}
                          </div>

                          <div className="flex gap-3">
                            <RadarCover
                              src={[item.vol_cover, item.manga_cover]}
                              title={item.manga_title}
                              subtitle={getVolumeDisplayTitle(item)}
                            />

                            <div className="flex-1 min-w-0">
                              <Link
                                to={`/manga/${item.manga_id}`}
                                className="text-xs sm:text-sm font-bold text-white hover:text-brand-300 line-clamp-2 break-words hyphens-auto transition-colors leading-snug"
                                title={item.manga_title}
                              >
                                {item.manga_title}
                              </Link>

                              <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                                <span className="bg-sky-500/20 text-sky-300 border border-sky-500/30 text-xs font-bold px-2 py-0.5 rounded-lg font-mono">
                                  {getVolumeDisplayTitle(item)}
                                </span>
                                {item.language && <LanguagePill language={item.language} />}
                              </div>

                              <p className="text-[11px] text-slate-400 mt-1.5 truncate flex items-center gap-1">
                                <BuildingComplex className="w-3 h-3 text-brand-400 shrink-0" />
                                <span className="truncate">{item.effective_publisher}</span>
                              </p>

                              {item.release_date && (
                                <p className="text-[11px] text-slate-300 mt-1 flex items-center gap-1 font-mono">
                                  <Calendar className="w-3 h-3 text-sky-400 shrink-0" />
                                  <span>{formatReleaseDate(item.release_date)}</span>
                                </p>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="mt-3 pt-3 border-t border-slate-800/80 flex items-center justify-between gap-2">
                          <div className="font-mono">
                            {item.price > 0 ? (
                              <span className="text-sm font-extrabold text-emerald-400">{formatMoney(item.price, editionCurrency(item))}</span>
                            ) : (
                              <span className="text-xs text-slate-400">{t('Preis unbekannt')}</span>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5">
                            <Link
                              to={`/manga/${item.manga_id}`}
                              className="hit-44 p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white transition-colors text-xs"
                              title={t('Zu den Manga-Details')}
                              aria-label={t('Details: {volume} von {title}', { volume: getVolumeDisplayTitle(item), title: item.manga_title })}
                            >
                              {t('Details')} <span aria-hidden="true">↗</span>
                            </Link>

                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => onMarkDelivered(item)}
                                disabled={busy}
                                aria-label={t('{action}: {volume} von {title}', { action: actionLabel, volume: getVolumeDisplayTitle(item), title: item.manga_title })}
                                className="hit-44 bg-emerald-600/20 hover:bg-emerald-700 text-emerald-300 hover:text-white border border-emerald-500/40 hover:border-emerald-500 py-1 px-2.5 rounded-xl text-xs font-semibold flex items-center gap-1 transition-all active:scale-95 shadow-sm"
                                title={t('Band als {action} markieren (Status wird auf „Im Besitz“ gesetzt)', { action: actionLabel.toLowerCase() })}
                              >
                                {busy ? (
                                  <RefreshCw className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                                )}
                                <span>{actionLabel}</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
                {capped && (
                  <div className="flex justify-center">
                    <button
                      type="button"
                      onClick={() => setExpandedGroups((prev) => new Set(prev).add(group.key))}
                      className="btn-secondary text-xs py-1.5 px-3"
                    >
                      {t('Alle {count} anzeigen', { count: visibleItems.length })}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
