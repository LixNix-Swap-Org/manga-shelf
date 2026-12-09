// Web Push of the release-day reminders (services/push.js, routes/push.js): encryption (RFC 8291) checked by decrypting
// as the browser would, the VAPID signature, the subscription routes and the daily run.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { startTestServer } = require('./helpers');

let ctx;
let admin;
let guest;
let db;
let push;

test.before(async () => {
    ctx = await startTestServer();
    admin = ctx.client();
    assert.equal((await admin('POST', '/setup', { username: 'admin', password: 'password123' })).status, 200);
    assert.equal((await admin('POST', '/users', { username: 'gast', password: 'password123', role: 'guest' })).status, 200);
    guest = ctx.client();
    assert.equal((await guest('POST', '/auth/login', { username: 'gast', password: 'password123' })).status, 200);
    db = require('../db').db;
    push = require('../services/push');
});

test.after(async () => { await ctx.close(); });

/** A browser's side: its key pair and auth secret, and the subscription JSON it would send. */
function browser(endpoint = 'https://fcm.googleapis.com/fcm/send/abc123') {
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.generateKeys();
    const auth = crypto.randomBytes(16);
    return {
        ecdh,
        auth,
        json: { endpoint, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } }
    };
}

const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();

/** RFC 8291 decryption as the browser does it. */
function decrypt(b, body) {
    const salt = body.subarray(0, 16);
    const rs = body.readUInt32BE(16);
    const idlen = body[20];
    const asPublic = body.subarray(21, 21 + idlen);
    const cipher = body.subarray(21 + idlen);
    assert.equal(rs, 4096);
    const uaPublic = b.ecdh.getPublicKey();
    const shared = b.ecdh.computeSecret(asPublic);
    const prkKey = hmac(b.auth, shared);
    const ikm = hmac(prkKey, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic, Buffer.from([1])]));
    const prk = hmac(salt, ikm);
    const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
    const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
    const decipher = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
    decipher.setAuthTag(cipher.subarray(cipher.length - 16));
    const plain = Buffer.concat([decipher.update(cipher.subarray(0, cipher.length - 16)), decipher.final()]);
    assert.equal(plain[plain.length - 1], 2, 'last record delimiter');
    return plain.subarray(0, plain.length - 1).toString();
}

test('encryption: the browser decrypts what the server encrypts', () => {
    const b = browser();
    const body = push.encryptPayload({ p256dh: b.json.keys.p256dh, auth: b.json.keys.auth }, JSON.stringify({ title: 'Hallo', body: 'Welt' }));
    assert.deepEqual(JSON.parse(decrypt(b, body)), { title: 'Hallo', body: 'Welt' });
    assert.throws(() => push.encryptPayload({ p256dh: 'AAAA', auth: b.json.keys.auth }, 'x'));
});

test('VAPID: one key pair per server, the JWT is signed for the endpoint origin', () => {
    const keys = push.vapidKeys(db);
    assert.equal(push.vapidKeys(db).publicKey, keys.publicKey, 'kept in app_settings');
    const header = push.vapidAuthorization('https://fcm.googleapis.com/fcm/send/x', keys, Date.UTC(2026, 0, 1));
    const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header);
    assert.ok(m, header);
    assert.equal(m[4], keys.publicKey);
    const claims = JSON.parse(Buffer.from(m[2], 'base64url').toString());
    assert.equal(claims.aud, 'https://fcm.googleapis.com');
    assert.equal(claims.exp, Date.UTC(2026, 0, 1) / 1000 + 12 * 3600);
    const raw = Buffer.from(keys.publicKey, 'base64url');
    const pub = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') }, format: 'jwk' });
    assert.ok(crypto.verify('sha256', Buffer.from(`${m[1]}.${m[2]}`), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(m[3], 'base64url')));
});

test('VAPID: the private key is stored sealed; a plain one is sealed on first use; one sealed elsewhere makes a new pair and drops the subscriptions', async () => {
    const read = () => db.prepare('SELECT value FROM app_settings WHERE key = ?').get(push.VAPID_KEY).value;
    const keys = push.vapidKeys(db);
    const stored = read();
    const jwk = JSON.parse(stored);
    assert.equal(typeof jwk.sealed, 'string');
    assert.equal(jwk.jwk, undefined);
    const d = keys.privateKey.export({ format: 'jwk' }).d;
    assert.ok(!stored.includes(d), 'the private key is not in the database in plain text');

    // stored in plain text by 4.2.0: same key pair, sealed afterwards
    db.prepare('UPDATE app_settings SET value = ? WHERE key = ?').run(JSON.stringify({ jwk: keys.privateKey.export({ format: 'jwk' }) }), push.VAPID_KEY);
    assert.equal(push.vapidKeys(db).publicKey, keys.publicKey);
    assert.ok(!read().includes(d));
    assert.equal(push.vapidKeys(db).publicKey, keys.publicKey);

    // sealed with another secret (a backup from another server): a new pair, the old subscriptions cannot be reached
    const b = browser('https://fcm.googleapis.com/fcm/send/sealed-elsewhere');
    assert.equal((await admin('PUT', '/push/subscriptions', b.json)).status, 200);
    const { seal } = require('../utils/secretBox');
    db.prepare('UPDATE app_settings SET value = ? WHERE key = ?').run(JSON.stringify({ sealed: seal(JSON.stringify(keys.privateKey.export({ format: 'jwk' })), 'ein-anderes-geheimnis-0123456789abcdef') }), push.VAPID_KEY);
    const fresh = push.vapidKeys(db);
    assert.notEqual(fresh.publicKey, keys.publicKey);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').get().n, 0);
    assert.equal(push.vapidKeys(db).publicKey, fresh.publicKey, 'the new pair is kept');
});

