// 1-click lending: whom an account lent to last (lend_recent, migration 65, GET /lend/recent) and lending several
// volumes at once (POST /volumes/bulk { lend }) with its undo.
const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { startTestServer } = require('./helpers');
const schema = require('../core/schema');

let ctx;
let admin;
let editor;
let db;
const ids = {};

test.before(async () => {
    ctx = await startTestServer();
    admin = ctx.client();
    editor = ctx.client();
    assert.equal((await admin('POST', '/setup', { username: 'admin', password: 'password123' })).status, 200);
    ids.admin = (await admin('GET', '/auth/me')).body.user?.id ?? 1;
    ids.ed = (await admin('POST', '/users', { username: 'ed', password: 'password123', role: 'editor' })).body.user.id;
    ids.lena = (await admin('POST', '/users', { username: 'lena', password: 'password123', role: 'editor' })).body.user.id;
    assert.equal((await editor('POST', '/auth/login', { username: 'ed', password: 'password123' })).status, 200);
    db = require('../db').db;
});

test.after(async () => { await ctx.close(); });

async function series(title, numbers, { owned = true } = {}) {
    const { id } = (await editor('POST', '/mangas', { title })).body;
    const volumes = [];
    for (const n of numbers) {
        assert.equal((await editor('POST', '/volumes', { manga_id: id, volume_number: String(n), status: 'Fehlt', price: 7 })).status, 200);
    }
    for (const v of (await editor('GET', `/mangas/${id}`)).body.volumes) {
        if (owned) assert.equal((await editor('POST', `/volumes/${v.id}/owners`, { owned: true })).status, 200);
        volumes.push(v.id);
    }
    return { mangaId: id, volumes };
}

const copiesOf = (volumeId) => db.prepare('SELECT id, owner_user_id, lent_to_user_id, lent_to_name, lent_at FROM volume_copies WHERE volume_id = ? ORDER BY id').all(volumeId);
const firstCopy = (volumeId) => copiesOf(volumeId)[0];
const recent = async (client = editor) => (await client('GET', '/lend/recent')).body.items.map((i) => [i.user_id, i.name]);

test('a lending makes the borrower the newest of the lender, a giving back changes nothing', async () => {
    const { volumes: [a, b, c] } = await series('Zuletzt', [1, 2, 3]);
    assert.deepEqual(await recent(), []);
    assert.equal((await editor('PUT', `/volumes/${a}/copies/${firstCopy(a).id}`, { lent: { name: 'Tom' } })).status, 200);
    assert.equal((await editor('PUT', `/volumes/${b}/copies/${firstCopy(b).id}`, { lent: { user_id: ids.lena } })).status, 200);
    assert.deepEqual(await recent(), [[ids.lena, 'lena'], [null, 'Tom']]);
    // the same person again moves to the front once, whatever the spelling of a name
    assert.equal((await editor('PUT', `/volumes/${c}/copies/${firstCopy(c).id}`, { lent: { name: 'tom' } })).status, 200);
    assert.deepEqual(await recent(), [[null, 'tom'], [ids.lena, 'lena']]);
    assert.equal((await editor('PUT', `/volumes/${c}/copies/${firstCopy(c).id}`, { lent: null })).status, 200);
    assert.deepEqual(await recent(), [[null, 'tom'], [ids.lena, 'lena']], 'giving back keeps the list');
    // nobody else sees it
    assert.deepEqual(await recent(admin), []);
});

