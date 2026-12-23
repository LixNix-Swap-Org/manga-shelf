// Lent board games in the core's reminders and the clean-up when a member leaves, through the module hooks
// (core/modules/index.js), like the discs of "Filme & Serien" (core/modules/films/loans.js).
const access = require('../../lib/access');

const DAY = 86400000;
const addDays = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / DAY);
// an expansion opens its base game
const linkOf = (row) => `/?view=boardgames&game=${row.base_id || row.id}`;

function overdueRows(ctx, { day, period, shelfIds }) {
    const scope = access.inShelves('g.shelf_id', shelfIds);
    return ctx.db.prepare(`
        SELECT g.id, g.base_id, g.shelf_id, g.name, g.image, g.lent_to_user_id, g.lent_to_name, COALESCE(b.username, g.lent_to_name) AS lent_to, SUBSTR(g.lent_at, 1, 10) AS lent_at
        FROM board_games g LEFT JOIN users b ON b.id = g.lent_to_user_id
        WHERE (g.owner_user_id = ? OR g.owner_user_id IS NULL) AND (g.lent_to_user_id IS NOT NULL OR g.lent_to_name IS NOT NULL)
          AND g.lent_at IS NOT NULL AND julianday(?) - julianday(SUBSTR(g.lent_at, 1, 10)) >= ? AND ${scope.sql}
        ORDER BY g.name COLLATE NOCASE, g.id
    `).all(ctx.user.id, day, period, ...scope.params);
}

/** "Zu erledigen" entries of kind `lent`, one per game; `copies` (with the PUT that lends again) only where the caller edits. */
function todoLent(ctx, { day, period, shelfIds }) {
    const rows = overdueRows(ctx, { day, period, shelfIds });
    const editable = new Set(rows.length ? access.accessibleShelfIds(ctx, 'editor') : []);
    return rows.map((r) => {
        const entry = {
            kind: 'lent', module: 'boardgames', boardgame_id: r.id, title: r.name, cover_image: r.image, count: 1, volumes: [],
            lent_to: r.lent_to, lent_at: r.lent_at, days: daysBetween(r.lent_at, day), link: linkOf(r)
        };
        if (editable.has(r.shelf_id)) {
            const again = r.lent_to_user_id !== null ? { user_id: r.lent_to_user_id } : { name: r.lent_to_name };
            entry.copies = [{ copy_id: r.id, path: `/api/boardgames/${r.id}`, lent: Object.assign(again, { at: r.lent_at }) }];
        }
        return entry;
    });
}

/** The push reminder's overdue loans for board games (no volume numbers). */
function overdueLoans(ctx, { day, period, shelfIds }) {
    return overdueRows(ctx, { day, period, shelfIds }).map((r) => ({
        title: r.name, numbers: [], name: String(r.lent_to || '').trim(), days: daysBetween(r.lent_at, day), overdueOn: addDays(r.lent_at, period)
    }));
}

/** Board games of GET /copies/lent: lent out from `shelfIds`, and lent to the caller (no shelf name or link of a foreign shelf). */
function lentCopies(ctx, { shelfIds }) {
    const own = new Set(access.accessibleShelfIds(ctx));
    const visible = access.visibleUserIds(ctx);
    const see = (id) => id === null || !visible || visible.has(Number(id));
    const select = `
        SELECT g.id, g.base_id, g.shelf_id, g.name, s.name AS shelf_name, g.owner_user_id, o.username AS owner,
               g.lent_to_user_id, COALESCE(b.username, g.lent_to_name) AS lent_to, g.lent_at
        FROM board_games g JOIN shelves s ON s.id = g.shelf_id
        LEFT JOIN users o ON o.id = g.owner_user_id LEFT JOIN users b ON b.id = g.lent_to_user_id`;
    const order = 'ORDER BY g.lent_at, g.name COLLATE NOCASE, g.id';
    const shape = (r, mine) => ({
        copy_id: r.id, boardgame_id: r.id, title: r.name, shelf_name: mine ? r.shelf_name : null,
        owner: see(r.owner_user_id) ? r.owner ?? null : null, lent_to: see(r.lent_to_user_id) ? r.lent_to : null, lent_at: r.lent_at, link: mine ? linkOf(r) : null
    });
    const scope = access.inShelves('g.shelf_id', shelfIds);
    return {
        lent_out: ctx.db.prepare(`${select} WHERE (g.lent_to_user_id IS NOT NULL OR g.lent_to_name IS NOT NULL) AND ${scope.sql} ${order}`).all(...scope.params).map((r) => shape(r, true)),
        borrowed: ctx.db.prepare(`${select} WHERE g.lent_to_user_id = ? ${order}`).all(ctx.user.id).map((r) => shape(r, own.has(r.shelf_id)))
    };
}

