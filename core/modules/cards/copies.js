// Copies of the module "Karten": equal ones are one row with a count.
//   GET    /cards/:id             ?shelf_id=: { card, set, copies, people }; loads price and details of a card that has none yet
//   POST   /cards/copies          { shelf_id?, language?, condition?, owner_user_id?, entries: [{ card_id, variant?, count? }] }
//                                 "+" and "Schnell eintragen": { added, items: [{ copy_id, count }] }
//   POST   /cards/copies/take     { items: [{ copy_id, count }] } takes them out again ("Rückgängig")
//   POST   /cards/:id/copies      one copy with every field ("Weiteres Exemplar")
//   PUT    /cards/copies/:id      the same fields, each optional
//   DELETE /cards/copies/:id      { copy }: the removed copy, which POST /cards/:id/copies takes back
const access = require('../../lib/access');
const { badRequest, msg, notFound } = require('../../errors');
const { isBlank, parsePrice, parseDate, parseCondition } = require('../../lib/validate');
const { isLanguageCode } = require('../../lib/language');
const { qstr } = require('../../lib/query');
const store = require('./store');
const values = require('./values');
const sets = require('./sets');

const MAX_COUNT = 999;
const MAX_ENTRIES = 500;
const NOTES_MAX = 2000;
const UPLOAD = /^\/uploads\/[A-Za-z0-9._-]{1,200}$/;

function readCount(raw, fallback = 1) {
    if (raw === undefined) return fallback;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > MAX_COUNT) throw badRequest(msg('Bitte eine Anzahl von 1 bis {max} angeben', { max: MAX_COUNT }), 'BAD_REQUEST', { field: 'count' });
    return n;
}

function readVariant(raw, card) {
    if (isBlank(raw)) return values.defaultVariant(card);
    if (!values.VARIANTS.includes(raw)) throw badRequest('Diese Variante gibt es nicht', 'BAD_REQUEST', { field: 'variant' });
    return raw;
}

function readLanguage(raw) {
    if (isBlank(raw)) return null;
    if (typeof raw !== 'string' || !isLanguageCode(raw)) throw badRequest('Unbekannte Sprache', 'BAD_REQUEST', { field: 'language' });
    return raw;
}

function readCondition(raw) {
    const condition = parseCondition(raw);
    if (condition.error) throw badRequest('Ungültiger Zustand', 'BAD_REQUEST', { field: 'condition' });
    return condition.value;
}

function readPrice(raw, field) {
    const price = parsePrice(raw);
    if (price.error) throw badRequest('Ungültiger Preis', 'BAD_REQUEST', { field });
    return price.value;
}

/** An own photo: a file of POST /upload, or null. */
function readPhoto(raw) {
    if (isBlank(raw)) return null;
    if (typeof raw !== 'string' || !UPLOAD.test(raw)) throw badRequest('Ungültiges Bild', 'BAD_REQUEST', { field: 'photo' });
    return raw;
}

function readNotes(raw) {
    const text = typeof raw === 'string' ? raw.trim() : '';
    if (text.length > NOTES_MAX) throw badRequest(msg('Die Notiz ist zu lang (höchstens {max} Zeichen)', { max: NOTES_MAX }), 'BAD_REQUEST', { field: 'notes' });
    return text || null;
}

