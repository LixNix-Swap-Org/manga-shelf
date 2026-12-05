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

function readSetting(ctx, key) {
    const row = ctx.db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key);
    return row ? row.value : null;
}
const writeSetting = (ctx, key, value) => ctx.db.prepare('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)').run(key, value);

/**
 * Every TV sequel season a stored entry names that is not in the collection itself:
 * [{ key, base_id, base_title, anilist_id, mal_id, title, format, status, season_year, cover_url }], one per sequel.
 */
function sequelsNotInCollection(ctx) {
    const rows = ctx.db.prepare("SELECT id, title, title_de, relations, anilist_id, mal_id FROM animes WHERE relations LIKE '%SEQUEL%' ORDER BY id").all();
    const anilist = new Set(ctx.db.prepare('SELECT anilist_id FROM animes WHERE anilist_id IS NOT NULL').all().map((r) => r.anilist_id));
    const mal = new Set(ctx.db.prepare('SELECT mal_id FROM animes WHERE mal_id IS NOT NULL').all().map((r) => r.mal_id));
    const out = new Map();
    for (const row of rows) {
        for (const r of parseJson(row.relations, [])) {
            if (!r || r.relation !== 'SEQUEL' || r.kind !== 'ANIME' || !SEASON_FORMATS.includes(r.format)) continue;
            if ((r.anilist_id && anilist.has(r.anilist_id)) || (r.mal_id && mal.has(r.mal_id))) continue;
            const key = keyOf(r);
            if (!key || out.has(key)) continue;
            out.set(key, {
                key,
                base_id: row.id,
                base_title: String(row.title_de || row.title || '').trim(),
                anilist_id: r.anilist_id || null,
                mal_id: r.mal_id || null,
                title: String(r.title || '').trim() || null,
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
    const fresh = known === null ? [] : current.filter((s) => !known.keys.has(s.key) && known.bases.has(s.base_id) && !ENDED.includes(s.status));
    const keys = new Set(known ? known.keys : []);
    for (const s of current) keys.add(s.key);
    const bases = ctx.db.prepare('SELECT id FROM animes').all().map((r) => r.id);
    writeSetting(ctx, KNOWN_KEY, JSON.stringify({ keys: [...keys], bases }));
    if (!fresh.length) return null;
    const log = readLog(ctx);
    const last = log.length ? log[log.length - 1].id : 0;
    const entry = { id: Math.max(now.getTime(), last + 1), at: now.toISOString(), seasons: fresh.map(({ key, ...rest }) => rest) };
    writeSetting(ctx, LOG_KEY, JSON.stringify([...log, entry].slice(-LOG_MAX)));
    return entry;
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
    const out = new Map();
    for (const e of entries) {
        for (const s of e.seasons) {
            if (!watched.has(s.base_id)) continue;
            if ((s.anilist_id && anilist.get(s.anilist_id)) || (s.mal_id && mal.get(s.mal_id))) continue;
            const key = keyOf(s);
            if (key && !out.has(key)) out.set(key, s);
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

module.exports = { checkNewSeasons, sequelsNotInCollection, seasonsFor, readLog, notice, markSeen, seenKey, SEASON_FORMATS };
