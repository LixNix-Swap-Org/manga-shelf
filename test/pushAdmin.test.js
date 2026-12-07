// Admin push test (services/pushAdmin.js, routes/pushAdmin.js): only for testing, to be removed later with its code.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { startTestServer } = require('./helpers');

let ctx;
let admin;
let editor;
let db;

test.before(async () => {
    ctx = await startTestServer();
    admin = ctx.client();
    assert.equal((await admin('POST', '/setup', { username: 'admin', password: 'password123' })).status, 200);
    assert.equal((await admin('POST', '/users', { username: 'lena', password: 'password123', role: 'editor' })).status, 200);
    editor = ctx.client();
    assert.equal((await editor('POST', '/auth/login', { username: 'lena', password: 'password123' })).status, 200);
    db = require('../db').db;
});

test.after(async () => { await ctx.close(); });

function browser(endpoint) {
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.generateKeys();
    const auth = crypto.randomBytes(16);
    return { ecdh, auth, json: { endpoint, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } } };
}

const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
function decrypt(b, body) {
    const salt = body.subarray(0, 16);
    const idlen = body[20];
    const asPublic = body.subarray(21, 21 + idlen);
    const cipher = body.subarray(21 + idlen);
    const uaPublic = b.ecdh.getPublicKey();
    const prkKey = hmac(b.auth, b.ecdh.computeSecret(asPublic));
    const ikm = hmac(prkKey, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic, Buffer.from([1])]));
    const prk = hmac(salt, ikm);
    const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
    const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
    const decipher = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
    decipher.setAuthTag(cipher.subarray(cipher.length - 16));
    const plain = Buffer.concat([decipher.update(cipher.subarray(0, cipher.length - 16)), decipher.final()]);
    return JSON.parse(plain.subarray(0, plain.length - 1).toString());
}

/** Runs `fn` with the push services answered by `answer(url)` (status), every other request going out as usual. */
async function withPushServices(answer, fn) {
    const real = globalThis.fetch;
    const sent = [];
    globalThis.fetch = async (url, init) => {
        if (String(url).startsWith('https://')) {
            sent.push({ url: String(url), body: Buffer.from(init.body) });
            return new Response(null, { status: answer(String(url)) });
        }
        return real(url, init);
    };
    try {
        return { result: await fn(), sent };
    } finally {
        globalThis.fetch = real;
    }
}

test('admins only: editors and guests get 403', async () => {
    for (const [method, path] of [['GET', '/push/admin'], ['POST', '/push/admin/test'], ['POST', '/push/admin/preview']]) {
        assert.equal((await editor(method, path, method === 'GET' ? undefined : {})).status, 403, path);
    }
});

