import { lazy, Suspense, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useInRouterContext, useNavigate } from 'react-router-dom';
import { BookOpen, BuildingComplex, CircleCheck, EllipsisVertical, Heart, Languages, PenLine, SlidersHorizontal, Trash, Tv, Upload, X } from 'lucide-react';
import { assetImgProps } from '../../utils/api';
import { formatCount, formatMoney, formatNumber } from '../../utils/format';
import { getChapterProgress } from '../../utils/volumeHelpers';
import FilePickerButton from '../common/FilePickerButton';
import { langFor } from '../common/lang';
import WishControl, { useWishToggle } from './WishControl';
import { authorShelfPath, splitAuthors } from '../../utils/seriesMeta';
import CollectingControl from './CollectingControl';
import EditionSwitcher, { EditionDialog } from './EditionSwitcher';
import SeriesCompactHead from './SeriesCompactHead';
import SeriesWideHead from './SeriesWideHead';
import SeriesMenuSheet from './SeriesMenuSheet';
import SeriesViewDialog from './SeriesViewDialog';
import { askConfirm } from '../modals/askConfirm';
import SeriesEditPanel, { COVER_UPLOAD_TEXT } from './SeriesEditPanel';
import WebtoonPill from '../common/WebtoonPill';
import LanguagePill from '../common/LanguagePill';
import { editionCurrency, editionLanguage, editionRegion, editionsOf } from '../../utils/editions';
import { rich } from '../../i18n/react.jsx';
import { mangaStatusLabel } from '../../utils/enumLabels';
import { t as tr, tn } from '../../i18n/index.js';
import ConfirmDialog from '../modals/ConfirmDialog';
import { afterDialogEntriesDropped } from '../../hooks/useDialogA11y';
import { seriesDeleteConfirmText } from '../../hooks/useMangaData';

const RelatedEntries = lazy(() => import('./RelatedEntries'));

/**
 * The cover the hero shows: while the form is open an uploaded cover (/uploads/…) is previewed before 'Speichern';
 * typed URLs are not, so every keystroke does not fire an image request.
 */
export function heroCoverUrl({ manga, formData, editing }) {
  const draft = String(formData?.cover_image || '').trim();
  if (editing && draft.startsWith('/uploads/')) return draft;
  return manga?.cover_image || '';
}

export { authorShelfPath };

/** Below md a long description is clamped behind "Mehr anzeigen". */
export const isLongDescription = (text) => {
  const value = String(text || '');
  return value.length > 280 || value.split('\n').length > 5;
};

/** Shelf filtered by one genre/tag (the dashboard reads ?tags=). */
export const tagShelfPath = (tag) => `/?${new URLSearchParams({ tags: String(tag || '').trim() })}`;

export { TagEditor, lookupBadgeLabels } from './SeriesEditPanel';

/** A broken URL is remembered per URL: a new cover (upload, other URL) gets a fresh attempt without a reload. */
export const shouldShowCover = (url, failedUrl) => Boolean(url) && url !== failedUrl;

/**
 * The menu button, portalled into `slot` (beside the title of the compact heads, in the row of "Zurück" with the classic
 * one): the menu with everything the classic head has as buttons, or, with the classic head and for readers who have
 * nothing else to choose, straight to "Ansicht anpassen". From 640 px on "Bearbeiten" stands beside it, not inside.
 */
