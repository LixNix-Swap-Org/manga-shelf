import { useState, useEffect, useMemo, useRef } from 'react';
import { useParams, Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, RotateCcw, TriangleExclamationPoint, Library, LoaderCircle } from 'lucide-react';
import VolumeListView from './components/detail/VolumeListView';
import VolumeShelfView from './components/detail/VolumeShelfView';
import VolumeGridView from './components/detail/VolumeGridView';
import AddVolumeBar from './components/detail/AddVolumeBar';
import VolumeFilterBar from './components/detail/VolumeFilterBar';
import MangaHeroCard from './components/detail/MangaHeroCard';
import ChapterProgress, { withChapter } from './components/detail/ChapterProgress';
import ReaderBar from './components/detail/ReaderBar';
import GapNotices from './components/detail/GapNotices';
import CopyVolumesNotice from './components/detail/CopyVolumesNotice';
import NoticesGroup from './components/detail/NoticesGroup';
import EditionTab from './components/detail/EditionTab';
import SeriesInfo from './components/detail/SeriesInfo';
import useTabList from './hooks/useTabList';
import ShelfSpine from './components/detail/ShelfSpine';
import BulkActionBar from './components/detail/BulkActionBar';
import VolumesHeader, { AddVolumesButton } from './components/detail/VolumesHeader';
import VolumesEmptyState from './components/detail/VolumesEmptyState';
import DetailDialogs from './components/detail/DetailDialogs';
import DetailBottomBar, { revealAboveKeyboard } from './components/detail/DetailBottomBar';
import { MAIN_ID, SkipLink, useDocumentTitle, usePageHeading } from './components/common/PageChrome';
import useMangaData from './hooks/useMangaData';
import useVolumeFilters from './hooks/useVolumeFilters';
import useMpGaps from './hooks/useMpGaps';
import useVolumeActions, { LEND_UNDO_MS } from './hooks/useVolumeActions';
import useVolumeSelection from './hooks/useVolumeSelection';
import useLendRecent from './hooks/useLendRecent';
import useUserDirectory from './hooks/useUserDirectory';
import useAccountDefaults from './hooks/useAccountDefaults';
import useVolumeGallery from './hooks/useVolumeGallery';
import useShelfLayout from './hooks/useShelfLayout';
import useDetailKeyboard from './hooks/useDetailKeyboard';
import { PURCHASE_RECORDED_EVENT, PURCHASE_UNDONE_EVENT } from './appShell';
import { apiFetch, readJson, TIMEOUTS } from './utils/api';
import { readCache, cacheOwner, LIST_KEY } from './utils/dataCache';
import { OUTBOX_SYNCED_EVENT } from './utils/outbox';
import { useDetailScroll, findDuplicateEntries, backLinkTarget } from './components/detail/detailPage';
import { SCAN_VOLUME_STATE, scannedVolumeKind } from './utils/scanHelpers';
import { inferVolumeType, normalizePubName, getSeriesProgress, getVolumeProgressCounts, buildDisplayVolumeItems, hasUserRead, groupGapRuns, gapVolumeNumber, getVolumeDisplayTitle } from './utils/volumeHelpers';
import { t } from './i18n/index.js';
import { notify, notifyResponseError } from './utils/notify';
import { useShelfAccess } from './hooks/useShelfViewer';
import { editionCurrency } from './utils/editions';
import useModules from './hooks/useModules';
import useRelatedEntries from './hooks/useRelatedEntries';
import useSeriesView from './hooks/useSeriesView';

export { DETAIL_SCROLL_KEY, findDuplicateEntries, backLinkTarget } from './components/detail/detailPage';


// phones: room for the context bar (3.5rem + inset) and, offline, the banner; a selection's bar sits above it
const PAGE_CLASS = 'min-h-screen pb-20 overflow-x-clip max-sm:[&_#bulk-action-bar]:bottom-[calc(5.25rem+env(safe-area-inset-bottom))]';
const PHONE_PADDING = 'max-sm:pb-[calc(5.5rem+env(safe-area-inset-bottom))]';
const PHONE_PADDING_OFFLINE = 'max-sm:pb-[calc(8rem+env(safe-area-inset-bottom))]';

// i18n
const LOAD_ERRORS = {
  server: { title: 'Server nicht erreichbar', text: 'Die Reihe konnte gerade nicht geladen werden.' },
  fault: { title: 'Der Server meldet einen Fehler', text: 'Die Reihe konnte gerade nicht geladen werden. An deiner Verbindung liegt es nicht.' },
  'offline-missing': { title: 'Nicht in der Offline-Kopie', text: 'Diese Reihe war beim letzten Abgleich noch nicht gespeichert. Mit Verbindung erneut öffnen.' },
  unauthorized: { title: 'Sitzung abgelaufen', text: 'Bitte melde dich neu an.' }
};

// tabs below the series head; the choice is in the address (?tab=edition), the volumes need none
// i18n
const DETAIL_TABS = [
  { id: 'baende', label: 'Bände' },
  { id: 'edition', label: 'Edition & Abgleich' },
  { id: 'infos', label: 'Infos' }
];
const DETAIL_TAB_IDS = DETAIL_TABS.map((tab) => tab.id);
export const detailTabFromSearch = (search) => {
  let value = null;
  try { value = new URLSearchParams(search || '').get('tab'); } catch (_) { /* malformed query */ }
  return DETAIL_TAB_IDS.includes(value) ? value : 'baende';
};

