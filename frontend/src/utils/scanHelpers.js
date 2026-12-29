// Pure helpers of the barcode scanner and shopping mode: ISBN handling, scan-list entries, classification of results.
import { getVolumeDisplayTitle } from './volumeHelpers.js';
import { formatDayMonth, formatTime } from './format.js';
import { createSearch, prepareQuery } from './search.js';
import { t } from '../i18n/index.js';
import { statusLabel } from './enumLabels.js';

/** History state key of /manga/:id: the id of a volume scanned on the dashboard, which the series page opens once. */
export const SCAN_VOLUME_STATE = 'scanVolume'; // i18n-ignore: history state key

/** Series name of a catalogue hit: the catalogue's series if known, else the book title (the DNB title is often just the volume title). */
export const scanSeriesTitle = (book) => String(book?.series || book?.title || '').trim();

const isOpenLibraryUrl = (url) => {
  try {
    const { hostname } = new URL(url);
    return hostname === 'openlibrary.org' || hostname.endsWith('.openlibrary.org');
  } catch (_) {
    return false;
  }
};

/** Type and notes of a scanned Schuber or special edition; {} for a regular volume. */
export const scannedVolumeKind = (book) => (book?.volume_type && book.volume_type !== 'volume'
  ? { type: book.volume_type, ...(book.edition ? { notes: book.edition } : {}) }
  : {});

/**
 * Prefill for "Neuen Manga anlegen" from an ISBN lookup (`/api/lookup/isbn`): series fields plus the scanned volume.
 * Open Library answers an unknown ISBN with a 1x1 placeholder unless `default=false` is set, so a missing cover 404s instead.
 */
export const buildScanPrefill = (book, isbn) => {
  const cover = book?.cover_url
    ? (isOpenLibraryUrl(book.cover_url) && !/default=/.test(book.cover_url) ? `${book.cover_url}?default=false` : book.cover_url)
    : '';
  return {
    form: {
      title: scanSeriesTitle(book),
      author: book?.author || '',
      publisher: book?.publisher || '',
      cover_image: cover,
      // what the ISBN says about the language (978-4 is Japanese); without it the account's default stays
      ...(book?.language ? { language: book.language } : {})
    },
    volume: {
      enabled: true,
      volume_number: book?.volume_number_known ? String(book.volume_number) : '',
      status: 'Vorhanden',
      isbn: isbn || '',
      price: book?.price != null ? String(book.price) : '',
      pages: book?.pages ? String(book.pages) : '',
      release_year: book?.release_year ? String(book.release_year) : '',
      publisher: book?.publisher || '',
      ...scannedVolumeKind(book)
    }
  };
};

/** Body for `POST /api/volumes` from the scanned-volume form of the add dialog. */
export const buildScanVolumePayload = (mangaId, vol) => ({
  manga_id: mangaId,
  volume_number: String(vol.volume_number).trim(),
  status: vol.status || 'Vorhanden', // i18n-ignore: stored status value
  isbn: vol.isbn || null,
  price: vol.price || null,
  pages: vol.pages || null,
  release_year: vol.release_year || null,
  publisher: vol.publisher || null,
  ...(vol.type ? { type: vol.type } : {}),
  ...(vol.notes ? { notes: vol.notes } : {})
});

/**
 * Total volumes to prefill from a catalogue hit. For a running series the catalogue only knows the volumes released so far
 * (a fresh Dragon Maid scan listed "1"), which would show "1/1 complete"; leave it open instead.
 */
export const prefillTotalVolumes = (item, previous = '') => {
  if (!item?.total_volumes) return previous;
  if (/laufend|ongoing|releasing/i.test(String(item.status || ''))) return previous;
  return String(item.total_volumes);
};

/** Stored statuses that mean "in the collection" ('Gelesen' is the legacy alias of 'Vorhanden'). */
// i18n
export const OWNED_STATUSES = ['Vorhanden', 'Gelesen'];

const isbnDigits = (value) => String(value || '').replace(/[^0-9X]/gi, '').toUpperCase();

