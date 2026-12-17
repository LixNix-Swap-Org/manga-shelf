// Sliding sign-in (middleware/auth.js renewSession): a session lasts 30 days from its last use. A token older than a
// day is signed again with the same jti; the browser gets a new cookie, an app the X-Session-Token header.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { startTestServer } = require('./helpers');

const DAY = 24 * 60 * 60;
const APP = { 'X-Client': 'app', 'User-Agent': 'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36' };

let ctx;
let db;
let auth;
let admin;

/** One request with full access to the answer's headers. */
async function call(method, url, { token, cookie, body, headers = {} } = {}) {
    const res = await fetch(ctx.base + url, {
        method,
        headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(cookie ? { Cookie: `token=${cookie}` } : {}),
            ...headers
        },
        body: body === undefined ? undefined : JSON.stringify(body)
    });
    let json = null;
    try { json = await res.json(); } catch (e) { /* no body */ }
    const cookies = res.headers.getSetCookie().filter((c) => c.startsWith('token='));
    return { status: res.status, body: json, renewed: res.headers.get('x-session-token'), cookies, headers: res.headers };
}

const cookieValue = (cookies) => (cookies.length ? cookies[0].split(';')[0].slice('token='.length) : null);
const maxAgeOf = (cookie) => Number(/Max-Age=(\d+)/i.exec(cookie)?.[1]);

/** A token of `user` signed `ageDays` ago (a sign-in of the past), with its own jti unless given. */
function tokenFrom(user, ageDays, { jti = crypto.randomUUID(), lifetime = 30 * DAY } = {}) {
    const iat = Math.floor(Date.now() / 1000) - Math.round(ageDays * DAY);
    const claims = { id: user.id, username: user.username, role: user.role, pv: user.password_changed_at || 0, iat };
    return jwt.sign(claims, auth.JWT_SECRET, { expiresIn: lifetime, ...(jti ? { jwtid: jti } : {}) });
}

const adminRow = () => db.prepare("SELECT id, username, role, password_changed_at FROM users WHERE username = 'admin'").get();
const rowOf = (jti) => db.prepare('SELECT expires_at, ended FROM user_sessions WHERE jti = ?').get(jti);

test.before(async () => {
    ctx = await startTestServer();
    admin = ctx.client();
    assert.equal((await admin('POST', '/setup', { username: 'admin', password: 'password123' })).status, 200);
    db = require('../db').db;
    auth = require('../middleware/auth');
});

test.after(async () => { await ctx.close(); });

test('a sign-in lasts 30 days: the token, its cookie and its row', async () => {
    assert.equal(auth.SESSION_LIFETIME_SECONDS, 30 * DAY);
    const login = await call('POST', '/auth/login', { body: { username: 'admin', password: 'password123' }, headers: APP });
    assert.equal(login.status, 200);
    const claims = jwt.decode(login.body.token);
    assert.equal(claims.exp - claims.iat, 30 * DAY);
    assert.equal(maxAgeOf(login.cookies[0]), 30 * DAY);
    assert.equal(login.renewed, null, 'a login sends no renewal');
    assert.equal(rowOf(claims.jti).expires_at, claims.exp);
});

test('a token younger than a day is not renewed', async () => {
    const token = tokenFrom(adminRow(), 0.5);
    const me = await call('GET', '/auth/me', { token, headers: APP });
    assert.equal(me.status, 200);
    assert.equal(me.renewed, null);
    assert.deepEqual(me.cookies, []);
    const viaCookie = await call('GET', '/auth/me', { cookie: tokenFrom(adminRow(), 0.5) });
    assert.equal(viaCookie.status, 200);
    assert.deepEqual(viaCookie.cookies, []);
});

