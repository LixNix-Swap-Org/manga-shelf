// "Sammlung aufräumen": GET /maintenance/quality (data-quality checks), POST /maintenance/fix (the safe fixes).
const access = require('../lib/access');
const { badRequest } = require('../errors');
const { isValidIsbn } = require('../lib/isbn');
const { normalizePublisher, isKnownPublisher } = require('../lib/publishers');
const { LEGACY_READ_STATUS, convertLegacyRead, syncOwnersWithStatus, syncStatusWithOwners } = require('../lib/owners');
const { zonedToday } = require('../radar');
const catalogWrite = require('../lib/catalogWrite');

const ITEM_LIMIT = 50;

const SERIES_CHECKS = [
    { id: 'series_without_cover', where: "(m.cover_image IS NULL OR TRIM(m.cover_image) = '')" },
    // Manga Passion only knows German editions
    { id: 'series_without_mp_link', where: "m.manga_passion_id IS NULL AND COALESCE(m.language, 'de') = 'de' AND COALESCE(m.format, 'print') <> 'webtoon'" },
    { id: 'series_without_author', where: "(m.author IS NULL OR TRIM(m.author) = '')" },
    { id: 'series_without_total', where: 'm.total_volumes IS NULL' }
];

const OWNED = "v.status = 'Vorhanden'";
// status and volume_owners disagree (core/lib/owners.js keeps them in sync on every handler path; raw SQL may not).
// A legacy 'Gelesen' volume has its own check and fix.
const HAS_OWNER = 'EXISTS (SELECT 1 FROM {volume_owners} o WHERE o.volume_id = v.id)';
const OWNED_WITHOUT_OWNER = `${OWNED} AND NOT ${HAS_OWNER}`;
const OWNERS_NOT_OWNED = `v.status IS NOT 'Vorhanden' AND LOWER(TRIM(COALESCE(v.status, ''))) <> 'gelesen' AND ${HAS_OWNER}`;
const VOLUME_CHECKS = [
    { id: 'volumes_without_price', where: `${OWNED} AND v.price IS NULL` },
    { id: 'volumes_without_purchase_date', where: `${OWNED} AND (v.purchase_date IS NULL OR TRIM(v.purchase_date) = '')` },
    { id: 'volumes_without_isbn', where: `${OWNED} AND (v.isbn IS NULL OR TRIM(v.isbn) = '')` },
    { id: 'legacy_read_status', where: "LOWER(TRIM(v.status)) = 'gelesen'", fix: 'legacy_read' },
    { id: 'owned_without_owner', where: OWNED_WITHOUT_OWNER, fix: 'assign_owner' },
    { id: 'owners_not_owned', where: OWNERS_NOT_OWNED, fix: 'status_from_owners' }
];

const VOLUME_SELECT = `
    SELECT v.id, v.manga_id, m.title, v.volume_number, v.type, v.status, v.isbn, v.release_date
    FROM {volumes} v JOIN {mangas} m ON m.id = v.manga_id`;
const VOLUME_ORDER = 'ORDER BY m.title COLLATE NOCASE, v.number_sort, v.id';

// One quality check over series: { id, count, items (first ITEM_LIMIT) }.
function seriesCheck(ctx, { id, where }) {
    const count = ctx.db.prepare(`SELECT count(*) AS n FROM {mangas} m WHERE ${where}`).get().n;
    const items = count ? ctx.db.prepare(`SELECT m.id, m.title, m.publisher, m.cover_image FROM {mangas} m WHERE ${where} ORDER BY m.title COLLATE NOCASE LIMIT ${ITEM_LIMIT}`).all() : [];
    return { id, count, items };
}

// Same for volumes joined to their series; `fix` names the offered fix action.
function volumeCheck(ctx, { id, where, fix }, params = []) {
    const count = ctx.db.prepare(`SELECT count(*) AS n FROM {volumes} v JOIN {mangas} m ON m.id = v.manga_id WHERE ${where}`).get(...params).n;
    const items = count ? ctx.db.prepare(`${VOLUME_SELECT} WHERE ${where} ${VOLUME_ORDER} LIMIT ${ITEM_LIMIT}`).all(...params) : [];
    return fix ? { id, count, items, fix } : { id, count, items };
}