/** The columns of a copy body; `copy` is the stored row (an update) or null (a new copy, everything has a default). */
function readFields(ctx, body, shelfId, card, copy) {
    const given = (name) => Object.prototype.hasOwnProperty.call(body, name);
    const set = {};
    if (given('count') || !copy) set.count = readCount(body.count);
    if (given('variant') || !copy) set.variant = readVariant(body.variant, card);
    if (given('language')) set.language = readLanguage(body.language);
    if (given('condition')) set.condition = readCondition(body.condition);
    if (given('owner_user_id')) {
        const same = copy && copy.owner_user_id !== null && Number(body.owner_user_id) === copy.owner_user_id;
        if (!same) set.owner_user_id = body.owner_user_id === null || body.owner_user_id === '' ? null : access.resolveTargetUser(ctx, body.owner_user_id, shelfId);
    } else if (!copy) set.owner_user_id = ctx.user.id;
    if (given('price')) set.price = readPrice(body.price, 'price');
    if (given('own_value')) set.own_value = readPrice(body.own_value, 'own_value');
    if (given('value_estimated')) set.value_estimated = body.value_estimated === true || body.value_estimated === 1 ? 1 : 0;
    if (given('purchase_date')) {
        const date = parseDate(body.purchase_date);
        if (date.error) throw badRequest('Ungültiges Datum (erwartet: JJJJ-MM-TT)', 'BAD_REQUEST', { field: 'purchase_date' });
        set.purchase_date = date.value;
    }
    if (given('grader')) set.grader = sets.line(body.grader, 30, 'Der Name der Prüffirma ist zu lang (höchstens 30 Zeichen)');
    if (given('grade')) set.grade = sets.line(body.grade, 20, 'Die Note ist zu lang (höchstens 20 Zeichen)');
    if (given('cert')) set.cert = sets.line(body.cert, 40, 'Die Zertifikatsnummer ist zu lang (höchstens 40 Zeichen)');
    if (given('photo')) set.photo = readPhoto(body.photo);
    if (given('notes')) set.notes = readNotes(body.notes);
    const after = (name, fallback = null) => (name in set ? set[name] : copy ? copy[name] : fallback);
    if (!after('grader')) Object.assign(set, { grade: null, cert: null });
    else if (!after('grade')) throw badRequest('Bitte die Note angeben', 'BAD_REQUEST', { field: 'grade' });
    // a certificate belongs to one piece
    if (after('grader') && after('cert') && after('count') > 1) throw badRequest('Eine Zertifikatsnummer gehört zu genau einer Karte', 'BAD_REQUEST', { field: 'count' });
    if (after('own_value') === null) set.value_estimated = 0;
    return set;
}

/** The card behind an id while `shelfId` may hold it: a catalog card, or an own card of that very shelf. */
function cardFor(ctx, rawId, shelfId) {
    const id = access.parseId(rawId);
    const card = id && ctx.db.prepare('SELECT * FROM cards WHERE id = ? AND (shelf_id IS NULL OR shelf_id = ?)').get(id, shelfId);
    if (!card) throw notFound('Karte');
    return card;
}

function insert(ctx, shelfId, cardId, set) {
    const now = store.nowIso(ctx);
    const row = { shelf_id: shelfId, card_id: cardId, ...set, created_at: now, updated_at: now };
    const info = ctx.db.prepare(`INSERT INTO card_copies (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`).run(...Object.values(row));
    return Number(info.lastInsertRowid);
}

const PLAIN = 'price IS NULL AND purchase_date IS NULL AND own_value IS NULL AND grader IS NULL AND photo IS NULL AND notes IS NULL';

/** The plain copy (no price, grade, photo or note of its own) that equal ones join, or undefined. */
const equalCopy = (ctx, shelfId, cardId, set) => ctx.db.prepare(`SELECT id, count FROM card_copies
    WHERE shelf_id = ? AND card_id = ? AND owner_user_id IS ? AND variant = ? AND language IS ? AND condition IS ? AND ${PLAIN} ORDER BY id LIMIT 1`)
    .get(shelfId, cardId, set.owner_user_id, set.variant, set.language, set.condition);

/** Adds `set.count` pieces: to the equal copy when there is one, else as a new one; answers the copy id. */
function addPieces(ctx, shelfId, cardId, set) {
    const same = equalCopy(ctx, shelfId, cardId, set);
    if (!same || same.count + set.count > MAX_COUNT) return insert(ctx, shelfId, cardId, set);
    ctx.db.prepare('UPDATE card_copies SET count = count + ?, updated_at = ? WHERE id = ?').run(set.count, store.nowIso(ctx), same.id);
    return same.id;
}

/**
 * A shelf that gets a card of a set the caller collects collects it from now on, too. A single card (singles.js) stays
 * one: nobody collects its set, or this shelf has the card already and still does not.
 */
function followSetOf(ctx, shelfId, card) {
    if (card.shelf_id !== null) return;
    const scope = access.inShelves('shelf_id', access.accessibleShelfIds(ctx));
    const collected = ctx.db.prepare(`SELECT 1 FROM card_shelf_sets WHERE set_id = ? AND ${scope.sql} LIMIT 1`).get(card.set_id, ...scope.params);
    if (!collected || ctx.db.prepare('SELECT 1 FROM card_copies WHERE shelf_id = ? AND card_id = ? LIMIT 1').get(shelfId, card.id)) return;
    sets.follow(ctx, shelfId, card.set_id);
}