function SeriesMenu({ slot, view, manga, canEdit, isOffline, onEdit, onPickCover, onDelete, uploadingCover, wish, onEditionsChanged }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(null); // 'menu' | 'view' | 'edition'
  const [anchor, setAnchor] = useState(null);
  const close = () => setOpen(null);
  const items = [
    canEdit && view.phone && { id: 'btn-edit-manga', menuText: tr('Reihe bearbeiten'), Icon: PenLine, onSelect: onEdit },
    canEdit && !uploadingCover && { id: 'btn-menu-cover', menuText: tr('Cover ändern'), Icon: Upload, onSelect: onPickCover, now: true },
    canEdit && { id: 'btn-anime-adaption', menuText: tr('Anime-Adaption suchen'), Icon: Tv, onSelect: () => navigate(`/?view=anime&add=${manga.id}`) },
    canEdit && !isOffline && { id: 'btn-add-edition', menuText: tr('Ausgabe anlegen oder verknüpfen'), Icon: Languages, onSelect: () => setOpen('edition') },
    wish.offer && { id: 'detail-wish-toggle', menuText: wish.mine ? tr('Von meiner Wunschliste') : tr('Auf meine Wunschliste'), Icon: Heart, onSelect: wish.toggle },
    { id: 'btn-series-view', menuText: tr('Ansicht anpassen'), Icon: SlidersHorizontal, onSelect: () => setOpen('view') },
    canEdit && { id: 'btn-delete-manga', menuText: tr('Reihe löschen'), Icon: Trash, onSelect: onDelete, danger: true }
  ].filter(Boolean);
  const asMenu = view.compact && items.length > 1;
  const label = asMenu ? tr('Menü der Reihe') : tr('Ansicht anpassen');
  const Icon = asMenu ? EllipsisVertical : SlidersHorizontal;
  return (
    <>
      {createPortal(
        <button
          type="button"
          id="btn-series-menu"
          aria-haspopup="dialog"
          aria-label={label}
          title={label}
          onClick={(e) => {
            setAnchor(view.phone ? null : e.currentTarget.getBoundingClientRect());
            setOpen(asMenu ? 'menu' : 'view');
          }}
          className={view.phone
            ? 'w-11 h-11 rounded-xl border border-slate-800 bg-slate-900/60 text-slate-300 hover:text-white flex items-center justify-center'
            : view.compact
              ? 'btn-secondary hit-44 text-xs py-2 px-3 min-h-[34px] flex items-center justify-center'
              : 'inline-flex items-center gap-2 text-slate-400 hover:text-white transition-colors text-sm font-medium bg-slate-900/60 hover:bg-slate-800/80 px-3.5 py-2 rounded-xl border border-slate-800 shadow-sm'}
        >
          <Icon className={view.phone ? 'w-5 h-5' : 'w-4 h-4'} aria-hidden="true" />
          {!view.phone && !view.compact && label}
        </button>,
        slot
      )}
      {open === 'menu' && <SeriesMenuSheet title={manga.title} items={items} onClose={close} anchor={anchor} />}
      {open === 'view' && createPortal(<SeriesViewDialog view={view} onClose={close} />, document.body)}
      {open === 'edition' && createPortal(<EditionDialog manga={manga} editions={editionsOf(manga)} onClose={close} onChanged={onEditionsChanged} />, document.body)}
    </>
  );
}

/**
 * Cover, metadata, edit form and progress of the series. Purely presentational; all state and handlers come in via props.
 * `view` (hooks/useSeriesView.js) picks a compact head instead (one for phones, one for wider screens); `menuSlot` is the
 * place of the menu button.
 */
