import { TriangleExclamationPoint, CircleExclamationPoint, Check, Sparkles, Search, ShoppingCart } from 'lucide-react';
import { formatCount } from '../../utils/format';
import { t, tn } from '../../i18n/index.js';
import { rich } from '../../i18n/react.jsx';
import { payloadText } from '../../i18n/serverText.js';

// i18n
const DUPLICATE_HINTS = {
  grid: 'überzählige Einträge kannst du über das Löschen-Symbol („Band löschen“) an der Karte entfernen.',
  list: 'überzählige Einträge kannst du über das Papierkorb-Symbol in der Zeile entfernen.',
  spine: 'überzählige Einträge kannst du im Band-Editor über „Band löschen“ entfernen (Buchrücken anklicken).'
};

/** Where the delete control for a duplicate lives in the current view (✕ means "Fehlt" in the list, so it is never named). */
export function duplicateHint(volumeViewMode) {
  const hint = DUPLICATE_HINTS[volumeViewMode];
  return hint ? t(hint) : t('überzählige Einträge kannst du im Band-Editor über „Band löschen“ entfernen.');
}

const gapLabel = (g) => {
  if (typeof g === 'number') return t('Band {number}', { number: g });
  const s = String(g);
  if (s.startsWith('Band')) return s;
  return /^\d+/.test(s) ? t('Band {number}', { number: s }) : s;
};

/**
 * Banners above the volume list: edition confirmation, duplicate entries, Manga-Passion discrepancy, the detected gaps
 * and the special editions the account's setting leaves out of them.
 */
