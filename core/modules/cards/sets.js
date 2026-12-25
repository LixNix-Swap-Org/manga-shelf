// Sets of the module "Karten":
//   GET    /cards/sets            ?shelf_id=, ?owner=<user id>: { sets, singles, totals, people }; `singles` sums up the
//                                 cards of sets the shelves do not collect (singles.js)
//   GET    /cards/catalog         ?lang=de|ja: every set that can be added, newest first: { lang, sets }
//   POST   /cards/sets            { lang, source_id, shelf_id? } adds a TCGdex set, { name, game?, official?, shelf_id? } an own one
//   GET    /cards/sets/:id        ?shelf_id=, ?owner=: { set, cards, pending }
//   PUT    /cards/sets/:id        { name?, game?, official? } an own set
//   DELETE /cards/sets/:id        ?shelf_id=, ?force=1: takes a set off a shelf; with copies in it only with force (409 CARDS_IN_SET)
//   POST   /cards/sets/:id/prices loads a few missing or old prices: { checked, pending, failed }
const access = require('../../lib/access');
const { HttpError, badRequest, msg, notFound } = require('../../errors');
const { isBlank } = require('../../lib/validate');
const { qstr } = require('../../lib/query');
const tcgdex = require('./tcgdex');
const store = require('./store');
const values = require('./values');

const PRICES_PER_CALL = 8;
const OWN_LIMIT = 2000;
// the set own cards land in when nobody picks one; the frontend translates its name through this mark
const LOOSE_SOURCE_ID = 'loose';
const LOOSE_NAME = 'Eigene Karten';

const unavailable = () => new HttpError(502, 'Die Kartendatenbank TCGdex ist gerade nicht erreichbar. Bitte später noch einmal versuchen.', 'CARDS_SOURCE');

function line(value, max, message) {
    const out = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
    if (!out) return null;
    if (out.length > max || [...out].some((ch) => ch.charCodeAt(0) < 32)) throw badRequest(message);
    return out;
}

/** The `owner` filter: an account the caller may see, or null for everybody. */
function ownerFilter(ctx, raw) {
    if (isBlank(raw) || raw === 'all') return null;
    const id = access.parseId(raw);
    if (!id || !access.canSeeUser(ctx, id)) throw notFound('Benutzer');
    return id;
}

/** The copies of the request's shelves (and owner), each with its card's price columns. */
function copiesOf(ctx, shelfIds, owner, setId = null) {
    const scope = access.inShelves('k.shelf_id', shelfIds);
    return ctx.db.prepare(`
        SELECT k.*, c.set_id, c.extra, c.variants, c.price AS card_price, c.price_low, c.price_reverse, c.price_date
        FROM card_copies k JOIN cards c ON c.id = k.card_id
        WHERE ${scope.sql}${owner ? ' AND k.owner_user_id = ?' : ''}${setId ? ' AND c.set_id = ?' : ''} ORDER BY k.id
    `).all(...scope.params, ...(owner ? [owner] : []), ...(setId ? [setId] : []));
}

// (no Map.groupBy: core/ also runs in the web view of older phones)
function groupBy(rows, keyOf) {
    const out = new Map();
    for (const row of rows) {
        const key = keyOf(row);
        if (out.has(key)) out.get(key).push(row);
        else out.set(key, [row]);
    }
    return out;
}

const cardOf = (copy) => ({ variants: copy.variants, price: copy.card_price, price_low: copy.price_low, price_reverse: copy.price_reverse });

/** { cards, extras, copies, doubles, value, unpriced } over copies; `cards` are different ones. */
function sum(copies) {
    const perCard = new Map();
    const out = { cards: 0, extras: 0, copies: 0, doubles: 0, value: 0, unpriced: 0 };
    for (const copy of copies) {
        const known = perCard.get(copy.card_id) || { extra: copy.extra === 1, n: 0 };
        known.n += copy.count;
        perCard.set(copy.card_id, known);
        out.copies += copy.count;
        const piece = values.pieceValue(cardOf(copy), copy);
        if (piece === null) out.unpriced += copy.count;
        else out.value += piece * copy.count;
    }
    for (const { extra, n } of perCard.values()) {
        out[extra ? 'extras' : 'cards'] += 1;
        if (n > 1) out.doubles += 1;
    }
    out.value = values.cents(out.value);
    return out;
}

