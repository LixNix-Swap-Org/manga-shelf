// Franchises of the module "Filme & Serien": an ordered list of entries (films, shows, anime, specials), shared by every
// account like the entries themselves. Two orders: by release and by story ("Chronologisch").
//   GET    /films/franchises       { items: [{ id, name, description, default_order, items: [...] }] }
//   POST   /films/franchises       { name, description?, default_order?, items?, chronological? }
//   PUT    /films/franchises/:id   the same fields, each optional; items = [{ anime_id, entry_kind? }] in release order,
//                                  chronological = the same anime ids in story order (default: the release order)
//   DELETE /films/franchises/:id
const access = require('../../lib/access');
const { badRequest, notFound } = require('../../errors');
const { isBlank } = require('../../lib/validate');

const ORDERS = ['release', 'chronological'];
const ENTRY_KINDS = ['main', 'movie', 'special', 'spinoff'];
const NAME_MAX = 120;
const DESCRIPTION_MAX = 2000;
const ITEMS_MAX = 200;

const nowIso = (ctx) => new Date(ctx.now()).toISOString();

function readName(value) {
    const name = typeof value === 'string' ? value.trim() : '';
    if (!name || name.length > NAME_MAX) throw badRequest('Bitte einen Namen angeben (höchstens 120 Zeichen)', 'FRANCHISE_NAME');
    return name;
}

function readItems(ctx, items, chronological) {
    if (!Array.isArray(items) || items.length > ITEMS_MAX) throw badRequest('Ungültige Liste der Titel', 'FRANCHISE_ITEMS');
    const list = items.map((item) => {
        const id = access.parseId(item && item.anime_id);
        const kind = item && item.entry_kind !== undefined ? item.entry_kind : 'main';
        if (!id || !ENTRY_KINDS.includes(kind)) throw badRequest('Ungültige Liste der Titel', 'FRANCHISE_ITEMS');
        return { anime_id: id, entry_kind: kind };
    });
    const ids = list.map((item) => item.anime_id);
    if (new Set(ids).size !== ids.length) throw badRequest('Ein Titel steht doppelt in der Liste', 'FRANCHISE_ITEMS');
    for (const id of ids) if (!ctx.db.prepare('SELECT 1 FROM animes WHERE id = ?').get(id)) throw notFound('Titel');
    let story = ids;
    if (chronological !== undefined && chronological !== null) {
        story = Array.isArray(chronological) ? chronological.map((raw) => access.parseId(raw)) : [];
        if (story.length !== ids.length || [...story].sort((a, b) => a - b).join() !== [...ids].sort((a, b) => a - b).join()) {
            throw badRequest('Die chronologische Reihenfolge muss dieselben Titel enthalten', 'FRANCHISE_ITEMS');
        }
    }
    return list.map((item, index) => ({ ...item, release_order: index + 1, chronological_order: story.indexOf(item.anime_id) + 1 }));
}

function writeItems(ctx, franchiseId, items) {
    ctx.db.prepare('DELETE FROM franchise_items WHERE franchise_id = ?').run(franchiseId);
    const insert = ctx.db.prepare('INSERT INTO franchise_items (franchise_id, anime_id, release_order, chronological_order, entry_kind) VALUES (?, ?, ?, ?, ?)');
    for (const item of items) insert.run(franchiseId, item.anime_id, item.release_order, item.chronological_order, item.entry_kind);
}

function itemsOf(ctx, franchiseId) {
    return ctx.db.prepare(`
        SELECT i.anime_id, i.release_order, i.chronological_order, i.entry_kind, a.title, a.title_de, a.kind, a.cover_image, a.season_year,
               a.duration, a.episodes, p.status AS my_status
        FROM franchise_items i JOIN animes a ON a.id = i.anime_id
        LEFT JOIN anime_progress p ON p.anime_id = i.anime_id AND p.user_id = ?
        WHERE i.franchise_id = ? ORDER BY i.release_order
    `).all(ctx.user.id, franchiseId).map((row) => ({
        anime_id: row.anime_id, title: row.title_de || row.title, kind: row.kind, cover_image: row.cover_image, season_year: row.season_year,
        duration: row.duration, episodes: row.episodes, release_order: row.release_order, chronological_order: row.chronological_order,
        entry_kind: row.entry_kind, my_status: row.my_status || null
    }));
}

function one(ctx, id) {
    const row = ctx.db.prepare('SELECT id, name, description, default_order, created_at, updated_at FROM franchises WHERE id = ?').get(id);
    return row ? { ...row, items: itemsOf(ctx, row.id) } : null;
}

function list(ctx) {
    const ids = ctx.db.prepare('SELECT id FROM franchises ORDER BY name COLLATE NOCASE, id').all().map((r) => r.id);
    return { body: { items: ids.map((id) => one(ctx, id)) } };
}

function readCommon(body, set) {
    if (Object.prototype.hasOwnProperty.call(body, 'description')) {
        const text = isBlank(body.description) ? null : String(body.description).trim();
        if (text && text.length > DESCRIPTION_MAX) throw badRequest('Beschreibung zu lang', 'BAD_REQUEST');
        set.description = text;
    }
    if (body.default_order !== undefined) {
        if (!ORDERS.includes(body.default_order)) throw badRequest('Ungültige Reihenfolge', 'BAD_REQUEST');
        set.default_order = body.default_order;
    }
    return set;
}

function create(ctx, { body }) {
    const input = body || {};
    const set = readCommon(input, { name: readName(input.name) });
    const items = input.items !== undefined ? readItems(ctx, input.items, input.chronological) : [];
    const now = nowIso(ctx);
    const id = ctx.db.transaction(() => {
        const columns = [...Object.keys(set), 'created_by', 'created_at', 'updated_at'];
        const info = ctx.db.prepare(`INSERT INTO franchises (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
            .run(...Object.values(set), ctx.user.id, now, now);
        const newId = Number(info.lastInsertRowid);
        writeItems(ctx, newId, items);
        return newId;
    });
    return { status: 201, body: { franchise: one(ctx, id) } };
}

function load(ctx, rawId) {
    const id = access.parseId(rawId);
    const row = id && ctx.db.prepare('SELECT id FROM franchises WHERE id = ?').get(id);
    if (!row) throw notFound('Franchise');
    return row.id;
}

function update(ctx, { params, body }) {
    const id = load(ctx, params.id);
    const input = body || {};
    const set = readCommon(input, {});
    if (input.name !== undefined) set.name = readName(input.name);
    const items = input.items !== undefined ? readItems(ctx, input.items, input.chronological) : null;
    ctx.db.transaction(() => {
        set.updated_at = nowIso(ctx);
        ctx.db.prepare(`UPDATE franchises SET ${Object.keys(set).map((name) => `${name} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(set), id);
        if (items) writeItems(ctx, id, items);
    });
    return { body: { franchise: one(ctx, id) } };
}

function remove(ctx, { params }) {
    const id = load(ctx, params.id);
    ctx.db.prepare('DELETE FROM franchises WHERE id = ?').run(id);
    return { body: { success: true } };
}

module.exports = { list, create, update, remove, ORDERS, ENTRY_KINDS };