test('an app token older than a day comes back renewed in X-Session-Token: same sign-in, 30 days from now', async () => {
    const jti = crypto.randomUUID();
    const old = tokenFrom(adminRow(), 6, { jti, lifetime: 7 * DAY });
    const me = await call('GET', '/auth/me', { token: old, headers: APP });
    assert.equal(me.status, 200);
    assert.deepEqual(me.cookies, [], 'an app gets no cookie');
    assert.ok(me.renewed, 'renewed token in the header');
    const before = jwt.decode(old);
    const after = jwt.verify(me.renewed, auth.JWT_SECRET);
    assert.equal(after.jti, jti);
    assert.equal(after.pv, before.pv);
    assert.equal(after.id, before.id);
    const now = Math.floor(Date.now() / 1000);
    assert.ok(Math.abs(after.exp - (now + 30 * DAY)) <= 2);
    assert.equal(rowOf(jti).expires_at, after.exp, 'the row follows');
    assert.equal(db.prepare('SELECT count(*) AS c FROM user_sessions WHERE jti = ?').get(jti).c, 1, 'one row per sign-in');

    // the renewed token works and is not renewed again right away; the old one still works until it expires
    const next = await call('GET', '/auth/me', { token: me.renewed, headers: APP });
    assert.equal(next.status, 200);
    assert.equal(next.renewed, null);
    assert.equal((await call('GET', '/auth/me', { token: old, headers: APP })).status, 200);
});

test('a browser token older than a day gets a new cookie, never the token in a header', async () => {
    const jti = crypto.randomUUID();
    const old = tokenFrom(adminRow(), 3, { jti, lifetime: 7 * DAY });
    const me = await call('GET', '/auth/me', { cookie: old });
    assert.equal(me.status, 200);
    assert.equal(me.renewed, null);
    assert.equal(me.cookies.length, 1);
    assert.match(me.cookies[0], /HttpOnly/i);
    assert.equal(maxAgeOf(me.cookies[0]), 30 * DAY);
    const fresh = jwt.verify(cookieValue(me.cookies), auth.JWT_SECRET);
    assert.equal(fresh.jti, jti);
    assert.equal(rowOf(jti).expires_at, fresh.exp);
});

test('CORS lets the app origins read X-Session-Token', async () => {
    const old = tokenFrom(adminRow(), 2);
    const me = await call('GET', '/auth/me', { token: old, headers: { ...APP, Origin: 'capacitor://localhost' } });
    assert.equal(me.status, 200);
    assert.ok(me.renewed);
    assert.match(me.headers.get('access-control-expose-headers') || '', /X-Session-Token/i);
});

test('an unused sign-in ends after 30 days', async () => {
    const expired = tokenFrom(adminRow(), 31);
    const me = await call('GET', '/auth/me', { token: expired, headers: APP });
    assert.equal(me.status, 401);
    assert.equal(me.renewed, null);
});

test('logout ends every copy of the sign-in, the token from before the renewal too', async () => {
    const jti = crypto.randomUUID();
    const old = tokenFrom(adminRow(), 4, { jti });
    const renewed = (await call('GET', '/auth/me', { token: old, headers: APP })).renewed;
    assert.ok(renewed);
    assert.equal((await call('POST', '/auth/logout', { token: renewed, headers: APP, body: {} })).status, 200);
    assert.equal((await call('GET', '/auth/me', { token: renewed, headers: APP })).status, 401);
    const stale = await call('GET', '/auth/me', { token: old, headers: APP });
    assert.equal(stale.status, 401, 'the older copy is refused as well');
    assert.equal(stale.renewed, null);
    assert.equal(rowOf(jti).ended, 1);
    const listed = (await admin('GET', '/auth/sessions')).body.sessions;
    assert.equal(listed.length, db.prepare('SELECT count(*) AS c FROM user_sessions WHERE ended = 0 AND expires_at > ?').get(Math.floor(Date.now() / 1000)).c, 'the ended sign-in is not listed');
});