test('only https endpoints of the known push services', () => {
    for (const ok of ['https://fcm.googleapis.com/fcm/send/1', 'https://updates.push.services.mozilla.com/wpush/v2/x',
        'https://web.push.apple.com/abc', 'https://jmt17.google.com/fcm/send/x', 'https://wns2-par02p.notify.windows.com/w/?token=1']) assert.ok(push.isPushEndpoint(ok), ok);
    for (const bad of ['http://fcm.googleapis.com/x', 'https://evil.example/fcm.googleapis.com', 'https://fcm.googleapis.com.evil.example/x',
        'https://127.0.0.1/x', 'https://google.com/x', 'https://evil.google.com/x', 'https://user:pw@fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'nonsense', '']) assert.ok(!push.isPushEndpoint(bad), bad);
});

test('deviceOf: browser and system from the user agent, nothing else of it', () => {
    const cases = [
        ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', 'Chrome · Windows'],
        ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0', 'Edge · Windows'],
        ['Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36', 'Chrome · Android'],
        ['Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36', 'Samsung Internet · Android'],
        ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1', 'Safari · iOS'],
        ['Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15', 'Safari · macOS'],
        ['Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0', 'Firefox · Linux'],
        ['Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 OPR/115.0.0.0', 'Opera · Linux']
    ];
    for (const [ua, want] of cases) assert.equal(push.deviceOf(ua), want, ua);
    assert.equal(push.deviceOf('node'), null);
    assert.equal(push.deviceOf(''), null);
    assert.equal(push.deviceOf(undefined), null);
});

test('subscribe keeps only "Browser · System", a later PUT without a user agent keeps it', async () => {
    const b = browser('https://fcm.googleapis.com/fcm/send/device-test');
    const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
    assert.equal((await admin('PUT', '/push/subscriptions', b.json, { 'User-Agent': ua })).status, 200);
    const device = () => db.prepare('SELECT device FROM push_subscriptions WHERE endpoint = ?').get(b.json.endpoint).device;
    assert.equal(device(), 'Chrome · Windows');
    assert.equal((await admin('PUT', '/push/subscriptions', b.json, { 'User-Agent': 'node' })).status, 200);
    assert.equal(device(), 'Chrome · Windows');
    assert.equal((await admin('DELETE', '/push/subscriptions', { endpoint: b.json.endpoint })).status, 200);
});

test('routes: key, subscribe, status, test message, unsubscribe; guests and foreign endpoints are refused', async () => {
    const b = browser('https://fcm.googleapis.com/fcm/send/route-test');
    const key = await admin('GET', '/push/key');
    assert.equal(key.status, 200);
    assert.equal(Buffer.from(key.body.publicKey, 'base64url').length, 65);
    assert.equal((await guest('GET', '/push/key')).status, 403);
    assert.equal((await guest('PUT', '/push/subscriptions', b.json)).status, 403);

    assert.equal((await admin('PUT', '/push/subscriptions', { ...b.json, endpoint: 'https://example.com/x' })).status, 400);
    assert.equal((await admin('PUT', '/push/subscriptions', { ...b.json, keys: { p256dh: 'abc', auth: 'abc' } })).status, 400);
    const texts = { title: 'New today', volume: 'Vol. {num}', bogus: 'x', episode: 'y'.repeat(500) };
    assert.equal((await admin('PUT', '/push/subscriptions', { ...b.json, texts })).status, 200);
    assert.equal((await admin('PUT', '/push/subscriptions', { ...b.json, texts })).status, 200, 'again: one row');
    const rows = db.prepare('SELECT * FROM push_subscriptions WHERE endpoint = ?').all(b.json.endpoint);
    assert.equal(rows.length, 1);
    assert.deepEqual(JSON.parse(rows[0].texts), { title: 'New today', volume: 'Vol. {num}' });
    const prefs = { hour: 9, mode: 'day', weekend: 'same', volumes: true, episodes: true, loans: true, announced: true, preorders: true, seasons: true, admin: true };
    assert.deepEqual((await admin('POST', '/push/subscriptions/status', { endpoint: b.json.endpoint })).body, { subscribed: true, ...prefs });
    // the hour: set with the PUT, kept by a PUT without it, checked
    assert.equal((await admin('PUT', '/push/subscriptions', { ...b.json, hour: 24 })).status, 400);
    assert.equal((await admin('PUT', '/push/subscriptions', { ...b.json, hour: 7.5 })).status, 400);
    // only a number or a string of digits: Number() would read these as 0, 1, 16 and 10 o'clock
    for (const hour of ['', '  ', true, [], '0x10', '1e1', '-1', '8.0']) {
        const res = await admin('PUT', '/push/subscriptions', { ...b.json, hour });
        assert.equal(res.status, 400, `hour ${JSON.stringify(hour)}`);
        assert.equal(res.body.code, 'PUSH_HOUR');
    }
    assert.equal((await admin('PUT', '/push/subscriptions', { ...b.json, texts, hour: ' 8 ' })).status, 200);
    assert.equal((await admin('POST', '/push/subscriptions/status', { endpoint: b.json.endpoint })).body.hour, 8);
    assert.equal((await admin('PUT', '/push/subscriptions', { ...b.json, texts, hour: 20 })).status, 200);
    assert.equal((await admin('PUT', '/push/subscriptions', { ...b.json, texts })).status, 200);
    assert.deepEqual((await admin('POST', '/push/subscriptions/status', { endpoint: b.json.endpoint })).body, { subscribed: true, ...prefs, hour: 20 });
    // when and what: checked, left out = kept
    assert.equal((await admin('PUT', '/push/subscriptions', { ...b.json, mode: 'month' })).status, 400);
    assert.equal((await admin('PUT', '/push/subscriptions', { ...b.json, loans: 'no' })).status, 400);
    assert.equal((await admin('PUT', '/push/subscriptions', { ...b.json, texts, mode: 'week', loans: false })).status, 200);
    assert.equal((await admin('PUT', '/push/subscriptions', { ...b.json, texts })).status, 200);
    assert.deepEqual((await admin('POST', '/push/subscriptions/status', { endpoint: b.json.endpoint })).body, { subscribed: true, ...prefs, hour: 20, mode: 'week', loans: false });

    // the test message goes to the real push service in production; here the endpoint is unreachable, so it fails softly
    const realFetch = globalThis.fetch;
    let sent = null;
    globalThis.fetch = async (url, init) => {
        if (String(url).startsWith('https://fcm.googleapis.com/')) { sent = { url, init }; return new Response(null, { status: 201 }); }
        return realFetch(url, init);
    };
    try {
        const res = await admin('POST', '/push/test', { endpoint: b.json.endpoint });
        assert.deepEqual(res.body, { success: true, gone: false });
    } finally {
        globalThis.fetch = realFetch;
    }
    assert.equal(sent.init.headers['Content-Encoding'], 'aes128gcm');
    assert.match(sent.init.headers.Authorization, /^vapid t=/);
    assert.equal(JSON.parse(decrypt(b, sent.init.body)).title, push.DEFAULT_TEXTS.test);
    assert.equal((await admin('POST', '/push/test', { endpoint: 'https://fcm.googleapis.com/fcm/send/other' })).status, 404);

    assert.deepEqual((await admin('DELETE', '/push/subscriptions', { endpoint: b.json.endpoint })).body, { success: true, removed: 1 });
    assert.deepEqual((await admin('POST', '/push/subscriptions/status', { endpoint: b.json.endpoint })).body, { subscribed: false });
});

test('daily run: today\'s radar volumes and followed episodes, once per day, from each browser\'s hour; gone subscriptions are deleted', async () => {
    db.exec('DELETE FROM push_subscriptions');
    const tz = 'Europe/Berlin';
    const now = new Date();
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
    const series = (await admin('POST', '/mangas', { title: 'Pushreihe' })).body.id;
    assert.equal((await admin('POST', '/volumes', { manga_id: series, volume_number: '4', status: 'Vorbestellt', release_date: day })).status, 200);
    assert.equal((await admin('POST', '/volumes', { manga_id: series, volume_number: '5', status: 'Vorbestellt', release_date: '2999-01-01' })).status, 200);
    const me = db.prepare("SELECT id FROM users WHERE username = 'admin'").get().id;
    const airing = Math.floor(now.getTime() / 1000);
    const animeId = db.prepare("INSERT INTO animes (title, title_de, next_airing_episode, next_airing_at) VALUES ('Frieren', 'Frieren DE', 7, ?)").run(airing).lastInsertRowid;
    db.prepare("INSERT INTO anime_progress (anime_id, user_id, status) VALUES (?, ?, 'Schaue')").run(animeId, me);

    const live = browser('https://fcm.googleapis.com/fcm/send/live');
    const dead = browser('https://updates.push.services.mozilla.com/wpush/v2/dead');
    const late = browser('https://fcm.googleapis.com/fcm/send/late');
    assert.equal((await admin('PUT', '/push/subscriptions', { ...live.json, texts: { title: 'New today', volume: 'Vol. {num}', episode: '{title} ep. {episode}' } })).status, 200);
    assert.equal((await admin('PUT', '/push/subscriptions', dead.json)).status, 200);
    assert.equal((await admin('PUT', '/push/subscriptions', { ...late.json, hour: 18 })).status, 200);

    const sent = [];
    const fetchImpl = async (url, init) => {
        sent.push({ url, body: init.body });
        return new Response(null, { status: String(url).includes('dead') ? 410 : 201 });
    };
    const { createCtx } = require('../db');
    const at = (hour) => {
        // `hour`:30 Berlin time today
        const probe = new Date(`${day}T${String(hour).padStart(2, '0')}:30:00Z`);
        const offset = Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).format(probe)) - hour;
        return new Date(probe.getTime() - offset * 3600 * 1000);
    };
    db.prepare('DELETE FROM app_settings WHERE key = ?').run(push.DAY_KEY);

    assert.equal(await push.runPushRemindersIfDue({ db, createCtx, now: at(8), timeZone: tz, fetchImpl }), null, 'before 9:00');
    const report = await push.runPushRemindersIfDue({ db, createCtx, now: at(9), timeZone: tz, fetchImpl });
    assert.deepEqual(report, { sent: 1, gone: 1, skipped: 0 });
    const message = JSON.parse(decrypt(live, sent.find(s => s.url.includes('live')).body));
    assert.equal(message.title, 'New today');
    assert.equal(message.body, 'Pushreihe – Vol. 4\nFrieren DE ep. 7');
    assert.equal(message.url, '/?view=radar');
    assert.equal(message.tag, `release-day-${day}`);
    assert.equal(sent.some(s => s.url.includes('late')), false, 'the 18:00 browser waits');
    assert.equal(db.prepare('SELECT count(*) AS c FROM push_subscriptions').get().c, 2, 'the 410 one is gone');
    assert.equal(db.prepare('SELECT value FROM app_settings WHERE key = ?').get(push.DAY_KEY), undefined, 'one browser still open');
    assert.equal(await push.runPushRemindersIfDue({ db, createCtx, now: at(10), timeZone: tz, fetchImpl }), null, 'once a day, the late one not yet due');
    assert.deepEqual(await push.runPushRemindersIfDue({ db, createCtx, now: at(18), timeZone: tz, fetchImpl }), { sent: 1, gone: 0, skipped: 0 });
    assert.equal(sent.filter(s => s.url.includes('late')).length, 1);
    assert.equal(sent.filter(s => s.url.includes('live')).length, 1, 'the 9:00 browser only once');
    assert.equal(db.prepare('SELECT value FROM app_settings WHERE key = ?').get(push.DAY_KEY).value, day);
    assert.equal(await push.runPushRemindersIfDue({ db, createCtx, now: at(19), timeZone: tz, fetchImpl }), null);
});

