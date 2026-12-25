// Games of the module "Brettspiele". An expansion is a game with a `base_id`; it hangs below its base game and has no plays.
//   GET    /boardgames       ?shelf_id=: { today, year, games, totals, guests }; every base game with its expansions
//   GET    /boardgames/:id   { today, game, plays, wins, together }
//   POST   /boardgames       { name, shelf_id?, base_id?, image?, min_players?, max_players?, min_minutes?, max_minutes?, min_age?,
//                              coop?, wished?, owner_user_id?, notes?, lent?, bgg_id?, bgdb_slug?, ean? }: { game }
//   PUT    /boardgames/:id   the same fields, each optional: { game }
//   DELETE /boardgames/:id   ?force=1: with expansions or plays only with force (409 BOARDGAME_IN_USE)
const access = require('../../lib/access');
const { HttpError, badRequest, msg, notFound } = require('../../errors');
const { isBlank } = require('../../lib/validate');
const { qstr } = require('../../lib/query');
const { zonedToday } = require('../../radar');
const { readLending } = require('../../handlers/copies');
const lendRecent = require('../../lib/lendRecent');

const NAME_MAX = 150;
const NOTES_MAX = 2000;
const GUESTS = 8;
const UPLOAD = /^\/uploads\/[A-Za-z0-9._-]{1,200}$/;

const nowIso = (ctx) => new Date(ctx.now()).toISOString();

/** Today in the app's time zone, YYYY-MM-DD. */
function todayOf(ctx) {
    const d = zonedToday(ctx.now(), ctx.config.appTimeZone);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function readName(raw) {
    const name = typeof raw === 'string' || typeof raw === 'number' ? String(raw).trim() : '';
    if (!name) throw badRequest('Bitte einen Namen für das Spiel angeben', 'BAD_REQUEST', { field: 'name' });
    if ([...name].some((ch) => ch.charCodeAt(0) < 32)) throw badRequest('Ungültiger Name', 'BAD_REQUEST', { field: 'name' });
    if (name.length > NAME_MAX) throw badRequest(msg('Name zu lang (maximal {max} Zeichen)', { max: NAME_MAX }), 'BAD_REQUEST', { field: 'name' });
    return name;
}

function readNotes(raw) {
    const text = typeof raw === 'string' ? raw.trim() : '';
    if (text.length > NOTES_MAX) throw badRequest(msg('Die Notiz ist zu lang (höchstens {max} Zeichen)', { max: NOTES_MAX }), 'BAD_REQUEST', { field: 'notes' });
    return text || null;
}

function readNumber(raw, min, max, field) {
    if (isBlank(raw)) return null;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < min || n > max) throw badRequest(msg('Bitte eine Zahl von {min} bis {max} angeben', { min, max }), 'BAD_REQUEST', { field });
    return n;
}

function readImage(raw) {
    if (isBlank(raw)) return null;
    if (typeof raw !== 'string' || !UPLOAD.test(raw)) throw badRequest('Ungültiges Bild', 'BAD_REQUEST', { field: 'image' });
    return raw;
}

const flag = (value) => (value === true || value === 1 || value === '1' ? 1 : 0);
const RANGES = { min_players: [1, 99], max_players: [1, 99], min_minutes: [1, 6000], max_minutes: [1, 6000], min_age: [0, 99] };

/** The base game an expansion hangs below: a game of the same shelf that is no expansion itself. */
function readBase(ctx, raw, shelfId, game) {
    if (isBlank(raw)) return null;
    const id = access.parseId(raw);
    const base = id && ctx.db.prepare('SELECT id, base_id FROM board_games WHERE id = ? AND shelf_id = ?').get(id, shelfId);
    if (!base || (game && base.id === game.id)) throw notFound('Spiel');
    if (base.base_id !== null) throw badRequest('Eine Erweiterung gehört zu einem Grundspiel, nicht zu einer anderen Erweiterung', 'BAD_REQUEST', { field: 'base_id' });
    if (game && game.base_id === null && inUse(ctx, game.id).any) {
        throw badRequest('Ein Spiel mit eigenen Partien oder Erweiterungen kann keine Erweiterung werden', 'BAD_REQUEST', { field: 'base_id' });
    }
    return base.id;
}

function inUse(ctx, id) {
    const plays = ctx.db.prepare('SELECT count(*) AS n FROM board_game_plays WHERE game_id = ?').get(id).n;
    const expansions = ctx.db.prepare('SELECT count(*) AS n FROM board_games WHERE base_id = ?').get(id).n;
    return { plays, expansions, any: plays + expansions > 0 };
}