/** The sets of the shelves: those they collect (`followed` 1), and those of any copy in them (a single card, `followed` 0). */
function setRows(ctx, shelfIds, setId = null) {
    const own = access.inShelves('s.shelf_id', shelfIds);
    const follow = access.inShelves('f.shelf_id', shelfIds);
    const copy = access.inShelves('k.shelf_id', shelfIds);
    return ctx.db.prepare(`
        SELECT s.*, h.name AS shelf_name, (s.source = 'own' OR s.id IN (SELECT f.set_id FROM card_shelf_sets f WHERE ${follow.sql})) AS followed
        FROM card_sets s LEFT JOIN shelves h ON h.id = s.shelf_id
        WHERE (${own.sql} OR s.id IN (SELECT f.set_id FROM card_shelf_sets f WHERE ${follow.sql})
            OR s.id IN (SELECT c.set_id FROM card_copies k JOIN cards c ON c.id = k.card_id WHERE ${copy.sql}))
          ${setId ? 'AND s.id = ?' : ''}
        ORDER BY s.release_date IS NULL, s.release_date DESC, s.name COLLATE NOCASE, s.id
    `).all(...follow.params, ...own.params, ...follow.params, ...copy.params, ...(setId ? [setId] : []));
}

/** The shelves that collect each set: Map set id → [shelf id]. */
function followersOf(ctx, shelfIds) {
    const scope = access.inShelves('shelf_id', shelfIds);
    const rows = ctx.db.prepare(`SELECT set_id, shelf_id FROM card_shelf_sets WHERE ${scope.sql} ORDER BY shelf_id`).all(...scope.params);
    return new Map([...groupBy(rows, (r) => r.set_id)].map(([id, list]) => [id, list.map((r) => r.shelf_id)]));
}

/** The sets the shelves collect. */
const followedSets = (ctx, shelfIds) => setRows(ctx, shelfIds).filter((s) => s.followed);

/** The numbers of regular and extra cards per set: Map(set id -> { regular, extra }); own cards only of the shelves. */
function sizes(ctx, shelfIds, setId = null) {
    const own = access.inShelves('shelf_id', shelfIds);
    const rows = ctx.db.prepare(`SELECT set_id, sum(CASE WHEN extra = 0 THEN 1 ELSE 0 END) AS regular, sum(extra) AS extra
        FROM cards WHERE (shelf_id IS NULL OR ${own.sql})${setId ? ' AND set_id = ?' : ''} GROUP BY set_id`).all(...own.params, ...(setId ? [setId] : []));
    return new Map(rows.map((r) => [r.set_id, { regular: Number(r.regular), extra: Number(r.extra) }]));
}

function shapeSet(row, size, copies) {
    const have = sum(copies);
    const regular = size ? size.regular : 0;
    // an own set knows only the cards somebody entered; the size on the box counts when it is larger
    const total = row.source === 'own' ? Math.max(regular, row.official || 0) : regular;
    return {
        id: row.id, single: !row.followed, own: row.source === 'own', loose: row.source === 'own' && row.source_id === LOOSE_SOURCE_ID,
        game: row.game, lang: row.lang, name: row.name, series: row.series, release_date: row.release_date, code: row.source_id, official: row.official, logo: row.logo,
        shelf_id: row.shelf_id, shelf_name: row.shelf_name,
        total, extra_total: size ? size.extra : 0, have: have.cards, have_extra: have.extras,
        complete: total > 0 && have.cards >= total && !(row.source === 'own' && row.source_id === LOOSE_SOURCE_ID),
        copies: have.copies, doubles: have.doubles, value: have.value, unpriced: have.unpriced
    };
}

/** The people of the shelves whose copies can be looked at alone. */
function peopleOf(ctx, shelfIds) {
    const scope = access.inShelves('m.shelf_id', shelfIds);
    return ctx.db.prepare(`SELECT DISTINCT u.id AS user_id, u.username FROM shelf_members m JOIN users u ON u.id = m.user_id
        WHERE ${scope.sql} ORDER BY u.username COLLATE NOCASE`).all(...scope.params);
}

