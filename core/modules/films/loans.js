// Lent discs of the module "Filme & Serien" in the core's reminders, through the module hooks (core/modules/index.js):
//   todoLent      "Zu erledigen" (core/handlers/todo.js): a disc of the caller (or of the household) lent out for the
//                 account's loan period or longer, per title and borrower, in the shape of the core's `lent` entries
//   overdueLoans  the push reminder of overdue loans (services/push.js): [{ title, numbers, name, days, overdueOn }]
//   lentCopies    "Verliehen & ausgeliehen" (GET /copies/lent): discs lent out from the shelves, and lent to the caller
//   entryUse      copies and recaps of an entry, before it is deleted for everybody (core/handlers/anime.js)
//   memberLeft    a member leaves a shelf (or is removed): their copies there go, as their manga copies do
//   memberBack    the undo of that: the copies come back
const access = require('../../lib/access');

const DAY = 86400000;
const addDays = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / DAY);

// where "Öffnen" of a disc entry leads: the collection of the films tab (?view=films&tab=sammlung)
const COLLECTION_LINK = '/?view=films&tab=sammlung';

function overdueRows(ctx, { day, period, shelfIds }) {
    const scope = access.inShelves('c.shelf_id', shelfIds);
    return ctx.db.prepare(`
        SELECT c.id AS copy_id, c.shelf_id, c.anime_id, COALESCE(a.title_de, a.title) AS title, a.cover_image,
               c.lent_to_user_id, c.lent_to_name, COALESCE(b.username, c.lent_to_name) AS lent_to, SUBSTR(c.lent_at, 1, 10) AS lent_at
        FROM media_copies c
        JOIN animes a ON a.id = c.anime_id
        LEFT JOIN users b ON b.id = c.lent_to_user_id
        WHERE (c.owner_user_id = ? OR c.owner_user_id IS NULL) AND (c.lent_to_user_id IS NOT NULL OR c.lent_to_name IS NOT NULL)
          AND c.lent_at IS NOT NULL AND julianday(?) - julianday(SUBSTR(c.lent_at, 1, 10)) >= ? AND ${scope.sql}
        ORDER BY title COLLATE NOCASE, c.anime_id, c.id
    `).all(ctx.user.id, day, period, ...scope.params);
}

/** "Zu erledigen" entries of kind `lent` for discs; `copies` (with the PUT that lends again) only where the caller edits. */
function todoLent(ctx, { day, period, shelfIds }) {
    const rows = overdueRows(ctx, { day, period, shelfIds });
    const editable = new Set(rows.length ? access.accessibleShelfIds(ctx, 'editor') : []);
    const groups = new Map();
    for (const r of rows) {
        const key = `${r.anime_id}\u0000${r.lent_to}`;
        const days = daysBetween(r.lent_at, day);
        const entry = groups.get(key) || {
            kind: 'lent', module: 'films', anime_id: r.anime_id, title: r.title, cover_image: r.cover_image, count: 0, volumes: [],
            lent_to: r.lent_to, lent_at: r.lent_at, days, link: COLLECTION_LINK
        };
        entry.count += 1;
        if (editable.has(r.shelf_id)) {
            const again = r.lent_to_user_id !== null ? { user_id: r.lent_to_user_id } : { name: r.lent_to_name };
            if (!entry.copies) entry.copies = [];
            entry.copies.push({ copy_id: r.copy_id, path: `/api/films/copies/${r.copy_id}`, lent: Object.assign(again, { at: r.lent_at }) });
        }
        if (days > entry.days) Object.assign(entry, { lent_at: r.lent_at, days });
        groups.set(key, entry);
    }
    return [...groups.values()];
}

/** The push reminder's overdue loans for discs (no volume numbers). */
function overdueLoans(ctx, { day, period, shelfIds }) {
    const groups = new Map();
    for (const r of overdueRows(ctx, { day, period, shelfIds })) {
        const key = `${r.anime_id}\u0000${r.lent_to}`;
        const days = daysBetween(r.lent_at, day);
        const overdueOn = addDays(r.lent_at, period);
        const entry = groups.get(key) || { title: String(r.title || '').trim(), numbers: [], name: String(r.lent_to || '').trim(), days, overdueOn };
        if (days > entry.days) entry.days = days;
        if (overdueOn > entry.overdueOn) entry.overdueOn = overdueOn;
        groups.set(key, entry);
    }
    return [...groups.values()];
}

