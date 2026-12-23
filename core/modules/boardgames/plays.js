// Plays of the module "Brettspiele": who played a game when, with points and winners.
//   POST   /boardgames/:id/plays  { played_on?, minutes?, mode: 'versus' | 'together', won?, notes?,
//                                   players: [{ user_id } | { name }, each with score?, winner?] }: { play }
//   PUT    /boardgames/plays/:id  the same body, replaces the play: { play }
//   DELETE /boardgames/plays/:id  { play }: the removed play, which POST /boardgames/:id/plays takes back
// "together" is everybody against the game: the play itself is won or lost and nobody wins alone.
const access = require('../../lib/access');
const { badRequest, msg, notFound } = require('../../errors');
const { isBlank, parseDate } = require('../../lib/validate');
const games = require('./games');

const MODES = ['versus', 'together'];
const MAX_PLAYERS = 30;
const PLAYER_NAME_MAX = 64;
const SCORE_MAX = 1000000;

function readScore(raw) {
    if (isBlank(raw)) return null;
    const text = String(raw).replace(/\s/g, '');
    // points have two decimals at most, so three digits behind a dot or comma are thousands: "1.200", "1,200", "1.200,5"
    const grouped = typeof raw === 'number' ? null : text.match(/^([+-]?[1-9]\d{0,2}(?:\.\d{3})+)(?:,(\d{1,2}))?$|^([+-]?[1-9]\d{0,2}(?:,\d{3})+)(?:\.(\d{1,2}))?$/);
    const n = grouped
        ? Number(`${(grouped[1] || grouped[3]).replace(/[.,]/g, '')}.${grouped[2] || grouped[4] || 0}`)
        : typeof raw === 'number' ? raw : Number(text.replace(',', '.'));
    if (!Number.isFinite(n) || Math.abs(n) > SCORE_MAX) throw badRequest('Ungültige Punktzahl', 'BAD_REQUEST', { field: 'score' });
    return Math.round(n * 100) / 100;
}

/** The players of a body; an account has to be a member of the shelf, or to stand in the stored play already (`known`). */
function readPlayers(ctx, raw, shelfId, mode, known) {
    const list = Array.isArray(raw) ? raw : [];
    if (!list.length) throw badRequest('Bitte mindestens eine Person angeben', 'BAD_REQUEST', { field: 'players' });
    if (list.length > MAX_PLAYERS) throw badRequest(msg('Höchstens {max} Personen', { max: MAX_PLAYERS }), 'BAD_REQUEST', { field: 'players' });
    const seen = new Set();
    return list.map((entry) => {
        const input = entry && typeof entry === 'object' ? entry : {};
        const player = { user_id: null, name: '', score: readScore(input.score), winner: mode === 'versus' && (input.winner === true || input.winner === 1) ? 1 : 0 };
        if (!isBlank(input.user_id)) {
            const id = access.parseId(input.user_id);
            const user = id && ctx.db.prepare(`SELECT u.id, u.username FROM users u
                JOIN shelf_members m ON m.user_id = u.id AND m.shelf_id = ? WHERE u.id = ?`).get(shelfId, id);
            const before = !user && id && known.get(id);
            if (!user && !before) throw badRequest('Unbekanntes Konto', 'BAD_REQUEST', { field: 'players' });
            Object.assign(player, { user_id: id, name: user ? user.username : before });
        } else {
            player.name = typeof input.name === 'string' ? input.name.trim() : '';
            if (!player.name || [...player.name].some((ch) => ch.charCodeAt(0) < 32)) throw badRequest('Ungültiger Name', 'BAD_REQUEST', { field: 'players' });
            if (player.name.length > PLAYER_NAME_MAX) throw badRequest(msg('Name zu lang (maximal {max} Zeichen)', { max: PLAYER_NAME_MAX }), 'BAD_REQUEST', { field: 'players' });
        }
        const key = player.user_id ? `u${player.user_id}` : `n${player.name.toLowerCase()}`;
        if (seen.has(key)) throw badRequest(msg('{name} steht doppelt in der Partie', { name: player.name }), 'BAD_REQUEST', { field: 'players' });
        seen.add(key);
        return player;
    });
}

function readPlay(ctx, body, shelfId, known = new Map()) {
    const today = games.todayOf(ctx);
    const date = parseDate(body.played_on);
    if (date.error) throw badRequest('Ungültiges Datum (erwartet: JJJJ-MM-TT)', 'BAD_REQUEST', { field: 'played_on' });
    if (date.value && date.value > today) throw badRequest('Das Datum der Partie liegt in der Zukunft', 'BAD_REQUEST', { field: 'played_on' });
    const mode = isBlank(body.mode) ? 'versus' : body.mode;
    if (!MODES.includes(mode)) throw badRequest('Ungültige Angabe', 'BAD_REQUEST', { field: 'mode' });
    const minutes = isBlank(body.minutes) ? null : Number(body.minutes);
    if (minutes !== null && !(Number.isInteger(minutes) && minutes >= 1 && minutes <= 6000)) {
        throw badRequest(msg('Bitte eine Zahl von {min} bis {max} angeben', { min: 1, max: 6000 }), 'BAD_REQUEST', { field: 'minutes' });
    }
    const won = mode !== 'together' || isBlank(body.won) ? null : body.won === true || body.won === 1 ? 1 : 0;
    return { fields: { played_on: date.value || today, minutes, mode, won, notes: games.readNotes(body.notes) }, players: readPlayers(ctx, body.players, shelfId, mode, known) };
}

