import { Package } from 'lucide-react';
import { getBoxName, getVolumeDisplayTitle, getSpinePublisherTheme, hasUserRead, getRegularGapMeta } from '../../utils/volumeHelpers';
import { formatEuro, formatShortDate, gapLabel, getSpineAriaLabel, getVolumeBadge, volumeStatusKind } from './volumeViewHelpers';
import { formatMoney } from '../../utils/format';
import { editionCurrency } from '../../utils/editions';
import { assetImgProps } from '../../utils/api';
import { t } from '../../i18n/index.js';

/** One book spine (or a ghost spine for a gap) on the shelf. Layout depends on the shelf mode and scale. */
export default function ShelfSpine({
  item, currentMode, isFitMultiRow, totalCount, shelfScale, mpGapMap, canEdit, setFillingGapNumber,
  selectedReaderId, user, manga, focusedVolumeId, setFocusedVolumeId, handleOpenEditVolume, gapsOfficial,
  selectionMode = false, selected = false, onSelect
}) {
  const isFitSingleRow = currentMode === 'fit' && !isFitMultiRow;
  const isScrollFixed = currentMode === 'scroll';
  const isFlexFill = !isFitSingleRow && !isScrollFixed; // rows mode or fit-multirow

  const isVeryCompact = isFitSingleRow && totalCount > 24;
  const isUltraCompact = isFitSingleRow && totalCount > 34;

  // spine height by scale and layout mode
  let spineHeightPx;
  if (shelfScale === 's') {
    spineHeightPx = isFitSingleRow && isUltraCompact ? '150px' : '170px';
  } else if (shelfScale === 'l') {
    spineHeightPx = isFitSingleRow ? (isUltraCompact ? '210px' : '260px') : '240px';
  } else {
    spineHeightPx = isFitSingleRow ? (isUltraCompact ? '175px' : isVeryCompact ? '195px' : '220px') : '210px';
  }

  if (item.isGap) {
    const gapMeta = item.gapMeta || getRegularGapMeta(mpGapMap, item.gapNumber);
    const gapPrice = gapMeta?.price ? formatEuro(gapMeta.price) : '';
    const gapDate = formatShortDate(gapMeta?.release_date);
    const gapDetails = [gapPrice, gapDate].filter(Boolean).join(' • ');
    const gapTitle = gapDetails
      ? t('{gap}: Band {number} ({details})', { gap: gapLabel(gapsOfficial, gapMeta), number: item.gapNumber, details: gapDetails })
      : t('{gap}: Band {number}', { gap: gapLabel(gapsOfficial, gapMeta), number: item.gapNumber });
    // max-width x books per row must exceed the ~950px container so full rows fill it; partial rows stay capped
    let ghostWidthClass;
    if (isFitSingleRow) {
      ghostWidthClass = 'flex-1 min-w-[18px] max-w-[56px]';
    } else if (isScrollFixed) {
      ghostWidthClass = shelfScale === 's' ? 'w-[36px]' : shelfScale === 'l' ? 'w-[56px]' : 'w-[46px]';
    } else {
      // S 20/row x 56, M 16/row x 70, L 12/row x 92 all exceed 950
      ghostWidthClass = shelfScale === 's' ? 'flex-1 min-w-[20px] max-w-[56px]'
        : shelfScale === 'l' ? 'flex-1 min-w-[20px] max-w-[92px]'
        : 'flex-1 min-w-[20px] max-w-[70px]';
    }

    const GapTag = canEdit ? 'button' : 'div';
    const gapA11y = canEdit
      ? { type: 'button', onClick: () => setFillingGapNumber(item.gapNumber), 'aria-label': gapPrice ? t('Lücke: Band {number} erfassen ({price})', { number: item.gapNumber, price: gapPrice }) : t('Lücke: Band {number} erfassen', { number: item.gapNumber }), title: t('{gapTitle}. Klicken zum Erfassen', { gapTitle }) }
      : { role: 'img', 'aria-label': t('Lücke: Band {number} fehlt', { number: item.gapNumber }), title: gapTitle };

    return (
      <GapTag
        {...gapA11y}
        style={{ height: spineHeightPx, '--spine-height': spineHeightPx }}
        className={`manga-spine-ghost relative group ${ghostWidthClass} flex flex-col justify-between items-center py-2 sm:py-2.5 px-0.5 text-center appearance-none ${isFlexFill ? '' : 'shrink-0'} rounded-lg overflow-hidden border border-dashed transition-all ${
          canEdit ? 'cursor-pointer hover:border-amber-400 hover:scale-[1.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950' : 'cursor-default'
        } border-amber-500/40 bg-slate-900/60`}
      >
        {gapMeta?.cover_image && (
          <img
            {...assetImgProps(gapMeta.cover_image)}
            alt=""
            aria-hidden="true"
            loading="lazy"
            decoding="async"
            onError={(e) => { e.currentTarget.style.display = 'none'; }}
            className="absolute inset-0 w-full h-full object-cover object-center opacity-25 group-hover:opacity-40 transition-opacity pointer-events-none"
          />
        )}
        <div className={`relative z-10 font-bold text-amber-400/90 flex items-center justify-center rounded-full bg-amber-500/20 border border-amber-500/40 ${
          isUltraCompact ? 'w-4 h-4 text-[9px]' : 'w-5 h-5 text-[10px]'
        }`}>
          +
        </div>
        <div className="relative z-10 flex flex-col items-center">
          {!isUltraCompact && (
            <span className="text-[10px] font-black text-amber-300/80 tracking-tight leading-none mb-0.5">{t('Band')}</span>
          )}
          <span className={`${isUltraCompact ? 'text-xs sm:text-sm' : isVeryCompact ? 'text-sm' : 'text-base'} font-black text-amber-400 leading-tight drop-shadow`}>
            {item.gapNumber}
          </span>
          {gapPrice && !isUltraCompact && (
            <span className="text-[8px] sm:text-[9px] font-mono font-bold text-amber-300/90 mt-0.5 truncate max-w-full">
              {gapPrice}
            </span>
          )}
        </div>
        <div className={`relative z-10 uppercase tracking-wider text-amber-400/90 bg-amber-500/20 px-0.5 sm:px-1 py-0.5 rounded border border-amber-500/30 truncate max-w-full ${
          isUltraCompact ? 'text-[7px] leading-none' : 'text-[8px] font-bold'
        }`}>
          {t('Lücke')}
        </div>
      </GapTag>
    );
  }

  const vol = item.volume;
  const statusKind = volumeStatusKind(vol.status);
  const isOwned = statusKind === 'owned';
  const effUserId = selectedReaderId !== 'ALL' ? selectedReaderId : user?.id;
  const isRead = hasUserRead(vol, effUserId, user?.id);

  const theme = getSpinePublisherTheme(vol.publisher || manga.publisher);
  const badge = getVolumeBadge(vol);
  const isSchuber = badge.type === 'schuber';
  // a box with a name of its own carries it instead of the title of the series
  const box = getBoxName(vol);
  const spineTitle = box && !box.kind ? box.name : manga.title;
  const isSpecialEd = badge.type === 'special_edition';
  const isSpecial = badge.type === 'special';

  // spine thickness from the page count (a standard volume of ~192 pages is 1.0)
  const pageFactor = (vol.pages && Number(vol.pages) > 40)
    ? Math.max(0.85, Math.min(1.75, Number(vol.pages) / 192))
    : 1.0;

  let spineWidth = '';
  let customWidthStyle = {};
  if (isFitSingleRow) {
    // single row: max-width keeps the row from overflowing
    spineWidth = isSchuber ? 'flex-[1.8] min-w-[32px] max-w-[95px]' : isSpecialEd ? 'flex-[1.2] min-w-[24px] max-w-[65px]' : 'flex-1 min-w-[18px] max-w-[56px]';
  } else if (isScrollFixed) {
    // scroll mode: fixed widths scaled by the page factor
    const isS = shelfScale === 's';
    const isL = shelfScale === 'l';
    const baseW = isSchuber ? (isS ? 68 : isL ? 100 : 84) : isSpecialEd ? (isS ? 42 : isL ? 62 : 52) : (isS ? 36 : isL ? 56 : 46);
    const calculatedW = Math.round(baseW * pageFactor);
    customWidthStyle = { width: `${calculatedW}px` };
  } else {
    // rows / multi-row: flex-1 capped per scale
    const isS = shelfScale === 's';
    const isL = shelfScale === 'l';
    if (isSchuber) {
      spineWidth = isS ? 'flex-[1.8] min-w-[36px] max-w-[100px]' : isL ? 'flex-[1.8] min-w-[50px] max-w-[165px]' : 'flex-[1.8] min-w-[40px] max-w-[126px]';
    } else if (isSpecialEd) {
      spineWidth = isS ? 'flex-[1.2] min-w-[24px] max-w-[67px]' : isL ? 'flex-[1.2] min-w-[30px] max-w-[110px]' : 'flex-[1.2] min-w-[26px] max-w-[84px]';
    } else {
      spineWidth = isS ? 'flex-1 min-w-[20px] max-w-[56px]' : isL ? 'flex-1 min-w-[26px] max-w-[92px]' : 'flex-1 min-w-[22px] max-w-[70px]';
    }
  }

  // flex-fill modes must stay shrinkable so the row fills evenly
  const shrinkClass = isFlexFill ? '' : 'shrink-0';
  const isFocused = vol.id === focusedVolumeId;

  return (
    <div
      data-volume-id={vol.id}
      {...(selectionMode
        ? {
          role: 'checkbox',
          'aria-checked': selected,
          tabIndex: 0,
          onKeyDown: (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onSelect?.(vol, e);
            }
          }
        }
        : canEdit
          ? {
            role: 'button',
            tabIndex: 0,
            onKeyDown: (e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleOpenEditVolume(vol);
              }
            }
          }
          : { role: 'img', tabIndex: -1 })}
      aria-label={getSpineAriaLabel(vol, isOwned && isRead)}
      onFocus={() => setFocusedVolumeId(vol.id)}
      onClick={(e) => {
        setFocusedVolumeId(vol.id);
        if (selectionMode) onSelect?.(vol, e);
        else if (canEdit) handleOpenEditVolume(vol);
      }}
      style={{ 
        height: spineHeightPx, 
        '--spine-height': spineHeightPx,
        ...customWidthStyle,
        ...(isFlexFill ? { flexGrow: (isSchuber ? 1.8 : isSpecialEd ? 1.25 : 1.0) * pageFactor } : {})
      }}
      className={`manga-spine ${isSpecialEd ? 'manga-spine-special' : ''} ${isSchuber ? 'manga-spine-box' : ''} ${spineWidth} bg-gradient-to-b ${theme.bg} ${theme.border} ${shrinkClass} flex flex-col justify-between items-center py-2 sm:py-2.5 px-0.5 sm:px-1 relative transition-all duration-200 ${
        isFocused ? 'ring-2 ring-brand-400 ring-offset-2 ring-offset-slate-950 scale-[1.04] z-20 shadow-xl shadow-brand-500/30' : ''
      } ${selected ? 'outline outline-2 outline-offset-2 outline-emerald-400 -translate-y-2' : ''} ${canEdit || selectionMode ? 'cursor-pointer' : 'cursor-default'} group/spine`}
      data-missing={!isOwned || undefined}
      title={`${getVolumeDisplayTitle(vol)}${box && !box.kind ? ` • ${box.name}` : ''}${vol.publisher ? ` • ${vol.publisher}` : ''}${formatMoney(vol.price, editionCurrency(manga)) ? ` • ${formatMoney(vol.price, editionCurrency(manga))}` : ''}${isOwned && isRead ? ` • ${t('Gelesen ✓')}` : ''}`}
    >
      {/* a missing volume dims its background only; badges and numbers keep their contrast */}
      {!isOwned && !selected && (
        <span aria-hidden="true" data-testid="spine-dim" className="absolute inset-0 rounded-[inherit] bg-slate-950/45 pointer-events-none transition-opacity group-hover/spine:opacity-0" />
      )}
      {/* Spine Top: Publisher Logo / Accent */}
      <div className="relative w-full flex justify-center shrink-0">
        <span className={`px-0.5 sm:px-1 py-0.5 rounded truncate max-w-full leading-tight text-center ${
          isUltraCompact ? 'text-[7px] max-w-[32px]' : 'text-[8px] sm:text-[9px] max-w-[42px] sm:max-w-[48px]'
        } ${theme.accentBadge}`}>
          {theme.accentName}
        </span>
      </div>

      {/* Spine Center: Vertical Manga Title */}
      <div className="relative flex-1 flex items-center justify-center my-1 overflow-hidden pointer-events-none w-full">
        <span className={`spine-vertical-text font-bold select-none truncate ${
          isUltraCompact ? 'text-[8px] sm:text-[9px] max-h-[70px]' : isVeryCompact ? 'text-[9px] sm:text-[10px] max-h-[85px]' : 'text-[11px] sm:text-xs tracking-wider max-h-[110px]'
        } ${theme.text} opacity-90 drop-shadow-sm`}>
          {spineTitle}
        </span>
      </div>

      {/* Spine Bottom: Volume Number & Status Badges */}
      <div className="relative w-full flex flex-col items-center gap-0.5 sm:gap-1 shrink-0 pt-1 border-t border-white/10">
        {isSchuber ? (
          <div className="text-[9px] sm:text-[10px] font-black text-indigo-300 flex items-center gap-0.5 bg-indigo-950/60 px-1 py-0.5 rounded border border-indigo-500/30 truncate max-w-full">
            <Package className="w-2.5 h-2.5 text-indigo-400 shrink-0" />
            <span className="truncate">{badge.text}{/* i18n-ignore: translated in getVolumeBadge */}</span>
          </div>
        ) : isSpecialEd ? (
          <div className="flex flex-col items-center max-w-full min-w-0">
            <span className="text-xs sm:text-sm font-black text-fuchsia-300 drop-shadow truncate max-w-full">
              {badge.number || badge.short}
            </span>
            <span className="text-[7px] sm:text-[8px] font-bold text-fuchsia-300 bg-fuchsia-950/70 px-0.5 sm:px-1 rounded border border-fuchsia-500/40" title={badge.label}>{/* i18n-ignore: edition abbreviation (utils/volumeHelpers) */}
              {badge.short}
            </span>
          </div>
        ) : isSpecial ? (
          // a long special label ("Sonderband mit extrem langem Titel") is cut on the spine; the title attribute has it in full
          <div className="flex flex-col items-center max-w-full min-w-0">
            <span className="text-xs sm:text-sm font-black text-amber-300 drop-shadow truncate max-w-full">
              {badge.text || 'SP'}
            </span>
            <span className="text-[7px] sm:text-[8px] font-bold text-amber-300 bg-amber-950/70 px-0.5 sm:px-1 rounded border border-amber-500/40">
              EXTRA
            </span>
          </div>
        ) : (
          <span className={`${
            isUltraCompact ? 'text-xs sm:text-sm' : isVeryCompact ? 'text-sm sm:text-base' : 'text-base sm:text-lg'
          } font-black text-white tracking-tight leading-none drop-shadow truncate max-w-full`}>
            {vol.volume_number}
          </span>
        )}

        {/* Status Badges Row (Owned / Read) */}
        <div className="flex items-center gap-1 mt-0.5">
          {/* Read Checkmark */}
          {isOwned && isRead && (
            <span className={`${isUltraCompact ? 'w-3 h-3 text-[7px]' : 'w-3.5 h-3.5 text-[8px]'} rounded-full bg-emerald-500/25 border border-emerald-400 text-emerald-300 flex items-center justify-center font-bold`} title={t('Gelesen')}>
              ✓
            </span>
          )}
          {/* Status Badge */}
          {statusKind === 'preordered' ? (
            <span className="text-[7px] sm:text-[8px] font-extrabold bg-sky-500 text-slate-950 px-0.5 sm:px-1 rounded-sm shadow-sm" title={t('Vorbestellt')}>
              {t('VORB.')}
            </span>
          ) : statusKind === 'ordered' ? (
            <span className="text-[7px] sm:text-[8px] font-extrabold bg-orange-400 text-slate-950 px-0.5 sm:px-1 rounded-sm shadow-sm" title={t('Bestellt')}>
              {t('BESTELLT')}
            </span>
          ) : statusKind === 'upcoming' ? (
            <span className="text-[7px] sm:text-[8px] font-extrabold bg-purple-500 text-slate-950 px-0.5 sm:px-1 rounded-sm shadow-sm" title={t('Erscheint bald')}>
              {t('BALD')}
            </span>
          ) : !isOwned ? (
            <span className="text-[7px] sm:text-[8px] font-extrabold bg-amber-500 text-slate-950 px-0.5 sm:px-1 rounded-sm" title={t('Fehlt in der Sammlung')}>
              {t('FEHLT')}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}