const ean13CheckDigit = (twelve) => {
  const sum = [...twelve].reduce((acc, d, i) => acc + Number(d) * (i % 2 ? 3 : 1), 0);
  return String((10 - (sum % 10)) % 10);
};

const isValidIsbn10 = (d) => {
  if (!/^\d{9}[\dX]$/.test(d)) return false;
  const sum = [...d].reduce((acc, c, i) => acc + (c === 'X' ? 10 : Number(c)) * (10 - i), 0);
  return sum % 11 === 0;
};

/** Comparable ISBN: digits only, a valid ISBN-10 converted to its ISBN-13 (as the server normalises). */
export const toIsbn13 = (value) => {
  const d = isbnDigits(value);
  if (d.length === 10 && isValidIsbn10(d)) {
    const core = `978${d.slice(0, 9)}`;
    return core + ean13CheckDigit(core);
  }
  return d;
};

/** "Naruto Band 3", "Naruto Band 3 (Collectors Edition)": title plus the shared display name of the volume. */
const volumeLabel = (title, vol) => `${title || ''} ${vol?.display_title || getVolumeDisplayTitle(vol || {})}`.trim();

const itemTitle = (it) => it.manga_title ?? it.title ?? '';

const ownerNames = (owners) => (Array.isArray(owners) ? owners : [])
  .map((o) => (typeof o === 'string' ? o : o?.username))
  .filter(Boolean);

/**
 * Warning against a second purchase: the shelves (of the caller) where the same edition volume is owned or ordered,
 * from `owned_elsewhere` of the shopping list or the ISBN lookup. '' when there is none.
 */
export const elsewhereText = (list) => {
  const rows = Array.isArray(list) ? list : [];
  const place = (e) => (e.owners?.length ? `${e.shelf_name} (${e.owners.join(', ')})` : e.shelf_name);
  const owned = rows.filter((e) => e.status === 'owned').map(place);
  const ordered = rows.filter((e) => e.status === 'ordered').map(place);
  return [
    owned.length ? t('Schon vorhanden in: {places}', { places: owned.join(', ') }) : '',
    ordered.length ? t('Schon bestellt in: {places}', { places: ordered.join(', ') }) : ''
  ].filter(Boolean).join(' · ');
};

// i18n
const VIEWER_SHELF_TEXT = '{volume}: In diesem Regal bist du Leser und kannst hier nicht buchen';

/**
 * Shopping mode: turns an ISBN lookup answer into a scan-list entry. kind: buy (on the list, `itemId` to tick off),
 * owned, partner (only other users own it), claim/add (bookable), check (series known, volume unclear or not bookable),
 * new (series missing), unknown. A volume of the list in a shelf the caller only reads is 'check' too. `readOnlySeries` (a Set of series ids in shelves where the caller is a viewer) or
 * `matched_manga.can_edit === false` keeps claim and add out: the server refuses those writes.
 */
