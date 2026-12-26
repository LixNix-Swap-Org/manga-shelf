// The programme of the module "Kinoprogramm": which cinemas an account chose and what they show in the next days.
//   GET /cinema/cinemas  { cinemas: [{ key, name, city }], chosen: [<key>], own: [{ id, name, url }] }
//   PUT /cinema/me       { cinemas: [<key>] }: the chosen cinemas with a programme (users.cinemas); answers the same shape
//   GET /cinema/program  { cinemas: [{ key, name, city, url? }], today, days: [<day>], failed: [<key>], old: [<key>],
//                          films: [{ title, genre, fsk, minutes, poster, cover_image, anime_id, shows: [{ id, cinema, at, tags, url, visit_id }] }] }
//                        poster is the cinema's picture, cover_image the one of the entry on the own list.
//                        A film is one entry over all cinemas; own cinemas have the key "own:<id>" and the showings typed in for them.
// A programme is kept for three hours for everybody on the server; when a cinema does not answer, the last one stays for a
// day (`old`), and it is asked again after five minutes at the earliest.
const { HttpError, badRequest, msg } = require('../../errors');
const cache = require('../../anime/cache');
const cinestar = require('./cinestar');
const extra = require('./extra');
const { localAt, addDays } = require('./tools');

const MINUTE = 60 * 1000;
const LIST_TTL = 7 * 24 * 60 * MINUTE;
const PROGRAM_TTL = 3 * 60 * MINUTE;
const RETRY_AFTER = 5 * MINUTE;
const LIST_KEY = 'cinema:list';
const MAX_CHOSEN = 8;
const DAYS = 7;

const programKey = (key) => `cinema:program:${key}`;

// db -> cache key -> the running request, so that several people opening the tab ask a cinema once
const running = new WeakMap();

/**
 * The cached value of `key`, else what `load` answers, kept for `ttl`: { value, old }. After a failure the expired value is
 * used (`old`) and `load` rests for RETRY_AFTER; without an expired value the failure is thrown.
 */
async function cached(ctx, key, ttl, load) {
    const hit = cache.read(ctx, key);
    if (hit) return { value: hit.value, old: false };
    const stale = cache.read(ctx, key, { allowStale: true });
    const failed = () => {
        if (stale) return { value: stale.value, old: true };
        throw new HttpError(503, 'Das Kinoprogramm ist gerade nicht erreichbar, bitte später noch einmal versuchen', 'CINEMA_UNAVAILABLE');
    };
    if (cache.read(ctx, `${key}:failed`)) return failed();
    if (!running.has(ctx.db)) running.set(ctx.db, new Map());
    const calls = running.get(ctx.db);
    if (!calls.has(key)) {
        calls.set(key, load().then(
            (value) => { cache.write(ctx, key, value, ttl); return value; },
            (err) => { cache.write(ctx, `${key}:failed`, 1, RETRY_AFTER); throw err; }
        ).finally(() => calls.delete(key)));
    }
    try {
        return { value: await calls.get(key), old: false };
    } catch (err) {
        if (ctx.log && ctx.log.warn) ctx.log.warn(`[Kinoprogramm] ${err && err.message}`);
        return failed();
    }
}

const needsRequest = (ctx, key) => !cache.read(ctx, key) && !cache.read(ctx, `${key}:failed`);

/** Every cinema with a programme, by city: CineStar's (none while their list is out of reach) and those of the server's own source files. */
async function catalog(ctx) {
    if (ctx.limit && needsRequest(ctx, LIST_KEY)) await ctx.limit('lookup');
    let list = [];
    try {
        list = (await cached(ctx, LIST_KEY, LIST_TTL, () => cinestar.cinemas(ctx))).value;
    } catch (_) {
        // the other cinemas do not need the list
    }
    return [...list, ...extra.cinemas(ctx)].sort((a, b) => a.city.localeCompare(b.city, 'de') || a.name.localeCompare(b.name, 'de'));
}

function chosenOf(ctx) {
    const row = ctx.db.prepare('SELECT cinemas FROM users WHERE id = ?').get(ctx.user.id);
    try {
        const list = JSON.parse((row && row.cinemas) || '[]');
        return Array.isArray(list) ? list.filter((key) => typeof key === 'string') : [];
    } catch (_) {
        return [];
    }
}