/** Series sharing a title (case and spaces ignored); same title with another publisher is often a second edition. */
function duplicateTitles(ctx) {
    const groups = ctx.db.prepare(`
        SELECT LOWER(TRIM(title)) AS key FROM {mangas} GROUP BY key HAVING count(*) > 1 ORDER BY key
    `).all();
    const members = ctx.db.prepare(`
        SELECT m.id, m.title, m.publisher, m.cover_image, (SELECT count(*) FROM {volumes} v WHERE v.manga_id = m.id) AS volume_count
        FROM {mangas} m WHERE LOWER(TRIM(m.title)) = ? ORDER BY m.id
    `);
    const items = groups.slice(0, ITEM_LIMIT).map(g => {
        const series = members.all(g.key);
        return { key: g.key, title: series[0]?.title || g.key, series };
    });
    return { id: 'duplicate_titles', count: groups.length, items };
}

function invalidIsbns(ctx) {
    const rows = ctx.db.prepare(`${VOLUME_SELECT} WHERE v.isbn IS NOT NULL AND TRIM(v.isbn) <> '' ${VOLUME_ORDER}`).all()
        .filter(v => !isValidIsbn(v.isbn));
    return { id: 'invalid_isbns', count: rows.length, items: rows.slice(0, ITEM_LIMIT) };
}

/** Distinct publisher spellings that are not canonical: unknown names, and stored spellings the aliases would change. */
function publisherChecks(ctx) {
    const counts = new Map();
    for (const table of ['mangas', 'volumes']) {
        for (const r of ctx.db.prepare(`SELECT publisher AS name, count(*) AS n FROM {${table}} WHERE publisher IS NOT NULL AND TRIM(publisher) <> '' GROUP BY publisher`).all()) {
            const entry = counts.get(r.name) || { name: r.name, series_count: 0, volume_count: 0 };
            entry[table === 'mangas' ? 'series_count' : 'volume_count'] += r.n;
            counts.set(r.name, entry);
        }
    }
    const all = [...counts.values()].sort((a, b) => a.name.localeCompare(b.name, 'de'));
    const outdated = all.filter(p => normalizePublisher(p.name) !== p.name).map(p => ({ ...p, canonical: normalizePublisher(p.name) }));
    const unknown = all.filter(p => normalizePublisher(p.name) === p.name && !isKnownPublisher(p.name));
    return [
        { id: 'publishers_outdated', count: outdated.length, items: outdated.slice(0, ITEM_LIMIT), fix: 'normalize_publishers' },
        { id: 'publishers_unknown', count: unknown.length, items: unknown.slice(0, ITEM_LIMIT) }
    ];
}