test('modes: the day before, once a week, and overdue lendings', async () => {
    db.exec('DELETE FROM push_subscriptions');
    const tz = 'Europe/Berlin';
    const { createCtx } = require('../db');
    const add = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    // a release day 10–16 days ahead whose Monday is still in the future (the radar shows upcoming volumes)
    let release = add(today, 10);
    while (new Date(`${release}T12:00:00Z`).getUTCDay() !== 3) release = add(release, 1); // a Wednesday
    const monday = add(release, -2);
    const atDay = (day, hour) => {
        const probe = new Date(`${day}T${String(hour).padStart(2, '0')}:30:00Z`);
        const offset = Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).format(probe)) - hour;
        return new Date(probe.getTime() - offset * 3600 * 1000);
    };
    const series = (await admin('POST', '/mangas', { title: 'Modusreihe' })).body.id;
    assert.equal((await admin('POST', '/volumes', { manga_id: series, volume_number: '2', status: 'Vorbestellt', release_date: release })).status, 200);
    const owned = (await admin('POST', '/volumes', { manga_id: series, volume_number: '1', status: 'Vorhanden' })).body.id;
    // lent 90 days (the default loan period) before the release day: overdue from that day on
    db.prepare("UPDATE volume_copies SET lent_to_name = 'Oma', lent_at = ? WHERE volume_id = ?").run(add(release, -90), owned);

    const eve = browser('https://fcm.googleapis.com/fcm/send/eve');
    const week = browser('https://fcm.googleapis.com/fcm/send/week');
    const day = browser('https://fcm.googleapis.com/fcm/send/day');
    const loansOnly = browser('https://fcm.googleapis.com/fcm/send/loans');
    assert.equal((await admin('PUT', '/push/subscriptions', { ...eve.json, mode: 'eve', loans: false, announced: false, preorders: false })).status, 200);
    assert.equal((await admin('PUT', '/push/subscriptions', { ...week.json, mode: 'week', announced: false, preorders: false })).status, 200);
    assert.equal((await admin('PUT', '/push/subscriptions', { ...day.json, loans: false, announced: false, preorders: false })).status, 200);
    assert.equal((await admin('PUT', '/push/subscriptions', { ...loansOnly.json, volumes: false, episodes: false, announced: false, preorders: false })).status, 200);

    let sent = [];
    const fetchImpl = async (url, init) => { sent.push({ url, body: init.body }); return new Response(null, { status: 201 }); };
    const runAt = async (d) => {
        sent = [];
        db.prepare('DELETE FROM app_settings WHERE key = ?').run(push.DAY_KEY);
        await push.runPushRemindersIfDue({ db, createCtx, now: atDay(d, 10), timeZone: tz, fetchImpl });
        const got = {};
        for (const [name, b] of Object.entries({ eve, week, day, loansOnly })) {
            const hit = sent.find(s => s.url.endsWith(`/${name === 'loansOnly' ? 'loans' : name}`));
            if (hit) got[name] = JSON.parse(decrypt(b, hit.body));
        }
        return got;
    };

    let got = await runAt(monday);
    assert.deepEqual(Object.keys(got), ['week'], 'Monday: only the weekly one');
    assert.equal(got.week.title, 'Diese Woche');
    assert.equal(got.week.body, 'Mi Modusreihe – Band 2');

    got = await runAt(add(release, -1));
    assert.deepEqual(Object.keys(got), ['eve'], 'the day before: only the evening one; the weekly one waits for next Monday');
    assert.equal(got.eve.title, 'Morgen erscheint');
    assert.equal(got.eve.body, 'Modusreihe – Band 2');

    got = await runAt(release);
    assert.deepEqual(Object.keys(got).sort(), ['day', 'loansOnly']);
    assert.equal(got.day.title, 'Heute neu erschienen');
    assert.equal(got.day.body, 'Modusreihe – Band 2');
    assert.equal(got.loansOnly.title, 'Ausleihe überfällig');
    assert.equal(got.loansOnly.body, 'Modusreihe Band 1 – seit 90 Tagen bei Oma');

    got = await runAt(add(release, 1));
    assert.deepEqual(got, {}, 'an overdue lending is reported once, not every day');

    got = await runAt(add(monday, 7));
    assert.deepEqual(Object.keys(got), ['week'], 'next Monday: the weekly one again');
    assert.equal(got.week.title, 'Ausleihe überfällig');
    assert.equal(got.week.body, 'Modusreihe Band 1 – seit 95 Tagen bei Oma', 'weekly lists every overdue lending');
});

