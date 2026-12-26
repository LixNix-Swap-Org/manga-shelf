// Own cinemas and noted showings of the module "Kinoprogramm", both only for the account that made them.
//   POST   /cinema/own          { name, url? }: { cinema }; PUT /cinema/own/:id the same; DELETE takes its showings along
//   GET    /cinema/visits       { visits } from today on that are in the calendar ("Film-Termine" and the calendar feed)
//   POST   /cinema/visits       { show_id } notes a showing of the programme (the server looks up what it is), or
//                               { own_cinema_id, title, date, time, tags?, anime_id?, in_calendar? } types one in: { visit }
//   PUT    /cinema/visits/:id   the fields of an own showing, or only { in_calendar }
//   DELETE /cinema/visits/:id   { visit }: what was removed
const access = require('../../lib/access');
const { badRequest, msg, notFound } = require('../../errors');
const { isBlank, isValidDate, parseTrueFlag } = require('../../lib/validate');
const { findShow, ownList, titleKey, parseTags } = require('./program');
const { localAt, msOf, parseUrl } = require('./tools');

const NAME_MAX = 80;
const TITLE_MAX = 200;
const URL_MAX = 500;
const MAX_OWN = 20;
const MAX_VISITS = 500;
const DEFAULT_MINUTES = 120;
const TAGS = ['OV', 'OmU', 'OmeU', '3D'];

const nowIso = (ctx) => ctx.now().toISOString();
const given = (input, name) => Object.prototype.hasOwnProperty.call(input, name);

function readLine(raw, max, field, missing) {
    const value = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
    if (!value) throw badRequest(missing, 'BAD_REQUEST', { field });
    if (value.length > max) throw badRequest(msg('Zu lang (höchstens {max} Zeichen)', { max }), 'BAD_REQUEST', { field });
    return value;
}

/** A web address or null; "kino.de/programm" gets its https://. Only http(s), since the app offers it as a link. */
function readUrl(raw) {
    if (isBlank(raw)) return null;
    const typed = String(raw).trim();
    const url = typed.length <= URL_MAX ? parseUrl(/^[a-z][a-z0-9+.-]*:/i.test(typed) && !/^[^/]+:\d+(\/|$)/.test(typed) ? typed : `https://${typed}`) : null;
    if (!url || !['https:', 'http:'].includes(url.protocol) || !url.hostname.includes('.') || url.username || url.password) {
        throw badRequest('Das ist keine Internetadresse', 'BAD_REQUEST', { field: 'url' });
    }
    return url.href;
}

function loadOwn(ctx, rawId) {
    const id = access.parseId(rawId);
    const row = id && ctx.db.prepare('SELECT id, name, url FROM own_cinemas WHERE id = ? AND user_id = ?').get(id, ctx.user.id);
    if (!row) throw notFound('Kino');
    return row;
}

const readCinema = (input) => ({ name: readLine(input.name, NAME_MAX, 'name', 'Bitte einen Namen für das Kino angeben'), url: readUrl(input.url) });

function createOwn(ctx, { body }) {
    const { name, url } = readCinema(body || {});
    if (ctx.db.prepare('SELECT count(*) AS n FROM own_cinemas WHERE user_id = ?').get(ctx.user.id).n >= MAX_OWN) throw badRequest(msg('Höchstens {max} Kinos', { max: MAX_OWN }));
    const info = ctx.db.prepare('INSERT INTO own_cinemas (user_id, name, url, created_at) VALUES (?, ?, ?, ?)').run(ctx.user.id, name, url, nowIso(ctx));
    return { status: 201, body: { cinema: loadOwn(ctx, Number(info.lastInsertRowid)) } };
}

