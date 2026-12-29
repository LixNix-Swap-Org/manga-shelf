import { useState, useEffect, useMemo, useRef, useCallback, useDeferredValue } from 'react';
import { flushSync } from 'react-dom';
import { Link, useSearchParams } from 'react-router-dom';
import { getVolumeDisplayTitle, keepNumberWithWord, FOR_ME, ownerOptions, ownerBody } from '../../utils/volumeHelpers';
import {
  classifyShopScan, classifyShopScanOffline, classifyLocalHit, localSourceNote, lookupFailureKind, canStartLookup,
  mergeScanEntry, normalizeBuyOutcome, shouldStopBooking, applyBookingResults, markScanBooking, bookingSummary, isBookable,
  basketTotals, removeScanEntry, loadScanList, saveScanList, reconcileScanList, filterShoppingItems, recountPublishers, resolvePublisherFilter,
  formatShoppingStand, liveScanSupported, elsewhereText
} from '../../utils/scanHelpers';
import { lookupLocalIsbn, formatAge } from '../../utils/offlineStore';
import { useForegroundRefresh } from '../../hooks/usePullToRefresh';
import { readApiError } from '../../hooks/useVolumeActions';
import { apiFetch, failureText, readJson, sessionEndAnnounced, TIMEOUTS } from '../../utils/api';
import { BEFORE_LOGOUT_EVENT } from '../../appShell';
import { notify, UNDO_MS } from '../../utils/notify';
import { getOutbox } from '../../utils/outbox';
import { formatCount, formatEuro, formatMoney, formatMonth } from '../../utils/format';
import LanguagePill from '../common/LanguagePill';
import OtherCurrencies from '../common/OtherCurrencies';
import ShelfScopeBadge from '../common/ShelfScopeBadge';
import { editionCurrency } from '../../utils/editions';
import { createSearch, naturalCollator } from '../../utils/search';
import { buildShareText, canShareText, publisherLabel, shareText, summaryText } from '../../utils/shareList';
import { PRIORITY_LABELS, filterWishedSeries, mergeWishedPublisherChips } from '../../utils/priority';
import useProgressiveList from '../../hooks/useProgressiveList';
import { useIsNarrow } from '../common/BottomNav';
import BarcodeScannerButton from '../common/BarcodeScannerButton';
import CoverImage from '../common/CoverImage';
import { ShoppingCart, RefreshCw, Search, X, CircleCheck, CircleExclamationPoint, SearchX, BuildingComplex, Check, WifiOff, ScanBarcode, Share2, Copy, Printer, TriangleExclamationPoint, Ban } from 'lucide-react';
import { t, tn } from '../../i18n/index.js';
import { serverText } from '../../i18n/serverText.js';
import ScanListPanel, { KIND_STYLE } from './shopping/ScanListPanel';
import OthersOwnSection from './shopping/OthersOwnSection';
import NotBuyingSection from './shopping/NotBuyingSection';
import { useHelpTexts } from '../../utils/helpTexts';
import { canEditEntry } from '../../utils/shelfRights';
import { swallowSecondTap } from '../../utils/doubleTap';
import { withoutPendingBuys } from '../../utils/shoppingPending';
import { offerPurchaseUndo } from '../../utils/purchaseUndo';
import useBudget from '../../hooks/useBudget';
import PaidPriceDialog from '../budget/PaidPriceDialog';
import { freeAfter, storePaidPrice } from '../budget/paidPrice';
import { PhoneListFilters, PhoneListHead, PhoneSeriesList } from './shopping/PhoneShoppingList';
import { FROM_SHOPPING, COVER_FALLBACK, PrintSheet, ListProgress, ReadOnlyNote, WishedSeriesSection } from './shopping/ShoppingSections';

const PAGE_STEP = 50;
// content-visibility skips layout and paint of off-screen cards
const ITEM_WRAPPER_CLASS = '[content-visibility:auto] [contain-intrinsic-block-size:auto_200px]';
const wishedSearch = createSearch((s) => ({ primary: [s.title], secondary: [s.publisher] }));
const byTitle = (a, b) => naturalCollator.compare(a.title || '', b.title || '');
const LOAD_SETTLE_MS = 400;
// i18n
const SESSION_EXPIRED_TEXT = 'Sitzung abgelaufen – bitte neu anmelden.';

const scanStore = () => {
  try { return window.localStorage; } catch (_) { return null; }
};

const browserOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

const withoutId = (set, id) => {
  const next = new Set(set);
  next.delete(id);
  return next;
};

/**
 * The choice that puts a volume back on the list ("Doch kaufen", the undo of the ⊘): 'buy' while the account's setting
 * hides special editions (users.shop_special_editions, the list's `special_editions` false), else the default (null).
 */
export const buyAgainChoice = (item, specialEditions) =>
  (item?.reason === 'setting' || (item?.type === 'special_edition' && specialEditions === false) ? 'buy' : null);