/** The columns of a body; `game` is the stored row (an update) or null (a new game). */
function readFields(ctx, body, shelfId, game) {
    const given = (name) => Object.prototype.hasOwnProperty.call(body, name);
    const set = {};
    if (given('name') || !game) set.name = readName(body.name);
    if (given('base_id')) set.base_id = readBase(ctx, body.base_id, shelfId, game);
    if (given('image')) set.image = readImage(body.image);
    for (const [name, [min, max]] of Object.entries(RANGES)) if (given(name)) set[name] = readNumber(body[name], min, max, name);
    if (given('coop')) set.coop = flag(body.coop);
    if (given('wished')) set.wished = flag(body.wished);
    if (given('notes')) set.notes = readNotes(body.notes);
    if (given('bgg_id')) set.bgg_id = readNumber(body.bgg_id, 1, 2147483647, 'bgg_id');
    if (given('bgdb_slug')) {
        const slug = isBlank(body.bgdb_slug) ? null : String(body.bgdb_slug);
        if (slug !== null && !/^[a-z0-9-]{1,200}$/.test(slug)) throw badRequest('Ungültige Angabe', 'BAD_REQUEST', { field: 'bgdb_slug' });
        set.bgdb_slug = slug;
    }
    if (given('ean')) {
        const ean = isBlank(body.ean) ? null : String(body.ean).replace(/[\s-]/g, '');
        if (ean !== null && !/^\d{8,14}$/.test(ean)) throw badRequest('Ungültige EAN (8 bis 14 Ziffern)', 'BAD_REQUEST', { field: 'ean' });
        set.ean = ean;
    }
    const after = (name) => (name in set ? set[name] : game ? game[name] : null);
    if (after('min_players') !== null && after('max_players') !== null && after('min_players') > after('max_players')) {
        throw badRequest('Bei den Personen ist „von“ größer als „bis“', 'BAD_REQUEST', { field: 'max_players' });
    }
    if (after('min_minutes') !== null && after('max_minutes') !== null && after('min_minutes') > after('max_minutes')) {
        throw badRequest('Bei den Minuten ist „von“ größer als „bis“', 'BAD_REQUEST', { field: 'max_minutes' });
    }
    if (given('owner_user_id')) {
        const same = game && game.owner_user_id !== null && Number(body.owner_user_id) === game.owner_user_id;
        if (!same) set.owner_user_id = isBlank(body.owner_user_id) ? null : access.resolveTargetUser(ctx, body.owner_user_id, shelfId);
    } else if (!game) set.owner_user_id = ctx.user.id;
    const owner = after('owner_user_id');
    if (given('lent')) Object.assign(set, readLending(ctx, body.lent, owner, { currentLentUserId: game ? game.lent_to_user_id : null }));
    else if (game && owner !== null && game.lent_to_user_id === owner) {
        throw badRequest('Ein Exemplar kann nicht an seinen Besitzer verliehen werden', 'BAD_REQUEST', { field: 'owner_user_id' });
    }
    // only an expansion can be wished for, and what is wished for is not there to be lent
    if (after('base_id') === null) set.wished = 0;
    if (after('wished')) Object.assign(set, { lent_to_user_id: null, lent_to_name: null, lent_at: null });
    return set;
}

const SELECT = `
    SELECT g.*, s.name AS shelf_name, o.username AS owner_name, COALESCE(b.username, g.lent_to_name) AS lent_to,
           p.plays, p.year_plays, p.last_played
    FROM board_games g
    JOIN shelves s ON s.id = g.shelf_id
    LEFT JOIN users o ON o.id = g.owner_user_id
    LEFT JOIN users b ON b.id = g.lent_to_user_id
    LEFT JOIN (SELECT game_id, count(*) AS plays, sum(CASE WHEN played_on >= ? THEN 1 ELSE 0 END) AS year_plays, max(played_on) AS last_played
        FROM board_game_plays GROUP BY game_id) p ON p.game_id = g.id`;

function shape(row, visible) {
    const see = (id) => id === null || !visible || visible.has(Number(id));
    return {
        id: row.id, shelf_id: row.shelf_id, shelf_name: row.shelf_name, base_id: row.base_id, name: row.name, image: row.image,
        min_players: row.min_players, max_players: row.max_players, min_minutes: row.min_minutes, max_minutes: row.max_minutes, min_age: row.min_age,
        coop: row.coop === 1, wished: row.wished === 1, notes: row.notes,
        owner_user_id: row.owner_user_id, owner_name: see(row.owner_user_id) ? row.owner_name : null,
        lent: row.lent_to_user_id !== null || row.lent_to_name !== null,
        lent_to_user_id: row.lent_to_user_id, lent_to: see(row.lent_to_user_id) ? row.lent_to : null, lent_at: row.lent_at,
        bgg_id: row.bgg_id, bgdb_slug: row.bgdb_slug, ean: row.ean,
        plays: row.plays || 0, year_plays: row.year_plays || 0, last_played: row.last_played || null, created_at: row.created_at, updated_at: row.updated_at
    };
}

