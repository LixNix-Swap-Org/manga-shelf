// Watching in the module "Filme & Serien": the extras of one film or TV show, rewatching, "Abgebrochen bei", own recap
// notes per season, and "Heute Abend" (what a group could watch tonight).
//   GET    /films/entries/:id          { rewatch_count, dropped_season, dropped_episode, recaps, copies, franchises }
//   POST   /films/entries/:id/rewatch  starts the entry again: status "Schaue", counter 0, rewatch_count + 1; answers an
//                                      undo_token, and { undo_token } takes that restart back
//   PUT    /films/entries/:id/dropped  { season, episode } where the caller stopped (null clears it)
//   POST   /films/entries/:id/recaps   { season_number?, body, spoiler_free? }
//   PUT    /films/recaps/:id           the same fields; DELETE /films/recaps/:id (only own notes)
//   POST   /films/tonight              { user_ids?, kinds?, max_minutes?, unseen_only?, owned_only?, include_tags?, exclude_tags? }
const access = require('../../lib/access');
const { HttpError, badRequest, conflict, notFound } = require('../../errors');
const { isBlank } = require('../../lib/validate');
const { zonedToday } = require('../../radar');
const { splitTags, normalizeTag } = require('../../lib/tags');
const { rememberUndo } = require('../../handlers/volumes');

const KINDS = ['movie', 'tv'];
const ACTIVE = ['Geplant', 'Schaue', 'Pausiert'];
const RECAP_MAX = 5000;
const TONIGHT_LIMIT = 20;

const nowIso = (ctx) => new Date(ctx.now()).toISOString();
const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function loadEntry(ctx, rawId) {
    const id = access.parseId(rawId);
    const row = id && ctx.db.prepare('SELECT id, kind, title, title_de, episodes, duration FROM animes WHERE id = ?').get(id);
    if (!row) throw notFound('Titel');
    return row;
}

function ownProgress(ctx, animeId) {
    return ctx.db.prepare('SELECT * FROM anime_progress WHERE anime_id = ? AND user_id = ?').get(animeId, ctx.user.id) || null;
}

const recapShape = (row) => ({ id: row.id, anime_id: row.anime_id, season_number: row.season_number, body: row.body, spoiler_free: row.spoiler_free === 1, created_at: row.created_at, updated_at: row.updated_at });

function entry(ctx, { params }) {
    const row = loadEntry(ctx, params.id);
    const progress = ownProgress(ctx, row.id);
    const recaps = ctx.db.prepare('SELECT * FROM recap_notes WHERE user_id = ? AND anime_id = ? ORDER BY season_number IS NULL, season_number, id').all(ctx.user.id, row.id).map(recapShape);
    const scope = access.inShelves('c.shelf_id', access.accessibleShelfIds(ctx));
    const visible = access.visibleUserIds(ctx);
    const copies = ctx.db.prepare(`
        SELECT c.id, c.shelf_id, s.name AS shelf_name, c.format, c.edition, c.steelbook, c.mediabook, c.boxset, c.owner_user_id, o.username AS owner_name,
               c.lent_to_user_id, COALESCE(b.username, c.lent_to_name) AS lent_to
        FROM media_copies c JOIN shelves s ON s.id = c.shelf_id
        LEFT JOIN users o ON o.id = c.owner_user_id LEFT JOIN users b ON b.id = c.lent_to_user_id
        WHERE c.anime_id = ? AND ${scope.sql} ORDER BY c.id
    `).all(row.id, ...scope.params).map((c) => ({
        ...c, steelbook: c.steelbook === 1, mediabook: c.mediabook === 1, boxset: c.boxset === 1,
        owner_name: c.owner_user_id === null || !visible || visible.has(Number(c.owner_user_id)) ? c.owner_name : null,
        lent_to: c.lent_to_user_id === null || !visible || visible.has(Number(c.lent_to_user_id)) ? c.lent_to : null
    }));
    const franchises = ctx.db.prepare(`
        SELECT f.id, f.name, i.release_order, (SELECT count(*) FROM franchise_items x WHERE x.franchise_id = f.id) AS size
        FROM franchise_items i JOIN franchises f ON f.id = i.franchise_id WHERE i.anime_id = ? ORDER BY f.name COLLATE NOCASE
    `).all(row.id);
    return {
        body: {
            anime_id: row.id, kind: row.kind, on_list: Boolean(progress),
            rewatch_count: progress ? progress.rewatch_count : 0,
            dropped_season: progress ? progress.dropped_season : null,
            dropped_episode: progress ? progress.dropped_episode : null,
            recaps, copies, franchises
        }
    };
}