/** Discs of GET /copies/lent: lent out from `shelfIds`, and lent to the caller (no shelf name or link of a foreign shelf). */
function lentCopies(ctx, { shelfIds }) {
    const own = new Set(access.accessibleShelfIds(ctx));
    const visible = access.visibleUserIds(ctx);
    const see = (id) => id === null || !visible || visible.has(Number(id));
    const select = `
        SELECT c.id, c.anime_id, c.shelf_id, c.format, COALESCE(a.title_de, a.title) AS title, s.name AS shelf_name,
               c.owner_user_id, o.username AS owner, c.lent_to_user_id, COALESCE(b.username, c.lent_to_name) AS lent_to, c.lent_at
        FROM media_copies c JOIN animes a ON a.id = c.anime_id JOIN shelves s ON s.id = c.shelf_id
        LEFT JOIN users o ON o.id = c.owner_user_id LEFT JOIN users b ON b.id = c.lent_to_user_id`;
    const order = 'ORDER BY c.lent_at, title COLLATE NOCASE, c.id';
    const shape = (r, mine) => ({
        copy_id: r.id, anime_id: r.anime_id, title: r.title, format: r.format, shelf_name: mine ? r.shelf_name : null,
        owner: see(r.owner_user_id) ? r.owner ?? null : null, lent_to: see(r.lent_to_user_id) ? r.lent_to : null, lent_at: r.lent_at,
        link: mine ? COLLECTION_LINK : null
    });
    const scope = access.inShelves('c.shelf_id', shelfIds);
    return {
        lent_out: ctx.db.prepare(`${select} WHERE (c.lent_to_user_id IS NOT NULL OR c.lent_to_name IS NOT NULL) AND ${scope.sql} ${order}`)
            .all(...scope.params).map((r) => shape(r, true)),
        borrowed: ctx.db.prepare(`${select} WHERE c.lent_to_user_id = ? ${order}`).all(ctx.user.id).map((r) => shape(r, own.has(r.shelf_id)))
    };
}

/** The copies and recaps that go with an entry; `others`: a copy of someone else or in a foreign shelf, or another's recap. */
function entryUse(ctx, animeId) {
    const own = new Set(access.accessibleShelfIds(ctx, 'editor'));
    const me = Number(ctx.user.id);
    const copies = ctx.db.prepare('SELECT shelf_id, owner_user_id FROM media_copies WHERE anime_id = ?').all(animeId);
    const recaps = ctx.db.prepare('SELECT user_id FROM recap_notes WHERE anime_id = ?').all(animeId);
    return {
        counts: { copies: copies.length, recaps: recaps.length },
        others: copies.some((c) => !own.has(c.shelf_id) || (c.owner_user_id !== null && c.owner_user_id !== me)) || recaps.some((r) => r.user_id !== me)
    };
}

/** A member left `shelfId`: their copies there go; answers them (every column), for the undo. */
function memberLeft(ctx, shelfId, userId) {
    const copies = ctx.db.prepare('SELECT * FROM media_copies WHERE shelf_id = ? AND owner_user_id = ? ORDER BY id').all(shelfId, userId);
    if (copies.length) ctx.db.prepare('DELETE FROM media_copies WHERE shelf_id = ? AND owner_user_id = ?').run(shelfId, userId);
    return copies;
}

/** The undo of memberLeft: puts the copies back (same ids) while their title and shelf still exist; answers how many. */
function memberBack(ctx, shelfId, copies) {
    if (!Array.isArray(copies) || !copies.length) return 0;
    const columns = new Set(ctx.db.prepare('PRAGMA table_info(media_copies)').all().map((c) => c.name));
    let restored = 0;
    for (const copy of copies) {
        if (copy.shelf_id !== shelfId) continue;
        if (!ctx.db.prepare('SELECT 1 FROM animes WHERE id = ?').get(copy.anime_id)) continue;
        if (copy.owner_user_id !== null && !ctx.db.prepare('SELECT 1 FROM users WHERE id = ?').get(copy.owner_user_id)) continue;
        const row = { ...copy };
        if (row.lent_to_user_id !== null && !ctx.db.prepare('SELECT 1 FROM users WHERE id = ?').get(row.lent_to_user_id)) row.lent_to_user_id = null;
        const fields = Object.keys(row).filter((k) => columns.has(k));
        const info = ctx.db.prepare(`INSERT OR IGNORE INTO media_copies (${fields.join(', ')}) VALUES (${fields.map(() => '?').join(', ')})`)
            .run(...fields.map((k) => row[k]));
        restored += Number(info.changes || 0);
    }
    return restored;
}

module.exports = { todoLent, overdueLoans, lentCopies, entryUse, memberLeft, memberBack, COLLECTION_LINK };
