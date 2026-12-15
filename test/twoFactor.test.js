// Sign-in with a second factor (migration 74, services/twoFactor.js, routes/auth.js): setting it up, the two-step login
// with app codes and recovery codes, locks, tickets, renewing and turning it off, the admin reset, the console command,
// a key sealed with another secret.key, and the app clients.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');
const { resetRateLimits } = require('../middleware/rateLimit');
const totp = require('../utils/totp');

const PW = 'password123';
let ctx;
let db;
let twoFactor;
let admin;
let lena;
let ipCounter = 10;

/** A client from its own address, so the per-address locks of one test do not reach the next. */
function fromNewAddress(cookie = '') {
    const ip = `203.0.113.${ipCounter++}`;
    const api = ctx.client(cookie);
    const call = (method, url, body, extra = {}) => api(method, url, body, { 'X-Forwarded-For': ip, ...extra });
    call.raw = api;
    return call;
}

const idOf = (name) => db.prepare('SELECT id FROM users WHERE username = ?').get(name).id;
/** The plain key of an account, read the way the server reads it. */
const secretOf = (name) => require('../utils/secretBox').openForServer(db.prepare('SELECT secret FROM user_totp WHERE user_id = ?').get(idOf(name)).secret);
/** Lets the same app code be taken again (each 30 s step counts once). */
const forgetLastStep = (name) => db.prepare('UPDATE user_totp SET last_step = NULL WHERE user_id = ?').run(idOf(name));
const codeNow = (name, offsetMs = 0) => totp.totp(secretOf(name), Date.now() + offsetMs);

/** Sets up and turns on the second factor for a signed-in client; returns the recovery codes. */
async function turnOn(client, name) {
    const setup = await client('POST', '/auth/two-factor/setup', { current_password: PW });
    assert.equal(setup.status, 200, JSON.stringify(setup.body));
    const enable = await client('POST', '/auth/two-factor/enable', { code: totp.totp(setup.body.secret) });
    assert.equal(enable.status, 200, JSON.stringify(enable.body));
    forgetLastStep(name);
    return enable.body.recovery_codes;
}

async function passwordStep(client, username, headers = {}) {
    const res = await client('POST', '/auth/login', { username, password: PW }, headers);
    assert.equal(res.status, 401, JSON.stringify(res.body));
    assert.equal(res.body.code, 'TWO_FACTOR_REQUIRED');
    assert.ok(res.body.ticket);
    return res.body.ticket;
}

test.before(async () => {
    ctx = await startTestServer();
    admin = fromNewAddress();
    assert.equal((await admin('POST', '/setup', { username: 'admin', password: PW })).status, 200);
    for (const [username, role] of [['lena', 'editor'], ['tim', 'guest'], ['kai', 'editor'], ['mia', 'editor'], ['ole', 'editor']]) {
        assert.equal((await admin('POST', '/users', { username, password: PW, role })).status, 200, username);
    }
    lena = fromNewAddress();
    assert.equal((await lena('POST', '/auth/login', { username: 'lena', password: PW })).status, 200);
    db = require('../db').db;
    twoFactor = require('../services/twoFactor');
});

test.after(async () => { await ctx.close(); });
test.beforeEach(() => {
    resetRateLimits();
    twoFactor.resetTickets();
});

test('without a second factor nothing changes: the login gives a session, the status says off', async () => {
    const client = fromNewAddress();
    const res = await client('POST', '/auth/login', { username: 'mia', password: PW });
    assert.equal(res.status, 200);
    assert.equal((await client('GET', '/auth/me')).status, 200);
    const status = await client('GET', '/auth/two-factor');
    assert.equal(status.status, 200);
    assert.deepEqual(status.body, { enabled: false, enabled_at: null, recovery_left: 0, recovery_total: 10, recovery_low: false, app_code_works: false });
    assert.equal((await fromNewAddress()('GET', '/auth/two-factor')).status, 401, 'needs a session');
});

