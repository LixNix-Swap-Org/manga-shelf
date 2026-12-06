// New seasons of anime in the collection: the stored AniList relations of every entry name its TV sequel (refreshed by
// the anime sweeps, a finished entry every 14 days). A sequel season that is not in the collection and that no earlier
// check knew is news: the check logs it (app_settings, like the daily new-volumes check), and every account that has
// watched or is watching the season before it gets a notice in the anime tab (GET /anime/new-seasons) and, where it
// switched that on, a browser reminder (services/push.js). The first check only learns what is there, and a newly added
// entry's sequels are learned the same way: older sequels the household chose not to add never become news.
const { HttpError } = require('../errors');

// the seasons of a main line (like the season chain of core/handlers/anime.js)
const SEASON_FORMATS = ['TV', 'TV_SHORT', 'ONA'];
// the season before counts for whoever watched it to the end or is watching it
const WATCHED = ['Gesehen', 'Schaue'];
const KNOWN_KEY = 'anime_sequels_known';
const LOG_KEY = 'anime_new_seasons_log';
const LOG_MAX = 30;
const seenKey = (userId) => `anime_new_seasons_seen:${userId}`;

const parseJson = (value, fallback) => {
    try {
        const parsed = JSON.parse(value);
        return parsed ?? fallback;
    } catch {
        return fallback;
    }
};
const keyOf = (r) => (r.anilist_id ? `a:${r.anilist_id}` : r.mal_id ? `m:${r.mal_id}` : null);
const allKeysOf = (r) => [
    ...(r && r.anilist_id ? [`a:${r.anilist_id}`] : []),
    ...(r && r.mal_id ? [`m:${r.mal_id}`] : [])
];

const TRAILING_SEP = /[\s:–—,-]+$/;
const LEADING_SEP = /^[\s:–—,-]+/;
const SEASON_TAIL_TOKENS = [
    /(?:\d+(?:st|nd|rd|th)|final)\s+season$/i,
    /(?:season|staffel)\s+\d+$/i,
    /(?:part|cour|teil)\s+\d+(?:\s*(?:&|and|und|-|–)\s*\d+)?$/i,
    /finale\s+staffel$/i
];
const ROMAN_NUMERALS = { II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10 };

const normSpaces = (text) => String(text || '').replace(/\s+/g, ' ').trim();

function stripSeasonSuffix(text) {
    let s = normSpaces(text).replace(TRAILING_SEP, '');
    let changed = true;
    while (changed && s) {
        changed = false;
        for (const re of SEASON_TAIL_TOKENS) {
            const next = s.replace(re, '').replace(TRAILING_SEP, '');
            if (next !== s) {
                s = next;
                changed = true;
                break;
            }
        }
    }
    return s;
}

function parseSeasonSuffix(raw) {
    let s = normSpaces(raw).replace(LEADING_SEP, '').replace(TRAILING_SEP, '');
    if (!s) return null;
    if (Object.prototype.hasOwnProperty.call(ROMAN_NUMERALS, s.toUpperCase())) {
        return { season: ROMAN_NUMERALS[s.toUpperCase()], final: false, part: null };
    }
    let season = null;
    let final = false;
    let part = null;
    const seasonMatch = /^(?:(\d+)(?:st|nd|rd|th)\s+season|(?:season|staffel)\s+(\d+)|(final)\s+season|(finale)\s+staffel)\b/i.exec(s);
    if (seasonMatch) {
        if (seasonMatch[1] || seasonMatch[2]) season = Number(seasonMatch[1] || seasonMatch[2]);
        else final = true;
        s = s.slice(seasonMatch[0].length).replace(LEADING_SEP, '');
    }
    if (s) {
        const partMatch = /^(?:part|cour|teil)\s+(\d+(?:\s*(?:&|and|und|-|–)\s*\d+)?)$/i.exec(s);
        if (!partMatch) return null;
        part = normSpaces(partMatch[1]);
        s = '';
    }
    return (season !== null || final || part !== null) && !s ? { season, final, part } : null;
}

