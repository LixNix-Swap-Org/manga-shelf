// The start page notice "Neue Bände" (GET /new-volumes/notice, POST /new-volumes/notice/seen): the runs of the daily
// check logged by recordNewVolumesRun, shown per person (only series of the caller's shelves where the caller owns a
// copy, only volumes still "Fehlt" or "Erscheint bald") until the account closes it.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

let ctx;
let admin;
let editor;
let db;
let createCtx;
let recordNewVolumesRun;

test.before(async () => {
    ctx = await startTestServer();
    admin = ctx.client();
    editor = ctx.client();
    assert.equal((await admin('POST', '/setup', { username: 'admin', password: 'password123' })).status, 200);
    assert.equal((await admin('POST', '/users', { username: 'ed', password: 'password123', role: 'editor' })).status, 200);
    assert.equal((await editor('POST', '/auth/login', { username: 'ed', password: 'password123' })).status, 200);
    ({ db, createCtx } = require('../db'));
    ({ recordNewVolumesRun } = require('../core/mangaPassion/newVolumes'));
});

test.after(async () => { await ctx.close(); });

/** A series of `client` with `owned` volumes it owns and `added` volumes as the daily check would add them. */
async function series(client, title, { owned = [1], added = [] } = {}) {
    const { id } = (await client('POST', '/mangas', { title })).body;
    for (const n of owned) {
        assert.equal((await client('POST', '/volumes', { manga_id: id, volume_number: String(n), status: 'Fehlt' })).status, 200);
    }
    for (const v of (await client('GET', `/mangas/${id}`)).body.volumes) {
        assert.equal((await client('POST', `/volumes/${v.id}/owners`, { owned: true })).status, 200);
    }
    const ids = [];
    for (const [n, status, date] of added) {
        ids.push(Number(db.prepare('INSERT INTO volumes (manga_id, volume_number, status, type, release_date) VALUES (?, ?, ?, ?, ?)')
            .run(id, String(n), status, 'volume', date).lastInsertRowid));
    }
    return { id, ids };
}

const log = (report, at) => recordNewVolumesRun(createCtx(), report, new Date(at));
const noticeOf = async (client) => (await client('GET', '/new-volumes/notice')).body;

test('nothing logged: an empty notice', async () => {
    const body = await noticeOf(editor);
    assert.deepEqual(body.series, []);
    assert.equal(body.large, false);
});

test('the first run shows large, per person, and closing it lasts until the next run that changes something', async () => {
    const mine = await series(editor, 'Kagurabachi', { owned: [1, 2], added: [[3, 'Fehlt', '2026-11-20'], [4, 'Erscheint bald', '2027-01-11']] });
    // a series of the same shelf where ed owns nothing, and one of the admin's own shelf: not ed's news
    const notOwned = await series(editor, 'Fremd', { owned: [], added: [[5, 'Erscheint bald', '2027-02-01']] });
    const adminsOwn = await series(admin, 'Admin-Reihe', { owned: [1], added: [[2, 'Erscheint bald', '2027-03-01']] });
    const first = log({ addedIds: [...mine.ids, ...notOwned.ids, ...adminsOwn.ids], released: [] }, '2026-12-05T03:10:00Z');
    assert.equal(first.first, true);

    const body = await noticeOf(editor);
    assert.equal(body.large, true, 'the first run ever is the large notice');
    assert.equal(body.run_id, first.id);
    assert.deepEqual(body.series.map((s) => s.title), ['Kagurabachi']);
    assert.deepEqual(body.series[0].volumes.map((v) => [v.volume_number, v.status]), [['3', 'Fehlt'], ['4', 'Erscheint bald']]);
    assert.deepEqual((await noticeOf(admin)).series.map((s) => s.title), ['Admin-Reihe'], 'the admin sees only the series he owns copies of');

    // a volume bought since is no news any more
    db.prepare("UPDATE volumes SET status = 'Vorhanden' WHERE id = ?").run(mine.ids[0]);
    assert.deepEqual((await noticeOf(editor)).series[0].volumes.map((v) => v.volume_number), ['4']);

    // closing: gone for ed, still there for the admin
    assert.equal((await editor('POST', '/new-volumes/notice/seen', { run_id: first.id })).status, 200);
    assert.deepEqual((await noticeOf(editor)).series, []);
    assert.equal((await noticeOf(admin)).series.length, 1);

    // the next run with a change brings it back, as a small one with only the new volumes
    const later = log({ addedIds: [], released: [{ id: mine.ids[1] }] }, '2026-12-06T03:10:00Z');
    assert.equal(later.first, false);
    db.prepare("UPDATE volumes SET status = 'Fehlt' WHERE id = ?").run(mine.ids[1]);
    const again = await noticeOf(editor);
    assert.equal(again.large, false);
    assert.equal(again.run_id, later.id);
    assert.deepEqual(again.series[0].volumes.map((v) => [v.volume_number, v.status]), [['4', 'Fehlt']]);
});

