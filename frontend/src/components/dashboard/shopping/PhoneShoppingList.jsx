// The shopping list on a phone (approved wireframe 2026-12-28): a one-row head, one row of filters to swipe, the volumes
// of a series in one box. A bought volume keeps its place with "Rückgängig" until its undo time is over.
import { useEffect, useLayoutEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
  Ban, BookOpen, Check, ChevronRight, Copy, Pencil, Printer, RefreshCw, Search, Share2, TriangleExclamationPoint, Undo2, X
} from 'lucide-react';
import { formatCount, formatEuro, formatMoney } from '../../../utils/format';
import { getVolumeDisplayTitle, keepNumberWithWord } from '../../../utils/volumeHelpers';
import { editionCurrency } from '../../../utils/editions';
import { canShareText, publisherLabel } from '../../../utils/shareList';
import { PRIORITY_LABELS } from '../../../utils/priority';
import { elsewhereText } from '../../../utils/scanHelpers';
import { canEditEntry } from '../../../utils/shelfRights';
import { DOUBLE_TAP_MS, swallowSecondTap } from '../../../utils/doubleTap';
import CoverImage from '../../common/CoverImage';
import LanguagePill from '../../common/LanguagePill';
import OtherCurrencies from '../../common/OtherCurrencies';
import ShelfScopeBadge from '../../common/ShelfScopeBadge';
import BarcodeScannerButton from '../../common/BarcodeScannerButton';
import { FROM_SHOPPING, ReadOnlyNote } from './ShoppingSections';
import { t } from '../../../i18n/index.js';

const HEAD_BUTTON = 'btn-secondary !p-0 w-10 h-11 shrink-0 flex items-center justify-center text-slate-200 disabled:opacity-40';