export default function GapNotices({
  duplicateEntries = [], canEdit, isOffline = false, showGaps, detectedGaps = [], detectedGapEntries = [],
  announcedGapCount = 0, volumeFilter, volumeSearch = '', gapsAllowedByFilters, volumeViewMode,
  mpGapData, mpGapLoading, mpGapNotice, fillingGapLoading, canSyncVolumeCount, gapEditionUnconfirmed,
  handleSyncTotalVolumes, handleBatchFillGaps, handleSelectMpEdition, setShowMpEditionModal, collecting = 'aktiv',
  ghostsShown = false
}) {
  const searching = Boolean(String(volumeSearch ?? '').trim());
  const gapsVisible = gapsAllowedByFilters ?? ((volumeFilter === 'ALL' || volumeFilter === 'Fehlt') && !searching);
  const gapsFound = showGaps && detectedGaps.length > 0 && gapsVisible;
  // a series the household no longer collects offers no gap imports
  const dropped = collecting === 'abgebrochen';
  const showGapBanner = gapsFound && !dropped;
  // special editions the account's setting keeps off the shopping list are no gaps (users.shop_special_editions)
  const hiddenSpecials = Number(mpGapData?.hidden_special_editions) || 0;
  const showHiddenSpecials = hiddenSpecials > 0 && showGaps && gapsVisible && !dropped;
  const unconfirmed = gapEditionUnconfirmed ?? Boolean(mpGapData?.matched && mpGapData.link_confirmed === false);
  // a guessed edition shows only the confirm banner: confirming already takes over its volume count
  const showDiscrepancy = Boolean(canEdit && !isOffline && canSyncVolumeCount && mpGapData?.discrepancy && !searching);
  const officialTotal = mpGapData?.total_official_volumes;
  const extraGapLabels = detectedGapEntries.filter(e => e.type !== 'volume').map(e => String(e.label));
  const extraGapCount = extraGapLabels.length;
  const regularGapCount = detectedGaps.length - extraGapCount;
  // the banner counts missing volumes like the filter chip and the compact head; extras are named after them
  const regularGaps = detectedGaps.filter((label) => !extraGapLabels.includes(String(label)));
  const extraCountText = formatCount(extraGapCount, 'Sonderausgabe/Schuber', 'Sonderausgaben/Schuber');
  const foundText = regularGapCount > 0 ? formatCount(regularGapCount, 'Lücke', 'Lücken') : extraCountText;
  const fillDisabled = fillingGapLoading || unconfirmed;
  const fillTitle = unconfirmed ? t('Erst die Manga-Passion-Edition bestätigen') : undefined;
  const suggestedEdition = <em>{mpGapData?.edition?.title || t('unbekannte Edition')}</em>;
  const checkedEdition = <em>{mpGapData?.edition?.title}</em>;

  return (
    <>
      {mpGapData?.matched && unconfirmed && canEdit && !isOffline && (
        <div data-notice={t('Edition bestätigen')} className="mb-4 p-3 bg-sky-500/10 border border-sky-500/40 rounded-xl flex flex-wrap items-center justify-between gap-3 text-xs text-sky-100">
          <div className="flex items-center gap-2.5">
            <CircleExclamationPoint className="w-5 h-5 text-sky-300 shrink-0" aria-hidden="true" />
            <div>
              <div className="font-bold text-sky-200">{t('Manga-Passion-Edition nicht bestätigt')}</div>
              <div className="text-[11px] text-sky-100/90 leading-tight">
                {officialTotal
                  ? rich('Vorschlag: {edition} ({count}). Stimmt das nicht, zeigt der Abgleich falsche Lücken. „Bestätigen“ verknüpft die Edition und übernimmt Bandzahl und Status.', { edition: suggestedEdition, count: formatCount(officialTotal, 'Band', 'Bände') })
                  : rich('Vorschlag: {edition}. Stimmt das nicht, zeigt der Abgleich falsche Lücken. „Bestätigen“ verknüpft die Edition und übernimmt Bandzahl und Status.', { edition: suggestedEdition })}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleSelectMpEdition(mpGapData.edition)}
              disabled={mpGapLoading || !mpGapData.edition?.id}
              className="px-3 py-1.5 bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold rounded-lg text-xs transition-all shadow-sm flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Check className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t('Edition bestätigen')}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowMpEditionModal(true)}
              className="px-2.5 py-1.5 bg-slate-800/80 hover:bg-slate-700 border border-slate-700 text-slate-300 hover:text-white rounded-lg text-xs font-medium transition-all cursor-pointer"
            >
              {t('Andere wählen')}
            </button>
          </div>
        </div>
      )}

      {duplicateEntries.length > 0 && canEdit && (
        <div role="status" data-notice={t('Doppelte Einträge')} className="mb-4 p-3 bg-rose-500/10 border border-rose-500/40 rounded-xl flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-rose-200">
          <TriangleExclamationPoint className="w-4 h-4 text-rose-400 shrink-0" aria-hidden="true" />
          <span>
            <strong>{t('Doppelte Einträge:')}</strong> {duplicateEntries.map(d => `${d.label} (${d.count}×)`).join(', ')}
            {' '}– {duplicateHint(volumeViewMode)}
          </span>
        </div>
      )}

      {/* reported by the gap check whether or not gaps exist (e.g. all 11 volumes of the German edition owned, stored total 22) */}
      {showDiscrepancy && (
        <div data-notice={t('Bandzahl anpassen')} className="mb-4 p-3 bg-amber-500/15 border border-amber-500/40 rounded-xl flex flex-wrap items-center justify-between gap-3 text-xs text-amber-200 shadow-md">
          <div className="flex items-center gap-2.5">
            <CircleExclamationPoint className="w-5 h-5 text-amber-400 shrink-0" aria-hidden="true" />
            <div>
              <div className="font-bold text-amber-300">{t('Sammlungs-Info korrigieren (Manga-Passion-Abgleich)')}</div>
              <div className="text-[11px] text-amber-200/90 leading-tight">
                {payloadText(mpGapData.discrepancy, 'message')}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleSyncTotalVolumes()}
              disabled={mpGapLoading}
              className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-lg text-xs transition-all shadow-sm flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Check className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t('Auf {count} anpassen', { count: formatCount(mpGapData.discrepancy.official_total, 'Band', 'Bände') })}</span>
            </button>
          </div>
        </div>
      )}

      {showGapBanner && (
        <div data-notice={foundText} className="mb-4 p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs text-amber-200">
          <div className="flex items-start gap-2">
            <Sparkles className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              {ghostsShown ? (
                // the volumes show every regular gap (runs as one row): name only what they cannot show
                <>
                  <strong>{regularGapCount > 0 ? t('{count} entdeckt', { count: foundText }) : t('{count} entdeckt:', { count: foundText })}</strong>
                  {extraGapCount > 0 && (
                    <>{regularGapCount > 0 ? ` · ${t('dazu Sonderausgabe/Schuber: {list}', { list: extraGapLabels.join(', ') })}` : ` ${extraGapLabels.join(', ')}`}</>
                  )}
                </>
              ) : (
                <>
                  <strong>{t('{count} entdeckt:', { count: foundText })}</strong> {(regularGapCount > 0 ? regularGaps : detectedGaps).slice(0, 8).map(gapLabel).join(', ')}{(regularGapCount || extraGapCount) > 8 ? t(' (+ {count} weitere)', { count: (regularGapCount || extraGapCount) - 8 }) : ''}{regularGapCount > 0 && extraGapCount > 0 ? t(' · dazu {count}', { count: extraCountText }) : ''}
                </>
              )}
              {announcedGapCount > 0 && <span className="ml-1.5 text-amber-200/80">{tn('+ {n} angekündigt', '+ {n} angekündigt', announcedGapCount)}</span>}
              {mpGapData?.matched && mpGapData.edition?.title && (
                <span className="ml-1.5 text-amber-300/80 text-[11px]">
                  {officialTotal
                    ? rich('(geprüft mit Manga Passion: {edition}, {count})', { edition: checkedEdition, count: formatCount(officialTotal, 'Band', 'Bände') })
                    : rich('(geprüft mit Manga Passion: {edition})', { edition: checkedEdition })}
                </span>
              )}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!isOffline && (
              <button
                type="button"
                onClick={() => setShowMpEditionModal(true)}
                className="tap px-2.5 py-1 bg-slate-800/80 hover:bg-slate-700 border border-slate-700 text-slate-300 hover:text-white rounded-lg text-xs font-medium transition-all flex items-center gap-1.5 cursor-pointer"
                title={canEdit ? t('Manga-Passion-Edition prüfen oder wechseln') : t('Manga-Passion-Edition ansehen')}
              >
                <Search className="w-3 h-3 text-brand-400" aria-hidden="true" />
                <span>{t('Manga-Passion-Edition')}</span>
              </button>
            )}
            {canEdit && !isOffline && regularGapCount > 0 && (
              <button
                type="button"
                onClick={() => handleBatchFillGaps('Fehlt')}
                disabled={fillDisabled}
                title={fillTitle}
                className="tap px-2.5 py-1 bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/50 rounded-lg text-amber-200 font-semibold transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {fillingGapLoading ? (
                  <div aria-hidden="true" className="w-3 h-3 border-2 border-amber-300 border-t-transparent rounded-full animate-spin" />
                ) : (
                  <ShoppingCart className="w-3 h-3 text-amber-300" aria-hidden="true" />
                )}
                <span>{fillingGapLoading ? t('Wird übertragen...') : t('Alle auf Einkaufsliste')}</span>
              </button>
            )}
            {canEdit && !isOffline && extraGapCount > 0 && (
              <button
                type="button"
                onClick={() => handleBatchFillGaps('Fehlt', { extrasOnly: true })}
                disabled={fillDisabled}
                title={fillTitle}
                className="tap px-1 py-1 text-amber-200 hover:text-amber-100 underline underline-offset-2 font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {tn('Auch {n} Sonderausgabe/Schuber', 'Auch {n} Sonderausgaben/Schuber', extraGapCount)}
              </button>
            )}
          </div>
        </div>
      )}

      {showHiddenSpecials && (
        <p id="gap-notice-hidden-specials" className={`mb-4 ${showGapBanner ? '-mt-2' : ''} text-[11px] text-slate-400 flex items-center gap-1.5`}>
          <CircleExclamationPoint className="w-3.5 h-3.5 shrink-0 text-slate-400" aria-hidden="true" />
          <span>{tn('{n} Sonderausgabe ausgeblendet (Einstellungen → Einkaufsliste)', '{n} Sonderausgaben ausgeblendet (Einstellungen → Einkaufsliste)', hiddenSpecials)}</span>
        </p>
      )}

      {gapsFound && dropped && (
        <p id="gap-notice-dropped" className="mb-4 text-[11px] text-slate-400 flex items-center gap-1.5">
          <CircleExclamationPoint className="w-3.5 h-3.5 shrink-0 text-slate-400" aria-hidden="true" />
          <span>{t('Nicht mehr gesammelt: {count} nicht angezeigt.', { count: formatCount(detectedGaps.length, 'Lücke wird', 'Lücken werden') })}</span>
        </p>
      )}

      {mpGapNotice && !isOffline && !mpGapData?.no_edition && (
        <p role="status" className="mb-4 -mt-2 text-[11px] text-slate-400 flex items-center gap-1.5">
          <CircleExclamationPoint className="w-3.5 h-3.5 shrink-0 text-slate-400" aria-hidden="true" />
          <span>{mpGapNotice}</span>
        </p>
      )}
    </>
  );
}
