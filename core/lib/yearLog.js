// The year log (migration 74, table year_log): what a person did that the other tables forget, kept for the year recap
// ("Mein Manga-Jahr", GET /stats/year). Reading marks keep their date anyway (volume_reads.read_at, kept even when the
// volume goes), so they need no log. What would be lost by December:
// - chapters of webtoons: chapter_progress keeps only the current chapter;
// - anime episodes: anime_progress keeps only the count (and the day of the last "Gesehen");
// - "Gesehen" of an anime that is watched again later;
// - lendings: a copy keeps only the current one, the return wipes it;
// - copies that go later (sold, given away, status changed, series deleted): when they came, what they cost, and that
//   they were ever there.
//
// Kinds and what the columns mean for them:
//   chapters    amount = chapters read on `day` (one row per series and day, added up), catalog_series_id, title
//   episodes    amount = episodes watched, minutes = amount × the episode length if known, anime_id, title, media
//   anime_done  a title became "Gesehen" on `day`, anime_id, title, media
//               media = the title's kind (anime | tv | movie), kept here because a deleted title takes its row along
//   lent        a personal copy was lent on `day` (the lending's own date): copy_id, volume_id, catalog_volume_id, title,
//               volume_number, person_user_id / person_name; ended_day when it came back (or the copy went)
//   gone        a personal copy went on `day`: added_day (the day it was entered), purchase_day (its purchase date as
//               stored: YYYY, YYYY-MM or YYYY-MM-DD; NULL when nobody entered one), price (the copy's, else the volume's
//               list price), currency, volume_id, catalog_volume_id, title, volume_number. With a purchase date it
//               counts as a purchase of that year, only while nobody holds the volume again (an undo, a trash restore or
//               a "Für wen?" change to another person puts a copy back)
//
// Episodes and chapters are written by the app code that changes them for a person (PUT chapters, writeProgress); an
// import (CSV, trash restore) writes none, because it repeats an old state. Lendings and removed copies are written by
// triggers, so every path (bulk lending, quick lending, undo, status change, deleting a series) is covered. A step taken
// back on the same day (a count lowered again, a lending undone within two minutes) takes its row back, and a
// copy without a purchase date that goes within two minutes was a slip and writes none.
// Rows go with their account (ON DELETE CASCADE) and stay otherwise: a few thousand a year.

const { zonedToday } = require('../radar');

const KINDS = ['chapters', 'episodes', 'anime_done', 'lent', 'gone'];

// seconds within which a lending that is taken back again is an undo (the app's undo toast lasts 30 s), not a lending
const UNDO_SECONDS = 120;

const YEAR_LOG_TABLE_SQL = `
    CREATE TABLE IF NOT EXISTS year_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN (${KINDS.map(k => `'${k}'`).join(', ')})),
        day TEXT NOT NULL,
        at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        amount REAL,
        minutes INTEGER,
        catalog_series_id INTEGER,
        catalog_volume_id INTEGER,
        volume_id INTEGER,
        copy_id INTEGER,
        anime_id INTEGER REFERENCES animes(id) ON DELETE SET NULL,
        title TEXT,
        volume_number TEXT,
        price REAL,
        currency TEXT,
        person_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        person_name TEXT,
        ended_day TEXT,
        media TEXT,
        added_day TEXT,
        purchase_day TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_year_log_user_day ON year_log (user_id, day);
    CREATE INDEX IF NOT EXISTS idx_year_log_copy ON year_log (copy_id) WHERE copy_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_year_log_anime ON year_log (anime_id) WHERE anime_id IS NOT NULL;
`;