const ownCinemas = (ctx) => ctx.db.prepare('SELECT id, name, url FROM own_cinemas WHERE user_id = ? ORDER BY name COLLATE NOCASE, id').all(ctx.user.id);

async function listCinemas(ctx) {
    const all = await catalog(ctx);
    return { body: { cinemas: all.map(({ key, name, city }) => ({ key, name, city })), chosen: chosenOf(ctx), own: ownCinemas(ctx) } };
}

async function choose(ctx, { body }) {
    const wanted = body && body.cinemas;
    if (!Array.isArray(wanted) || wanted.some((key) => typeof key !== 'string')) throw badRequest('Ungültige Angabe zu den Kinos');
    const keys = [...new Set(wanted)];
    if (keys.length > MAX_CHOSEN) throw badRequest(msg('Höchstens {max} Kinos', { max: MAX_CHOSEN }));
    const before = new Set(chosenOf(ctx));
    const known = new Set((await catalog(ctx)).map((c) => c.key));
    // a cinema that is chosen already may stay while the list is out of reach
    if (keys.some((key) => !known.has(key) && !before.has(key))) throw badRequest('Dieses Kino gibt es in der Liste nicht');
    ctx.db.prepare('UPDATE users SET cinemas = ? WHERE id = ?').run(keys.length ? JSON.stringify(keys) : null, ctx.user.id);
    return listCinemas(ctx);
}

/** The films of one cinema of the catalog: { value, old }. */
const filmsOf = (ctx, cinema) => cached(ctx, programKey(cinema.key), PROGRAM_TTL, () => (cinema.key.startsWith('cinestar:')
    ? cinestar.program(ctx, cinema) : extra.program(ctx, cinema, localAt(ctx.now().getTime()).slice(0, 10))));

// what cinemas put around a title: their series in front of it or behind it, and the version in brackets
const SERIES_BEFORE = /^(?:(?:cinelady|cinescream|cinespecial|cineanime|happy family|mein erster kinobesuch)?\s*(?:preview)?\s*:)\s*/i;
const SERIES_AFTER = /\s[-–]\s*(?:best of cinema|seniorenkino|cinespecial|anime nights(?: \d{4})?)\s*$/i;

/** The key under which the same film of two cinemas, or of a cinema and the own list, is found. */
function titleKey(title) {
    const plain = String(title || '').replace(/\([^)]*\)/g, ' ').trim().replace(SERIES_BEFORE, '').replace(SERIES_AFTER, '')
        .replace(/ß/g, 'ss').normalize('NFKD').toLowerCase().replace(/\b3d\b/g, ' ').replace(/&/g, ' und ').replace(/[^\p{L}\p{N}]+/gu, '');
    return plain || String(title || '').trim().toLowerCase();
}

/** titleKey -> { id, cover } of the films on the caller's list (every title they are known by); given up ones do not count. */
function ownList(ctx) {
    const rows = ctx.db.prepare(`
        SELECT a.id, a.cover_image, a.title, a.title_de, a.title_english, a.title_romaji, a.title_native
        FROM anime_progress p JOIN animes a ON a.id = p.anime_id
        WHERE p.user_id = ? AND p.status <> 'Abgebrochen' AND (a.kind = 'movie' OR a.format = 'MOVIE') ORDER BY a.id
    `).all(ctx.user.id);
    const map = new Map();
    for (const row of rows) {
        for (const title of [row.title, row.title_de, row.title_english, row.title_romaji, row.title_native]) {
            const key = title && titleKey(title);
            if (key && !map.has(key)) map.set(key, { id: row.id, cover: row.cover_image || null });
        }
    }
    return map;
}

function parseTags(json) {
    try {
        const tags = JSON.parse(json || '[]');
        return Array.isArray(tags) ? tags : [];
    } catch (_) {
        return [];
    }
}