function todayString(ctx) {
    const d = zonedToday(ctx.now(), ctx.config?.appTimeZone);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const SERIES_ITEM_CHECKS = new Set(SERIES_CHECKS.map(c => c.id));

/**
 * `can_edit` on every series and volume entry: whether the caller may change it (editor in its shelf). The dialog offers
 * the one-click fixes only for those; a shelf the caller only views shows its entries without them.
 */
function markEditable(ctx, checks) {
    const editable = new Set(access.accessibleShelfIds(ctx, 'editor'));
    const ids = access.accessibleShelfIds(ctx);
    const scope = access.inShelves('shelf_id', ids);
    const shelfOf = new Map(ctx.db.prepare(`SELECT id, shelf_id FROM mangas WHERE ${scope.sql}`).all(...scope.params).map(r => [r.id, r.shelf_id]));
    const can = (mangaId) => editable.has(shelfOf.get(mangaId));
    for (const check of checks) {
        for (const item of check.items) {
            if (item.manga_id !== undefined) item.can_edit = can(item.manga_id);
            else if (SERIES_ITEM_CHECKS.has(check.id)) item.can_edit = can(item.id);
            else if (Array.isArray(item.series)) for (const series of item.series) series.can_edit = can(series.id);
        }
    }
}

/** Counts plus up to 50 entries per check; `fix` names the POST /maintenance/fix action a check offers. */
function quality(realCtx) {
    const ctx = access.scopedCtx(realCtx, access.accessibleShelfIds(realCtx));
    const today = todayString(ctx);
    const checks = [
        duplicateTitles(ctx),
        ...SERIES_CHECKS.map(c => seriesCheck(ctx, c)),
        volumeCheck(ctx, VOLUME_CHECKS[0]),
        volumeCheck(ctx, VOLUME_CHECKS[1]),
        volumeCheck(ctx, VOLUME_CHECKS[2]),
        invalidIsbns(ctx),
        // release date passed: "vermutlich erschienen"; the client marks them owned through POST /volumes/bulk
        volumeCheck(ctx, { id: 'overdue_preorders', where: "v.status IN ('Vorbestellt', 'Bestellt') AND v.release_date IS NOT NULL AND SUBSTR(v.release_date, 1, 10) < ?" }, [today]),
        volumeCheck(ctx, VOLUME_CHECKS[3]),
        volumeCheck(ctx, VOLUME_CHECKS[4]),
        volumeCheck(ctx, VOLUME_CHECKS[5]),
        ...publisherChecks(ctx)
    ];
    markEditable(realCtx, checks);
    return { body: { generated_at: ctx.now().toISOString(), today, limit: ITEM_LIMIT, checks } };
}

// Rewrites the stored publisher names of these shelves to their canonical spelling; returns the number of changed rows.
function normalizeStoredPublishers(ctx, shelfIds) {
    const scope = access.inShelves('shelf_id', shelfIds);
    const where = {
        mangas: scope.sql,
        volumes: `manga_id IN (SELECT id FROM mangas WHERE ${scope.sql})`
    };
    let changed = 0;
    for (const [table, kind] of [['mangas', 'series'], ['volumes', 'volume']]) {
        const rows = ctx.db.prepare(`SELECT id, publisher FROM ${table} WHERE publisher IS NOT NULL AND TRIM(publisher) <> '' AND ${where[table]}`).all(...scope.params);
        const update = ctx.db.prepare(`UPDATE ${table} SET publisher = ? WHERE id = ?`);
        for (const { id, publisher } of rows) {
            const canonical = normalizePublisher(publisher);
            if (!canonical || canonical === publisher) continue;
            // the catalog follows only where the caller may edit it for everyone (core/lib/catalogWrite.js)
            changed += catalogWrite.track(ctx, kind, id, () => update.run(canonical, id)).changes;
        }
    }
    return changed;
}

// 'Gelesen' volumes of these shelves become owned and read; one without owner goes to the caller, a member there.
function convertLegacyReads(ctx, shelfIds) {
    const scope = access.inShelves('m.shelf_id', shelfIds);
    const rows = ctx.db.prepare(`
        SELECT v.id FROM volumes v JOIN mangas m ON m.id = v.manga_id WHERE LOWER(TRIM(v.status)) = LOWER(?) AND ${scope.sql}
    `).all(LEGACY_READ_STATUS, ...scope.params);
    for (const row of rows) convertLegacyRead(ctx.db, row.id, ctx.user.id);
    return rows.length;
}

/** Ids of the volumes of these shelves that match `where` (a check's condition on v). */
function volumeIdsWhere(ctx, shelfIds, where) {
    return access.scopedCtx(ctx, shelfIds).db.prepare(`SELECT v.id FROM {volumes} v WHERE ${where}`).all().map(r => r.id);
}

const FIXES = {
    legacy_read: convertLegacyReads,
    normalize_publishers: normalizeStoredPublishers,
    // owned without an owner: the caller (a member there) becomes the owner, as when the status is set by hand
    assign_owner: (ctx, shelfIds) => {
        const ids = volumeIdsWhere(ctx, shelfIds, OWNED_WITHOUT_OWNER);
        for (const id of ids) syncOwnersWithStatus(ctx.db, id, ctx.user.id);
        return ids.length;
    },
    // owners on a volume with another status: the owners stay (they carry price and date), the volume becomes owned
    status_from_owners: (ctx, shelfIds) => {
        const ids = volumeIdsWhere(ctx, shelfIds, OWNERS_NOT_OWNED);
        for (const id of ids) syncStatusWithOwners(ctx.db, id);
        return ids.length;
    }
};

/** { check: 'legacy_read' | 'normalize_publishers' | 'assign_owner' | 'status_from_owners' } -> { success, changed }; only in the caller's editable shelves. */
function fix(ctx, { body }) {
    const run = Object.prototype.hasOwnProperty.call(FIXES, body.check) ? FIXES[body.check] : null;
    if (!run) throw badRequest('Unbekannte Korrektur', 'FIX_UNKNOWN');
    const shelfIds = access.accessibleShelfIds(ctx, 'editor');
    let changed = 0;
    ctx.db.transaction(() => { changed = run(ctx, shelfIds); });
    return { body: { success: true, check: body.check, changed } };
}

module.exports = { quality, fix, ITEM_LIMIT };