/**
 * A member left `shelfId`: their games there go with their plays, as their manga copies do. An expansion of somebody else
 * below such a game stays and stands alone. Answers everything it took, for the undo.
 */
function memberLeft(ctx, shelfId, userId) {
    const mine = 'SELECT id FROM board_games WHERE shelf_id = ? AND owner_user_id = ?';
    const games = ctx.db.prepare('SELECT * FROM board_games WHERE shelf_id = ? AND owner_user_id = ? ORDER BY base_id IS NOT NULL, id').all(shelfId, userId);
    const plays = ctx.db.prepare(`SELECT * FROM board_game_plays WHERE game_id IN (${mine}) ORDER BY id`).all(shelfId, userId);
    const players = ctx.db.prepare(`SELECT p.* FROM board_game_players p JOIN board_game_plays y ON y.id = p.play_id WHERE y.game_id IN (${mine}) ORDER BY p.play_id, p.position`).all(shelfId, userId);
    if (!games.length) return null;
    const others = ctx.db.prepare(`SELECT * FROM board_games WHERE base_id IN (${mine}) AND owner_user_id IS NOT ? ORDER BY id`).all(shelfId, userId, userId);
    // an expansion somebody only wishes for means nothing without its game and goes along
    const gone = others.filter((g) => g.wished);
    const kept = others.filter((g) => !g.wished).map((g) => ({ id: g.id, base_id: g.base_id }));
    for (const k of kept) ctx.db.prepare('UPDATE board_games SET base_id = NULL WHERE id = ?').run(k.id);
    ctx.db.prepare('DELETE FROM board_games WHERE shelf_id = ? AND owner_user_id = ?').run(shelfId, userId);
    return { games: [...games, ...gone], plays, players, kept };
}

/** The undo of memberLeft: puts games, plays and players back (same ids); answers how many games. */
function memberBack(ctx, shelfId, saved) {
    if (!saved || !Array.isArray(saved.games)) return 0;
    const put = (table, row) => {
        const columns = new Set(ctx.db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
        const fields = Object.keys(row).filter((k) => columns.has(k));
        return Number(ctx.db.prepare(`INSERT OR IGNORE INTO ${table} (${fields.join(', ')}) VALUES (${fields.map(() => '?').join(', ')})`).run(...fields.map((k) => row[k])).changes || 0);
    };
    const user = (id) => (id !== null && ctx.db.prepare('SELECT 1 FROM users WHERE id = ?').get(id) ? id : null);
    const game = (id) => ctx.db.prepare('SELECT 1 FROM board_games WHERE id = ? AND shelf_id = ?').get(id, shelfId);
    let restored = 0;
    for (const row of saved.games) {
        if (row.shelf_id !== shelfId || (row.base_id !== null && !game(row.base_id))) continue;
        restored += put('board_games', { ...row, owner_user_id: user(row.owner_user_id), lent_to_user_id: user(row.lent_to_user_id) });
    }
    for (const row of saved.plays || []) if (game(row.game_id)) put('board_game_plays', { ...row, created_by: user(row.created_by) });
    for (const row of saved.players || []) {
        if (ctx.db.prepare('SELECT 1 FROM board_game_plays WHERE id = ?').get(row.play_id)) put('board_game_players', { ...row, user_id: user(row.user_id) });
    }
    for (const k of saved.kept || []) if (game(k.base_id)) ctx.db.prepare('UPDATE board_games SET base_id = ? WHERE id = ? AND base_id IS NULL').run(k.base_id, k.id);
    return restored;
}

module.exports = { todoLent, overdueLoans, lentCopies, memberLeft, memberBack };
