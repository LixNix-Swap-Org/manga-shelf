// "Sammlung" of the module "Filme & Serien": copies of a film or TV show (an animes row of kind movie or tv) in a shelf.
//   GET    /films/copies          ?shelf_id= (default: every shelf of the caller): { items, formats }
//   POST   /films/copies          { anime_id, shelf_id?, format, owner_user_id?, edition?, steelbook?, mediabook?, boxset?,
//                                  discs?, ean?, condition?, store?, price?, purchase_date?, location?, notes?, lent? }
//   PUT    /films/copies/:id      the same fields, each optional
//   DELETE /films/copies/:id      answers the removed copy, so the client can put it back ("Rückgängig")
//   GET    /films/export.csv      ?shelf_id=: the copies as a semicolon CSV (like /export/anime.csv)
// A digital copy keeps only store, price, purchase date and notes: no EAN, condition, place, discs or lending.
const access = require('../../lib/access');
const { badRequest, msg, notFound } = require('../../errors');
const { isBlank, parsePrice, parseDate, parseCondition } = require('../../lib/validate');
const { qstr } = require('../../lib/query');
const { readLending } = require('../../handlers/copies');
const lendRecent = require('../../lib/lendRecent');
const { escapeCell } = require('../../csvExchange');
const { animeStats } = require('../../anime/stats');
const { entriesOf } = require('../related/entries');

const FORMATS = ['digital', 'uhd', 'bluray', 'dvd', 'other'];
const KINDS = ['movie', 'tv'];
const TEXT_MAX = 200;
const NOTES_MAX = 2000;
const PHYSICAL_ONLY = ['steelbook', 'mediabook', 'boxset', 'discs', 'ean', 'condition', 'location', 'lent_to_user_id', 'lent_to_name', 'lent_at'];

const nowIso = (ctx) => new Date(ctx.now()).toISOString();

// i18n
const TEXT_LABELS = { edition: 'Edition', store: 'Gekauft bei', location: 'Lagerort', notes: 'Notiz' };

function text(value, max, field) {
    if (isBlank(value)) return null;
    if (typeof value !== 'string' && typeof value !== 'number') throw badRequest('Ungültige Angabe', 'BAD_REQUEST', { field });
    const out = String(value).trim();
    if (out.length > max) throw badRequest(msg('„{field}“ ist zu lang (höchstens {max} Zeichen)', { field: msg(TEXT_LABELS[field]), max }), 'BAD_REQUEST', { field });
    if ([...out].some((ch) => ch.charCodeAt(0) < 32 && ch !== '\n')) throw badRequest('Ungültige Angabe', 'BAD_REQUEST', { field });
    return out;
}

const flag = (value) => (value === true || value === 1 || value === '1' ? 1 : 0);

