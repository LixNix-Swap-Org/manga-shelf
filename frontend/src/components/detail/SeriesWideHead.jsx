import { useInRouterContext } from 'react-router-dom';
import { ChevronRight, PenLine, Tv } from 'lucide-react';
import { langFor } from '../common/lang';
import EditionSwitcher from './EditionSwitcher';
import { Authors, CollectionBar, HeadButtons, HeadCover, HeadValue, StatusPills, headFacts } from './SeriesCompactHead';
import { t, tn } from '../../i18n/index.js';

/**
 * The compact head of a series page from 640 px on (the one for phones is SeriesCompactHead.jsx, same props and `parts`):
 * a small cover beside everything else, so the first volumes are in view without scrolling. "Bearbeiten" stays in the open
 * (`onEdit`), the rest is in the menu beside it; the entries of the same work are one link to the tab "Infos".
 */
export default function SeriesWideHead({
  manga, canEdit, isOffline, readOnlyLabel, headingRef, coverUrl, showCover, onCoverError, uploadingCover, onCancelCoverUpload,
  ownedCount, totalTarget, extrasCount, completionPct, totalOwnedValue, reading = null, missing = null, parts,
  onCollectingSaved, onShowInfo, onEdit, related = [], menuSlotRef = null, wish = null
}) {
  const inRouter = useInRouterContext();
  const { publisher, numbers, showNumbers, showValue } = headFacts({ manga, ownedCount, totalTarget, extrasCount, totalOwnedValue, reading, parts });
  const relatedText = related.length > 0 ? tn('Dazu gehört: {n} Eintrag', 'Dazu gehört: {n} Einträge', related.length) : '';
  return (
    <div id="series-wide-head" className="flex gap-5">
      <HeadCover className="w-[108px]" manga={manga} coverUrl={coverUrl} showCover={showCover} onCoverError={onCoverError} uploadingCover={uploadingCover} onCancelCoverUpload={onCancelCoverUpload} />
      <div className="min-w-0 flex-1 flex flex-col">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-2.5">
              <h1 ref={headingRef} tabIndex={-1} lang={langFor(manga.title) || 'de'} className="focus:outline-none min-w-0 text-2xl font-extrabold text-white tracking-tight break-words hyphens-auto [overflow-wrap:anywhere]">{manga.title}</h1>
              {manga.alt_title && <p className="min-w-0 text-sm text-slate-400 break-words" lang={langFor(manga.alt_title)}>{manga.alt_title}</p>}
            </div>
            {parts.credits && (
              <p id="series-credits" className="mt-0.5 text-sm break-words">
                <Authors manga={manga} />
                {publisher && <span className="text-slate-400"> · {publisher}</span>}
              </p>
            )}
            {inRouter && <EditionSwitcher manga={manga} />}
          </div>
          <div className="shrink-0 flex items-center gap-2">
            {canEdit
              ? <button type="button" id="btn-edit-manga" onClick={onEdit} className="btn-secondary text-xs flex items-center gap-1.5 py-2 px-3"><PenLine className="w-3.5 h-3.5" aria-hidden="true" /> {t('Bearbeiten')}</button>
              : <span className="text-xs bg-slate-800/80 text-slate-400 px-3 py-1.5 rounded-xl border border-slate-700/60 font-medium">{readOnlyLabel}</span>}
            <div ref={menuSlotRef} />
          </div>
        </div>
        {(parts.status || relatedText) && (
          <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs">
            {parts.status && <StatusPills manga={manga} canEdit={canEdit} isOffline={isOffline} onCollectingSaved={onCollectingSaved} />}
            {relatedText && (onShowInfo
              ? (
                <button type="button" id="btn-related-info" onClick={onShowInfo} className="hit-44 inline-flex items-center gap-1.5 px-1 font-semibold text-brand-300 hover:text-brand-200">
                  <Tv className="w-3.5 h-3.5" aria-hidden="true" /> {relatedText} <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )
              : <span className="inline-flex items-center gap-1.5 px-1 text-slate-400"><Tv className="w-3.5 h-3.5" aria-hidden="true" /> {relatedText}</span>)}
          </div>
        )}
        {parts.description && manga.description && (
          <div id="detail-description-excerpt" className="mt-2.5 max-w-3xl">
            <p className="text-sm text-slate-300 leading-relaxed line-clamp-2 break-words" lang={langFor(manga.description) || undefined}>{manga.description}</p>
            {onShowInfo && <button type="button" id="btn-show-info" onClick={onShowInfo} className="hit-44 mt-1 text-xs font-semibold text-brand-300 hover:text-brand-200">{t('Mehr unter „Infos“')}</button>}
          </div>
        )}
        <div className="mt-auto pt-3 flex flex-wrap items-end justify-end gap-x-5 gap-y-3">
          {(showNumbers || showValue) && (
            <div id="series-numbers" className="min-w-[14rem] flex-1">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-sm">
                {showNumbers && <span className="font-semibold text-slate-200">{numbers.join(' · ')}</span>}
                {showValue && <HeadValue manga={manga} value={totalOwnedValue} />}
              </div>
              {showNumbers && completionPct !== null && <CollectionBar pct={completionPct} ownedCount={ownedCount} totalTarget={totalTarget} />}
            </div>
          )}
          {parts.actions && <HeadButtons manga={manga} reading={reading} missing={missing} wish={wish} className="[&>button]:min-h-[40px] [&>button]:px-4" />}
        </div>
      </div>
    </div>
  );
}