async function program(ctx) {
    const now = localAt(ctx.now().getTime());
    const today = now.slice(0, 10);
    const chosen = chosenOf(ctx);
    const own = ownCinemas(ctx);
    const byKey = new Map(chosen.length ? (await catalog(ctx)).map((c) => [c.key, c]) : []);
    const failed = [];
    const old = [];
    const cinemas = chosen.map((key) => byKey.get(key) || { key, name: key.startsWith('cinestar:') ? 'CineStar' : 'Kino', city: '' });
    if (ctx.limit && cinemas.some((c) => byKey.has(c.key) && needsRequest(ctx, programKey(c.key)))) await ctx.limit('lookup');
    const programs = await Promise.all(cinemas.map(async (cinema) => {
        try {
            if (!byKey.has(cinema.key)) throw new Error('not in the list');
            const answer = await filmsOf(ctx, cinema);
            if (answer.old) old.push(cinema.key);
            return answer.value;
        } catch (_) {
            failed.push(cinema.key);
            return [];
        }
    }));

    const visits = ctx.db.prepare('SELECT * FROM cinema_visits WHERE user_id = ? AND starts_at >= ? ORDER BY starts_at, id').all(ctx.user.id, now);
    const visitOf = new Map(visits.filter((v) => v.show_id && v.in_calendar).map((v) => [v.show_id, v.id]));
    const last = addDays(today, DAYS);
    const days = new Set(Array.from({ length: DAYS }, (_, i) => addDays(today, i)));
    const mine = ownList(ctx);
    const films = new Map();
    const add = (film, cinemaKey, shows) => {
        const key = titleKey(film.title);
        const listed = mine.get(key);
        let entry = films.get(key);
        if (!entry) films.set(key, entry = { title: film.title, genre: '', fsk: null, minutes: null, poster: null, cover_image: listed ? listed.cover : null, anime_id: listed ? listed.id : null, shows: [] });
        entry.genre = entry.genre || film.genre || '';
        entry.fsk = entry.fsk ?? film.fsk ?? null;
        entry.minutes = entry.minutes ?? film.minutes ?? null;
        entry.poster = entry.poster || film.poster || null;
        for (const show of shows) entry.shows.push({ ...show, cinema: cinemaKey });
    };
    programs.forEach((list, i) => {
        for (const film of list) {
            const shows = film.shows.filter((s) => s.at >= now && s.at < last).map((s) => ({ ...s, visit_id: visitOf.get(s.id) || null }));
            if (shows.length) add(film, cinemas[i].key, shows);
        }
    });
    const ownUrl = new Map(own.map((c) => [c.id, c.url]));
    for (const visit of visits) {
        if (!visit.own_cinema_id) continue;
        days.add(visit.starts_at.slice(0, 10));
        const listed = visit.anime_id ? ctx.db.prepare('SELECT cover_image FROM animes WHERE id = ?').get(visit.anime_id) : null;
        add({ title: visit.title, minutes: visit.minutes }, `own:${visit.own_cinema_id}`, [{
            id: `own:${visit.id}`, at: visit.starts_at, tags: parseTags(visit.tags), url: ownUrl.get(visit.own_cinema_id) || null, visit_id: visit.in_calendar ? visit.id : null
        }]);
        const entry = films.get(titleKey(visit.title));
        entry.anime_id = entry.anime_id ?? visit.anime_id;
        entry.cover_image = entry.cover_image || (listed && listed.cover_image) || null;
    }
    for (const film of films.values()) film.shows.sort((a, b) => a.at.localeCompare(b.at));
    return {
        body: {
            cinemas: [...cinemas.map(({ key, name, city }) => ({ key, name, city })), ...own.map((c) => ({ key: `own:${c.id}`, name: c.name, city: '', url: c.url }))],
            today, days: [...days].sort(), failed, old, films: [...films.values()]
        }
    };
}

/** { cinema, film, show } behind a show id ("cinestar:41:2"), looked up in the cinema's own programme; null for none. */
async function findShow(ctx, id) {
    const m = /^([a-z][a-z0-9-]{1,30}:\d{1,6}):[A-Za-z0-9]{1,40}$/.exec(String(id || ''));
    const cinema = m && (await catalog(ctx)).find((c) => c.key === m[1]);
    if (!cinema) return null;
    if (ctx.limit && needsRequest(ctx, programKey(cinema.key))) await ctx.limit('lookup');
    for (const film of (await filmsOf(ctx, cinema)).value) {
        const show = film.shows.find((s) => s.id === id);
        if (show) return { cinema, film, show };
    }
    return null;
}

module.exports = { listCinemas, choose, program, findShow, ownList, titleKey, parseTags };
