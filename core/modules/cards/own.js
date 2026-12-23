// Own cards of the module "Karten": a card of any game, or one the card database does not know (a new promo).
//   POST   /cards/own      { shelf_id?, set_id?, name, number?, rarity?, image?, copy? }: { card, copy }; without a set it
//                          lands in "Eigene Karten" of the shelf, `copy` (fields of POST /cards/:id/copies) enters it as owned
//   PUT    /cards/own/:id  { name?, number?, rarity?, image? }
//   DELETE /cards/own/:id  ?force=1: with copies only with force (409 CARDS_IN_SET)
const access = require('../../lib/access');
const { HttpError, badRequest, msg, notFound } = require('../../errors');
const { isBlank } = require('../../lib/validate');
const { qstr } = require('../../lib/query');
const store = require('./store');
const sets = require('./sets');
const copies = require('./copies');

function readFields(body, creating) {
    const given = (name) => Object.prototype.hasOwnProperty.call(body, name);
    const set = {};
    if (given('name') || creating) {
        set.name = sets.line(body.name, 150, 'Der Name der Karte ist zu lang (höchstens 150 Zeichen)');
        if (!set.name) throw badRequest('Bitte einen Namen für die Karte angeben', 'BAD_REQUEST', { field: 'name' });
    }
    if (given('number') || creating) set.number = sets.line(body.number, 20, 'Die Nummer ist zu lang (höchstens 20 Zeichen)');
    if (given('rarity')) set.rarity = sets.line(body.rarity, 60, 'Die Seltenheit ist zu lang (höchstens 60 Zeichen)');
    if (given('image')) set.image = copies.readPhoto(body.image);
    return set;
}

// own cards sort by their number behind the cards of the list, those without one last
const positionOf = (number) => {
    const n = parseInt(String(number || '').replace(/^\D+/, ''), 10);
    return 100000 + (Number.isInteger(n) ? Math.min(n, 99999) : 99999);
};

const shaped = (ctx, card) => sets.shapeCard(card, sets.copiesOf(ctx, [card.shelf_id], null, card.set_id).filter((c) => c.card_id === card.id));
const load = (ctx, id) => ctx.db.prepare('SELECT * FROM cards WHERE id = ?').get(id);

function create(ctx, { body }) {
    const input = body || {};
    const shelfId = access.targetShelfId(ctx, input.shelf_id);
    const fields = readFields(input, true);
    return ctx.db.transaction(() => {
        let setId;
        if (isBlank(input.set_id)) setId = sets.looseSet(ctx, shelfId);
        else {
            const row = sets.setRows(ctx, [shelfId], access.parseId(input.set_id) || -1)[0];
            if (!row) throw notFound('Set');
            setId = row.id;
        }
        const own = ctx.db.prepare('SELECT source FROM card_sets WHERE id = ?').get(setId).source === 'own';
        // behind the regular numbers of a set from the database, so its progress stays what the box says
        const row = { set_id: setId, shelf_id: shelfId, ...fields, position: positionOf(fields.number), extra: own ? 0 : 1, created_at: store.nowIso(ctx) };
        const info = ctx.db.prepare(`INSERT INTO cards (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`).run(...Object.values(row));
        const card = load(ctx, Number(info.lastInsertRowid));
        let copy = null;
        if (input.copy && typeof input.copy === 'object' && !Array.isArray(input.copy)) {
            const id = copies.insert(ctx, shelfId, card.id, copies.readFields(ctx, input.copy, shelfId, card, null));
            copy = copies.oneCopy(ctx, { id, card_id: card.id, shelf_id: shelfId });
        }
        return { status: 201, body: { card: shaped(ctx, card), copy } };
    });
}

/** The own card behind :id with the caller's role in its shelf checked. */
function loadOwn(ctx, rawId) {
    const id = access.parseId(rawId);
    const card = id && load(ctx, id);
    if (!card || card.shelf_id === null || !access.shelfRole(ctx, card.shelf_id)) throw notFound('Karte');
    access.requireShelf(ctx, card.shelf_id, 'editor');
    return card;
}

function update(ctx, { params, body }) {
    const card = loadOwn(ctx, params.id);
    const set = readFields(body || {}, false);
    if ('number' in set) set.position = positionOf(set.number);
    if (Object.keys(set).length) ctx.db.prepare(`UPDATE cards SET ${Object.keys(set).map((n) => `${n} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(set), card.id);
    return { body: { card: shaped(ctx, load(ctx, card.id)) } };
}

function remove(ctx, { params, query }) {
    const card = loadOwn(ctx, params.id);
    const count = ctx.db.prepare('SELECT COALESCE(sum(count), 0) AS n FROM card_copies WHERE card_id = ?').get(card.id).n;
    if (count && qstr(query.force) !== '1') throw new HttpError(409, msg('Von dieser Karte sind noch {count} Stück eingetragen', { count }), 'CARDS_IN_SET', { count });
    ctx.db.prepare('DELETE FROM cards WHERE id = ?').run(card.id);
    return { body: { success: true, copies: count } };
}

module.exports = { create, update, remove };