/** The base games of `shelfIds` by name, each with its `expansions` ([] for none). */
function gamesOf(ctx, shelfIds, id = null) {
    const scope = access.inShelves('g.shelf_id', shelfIds);
    const rows = ctx.db.prepare(`${SELECT} WHERE ${scope.sql}${id ? ' AND (g.id = ? OR g.base_id = ?)' : ''} ORDER BY g.name COLLATE NOCASE, g.id`)
        .all(`${todayOf(ctx).slice(0, 4)}-01-01`, ...scope.params, ...(id ? [id, id] : []));
    const visible = access.visibleUserIds(ctx);
    const games = rows.map((row) => shape(row, visible));
    const byId = new Map(games.map((g) => [g.id, g]));
    for (const g of games) if (g.base_id === null) g.expansions = [];
    for (const g of games) if (g.base_id !== null && byId.has(g.base_id)) byId.get(g.base_id).expansions.push(g);
    return games;
}

/** One game as the views show it: a base game with its expansions, or a single expansion. */
const oneGame = (ctx, row) => gamesOf(ctx, [row.shelf_id], row.id).find((g) => g.id === row.id);

/** The names without an account of the latest plays, each once. */
function guestsOf(ctx, shelfIds) {
    const scope = access.inShelves('y.shelf_id', shelfIds);
    return ctx.db.prepare(`SELECT p.name FROM board_game_players p JOIN board_game_plays y ON y.id = p.play_id
        WHERE p.user_id IS NULL AND ${scope.sql} GROUP BY lower(p.name) ORDER BY max(y.played_on) DESC, max(y.id) DESC LIMIT ?`).all(...scope.params, GUESTS).map((r) => r.name);
}

function list(ctx, { query }) {
    const shelfIds = access.requestedShelfIds(ctx, qstr(query.shelf_id));
    const all = gamesOf(ctx, shelfIds);
    const games = all.filter((g) => g.base_id === null);
    const today = todayOf(ctx);
    return {
        body: {
            today, year: Number(today.slice(0, 4)), games, guests: guestsOf(ctx, shelfIds),
            totals: {
                games: games.length, expansions: all.filter((g) => g.base_id !== null && !g.wished).length,
                year_plays: games.reduce((sum, g) => sum + g.year_plays, 0), plays: games.reduce((sum, g) => sum + g.plays, 0)
            }
        }
    };
}

/** The game behind an id after checking the caller's role in its shelf (404 for a game of a foreign shelf). */
function loadGame(ctx, rawId, minRole = 'viewer') {
    const id = access.parseId(rawId);
    const game = id && ctx.db.prepare('SELECT * FROM board_games WHERE id = ?').get(id);
    if (!game || !access.shelfRole(ctx, game.shelf_id)) throw notFound('Spiel');
    access.requireShelf(ctx, game.shelf_id, minRole);
    return game;
}

function one(ctx, { params }) {
    const row = loadGame(ctx, params.id);
    const { playsOf, winsOf } = require('./plays');
    const plays = playsOf(ctx, row.id);
    return { body: { today: todayOf(ctx), game: oneGame(ctx, row), plays, ...winsOf(plays) } };
}

function create(ctx, { body }) {
    const input = body || {};
    const shelfId = access.targetShelfId(ctx, input.shelf_id);
    const set = readFields(ctx, input, shelfId, null);
    const now = nowIso(ctx);
    const row = { shelf_id: shelfId, ...set, created_at: now, updated_at: now };
    const id = ctx.db.transaction(() => {
        const info = ctx.db.prepare(`INSERT INTO board_games (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`).run(...Object.values(row));
        lendRecent.rememberLending(ctx, ctx.user.id, set);
        return Number(info.lastInsertRowid);
    });
    return { status: 201, body: { game: oneGame(ctx, { id, shelf_id: shelfId }) } };
}

function update(ctx, { params, body }) {
    const game = loadGame(ctx, params.id, 'editor');
    const set = { ...readFields(ctx, body || {}, game.shelf_id, game), updated_at: nowIso(ctx) };
    ctx.db.transaction(() => {
        ctx.db.prepare(`UPDATE board_games SET ${Object.keys(set).map((name) => `${name} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(set), game.id);
        lendRecent.rememberLending(ctx, ctx.user.id, set);
    });
    return { body: { game: oneGame(ctx, game) } };
}

function remove(ctx, { params, query }) {
    const game = loadGame(ctx, params.id, 'editor');
    const { plays, expansions, any } = inUse(ctx, game.id);
    if (any && qstr(query.force) !== '1') throw new HttpError(409, 'Zu diesem Spiel gibt es noch Partien oder Erweiterungen', 'BOARDGAME_IN_USE', { plays, expansions });
    ctx.db.prepare('DELETE FROM board_games WHERE id = ?').run(game.id);
    return { body: { success: true, plays, expansions } };
}

module.exports = { list, one, create, update, remove, loadGame, readNotes, nowIso, todayOf };
