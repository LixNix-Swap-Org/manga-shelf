// The module "Mein Budget" (beta, off by default): an own spending limit per month, this month and the next three with
// what the caller spent and what is still to come, and the price really paid for a volume. Everything belongs to one
// account (user_budgets, migration 76): nobody else sees a limit or the figures. While off, every route here answers
// 404 MODULE_OFF (core/modules/index.js). Euro prices only, like every total of the app.
//   spent     the caller's own copies (volume_copies.owner_user_id) by purchase date, at the price paid for the copy,
//             else the volume's list price; the only copy without a date takes the volume's; no month, no figure
//   expected  volumes of the release radar with a date in the month, in shelves the caller may buy for (editor role)
//   GET /budget                     overview (see overview())
//   PUT /budget                     { limit?: euro | null, orders?, upcoming?, missing?: boolean }; answers the overview
//   PUT /budget/purchases/:id       { price, user_id? }: the price paid for the newest copy of volume :id of the caller
//                                   (an admin: of the person it was bought for)
const { badRequest, notFound } = require('../../errors');
const { parsePrice } = require('../../lib/validate');
const access = require('../../lib/access');
const { zonedToday, monthKeyOf } = require('../../radar');
const { RADAR_WHERE } = require('../../handlers/radar');
const { wantedSql } = require('../../handlers/shopping');
const { updateCopy } = require('../../handlers/copies');

const AHEAD = 3; // months after the current one
const HISTORY = 12;
const AVERAGE_MONTHS = 3;
const MAX_LIMIT = 10000;
const ORDERED = ['Vorbestellt', 'Bestellt'];
const UPCOMING = 'Erscheint bald';
const COUNT_KEYS = ['orders', 'upcoming', 'missing'];
const MONTH = /^\d{4}-(0[1-9]|1[0-2])/;

const round2 = (n) => Math.round(n * 100) / 100;
const isEuro = (row) => !row.currency || row.currency === 'EUR';

/** "YYYY-MM" of `today` moved by `offset` months. */
const monthAt = (today, offset) => monthKeyOf(new Date(today.getFullYear(), today.getMonth() + offset, 1));

/** The month of a stored date, also of "YYYY-M"; null without a usable one. */
function monthOf(value) {
    const text = String(value ?? '').trim().replace(/^(\d{4})-(\d)(?!\d)/, '$1-0$2');
    return MONTH.test(text) ? text.slice(0, 7) : null;
}

/** The caller's settings; no limit and everything counted without a row. */
function settingsOf(ctx) {
    const row = ctx.db.prepare('SELECT monthly_limit, count_orders, count_upcoming, count_missing FROM user_budgets WHERE user_id = ?').get(ctx.user.id);
    return {
        limit: row ? row.monthly_limit ?? null : null,
        counts: { orders: !row || row.count_orders !== 0, upcoming: !row || row.count_upcoming !== 0, missing: !row || row.count_missing !== 0 }
    };
}

/** The caller's own purchases per month: { byMonth: Map(month -> { total, volumes }), withoutDate, foreign }. */
function purchases(ctx) {
    const rows = ctx.db.prepare(`
        SELECT CASE WHEN TRIM(COALESCE(c.purchase_date, '')) = '' AND NOT EXISTS (SELECT 1 FROM volume_copies o WHERE o.volume_id = c.volume_id AND o.id <> c.id)
                    THEN v.purchase_date ELSE c.purchase_date END AS purchase_date,
               COALESCE(c.purchase_price, v.price) AS price, m.currency
        FROM volume_copies c JOIN volumes v ON v.id = c.volume_id JOIN mangas m ON m.id = v.manga_id
        WHERE c.owner_user_id = ?
    `).all(ctx.user.id);
    const byMonth = new Map();
    let withoutDate = 0;
    let foreign = 0;
    for (const row of rows) {
        const month = monthOf(row.purchase_date);
        if (!month) { withoutDate++; continue; }
        if (!isEuro(row)) { foreign++; continue; }
        const entry = byMonth.get(month) || { total: 0, volumes: 0 };
        entry.total += row.price || 0;
        entry.volumes++;
        byMonth.set(month, entry);
    }
    return { byMonth, withoutDate, foreign };
}

/**
 * What is still to come: { byMonth: Map(month -> { total, volumes, unpriced, items }), past, undated, foreign }. `past`:
 * orders whose month is over (they count nowhere: probably arrived long ago), `undated`: orders without a month.
 */
function expectedPurchases(ctx, counts, current) {
    const scope = access.inShelves('m.shelf_id', access.accessibleShelfIds(ctx, 'editor'));
    const rows = ctx.db.prepare(`
        SELECT v.id, v.status, v.price, v.release_date, m.currency
        FROM volumes v JOIN mangas m ON m.id = v.manga_id
        WHERE ${RADAR_WHERE} AND (v.status IN ('Vorbestellt', 'Bestellt') OR ${wantedSql(ctx)}) AND ${scope.sql}
    `).all(current, ...scope.params);
    const byMonth = new Map();
    const past = { volumes: 0, total: 0 };
    let undated = 0;
    let foreign = 0;
    for (const row of rows) {
        const ordered = ORDERED.includes(row.status);
        if (!counts[ordered ? 'orders' : row.status === UPCOMING ? 'upcoming' : 'missing']) continue;
        const month = monthOf(row.release_date);
        const euro = isEuro(row);
        if (!month) { if (ordered) undated++; continue; }
        if (month < current) {
            if (ordered) {
                past.volumes++;
                past.total += euro ? row.price || 0 : 0;
            }
            continue;
        }
        if (!euro) { foreign++; continue; }
        const entry = byMonth.get(month) || { total: 0, volumes: 0, unpriced: 0, items: [] };
        entry.total += row.price || 0;
        entry.volumes++;
        if (row.price === null || row.price === undefined) entry.unpriced++;
        entry.items.push({ id: row.id, price: row.price || 0 });
        byMonth.set(month, entry);
    }
    return { byMonth, past: { volumes: past.volumes, total: round2(past.total) }, undated, foreign };
}

