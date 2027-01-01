import { useState, useEffect, useRef } from 'react';
import { WifiOff, Info, X } from 'lucide-react';
import RadarTabs, { MangaPassionLink, RADAR_PANEL_ID, radarTabId } from './radar/RadarTabs';
import MpMonthNav from './radar/MpMonthNav';
import MpFilters from './radar/MpFilters';
import MpTimeline from './radar/MpTimeline';
import PersonalSummary from './radar/PersonalSummary';
import PersonalDateChanges from './radar/PersonalDateChanges';
import PersonalFilters from './radar/PersonalFilters';
import PersonalTimeline from './radar/PersonalTimeline';
import useRadarDateChanges from './radar/useRadarDateChanges';
import { filterMpItems, groupMpItemsByDate, mpMatchesSelection, importNotice } from '../../utils/radarHelpers';
import ShelfScopeBadge from '../common/ShelfScopeBadge';
import ShelfPersonChip from './ShelfPersonChip';
import BudgetPanel from '../budget/BudgetPanel';
import PaidPriceDialog from '../budget/PaidPriceDialog';
import { storePaidPrice } from '../budget/paidPrice';
import useBudget from '../../hooks/useBudget';
import { useIsNarrow } from '../common/BottomNav';
import { notify, UNDO_MS } from '../../utils/notify';
import { formatMoney } from '../../utils/format';
import { getVolumeDisplayTitle } from '../../utils/volumeHelpers';
import { t } from '../../i18n/index.js';

const NOTICE_MS = 8000;