// what "Neu anfangen" overwrites, for its undo
const REWATCH_COLUMNS = ['status', 'episodes_watched', 'watched_episodes', 'resume_url', 'resume_episode', 'started_at', 'finished_at',
    'dropped_season', 'dropped_episode', 'rewatch_count', 'updated_at'];

/** Takes a restart back with its token (ctx.undo), only while the entry has not changed since. */
function undoRewatch(ctx, animeId, token) {
    if (typeof token !== 'string' || !token.trim() || token.length > 100) throw badRequest('Ungültige Rückgängig-Daten', 'REWATCH_UNDO');
    const found = ctx.undo.get(token);
    const entry = found && found.previous && found.previous.kind === 'rewatch' && found.userId === ctx.user.id && found.previous.animeId === animeId ? found : null;
    if (!entry || entry.expires <= ctx.now().getTime() || entry.generation !== ctx.db.generation()) {
        throw new HttpError(410, 'Rückgängig ist nicht mehr möglich (abgelaufen oder schon ausgeführt)', 'REWATCH_UNDO_EXPIRED');
    }
    const { row, after } = entry.previous;
    const now = ownProgress(ctx, animeId);
    if (!now || REWATCH_COLUMNS.some((name) => now[name] !== after[name])) {
        throw conflict('Das lässt sich nicht mehr rückgängig machen, weil sich der Eintrag inzwischen geändert hat', 'REWATCH_UNDO_CHANGED');
    }
    ctx.db.prepare(`UPDATE anime_progress SET ${REWATCH_COLUMNS.map((name) => `${name} = ?`).join(', ')} WHERE anime_id = ? AND user_id = ?`)
        .run(...REWATCH_COLUMNS.map((name) => row[name]), animeId, ctx.user.id);
    ctx.undo.delete(token);
    return { body: { anime_id: animeId, rewatch_count: row.rewatch_count, status: row.status, undone: true } };
}

function rewatch(ctx, { params, body }) {
    const row = loadEntry(ctx, params.id);
    if (body && body.undo_token !== undefined) return undoRewatch(ctx, row.id, body.undo_token);
    if (!KINDS.includes(row.kind)) throw badRequest('Nur Filme und Serien lassen sich hier neu anfangen', 'MEDIA_KIND');
    const progress = ownProgress(ctx, row.id);
    if (!progress) throw badRequest('Der Titel steht nicht auf deiner Liste', 'NOT_ON_LIST');
    const today = isoDay(zonedToday(ctx.now(), ctx.config.appTimeZone));
    ctx.db.prepare(`
        UPDATE anime_progress SET status = 'Schaue', episodes_watched = 0, watched_episodes = NULL, resume_url = NULL, resume_episode = NULL,
            started_at = ?, finished_at = NULL, dropped_season = NULL, dropped_episode = NULL, rewatch_count = rewatch_count + 1, updated_at = ?
        WHERE anime_id = ? AND user_id = ?
    `).run(today, nowIso(ctx), row.id, ctx.user.id);
    const after = ownProgress(ctx, row.id);
    const undo = rememberUndo(ctx, { kind: 'rewatch', animeId: row.id, row: progress, after }, 'viewer');
    return { body: { anime_id: row.id, previous: progress, rewatch_count: after.rewatch_count, status: after.status, ...undo } };
}

