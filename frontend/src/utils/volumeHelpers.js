// Pure helpers shared by Dashboard and MangaDetail (no React / no component state).
import { t } from '../i18n/index.js';
import { payloadText } from '../i18n/serverText.js';

// Built-in names of core/lib/publishers.js: the fallback while the server's names (setPublisherNames) are not loaded
// i18n-ignore: publisher names are data, never translated
export const CANONICAL_PUBLISHERS = {
  'altraverse': 'Altraverse',
  'carlsen manga': 'Carlsen Manga',
  'crunchyroll': 'Crunchyroll',
  'dani books': 'Dani Books',
  'dark horse manga': 'Dark Horse Manga',
  'egmont manga': 'Egmont Manga',
  'hayabusa': 'Hayabusa',
  'kazé manga': 'Kazé Manga',
  'kaze manga': 'Kazé Manga',
  'manga cult': 'Manga Cult',
  'manga jam session': 'Manga JAM Session',
  'panini verlag gmbh': 'Panini Verlags GmbH',
  'panini verlags gmbh': 'Panini Verlags GmbH',
  'panini': 'Panini Verlags GmbH',
  'panini manga': 'Panini Verlags GmbH',
  'papertoons': 'Papertoons',
  'schreiber&leser': 'Schreiber&Leser',
  'schreiber & leser': 'Schreiber&Leser',
  'tokyopop': 'TOKYOPOP'
};

// Manga Passion writes the imprint as "Carlsen Manga!"; the trailing "!" must not create a second publisher
const publisherKey = (name) => (typeof name === 'string' ? name.trim().toLowerCase().replace(/\s*!+$/, '') : '');

// own keys only ("constructor" is no publisher); Object.hasOwn is newer than the build's browser targets
const builtInPublisher = (key) => (Object.prototype.hasOwnProperty.call(CANONICAL_PUBLISHERS, key) ? CANONICAL_PUBLISHERS[key] : undefined);

let serverNames = new Map();
let serverNamesVersion = 0;
const serverNameListeners = new Set();

/**
 * Canonical names as the server resolves them (GET /api/publishers: { publishers: [{ name, canonical }], aliases:
 * [{ alias, canonical }] }), including the aliases of merged publishers; null forgets them.
 */
export function setPublisherNames(data) {
  const map = new Map();
  const add = (name, canonical) => {
    if (typeof name !== 'string' || typeof canonical !== 'string' || !name.trim() || !canonical.trim()) return;
    map.set(publisherKey(name), canonical.trim());
  };
  for (const a of Array.isArray(data?.aliases) ? data.aliases : []) add(a?.alias, a?.canonical);
  for (const p of Array.isArray(data?.publishers) ? data.publishers : []) add(p?.name, p?.canonical);
  serverNames = map;
  serverNamesVersion++;
  for (const listener of [...serverNameListeners]) listener();
}

export const publisherNamesVersion = () => serverNamesVersion;

export function subscribePublisherNames(listener) {
  serverNameListeners.add(listener);
  return () => { serverNameListeners.delete(listener); };
}

export const normalizePubName = (name) => {
  if (!name || typeof name !== 'string') return '';
  const trimmed = name.trim();
  const key = publisherKey(trimmed);
  const canonical = serverNames.get(key) || builtInPublisher(key) || trimmed.replace(/\s*!+$/, '');
  // a built-in name the server merged into another one
  return serverNames.get(publisherKey(canonical)) || canonical;
};

/** Derives the entry type from vol.type, falling back to keywords in volume_number / notes. */
export const inferVolumeType = (vol) => {
  if (vol.type) return vol.type;
  const num = String(vol.volume_number).toLowerCase();
  const notes = (vol.notes || '').toLowerCase();
  if (num.includes('schuber')) return 'schuber';
  if (num.includes('special edition') || num.includes('limited edition') || num.includes('spezial edition')
    || notes.includes('special edition') || notes.includes('limited edition')) return 'special_edition';
  if (num.includes('special') || num.includes('extra') || num.includes('sonderband')) return 'special';
  return 'volume';
};

/** Trailing integer of a volume number: "5" -> 5, "Schuber 8" -> 8, "1-5" / "Special" -> null. */
export const volumeNumberOf = (vol) => {
  const m = String(vol.volume_number || '').trim().match(/^(?:\D*?\s)?(\d+)$/);
  return m ? parseInt(m[1], 10) : null;
};

/**
 * Number of a regular volume as the backend counts it: "5" and "Band 5" -> 5. "Starter 1", "Vol. 3" or a
 * special edition -> null (volumeNumberOf is broader and would count those as regular volumes).
 */
