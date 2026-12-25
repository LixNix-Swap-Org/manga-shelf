// Shopping list (GET /shopping-list): missing volumes, wished series and, on request, what other users own.
// Each volume row carries its own cover (vol_cover) besides the series cover (manga_cover): the list shows the first one that loads.
const { qstr } = require('../lib/query');
const { volumeOrderSql } = require('../lib/volumeNumber');
const { buildShoppingList } = require('../radar');
const { wishedSeries } = require('./wishlist');
const access = require('../lib/access');
const { ownedElsewhere } = require('../lib/ownedElsewhere');
const { readProfile } = require('../lib/locales');

// paused and dropped series (mangas.collecting) keep their missing volumes off the list
const SHOPPING_SERIES = "COALESCE(m.collecting, 'aktiv') NOT IN ('pausiert', 'abgebrochen')";
// "Nicht kaufen" (volumes.buy_choice, migration 71): such a volume stays missing in its series but is no purchase
const NOT_SKIPPED = "(v.buy_choice IS NULL OR v.buy_choice <> 'skip')";
const SPECIAL_EDITION = "COALESCE(v.type, 'volume') = 'special_edition'";

/** Whether the caller wants special editions on the shopping list (users.shop_special_editions, migration 72; on by default). */
const shopsSpecialEditions = (ctx) => !ctx.user || readProfile(ctx.db, ctx.user.id).shop_special_editions;

/**
 * SQL on `v`: a missing volume the caller would buy. Not "Nicht kaufen" and, with special editions switched off in the
 * caller's settings, a special edition only after "Doch kaufen" (buy_choice 'buy'). The dashboard count and the gap
 * items of "Zu erledigen" use it too.
 */
const wantedSql = (ctx) => (shopsSpecialEditions(ctx)
    ? NOT_SKIPPED
    : `(${NOT_SKIPPED} AND (NOT ${SPECIAL_EDITION} OR v.buy_choice = 'buy'))`);

/**
 * A volume kept off the list, for the folded section at the end: `reason` 'manual' for "Nicht kaufen", 'setting' for a
 * special edition that the caller's setting hides.
 */
const skippedEntry = (v, reason) => ({
    id: v.id, manga_id: v.manga_id, volume_number: v.volume_number, type: v.type, notes: v.notes, price: v.price,
    currency: v.currency, language: v.language, manga_title: v.manga_title, vol_cover: v.vol_cover, manga_cover: v.manga_cover,
    effective_publisher: v.effective_publisher, can_edit: v.can_edit, reason
});

/**
 * `can_edit` on every row: whether the caller may write in the row's shelf ("Gekauft", ⊘, "Doch kaufen", the household
 * wish, "Ich habe ihn auch"). A shelf the caller only views keeps its rows on the list without those buttons.
 */
function markEditable(ctx, rows) {
    const editable = new Set(access.accessibleShelfIds(ctx, 'editor'));
    for (const r of rows) {
        r.can_edit = editable.has(r.shelf_id);
        delete r.shelf_id;
    }
    return rows;
}

function shoppingList(ctx, { query }) {
    const specialEditions = shopsSpecialEditions(ctx);
    const shelfIds = access.requestedShelfIds(ctx, query.shelf_id);
    const scope = access.inShelves('m.shelf_id', shelfIds);
    const missingRows = ctx.db.prepare(`
        SELECT
            v.id, v.manga_id, v.volume_number, v.isbn, v.price,
            v.release_year, v.condition, v.publisher as vol_publisher,
            v.notes, v.status, v.type, v.priority, v.target_price, v.buy_choice,
            NULLIF(TRIM(v.cover_image), '') as vol_cover,
            m.title as manga_title,
            m.cover_image as manga_cover, m.shelf_id,
            COALESCE(v.language, m.language) as language, m.currency as currency,
            COALESCE(NULLIF(TRIM(v.publisher), ''), NULLIF(TRIM(m.publisher), ''), 'Unbekannt') as effective_publisher
        FROM volumes v
        JOIN mangas m ON v.manga_id = m.id
        WHERE v.status = 'Fehlt' AND ${SHOPPING_SERIES} AND ${scope.sql}
        ORDER BY
            effective_publisher ASC,
            m.title ASC,
            ${volumeOrderSql('v')}
    `).all(...scope.params);
    const missingVols = [];
    const skipped = [];
    markEditable(ctx, missingRows);
    for (const { buy_choice: choice, ...v } of missingRows) {
        if (choice === 'skip') skipped.push(skippedEntry(v, 'manual'));
        else if (!specialEditions && v.type === 'special_edition' && choice !== 'buy') skipped.push(skippedEntry(v, 'setting'));
        else missingVols.push(v);
    }
    // the same edition volume owned or ordered in another of the caller's shelves: a warning against buying it twice
    const elsewhere = ownedElsewhere(ctx, missingVols.map(v => v.id));
    for (const v of missingVols) if (elsewhere.has(v.id)) v.owned_elsewhere = elsewhere.get(v.id);

    // ?include_others=1: volumes others own and the caller does not yet, in series the caller already collects
    if (qstr(query.include_others) === '1') {
        const others = ctx.db.prepare(`
            SELECT
                v.id, v.manga_id, v.volume_number, v.isbn, v.price,
                v.release_year, v.condition, v.publisher as vol_publisher,
                v.notes, v.status, v.type,
                m.title as manga_title,
                m.cover_image as manga_cover, m.shelf_id,
                COALESCE(v.language, m.language) as language, m.currency as currency,
                COALESCE(NULLIF(TRIM(v.publisher), ''), NULLIF(TRIM(m.publisher), ''), 'Unbekannt') as effective_publisher,
                (SELECT GROUP_CONCAT(username, ', ') FROM (SELECT u.username FROM volume_owners vo JOIN users u ON u.id = vo.user_id WHERE vo.volume_id = v.id ORDER BY vo.created_at, vo.rowid)) as owned_by_others
            FROM volumes v
            JOIN mangas m ON v.manga_id = m.id
            WHERE v.status = 'Vorhanden' AND ${scope.sql}
              AND NOT EXISTS (SELECT 1 FROM volume_owners vo WHERE vo.volume_id = v.id AND vo.user_id = ?)
              AND EXISTS (SELECT 1 FROM volume_owners vo WHERE vo.volume_id = v.id)
              AND m.id IN (
                  SELECT v2.manga_id FROM volumes v2
                  JOIN volume_owners vo2 ON vo2.volume_id = v2.id AND vo2.user_id = ?
              )
            ORDER BY m.title ASC, COALESCE(v.number_sort, 0) ASC, v.volume_number ASC
        `).all(...scope.params, ctx.user.id, ctx.user.id);
        markEditable(ctx, others);
        const result = buildShoppingList(missingVols, markEditable(ctx, wishedSeries(ctx, shelfIds)));
        return { body: { ...result, skipped, special_editions: specialEditions, others: others.map(o => ({ ...o, owned_by_others: o.owned_by_others || '' })) } };
    }

    return { body: { ...buildShoppingList(missingVols, markEditable(ctx, wishedSeries(ctx, shelfIds))), skipped, special_editions: specialEditions } };
}

module.exports = { shoppingList, SHOPPING_SERIES, NOT_SKIPPED, shopsSpecialEditions, wantedSql };