function readNumber(value, max) {
    if (isBlank(value)) return null;
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1 || n > max) throw badRequest('Ungültige Staffel oder Folge', 'BAD_REQUEST');
    return n;
}

function dropped(ctx, { params, body }) {
    const row = loadEntry(ctx, params.id);
    if (!ownProgress(ctx, row.id)) throw badRequest('Der Titel steht nicht auf deiner Liste', 'NOT_ON_LIST');
    const season = readNumber(body && body.season, 999);
    const episode = readNumber(body && body.episode, 99999);
    ctx.db.prepare('UPDATE anime_progress SET dropped_season = ?, dropped_episode = ?, updated_at = ? WHERE anime_id = ? AND user_id = ?')
        .run(season, episode, nowIso(ctx), row.id, ctx.user.id);
    return { body: { anime_id: row.id, dropped_season: season, dropped_episode: episode } };
}

function readRecap(body, partial) {
    const set = {};
    const given = (name) => Object.prototype.hasOwnProperty.call(body, name);
    if (given('body') || !partial) {
        const text = typeof body.body === 'string' ? body.body.trim() : '';
        if (!text || text.length > RECAP_MAX) throw badRequest('Bitte einen Text angeben (höchstens 5000 Zeichen)', 'RECAP_TEXT');
        set.body = text;
    }
    if (given('season_number')) set.season_number = readNumber(body.season_number, 999);
    if (given('spoiler_free')) set.spoiler_free = body.spoiler_free === false || body.spoiler_free === 0 ? 0 : 1;
    return set;
}

function addRecap(ctx, { params, body }) {
    const row = loadEntry(ctx, params.id);
    const set = readRecap(body || {}, false);
    const now = nowIso(ctx);
    const info = ctx.db.prepare('INSERT INTO recap_notes (user_id, anime_id, season_number, body, spoiler_free, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(ctx.user.id, row.id, set.season_number ?? null, set.body, set.spoiler_free ?? 1, now, now);
    return { status: 201, body: { recap: recapShape(ctx.db.prepare('SELECT * FROM recap_notes WHERE id = ?').get(Number(info.lastInsertRowid))) } };
}

function loadRecap(ctx, rawId) {
    const id = access.parseId(rawId);
    const row = id && ctx.db.prepare('SELECT * FROM recap_notes WHERE id = ? AND user_id = ?').get(id, ctx.user.id);
    if (!row) throw notFound('Notiz');
    return row;
}

function updateRecap(ctx, { params, body }) {
    const row = loadRecap(ctx, params.id);
    const set = readRecap(body || {}, true);
    set.updated_at = nowIso(ctx);
    ctx.db.prepare(`UPDATE recap_notes SET ${Object.keys(set).map((name) => `${name} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(set), row.id);
    return { body: { recap: recapShape(ctx.db.prepare('SELECT * FROM recap_notes WHERE id = ?').get(row.id)) } };
}

function removeRecap(ctx, { params }) {
    const row = loadRecap(ctx, params.id);
    ctx.db.prepare('DELETE FROM recap_notes WHERE id = ?').run(row.id);
    return { body: { success: true } };
}

function readTags(value) {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value) || value.length > 20 || value.some((tag) => typeof tag !== 'string' || tag.length > 40)) throw badRequest('Ungültige Tags', 'BAD_REQUEST');
    return value.map(tagKey).filter(Boolean);
}

// TMDb's genres that the shared list (core/lib/tags.js GENRE_DE, manga and anime) does not name, and other German words
const FILM_GENRES = {
    'animation': 'animation', 'zeichentrick': 'animation', 'documentary': 'dokumentation', 'doku': 'dokumentation', 'dokumentarfilm': 'dokumentation',
    'family': 'familie', 'kids': 'kinder', 'war': 'krieg', 'kriegsfilm': 'krieg', 'politics': 'politik', 'historie': 'historisch',
    'liebesfilm': 'romantik', 'sci-fi': 'science-fiction', 'news': 'nachrichten'
};