export const regularVolumeNumber = (vol) => {
  if (inferVolumeType(vol) !== 'volume') return null;
  const m = String(vol.volume_number ?? '').trim().match(/^(?:band\s+)?(\d+)$/i);
  return m ? parseInt(m[1], 10) : null;
};

/**
 * Is an official gap entry already covered by something in the collection? Type and number together decide:
 * Collectors Edition 5 is not covered by Band 5, "Schuber 8" covers the official "8 (Schuber)".
 */
export const isGapCovered = (gap, volumes) => {
  const type = gap.type || 'volume';
  const key = String(gap.volume_number || '').trim().toLowerCase();
  const numeric = /^\d+$/.test(key);
  const sameType = volumes.filter(v => inferVolumeType(v) === type);

  if (sameType.some(v => String(v.volume_number || '').trim().toLowerCase() === key)) return true;
  if (numeric && sameType.some(v => volumeNumberOf(v) === parseInt(key, 10))) return true;
  // the box alone ("30") comes with the filled one ("26-30")
  if (numeric && type === 'schuber' && sameType.some(v => v.status !== 'Fehlt'
    && Number(/\d+\s*[-–]\s*(\d+)\s*$/.exec(String(v.volume_number || ''))?.[1]) === Number(key))) return true;

  // named entries / titled volumes: match by title in notes or number. A special edition's title ("Collectors
  // Edition") is shared by many entries, and numbered schuber are handled above, so neither is matched by name.
  const title = String(gap.title || '').trim().toLowerCase();
  if (title && type !== 'special_edition' && !(type !== 'volume' && numeric)) {
    // compare like with like (a Leerschuber is not covered by a regular volume); a bare number is no name match
    const named = sameType.some(v => {
      const notes = String(v.notes || '').trim().toLowerCase();
      const num = String(v.volume_number || '').trim().toLowerCase();
      // "Sammelschuber" as a note says the kind of box, not which one
      return (notes && (notes.includes(title) || (title.includes(notes) && !BOX_KIND.test(notes))))
        || (num && !/^\d+$/.test(num) && (num.includes(title) || title.includes(num)));
    });
    if (named) return true;
  }

  // range bundles ("21-25") are covered once every single volume of the range is owned; schuber ranges never count as gaps
  const range = key.match(/^(\d+)\s*[-–]\s*(\d+)$/);
  if (range) {
    const start = parseInt(range[1], 10);
    const end = parseInt(range[2], 10);
    const regular = volumes.filter(v => inferVolumeType(v) === 'volume');
    let allOwned = true;
    for (let k = start; k <= end; k++) {
      if (!regular.some(v => String(v.volume_number || '').trim() === String(k))) { allOwned = false; break; }
    }
    if (allOwned) return true;
    if (type === 'schuber') return true;
  }
  return false;
};

/**
 * detectedGaps entries are a volume number (114) or a label with the official title ("26 (Titel)", "East Blue
 * Leerschuber"). Returns the volume number of numbered entries, null for labels without one.
 */
export const gapVolumeNumber = (gap) => {
  if (typeof gap === 'number') return Number.isInteger(gap) ? gap : null;
  const match = String(gap).trim().match(/^(\d+)(?:\s*\(.*\))?$/);
  return match ? parseInt(match[1], 10) : null;
};

/**
 * Collection progress of a series. Only regular volumes count (schuber and extras are "+N"); above a known total the
 * target grows with the highest existing regular number (missing ones too) so a stale total never shows "21 / 18", without a total there is no
 * target (total 0, pct null). Incomplete never 100 %, started never 0 %.
 */
export const getSeriesProgress = ({ regular_owned, max_regular_number, total_volumes, owned_volumes, extras_owned }) => {
  const all = owned_volumes || 0;
  const regular = regular_owned ?? all;
  const total = total_volumes > 0 ? Math.max(total_volumes, max_regular_number || 0) : 0;
  let pct = null;
  if (total > 0) {
    pct = Math.min(100, Math.round((regular / total) * 100));
    if (regular < total) pct = Math.min(pct, 99);
    if (regular > 0) pct = Math.max(pct, 1);
  }
  const extras = extras_owned !== undefined && extras_owned !== null ? Number(extras_owned) || 0 : all - regular;
  return { owned: regular, total, extras: Math.max(0, extras), pct };
};

/** A webtoon is read by chapter (mangas.format); its cards and sorting follow the chapter progress. */
export const isWebtoon = (manga) => manga?.format === 'webtoon';

/**
 * The caller's chapter progress of a series: read (chapters_read), total (total_chapters, 0 = unknown) and pct like
 * getSeriesProgress (null without a total, never 100 before the end, never 0 once started; a total lowered below the
 * stored chapter shows 100).
 */