function updateOwn(ctx, { params, body }) {
    const row = loadOwn(ctx, params.id);
    const { name, url } = readCinema({ ...row, ...(body || {}) });
    ctx.db.transaction(() => {
        ctx.db.prepare('UPDATE own_cinemas SET name = ?, url = ? WHERE id = ?').run(name, url, row.id);
        ctx.db.prepare('UPDATE cinema_visits SET cinema_name = ? WHERE own_cinema_id = ?').run(name, row.id);
    });
    return { body: { cinema: loadOwn(ctx, row.id) } };
}

function removeOwn(ctx, { params }) {
    const row = loadOwn(ctx, params.id);
    ctx.db.prepare('DELETE FROM own_cinemas WHERE id = ?').run(row.id);
    return { body: { cinema: row } };
}

const VISIT_SQL = `SELECT v.*, c.url AS own_url, a.cover_image FROM cinema_visits v
    LEFT JOIN own_cinemas c ON c.id = v.own_cinema_id LEFT JOIN animes a ON a.id = v.anime_id WHERE v.user_id = ?`;

const shape = (row) => ({
    id: row.id, show_id: row.show_id, own_cinema_id: row.own_cinema_id, cinema_name: row.cinema_name, title: row.title, at: row.starts_at, minutes: row.minutes,
    tags: parseTags(row.tags), url: row.own_cinema_id ? row.own_url : row.url, anime_id: row.anime_id, cover_image: row.cover_image, in_calendar: row.in_calendar === 1
});

function loadVisit(ctx, rawId) {
    const id = access.parseId(rawId);
    const row = id && ctx.db.prepare(`${VISIT_SQL} AND v.id = ?`).get(ctx.user.id, id);
    if (!row) throw notFound('Vorstellung');
    return row;
}

function listVisits(ctx) {
    const today = localAt(ctx.now().getTime()).slice(0, 10);
    return { body: { visits: ctx.db.prepare(`${VISIT_SQL} AND v.in_calendar = 1 AND v.starts_at >= ? ORDER BY v.starts_at, v.id`).all(ctx.user.id, today).map(shape) } };
}

/** The typed fields of a showing in an own cinema; the entry on the own list is found by its id or by the title. */
function readShowing(ctx, input) {
    const title = readLine(input.title, TITLE_MAX, 'title', 'Bitte einen Film angeben');
    const date = String(input.date || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !isValidDate(date)) throw badRequest('Ungültiges Datum (erwartet: JJJJ-MM-TT)', 'BAD_REQUEST', { field: 'date' });
    const time = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(input.time || '').trim());
    if (!time) throw badRequest('Ungültige Uhrzeit (erwartet: HH:MM)', 'BAD_REQUEST', { field: 'time' });
    const tags = input.tags === undefined || input.tags === null ? [] : input.tags;
    if (!Array.isArray(tags) || tags.some((tag) => !TAGS.includes(tag))) throw badRequest('Ungültige Angabe', 'BAD_REQUEST', { field: 'tags' });
    const mine = ownList(ctx);
    const wanted = isBlank(input.anime_id) ? null : access.parseId(input.anime_id);
    const listed = wanted ? [...mine.values()].find((entry) => entry.id === wanted) : mine.get(titleKey(title));
    if (wanted && !listed) throw badRequest('Dieser Film steht nicht auf deiner Liste', 'BAD_REQUEST', { field: 'anime_id' });
    return { title, starts_at: `${date}T${time[1].padStart(2, '0')}:${time[2]}`, tags: JSON.stringify(TAGS.filter((tag) => tags.includes(tag))), anime_id: listed ? listed.id : null };
}

function insertVisit(ctx, values) {
    if (ctx.db.prepare('SELECT count(*) AS n FROM cinema_visits WHERE user_id = ?').get(ctx.user.id).n >= MAX_VISITS) {
        // old evenings make room for new ones
        ctx.db.prepare('DELETE FROM cinema_visits WHERE id = (SELECT id FROM cinema_visits WHERE user_id = ? ORDER BY starts_at, id LIMIT 1)').run(ctx.user.id);
    }
    const row = { own_cinema_id: null, show_id: null, minutes: null, url: null, in_calendar: 1, ...values, user_id: ctx.user.id, created_at: nowIso(ctx) };
    const names = Object.keys(row);
    const info = ctx.db.prepare(`INSERT INTO cinema_visits (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`).run(...names.map((n) => row[n]));
    return { status: 201, body: { visit: shape(loadVisit(ctx, Number(info.lastInsertRowid))) } };
}