function addMany(ctx, { body }) {
    const input = body || {};
    const shelfId = access.targetShelfId(ctx, input.shelf_id);
    const entries = Array.isArray(input.entries) ? input.entries : [];
    if (!entries.length) throw badRequest('Es ist keine Karte angegeben');
    if (entries.length > MAX_ENTRIES) throw badRequest(msg('Höchstens {max} Karten auf einmal', { max: MAX_ENTRIES }));
    const shared = {
        language: readLanguage(input.language), condition: readCondition(input.condition),
        owner_user_id: input.owner_user_id === null ? null : access.resolveTargetUser(ctx, input.owner_user_id, shelfId)
    };
    return ctx.db.transaction(() => {
        const items = [];
        let added = 0;
        for (const entry of entries) {
            const card = cardFor(ctx, entry && entry.card_id, shelfId);
            const count = readCount(entry.count);
            followSetOf(ctx, shelfId, card);
            items.push({ copy_id: addPieces(ctx, shelfId, card.id, { ...shared, variant: readVariant(entry.variant, card), count }), count });
            added += count;
        }
        return { status: 201, body: { added, items } };
    });
}

/** The copy behind an id after checking the caller's role in its shelf (404 for a copy of a foreign shelf). */
function loadCopy(ctx, rawId) {
    const id = access.parseId(rawId);
    const copy = id && ctx.db.prepare('SELECT * FROM card_copies WHERE id = ?').get(id);
    if (!copy || !access.shelfRole(ctx, copy.shelf_id)) throw notFound('Exemplar');
    access.requireShelf(ctx, copy.shelf_id, 'editor');
    return copy;
}

function take(ctx, { body }) {
    const items = body && Array.isArray(body.items) ? body.items.slice(0, MAX_ENTRIES) : [];
    return ctx.db.transaction(() => {
        let taken = 0;
        for (const item of items) {
            const id = access.parseId(item && item.copy_id);
            // somebody removed it meanwhile: nothing left to take out
            if (!id || !ctx.db.prepare('SELECT 1 FROM card_copies WHERE id = ?').get(id)) continue;
            const copy = loadCopy(ctx, id);
            const count = Math.min(copy.count, readCount(item.count));
            if (count === copy.count) ctx.db.prepare('DELETE FROM card_copies WHERE id = ?').run(id);
            else ctx.db.prepare('UPDATE card_copies SET count = count - ?, updated_at = ? WHERE id = ?').run(count, store.nowIso(ctx), id);
            taken += count;
        }
        return { body: { taken } };
    });
}

function shapeCopy(ctx, row, card, visible) {
    const see = row.owner_user_id === null || !visible || visible.has(Number(row.owner_user_id));
    return {
        id: row.id, card_id: row.card_id, shelf_id: row.shelf_id, shelf_name: row.shelf_name, count: row.count, variant: row.variant, language: row.language,
        condition: row.condition, owner_user_id: row.owner_user_id, owner_name: see ? row.owner_name : null, price: row.price, purchase_date: row.purchase_date,
        own_value: row.own_value, value_estimated: row.value_estimated === 1, grader: row.grader, grade: row.grade, cert: row.cert, photo: row.photo, notes: row.notes,
        value: values.pieceValue(card, row)
    };
}

function copyRows(ctx, card, shelfIds) {
    const scope = access.inShelves('k.shelf_id', shelfIds);
    const visible = access.visibleUserIds(ctx);
    return ctx.db.prepare(`SELECT k.*, u.username AS owner_name, s.name AS shelf_name FROM card_copies k
        JOIN shelves s ON s.id = k.shelf_id LEFT JOIN users u ON u.id = k.owner_user_id WHERE k.card_id = ? AND ${scope.sql} ORDER BY k.id`)
        .all(card.id, ...scope.params).map((row) => shapeCopy(ctx, row, card, visible));
}

const oneCopy = (ctx, copy) => copyRows(ctx, ctx.db.prepare('SELECT * FROM cards WHERE id = ?').get(copy.card_id), [copy.shelf_id]).find((c) => c.id === copy.id);