/** One spelling per genre or tag: TMDb names them in English, people type German ("Comedy" and "Komödie" are the same). */
function tagKey(text) {
    const key = normalizeTag(text).toLowerCase();
    return FILM_GENRES[key] || key;
}

/** The genres of an entry (animes.genres, comma-separated) as keys; "Action & Adventure" also counts as each of its parts. */
const genreKeys = (text) => splitTags(text).flatMap((genre) => [genre, ...(genre.includes('&') ? genre.split('&') : [])]).map(tagKey).filter(Boolean);

/** Whether a title can be watched by `today`: its first day, else its year; unknown counts as out. */
function isOut(entry, today) {
    if (entry.start_date) return String(entry.start_date).slice(0, 10) <= today;
    if (entry.season_year) return entry.season_year <= Number(today.slice(0, 4));
    return entry.status !== 'NOT_YET_RELEASED';
}

/** POST /films/tonight: suggestions for the caller and the people it picked, best first, each with its reasons. */
function tonight(ctx, { body }) {
    const input = body || {};
    const visible = access.visibleUserIds(ctx);
    const asked = Array.isArray(input.user_ids) ? input.user_ids.map((raw) => access.parseId(raw)) : [];
    if (asked.some((id) => !id) || asked.length > 10) throw badRequest('Ungültige Auswahl der Personen', 'BAD_REQUEST');
    const people = [...new Set([Number(ctx.user.id), ...asked.filter((id) => !visible || visible.has(id))])];
    const kinds = Array.isArray(input.kinds) && input.kinds.length ? input.kinds : KINDS;
    if (kinds.some((kind) => !KINDS.includes(kind))) throw badRequest('Ungültige Art', 'BAD_REQUEST');
    const maxMinutes = isBlank(input.max_minutes) ? null : Number(input.max_minutes);
    if (maxMinutes !== null && !(Number.isInteger(maxMinutes) && maxMinutes >= 10 && maxMinutes <= 1440)) throw badRequest('Ungültige Dauer', 'BAD_REQUEST');
    const include = readTags(input.include_tags);
    const exclude = readTags(input.exclude_tags);

    const userRows = ctx.db.prepare(`SELECT id, username, share_anime_activity FROM users WHERE id IN (${people.map(() => '?').join(',')})`).all(...people);
    const shared = access.sharedAnimeRows(ctx, userRows, 'id');
    const sharedIds = shared.map((u) => u.id);
    const names = new Map(shared.map((u) => [u.id, u.username]));
    const hiddenUsers = userRows.filter((u) => !sharedIds.includes(u.id)).map((u) => ({ id: u.id, username: u.username }));

    const progress = sharedIds.length ? ctx.db.prepare(`
        SELECT p.anime_id, p.user_id, p.status, p.episodes_watched FROM anime_progress p JOIN animes a ON a.id = p.anime_id
        WHERE p.user_id IN (${sharedIds.map(() => '?').join(',')}) AND a.kind IN (${kinds.map(() => '?').join(',')})
    `).all(...sharedIds, ...kinds) : [];
    const shelfScope = access.inShelves('c.shelf_id', access.accessibleShelfIds(ctx));
    const owned = new Map();
    const lentOut = new Set(); // entries whose every copy is lent: nobody can put that disc in tonight
    for (const row of ctx.db.prepare(`SELECT c.anime_id, c.format, (c.lent_to_user_id IS NOT NULL OR c.lent_to_name IS NOT NULL) AS lent FROM media_copies c WHERE ${shelfScope.sql} ORDER BY c.id`).all(...shelfScope.params)) {
        if (row.lent) lentOut.add(row.anime_id);
        else if (!owned.has(row.anime_id)) owned.set(row.anime_id, row.format);
    }
    for (const id of owned.keys()) lentOut.delete(id);
    const byEntry = new Map();
    for (const row of progress) {
        if (!byEntry.has(row.anime_id)) byEntry.set(row.anime_id, []);
        byEntry.get(row.anime_id).push(row);
    }
    const ids = new Set([...byEntry.keys(), ...owned.keys()]);
    if (!ids.size) return { body: { items: [], people: sharedIds.map((id) => ({ id, username: names.get(id) })), hidden_users: hiddenUsers } };
    const entries = ctx.db.prepare(`SELECT id, title, title_de, kind, cover_image, status, season_year, start_date, duration, episodes, genres FROM animes WHERE id IN (${[...ids].map(() => '?').join(',')}) AND kind IN (${kinds.map(() => '?').join(',')})`)
        .all(...ids, ...kinds);
    const tagRows = ctx.db.prepare(`SELECT anime_id, tag FROM anime_tags WHERE anime_id IN (${[...ids].map(() => '?').join(',')})`).all(...ids);
    const tagsOf = new Map();
    for (const row of tagRows) {
        if (!tagsOf.has(row.anime_id)) tagsOf.set(row.anime_id, new Set());
        tagsOf.get(row.anime_id).add(tagKey(row.tag));
    }

    const me = Number(ctx.user.id);
    const today = isoDay(zonedToday(ctx.now(), ctx.config.appTimeZone));
    const items = [];
    let unknownMinutes = 0;
    for (const e of entries) {
        const rows = byEntry.get(e.id) || [];
        const seenBy = rows.filter((r) => r.status === 'Gesehen').map((r) => r.user_id);
        const wantedBy = rows.filter((r) => ACTIVE.includes(r.status)).map((r) => r.user_id);
        const format = owned.get(e.id) || null;
        if (input.unseen_only && seenBy.length) continue;
        if (input.owned_only && !format) continue;
        if (!wantedBy.length && !format) continue;
        if (!format && !isOut(e, today)) continue; // a film that only comes next year is no idea for tonight
        // owned but given up by somebody watching along, and nobody asks for it: not a suggestion
        if (!wantedBy.length && rows.some((r) => r.status === 'Abgebrochen')) continue;
        const tags = new Set([...(tagsOf.get(e.id) || []), ...genreKeys(e.genres)]);
        if (include.length && !include.some((tag) => tags.has(tag))) continue;
        if (exclude.some((tag) => tags.has(tag))) continue;
        if (maxMinutes !== null && !e.duration) {
            unknownMinutes++; // nobody can say it fits; the answer counts them, so they are not just gone
            continue;
        }
        if (maxMinutes !== null && e.duration > maxMinutes) continue;
        const watching = rows.filter((r) => r.status === 'Schaue').length;
        const score = wantedBy.length * 2 + watching + (format ? 1 : 0) + (wantedBy.length === sharedIds.length && sharedIds.length > 1 ? 2 : 0);
        items.push({
            anime_id: e.id, title: e.title_de || e.title, kind: e.kind, cover_image: e.cover_image, season_year: e.season_year,
            duration: e.duration, episodes: e.episodes, score,
            reasons: {
                wanted_by: wantedBy.filter((id) => id !== me).map((id) => names.get(id)).filter(Boolean),
                wanted_by_me: wantedBy.includes(me),
                seen_by: seenBy.filter((id) => id !== me).map((id) => names.get(id)).filter(Boolean),
                seen_by_me: seenBy.includes(me),
                owned_format: format,
                lent_out: lentOut.has(e.id),
                minutes: e.duration || null
            }
        });
    }
    items.sort((a, b) => b.score - a.score || String(a.title).localeCompare(String(b.title), 'de'));
    return { body: { items: items.slice(0, TONIGHT_LIMIT), unknown_minutes: unknownMinutes, people: sharedIds.map((id) => ({ id, username: names.get(id) })), hidden_users: hiddenUsers } };
}

module.exports = { entry, rewatch, dropped, addRecap, updateRecap, removeRecap, tonight };