test('buildMessage: no message without releases, more than six lines are folded', () => {
    const texts = push.textsOf(null);
    assert.equal(push.buildMessage({ volumes: [], episodes: [] }, texts, '2026-01-01'), null);
    const volumes = Array.from({ length: 8 }, (_, i) => ({ manga_title: 'Reihe', volume_number: String(i + 1) }));
    const msg = push.buildMessage({ volumes, episodes: [] }, texts, '2026-01-01');
    assert.equal(msg.body.split('\n').length, 6);
    assert.equal(msg.body.split('\n').at(-1), '+ 3 weitere');
    const box = push.buildMessage({ volumes: [{ manga_title: 'R', volume_number: '2', type: 'schuber' }, { manga_title: 'R', volume_number: 'Vollschuber 1-5' }], episodes: [] }, texts, 'd');
    assert.equal(box.body, 'R – Schuber 2\nR – Vollschuber 1-5');
});

test('an episode that aired before the reminder hour still counts (anime_airings), without doubles', async () => {
    const tz = 'Europe/Berlin';
    const { createCtx } = require('../db');
    const me = db.prepare("SELECT id, username, role FROM users WHERE username = 'admin'").get();
    const day = '2031-03-12';
    // 03:00 Berlin (CET, UTC+1): aired and moved to anime_airings by the refresh before the 9:00 reminder
    const early = Math.floor(Date.parse(`${day}T02:00:00Z`) / 1000);
    const late = Math.floor(Date.parse(`${day}T17:00:00Z`) / 1000);
    const nextWeek = Math.floor(Date.parse('2031-03-19T02:00:00Z') / 1000);
    const yesterday = Math.floor(Date.parse('2031-03-11T02:00:00Z') / 1000);
    const a = db.prepare("INSERT INTO animes (title, next_airing_episode, next_airing_at) VALUES ('Fruehaus', 4, ?)").run(nextWeek).lastInsertRowid;
    const b = db.prepare("INSERT INTO animes (title, next_airing_episode, next_airing_at) VALUES ('Abendserie', 9, ?)").run(late).lastInsertRowid;
    const c = db.prepare("INSERT INTO animes (title) VALUES ('Nicht verfolgt')").run().lastInsertRowid;
    db.prepare('INSERT INTO anime_airings (anime_id, episode, at) VALUES (?, 2, ?), (?, 3, ?), (?, 9, ?), (?, 1, ?)').run(a, yesterday, a, early, b, late, c, early);
    for (const id of [a, b]) db.prepare("INSERT INTO anime_progress (anime_id, user_id, status) VALUES (?, ?, 'Schaue')").run(id, me.id);
    const actx = createCtx({ user: me });
    actx.config.appTimeZone = tz;
    const { episodes } = push.releasesBetween(actx, day, day);
    assert.deepEqual(episodes.map(e => `${e.title} ${e.episode}`), ['Fruehaus 3', 'Abendserie 9']);
});

test('a browser switched on after today\'s run still gets today\'s reminder; demoted accounts get none and can still switch off', async () => {
    db.exec('DELETE FROM push_subscriptions');
    const tz = 'Europe/Berlin';
    const now = new Date();
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
    const series = (await admin('POST', '/mangas', { title: 'Spätreihe' })).body.id;
    assert.equal((await admin('POST', '/volumes', { manga_id: series, volume_number: '2', status: 'Vorbestellt', release_date: day })).status, 200);
    const { createCtx } = require('../db');
    const at = (hour) => {
        const probe = new Date(`${day}T${String(hour).padStart(2, '0')}:30:00Z`);
        const offset = Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).format(probe)) - hour;
        return new Date(probe.getTime() - offset * 3600 * 1000);
    };
    const sent = [];
    const fetchImpl = async (url) => { sent.push(String(url)); return new Response(null, { status: 201 }); };
    const run = (hour) => push.runPushRemindersIfDue({ db, createCtx, now: at(hour), timeZone: tz, fetchImpl });

    const first = browser('https://fcm.googleapis.com/fcm/send/first');
    assert.equal((await admin('PUT', '/push/subscriptions', first.json)).status, 200);
    db.prepare('DELETE FROM app_settings WHERE key = ?').run(push.DAY_KEY);
    assert.deepEqual(await run(9), { sent: 1, gone: 0, skipped: 0 });
    assert.equal(db.prepare('SELECT value FROM app_settings WHERE key = ?').get(push.DAY_KEY).value, day, 'the day is done');

    // switched on at noon for 12:00: the next hourly check sends it the same day
    const later = browser('https://fcm.googleapis.com/fcm/send/later');
    assert.equal((await admin('PUT', '/push/subscriptions', { ...later.json, hour: 12 })).status, 200);
    assert.deepEqual(await run(13), { sent: 1, gone: 0, skipped: 0 });
    assert.equal(sent.filter((u) => u.includes('later')).length, 1);
    assert.equal(sent.filter((u) => u.includes('first')).length, 1, 'the 9:00 browser only once');

    // an editor demoted to guest: no reminder, and the day is not kept open for them
    assert.equal((await admin('POST', '/users', { username: 'herab', password: 'password123', role: 'editor' })).status, 200);
    const demoted = ctx.client();
    assert.equal((await demoted('POST', '/auth/login', { username: 'herab', password: 'password123' })).status, 200);
    const theirs = browser('https://fcm.googleapis.com/fcm/send/demoted');
    assert.equal((await demoted('PUT', '/push/subscriptions', theirs.json)).status, 200);
    db.prepare("UPDATE users SET role = 'guest' WHERE username = 'herab'").run();
    assert.equal(await run(14), null, 'nothing due for admins and editors');
    assert.equal(sent.some((u) => u.includes('demoted')), false);
    // the guest still sees and ends the subscription (switch, logout)
    assert.deepEqual((await demoted('POST', '/push/subscriptions/status', { endpoint: theirs.json.endpoint })).body.subscribed, true);
    assert.deepEqual((await demoted('DELETE', '/push/subscriptions', { endpoint: theirs.json.endpoint })).body, { success: true, removed: 1 });
    assert.equal((await demoted('PUT', '/push/subscriptions', theirs.json)).status, 403, 'switching on stays for editors');
});