test('setting it up needs the password and a right code from the app; only then it is on', async () => {
    assert.equal((await lena('POST', '/auth/two-factor/setup', {})).status, 400);
    assert.equal((await lena('POST', '/auth/two-factor/setup', { current_password: 'wrong-password' })).status, 403);
    const setup = await lena('POST', '/auth/two-factor/setup', { current_password: PW });
    assert.equal(setup.status, 200);
    assert.match(setup.body.secret, /^[A-Z2-7]{32}$/);
    assert.match(setup.body.otpauth_url, /^otpauth:\/\/totp\/Manga%20Shelf:lena\?secret=[A-Z2-7]{32}&issuer=Manga%20Shelf/);
    const row = db.prepare('SELECT secret, enabled_at FROM user_totp WHERE user_id = ?').get(idOf('lena'));
    assert.equal(row.enabled_at, null, 'pending only');
    assert.ok(!row.secret.includes(setup.body.secret), 'the key is stored sealed');
    assert.equal((await lena('GET', '/auth/two-factor')).body.enabled, false);
    // a login still needs only the password while it is pending
    assert.equal((await fromNewAddress()('POST', '/auth/login', { username: 'lena', password: PW })).status, 200);

    const wrong = await lena('POST', '/auth/two-factor/enable', { code: '000000' === totp.totp(setup.body.secret) ? '111111' : '000000' });
    assert.equal(wrong.status, 400);
    assert.equal(wrong.body.code, 'TWO_FACTOR_INVALID');
    assert.equal((await lena('POST', '/auth/two-factor/enable', {})).body.code, 'TWO_FACTOR_MISSING');

    const enable = await lena('POST', '/auth/two-factor/enable', { code: totp.totp(setup.body.secret) });
    assert.equal(enable.status, 200);
    assert.equal(enable.body.recovery_codes.length, 10);
    for (const code of enable.body.recovery_codes) assert.match(code, /^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/);
    assert.equal(new Set(enable.body.recovery_codes).size, 10);
    const stored = db.prepare('SELECT code_hash FROM user_recovery_codes WHERE user_id = ?').all(idOf('lena'));
    assert.equal(stored.length, 10);
    for (const { code_hash: hash } of stored) for (const code of enable.body.recovery_codes) assert.ok(!hash.includes(code.replace('-', '')));

    const status = (await lena('GET', '/auth/two-factor')).body;
    assert.equal(status.enabled, true);
    assert.equal(status.recovery_left, 10);
    assert.equal(status.app_code_works, true);
    assert.equal((await lena('GET', '/auth/me')).status, 200, 'this sign-in stays');
    const again = await lena('POST', '/auth/two-factor/setup', { current_password: PW });
    assert.equal(again.status, 409);
    assert.equal(again.body.code, 'TWO_FACTOR_ALREADY_ON');
    forgetLastStep('lena');
});

test('a setup left open too long has to start over', async () => {
    const client = fromNewAddress();
    assert.equal((await client('POST', '/auth/login', { username: 'kai', password: PW })).status, 200);
    const setup = await client('POST', '/auth/two-factor/setup', { current_password: PW });
    db.prepare('UPDATE user_totp SET pending_at = ? WHERE user_id = ?').run(Date.now() - twoFactor.PENDING_MS - 1000, idOf('kai'));
    const late = await client('POST', '/auth/two-factor/enable', { code: totp.totp(setup.body.secret) });
    assert.equal(late.status, 409);
    assert.equal(late.body.code, 'TWO_FACTOR_SETUP_EXPIRED');
    assert.equal((await client('GET', '/auth/two-factor')).body.enabled, false);
});