test('a run that changed nothing is not logged; a bad run id is refused', async () => {
    assert.equal(log({ addedIds: [], released: [] }, '2026-12-07T03:10:00Z'), null);
    assert.equal((await editor('POST', '/new-volumes/notice/seen', { run_id: 'x' })).status, 400);
    assert.equal((await editor('POST', '/new-volumes/notice/seen', { run_id: Date.parse('2030-01-01') })).status, 400);
    assert.equal((await editor('GET', '/new-volumes/notice')).status, 200);
});

test('switched off in the settings (users.show_new_volumes): the notice stays empty for that account only', async () => {
    const own = await series(editor, 'Abschaltbar', { owned: [1], added: [[2, 'Erscheint bald', '2027-04-01']] });
    log({ addedIds: own.ids, released: [] }, '2026-12-08T03:10:00Z');
    assert.equal((await editor('GET', '/auth/me')).body.user.show_new_volumes, true, 'on by default');
    assert.ok((await noticeOf(editor)).series.some((s) => s.title === 'Abschaltbar'));
    const off = await editor('PUT', '/auth/profile', { show_new_volumes: false });
    assert.equal(off.status, 200);
    assert.equal(off.body.user.show_new_volumes, false);
    assert.deepEqual((await noticeOf(editor)).series, []);
    assert.equal((await admin('GET', '/auth/me')).body.user.show_new_volumes, true, 'only for this account');
    assert.equal((await editor('PUT', '/auth/profile', { show_new_volumes: 'nein' })).status, 400);
    assert.equal((await editor('PUT', '/auth/profile', { show_new_volumes: true })).body.user.show_new_volumes, true);
    assert.ok((await noticeOf(editor)).series.some((s) => s.title === 'Abschaltbar'));
});

test('a postponement: listed with the earlier date while the volume still waits, alone it does not make the notice large', async () => {
    const latest = (await noticeOf(editor)).run_id;
    if (latest) assert.equal((await editor('POST', '/new-volumes/notice/seen', { run_id: latest })).status, 200);
    const own = await series(editor, 'Verschiebung', { owned: [1], added: [[2, 'Vorbestellt', '2027-02-10'], [3, 'Erscheint bald', '2027-03-01']] });
    const entry = log({ addedIds: [], released: [], moved: [{ id: own.ids[0], from: '2026-12-20', to: '2027-02-10' }, { id: own.ids[1], from: '2027-01-05', to: '2027-02-01' }] }, '2026-12-09T03:10:00Z');
    assert.equal(entry.first, false);
    const body = await noticeOf(editor);
    assert.equal(body.large, false);
    const s = body.series.find((x) => x.title === 'Verschiebung');
    // volume 3 has moved again by hand since (its date is no longer the logged one): no news
    assert.deepEqual(s.volumes.map((v) => [v.volume_number, v.status, v.moved_from, v.moved_only]), [['2', 'Vorbestellt', '2026-12-20', true]]);
    // the line shows the volume's own cover once it has one (else the series cover)
    assert.equal('cover_image' in s.volumes[0], false);
    db.prepare("UPDATE volumes SET cover_image = '/uploads/band-2.jpg' WHERE id = ?").run(own.ids[0]);
    assert.equal((await noticeOf(editor)).series.find((x) => x.title === 'Verschiebung').volumes[0].cover_image, '/uploads/band-2.jpg');
    // bought since: gone
    db.prepare("UPDATE volumes SET status = 'Vorhanden' WHERE id = ?").run(own.ids[0]);
    assert.equal((await noticeOf(editor)).series.some((x) => x.title === 'Verschiebung'), false);
});
