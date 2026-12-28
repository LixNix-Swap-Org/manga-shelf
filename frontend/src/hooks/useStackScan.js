// The scan list of "Mehrere Bände scannen" (components/scan/StackScanDialog.jsx): collects ISBNs, looks each one up while
// the next is scanned, keeps the unsaved list on the device and saves it in one go (POST /api/scans/commit). Until then
// nothing changes in the collection.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiFetch, failureText, readJson, sessionEndAnnounced, TIMEOUTS } from '../utils/api';
import { serverText } from '../i18n/serverText.js';
import { t, tn } from '../i18n/index.js';
import { notify } from '../utils/notify';
import { formatMoney } from '../utils/format';
import { toIsbn13, lookupFailureKind } from '../utils/scanHelpers';
import { hitToForm } from '../utils/lookupPrefill';
import { editionDefaults, getDefaultLanguage } from '../utils/editions';
import { cacheRemoteCover } from '../components/modals/addManga/addMangaForm';
import { noteCoverFill } from '../utils/coverFill';
import { foldText } from '../utils/search';
import { normalizePubName } from '../utils/volumeHelpers';
import {
  buildCommit, catalogTitle, classifyList, DEFAULT_STACK_OPTIONS, earlierAnswer, isOpenKind, loadStack, MAX_STACK, numberKey, saveStack, seriesChoices,
  slimLookup, stackTotals, withTypedNumber
} from '../utils/stackScan';

const store = () => {
  try { return window.localStorage; } catch (_) { return null; }
};

/**
 * The hit of the title search that is this series: the same title, among several editions the one of this publisher. A
 * single edition counts with another publisher too (Kazé became Crunchyroll).
 */
export function matchingHit(hits, title, publisher) {
  const key = foldText(title);
  const house = foldText(normalizePubName(publisher || ''));
  const same = (Array.isArray(hits) ? hits : []).filter((hit) => hit.series_format !== 'webtoon'
    && [hit.title, hit.alt_title].some((name) => name && foldText(name) === key));
  const editions = same.filter((hit) => hit.source === 'manga_passion');
  return editions.find((hit) => house && foldText(normalizePubName(hit.publisher || '')) === house)
    || (editions.length === 1 ? editions[0] : null)
    || (editions.length ? null : same[0]) || null;
}

/**
 * `onSaved` runs after a save and after its undo (the lists reload). Returns the classified list (newest first), the last
 * scan for the strip under the camera, the choices for the whole list and the actions of the dialog.
 */