test('overview: every browser with account and push service, never the endpoint; the state of today', async () => {
    db.exec('DELETE FROM push_subscriptions');
    const mine = browser('https://fcm.googleapis.com/fcm/send/admin-1');
    const firefox = browser('https://updates.push.services.mozilla.com/wpush/v2/admin-2');
    const lena = browser('https://web.push.apple.com/lena-1');
    assert.equal((await admin('PUT', '/push/subscriptions', { ...mine.json, hour: 8 })).status, 200);
    assert.equal((await admin('PUT', '/push/subscriptions', firefox.json, { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0' })).status, 200);
    assert.equal((await editor('PUT', '/push/subscriptions', lena.json)).status, 200);
    const res = await admin('GET', '/push/admin');
    assert.equal(res.status, 200);
    assert.equal(res.body.key, true);
    assert.equal(res.body.users, 2);
    assert.equal(res.body.active, 3);
    assert.equal(res.body.reminded_today, 0);
    assert.deepEqual(res.body.browsers.map((b) => [b.username, b.service, b.device, b.hour, b.own, b.active]),
        [['admin', 'google', null, 8, true, true], ['admin', 'mozilla', 'Firefox · Windows', 9, true, true], ['lena', 'apple', null, 9, false, true]]);
    assert.ok(!JSON.stringify(res.body).includes('admin-1'), 'no endpoint');
    assert.ok(!JSON.stringify(res.body).includes(mine.json.keys.p256dh), 'no key');
    // a demoted account's browser rests
    db.prepare("UPDATE users SET role = 'guest' WHERE username = 'lena'").run();
    assert.equal((await admin('GET', '/push/admin')).body.active, 2);
    db.prepare("UPDATE users SET role = 'editor' WHERE username = 'lena'").run();
});

test('test to all: every browser gets "Erinnerungen sind eingeschaltet" with the admin name, a forgotten one is removed', async () => {
    const rows = db.prepare('SELECT endpoint FROM push_subscriptions ORDER BY id').all().map((r) => r.endpoint);
    const { result, sent } = await withPushServices((url) => (url.includes('apple') ? 410 : 201), () => admin('POST', '/push/admin/test', {}));
    assert.equal(result.status, 200);
    assert.deepEqual(result.body.results.map((r) => [r.username, r.service, r.device, r.ok, r.gone, r.status]),
        [['admin', 'google', null, true, false, 201], ['admin', 'mozilla', 'Firefox · Windows', true, false, 201], ['lena', 'apple', null, false, true, 410]]);
    assert.deepEqual(sent.map((s) => s.url).sort(), [...rows].sort());
    assert.equal(db.prepare('SELECT count(*) AS c FROM push_subscriptions').get().c, 2, 'the forgotten one is gone');
});

test('test to one browser; a wrong or unknown id is refused', async () => {
    const b = browser('https://fcm.googleapis.com/fcm/send/admin-one');
    assert.equal((await admin('PUT', '/push/subscriptions', b.json)).status, 200);
    const id = db.prepare('SELECT id FROM push_subscriptions WHERE endpoint = ?').get(b.json.endpoint).id;
    const { result, sent } = await withPushServices(() => 201, () => admin('POST', '/push/admin/test', { id }));
    assert.equal(result.status, 200);
    assert.equal(sent.length, 1);
    const message = decrypt(b, sent[0].body);
    assert.deepEqual([message.title, message.body, message.tag], ['Erinnerungen sind eingeschaltet', 'Test von admin', 'push-test']);
    assert.equal((await admin('POST', '/push/admin/test', { id: 999999 })).status, 404);
    assert.equal((await admin('POST', '/push/admin/test', { id: 'x' })).status, 400);
    assert.equal((await admin('POST', '/push/admin/test', { id: -1 })).status, 400);
    // a push service that refuses (403) is reported, the browser stays
    const refused = await withPushServices(() => 403, () => admin('POST', '/push/admin/test', { id }));
    assert.deepEqual(refused.result.body.results.map((r) => [r.ok, r.gone, r.status]), [[false, false, 403]]);
    assert.equal(db.prepare('SELECT count(*) AS c FROM push_subscriptions WHERE id = ?').get(id).c, 1);
});

test('preview: today\'s reminder of the admin\'s own browsers, titled "Vorschau", with every overdue pre-order; nothing stored', async () => {
    db.exec('DELETE FROM push_subscriptions');
    const own = browser('https://fcm.googleapis.com/fcm/send/admin-preview');
    const other = browser('https://fcm.googleapis.com/fcm/send/lena-preview');
    assert.equal((await admin('PUT', '/push/subscriptions', { ...own.json, volumes: false, episodes: false, loans: false, announced: false })).status, 200);
    assert.equal((await editor('PUT', '/push/subscriptions', other.json)).status, 200);

    // nothing to report: one message says so
    let { result, sent } = await withPushServices(() => 201, () => admin('POST', '/push/admin/preview', {}));
    assert.equal(result.status, 200);
    assert.deepEqual(sent.map((s) => s.url), [own.json.endpoint], 'only the own browsers');
    assert.deepEqual(result.body.results.map((r) => [r.ok, r.messages]), [[true, 1]]);
    let message = decrypt(own, sent[0].body);
    assert.deepEqual([message.title, message.body], ['Vorschau', 'Heute gäbe es nichts zu melden']);

    // a pre-order 9 days after its date (between the two reminder days): the preview names it anyway
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const add = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
    const series = (await admin('POST', '/mangas', { title: 'Vorschaureihe' })).body.id;
    assert.equal((await admin('POST', '/volumes', { manga_id: series, volume_number: '3', status: 'Vorbestellt', release_date: add(today, -9) })).status, 200);
    assert.equal((await admin('POST', '/volumes', { manga_id: series, volume_number: '4', status: 'Vorbestellt', release_date: add(today, -2) })).status, 200);
    ({ result, sent } = await withPushServices(() => 201, () => admin('POST', '/push/admin/preview', {})));
    assert.deepEqual(result.body.results.map((r) => [r.ok, r.messages]), [[true, 1]]);
    message = decrypt(own, sent[0].body);
    assert.equal(message.title, 'Vorschau · Schon angekommen?');
    assert.equal(message.body, 'Vorschaureihe Band 3 – seit 9 Tagen erschienen', 'not before day 5');
    assert.match(message.tag, /^preview-/);
    assert.equal(db.prepare('SELECT last_day FROM push_subscriptions WHERE endpoint = ?').get(own.json.endpoint).last_day, null, 'nothing stored');
});