export default function ReleaseRadarView({
  isOffline = false,
  foreignEditions = false,
  radarSubView,
  setRadarSubView,
  radarData,
  loadingRadar,
  radarError,
  fetchReleaseRadar,
  radarPublisherFilter,
  setRadarPublisherFilter,
  radarStatusFilter,
  setRadarStatusFilter,
  radarSearch,
  setRadarSearch,
  mpData,
  loadingMp,
  mpError,
  fetchMangaPassionReleases,
  mpYear,
  setMpYear,
  mpMonth,
  setMpMonth,
  handlePrevMonth,
  handleNextMonth,
  handleCurrentMonth,
  mpPrintOnly,
  setMpPrintOnly,
  mpMySeriesOnly,
  setMpMySeriesOnly,
  mpPublisherFilter,
  setMpPublisherFilter,
  mpSearch,
  setMpSearch,
  canEdit,
  handleImportMangaPassion,
  importingMpIds,
  handleMarkDelivered,
  markingDeliveredIds,
  GERMAN_MONTHS,
  shelfName = null,
  onClearShelf,
  shelves = [],
  shelfFilter = 'ALL',
  setShelfFilter,
  userId,
  user = null,
  budgetOn = false
}) {
  const [notice, setNotice] = useState(null);
  const dateChanges = useRadarDateChanges({
    enabled: radarSubView === 'personal' && !isOffline,
    onApplied: fetchReleaseRadar
  });

  // module "Mein Budget": the panel on top, "77 € von 90 €" per month and "Preis ändern" after "Geliefert"
  const { budget, save: saveBudget, reload: reloadBudget } = useBudget({ user, enabled: budgetOn && radarSubView === 'personal' && !isOffline, refreshKey: radarData });
  const [priceEdit, setPriceEdit] = useState(null); // the volume whose paid price is asked for
  const priceToast = useRef(null);
  useEffect(() => () => notify.dismiss(priceToast.current), []);
  const listRef = useRef(null);
  const narrow = useIsNarrow();
  const monthRef = useRef(null);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  if (isOffline) {
    return (
      <div className="glass-panel p-10 rounded-2xl border border-slate-800/80 text-center animate-fade-in">
        <div className="w-16 h-16 rounded-2xl bg-slate-800/60 border border-slate-700 flex items-center justify-center mx-auto mb-4 text-slate-400">
          <WifiOff className="w-8 h-8" />
        </div>
        <h2 className="text-base font-bold text-white mb-1">{t('Release-Radar ist offline nicht verfügbar')}</h2>
        <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
          {t('Neuerscheinungen und Vorbestellungen werden geladen, sobald der Server wieder erreichbar ist.')}
        </p>
      </div>
    );
  }

  const mpCurrent = !loadingMp && mpMatchesSelection(mpData, mpYear, mpMonth);
  const mpDateGroups = groupMpItemsByDate(filterMpItems(mpData?.items || [], { mpPrintOnly, mpMySeriesOnly, mpPublisherFilter, mpSearch }));
  const mpFiltersActive = Boolean(mpSearch) || mpPublisherFilter !== 'ALL' || !mpPrintOnly || mpMySeriesOnly;
  // from the end of the list the next month starts at its top
  const continueWithNextMonth = () => {
    handleNextMonth();
    monthRef.current?.scrollIntoView({ block: 'start' });
    monthRef.current?.focus({ preventScroll: true });
  };
  const resetMpFilters = () => {
    setMpSearch('');
    setMpPublisherFilter('ALL');
    setMpPrintOnly(true);
    setMpMySeriesOnly(false);
  };
  const radarFiltersActive = Boolean(radarSearch) || radarPublisherFilter !== 'ALL' || radarStatusFilter !== 'ALL';
  const resetRadarFilters = () => {
    setRadarSearch('');
    setRadarPublisherFilter('ALL');
    setRadarStatusFilter('ALL');
  };

  const onImport = async (item, targetStatus) => {
    const result = await handleImportMangaPassion(item, targetStatus);
    if (!result) return;
    dateChanges.invalidate();
    setNotice(importNotice(item, result));
  };

  const onMarkDelivered = async (item) => {
    if (!await handleMarkDelivered(item)) return;
    dateChanges.dropVolume(item.id);
    if (!budgetOn) return;
    const name = { title: item.manga_title, volume: getVolumeDisplayTitle(item) };
    const hasPrice = item.price !== null && item.price !== undefined;
    priceToast.current = notify.success(hasPrice
      ? t('„{title} {volume}“ für {price} als gekauft markiert', { ...name, price: formatMoney(item.price, item.currency || 'EUR') })
      : t('„{title} {volume}“ als gekauft markiert', name), {
      duration: UNDO_MS,
      action: { label: t('Preis ändern'), onClick: () => setPriceEdit(item) }
    });
  };

  const savePrice = async (price) => {
    const item = priceEdit;
    setPriceEdit(null);
    if (await storePaidPrice(item.id, price)) reloadBudget();
  };

  // the orders whose month is over stand first in the list of every shelf
  const showOldOrders = () => {
    resetRadarFilters();
    setRadarStatusFilter('Vorbestellt');
    if (shelfFilter !== 'ALL') setShelfFilter?.('ALL');
    listRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    listRef.current?.focus({ preventScroll: true });
  };

  // only the personal radar follows the shelf, the Manga Passion calendar is the same for everybody; with several shelves
  // the same chip as in the collection changes or clears the shelf right here
  const scope = shelves.length > 1 && setShelfFilter
    ? <ShelfPersonChip shelves={shelves} shelfFilter={shelfFilter} setShelfFilter={setShelfFilter} userId={userId} />
    : shelfName && <ShelfScopeBadge name={shelfName} onClear={onClearShelf} />;

  return (
    <div className="space-y-2.5 sm:space-y-6 animate-fade-in">
      <RadarTabs
        radarSubView={radarSubView}
        setRadarSubView={setRadarSubView}
        radarData={radarData}
        mpCount={mpCurrent ? (mpPrintOnly ? mpData.print_count : mpData.total_items) : null}
        mpYear={mpYear}
        mpMonth={mpMonth}
        scope={scope}
        narrow={narrow}
      />

      {radarSubView === 'passion' && (
        <div id={RADAR_PANEL_ID} role="tabpanel" aria-labelledby={radarTabId('passion')} className="space-y-2.5 sm:space-y-6">
          <h2 className="sr-only">{t('Deutsche Neuheiten')}</h2>
          {foreignEditions && (
            <p id="radar-mp-market-note" className="flex items-start gap-2 text-xs text-slate-300 bg-slate-900/70 border border-slate-800 rounded-xl px-3 py-2">
              <Info className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{t('Nur deutscher Markt (Manga Passion): Ausgaben in anderen Sprachen erscheinen nur unter „Meine Vorbestellungen & Budget“, mit den Terminen, die du selbst einträgst.')}</span>
            </p>
          )}
          <div ref={monthRef} id="mp-month" role="group" aria-label={t('Monat')} tabIndex={-1} className="outline-none">
            <MpMonthNav
              mpData={mpData}
              mpCurrent={mpCurrent}
              loadingMp={loadingMp}
              fetchMangaPassionReleases={fetchMangaPassionReleases}
              mpYear={mpYear}
              setMpYear={setMpYear}
              mpMonth={mpMonth}
              setMpMonth={setMpMonth}
              handlePrevMonth={handlePrevMonth}
              handleNextMonth={handleNextMonth}
              handleCurrentMonth={handleCurrentMonth}
              mpPrintOnly={mpPrintOnly}
              mpMySeriesOnly={mpMySeriesOnly}
              setMpMySeriesOnly={setMpMySeriesOnly}
              narrow={narrow}
              GERMAN_MONTHS={GERMAN_MONTHS}
            />
          </div>
          <MpFilters
            mpData={mpData}
            mpCurrent={mpCurrent}
            mpPrintOnly={mpPrintOnly}
            setMpPrintOnly={setMpPrintOnly}
            mpMySeriesOnly={mpMySeriesOnly}
            setMpMySeriesOnly={setMpMySeriesOnly}
            mpPublisherFilter={mpPublisherFilter}
            setMpPublisherFilter={setMpPublisherFilter}
            mpSearch={mpSearch}
            setMpSearch={setMpSearch}
            filtersActive={mpFiltersActive}
            onResetFilters={resetMpFilters}
            narrow={narrow}
          />
          {notice && (
            <div className="p-3 rounded-xl border border-sky-500/40 bg-sky-500/10 text-xs text-sky-200 flex items-start justify-between gap-2">
              <span aria-hidden="true" className="flex items-center gap-2"><Info className="w-4 h-4 shrink-0" />{notice}</span>
              <button type="button" onClick={() => setNotice(null)} className="p-1 -m-1 rounded text-sky-300 hover:text-white" aria-label={t('Hinweis schließen')}>
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          <MpTimeline
            mpData={mpData}
            loadingMp={loadingMp}
            mpError={mpError}
            onRetry={() => fetchMangaPassionReleases(mpYear, mpMonth)}
            mpYear={mpYear}
            mpMonth={mpMonth}
            canEdit={canEdit}
            onImport={onImport}
            importingMpIds={importingMpIds}
            GERMAN_MONTHS={GERMAN_MONTHS}
            mpDateGroups={mpDateGroups}
            filtersActive={mpFiltersActive}
            onResetFilters={resetMpFilters}
            narrow={narrow}
            searching={Boolean(mpSearch.trim())}
            onNextMonth={continueWithNextMonth}
          />
          {narrow && (
            <MangaPassionLink year={mpYear} month={mpMonth} className="min-h-[44px] justify-center text-xs">
              {t('Daten von {source}', { source: 'manga-passion.de' })}
            </MangaPassionLink>
          )}
        </div>
      )}

      {radarSubView === 'personal' && (
        <div id={RADAR_PANEL_ID} role="tabpanel" aria-labelledby={radarTabId('personal')} className="space-y-6">
          <BudgetPanel budget={budget} save={saveBudget} onShowOldOrders={showOldOrders} />
          <PersonalSummary
            radarData={radarData}
            loadingRadar={loadingRadar}
            fetchReleaseRadar={fetchReleaseRadar}
          />
          <PersonalDateChanges
            changes={dateChanges.changes}
            canEdit={canEdit}
            onApply={dateChanges.apply}
            applyingIds={dateChanges.applyingIds}
          />
          <PersonalFilters
            radarData={radarData}
            radarPublisherFilter={radarPublisherFilter}
            setRadarPublisherFilter={setRadarPublisherFilter}
            radarStatusFilter={radarStatusFilter}
            setRadarStatusFilter={setRadarStatusFilter}
            radarSearch={radarSearch}
            setRadarSearch={setRadarSearch}
            filtersActive={radarFiltersActive}
            onResetFilters={resetRadarFilters}
          />
          <div ref={listRef} id="radar-personal-list" tabIndex={-1} className="outline-none scroll-mt-24">
            <PersonalTimeline
              budget={budget}
              setRadarSubView={setRadarSubView}
              radarData={radarData}
              loadingRadar={loadingRadar}
              radarError={radarError}
              onRetry={fetchReleaseRadar}
              radarPublisherFilter={radarPublisherFilter}
              radarStatusFilter={radarStatusFilter}
              radarSearch={radarSearch}
              onResetFilters={resetRadarFilters}
              canEdit={canEdit}
              onMarkDelivered={onMarkDelivered}
              markingDeliveredIds={markingDeliveredIds}
            />
          </div>
          {priceEdit && (
            <PaidPriceDialog
              name={`${priceEdit.manga_title} ${getVolumeDisplayTitle(priceEdit)}`}
              price={priceEdit.price ?? null}
              listPrice={priceEdit.price ?? null}
              currency={priceEdit.currency || 'EUR'}
              onSave={savePrice}
              onClose={() => setPriceEdit(null)}
            />
          )}
        </div>
      )}

      <p role="status" className="sr-only">{notice || ''}</p>
    </div>
  );
}
