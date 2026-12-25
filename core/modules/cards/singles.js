// Single cards of the module "Karten": copies whose set the shelves do not collect, so nothing of it counts as missing.
//   GET  /cards/singles  ?shelf_id=, ?owner=: { cards, people }; each card with its `set`, `shelf_ids` and `conditions`
//   POST /cards/singles  { lang, set, card, shelf_id?, language?, condition?, owner_user_id? }: enters one card of the online
//                        search by its TCGdex ids: { added, items, card }; `items` go to POST /cards/copies/take ("Rückgängig").
//                        A set the shelf collects already just gets the card. "Set sammeln" is POST /cards/sets.
const access = require('../../lib/access');
const { notFound } = require('../../errors');
const { qstr } = require('../../lib/query');
const store = require('./store');
const values = require('./values');
const sets = require('./sets');
const copies = require('./copies');

function list(ctx, { query }) {
    const shelfIds = access.requestedShelfIds(ctx, qstr(query.shelf_id));
    const owner = sets.ownerFilter(ctx, qstr(query.owner));
    const rows = new Map(sets.setRows(ctx, shelfIds).filter((s) => !s.followed).map((s) => [s.id, s]));
    const byCard = sets.groupBy(sets.copiesOf(ctx, shelfIds, owner).filter((c) => rows.has(c.set_id)), (c) => c.card_id);
    const load = ctx.db.prepare('SELECT * FROM cards WHERE id = ?');
    const cards = [...byCard].map(([id, pieces]) => {
        const row = load.get(id);
        const set = rows.get(row.set_id);
        return {
            ...sets.shapeCard(row, pieces),
            set: { id: set.id, name: set.name, official: set.official, lang: set.lang, code: set.source_id },
            shelf_ids: [...new Set(pieces.map((c) => c.shelf_id))], conditions: [...new Set(pieces.map((c) => c.condition).filter(Boolean))]
        };
    });
    // by name like a binder of single cards, equal names by set
    cards.sort((a, b) => (a.name_de || a.name).localeCompare(b.name_de || b.name, 'de') || a.set.name.localeCompare(b.set.name, 'de') || a.position - b.position);
    return { body: { cards, people: sets.peopleOf(ctx, shelfIds) } };
}

async function create(ctx, { body }) {
    const input = body || {};
    const shelfId = access.targetShelfId(ctx, input.shelf_id);
    const copy = {
        language: copies.readLanguage(input.language), condition: copies.readCondition(input.condition), count: 1,
        owner_user_id: input.owner_user_id === null ? null : access.resolveTargetUser(ctx, input.owner_user_id, shelfId)
    };
    const sourceId = typeof input.card === 'string' && input.card.length <= 80 ? input.card : '';
    if (!sourceId) throw notFound('Karte');
    const setId = await sets.storedSet(ctx, input.lang, input.set, sourceId);
    const find = () => ctx.db.prepare('SELECT * FROM cards WHERE set_id = ? AND source_id = ?').get(setId, sourceId);
    const card = find();
    if (!card) throw notFound('Karte');
    const items = ctx.db.transaction(() => [{ copy_id: copies.addPieces(ctx, shelfId, card.id, { ...copy, variant: values.defaultVariant(card) }), count: 1 }]);
    // the price right away; without an answer it follows at night
    if (card.checked_at === null) await store.refreshPrices(ctx, { cardId: card.id, limit: 1 });
    return { status: 201, body: { added: 1, items, card: sets.shapeCard(find(), sets.copiesOf(ctx, [shelfId], null, setId).filter((c) => c.card_id === card.id)) } };
}

module.exports = { list, create };