export const getChapterProgress = ({ chapters_read, total_chapters }) => {
  const read = Math.max(0, Number(chapters_read) || 0);
  const total = Math.max(0, Number(total_chapters) || 0);
  let pct = null;
  if (total > 0) {
    pct = Math.min(100, Math.round((read / total) * 100));
    if (read < total) pct = Math.min(pct, 99);
    if (read > 0) pct = Math.max(pct, 1);
  }
  return { read, total, pct };
};

/**
 * The getSeriesProgress input for the volumes of one series (same rules as GET /api/mangas). The one volume of a
 * one-volume series may have no number (Manga Passion lists "Look Back" as "Special"): it counts as the volume, no extra.
 */
export const getVolumeProgressCounts = (volumes, totalVolumes = null) => {
  const owned = (volumes || []).filter(v => v.status === 'Vorhanden');
  // the highest regular number of any status: a missing volume 4 keeps "3 / 3" from being complete
  const maxExisting = (volumes || []).reduce((max, v) => Math.max(max, regularVolumeNumber(v) ?? 0), 0);
  const regularNumbers = new Set();
  let extras = 0;
  for (const v of owned) {
    const n = regularVolumeNumber(v);
    if (n !== null && n >= 1) regularNumbers.add(n);
    else extras++;
  }
  const sole = Number(totalVolumes) === 1 && maxExisting === 0 && owned.some(v => ['volume', 'special'].includes(inferVolumeType(v))) ? 1 : 0;
  return {
    regular_owned: regularNumbers.size + sole,
    max_regular_number: maxExisting,
    extras_owned: extras - sole,
    owned_volumes: owned.length
  };
};

const SORT_AFTER_OFFSET = 0.001;

/** Regular volume a special stands after (volumes.sort_after), as a number; null for none or another type. */
export const sortAfterOf = (vol) => {
  if (inferVolumeType(vol) !== 'special' || vol.sort_after === null || vol.sort_after === undefined || vol.sort_after === '') return null;
  const n = Number(vol.sort_after);
  return Number.isFinite(n) ? n : null;
};

export const getVolumeSortInfo = (vol) => {
  const rawType = inferVolumeType(vol);

  // A regular volume counts as numbered only when its number is a plain number ("12", "12.5", "Band 12"), like
  // volumes.number_sort on the server. Labels such as "Starter 1", "-5" or "1e3" come after the unnumbered Special
  // Editions and before Schuber and specials, where volumeOrderSql puts them (rank 2 with sub-rank 0; here 1.75, because
  // this side orders Schuber by the number in their label). Other types read the first number of their label.
  const plain = rawType === 'volume'
    ? String(vol.volume_number ?? '').trim().match(/^(?:band\s*|bd\.?\s*)?(\d+(?:\.\d+)?)$/i)
    : null;
  const match = rawType === 'volume' ? plain : String(vol.volume_number).match(/(\d+(\.\d+)?)/);
  const num = match ? parseFloat(match[1]) : (rawType === 'volume' ? 999999 : (parseFloat(vol.volume_number) || 999999));

  let rank = 1;
  let subRank = 0;
  if (rawType === 'volume') {
    rank = match ? 1 : 1.75;
    subRank = 0;
  } else if (rawType === 'special_edition') {
    if (match) {
      rank = 1;
      subRank = 1;
    } else {
      rank = 1.5;
      subRank = 1;
    }
  } else if (rawType === 'schuber') {
    rank = 2;
    subRank = 2;
  } else if (rawType === 'special') {
    const after = sortAfterOf(vol);
    if (after !== null) {
      // right behind volume N and its special edition, ahead of N.5 (also in descending order); mirrors volumeOrderSql()
      return { rank: 1, num: after + SORT_AFTER_OFFSET, subRank: 3, raw: String(vol.volume_number), type: rawType };
    }
    rank = 3;
    subRank = 3;
  } else if (isNaN(parseFloat(vol.volume_number)) && !match) {
    rank = 4;
    subRank = 4;
  }

  return { rank, num, subRank, raw: String(vol.volume_number), type: rawType };
};