async function createVisit(ctx, { body }) {
    const input = body || {};
    if (isBlank(input.show_id)) {
        const cinema = loadOwn(ctx, input.own_cinema_id);
        return insertVisit(ctx, { ...readShowing(ctx, input), own_cinema_id: cinema.id, cinema_name: cinema.name, in_calendar: parseTrueFlag(input.in_calendar, true) ? 1 : 0 });
    }
    const found = await findShow(ctx, input.show_id);
    if (!found) throw notFound('Vorstellung');
    const known = ctx.db.prepare('SELECT id FROM cinema_visits WHERE user_id = ? AND show_id = ?').get(ctx.user.id, found.show.id);
    if (known) return { body: { visit: shape(loadVisit(ctx, known.id)) } };
    const listed = ownList(ctx).get(titleKey(found.film.title));
    return insertVisit(ctx, {
        show_id: found.show.id, cinema_name: found.cinema.name, title: found.film.title, starts_at: found.show.at, minutes: found.film.minutes,
        tags: JSON.stringify(found.show.tags), url: found.show.url, anime_id: listed ? listed.id : null
    });
}

function updateVisit(ctx, { params, body }) {
    const row = loadVisit(ctx, params.id);
    const input = body || {};
    if (!row.own_cinema_id) throw badRequest('Nur eigene Einträge lassen sich ändern');
    const [date, time] = row.starts_at.split('T');
    const renamed = given(input, 'title') && !given(input, 'anime_id');
    const next = readShowing(ctx, { title: row.title, date, time, tags: parseTags(row.tags), ...(renamed ? {} : { anime_id: undefined }), ...input });
    ctx.db.prepare('UPDATE cinema_visits SET title = ?, starts_at = ?, tags = ?, anime_id = ?, in_calendar = ? WHERE id = ?')
        .run(next.title, next.starts_at, next.tags, next.anime_id, parseTrueFlag(input.in_calendar, row.in_calendar === 1) ? 1 : 0, row.id);
    return { body: { visit: shape(loadVisit(ctx, row.id)) } };
}

function removeVisit(ctx, { params }) {
    const row = loadVisit(ctx, params.id);
    ctx.db.prepare('DELETE FROM cinema_visits WHERE id = ?').run(row.id);
    return { body: { visit: shape(row) } };
}

const VERSION_NAMES = { OV: 'Originalton', OmU: 'Original mit Untertiteln', OmeU: 'Original mit englischen Untertiteln', '3D': '3D' };

/** Hook calendarEvents: the noted showings as timed events of the calendar feed. */
function calendarEvents(ctx, { from, domain }) {
    return ctx.db.prepare(`${VISIT_SQL} AND v.in_calendar = 1 AND v.starts_at >= ? ORDER BY v.starts_at, v.id`).all(ctx.user.id, from).map(shape).map((visit) => ({
        uid: `cinema-${visit.id}@${domain}`,
        at: msOf(visit.at),
        minutes: visit.minutes || DEFAULT_MINUTES,
        summary: `Kino: ${visit.title}`,
        location: visit.cinema_name,
        description: [visit.tags.map((tag) => VERSION_NAMES[tag]).filter(Boolean).join(', '), visit.url].filter(Boolean).join('\n'),
        categories: 'Kino'
    }));
}

module.exports = { createOwn, updateOwn, removeOwn, listVisits, createVisit, updateVisit, removeVisit, calendarEvents, readUrl };