export const classifyShopScan = (isbn, data, shoppingItems = [], { readOnlySeries = null } = {}) => {
  const clean = isbnDigits(isbn);
  const key = toIsbn13(clean);
  const fromList = shoppingItems.find((it) => isbnDigits(it.isbn) && toIsbn13(it.isbn) === key);
  const entry = (kind, label, extra = {}) => ({ isbn: clean, kind, label, ...extra });
  const elsewhere = (list) => (Array.isArray(list) && list.length ? { elsewhere: list } : {});
  const buyEntry = (it) => (it.can_edit === false ? entry('check', t(VIEWER_SHELF_TEXT, { volume: volumeLabel(itemTitle(it), it) })) : entry('buy', volumeLabel(itemTitle(it), it), {
    itemId: it.id, price: it.price ?? null, currency: it.currency ?? null, ...elsewhere(it.owned_elsewhere ?? data?.matched_volume?.owned_elsewhere)
  }));
  if (fromList) return buyEntry(fromList);

  const book = data?.book;
  const name = scanSeriesTitle(book) || t('Unbekannt');
  const mv = data?.matched_volume;
  if (!data?.found) return entry('unknown', clean);
  const seriesTitle = data.matched_manga?.title || name;
  if (mv && OWNED_STATUSES.includes(mv.status)) {
    // owned_by_me is missing in older answers: then the shared status decides as before
    if (mv.owned_by_me === false) {
      const names = ownerNames(mv.owners);
      return entry('partner', t('{volume}: bei {owners} vorhanden', { volume: volumeLabel(seriesTitle, mv), owners: names.length ? names.join(', ') : t('anderen') }));
    }
    return entry('owned', volumeLabel(seriesTitle, mv));
  }
  const onList = mv && shoppingItems.find((it) => it.id === mv.id);
  if (onList) return buyEntry(onList);
  if (data.matched_manga && book?.volume_number_known === false && !mv) {
    return entry('check', t('{series}: Bandnummer im Katalog unbekannt, bitte selbst prüfen', { series: data.matched_manga.title }));
  }
  const scanned = { volume_number: book?.volume_number, ...scannedVolumeKind(book) };
  const manga = data.matched_manga;
  const currency = manga?.currency ?? null;
  const viewerOnly = Boolean(manga) && (manga.can_edit === false || Boolean(readOnlySeries?.has(manga.id)));
  if (viewerOnly && (mv || book?.volume_number)) {
    return entry('check', t(VIEWER_SHELF_TEXT, { volume: volumeLabel(manga.title, mv || scanned) }));
  }
  if (manga && mv) {
    // stored but not on the list (ordered, announced, or missing in a paused series): booking adds the user as owner
    return entry('claim', t('{volume} (Status {status})', { volume: volumeLabel(manga.title, mv), status: statusLabel(mv.status) }), {
      volumeId: mv.id, mangaId: manga.id ?? mv.manga_id ?? null, price: mv.price ?? null, currency, ...elsewhere(mv.owned_elsewhere)
    });
  }
  if (manga && book?.volume_number) {
    // a known series without this volume: booking creates it as owned; a catalogue price is in euros
    const euro = !currency || currency === 'EUR';
    return entry('add', t('{volume}: fehlt noch und steht nicht auf der Einkaufsliste', { volume: volumeLabel(manga.title, scanned) }), {
      mangaId: manga.id ?? null,
      price: euro ? book.price ?? null : null,
      currency,
      volume: {
        volume_number: String(book.volume_number),
        isbn: key || null,
        price: euro ? book.price ?? null : null,
        pages: book.pages || null,
        release_year: book.release_year || null,
        ...scannedVolumeKind(book)
      }
    });
  }
  if (manga) return entry('check', t('{series}: Bandnummer im Katalog unbekannt, bitte selbst prüfen', { series: manga.title }));
  if (data.matched_candidates?.length === 1) {
    return entry('check', t('{name}: vielleicht „{series}“, bitte prüfen', { name, series: data.matched_candidates[0].title }));
  }
  if (data.matched_candidates?.length > 0) {
    return entry('check', t('{name} passt zu mehreren Reihen ({candidates})', { name, candidates: data.matched_candidates.map((c) => c.title).join(', ') }));
  }
  return entry('new', t('{name}: Reihe noch nicht in der Sammlung', { name }));
};

/**
 * ISBN index over the offline copy (series details with their volumes, as stored by offlineStore):
 * Map of ISBN-13 to { manga: {id, title}, volume }. Accepts an array or an id-keyed object of details.
 */
export const buildIsbnIndex = (details) => {
  const index = new Map();
  const list = Array.isArray(details) ? details : Object.values(details || {});
  for (const detail of list) {
    if (!detail || !Array.isArray(detail.volumes)) continue;
    const manga = { id: detail.id, title: detail.title };
    for (const volume of detail.volumes) {
      const key = toIsbn13(volume?.isbn);
      if (key && !index.has(key)) index.set(key, { manga, volume });
    }
  }
  return index;
};

/**
 * Compact ISBN index over series details: { titles: { mangaId: title }, entries: [[isbn13, mangaId, volumeId,
 * display title, status, owned_by_me (1/0/null), owner names]] }. The first volume with an ISBN wins.
 */