/** Comparator of the "Band-Nr." sorts. Schuber and specials stay last in both directions. */
export const compareVolumesByNumber = (a, b, descending = false) => {
  const infoA = getVolumeSortInfo(a);
  const infoB = getVolumeSortInfo(b);
  if (infoA.rank !== infoB.rank) return infoA.rank - infoB.rank;
  if (infoA.num !== infoB.num) return descending ? infoB.num - infoA.num : infoA.num - infoB.num;
  if (infoA.subRank !== infoB.subRank) return infoA.subRank - infoB.subRank;
  return descending
    ? infoB.raw.localeCompare(infoA.raw, undefined, { numeric: true })
    : infoA.raw.localeCompare(infoB.raw, undefined, { numeric: true });
};
// release_date "YYYY", "YYYY-MM" or "YYYY-MM-DD" (else release_year) as [year, month, day]; a missing part sorts
// after the known ones of that year or month, no date at all is null
const releaseDateKey = (vol) => {
  const m = String(vol.release_date || '').match(/^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/);
  if (m) return [parseInt(m[1], 10), m[2] ? parseInt(m[2], 10) : 13, m[3] ? parseInt(m[3], 10) : 32];
  const year = parseInt(vol.release_year, 10);
  return year > 0 ? [year, 13, 32] : null;
};

