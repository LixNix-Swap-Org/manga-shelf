// The sign-ins of an account (migration 70, Konto → Geräte "Wo du angemeldet bist"): one row in user_sessions per session
// token, keyed by the token's jti. middleware/auth.js records a row when it signs a token and checks and touches it on
// every request; a token without a row (signed before this version) gets one on its next request. Signing out another
// sign-in marks its row `ended`, which refuses its token until it expires. Rows of an older session version (password
// change, "Auf anderen Geräten abmelden", a restore) and expired rows are dropped when the list is read.
const { deviceOf, appDeviceOf } = require('../utils/userAgent');

// "zuletzt aktiv" is written at most this often per sign-in, so a busy page does not write on every request
const TOUCH_MS = 5 * 60 * 1000;

/** Apps send `X-Client: app` (or sign in with a bearer token): they are named "App · <system>". */
function isAppRequest(req) {
    if (!req) return false;
    const client = typeof req.get === 'function' ? req.get('X-Client') : req.headers?.['x-client'];
    return String(client || '').trim().toLowerCase() === 'app' || req.body?.client === 'app' || req.authScheme === 'bearer';
}

function userAgentOf(req) {
    if (!req) return '';
    return (typeof req.get === 'function' ? req.get('user-agent') : req.headers?.['user-agent']) || '';
}

/** { device, app } of a request: "Chrome · Windows" / "App · Android"; device null when the browser is unknown. */
function describe(req) {
    const app = isAppRequest(req);
    return { app: app ? 1 : 0, device: app ? appDeviceOf(userAgentOf(req)) : deviceOf(userAgentOf(req)) };
}

/**
 * Stores a newly signed token. `replaces` is the jti of the token it follows on the same device (password change,
 * "Auf anderen Geräten abmelden", a new login over an old one): that row goes, its "angemeldet seit", the app's
 * reminder state and the push subscriptions linked to it move to the new one.
 */
function record(db, { jti, userId, pv = 0, exp, req, replaces = null, now = Date.now() }) {
    if (!jti || !userId) return;
    const { device, app } = describe(req);
    let createdAt = now;
    let reminders = null;
    if (replaces && replaces !== jti) {
        const old = db.prepare('SELECT created_at, reminders FROM user_sessions WHERE jti = ? AND user_id = ? AND ended = 0').get(replaces, userId);
        if (old) {
            createdAt = old.created_at;
            reminders = old.reminders;
            db.prepare('DELETE FROM user_sessions WHERE jti = ?').run(replaces);
        }
        db.prepare('UPDATE push_subscriptions SET session = ? WHERE session = ? AND user_id = ?').run(jti, replaces, userId);
    }
    db.prepare('DELETE FROM user_sessions WHERE user_id = ? AND expires_at <= ?').run(userId, Math.floor(now / 1000));
    db.prepare(`
        INSERT INTO user_sessions (jti, user_id, pv, device, app, reminders, created_at, last_seen_at, expires_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(jti) DO NOTHING
    `).run(jti, userId, pv, device, app, reminders, createdAt, now, Number(exp) || Math.floor(now / 1000));
}

/**
 * The check of every request with a valid token: false when this sign-in was signed out from another device. Records a
 * token from before this version and refreshes "zuletzt aktiv" (at most every TOUCH_MS). Tokens without jti pass untracked.
 */
function touch(db, { decoded, userId, req, now = Date.now() }) {
    const jti = typeof decoded?.jti === 'string' ? decoded.jti : null;
    if (!jti) return true;
    const row = db.prepare('SELECT user_id, ended, last_seen_at, device FROM user_sessions WHERE jti = ?').get(jti);
    if (row && (row.ended || row.user_id !== userId)) return false;
    if (!row) {
        const { device, app } = describe(req);
        const created = Number.isInteger(decoded.iat) ? decoded.iat * 1000 : now;
        db.prepare(`
            INSERT INTO user_sessions (jti, user_id, pv, device, app, created_at, last_seen_at, expires_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(jti) DO NOTHING
        `).run(jti, userId, Number(decoded.pv) || 0, device, app, created, now, Number(decoded.exp) || Math.floor(now / 1000));
    } else if (now - row.last_seen_at >= TOUCH_MS || (!row.device && userAgentOf(req))) {
        const { device } = describe(req);
        db.prepare('UPDATE user_sessions SET last_seen_at = ?, device = coalesce(device, ?) WHERE jti = ?').run(now, device, jti);
    }
    return true;
}

/**
 * Logout of this sign-in: its row is marked ended and stays until it expires, so every copy of its token is refused,
 * an older one of before a renewal included (the presented token is also on the revoked list).
 */