export default function ShoppingListView({
  shoppingData,
  loadingShopping,
  shoppingError = null,
  serverFault = false,
  fetchShoppingList,
  fetchMangas,
  isOfflineMode,
  offlineLastUpdated,
  syncPendingPurchases,
  pendingPurchases = 0,
  failedPurchases = [],
  cacheWriteFailed = false,
  shoppingSearch,
  setShoppingSearch,
  shoppingPublisherFilter,
  setShoppingPublisherFilter,
  normalizePubName,
  setActiveMainView,
  canEdit,
  handleQuickBuy,
  handleAddBought = null,
  buyingId,
  buyingIds = null,
  user = null,
  shelfName = null,
  onClearShelf,
  readOnlySeries = null,
  people = null,
  scanRef = null,
  onPendingBuys = null,
  budgetOn = false
}) {
  const userId = user?.id ?? null;
  // phones: the compact list, where a bought volume keeps its place with "Rückgängig" instead of a message
  const narrow = useIsNarrow();
  const narrowRef = useRef(narrow);
  narrowRef.current = narrow;
  const ownerChoices = useMemo(() => ownerOptions(people, user), [people, user]);
  const [forWhom, setForWhom] = useState(FOR_ME);
  const forWhomRef = useRef(FOR_ME);
  const selectOwner = useCallback((next) => {
    forWhomRef.current = next;
    setForWhom(next);
  }, []);
  useEffect(() => {
    if (forWhom !== FOR_ME && !ownerChoices.some((o) => o.value === forWhom)) {
      forWhomRef.current = FOR_ME;
      setForWhom(FOR_ME);
    }
  }, [forWhom, ownerChoices]);
  const items = useMemo(() => shoppingData?.items || [], [shoppingData]);
  // ?scan=1 (app shortcut "Barcode scannen"): a big camera button, since a file input only opens on a tap
  const [searchParams, setSearchParams] = useSearchParams();
  const scanStart = searchParams.get('scan') === '1';
  const closeScanStart = () => setSearchParams((prev) => {
    const next = new URLSearchParams(prev);
    next.delete('scan');
    return next;
  }, { replace: true });

  useForegroundRefresh(() => {
    if (!isOfflineMode && !browserOffline()) fetchShoppingList();
  });
  const itemsRef = useRef(items);
  itemsRef.current = items;
  // series in shelves where the user is a viewer: their scans are not bookable
  const scanOptionsRef = useRef(null);
  scanOptionsRef.current = { readOnlySeries };

  // Scan list of this store visit (kept in localStorage for 12 h: survives opening a series, a reload and an app kill)
  const [scanned, setScanned] = useState(() => loadScanList(scanStore(), { userId }));
  const scannedRef = useRef(scanned);
  const updateScanned = useCallback((change) => {
    const next = change(scannedRef.current);
    if (next === scannedRef.current) return;
    scannedRef.current = next;
    setScanned(next);
  }, []);
  const [booking, setBooking] = useState(false);
  const [bookingNote, setBookingNote] = useState('');
  const [prioritySort, setPrioritySort] = useState(false);

  useEffect(() => { saveScanList(scanStore(), scanned, { userId }); }, [scanned, userId]);

  useEffect(() => {
    if (shoppingData && !loadingShopping) updateScanned((prev) => reconcileScanList(prev, shoppingData.items));
  }, [shoppingData, loadingShopping, updateScanned]);

  const lookupsRef = useRef(new Set());

  /**
   * Offline the local ISBN index answers. Online the server is authoritative: a hit of the offline copy is shown at
   * once as a provisional entry, and the server's answer replaces it (mergeScanEntry replaces offline entries).
   */
  const handleBarcodeScan = async (scannedCode, { network = false } = {}) => {
    const cleanIsbn = String(scannedCode || '').replace(/[^0-9X]/gi, '').toUpperCase();
    if (!cleanIsbn) return;
    const local = classifyShopScan(cleanIsbn, { found: false }, itemsRef.current);
    if (local.kind === 'buy') {
      updateScanned((prev) => mergeScanEntry(prev, local));
      return;
    }
    if (!canStartLookup(scannedRef.current, cleanIsbn) || lookupsRef.current.has(cleanIsbn)) return;
    const previous = scannedRef.current.find((e) => e.isbn === cleanIsbn) || null;
    updateScanned((prev) => mergeScanEntry(prev, { isbn: cleanIsbn, kind: 'pending', label: t('{isbn} – wird geprüft…', { isbn: cleanIsbn }) }));

    const finish = (entry) => updateScanned((prev) => mergeScanEntry(prev, entry));
    const checkOffline = async () => finish(classifyShopScanOffline(cleanIsbn, await lookupLocalIsbn(cleanIsbn), itemsRef.current, scanOptionsRef.current));
    const abandon = () => updateScanned((prev) => prev.flatMap((e) => (
      e.isbn === cleanIsbn && e.kind === 'pending' ? (previous ? [previous] : []) : [e]
    )));

    if (browserOffline()) return checkOffline();
    lookupsRef.current.add(cleanIsbn);
    try {
      if (!network) {
        const hit = await lookupLocalIsbn(cleanIsbn);
        if (hit) {
          const note = localSourceNote(hit.syncedAt ? formatAge(hit.syncedAt) : '');
          finish(classifyLocalHit(cleanIsbn, hit, itemsRef.current, { ...scanOptionsRef.current, note, source: 'local' }));
        }
      }
      return await checkNetwork(cleanIsbn, { finish, checkOffline, abandon });
    } finally {
      lookupsRef.current.delete(cleanIsbn);
    }
  };

  const checkNetwork = async (cleanIsbn, { finish, checkOffline, abandon }) => {
    let res;
    try {
      res = await apiFetch(`/api/lookup/isbn?isbn=${encodeURIComponent(cleanIsbn)}`, { timeout: TIMEOUTS.lookup });
    } catch (_) {
      return checkOffline();
    }
    const data = await readJson(res);
    if (!res.ok) {
      const failure = lookupFailureKind(res.status);
      if (failure === 'offline') return checkOffline();
      abandon();
      if (failure === 'auth') {
        // an ended session was announced by the API client; a proxy's 401 would otherwise drop the scan silently
        if (!sessionEndAnnounced(res)) notify.error(serverText(data) || t(SESSION_EXPIRED_TEXT));
        return;
      }
      // e.g. a wrong check digit: a misread barcode, scan again
      notify.error(serverText(data) || failureText(t('ISBN-Abfrage fehlgeschlagen'), res.status));
      return;
    }
    if (!data) return checkOffline();
    finish(classifyShopScan(cleanIsbn, data, itemsRef.current, scanOptionsRef.current));
  };
  // the dashboard's scan buttons (header, bottom bar) scan into this list while it is shown
  // module "Mein Budget": what is still free this month, and "Preis ändern" after "Gekauft"
  const { budget, reload: reloadBudget } = useBudget({ user, enabled: budgetOn && !isOfflineMode, refreshKey: shoppingData });
  const scanHandlerRef = useRef(handleBarcodeScan);
  scanHandlerRef.current = handleBarcodeScan;
  useEffect(() => {
    if (!scanRef) return undefined;
    scanRef.current = (code) => scanHandlerRef.current(code);
    return () => { scanRef.current = null; };
  }, [scanRef]);

  // Quick buy with a short undo window: the PUT is sent when the window ends, the page is hidden or the view closes
  const [deferred, setDeferred] = useState([]); // [{ id, item }]
  const deferredTimers = useRef(new Map());
  const deferredToasts = useRef(new Map());
  const deferredOwners = useRef(new Map());
  const deferredPrices = useRef(new Map());
  // own buys the budget does not know yet (id -> euro), so "noch frei" follows a tap at once
  const [unbooked, setUnbooked] = useState(() => new Map());
  const forgetUnbooked = useCallback((id) => setUnbooked((prev) => {
    if (!prev.has(id)) return prev;
    const next = new Map(prev);
    next.delete(id);
    return next;
  }), []);
  const [inFlight, setInFlight] = useState(() => new Set());
  const quickBuyRef = useRef(handleQuickBuy);
  quickBuyRef.current = handleQuickBuy;

  const dropDeferred = useCallback((id) => {
    if (!deferredTimers.current.has(id)) return false;
    clearTimeout(deferredTimers.current.get(id));
    deferredTimers.current.delete(id);
    deferredOwners.current.delete(id);
    deferredPrices.current.delete(id);
    // forget the toast before announcing the dismiss, so the eviction listener below ignores our own dismiss
    const toastId = deferredToasts.current.get(id);
    deferredToasts.current.delete(id);
    notify.dismiss(toastId);
    setDeferred((prev) => prev.filter((d) => d.id !== id));
    return true;
  }, []);

  // id -> running single quick buy, so a batch booking waits for it instead of buying twice
  const commitsRef = useRef(new Map());
  const commitBuy = useCallback((id, { onAnswer } = {}) => {
    const choice = deferredOwners.current.get(id) || FOR_ME;
    const price = deferredPrices.current.get(id);
    if (!dropDeferred(id)) return commitsRef.current.get(id) || null;
    setInFlight((prev) => new Set(prev).add(id));
    const run = (async () => {
      try {
        const extra = ownerBody(choice);
        const hasOwner = Object.prototype.hasOwnProperty.call(extra, 'owner_user_id');
        const options = { ...(hasOwner ? { targetUserId: extra.owner_user_id } : {}), ...(price !== undefined ? { price } : {}), ...(onAnswer ? { onAnswer } : {}) };
        const status = Object.keys(options).length ? await quickBuyRef.current(id, options) : await quickBuyRef.current(id);
        if (status === 'failed') forgetUnbooked(id);
        return status;
      } finally {
        commitsRef.current.delete(id);
        setInFlight((prev) => withoutId(prev, id));
      }
    })();
    commitsRef.current.set(id, run);
    return run;
  }, [dropDeferred, forgetUnbooked]);
  // fresh figures hold every finished buy; only those still waiting or on their way stay
  useEffect(() => {
    setUnbooked((prev) => (prev.size ? new Map([...prev].filter(([id]) => deferredTimers.current.has(id) || commitsRef.current.has(id))) : prev));
  }, [budget]);

  // the Toaster keeps only the newest undo toasts: an evicted one commits its buy at once (its undo is gone)
  useEffect(() => notify.subscribe((event) => {
    if (event.type !== 'dismiss') return;
    for (const [itemId, toastId] of deferredToasts.current) {
      if (toastId === event.id) {
        commitBuy(itemId);
        break;
      }
    }
  }), [commitBuy]);

  const startBuy = (item) => {
    if (deferredTimers.current.has(item.id) || inFlight.has(item.id)) return;
    deferredOwners.current.set(item.id, forWhomRef.current);
    setDeferred((prev) => [...prev, { id: item.id, item }]);
    armBuy(item);
  };
  const undoBuy = (item) => {
    dropDeferred(item.id);
    forgetUnbooked(item.id);
  };
  /** Who buys (null = the household) and for how much: the price typed in "Preis ändern", else the list price. */
  const buyOf = (item) => {
    const extra = ownerBody(deferredOwners.current.get(item.id) || FOR_ME);
    return {
      owner: Object.prototype.hasOwnProperty.call(extra, 'owner_user_id') ? extra.owner_user_id : userId,
      price: deferredPrices.current.get(item.id) ?? item.price ?? null
    };
  };
  // module "Mein Budget"; the household's copy has no price of its own here: its purchase goes through the volume
  const changePriceOf = (item) => {
    const { owner, price } = buyOf(item);
    return budgetOn && owner !== null ? () => editPrice(item, price, String(owner) === String(userId) ? null : owner) : null;
  };
  /** Starts the undo time of a buy (again, after "Preis ändern") with its message. */
  const armBuy = (item) => {
    const { owner, price } = buyOf(item);
    deferredTimers.current.set(item.id, setTimeout(() => commitBuy(item.id), UNDO_MS));
    if (String(owner) === String(userId) && (item.currency || 'EUR') === 'EUR') setUnbooked((prev) => new Map(prev).set(item.id, price || 0));
    if (!narrow) announceBuy(item);
  };
  /** The message of a buy with "Rückgängig"; on phones the row itself offers it. */
  const announceBuy = (item) => {
    const { price } = buyOf(item);
    const changePrice = changePriceOf(item);
    const name = { title: item.manga_title, volume: getVolumeDisplayTitle(item) };
    const toastId = notify.success(budgetOn && price !== null
      ? t('„{title} {volume}“ für {price} als gekauft markiert', { ...name, price: formatMoney(price, item.currency || 'EUR') })
      : t('„{title} {volume}“ als gekauft markiert', name), {
      duration: UNDO_MS,
      action: { label: t('Rückgängig'), onClick: () => undoBuy(item) },
      ...(changePrice ? { secondary: { label: t('Preis ändern'), onClick: changePrice } } : {})
    });
    deferredToasts.current.set(item.id, toastId);
  };
  // a phone turned to landscape (or back) while buys can be undone: the undo moves between the rows and the messages
  const wasNarrow = useRef(narrow);
  useEffect(() => {
    if (wasNarrow.current === narrow) return;
    wasNarrow.current = narrow;
    for (const { id, item } of deferred) {
      const toastId = deferredToasts.current.get(id);
      deferredToasts.current.delete(id);
      if (narrow) notify.dismiss(toastId);
      else if (priceEdit?.item.id !== id) announceBuy(item);
    }
  });

  // "Preis ändern": the undo time stands still while the dialog is open; leaving the page still books the purchase
  const [priceEdit, setPriceEdit] = useState(null); // { item, price, buyerId }: null = the own copy
  const editPrice = (item, price, buyerId) => {
    if (deferredTimers.current.has(item.id)) {
      clearTimeout(deferredTimers.current.get(item.id));
      deferredTimers.current.set(item.id, null);
      deferredToasts.current.delete(item.id);
    }
    setPriceEdit({ item, price, buyerId });
  };
  const closePriceEdit = () => {
    const { item } = priceEdit;
    setPriceEdit(null);
    if (deferredTimers.current.has(item.id)) armBuy(item);
  };
  const savePrice = async (price) => {
    const { item, buyerId } = priceEdit;
    setPriceEdit(null);
    if (deferredTimers.current.has(item.id)) {
      deferredPrices.current.set(item.id, price);
      armBuy(item);
      return;
    }
    // booked meanwhile (the app went to the background): the price goes to the stored copy
    await commitsRef.current.get(item.id);
    if (await storePaidPrice(item.id, price, buyerId)) reloadBudget();
  };

  // phones: leaving the list books what can still be undone, and one message for all of it keeps "Rückgängig"
  const leaveRef = useRef(null);
  leaveRef.current = () => {
    offerPurchaseUndo(deferred.filter(({ id }) => deferredTimers.current.has(id)).map(({ id, item }) => {
      const { owner } = buyOf(item);
      const buy = {
        volumeId: id, mangaId: item.manga_id, title: item.manga_title, volume: getVolumeDisplayTitle(item),
        targetUserId: String(owner) === String(userId) ? undefined : owner, answer: null
      };
      buy.run = commitBuy(id, { onAnswer: (answer) => { buy.answer = answer; } });
      return buy;
    }), { user, list: shoppingData });
  };

  useEffect(() => {
    const flush = () => { for (const id of [...deferredTimers.current.keys()]) commitBuy(id); };
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush(); };
    // reload or closed tab: the outbox stores and sends all of them now, there is no later
    const onPageHide = () => {
      flush();
      getOutbox().leave();
    };
    const onBeforeLogout = (event) => {
      flush();
      for (const run of commitsRef.current.values()) event.detail?.waitUntil?.(run);
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener(BEFORE_LOGOUT_EVENT, onBeforeLogout);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener(BEFORE_LOGOUT_EVENT, onBeforeLogout);
      if (narrowRef.current) leaveRef.current();
      flush();
    };
  }, [commitBuy]);

  // a volume to create needs handleAddBought (Dashboard passes it); without it only stored volumes are booked
  const canBook = useCallback((e) => isBookable(e) && (e.kind !== 'add' || Boolean(handleAddBought)), [handleAddBought]);
  const buyable = scanned.filter(canBook);
  const basket = basketTotals(buyable);
  /** One booking: list volumes through the quick buy (and its undo window), others as an own purchase or a new volume. */
  const bookEntry = (entry) => {
    const extra = ownerBody(forWhomRef.current);
    const hasOwner = Object.prototype.hasOwnProperty.call(extra, 'owner_user_id');
    if (entry.kind === 'add') {
      return handleAddBought(
        { mangaId: entry.mangaId, volume: entry.volume },
        hasOwner ? { batch: true, owner_user_id: extra.owner_user_id } : { batch: true }
      );
    }
    if (entry.kind === 'claim') {
      return handleQuickBuy(
        entry.volumeId,
        hasOwner ? { batch: true, mangaId: entry.mangaId, targetUserId: extra.owner_user_id } : { batch: true, mangaId: entry.mangaId }
      );
    }
    // a 'Gekauft' tap still in its undo window is cancelled only now; entries after a stop keep theirs
    const price = deferredPrices.current.get(entry.itemId);
    const single = dropDeferred(entry.itemId) ? null : commitsRef.current.get(entry.itemId);
    return single || handleQuickBuy(entry.itemId, {
      batch: true, ...(hasOwner ? { targetUserId: extra.owner_user_id } : {}), ...(price !== undefined ? { price } : {})
    });
  };
  const bookAll = async () => {
    if (booking) return;
    const batch = scannedRef.current.filter(canBook);
    if (!batch.length) return;
    setBooking(true);
    setBookingNote('');
    const results = [];
    try {
      for (const entry of batch) {
        updateScanned((prev) => markScanBooking(prev, [entry.isbn]));
        let outcome;
        try {
          outcome = await bookEntry(entry);
        } catch (err) {
          outcome = { status: 'failed', error: err?.message || '' };
        }
        const result = { isbn: entry.isbn, ...normalizeBuyOutcome(outcome) };
        results.push(result);
        updateScanned((prev) => applyBookingResults(prev, [result]));
        if (shouldStopBooking(result)) break;
      }
    } finally {
      updateScanned((prev) => (prev.some((e) => e.booking)
        ? prev.map((e) => {
          if (!e.booking) return e;
          const { booking: _booking, ...rest } = e;
          return rest;
        })
        : prev));
      setBooking(false);
    }
    setBookingNote(bookingSummary(results, batch.length));
    // batch mode skips the per-item refresh; reload once
    if (results.some((r) => r.batch && r.status === 'ok')) {
      fetchShoppingList();
      if (fetchMangas) fetchMangas();
    }
  };

  const clearScanned = () => {
    updateScanned(() => []);
    setBookingNote('');
  };

  // 'Ich habe ihn auch' (volumes other users own)
  const [claiming, setClaiming] = useState(() => new Set());
  const [claimed, setClaimed] = useState(() => new Set());
  const [claimErrors, setClaimErrors] = useState({});
  useEffect(() => { setClaimed(new Set()); }, [shoppingData]);

  const handleClaim = async (item) => {
    if (claiming.has(item.id) || isOfflineMode) return;
    setClaiming((prev) => new Set(prev).add(item.id));
    setClaimErrors(({ [item.id]: _old, ...rest }) => rest);
    let message = '';
    try {
      const res = await apiFetch(`/api/volumes/${item.id}/owners`, { method: 'POST', body: { owned: true } });
      if (res.ok) {
        setClaimed((prev) => new Set(prev).add(item.id));
        fetchShoppingList();
        if (fetchMangas) fetchMangas();
      } else {
        message = res.status === 401 ? t(SESSION_EXPIRED_TEXT) : await readApiError(res, t('Besitz konnte nicht gespeichert werden'));
      }
    } catch (_) {
      message = t('Keine Verbindung – bitte später erneut versuchen.');
    } finally {
      setClaiming((prev) => withoutId(prev, item.id));
    }
    if (message) setClaimErrors((prev) => ({ ...prev, [item.id]: message }));
  };

  // "Nicht kaufen" (volumes.buy_choice): stored at once, the card goes away and the toast offers the undo
  const [skipHidden, setSkipHidden] = useState(() => new Set());
  const [restoring, setRestoring] = useState(() => new Set());
  /** Stores the choice ('skip', 'buy' or null); null when stored, else the text to show ('' once a session end is announced). */
  const saveBuyChoice = async (volumeId, choice) => {
    try {
      const res = await apiFetch(`/api/volumes/${volumeId}/buy-choice`, { method: 'PUT', body: { choice } });
      if (res.ok) return null;
      if (res.status === 401) return sessionEndAnnounced(res) ? '' : t(SESSION_EXPIRED_TEXT);
      return await readApiError(res, t('Speichern fehlgeschlagen'));
    } catch (_) {
      return t('Keine Verbindung – bitte später erneut versuchen.');
    }
  };
  const refreshAfterChoice = () => {
    fetchShoppingList();
    if (fetchMangas) fetchMangas();
  };
  /** "Doch kaufen" and the undo of "Nicht kaufen": back to the default, or 'buy' against the setting that hides special editions. */
  const skipToasts = useRef(new Map());
  const restoreItem = async (item) => {
    if (restoring.has(item.id) || isOfflineMode) return;
    setRestoring((prev) => new Set(prev).add(item.id));
    const error = await saveBuyChoice(item.id, buyAgainChoice(item, shoppingData?.special_editions));
    setRestoring((prev) => withoutId(prev, item.id));
    if (error !== null) {
      if (error) notify.error(error);
      return;
    }
    setSkipHidden((prev) => withoutId(prev, item.id));
    // "Doch kaufen" below answers the "kommt nicht mehr auf die Einkaufsliste" toast of this volume: it goes too
    const skipToast = skipToasts.current.get(item.id);
    skipToasts.current.delete(item.id);
    if (skipToast !== undefined) notify.dismiss(skipToast);
    refreshAfterChoice();
  };
  const skipItem = async (item) => {
    if (skipHidden.has(item.id) || isOfflineMode) return;
    setSkipHidden((prev) => new Set(prev).add(item.id));
    const error = await saveBuyChoice(item.id, 'skip');
    if (error !== null) {
      setSkipHidden((prev) => withoutId(prev, item.id));
      if (error) notify.error(error);
      return;
    }
    skipToasts.current.set(item.id, notify.success(t('„{title} {volume}“ kommt nicht mehr auf die Einkaufsliste', { title: item.manga_title, volume: getVolumeDisplayTitle(item) }), {
      duration: UNDO_MS,
      action: { label: t('Rückgängig'), onClick: () => restoreItem({ id: item.id, type: item.type }) }
    }));
    refreshAfterChoice();
  };
  const notBuying = useMemo(() => shoppingData?.skipped || [], [shoppingData]);

  // a special edition whose regular volume is on the list too: one of the two is usually enough
  const regularOnList = useMemo(() => {
    const byNumber = new Map();
    for (const item of items) {
      if (item.type === 'volume') byNumber.set(`${item.manga_id}|${String(item.volume_number ?? '').trim().toLowerCase()}`, item);
    }
    return byNumber;
  }, [items]);
  const regularTwin = (item) => (item.type === 'special_edition'
    ? regularOnList.get(`${item.manga_id}|${String(item.volume_number ?? '').trim().toLowerCase()}`) || null
    : null);

  // Load state: 'Alles komplett' only after a successful load, an error card when nothing could be loaded
  const [loadSettled, setLoadSettled] = useState(false);
  const sawLoadingRef = useRef(false);
  useEffect(() => {
    if (loadingShopping) sawLoadingRef.current = true;
    else if (sawLoadingRef.current) setLoadSettled(true);
  }, [loadingShopping]);
  useEffect(() => {
    const timer = setTimeout(() => setLoadSettled(true), LOAD_SETTLE_MS);
    return () => clearTimeout(timer);
  }, []);
  const loadFailed = !shoppingData && !loadingShopping && (Boolean(shoppingError) || loadSettled);

  // bought volumes waiting out their undo time leave the header totals (and, through the dashboard, the badges) at once
  const pendingBuys = useMemo(() => new Set([...deferred.map((d) => d.id), ...inFlight]), [deferred, inFlight]);
  const shownTotals = useMemo(() => withoutPendingBuys(shoppingData, pendingBuys), [shoppingData, pendingBuys]);

  // Filters
  // a wish just taken off leaves the cards, the chips and the header at once
  const [removedWish, setRemovedWish] = useState(() => new Set());
  useEffect(() => { setRemovedWish(new Set()); }, [shoppingData]);
  const wishedSeries = useMemo(() => (shoppingData?.wished_series || []).filter((s) => !removedWish.has(s.id)), [shoppingData, removedWish]);
  // the chips count without the buys still in their undo time, like the header (shownTotals below)
  const publisherChips = useMemo(
    () => mergeWishedPublisherChips(recountPublishers(shownTotals, normalizePubName), wishedSeries, normalizePubName),
    [shownTotals, normalizePubName, wishedSeries]
  );
  const activePublisher = shoppingData ? resolvePublisherFilter(shoppingPublisherFilter, publisherChips) : shoppingPublisherFilter;
  useEffect(() => {
    if (activePublisher !== shoppingPublisherFilter) setShoppingPublisherFilter('ALL');
  }, [activePublisher, shoppingPublisherFilter, setShoppingPublisherFilter]);

  // the list follows typing a moment later, so the input stays responsive with long lists
  const searchTerm = useDeferredValue(shoppingSearch);
  const filteredItems = useMemo(
    () => filterShoppingItems(items, { search: searchTerm, publisherFilter: activePublisher, normalizePubName, prioritySort }),
    [items, searchTerm, activePublisher, normalizePubName, prioritySort]
  );
  const hiddenIds = useMemo(() => new Set([...deferred.map((d) => d.id), ...inFlight, ...skipHidden]), [deferred, inFlight, skipHidden]);
  const pendingRef = useRef(onPendingBuys);
  pendingRef.current = onPendingBuys;
  useEffect(() => { pendingRef.current?.(pendingBuys); }, [pendingBuys]);
  useEffect(() => () => pendingRef.current?.(new Set()), []);
  const visibleItems = useMemo(() => filteredItems.filter((item) => !hiddenIds.has(item.id)), [filteredItems, hiddenIds]);
  // phones keep a bought volume in its place until its undo time is over
  const listItems = useMemo(
    () => (narrow ? filteredItems.filter((item) => !inFlight.has(item.id) && !skipHidden.has(item.id)) : visibleItems),
    [narrow, filteredItems, inFlight, skipHidden, visibleItems]
  );
  const resetKey = JSON.stringify([searchTerm, activePublisher, prioritySort]);
  const itemPages = useProgressiveList(listItems, { step: PAGE_STEP, resetKey });

  const [removingWish, setRemovingWish] = useState(() => new Set());
  const visibleWished = useMemo(() => {
    const filtered = filterWishedSeries(wishedSeries, {
      search: searchTerm, publisherFilter: activePublisher, normalizePubName, matches: wishedSearch.matches
    });
    return [...filtered].sort(prioritySort ? (a, b) => (b.wish_priority || 0) - (a.wish_priority || 0) || byTitle(a, b) : byTitle);
  }, [wishedSeries, searchTerm, activePublisher, normalizePubName, prioritySort]);

  const removeWish = async (series, { household = false } = {}) => {
    if (removingWish.has(series.id) || isOfflineMode) return;
    setRemovingWish((prev) => new Set(prev).add(series.id));
    try {
      // only the own wish goes (migration 57); the series stays while somebody else still wishes it
      const res = await apiFetch(`/api/mangas/${series.id}/wish`, { method: 'PUT', body: household ? { priority: null, household: true } : { priority: null } });
      if (res.ok) {
        const data = (await readJson(res)) ?? {};
        const stillWished = data.wish_priority !== null && data.wish_priority !== undefined;
        if (!stillWished) setRemovedWish((prev) => new Set(prev).add(series.id));
        notify.success(stillWished
          ? (household
            ? t('Haushalts-Wunsch für „{title}“ entfernt, andere wünschen sie sich noch', { title: series.title })
            : t('„{title}“ ist nicht mehr auf deiner Wunschliste, andere wünschen sie sich noch', { title: series.title }))
          : t('„{title}“ ist nicht mehr auf der Wunschliste', { title: series.title }));
        fetchShoppingList();
        if (fetchMangas) fetchMangas();
      } else if (res.status === 401) {
        if (!sessionEndAnnounced(res)) notify.error(t(SESSION_EXPIRED_TEXT));
      } else {
        notify.error(await readApiError(res, t('Wunschliste konnte nicht geändert werden')));
      }
    } catch (_) {
      notify.error(t('Keine Verbindung – bitte später erneut versuchen.'));
    } finally {
      setRemovingWish((prev) => withoutId(prev, series.id));
    }
  };

  const wishedCount = wishedSeries.length;

  // share, copy and print hand on what the list shows: search and publisher filter apply, hidden buys do not
  const filtersActive = Boolean(String(searchTerm || '').trim()) || activePublisher !== 'ALL';
  const canHandOn = visibleItems.length > 0 || visibleWished.length > 0;
  const handOn = async (share) => {
    const text = buildShareText({ items: visibleItems, wished: visibleWished, normalizePubName, filtered: filtersActive });
    try {
      const how = await shareText(text, { share });
      if (how === 'copied') notify.success(t('Einkaufsliste als Text kopiert'));
      else if (how === 'downloaded') notify.info(t('Einkaufsliste als Textdatei gespeichert (einkaufsliste.txt)'));
    } catch (_) {
      notify.error(t('Einkaufsliste konnte nicht weitergegeben werden'));
    }
  };
  // 'button': rendered, then printed; 'browser': the browser's own print command, the sheet is only rendered
  const [printSheet, setPrintSheet] = useState(null);
  const printSheetRef = useRef(null);
  printSheetRef.current = printSheet;
  useEffect(() => {
    const before = () => {
      if (!printSheetRef.current) flushSync(() => setPrintSheet('browser'));
    };
    const after = () => setPrintSheet(null);
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, []);
  useEffect(() => {
    if (printSheet !== 'button') return undefined;
    const timer = setTimeout(() => {
      try {
        window.print();
      } catch (_) {
        setPrintSheet(null);
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [printSheet]);
  const printSummary = summaryText(visibleItems, { always: true });
  const noMatch = (items.length > 0 || wishedCount > 0) && filteredItems.length === 0 && visibleWished.length === 0;
  const resetFilters = () => {
    setShoppingSearch('');
    setShoppingPublisherFilter('ALL');
  };

  const visibleOthers = useMemo(() => (shoppingData?.others || []).filter((item) => !claimed.has(item.id)), [shoppingData, claimed]);
  const otherPages = useProgressiveList(visibleOthers, { step: PAGE_STEP, resetKey: 'others' });
  const failedCount = Array.isArray(failedPurchases) ? failedPurchases.length : Number(failedPurchases) || 0;
  const stand = formatShoppingStand(offlineLastUpdated);
  const connectionText = shoppingError === 'server'
    ? t('Server nicht erreichbar.')
    : (browserOffline() ? t('Keine Internetverbindung.') : t('Keine Verbindung zum Server.'));

  const checkConnection = async () => {
    if (browserOffline()) {
      notify.info(t('Gerät ist noch immer offline. Sobald wieder Netz vorhanden ist, wird automatisch synchronisiert.'));
      return;
    }
    // send queued purchases first, otherwise the list briefly shows them as missing again
    const result = syncPendingPurchases ? await syncPendingPurchases() : null;
    if (!result || !(result.synced?.length || result.dropped?.length)) fetchShoppingList();
  };

  // shown inside the live scanner, which stays open in the shop: every hit appears here at once
  const scanFeed = (
    <div id="shop-scan-feed" className="space-y-1 text-xs">
      {scanned.length > 0 && (
        <p className="text-slate-400">
          {buyable.length > 0
            ? t('Gescannt: {scanned} · {buyable} zum Abhaken', { scanned: scanned.length, buyable: buyable.length })
            : t('Gescannt: {scanned}', { scanned: scanned.length })}
        </p>
      )}
      <ul className="space-y-1" aria-label={t('Zuletzt gescannt')}>
        {scanned.slice(0, 3).map((e) => {
          const [Icon, color] = KIND_STYLE[e.kind] || KIND_STYLE.unknown;
          return (
            <li key={e.isbn} className={`flex items-start gap-2 ${color}`} data-kind={e.kind}>
              <span aria-hidden="true" className="shrink-0"><Icon className="w-3.5 h-3.5" /></span>
              {/* i18n-ignore: scanHelpers builds the label with t() */}
              <span className="min-w-0">
                <span className="block truncate">{e.label}</span>
                {e.elsewhere && !e.done && <span className="block text-amber-300">{elsewhereText(e.elsewhere)}</span>}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
  const freeNow = freeAfter(budget, unbooked);
  const budgetMonth = budget ? formatMonth(budget.months[0].month, { year: false }) : '';
  const liveScan = liveScanSupported();
  const helpTexts = useHelpTexts();
  const isBusy = (item) => buyingId === item.id || Boolean(buyingIds?.has?.(item.id)) || inFlight.has(item.id);
  const allCount = (shownTotals?.items?.length || 0) + wishedSeries.length;
  const wishedSection = visibleWished.length > 0 && (
    <WishedSeriesSection
      series={visibleWished}
      canRemove={canEdit && !isOfflineMode}
      removing={removingWish}
      onRemove={removeWish}
    />
  );
  const lastBought = deferred[deferred.length - 1]?.item;

  return (
    <div className="max-sm:-mt-4 space-y-2.5 sm:space-y-6 animate-fade-in">
      {printSheet && (
        <PrintSheet items={visibleItems} wished={visibleWished} normalizePubName={normalizePubName} filtered={filtersActive} summary={printSummary} />
      )}
      {priceEdit && (
        <PaidPriceDialog
          name={`${priceEdit.item.manga_title} ${getVolumeDisplayTitle(priceEdit.item)}`}
          price={priceEdit.price}
          listPrice={priceEdit.item.price ?? null}
          currency={priceEdit.item.currency || 'EUR'}
          onSave={savePrice}
          onClose={closePriceEdit}
        />
      )}
      {/* offline or with an error of the server; without a stored list the load error below says it all */}
      {isOfflineMode && !loadFailed && (
        <div className="bg-amber-500/15 border border-amber-500/30 text-amber-300 p-3.5 rounded-2xl text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-fade-in shadow-lg">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center shrink-0">
              {serverFault ? <TriangleExclamationPoint className="w-4 h-4 text-amber-400" aria-hidden="true" /> : <WifiOff className="w-4 h-4 text-amber-400" aria-hidden="true" />}
            </div>
            <div>
              <p className="font-bold text-amber-200 text-sm flex items-center gap-2">
                <span>{serverFault ? t('Der Server meldet einen Fehler') : t('Offline-Einkaufsmodus aktiv')}</span>
                <span aria-hidden="true" className="w-2 h-2 rounded-full bg-amber-400 animate-ping"></span>
              </p>
              <p className="text-amber-300/90 text-xs mt-0.5">
                {serverFault ? t('An deiner Verbindung liegt es nicht.') : connectionText}{' '}
                {shoppingData
                  ? (stand
                    ? t('Die Liste wird aus dem lokalen Speicher dieses Geräts bereitgestellt (Stand: {stand}).', { stand })
                    : t('Die Liste wird aus dem lokalen Speicher dieses Geräts bereitgestellt.'))
                  : t('Auf diesem Gerät ist keine Offline-Kopie der Einkaufsliste gespeichert.')}
                {!serverFault && <>{' '}{t('Im Laden getätigte Käufe werden vorgemerkt und automatisch synchronisiert.')}</>}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={checkConnection}
            className="px-3 py-1.5 bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 rounded-xl text-amber-200 text-xs font-semibold transition-all shrink-0 flex items-center justify-center gap-1.5 self-stretch sm:self-auto cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{serverFault ? t('Erneut versuchen') : t('Verbindung prüfen')}</span>
          </button>
        </div>
      )}

      {scanStart && (
        <div id="shop-scan-start" className="glass-panel p-4 sm:p-5 rounded-2xl border border-indigo-500/40 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <div className="flex items-start gap-3 flex-1 min-w-0">
            <ScanBarcode className="w-6 h-6 text-indigo-300 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-sm font-bold text-white">{t('Band im Laden prüfen')}</p>
              <p className="text-xs text-slate-400 mt-0.5">
                {liveScan
                  ? t('Halte die Kamera auf den Barcode der Rückseite. Der Scanner bleibt offen, jeder Band erscheint sofort unter „Gescannt“.')
                  : t('Fotografiere den Barcode auf der Rückseite. Das Ergebnis erscheint unter „Gescannt“.')}
              </p>
            </div>
            <button type="button" onClick={closeScanStart} className="ml-auto text-slate-400 hover:text-white p-1.5 -m-1 rounded shrink-0" aria-label={t('Scan-Hinweis schließen')}>
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
          <BarcodeScannerButton
            onDetected={handleBarcodeScan}
            buttonText={liveScan ? t('Scanner starten') : t('Foto aufnehmen')}
            continuous
            scannerTitle={t('Laden-Scan')}
            scannerChildren={scanFeed}
            className="flex items-center justify-center gap-2 w-full sm:w-auto px-6 py-3.5 rounded-2xl text-base font-bold bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 text-white shadow-lg transition active:scale-95 disabled:opacity-50"
          />
        </div>
      )}

      {(pendingPurchases > 0 || failedCount > 0 || cacheWriteFailed || shoppingError === 'auth') && (
        <div id="shop-sync-notes" className="space-y-1 text-xs" role="status">
          {pendingPurchases > 0 && (
            <p className="text-amber-300">
              {tn('{n} Kauf vorgemerkt, wird automatisch übertragen.', '{n} Käufe vorgemerkt, werden automatisch übertragen.', pendingPurchases)}
            </p>
          )}
          {failedCount > 0 && (
            <p className="text-rose-300">
              {tn('{n} vorgemerkter Kauf wurde vom Server abgelehnt.', '{n} vorgemerkte Käufe wurden vom Server abgelehnt.', failedCount)}
            </p>
          )}
          {cacheWriteFailed && (
            <p className="text-slate-400">{t('Offline-Kopie der Einkaufsliste konnte nicht gespeichert werden (Speicher voll).')}</p>
          )}
          {shoppingError === 'auth' && <p className="text-rose-300">{t(SESSION_EXPIRED_TEXT)}</p>}
        </div>
      )}

      {/* Scan list of the store visit */}
      {scanned.length > 0 && (
        <ScanListPanel
          scanned={scanned}
          canEdit={canEdit}
          buyable={buyable}
          basket={basket}
          booking={booking}
          bookingNote={bookingNote}
          isOfflineMode={isOfflineMode}
          onBookAll={bookAll}
          onClear={clearScanned}
          onRecheck={(isbn) => handleBarcodeScan(isbn, { network: true })}
          onRemove={(isbn) => updateScanned((prev) => removeScanEntry(prev, isbn))}
          ownerChoices={ownerChoices}
          forWhom={forWhom}
          onForWhom={selectOwner}
        />
      )}

      {narrow && (
        <>
          <PhoneListHead
            totals={shoppingData ? shownTotals : null}
            otherCurrencies={shoppingData?.other_currencies}
            freeNow={freeNow}
            budgetMonth={budgetMonth}
            shelfName={shelfName}
            onClearShelf={onClearShelf}
            canHandOn={canHandOn}
            onShare={() => handOn(true)}
            onCopy={() => handOn(false)}
            onPrint={() => setPrintSheet('button')}
            onRefresh={fetchShoppingList}
            loading={loadingShopping}
          />
          <PhoneListFilters
            search={shoppingSearch}
            onSearch={setShoppingSearch}
            onScan={handleBarcodeScan}
            scanFeed={scanFeed}
            ownerChoices={canEdit ? ownerChoices : []}
            forWhom={forWhom}
            onForWhom={selectOwner}
            prioritySort={prioritySort}
            onPrioritySort={() => setPrioritySort((v) => !v)}
            chips={publisherChips}
            activePublisher={activePublisher}
            onPublisher={setShoppingPublisherFilter}
            allCount={allCount}
          />
          <p role="status" className="sr-only">
            {lastBought && t('„{title} {volume}“ als gekauft markiert', { title: lastBought.manga_title, volume: getVolumeDisplayTitle(lastBought) })}
          </p>
        </>
      )}

      {/* Shopping Summary Card */}
      {!narrow && (
        <div className={`glass-panel p-3.5 sm:p-6 rounded-2xl border border-slate-800/80 flex flex-col justify-between items-start gap-4 ${freeNow === null ? 'md:flex-row md:items-center' : 'xl:flex-row xl:items-center'} bg-gradient-to-r from-slate-900/90 via-slate-900/70 to-emerald-950/20`}>
          <div className="flex items-center gap-4 min-w-0">
            <div className="hidden sm:flex w-12 h-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 items-center justify-center shrink-0">
              <ShoppingCart className="w-6 h-6 text-emerald-400" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-white flex flex-wrap items-center gap-x-2 gap-y-1">
                <span>{t('Einkaufsliste & Wunschbände')}</span>
                {shoppingData && (
                  <span id="shop-total-pill" className="whitespace-nowrap bg-emerald-500/20 text-emerald-300 text-xs px-2.5 py-0.5 rounded-full border border-emerald-500/30">
                    {formatCount(shownTotals.total_missing, 'Band', 'Bände')}{wishedCount > 0 && ` · ${tn('{n} Wunschreihe', '{n} Wunschreihen', wishedCount)}`}
                  </span>
                )}
              </h2>
              {helpTexts && (
                <p className="text-xs text-slate-400 mt-0.5">
                  {t('Alle Bände mit Status „Fehlt“, sortiert nach Verlag zum schnellen Finden und Abhaken im Laden')}
                </p>
              )}
              <ShelfScopeBadge name={shelfName} onClear={onClearShelf} className="mt-2" />
            </div>
          </div>

          <div className={`flex flex-wrap items-center gap-3 w-full ${freeNow === null ? 'md:w-auto' : 'xl:w-auto xl:flex-nowrap xl:shrink-0'}`}>
            <div className="bg-slate-950/70 border border-slate-800 px-4 py-2 rounded-xl text-right flex-1 sm:flex-initial">
              <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">{t('Geschätzter Gesamtpreis')}</p>
              <p className="text-lg font-extrabold text-emerald-400 font-mono">
                {shoppingData ? formatEuro(shownTotals?.total_cost ?? 0) : <span className="text-slate-400">–</span>}
              </p>
              <OtherCurrencies list={shoppingData?.other_currencies} />
            </div>
            {freeNow !== null && (
              <div id="shop-budget-free" className="bg-slate-950/70 border border-slate-800 px-4 py-2 rounded-xl text-right flex-1 sm:flex-initial">
                <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                  {freeNow < 0 ? t('Im {month} über dem Limit', { month: budgetMonth }) : t('Im {month} noch frei', { month: budgetMonth })}
                </p>
                <p className={`text-lg font-extrabold font-mono ${freeNow < 0 ? 'text-amber-400' : 'text-sky-300'}`}>{formatEuro(Math.abs(freeNow))}</p>
              </div>
            )}
            <div className="flex items-center gap-1.5">
              <div className="flex items-center gap-1.5" role="group" aria-label={t('Liste weitergeben')}>
                {canShareText() && (
                  <button
                    type="button"
                    id="btn-shop-share"
                    onClick={() => handOn(true)}
                    disabled={!canHandOn}
                    className="btn-secondary text-xs p-2.5 text-slate-300 flex items-center gap-1.5 disabled:opacity-40"
                    title={t('Liste teilen (z. B. per Messenger)')}
                    aria-label={t('Liste teilen')}
                  >
                    <Share2 className="w-4 h-4" aria-hidden="true" />
                    <span className="hidden sm:inline">{t('Teilen')}</span>
                  </button>
                )}
                <button
                  type="button"
                  id="btn-shop-copy"
                  onClick={() => handOn(false)}
                  disabled={!canHandOn}
                  className="btn-secondary text-xs p-2.5 text-slate-300 flex items-center gap-1.5 disabled:opacity-40"
                  title={t('Liste als Text kopieren')}
                  aria-label={t('Liste als Text kopieren')}
                >
                  <Copy className="w-4 h-4" aria-hidden="true" />
                  <span className="hidden sm:inline">{t('Kopieren')}</span>
                </button>
                <button
                  type="button"
                  id="btn-shop-print"
                  onClick={() => setPrintSheet('button')}
                  disabled={!canHandOn}
                  className="btn-secondary text-xs p-2.5 text-slate-300 flex items-center gap-1.5 disabled:opacity-40"
                  title={t('Liste drucken')}
                  aria-label={t('Liste drucken')}
                >
                  <Printer className="w-4 h-4" aria-hidden="true" />
                  <span className="hidden sm:inline">{t('Drucken')}</span>
                </button>
              </div>
              <button
                type="button"
                onClick={fetchShoppingList}
                disabled={loadingShopping}
                className="btn-secondary text-xs p-2.5 text-slate-300 flex items-center gap-1.5"
                title={t('Liste aktualisieren')}
                aria-label={t('Liste aktualisieren')}
              >
                <RefreshCw className={`w-4 h-4 ${loadingShopping ? 'animate-spin' : ''}`} aria-hidden="true" />
                <span className="hidden sm:inline">{t('Aktualisieren')}</span>
              </button>
            </div>
          </div>
        </div>

      )}

      {/* Shopping Filters Bar */}
      {/* tablets and small PCs: the publisher chips get a row of their own (with "Für wen?" the first row is full) */}
      {!narrow && (
        <div className="glass-panel p-3 sm:p-4 rounded-2xl border border-slate-800/80 flex flex-col sm:flex-row sm:flex-wrap xl:flex-nowrap justify-between items-center gap-3">
          {/* Search */}
          <div className="relative flex items-center gap-2 bg-slate-950/70 border border-slate-800 rounded-xl pr-3 w-full sm:w-72 sm:shrink-0 focus-within:ring-2 focus-within:ring-brand-400 focus-within:border-brand-400">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" aria-hidden="true" />
            <input
              type="text"
              placeholder={t('Titel oder Band filtern...')}
              aria-label={t('Einkaufsliste filtern')}
              className="w-full min-w-0 bg-transparent border-0 rounded-xl pl-[2.125rem] pr-0 py-2 text-base sm:text-xs text-white placeholder-slate-400 focus:outline-none focus:ring-0"
              value={shoppingSearch}
              onChange={e => setShoppingSearch(e.target.value)}
            />
            <div className="flex items-center gap-1 shrink-0">
              <BarcodeScannerButton compact continuous onDetected={handleBarcodeScan} buttonText={t('Laden-Scan')} scannerChildren={scanFeed} />
              {shoppingSearch && (
                <button type="button" onClick={() => setShoppingSearch('')} className="text-slate-400 hover:text-white p-1.5 -m-1 rounded" aria-label={t('Suche leeren')}>
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          {canEdit && ownerChoices.length > 0 && (
            <label htmlFor="shop-for-whom" className="inline-flex items-center gap-2 text-xs font-semibold text-slate-400 shrink-0">
              {t('Für wen?')}
              <select
                id="shop-for-whom"
                value={forWhom}
                onChange={(e) => selectOwner(e.target.value)}
                className="input-field !w-auto !py-1.5 text-xs font-normal"
              >
                {ownerChoices.map((o) => <option key={o.value} value={o.value}>{o.text}</option>)}{/* i18n-ignore: ownerOptions() translates the texts */}
              </select>
            </label>
          )}

          <button
            type="button"
            id="btn-shop-priority-sort"
            onClick={() => setPrioritySort(v => !v)}
            aria-pressed={prioritySort}
            className={`text-xs px-3 py-1.5 rounded-xl border font-semibold shrink-0 transition-colors ${
              prioritySort ? 'bg-amber-500/20 text-amber-200 border-amber-500/50' : 'text-slate-400 border-slate-700 hover:text-slate-200'
            }`}
            title={t('Bände mit hoher Wunsch-Priorität zuerst zeigen')}
          >
            {t('★ Wichtigste zuerst')}
          </button>

          {/* Publisher Filter Chips */}
          {publisherChips.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto w-full xl:w-auto xl:min-w-0 xl:flex-initial p-1 -my-1 no-scrollbar">
              <button
                type="button"
                onClick={() => setShoppingPublisherFilter('ALL')}
                aria-pressed={activePublisher === 'ALL'}
                className={`px-3 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap transition-all ${
                  activePublisher === 'ALL'
                    ? 'bg-brand-700 text-white shadow'
                    : 'bg-slate-800/60 text-slate-400 hover:text-white border border-slate-700/50'
                }`}
              >
                {t('Alle Verlage ({count})', { count: allCount })}
              </button>
              {publisherChips.map(p => {
                const active = activePublisher !== 'ALL' && activePublisher.toLowerCase() === String(p.publisher).toLowerCase();
                return (
                  <button
                    type="button"
                    key={p.publisher}
                    onClick={() => setShoppingPublisherFilter(p.publisher)}
                    aria-pressed={active}
                    className={`px-3 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap transition-all flex items-center gap-1.5 ${
                      active
                        ? 'bg-brand-700 text-white shadow'
                        : 'bg-slate-800/60 text-slate-400 hover:text-white border border-slate-700/50'
                    }`}
                  >
                    <span>{publisherLabel(p.publisher)}</span>
                    <span className="text-[10px] bg-slate-900/80 px-1.5 py-0.5 rounded-full font-mono">
                      {p.count + (p.wished_count || 0)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

      )}

      {/* Loading State */}
      {!shoppingData && !loadFailed && (
        <div role="status" className="flex justify-center items-center py-20 text-slate-400 gap-2">
          <RefreshCw className="w-5 h-5 animate-spin text-brand-400" aria-hidden="true" />
          <span>{t('Einkaufsliste wird geladen...')}</span>
        </div>
      )}

      {/* Load error without any data (no cache) */}
      {loadFailed && (
        <div id="shop-load-error" className="glass-panel p-10 rounded-3xl border border-rose-500/30 text-center max-w-lg mx-auto" role="alert">
          <div className="w-14 h-14 rounded-2xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-center mx-auto mb-4">
            <CircleExclamationPoint className="w-7 h-7 text-rose-400" aria-hidden="true" />
          </div>
          <h3 className="text-lg font-bold text-white">{t('Einkaufsliste konnte nicht geladen werden')}</h3>
          <p className="text-xs text-slate-400 mt-2 leading-relaxed">
            {shoppingError === 'auth'
              ? t(SESSION_EXPIRED_TEXT)
              : shoppingError === 'fault'
                ? t('Der Server meldet einen Fehler und auf diesem Gerät ist noch keine Offline-Kopie gespeichert.')
                : t('Der Server hat nicht geantwortet und auf diesem Gerät ist noch keine Offline-Kopie gespeichert.')}
          </p>
          <button type="button" onClick={isOfflineMode ? checkConnection : fetchShoppingList} className="btn-primary text-xs px-4 py-2 mt-6">
            {t('Erneut versuchen')}
          </button>
        </div>
      )}

      {/* Empty State */}
      {shoppingData && items.length === 0 && wishedCount === 0 && (
        <div className="glass-panel p-12 rounded-3xl border border-slate-800 text-center max-w-lg mx-auto">
          <div className="w-16 h-16 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center mx-auto mb-4">
            <CircleCheck className="w-8 h-8 text-emerald-400" />
          </div>
          <h3 className="text-lg font-bold text-white">{t('Alles komplett im Regal!')}</h3>
          <p className="text-xs text-slate-400 mt-2 leading-relaxed">
            {t('Aktuell hast du keine Bände mit dem Status „Fehlt“. Sobald du bei einer Reihe Bände als fehlend markierst, erscheinen sie hier automatisch in deiner Einkaufsliste.')}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 mt-6">
            <button
              type="button"
              onClick={() => setActiveMainView('shelf')}
              className="btn-primary text-xs px-4 py-2"
            >
              {t('Zurück zur Sammlung')}
            </button>
          </div>
        </div>
      )}

      {/* No match for search / publisher filter */}
      {noMatch && (
        <div id="shop-no-match" className="glass-panel p-8 rounded-3xl border border-slate-800 text-center max-w-lg mx-auto">
          <SearchX className="w-8 h-8 text-slate-400 mx-auto mb-3" aria-hidden="true" />
          <h3 className="text-sm font-bold text-white">{t('Keine Treffer für diese Filter')}</h3>
          <p className="text-xs text-slate-400 mt-1">
            {items.length === 0
              ? t('Keine gewünschte Reihe passt zu Suche oder Verlag.')
              : (items.length === 1
                ? t('Der fehlende Band passt nicht zu Suche oder Verlag.')
                : t('Keiner der {count} fehlenden Bände passt zu Suche oder Verlag.', { count: items.length }))}
          </p>
          <button type="button" onClick={resetFilters} className="btn-secondary text-xs px-4 py-2 mt-4">
            {t('Filter zurücksetzen')}
          </button>
        </div>
      )}

      {!narrow && wishedSection}

      {narrow && listItems.length > 0 && (
        <PhoneSeriesList
          items={itemPages.visible}
          bought={new Map(deferred.map(({ id, item }) => [id, { price: buyOf(item).price, onPrice: changePriceOf(item) }]))}
          isBusy={isBusy}
          twinOf={regularTwin}
          canEdit={canEdit}
          isOfflineMode={isOfflineMode}
          onBuy={startBuy}
          onSkip={skipItem}
          onUndo={undoBuy}
        />
      )}

      {/* Shopping List Items Grid */}
      {!narrow && visibleItems.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-3.5 sm:gap-4">
          {itemPages.visible.map(item => {
            const busy = isBusy(item);
            const twin = regularTwin(item);
            return (
              <div key={item.id} className={ITEM_WRAPPER_CLASS}>
              <div
                className="glass-card h-full rounded-2xl p-3 border border-slate-800/80 flex gap-3 relative group hover:border-emerald-500/50 transition-all bg-slate-900/60"
              >
                {/* Cover Thumbnail */}
                <Link to={`/manga/${item.manga_id}`} state={FROM_SHOPPING} tabIndex={-1} aria-hidden="true" className="shrink-0 relative group/cover">
                  <CoverImage
                    src={[item.vol_cover, item.manga_cover]}
                    className="w-16 h-24 object-cover rounded-xl shadow-md border border-slate-800 group-hover/cover:scale-105 transition-transform"
                    fallback={COVER_FALLBACK}
                  />
                  <span className="absolute top-1 left-1 bg-amber-500/90 text-slate-950 font-black text-[9px] px-1.5 py-0.5 rounded shadow uppercase">
                    {t('Fehlt')}
                  </span>
                </Link>

                {/* Info & Buy Button */}
                <div className="flex-1 min-w-0 flex flex-col justify-between py-0.5">
                  <div>
                    <Link
                      to={`/manga/${item.manga_id}`}
                      state={FROM_SHOPPING}
                      className="text-xs font-bold text-white hover:text-brand-300 line-clamp-2 break-words hyphens-auto transition-colors"
                      title={item.manga_title}
                    >
                      {item.manga_title}
                    </Link>

                    <div className="shop-item-pills flex flex-wrap items-center gap-1.5 mt-1">
                      <span className="max-w-full break-words bg-sky-500/20 text-sky-300 border border-sky-500/30 text-xs font-bold px-2 py-0.5 rounded-lg font-mono">
                        {keepNumberWithWord(getVolumeDisplayTitle(item))}
                      </span>
                      {item.language && <LanguagePill language={item.language} />}
                      {item.priority > 0 && (
                        <span className="whitespace-nowrap bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[10px] font-bold px-1.5 py-0.5 rounded-lg" title={t('Wunsch-Priorität')}>
                          {t(PRIORITY_LABELS[item.priority])}
                        </span>
                      )}
                      {item.price > 0 && (
                        <span className="whitespace-nowrap bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[11px] font-mono px-2 py-0.5 rounded-lg font-bold">
                          {formatMoney(item.price, editionCurrency(item))}
                        </span>
                      )}
                    </div>

                    {twin && (
                      <p className="text-[11px] text-slate-300 mt-1" data-regular-twin>
                        {t('{volume} steht auch normal auf der Liste', { volume: getVolumeDisplayTitle(twin) })}
                      </p>
                    )}
                    {item.owned_elsewhere?.length > 0 && (
                      <p className="text-[11px] text-amber-300 mt-1 flex items-start gap-1" data-elsewhere>
                        <TriangleExclamationPoint className="w-3 h-3 shrink-0 mt-0.5" aria-hidden="true" />
                        <span className="min-w-0 break-words">{elsewhereText(item.owned_elsewhere)}</span>
                      </p>
                    )}
                    {item.target_price > 0 && (
                      <p className="text-[11px] text-amber-300 mt-1">
                        {t('Zielpreis: max. {price}', { price: formatMoney(item.target_price, editionCurrency(item)) })}
                      </p>
                    )}
                    <p className="text-[11px] text-slate-400 mt-1.5 truncate flex items-center gap-1">
                      <BuildingComplex className="w-3 h-3 text-brand-400 shrink-0" />
                      <span className="truncate">{publisherLabel(item.effective_publisher)}</span>
                    </p>
                    {item.isbn && (
                      <p className="text-[10px] text-slate-400 font-mono mt-0.5 truncate">
                        ISBN: {item.isbn}
                      </p>
                    )}
                  </div>

                  {/* Quick Buy and "Nicht kaufen": one row, 36 px high on touch screens; the ⊘ takes 50×48 px around it (its ::before reaches 7 px past the padding box, inside the 1 px border) */}
                  {canEdit && !canEditEntry(canEdit, item) && <ReadOnlyNote className="mt-2.5" />}
                  {canEditEntry(canEdit, item) && (
                    <div className="mt-2.5 flex items-stretch gap-2.5">
                      <button
                        type="button"
                        onClick={(e) => { swallowSecondTap(e); startBuy(item); }}
                        disabled={busy}
                        aria-busy={busy || undefined}
                        aria-label={t('Gekauft: {title} {volume}', { title: item.manga_title, volume: getVolumeDisplayTitle(item) })}
                        className="hit-44 flex-1 min-w-0 bg-emerald-600/20 hover:bg-emerald-700 text-emerald-300 hover:text-white border border-emerald-500/40 hover:border-emerald-500 py-1.5 [@media(pointer:coarse)]:h-9 px-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-all active:scale-95 shadow-sm"
                        title={t('Als gekauft markieren und ins Regal stellen')}
                      >
                        {busy ? (
                          <RefreshCw className="w-3 h-3 animate-spin" aria-hidden="true" />
                        ) : (
                          <Check className="w-3.5 h-3.5 text-emerald-400 group-hover:text-white" aria-hidden="true" />
                        )}
                        <span>{t('Gekauft')}</span>
                      </button>
                      <button
                        type="button"
                        data-not-buying-button
                        onClick={(e) => { swallowSecondTap(e); skipItem(item); }}
                        disabled={busy || isOfflineMode}
                        aria-label={t('Nicht kaufen: {title} {volume}', { title: item.manga_title, volume: getVolumeDisplayTitle(item) })}
                        title={isOfflineMode ? t('Nur online möglich') : t('Nicht kaufen')}
                        className="relative before:absolute before:content-[''] before:-top-[7px] before:-bottom-[7px] before:left-0 before:-right-[7px] shrink-0 w-11 flex items-center justify-center rounded-xl border border-slate-700 text-slate-400 hover:text-slate-200 hover:border-slate-500 hover:bg-slate-800/70 transition-all active:scale-95 disabled:opacity-50 disabled:hover:bg-transparent"
                      >
                        <Ban className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
              </div>
            );
          })}
        </div>
      )}
      {itemPages.hasMore && (
        <ListProgress shown={itemPages.shown} total={itemPages.total} onMore={itemPages.showMore} sentinelRef={itemPages.sentinelRef} />
      )}

      {/* phones: the wished series follow the volumes, so "Gekauft" is in sight when the list opens */}
      {narrow && wishedSection && <div className="pt-3">{wishedSection}</div>}

      {/* Volumes that other users own in series I also collect */}
      {visibleOthers.length > 0 && (
        <OthersOwnSection pages={otherPages} claiming={claiming} claimErrors={claimErrors} canEdit={canEdit} isOfflineMode={isOfflineMode} onClaim={handleClaim} />
      )}

      {notBuying.length > 0 && (
        <NotBuyingSection items={notBuying} canEdit={canEdit} isOfflineMode={isOfflineMode} restoring={restoring} onRestore={restoreItem} />
      )}
    </div>
  );
}