export function buildIsbnIndexRecord(details) {
  const titles = {};
  const entries = [];
  const seen = new Set();
  for (const detail of Array.isArray(details) ? details : Object.values(details || {})) {
    if (!detail || !Array.isArray(detail.volumes)) continue;
    for (const volume of detail.volumes) {
      const key = toIsbn13(volume?.isbn);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      titles[detail.id] = detail.title ?? '';
      const owners = (Array.isArray(volume.owners) ? volume.owners : []).map((o) => o?.username).filter(Boolean);
      const mine = typeof volume.owned_by_me === 'boolean' ? Number(volume.owned_by_me) : null;
      entries.push([key, detail.id, volume.id, getVolumeDisplayTitle(volume), volume.status ?? null, mine, owners]);
    }
  }
  return { titles, entries };
}

export const findVolumeByIsbn = (index, isbn) => {
  const key = toIsbn13(isbn);
  return (key && index?.get(key)) || null;
};

/**
 * Scan result for a volume of the offline copy ({ manga, volume }). Always provisional (`offline: true`, note in the
 * label) so the server's answer replaces it and it is not bookable before (isBookable).
 */
export const classifyLocalHit = (isbn, hit, shoppingItems = [], { note, source = 'offline', readOnlySeries = null } = {}) => {
  const clean = isbnDigits(isbn);
  const result = classifyShopScan(clean, { found: true, matched_manga: hit.manga, matched_volume: hit.volume, book: {} }, shoppingItems, { readOnlySeries });
  const shownNote = note === undefined ? t('offline geprüft') : note;
  return { ...result, label: `${result.label} (${shownNote})`, offline: true, source };
};

/**
 * Kinds the basket books: `buy` (on the shopping list), `claim` (a stored volume that is not on the list) and `add`
 * (a volume of a known series that is not stored yet; created as owned when booked).
 */
export const BOOKABLE_KINDS = ['buy', 'claim', 'add'];

/** An entry that may be booked now: not done or booking, and not a provisional answer of the offline copy. */
export const isBookable = (entry) => BOOKABLE_KINDS.includes(entry.kind) && !entry.done && !entry.booking && !entry.offline;

/** Price total of the bookable entries per currency, euro first: [{ currency, total }]; entries without a price are left out. */
export const basketTotals = (entries) => {
  const sums = new Map();
  for (const e of entries || []) {
    const price = Number(e?.price);
    if (!isBookable(e) || e.price === null || e.price === undefined || e.price === '' || !Number.isFinite(price)) continue;
    const currency = e.currency || 'EUR';
    sums.set(currency, (sums.get(currency) || 0) + price);
  }
  return [...sums].map(([currency, total]) => ({ currency, total: Math.round(total * 100) / 100 }))
    .sort((a, b) => (a.currency === 'EUR' ? -1 : b.currency === 'EUR' ? 1 : a.currency.localeCompare(b.currency)));
};

/** Label note of a scan answered from the offline copy before asking the server. */
export const localSourceNote = (age) => (age ? t('Stand Offline-Kopie {age}', { age }) : t('Stand Offline-Kopie'));

/** Scan result without the server: shopping list first, then the offline copy; a miss is `offline` (not checked). */
export const classifyShopScanOffline = (isbn, index, shoppingItems = [], { readOnlySeries = null } = {}) => {
  const clean = isbnDigits(isbn);
  const listed = classifyShopScan(clean, { found: false }, shoppingItems);
  if (listed.kind === 'buy') return listed;
  const hit = index instanceof Map ? findVolumeByIsbn(index, clean) : index;
  if (!hit) return { isbn: clean, kind: 'offline', label: t('{clean} – offline, nicht geprüft', { clean }), offline: true };
  return classifyLocalHit(clean, hit, shoppingItems, { readOnlySeries });
};

/** How a failed ISBN lookup is handled: `offline` (check locally, can be re-scanned), `auth` or `error` (show the message). */
export const lookupFailureKind = (status) => {
  if (status === 401) return 'auth';
  if (status >= 500 || status === 408 || status === 429) return 'offline';
  return 'error';
};

