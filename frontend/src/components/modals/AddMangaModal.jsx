// Add-series dialog: lookup search, manual form and cover; also creates a volume scanned by ISBN.
import { useState, useEffect, useRef, useId, useMemo } from 'react';
import { Plus, X, RefreshCw, Search, TriangleExclamationPoint, Upload, ScanBarcode } from 'lucide-react';
import { buildScanVolumePayload } from '../../utils/scanHelpers';
import { FOR_ME, ownerOptions, ownerBody } from '../../utils/volumeHelpers';
import { MANGA_STATUSES, lookupMangaUrl } from '../../hooks/useMangaData';
import { UPLOAD_CANCELLED } from '../../hooks/useVolumeActions';
import useDialogA11y from '../../hooks/useDialogA11y';
import { apiFetch, readJson, TIMEOUTS, assetImgProps, isAbortError, get, post } from '../../utils/api';
import FilePickerButton from '../common/FilePickerButton';
import { askConfirm } from './askConfirm';
import { prepareImageForUpload } from '../../utils/imageResize';
import { PRIORITY_OPTIONS } from '../../utils/priority';
import { t } from '../../i18n/index.js';
import { serverText } from '../../i18n/serverText.js';
import { mangaStatusLabel } from '../../utils/enumLabels';
import EditionFields from '../common/EditionFields';
import FormatFields from '../common/FormatFields';
import { editionDefaults, isMpEdition } from '../../utils/editions';
import { pickerCount, volumeRuns } from '../../utils/volumePicker';
import AddVolumesStep from './AddVolumesStep';
import { hitToForm, lookupSourceLabels, releasedSoFar } from '../../utils/lookupPrefill';

export { lookupSourceLabels };
import CopyHitsSection from './addManga/CopyHitsSection';
import LookupResultsPanel, { lookupKey } from './addManga/LookupResultsPanel';

import {
  EMPTY_FORM, STEPS, MAX_COVER_BYTES, NETWORK_ERROR, LOOKUP_SOURCES_HINT, LOOKUP_SOURCES_HINT_OTHER, isRemoteUrl, isBlobUrl, request, cacheRemoteCover, sameTitleSeries
} from './addManga/addMangaForm';
import { noteCoverFill } from '../../utils/coverFill';

export { sameTitleSeries };

// prefill: { form, volume } from an ISBN scan (utils/scanHelpers.js buildScanPrefill); also creates the scanned volume.
// With `hit` (an online search hit, OnlineResults.jsx) the dialog opens at step 2 like after a search hit was taken.
// onSeriesCreated(manga) fires when the series exists but the dialog stays open because the scanned volume failed.

