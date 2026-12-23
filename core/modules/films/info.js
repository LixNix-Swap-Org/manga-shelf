// Outside information in the module "Filme & Serien": ratings from OMDb (IMDb, Rotten Tomatoes, Metacritic) and the
// release dates of films ("Film-Termine": cinema, digital, disc) from TMDb.
//   GET /films/entries/:id/ratings   { configured, imdb_id, ratings: { imdb: { rating, votes }, rotten_tomatoes, metacritic } | null }
//                                    OMDb needs the instance key "omdb" (Verwaltung → System → Quellen, or OMDB_API_KEY, which wins); cached 7 days, a miss 1 day
//   GET /films/releases              ?from=YYYY-MM-DD&to=YYYY-MM-DD (at most 120 days; default today + 60 days), ?scope=list
//                                    (default: the caller's list) | all: { events, reason, pending }
const access = require('../../lib/access');
const { badRequest, notFound } = require('../../errors');
const { qstr } = require('../../lib/query');
const cache = require('../../anime/cache');
const { credentialsOf } = require('../../sources/credentials');
const { requestJson } = require('../../anime/request');
const gateway = require('../../anime/gateway');
const tmdb = require('../../anime/tmdb');
const { zonedToday } = require('../../radar');

const DAY_MS = 24 * 60 * 60 * 1000;
const IMDB_ID = /^tt\d{5,10}$/;
const RELEASE_FETCHES = 25;
const COUNTRY = 'DE';

const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function omdbRatings(json) {
    if (!json || json.Response === 'False') return null;
    const value = (text) => (typeof text === 'string' && text && text !== 'N/A' ? text : null);
    const sources = Array.isArray(json.Ratings) ? json.Ratings : [];
    const of = (name) => value((sources.find((r) => r && r.Source === name) || {}).Value);
    const votes = value(json.imdbVotes);
    return {
        imdb: value(json.imdbRating) ? { rating: Number(json.imdbRating), votes: votes ? Number(votes.replace(/[^\d]/g, '')) || null : null } : null,
        rotten_tomatoes: of('Rotten Tomatoes'),
        metacritic: of('Metacritic')
    };
}

async function ratings(ctx, { params }) {
    const id = access.parseId(params.id);
    const row = id && ctx.db.prepare('SELECT id, imdb_id FROM animes WHERE id = ?').get(id);
    if (!row) throw notFound('Titel');
    const instance = credentialsOf(ctx).instance('omdb');
    const key = instance && instance.secret;
    if (!key) return { body: { configured: false, imdb_id: row.imdb_id || null, ratings: null } };
    if (!row.imdb_id || !IMDB_ID.test(row.imdb_id)) return { body: { configured: true, imdb_id: null, ratings: null } };
    const cacheKey = `omdb:${row.imdb_id}`;
    const hit = cache.read(ctx, cacheKey);
    if (hit) return { body: { configured: true, imdb_id: row.imdb_id, ratings: hit.value, cached: true } };
    if (ctx.limit) await ctx.limit('lookup');
    let found;
    try {
        const { json } = await requestJson(ctx, `https://www.omdbapi.com/?i=${encodeURIComponent(row.imdb_id)}&apikey=${encodeURIComponent(key)}`, { headers: { Accept: 'application/json' } }, { label: 'OMDb' });
        found = omdbRatings(json);
        credentialsOf(ctx).used(null, 'omdb', true);
    } catch (err) {
        if (err && err.kind === 'auth') credentialsOf(ctx).failed(null, 'omdb', err.message);
        return { body: { configured: true, imdb_id: row.imdb_id, ratings: null, error: 'unavailable' } };
    }
    cache.write(ctx, cacheKey, found, found ? 7 * DAY_MS : DAY_MS);
    return { body: { configured: true, imdb_id: row.imdb_id, ratings: found, cached: false } };
}

const validDay = (text) => typeof text === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(`${text}T00:00:00Z`));

/** The dates of one film for the country, else for the US; { country, dates }. */
function pickCountry(dates) {
    for (const country of [COUNTRY, 'US']) {
        const own = dates.filter((d) => d.country === country);
        if (own.length) return { country, dates: own };
    }
    return { country: null, dates: [] };
}

async function releases(ctx, { query }) {
    const today = isoDay(zonedToday(ctx.now(), ctx.config.appTimeZone));
    const from = qstr(query.from) || today;
    const to = qstr(query.to) || isoDay(new Date(Date.parse(`${from}T12:00:00Z`) + 60 * DAY_MS));
    if (!validDay(from) || !validDay(to) || to < from || Date.parse(to) - Date.parse(from) > 120 * DAY_MS) {
        throw badRequest('Ungültiger Zeitraum (höchstens 120 Tage)', 'BAD_REQUEST');
    }
    const scope = qstr(query.scope) === 'all' ? 'all' : 'list';
    const rows = scope === 'all'
        ? ctx.db.prepare(`SELECT a.id, a.title, a.title_de, a.cover_image, a.tmdb_id, p.status AS my_status FROM animes a
            LEFT JOIN anime_progress p ON p.anime_id = a.id AND p.user_id = ? WHERE a.kind = 'movie' AND a.tmdb_id IS NOT NULL ORDER BY a.id`).all(ctx.user.id)
        : ctx.db.prepare(`SELECT a.id, a.title, a.title_de, a.cover_image, a.tmdb_id, p.status AS my_status FROM animes a
            JOIN anime_progress p ON p.anime_id = a.id AND p.user_id = ? WHERE a.kind = 'movie' AND a.tmdb_id IS NOT NULL ORDER BY a.id`).all(ctx.user.id);
    const events = [];
    let fetched = 0;
    let pending = 0;
    let reason = gateway.searchSourcesFor(ctx, ctx.user.id).includes('tmdb') ? null : 'no_key';
    for (const row of rows) {
        const key = `tmdb:release:${row.tmdb_id}`;
        let dates;
        const hit = cache.read(ctx, key);
        if (hit) {
            dates = hit.value;
        } else if (reason || fetched >= RELEASE_FETCHES) {
            pending++;
            continue;
        } else {
            fetched++;
            try {
                const result = await gateway.call(ctx, 'tmdb', { userId: ctx.user.id }, async (credential) => ({ dates: await tmdb.releaseDates(ctx, row.tmdb_id, { credential }) }));
                dates = result.dates;
                cache.write(ctx, key, dates, 3 * DAY_MS);
            } catch (err) {
                reason = err && err.kind === 'notoken' ? 'no_key' : 'unavailable';
                pending++;
                continue;
            }
        }
        const picked = pickCountry(Array.isArray(dates) ? dates : []);
        const seen = new Set();
        for (const d of picked.dates) {
            if (d.date < from || d.date > to || seen.has(`${d.type}:${d.date}`)) continue;
            seen.add(`${d.type}:${d.date}`);
            events.push({ date: d.date, type: d.type, country: picked.country, anime_id: row.id, title: row.title_de || row.title, cover_image: row.cover_image, my_status: row.my_status || null });
        }
    }
    events.sort((a, b) => a.date.localeCompare(b.date) || String(a.title).localeCompare(String(b.title), 'de'));
    return { body: { from, to, scope, events, reason, pending } };
}

module.exports = { ratings, releases, omdbRatings };
