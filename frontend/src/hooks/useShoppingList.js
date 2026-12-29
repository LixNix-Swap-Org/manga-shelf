import { useState, useEffect, useRef } from 'react';
import {
  loadUser, getClearGeneration, readShoppingCache, readShoppingCacheTimestamp, writeShoppingCache, updateShoppingCache,
  invalidateIsbnIndex
} from '../utils/offlineStore';
import { discardLegacyQueue, withoutVolumes, withVolumesBack, localToday } from '../utils/shoppingQueue';
import {
  getOutbox, outboxScope, submitChange, isPurchaseEntry, applyChangeToCaches, OUTBOX_SYNCED_EVENT
} from '../utils/outbox';
import { useOutboxPending } from '../app/useOutbox';
import { PURCHASE_RECORDED_EVENT, PURCHASE_UNDONE_EVENT } from '../appShell';
import { apiFetch, readJson, MESSAGES, sessionEndAnnounced, isServerFault } from '../utils/api';
import { SERVER_FAULT } from './useOfflineStatus';
import { notify } from '../utils/notify';
import { haptic } from '../utils/haptics';
import { t } from '../i18n/index.js';
import { serverText } from '../i18n/serverText.js';
import { shelfQuery } from '../utils/shelfScope';

async function errorOf(res) {
  const data = await readJson(res);
  return { text: serverText(data), code: data?.code || null };
}

/** A batch result: { status, error, httpStatus } and the server's error `code` when it sent one (FORBIDDEN, READ_ONLY …). */
const batchResult = (status, error, httpStatus, code) => (code ? { status, error, httpStatus, code } : { status, error, httpStatus });

const browserOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

// i18n
const SESSION_EXPIRED = 'Sitzung abgelaufen – der Kauf ist vorgemerkt und wird nach der Anmeldung übertragen.';
// i18n
const BUY_FAILED = 'Fehler beim Aktualisieren des Bands';
// i18n
const QUEUE_FAILED = 'Der Kauf konnte nicht vorgemerkt werden (Speicher voll oder nicht verfügbar). Bitte erneut versuchen, sobald eine Verbindung besteht.';
// i18n
const ADD_OFFLINE = 'Neue Bände lassen sich nur mit Verbindung anlegen.';

/** Why the list could not be loaded: 'offline' (no answer), 'auth' (401), 'fault' (500), 'server' (502-504/429) or 'error' (other 4xx). */
export function shoppingErrorKind(status) {
  if (status === null || status === undefined) return 'offline';
  if (status === 401) return 'auth';
  if (isServerFault(status)) return 'fault';
  if (status === 429 || status >= 500) return 'server';
  return 'error';
}

const addId = (set, id) => (set.has(id) ? set : new Set(set).add(id));
const removeId = (set, id) => {
  if (!set.has(id)) return set;
  const next = new Set(set);
  next.delete(id);
  return next;
};

const mangaIdIn = (data, volumeId) => [...(data?.items || []), ...(data?.others || [])]
  .find((item) => String(item?.id) === String(volumeId))?.manga_id ?? null;

const pendingPurchaseIds = (id) => new Set(getOutbox().list(outboxScope(id)).filter(isPurchaseEntry).map((e) => e.volumeId));

/**
 * Shopping list (missing volumes) with offline cache and quick buy. Purchases go through the outbox: made while the
 * server is unreachable they are kept per user and sent later. `user` has `offline: true` in App's offline mode.
 * `shelfFilter` narrows the list to one shelf; such a list is never stored as the offline copy (the shop mode needs
 * every shelf), and `onShelfMissing` runs when that shelf answers 404.
 */