// the volume's catalog entry and the series title as the catalog has them (the series row may be gone already when a
// deleted series takes its volumes along). The triggers name as few columns as they can: SQLite checks every trigger
// when a later migration drops or rebuilds a column, and the currency comes from the catalog (list_currency follows
// mangas.currency)
const VOLUME_FACTS = (volume) => `
    FROM volumes v
    LEFT JOIN catalog_volumes cv ON cv.id = v.catalog_volume_id
    LEFT JOIN catalog_series cs ON cs.id = cv.series_id
    LEFT JOIN mangas m ON m.id = v.manga_id
    WHERE v.id = ${volume}`;

const LENT_COLUMNS = 'user_id, kind, day, copy_id, volume_id, catalog_volume_id, title, volume_number, person_user_id, person_name';
const lentValues = (copy) => `${copy}.owner_user_id, 'lent', ${copy}.lent_at, ${copy}.id, v.id, v.catalog_volume_id,
    COALESCE(m.title, cs.title), v.volume_number, ${copy}.lent_to_user_id, ${copy}.lent_to_name`;
const openLending = (copy) => `kind = 'lent' AND copy_id = ${copy}.id AND ended_day IS NULL`;
const justNow = `(julianday('now') - julianday(at)) * 86400 < ${UNDO_SECONDS}`;

const GONE_COLUMNS = 'user_id, kind, day, added_day, purchase_day, volume_id, copy_id, catalog_volume_id, title, volume_number, price, currency';
const purchased = (copy, volume) => `TRIM(COALESCE(${copy}.purchase_date, ${volume}.purchase_date))`;
// a CASE and no plain GLOB: NULL (no date at all) has to be false, not unknown
const isDated = (copy, volume) => `CASE WHEN ${purchased(copy, volume)} GLOB '[0-9][0-9][0-9][0-9]*' THEN 1 ELSE 0 END`;
const goneDays = (copy, volume) => `date('now'), date(${copy}.created_at), CASE WHEN ${isDated(copy, volume)} THEN ${purchased(copy, volume)} END`;
const notJustAdded = (copy) => `COALESCE((julianday('now') - julianday(${copy}.created_at)) * 86400, ${UNDO_SECONDS}) >= ${UNDO_SECONDS}`;

const YEAR_LOG_TRIGGERS = ['trg_year_log_lent_ins', 'trg_year_log_lent_upd', 'trg_year_log_lent_end', 'trg_year_log_copy_gone', 'trg_year_log_volume_gone'];

