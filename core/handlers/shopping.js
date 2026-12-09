// Shopping list (GET /shopping-list): missing volumes, wished series and, on request, what other users own.
// Each volume row carries its own cover (vol_cover) besides the series cover (manga_cover): the list shows the first one that loads.
const { qstr } = require('../lib/query');
const { volumeOrderSql } = require('../lib/volumeNumber');
const { buildShoppingList } = require('../radar');
const { wishedSeries } = require('./wishlist');
const access = require('../lib/access');
const { ownedElsewhere } = require('../lib/ownedElsewhere');

// paused and dropped series (mangas.collecting) keep their missing volumes off the list
const SHOPPING_SERIES = "COALESCE(m.collecting, 'aktiv') NOT IN ('pausiert', 'abgebrochen')";
// "Nicht kaufen" (volumes.buy_choice, migration 71): such a volume stays missing in its series but is no purchase
const NOT_SKIPPED = "(v.buy_choice IS NULL OR v.buy_choice <> 'skip')";

/** A volume set to "Nicht kaufen", for the folded section at the end of the list. */
const skippedEntry = (v) => ({
    id: v.id, manga_id: v.manga_id, volume_number: v.volume_number, type: v.type, notes: v.notes, price: v.price,
    currency: v.currency, language: v.language, manga_title: v.manga_title, vol_cover: v.vol_cover, manga_cover: v.manga_cover,
    effective_publisher: v.effective_publisher, reason: 'manual'
});

function shoppingList(ctx, { query }) {
    const shelfIds = access.requestedShelfIds(ctx, query.shelf_id);
    const scope = access.inShelves('m.shelf_id', shelfIds);
    const missingRows = ctx.db.prepare(`
        SELECT
            v.id, v.manga_id, v.volume_number, v.isbn, v.price,
            v.release_year, v.condition, v.publisher as vol_publisher,
            v.notes, v.status, v.type, v.priority, v.target_price, v.buy_choice,
            NULLIF(TRIM(v.cover_image), '') as vol_cover,
            m.title as manga_title,
            m.cover_image as manga_cover,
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
    for (const { buy_choice: choice, ...v } of missingRows) {
        if (choice === 'skip') skipped.push(skippedEntry(v));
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
                m.cover_image as manga_cover,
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
        const result = buildShoppingList(missingVols, wishedSeries(ctx, shelfIds));
        return { body: { ...result, skipped, others: others.map(o => ({ ...o, owned_by_others: o.owned_by_others || '' })) } };
    }

    return { body: { ...buildShoppingList(missingVols, wishedSeries(ctx, shelfIds)), skipped } };
}

module.exports = { shoppingList, SHOPPING_SERIES, NOT_SKIPPED };