export default function useShoppingList({ user, setNetworkOffline, fetchMangas, shelfFilter = 'ALL', onShelfMissing }) {
  const shelfRef = useRef(shelfFilter);
  shelfRef.current = shelfFilter;
  const shelfMissingRef = useRef(onShelfMissing);
  shelfMissingRef.current = onShelfMissing;
  const userId = user?.id ?? null;
  const [shoppingData, setShoppingData] = useState(() => withoutVolumes(readShoppingCache(), pendingPurchaseIds(userId)));
  const [loadingShopping, setLoadingShopping] = useState(false);
  const [shoppingPublisherFilter, setShoppingPublisherFilter] = useState('ALL');
  const [shoppingSearch, setShoppingSearch] = useState('');
  const [buyingIds, setBuyingIds] = useState(() => new Set());
  const [shoppingError, setShoppingError] = useState(null);
  const [offlineLastUpdated, setOfflineLastUpdated] = useState(readShoppingCacheTimestamp);
  const [cacheWriteFailed, setCacheWriteFailed] = useState(false);
  const [cachedUserId, setCachedUserId] = useState(null);
  const pending = useOutboxPending(userId ?? cachedUserId);
  const pendingPurchases = pending.purchases;
  const [failedPurchases, setFailedPurchases] = useState([]);
  const shoppingDataRef = useRef(shoppingData);
  shoppingDataRef.current = shoppingData;
  // set when a request failed or a purchase was queued: the next successful list fetch then sends the queue
  const syncDueRef = useRef(false);

  const resolveUserId = async () => {
    if (userId !== null) return userId;
    const cached = await loadUser();
    return cached?.id ?? null;
  };

  /** Sends the outbox (purchases and other queued changes). Resolves to { synced, dropped, kept } or null. */
  const syncPendingPurchases = async () => {
    if (user?.offline || browserOffline()) return null;
    const id = await resolveUserId();
    if (id === null) return null;
    syncDueRef.current = false;
    const outbox = getOutbox();
    await outbox.migrateLegacy(outboxScope(id));
    const result = await outbox.flush(outboxScope(id), { force: true });
    const dropped = result.dropped.filter(isPurchaseEntry);
    if (dropped.length) {
      console.warn(`[PWA] ${dropped.length} vorgemerkte Käufe vom Server abgelehnt`);
      setFailedPurchases((prev) => [...prev, ...dropped]);
    }
    if (result.kept.length) syncDueRef.current = true;
    return { synced: result.synced, dropped: result.dropped, kept: result.kept };
  };

  // On mount and whenever App leaves its offline mode (that happens without a browser 'online' event)
  useEffect(() => {
    const dropped = discardLegacyQueue();
    if (dropped) console.warn(`[PWA] ${dropped} vorgemerkte Käufe ohne Benutzerzuordnung verworfen`);
    let active = true;
    resolveUserId().then((id) => {
      if (!active || id === null) return;
      if (userId === null) setCachedUserId(id);
      getOutbox().migrateLegacy(outboxScope(id));
    });
    if (!user?.offline) syncPendingPurchases();
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on a user or offline change
  }, [userId, user?.offline]);

  // bought volumes leave the list as soon as they are in the outbox (also those of a replay on another view)
  const pendingKey = [...pending.purchaseIds].sort((a, b) => a - b).join(',');
  useEffect(() => {
    if (!pending.purchaseIds.size) return;
    setShoppingData((prev) => withoutVolumes(prev, pending.purchaseIds));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- pendingKey stands for the set
  }, [pendingKey]);

  // a replay of queued changes (App, reconnect): the list and the shelf show the server state again
  useEffect(() => {
    const onSynced = () => {
      fetchShoppingList();
      fetchMangas();
    };
    window.addEventListener(OUTBOX_SYNCED_EVENT, onSynced);
    return () => window.removeEventListener(OUTBOX_SYNCED_EVENT, onSynced);
  });

  // "Rückgängig" after the list was left: the volumes are missing again, also while the server cannot be asked
  useEffect(() => {
    const onUndone = (event) => {
      const { volumeIds, list } = event.detail || {};
      setShoppingData((prev) => withVolumesBack(prev, list, volumeIds));
      fetchShoppingList();
      fetchMangas();
    };
    window.addEventListener(PURCHASE_UNDONE_EVENT, onUndone);
    return () => window.removeEventListener(PURCHASE_UNDONE_EVENT, onUndone);
  });

  /** `unreachable`: true (no answer) or SERVER_FAULT (the server answers with an error); both switch to the stored list. */
  const fallBackToCache = (unreachable) => {
    const cached = readShoppingCache();
    if (cached) setShoppingData((prev) => prev ?? cached);
    if (unreachable) {
      syncDueRef.current = true;
      setNetworkOffline(unreachable);
    }
  };

  const fetchShoppingList = async () => {
    const generation = getClearGeneration();
    setLoadingShopping(true);
    try {
      const id = await resolveUserId();
      const scope = shelfQuery(shelfRef.current, '&');
      const res = await apiFetch(`/api/shopping-list?include_others=1${scope}`);
      if (res.status === 404 && scope && shelfMissingRef.current) {
        shelfMissingRef.current();
        return;
      }
      if (!res.ok) {
        if (generation === getClearGeneration()) {
          setShoppingError(shoppingErrorKind(res.status));
          fallBackToCache(isServerFault(res.status) ? SERVER_FAULT : res.status >= 500);
        }
        return;
      }
      const data = await readJson(res);
      if (data === null) throw new Error(t(MESSAGES.notJson));
      if (generation !== getClearGeneration()) return; // logged out meanwhile: keep nothing of it
      await getOutbox().load();
      if (generation !== getClearGeneration()) return;
      const visible = withoutVolumes(data, pendingPurchaseIds(id));
      setShoppingError(null);
      setShoppingData(visible);
      setNetworkOffline(false);
      if (!scope) {
        const savedAt = writeShoppingCache(visible, generation);
        setCacheWriteFailed(!savedAt);
        if (savedAt) setOfflineLastUpdated(savedAt);
      }
      if (syncDueRef.current && getOutbox().count(outboxScope(id))) syncPendingPurchases();
    } catch (e) {
      console.warn('Network issue fetching shopping list, using offline cache:', e);
      if (generation === getClearGeneration()) {
        setShoppingError(shoppingErrorKind(null));
        fallBackToCache(true);
      }
    } finally {
      setLoadingShopping(false);
    }
  };

  const dropItem = (volumeId) => {
    const ids = new Set([volumeId]);
    setShoppingData((prev) => withoutVolumes(prev, ids));
    updateShoppingCache((cached) => withoutVolumes(cached, ids));
  };

  const markBought = (volumeId) => {
    dropItem(volumeId);
    haptic('success');
  };

  /**
   * Writes a sent or queued purchase into the stored copies (memory, offline detail, ISBN index) and fires
   * PURCHASE_RECORDED_EVENT. Call before markBought: the series is looked up on the list.
   */
  const recordPurchaseLocally = (volumeId, change, ownerId, queued, knownMangaId = null) => {
    const mangaId = mangaIdIn(shoppingDataRef.current, volumeId) ?? mangaIdIn(readShoppingCache(), volumeId) ?? knownMangaId;
    window.dispatchEvent(new CustomEvent(PURCHASE_RECORDED_EVENT, { detail: queued ? { volumeId, queued: true } : { volumeId } }));
    if (mangaId === null) return Promise.resolve(false);
    const me = user?.id !== undefined && user?.id !== null ? user : { id: ownerId };
    return applyChangeToCaches({ user: me, mangaId, change }).catch(() => false);
  };

  /**
   * Records the purchase as the user's ownership: 'ok', 'queued' (sent later) or 'failed' (user told why). With
   * { batch: true } nothing is alerted or refetched and the result is batchResult(); a 404 drops the volume.
   * `price`: what was really paid (own copy), else the volume's list price counts.
   * `mangaId` names the series of a volume that is not on the list (a scanned volume), so the stored copies follow too.
   * `onAnswer` gets the server's answer of a purchase that was sent (what an undo needs, utils/purchaseUndo.js).
   */
  const handleQuickBuy = async (volumeId, { batch = false, mangaId = null, targetUserId, price, onAnswer } = {}) => {
    const done = (status, error = '', httpStatus = null, code = null) => {
      if (!batch) {
        if (status === 'failed' && error) notify.error(error);
        return status;
      }
      return batchResult(status, error, httpStatus, code);
    };
    setBuyingIds((prev) => addId(prev, volumeId));
    try {
      const id = userId !== null ? userId : await resolveUserId();
      if (id === null) return done('failed', t(QUEUE_FAILED));
      const offline = Boolean(user?.offline) || browserOffline();
      const change = {
        kind: 'purchase',
        volumeId,
        value: true,
        purchase_date: localToday(),
        ...(targetUserId !== undefined ? { targetUserId } : {}),
        ...(price !== undefined ? { price } : {})
      };
      let result;
      try {
        result = await submitChange(change, { userId: id, offline });
      } catch (_) {
        return done('failed', t(QUEUE_FAILED));
      }
      const { status, res } = result;
      if (result.reason === 'storage') return done('failed', t(QUEUE_FAILED));
      if (status === 'queued' || status === 'auth') {
        syncDueRef.current = true;
        if (!offline && status === 'queued') setNetworkOffline(true);
        const recorded = recordPurchaseLocally(volumeId, change, id, true, mangaId);
        markBought(volumeId);
        if (status === 'auth' && !sessionEndAnnounced(res) && !batch) notify.info(t(SESSION_EXPIRED));
        await recorded;
        return done('queued');
      }
      if (status === 'sent' && res?.ok) {
        const recorded = recordPurchaseLocally(volumeId, change, id, false, mangaId);
        markBought(volumeId);
        await recorded;
        if (onAnswer) onAnswer(await readJson(res));
        if (!batch) {
          fetchMangas();
          fetchShoppingList();
        }
        return done('ok', '', res.status);
      }
      // 404: the volume no longer exists; other 4xx: the server refused the purchase
      if (res?.status === 404) dropItem(volumeId);
      const refused = res ? await errorOf(res) : { text: '', code: null };
      return done('failed', refused.text || t(BUY_FAILED), res?.status ?? null, refused.code);
    } finally {
      setBuyingIds((prev) => removeId(prev, volumeId));
    }
  };

  /**
   * Creates a scanned volume of a known series as owned by the user (`POST /api/volumes` with status Vorhanden and
   * today's purchase date). Needs the server: offline it fails instead of queuing. A 409 with `existing_id` (the volume
   * was created meanwhile) books that volume. Results as handleQuickBuy.
   */
  const handleAddBought = async ({ mangaId, volume }, { batch = false, owner_user_id } = {}) => {
    const done = (status, error = '', httpStatus = null, code = null) => {
      if (!batch) {
        if (status === 'failed' && error) notify.error(error);
        return status;
      }
      return batchResult(status, error, httpStatus, code);
    };
    if (user?.offline || browserOffline()) return done('failed', t(ADD_OFFLINE));
    let res;
    try {
      const body = { ...volume, manga_id: mangaId, status: 'Vorhanden', purchase_date: localToday() };
      if (owner_user_id !== undefined) body.owner_user_id = owner_user_id;
      res = await apiFetch('/api/volumes', {
        method: 'POST',
        // i18n-ignore: stored status value
        body
      });
    } catch (err) {
      return done('failed', err?.message || t(BUY_FAILED));
    }
    const data = await readJson(res);
    if (res.status === 409 && data?.existing_id) {
      return handleQuickBuy(data.existing_id, { batch, mangaId, ...(owner_user_id !== undefined ? { targetUserId: owner_user_id } : {}) });
    }
    if (!res.ok) return done('failed', serverText(data) || t(BUY_FAILED), res.status, data?.code || null);
    invalidateIsbnIndex();
    window.dispatchEvent(new CustomEvent(PURCHASE_RECORDED_EVENT, { detail: { volumeId: data?.id ?? null } }));
    haptic('success');
    if (!batch) {
      fetchMangas();
      fetchShoppingList();
    }
    return done('ok', '', res.status);
  };

  return {
    shoppingData, loadingShopping, shoppingPublisherFilter, setShoppingPublisherFilter,
    shoppingSearch, setShoppingSearch, buyingIds, shoppingError, offlineLastUpdated, cacheWriteFailed,
    pendingPurchases, failedPurchases, fetchShoppingList, handleQuickBuy, handleAddBought, syncPendingPurchases
  };
}