test('the list keeps the newest eight and leaves out accounts the caller no longer shares a shelf with', async () => {
    const { volumes } = await series('Viele', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    for (const [i, id] of volumes.entries()) {
        assert.equal((await editor('PUT', `/volumes/${id}/copies/${firstCopy(id).id}`, { lent: { name: `Person ${i + 1}` } })).status, 200);
    }
    const items = await recent();
    assert.equal(items.length, 8);
    assert.equal(items[0][1], 'Person 10');
    assert.equal(items.at(-1)[1], 'Person 3');

    const loner = (await admin('POST', '/users', { username: 'allein', password: 'password123', role: 'editor', shelf_mode: 'personal' })).body.user.id;
    db.prepare("INSERT INTO lend_recent (user_id, borrower_user_id, used_at) VALUES (?, ?, '2099-01-01T00:00:00.000Z')").run(ids.ed, loner);
    assert.ok(!(await recent()).some(([id]) => id === loner), 'an account outside every shared shelf is not named');
    // deleting the borrower's account takes the row along
    assert.equal((await admin('DELETE', `/users/${loner}`)).status, 200);
    assert.equal(db.prepare('SELECT count(*) AS n FROM lend_recent WHERE borrower_user_id = ?').get(loner).n, 0);
});

test('bulk lending: own free copies only, the rest skipped, and the undo takes back exactly these lendings', async () => {
    const { volumes: [v1, v2, v3, v4] } = await series('Sammelleihe', [1, 2, 3, 4]);
    // v3 is lent already, v4 belongs to somebody else
    assert.equal((await editor('PUT', `/volumes/${v3}/copies/${firstCopy(v3).id}`, { lent: { name: 'Mia' } })).status, 200);
    db.prepare('UPDATE volume_copies SET owner_user_id = ? WHERE volume_id = ?').run(ids.lena, v4);
    // a second own copy of v2 stays free: the first one is lent
    assert.equal((await editor('POST', `/volumes/${v2}/copies`, {})).status, 200);

    const res = await editor('POST', '/volumes/bulk', { ids: [v1, v2, v3, v4], lend: { user_id: ids.lena } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.updated, 2);
    assert.deepEqual(res.body.ids, [v1, v2]);
    assert.deepEqual(res.body.lend_skipped, [v3, v4]);
    assert.ok(res.body.undo_token);
    assert.equal(firstCopy(v1).lent_to_user_id, ids.lena);
    assert.deepEqual(copiesOf(v2).map((c) => c.lent_to_user_id), [ids.lena, null]);
    assert.equal(firstCopy(v3).lent_to_name, 'Mia', 'a lent copy keeps its borrower');
    assert.equal(firstCopy(v4).lent_to_user_id, null, 'somebody else\'s copy is not touched');
    assert.deepEqual((await recent())[0], [ids.lena, 'lena']);

    // v2 was given back and lent anew meanwhile: that lending stays, v1 comes back
    const c2 = firstCopy(v2).id;
    assert.equal((await editor('PUT', `/volumes/${v2}/copies/${c2}`, { lent: { name: 'Jan' } })).status, 200);
    const undo = await editor('POST', '/volumes/bulk', { revert: res.body.undo_token });
    assert.equal(undo.status, 200, JSON.stringify(undo.body));
    assert.deepEqual(undo.body.restored, [v1]);
    assert.deepEqual(undo.body.not_found, [v2]);
    assert.equal(firstCopy(v1).lent_to_user_id, null);
    assert.equal(firstCopy(v1).lent_at, null);
    assert.equal(firstCopy(v2).lent_to_name, 'Jan');
});

test('bulk lending refuses mixed changes, lending to oneself and a future date; nothing to lend gives no undo', async () => {
    const { volumes: [v1] } = await series('Regeln', [1]);
    const mixed = await editor('POST', '/volumes/bulk', { ids: [v1], lend: { name: 'Tom' }, set: { price: 5 } });
    assert.deepEqual([mixed.status, mixed.body.error], [400, 'Verleihen lässt sich nicht mit anderen Änderungen verbinden']);
    const self = await editor('POST', '/volumes/bulk', { ids: [v1], lend: { user_id: ids.ed } });
    assert.equal(self.status, 400);
    const future = await editor('POST', '/volumes/bulk', { ids: [v1], lend: { name: 'Tom', at: '2099-01-01' } });
    assert.equal(future.status, 400);
    const empty = await editor('POST', '/volumes/bulk', { ids: [v1], lend: null });
    assert.equal(empty.status, 400);

    const { volumes: [m1] } = await series('Nicht meins', [1], { owned: false });
    const none = await editor('POST', '/volumes/bulk', { ids: [m1], lend: { name: 'Tom' } });
    assert.equal(none.status, 200);
    assert.equal(none.body.updated, 0);
    assert.deepEqual(none.body.lend_skipped, [m1]);
    assert.equal(none.body.undo_token, undefined);
});

test('migration 65 starts each owner\'s list from the lendings there are, latest first', () => {
    const conn = new DatabaseSync(':memory:');
    schema.applySchema(conn);
    conn.exec('DELETE FROM lend_recent');
    conn.prepare("INSERT INTO users (id, username, password_hash, role) VALUES (1, 'max', 'x', 'admin'), (2, 'lena', 'x', 'editor')").run();
    conn.prepare("INSERT INTO mangas (id, title) VALUES (1, 'Reihe')").run();
    for (let n = 1; n <= 4; n++) conn.prepare("INSERT INTO volumes (id, manga_id, volume_number, status) VALUES (?, 1, ?, 'Fehlt')").run(n, String(n));
    const copy = conn.prepare('INSERT INTO volume_copies (volume_id, owner_user_id, lent_to_user_id, lent_to_name, lent_at) VALUES (?, ?, ?, ?, ?)');
    copy.run(1, 1, 2, 'lena', '2026-10-01');
    copy.run(2, 1, null, 'Tom', '2026-11-20');
    copy.run(3, 1, null, 'tom', '2026-09-01');
    copy.run(4, 2, null, 'Mia', '2026-11-01');
    const migration = schema.migrationList().find((m) => m.name === 'add_lend_recent');
    migration.up(conn);
    const rows = (userId) => conn.prepare('SELECT borrower_user_id, borrower_name FROM lend_recent WHERE user_id = ? ORDER BY used_at DESC')
        .all(userId).map((r) => [r.borrower_user_id, r.borrower_name]);
    assert.deepEqual(rows(1), [[null, 'Tom'], [2, null]]);
    assert.deepEqual(rows(2), [[null, 'Mia']]);
});
