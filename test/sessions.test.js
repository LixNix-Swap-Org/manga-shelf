// "Wo du angemeldet bist" (services/sessions.js, migration 70): every sign-in is recorded with its browser or app, listed
// for its account, and can be signed out from another device; push subscriptions follow their sign-in.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { startTestServer } = require('./helpers');

const UA = {
    chrome: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' },
    firefox: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0' },
    app: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36', 'X-Client': 'app' },
    safari: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1' }
};

let ctx;
let db;
let pc;
let laptop;
let app;
let lena;

/** A client that always sends `headers` (its browser or app). */
function device(headers, cookie = '') {
    const api = ctx.client(cookie);
    const call = (method, url, body, extra = {}) => api(method, url, body, { ...headers, ...extra });
    call.raw = api;
    return call;
}

/** A bearer client for the app: the token from a login with X-Client: app. */
function bearer(token, headers = UA.app) {
    const api = ctx.client();
    return (method, url, body) => api(method, url, body, { ...headers, Authorization: `Bearer ${token}` });
}

function subscription(endpoint) {
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.generateKeys();
    return { endpoint, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') } };
}

const listOf = async (client) => {
    const res = await client('GET', '/auth/sessions');
    assert.equal(res.status, 200);
    return res.body;
};

test.before(async () => {
    ctx = await startTestServer();
    pc = device(UA.chrome);
    assert.equal((await pc('POST', '/setup', { username: 'admin', password: 'password123' })).status, 200);
    assert.equal((await pc('POST', '/users', { username: 'lena', password: 'password123', role: 'editor' })).status, 200);
    laptop = device(UA.firefox);
    assert.equal((await laptop('POST', '/auth/login', { username: 'admin', password: 'password123' })).status, 200);
    const login = await device(UA.app)('POST', '/auth/login', { username: 'admin', password: 'password123' });
    assert.equal(login.status, 200);
    app = bearer(login.body.token);
    lena = device(UA.safari);
    assert.equal((await lena('POST', '/auth/login', { username: 'lena', password: 'password123' })).status, 200);
    db = require('../db').db;
});

test.after(async () => { await ctx.close(); });

test('the list names every sign-in of the account, this one first, never a token id', async () => {
    const { sessions, push_only: pushOnly } = await listOf(pc);
    assert.deepEqual([sessions[0].device, sessions[0].current, sessions[0].app], ['Chrome · Windows', true, false]);
    assert.deepEqual(sessions.slice(1).map((s) => [s.device, s.current, s.app]).sort(), [['App · Android', false, true], ['Firefox · Linux', false, false]]);
    assert.ok(sessions.every((s) => Number.isInteger(s.created_at) && Number.isInteger(s.last_seen_at)));
    assert.deepEqual(pushOnly, []);
    const json = JSON.stringify(sessions);
    for (const row of db.prepare('SELECT jti FROM user_sessions').all()) assert.ok(!json.includes(row.jti), 'no jti in the answer');
    // lena sees only her own
    assert.deepEqual((await listOf(lena)).sessions.map((s) => [s.device, s.current]), [['Safari · iOS', true]]);
});

test('the app reports its reminders; push of a browser shows with its sign-in', async () => {
    assert.equal((await app('PUT', '/auth/sessions/current', { reminders: 'yes' })).status, 400);
    assert.deepEqual((await app('PUT', '/auth/sessions/current', { reminders: true })).body, { success: true, stored: true });
    assert.equal((await laptop('PUT', '/push/subscriptions', { ...subscription('https://updates.push.services.mozilla.com/wpush/v2/laptop'), hour: 18, mode: 'eve' })).status, 200);
    const { sessions } = await listOf(pc);
    const byDevice = Object.fromEntries(sessions.map((s) => [s.device, s]));
    assert.equal(byDevice['App · Android'].reminders, true);
    assert.equal(byDevice['App · Android'].push, null);
    assert.deepEqual(byDevice['Firefox · Linux'].push, { hour: 18, mode: 'eve' });
    assert.equal(byDevice['Firefox · Linux'].reminders, null, 'browsers report no app reminders');
    assert.equal(byDevice['Chrome · Windows'].push, null);
});

test('"Abmelden" of another sign-in refuses its token and drops its push subscription; the own one and foreign ones are refused', async () => {
    const { sessions } = await listOf(pc);
    const firefox = sessions.find((s) => s.device === 'Firefox · Linux');
    const own = sessions.find((s) => s.current);
    assert.equal((await pc('DELETE', '/auth/sessions/abc')).status, 400);
    for (const odd of [`${firefox.id}.0`, `${firefox.id}e0`, `0x${firefox.id.toString(16)}`]) {
        assert.equal((await pc('DELETE', `/auth/sessions/${odd}`)).status, 400, `${odd} is no sign-in id`);
    }
    assert.equal((await laptop('GET', '/auth/me')).status, 200, 'none of them ended it');
    assert.equal((await pc('DELETE', `/auth/sessions/${own.id}`)).status, 404, 'the own sign-in uses the logout');
    assert.equal((await lena('DELETE', `/auth/sessions/${firefox.id}`)).status, 404, 'not her sign-in');
    assert.equal((await laptop('GET', '/auth/me')).status, 200);

    assert.equal((await pc('DELETE', `/auth/sessions/${firefox.id}`)).status, 200);
    const me = await laptop('GET', '/auth/me');
    assert.equal(me.status, 401);
    assert.equal(me.body.code, 'SESSION_INVALID');
    assert.equal(db.prepare("SELECT count(*) AS c FROM push_subscriptions WHERE endpoint LIKE '%/laptop'").get().c, 0);
    assert.equal((await pc('DELETE', `/auth/sessions/${firefox.id}`)).status, 404, 'once');
    assert.deepEqual((await listOf(pc)).sessions.map((s) => s.device).sort(), ['App · Android', 'Chrome · Windows']);
    assert.equal((await pc('GET', '/auth/me')).status, 200, 'the caller stays signed in');
});

test('a token from before this version is recorded on its next request', async () => {
    const jwt = require('jsonwebtoken');
    const { JWT_SECRET } = require('../middleware/auth');
    const user = db.prepare("SELECT id, username, role, password_changed_at FROM users WHERE username = 'admin'").get();
    const jti = crypto.randomUUID();
    const token = jwt.sign({ id: user.id, username: user.username, role: user.role, pv: user.password_changed_at || 0 }, JWT_SECRET, { expiresIn: '7d', jwtid: jti });
    assert.equal(db.prepare('SELECT count(*) AS c FROM user_sessions WHERE jti = ?').get(jti).c, 0);
    const old = bearer(token, UA.safari);
    assert.equal((await old('GET', '/auth/me')).status, 200);
    const row = db.prepare('SELECT device, app FROM user_sessions WHERE jti = ?').get(jti);
    assert.deepEqual({ ...row }, { device: 'App · iOS', app: 1 }, 'a bearer request is an app');
    const listed = (await listOf(pc)).sessions.find((s) => s.device === 'App · iOS');
    assert.equal((await pc('DELETE', `/auth/sessions/${listed.id}`)).status, 200);
    assert.equal((await old('GET', '/auth/me')).status, 401, 'and once signed out it stays out');
});

test('a new login over an old one in the same browser replaces it and keeps "angemeldet seit"', async () => {
    const before = (await listOf(pc)).sessions.find((s) => s.current);
    assert.equal((await pc('POST', '/auth/login', { username: 'admin', password: 'password123' })).status, 200);
    const after = (await listOf(pc)).sessions;
    assert.equal(after.filter((s) => s.device === 'Chrome · Windows').length, 1);
    assert.equal(after.find((s) => s.current).created_at, before.created_at);
});

test('logout drops the sign-in; "Auf anderen Geräten abmelden" leaves only this one', async () => {
    const second = device(UA.firefox);
    assert.equal((await second('POST', '/auth/login', { username: 'admin', password: 'password123' })).status, 200);
    assert.equal((await listOf(pc)).sessions.length, 3);
    assert.equal((await second('POST', '/auth/logout', {})).status, 200);
    assert.deepEqual((await listOf(pc)).sessions.map((s) => s.device).sort(), ['App · Android', 'Chrome · Windows']);

    // push of another sign-in goes with it, this browser's own stays and moves to the new token; one from before
    // migration 70 (no sign-in) stays listed apart
    const third = device(UA.firefox);
    assert.equal((await third('POST', '/auth/login', { username: 'admin', password: 'password123' })).status, 200);
    assert.equal((await third('PUT', '/push/subscriptions', subscription('https://updates.push.services.mozilla.com/wpush/v2/other'))).status, 200);
    assert.equal((await pc('PUT', '/push/subscriptions', subscription('https://fcm.googleapis.com/fcm/send/mine'))).status, 200);
    assert.equal((await pc('PUT', '/push/subscriptions', subscription('https://fcm.googleapis.com/fcm/send/older'))).status, 200);
    db.prepare("UPDATE push_subscriptions SET session = NULL WHERE endpoint LIKE '%/older'").run();
    assert.equal((await pc('PUT', '/push/subscriptions', subscription('https://fcm.googleapis.com/fcm/send/mine'))).status, 200);

    const before = (await listOf(pc)).sessions.find((s) => s.current);
    assert.equal((await pc('POST', '/auth/logout-others', {})).status, 200);
    const { sessions: after, push_only: pushOnly } = await listOf(pc);
    assert.deepEqual(after.map((s) => [s.device, s.current]), [['Chrome · Windows', true]]);
    assert.equal(after[0].created_at, before.created_at);
    assert.deepEqual(after[0].push, { hour: 9, mode: 'day' }, 'this browser keeps its push');
    assert.equal((await app('GET', '/auth/me')).status, 401);
    assert.equal(db.prepare("SELECT count(*) AS c FROM push_subscriptions WHERE endpoint LIKE '%/other'").get().c, 0, 'the other browser stops');
    assert.equal(pushOnly.length, 1, 'the one without a sign-in stays listed apart');
    assert.equal((await pc('DELETE', `/push/subscriptions/${pushOnly[0].id}`)).status, 200);
    assert.equal((await pc('DELETE', '/push/subscriptions', { endpoint: 'https://fcm.googleapis.com/fcm/send/mine' })).status, 200);
});

test('push subscriptions of no live sign-in are listed apart and can be removed, only by their account', async () => {
    const browser = device(UA.chrome);
    assert.equal((await browser('POST', '/auth/login', { username: 'admin', password: 'password123' })).status, 200);
    assert.equal((await browser('PUT', '/push/subscriptions', subscription('https://fcm.googleapis.com/fcm/send/orphan'))).status, 200);
    // its sign-in runs out (as after 7 days)
    const sub = db.prepare("SELECT id, session FROM push_subscriptions WHERE endpoint LIKE '%/orphan'").get();
    db.prepare('UPDATE user_sessions SET expires_at = 1 WHERE jti = ?').run(sub.session);
    const { sessions, push_only: pushOnly } = await listOf(pc);
    assert.equal(sessions.length, 1);
    assert.deepEqual(pushOnly, [{ id: sub.id, device: 'Chrome · Windows', hour: 9, mode: 'day', last_day: null }]);
    assert.equal((await lena('DELETE', `/push/subscriptions/${sub.id}`)).status, 404);
    assert.equal((await pc('DELETE', '/push/subscriptions/x')).status, 400);
    assert.equal((await pc('DELETE', `/push/subscriptions/${sub.id}.0`)).status, 400);
    assert.equal((await pc('DELETE', `/push/subscriptions/${sub.id}`)).status, 200);
    assert.deepEqual((await listOf(pc)).push_only, []);
});

test('a browser that renewed its push subscription shows its newest one', async () => {
    const browser = device(UA.firefox);
    assert.equal((await browser('POST', '/auth/login', { username: 'admin', password: 'password123' })).status, 200);
    assert.equal((await browser('PUT', '/push/subscriptions', { ...subscription('https://updates.push.services.mozilla.com/wpush/v2/first'), hour: 8 })).status, 200);
    assert.equal((await browser('PUT', '/push/subscriptions', { ...subscription('https://updates.push.services.mozilla.com/wpush/v2/renewed'), hour: 20, mode: 'eve' })).status, 200);
    const { sessions, push_only: pushOnly } = await listOf(pc);
    assert.deepEqual(sessions.find((s) => s.device === 'Firefox · Linux').push, { hour: 20, mode: 'eve' });
    assert.deepEqual(pushOnly, []);
    assert.equal((await browser('POST', '/auth/logout', {})).status, 200);
    db.prepare("DELETE FROM push_subscriptions WHERE endpoint LIKE '%/wpush/v2/%'").run();
});

test('a guest sees and ends own sign-ins too; deleting the account takes its rows along', async () => {
    assert.equal((await pc('POST', '/users', { username: 'gast', password: 'password123', role: 'guest' })).status, 200);
    const guest = device(UA.firefox);
    assert.equal((await guest('POST', '/auth/login', { username: 'gast', password: 'password123' })).status, 200);
    assert.deepEqual((await listOf(guest)).sessions.map((s) => s.device), ['Firefox · Linux']);
    const id = db.prepare("SELECT id FROM users WHERE username = 'gast'").get().id;
    assert.equal(db.prepare('SELECT count(*) AS c FROM user_sessions WHERE user_id = ?').get(id).c, 1);
    assert.equal((await pc('DELETE', `/users/${id}`)).status, 200);
    assert.equal(db.prepare('SELECT count(*) AS c FROM user_sessions WHERE user_id = ?').get(id).c, 0);
});
