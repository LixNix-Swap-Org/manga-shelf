// Whom an account lent to last (lend_recent, migration 64): written by every lending the account makes (PUT
// /volumes/:id/copies/:copyId, POST /volumes/:id/owners with `lent`, the bulk edit), read by GET /lend/recent for the owner
// menu ("An <last person> verleihen") and the "Verleihen…" panel of the selection. Only the account itself sees its rows.
const access = require('./access');

const LEND_RECENT_LIMIT = 8;

/**
 * Remembers `lending` ({ lent_to_user_id, lent_to_name } as readLending returns it) as the newest of `userId`; a person
 * already listed moves to the front, beyond LEND_RECENT_LIMIT the oldest go. Nothing for a giving back (no borrower).
 */
function rememberLending(ctx, userId, lending) {
    if (!userId || !lending) return;
    const accountId = lending.lent_to_user_id || null;
    const name = accountId ? null : String(lending.lent_to_name || '').trim();
    if (!accountId && !name) return;
    const db = ctx.db;
    if (accountId) db.prepare('DELETE FROM lend_recent WHERE user_id = ? AND borrower_user_id = ?').run(userId, accountId);
    else db.prepare('DELETE FROM lend_recent WHERE user_id = ? AND borrower_name IS NOT NULL AND lower(borrower_name) = lower(?)').run(userId, name);
    // a stamp never older than the newest row, so two lendings in the same millisecond keep their order
    const newest = db.prepare('SELECT max(used_at) AS at FROM lend_recent WHERE user_id = ?').get(userId)?.at;
    let at = new Date(ctx.now()).toISOString();
    if (newest && newest >= at) at = new Date(Date.parse(newest) + 1).toISOString();
    db.prepare('INSERT INTO lend_recent (user_id, borrower_user_id, borrower_name, used_at) VALUES (?, ?, ?, ?)').run(userId, accountId, name, at);
    db.prepare(`DELETE FROM lend_recent WHERE user_id = ? AND id NOT IN (
        SELECT id FROM lend_recent WHERE user_id = ? ORDER BY used_at DESC, id DESC LIMIT ?)`).run(userId, userId, LEND_RECENT_LIMIT);
}

/**
 * The caller's list, newest first: { user_id, name, used_at }, an account with its current name, a person without one with
 * the name as typed. Accounts the caller may no longer see by name (access.canSeeUser) are left out.
 */
function recentFor(ctx) {
    return ctx.db.prepare(`
        SELECT r.borrower_user_id, r.borrower_name, r.used_at, u.username
        FROM lend_recent r LEFT JOIN users u ON u.id = r.borrower_user_id
        WHERE r.user_id = ? ORDER BY r.used_at DESC, r.id DESC
    `).all(ctx.user.id)
        .filter((r) => !r.borrower_user_id || (r.username && access.canSeeUser(ctx, r.borrower_user_id)))
        .map((r) => (r.borrower_user_id
            ? { user_id: r.borrower_user_id, name: r.username, used_at: r.used_at }
            : { user_id: null, name: r.borrower_name, used_at: r.used_at }));
}

// GET /lend/recent
function list(ctx) {
    return { body: { items: recentFor(ctx), limit: LEND_RECENT_LIMIT } };
}

module.exports = { rememberLending, recentFor, list, LEND_RECENT_LIMIT };