test('the password alone gives a ticket, no session; the ticket is no session token', async () => {
    const client = fromNewAddress();
    const res = await client('POST', '/auth/login', { username: 'LENA', password: PW });
    assert.equal(res.status, 401);
    assert.equal(res.body.code, 'TWO_FACTOR_REQUIRED');
    assert.match(res.body.error, /zweitem Faktor/);
    assert.equal(res.body.expires_in, 300);
    assert.equal(res.body.token, undefined);
    assert.equal(client.raw.cookie, '', 'no cookie');
    assert.equal((await client('GET', '/auth/me')).status, 401);
    const asBearer = await ctx.client()('GET', '/auth/me', undefined, { Authorization: `Bearer ${res.body.ticket}` });
    assert.equal(asBearer.status, 401);
    const asCookie = await ctx.client(`token=${res.body.ticket}`)('GET', '/auth/me');
    assert.equal(asCookie.status, 401);
    // a wrong password never tells whether a second factor is on
    const wrong = await fromNewAddress()('POST', '/auth/login', { username: 'lena', password: 'nope-nope' });
    assert.equal(wrong.status, 401);
    assert.equal(wrong.body.code, 'INVALID_CREDENTIALS');
    assert.equal(wrong.body.ticket, undefined);
});

test('the code from the app ends the sign-in; the same code does not work twice, the next one does', async () => {
    const client = fromNewAddress();
    const ticket = await passwordStep(client, 'lena');
    const code = codeNow('lena');
    const ok = await client('POST', '/auth/login/second-factor', { ticket, code: `${code.slice(0, 3)} ${code.slice(3)}` });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.user.username, 'lena');
    assert.equal(ok.body.method, 'app');
    assert.equal(ok.body.token, undefined, 'a browser gets the cookie only');
    assert.equal((await client('GET', '/auth/me')).status, 200);
    assert.equal((await client('POST', '/auth/login/second-factor', { ticket, code })).body.code, 'TWO_FACTOR_EXPIRED', 'a ticket works once');

    const other = fromNewAddress();
    const used = await other('POST', '/auth/login/second-factor', { ticket: await passwordStep(other, 'lena'), code });
    assert.equal(used.status, 401);
    assert.equal(used.body.code, 'TWO_FACTOR_USED');
    const next = await other('POST', '/auth/login/second-factor', { ticket: await passwordStep(other, 'lena'), code: codeNow('lena', 30000) });
    assert.equal(next.status, 200, 'the next step is fine (clock drift of a phone)');
    const older = fromNewAddress();
    const back = await older('POST', '/auth/login/second-factor', { ticket: await passwordStep(older, 'lena'), code: codeNow('lena', -30000) });
    assert.equal(back.status, 401, 'an older step than the last one taken is refused');
    forgetLastStep('lena');
});

test('the app clients get their token in the body after the second step', async () => {
    const appClient = ctx.client();
    const headers = { 'X-Client': 'app', 'X-Forwarded-For': '198.51.100.7' };
    const first = await appClient('POST', '/auth/login', { username: 'lena', password: PW }, headers);
    assert.equal(first.body.code, 'TWO_FACTOR_REQUIRED');
    const second = await ctx.client()('POST', '/auth/login/second-factor', { ticket: first.body.ticket, code: codeNow('lena') }, headers);
    assert.equal(second.status, 200);
    assert.ok(second.body.token);
    const me = await ctx.client()('GET', '/auth/me', undefined, { Authorization: `Bearer ${second.body.token}` });
    assert.equal(me.status, 200);
    assert.equal(me.body.user.username, 'lena');
    // the sign-in shows as the app in "Wo du angemeldet bist"
    const list = await ctx.client()('GET', '/auth/sessions', undefined, { Authorization: `Bearer ${second.body.token}` });
    assert.equal(list.body.sessions.find(s => s.current).app, true);
    forgetLastStep('lena');
});