const YEAR_LOG_TRIGGERS_SQL = `
    -- a copy that is lent: a new lending, or one that comes back with its copy (undo, trash restore) takes its old row again
    CREATE TRIGGER IF NOT EXISTS trg_year_log_lent_ins AFTER INSERT ON volume_copies
    WHEN NEW.owner_user_id IS NOT NULL AND NEW.lent_at IS NOT NULL BEGIN
        UPDATE year_log SET copy_id = NEW.id, ended_day = NULL WHERE id = (
            SELECT y.id FROM year_log y JOIN volumes v ON v.id = NEW.volume_id
            WHERE y.kind = 'lent' AND y.user_id = NEW.owner_user_id AND y.catalog_volume_id IS v.catalog_volume_id AND y.day = NEW.lent_at
              AND y.person_user_id IS NEW.lent_to_user_id AND y.person_name IS NEW.lent_to_name
            ORDER BY y.id DESC LIMIT 1);
        INSERT INTO year_log (${LENT_COLUMNS})
        SELECT ${lentValues('NEW')} ${VOLUME_FACTS('NEW.volume_id')}
          AND NOT EXISTS (SELECT 1 FROM year_log WHERE ${openLending('NEW')});
    END;
    -- lent or lent to someone else: the lending before ends (taken back when it is only seconds old: a correction), a
    -- lending that was given back and is now undone opens again, anything else is a new row. A lent copy of the household
    -- that somebody takes over is that person's lending from then on
    CREATE TRIGGER IF NOT EXISTS trg_year_log_lent_upd AFTER UPDATE OF lent_at, lent_to_user_id, lent_to_name, owner_user_id ON volume_copies
    WHEN NEW.owner_user_id IS NOT NULL AND NEW.lent_at IS NOT NULL
     AND (OLD.lent_at IS NULL OR OLD.lent_at IS NOT NEW.lent_at OR OLD.lent_to_user_id IS NOT NEW.lent_to_user_id
          OR OLD.lent_to_name IS NOT NEW.lent_to_name OR OLD.owner_user_id IS NOT NEW.owner_user_id) BEGIN
        DELETE FROM year_log WHERE ${openLending('NEW')} AND ${justNow};
        UPDATE year_log SET ended_day = date('now') WHERE ${openLending('NEW')};
        UPDATE year_log SET ended_day = NULL WHERE id = (
            SELECT id FROM year_log WHERE kind = 'lent' AND copy_id = NEW.id AND user_id = NEW.owner_user_id AND day = NEW.lent_at
              AND person_user_id IS NEW.lent_to_user_id AND person_name IS NEW.lent_to_name AND ended_day IS NOT NULL
            ORDER BY id DESC LIMIT 1);
        INSERT INTO year_log (${LENT_COLUMNS})
        SELECT ${lentValues('NEW')} ${VOLUME_FACTS('NEW.volume_id')}
          AND NOT EXISTS (SELECT 1 FROM year_log WHERE ${openLending('NEW')});
    END;
    -- given back, or the copy is the household's again: the lending ends today, or goes when it is only seconds old (the
    -- undo of "Verleihen" or of the takeover)
    CREATE TRIGGER IF NOT EXISTS trg_year_log_lent_end AFTER UPDATE OF lent_at, owner_user_id ON volume_copies
    WHEN OLD.lent_at IS NOT NULL AND (NEW.lent_at IS NULL OR NEW.owner_user_id IS NULL) BEGIN
        DELETE FROM year_log WHERE ${openLending('OLD')} AND ${justNow};
        UPDATE year_log SET ended_day = date('now') WHERE ${openLending('OLD')};
    END;
    -- a personal copy that goes: when it came and its purchase are kept, and a lending of it ends
    CREATE TRIGGER IF NOT EXISTS trg_year_log_copy_gone BEFORE DELETE ON volume_copies
    WHEN OLD.owner_user_id IS NOT NULL BEGIN
        UPDATE year_log SET ended_day = date('now') WHERE ${openLending('OLD')};
        INSERT INTO year_log (${GONE_COLUMNS})
        SELECT OLD.owner_user_id, 'gone', ${goneDays('OLD', 'v')}, v.id, OLD.id, v.catalog_volume_id,
               COALESCE(m.title, cs.title), v.volume_number, COALESCE(OLD.purchase_price, v.price), cs.list_currency
        ${VOLUME_FACTS('OLD.volume_id')}
          AND (${isDated('OLD', 'v')} OR ${notJustAdded('OLD')});
    END;
    -- a volume that is deleted takes its copies along after its row is gone, so it writes their rows itself first
    CREATE TRIGGER IF NOT EXISTS trg_year_log_volume_gone BEFORE DELETE ON volumes BEGIN
        UPDATE year_log SET ended_day = date('now')
         WHERE kind = 'lent' AND ended_day IS NULL AND copy_id IN (SELECT id FROM volume_copies WHERE volume_id = OLD.id);
        INSERT INTO year_log (${GONE_COLUMNS})
        SELECT c.owner_user_id, 'gone', ${goneDays('c', 'OLD')}, OLD.id, c.id, OLD.catalog_volume_id,
               COALESCE(m.title, cs.title), OLD.volume_number, COALESCE(c.purchase_price, OLD.price), cs.list_currency
        FROM volume_copies c
        LEFT JOIN catalog_volumes cv ON cv.id = OLD.catalog_volume_id
        LEFT JOIN catalog_series cs ON cs.id = cv.series_id
        LEFT JOIN mangas m ON m.id = OLD.manga_id
        WHERE c.volume_id = OLD.id AND c.owner_user_id IS NOT NULL
          AND (${isDated('c', 'OLD')} OR ${notJustAdded('c')});
    END;
`;