test('lendings: a new browser hears of the ones overdue already, once; a release day sends them apart; the text names the longest time away', async () => {
    db.exec('DELETE FROM push_subscriptions');
    const tz = 'Europe/Berlin';
    const { createCtx } = require('../db');
    const add = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const release = add(today, 3);
    const atDay = (day, hour) => {
        const probe = new Date(`${day}T${String(hour).padStart(2, '0')}:30:00Z`);
        const offset = Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).format(probe)) - hour;
        return new Date(probe.getTime() - offset * 3600 * 1000);
    };
    const series = (await admin('POST', '/mangas', { title: 'Leihreihe' })).body.id;
    const lend = async (number, lentAt) => {
        const id = (await admin('POST', '/volumes', { manga_id: series, volume_number: number, status: 'Vorhanden' })).body.id;
        db.prepare("UPDATE volume_copies SET lent_to_name = 'Tante', lent_at = ? WHERE volume_id = ?").run(lentAt, id);
    };
    // band 1 away for 120 days, band 2 for 95 by the release day: both overdue (90 days) before the browser is switched on
    await lend('1', add(release, -120));
    await lend('2', add(release, -95));
    // band 3 becomes overdue on the release day itself
    await lend('3', add(release, -90));
    assert.equal((await admin('POST', '/volumes', { manga_id: series, volume_number: '4', status: 'Vorbestellt', release_date: release })).status, 200);

    let sent = [];
    const fetchImpl = async (url, init) => { sent.push({ url, body: init.body }); return new Response(null, { status: 201 }); };
    const runAt = async (d, b) => {
        sent = [];
        db.prepare('DELETE FROM app_settings WHERE key = ?').run(push.DAY_KEY);
        await push.runPushRemindersIfDue({ db, createCtx, now: atDay(d, 10), timeZone: tz, fetchImpl });
        return sent.map((s) => JSON.parse(decrypt(b, s.body)));
    };

    const fresh = browser('https://fcm.googleapis.com/fcm/send/fresh');
    assert.equal((await admin('PUT', '/push/subscriptions', { ...fresh.json, volumes: false, episodes: false, announced: false, preorders: false })).status, 200);
    let got = await runAt(add(release, -1), fresh);
    assert.equal(got.length, 1, 'the first reminder names what is overdue already');
    assert.equal(got[0].title, 'Ausleihe überfällig');
    assert.equal(got[0].body, 'Leihreihe Band 1, 2 – seit 119 Tagen bei Tante', 'the longest time away, not the newest lending');
    assert.equal(got[0].tag, `loan-day-${add(release, -1)}`);

    db.exec('DELETE FROM push_subscriptions');
    const both = browser('https://fcm.googleapis.com/fcm/send/both');
    assert.equal((await admin('PUT', '/push/subscriptions', { ...both.json, announced: false, preorders: false })).status, 200);
    db.prepare('UPDATE push_subscriptions SET last_day = ?').run(add(release, -1));
    got = await runAt(release, both);
    assert.deepEqual(got.map((m) => m.title), ['Heute neu erschienen', 'Ausleihe überfällig'], 'two notifications, each under its own title');
    assert.equal(got[0].body, 'Leihreihe – Band 4');
    assert.equal(got[1].body, 'Leihreihe Band 1, 2, 3 – seit 120 Tagen bei Tante', 'band 3 newly overdue brings the group again');
    assert.notEqual(got[0].tag, got[1].tag);

    got = await runAt(add(release, 1), both);
    assert.deepEqual(got, [], 'nothing new the day after');

    // a failed second message keeps the day open; the retry sends both again under the same tags
    db.prepare('UPDATE push_subscriptions SET last_day = ?').run(add(release, -1));
    let calls = 0;
    sent = [];
    db.prepare('DELETE FROM app_settings WHERE key = ?').run(push.DAY_KEY);
    const flaky = async (url, init) => { calls++; sent.push({ url, body: init.body }); return new Response(null, { status: calls === 2 ? 500 : 201 }); };
    assert.deepEqual(await push.runPushRemindersIfDue({ db, createCtx, now: atDay(release, 10), timeZone: tz, fetchImpl: flaky }), { sent: 0, gone: 0, skipped: 0 });
    assert.equal(db.prepare('SELECT last_day FROM push_subscriptions').get().last_day, add(release, -1), 'still due');
    got = await runAt(release, both);
    assert.equal(got.length, 2);
});

