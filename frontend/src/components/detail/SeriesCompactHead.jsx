import { lazy, Suspense } from 'react';
import { Link, useInRouterContext } from 'react-router-dom';
import { BookOpen, Check, Heart, ListFilter, X } from 'lucide-react';
import { assetImgProps } from '../../utils/api';
import { formatCount, formatMoney } from '../../utils/format';
import { editionCurrency, editionLanguage, editionRegion, editionsOf } from '../../utils/editions';
import { authorShelfPath, splitAuthors } from '../../utils/seriesMeta';
import { mangaStatusLabel } from '../../utils/enumLabels';
import { langFor } from '../common/lang';
import LanguagePill from '../common/LanguagePill';
import WebtoonPill from '../common/WebtoonPill';
import CollectingControl from './CollectingControl';
import EditionSwitcher from './EditionSwitcher';
import WishControl from './WishControl';
import { t, tn } from '../../i18n/index.js';

const RelatedEntries = lazy(() => import('./RelatedEntries'));

/** What both compact heads show: the publisher (without the stored placeholder) and the one line of numbers. */
export function headFacts({ manga, ownedCount, totalTarget, extrasCount, totalOwnedValue, reading, parts }) {
  const webtoon = manga.format === 'webtoon';
  // the chapters of a webtoon are in their own card right below (ChapterProgress)
  const numbers = [];
  if (!webtoon || ownedCount > 0 || totalTarget > 0) {
    numbers.push(totalTarget > 0
      ? t('{owned} von {total}', { owned: ownedCount, total: formatCount(totalTarget, 'Band', 'Bänden') })
      : formatCount(ownedCount, 'Band', 'Bände'));
    if (extrasCount > 0) numbers.push(tn('+ {n} Extra', '+ {n} Extras', extrasCount));
    if (reading?.count !== undefined && reading?.count !== null) numbers.push(t('{count} gelesen', { count: reading.count }));
  }
  return {
    publisher: manga.publisher && manga.publisher !== 'Unbekannt' ? manga.publisher : '', // i18n-ignore: stored placeholder value
    numbers,
    showNumbers: parts.progress && numbers.length > 0,
    showValue: parts.value && (!webtoon || totalOwnedValue > 0)
  };
}