async function card(ctx, { params, query }) {
    const shelfIds = access.requestedShelfIds(ctx, qstr(query.shelf_id));
    const id = access.parseId(params.id);
    const find = () => id && sets.cardRows(ctx, shelfIds, 'c.id = ?', [id])[0];
    let row = find();
    if (!row) throw notFound('Karte');
    const set = sets.oneSet(ctx, shelfIds, row.set_id);
    if (!set) throw notFound('Karte');
    if (row.checked_at === null && row.source_id !== null) {
        await store.refreshPrices(ctx, { cardId: id, limit: 1 });
        row = find();
        if (!row) throw notFound('Karte');
    }
    const copies = sets.copiesOf(ctx, shelfIds, null, row.set_id).filter((c) => c.card_id === id);
    return { body: { card: sets.shapeCard(row, copies), set, copies: copyRows(ctx, row, shelfIds), people: sets.peopleOf(ctx, shelfIds) } };
}

function create(ctx, { params, body }) {
    const input = body || {};
    const shelfId = access.targetShelfId(ctx, input.shelf_id);
    const row = cardFor(ctx, params.id, shelfId);
    const set = { language: null, condition: null, ...readFields(ctx, input, shelfId, row, null) };
    const id = ctx.db.transaction(() => {
        followSetOf(ctx, shelfId, row);
        const plain = ['price', 'purchase_date', 'own_value', 'grader', 'photo', 'notes'].every((name) => (set[name] ?? null) === null);
        return plain ? addPieces(ctx, shelfId, row.id, set) : insert(ctx, shelfId, row.id, set);
    });
    return { status: 201, body: { copy: oneCopy(ctx, { id, card_id: row.id, shelf_id: shelfId }) } };
}

function update(ctx, { params, body }) {
    const copy = loadCopy(ctx, params.id);
    const row = ctx.db.prepare('SELECT * FROM cards WHERE id = ?').get(copy.card_id);
    const set = { ...readFields(ctx, body || {}, copy.shelf_id, row, copy), updated_at: store.nowIso(ctx) };
    ctx.db.prepare(`UPDATE card_copies SET ${Object.keys(set).map((name) => `${name} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(set), copy.id);
    return { body: { copy: oneCopy(ctx, copy) } };
}

function remove(ctx, { params }) {
    const copy = loadCopy(ctx, params.id);
    const removed = oneCopy(ctx, copy);
    ctx.db.prepare('DELETE FROM card_copies WHERE id = ?').run(copy.id);
    return { body: { success: true, copy: removed } };
}

/** A member left `shelfId`: their copies there go; answers them (every column), for the undo (module hook memberLeft). */
function memberLeft(ctx, shelfId, userId) {
    const rows = ctx.db.prepare('SELECT * FROM card_copies WHERE shelf_id = ? AND owner_user_id = ? ORDER BY id').all(shelfId, userId);
    if (rows.length) ctx.db.prepare('DELETE FROM card_copies WHERE shelf_id = ? AND owner_user_id = ?').run(shelfId, userId);
    return rows;
}

/** The undo of memberLeft: puts the copies back (same ids) while their card and owner still exist; answers how many. */
function memberBack(ctx, shelfId, rows) {
    if (!Array.isArray(rows) || !rows.length) return 0;
    const columns = new Set(ctx.db.prepare('PRAGMA table_info(card_copies)').all().map((c) => c.name));
    let restored = 0;
    for (const copy of rows) {
        if (copy.shelf_id !== shelfId || !ctx.db.prepare('SELECT 1 FROM cards WHERE id = ?').get(copy.card_id)) continue;
        if (!ctx.db.prepare('SELECT 1 FROM users WHERE id = ?').get(copy.owner_user_id)) continue;
        const fields = Object.keys(copy).filter((k) => columns.has(k));
        const info = ctx.db.prepare(`INSERT OR IGNORE INTO card_copies (${fields.join(', ')}) VALUES (${fields.map(() => '?').join(', ')})`).run(...fields.map((k) => copy[k]));
        restored += Number(info.changes || 0);
    }
    return restored;
}

module.exports = { card, readLanguage, readCondition, addPieces, addMany, take, create, update, remove, memberLeft, memberBack, readFields, readPhoto, insert, oneCopy };