test('announced volumes: the first look only remembers, a new date in the radar comes once; overdue pre-orders after 5 and 14 days; weekend', async () => {
    db.exec('DELETE FROM push_subscriptions');
    const tz = 'Europe/Berlin';
    const { createCtx } = require('../db');
    const add = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    // a Wednesday in the coming weeks, so the weekend is ahead of it; three weeks out, so the pre-order of the
    // modes test (a Wednesday 10–16 days ahead) is never the day before and never shows up as overdue here
    let wednesday = add(today, 21);
    while (new Date(`${wednesday}T12:00:00Z`).getUTCDay() !== 3) wednesday = add(wednesday, 1);
    const atDay = (day, hour) => {
        const probe = new Date(`${day}T${String(hour).padStart(2, '0')}:30:00Z`);
        const offset = Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).format(probe)) - hour;
        return new Date(probe.getTime() - offset * 3600 * 1000);
    };
    const series = (await admin('POST', '/mangas', { title: 'Ankündigungsreihe' })).body.id;
    // only this series' pre-orders: those of the earlier tests would reach day 5 or 14 on some of the days below,
    // depending on today's date
    db.prepare("UPDATE volumes SET status = 'Vorhanden' WHERE status IN ('Vorbestellt', 'Bestellt') AND manga_id <> ?").run(series);
    const far = add(wednesday, 30);
    assert.equal((await admin('POST', '/volumes', { manga_id: series, volume_number: '1', status: 'Erscheint bald', release_date: far })).status, 200);

    let sent = [];
    const fetchImpl = async (url, init) => { sent.push({ url, body: init.body }); return new Response(null, { status: 201 }); };
    const runAt = async (d, b, hour = 10) => {
        sent = [];
        db.prepare('DELETE FROM app_settings WHERE key = ?').run(push.DAY_KEY);
        await push.runPushRemindersIfDue({ db, createCtx, now: atDay(d, hour), timeZone: tz, fetchImpl });
        return sent.map((s) => JSON.parse(decrypt(b, s.body)));
    };
    const b = browser('https://fcm.googleapis.com/fcm/send/announce');
    assert.equal((await admin('PUT', '/push/subscriptions', { ...b.json, volumes: false, episodes: false, loans: false })).status, 200);
    const status = (await admin('POST', '/push/subscriptions/status', { endpoint: b.json.endpoint })).body;
    assert.equal(status.announced, true);
    assert.equal(status.preorders, true);
    assert.equal(status.weekend, 'same');

    assert.deepEqual(await runAt(wednesday, b), [], 'what the radar had at the first look is known already');
    assert.equal(db.prepare('SELECT announced_from FROM push_subscriptions').get().announced_from, wednesday);

    // a new volume with a date, and one whose date is only a month: only the dated one is announced
    assert.equal((await admin('POST', '/volumes', { manga_id: series, volume_number: '2', status: 'Erscheint bald', release_date: add(far, 31) })).status, 200);
    assert.equal((await admin('POST', '/volumes', { manga_id: series, volume_number: '3', status: 'Erscheint bald', release_date: far.slice(0, 7) })).status, 200);
    let got = await runAt(add(wednesday, 1), b);
    assert.equal(got.length, 1);
    assert.equal(got[0].title, 'Neu angekündigt');
    const [, m, d] = add(far, 31).split('-').map(Number);
    assert.equal(got[0].body, `Ankündigungsreihe – Band 2 · ${d}. ${push.DEFAULT_TEXTS.months.split(',')[m - 1]}`);
    assert.equal(got[0].tag, `announced-${add(wednesday, 1)}`);
    assert.deepEqual(await runAt(add(wednesday, 2), b), [], 'announced once');

    // overdue pre-orders: 5 and 14 days after the date ("Schon angekommen?")
    const friday = add(wednesday, 2);
    const saturday = add(wednesday, 3);
    // released on the Monday before: day 5 is Saturday
    assert.equal((await admin('POST', '/volumes', { manga_id: series, volume_number: '4', status: 'Vorbestellt', release_date: add(friday, -4) })).status, 200);
    db.prepare('UPDATE push_subscriptions SET last_day = ?').run(add(friday, -1));
    assert.deepEqual(await runAt(friday, b), [], 'not after 4 days');
    // weekend: "keine Erinnerungen" skips Saturday and Sunday, Monday catches up day 5 (Saturday)
    db.prepare("UPDATE push_subscriptions SET weekend = 'off'").run();
    assert.deepEqual(await runAt(saturday, b), []);
    assert.deepEqual(await runAt(add(saturday, 1), b), []);
    assert.equal(db.prepare('SELECT last_day FROM push_subscriptions').get().last_day, friday, 'the weekend did not count as reminded');
    got = await runAt(add(saturday, 2), b);
    assert.equal(got.length, 1);
    assert.equal(got[0].title, 'Schon angekommen?');
    assert.equal(got[0].body, 'Ankündigungsreihe Band 4 – seit 7 Tagen erschienen');
    assert.equal(got[0].tag, `preorder-day-${add(saturday, 2)}`);
    assert.deepEqual(await runAt(add(saturday, 3), b), [], 'once');
    for (let d = 4; d <= 8; d++) assert.deepEqual(await runAt(add(saturday, d), b), [], `nothing between day 5 and day 14 (${d})`);
    // day 14 (a Monday) once more, then never again
    got = await runAt(add(friday, 10), b);
    assert.equal(got.length, 1);
    assert.equal(got[0].body, 'Ankündigungsreihe Band 4 – seit 14 Tagen erschienen');
    assert.deepEqual(await runAt(add(friday, 11), b), []);
    assert.deepEqual(await runAt(add(friday, 25), b), [], 'no third reminder');
    // marked as owned: no reminder on day 14
    assert.equal((await admin('POST', '/volumes', { manga_id: series, volume_number: '6', status: 'Vorbestellt', release_date: add(friday, 12) })).status, 200);
    const six = db.prepare("SELECT id FROM volumes WHERE manga_id = ? AND volume_number = '6'").get(series).id;
    db.prepare('UPDATE push_subscriptions SET last_day = ?').run(add(friday, 16));
    got = await runAt(add(friday, 17), b);
    assert.equal(got[0].body, 'Ankündigungsreihe Band 6 – seit 5 Tagen erschienen');
    db.prepare("UPDATE volumes SET status = 'Vorhanden' WHERE id = ?").run(six);
    db.prepare('UPDATE push_subscriptions SET last_day = ?').run(add(friday, 25));
    assert.deepEqual(await runAt(add(friday, 26), b), [], 'owned now');

    // "erst ab 11:00": Saturday 10:00 nothing, 11:00 the reminder of day 5
    db.prepare("UPDATE push_subscriptions SET weekend = 'late', last_day = ?").run(add(friday, 7));
    assert.equal((await admin('PUT', '/push/subscriptions', { ...b.json, weekend: 'late' })).status, 200);
    assert.equal((await admin('POST', '/volumes', { manga_id: series, volume_number: '5', status: 'Bestellt', release_date: add(friday, 3) })).status, 200);
    assert.deepEqual(await runAt(add(saturday, 7), b, 10), [], 'not before 11:00 on Saturday');
    got = await runAt(add(saturday, 7), b, 11);
    assert.equal(got.length, 1);
    assert.equal(got[0].body, 'Ankündigungsreihe Band 5 – seit 5 Tagen erschienen');

    // a browser whose stored texts are in another language from before these words keeps the older wording
    db.prepare('UPDATE push_subscriptions SET texts = ?, last_day = ?').run(JSON.stringify({ preorderTitle: 'Pre-order overdue', preorder: '{title} {volumes} – due {date}', arrived: 'Arrived?', yesterday: 'yesterday' }), add(friday, 7));
    got = await runAt(add(saturday, 7), b, 11);
    assert.equal(got[0].title, 'Pre-order overdue');
    const [, rm, rd] = add(friday, 3).split('-').map(Number);
    assert.equal(got[0].body, `Ankündigungsreihe Band 5 – due ${rd}. ${push.DEFAULT_TEXTS.months.split(',')[rm - 1]}\nArrived?`);
    db.prepare('UPDATE push_subscriptions SET texts = NULL').run();
    // the radar of the later tests stays free of this series' dated pre-orders
    db.prepare("UPDATE volumes SET status = 'Vorhanden' WHERE manga_id = ? AND status IN ('Vorbestellt', 'Bestellt')").run(series);
    assert.equal((await admin('PUT', '/push/subscriptions', { ...b.json, weekend: 'sometimes' })).status, 400);

    // switching it off stops both; deleting the subscription removes what it was told
    assert.equal((await admin('PUT', '/push/subscriptions', { ...b.json, announced: false, preorders: false, loans: true })).status, 200);
    assert.ok(db.prepare('SELECT count(*) AS c FROM push_announced').get().c > 0);
    assert.equal((await admin('DELETE', '/push/subscriptions', { endpoint: b.json.endpoint })).status, 200);
    assert.equal(db.prepare('SELECT count(*) AS c FROM push_announced').get().c, 0);
});