export default function MangaDetail({ user, onUnauthorized }) {
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const backTo = backLinkTarget(location.state);
  const addVolumeRef = useRef(null);
  const volumeListRef = useRef(null);
  // compact or classic page, chosen per account; the menu button sits in the row of "Zurück" or in the compact head
  const seriesView = useSeriesView(user?.id);
  const phoneCompact = seriesView.compact && seriesView.phone;
  const wideCompact = seriesView.compact && !seriesView.phone;
  const [menuSlot, setMenuSlot] = useState(null);
  const detailTab = detailTabFromSearch(location.search);
  const setDetailTab = (tab) => {
    const params = new URLSearchParams(location.search);
    if (tab === 'baende') params.delete('tab');
    else params.set('tab', tab);
    const query = params.toString();
    navigate({ search: query ? `?${query}` : '' }, { replace: true, state: location.state });
  };
  const { tabListProps, tabProps, panelProps } = useTabList({ tabs: DETAIL_TAB_IDS, selected: detailTab, onSelect: setDetailTab, prefix: 'detail' });

  // Role permissions (visitor / guest are read-only)
  const baseCanEdit = user && (user.role === 'admin' || user.role === 'editor');

  const isOffline = Boolean(user?.offline);
  // module "Dazu gehört": the anime, films and shows of this series' work
  const relatedShown = useModules({ enabled: Boolean(user) && !isOffline }).shown('related');
  // offline the app makes every user a visitor; editors can still record read/owned toggles (queued in the outbox)

  const {
    manga, loading, notFound, loadError, refreshError, clearRefreshError,
    editing, setEditing, startEditing, cancelEditing, isEditDirty, saving, formData, setFormData,
    uploadingCover, coverFilling,
    editLookingUp, editLookupResults, setEditLookupResults, editLookupError,
    applyEditLookupResult, handleEditLookup,
    fetchManga, handleUpdate, handleDeleteManga, handleCoverUpload, cancelCoverUpload, patchManga,
    canFillTags, fillingTags, handleFillTags
  } = useMangaData({ id, user, canEdit: baseCanEdit, onUnauthorized });

  // A viewer of the series' shelf reads only but keeps their own reading marks (the server answers 403 for the rest)
  const related = useRelatedEntries(manga?.id, relatedShown && !isOffline);
  const { viewer: viewerHere, movableShelves, shelfCount } = useShelfAccess(manga?.shelf_id, Boolean(baseCanEdit) && !isOffline, user?.id);
  const canEdit = baseCanEdit && !viewerHere;
  const offlineEditor = isOffline && ['admin', 'editor'].includes(user?.realRole);
  const canToggle = Boolean(baseCanEdit || offlineEditor);
  const canToggleOwned = Boolean(canEdit || offlineEditor);

  const volumes = useMemo(() => manga?.volumes || [], [manga?.volumes]);

  // Reader whose read status is shown
  const [selectedReaderId, setSelectedReaderId] = useState(user?.id || 'ALL');

  useEffect(() => {
    if (user?.id && (selectedReaderId === 'ALL' || !selectedReaderId)) {
      setSelectedReaderId(user.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on a user change, 'Alle' stays selectable
  }, [user?.id]);

  // Dialog visibility
  const [showBatchModal, setShowBatchModal] = useState(false);
  const [showBatchReadModal, setShowBatchReadModal] = useState(false);
  const [fillingGapNumber, setFillingGapNumber] = useState(null);
  const [showMpEditionModal, setShowMpEditionModal] = useState(false);

  const {
    volumeFilter, setVolumeFilter, volumeTypeFilter, setVolumeTypeFilter,
    volumePublisherFilter, setVolumePublisherFilter, volumeConditionFilter, setVolumeConditionFilter,
    volumeSort, setVolumeSort, volumeSearch, setVolumeSearch,
    volumeViewMode, handleSetVolumeViewMode,
    availablePublishers, conditionsList, baseVolumesForType,
    schuberCount, specialEditionCount, specialCount, regularVolumeCount,
    volumeOwnerFilter, setVolumeOwnerFilter, volumeOwnerMissing, setVolumeOwnerMissing,
    filteredVolumes, hasActiveFilters, gapsAllowedByFilters, handleResetFilters
  } = useVolumeFilters({ volumes, manga, user, selectedReaderId });

  const {
    showGaps, handleToggleShowGaps, fillingGapLoading,
    mpGapData, mpGapLoading, mpGapError, mpGapNotice, fetchMpGaps, batchAutofilling, handleBatchAutofillManga,
    handleBatchFillGaps, handleSyncTotalVolumes, handleSelectMpEdition, mpEnabled,
    gapEditionUnconfirmed, canSyncVolumeCount,
    mpGapMap, detectedGapEntries, detectedGaps, announcedGapCount, announcedGaps
  } = useMpGaps({ id, canEdit, volumes, manga, fetchManga, setShowMpEditionModal, user });

  const {
    newVolumeType, setNewVolumeType, newVolumeNum, setNewVolumeNum, newVolumeStatus, setNewVolumeStatus,
    newVolumeOwner, setNewVolumeOwner,
    newVolumeReleaseDate, setNewVolumeReleaseDate, newVolumePrice, setNewVolumePrice,
    newVolumeCover, setNewVolumeCover, uploadingNewCover, newVolumeIsbn, setNewVolumeIsbn, setNewVolumeMeta, newVolumeSortAfter, setNewVolumeSortAfter,
    readDate, setReadDate,
    activeVolume, setActiveVolume, canToggleOthers,
    handleAddSingleVolume, handleUploadNewSingleCover, cancelNewCoverUpload,
    handleToggleVolume, handleToggleVolumeRead, handleOpenEditVolume, handleDeleteVolume, handleBulkEdit
  } = useVolumeActions({ id, user, canEdit, canToggle, canToggleOwned, selectedReaderId, fetchManga, patchManga, volumes, onUnauthorized });

  const { lightboxData, setLightboxData, openVolumeGallery } = useVolumeGallery({ manga });
  // the editor follows a refreshed copy of its volume (useVolumeEditForm rebases the untouched fields)
  const editingVolume = useMemo(
    () => activeVolume && (volumes.find((v) => String(v.id) === String(activeVolume.id)) || activeVolume),
    [activeVolume, volumes]
  );

  useEffect(() => {
    fetchManga();
    if (!user?.offline) fetchMpGaps();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on a series or offline change
  }, [id, user?.offline]);

  // A quick buy from the shopping list can land after this page loaded (sent when the list view closed)
  const purchaseRefetchRef = useRef(null);
  purchaseRefetchRef.current = (...volumeIds) => {
    if (!manga || volumes.some((v) => volumeIds.some((volumeId) => String(v.id) === String(volumeId)))) fetchManga();
  };
  useEffect(() => {
    const onPurchase = (event) => purchaseRefetchRef.current(event.detail?.volumeId);
    const onUndone = (event) => purchaseRefetchRef.current(...(event.detail?.volumeIds || []));
    window.addEventListener(PURCHASE_RECORDED_EVENT, onPurchase);
    window.addEventListener(PURCHASE_UNDONE_EVENT, onUndone);
    return () => {
      window.removeEventListener(PURCHASE_RECORDED_EVENT, onPurchase);
      window.removeEventListener(PURCHASE_UNDONE_EVENT, onUndone);
    };
  }, []);

  // queued changes replayed by the outbox can belong to this series
  const outboxRefetchRef = useRef(null);
  outboxRefetchRef.current = () => fetchManga();
  useEffect(() => {
    const onSynced = () => outboxRefetchRef.current();
    window.addEventListener(OUTBOX_SYNCED_EVENT, onSynced);
    return () => window.removeEventListener(OUTBOX_SYNCED_EVENT, onSynced);
  }, []);

  const ownedCount = volumes.filter(v => v.status === 'Vorhanden').length;
  const missingCount = volumes.filter(v => v.status === 'Fehlt').length;
  const preorderedCount = volumes.filter(v => v.status === 'Vorbestellt').length;
  const upcomingCount = volumes.filter(v => v.status === 'Erscheint bald').length;
  // progress counts distinct regular volumes only; schuber/extras show as "+N", a stale total follows the highest owned number
  const seriesProgress = getSeriesProgress({ ...getVolumeProgressCounts(volumes, manga?.total_volumes), total_volumes: manga?.total_volumes });
  const duplicateEntries = useMemo(() => findDuplicateEntries(volumes), [volumes]);
  const totalTarget = seriesProgress.total;
  const completionPct = seriesProgress.pct;

  // Total value calculation
  const totalOwnedValue = manga?.total_value !== undefined ? manga.total_value : volumes
    .filter(v => v.status === 'Vorhanden')
    .reduce((sum, v) => sum + (typeof v.price === 'number' ? v.price : (parseFloat(v.price) || 0)), 0);

  // Readers stats
  const readers = manga?.reader_stats || [];
  const currentReaderStats = readers.find(r => String(r.user_id) === String(selectedReaderId)) || readers.find(r => String(r.user_id) === String(user?.id)) || null;
  const currentReaderReadCount = currentReaderStats ? currentReaderStats.read_count : volumes.filter(v => v.is_read && v.status === 'Vorhanden').length;
  const currentReaderUnreadCount = currentReaderStats ? currentReaderStats.unread_count : Math.max(0, ownedCount - currentReaderReadCount);
  // "+ Band n gelesen" in the reader bar: the first owned regular volume the shown reader has not read
  const nextReaderId = canToggleOthers && selectedReaderId && selectedReaderId !== 'ALL' ? selectedReaderId : user?.id;
  const shownReaderId = selectedReaderId && selectedReaderId !== 'ALL' ? selectedReaderId : user?.id;
  const nextUnreadVolume = canToggle && String(shownReaderId) === String(nextReaderId)
    ? volumes.find((v) => v.status === 'Vorhanden' && inferVolumeType(v) === 'volume' && !hasUserRead(v, nextReaderId, user?.id)) || null
    : null;

  // Items to render across Spine Shelf, Grid View, and Table View (interleaving gaps if showGaps is active)
  const gapsOfficial = Boolean(mpGapData?.matched && mpGapData.link_confirmed !== false);

  const displayVolumeItems = useMemo(() => buildDisplayVolumeItems({
    filteredVolumes, detectedGapEntries, detectedGaps, mpGapMap, showGaps, volumeTypeFilter, volumeFilter, volumeSearch, volumeSort,
    announcedGapNumbers: announcedGaps, volumePublisherFilter, volumeConditionFilter, volumeOwnerFilter, volumeOwnerMissing
  }), [showGaps, detectedGaps, detectedGapEntries, announcedGaps, volumeTypeFilter, volumeFilter, volumeSearch, volumeSort, filteredVolumes, mpGapMap,
    volumePublisherFilter, volumeConditionFilter, volumeOwnerFilter, volumeOwnerMissing]);

  const {
    shelfMode, shelfScale, focusedVolumeId, setFocusedVolumeId, shelfScrollRef,
    handleSetShelfMode, handleSetShelfScale, scrollShelf, shelfRows, isFitMultiRow, shelfMeasureRef
  } = useShelfLayout(displayVolumeItems);

  const selection = useVolumeSelection({ volumes });
  const canSelect = Boolean(canEdit) && !isOffline;
  const selecting = canSelect && selection.active;
  const visibleVolumeIds = useMemo(() => displayVolumeItems.filter((item) => !item.isGap).map((item) => item.volume.id), [displayVolumeItems]);
  const allVisibleSelected = visibleVolumeIds.length > 0 && visibleVolumeIds.every((volId) => selection.selected.has(volId));
  const selectVolume = (vol, e) => selection.toggle(vol.id, { range: Boolean(e?.shiftKey), orderedIds: visibleVolumeIds });
  const [bulkBusy, setBulkBusy] = useState(false);
  const applyBulk = async (change, doneText) => {
    setBulkBusy(true);
    try {
      const ok = await handleBulkEdit(selection.ids, change, doneText);
      if (ok && change.delete) selection.clear();
      return ok;
    } finally {
      setBulkBusy(false);
    }
  };
  const selectionProps = selecting
    ? { selectionMode: true, isSelected: selection.isSelected, onSelectVolume: selectVolume }
    : {};

  // runs of three or more gaps fold into one row in the card and list views (the spine shelf keeps every ghost)
  const [expandedGapRuns, setExpandedGapRuns] = useState(() => new Set());
  const groupedVolumeItems = useMemo(() => groupGapRuns(displayVolumeItems, { expanded: expandedGapRuns }), [displayVolumeItems, expandedGapRuns]);
  const shoppingGapNumbers = useMemo(() => new Set(detectedGapEntries
    .filter((e) => e.type === 'volume').map((e) => gapVolumeNumber(e.label)).filter((n) => n !== null)), [detectedGapEntries]);
  const gapRunProps = {
    isOffline,
    shoppingGapNumbers,
    fillingGapLoading,
    fillDisabled: fillingGapLoading || Boolean(gapEditionUnconfirmed),
    fillTitle: gapEditionUnconfirmed ? t('Erst die Manga-Passion-Edition bestätigen') : undefined,
    onToggle: (key) => setExpandedGapRuns((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    }),
    onToShopping: (numbers) => handleBatchFillGaps('Fehlt', { numbers }),
    onAddRange: (range) => setShowBatchModal(range)
  };

  // quick lending from the owner pill (U8): the user's own copy to a shelf member or another person, or back again;
  // "An <last person> verleihen" on top (useLendRecent), and a lending can be undone for LEND_UNDO_MS
  const lendEnabled = canEdit && !isOffline && Boolean(user?.id);
  const lendRecent = useLendRecent(user, { enabled: lendEnabled });
  // a shelf with one person has nobody else to lend to: "Verleihen an" offers the accounts the user may see instead
  const soloShelf = readers.length <= 1;
  const directory = useUserDirectory(user, { enabled: lendEnabled && Boolean(manga) && soloShelf });
  const { defaults: accountDefaults } = useAccountDefaults({ enabled: lendEnabled });
  const putLending = (vol, copy, lent) => apiFetch(`/api/volumes/${vol.id}/copies/${copy.id}`, { method: 'PUT', body: { lent } });
  const lendProps = lendEnabled ? {
    userId: user.id,
    people: soloShelf ? directory : readers,
    recent: lendRecent,
    reminderDays: accountDefaults?.lentReminderDays || null,
    onLend: async (vol, copy, lent, name) => {
      try {
        const res = await putLending(vol, copy, lent);
        if (!res.ok) { await notifyResponseError(res, t('Fehler beim Speichern')); return; }
        fetchManga();
        const volume = getVolumeDisplayTitle(vol);
        if (!lent) {
          const prev = copy.lent_to_user_id
            ? { user_id: copy.lent_to_user_id, ...(copy.lent_at ? { at: copy.lent_at } : {}) }
            : (copy.lent_to ? { name: copy.lent_to, ...(copy.lent_at ? { at: copy.lent_at } : {}) } : null);
          notify.success(
            copy.lent_to
              ? t('{volume} von {name} zurückbekommen', { volume, name: copy.lent_to })
              : t('{volume} zurückbekommen', { volume }),
            prev ? {
              duration: LEND_UNDO_MS,
              action: {
                label: t('Rückgängig'),
                onClick: async () => {
                  try {
                    const back = await putLending(vol, copy, prev);
                    if (!back.ok) { await notifyResponseError(back, t('Fehler beim Speichern')); return; }
                    notify.info(t('Rückgabe rückgängig gemacht'));
                    fetchManga();
                  } catch (err) {
                    notify.error(err);
                  }
                }
              }
            } : undefined
          );
          return;
        }
        lendRecent.refresh();
        notify.success(name ? t('{volume} an {name} verliehen', { volume, name }) : t('{volume} verliehen', { volume }), {
          duration: LEND_UNDO_MS,
          action: {
            label: t('Rückgängig'),
            onClick: async () => {
              try {
                const back = await putLending(vol, copy, null);
                if (!back.ok) { await notifyResponseError(back, t('Fehler beim Speichern')); return; }
                notify.info(t('Verleihen rückgängig gemacht'));
                fetchManga();
              } catch (err) {
                notify.error(err);
              }
            }
          }
        });
      } catch (err) {
        notify.error(err);
      }
    }
  } : null;

  // while loading: the title the shelf already knows, else null (the previous title stays, no generic title in between)
  const listTitle = useMemo(
    () => readCache(cacheOwner(user), LIST_KEY)?.data?.find((m) => String(m.id) === String(id))?.title || null,
    [user, id]
  );
  let documentTitle = listTitle;
  if (notFound) documentTitle = t('Manga nicht gefunden');
  else if (!loading && manga?.title) documentTitle = manga.title;
  else if (!loading && loadError) documentTitle = t((LOAD_ERRORS[loadError] || LOAD_ERRORS.server).title);
  useDocumentTitle(documentTitle);
  const headingRef = usePageHeading(!loading);
  useDetailScroll(!loading && Boolean(manga));

  useDetailKeyboard({
    lightboxData, setLightboxData, activeVolume, setActiveVolume, showBatchModal, setShowBatchModal,
    showBatchReadModal, setShowBatchReadModal, fillingGapNumber, setFillingGapNumber,
    showMpEditionModal, setShowMpEditionModal, editing, setEditing, cancelEditing, isEditDirty, volumeViewMode,
    filteredVolumes, focusedVolumeId, setFocusedVolumeId, canEdit, canToggle, handleToggleVolumeRead, handleOpenEditVolume
  });

  // the add bar and the volumes live in the tab "Bände": a scan or "Band hinzufügen" on another tab switches to it first
  const afterVolumesShown = useRef(null);
  const showVolumes = (then) => {
    if (detailTab === 'baende') {
      then();
      return;
    }
    afterVolumesShown.current = then;
    setDetailTab('baende');
  };
  useEffect(() => {
    if (detailTab !== 'baende' || !afterVolumesShown.current) return;
    const run = afterVolumesShown.current;
    afterVolumesShown.current = null;
    run();
  }, [detailTab]);
  const focusAddVolume = () => showVolumes(() => {
    const field = addVolumeRef.current?.querySelector('input[id$="-number"]');
    if (!field) return;
    field.scrollIntoView?.({ block: 'center' });
    field.focus({ preventScroll: true });
    revealAboveKeyboard(field);
  });
  // "N fehlen" in the compact head: only the missing volumes with their gaps, a second tap shows everything again. Counts
  // what the list then shows: gaps of regular volumes, not the box sets and editions Manga Passion knows besides them
  const shownMissing = missingCount + shoppingGapNumbers.size;
  const missingOnly = volumeFilter === 'Fehlt' && detailTab === 'baende';
  const toggleMissing = () => {
    handleResetFilters();
    if (missingOnly) return;
    setVolumeFilter('Fehlt');
    // gaps only show in the order of the numbers
    if (shoppingGapNumbers.size > 0 && !['number_asc', 'number_desc'].includes(volumeSort)) setVolumeSort('number_asc');
    if (shoppingGapNumbers.size > 0 && !showGaps) handleToggleShowGaps();
    showVolumes(() => setTimeout(() => volumeListRef.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' }), 0));
  };
  const markNextRead = nextUnreadVolume ? () => handleToggleVolumeRead(nextUnreadVolume, nextReaderId) : undefined;
  const nextReader = readers.find((r) => String(r.user_id) === String(nextReaderId));
  const nextReadText = nextUnreadVolume && (String(nextReaderId) === String(user?.id) || !nextReader
    ? t('Band {volume} gelesen', { volume: nextUnreadVolume.volume_number })
    : t('{name}: Band {volume} gelesen', { name: nextReader.display_name || nextReader.username, volume: nextUnreadVolume.volume_number }));
  const openScannedVolume = (vol) => {
    if (canEdit) {
      handleOpenEditVolume(vol);
      return;
    }
    showVolumes(() => document.querySelector(`[data-volume-id="${vol.id}"]`)?.scrollIntoView?.({ block: 'center' }));
  };
  // a volume scanned on the dashboard (SCAN_VOLUME_STATE): opened once the series is loaded, like a scan here; the key
  // leaves the history entry at once, so "Zurück" and a reload do not open it again
  const scanVolumeId = location.state?.[SCAN_VOLUME_STATE];
  const openScannedRef = useRef(null);
  openScannedRef.current = openScannedVolume;
  useEffect(() => {
    if (scanVolumeId === undefined || scanVolumeId === null || loading || !manga) return;
    const { [SCAN_VOLUME_STATE]: _done, ...rest } = location.state || {};
    navigate({ search: location.search }, { replace: true, state: Object.keys(rest).length ? rest : null });
    const vol = volumes.find((v) => String(v.id) === String(scanVolumeId));
    if (vol) openScannedRef.current(vol);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per scanned volume, after loading
  }, [scanVolumeId, loading, manga]);
  const scanLookupSeqRef = useRef(0);
  const newVolumeNumRef = useRef(newVolumeNum);
  newVolumeNumRef.current = newVolumeNum;
  // a volume publisher is stored only when it differs from the series' (volumes.publisher)
  const ownPublisher = (name) => (name && normalizePubName(name) !== normalizePubName(manga?.publisher || '') ? name : null);
  const prefillScannedVolume = async ({ number, price, isbn, book }) => {
    const seq = ++scanLookupSeqRef.current;
    const scannedIsbn = isbn || '';
    const { type = 'volume', notes = book?.subtitle } = scannedVolumeKind(book);
    if (number) {
      setNewVolumeType(type);
      setNewVolumeNum(number);
    }
    if (price) setNewVolumePrice(price);
    setNewVolumeIsbn(scannedIsbn);
    // forNumber: the volume these details belong to; they are dropped when another number is added (useVolumeActions)
    setNewVolumeMeta(book ? {
      forNumber: number || '',
      ...(book.pages ? { pages: book.pages } : {}),
      ...(book.release_year ? { release_year: book.release_year } : {}),
      ...(ownPublisher(book.publisher) ? { publisher: ownPublisher(book.publisher) } : {}),
      ...(notes ? { notes } : {})
    } : null);
    focusAddVolume();
    if (!mpEnabled || isOffline || (!number && !scannedIsbn)) return;
    try {
      const params = new URLSearchParams({
        manga_id: id ?? '',
        volume_number: number || '',
        isbn: scannedIsbn,
        type
      });
      const res = await apiFetch(`/api/volumes/lookup?${params}`, { timeout: TIMEOUTS.lookup });
      const result = await readJson(res);
      if (seq !== scanLookupSeqRef.current || !res.ok || !result?.success || !result.data) return;
      const d = result.data;
      const target = number || (d.volume_number ? String(d.volume_number) : '');
      const current = String(newVolumeNumRef.current || '').trim();
      // the user moved on to another volume meanwhile: these details are not theirs
      if (current && target && current !== target) return;
      if (!current && target) {
        setNewVolumeType(type);
        setNewVolumeNum(target);
      }
      if (d.price && !price) setNewVolumePrice(String(d.price));
      if (d.release_date && /^\d{4}-\d{2}-\d{2}$/.test(d.release_date)) setNewVolumeReleaseDate(d.release_date);
      if (d.cover_image) setNewVolumeCover(d.cover_image);
      if (d.isbn && !scannedIsbn) setNewVolumeIsbn(d.isbn);
      setNewVolumeMeta((prev) => ({
        ...(prev || {}),
        forNumber: target,
        ...(d.pages != null ? { pages: d.pages } : {}),
        ...(d.release_year != null ? { release_year: d.release_year } : {}),
        ...(ownPublisher(d.publisher) ? { publisher: ownPublisher(d.publisher) } : {}),
        ...(d.notes ? { notes: d.notes } : {})
      }));
    } catch (_) {
      // keep the catalogue prefill when Manga Passion is unreachable
    }
  };

  const renderShelfSpine = (item, idx, currentMode = shelfMode) => (
    <ShelfSpine
      key={item.isGap ? `gap-${item.gapNumber}-${idx}` : item.volume.id}
      item={item}
      currentMode={currentMode}
      isFitMultiRow={isFitMultiRow}
      totalCount={displayVolumeItems.length}
      shelfScale={shelfScale}
      mpGapMap={mpGapMap}
      canEdit={canEdit}
      setFillingGapNumber={setFillingGapNumber}
      selectedReaderId={selectedReaderId}
      user={user}
      manga={manga}
      focusedVolumeId={focusedVolumeId}
      setFocusedVolumeId={setFocusedVolumeId}
      handleOpenEditVolume={handleOpenEditVolume}
      gapsOfficial={gapsOfficial}
      selectionMode={selecting}
      selected={selecting && !item.isGap && selection.isSelected(item.volume.id)}
      onSelect={selectVolume}
    />
  );

  if (loading) {
    return (
      <main id={MAIN_ID} tabIndex={-1} className="focus:outline-none min-h-screen flex items-center justify-center text-slate-400">
        <div role="status" className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-brand-500 border-t-transparent rounded-full animate-spin" aria-hidden="true"></div>
          <p className="text-sm">{t('Lade Manga-Details...')}</p>
        </div>
      </main>
    );
  }

  if (notFound) {
    return (
      <main id={MAIN_ID} tabIndex={-1} className="focus:outline-none min-h-screen flex flex-col items-center justify-center text-slate-400 gap-6 px-4">
        <div className="w-20 h-20 rounded-2xl bg-slate-800/60 border border-slate-700/50 flex items-center justify-center" aria-hidden="true">
          <Library className="w-10 h-10 text-slate-400" />
        </div>
        <div className="text-center">
          <h1 ref={headingRef} tabIndex={-1} className="focus:outline-none text-2xl font-bold text-slate-200 mb-2">{t('Manga nicht gefunden')}</h1>
          <p className="text-slate-400 text-sm">{t('Dieser Manga existiert nicht oder wurde gelöscht.')}</p>
        </div>
        <Link
          to={backTo}
          className="btn-primary flex items-center gap-2 px-5 py-2.5"
        >
          <ArrowLeft className="w-4 h-4" />
          {t('Zurück zur Übersicht')}
        </Link>
      </main>
    );
  }

  if (!manga && loadError) {
    const info = LOAD_ERRORS[loadError] || LOAD_ERRORS.server;
    return (
      <main id={MAIN_ID} tabIndex={-1} className="focus:outline-none min-h-screen flex flex-col items-center justify-center text-slate-400 gap-6 px-4">
        <div className="w-20 h-20 rounded-2xl bg-slate-800/60 border border-slate-700/50 flex items-center justify-center" aria-hidden="true">
          <Library className="w-10 h-10 text-slate-400" />
        </div>
        <div className="text-center" role="alert">
          <h1 ref={headingRef} tabIndex={-1} className="focus:outline-none text-2xl font-bold text-slate-200 mb-2">{t(info.title)}</h1>
          <p className="text-slate-400 text-sm">{t(info.text)}</p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3">
          {(loadError === 'server' || loadError === 'fault') && (
            <button type="button" onClick={() => fetchManga()} className="btn-secondary flex items-center gap-2 px-5 py-2.5">
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
              {t('Erneut versuchen')}
            </button>
          )}
          {loadError === 'unauthorized' ? (
            <Link to="/login" className="btn-primary flex items-center gap-2 px-5 py-2.5">
              {t('Zur Anmeldung')}
            </Link>
          ) : (
            <Link to={backTo} className="btn-primary flex items-center gap-2 px-5 py-2.5">
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              {t('Zurück zur Übersicht')}
            </Link>
          )}
        </div>
      </main>
    );
  }

  if (!manga) return null;

  const readerBar = (
    <ReaderBar
      readers={readers}
      selectedReaderId={selectedReaderId}
      setSelectedReaderId={setSelectedReaderId}
      user={user}
      ownedCount={ownedCount}
      currentReaderReadCount={currentReaderReadCount}
      currentReaderUnreadCount={currentReaderUnreadCount}
      canToggle={canToggle}
      readDate={readDate}
      setReadDate={setReadDate}
      nextUnreadVolume={nextUnreadVolume}
      onMarkNextRead={seriesView.compact && seriesView.parts.actions ? undefined : markNextRead}
      bare={wideCompact}
      onBatchRead={wideCompact && baseCanEdit ? () => setShowBatchReadModal(true) : null}
      showProgress={!(seriesView.compact && seriesView.parts.progress)}
      owners={{
        users: readers,
        volumes,
        ownerFilter: volumeOwnerFilter,
        setOwnerFilter: setVolumeOwnerFilter,
        ownerMissing: volumeOwnerMissing,
        setOwnerMissing: setVolumeOwnerMissing
      }}
    />
  );

  return (
    <div className={`${PAGE_CLASS} ${isOffline ? PHONE_PADDING_OFFLINE : PHONE_PADDING}`}>
      <SkipLink />
      {/* on a phone the compact head has its menu beside the title, and "Zurück" is in the bar at the bottom: no row of its own */}
      {!phoneCompact && <nav aria-label={t('Seitennavigation')} className="max-w-[1680px] 2xl:max-w-[1800px] mx-auto px-4 sm:px-6 lg:px-8 pt-[max(1.5rem,env(safe-area-inset-top))] pb-4 flex items-center justify-between gap-3">
        <Link 
          to={backTo} 
          className="inline-flex items-center gap-2 text-slate-400 hover:text-white transition-colors text-sm font-medium bg-slate-900/60 hover:bg-slate-800/80 px-3.5 py-2 rounded-xl border border-slate-800 shadow-sm"
        >
          <ArrowLeft className="w-4 h-4 text-brand-400" /> {t('Zurück zur Übersicht')}
        </Link>
        {!wideCompact && <div ref={setMenuSlot} className="shrink-0" />}
      </nav>}

      <main id={MAIN_ID} tabIndex={-1} className={`focus:outline-none max-w-[1680px] 2xl:max-w-[1800px] mx-auto px-4 sm:px-6 lg:px-8 ${phoneCompact ? 'pt-[max(1rem,env(safe-area-inset-top))]' : ''}`}>
        
        {refreshError && (
          <div role="status" className="mb-4 p-3 bg-amber-500/10 border border-amber-500/40 rounded-xl flex flex-wrap items-center justify-between gap-3 text-xs text-amber-200">
            <span className="flex items-center gap-2">
              <TriangleExclamationPoint className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
              {refreshError}
            </span>
            <button
              type="button"
              onClick={clearRefreshError}
              className="px-2.5 py-1 bg-slate-800/80 hover:bg-slate-700 border border-slate-700 text-slate-300 hover:text-white rounded-lg text-xs font-medium cursor-pointer"
            >
              {t('Schließen')}
            </button>
          </div>
        )}

        {/* Hero Card */}
        <MangaHeroCard
          isOffline={isOffline}
          viewerShelf={viewerHere}
          movableShelves={movableShelves}
          applyEditLookupResult={applyEditLookupResult}
          canEdit={canEdit}
          completionPct={completionPct}
          editLookingUp={editLookingUp}
          editLookupError={editLookupError}
          editLookupResults={editLookupResults}
          editing={editing}
          formData={formData}
          headingRef={headingRef}
          handleCoverUpload={handleCoverUpload}
          onCancelCoverUpload={cancelCoverUpload}
          handleDeleteManga={handleDeleteManga}
          handleEditLookup={handleEditLookup}
          handleUpdate={handleUpdate}
          manga={manga}
          ownedCount={seriesProgress.owned}
          extrasCount={seriesProgress.extras}
          saving={saving}
          setEditLookupResults={setEditLookupResults}
          setEditing={setEditing}
          startEditing={startEditing}
          cancelEditing={cancelEditing}
          isEditDirty={isEditDirty}
          setFormData={setFormData}
          totalOwnedValue={totalOwnedValue}
          totalTarget={totalTarget}
          uploadingCover={uploadingCover}
          onCollectingSaved={(collecting) => patchManga((m) => ({ ...m, collecting }))}
          canWish={Boolean(user) && !isOffline && !['guest', 'visitor'].includes(user?.role)}
          onWishSaved={(wish) => patchManga((m) => ({ ...m, ...wish, wished: wish.wish_priority !== null && !(Number(m.owned_volumes) > 0) ? 1 : 0 }))}
          onEditionsChanged={fetchManga}
          view={seriesView}
          menuSlot={menuSlot}
          menuSlotRef={setMenuSlot}
          reading={{ count: Math.min(currentReaderReadCount, ownedCount), nextText: nextReadText, onMarkNext: markNextRead }}
          missing={manga.collecting === 'abgebrochen' ? null : { count: shownMissing, active: missingOnly, onToggle: toggleMissing }}
          related={related}
          // the link to "Infos" goes while that tab is open
          onShowInfo={detailTab === 'infos' ? null : () => {
            setDetailTab('infos');
            setTimeout(() => {
              const tab = document.getElementById('detail-tab-infos');
              tab?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
              tab?.focus({ preventScroll: true });
            }, 0);
          }}
        />

        {manga.format === 'webtoon' && (
          <ChapterProgress
            manga={manga}
            user={user}
            canChange={Boolean(baseCanEdit) && !isOffline}
            isOffline={isOffline}
            onSaved={(data) => patchManga((m) => withChapter(m, data, user))}
          />
        )}

        <div {...tabListProps} aria-label={t('Bereiche der Reihe')} className="flex flex-nowrap items-center gap-1 mb-4 p-1 w-fit max-w-full overflow-x-auto no-scrollbar bg-slate-900/80 rounded-2xl border border-slate-800">
          {DETAIL_TABS.map(({ id: tabId, label }) => (
            <button
              key={tabId}
              {...tabProps(tabId)}
              className={`shrink-0 whitespace-nowrap px-4 min-h-[40px] rounded-xl text-sm font-semibold transition-colors ${detailTab === tabId ? 'bg-brand-700 text-white shadow-sm' : 'text-slate-400 hover:text-slate-200'}`}
            >
              {tabId === 'baende' ? t('Bände ({count})', { count: volumes.length }) : t(label)}
            </button>
          ))}
        </div>

        <div {...panelProps} tabIndex={-1} className="focus:outline-none">
        {detailTab === 'edition' && (
          <section aria-label={t('Edition & Abgleich')} className="glass-panel p-6 sm:p-8 rounded-3xl border border-slate-800/80 shadow-2xl">
            <EditionTab
              manga={manga}
              canEdit={canEdit}
              isOffline={isOffline}
              onEditionsChanged={fetchManga}
              detectedGapEntries={detectedGapEntries}
              showGaps={showGaps}
              onToggleShowGaps={handleToggleShowGaps}
              onFillGaps={handleBatchFillGaps}
              fillingGaps={fillingGapLoading}
              mpEnabled={mpEnabled}
              mpGapData={mpGapData}
              mpGapLoading={mpGapLoading}
              mpGapError={mpGapError}
              onOpenMp={() => setShowMpEditionModal(true)}
              shelfCount={shelfCount}
              volumeCount={volumes.length}
              onCopied={fetchManga}
            />
          </section>
        )}

        {detailTab === 'infos' && (
          <section aria-label={t('Infos')} className="glass-panel p-6 sm:p-8 rounded-3xl border border-slate-800/80 shadow-2xl">
            <SeriesInfo manga={manga} canEdit={canEdit} canFillTags={canFillTags} fillingTags={fillingTags} handleFillTags={handleFillTags} related={related} />
          </section>
        )}

        {/* VOLUMES CHECKLIST SECTION */}
        {detailTab === 'baende' && (
        <section aria-labelledby="volumes-heading" className={`glass-panel ${wideCompact ? 'px-6 py-5' : `${phoneCompact ? 'p-4' : 'p-6'} sm:p-8`} rounded-3xl border border-slate-800/80 shadow-2xl`}>
          
          {wideCompact ? <h2 id="volumes-heading" className="sr-only">{t('Bände-Checkliste')}</h2> : (
            <VolumesHeader
              canEdit={canEdit}
              compact={phoneCompact}
              canBatchRead={Boolean(baseCanEdit)}
              onBatchRead={() => setShowBatchReadModal(true)}
              onBatchAdd={() => setShowBatchModal(true)}
            />
          )}
          {/* covers the server still fetches after "Bände von Manga Passion" (utils/coverFill.js): the page reloads quietly */}
          {coverFilling && volumes.some((v) => !v.cover_image) && (
            <p role="status" className="-mt-2 mb-3 text-xs text-slate-400 flex items-center gap-1.5" data-cover-fill>
              <LoaderCircle className="w-3.5 h-3.5 animate-spin text-brand-300" aria-hidden="true" />
              {t('Bandcover werden geladen…')}
            </p>
          )}

          {/* Reading row: reader / ownership chip, "+ Band n gelesen", progress; on the compact wide page part of the row below */}
          {!wideCompact && readerBar}

          {/* Filter, View & Sort Controls */}
          <VolumeFilterBar
            availablePublishers={availablePublishers}
            baseVolumesForType={baseVolumesForType}
            conditionsList={conditionsList}
            currentReaderReadCount={currentReaderReadCount}
            currentReaderUnreadCount={currentReaderUnreadCount}
            detectedGaps={detectedGaps}
            extraGapCount={detectedGaps.length - shoppingGapNumbers.size}
            gapsAllowedByFilters={gapsAllowedByFilters}
            isOffline={isOffline}
            handleResetFilters={handleResetFilters}
            handleSetVolumeViewMode={handleSetVolumeViewMode}
            handleToggleShowGaps={handleToggleShowGaps}
            hasActiveFilters={hasActiveFilters}
            missingCount={missingCount}
            mpGapData={mpGapData}
            mpGapError={mpGapError}
            mpGapLoading={mpGapLoading}
            mpEnabled={mpEnabled}
            ownedCount={ownedCount}
            preorderedCount={preorderedCount}
            regularVolumeCount={regularVolumeCount}
            schuberCount={schuberCount}
            setShowMpEditionModal={setShowMpEditionModal}
            setVolumeConditionFilter={setVolumeConditionFilter}
            setVolumeFilter={setVolumeFilter}
            setVolumePublisherFilter={setVolumePublisherFilter}
            setVolumeSearch={setVolumeSearch}
            setVolumeSort={setVolumeSort}
            setVolumeTypeFilter={setVolumeTypeFilter}
            showGaps={showGaps}
            specialCount={specialCount}
            specialEditionCount={specialEditionCount}
            upcomingCount={upcomingCount}
            volumeConditionFilter={volumeConditionFilter}
            volumeFilter={volumeFilter}
            volumePublisherFilter={volumePublisherFilter}
            volumeSearch={volumeSearch}
            volumeSort={volumeSort}
            volumeTypeFilter={volumeTypeFilter}
            volumeViewMode={volumeViewMode}
            volumes={volumes}
            canSelect={canSelect}
            selectionMode={selecting}
            onToggleSelectionMode={selection.toggleMode}
            compact={wideCompact}
            lead={wideCompact ? readerBar : null}
            trail={wideCompact && canEdit ? <AddVolumesButton onBatchAdd={() => setShowBatchModal(true)} /> : null}
          />

          {/* from two notices on they fold into "Hinweise (n)" with a badge per notice */}
          <NoticesGroup>
          {/* the same edition in another own shelf with volumes this one lacks (catalog stage c2) */}
          <CopyVolumesNotice mangaId={id} enabled={Boolean(canEdit) && !isOffline && shelfCount > 1} version={volumes.length} onCopied={fetchManga} />

          {/* Edition confirmation, duplicates, Manga-Passion discrepancy and gaps: also above an empty (filtered) list */}
          <GapNotices
            duplicateEntries={duplicateEntries}
            canEdit={canEdit}
            isOffline={isOffline}
            showGaps={showGaps}
            detectedGaps={detectedGaps}
            detectedGapEntries={detectedGapEntries}
            announcedGapCount={announcedGapCount}
            volumeFilter={volumeFilter}
            volumeSearch={volumeSearch}
            gapsAllowedByFilters={gapsAllowedByFilters}
            volumeViewMode={volumeViewMode}
            mpGapData={mpGapData}
            mpGapLoading={mpGapLoading}
            mpGapNotice={mpGapNotice}
            canSyncVolumeCount={canSyncVolumeCount}
            gapEditionUnconfirmed={gapEditionUnconfirmed}
            fillingGapLoading={fillingGapLoading}
            handleSyncTotalVolumes={handleSyncTotalVolumes}
            handleBatchFillGaps={handleBatchFillGaps}
            handleSelectMpEdition={handleSelectMpEdition}
            setShowMpEditionModal={setShowMpEditionModal}
            collecting={manga.collecting}
            ghostsShown={displayVolumeItems.some((item) => item.isGap) && volumeViewMode !== 'spine'}
          />
          </NoticesGroup>

          {/* Volumes Grid */}
          <div ref={volumeListRef} className="scroll-mt-4" />
          {displayVolumeItems.length === 0 ? (
            <VolumesEmptyState hasVolumes={volumes.length > 0} hasActiveFilters={hasActiveFilters} onResetFilters={handleResetFilters} />
          ) : (
            <>

              {/* SPINE VIEW */}
              {volumeViewMode === 'spine' && (
                <VolumeShelfView
                  handleSetShelfMode={handleSetShelfMode}
                  handleSetShelfScale={handleSetShelfScale}
                  isFitMultiRow={isFitMultiRow}
                  renderShelfSpine={renderShelfSpine}
                  scrollShelf={scrollShelf}
                  shelfMode={shelfMode}
                  shelfRows={shelfRows}
                  shelfScale={shelfScale}
                  shelfScrollRef={shelfScrollRef}
                  shelfMeasureRef={shelfMeasureRef}
                  spineShelfItems={displayVolumeItems}
                  canEdit={Boolean(canEdit)}
                />
              )}

              {/* LIST VIEW */}
              {volumeViewMode === 'list' && (
                <VolumeListView
                  displayVolumeItems={groupedVolumeItems}
                  gapRunProps={gapRunProps}
                  lendProps={lendProps}
                  mpGapMap={mpGapMap}
                  manga={manga}
                  user={user}
                  canEdit={canEdit}
                  canToggle={canToggle}
                  canToggleOwned={canToggleOwned}
                  canToggleOthers={canToggleOthers}
                  gapsOfficial={gapsOfficial}
                  selectedReaderId={selectedReaderId}
                  setFillingGapNumber={setFillingGapNumber}
                  openVolumeGallery={openVolumeGallery}
                  handleToggleVolume={handleToggleVolume}
                  handleToggleVolumeRead={handleToggleVolumeRead}
                  handleOpenEditVolume={handleOpenEditVolume}
                  handleDeleteVolume={handleDeleteVolume}
                  {...selectionProps}
                />
              )}

              {/* GRID VIEW */}
              {volumeViewMode === 'grid' && (
                <VolumeGridView
                  canEdit={canEdit}
                  canToggle={canToggle}
                  canToggleOwned={canToggleOwned}
                  canToggleOthers={canToggleOthers}
                  gapsOfficial={gapsOfficial}
                  displayVolumeItems={groupedVolumeItems}
                  gapRunProps={gapRunProps}
                  lendProps={lendProps}
                  handleDeleteVolume={handleDeleteVolume}
                  handleOpenEditVolume={handleOpenEditVolume}
                  handleToggleVolume={handleToggleVolume}
                  handleToggleVolumeRead={handleToggleVolumeRead}
                  manga={manga}
                  mpGapMap={mpGapMap}
                  openVolumeGallery={openVolumeGallery}
                  readers={readers}
                  selectedReaderId={selectedReaderId}
                  setFillingGapNumber={setFillingGapNumber}
                  user={user}
                  {...selectionProps}
                />
              )}
            </>
          )}

          {selecting && (
            <BulkActionBar
              count={selection.count}
              visibleCount={visibleVolumeIds.length}
              allVisibleSelected={allVisibleSelected}
              onSelectAllVisible={() => selection.selectAll(visibleVolumeIds)}
              onClear={selection.clear}
              onClose={selection.exit}
              onApply={applyBulk}
              busy={bulkBusy}
              userId={user?.id}
              user={user}
              people={readers}
              selectedVolumes={volumes.filter((v) => selection.selected.has(v.id))}
              currency={editionCurrency(manga)}
              readerId={canToggleOthers && selectedReaderId !== 'ALL' ? selectedReaderId : user?.id}
              lendRecent={lendEnabled ? lendRecent : null}
              lendPeople={lendProps?.people ?? null}
            />
          )}

          {/* Add Single Volume / Schuber Bar */}
          <div ref={addVolumeRef} className="contents">
            <AddVolumeBar
              canEdit={canEdit}
              handleAddSingleVolume={handleAddSingleVolume}
              handleUploadNewSingleCover={handleUploadNewSingleCover}
              onCancelUpload={cancelNewCoverUpload}
              newVolumeCover={newVolumeCover}
              newVolumeIsbn={newVolumeIsbn}
              setNewVolumeIsbn={setNewVolumeIsbn}
              newVolumeNum={newVolumeNum}
              newVolumePrice={newVolumePrice}
              newVolumeReleaseDate={newVolumeReleaseDate}
              newVolumeStatus={newVolumeStatus}
              newVolumeType={newVolumeType}
              setNewVolumeCover={setNewVolumeCover}
              setNewVolumeNum={setNewVolumeNum}
              setNewVolumePrice={setNewVolumePrice}
              setNewVolumeReleaseDate={setNewVolumeReleaseDate}
              setNewVolumeStatus={setNewVolumeStatus}
              setNewVolumeType={setNewVolumeType}
              newVolumeOwner={newVolumeOwner}
              setNewVolumeOwner={setNewVolumeOwner}
              people={readers}
              user={user}
              newVolumeSortAfter={newVolumeSortAfter}
              setNewVolumeSortAfter={setNewVolumeSortAfter}
              volumes={volumes}
              uploadingNewCover={uploadingNewCover}
              currency={editionCurrency(manga)}
            />
          </div>

        </section>
        )}
        </div>
      </main>

      <DetailBottomBar
        backTo={backTo}
        mangaId={manga.id}
        volumes={volumes}
        canEdit={Boolean(canEdit)}
        isOffline={isOffline}
        onOpenVolume={openScannedVolume}
        onPrefill={prefillScannedVolume}
        onOtherSeries={(other) => navigate(`/manga/${other.id}`, { state: location.state })}
        onAddVolume={focusAddVolume}
      />

      <DetailDialogs
        mangaId={id}
        activeVolume={activeVolume}
        editingVolume={editingVolume}
        setActiveVolume={setActiveVolume}
        manga={manga}
        canEdit={canEdit}
        user={user}
        fetchManga={fetchManga}
        showBatchModal={showBatchModal}
        setShowBatchModal={setShowBatchModal}
        mpGapData={mpGapData}
        readers={readers}
        showBatchReadModal={showBatchReadModal}
        setShowBatchReadModal={setShowBatchReadModal}
        selectedReaderId={selectedReaderId}
        fillingGapNumber={fillingGapNumber}
        setFillingGapNumber={setFillingGapNumber}
        mpGapMap={mpGapMap}
        gapEditionUnconfirmed={gapEditionUnconfirmed}
        fetchMpGaps={fetchMpGaps}
        lightboxData={lightboxData}
        setLightboxData={setLightboxData}
        showMpEditionModal={showMpEditionModal}
        mpEnabled={mpEnabled}
        setShowMpEditionModal={setShowMpEditionModal}
        mpGapLoading={mpGapLoading}
        mpGapNotice={mpGapNotice}
        isOffline={isOffline}
        handleSyncTotalVolumes={handleSyncTotalVolumes}
        handleBatchAutofillManga={handleBatchAutofillManga}
        batchAutofilling={batchAutofilling}
        handleSelectMpEdition={handleSelectMpEdition}
      />

    </div>
  );
}