export default function AddMangaModal({ isOpen, onClose, onSuccess, onSeriesCreated, prefill = null, mangas = null, onOpenExisting = null, user = null, people = null }) {
  const [form, setForm] = useState(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [shelves, setShelves] = useState([]);
  const [shelfId, setShelfId] = useState('');
  // series of the caller's other shelves with the typed title (catalog stage c2): copying one takes its own values
  const [shelfCount, setShelfCount] = useState(0);
  const [copyHits, setCopyHits] = useState([]);
  const [copyPick, setCopyPick] = useState(null);
  const [copyVolumes, setCopyVolumes] = useState(false);
  const [copying, setCopying] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [coverFile, setCoverFile] = useState(null);
  const [coverPreview, setCoverPreview] = useState('');
  const [coverCaching, setCoverCaching] = useState(false);
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupResults, setLookupResults] = useState(null);
  const [lookupError, setLookupError] = useState('');
  const [applyingId, setApplyingId] = useState(null);
  const [failedImages, setFailedImages] = useState({});
  const [releasedHint, setReleasedHint] = useState(null);
  const [scanVolume, setScanVolume] = useState(null);
  // series created, scanned volume failed: the next submit only retries the volume
  const [createdManga, setCreatedManga] = useState(null);
  const [uploadingCover, setUploadingCover] = useState(false);
  // the three steps (Finden, Edition & Regal, Bände); every step stays mounted, so all fields keep their values
  const [step, setStep] = useState(1);
  const [usedTemplate, setUsedTemplate] = useState(false);
  const [typedCount, setTypedCount] = useState('');
  const [ownedVolumes, setOwnedVolumes] = useState(() => new Set());
  const [missingRest, setMissingRest] = useState(true);
  const [forWhom, setForWhom] = useState(FOR_ME);
  const stepHeadingRef = useRef(null);
  const stepMovedRef = useRef(false);
  const uploadAbortRef = useRef(null);

  const sessionRef = useRef(0);
  const applySeqRef = useRef(0);
  const prefillCoverRef = useRef(null);
  const backdropDownRef = useRef(false);
  // the form as it opened (defaults and prefill): closing asks only when something differs from it
  const openedFormRef = useRef(EMPTY_FORM);
  const ids = useId();

  const replacePreview = (next) => setCoverPreview(prev => {
    if (isBlobUrl(prev) && prev !== next) URL.revokeObjectURL(prev);
    return next;
  });

  useEffect(() => {
    sessionRef.current += 1;
    prefillCoverRef.current = null;
    setApplyingId(null);
    setLookingUp(false);
    if (!isOpen) {
      replacePreview('');
      return undefined;
    }
    const opened = { ...EMPTY_FORM, ...editionDefaults(prefill?.form?.language), ...(prefill?.form || {}) };
    openedFormRef.current = opened;
    setForm(opened);
    setScanVolume(prefill?.volume || null);
    setReleasedHint(null);
    setCreatedManga(null);
    setErrorMessage('');
    setCoverFile(null);
    replacePreview(prefill?.form?.cover_image || '');
    setLookupResults(null);
    setLookupError('');
    setStep(1);
    stepMovedRef.current = false;
    setUsedTemplate(false);
    setTypedCount('');
    setOwnedVolumes(new Set());
    setMissingRest(true);
    setForWhom(FOR_ME);
    // a hit of the online search is a template like one taken in step 1: start at "Edition & Regal"
    if (prefill?.hit) {
      setUsedTemplate(true);
      setReleasedHint(releasedSoFar(prefill.hit));
      stepMovedRef.current = true;
      setStep(2);
    }

    // Catalogue cover (Open Library): cache it locally; if there is none, drop it instead of saving a dead link.
    // Submit awaits the same promise, so a quick submit never stores the remote URL.
    const remoteCover = prefill?.form?.cover_image;
    if (!isRemoteUrl(remoteCover)) {
      setCoverCaching(false);
      return undefined;
    }
    let cancelled = false;
    const promise = cacheRemoteCover(remoteCover);
    prefillCoverRef.current = { remote: remoteCover, promise };
    setCoverCaching(true);
    promise.then(local => {
      if (cancelled) return;
      if (openedFormRef.current.cover_image === remoteCover) openedFormRef.current = { ...openedFormRef.current, cover_image: local };
      setForm(prev => (prev.cover_image === remoteCover ? { ...prev, cover_image: local } : prev));
      setCoverPreview(prev => (prev === remoteCover ? local : prev));
      setCoverCaching(false);
    });
    return () => {
      cancelled = true;
      setCoverCaching(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on open
  }, [isOpen]);

  const handleClose = () => {
    sessionRef.current += 1;
    replacePreview('');
    setCoverFile(null);
    setLookupResults(null);
    setLookupError('');
    setApplyingId(null);
    setScanVolume(null);
    setCreatedManga(null);
    onClose();
  };

  // typed or picked input that closing would throw away (not once the series exists: then only the scanned volume is left)
  const isDirty = () => !createdManga && (Boolean(coverFile) || ownedVolumes.size > 0 || String(typedCount).trim() !== ''
    || Object.keys(form).some((key) => String(form[key] ?? '') !== String(openedFormRef.current[key] ?? '')));

  // the question before input is thrown away; callers ask it only while isDirty(), so an untouched dialog closes at once
  const askDiscard = () => askConfirm(t('Deine Eingaben wurden noch nicht gespeichert und gehen verloren.'), {
    title: t('Ungespeicherte Änderungen verwerfen?'), confirmLabel: t('Verwerfen')
  });

  // Close, Abbrechen, Escape, the backdrop and Back (useDialogA11y presses Escape) ask before discarding input
  const requestClose = async () => {
    if (submitting) return;
    if (isDirty() && !(await askDiscard())) return;
    handleClose();
  };

  // a step change moves focus to the step's heading, so a screen reader hears where it is
  // (a message belongs to the step it came up in, so it goes too)
  const goToStep = (next) => {
    stepMovedRef.current = true;
    setErrorMessage('');
    setStep(next);
  };
  const titleInput = () => document.getElementById(`${ids}-title`);
  const nextStep = () => {
    if (step === 1 && !form.title.trim()) {
      setErrorMessage(t('Bitte gib einen Titel ein.'));
      titleInput()?.focus();
      return;
    }
    goToStep(Math.min(step + 1, 3));
  };

  const handleLookupMetadata = async () => {
    if (!form.title.trim()) {
      setLookupError(t('Bitte gib zuerst einen Titel ein.'));
      titleInput()?.focus();
      return;
    }
    const session = sessionRef.current;
    setLookingUp(true);
    setLookupError('');
    setLookupResults(null);
    try {
      const res = await apiFetch(lookupMangaUrl(form.title.trim(), form.language), { timeout: TIMEOUTS.lookup });
      const data = await readJson(res);
      if (session !== sessionRef.current) return;
      if (!res.ok) {
        setLookupError(serverText(data) || t('Fehler bei der Suche'));
      } else if (!Array.isArray(data) || data.length === 0) {
        setLookupError(t('Keine Treffer gefunden. Prüfe die Schreibweise oder mach ohne Vorlage weiter.'));
      } else if (data.length === 1) {
        await applyLookupResult(data[0]);
      } else {
        setLookupResults(data);
      }
    } catch (e) {
      if (session !== sessionRef.current) return;
      setLookupError(e?.code === 'TIMEOUT'
        ? t('Die Metadatensuche hat zu lange gedauert. Bitte erneut versuchen.')
        : t('Netzwerkfehler bei der Metadatensuche'));
    } finally {
      if (session === sessionRef.current) setLookingUp(false);
    }
  };

  const applyLookupResult = async (item) => {
    const seq = ++applySeqRef.current;
    const session = sessionRef.current;
    const isCurrent = () => seq === applySeqRef.current && session === sessionRef.current;
    setApplyingId(lookupKey(item));
    try {
      let cover = item.cover_image || '';
      if (isRemoteUrl(cover)) cover = (await cacheRemoteCover(cover)) || cover;
      if (!isCurrent()) return;
      setForm(prev => hitToForm({ ...item, cover_image: cover }, prev));
      setReleasedHint(releasedSoFar(item));
      if (cover) {
        setCoverFile(null);
        replacePreview(cover);
      }
      setLookupResults(null);
      setLookupError('');
      setUsedTemplate(true);
      goToStep(2);
    } finally {
      if (isCurrent()) setApplyingId(null);
    }
  };

  const closeLookupResults = () => {
    applySeqRef.current += 1;
    setApplyingId(null);
    setLookupResults(null);
  };

  const handleCoverChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_COVER_BYTES) {
      setErrorMessage(t('Bild ist größer als 15 MB'));
      return;
    }
    setErrorMessage('');
    setCoverFile(file);
    replacePreview(URL.createObjectURL(file));
  };

  /** Cover for POST /api/mangas: uploaded file, cached catalogue/typed URL, or null. A URL the server cannot fetch is kept as typed. */
  const resolveSeriesCover = async () => {
    if (coverFile) {
      const controller = new AbortController();
      uploadAbortRef.current = controller;
      setUploadingCover(true);
      try {
        const fd = new FormData();
        fd.append('image', await prepareImageForUpload(coverFile));
        if (controller.signal.aborted) throw new DOMException(UPLOAD_CANCELLED, 'AbortError');
        let upRes;
        try {
          upRes = await apiFetch('/api/upload', { method: 'POST', body: fd, signal: controller.signal });
        } catch (err) {
          throw isAbortError(err) ? err : new Error(t(NETWORK_ERROR));
        }
        const upData = await readJson(upRes);
        if (controller.signal.aborted) throw new DOMException(UPLOAD_CANCELLED, 'AbortError');
        if (!upRes.ok || !upData?.url) throw new Error(serverText(upData) || t('Fehler beim Cover-Upload'));
        return upData.url;
      } finally {
        if (uploadAbortRef.current === controller) uploadAbortRef.current = null;
        setUploadingCover(false);
      }
    }
    const typed = form.cover_image.trim();
    const pending = prefillCoverRef.current;
    if (pending && typed === pending.remote) return (await pending.promise) || null;
    if (isRemoteUrl(typed)) return (await cacheRemoteCover(typed)) || typed;
    return typed || null;
  };

  /** Creates the scanned volume; resolves to null on success or to the error text. */
  const selectedShelf = shelves.find((s) => String(s.id) === String(shelfId)) || shelves.find((s) => s.is_default) || shelves[0];
  const shelfPeople = Array.isArray(selectedShelf?.people) ? selectedShelf.people : people;
  const ownerChoices = useMemo(() => ownerOptions(shelfPeople, user), [shelfPeople, user]);
  useEffect(() => {
    if (forWhom !== FOR_ME && !ownerChoices.some((o) => o.value === forWhom)) {
      setForWhom(FOR_ME);
    }
  }, [forWhom, ownerChoices]);

  const createScanVolume = async (mangaId, isRetry) => {
    let res;
    try {
      const owner = scanVolume?.status !== 'Fehlt' ? ownerBody(forWhom) : {};
      res = await apiFetch('/api/volumes', {
        method: 'POST',
        body: { ...buildScanVolumePayload(mangaId, scanVolume), ...owner }
      });
    } catch {
      return t('Netzwerkfehler – bitte Verbindung prüfen');
    }
    if (res.ok) return null;
    const body = await readJson(res);
    // the earlier attempt reached the server but its answer got lost
    if (isRetry && res.status === 409 && body?.existing_id) return null;
    return serverText(body) || t('Fehler beim Anlegen des Bands');
  };

  const volumeCount = pickerCount({ typed: typedCount, released: releasedHint, total: form.total_volumes });
  // a scanned Schuber or special edition stands beside the regular volumes
  const scannedNumber = scanVolume?.enabled && !scanVolume.type ? scanVolume.volume_number : null;
  const pickedRuns = volumeRuns({ count: volumeCount, owned: ownedVolumes, missingRest, skip: scannedNumber });

  /** Creates the volumes picked in step "Bände" (numbers that exist already are skipped, so a retry is safe); null or the error text. */
  const createPickedVolumes = async (manga) => {
    let created = 0;
    for (const run of pickedRuns) {
      let res;
      try {
        res = await apiFetch('/api/volumes/batch', {
          method: 'POST',
          body: {
            manga_id: manga.id,
            from: run.from,
            to: run.to,
            status: run.status,
            publisher: form.publisher.trim() || null,
            ...(run.status === 'Vorhanden' ? ownerBody(forWhom) : {})
          },
          timeout: TIMEOUTS.long
        });
      } catch {
        return t('Netzwerkfehler – bitte Verbindung prüfen');
      }
      const body = await readJson(res);
      if (!res.ok) return serverText(body) || t('Fehler beim Hinzufügen mehrerer Bände');
      created += Number(body?.created) || 0;
    }
    // a Manga Passion edition fills in prices and dates of the new volumes, as "Mehrere Bände anlegen" does
    if (created > 0 && isMpEdition(form) && form.manga_passion_id) {
      const filled = await apiFetch(`/api/mangas/${manga.id}/autofill-volumes`, { method: 'POST', body: {}, timeout: TIMEOUTS.lookup }).catch(() => null);
      // the volume covers follow on the server; the series page reloads while they arrive
      if (filled?.ok) noteCoverFill(manga.id, await readJson(filled));
    }
    return null;
  };

  const handleCreateManga = async (e) => {
    e.preventDefault();
    if (submitting || applyingId !== null) return;
    if (!createdManga && !form.title.trim()) {
      if (step !== 1) goToStep(1);
      setErrorMessage(t('Bitte gib einen Titel ein.'));
      if (step === 1) titleInput()?.focus();
      return;
    }
    const withVolume = Boolean(scanVolume?.enabled);
    if (withVolume && !String(scanVolume.volume_number ?? '').trim()) {
      setErrorMessage(t('Bitte gib die Bandnummer des gescannten Buchs ein (oder deaktiviere „Gescannten Band gleich anlegen“).'));
      return;
    }

    setSubmitting(true);
    setErrorMessage('');

    try {
      let manga = createdManga;
      const isRetry = Boolean(manga);
      if (!manga) {
        const cover = await resolveSeriesCover();
        const res = await request('/api/mangas', {
          method: 'POST',
          body: {
            title: form.title.trim(),
            alt_title: form.alt_title.trim() || null,
            author: form.author.trim() || null,
            publisher: form.publisher.trim() || null,
            status: form.status,
            total_volumes: form.total_volumes ? parseInt(form.total_volumes, 10) : null,
            format: form.format,
            total_chapters: form.format === 'webtoon' && form.total_chapters ? parseInt(form.total_chapters, 10) : null,
            tags: form.tags || null,
            description: form.description.trim() || null,
            cover_image: cover,
            manga_passion_id: form.manga_passion_id || null,
            wish_priority: form.wish ? Number(form.wish_priority) : null,
            language: form.language,
            region: form.region || null,
            currency: form.currency,
            ...(form.work_key ? { work_key: form.work_key } : {}),
            ...(shelfId ? { shelf_id: Number(shelfId) } : {})
          }
        });
        const data = await readJson(res);
        if (!res.ok) throw new Error(serverText(data) || t('Fehler beim Erstellen des Mangas'));
        if (!data?.id) {
          throw new Error(t('Die Antwort des Servers war unlesbar. Die Reihe wurde eventuell trotzdem angelegt – bitte die Sammlung prüfen, bevor du es erneut versuchst.'));
        }
        manga = data;
        setCreatedManga(data);
      }

      if (withVolume) {
        const volumeError = await createScanVolume(manga.id, isRetry);
        if (volumeError) {
          if (!isRetry && onSeriesCreated) onSeriesCreated(manga);
          setStep(3);
          setErrorMessage(t('Die Reihe wurde angelegt, der Band aber nicht: {reason}. Mit „Band anlegen“ erneut versuchen.', { reason: volumeError.replace(/[.\s]+$/, '') }));
          return;
        }
      }

      if (pickedRuns.length > 0) {
        const volumesError = await createPickedVolumes(manga);
        if (volumesError) {
          if (!isRetry && onSeriesCreated) onSeriesCreated(manga);
          setStep(3);
          setErrorMessage(t('Die Reihe wurde angelegt, die Bände aber nicht: {reason}. Mit „Bände anlegen“ erneut versuchen.', { reason: volumesError.replace(/[.\s]+$/, '') }));
          return;
        }
      }

      handleClose();
      if (onSuccess) onSuccess(manga);
    } catch (err) {
      setErrorMessage(isAbortError(err) ? t(UPLOAD_CANCELLED) : (err?.message || t('Unbekannter Fehler')));
    } finally {
      setSubmitting(false);
    }
  };

  const cancelCoverUpload = () => uploadAbortRef.current?.abort();
  useEffect(() => () => uploadAbortRef.current?.abort(), []);

  // only a person with more than one shelf to write to gets the choice
  useEffect(() => {
    let alive = true;
    apiFetch('/api/shelves').then(readJson).then((data) => {
      if (!alive || !Array.isArray(data?.shelves)) return;
      setShelves(data.shelves.filter(s => s.role !== 'viewer'));
      setShelfCount(data.shelves.length);
    }).catch(() => {});
    return () => { alive = false; };
  }, []);

  // only with a second shelf to copy from; asks after a pause in typing and drops an answer for an older title
  const copyQuery = form.title.trim();
  useEffect(() => {
    setCopyPick(null);
    if (!isOpen || createdManga || shelfCount < 2 || copyQuery.length < 2) {
      setCopyHits([]);
      return undefined;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ q: copyQuery });
      if (shelfId) params.set('shelf_id', shelfId);
      get(`/api/mangas/copy-candidates?${params}`, { signal: controller.signal })
        .then((data) => setCopyHits(Array.isArray(data?.results) ? data.results : []))
        .catch(() => { if (!controller.signal.aborted) setCopyHits([]); });
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [isOpen, createdManga, shelfCount, copyQuery, shelfId]);

  const copyFromShelf = async (hit) => {
    if (copying || submitting) return;
    setCopying(true);
    setErrorMessage('');
    try {
      const data = await post('/api/mangas/copy', {
        from: hit.id,
        ...(shelfId ? { shelf_id: Number(shelfId) } : {}),
        volumes: copyVolumes && hit.volume_count > 0
      }, { fallback: t('Fehler beim Übernehmen der Reihe') });
      handleClose();
      if (onSuccess) onSuccess({ ...data, copied: true });
    } catch (err) {
      setErrorMessage(err?.message || t('Unbekannter Fehler'));
    } finally {
      setCopying(false);
    }
  };

  useEffect(() => {
    if (!stepMovedRef.current) return;
    stepMovedRef.current = false;
    stepHeadingRef.current?.focus({ preventScroll: true });
    stepHeadingRef.current?.closest('[role="dialog"]')?.scrollTo?.({ top: 0 });
  }, [step]);

  const dialogRef = useDialogA11y(isOpen);
  if (!isOpen) return null;

  const seriesLocked = Boolean(createdManga);
  const duplicates = sameTitleSeries(mangas, form);
  // opening the existing series discards this form, so it asks like every other way out
  const requestOpenExisting = async (manga) => {
    if (submitting) return;
    if (isDirty() && !(await askDiscard())) return;
    handleClose();
    onOpenExisting(manga);
  };
  const applying = applyingId !== null;
  // until a template is taken, searching is the main step: only one button of the dialog stands out
  const searchFirst = step === 1 && !usedTemplate && !seriesLocked;
  const submitLabel = seriesLocked
    ? (pickedRuns.length > 0 ? t('Bände anlegen') : scanVolume?.enabled ? t('Band anlegen') : t('Fertig'))
    : t('Manga anlegen');

  return (
    <div
      onPointerDown={(e) => { backdropDownRef.current = e.target === e.currentTarget; }}
      onMouseDown={(e) => { backdropDownRef.current = e.target === e.currentTarget; }}
      onClick={(e) => {
        const startedOnBackdrop = backdropDownRef.current;
        backdropDownRef.current = false;
        if (startedOnBackdrop && e.target === e.currentTarget) requestClose();
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.nativeEvent.isComposing) return;
        e.preventDefault();
        if (lookupResults) closeLookupResults();
        else requestClose();
      }}
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={t('Neuen Manga anlegen')}
      data-busy={submitting || copying ? 'true' : undefined}
      tabIndex={-1}
      className="outline-none dialog-overlay z-50 bg-black/75 backdrop-blur-sm animate-fade-in"
    >
      <div className="dialog-box glass-panel max-w-xl rounded-2xl sm:rounded-3xl p-5 sm:p-8 short:p-4 border border-slate-700/80 shadow-2xl relative">

        {/* Header */}
        <div className="flex items-center justify-between gap-3 mb-6 pb-4 short:mb-3 short:pb-2 border-b border-slate-800">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 shrink-0 rounded-xl bg-brand-500/20 border border-brand-500/40 text-brand-400 flex items-center justify-center">
              <Plus className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-xl font-bold text-white">{t('Neuen Manga anlegen')}</h2>
              <p className="text-xs text-slate-400 short:hidden">{t('Erfasse eine neue Reihe in deiner Sammlung')}</p>
            </div>
          </div>
          <button
            id="btn-close-add-modal-x"
            type="button"
            onClick={requestClose}
            disabled={submitting}
            aria-label={t('Schließen')}
            className="hit-44 shrink-0 text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-slate-800 transition-colors disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Error Banner */}
        {errorMessage && (
          <div role="alert" className="bg-red-500/15 border border-red-500/40 text-red-300 p-3.5 rounded-xl mb-5 text-sm flex items-center gap-2">
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Form */}
        <form onSubmit={handleCreateManga} noValidate className="space-y-4">
          {seriesLocked && (
            <p className="bg-emerald-950/30 border border-emerald-500/30 text-emerald-200 rounded-xl p-3 text-xs">
              {t('Reihe „{title}“ ist bereits angelegt. Änderungen an der Reihe später über „Bearbeiten“ auf ihrer Seite.', { title: form.title.trim() })}
            </p>
          )}

          <ol aria-label={t('Schritte')} className="grid grid-cols-3 gap-2 text-xs">
            {STEPS.map((label, i) => {
              const n = i + 1;
              const current = step === n;
              return (
                <li key={label}>
                  <button
                    type="button"
                    id={`btn-add-step-${n}`}
                    aria-current={current ? 'step' : undefined}
                    onClick={() => (n > 1 && !form.title.trim() ? nextStep() : goToStep(n))}
                    disabled={submitting}
                    className={`w-full h-full text-left rounded-xl border px-2.5 py-2 flex items-center gap-2 ${current ? 'bg-brand-500/15 border-brand-500/50 text-white' : 'bg-slate-900/60 border-slate-800 text-slate-400 hover:text-white'}`}
                  >
                    <span aria-hidden="true" className={`w-5 h-5 shrink-0 rounded-full flex items-center justify-center text-[11px] font-bold ${current ? 'bg-brand-700 text-white' : step > n ? 'bg-emerald-500/30 text-emerald-200' : 'bg-slate-800 text-slate-300'}`}>{n}</span>
                    <span className="min-w-0 font-semibold leading-tight hyphens-auto [overflow-wrap:anywhere]">{t(label)}</span>
                  </button>
                </li>
              );
            })}
          </ol>

          <fieldset disabled={seriesLocked} className="space-y-4 min-w-0 disabled:opacity-60">
          <div data-step="1" hidden={step !== 1} className="space-y-4">
            <h3 ref={step === 1 ? stepHeadingRef : undefined} tabIndex={-1} className="sr-only">{t('Schritt {n}: {title}', { n: 1, title: t('Finden') })}</h3>
            <div>
              <label htmlFor={`${ids}-title`} className="mb-1.5 block text-xs font-semibold text-slate-300 uppercase tracking-wider">
                {t('Titel')} <span className="text-red-400">*</span>
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  id={`${ids}-title`}
                  type="text"
                  placeholder={t('z.B. One Piece, Chainsaw Man, Frieren...')}
                  className="input-field flex-1"
                  required
                  data-autofocus
                  aria-describedby={`${ids}-title-hint`}
                  value={form.title}
                  onChange={e => {
                    const value = e.target.value;
                    setForm(prev => ({ ...prev, title: value }));
                    // "enter a title", "nothing found": answered by typing on
                    setErrorMessage('');
                    setLookupError('');
                  }}
                  onKeyDown={e => {
                    // Enter in the title searches (like the button "Suchen") instead of submitting the form: that created a
                    // bare series without volumes, cover or publisher before the hits were even shown
                    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                    e.preventDefault();
                    if (!lookingUp && !applying) handleLookupMetadata();
                  }}
                />
                <button
                  type="button"
                  id="btn-add-search"
                  onClick={handleLookupMetadata}
                  disabled={lookingUp || applying}
                  className={`${searchFirst ? 'btn-primary' : 'btn-secondary'} text-sm flex items-center justify-center gap-2 whitespace-nowrap px-5 min-h-[44px] sm:min-h-0`}
                  title={t(isMpEdition(form) ? LOOKUP_SOURCES_HINT : LOOKUP_SOURCES_HINT_OTHER)}
                >
                  {lookingUp ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" />
                      <span>{t('Suche...')}</span>
                    </>
                  ) : (
                    <>
                      <Search className="w-4 h-4" aria-hidden="true" />
                      <span>{t('Suchen')}</span>
                    </>
                  )}
                </button>
              </div>
              <p id={`${ids}-title-hint`} className="mt-1.5 text-xs text-slate-400">{t('Die Suche füllt Cover, Autor, Verlag und Bandzahl für dich aus.')}</p>
            </div>

            {/* same title, language and format already in the collection: a hint with a way to it, creating stays allowed */}
            {!seriesLocked && duplicates.length > 0 && (
              <div id={`${ids}-duplicate`} role="status" className="bg-sky-500/10 border border-sky-500/30 text-sky-200 p-2.5 rounded-xl text-xs flex flex-wrap items-center gap-x-2 gap-y-1">
                <TriangleExclamationPoint className="w-4 h-4 shrink-0 text-sky-300" aria-hidden="true" />
                <span>{t('„{title}“ steht schon in deiner Sammlung.', { title: duplicates[0].title })}</span>
                {onOpenExisting && (
                  <button type="button" className="underline underline-offset-2 font-semibold hover:text-white" onClick={() => requestOpenExisting(duplicates[0])}>
                    {t('Zur Reihe')}
                  </button>
                )}
              </div>
            )}

            {/* the same series in another own shelf: take it over with its values instead of searching again */}
            {!seriesLocked && copyHits.length > 0 && (
              <CopyHitsSection
                idPrefix={ids}
                hits={copyHits}
                pick={copyPick}
                setPick={setCopyPick}
                copyVolumes={copyVolumes}
                setCopyVolumes={setCopyVolumes}
                busy={copying}
                submitting={submitting}
                onCopy={copyFromShelf}
              />
            )}

            {/* Lookup Error Banner */}
            {lookupError && (
              <div role="alert" className="bg-amber-500/15 border border-amber-500/30 text-amber-300 p-2.5 rounded-xl text-xs flex items-center gap-2">
                <TriangleExclamationPoint className="w-4 h-4 shrink-0 text-amber-400" aria-hidden="true" />
                <span>{lookupError}</span>
              </div>
            )}

            {/* Lookup Results Selector */}
            {!seriesLocked && lookupResults && lookupResults.length > 0 && (
              <LookupResultsPanel
                results={lookupResults}
                mpFirst={isMpEdition(form)}
                applying={applying}
                applyingId={applyingId}
                onApply={applyLookupResult}
                onClose={closeLookupResults}
                failedImages={failedImages}
                setFailedImages={setFailedImages}
              />
            )}

          </div>
          <div data-step="2" hidden={step !== 2} className="space-y-4">
            <h3 ref={step === 2 ? stepHeadingRef : undefined} tabIndex={-1} className="sr-only">{t('Schritt {n}: {title}', { n: 2, title: t('Edition & Regal') })}</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor={`${ids}-author`} className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                  {t('Autor / Mangaka')}
                </label>
                <input
                  id={`${ids}-author`}
                  type="text"
                  placeholder={t('z.B. Eiichiro Oda')}
                  className="input-field"
                  value={form.author}
                  onChange={e => { const value = e.target.value; setForm(prev => ({ ...prev, author: value })); }}
                />
              </div>

              <div>
                <label htmlFor={`${ids}-publisher`} className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                  {t('Verlag')}
                </label>
                <input
                  id={`${ids}-publisher`}
                  type="text"
                  placeholder={t('z.B. Carlsen Manga, Tokyopop...')}
                  className="input-field"
                  value={form.publisher}
                  onChange={e => { const value = e.target.value; setForm(prev => ({ ...prev, publisher: value })); }}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor={`${ids}-status`} className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                  {t('Status')}
                </label>
                <select
                  id={`${ids}-status`}
                  className="input-field bg-slate-950"
                  value={form.status}
                  onChange={e => { const value = e.target.value; setForm(prev => ({ ...prev, status: value })); }}
                >
                  {MANGA_STATUSES.map(status => <option key={status} value={status}>{mangaStatusLabel(status)}</option>)}
                </select>
              </div>

              <div>
                <label htmlFor={`${ids}-total`} className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                  {t('Geplante / Gesamtbände')}
                </label>
                <input
                  id={`${ids}-total`}
                  type="number"
                  inputMode="numeric"
                  min="1"
                  max="5000"
                  step="1"
                  placeholder={releasedHint ? t('bisher {n} erschienen', { n: releasedHint }) : t('z.B. 108')}
                  className="input-field"
                  value={form.total_volumes}
                  onChange={e => { const value = e.target.value; setForm(prev => ({ ...prev, total_volumes: value })); }}
                />
              </div>
            </div>

            <FormatFields
              idPrefix={`${ids}-format`}
              value={form}
              // Manga Passion knows no webtoons: a picked Manga Passion id goes with the switch
              onChange={(patch) => setForm(prev => ({ ...prev, ...patch, ...(patch.format === 'webtoon' ? { manga_passion_id: null } : {}) }))}
            />

            {shelves.length > 1 && (
              <div>
                <label htmlFor={`${ids}-shelf`} className="block text-xs font-semibold text-slate-300 mb-1">{t('Regal')}</label>
                <select id={`${ids}-shelf`} className="input-field" value={shelfId} onChange={e => setShelfId(e.target.value)}>
                  <option value="">{t('Standard (mein erstes Regal)')}</option>
                  {shelves.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
            )}

            <EditionFields
              idPrefix={`${ids}-edition`}
              value={form}
              // a picked Manga Passion hit names a German edition: another language must not keep its id (409 MP_LANGUAGE later)
              onChange={(patch) => setForm(prev => ({ ...prev, ...patch, ...(patch.language && !isMpEdition(patch) ? { manga_passion_id: null } : {}) }))}
            />

            {/* Cover Upload / URL */}
            <div>
              <label htmlFor={`${ids}-cover`} className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                {t('Cover-Bild (Datei hochladen oder URL)')}
              </label>
              <div className="flex flex-col sm:flex-row gap-3 items-center">
                <input
                  id={`${ids}-cover`}
                  type="text"
                  placeholder={t('https://example.com/cover.jpg oder /uploads/...')}
                  className="input-field flex-1 text-base sm:text-sm"
                  value={form.cover_image}
                  onChange={e => {
                    const value = e.target.value;
                    setForm(prev => ({ ...prev, cover_image: value }));
                    replacePreview(value);
                    setCoverFile(null);
                  }}
                />
                <span className="text-xs text-slate-400">{t('oder')}</span>
                <FilePickerButton
                  accept="image/*"
                  onChange={handleCoverChange}
                  label={t('Cover-Datei wählen')}
                  className="btn-secondary text-xs flex items-center gap-2 cursor-pointer shrink-0 py-2.5"
                >
                  <Upload className="w-4 h-4" /> {t('Datei wählen')}
                </FilePickerButton>
              </div>
              {coverPreview && (
                <div className="mt-2.5 flex items-center gap-3 p-2 bg-slate-950/80 rounded-xl border border-slate-800">
                  <img {...assetImgProps(coverPreview)} alt={t('Cover-Vorschau')} className="w-10 h-14 object-cover rounded-lg" />
                  <span className="text-xs text-slate-300 truncate">
                    {coverCaching && isRemoteUrl(coverPreview) ? t('Cover wird geladen…') : t('Vorschau aktiv')}
                  </span>
                </div>
              )}
            </div>

            <div>
              <label htmlFor={`${ids}-description`} className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                {t('Beschreibung')}
              </label>
              <textarea
                id={`${ids}-description`}
                rows="3"
                placeholder={t('Kurze Inhaltsangabe...')}
                className="input-field resize-none text-base sm:text-sm"
                value={form.description}
                onChange={e => { const value = e.target.value; setForm(prev => ({ ...prev, description: value })); }}
              />
            </div>
          </div>
          </fieldset>

          <div data-step="3" hidden={step !== 3} className="space-y-4">
            <h3 ref={step === 3 ? stepHeadingRef : undefined} tabIndex={-1} className="sr-only">{t('Schritt {n}: {title}', { n: 3, title: t('Bände') })}</h3>
            <AddVolumesStep
              ids={ids}
              count={volumeCount}
              typedCount={typedCount}
              onTypedCount={setTypedCount}
              owned={ownedVolumes}
              onOwned={setOwnedVolumes}
              missingRest={missingRest}
              onMissingRest={setMissingRest}
              skip={scannedNumber}
              disabled={submitting}
              ownerChoices={ownerChoices}
              forWhom={forWhom}
              onForWhom={setForWhom}
            />

            <fieldset disabled={seriesLocked} className="min-w-0 disabled:opacity-60">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-slate-800 bg-slate-950/50 px-3 py-2.5">
                <label className="flex items-center gap-2 text-sm text-slate-200 cursor-pointer">
                  <input
                    id={`${ids}-wish`}
                    type="checkbox"
                    className="w-4 h-4 accent-rose-500"
                    checked={form.wish}
                    onChange={e => { const checked = e.target.checked; setForm(prev => ({ ...prev, wish: checked })); }}
                  />
                  {t('Auf die Wunschliste')}
                </label>
                {form.wish && (
                  <label className="flex items-center gap-2 text-xs text-slate-300">
                    {t('Priorität')}
                    <select
                      id={`${ids}-wish-priority`}
                      className="input-field bg-slate-950 py-1.5 w-auto text-base sm:text-sm"
                      value={form.wish_priority}
                      onChange={e => { const value = e.target.value; setForm(prev => ({ ...prev, wish_priority: value })); }}
                    >
                      {PRIORITY_OPTIONS.map(o => <option key={o.value} value={String(o.value)}>{t(o.label)}</option>)}
                    </select>
                  </label>
                )}
              </div>
            </fieldset>

            {scanVolume && (
              <div className="bg-emerald-950/30 border border-emerald-500/30 rounded-xl p-3.5 space-y-3">
                <label className="flex items-center gap-2 text-sm font-semibold text-emerald-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={scanVolume.enabled}
                    onChange={e => { const checked = e.target.checked; setScanVolume(prev => ({ ...prev, enabled: checked })); }}
                  />
                  <ScanBarcode className="w-4 h-4" /> {t('Gescannten Band gleich anlegen')}
                </label>
                {scanVolume.enabled && (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor={`${ids}-volume-number`} className="block text-[11px] font-semibold text-slate-300 uppercase tracking-wider mb-1">{t('Bandnummer')} <span className="text-red-400">*</span></label>
                      <input
                        id={`${ids}-volume-number`}
                        type="text"
                        className="input-field"
                        placeholder={t('z.B. 1')}
                        maxLength={80}
                        value={scanVolume.volume_number}
                        onChange={e => { const value = e.target.value; setScanVolume(prev => ({ ...prev, volume_number: value })); }}
                      />
                    </div>
                    <div>
                      <label htmlFor={`${ids}-volume-status`} className="block text-[11px] font-semibold text-slate-300 uppercase tracking-wider mb-1">{t('Status')}</label>
                      <select
                        id={`${ids}-volume-status`}
                        className="input-field"
                        value={scanVolume.status}
                        onChange={e => { const value = e.target.value; setScanVolume(prev => ({ ...prev, status: value })); }}
                      >
                        <option value="Vorhanden">{t('Im Besitz')}</option>
                        <option value="Fehlt">{t('Fehlt noch (Einkaufsliste)')}</option>
                      </select>
                    </div>
                    {volumeCount === 0 && scanVolume.status === 'Vorhanden' && ownerChoices.length > 0 && (
                      <div className="col-span-2">
                        <label htmlFor={`${ids}-scan-for-whom`} className="block text-[11px] font-semibold text-slate-300 uppercase tracking-wider mb-1">{t('Für wen?')}</label>
                        <select
                          id={`${ids}-scan-for-whom`}
                          className="input-field max-w-xs"
                          value={forWhom}
                          onChange={(e) => setForWhom(e.target.value)}
                          disabled={submitting}
                        >
                          {ownerChoices.map((o) => <option key={o.value} value={o.value}>{o.text}</option>)}{/* i18n-ignore: ownerOptions() translates the texts */}
                        </select>
                      </div>
                    )}
                    <p className="col-span-2 text-[11px] text-slate-400">
                      {t('ISBN {details} werden mit übernommen.', {
                        details: `${scanVolume.isbn || '–'}${scanVolume.price ? ` · ${scanVolume.price} €` : ''}${scanVolume.pages ? ` · ${t('{pages} Seiten', { pages: scanVolume.pages })}` : ''}${scanVolume.release_year ? ` · ${scanVolume.release_year}` : ''}`
                      })}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Buttons */}
          <div className="flex flex-wrap justify-end gap-3 pt-4 border-t border-slate-800">
            <button
              id="btn-close-add-modal"
              type="button"
              onClick={requestClose}
              className="btn-secondary text-sm sm:mr-auto"
              disabled={submitting}
            >
              {seriesLocked ? t('Schließen') : t('Abbrechen')}
            </button>
            {step > 1 && !seriesLocked && (
              <button type="button" id="btn-add-step-back" onClick={() => goToStep(step - 1)} className="btn-secondary text-sm" disabled={submitting}>
                {t('Zurück')}
              </button>
            )}
            {step < 3 && !seriesLocked && (
              <button type="button" id="btn-add-step-next" onClick={nextStep} className="btn-secondary text-sm" disabled={submitting || applying}>
                {step === 1 && !usedTemplate ? t('Ohne Vorlage weiter') : t('Weiter')}
              </button>
            )}
            {uploadingCover && (
              <button
                type="button"
                onClick={cancelCoverUpload}
                className="btn-secondary text-sm flex items-center gap-1.5 text-red-300 hover:text-red-200"
                title={t('Cover-Upload abbrechen')}
              >
                <X className="w-4 h-4" aria-hidden="true" /> {t('Upload abbrechen')}
              </button>
            )}
            <button
              type="submit"
              id="btn-add-submit"
              className={`${searchFirst ? 'btn-secondary' : 'btn-primary'} text-sm flex items-center gap-2`}
              disabled={submitting || applying}
            >
              {submitting ? (
                <>
                  <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                  {uploadingCover ? t('Cover wird hochgeladen…') : coverCaching ? t('Cover wird geladen…') : t('Wird angelegt...')}
                </>
              ) : (
                <>
                  <Plus className="w-4 h-4" /> {submitLabel}
                </>
              )}
            </button>
          </div>
        </form>

      </div>
    </div>
  );
}