test('robust run: keys that are no curve point are refused, a broken row is deleted and never stops the others, a read error marks nothing', async () => {
    db.exec('DELETE FROM push_subscriptions');
    const tz = 'Europe/Berlin';
    const { createCtx } = require('../db');
    const add = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const day = add(today, 9);
    const at = new Date(`${day}T10:30:00Z`);

    // 65 bytes starting with 0x04, but not on P-256
    const raw = Buffer.alloc(65, 7);
    raw[0] = 4;
    const bad = browser('https://fcm.googleapis.com/fcm/send/robust-bad');
    const refused = await admin('PUT', '/push/subscriptions', { ...bad.json, keys: { ...bad.json.keys, p256dh: raw.toString('base64url') } });
    assert.deepEqual([refused.status, refused.body.code], [400, 'PUSH_KEYS']);
    assert.equal(push.isValidPushKey(bad.json.keys.p256dh), true);

    // a row stored before the check (or damaged later) comes first in the run
    assert.equal((await admin('PUT', '/push/subscriptions', bad.json)).status, 200);
    db.prepare('UPDATE push_subscriptions SET p256dh = ? WHERE endpoint = ?').run(raw.toString('base64url'), bad.json.endpoint);
    const good = browser('https://fcm.googleapis.com/fcm/send/robust-good');
    assert.equal((await admin('PUT', '/push/subscriptions', good.json)).status, 200);
    const series = (await admin('POST', '/mangas', { title: 'Robuster Lauf' })).body.id;
    assert.equal((await admin('POST', '/volumes', { manga_id: series, volume_number: '1', status: 'Erscheint bald', release_date: day })).status, 200);

    const sent = [];
    const fetchImpl = async (url) => { sent.push(url); return new Response(null, { status: 201 }); };
    db.prepare('DELETE FROM app_settings WHERE key = ?').run(push.DAY_KEY);
    const report = await push.runPushRemindersIfDue({ db, createCtx, now: at, timeZone: tz, fetchImpl });
    assert.equal(report.gone, 1, 'the broken row counts as gone');
    const lastRun = JSON.parse(db.prepare('SELECT value FROM app_settings WHERE key = ?').get(push.LAST_RUN_KEY).value);
    assert.deepEqual([lastRun.day, lastRun.gone, lastRun.sent, lastRun.at], [day, 1, report.sent, at.toISOString()], 'the system page shows the last run');
    assert.ok(sent.includes(good.json.endpoint), 'the browser after it still gets its reminder');
    assert.equal(db.prepare('SELECT count(*) AS c FROM push_subscriptions WHERE endpoint = ?').get(bad.json.endpoint).c, 0);

    // a read error: neither the day nor the first look of the announcements is marked
    db.exec('DELETE FROM push_subscriptions');
    assert.equal((await admin('PUT', '/push/subscriptions', { ...good.json, announced: true })).status, 200);
    const radar = require('../core/handlers/radar');
    const real = radar.releaseRadar;
    radar.releaseRadar = () => { throw new Error('busy'); };
    try {
        db.prepare('DELETE FROM app_settings WHERE key = ?').run(push.DAY_KEY);
        await push.runPushRemindersIfDue({ db, createCtx, now: at, timeZone: tz, fetchImpl });
    } finally {
        radar.releaseRadar = real;
    }
    assert.deepEqual({ ...db.prepare('SELECT last_day, announced_from FROM push_subscriptions').get() }, { last_day: null, announced_from: null });
    assert.equal(db.prepare('SELECT value FROM app_settings WHERE key = ?').get(push.DAY_KEY), undefined, 'the day stays open');
    db.exec('DELETE FROM push_subscriptions');
});

test('weekend "keine Erinnerungen": Monday names Saturday and Sunday, the evening before Friday names Saturday to Monday', async () => {
    db.exec('DELETE FROM push_subscriptions');
    const tz = 'Europe/Berlin';
    const { createCtx } = require('../db');
    const add = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    let friday = add(today, 14);
    while (new Date(`${friday}T12:00:00Z`).getUTCDay() !== 5) friday = add(friday, 1);
    const [sat, sun, mon] = [add(friday, 1), add(friday, 2), add(friday, 3)];
    const series = (await admin('POST', '/mangas', { title: 'Wochenendreihe' })).body.id;
    for (const [n, d] of [['1', sat], ['2', sun], ['3', mon]]) {
        assert.equal((await admin('POST', '/volumes', { manga_id: series, volume_number: n, status: 'Erscheint bald', release_date: d })).status, 200);
    }
    const b = browser('https://fcm.googleapis.com/fcm/send/weekend-off');
    assert.equal((await admin('PUT', '/push/subscriptions', { ...b.json, weekend: 'off', episodes: false, loans: false, announced: false, preorders: false })).status, 200);
    let sent = [];
    const fetchImpl = async (url, init) => { sent.push(init.body); return new Response(null, { status: 201 }); };
    const runAt = async (d) => {
        sent = [];
        db.prepare('DELETE FROM app_settings WHERE key = ?').run(push.DAY_KEY);
        await push.runPushRemindersIfDue({ db, createCtx, now: new Date(`${d}T10:30:00Z`), timeZone: tz, fetchImpl });
        // only this series (other tests left volumes in the radar)
        return sent.map((body) => JSON.parse(decrypt(b, body))).filter((m) => m.body.includes('Wochenendreihe'));
    };

    db.prepare("UPDATE push_subscriptions SET mode = 'day', last_day = ?").run(add(friday, -1));
    assert.deepEqual(await runAt(friday), [], 'nothing of the series on Friday');
    assert.deepEqual(await runAt(sat), []);
    assert.deepEqual(await runAt(sun), []);
    let got = await runAt(mon);
    assert.equal(got.length, 1);
    assert.equal(got[0].title, 'Heute neu erschienen');
    assert.equal(got[0].body, 'Sa Wochenendreihe – Band 1\nSo Wochenendreihe – Band 2\nMo Wochenendreihe – Band 3');

    db.prepare("UPDATE push_subscriptions SET mode = 'eve', last_day = ?").run(add(friday, -1));
    got = await runAt(friday);
    assert.equal(got.length, 1);
    assert.equal(got[0].title, 'Morgen erscheint');
    assert.equal(got[0].body, 'Sa Wochenendreihe – Band 1\nSo Wochenendreihe – Band 2\nMo Wochenendreihe – Band 3');
    assert.deepEqual(await runAt(sat), []);
    assert.deepEqual(await runAt(sun), []);
    assert.deepEqual(await runAt(mon), [], 'Monday evening is about Tuesday');

    // "wie werktags" keeps one day per reminder without weekday names
    db.prepare("UPDATE push_subscriptions SET mode = 'day', weekend = 'same', last_day = ?").run(sun);
    got = await runAt(mon);
    assert.equal(got[0].body, 'Wochenendreihe – Band 3');
    db.exec('DELETE FROM push_subscriptions');
});

