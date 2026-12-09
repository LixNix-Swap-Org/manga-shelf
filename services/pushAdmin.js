// Admin push test (System → Push-Mitteilungen), meant only for testing the next release and to be removed later: to take
// it out, delete this file, routes/pushAdmin.js, frontend/src/components/system/PushTestSection.jsx and their tests
// (test/pushAdmin.test.js, frontend/src/__tests__/pushTestSection.test.jsx), and drop the lines marked "push test"
// in index.js and frontend/src/components/modals/SystemModal.jsx, the three AGENTS.md §5 rows and the texts `testBy`,
// `preview`, `previewEmpty` (services/push.js, frontend/src/utils/webPush.js). services/push.js keeps working without it.
const push = require('./push');

/** The push service of an endpoint, for the admin list: google, mozilla, apple, microsoft or other. */
function serviceOf(endpoint) {
    let host = '';
    try { host = new URL(String(endpoint || '')).hostname.toLowerCase(); } catch { host = ''; }
    const is = (...hosts) => hosts.some((h) => host === h || host.endsWith(`.${h}`));
    if (is('fcm.googleapis.com', 'android.googleapis.com', 'jmt17.google.com')) return 'google';
    if (is('push.services.mozilla.com')) return 'mozilla';
    if (is('push.apple.com')) return 'apple';
    if (is('notify.windows.com')) return 'microsoft';
    return 'other';
}

/**
 * The admin's view of the push setup: whether the key pair works, every subscribed browser (account, push service,
 * browser and system as stored when it was switched on, hour, last reminder day; never the endpoint or keys) and the state of today's reminders.
 */
function overview(db, { now = new Date(), timeZone, userId } = {}) {
    // made on first use like for every push; a key sealed with another server secret is replaced here (and the
    // browsers subscribed with it dropped), as the next reminder run would do
    let key;
    try {
        key = Boolean(push.vapidKeys(db).publicKey);
    } catch {
        key = false;
    }
    const today = push.dayOf(now, timeZone);
    const rows = db.prepare(`
        SELECT s.id, s.user_id, s.endpoint, s.device, s.hour, s.mode, s.weekend, s.last_day, u.username, u.role
        FROM push_subscriptions s JOIN users u ON u.id = s.user_id
        ORDER BY u.username COLLATE NOCASE, s.id
    `).all();
    let lastRun;
    try {
        const raw = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(push.LAST_RUN_KEY)?.value;
        const parsed = raw ? JSON.parse(raw) : null;
        lastRun = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch {
        lastRun = null;
    }
    const browsers = rows.map((r) => ({
        id: r.id,
        username: r.username,
        own: r.user_id === userId,
        // a demoted account's browser gets no reminders until the role comes back (push.runPushRemindersIfDue)
        active: r.role === 'admin' || r.role === 'editor',
        service: serviceOf(r.endpoint),
        device: r.device || null,
        hour: r.hour,
        mode: r.mode,
        last_day: r.last_day || null
    }));
    const active = browsers.filter((b) => b.active);
    return {
        key,
        time_zone: timeZone || null,
        today,
        browsers,
        users: new Set(browsers.map((b) => b.username)).size,
        active: active.length,
        reminded_today: active.filter((b) => b.last_day === today).length,
        last_run: lastRun
    };
}

/**
 * What `sub` would get on `day` ("Heutige Erinnerung an mich"): its kinds and window, every lending and pre-order that
 * is overdue now, every logged new anime season, the admin notices (backups, new version), no "Neu angekündigt" (that
 * one only knows what is new since its last look). Nothing is stored.
 * Titles start with "Vorschau ·"; with nothing to say, one message says so.
 */
function previewMessages(ctx, sub, day) {
    const texts = push.textsOf(sub.texts);
    const admin = () => require('./adminNotices').adminNotices();
    const { mode, found } = push.findFor(ctx, { ...sub, last_day: null }, day, { preview: true, admin });
    const messages = push.buildMessages(found, texts, day, mode);
    if (!messages.length) return [{ title: texts.preview, body: texts.previewEmpty, url: '/', tag: `preview-${day}` }];
    return messages.map((m, i) => ({ ...m, title: `${texts.preview} · ${m.title}`, tag: `preview-${day}-${i}` }));
}

/** One line of the result list: who, which push service, and what came back. */
function resultOf(row, result, extra = {}) {
    return {
        id: row.id,
        username: row.username,
        service: serviceOf(row.endpoint),
        device: row.device || null,
        ok: Boolean(result.ok),
        gone: Boolean(result.gone),
        status: Number.isInteger(result.status) ? result.status : null,
        ...extra
    };
}

/**
 * Sends the test message ("Erinnerungen sind eingeschaltet", "Test von <admin>") to one subscription (`id`) or to all.
 * Subscriptions the push service forgot are deleted. Resolves { results }; null when `id` names none.
 */
async function sendTest(db, { id = null, adminName, fetchImpl } = {}) {
    const rows = db.prepare(`
        SELECT s.*, u.username FROM push_subscriptions s JOIN users u ON u.id = s.user_id
        ${id ? 'WHERE s.id = ?' : ''} ORDER BY u.username COLLATE NOCASE, s.id
    `).all(...(id ? [id] : []));
    if (id && !rows.length) return null;
    const results = [];
    for (const row of rows) {
        const texts = push.textsOf(row.texts);
        const message = { title: texts.test, body: String(texts.testBy).replace('{name}', adminName || ''), url: '/', tag: 'push-test' };
        let result;
        try {
            result = await push.sendPush(row, message, { db, fetchImpl });
        } catch {
            result = { ok: false, gone: false };
        }
        if (result.gone) db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(row.id);
        results.push(resultOf(row, result));
    }
    return { results };
}

/** Sends the preview of today's reminder to each of the admin's own browsers. Resolves { results } with `messages` per browser. */
async function sendPreview(db, ctx, { userId, now = new Date(), timeZone, fetchImpl } = {}) {
    const day = push.dayOf(now, timeZone);
    const rows = db.prepare(`
        SELECT s.*, u.username FROM push_subscriptions s JOIN users u ON u.id = s.user_id WHERE s.user_id = ? ORDER BY s.id
    `).all(userId);
    const results = [];
    for (const row of rows) {
        const messages = previewMessages(ctx, row, day);
        let result = { ok: true, gone: false };
        for (const message of messages) {
            try {
                result = await push.sendPush(row, message, { db, fetchImpl });
            } catch {
                result = { ok: false, gone: false };
            }
            if (!result.ok) break;
        }
        if (result.gone) db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(row.id);
        results.push(resultOf(row, result, { messages: messages.length }));
    }
    return { results };
}

module.exports = { serviceOf, overview, previewMessages, sendTest, sendPreview };