const REPLACEABLE_KINDS = new Set(['unknown', 'offline']);
const isReplaceable = (e) => REPLACEABLE_KINDS.has(e.kind) || Boolean(e.offline);

/** False while the ISBN is in the list with a usable result or a running lookup (no second lookup). */
export const canStartLookup = (list, isbn) => {
  const existing = list.find((e) => e.isbn === isbn);
  return !existing || (!existing.done && !existing.booking && isReplaceable(existing));
};

/**
 * Adds a scan result to the list (newest first). A result for an ISBN already in the list replaces a `pending`
 * placeholder or an unchecked/offline entry in place; booked or booking entries and other results stay.
 */
export const mergeScanEntry = (list, entry) => {
  const i = list.findIndex((e) => e.isbn === entry.isbn);
  if (i === -1) return [entry, ...list];
  const old = list[i];
  if (old.done || old.booking) return list;
  const replace = old.kind === 'pending' ? entry.kind !== 'pending' : isReplaceable(old) && (entry.kind !== old.kind || !entry.offline);
  if (!replace) return list;
  const next = list.slice();
  next[i] = entry;
  return next;
};

export const removeScanEntry = (list, isbn) => list.filter((e) => e.isbn !== isbn);

/** Outcome of handleQuickBuy: a plain 'ok' | 'queued' | 'failed', or { status, error, httpStatus, code? } in batch mode. */
export const normalizeBuyOutcome = (outcome) => {
  if (outcome && typeof outcome === 'object') {
    const status = ['ok', 'queued'].includes(outcome.status) ? outcome.status : 'failed';
    return { status, error: outcome.error || '', httpStatus: outcome.httpStatus ?? null, code: outcome.code || null, batch: true };
  }
  return { status: ['ok', 'queued'].includes(outcome) ? outcome : 'failed', error: '', httpStatus: null, batch: false };
};

/**
 * Stop a batch after this result? After a session error, a 403 for the account (READ_ONLY, or no code from an older
 * server) and any failure of a hook that alerts itself; a 403 FORBIDDEN of one shelf only skips that entry.
 */
export const shouldStopBooking = (result) => result.status === 'failed'
  && (!result.batch || result.httpStatus === 401 || (result.httpStatus === 403 && result.code !== 'FORBIDDEN'));

/** Applies booking results ({ isbn, status, error, httpStatus }) to the scan list: only successes and queued buys become done. */
export const applyBookingResults = (list, results) => {
  const byIsbn = new Map(results.map((r) => [r.isbn, r]));
  return list.map((e) => {
    const r = byIsbn.get(e.isbn);
    if (!r) return e;
    const { booking: _booking, error: _error, failed: _failed, queued: _queued, ...rest } = e;
    if (r.status === 'ok') return { ...rest, done: true };
    if (r.status === 'queued') return { ...rest, done: true, queued: true };
    if (r.httpStatus === 404) return { ...rest, done: true, gone: true };
    return { ...rest, failed: true, error: r.error || t('nicht gebucht') };
  });
};

export const markScanBooking = (list, isbns) => {
  const set = new Set(isbns);
  return list.map((e) => (set.has(e.isbn) ? { ...e, booking: true } : e));
};

/** One line for the end of a batch booking, or '' when everything went through. */
export const bookingSummary = (results, total) => {
  const ok = results.filter((r) => r.status === 'ok').length;
  const queued = results.filter((r) => r.status === 'queued').length;
  const failed = results.filter((r) => r.status === 'failed' && r.httpStatus !== 404);
  const gone = results.filter((r) => r.httpStatus === 404 && r.status === 'failed').length;
  const skipped = total - results.length;
  if (!failed.length && !skipped && !gone) return '';
  const parts = [t('{booked} von {total} gebucht', { booked: ok + queued, total })];
  if (queued) parts.push(t('{queued} vorgemerkt', { queued }));
  if (gone) parts.push(t('{gone} nicht mehr auf der Liste', { gone }));
  if (skipped) parts.push(t('{skipped} nicht versucht', { skipped }));
  const errors = [...new Set(failed.map((r) => r.error).filter(Boolean))];
  const summary = parts.join(', ');
  return errors.length ? t('{summary}. Fehler: {errors}', { summary, errors: errors.join('; ') }) : summary;
};