test('a recovery code works once, written in any case and with or without the dash', async () => {
    const client = fromNewAddress();
    assert.equal((await client('POST', '/auth/login', { username: 'ole', password: PW })).status, 200);
    const codes = await turnOn(client, 'ole');
    const sloppy = codes[0].toLowerCase().replace('-', ' ');
    const one = fromNewAddress();
    const ok = await one('POST', '/auth/login/second-factor', { ticket: await passwordStep(one, 'ole'), code: sloppy });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.method, 'recovery');
    assert.equal(ok.body.recovery_left, 9);
    const two = fromNewAddress();
    const again = await two('POST', '/auth/login/second-factor', { ticket: await passwordStep(two, 'ole'), code: codes[0] });
    assert.equal(again.status, 401);
    assert.equal(again.body.code, 'TWO_FACTOR_INVALID');
    const status = (await client('GET', '/auth/two-factor')).body;
    assert.equal(status.recovery_left, 9);
    assert.equal(status.recovery_low, false);
    // with 2 left the status says so
    db.prepare(`UPDATE user_recovery_codes SET used_at = 1 WHERE user_id = ? AND id NOT IN
        (SELECT id FROM user_recovery_codes WHERE user_id = ? AND used_at IS NULL ORDER BY id DESC LIMIT 2)`).run(idOf('ole'), idOf('ole'));
    const low = (await client('GET', '/auth/two-factor')).body;
    assert.equal(low.recovery_left, 2);
    assert.equal(low.recovery_low, true);
});

test('wrong codes: five tries per ticket, then the lock of wrong passwords', async () => {
    const client = fromNewAddress();
    const ticket = await passwordStep(client, 'lena');
    const real = codeNow('lena');
    const wrongCode = real === '123456' ? '654321' : '123456';
    for (let i = 0; i < 5; i++) {
        const res = await client('POST', '/auth/login/second-factor', { ticket, code: wrongCode });
        assert.equal(res.status, 401);
        assert.equal(res.body.code, 'TWO_FACTOR_INVALID');
        assert.equal(res.body.tries_left, 4 - i);
    }
    const sixth = await client('POST', '/auth/login/second-factor', { ticket, code: real });
    assert.equal(sixth.body.code, 'TWO_FACTOR_EXPIRED', 'out of tries even with the right code');

    // new tickets from the same address: the failures add up to the lock (10 per account and address)
    let locked = null;
    for (let i = 0; i < 6 && !locked; i++) {
        const t = await client('POST', '/auth/login', { username: 'lena', password: PW });
        if (t.status === 429) { locked = t; break; }
        const res = await client('POST', '/auth/login/second-factor', { ticket: t.body.ticket, code: wrongCode });
        if (res.status === 429) locked = res;
    }
    assert.ok(locked, 'locked after repeated wrong codes');
    assert.equal(locked.body.code, 'TOO_MANY_ATTEMPTS');
    // another address is not locked
    const other = fromNewAddress();
    const fine = await other('POST', '/auth/login/second-factor', { ticket: await passwordStep(other, 'lena'), code: real });
    assert.equal(fine.status, 200);
    forgetLastStep('lena');
});

test('a ticket ends with a password change, a forged or foreign one never works', async () => {
    const client = fromNewAddress();
    const ticket = await passwordStep(client, 'lena');
    assert.equal((await client('POST', '/auth/login/second-factor', { ticket: 'abc.def.ghi', code: '123456' })).body.code, 'TWO_FACTOR_EXPIRED');
    assert.equal((await client('POST', '/auth/login/second-factor', { ticket, code: '' })).body.code, 'TWO_FACTOR_MISSING');
    // a ticket signed with the session key (like a session token) is refused
    const jwt = require('jsonwebtoken');
    const forged = jwt.sign({ id: idOf('lena'), username: 'lena', pv: 0, purpose: 'second-factor' }, require('../middleware/auth').JWT_SECRET, { expiresIn: 300, jwtid: 'x' });
    assert.equal((await client('POST', '/auth/login/second-factor', { ticket: forged, code: codeNow('lena') })).body.code, 'TWO_FACTOR_EXPIRED');
    // "Auf anderen Geräten abmelden" raises the session version: the ticket of the first step is no longer good
    assert.equal((await lena('POST', '/auth/logout-others', {})).status, 200);
    const res = await client('POST', '/auth/login/second-factor', { ticket, code: codeNow('lena') });
    assert.equal(res.status, 401);
    assert.equal(res.body.code, 'TWO_FACTOR_EXPIRED');
    forgetLastStep('lena');
});