/** The columns of a body; `copy` is the stored row (an update) or null (a new copy). */
function readFields(ctx, body, shelfId, copy) {
    const given = (name) => Object.prototype.hasOwnProperty.call(body, name);
    const set = {};
    if (given('format') || !copy) {
        if (!FORMATS.includes(body.format)) throw badRequest('Bitte ein Format wählen', 'MEDIA_FORMAT');
        set.format = body.format;
    }
    if (given('owner_user_id')) set.owner_user_id = isBlank(body.owner_user_id) ? null : access.resolveTargetUser(ctx, body.owner_user_id, shelfId);
    else if (!copy) set.owner_user_id = ctx.user.id;
    if (given('edition')) set.edition = text(body.edition, TEXT_MAX, 'edition');
    for (const name of ['steelbook', 'mediabook', 'boxset']) if (given(name)) set[name] = flag(body[name]);
    if (given('discs')) {
        const n = isBlank(body.discs) ? null : Number(body.discs);
        if (n !== null && !(Number.isInteger(n) && n >= 1 && n <= 99)) throw badRequest('Ungültige Anzahl Discs', 'BAD_REQUEST', { field: 'discs' });
        set.discs = n;
    }
    if (given('ean')) {
        const ean = isBlank(body.ean) ? null : String(body.ean).replace(/[\s-]/g, '');
        if (ean !== null && !/^\d{8,14}$/.test(ean)) throw badRequest('Ungültige EAN (8 bis 14 Ziffern)', 'BAD_REQUEST', { field: 'ean' });
        set.ean = ean;
    }
    if (given('condition')) {
        const condition = parseCondition(body.condition);
        if (condition.error) throw badRequest('Ungültiger Zustand', 'BAD_REQUEST', { field: 'condition' });
        set.condition = condition.value;
    }
    if (given('store')) set.store = text(body.store, TEXT_MAX, 'store');
    if (given('location')) set.location = text(body.location, TEXT_MAX, 'location');
    if (given('notes')) set.notes = text(body.notes, NOTES_MAX, 'notes');
    if (given('price')) {
        const price = parsePrice(body.price);
        if (price.error) throw badRequest('Ungültiger Preis', 'BAD_REQUEST', { field: 'price' });
        set.price = price.value;
    }
    if (given('purchase_date')) {
        const date = parseDate(body.purchase_date);
        if (date.error) throw badRequest('Ungültiges Datum (erwartet: JJJJ-MM-TT)', 'BAD_REQUEST', { field: 'purchase_date' });
        set.purchase_date = date.value;
    }
    const owner = given('owner_user_id') || !copy ? set.owner_user_id : copy.owner_user_id;
    if (given('lent')) Object.assign(set, readLending(ctx, body.lent, owner, { currentLentUserId: copy ? copy.lent_to_user_id : null }));
    const format = set.format || (copy && copy.format);
    // a new owner of a disc that is lent to that very person
    if (format !== 'digital' && !given('lent') && copy && owner && Number(copy.lent_to_user_id) === Number(owner)) {
        throw badRequest('Ein Exemplar kann nicht an seinen Besitzer verliehen werden', 'BAD_REQUEST', { field: 'owner_user_id' });
    }
    if (format === 'digital') {
        for (const name of PHYSICAL_ONLY) set[name] = ['steelbook', 'mediabook', 'boxset'].includes(name) ? 0 : null;
    }
    return set;
}

const SELECT = `
    SELECT c.*, a.title, a.title_de, a.kind, a.cover_image, a.season_year, a.duration, a.episodes, s.name AS shelf_name,
           o.username AS owner_name, COALESCE(b.username, c.lent_to_name) AS lent_to
    FROM media_copies c
    JOIN animes a ON a.id = c.anime_id
    JOIN shelves s ON s.id = c.shelf_id
    LEFT JOIN users o ON o.id = c.owner_user_id
    LEFT JOIN users b ON b.id = c.lent_to_user_id`;

function shape(ctx, row, visible) {
    const see = (id) => id === null || !visible || visible.has(Number(id));
    return {
        id: row.id, shelf_id: row.shelf_id, shelf_name: row.shelf_name, anime_id: row.anime_id,
        title: row.title_de || row.title, kind: row.kind, cover_image: row.cover_image, season_year: row.season_year,
        duration: row.duration, episodes: row.episodes,
        format: row.format, edition: row.edition, steelbook: row.steelbook === 1, mediabook: row.mediabook === 1, boxset: row.boxset === 1,
        discs: row.discs, ean: row.ean, condition: row.condition, store: row.store, price: row.price, purchase_date: row.purchase_date,
        location: row.location, notes: row.notes,
        owner_user_id: row.owner_user_id, owner_name: see(row.owner_user_id) ? row.owner_name : null,
        lent_to_user_id: row.lent_to_user_id, lent_to: see(row.lent_to_user_id) ? row.lent_to : null, lent_at: row.lent_at,
        created_at: row.created_at, updated_at: row.updated_at
    };
}