test('new anime seasons and the admin notices: a browser\'s first look only learns, a new season comes once, backups each day, a new version once, editors none', async () => {
    db.exec('DELETE FROM push_subscriptions');
    const tz = 'Europe/Berlin';
    const { createCtx } = require('../db');
    const newSeasons = require('../core/anime/newSeasons');
    const me = db.prepare("SELECT id FROM users WHERE username = 'admin'").get().id;
    const sequel = (id, title, status = 'NOT_YET_RELEASED') => ({ relation: 'SEQUEL', kind: 'ANIME', anilist_id: id, mal_id: null, title, format: 'TV', status, season_year: 2027, cover_url: null });
    const base = db.prepare("INSERT INTO animes (title, anilist_id, relations) VALUES ('Staffelbasis', 990001, '[]')").run().lastInsertRowid;
    db.prepare("INSERT INTO anime_progress (anime_id, user_id, status) VALUES (?, ?, 'Gesehen')").run(base, me);
    const sysCtx = createCtx();
    db.prepare("DELETE FROM app_settings WHERE key LIKE 'anime_%seasons%' OR key = 'anime_sequels_known'").run();
    newSeasons.checkNewSeasons(sysCtx, new Date());

    let notices = { backup: [], update: null };
    let sent = [];
    const fetchImpl = async (url, init) => { sent.push(init.body); return new Response(null, { status: 201 }); };
    const b = browser('https://fcm.googleapis.com/fcm/send/seasons-admin');
    const runAt = async (d) => {
        sent = [];
        db.prepare('DELETE FROM app_settings WHERE key = ?').run(push.DAY_KEY);
        await push.runPushRemindersIfDue({ db, createCtx, now: new Date(`${d}T10:30:00Z`), timeZone: tz, fetchImpl, adminNotices: () => notices });
        return sent.map((body) => JSON.parse(decrypt(b, body)));
    };
    assert.equal((await admin('PUT', '/push/subscriptions', { ...b.json, volumes: false, episodes: false, loans: false, announced: false, preorders: false })).status, 200);
    const status = (await admin('POST', '/push/subscriptions/status', { endpoint: b.json.endpoint })).body;
    assert.equal(status.seasons, true);
    assert.equal(status.admin, true);

    // a season logged before the browser first looked was there before it
    db.prepare('UPDATE animes SET relations = ? WHERE id = ?').run(JSON.stringify([sequel(990002, 'Staffelbasis 2')]), base);
    assert.ok(newSeasons.checkNewSeasons(sysCtx, new Date(Date.now() - 60000)));
    assert.deepEqual(await runAt('2031-03-03'), []);
    const seen = db.prepare('SELECT seasons_seen FROM push_subscriptions').get().seasons_seen;
    assert.ok(seen > 0);

    db.prepare('UPDATE animes SET relations = ? WHERE id = ?').run(JSON.stringify([sequel(990002, 'Staffelbasis 2'), sequel(990003, null)]), base);
    assert.ok(newSeasons.checkNewSeasons(sysCtx, new Date()));
    let got = await runAt('2031-03-04');
    assert.equal(got.length, 1);
    assert.equal(got[0].title, 'Neue Staffel');
    assert.equal(got[0].body, 'Neue Staffel von Staffelbasis');
    assert.equal(got[0].url, '/?view=anime');
    assert.deepEqual(await runAt('2031-03-05'), [], 'once');

    // admins: backup problems each day while they last, a new version once per version
    notices = { backup: [{ kind: 'daily_missing', at: '2031-03-01T03:00:00.000Z' }, { kind: 'disk_low', free_bytes: 1, needed_bytes: 2 }], update: { latest: '9.9.0', url: null } };
    got = await runAt('2031-03-06');
    assert.deepEqual(got.map((m) => m.title), ['Problem mit den Backups', 'Neue Version verfügbar']);
    assert.equal(got[0].body, 'Seit 5 Tagen kein geprüftes Backup\nWenig Speicherplatz für Backups');
    assert.equal(got[1].body, 'Manga Shelf 9.9.0 ist da');
    assert.equal(got[1].tag, 'update-9.9.0');
    got = await runAt('2031-03-07');
    assert.deepEqual(got.map((m) => m.title), ['Problem mit den Backups'], 'the version only once');
    notices = { backup: [], update: { latest: '9.9.0', url: null } };
    assert.deepEqual(await runAt('2031-03-08'), []);
    // switched off: nothing; an editor's browser never gets them
    assert.equal((await admin('PUT', '/push/subscriptions', { ...b.json, admin: false })).status, 200);
    notices = { backup: [{ kind: 'daily_failed', at: null, detail: 'x' }], update: { latest: '9.9.1', url: null } };
    assert.deepEqual(await runAt('2031-03-09'), []);
    db.prepare("UPDATE push_subscriptions SET admin = 1").run();
    db.prepare("UPDATE users SET role = 'editor' WHERE id = ?").run(me);
    try {
        assert.deepEqual(await runAt('2031-03-10'), []);
    } finally {
        db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(me);
    }
    assert.deepEqual((await runAt('2031-03-11')).map((m) => m.body), ['Das letzte tägliche Backup hat den Test nicht bestanden', 'Manga Shelf 9.9.1 ist da']);
    db.exec('DELETE FROM push_subscriptions');
    db.prepare('DELETE FROM anime_progress WHERE anime_id = ?').run(base);
    db.prepare('DELETE FROM animes WHERE id = ?').run(base);
});

test('the backup line names the days whatever the hour of the last snapshot; "noch keins" only without one', () => {
    const texts = { ...push.DEFAULT_TEXTS };
    const body = (at) => push.adminMessages({ backup: [{ kind: 'daily_missing', at }] }, texts, '2026-12-05')[0].body;
    // reported after 48 h: an afternoon snapshot two days back used to read as "Noch kein tägliches Backup" (Gemini audit BUG-02)
    assert.equal(body('2026-12-03T18:00:00.000Z'), 'Seit 2 Tagen kein geprüftes Backup');
    assert.equal(body('2026-12-03T02:00:00.000Z'), 'Seit 2 Tagen kein geprüftes Backup');
    assert.equal(body('2026-11-30T03:00:00.000Z'), 'Seit 5 Tagen kein geprüftes Backup');
    assert.equal(body(null), 'Noch kein tägliches Backup');
    assert.equal(body('kein Datum'), 'Noch kein tägliches Backup');
});