// localStorage: iOS may kill a backgrounded home-screen app (e.g. while the camera takes a photo), which ends a sessionStorage
export const SCAN_LIST_KEY = 'mangashelf_shop_session';
export const SCAN_LIST_TTL_MS = 12 * 60 * 60 * 1000;

/** Scan list of this store visit; [] when missing, broken, too old or from another user. */
export const loadScanList = (storage, { userId = null, now = Date.now() } = {}) => {
  try {
    const raw = storage?.getItem(SCAN_LIST_KEY);
    if (!raw) return [];
    const saved = JSON.parse(raw);
    if (!saved || !Array.isArray(saved.entries) || typeof saved.savedAt !== 'number') return [];
    if (now - saved.savedAt > SCAN_LIST_TTL_MS) return [];
    if (userId != null && saved.userId != null && String(saved.userId) !== String(userId)) return [];
    return saved.entries
      .filter((e) => e && typeof e.isbn === 'string' && typeof e.kind === 'string')
      .map(({ booking: _booking, ...e }) => (e.kind === 'pending'
        ? { isbn: e.isbn, kind: 'offline', label: t('{isbn} – nicht geprüft', { isbn: e.isbn }), offline: true }
        : e));
  } catch (_) {
    return [];
  }
};

/** Persists the scan list; an empty list removes the key. Resolves false when the storage is unavailable. */
export const saveScanList = (storage, entries, { userId = null, now = Date.now() } = {}) => {
  try {
    if (!storage) return false;
    if (!entries.length) storage.removeItem(SCAN_LIST_KEY);
    else storage.setItem(SCAN_LIST_KEY, JSON.stringify({ savedAt: now, userId, entries }));
    return true;
  } catch (_) {
    return false;
  }
};

/** Drops open 'buy' entries whose volume is no longer on the shopping list (bought elsewhere or removed). */
export const reconcileScanList = (list, items) => {
  if (!Array.isArray(items)) return list;
  const ids = new Set(items.map((it) => it.id));
  const next = list.filter((e) => e.kind !== 'buy' || e.done || e.booking || ids.has(e.itemId));
  return next.length === list.length ? list : next;
};

// Chip key as the server builds it (services/radar.js: normalised publisher or 'Unbekannt')
const publisherKey = (publisher, normalizePubName) => {
  const raw = String(publisher || '');
  // i18n-ignore: stored publisher value, compared as data
  return ((normalizePubName ? normalizePubName(raw) : raw.trim()) || 'Unbekannt').toLowerCase();
};

const shoppingSearch = createSearch((item) => ({
  primary: [item.manga_title, getVolumeDisplayTitle(item)],
  secondary: [item.volume_number, item.effective_publisher]
}));

/** Shopping items matching the publisher chip and the search, optionally sorted by priority (never sorts in place). */
export const filterShoppingItems = (items, { search = '', publisherFilter = 'ALL', normalizePubName, prioritySort = false } = {}) => {
  const query = prepareQuery(search);
  const pub = String(publisherFilter || 'ALL').toLowerCase();
  const filtered = (items || []).filter((item) => {
    const matchPub = publisherFilter === 'ALL' || publisherKey(item.effective_publisher || '', normalizePubName) === pub;
    return matchPub && (!query || shoppingSearch.matches(item, query));
  });
  return prioritySort ? filtered.sort((a, b) => (b.priority || 0) - (a.priority || 0)) : filtered;
};