function formatSeasonEn({ season, final, part }) {
    const parts = [];
    if (final) parts.push('Final Season');
    else if (season !== null) parts.push(`Season ${season}`);
    if (part !== null) parts.push(`Part ${part}`);
    return parts.join(' ');
}

function formatSeasonDe({ season, final, part }) {
    const parts = [];
    if (final) parts.push('Finale Staffel');
    else if (season !== null) parts.push(`Staffel ${season}`);
    if (part !== null) parts.push(`Teil ${part}`);
    return parts.join(' ');
}

function matchPrefix(full, stem) {
    const f = normSpaces(full);
    const st = normSpaces(stem);
    if (st.length < 3 || f.length <= st.length) return null;
    if (f.slice(0, st.length).toLowerCase() !== st.toLowerCase()) return null;
    if (!/^[\s:–—,-]/.test(f.slice(st.length))) return null;
    return f.slice(st.length);
}

/**
 * Derives an English/German sequel title from its predecessor row when AniList only returned a Romaji title for the
 * sequel (or the predecessor has a custom German `title_de`). Never mangles non-season subtitles or bare numbers.
 */
function localizeSequelTitle(sequel, baseRow) {
    const rawTitle = normSpaces(sequel?.title) || null;
    const hasOfficialEn = Boolean(sequel?.title_english && normSpaces(sequel.title_english));
    if (!baseRow) return { title: rawTitle, title_de: null };

    const romajiStem = stripSeasonSuffix(baseRow.title_romaji);
    const baseEn = baseRow.title_english
        || (baseRow.title && normSpaces(baseRow.title).toLowerCase() !== normSpaces(baseRow.title_romaji).toLowerCase() ? baseRow.title : null);
    const enStem = stripSeasonSuffix(baseEn);
    const romajiSource = normSpaces(sequel?.title_romaji || (!hasOfficialEn ? rawTitle : '')) || null;
    const englishSource = normSpaces(sequel?.title_english || rawTitle) || null;

    const romajiParsed = romajiStem && romajiSource ? parseSeasonSuffix(matchPrefix(romajiSource, romajiStem)) : null;
    const enParsed = enStem && englishSource ? parseSeasonSuffix(matchPrefix(englishSource, enStem)) : null;

    let title = rawTitle;
    if (!hasOfficialEn && romajiParsed && enStem && enStem.toLowerCase() !== romajiStem.toLowerCase()) {
        title = `${enStem} ${formatSeasonEn(romajiParsed)}`;
    }

    let titleDe = null;
    const parsedForDe = romajiParsed || enParsed;
    const deStem = stripSeasonSuffix(baseRow.title_de);
    if (parsedForDe && deStem) {
        const dashSep = /\s+[–—-]\s+(?:(?:finale\s+)?staffel|season|\d+(?:st|nd|rd|th)\s+season|part|cour|teil)/i.test(String(baseRow.title_de));
        titleDe = `${deStem}${dashSep ? ' – ' : ' '}${formatSeasonDe(parsedForDe)}`;
    }
    return { title: title || rawTitle, title_de: titleDe };
}

function readSetting(ctx, key) {
    const row = ctx.db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key);
    return row ? row.value : null;
}
const writeSetting = (ctx, key, value) => ctx.db.prepare('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)').run(key, value);

/**
 * Every TV sequel season a stored entry names that is not in the collection itself:
 * [{ key, base_id, base_title, anilist_id, mal_id, title, title_de, title_english, title_romaji, format, status, season_year, cover_url }], one per sequel.
 */