/** The small cover with the spinner of a running upload. */
export function HeadCover({ manga, coverUrl, showCover, onCoverError, uploadingCover, onCancelCoverUpload, className = '' }) {
  return (
    <div className={`relative shrink-0 self-start aspect-[2/3] rounded-xl overflow-hidden border border-slate-700/80 bg-slate-950 flex items-center justify-center shadow-lg ${className}`}>
      {showCover
        ? <img key={coverUrl} {...assetImgProps(coverUrl)} alt={manga.title} onError={onCoverError} className="w-full h-full object-cover" />
        : <BookOpen className="w-9 h-9 stroke-[1.5] text-slate-400" role="img" aria-label={t('Kein Cover vorhanden')} />}
      {uploadingCover && (
        <div className="absolute inset-0 bg-black/80 flex flex-col items-center justify-center gap-3">
          <span aria-hidden="true" className="block w-6 h-6 rounded-full animate-spin border-2 border-brand-500 border-t-transparent" />
          {onCancelCoverUpload && (
            <button type="button" onClick={onCancelCoverUpload} className="hit-44 rounded-lg border border-slate-600 bg-slate-800 p-1.5 text-red-300" aria-label={t('Cover-Upload abbrechen')} title={t('Cover-Upload abbrechen')}>
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** The authors, each a link to all their series in the collection. */
export function Authors({ manga }) {
  const inRouter = useInRouterContext();
  const authors = splitAuthors(manga.author);
  if (!inRouter || !authors.length) return <span className="font-semibold text-white">{manga.author || t('Unbekannt')}</span>;
  return authors.map((name, i) => (
    <span key={`${i}-${name}`}>
      {i > 0 && ', '}
      <Link to={authorShelfPath(name)} className="font-semibold text-white underline decoration-slate-500 underline-offset-2 hover:text-brand-300" title={t('Alle Reihen von {name} in der Sammlung', { name })}>{name}</Link>
    </span>
  ));
}

/** Status, language, format, collecting state and wish. */
export function StatusPills({ manga, canEdit, isOffline, onCollectingSaved }) {
  return (
    <>
      <span className="bg-sky-500/20 text-sky-300 border border-sky-500/40 px-2.5 py-1 rounded-xl font-semibold">
        {mangaStatusLabel(manga.status || 'Laufend') /* i18n-ignore: stored default value */}
      </span>
      {editionsOf(manga).length === 0 && <LanguagePill language={editionLanguage(manga)} region={editionRegion(manga)} size="md" className="py-1 rounded-xl" />}
      <WebtoonPill format={manga.format} size="md" />
      <CollectingControl manga={manga} canEdit={canEdit} isOffline={isOffline} onSaved={onCollectingSaved} />
      <WishControl manga={manga} />
    </>
  );
}

export function HeadValue({ manga, value }) {
  return (
    <span className="font-bold text-emerald-400 whitespace-nowrap" title={t('Sammlungswert')}>
      <span className="sr-only">{t('Sammlungswert')}: </span>{formatMoney(value, editionCurrency(manga))}
    </span>
  );
}

export function CollectionBar({ pct, ownedCount, totalTarget }) {
  return (
    <div
      role="progressbar"
      aria-label={t('Sammlungs-Fortschritt')}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
      aria-valuetext={t('{owned} von {total}', { owned: ownedCount, total: formatCount(totalTarget, 'Band', 'Bänden') })}
      className="mt-1.5 w-full h-2 bg-slate-950 rounded-full overflow-hidden border border-slate-800"
    >
      <div className="h-full bg-gradient-to-r from-brand-500 to-emerald-400" style={{ width: `${pct}%` }} />
    </div>
  );
}

/** The big buttons: next volume read, wishlist, only the missing volumes. */
export function HeadButtons({ manga, reading, missing, wish, className = '' }) {
  const showNext = Boolean(reading?.onMarkNext);
  const showMissing = Boolean(missing?.count > 0);
  // a series without volumes of one's own: wishing for it is the likely next step (a webtoon is read
  // without any); taking it off again is in the menu
  const showWish = Boolean(manga.format !== 'webtoon' && wish?.offer && !wish.mine);
  if (!showNext && !showMissing && !showWish) return null;
  return (
    <div className={`flex gap-2.5 ${className}`}>
      {showNext && (
        <button type="button" id="btn-compact-read" onClick={reading.onMarkNext} className="btn-primary min-w-0 min-h-[46px] px-3 text-sm flex items-center justify-center gap-2" title={t('Den nächsten ungelesenen Band als gelesen markieren')}>
          <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{reading.nextText}</span>
        </button>
      )}
      {showWish && (
        <button type="button" id="btn-compact-wish" onClick={wish.toggle} disabled={wish.saving} className="min-w-0 min-h-[46px] px-3 rounded-xl border border-rose-500/50 bg-rose-500/10 text-rose-200 text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60">
          <Heart className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{t('Auf meine Wunschliste')}</span>
        </button>
      )}
      {showMissing && (
        <button
          type="button"
          id="btn-compact-missing"
          aria-pressed={missing.active}
          onClick={missing.onToggle}
          className={`min-w-0 min-h-[46px] px-3 rounded-xl border text-sm font-semibold flex items-center justify-center gap-2 ${missing.active ? 'bg-amber-700 border-amber-500 text-white' : 'bg-amber-500/10 border-amber-500/50 text-amber-300'}`}
          title={t('Nur die fehlenden Bände zeigen')}
        >
          <ListFilter className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{tn('{n} fehlt', '{n} fehlen', missing.count)}</span>
        </button>
      )}
    </div>
  );
}

/**
 * The compact head of a series page on a phone (SeriesWideHead.jsx from 640 px on): small cover beside title, author and
 * status, one line of numbers and two buttons (next volume read, missing volumes). `parts` (hooks/useSeriesView.js) says
 * what shows; editing, cover, anime, edition, wish and delete are in the menu (SeriesMenuSheet; its button is portalled
 * into `menuSlotRef` beside the title).
 */
export default function SeriesCompactHead({
  manga, canEdit, isOffline, readOnlyLabel, headingRef, coverUrl, showCover, onCoverError, uploadingCover, onCancelCoverUpload,
  ownedCount, totalTarget, extrasCount, completionPct, totalOwnedValue, reading = null, missing = null, parts,
  onCollectingSaved, onShowInfo, related = [], menuSlotRef = null, wish = null
}) {
  const inRouter = useInRouterContext();
  const { publisher, numbers, showNumbers, showValue } = headFacts({ manga, ownedCount, totalTarget, extrasCount, totalOwnedValue, reading, parts });

  return (
    <div id="series-compact-head">
      <div className="flex gap-3.5">
        <HeadCover className="w-24" manga={manga} coverUrl={coverUrl} showCover={showCover} onCoverError={onCoverError} uploadingCover={uploadingCover} onCancelCoverUpload={onCancelCoverUpload} />
        <div className="min-w-0 flex-1 flex flex-col gap-1">
          <div className="flex items-start gap-2">
            <h1 ref={headingRef} tabIndex={-1} lang={langFor(manga.title) || 'de'} title={manga.title} className="min-w-0 flex-1 line-clamp-3 focus:outline-none text-xl max-[359px]:text-lg font-extrabold leading-tight text-white tracking-tight break-words hyphens-auto [overflow-wrap:anywhere]">
              {manga.title}
            </h1>
            <div ref={menuSlotRef} className="shrink-0 -mt-1" />
          </div>
          {manga.alt_title && <p className="text-xs text-slate-400 line-clamp-2 break-words" lang={langFor(manga.alt_title)}>{manga.alt_title}</p>}
          {parts.credits && (
            <div id="series-credits" className="text-[13px] leading-snug">
              <p className="break-words">
                <Authors manga={manga} />
              </p>
              {publisher && <p className="text-slate-400 break-words">{publisher}</p>}
            </div>
          )}
          {inRouter && <EditionSwitcher manga={manga} />}
          <div className="mt-auto pt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
            {parts.status && <StatusPills manga={manga} canEdit={canEdit} isOffline={isOffline} onCollectingSaved={onCollectingSaved} />}
            {!canEdit && <span className="bg-slate-800/80 text-slate-400 px-2.5 py-1 rounded-xl border border-slate-700/60 font-medium">{readOnlyLabel}</span>}
          </div>
        </div>
      </div>

      {(showNumbers || showValue) && (
        <div id="series-numbers" className="mt-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-[13px]">
            {showNumbers && <span className="font-semibold text-slate-200">{numbers.join(' · ')}</span>}
            {showValue && <HeadValue manga={manga} value={totalOwnedValue} />}
          </div>
          {showNumbers && completionPct !== null && <CollectionBar pct={completionPct} ownedCount={ownedCount} totalTarget={totalTarget} />}
        </div>
      )}

      {parts.actions && <HeadButtons manga={manga} reading={reading} missing={missing} wish={wish} className="mt-3 [&>button]:flex-1" />}

      {parts.description && manga.description && (
        <div id="detail-description-excerpt" className="mt-3">
          <p className="text-sm text-slate-300 leading-relaxed line-clamp-3 break-words" lang={langFor(manga.description) || undefined}>{manga.description}</p>
          {onShowInfo && (
            <button type="button" id="btn-show-info" onClick={onShowInfo} className="hit-44 mt-1 text-xs font-semibold text-brand-300 hover:text-brand-200">
              {t('Mehr unter „Infos“')}
            </button>
          )}
        </div>
      )}
      {related.length > 0 && <div className="mt-3 [&>*]:mb-0"><Suspense fallback={null}><RelatedEntries strip items={related} onShowInfo={onShowInfo} /></Suspense></div>}
    </div>
  );
}