/** Publisher chips counted from the items currently on the list; chips without items disappear. */
export const recountPublishers = (data, normalizePubName) => {
  const publishers = Array.isArray(data?.publishers) ? data.publishers : [];
  const counts = new Map();
  for (const item of data?.items || []) {
    const key = publisherKey(item.effective_publisher, normalizePubName);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return publishers
    .map((p) => ({ ...p, count: counts.get(String(p.publisher || '').toLowerCase()) || 0 }))
    .filter((p) => p.count > 0);
};

/** The chip filter to apply: 'ALL' once the selected publisher has no chip any more. */
export const resolvePublisherFilter = (filter, publishers) => {
  if (!filter || filter === 'ALL') return 'ALL';
  const wanted = String(filter).toLowerCase();
  return (publishers || []).some((p) => String(p.publisher || '').toLowerCase() === wanted) ? filter : 'ALL';
};

/** "heute, 14:05 Uhr" or "03.10., 14:05 Uhr" (with the year when it differs) for the cache age. */
export const formatShoppingStand = (timestamp, now = new Date()) => {
  const d = new Date(timestamp);
  if (!timestamp || Number.isNaN(d.getTime())) return '';
  const time = formatTime(d);
  const today = new Date(now);
  if (d.toDateString() === today.toDateString()) return t('heute, {time} Uhr', { time });
  return t('{day}, {time} Uhr', { day: formatDayMonth(d, today), time });
};

/** Live camera scanning needs a secure context (HTTPS, localhost, the app shells) with getUserMedia. */
export const liveScanSupported = (win = typeof window === 'undefined' ? null : window) => Boolean(
  win?.isSecureContext && typeof win.navigator?.mediaDevices?.getUserMedia === 'function'
);

const ISBN_BARCODE = /^97[89]\d{10}$/;
export const isIsbnBarcode = (value) => ISBN_BARCODE.test(String(value || ''));

const isValidIsbn13 = (d) => /^\d{13}$/.test(d) && ean13CheckDigit(d.slice(0, 12)) === d[12];

/** ISBN-13 of a typed ISBN-13/10 with a valid check digit (hyphens and spaces allowed), else ''. */
export const typedIsbn = (value) => {
  const digits = isbnDigits(value);
  if (isValidIsbn13(digits) && isIsbnBarcode(digits)) return digits;
  return isValidIsbn10(digits) ? toIsbn13(digits) : '';
};

/**
 * What another app shared to MangaShelf (share target ?share_text=&share_url=): { isbn } for the first ISBN-13/10 with
 * a valid check digit, { mpUrl } for a manga-passion.de link, else null.
 */
export const parseSharedScan = ({ text = '', url = '' } = {}) => {
  const all = `${text || ''} ${url || ''}`;
  const mp = all.match(/https?:\/\/(?:www\.)?manga-passion\.de\/[^\s"'<>]+/i);
  // plain or hyphenated tokens first, then digit groups separated by spaces
  const candidates = [...all.split(/[^\dXx-]+/), ...(all.match(/\d[\d\s-]{8,20}[\dXx]/g) || [])];
  for (const candidate of candidates) {
    const digits = isbnDigits(candidate);
    if (digits.length === 13 && isValidIsbn13(digits)) return { isbn: digits };
    if (digits.length === 10 && isValidIsbn10(digits)) return { isbn: toIsbn13(digits) };
  }
  return mp ? { mpUrl: mp[0] } : null;
};

/** Best barcode of a BarcodeDetector result: the 978/979 EAN-13, then any EAN-13, EAN-8/UPC, then the first one. */
export const pickIsbnBarcode = (barcodes) => {
  const list = (Array.isArray(barcodes) ? barcodes : []).filter((b) => b && b.rawValue);
  const hit = list.find((b) => isIsbnBarcode(b.rawValue))
    ?? list.find((b) => b.format === 'ean_13')
    ?? list.find((b) => ['ean_8', 'upc_a', 'upc_e'].includes(b.format))
    ?? list[0];
  return hit ? hit.rawValue : null;
};

/** Canvas size for decoding: at most `maxDim` on the longer side, never upscaled. */
export const computeScaledSize = (width, height, maxDim) => {
  const w = Math.max(1, Math.round(Number(width) || 1));
  const h = Math.max(1, Math.round(Number(height) || 1));
  const scale = Math.min(1, maxDim / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
};