test('new recovery codes need a code and replace every old one', async () => {
    const client = fromNewAddress();
    assert.equal((await client('POST', '/auth/login', { username: 'kai', password: PW })).status, 200);
    const old = await turnOn(client, 'kai');
    assert.equal((await client('POST', '/auth/two-factor/recovery-codes', {})).body.code, 'TWO_FACTOR_MISSING');
    const refused = await client('POST', '/auth/two-factor/recovery-codes', { code: 'AAAAA-AAAAA' });
    assert.equal(refused.status, 403);
    const renewed = await client('POST', '/auth/two-factor/recovery-codes', { code: codeNow('kai') });
    assert.equal(renewed.status, 200, JSON.stringify(renewed.body));
    assert.equal(renewed.body.recovery_codes.length, 10);
    const one = fromNewAddress();
    assert.equal((await one('POST', '/auth/login/second-factor', { ticket: await passwordStep(one, 'kai'), code: old[1] })).body.code, 'TWO_FACTOR_INVALID');
    const two = fromNewAddress();
    assert.equal((await two('POST', '/auth/login/second-factor', { ticket: await passwordStep(two, 'kai'), code: renewed.body.recovery_codes[1] })).status, 200);
    forgetLastStep('kai');
});

test('turning it off needs the password and a code; afterwards the password alone signs in', async () => {
    const client = fromNewAddress();
    assert.equal((await client('POST', '/auth/login/second-factor', { ticket: await passwordStep(client, 'kai'), code: codeNow('kai') })).status, 200);
    forgetLastStep('kai');
    assert.equal((await client('POST', '/auth/two-factor/disable', { code: codeNow('kai') })).status, 400, 'password missing');
    assert.equal((await client('POST', '/auth/two-factor/disable', { current_password: 'wrong-password', code: codeNow('kai') })).status, 403);
    assert.equal((await client('POST', '/auth/two-factor/disable', { current_password: PW, code: '000000' === codeNow('kai') ? '111111' : '000000' })).status, 403);
    const off = await client('POST', '/auth/two-factor/disable', { current_password: PW, code: codeNow('kai') });
    assert.equal(off.status, 200);
    assert.equal(off.body.enabled, false);
    assert.equal(db.prepare('SELECT count(*) AS n FROM user_recovery_codes WHERE user_id = ?').get(idOf('kai')).n, 0);
    assert.equal((await fromNewAddress()('POST', '/auth/login', { username: 'kai', password: PW })).status, 200);
    assert.equal((await client('POST', '/auth/two-factor/disable', { current_password: PW, code: '123456' })).body.code, 'TWO_FACTOR_OFF');
});

test('admins see who has it on and can reset it for another account with their password', async () => {
    const list = await admin('GET', '/users');
    const byName = Object.fromEntries(list.body.map(u => [u.username, u.two_factor]));
    assert.equal(byName.lena, true);
    assert.equal(byName.tim, false);
    assert.equal(byName.admin, false);
    const lenaId = idOf('lena');
    assert.equal((await lena('POST', `/users/${lenaId}/two-factor/reset`, { current_password: PW })).status, 403, 'only admins');
    assert.equal((await admin('POST', `/users/${lenaId}/two-factor/reset`, {})).status, 400);
    assert.equal((await admin('POST', `/users/${lenaId}/two-factor/reset`, { current_password: 'wrong-password' })).status, 403);
    assert.equal((await admin('POST', `/users/${idOf('admin')}/two-factor/reset`, { current_password: PW })).body.code, 'TWO_FACTOR_OWN');
    assert.equal((await admin('POST', '/users/99999/two-factor/reset', { current_password: PW })).status, 404);
    assert.equal((await admin('POST', `/users/${idOf('tim')}/two-factor/reset`, { current_password: PW })).body.code, 'TWO_FACTOR_OFF');
    const reset = await admin('POST', `/users/${lenaId}/two-factor/reset`, { current_password: PW });
    assert.equal(reset.status, 200);
    assert.equal(reset.body.user.two_factor, false);
    assert.equal((await lena('GET', '/auth/me')).status, 200, 'her sign-ins stay');
    assert.equal((await fromNewAddress()('POST', '/auth/login', { username: 'lena', password: PW })).status, 200);
    // an open ticket of hers is dead now
    assert.equal(db.prepare('SELECT count(*) AS n FROM user_totp WHERE user_id = ?').get(lenaId).n, 0);
});