function one(ctx, id) {
    const row = ctx.db.prepare(`${SELECT} WHERE c.id = ?`).get(id);
    return row ? shape(ctx, row, access.visibleUserIds(ctx)) : null;
}

/** The copy behind :id after checking the caller's role in its shelf (404 for a copy of a foreign shelf). */
function loadCopy(ctx, rawId, minRole) {
    const id = access.parseId(rawId);
    const copy = id && ctx.db.prepare('SELECT * FROM media_copies WHERE id = ?').get(id);
    if (!copy || !access.shelfRole(ctx, copy.shelf_id)) throw notFound('Exemplar');
    access.requireShelf(ctx, copy.shelf_id, minRole);
    return copy;
}

function list(ctx, { query }) {
    const ids = access.requestedShelfIds(ctx, qstr(query.shelf_id));
    const scope = access.inShelves('c.shelf_id', ids);
    const animeId = access.parseId(qstr(query.anime_id));
    const rows = ctx.db.prepare(`${SELECT} WHERE ${scope.sql}${animeId ? ' AND c.anime_id = ?' : ''} ORDER BY a.title COLLATE NOCASE, c.id`)
        .all(...scope.params, ...(animeId ? [animeId] : []));
    const visible = access.visibleUserIds(ctx);
    return { body: { items: rows.map((row) => shape(ctx, row, visible)), formats: FORMATS } };
}