function savePlayers(ctx, playId, players) {
    ctx.db.prepare('DELETE FROM board_game_players WHERE play_id = ?').run(playId);
    const insert = ctx.db.prepare('INSERT INTO board_game_players (play_id, position, user_id, name, score, winner) VALUES (?, ?, ?, ?, ?, ?)');
    players.forEach((p, i) => insert.run(playId, i, p.user_id, p.name, p.score, p.winner));
}

/** The plays of a game, newest first, or the one with `playId`. */
function playsOf(ctx, gameId, playId = null) {
    const rows = ctx.db.prepare(`SELECT * FROM board_game_plays WHERE game_id = ?${playId ? ' AND id = ?' : ''} ORDER BY played_on DESC, id DESC`).all(gameId, ...(playId ? [playId] : []));
    const visible = access.visibleUserIds(ctx);
    const byPlay = new Map(rows.map((r) => [r.id, []]));
    const players = ctx.db.prepare(`SELECT p.*, COALESCE(u.username, p.name) AS shown FROM board_game_players p JOIN board_game_plays y ON y.id = p.play_id
        LEFT JOIN users u ON u.id = p.user_id WHERE y.game_id = ?${playId ? ' AND y.id = ?' : ''} ORDER BY p.play_id, p.position`).all(gameId, ...(playId ? [playId] : []));
    for (const p of players) {
        const see = p.user_id === null || !visible || visible.has(Number(p.user_id));
        byPlay.get(p.play_id).push({ user_id: p.user_id, name: see ? p.shown : null, score: p.score, winner: p.winner === 1 });
    }
    return rows.map((r) => ({
        id: r.id, game_id: r.game_id, played_on: r.played_on, minutes: r.minutes, mode: r.mode, won: r.won === null ? null : r.won === 1, notes: r.notes, players: byPlay.get(r.id)
    }));
}

/** Who wins: { wins: [{ user_id, name, wins, plays }] most wins first, together: { plays, won } }. */
function winsOf(plays) {
    const people = new Map();
    const together = { plays: 0, won: 0 };
    for (const play of plays) {
        if (play.mode === 'together') {
            together.plays += 1;
            if (play.won) together.won += 1;
            continue;
        }
        // a play without a winner says nothing about who wins
        if (!play.players.some((p) => p.winner)) continue;
        for (const p of play.players) {
            const key = p.user_id ? `u${p.user_id}` : `n${String(p.name).toLowerCase()}`;
            const row = people.get(key) || { user_id: p.user_id, name: p.name, wins: 0, plays: 0 };
            row.plays += 1;
            if (p.winner) row.wins += 1;
            people.set(key, row);
        }
    }
    const wins = [...people.values()].sort((a, b) => b.wins - a.wins || a.plays - b.plays || String(a.name).localeCompare(String(b.name)));
    return { wins, together };
}

function create(ctx, { params, body }) {
    const game = games.loadGame(ctx, params.id, 'editor');
    if (game.base_id !== null) throw badRequest('Partien gehören zum Grundspiel, nicht zur Erweiterung');
    const { fields, players } = readPlay(ctx, body || {}, game.shelf_id);
    const now = games.nowIso(ctx);
    const row = { shelf_id: game.shelf_id, game_id: game.id, ...fields, created_by: ctx.user.id, created_at: now, updated_at: now };
    const id = ctx.db.transaction(() => {
        const info = ctx.db.prepare(`INSERT INTO board_game_plays (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`).run(...Object.values(row));
        savePlayers(ctx, Number(info.lastInsertRowid), players);
        return Number(info.lastInsertRowid);
    });
    return { status: 201, body: { play: playsOf(ctx, game.id, id)[0] } };
}

function loadPlay(ctx, rawId) {
    const id = access.parseId(rawId);
    const play = id && ctx.db.prepare('SELECT * FROM board_game_plays WHERE id = ?').get(id);
    if (!play || !access.shelfRole(ctx, play.shelf_id)) throw notFound('Partie');
    access.requireShelf(ctx, play.shelf_id, 'editor');
    return play;
}

function update(ctx, { params, body }) {
    const play = loadPlay(ctx, params.id);
    const known = new Map(ctx.db.prepare('SELECT user_id, name FROM board_game_players WHERE play_id = ? AND user_id IS NOT NULL').all(play.id).map((p) => [p.user_id, p.name]));
    const { fields, players } = readPlay(ctx, body || {}, play.shelf_id, known);
    const set = { ...fields, updated_at: games.nowIso(ctx) };
    ctx.db.transaction(() => {
        ctx.db.prepare(`UPDATE board_game_plays SET ${Object.keys(set).map((name) => `${name} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(set), play.id);
        savePlayers(ctx, play.id, players);
    });
    return { body: { play: playsOf(ctx, play.game_id, play.id)[0] } };
}

function remove(ctx, { params }) {
    const play = loadPlay(ctx, params.id);
    const removed = playsOf(ctx, play.game_id, play.id)[0];
    ctx.db.prepare('DELETE FROM board_game_plays WHERE id = ?').run(play.id);
    return { body: { success: true, play: removed } };
}

module.exports = { create, update, remove, playsOf, winsOf };