const pad = (n) => String(n).padStart(2, '0');

/** ctx.now() as SQLite's CURRENT_TIMESTAMP writes it ("YYYY-MM-DD HH:MM:SS", UTC). */
const sqlTime = (date) => date.toISOString().replace('T', ' ').slice(0, 19);

/** "YYYY-MM-DD" of `when` (a Date, ms or an ISO text; default ctx.now()) in the app's time zone. */
function dayOf(ctx, when) {
    let date = when === undefined || when === null ? ctx.now() : new Date(when);
    if (Number.isNaN(date.getTime())) date = ctx.now();
    const d = zonedToday(date, ctx.config && ctx.config.appTimeZone);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const hasTable = (db) => Boolean(db.prepare("SELECT 1 AS hit FROM sqlite_master WHERE type = 'table' AND name = 'year_log'").get());

/**
 * Adds `delta` (chapters or episodes) for one series or anime on `day`: one row per day and thing, added up. A negative
 * delta takes back what that day's row holds (a count corrected on the same day), never more and never earlier days.
 * `key` is { catalog_series_id } or { anime_id }; `extra` the title and, for episodes, media and the minutes per episode.
 */
function addCount(ctx, userId, kind, day, key, delta, extra = {}) {
    if (!delta || !Number.isFinite(delta) || !hasTable(ctx.db)) return;
    const column = key.anime_id !== undefined ? 'anime_id' : 'catalog_series_id';
    const id = key[column];
    if (id === null || id === undefined) return;
    const row = ctx.db.prepare(`SELECT id, amount FROM year_log WHERE user_id = ? AND kind = ? AND day = ? AND ${column} = ? ORDER BY id DESC LIMIT 1`)
        .get(userId, kind, day, id);
    const perEpisode = extra.minutes_per_episode > 0 ? extra.minutes_per_episode : null;
    if (row) {
        const amount = Math.max(0, Math.round((row.amount + delta) * 10) / 10);
        if (amount <= 0) ctx.db.prepare('DELETE FROM year_log WHERE id = ?').run(row.id);
        else ctx.db.prepare('UPDATE year_log SET amount = ?, minutes = ?, at = ? WHERE id = ?')
            .run(amount, perEpisode ? Math.round(amount * perEpisode) : null, sqlTime(ctx.now()), row.id);
        return;
    }
    if (delta < 0) return;
    ctx.db.prepare(`INSERT INTO year_log (user_id, kind, day, at, ${column}, amount, minutes, title, media) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(userId, kind, day, sqlTime(ctx.now()), id, Math.round(delta * 10) / 10, perEpisode ? Math.round(delta * perEpisode) : null, extra.title ?? null, extra.media ?? null);
}

/** Chapters of a webtoon read by `userId`: from `previous` to `next` (a lower one takes back the same day's). */
function logChapters(ctx, mangaId, userId, previous, next) {
    if (!hasTable(ctx.db)) return;
    const series = ctx.db.prepare('SELECT catalog_series_id, title FROM mangas WHERE id = ?').get(mangaId);
    if (!series) return;
    addCount(ctx, userId, 'chapters', dayOf(ctx), { catalog_series_id: series.catalog_series_id }, (Number(next) || 0) - (Number(previous) || 0), { title: series.title });
}

/**
 * What writeProgress changed for `userId` on anime `animeId`: episodes from `before` to `after` (counts), and whether it
 * became or stopped being "Gesehen". `at` dates it (a synced history names when it was watched; default now).
 */
function logAnime(ctx, animeId, userId, { before, after, at } = {}) {
    if (!hasTable(ctx.db) || !after) return;
    const anime = ctx.db.prepare('SELECT title, duration, kind FROM animes WHERE id = ?').get(animeId);
    if (!anime) return;
    const day = dayOf(ctx, at);
    const delta = (after.episodes_watched || 0) - ((before && before.episodes_watched) || 0);
    addCount(ctx, userId, 'episodes', day, { anime_id: animeId }, delta, { title: anime.title, media: anime.kind, minutes_per_episode: anime.duration });
    const wasDone = before && before.status === 'Gesehen';
    if (after.status === 'Gesehen' && !wasDone) {
        ctx.db.prepare("INSERT INTO year_log (user_id, kind, day, at, anime_id, title, media) VALUES (?, 'anime_done', ?, ?, ?, ?, ?)")
            .run(userId, day, sqlTime(ctx.now()), animeId, anime.title, anime.kind);
    } else if (wasDone && after.status !== 'Gesehen') {
        // "Gesehen" taken back on the day it was set: it was a slip, not a finished anime
        ctx.db.prepare("DELETE FROM year_log WHERE user_id = ? AND kind = 'anime_done' AND anime_id = ? AND day = ?").run(userId, animeId, day);
    }
}

/**
 * Takes back what the log holds for anime `animeId` of `userId` written since `sinceMs` (the undo of an entry the
 * Crunchyroll history added within the hour: it was never watched here).
 */
function forgetAnime(ctx, animeId, userId, sinceMs) {
    if (!hasTable(ctx.db)) return;
    ctx.db.prepare("DELETE FROM year_log WHERE user_id = ? AND anime_id = ? AND kind IN ('episodes', 'anime_done') AND at >= ?")
        .run(userId, animeId, sqlTime(new Date(sinceMs)));
}

const yearOfDay = (day) => {
    const m = /^(\d{4})/.exec(String(day || ''));
    return m ? Number(m[1]) : null;
};

/** How many titles the "Gesehen" rows name: one watched twice counts once, a deleted one by its name unless it is back. */
function countTitles(rows) {
    const kept = rows.filter((r) => r.anime_id !== null);
    const names = new Set(kept.map((r) => r.title));
    return new Set(kept.map((r) => r.anime_id)).size + new Set(rows.filter((r) => r.anime_id === null && !names.has(r.title)).map((r) => r.title)).size;
}

/**
 * The year figures of the log for `userId` in `year`: { chapters, episodes, minutes, anime_finished, films, lent, gone_bought }.
 * episodes, minutes and anime_finished are anime only; films = { movies, shows, episodes, minutes }: films and shows
 * finished, the episodes of shows, the minutes of both.
 * `others`: false leaves out what only the person sees (whom they lent to). `anime`: false leaves out the anime part
 * (an account that hides its anime list from others). gone_bought lists the purchases of copies removed since that no
 * copy has replaced (see the header), as { volumes, total (EUR), other_currency }.
 */
function yearFigures(ctx, userId, year, { anime = true, own = true } = {}) {
    const empty = { chapters: 0, episodes: 0, minutes: 0, anime_finished: 0, films: { movies: 0, shows: 0, episodes: 0, minutes: 0 }, lent: { volumes: 0, people: 0, top: null }, gone_bought: { volumes: 0, total: 0, other_currency: 0 } };
    if (!hasTable(ctx.db)) return empty;
    const out = empty;
    const from = `${year}`;
    const to = `${year + 1}`;
    const rows = ctx.db.prepare("SELECT kind, COALESCE(media, 'anime') AS media, SUM(amount) AS amount, SUM(minutes) AS minutes FROM year_log WHERE user_id = ? AND day >= ? AND day < ? AND kind IN ('chapters', 'episodes') GROUP BY 1, 2")
        .all(userId, from, to);
    for (const r of rows) {
        if (r.kind === 'chapters') out.chapters = Math.round((r.amount || 0) * 10) / 10;
        else if (!anime) continue;
        else if (r.media === 'anime') {
            out.episodes = r.amount || 0;
            out.minutes = r.minutes || 0;
        } else {
            if (r.media === 'tv') out.films.episodes = r.amount || 0;
            out.films.minutes += r.minutes || 0;
        }
    }
    if (anime) {
        const done = ctx.db.prepare("SELECT anime_id, title, COALESCE(media, 'anime') AS media FROM year_log WHERE user_id = ? AND kind = 'anime_done' AND day >= ? AND day < ?")
            .all(userId, from, to);
        const finished = (media) => countTitles(done.filter((r) => r.media === media));
        out.anime_finished = finished('anime');
        out.films.movies = finished('movie');
        out.films.shows = finished('tv');
    }
    const lendings = ctx.db.prepare(`SELECT person_user_id, person_name, u.username AS account, COUNT(DISTINCT COALESCE(y.catalog_volume_id, -y.volume_id)) AS volumes
        FROM year_log y LEFT JOIN users u ON u.id = y.person_user_id
        WHERE y.user_id = ? AND y.kind = 'lent' AND y.day >= ? AND y.day < ?
        GROUP BY COALESCE('u' || y.person_user_id, 'n' || lower(y.person_name))
        ORDER BY volumes DESC, MIN(y.id)`).all(userId, from, to);
    out.lent.volumes = ctx.db.prepare(`SELECT COUNT(DISTINCT COALESCE(catalog_volume_id, -volume_id)) AS n FROM year_log
        WHERE user_id = ? AND kind = 'lent' AND day >= ? AND day < ?`).get(userId, from, to).n;
    out.lent.people = lendings.length;
    if (own && lendings.length) {
        const top = lendings[0];
        out.lent.top = { name: top.account || top.person_name || null, user_id: top.person_user_id ?? null, volumes: top.volumes };
    }
    // a removed copy counts while nobody holds that volume again and the person has no copy of that edition elsewhere
    const gone = ctx.db.prepare(`
        SELECT y.catalog_volume_id, MIN(y.purchase_day) AS day, MAX(y.price) AS price, MAX(y.currency) AS currency
        FROM year_log y
        WHERE y.user_id = ? AND y.kind = 'gone' AND y.purchase_day IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM volume_copies c WHERE c.volume_id = y.volume_id)
          AND NOT EXISTS (SELECT 1 FROM volume_copies c JOIN volumes v ON v.id = c.volume_id
                          WHERE c.owner_user_id = y.user_id AND v.catalog_volume_id = y.catalog_volume_id)
        GROUP BY COALESCE(y.catalog_volume_id, -y.volume_id)
    `).all(userId);
    for (const g of gone) {
        if (yearOfDay(g.day) !== year) continue;
        out.gone_bought.volumes++;
        if (g.price === null || g.price === undefined) continue;
        if ((g.currency || 'EUR') === 'EUR') out.gone_bought.total += Number(g.price) || 0;
        else out.gone_bought.other_currency++;
    }
    out.gone_bought.total = Math.round(out.gone_bought.total * 100) / 100;
    return out;
}

/** The years the log has something for (for the year picker); `anime` false: without the ones only anime or films are in. */
function loggedYears(ctx, userId, { anime = true } = {}) {
    if (!hasTable(ctx.db)) return [];
    return ctx.db.prepare(`SELECT DISTINCT CAST(substr(day, 1, 4) AS INTEGER) AS y FROM year_log WHERE user_id = ? AND kind NOT IN ('gone'${anime ? '' : ", 'episodes', 'anime_done'"}) AND day GLOB '[0-9][0-9][0-9][0-9]*'`)
        .all(userId).map(r => r.y);
}

module.exports = {
    KINDS,
    YEAR_LOG_TABLE_SQL,
    YEAR_LOG_TRIGGERS,
    YEAR_LOG_TRIGGERS_SQL,
    dayOf,
    logChapters,
    logAnime,
    forgetAnime,
    yearFigures,
    loggedYears
};