export default function useStackScan({ user, people = null, readOnlySeries = null, shelfId = null, onSaved }) {
  const userId = user?.id ?? null;
  const [entries, setEntries] = useState(() => loadStack(store(), { userId }).entries);
  const [options, setOptions] = useState(() => {
    const saved = loadStack(store(), { userId });
    return saved.entries.length ? saved.options : { ...DEFAULT_STACK_OPTIONS, shelfId: shelfId ? String(shelfId) : '' };
  });
  const [last, setLast] = useState(null); // { isbn, repeated } or { message }
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [seriesHits, setSeriesHits] = useState(() => new Map());
  const entriesRef = useRef(entries);
  const aliveRef = useRef(true);
  const askedRef = useRef(new Set());

  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);

  // the storage follows at once: a phone may drop the page while the next book is being picked up
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const update = useCallback((change) => {
    const next = change(entriesRef.current);
    if (next === entriesRef.current) return;
    entriesRef.current = next;
    saveStack(store(), { entries: next, options: optionsRef.current }, { userId });
    if (aliveRef.current) setEntries(next);
  }, [userId]);
  const patch = useCallback((isbn, fields) => update((list) => list.map((e) => (e.isbn === isbn ? { ...e, ...fields } : e))), [update]);
  useEffect(() => { saveStack(store(), { entries: entriesRef.current, options }, { userId }); }, [options, userId]);

  const items = useMemo(() => classifyList(entries, { who: options.who, people, readOnlySeries }).map((item) => {
    const cover = item.kind === 'new' && seriesHits.get(item.seriesKey)?.cover_image;
    return cover ? { ...item, cover: [...item.cover, cover] } : item;
  }), [entries, options.who, people, readOnlySeries, seriesHits]);

  const remove = useCallback((isbn) => {
    update((list) => list.filter((e) => e.isbn !== isbn));
    setLast((prev) => (prev?.isbn === isbn ? null : prev));
  }, [update]);

  const undoToasts = useRef([]);
  // the way back ends with this list: later it would write an old list over a new one
  useEffect(() => () => undoToasts.current.forEach(notify.dismiss), []);

  /** Out of the list by hand, with a way back to the same place. */
  const takeOut = useCallback((isbn, name) => {
    const at = entriesRef.current.findIndex((e) => e.isbn === isbn);
    if (at < 0) return;
    const entry = entriesRef.current[at];
    remove(isbn);
    const putBack = () => update((list) => (list.some((e) => e.isbn === isbn) ? list : [...list.slice(0, at), entry, ...list.slice(at)]));
    undoToasts.current.push(notify.info(t('{name} aus der Liste genommen', { name }), { action: { onClick: putBack } }));
  }, [remove, update]);

  /**
   * Series and number by hand for `targets` ([{ isbn, number }], volumes of one series). A series of the collection is
   * asked for its volumes, so "Hast du schon" also holds for these; without an answer the server decides when saving.
   * The entry keeps the answer (later volumes of the same book series follow it, unless it is `single`), the name of the
   * catalogue and the series that were offered.
   */
  const resolve = useCallback(async (targets, { manga, title, single }) => {
    const detail = manga ? await apiFetch(`/api/mangas/${manga.id}`).then((res) => (res.ok ? readJson(res) : null)).catch(() => null) : null;
    for (const { isbn, number } of targets) {
      const old = entriesRef.current.find((e) => e.isbn === isbn);
      if (!old) continue; // taken out meanwhile
      const book = withTypedNumber(old.data?.book, number);
      const volume = (detail?.volumes || []).find((v) => (v.type || 'volume') === (book.volume_type || 'volume') && numberKey(v.volume_number) === numberKey(number)) || null;
      const data = slimLookup({ found: true, matched_manga: manga || null, matched_volume: volume, book: { ...book, title, series: title } });
      patch(isbn, {
        state: 'done', manual: true, seriesTitle: undefined, error: undefined, catalogName: catalogTitle(old), answer: { manga: data.matched_manga, title, number, single },
        data: { ...data, choices: seriesChoices(old.data).map(({ id, title: name }) => ({ id, title: name })) }
      });
    }
  }, [patch]);

  const check = useCallback(async (isbn) => {
    patch(isbn, { state: 'pending', error: undefined });
    const unchecked = () => patch(isbn, { state: 'offline' });
    let res;
    try {
      res = await apiFetch(`/api/lookup/isbn?isbn=${encodeURIComponent(isbn)}`, { timeout: TIMEOUTS.lookup });
    } catch (_) {
      return unchecked();
    }
    const data = await readJson(res);
    if (res.ok && data) {
      const lookup = slimLookup(data);
      const answer = earlierAnswer(entriesRef.current, isbn, lookup);
      patch(isbn, { state: answer ? 'pending' : 'done', data: lookup });
      return answer ? resolve([{ isbn, number: answer.number }], answer) : undefined;
    }
    if (res.ok || lookupFailureKind(res.status) !== 'error') return unchecked();
    // e.g. a wrong check digit: a misread barcode is no volume, scan it again
    remove(isbn);
    if (aliveRef.current && !sessionEndAnnounced(res)) setLast({ message: serverText(data) || failureText(t('ISBN-Abfrage fehlgeschlagen'), res.status) });
    return undefined;
  }, [patch, remove, resolve]);

  /** One scanned or typed ISBN; one that is in the list already moves nowhere and is only named. */
  const add = useCallback((code) => {
    const isbn = toIsbn13(code);
    setSaveError('');
    if (!isbn) {
      setLast({ message: t('Ungültige ISBN') });
      return;
    }
    const known = entriesRef.current.find((e) => e.isbn === isbn);
    if (known) {
      setLast({ isbn, repeated: true });
      if (known.state === 'offline') check(isbn);
      return;
    }
    if (entriesRef.current.length >= MAX_STACK) {
      setLast({ message: t('Die Liste ist voll ({max} Bände). Speichere sie erst, dann geht es weiter.', { max: MAX_STACK }) });
      return;
    }
    update((list) => [{ isbn, state: 'pending' }, ...list]);
    setLast({ isbn });
    check(isbn);
  }, [check, update]);

  const recheck = useCallback(() => {
    for (const entry of entriesRef.current) if (entry.state === 'offline') check(entry.isbn);
  }, [check]);

  // what an earlier visit left unchecked, and what was scanned without a connection
  useEffect(() => {
    recheck();
    window.addEventListener('online', recheck);
    return () => window.removeEventListener('online', recheck);
  }, [recheck]);

  // a new series is looked up by its title once, so it is stored with its edition, author and cover
  useEffect(() => {
    for (const item of items) {
      if (item.kind !== 'new' || askedRef.current.has(item.seriesKey)) continue;
      askedRef.current.add(item.seriesKey);
      const language = item.entry.data.book?.language || getDefaultLanguage();
      apiFetch(`/api/lookup/manga?q=${encodeURIComponent(item.title)}${language === 'de' ? '' : `&language=${language}`}`, { timeout: TIMEOUTS.lookup })
        .then(async (res) => {
          const hit = res.ok && matchingHit(await readJson(res), item.title, item.entry.data.book?.publisher);
          if (hit && aliveRef.current) setSeriesHits((prev) => new Map(prev).set(item.seriesKey, hitToForm(hit, editionDefaults(language))));
        })
        .catch(() => {});
    }
  }, [items]);

  /** Another title for a new series; it applies to all its volumes in the list. */
  const renameSeries = useCallback((seriesKey, title) => {
    const isbns = new Set(items.filter((item) => item.seriesKey === seriesKey).map((item) => item.isbn));
    update((list) => list.map((e) => (isbns.has(e.isbn) ? { ...e, seriesTitle: title, ...(e.answer ? { answer: { ...e.answer, title } } : {}) } : e)));
  }, [items, update]);

  const clear = useCallback(() => {
    update(() => []);
    setLast(null);
    setSaveError('');
  }, [update]);

  const undo = useCallback(async (token) => {
    try {
      const res = await apiFetch('/api/volumes/bulk', { method: 'POST', body: { revert: token }, timeout: TIMEOUTS.long });
      const data = await readJson(res);
      if (!res.ok) throw new Error(serverText(data) || failureText(t('Rückgängig machen fehlgeschlagen'), res.status));
      notify.info(t('Scan-Liste zurückgenommen'));
      onSaved?.();
    } catch (err) {
      notify.error(err.message || t('Rückgängig machen fehlgeschlagen'));
    }
  }, [onSaved]);

  /** Prices, dates and covers of the new volumes come from Manga Passion, as after "Neuer Manga"; the save does not wait. */
  const fillIn = useCallback(async (mangaIds) => {
    for (const id of mangaIds) {
      const res = await apiFetch(`/api/mangas/${id}/autofill-volumes`, { method: 'POST', body: {}, timeout: TIMEOUTS.long }).catch(() => null);
      if (res?.ok) noteCoverFill(id, await readJson(res));
    }
    if (mangaIds.length) onSaved?.();
  }, [onSaved]);

  /**
   * Saves every ready volume in one go, new series into `targetShelf`; true when the list is stored. On a refused entry
   * nothing is, and the entry says why.
   */
  const commit = useCallback(async (targetShelf) => {
    const ready = items.filter((item) => item.ready);
    if (!ready.length || saving) return false;
    setSaving(true);
    setSaveError('');
    const { body, entries: sent } = buildCommit(items, { ...options, shelfId: targetShelf ?? options.shelfId }, { seriesHits, userId });
    try {
      // like "Neuer Manga": the cover of a new series is copied, a dead link of a catalogue is dropped
      await Promise.all((body.series || []).map(async (series) => {
        if (series.cover_image) series.cover_image = await cacheRemoteCover(series.cover_image) || undefined;
      }));
      let res;
      try {
        res = await apiFetch('/api/scans/commit', { method: 'POST', body, timeout: TIMEOUTS.long });
      } catch (cause) {
        // the answer may have been lost after the save: a fresh check shows what is there already
        for (const entry of sent) {
          patch(entry.isbn, { copy: undefined });
          check(entry.isbn);
        }
        throw new Error(t('Keine Verbindung zum Server. Die Liste bleibt hier, versuch es gleich noch einmal.'), { cause });
      }
      const data = await readJson(res);
      if (!res.ok || !data) {
        const reason = serverText(data) || failureText(t('Speichern fehlgeschlagen'), res.status);
        const refused = sent[data?.index];
        if (refused) patch(refused.isbn, { error: reason });
        throw new Error(refused ? t('Ein Band ließ sich nicht speichern. Es wurde nichts gespeichert, der Band ist markiert.') : reason);
      }
      const total = stackTotals(ready).map((sum) => formatMoney(sum.total, sum.currency)).join(' + ');
      // what is still open waits in the list for the next scan; the skipped ones are done
      const open = new Set(items.filter(isOpenKind).map((item) => item.isbn));
      const text = [
        tn('{n} Band gespeichert', '{n} Bände gespeichert', data.saved), total, open.size ? tn('{n} noch offen', '{n} noch offen', open.size) : ''
      ].filter(Boolean).join(' · ');
      notify.success(text, data.undo_token ? { action: { onClick: () => undo(data.undo_token) } } : undefined);
      update((list) => list.filter((e) => open.has(e.isbn)));
      setLast(null);
      onSaved?.();
      fillIn(data.manga_ids || []);
      return true;
    } catch (err) {
      if (aliveRef.current) setSaveError(err.message);
      return false;
    } finally {
      if (aliveRef.current) setSaving(false);
    }
  }, [items, saving, options, seriesHits, userId, check, patch, undo, update, onSaved, fillIn]);

  return { items, last, options, setOptions, add, remove, takeOut, patch, resolve, renameSeries, recheck, clear, commit, saving, saveError };
}