function sequelsNotInCollection(ctx) {
    const rows = ctx.db.prepare("SELECT id, title, title_de, title_english, title_romaji, relations, anilist_id, mal_id FROM animes WHERE relations LIKE '%SEQUEL%' ORDER BY id").all();
    const anilist = new Set(ctx.db.prepare('SELECT anilist_id FROM animes WHERE anilist_id IS NOT NULL').all().map((r) => r.anilist_id));
    const mal = new Set(ctx.db.prepare('SELECT mal_id FROM animes WHERE mal_id IS NOT NULL').all().map((r) => r.mal_id));
    const out = new Map();
    for (const row of rows) {
        for (const r of parseJson(row.relations, [])) {
            if (!r || r.relation !== 'SEQUEL' || r.kind !== 'ANIME' || !SEASON_FORMATS.includes(r.format)) continue;
            if ((r.anilist_id && anilist.has(r.anilist_id)) || (r.mal_id && mal.has(r.mal_id))) continue;
            const key = keyOf(r);
            if (!key || out.has(key)) continue;
            const localized = localizeSequelTitle(r, row);
            out.set(key, {
                key,
                base_id: row.id,
                base_title: String(row.title_de || row.title || '').trim(),
                anilist_id: r.anilist_id || null,
                mal_id: r.mal_id || null,
                title: localized.title,
                title_de: localized.title_de,
                title_english: r.title_english || null,
                title_romaji: r.title_romaji || null,
                format: r.format,
                status: r.status || null,
                season_year: Number.isInteger(r.season_year) ? r.season_year : null,
                cover_url: typeof r.cover_url === 'string' && /^https:\/\//.test(r.cover_url) ? r.cover_url : null
            });
        }
    }
    return [...out.values()];
}

/** The logged checks, oldest first: [{ id, at, seasons: [sequel as above] }]. */
function readLog(ctx) {
    const list = parseJson(readSetting(ctx, LOG_KEY), []);
    return Array.isArray(list) ? list.filter((e) => e && Number.isFinite(e.id) && Array.isArray(e.seasons)) : [];
}

/** The stored state of the last check: { keys: Set of known sequels, bases: Set of entry ids it looked at } or null. */
function readKnown(ctx) {
    const stored = readSetting(ctx, KNOWN_KEY);
    if (stored === null) return null;
    const parsed = parseJson(stored, {});
    return {
        keys: new Set(Array.isArray(parsed.keys) ? parsed.keys : []),
        bases: new Set(Array.isArray(parsed.bases) ? parsed.bases : [])
    };
}

// a sequel that is already over is no news (an old season the household chose not to add, a relation filled in late)
const ENDED = ['FINISHED', 'CANCELLED'];

/**
 * The check (server scheduler after the anime sweeps; DB only, no request): logs the sequels no earlier check knew.
 * The first check ever only stores what is there, and so does the first check after an entry was added (its older
 * seasons are not news). A sequel that has ended already is never news. Returns the logged entry, or null.
 */
function checkNewSeasons(ctx, now = ctx.now()) {
    const current = sequelsNotInCollection(ctx);
    const known = readKnown(ctx);
    const fresh = known === null ? [] : current.filter((s) => !allKeysOf(s).some((k) => known.keys.has(k)) && known.bases.has(s.base_id) && !ENDED.includes(s.status));
    const keys = new Set(known ? known.keys : []);
    for (const s of current) for (const k of allKeysOf(s)) keys.add(k);
    const animeRows = ctx.db.prepare('SELECT id, anilist_id, mal_id FROM animes').all();
    for (const row of animeRows) for (const k of allKeysOf(row)) keys.add(k);
    const bases = animeRows.map((r) => r.id);
    writeSetting(ctx, KNOWN_KEY, JSON.stringify({ keys: [...keys], bases }));
    if (!fresh.length) return null;
    const log = readLog(ctx);
    const last = log.length ? log[log.length - 1].id : 0;
    const entry = { id: Math.max(now.getTime(), last + 1), at: now.toISOString(), seasons: fresh.map(({ key, ...rest }) => rest) };
    writeSetting(ctx, LOG_KEY, JSON.stringify([...log, entry].slice(-LOG_MAX)));
    return entry;
}

/**
 * Remembers an anime deleted "für alle" so the next check does not report it as a new season again, and drops it from
 * pending notice entries (keeping each log entry's id so seen cursors stay valid).
 */