function create(ctx, { body }) {
    const input = body || {};
    const shelfId = access.targetShelfId(ctx, input.shelf_id);
    const animeId = access.parseId(input.anime_id);
    const entry = animeId && ctx.db.prepare('SELECT id, kind FROM animes WHERE id = ?').get(animeId);
    if (!entry) throw notFound('Titel');
    if (!KINDS.includes(entry.kind)) throw badRequest('Nur Filme und Serien kommen in diese Sammlung', 'MEDIA_KIND');
    const set = readFields(ctx, input, shelfId, null);
    const now = nowIso(ctx);
    const columns = ['shelf_id', 'anime_id', ...Object.keys(set), 'created_at', 'updated_at'];
    const values = [shelfId, animeId, ...Object.values(set), now, now];
    const id = ctx.db.transaction(() => {
        const info = ctx.db.prepare(`INSERT INTO media_copies (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...values);
        if (set.lent_to_user_id || set.lent_to_name) lendRecent.rememberLending(ctx, ctx.user.id, set);
        return Number(info.lastInsertRowid);
    });
    return { status: 201, body: { copy: one(ctx, id) } };
}

function update(ctx, { params, body }) {
    const copy = loadCopy(ctx, params.id, 'editor');
    const set = readFields(ctx, body || {}, copy.shelf_id, copy);
    if (Object.keys(set).length) {
        set.updated_at = nowIso(ctx);
        ctx.db.transaction(() => {
            ctx.db.prepare(`UPDATE media_copies SET ${Object.keys(set).map((name) => `${name} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(set), copy.id);
            if (set.lent_to_user_id || set.lent_to_name) lendRecent.rememberLending(ctx, ctx.user.id, set);
        });
    }
    return { body: { copy: one(ctx, copy.id) } };
}

function remove(ctx, { params }) {
    const copy = loadCopy(ctx, params.id, 'editor');
    const removed = one(ctx, copy.id);
    ctx.db.prepare('DELETE FROM media_copies WHERE id = ?').run(copy.id);
    return { body: { success: true, copy: removed } };
}

/**
 * The block of GET /stats (module hook `stats`): copies in the shelves of the request, per format, the money spent on
 * them (prices of every currency added as they are: the copies have no currency of their own), the discs lent out now
 * and how many titles, plus `list`, the numbers of the shared list for films and shows (core/anime/stats.js). null while
 * there is neither a title nor a copy, so the statistics leave the block out.
 */
function stats(ctx, { shelfIds }) {
    const scope = access.inShelves('shelf_id', shelfIds);
    const rows = ctx.db.prepare(`SELECT format, count(*) AS n, COALESCE(sum(price), 0) AS spent,
            sum(CASE WHEN lent_to_user_id IS NOT NULL OR lent_to_name IS NOT NULL THEN 1 ELSE 0 END) AS lent
        FROM media_copies WHERE ${scope.sql} GROUP BY format`).all(...scope.params);
    const copies = rows.reduce((sum, r) => sum + r.n, 0);
    const watch = animeStats(ctx, KINDS);
    if (!copies && !watch) return null;
    const titles = ctx.db.prepare(`SELECT count(DISTINCT anime_id) AS n FROM media_copies WHERE ${scope.sql}`).get(...scope.params).n;
    const byFormat = Object.fromEntries(FORMATS.map((f) => [f, 0]));
    for (const r of rows) byFormat[r.format] = r.n;
    const spent = Math.round(rows.reduce((sum, r) => sum + r.spent, 0) * 100) / 100;
    return { copies, titles, by_format: byFormat, spent, lent: rows.reduce((sum, r) => sum + r.lent, 0), list: watch };
}

/** "Dazu gehört" (module hook): films and shows among `animeIds` with the formats that stand in the caller's shelves. */
function related(ctx, { animeIds }) {
    const entries = entriesOf(ctx, animeIds, (kind) => KINDS.includes(kind));
    if (!entries.length) return [];
    const scope = access.inShelves('shelf_id', access.accessibleShelfIds(ctx));
    const owned = ctx.db.prepare(`SELECT DISTINCT anime_id, format FROM media_copies
        WHERE anime_id IN (${entries.map(() => '?').join(',')}) AND ${scope.sql}`).all(...entries.map((e) => e.id), ...scope.params);
    return entries.map((e) => ({ ...e, copies: FORMATS.filter((f) => owned.some((c) => c.anime_id === e.id && c.format === f)) }));
}

// i18n: the column names stay German like the other CSV exports
const CSV_COLUMNS = [
    ['title', 'Titel'], ['kind', 'Art'], ['season_year', 'Jahr'], ['format', 'Format'], ['edition', 'Edition'],
    ['extras', 'Ausgabe'], ['discs', 'Discs'], ['ean', 'EAN'], ['condition', 'Zustand'], ['store', 'Gekauft bei'],
    ['price', 'Preis'], ['purchase_date', 'Kaufdatum'], ['location', 'Lagerort'], ['owner_name', 'Für wen'],
    ['lent_to', 'Verliehen an'], ['lent_at', 'Verliehen seit'], ['shelf_name', 'Regal'], ['notes', 'Notiz']
];

const FORMAT_NAMES = { digital: 'Digital', uhd: '4K UHD', bluray: 'Blu-ray', dvd: 'DVD', other: 'Andere' };
const KIND_NAMES = { movie: 'Film', tv: 'Serie' };
const amount = (v) => (v === null || v === undefined ? null : String(Math.round(Number(v) * 100) / 100).replace('.', ','));

function exportCsv(ctx, { query }) {
    const items = list(ctx, { query }).body.items;
    const lines = [CSV_COLUMNS.map((c) => c[1]).join(';')];
    for (const item of items) {
        const extras = [item.steelbook && 'Steelbook', item.mediabook && 'Mediabook', item.boxset && 'Boxset'].filter(Boolean).join(', ');
        const values = {
            ...item, extras, format: FORMAT_NAMES[item.format] || item.format, kind: KIND_NAMES[item.kind] || item.kind,
            price: amount(item.price), owner_name: item.owner_user_id ? item.owner_name : 'Gemeinsam'
        };
        lines.push(CSV_COLUMNS.map(([key]) => escapeCell(values[key])).join(';'));
    }
    return {
        headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="manga-shelf-filme-${ctx.now().toISOString().slice(0, 10)}.csv"`
        },
        body: '\ufeff' + lines.join('\r\n') + '\r\n'
    };
}

module.exports = { list, create, update, remove, stats, related, exportCsv, FORMATS };