function list(ctx, { query }) {
    const shelfIds = access.requestedShelfIds(ctx, qstr(query.shelf_id));
    const owner = ownerFilter(ctx, qstr(query.owner));
    const copies = copiesOf(ctx, shelfIds, owner);
    const bySet = groupBy(copies, (c) => c.set_id);
    const size = sizes(ctx, shelfIds);
    const rows = setRows(ctx, shelfIds);
    const sets = rows.filter((s) => s.followed).map((row) => shapeSet(row, size.get(row.id), bySet.get(row.id) || []));
    const others = rows.filter((s) => !s.followed && bySet.has(s.id));
    const single = sum(others.flatMap((s) => bySet.get(s.id)));
    const all = sum(copies);
    const dates = copies.filter((c) => c.own_value === null && !c.grader && c.price_date).map((c) => c.price_date).sort();
    return {
        body: {
            sets,
            singles: { sets: others.length, cards: single.cards + single.extras, copies: single.copies, value: single.value, unpriced: single.unpriced },
            totals: {
                sets: sets.filter((s) => !s.loose).length, complete: sets.filter((s) => s.complete).length, cards: all.cards + all.extras, copies: all.copies,
                value: all.value, unpriced: all.unpriced, price_date: dates.length ? dates[dates.length - 1] : null
            },
            people: peopleOf(ctx, shelfIds)
        }
    };
}

async function catalog(ctx, { query }) {
    const lang = qstr(query.lang) || 'de';
    if (!tcgdex.LANGS.includes(lang)) throw badRequest('Diese Sprache gibt es in der Kartendatenbank nicht');
    const shelfIds = access.requestedShelfIds(ctx, qstr(query.shelf_id));
    let sets;
    try {
        sets = await tcgdex.sets(ctx, lang);
    } catch (_) {
        throw unavailable();
    }
    const here = new Map(followedSets(ctx, shelfIds).filter((s) => s.source === 'tcgdex' && s.lang === lang).map((s) => [s.source_id, s.id]));
    return { body: { lang, sets: sets.map((s) => ({ ...s, set_id: here.get(s.id) ?? null })) } };
}

const oneSet = (ctx, shelfIds, setId, owner = null) => {
    const row = setId && setRows(ctx, shelfIds, setId)[0];
    return row ? shapeSet(row, sizes(ctx, shelfIds, setId).get(setId), copiesOf(ctx, shelfIds, owner, setId)) : null;
};

function follow(ctx, shelfId, setId) {
    ctx.db.prepare('INSERT OR IGNORE INTO card_shelf_sets (shelf_id, set_id, created_at) VALUES (?, ?, ?)').run(shelfId, setId, store.nowIso(ctx));
}

/** The number of cards an own set has by its box, or null. */
function readOfficial(raw) {
    if (isBlank(raw)) return null;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > OWN_LIMIT) throw badRequest(msg('Bitte eine Zahl von 1 bis {max} angeben', { max: OWN_LIMIT }));
    return n;
}

const readName = (raw) => {
    const name = line(raw, 100, 'Der Name des Sets ist zu lang (höchstens 100 Zeichen)');
    if (!name) throw badRequest('Bitte einen Namen für das Set angeben');
    return name;
};
const readGame = (raw) => line(raw, 60, 'Der Name des Spiels ist zu lang (höchstens 60 Zeichen)') || 'Andere';

function createOwn(ctx, shelfId, { name, game, official = null, sourceId = null }) {
    const now = store.nowIso(ctx);
    const info = ctx.db.prepare(`INSERT INTO card_sets (source, shelf_id, game, source_id, name, official, created_at) VALUES ('own', ?, ?, ?, ?, ?, ?)`)
        .run(shelfId, game, sourceId, name, official, now);
    const id = Number(info.lastInsertRowid);
    follow(ctx, shelfId, id);
    return id;
}

/** The shelf's set for own cards without a set, created on first use. */
function looseSet(ctx, shelfId) {
    const row = ctx.db.prepare("SELECT id FROM card_sets WHERE source = 'own' AND shelf_id = ? AND source_id = ?").get(shelfId, LOOSE_SOURCE_ID);
    return row ? row.id : createOwn(ctx, shelfId, { name: LOOSE_NAME, game: 'Andere', sourceId: LOOSE_SOURCE_ID });
}