test('"Abmelden" from another device ends the renewed token and the older copy', async () => {
    const jti = crypto.randomUUID();
    const old = tokenFrom(adminRow(), 2, { jti });
    const renewed = (await call('GET', '/auth/me', { token: old, headers: { ...APP, 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148' } })).renewed;
    assert.ok(renewed);
    const listed = (await admin('GET', '/auth/sessions')).body.sessions.find((s) => s.device === 'App · iOS');
    assert.ok(listed);
    assert.equal((await admin('DELETE', `/auth/sessions/${listed.id}`)).status, 200);
    assert.equal((await call('GET', '/auth/me', { token: renewed, headers: APP })).status, 401);
    assert.equal((await call('GET', '/auth/me', { token: old, headers: APP })).status, 401);
});

test('an answer that signs its own new token carries no renewal of the old one', async () => {
    // app: "Auf anderen Geräten abmelden" with an old token gives the new token in the body only
    const old = tokenFrom(adminRow(), 2);
    const others = await call('POST', '/auth/logout-others', { token: old, headers: APP, body: {} });
    assert.equal(others.status, 200);
    assert.equal(others.renewed, null);
    assert.notEqual(jwt.decode(others.body.token).jti, jwt.decode(old).jti);
    assert.equal((await call('GET', '/auth/me', { token: others.body.token, headers: APP })).status, 200);

    // browser: one token cookie, the new sign-in's
    const browserOld = tokenFrom(adminRow(), 2);
    const change = await call('PUT', '/auth/password', { cookie: browserOld, body: { current_password: 'password123', new_password: 'password456' } });
    assert.equal(change.status, 200);
    assert.equal(change.cookies.length, 1, 'only the new session cookie');
    const fresh = cookieValue(change.cookies);
    assert.notEqual(jwt.decode(fresh).jti, jwt.decode(browserOld).jti);
    assert.equal((await call('GET', '/auth/me', { cookie: fresh })).status, 200);
    assert.equal((await call('GET', '/auth/me', { cookie: browserOld })).status, 401, 'the password change ended the old one');
});

test('a logout answer clears the cookie without a renewal', async () => {
    const old = tokenFrom(adminRow(), 2);
    const out = await call('POST', '/auth/logout', { cookie: old, body: {} });
    assert.equal(out.status, 200);
    assert.equal(out.cookies.length, 1);
    assert.equal(cookieValue(out.cookies), '', 'the cookie is cleared');
});

test('a token without jti (before the sign-in list) still works but is not renewed', async () => {
    const legacy = tokenFrom(adminRow(), 3, { jti: null, lifetime: 7 * DAY });
    const me = await call('GET', '/auth/me', { token: legacy, headers: APP });
    assert.equal(me.status, 200);
    assert.equal(me.renewed, null);
});

test('a demoted account renews with its current role, and the renewal never lifts a refused token', async () => {
    const lena = await call('POST', '/users', { cookie: cookieValue((await call('POST', '/auth/login', { body: { username: 'admin', password: 'password456' } })).cookies), body: { username: 'lena', password: 'password123', role: 'editor' } });
    assert.equal(lena.status, 200);
    const row = db.prepare("SELECT id, username, role, password_changed_at FROM users WHERE username = 'lena'").get();
    const old = tokenFrom(row, 2);
    db.prepare("UPDATE users SET role = 'visitor' WHERE id = ?").run(row.id);
    const me = await call('GET', '/auth/me', { token: old, headers: APP });
    assert.equal(me.status, 200);
    assert.equal(jwt.decode(me.renewed).role, 'visitor');
    // a token of an older session version is refused and not renewed
    const stale = jwt.sign({ id: row.id, username: row.username, role: 'visitor', pv: (row.password_changed_at || 0) + 99, iat: Math.floor(Date.now() / 1000) - 2 * DAY }, auth.JWT_SECRET, { expiresIn: 30 * DAY, jwtid: crypto.randomUUID() });
    const refused = await call('GET', '/auth/me', { token: stale, headers: APP });
    assert.equal(refused.status, 401);
    assert.equal(refused.renewed, null);
});