test('a key sealed with another secret.key: the app code cannot be checked, a recovery code still works', async () => {
    const client = fromNewAddress();
    assert.equal((await client('POST', '/auth/login', { username: 'tim', password: PW })).status, 200);
    const codes = await turnOn(client, 'tim');
    const secret = secretOf('tim');
    // what a restore on a server with another secret.key leaves behind
    db.prepare('UPDATE user_totp SET secret = ? WHERE user_id = ?').run(require('../utils/secretBox').seal(secret, 'x'.repeat(48)), idOf('tim'));
    assert.equal((await client('GET', '/auth/two-factor')).body.app_code_works, false);
    const one = fromNewAddress();
    const appCode = await one('POST', '/auth/login/second-factor', { ticket: await passwordStep(one, 'tim'), code: totp.totp(secret) });
    assert.equal(appCode.status, 401);
    assert.equal(appCode.body.code, 'TWO_FACTOR_UNREADABLE');
    assert.match(appCode.body.error, /Wiederherstellungscode/);
    const two = fromNewAddress();
    const rescue = await two('POST', '/auth/login/second-factor', { ticket: await passwordStep(two, 'tim'), code: codes[3] });
    assert.equal(rescue.status, 200, 'a guest too');
    // with a recovery code the account turns it off and sets it up again
    assert.equal((await two('POST', '/auth/two-factor/disable', { current_password: PW, code: codes[4] })).status, 200);
    await turnOn(two, 'tim');
    assert.equal((await two('GET', '/auth/two-factor')).body.app_code_works, true);
});

test('the console turns it off; the user list shows it', async () => {
    const { runCommand } = require('../services/console');
    const lines = [];
    const out = (line) => lines.push(line);
    await runCommand('benutzer', out);
    assert.ok(lines.some(l => /tim .*zweiter Faktor an/.test(l)), lines.join('\n'));
    lines.length = 0;
    assert.equal((await runCommand('zweiter-faktor-aus', out)).ok, false);
    assert.equal((await runCommand('zweiter-faktor-aus niemand', out)).ok, false);
    const done = await runCommand('zweiter-faktor-aus TIM', out);
    assert.equal(done.ok, true);
    assert.match(lines.at(-1), /ausgeschaltet/);
    assert.equal((await runCommand('2fa-off tim', out)).ok, true);
    assert.match(lines.at(-1), /keinen zweiten Faktor/);
    assert.equal((await fromNewAddress()('POST', '/auth/login', { username: 'tim', password: PW })).status, 200);
});

test('deleting an account takes its second factor along', async () => {
    const client = fromNewAddress();
    assert.equal((await client('POST', '/auth/login', { username: 'mia', password: PW })).status, 200);
    await turnOn(client, 'mia');
    const id = idOf('mia');
    assert.equal((await admin('DELETE', `/users/${id}`)).status, 200);
    assert.equal(db.prepare('SELECT count(*) AS n FROM user_totp WHERE user_id = ?').get(id).n, 0);
    assert.equal(db.prepare('SELECT count(*) AS n FROM user_recovery_codes WHERE user_id = ?').get(id).n, 0);
});

test('the remote scripts sign in with REMOTE_OTP', async () => {
    const client = fromNewAddress();
    assert.equal((await client('POST', '/auth/login', { username: 'ole', password: PW })).status, 401);
    const { RemoteClient } = require('../scripts/lib/remote');
    const remote = new RemoteClient(`${ctx.root}/`);
    await assert.rejects(remote.login('ole', PW, { code: '' }), /REMOTE_OTP/);
    const data = await remote.login('ole', PW, { code: codeNow('ole') });
    assert.equal(data.user.username, 'ole');
    assert.equal((await remote.request('GET', '/api/auth/me')).status, 200);
    forgetLastStep('ole');
});