/** The id of a TCGdex set stored here, loaded first when it is not (or came without cards, or lacks the card `cardId`). */
async function storedSet(ctx, lang, sourceId, cardId = null) {
    if (!tcgdex.LANGS.includes(lang) || !/^[A-Za-z0-9.+_-]{1,40}$/.test(String(sourceId))) throw notFound('Set');
    const known = ctx.db.prepare("SELECT id FROM card_sets WHERE source = 'tcgdex' AND lang = ? AND source_id = ?").get(lang, String(sourceId));
    let id = known ? known.id : null;
    // an earlier shelf may have loaded it while TCGdex had no card list yet
    if (id && ctx.db.prepare(`SELECT 1 FROM cards WHERE set_id = ? AND source_id ${cardId ? '= ?' : 'IS NOT NULL'}`).get(id, ...(cardId ? [cardId] : []))) return id;
    if (ctx.limit) await ctx.limit('lookup');
    try {
        id = await store.importSet(ctx, lang, String(sourceId)) || id;
    } catch (_) {
        if (!id || cardId) throw unavailable();
    }
    if (!id) throw new HttpError(404, 'Dieses Set gibt es in der Kartendatenbank nicht (mehr)', 'NOT_FOUND');
    return id;
}

async function create(ctx, { body }) {
    const input = body || {};
    const shelfId = access.targetShelfId(ctx, input.shelf_id);
    if (isBlank(input.source_id)) {
        const own = { name: readName(input.name), game: readGame(input.game), official: readOfficial(input.official) };
        const id = ctx.db.transaction(() => createOwn(ctx, shelfId, own));
        return { status: 201, body: { set: oneSet(ctx, [shelfId], id) } };
    }
    const id = await storedSet(ctx, input.lang, input.source_id);
    follow(ctx, shelfId, id);
    return { status: 201, body: { set: oneSet(ctx, [shelfId], id) } };
}

/** The own set behind :id with the caller's role in its shelf checked. */
function loadOwnSet(ctx, rawId) {
    const id = access.parseId(rawId);
    const row = id && ctx.db.prepare("SELECT * FROM card_sets WHERE id = ? AND source = 'own'").get(id);
    if (!row || !access.shelfRole(ctx, row.shelf_id)) throw notFound('Set');
    access.requireShelf(ctx, row.shelf_id, 'editor');
    return row;
}

function update(ctx, { params, body }) {
    const row = loadOwnSet(ctx, params.id);
    const input = body || {};
    const given = (name) => Object.prototype.hasOwnProperty.call(input, name);
    const set = {};
    if (given('name')) Object.assign(set, { name: readName(input.name), source_id: null });
    if (given('game')) set.game = readGame(input.game);
    if (given('official')) set.official = readOfficial(input.official);
    if (Object.keys(set).length) ctx.db.prepare(`UPDATE card_sets SET ${Object.keys(set).map((n) => `${n} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(set), row.id);
    return { body: { set: oneSet(ctx, [row.shelf_id], row.id) } };
}

