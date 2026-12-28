// "Mehrere Bände scannen": pure helpers of the scan list (components/scan, hooks/useStackScan.js). An entry keeps what was
// scanned and what the lookup answered; what happens to it (classifyStack) follows from the entry and the choices for the
// whole list, so changing "Für wen?" sorts the list anew. Nothing is stored before POST /api/scans/commit.
import { FOR_ME, FOR_NOBODY, getVolumeDisplayTitle, normalizePubName, ownerBody } from './volumeHelpers.js';
import { buildScanPrefill, elsewhereText, OWNED_STATUSES, scannedVolumeKind, scanSeriesTitle, toIsbn13 } from './scanHelpers.js';
import { editionLanguage, getDefaultLanguage } from './editions.js';
import { foldText } from './search.js';
import { localToday } from './shoppingQueue.js';

export const MAX_STACK = 200;

export const DEFAULT_STACK_OPTIONS = { who: FOR_ME, dated: true, shelfId: '' };

const pick = (obj, keys) => (obj ? Object.fromEntries(keys.filter((key) => obj[key] !== undefined).map((key) => [key, obj[key]])) : null);

/** What the list needs of a lookup answer (it is kept in localStorage). */
export const slimLookup = (data) => (data?.found ? {
  found: true,
  book: pick(data.book, ['title', 'series', 'volume_number', 'volume_number_known', 'volume_type', 'edition', 'author', 'publisher', 'price', 'pages', 'release_year', 'cover_url', 'language', 'format']) || {},
  matched_manga: pick(data.matched_manga, ['id', 'title', 'cover_image', 'currency', 'can_edit']),
  matched_volume: pick(data.matched_volume, ['id', 'volume_number', 'type', 'notes', 'status', 'price', 'cover_image', 'owned_by_me', 'owners', 'owned_elsewhere']),
  candidates: (data.matched_candidates || []).map((c) => pick(c, ['id', 'title']))
} : { found: false });

/** Comparable volume number: "05" and "5" are the same volume. */
export const numberKey = (value) => {
  const text = String(value ?? '').trim().toLowerCase().replace(/^band\s+/, '');
  return /^\d+([.,]\d+)?$/.test(text) ? String(Number(text.replace(',', '.'))) : text;
};

/** The scanned book with the number typed by hand: "30" for a box "26-30" is a regular volume, all else keeps its type. */
export const withTypedNumber = (book, number) => {
  const plain = (value) => /^\d+$/.test(String(value ?? '').trim());
  const { volume_type: type, edition, ...rest } = book || {};
  const kept = type === 'schuber' && plain(number) && !(book.volume_number_known && plain(book.volume_number)) ? {} : { volume_type: type, edition };
  return { ...rest, ...kept, volume_number: String(number).trim(), volume_number_known: true };
};

const nameOf = (owner) => (typeof owner === 'string' ? owner : owner?.username);

/** Whose copy the chosen person would get twice: 'mine', 'household' (nobody named), 'partner' (somebody else), or 'free'. */
function ownership(volume, who, people) {
  if (!OWNED_STATUSES.includes(volume.status)) return 'free';
  const owners = (Array.isArray(volume.owners) ? volume.owners : []).map(nameOf).filter(Boolean);
  if (who === FOR_NOBODY) return owners.length ? 'partner' : 'household';
  if (who === FOR_ME) {
    // owned_by_me is missing in older answers: then the shared status decides
    if (volume.owned_by_me !== false) return 'mine';
  } else {
    const person = (people || []).find((p) => String(p.user_id ?? p.id) === String(who));
    if (person && owners.includes(person.username)) return 'mine';
  }
  return owners.length ? 'partner' : 'household';
}