function rememberDeleted(ctx, row) {
    const delKeys = allKeysOf(row);
    if (!delKeys.length) return;
    const known = readKnown(ctx);
    if (known !== null) {
        for (const k of delKeys) known.keys.add(k);
        if (row && row.id !== undefined && row.id !== null) known.bases.delete(row.id);
        writeSetting(ctx, KNOWN_KEY, JSON.stringify({ keys: [...known.keys], bases: [...known.bases] }));
    }
    const log = readLog(ctx);
    if (!log.length) return;
    let changed = false;
    const nextLog = log.map((entry) => {
        const kept = entry.seasons.filter((s) => !allKeysOf(s).some((k) => delKeys.includes(k)));
        if (kept.length !== entry.seasons.length) changed = true;
        return kept.length === entry.seasons.length ? entry : { ...entry, seasons: kept };
    });
    if (changed) writeSetting(ctx, LOG_KEY, JSON.stringify(nextLog));
}

/**
 * The news of one account from the log entries after `since` (a log id): sequels still not in the collection whose
 * season before it the account has watched or is watching: [{ …sequel, base_id, base_title }], oldest first.
 */
function seasonsFor(ctx, userId, since = 0) {
    const entries = readLog(ctx).filter((e) => e.id > since);
    if (!entries.length) return [];
    const watched = new Set(ctx.db.prepare(`SELECT anime_id FROM anime_progress WHERE user_id = ? AND status IN (${WATCHED.map(() => '?').join(', ')})`)
        .all(userId, ...WATCHED).map((r) => r.anime_id));
    const anilist = ctx.db.prepare('SELECT 1 AS hit FROM animes WHERE anilist_id = ?');
    const mal = ctx.db.prepare('SELECT 1 AS hit FROM animes WHERE mal_id = ?');
    const baseIds = [...new Set(entries.flatMap((e) => e.seasons.map((s) => s.base_id)).filter(Number.isInteger))];
    const baseById = new Map();
    if (baseIds.length) {
        const rows = ctx.db.prepare(`SELECT id, title, title_de, title_english, title_romaji FROM animes WHERE id IN (${baseIds.map(() => '?').join(', ')})`).all(...baseIds);
        for (const row of rows) baseById.set(row.id, row);
    }
    const out = new Map();
    for (const e of entries) {
        for (const s of e.seasons) {
            if (!watched.has(s.base_id)) continue;
            if ((s.anilist_id && anilist.get(s.anilist_id)) || (s.mal_id && mal.get(s.mal_id))) continue;
            const key = keyOf(s);
            if (!key || out.has(key)) continue;
            const base = baseById.get(s.base_id);
            const localized = base ? localizeSequelTitle(s, base) : { title: s.title, title_de: s.title_de ?? null };
            out.set(key, {
                ...s,
                base_title: base ? String(base.title_de || base.title || s.base_title || '').trim() : s.base_title,
                title: localized.title,
                title_de: localized.title_de
            });
        }
    }
    return [...out.values()];
}

const readSeen = (ctx) => Number(readSetting(ctx, seenKey(ctx.user.id))) || 0;

/** GET /anime/new-seasons: { run_id, seasons: [...] } of the caller since it last closed the notice. */
function notice(ctx) {
    const log = readLog(ctx);
    const runId = log.length ? log[log.length - 1].id : 0;
    return { body: { run_id: runId, seasons: runId ? seasonsFor(ctx, ctx.user.id, readSeen(ctx)) : [] } };
}

/** POST /anime/new-seasons/seen { run_id }: the caller closed the notice up to this check. */
function markSeen(ctx, { body = {} } = {}) {
    const runId = Number(body.run_id);
    const log = readLog(ctx);
    const latest = log.length ? log[log.length - 1].id : 0;
    if (!Number.isFinite(runId) || runId <= 0 || runId > latest) throw new HttpError(400, 'Ungültiger Lauf', 'BAD_REQUEST');
    if (runId > readSeen(ctx)) writeSetting(ctx, seenKey(ctx.user.id), String(runId));
    return { body: { success: true } };
}

module.exports = { checkNewSeasons, rememberDeleted, sequelsNotInCollection, seasonsFor, readLog, notice, markSeen, seenKey, localizeSequelTitle, SEASON_FORMATS };