function remove(ctx, { params, query }) {
    const id = access.parseId(params.id);
    const row = id && ctx.db.prepare('SELECT * FROM card_sets WHERE id = ?').get(id);
    const wanted = row && row.source === 'own' ? [row.shelf_id] : access.requestedShelfIds(ctx, qstr(query.shelf_id));
    if (!row || !setRows(ctx, wanted, id).length || (row.shelf_id && !access.shelfRole(ctx, row.shelf_id))) throw notFound('Set');
    const shelfIds = wanted.filter((s) => ['owner', 'editor'].includes(access.shelfRole(ctx, s)));
    // nothing to take off a shelf the caller only reads
    if (!shelfIds.length || !setRows(ctx, shelfIds, id).length) throw new HttpError(403, 'Keine ausreichende Berechtigung für dieses Regal', 'FORBIDDEN');
    const copies = copiesOf(ctx, shelfIds, null, id);
    const count = copies.reduce((n, c) => n + c.count, 0);
    if (count && qstr(query.force) !== '1') throw new HttpError(409, msg('In diesem Set sind noch {count} Karten eingetragen', { count }), 'CARDS_IN_SET', { count });
    ctx.db.transaction(() => {
        if (row.source === 'own') {
            ctx.db.prepare('DELETE FROM card_sets WHERE id = ?').run(id);
            return;
        }
        const scope = access.inShelves('shelf_id', shelfIds);
        ctx.db.prepare(`DELETE FROM card_copies WHERE ${scope.sql} AND card_id IN (SELECT id FROM cards WHERE set_id = ?)`).run(...scope.params, id);
        ctx.db.prepare(`DELETE FROM cards WHERE ${scope.sql} AND set_id = ?`).run(...scope.params, id);
        ctx.db.prepare(`DELETE FROM card_shelf_sets WHERE ${scope.sql} AND set_id = ?`).run(...scope.params, id);
    });
    return { body: { success: true, copies: count } };
}

/** A card as the views show it, with what `copies` (of this card) say. */
function shapeCard(row, copies) {
    const have = copies.reduce((n, c) => n + c.count, 0);
    return {
        id: row.id, set_id: row.set_id, own: row.shelf_id !== null, shelf_id: row.shelf_id, number: row.number, position: row.position, extra: row.extra === 1,
        name: row.name, name_de: row.name_de, rarity: row.rarity, illustrator: row.illustrator,
        // the photo of a copy stands in while nobody has a picture of the card
        image: row.image || copies.find((c) => c.photo)?.photo || null, image_large: row.image_large, image_lang: row.image_lang,
        variants: values.variantsOf(row), default_variant: values.defaultVariant(row),
        price: values.isUnclear(row) ? null : row.price, price_unclear: values.isUnclear(row), price_reverse: row.price_reverse, price_date: row.price_date,
        checked: row.checked_at !== null || row.source_id === null,
        have, value: have ? sum(copies.map((c) => ({ ...c, extra: 0 }))).value : 0,
        graded: copies.some((c) => c.grader)
    };
}

const cardRows = (ctx, shelfIds, where, params) => {
    const own = access.inShelves('c.shelf_id', shelfIds);
    return ctx.db.prepare(`SELECT c.* FROM cards c WHERE (c.shelf_id IS NULL OR ${own.sql}) AND ${where} ORDER BY c.set_id, c.position, c.id`).all(...own.params, ...params);
};

function one(ctx, { params, query }) {
    const shelfIds = access.requestedShelfIds(ctx, qstr(query.shelf_id));
    const owner = ownerFilter(ctx, qstr(query.owner));
    const id = access.parseId(params.id);
    const set = oneSet(ctx, shelfIds, id, owner);
    if (!set) throw notFound('Set');
    const copies = groupBy(copiesOf(ctx, shelfIds, owner, id), (c) => c.card_id);
    const cards = cardRows(ctx, shelfIds, 'c.set_id = ?', [id]).map((row) => shapeCard(row, copies.get(row.id) || []));
    return { body: { set, cards, pending: set.own ? 0 : store.pendingIn(ctx, id), people: peopleOf(ctx, shelfIds) } };
}

const running = new Set();

async function prices(ctx, { params }) {
    const id = access.parseId(params.id);
    if (!id || !setRows(ctx, access.accessibleShelfIds(ctx), id).length) throw notFound('Set');
    // two people looking at one set load it once
    if (running.has(id)) return { body: { checked: 0, failed: 0, pending: store.pendingIn(ctx, id), busy: true } };
    running.add(id);
    try {
        const report = await store.refreshPrices(ctx, { setId: id, limit: PRICES_PER_CALL });
        return { body: { checked: report.checked, failed: report.failed, pending: store.pendingIn(ctx, id), busy: false } };
    } finally {
        running.delete(id);
    }
}

module.exports = {
    list, catalog, create, update, remove, one, prices,
    groupBy, line, ownerFilter, copiesOf, cardOf, cardRows, shapeCard, setRows, followedSets, followersOf, storedSet, oneSet, follow, looseSet, loadOwnSet, unavailable, peopleOf, LOOSE_SOURCE_ID
};