const priceValue = (value) => {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const n = Number(String(value).trim().replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? n : null;
};

/** A typed price as the list keeps it: '' (none), the number as text, or null when it is no price. */
export const readPriceInput = (text) => {
  const value = String(text ?? '').replace(/€/g, '').trim();
  if (!value) return '';
  return /^\d{1,6}([.,]\d{1,2})?$/.test(value) ? value.replace(',', '.') : null;
};

/**
 * What saving would do with one entry. `kind`: pending, offline (not checked), unknown (not in the catalogues), check
 * (series or number open), blocked (the caller only reads that shelf), mine / household / partner (there already), buy (a
 * stored volume becomes owned), add (new in a known series), new (new series). `ready`: it will be saved.
 */
export function classifyStack(entry, { who = FOR_ME, people = null, readOnlySeries = null } = {}) {
  const base = { entry, isbn: entry.isbn, title: '', number: '', cover: [], price: null, currency: 'EUR', ready: false, who: entry.who ?? who };
  if (entry.state !== 'done') return { ...base, kind: entry.state === 'offline' ? 'offline' : 'pending' };
  const data = entry.data || {};
  if (!data.found) return { ...base, kind: 'unknown' };

  const { book = {}, matched_manga: manga, matched_volume: volume } = data;
  const currency = manga?.currency || 'EUR';
  const typed = entry.price !== undefined;
  // a catalogue price is in euros
  const listed = priceValue(volume?.price) ?? (currency === 'EUR' ? priceValue(book.price) : null);
  const info = {
    ...base,
    title: manga?.title || entry.seriesTitle || scanSeriesTitle(book),
    number: volume ? getVolumeDisplayTitle(volume) : (book.volume_number_known && book.volume_number ? getVolumeDisplayTitle({ volume_number: String(book.volume_number), ...scannedVolumeKind(book) }) : ''),
    cover: [volume?.cover_image, buildScanPrefill(book, entry.isbn).form.cover_image, manga?.cover_image].filter(Boolean),
    price: typed ? priceValue(entry.price) : listed,
    currency,
    elsewhere: elsewhereText(volume?.owned_elsewhere)
  };
  if (manga && (manga.can_edit === false || readOnlySeries?.has(manga.id))) return { ...info, kind: 'blocked' };
  if (volume) {
    const target = `v:${volume.id}`;
    const state = ownership(volume, info.who, people);
    const owners = (volume.owners || []).map(nameOf).filter(Boolean);
    if (state === 'mine') return { ...info, target, kind: 'mine', ready: Boolean(entry.copy), copy: Boolean(entry.copy) };
    if (state === 'household') return { ...info, target, kind: 'household' };
    if (state === 'partner') return { ...info, target, owners, kind: 'partner', ready: info.who !== FOR_NOBODY && Boolean(entry.alsoMine) };
    return { ...info, target, kind: 'buy', status: volume.status, ready: true };
  }
  if (!info.number || (!manga && data.candidates?.length)) return { ...info, kind: 'check', candidates: data.candidates || [] };
  if (!info.title) return { ...info, kind: 'unknown' };
  const { type } = scannedVolumeKind(book);
  const number = `${type ? `${type}:` : ''}${numberKey(book.volume_number)}`;
  if (manga) return { ...info, target: `m:${manga.id}:${number}`, kind: 'add', ready: true };
  // the German and the Japanese edition of a title are two series
  const seriesKey = `${foldText(info.title)}${book.language && book.language !== getDefaultLanguage() ? `|${book.language}` : ''}`;
  return { ...info, seriesKey, target: `s:${seriesKey}:${number}`, kind: 'new', ready: true };
}

/** The whole list, newest first. A second barcode of the same volume (two printings) is 'double' and not saved twice. */
export function classifyList(entries, options) {
  const seen = new Set();
  return entries.map((entry) => classifyStack(entry, options)).reverse().map((item) => {
    if (!item.target || !seen.has(item.target)) {
      if (item.target) seen.add(item.target);
      return item;
    }
    return { ...item, kind: 'double', ready: false };
  }).reverse();
}

/** Kinds that need the person: a barcode without a volume, or a refused one. */
export const OPEN_KINDS = ['unknown', 'check', 'offline'];
export const isOpenKind = (item) => OPEN_KINDS.includes(item.kind) || Boolean(item.entry.error);

/** The series name the catalogue gave a scanned book, also after a person named another one. */
export const catalogTitle = (entry) => entry.catalogName || scanSeriesTitle(entry.data?.book) || '';

/** The series a book may belong to: what the scan found; after an answer still the same ones, so it can be changed. */
export const seriesChoices = (data) => {
  if (data?.candidates?.length) return data.candidates;
  if (data?.choices?.length) return data.choices;
  return data?.matched_manga ? [data.matched_manga] : [];
};

const hasOpenSeries = (item) => item.kind === 'check' && Boolean(item.candidates?.length && item.number);

/** The other entries with the same open question: same series in the catalogue, only the volume differs. */
export const openSiblings = (items, item) => (item.kind === 'check' && item.candidates?.length
  ? items.filter((x) => x.isbn !== item.isbn && hasOpenSeries(x) && foldText(catalogTitle(x.entry)) === foldText(catalogTitle(item.entry)))
  : []);

/**
 * What a person already said about this book, as `resolve` of useStackScan.js takes it: about the entry itself (it is
 * looked up again after a lost connection) or, when the lookup is not sure, about another volume of the same book series.
 */
export function earlierAnswer(entries, isbn, lookup) {
  const own = entries.find((e) => e.isbn === isbn)?.answer;
  if (own) return lookup.matched_volume ? null : own; // stored with this ISBN by now
  const { book, candidates, matched_manga: manga } = lookup;
  if (manga || !candidates?.length || !book?.volume_number_known) return null;
  const name = foldText(scanSeriesTitle(book));
  const answered = entries.find((e) => e.answer && !e.answer.single && e.isbn !== isbn && foldText(catalogTitle(e)) === name);
  return answered ? { ...answered.answer, number: String(book.volume_number) } : null;
}

/** Series of the collection with this title; webtoons have no ISBN. */
export const seriesNamed = (mangas, title) => (foldText(title) ? mangas.filter((m) => m.format !== 'webtoon' && foldText(m.title) === foldText(title)) : []);

/**
 * The series that already has the name of a new one, or null. Saving would put the volumes into it: same title, shelf
 * (`shelfId`, where new series go) and language (core/handlers/scans.js, seriesOf).
 */
export const takenSeries = (mangas, title, { shelfId, language }) => seriesNamed(mangas, title)
  .find((m) => String(m.shelf_id ?? shelfId) === String(shelfId) && (!language || editionLanguage(m) === language)) || null;

/** Other names for a new series whose own name is taken: only what the catalogue supports. */
export function freeSeriesNames(title, taken, book) {
  const names = [];
  if (book?.format !== 'comic' && !/light novel|roman\b/i.test(title)) names.push(`${title} – Light Novel`); // as Manga Passion names them
  const house = normalizePubName(book?.publisher || '');
  if (house && house !== normalizePubName(taken.publisher || '')) names.push(`${title} (${house})`);
  return names;
}

/** Sum of the ready volumes per currency, euro first. */
export function stackTotals(items) {
  const sums = new Map();
  for (const item of items) {
    if (item.ready && item.price !== null) sums.set(item.currency, (sums.get(item.currency) || 0) + item.price);
  }
  return [...sums].map(([currency, total]) => ({ currency, total: Math.round(total * 100) / 100 }))
    .sort((a, b) => (a.currency === 'EUR' ? -1 : b.currency === 'EUR' ? 1 : a.currency.localeCompare(b.currency)));
}

const without = (obj) => Object.fromEntries(Object.entries(obj).filter(([, value]) => value !== null && value !== undefined && value !== ''));

/** The fields of a new series: the matching Manga Passion or AniList hit if there is one, else what the ISBN catalogue knows. */
export function newSeriesFields(item, hitForm) {
  const { form } = buildScanPrefill(item.entry.data.book, item.isbn);
  const { total_volumes: total, ...hit } = hitForm || {};
  // the publisher printed in the scanned volume wins; the cover of the hit is the series', the catalogue's one volume's
  return without({
    ...without(form), ...without(pick(hit, ['alt_title', 'author', 'publisher', 'language', 'status', 'tags', 'description', 'cover_image', 'manga_passion_id', 'work_key'])),
    total_volumes: total ? Number(total) || null : null, title: item.title, ...(form.publisher ? { publisher: form.publisher } : {}),
    ...(form.language ? { language: form.language } : {})
  });
}

/** Body of POST /api/scans/commit for the ready entries (oldest first) and the entries in the order of its items. */
export function buildCommit(items, options, { seriesHits = new Map(), userId = null, today = localToday() } = {}) {
  const ready = items.filter((item) => item.ready).reverse();
  const series = new Map();
  for (const item of ready) {
    if (item.kind === 'new' && !series.has(item.seriesKey)) {
      series.set(item.seriesKey, { key: item.seriesKey, ...newSeriesFields(item, seriesHits.get(item.seriesKey)) });
    }
  }
  const rows = ready.map((item) => {
    const { entry } = item;
    const { book = {}, matched_manga: manga, matched_volume: volume } = entry.data;
    // an own "Für mich" next to another choice for the list has to be named: absent would take the list's
    const own = entry.who === undefined || entry.who === options.who ? {} : entry.who === FOR_ME ? { owner_user_id: userId } : ownerBody(entry.who);
    const isbn = toIsbn13(entry.isbn);
    const row = { isbn, ...own, ...(entry.manual ? { save_isbn: true } : {}) };
    if (volume) {
      const priced = entry.price !== undefined || priceValue(volume.price) === null;
      return { ...row, volume_id: volume.id, ...(priced ? without({ price: item.price }) : {}), ...(item.copy ? { copy: true } : {}) };
    }
    return {
      ...row, ...(manga ? { manga_id: manga.id } : { series_key: item.seriesKey }), volume_number: String(book.volume_number), ...scannedVolumeKind(book),
      ...without({ price: item.price, pages: book.pages, release_year: book.release_year, publisher: book.publisher })
    };
  });
  const body = {
    items: rows, purchase_date: options.dated ? today : null, ...ownerBody(options.who),
    ...(series.size ? { series: [...series.values()], ...(options.shelfId ? { shelf_id: Number(options.shelfId) } : {}) } : {})
  };
  return { body, entries: ready.map((item) => item.entry) };
}

// localStorage for the reason named at SCAN_LIST_KEY (scanHelpers.js); an unsaved list waits a week, a stack takes a while
const STACK_KEY = 'mangashelf_stack_scan';
export const STACK_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** { entries, options } of the list this account has not saved yet; empty when missing, broken, too old or another user's. */
export function loadStack(storage, { userId = null, now = Date.now() } = {}) {
  const empty = { entries: [], options: DEFAULT_STACK_OPTIONS };
  try {
    const saved = JSON.parse(storage?.getItem(STACK_KEY) || 'null');
    if (!saved || !Array.isArray(saved.entries) || String(saved.userId) !== String(userId)) return empty;
    if (typeof saved.savedAt !== 'number' || now - saved.savedAt > STACK_TTL_MS) return empty;
    return {
      entries: saved.entries.filter((e) => e && typeof e.isbn === 'string').map((e) => (e.state === 'done' ? e : { ...e, state: 'offline' })),
      options: { ...DEFAULT_STACK_OPTIONS, ...(saved.options || {}) }
    };
  } catch (_) {
    return empty;
  }
}

export function saveStack(storage, { entries, options }, { userId = null, now = Date.now() } = {}) {
  try {
    if (!entries.length) storage?.removeItem(STACK_KEY);
    else storage?.setItem(STACK_KEY, JSON.stringify({ savedAt: now, userId, entries, options }));
    return Boolean(storage);
  } catch (_) {
    return false;
  }
}