/** Sort by release date (day, month or year as known), undated entries last in both directions, then by number. */
export const compareVolumesByDate = (a, b, descending = false) => {
  const ka = releaseDateKey(a);
  const kb = releaseDateKey(b);
  if (!ka || !kb) {
    if (ka || kb) return ka ? -1 : 1;
  } else {
    for (let i = 0; i < 3; i++) {
      if (ka[i] !== kb[i]) return descending ? kb[i] - ka[i] : ka[i] - kb[i];
    }
  }
  return compareVolumesByNumber(a, b, descending);
};
// i18n
const EDITION_PATTERNS = [
  [/collector'?s?\s*edition/i, 'Collectors Edition', 'COLL'],
  [/limited\s*edition|limitierte?\s*edition/i, 'Limited Edition', 'LTD'],
  [/special\s*edition|spezial\s*edition|sonderausgabe/i, 'Special Edition', 'SE'],
  [/premium\s*edition/i, 'Premium Edition', 'PREM'],
  [/deluxe/i, 'Deluxe Edition', 'DLX'],
  [/variant/i, 'Variant', 'VAR']
];

/**
 * Which kind of special edition is this? Looks at the volume number and notes ("Collectors Edition",
 * "Limited Edition" ...). Falls back to the generic "Special Edition". Returns { label, short }.
 */
export const getEditionLabel = (vol) => {
  const text = `${vol.volume_number || ''} ${vol.notes || ''}`;
  for (const [pattern, label, short] of EDITION_PATTERNS) {
    if (pattern.test(text)) return { label: t(label), short };
  }
  return { label: t('Special Edition'), short: 'SE' };
};

// "Sammelschuber", "Gefüllter Sammelschuber": the kind of box, not which one
const BOX_KIND = /^(?:(?:gefüllter|leerer|limitierter)\s+)?\p{L}*schuber$/iu;

/**
 * What a slipcase is called, from its note: { name: "Wa No Kuni", kind: false } of "Wa No Kuni Sammelschuber", with `kind`
 * when it only says what sort of box it is ("Sammelschuber"). Null for a note about something else and for a number that says it.
 */
export const getBoxName = (vol) => {
  const notes = String(vol.notes || '').trim();
  if (inferVolumeType(vol) !== 'schuber' || notes.length > 60) return null;
  if (!/(?:\p{L}*schuber|slipcase|sammelbox(?:\s+\d+)?)$/iu.test(notes) || /^schuber$/i.test(notes)) return null;
  if (String(vol.volume_number ?? '').toLowerCase().includes(notes.toLowerCase())) return null;
  const kind = BOX_KIND.test(notes);
  return { name: kind ? notes : notes.replace(/\s+\p{L}*schuber$/iu, ''), kind };
};

/** The number of a special edition ("Band 5 Limited Edition" -> "5"), or '' when its name has no number. */
export const getSpecialEditionNumber = (vol) => {
  const match = String(vol.volume_number ?? '').match(/\d+(\.\d+)?/);
  return match ? match[0] : '';
};

const EDITION_WORDS = /collector'?s?\s*edition|limited\s*edition|limitierte?\s*edition|special\s*edition|spezial\s*edition|sonderausgabe|premium\s*edition|deluxe(\s*edition)?/gi;

export const getVolumeDisplayTitle = (vol) => {
  const type = inferVolumeType(vol);
  const numStr = String(vol.volume_number ?? '').trim();
  if (type === 'schuber') {
    // "Vollschuber 1-5" / "Leerschuber 6-10" already say what they are; plain numbers become "Schuber 8",
    // or "Sammelschuber 15" when the notes name the kind of slipcase
    if (numStr.toLowerCase().includes('schuber')) return numStr;
    const kind = String(vol.notes || '').match(/\b(\w*schuber)\b/i);
    return (kind ? `${kind[1].charAt(0).toUpperCase() + kind[1].slice(1)} ${numStr}` : t('Schuber {num}', { num: numStr })).trim();
  }
  if (type === 'special_edition') {
    const { label } = getEditionLabel(vol);
    const num = getSpecialEditionNumber(vol);
    if (num) return t('Band {num} ({edition})', { num, edition: label });
    const rest = numStr.replace(EDITION_WORDS, '').trim();
    if (!rest) return label;
    // a name that already says what it is ("Variant Cover") stays as typed
    return EDITION_PATTERNS.some(([pattern]) => pattern.test(numStr)) ? numStr : `${numStr} (${label})`;
  }
  if (type === 'special') {
    const lower = numStr.toLowerCase();
    if (!numStr) return t('Special');
    return (lower.startsWith('special') || lower.startsWith('extra') || lower.startsWith('sonderband')) ? numStr : t('Special {num}', { num: numStr });
  }
  if (!numStr) return t('Band ?');
  return /^\d+(\.\d+)?$/.test(numStr) ? t('Band {num}', { num: numStr }) : numStr;
};

// i18n-ignore: stored condition values; shown through conditionLabel (utils/enumLabels.js)
export const VOLUME_CONDITIONS = ['Neuwertig', 'Sehr gut', 'Gut', 'Akzeptabel', 'Mängelexemplar'];
/** Filter value for "no condition recorded"; not a word, so it cannot collide with an imported condition. */
export const CONDITION_NONE = '__NONE__';

export const matchesConditionFilter = (vol, filter) => {
  if (!filter || filter === 'ALL') return true;
  const condition = vol.condition === null || vol.condition === undefined ? '' : String(vol.condition).trim();
  return filter === CONDITION_NONE ? condition === '' : condition === filter;
};

export const getSpinePublisherTheme = (publisherName) => {
  const pub = (publisherName || '').toLowerCase().trim();
  if (pub.includes('carlsen')) {
    return {
      bg: 'from-blue-700 via-sky-900 to-slate-950',
      border: 'border-blue-400/40',
      text: 'text-blue-100',
      accentBadge: 'bg-red-600 text-white font-bold',
      accentName: 'Carlsen' // i18n-ignore: brand name
    };
  }
  if (pub.includes('manga cult')) {
    return {
      bg: 'from-neutral-800 via-neutral-900 to-black',
      border: 'border-neutral-500/50',
      text: 'text-neutral-100',
      accentBadge: 'bg-white text-black font-extrabold',
      accentName: 'Manga Cult' // i18n-ignore: brand name
    };
  }
  if (pub.includes('altraverse')) {
    return {
      bg: 'from-orange-600 via-amber-800 to-slate-950',
      border: 'border-orange-400/40',
      text: 'text-orange-100',
      accentBadge: 'bg-orange-700 text-white font-bold',
      accentName: 'Altraverse' // i18n-ignore: brand name
    };
  }
  if (pub.includes('crunchyroll')) {
    return {
      bg: 'from-amber-600 via-orange-700 to-slate-950',
      border: 'border-amber-400/40',
      text: 'text-amber-100',
      accentBadge: 'bg-amber-500 text-slate-950 font-bold',
      accentName: 'Crunchyroll' // i18n-ignore: brand name
    };
  }
  if (pub.includes('kazé') || pub.includes('kaze')) {
    return {
      bg: 'from-yellow-600 via-amber-800 to-slate-950',
      border: 'border-yellow-400/40',
      text: 'text-yellow-100',
      accentBadge: 'bg-yellow-400 text-slate-950 font-bold',
      accentName: 'Kazé' // i18n-ignore: brand name
    };
  }
  if (pub.includes('tokyopop')) {
    return {
      bg: 'from-red-700 via-rose-900 to-slate-950',
      border: 'border-red-400/40',
      text: 'text-rose-100',
      accentBadge: 'bg-red-600 text-white font-bold',
      accentName: 'TOKYOPOP' // i18n-ignore: brand name
    };
  }
  if (pub.includes('egmont') || pub.includes('ema')) {
    return {
      bg: 'from-red-800 via-slate-850 to-slate-950',
      border: 'border-red-500/40',
      text: 'text-red-100',
      accentBadge: 'bg-red-700 text-white font-bold',
      accentName: 'Egmont' // i18n-ignore: brand name
    };
  }
  if (pub.includes('papertoons')) {
    return {
      bg: 'from-purple-800 via-violet-900 to-slate-950',
      border: 'border-purple-400/40',
      text: 'text-purple-100',
      accentBadge: 'bg-purple-700 text-white font-bold',
      accentName: 'Papertoons' // i18n-ignore: brand name
    };
  }
  if (pub.includes('hayabusa')) {
    return {
      bg: 'from-pink-800 via-rose-950 to-slate-950',
      border: 'border-pink-400/40',
      text: 'text-pink-100',
      accentBadge: 'bg-pink-700 text-white font-bold',
      accentName: 'Hayabusa' // i18n-ignore: brand name
    };
  }
  if (pub.includes('panini')) {
    return {
      bg: 'from-emerald-800 via-teal-950 to-slate-950',
      border: 'border-emerald-400/40',
      text: 'text-emerald-100',
      accentBadge: 'bg-emerald-700 text-white font-bold',
      accentName: 'Panini' // i18n-ignore: brand name
    };
  }
  return {
    bg: 'from-slate-700 via-slate-850 to-slate-950',
    border: 'border-slate-600/40',
    text: 'text-slate-100',
    accentBadge: 'bg-brand-700 text-white font-bold',
    accentName: publisherName || t('Manga')
  };
};

/** Whether `userId` has read the volume; falls back to the caller's own flag when the API sent no reader list. */
export const hasUserRead = (vol, userId, currentUserId) =>
  vol.read_users
    ? vol.read_users.some(u => String(u.user_id ?? u.id) === String(userId))
    : (Boolean(vol.is_read) && String(userId) === String(currentUserId));

const gapMapKey = (volumeNumber) => {
  const key = String(volumeNumber ?? '').trim().toLowerCase();
  return /^\d+$/.test(key) ? String(parseInt(key, 10)) : key;
};

/**
 * Official data (price, date, cover) of the missing regular volumes, keyed by number. Ghost entries and the gap
 * dialog only stand for regular volumes, so a Collectors Edition or Schuber with the same number never lands here.
 */
export const buildMpGapMap = (gaps) => {
  const map = new Map();
  for (const g of Array.isArray(gaps) ? gaps : []) {
    if ((g.type || 'volume') !== 'volume') continue;
    const key = gapMapKey(g.volume_number);
    if (key && !map.has(key)) map.set(key, g);
  }
  return map;
};

export const getRegularGapMeta = (mpGapMap, volumeNumber) => mpGapMap?.get(gapMapKey(volumeNumber));

/** The gap check runs on an edition the search only guessed; its data must not be imported before confirming. */
export const isGapEditionUnconfirmed = (mpGapData) => Boolean(mpGapData?.matched && mpGapData.link_confirmed === false);

/** "Bandzahl anpassen" only for a confirmed edition; for a guess "Edition bestätigen" does the same and links it. */
export const canFixVolumeCount = (mpGapData) =>
  Boolean(mpGapData?.discrepancy && mpGapData.edition?.id && !isGapEditionUnconfirmed(mpGapData));

/** Hint for the gap check state: request error, backend message without a match, stale or incomplete data. */
export const gapStatusText = (mpGapData, error) => {
  if (error) return error;
  if (!mpGapData) return null;
  if (mpGapData.success === false || mpGapData.matched === false) return payloadText(mpGapData, 'message') || null;
  if (mpGapData.stale) return t('Daten evtl. veraltet – Manga Passion nicht erreichbar');
  if (mpGapData.incomplete) return t('Manga-Passion-Daten evtl. unvollständig');
  return null;
};

/**
 * Gaps as { label, type }: label is shown in the banner, type decides drawing (only regular volumes get ghost
 * entries) and import. Uses the Manga Passion edition when matched (announced, unreleased entries are no gaps),
 * else the volumes 1..max(total, highest owned).
 */
export const detectGapEntries = (mpGapData, volumes, totalVolumes) => {
  if (mpGapData && mpGapData.matched && Array.isArray(mpGapData.gaps)) {
    return mpGapData.gaps
      .filter(g => g.is_released !== false && !isGapCovered(g, volumes))
      .map(g => {
        const match = String(g.volume_number).trim().match(/^(\d+)$/);
        const label = match
          ? (g.title ? `${match[1]} (${g.title.trim()})` : parseInt(match[1], 10))
          : (g.title || g.volume_number);
        return { label, type: g.type || 'volume' };
      });
  }

  const existing = new Set();
  let maxFound = 0;
  for (const v of volumes) {
    const n = regularVolumeNumber(v);
    if (n !== null && n > 0 && n <= 300) {
      existing.add(n);
      if (n > maxFound) maxFound = n;
    }
  }
  const targetMax = Math.min(200, Math.max(maxFound, parseInt(totalVolumes, 10) || 0));
  if (targetMax <= 1 || existing.size === 0) return [];
  const gaps = [];
  for (let i = 1; i <= targetMax; i++) {
    if (!existing.has(i)) gaps.push({ label: i, type: 'volume' });
  }
  return gaps;
};

/** Number of official entries not released yet (is_released false) that the collection does not cover. */
const announcedEntries = (gaps, volumes) =>
  (Array.isArray(gaps) ? gaps : []).filter(g => g.is_released === false && !isGapCovered(g, volumes || []));
export const countAnnouncedEntries = (gaps, volumes) => announcedEntries(gaps, volumes).length;
/** Regular volume numbers of announced, unreleased official entries (drawn as ghosts, never counted or imported). */
export const announcedGapNumbers = (gaps, volumes) =>
  announcedEntries(gaps, volumes)
    .filter(g => (g.type || 'volume') === 'volume')
    .map(g => gapVolumeNumber(String(g.volume_number).trim()))
    .filter(n => n !== null);

// read-state pseudo-values of the status filter: neutral ids, never shown (VolumeFilterBar labels its chips); the
// other values are stored statuses. The old German ids are still accepted.
export const READ_FILTER = 'read';
export const UNREAD_FILTER = 'unread';
// i18n-ignore: the old German filter ids, mapped to the neutral ones
const LEGACY_VOLUME_FILTERS = { Gelesen: READ_FILTER, Ungelesen: UNREAD_FILTER };
/** A status-filter value with the old German read-state ids mapped to their neutral ids. */
export const normalizeVolumeFilter = (filter) => (Object.prototype.hasOwnProperty.call(LEGACY_VOLUME_FILTERS, filter) ? LEGACY_VOLUME_FILTERS[filter] : filter);

/**
 * Whether the active filters leave room for ghost entries: type "Bände", status "Fehlt" and "Bände, die ihr fehlen"
 * fit a gap; search, publisher, condition and a person's owned volumes do not.
 */
export const filtersAllowGaps = ({
  volumeTypeFilter = 'ALL', volumeFilter = 'ALL', volumeSearch = '', volumePublisherFilter = 'ALL',
  volumeConditionFilter = 'ALL', volumeOwnerFilter = 'ALL', volumeOwnerMissing = false
} = {}) =>
  (volumeTypeFilter === 'ALL' || volumeTypeFilter === 'volume')
  && (volumeFilter === 'ALL' || volumeFilter === 'Fehlt')
  && !String(volumeSearch ?? '').trim()
  && volumePublisherFilter === 'ALL'
  && volumeConditionFilter === 'ALL'
  && (volumeOwnerFilter === 'ALL' || Boolean(volumeOwnerMissing));

/**
 * Rows for the shelf/grid/list views: the sorted volumes plus ghost entries for gaps (only when sorting by number
 * and filtersAllowGaps()). A ghost takes the slot of its regular volume, ahead of a special edition of that number.
 */
export const buildDisplayVolumeItems = ({
  filteredVolumes, detectedGapEntries, detectedGaps, mpGapMap, showGaps, volumeSort, announcedGapNumbers = [], ...filters
}) => {
  const isNumberSort = volumeSort === 'number_asc' || volumeSort === 'number_desc';
  if (!showGaps || (detectedGaps.length === 0 && announcedGapNumbers.length === 0) || !isNumberSort || !filtersAllowGaps(filters)) {
    return filteredVolumes.map(v => ({ isGap: false, volume: v }));
  }
  const descending = volumeSort === 'number_desc';

  // titled gaps ("26 (Titel)") resolve to their volume number; only regular volumes get ghost entries
  const gapsSet = new Set([...detectedGapEntries.filter(e => e.type === 'volume').map(e => gapVolumeNumber(e.label)).filter(n => n !== null), ...announcedGapNumbers]);
  for (const v of filteredVolumes) {
    const n = regularVolumeNumber(v);
    if (n !== null) gapsSet.delete(n);
  }
  const gapList = Array.from(gapsSet).sort((x, y) => (descending ? y - x : x - y));

  // same parser as the sort: "Limited Edition 14" sits at 14; schuber, specials and unnumbered entries have no slot
  const positions = filteredVolumes.map(v => {
    const info = getVolumeSortInfo(v);
    return info.rank === 1 && info.num !== 999999 ? info.num : null;
  });
  const numbered = positions.map((p, i) => (p === null ? -1 : i)).filter(i => i >= 0);
  const afterLastNumbered = numbered.length ? numbered[numbered.length - 1] + 1 : 0;

  const ghostsBefore = new Map();
  for (const n of gapList) {
    const anchor = numbered.find(i => (descending ? positions[i] <= n : positions[i] >= n));
    const index = anchor === undefined ? afterLastNumbered : anchor;
    ghostsBefore.set(index, [...(ghostsBefore.get(index) || []), n]);
  }

  const items = [];
  const pushGhosts = (index) => {
    for (const n of ghostsBefore.get(index) || []) {
      items.push({ isGap: true, gapNumber: n, gapMeta: getRegularGapMeta(mpGapMap, n) });
    }
  };
  filteredVolumes.forEach((v, i) => {
    pushGhosts(i);
    items.push({ isGap: false, volume: v });
  });
  pushGhosts(filteredVolumes.length);
  return items;
};

/** From this many gaps in a row on, the card and list views show them as one row ("Band 9 bis 29 fehlen"). */
export const GAP_RUN_MIN = 3;

/**
 * Folds runs of at least `minRun` ghost entries with consecutive numbers (as buildDisplayVolumeItems placed them) into
 * one `{ isGapRun, key, from, to, gaps, announced }` item; announced volumes (not released yet) and missing ones never
 * share a run. A run whose key is in `expanded` keeps its single ghosts right after the
 * run item, so the row can fold them again. Shorter runs and every volume stay as they are.
 */
export const groupGapRuns = (items, { expanded = new Set(), minRun = GAP_RUN_MIN } = {}) => {
  const list = Array.isArray(items) ? items : [];
  const out = [];
  let run = [];
  const flush = () => {
    if (run.length >= minRun) {
      const from = run[0].gapNumber;
      const to = run[run.length - 1].gapNumber;
      const key = `${from}-${to}`;
      const open = expanded.has(key);
      out.push({ isGapRun: true, key, from, to, gaps: run, expanded: open, announced: announced(run[0]) });
      if (open) out.push(...run);
    } else {
      out.push(...run);
    }
    run = [];
  };
  // a volume Manga Passion lists as not released yet is announced: it starts a run of its own ("angekündigt")
  const announced = (item) => item?.gapMeta?.is_released === false;
  for (const item of list) {
    const prev = run[run.length - 1];
    if (item?.isGap && prev && Math.abs(item.gapNumber - prev.gapNumber) === 1 && announced(item) === announced(prev)) {
      run.push(item);
      continue;
    }
    flush();
    if (item?.isGap) run.push(item);
    else out.push(item);
  }
  flush();
  return out;
};

// i18n-ignore: values of the "Für wen?" select, not shown
export const FOR_ME = 'me';
export const FOR_NOBODY = 'nobody';
const READ_ONLY_ROLES = ['visitor', 'guest'];

/**
 * The choices of "Für wen?": me, nobody yet (a household copy) and, for an admin, every other person of the shelf who
 * may own volumes. Empty when nobody else is there to tell apart (the field is then left out).
 */
export function ownerOptions(people, user) {
  const list = Array.isArray(people) ? people : [];
  const seen = new Set();
  const others = [];
  for (const p of list) {
    const uid = p?.user_id ?? p?.id;
    const role = p?.app_role ?? p?.role;
    if (uid == null || uid === '' || String(uid) === String(user?.id) || READ_ONLY_ROLES.includes(role)) continue;
    const key = String(uid);
    if (seen.has(key)) continue;
    seen.add(key);
    others.push({ uid: key, label: p.display_name || p.username || p.name });
  }
  if (others.length === 0) return [];
  return [
    { value: FOR_ME, text: t('Für mich') },
    ...(user?.role === 'admin' ? others.map((o) => ({ value: o.uid, text: t('Für {name}', { name: o.label }) })) : []),
    { value: FOR_NOBODY, text: t('Noch für niemanden (Haushalt)') }
  ];
}

/** The owner_user_id of POST /api/volumes(/batch) for a choice: me = left out (the caller), nobody = null, else the id. */
export function ownerBody(choice) {
  if (!choice || choice === FOR_ME) return {};
  if (choice === FOR_NOBODY) return { owner_user_id: null };
  return { owner_user_id: Number(choice) };
}

/**
 * The people of GET /api/shelves (`people` per shelf) who are on every shelf the caller can edit among `shelves`: the
 * choices of one "Für wen?" that applies to volumes of several shelves (the shopping list over all shelves). A person
 * missing from one of them could not own that shelf's volumes, so the booking would fail. Read-only shelves are left out.
 */
export function peopleOnEveryShelf(shelves) {
  const editable = (Array.isArray(shelves) ? shelves : []).filter((s) => s && s.role !== 'viewer');
  if (editable.length === 0) return [];
  const [first, ...rest] = editable;
  const idsOf = (s) => new Set((Array.isArray(s.people) ? s.people : []).map((p) => String(p.user_id ?? p.id)));
  const restIds = rest.map(idsOf);
  return (Array.isArray(first.people) ? first.people : []).filter((p) => restIds.every((ids) => ids.has(String(p.user_id ?? p.id))));
}

/** "Band 14" never breaks; longer names ("Band 1 (Special Edition)", "Special Fanbook") still wrap at their other spaces. */
export const keepNumberWithWord = (text) => String(text ?? '').replace(/ (?=\d)/, '\u00a0');