/**
 * GET /budget: { limit, counts, months: [{ month, spent, bought, expected, volumes, unpriced, free }] (this month and the
 * next three; free = limit - spent - expected, null without a limit), expected_now: [{ id, price }] (the volumes behind
 * this month's `expected`), past_orders: { volumes, total }, undated_orders, history: [{ month, spent, volumes }] (12
 * months up to this one), year: { year, spent, volumes }, average (the last three full months, null without a purchase in
 * them), without_date (own copies that count in no month), other_currency (volumes left out because they are not in euro) }.
 */
function overview(ctx) {
    const { limit, counts } = settingsOf(ctx);
    const today = zonedToday(ctx.now(), ctx.config.appTimeZone);
    const current = monthKeyOf(today);
    const bought = purchases(ctx);
    const coming = expectedPurchases(ctx, counts, current);
    const spentIn = (month) => round2(bought.byMonth.get(month)?.total || 0);
    const months = Array.from({ length: AHEAD + 1 }, (_, i) => {
        const month = monthAt(today, i);
        const next = coming.byMonth.get(month);
        const spent = spentIn(month);
        const expected = round2(next?.total || 0);
        return {
            month, spent, bought: bought.byMonth.get(month)?.volumes || 0, expected, volumes: next?.volumes || 0, unpriced: next?.unpriced || 0,
            free: limit === null ? null : round2(limit - spent - expected)
        };
    });
    const history = Array.from({ length: HISTORY }, (_, i) => {
        const month = monthAt(today, i - HISTORY + 1);
        return { month, spent: spentIn(month), volumes: bought.byMonth.get(month)?.volumes || 0 };
    });
    const year = String(today.getFullYear());
    const ofYear = [...bought.byMonth].filter(([month]) => month.startsWith(year)).map(([, entry]) => entry);
    const before = history.slice(-1 - AVERAGE_MONTHS, -1);
    return {
        limit,
        counts,
        months,
        expected_now: coming.byMonth.get(current)?.items || [],
        past_orders: coming.past,
        undated_orders: coming.undated,
        history,
        year: { year: today.getFullYear(), spent: round2(ofYear.reduce((sum, e) => sum + e.total, 0)), volumes: ofYear.reduce((sum, e) => sum + e.volumes, 0) },
        average: before.some((m) => m.volumes) ? round2(before.reduce((sum, m) => sum + m.spent, 0) / AVERAGE_MONTHS) : null,
        without_date: bought.withoutDate,
        other_currency: bought.foreign + coming.foreign
    };
}

const show = (ctx) => ({ body: overview(ctx) });

function save(ctx, { body }) {
    const given = (key) => Object.prototype.hasOwnProperty.call(body || {}, key);
    const stored = settingsOf(ctx);
    let { limit } = stored;
    if (given('limit')) {
        const parsed = parsePrice(body.limit);
        limit = parsed.value ?? null;
        if (parsed.error || (limit !== null && (limit <= 0 || limit > MAX_LIMIT))) throw badRequest('Ungültiges Monatslimit (mehr als 0 und höchstens 10.000 €)');
    }
    const counts = { ...stored.counts };
    for (const key of COUNT_KEYS) {
        if (!given(key)) continue;
        if (typeof body[key] !== 'boolean') throw badRequest('Ungültige Angabe zum Budget');
        counts[key] = body[key];
    }
    if (!given('limit') && !COUNT_KEYS.some(given)) throw badRequest('Keine Änderung angegeben');
    ctx.db.prepare(`
        INSERT OR REPLACE INTO user_budgets (user_id, monthly_limit, count_orders, count_upcoming, count_missing) VALUES (?, ?, ?, ?, ?)
    `).run(ctx.user.id, limit, ...COUNT_KEYS.map((key) => (counts[key] ? 1 : 0)));
    return { body: overview(ctx) };
}

/** "Preis ändern" after "Geliefert" or "Gekauft": the copy bought last, of the caller or of `user_id`, gets the price really paid. */
function savePurchasePrice(ctx, { params, body }) {
    const volumeId = access.parseId(params.id);
    if (!volumeId) throw notFound('Band');
    const buyer = access.resolveTargetUser(ctx, body?.user_id, access.volumeAccess(ctx, volumeId, 'editor'));
    const copy = ctx.db.prepare('SELECT MAX(id) AS id FROM volume_copies WHERE volume_id = ? AND owner_user_id = ?').get(volumeId, buyer);
    if (!copy || !copy.id) throw notFound('Exemplar');
    const { price } = body || {};
    if (price === undefined) throw badRequest('Ungültiger Preis');
    updateCopy(ctx, { params: { id: String(volumeId), copyId: String(copy.id) }, body: { price } });
    return { body: { success: true } };
}

const routes = [
    { method: 'GET', path: '/budget', role: 'auth', handler: show },
    { method: 'PUT', path: '/budget', role: 'auth', handler: save },
    { method: 'PUT', path: '/budget/purchases/:id', role: 'editor', handler: savePurchasePrice }
];

module.exports = { id: 'budget', name: 'Mein Budget', beta: true, defaultOn: false, routes, hooks: {} };