/** "Einkaufsliste", count and total in one row with share, copy, print and refresh; the budget and the shelf below it. */
export function PhoneListHead({
  totals, otherCurrencies, freeNow, budgetMonth, shelfName, onClearShelf, canHandOn, onShare, onCopy, onPrint, onRefresh, loading
}) {
  return (
    <section aria-labelledby="shop-heading" className="glass-panel rounded-2xl border border-slate-800/80 bg-gradient-to-r from-slate-900/90 via-slate-900/70 to-emerald-950/20 py-2.5 pl-3.5 pr-2.5 space-y-2">
      <div className="flex items-center gap-1.5">
        <div className="min-w-0 flex-1">
          <h2 id="shop-heading" className="text-base font-bold leading-snug text-white">{t('Einkaufsliste')}</h2>
          {totals && (
            <p id="shop-total-pill" className="flex flex-wrap gap-x-1 text-[13px] leading-snug text-slate-300">
              <span className="whitespace-nowrap">{formatCount(totals.total_missing, 'Band', 'Bände')} ·</span>
              <span className="whitespace-nowrap font-mono font-bold text-emerald-400" title={t('Geschätzter Gesamtpreis')}>
                <span className="sr-only">{t('Geschätzter Gesamtpreis')} </span>{formatEuro(totals.total_cost ?? 0)}
              </span>
            </p>
          )}
          <OtherCurrencies list={otherCurrencies} />
        </div>
        <div className="flex items-center gap-1" role="group" aria-label={t('Liste weitergeben')}>
          {canShareText() && (
            <button type="button" id="btn-shop-share" onClick={onShare} disabled={!canHandOn} className={HEAD_BUTTON} title={t('Liste teilen (z. B. per Messenger)')} aria-label={t('Liste teilen')}>
              <Share2 className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
          <button type="button" id="btn-shop-copy" onClick={onCopy} disabled={!canHandOn} className={HEAD_BUTTON} title={t('Liste als Text kopieren')} aria-label={t('Liste als Text kopieren')}>
            <Copy className="w-4 h-4" aria-hidden="true" />
          </button>
          <button type="button" id="btn-shop-print" onClick={onPrint} disabled={!canHandOn} className={HEAD_BUTTON} title={t('Liste drucken')} aria-label={t('Liste drucken')}>
            <Printer className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
        <button type="button" onClick={onRefresh} disabled={loading} className={`${HEAD_BUTTON} -ml-0.5`} title={t('Liste aktualisieren')} aria-label={t('Liste aktualisieren')}>
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
        </button>
      </div>
      {freeNow !== null && (
        <p id="shop-budget-free" className="flex flex-wrap items-baseline justify-between gap-x-3 border-t border-slate-800/80 pt-1.5 pr-1 text-xs text-slate-300">
          <span>{freeNow < 0 ? t('Im {month} über dem Limit', { month: budgetMonth }) : t('Im {month} noch frei', { month: budgetMonth })}</span>
          <span className={`font-mono text-[13px] font-bold ${freeNow < 0 ? 'text-amber-400' : 'text-sky-300'}`}>{formatEuro(Math.abs(freeNow))}</span>
        </p>
      )}
      <ShelfScopeBadge name={shelfName} onClear={onClearShelf} />
    </section>
  );
}

function Chip({ pressed, tone = 'brand', children, ...rest }) {
  const on = tone === 'amber' ? 'border-amber-500/50 bg-amber-500/20 text-amber-200' : 'border-brand-700 bg-brand-700 text-white';
  return (
    <button type="button" aria-pressed={pressed} className="group/chip flex h-11 shrink-0 items-center rounded-xl" {...rest}>
      <span className={`flex h-8 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 text-xs font-semibold transition-colors ${
        pressed ? on : 'border-slate-700 bg-slate-800/60 text-slate-300'
      }`}
      >
        {children}
      </span>
    </button>
  );
}

/** The filter field with the shop scan, "Für wen?" on a shared shelf, and one row to swipe: sorting, then publishers. */
export function PhoneListFilters({
  search, onSearch, onScan, scanFeed, ownerChoices, forWhom, onForWhom, prioritySort, onPrioritySort, chips, activePublisher, onPublisher, allCount
}) {
  return (
    <div>
      <div className="relative flex h-11 items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/70 pr-1.5 focus-within:border-brand-400 focus-within:ring-2 focus-within:ring-brand-400">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
        <input
          type="text"
          placeholder={t('Titel oder Band filtern...')}
          aria-label={t('Einkaufsliste filtern')}
          className="h-full w-full min-w-0 rounded-xl border-0 bg-transparent py-0 pl-10 pr-0 text-base text-white placeholder-slate-400 focus:outline-none focus:ring-0"
          value={search}
          onChange={(e) => onSearch(e.target.value)}
        />
        {search && (
          <button type="button" onClick={() => onSearch('')} className="hit-44 shrink-0 rounded p-1.5 text-slate-400 hover:text-white" aria-label={t('Suche leeren')}>
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
        <BarcodeScannerButton compact continuous onDetected={onScan} buttonText={t('Laden-Scan')} scannerChildren={scanFeed} />
      </div>
      {ownerChoices.length > 0 && (
        <label htmlFor="shop-for-whom" className="mt-2 flex items-center gap-2 pl-1 text-xs font-semibold text-slate-400">
          <span className="shrink-0">{t('Für wen?')}</span>
          <select id="shop-for-whom" value={forWhom} onChange={(e) => onForWhom(e.target.value)} className="input-field min-w-0 flex-1 !py-1.5 text-xs font-normal">
            {ownerChoices.map((o) => <option key={o.value} value={o.value}>{o.text}</option>)}{/* i18n-ignore: ownerOptions() translates the texts */}
          </select>
        </label>
      )}
      {/* out to both edges of the screen, so a chip cut off there shows that the row can be swiped */}
      <div className="no-scrollbar -mx-4 mt-0.5 flex gap-2 overflow-x-auto px-4">
        <Chip id="btn-shop-priority-sort" tone="amber" pressed={prioritySort} onClick={onPrioritySort} title={t('Bände mit hoher Wunsch-Priorität zuerst zeigen')}>
          {t('★ Wichtigste zuerst')}
        </Chip>
        {chips.length > 0 && (
          <Chip pressed={activePublisher === 'ALL'} onClick={() => onPublisher('ALL')}>{t('Alle Verlage ({count})', { count: allCount })}</Chip>
        )}
        {chips.map((p) => (
          <Chip
            key={p.publisher}
            pressed={activePublisher !== 'ALL' && activePublisher.toLowerCase() === String(p.publisher).toLowerCase()}
            onClick={() => onPublisher(p.publisher)}
          >
            {publisherLabel(p.publisher)} <span className="font-mono text-[11px] font-normal opacity-80">{p.count + (p.wished_count || 0)}</span>
          </Chip>
        ))}
      </div>
    </div>
  );
}

const ROW_COVER = 'w-8 h-[46px] shrink-0 rounded-md border border-slate-800 object-cover';
const rowCover = (item, className = '') => (
  <CoverImage
    src={[item.vol_cover, item.manga_cover]}
    className={`${ROW_COVER} ${className}`}
    fallback={<span className={`${ROW_COVER} flex items-center justify-center bg-slate-800 text-slate-400`}><BookOpen className="h-4 w-4" aria-hidden="true" /></span>}
  />
);
const volumeName = (item) => keepNumberWithWord(getVolumeDisplayTitle(item));

const Priority = ({ value }) => (value > 0
  ? <span className="whitespace-nowrap text-amber-300" title={t('Wunsch-Priorität')}>{t(PRIORITY_LABELS[value])}</span>
  : null);

/** Publisher, wish priority and language belong to the volumes: said once in the head of the box when they all agree. */
const FACTS = {
  publisher: (item) => item.effective_publisher || '',
  priority: (item) => item.priority || 0,
  language: (item) => item.language || ''
};

/** The volumes of a series in one box, in the order in which the series first appear in the list. */
export function groupBySeries(items) {
  const groups = new Map();
  for (const item of items) {
    const group = groups.get(item.manga_id);
    if (group) group.items.push(item);
    else groups.set(item.manga_id, { id: item.manga_id, title: item.manga_title, items: [item] });
  }
  return [...groups.values()].map((group) => ({
    ...group,
    shared: Object.fromEntries(Object.entries(FACTS).map(([key, read]) => [key, group.items.every((item) => read(item) === read(group.items[0]))]))
  }));
}

/** The facts that `show(key)` lets through, as spans for a line of text. */
function Facts({ item, show }) {
  return (
    <>
      {show('publisher') && <span className="min-w-0 break-words">{publisherLabel(item.effective_publisher)}</span>}
      {show('priority') && <Priority value={item.priority} />}
      {show('language') && item.language && <LanguagePill language={item.language} />}
    </>
  );
}

function MissingRow({ item, shared, twin, busy, editable, readOnly, isOfflineMode, onBuy, onSkip, buyRef }) {
  const names = { title: item.manga_title, volume: getVolumeDisplayTitle(item) };
  const maxPrice = item.target_price > 0 ? formatMoney(item.target_price, editionCurrency(item)) : null;
  return (
    <li className="border-t border-slate-800 py-1.5" data-shop-item={item.id}>
      <div className="flex min-h-[46px] items-center gap-2.5">
        {rowCover(item)}
        <div className="min-w-0 flex-1">
          <p className="hyphens-auto break-words text-[13.5px] font-bold leading-[17px] text-sky-300">{volumeName(item)}</p>
          <p className="flex flex-wrap items-baseline gap-x-2 text-[11.5px] leading-4 text-slate-400">
            {item.price > 0 && <span className="whitespace-nowrap font-mono text-[12.5px] font-bold text-emerald-400">{formatMoney(item.price, editionCurrency(item))}</span>}
            {maxPrice && (
              <span className="whitespace-nowrap text-amber-300" title={t('Zielpreis: max. {price}', { price: maxPrice })}>
                <span aria-hidden="true">{t('max. {price}', { price: maxPrice })}</span>
                <span className="sr-only">{t('Zielpreis: max. {price}', { price: maxPrice })}</span>
              </span>
            )}
            <Facts item={item} show={(key) => !shared[key]} />
          </p>
          {item.isbn && <p className="truncate font-mono text-[10px] leading-[13px] text-slate-400">ISBN: {item.isbn}</p>}
        </div>
        {readOnly && <ReadOnlyNote className="max-w-[6.5rem] shrink-0" />}
        {editable && (
          <div className="flex shrink-0 items-center">
            <button
              ref={buyRef}
              type="button"
              onClick={(e) => { swallowSecondTap(e); onBuy(item); }}
              disabled={busy}
              aria-busy={busy || undefined}
              aria-label={t('Gekauft: {title} {volume}', names)}
              title={t('Als gekauft markieren und ins Regal stellen')}
              className="hit-44 flex h-[38px] items-center gap-1.5 rounded-xl border border-emerald-500/50 bg-emerald-600/20 px-3 text-[13px] font-bold text-emerald-300 transition-all active:scale-95"
            >
              {busy ? <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Check className="h-4 w-4 text-emerald-400" aria-hidden="true" />}
              <span>{t('Gekauft')}</span>
            </button>
            <button
              type="button"
              data-not-buying-button
              onClick={(e) => { swallowSecondTap(e); onSkip(item); }}
              disabled={busy || isOfflineMode}
              aria-label={t('Nicht kaufen: {title} {volume}', names)}
              title={isOfflineMode ? t('Nur online möglich') : t('Nicht kaufen')}
              className="-mr-2.5 ml-1 flex h-11 w-11 items-center justify-center rounded-xl text-slate-400 transition-all active:scale-95 active:bg-slate-800/70 disabled:opacity-50"
            >
              <Ban className="h-[18px] w-[18px]" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
      {twin && (
        <p className="pl-[42px] text-[11px] text-slate-300" data-regular-twin>
          {t('{volume} steht auch normal auf der Liste', { volume: getVolumeDisplayTitle(twin) })}
        </p>
      )}
      {item.owned_elsewhere?.length > 0 && (
        <p className="flex items-start gap-1 pl-[42px] text-[11px] text-amber-300" data-elsewhere>
          <TriangleExclamationPoint className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{elsewhereText(item.owned_elsewhere)}</span>
        </p>
      )}
    </li>
  );
}

function BoughtRow({ item, price, onPrice, onUndo, undoRef }) {
  const names = { title: item.manga_title, volume: getVolumeDisplayTitle(item) };
  const shown = price > 0 ? formatMoney(price, editionCurrency(item)) : null;
  return (
    <li className="-mx-3 border-t border-slate-800 bg-emerald-950/50 px-3 py-1.5" data-shop-item={item.id} data-bought>
      <div className="flex min-h-[46px] items-center gap-2.5">
        {rowCover(item, 'opacity-55')}
        <div className="min-w-0 flex-1">
          <p className="flex items-start gap-1.5 text-[13.5px] font-bold leading-[17px] text-emerald-300">
            <Check className="mt-px h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
            <span className="min-w-0 hyphens-auto break-words">{t('{volume} gekauft', { volume: volumeName(item) })}</span>
          </p>
          {onPrice ? (
            <button
              type="button"
              onClick={() => onPrice(item)}
              aria-label={shown ? t('Preis ändern: {title} {volume}, {price}', { ...names, price: shown }) : t('Preis ändern')}
              className="hit-44 mt-0.5 flex items-center gap-1.5 text-xs text-slate-300"
            >
              <span className="border-b border-dashed border-slate-500 font-mono font-semibold">{shown || t('Preis ändern')}</span>
              <Pencil className="h-3 w-3 text-slate-400" aria-hidden="true" />
            </button>
          ) : (shown && <p className="mt-0.5 font-mono text-xs font-semibold text-slate-300">{shown}</p>)}
        </div>
        <button
          ref={undoRef}
          type="button"
          onClick={(e) => { swallowSecondTap(e); onUndo(item); }}
          aria-label={t('Rückgängig: {title} {volume}', names)}
          className="btn-secondary hit-44 -mr-1 flex h-9 shrink-0 items-center gap-1.5 !px-3 !py-0 text-xs font-semibold text-slate-100"
        >
          <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
          {t('Rückgängig')}
        </button>
      </div>
    </li>
  );
}

/**
 * The boxes. `bought`: volume id -> { price, onPrice } while "Rückgängig" is offered. A row that closes on its own when
 * the time is over moves the ones below under the finger: taps on the list wait out that moment.
 */
export function PhoneSeriesList({ items, bought, isBusy, twinOf, canEdit, isOfflineMode, onBuy, onSkip, onUndo }) {
  const groups = groupBySeries(items);
  const shownIds = items.map((item) => item.id).join(',');
  const before = useRef(shownIds);
  const shiftedAt = useRef(-DOUBLE_TAP_MS);
  useLayoutEffect(() => {
    const now = new Set(shownIds.split(','));
    if (before.current.split(',').some((id) => !now.has(id))) shiftedAt.current = performance.now();
    before.current = shownIds;
  }, [shownIds]);
  const onClickCapture = (e) => {
    if (!e.detail || performance.now() - shiftedAt.current >= DOUBLE_TAP_MS) return;
    e.preventDefault();
    e.stopPropagation();
  };

  // the tapped button is gone after its tap: the focus goes on to the button in its place
  const buttons = useRef(new Map());
  const focusNext = useRef(null);
  useEffect(() => {
    if (focusNext.current === null) return;
    buttons.current.get(focusNext.current)?.focus({ preventScroll: true });
    focusNext.current = null;
  });
  const keep = (key) => (el) => {
    if (el) buttons.current.set(key, el);
    else buttons.current.delete(key);
  };
  const buy = (item) => { focusNext.current = `undo-${item.id}`; onBuy(item); };
  const undo = (item) => { focusNext.current = `buy-${item.id}`; onUndo(item); };

  return (
    <div id="shop-series-list" className="space-y-2.5" onClickCapture={onClickCapture}>
      {groups.map((group) => (
        <article key={group.id} data-shop-series={group.id} className="glass-card overflow-hidden rounded-2xl border border-slate-800/80 bg-slate-900/60 px-3 [content-visibility:auto] [contain-intrinsic-block-size:auto_120px]">
          <Link to={`/manga/${group.id}`} state={FROM_SHOPPING} className="flex min-h-[48px] items-center gap-2 py-2">
            <span className="min-w-0 flex-1">
              <span role="heading" aria-level={3} className="line-clamp-2 break-words text-sm font-bold leading-[18px] text-white">{group.title}</span>
              <span className="mt-px flex flex-wrap items-center gap-x-2.5 text-xs text-slate-400">
                <Facts item={group.items[0]} show={(key) => group.shared[key]} />
              </span>
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
          </Link>
          <ul>
            {group.items.map((item) => (bought.has(item.id) ? (
              <BoughtRow key={item.id} item={item} {...bought.get(item.id)} onUndo={undo} undoRef={keep(`undo-${item.id}`)} />
            ) : (
              <MissingRow
                key={item.id}
                item={item}
                shared={group.shared}
                twin={twinOf(item)}
                busy={isBusy(item)}
                editable={canEditEntry(canEdit, item)}
                readOnly={canEdit && !canEditEntry(canEdit, item)}
                isOfflineMode={isOfflineMode}
                onBuy={buy}
                onSkip={onSkip}
                buyRef={keep(`buy-${item.id}`)}
              />
            )))}
          </ul>
        </article>
      ))}
    </div>
  );
}