export default function MangaHeroCard({
  applyEditLookupResult,
  canEdit,
  completionPct,
  editLookingUp,
  editLookupError,
  editLookupResults,
  editing,
  isOffline,
  viewerShelf = false,
  movableShelves = [],
  formData,
  handleCoverUpload,
  handleDeleteManga,
  handleEditLookup,
  handleUpdate,
  headingRef,
  manga,
  ownedCount,
  extrasCount = 0,
  saving,
  setEditLookupResults,
  setEditing,
  startEditing,
  cancelEditing,
  isEditDirty = false,
  setFormData,
  totalOwnedValue,
  totalTarget,
  uploadingCover,
  onCancelCoverUpload,
  onCollectingSaved,
  canWish = false,
  onWishSaved,
  tagSuggestions = null,
  onEditionsChanged,
  onShowInfo,
  related = [],
  view = null,
  menuSlot = null,
  menuSlotRef = null,
  reading = null,
  missing = null
}) {
  const [failedCoverUrl, setFailedCoverUrl] = useState(null);
  const inRouter = useInRouterContext();
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const coverInputRef = useRef(null);
  const wish = useWishToggle({ manga, canWish, onSaved: onWishSaved });
  const compact = Boolean(view?.compact);
  const CompactHead = view?.phone ? SeriesCompactHead : SeriesWideHead;
  const coverUrl = heroCoverUrl({ manga, formData, editing });
  const authors = splitAuthors(manga.author);
  const currency = editionCurrency(manga);
  // a webtoon is read by chapter (ChapterProgress below the card); its volumes are optional print volumes
  const webtoon = manga?.format === 'webtoon';
  const chapters = getChapterProgress(manga || {});
  const beginEdit = () => (startEditing ? startEditing() : setEditing(true));
  const endEdit = () => (cancelEditing ? cancelEditing() : setEditing(false));
  // the X asks before typed input goes ("Abbrechen" says what it does and discards at once)
  const closeEdit = async () => {
    if (isEditDirty && !(await askConfirm(tr('Deine Eingaben wurden noch nicht gespeichert und gehen verloren.'), {
      title: tr('Ungespeicherte Änderungen verwerfen?'), confirmLabel: tr('Verwerfen')
    }))) return;
    endEdit();
  };
  // the hook reads the file synchronously; clearing the input lets the same file be picked again
  const handleCoverInput = (e) => {
    handleCoverUpload(e);
    e.target.value = '';
  };
  const readOnlyLabel = isOffline ? tr('Nur Leseansicht (Offline)') : viewerShelf ? tr('Nur Leseansicht (Leser)') : tr('Nur Leseansicht (Gast)');
  return (
    <div className={compact ? (view.phone ? 'mb-4' : 'glass-panel px-6 py-5 rounded-3xl border border-slate-800/80 shadow-2xl mb-4') : 'glass-panel p-6 sm:p-8 rounded-3xl border border-slate-800/80 shadow-2xl flex flex-col md:flex-row gap-8 mb-8 relative overflow-hidden'}>
      {view && menuSlot && inRouter && (
        <SeriesMenu
          slot={menuSlot}
          view={view}
          manga={manga}
          canEdit={canEdit}
          isOffline={isOffline}
          onEdit={beginEdit}
          onPickCover={() => coverInputRef.current?.click()}
          onDelete={() => setConfirmDeleteOpen(true)}
          uploadingCover={uploadingCover}
          wish={wish}
          onEditionsChanged={onEditionsChanged}
        />
      )}
      {compact ? (
        <>
          {canEdit && <input ref={coverInputRef} id="cover-upload" type="file" accept="image/*" className="hidden" tabIndex={-1} aria-hidden="true" disabled={uploadingCover} onChange={handleCoverInput} />}
          <p role="status" className="sr-only">{uploadingCover ? tr(COVER_UPLOAD_TEXT) : ''}</p>
          <CompactHead
            manga={manga}
            canEdit={canEdit}
            isOffline={isOffline}
            readOnlyLabel={readOnlyLabel}
            headingRef={headingRef}
            coverUrl={coverUrl}
            showCover={shouldShowCover(coverUrl, failedCoverUrl)}
            onCoverError={() => setFailedCoverUrl(coverUrl)}
            uploadingCover={uploadingCover}
            onCancelCoverUpload={onCancelCoverUpload}
            ownedCount={ownedCount}
            totalTarget={totalTarget}
            extrasCount={extrasCount}
            completionPct={completionPct}
            totalOwnedValue={totalOwnedValue}
            reading={reading}
            missing={missing}
            parts={view.parts}
            menuSlotRef={menuSlotRef}
            wish={wish}
            onCollectingSaved={onCollectingSaved}
            onShowInfo={onShowInfo}
            onEdit={beginEdit}
            related={related}
          />
        </>
      ) : (
        <>
      {/* Subtle glow background */}
      <div aria-hidden="true" className="absolute inset-0 overflow-hidden rounded-3xl pointer-events-none"><div className="absolute top-0 right-0 w-96 h-96 bg-brand-500/10 rounded-full blur-3xl -mr-20 -mt-20" /></div>

      {/* Cover Column */}
      <div className="w-full md:w-64 lg:w-72 shrink-0 flex flex-col items-center">
        <div className="relative group w-48 sm:w-56 md:w-full aspect-[2/3] rounded-2xl overflow-hidden shadow-2xl border border-slate-700/80 bg-slate-950 flex items-center justify-center">
          {shouldShowCover(coverUrl, failedCoverUrl) ? (
            <img 
              key={coverUrl}
              {...assetImgProps(coverUrl)} 
              alt={manga.title} 
              onError={() => setFailedCoverUrl(coverUrl)}
              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" 
            />
          ) : (
            <div className="flex flex-col items-center justify-center gap-2 p-4 text-center">
              <BookOpen className="w-12 h-12 stroke-[1.5] text-slate-400" />
              <span className="text-xs font-medium text-slate-400">{tr('Kein Cover vorhanden')}</span>
            </div>
          )}

          {/* Cover Upload Overlay */}
          {canEdit && (
            <FilePickerButton
              id="cover-upload"
              accept="image/*"
              onChange={handleCoverInput}
              disabled={uploadingCover}
              className={'absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 flex flex-col items-center justify-center gap-2 cursor-pointer transition-opacity text-white text-xs font-semibold ' +
                '[@media(hover:none)]:opacity-100 [@media(hover:none)]:inset-auto [@media(hover:none)]:inset-x-0 [@media(hover:none)]:bottom-0 [@media(hover:none)]:flex-row [@media(hover:none)]:py-2.5 [@media(hover:none)]:bg-black/75'}
            >
              <Upload className="w-6 h-6 text-brand-400 [@media(hover:none)]:w-4 [@media(hover:none)]:h-4" />
              <span>{tr('Cover ändern')}</span>
            </FilePickerButton>
          )}

          {uploadingCover && (
            <div className="absolute inset-0 bg-black/80 flex flex-col items-center justify-center gap-3">
              <span aria-hidden="true" className="block w-6 h-6 rounded-full animate-spin border-2 border-brand-500 border-t-transparent" />
              {onCancelCoverUpload && (
                <button
                  type="button"
                  onClick={onCancelCoverUpload}
                  className="btn-secondary text-xs py-1.5 px-3 flex items-center gap-1.5 text-red-300 hover:text-red-200"
                  title={tr('Cover-Upload abbrechen')}
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Upload abbrechen')}
                </button>
              )}
            </div>
          )}
        </div>
        {/* one live region that is always mounted: a region mounted together with its text is often not announced */}
        <p role="status" className="sr-only">{uploadingCover ? tr(COVER_UPLOAD_TEXT) : ''}</p>

        {/* Quick stats under cover (a webtoon: its chapter first, volumes and value only once it has print volumes) */}
        <div className="w-full mt-4 bg-slate-950/60 rounded-xl p-3 border border-slate-800/80 flex justify-around text-center">
          {webtoon && (
            <div>
              <span className="text-[10px] uppercase font-semibold text-teal-300 block">{tr('Kapitel')}</span>
              <span className="text-sm font-bold text-white">{formatNumber(chapters.read, 1)}{chapters.total > 0 ? ` / ${formatNumber(chapters.total)}` : ''}</span>
            </div>
          )}
          {(!webtoon || ownedCount > 0 || totalTarget > 0) && (
            <>
              {webtoon && <div aria-hidden="true" className="w-[1px] bg-slate-800"></div>}
              <div>
                <span className="text-[10px] uppercase font-semibold text-slate-400 block">{tr('Bände')}</span>
                <span className="text-sm font-bold text-white">{totalTarget > 0 ? `${ownedCount} / ${totalTarget}` : ownedCount}{extrasCount > 0 && <span className="text-[10px] font-semibold text-fuchsia-300 ml-1" title={tr('Schuber, Specials und Extras zusätzlich zu den Bänden')}>+{extrasCount}</span>}</span>
              </div>
            </>
          )}
          {(!webtoon || totalOwnedValue > 0) && (
            <>
              <div aria-hidden="true" className="w-[1px] bg-slate-800"></div>
              <div>
                <span className="text-[10px] uppercase font-semibold text-emerald-400 block">{tr('Sammlungswert')}</span>
                <span className="text-sm font-bold text-emerald-400 font-mono">
                  {formatMoney(totalOwnedValue, currency)}
                </span>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Details Column */}
      <div className="flex-1 min-w-0 relative z-10">
        {/* stays in place while "Reihe bearbeiten" is open beside it */}
          <div className="flex flex-col h-full justify-between">
            <div>
              {/* Title & Action Buttons */}
              <div id="detail-hero-title-row" className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 mb-3">
                <div className="min-w-0 basis-full xl:basis-0 xl:flex-1">
                  <h1 ref={headingRef} tabIndex={-1} lang={langFor(manga.title) || 'de'} className="focus:outline-none text-2xl sm:text-3xl xl:text-4xl font-extrabold text-white tracking-tight break-words hyphens-auto [overflow-wrap:anywhere]">
                    {manga.title}
                  </h1>
                  {manga.alt_title && (
                    <p className="text-sm text-slate-400 mt-0.5 break-words" lang={langFor(manga.alt_title)}>{manga.alt_title}</p>
                  )}
                  {inRouter && <EditionSwitcher manga={manga} canEdit={canEdit} isOffline={isOffline} onChanged={onEditionsChanged} />}
                </div>

                <div id="detail-hero-actions" className="flex flex-wrap items-center gap-2 xl:shrink-0">
                  {canEdit ? (
                    <>
                      {inRouter && manga.id && (
                        <Link
                          id="btn-anime-adaption"
                          to={`/?view=anime&add=${manga.id}`}
                          className="btn-secondary text-xs flex items-center gap-1.5 py-2 px-3 text-fuchsia-200"
                          title={tr('Anime-Adaption dieser Reihe suchen und hinzufügen')}
                        >
                          <Tv className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Anime-Adaption')}
                        </Link>
                      )}
                      <button 
                        id="btn-edit-manga"
                        onClick={beginEdit} 
                        className="btn-secondary text-xs flex items-center gap-1.5 py-2 px-3"
                      >
                        <PenLine className="w-3.5 h-3.5" /> {tr('Bearbeiten')}
                      </button>
                      <button 
                        id="btn-delete-manga"
                        onClick={() => setConfirmDeleteOpen(true)} 
                        className="btn-danger text-xs flex items-center gap-1.5 py-2 px-3"
                        title={tr('Reihe löschen')}
                        aria-label={tr('Reihe löschen')}
                      >
                        <Trash className="w-3.5 h-3.5" />
                      </button>
                    </>
                  ) : (
                    <span className="text-xs bg-slate-800/80 text-slate-400 px-3 py-1.5 rounded-xl border border-slate-700/60 font-medium">
                      {readOnlyLabel}
                    </span>
                  )}
                </div>
              </div>

              {/* Badges */}
              <div className="flex flex-wrap items-center gap-2 text-xs mb-6 min-w-0">
                <span className="max-w-full break-words bg-slate-800/90 text-slate-200 px-3 py-1 rounded-xl border border-slate-700/80 font-medium">
                  {rich('Autor: {authors}', { authors: inRouter && authors.length > 0 ? authors.map((name, i) => (
                    <span key={`${i}-${name}`}>
                      {i > 0 && ', '}
                      <Link
                        to={authorShelfPath(name)}
                        className="font-bold text-white underline decoration-slate-500 underline-offset-2 hover:text-brand-300 hover:decoration-brand-400"
                        title={tr('Alle Reihen von {name} in der Sammlung', { name })}
                      >
                        {name}
                      </Link>
                    </span>
                  )) : <strong className="text-white">{manga.author || tr('Unbekannt')}</strong> })}
                </span>
                {/* no pill for a missing publisher: the placeholder "Unbekannt" (stored by lookups) reads like a real name */}
                {manga.publisher && manga.publisher !== 'Unbekannt' && ( // i18n-ignore: stored placeholder value
                  <span className="max-w-full min-w-0 bg-slate-800/90 text-slate-200 px-3 py-1 rounded-xl border border-slate-700/80 font-medium flex items-center gap-1.5">
                    <BuildingComplex className="w-3.5 h-3.5 text-brand-400 shrink-0" aria-hidden="true" />
                    <span className="min-w-0 break-words">{rich('Verlag: {publisher}', { publisher: <strong className="text-white">{manga.publisher}</strong> })}</span>
                  </span>
                )}
                {/* the edition switcher under the title already names the language of a linked series */}
                {editionsOf(manga).length === 0 && <LanguagePill language={editionLanguage(manga)} region={editionRegion(manga)} size="md" className="py-1 rounded-xl" />}
                <span className="bg-sky-500/20 text-sky-300 border border-sky-500/40 px-3 py-1 rounded-xl font-semibold">
                  {mangaStatusLabel(manga.status || 'Laufend') /* i18n-ignore: stored default value */}
                </span>
                <WebtoonPill format={manga.format} size="md" />
                <CollectingControl manga={manga} canEdit={canEdit} isOffline={isOffline} onSaved={onCollectingSaved} />
                <WishControl manga={manga} canWish={canWish} onSaved={onWishSaved} />
                {/* count and value stay in the box under the cover and in the progress bar, not as pills a third time */}
              </div>

              {/* a short excerpt; the whole description, genres and tags are in the tab "Infos" */}
              {manga.description && (
                <div id="detail-description-excerpt" className="max-w-2xl mb-6">
                  <p className="text-sm text-slate-300 leading-relaxed line-clamp-3 break-words" lang={langFor(manga.description) || undefined}>{manga.description}</p>
                  {onShowInfo && (
                    <button type="button" id="btn-show-info" onClick={onShowInfo} className="hit-44 mt-1.5 text-xs font-semibold text-brand-300 hover:text-brand-200">
                      {tr('Mehr unter „Infos“')}
                    </button>
                  )}
                </div>
              )}
              {related.length > 0 && <Suspense fallback={null}><RelatedEntries strip items={related} onShowInfo={onShowInfo} /></Suspense>}
            </div>

            {/* Progress bar (a webtoon only shows it once it has print volumes) */}
            {(!webtoon || ownedCount > 0 || totalTarget > 0) && (
              <div className="pt-4 border-t border-slate-800/80">
                <div className="flex flex-wrap justify-between items-center gap-x-3 gap-y-1 text-xs mb-2">
                  <span className="font-semibold text-slate-300 flex items-center gap-1.5">
                    <CircleCheck className="w-4 h-4 text-emerald-400" />
                    {tr('Sammlungs-Fortschritt')}
                  </span>
                  <span className="text-slate-400 font-mono">
                    <strong className="text-emerald-400">{ownedCount}</strong> {totalTarget > 0 ? `/ ${totalTarget}` : tr('im Besitz')}{extrasCount > 0 ? ` ${tn('+ {n} Extra', '+ {n} Extras', extrasCount)}` : ''} 
                    {completionPct !== null && ` (${completionPct}%)`}
                  </span>
                </div>
                {completionPct !== null && (
                  <div
                    role="progressbar"
                    aria-label={tr('Sammlungs-Fortschritt')}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={completionPct}
                    aria-valuetext={tr('{owned} von {total}', { owned: ownedCount, total: formatCount(totalTarget, 'Band', 'Bänden') })}
                    className="w-full h-2.5 bg-slate-950 rounded-full overflow-hidden border border-slate-800"
                  >
                    <div 
                      className="h-full bg-gradient-to-r from-brand-500 to-emerald-400 transition-all duration-500"
                      style={{ width: `${completionPct}%` }}
                    />
                  </div>
                )}
              </div>
            )}

          </div>
      </div>
        </>
      )}

      {editing && (
        <SeriesEditPanel
          applyEditLookupResult={applyEditLookupResult}
          coverUrl={shouldShowCover(coverUrl, failedCoverUrl) ? coverUrl : ''}
          editLookingUp={editLookingUp}
          editLookupError={editLookupError}
          editLookupResults={editLookupResults}
          formData={formData}
          handleCoverUpload={handleCoverUpload}
          handleEditLookup={handleEditLookup}
          handleUpdate={handleUpdate}
          isOffline={isOffline}
          manga={manga}
          movableShelves={movableShelves}
          onCancel={endEdit}
          onClose={closeEdit}
          onEditionsChanged={onEditionsChanged}
          saving={saving}
          setEditLookupResults={setEditLookupResults}
          setFormData={setFormData}
          tagSuggestions={tagSuggestions}
          uploadingCover={uploadingCover}
        />
      )}

      <ConfirmDialog
        isOpen={confirmDeleteOpen}
        title={tr('Reihe löschen')}
        message={seriesDeleteConfirmText(manga?.title || '')}
        confirmLabel={tr('Löschen')}
        cancelLabel={tr('Abbrechen')}
        onConfirm={() => {
          setConfirmDeleteOpen(false);
          // the delete navigates to the collection: only after the confirmation's history entry is gone
          afterDialogEntriesDropped(() => handleDeleteManga(true));
        }}
        onCancel={() => setConfirmDeleteOpen(false)}
      />
    </div>
  );
}