function forget(db, jti) {
    if (jti) db.prepare('UPDATE user_sessions SET ended = 1 WHERE jti = ?').run(jti);
}

/** The sliding sign-in (middleware/auth.js renewSession): the row of a live sign-in gets its renewed token's expiry. */
function renew(db, { jti, userId, exp }) {
    if (!jti || !userId || !Number.isInteger(exp)) return false;
    return db.prepare('UPDATE user_sessions SET expires_at = max(expires_at, ?) WHERE jti = ? AND user_id = ? AND ended = 0').run(exp, jti, userId).changes > 0;
}

/** All sign-ins end (a restore): every row goes. */
function forgetAll(db) {
    db.prepare('DELETE FROM user_sessions').run();
}

/** Drops the account's rows that can no longer sign anything in: expired, or of an older session version. */
function prune(db, userId, now = Date.now()) {
    db.prepare(`
        DELETE FROM user_sessions WHERE user_id = ? AND (expires_at <= ?
            OR pv <> (SELECT coalesce(password_changed_at, 0) FROM users WHERE id = ?))
    `).run(userId, Math.floor(now / 1000), userId);
}

const pushOf = (sub) => ({ hour: sub.hour, mode: sub.mode });

/**
 * "Wo du angemeldet bist": the account's live sign-ins (this one first, then by "zuletzt aktiv") with the push
 * subscription each one switched on, and the account's push subscriptions that belong to no live sign-in (a browser
 * whose sign-in expired still gets its reminders). Never a jti, endpoint or key.
 */
function list(db, { userId, currentJti = null, now = Date.now() }) {
    prune(db, userId, now);
    const rows = db.prepare(`
        SELECT id, jti, device, app, reminders, created_at, last_seen_at FROM user_sessions
        WHERE user_id = ? AND ended = 0 ORDER BY last_seen_at DESC, id DESC
    `).all(userId);
    const subs = db.prepare('SELECT id, session, device, hour, mode, last_day FROM push_subscriptions WHERE user_id = ? ORDER BY id').all(userId);
    const live = new Set(rows.map((r) => r.jti));
    const sessions = rows.map((r) => {
        // a browser that renewed its subscription has a newer row for the same sign-in (the old endpoint goes at its
        // next send with 404/410): the newest one is what the browser uses now
        const sub = subs.findLast((s) => s.session === r.jti);
        return {
            id: r.id,
            current: r.jti === currentJti,
            device: r.device || null,
            app: Boolean(r.app),
            created_at: r.created_at,
            last_seen_at: r.last_seen_at,
            push: sub ? pushOf(sub) : null,
            reminders: r.app && r.reminders !== null ? Boolean(r.reminders) : null
        };
    });
    sessions.sort((a, b) => Number(b.current) - Number(a.current));
    const pushOnly = subs.filter((s) => !s.session || !live.has(s.session))
        .map((s) => ({ id: s.id, device: s.device || null, ...pushOf(s), last_day: s.last_day || null }));
    return { sessions, push_only: pushOnly };
}

/**
 * "Abmelden" of another sign-in of the account: its token is refused from now on and the push subscription it
 * switched on goes. False when there is no such live sign-in (or it is the caller's own: that one uses the logout).
 */
function end(db, { id, userId, currentJti = null }) {
    const row = db.prepare('SELECT jti FROM user_sessions WHERE id = ? AND user_id = ? AND ended = 0').get(id, userId);
    if (!row || row.jti === currentJti) return false;
    db.prepare('UPDATE user_sessions SET ended = 1 WHERE id = ?').run(id);
    db.prepare('DELETE FROM push_subscriptions WHERE session = ? AND user_id = ?').run(row.jti, userId);
    return true;
}

/**
 * "Auf anderen Geräten abmelden": the push subscriptions the account's other sign-ins switched on go with them. Rows
 * without a sign-in (switched on before migration 70) stay: they may be this browser's own, and are listed apart.
 */
function dropOthersPush(db, { userId, keepJti = null }) {
    return db.prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND session IS NOT NULL AND session IS NOT ?').run(userId, keepJti).changes;
}

/** The app reports whether its release-day reminders are on (they are planned on the device). False without a row. */
function setReminders(db, { jti, userId, on }) {
    if (!jti) return false;
    return db.prepare('UPDATE user_sessions SET reminders = ? WHERE jti = ? AND user_id = ? AND ended = 0').run(on ? 1 : 0, jti, userId).changes > 0;
}

module.exports = { TOUCH_MS, describe, record, touch, forget, renew, forgetAll, prune, list, end, dropOthersPush, setReminders };
