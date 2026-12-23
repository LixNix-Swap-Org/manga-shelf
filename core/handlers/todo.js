// "Zu erledigen": GET /todo, the open points of the collection in one list, each pointing at its series.
//   gap       a collected series (not dropped, at least one volume owned) with volumes marked missing
//   overdue   a pre-ordered or ordered volume whose release date has passed (probably out: mark it owned)
//   elsewhere a missing volume whose edition volume is owned or ordered in another of the caller's shelves
//   lent      a copy of the caller (or of the household) lent out for the account's lent_reminder_days (default 90) or more, per series and borrower;
//             in a shelf the caller may edit it carries `copies` ({ volume_id, copy_id, lent }) for "Zurückbekommen" and its undo;
//             a module's lent item (todoLent hook) has `module`, `link` (where "Öffnen" leads) and a `path` per copy to PUT
const access = require('../lib/access');
const { qstr } = require('../lib/query');
const { zonedToday } = require('../radar');
const { ownedElsewhere } = require('../lib/ownedElsewhere');
const { volumeOrderSql } = require('../lib/volumeNumber');
const { readProfile, DEFAULT_LENT_REMINDER_DAYS } = require('../lib/locales');
const { wantedSql } = require('./shopping');

const LIMIT = 100;
// a lending this old is worth a reminder ("seit 3 Monaten an Mia verliehen"); each account picks its own period
const LENT_DAYS = DEFAULT_LENT_REMINDER_DAYS;

function todayString(ctx) {
    const d = zonedToday(ctx.now(), ctx.config?.appTimeZone);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function todo(ctx, { query }) {
    const shelfIds = access.requestedShelfIds(ctx, qstr(query.shelf_id));
    const scope = access.inShelves('m.shelf_id', shelfIds);
    const items = [];

    const missing = ctx.db.prepare(`
        SELECT v.id, v.manga_id, v.volume_number, m.title, m.cover_image
        FROM volumes v JOIN mangas m ON m.id = v.manga_id
        WHERE v.status = 'Fehlt' AND COALESCE(m.collecting, 'aktiv') <> 'abgebrochen' AND ${wantedSql(ctx)} AND ${scope.sql}
          AND EXISTS (SELECT 1 FROM volumes o WHERE o.manga_id = m.id AND o.status = 'Vorhanden')
        ORDER BY m.title COLLATE NOCASE, m.id, ${volumeOrderSql('v')}
    `).all(...scope.params);
    const elsewhere = ownedElsewhere(ctx, missing.map((v) => v.id));
    const bySeries = new Map();
    for (const v of missing) {
        const entry = bySeries.get(v.manga_id) || { manga_id: v.manga_id, title: v.title, cover_image: v.cover_image, gap: [], elsewhere: [] };
        const other = elsewhere.get(v.id);
        if (other && other.length) entry.elsewhere.push({ volume_id: v.id, volume_number: v.volume_number, shelf_name: other[0].shelf_name, status: other[0].status });
        else entry.gap.push(v.volume_number);
        bySeries.set(v.manga_id, entry);
    }
    for (const e of bySeries.values()) {
        if (e.elsewhere.length) {
            items.push({ kind: 'elsewhere', manga_id: e.manga_id, title: e.title, cover_image: e.cover_image, count: e.elsewhere.length, volumes: e.elsewhere.map((x) => x.volume_number), shelf_name: e.elsewhere[0].shelf_name });
        }
        if (e.gap.length) {
            items.push({ kind: 'gap', manga_id: e.manga_id, title: e.title, cover_image: e.cover_image, count: e.gap.length, volumes: e.gap });
        }
    }

    const overdue = ctx.db.prepare(`
        SELECT v.manga_id, m.title, m.cover_image, v.volume_number, SUBSTR(v.release_date, 1, 10) AS release_date
        FROM volumes v JOIN mangas m ON m.id = v.manga_id
        WHERE v.status IN ('Vorbestellt', 'Bestellt') AND v.release_date IS NOT NULL AND SUBSTR(v.release_date, 1, 10) < ? AND ${scope.sql}
        ORDER BY m.title COLLATE NOCASE, m.id, ${volumeOrderSql('v')}
    `).all(todayString(ctx), ...scope.params);
    const overdueBySeries = new Map();
    for (const v of overdue) {
        const entry = overdueBySeries.get(v.manga_id) || { kind: 'overdue', manga_id: v.manga_id, title: v.title, cover_image: v.cover_image, count: 0, volumes: [] };
        entry.count += 1;
        entry.volumes.push(v.volume_number);
        overdueBySeries.set(v.manga_id, entry);
    }
    items.push(...overdueBySeries.values());

    const lentDays = readProfile(ctx.db, ctx.user.id).lent_reminder_days;
    const lent = ctx.db.prepare(`
        SELECT v.manga_id, m.shelf_id, m.title, m.cover_image, v.id AS volume_id, v.volume_number, c.id AS copy_id,
               c.lent_to_user_id, c.lent_to_name, COALESCE(b.username, c.lent_to_name) AS lent_to,
               SUBSTR(c.lent_at, 1, 10) AS lent_at, CAST(julianday(?) - julianday(SUBSTR(c.lent_at, 1, 10)) AS INTEGER) AS days
        FROM volume_copies c
        JOIN volumes v ON v.id = c.volume_id
        JOIN mangas m ON m.id = v.manga_id
        LEFT JOIN users b ON b.id = c.lent_to_user_id
        WHERE (c.owner_user_id = ? OR c.owner_user_id IS NULL) AND (c.lent_to_user_id IS NOT NULL OR c.lent_to_name IS NOT NULL)
          AND c.lent_at IS NOT NULL AND julianday(?) - julianday(SUBSTR(c.lent_at, 1, 10)) >= ? AND ${scope.sql}
        ORDER BY m.title COLLATE NOCASE, m.id, ${volumeOrderSql('v')}
    `).all(todayString(ctx), ctx.user.id, todayString(ctx), lentDays, ...scope.params);
    // PUT /volumes/:id/copies/:copyId needs the editor role in the shelf: only there an entry offers "Zurückbekommen"
    const editable = new Set(lent.length ? access.accessibleShelfIds(ctx, 'editor') : []);
    const lentBySeries = new Map();
    for (const v of lent) {
        const key = `${v.manga_id}\u0000${v.lent_to}`;
        const entry = lentBySeries.get(key) || { kind: 'lent', manga_id: v.manga_id, title: v.title, cover_image: v.cover_image, count: 0, volumes: [], lent_to: v.lent_to, lent_at: v.lent_at, days: v.days };
        entry.count += 1;
        entry.volumes.push(v.volume_number);
        if (editable.has(v.shelf_id)) {
            // `lent` is the body that lends the copy again, the undo of a giving back (the shape PUT accepts)
            const again = v.lent_to_user_id !== null ? { user_id: v.lent_to_user_id } : { name: v.lent_to_name };
            if (!entry.copies) entry.copies = [];
            entry.copies.push({ volume_id: v.volume_id, copy_id: v.copy_id, lent: Object.assign(again, { at: v.lent_at }) });
        }
        // the oldest lending of the group names how long it has been
        if (v.days > entry.days) Object.assign(entry, { lent_at: v.lent_at, days: v.days });
        lentBySeries.set(key, entry);
    }
    items.push(...lentBySeries.values());
    // lent items of the modules that are on (core/modules: discs of "Filme & Serien"); they carry `link` and a `path` per copy
    for (const { value } of require('../modules').runHook(ctx, 'todoLent', [{ day: todayString(ctx), period: lentDays, shelfIds }])) {
        if (Array.isArray(value)) items.push(...value);
    }

    // what to act on first: owned elsewhere (avoid a double purchase), then overdue orders, long lendings, then gaps
    const rank = { elsewhere: 0, overdue: 1, lent: 2, gap: 3 };
    items.sort((a, b) => rank[a.kind] - rank[b.kind] || String(a.title).localeCompare(String(b.title), 'de', { sensitivity: 'base' }));
    return { body: { total: items.length, items: items.slice(0, LIMIT) } };
}

module.exports = { todo, LENT_DAYS };
