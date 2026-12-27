// POST /scans/commit: a list of scanned volumes is saved in one go or not at all, and one undo takes it all back.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer, joinShelf } = require('./helpers');

let ctx;
let admin;
let editor;
let viewer;
let db;
let editorId;
let count = 0;

const ISBN_A = '9783551028457';
const ISBN_B = '9783770457557';

test.before(async () => {
    ctx = await startTestServer();
    admin = ctx.client();
    assert.equal((await admin('POST', '/setup', { username: 'admin', password: 'password123' })).status, 200);
    db = require('../db').db;
    const add = async (username, role) => {
        const res = await admin('POST', '/users', { username, password: 'password123', role });
        assert.equal(res.status, 200, JSON.stringify(res.body));
        const client = ctx.client();
        assert.equal((await client('POST', '/auth/login', { username, password: 'password123' })).status, 200);
        return [client, db.prepare('SELECT id FROM users WHERE username = ?').get(username).id];
    };
    [editor, editorId] = await add('lena', 'editor');
    let viewerId;
    [viewer, viewerId] = await add('gast', 'editor');
    const shelf = db.prepare('SELECT id FROM shelves WHERE is_default = 1').get().id;
    for (const [client, id, role] of [[editor, editorId, 'editor'], [viewer, viewerId, 'viewer']]) {
        const inShelf = db.prepare('SELECT 1 FROM shelf_members WHERE shelf_id = ? AND user_id = ?').get(shelf, id);
        if (inShelf) db.prepare('UPDATE shelf_members SET role = ? WHERE shelf_id = ? AND user_id = ?').run(role, shelf, id);
        else assert.equal((await joinShelf(admin, client, shelf, { user_id: id, role })).status, 201);
    }
});

test.after(async () => { await ctx.close(); });

const commit = (client, items, rest = {}) => client('POST', '/scans/commit', { items, purchase_date: '2026-12-25', ...rest });
const revert = (client, token) => client('POST', '/volumes/bulk', { revert: token });
const volumeOf = (id) => ({ ...db.prepare('SELECT status, purchase_date, buy_choice, price, isbn FROM volumes WHERE id = ?').get(id) });
const copiesOf = (id) => db.prepare('SELECT owner_user_id, purchase_price, purchase_date FROM volume_copies WHERE volume_id = ? ORDER BY id').all(id).map((c) => ({ ...c }));
const counts = () => db.prepare('SELECT (SELECT count(*) FROM mangas) AS series, (SELECT count(*) FROM volumes) AS volumes, (SELECT count(*) FROM volume_copies) AS copies').get();

async function series(numbers = {}) {
    const id = (await admin('POST', '/mangas', { title: `Reihe ${++count}` })).body.id;
    const ids = {};
    for (const [number, fields] of Object.entries(numbers)) {
        const res = await admin('POST', '/volumes', { manga_id: id, volume_number: number, price: 7, ...fields });
        assert.equal(res.status, 200, JSON.stringify(res.body));
        ids[number] = res.body.id;
    }
    return { id, ids };
}

test('a mixed list: a missing volume, a volume new in the series and a new series with two volumes', async () => {
    const one = await series({ 1: { status: 'Vorbestellt' } });
    const before = counts();
    const res = await commit(admin, [
        { isbn: ISBN_A, volume_id: one.ids[1], price: 6.5 },
        { manga_id: one.id, volume_number: '02', price: 7.5, pages: 192, release_year: 2025 },
        { series_key: 'kaiju', volume_number: '1', isbn: ISBN_B, price: 8 },
        { series_key: 'kaiju', volume_number: 2, price: 8 }
    ], { series: [{ key: 'kaiju', title: 'Kaiju No. 8', author: 'Naoya Matsumoto', publisher: 'Crunchyroll' }] });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual([res.body.saved, res.body.created, res.body.skipped], [4, 3, 0]);
    assert.deepEqual(res.body.series.map((s) => [s.key, s.title, s.created]), [['kaiju', 'Kaiju No. 8', true]]);
    assert.deepEqual(volumeOf(one.ids[1]), { status: 'Vorhanden', purchase_date: '2026-12-25', buy_choice: null, price: 7, isbn: null });
    assert.deepEqual(copiesOf(one.ids[1]), [{ owner_user_id: 1, purchase_price: 6.5, purchase_date: '2026-12-25' }]);
    const kaiju = db.prepare('SELECT v.volume_number, v.isbn, v.status FROM volumes v WHERE manga_id = ? ORDER BY number_sort').all(res.body.series[0].id).map((v) => ({ ...v }));
    assert.deepEqual(kaiju, [{ volume_number: '1', isbn: ISBN_B, status: 'Vorhanden' }, { volume_number: '2', isbn: null, status: 'Vorhanden' }]);
    assert.equal(db.prepare('SELECT volume_number FROM volumes WHERE manga_id = ? AND pages = 192').get(one.id).volume_number, '2');

    const back = await revert(admin, res.body.undo_token);
    assert.equal(back.status, 200, JSON.stringify(back.body));
    assert.equal(back.body.restored.length, 4);
    assert.deepEqual(counts(), before);
    assert.deepEqual(volumeOf(one.ids[1]), { status: 'Vorbestellt', purchase_date: null, buy_choice: null, price: 7, isbn: null });
    assert.equal((await revert(admin, res.body.undo_token)).status, 410, 'only once');
});

test('one entry that cannot be saved: nothing of the list is stored and the entry is named', async () => {
    const one = await series({ 1: { status: 'Fehlt' } });
    const before = counts();
    const good = { volume_id: one.ids[1] };
    const list = [{ key: 'neu', title: 'Ganz neu' }];
    for (const [bad, status] of [
        [{ volume_id: 999999 }, 404], [{ manga_id: one.id, volume_number: '-3' }, 400], [{ manga_id: one.id }, 400], [{ manga_id: one.id, volume_number: '4', price: 'x' }, 400],
        [{ series_key: 'fehlt', volume_number: '1' }, 400], [{ manga_id: one.id, volume_number: '4', isbn: '9783551028450' }, 400],
        [{ volume_id: one.ids[1], copy: true, owner_user_id: editorId }, 409], [null, 400]
    ]) {
        const res = await commit(admin, [good, { series_key: 'neu', volume_number: '1' }, bad], { series: list });
        assert.equal(res.status, status, JSON.stringify([bad, res.body]));
        assert.equal(res.body.index, 2);
        assert.deepEqual(counts(), before);
        assert.equal(volumeOf(one.ids[1]).status, 'Fehlt');
    }
    for (const body of [{ items: [] }, { items: 'x' }, {}, { items: Array(201).fill(good) }, { items: [good], purchase_date: 'gestern' },
        { items: [good], series: [{ title: 'ohne Schlüssel' }] }, { items: [good], series: [{ key: 'a', title: 'A' }, { key: 'a', title: 'B' }] }]) {
        assert.equal((await admin('POST', '/scans/commit', body)).status, 400);
    }
    assert.deepEqual(counts(), before);
});

test('volumes that are there already are skipped, a second copy is added only when asked for', async () => {
    const one = await series({ 1: { status: 'Vorhanden' }, 2: { status: 'Vorhanden', owner_user_id: null } });
    const skipped = await commit(admin, [{ volume_id: one.ids[1] }, { manga_id: one.id, volume_number: '1' }, { volume_id: one.ids[2] }]);
    assert.deepEqual([skipped.body.saved, skipped.body.skipped, skipped.body.undo_token], [0, 3, undefined]);
    assert.deepEqual(copiesOf(one.ids[2]).map((c) => c.owner_user_id), [null], 'the household copy stays');

    const second = await commit(admin, [{ volume_id: one.ids[1], copy: true, price: 5 }]);
    assert.equal(second.body.saved, 1);
    assert.deepEqual(copiesOf(one.ids[1]).map((c) => [c.owner_user_id, c.purchase_price]), [[1, 7], [1, 5]]);
    assert.equal((await revert(admin, second.body.undo_token)).status, 200);
    assert.equal(copiesOf(one.ids[1]).length, 1);
});

test('for whom: the household, another person (admins only) and one entry of its own', async () => {
    const one = await series({ 1: { status: 'Fehlt' }, 2: { status: 'Fehlt' }, 3: { status: 'Fehlt' } });
    const house = await commit(admin, [{ volume_id: one.ids[1] }, { volume_id: one.ids[2], owner_user_id: editorId }, { manga_id: one.id, volume_number: '9' }],
        { owner_user_id: null, purchase_date: null });
    assert.equal(house.status, 200, JSON.stringify(house.body));
    assert.deepEqual(copiesOf(one.ids[1]), [{ owner_user_id: null, purchase_price: 7, purchase_date: null }]);
    assert.deepEqual(copiesOf(one.ids[2]), [{ owner_user_id: editorId, purchase_price: 7, purchase_date: null }]);
    assert.equal(volumeOf(one.ids[1]).purchase_date, null);
    assert.equal((await revert(admin, house.body.undo_token)).status, 200);
    assert.deepEqual([1, 2].map((n) => volumeOf(one.ids[n]).status), ['Fehlt', 'Fehlt']);

    assert.equal((await commit(editor, [{ volume_id: one.ids[3], owner_user_id: 1 }])).status, 403, 'an editor buys for itself');
    const own = await commit(editor, [{ volume_id: one.ids[3] }]);
    assert.deepEqual(copiesOf(one.ids[3]).map((c) => c.owner_user_id), [editorId]);
    assert.equal((await revert(admin, own.body.undo_token)).status, 403, 'only who saved it takes it back');
    // the other person's own copy next to it
    assert.equal((await commit(admin, [{ volume_id: one.ids[3] }])).body.saved, 1);
    assert.deepEqual(copiesOf(one.ids[3]).map((c) => c.owner_user_id), [editorId, 1]);
});

test('a viewer of the shelf cannot save into it', async () => {
    const one = await series({ 1: { status: 'Fehlt' } });
    assert.equal((await commit(viewer, [{ volume_id: one.ids[1] }])).status, 403);
    assert.equal((await commit(viewer, [{ manga_id: one.id, volume_number: '5' }])).status, 403);
    assert.equal((await commit(ctx.client(), [{ volume_id: one.ids[1] }])).status, 401);
    assert.equal(volumeOf(one.ids[1]).status, 'Fehlt');
});

test('an ISBN typed in by hand is kept for the next scan, a stored one stays, the undo clears it', async () => {
    const one = await series({ 1: { status: 'Fehlt' }, 2: { status: 'Fehlt', isbn: ISBN_B } });
    const res = await commit(admin, [
        { volume_id: one.ids[1], isbn: ISBN_A, save_isbn: true },
        { volume_id: one.ids[2], isbn: ISBN_A, save_isbn: true }
    ]);
    assert.deepEqual([volumeOf(one.ids[1]).isbn, volumeOf(one.ids[2]).isbn], [ISBN_A, ISBN_B]);
    const found = await admin('GET', `/lookup/isbn?isbn=${ISBN_A}`);
    assert.equal(found.body.matched_volume.id, one.ids[1]);
    assert.equal((await revert(admin, res.body.undo_token)).status, 200);
    assert.deepEqual([volumeOf(one.ids[1]).isbn, volumeOf(one.ids[2]).isbn], [null, ISBN_B]);
});

test('the same list sent again after a lost answer makes no second series or copy', async () => {
    const body = { series: [{ key: 'k', title: 'Doppelt gesendet' }] };
    const items = [{ series_key: 'k', volume_number: '1' }, { series_key: 'k', volume_number: '2' }];
    const first = await commit(admin, items, body);
    const after = counts();
    const again = await commit(admin, items, { series: [{ key: 'k', title: 'doppelt gesendet' }] });
    assert.deepEqual([again.body.saved, again.body.skipped, again.body.series[0].created], [0, 2, false]);
    assert.equal(again.body.series[0].id, first.body.series[0].id);
    assert.deepEqual(counts(), after);
});

test('a new series joins the one of the same title only in the same language', async () => {
    const ja = (await admin('POST', '/mangas', { title: 'Naruto Sprachtest', language: 'ja' })).body.id;
    const save = (key, language, number) => commit(admin, [{ series_key: key, volume_number: number }], { series: [{ key, title: 'Naruto Sprachtest', ...(language ? { language } : {}) }] });
    const de = (await save('a', null, '1')).body.series[0];
    assert.deepEqual([de.created, de.id !== ja], [true, true], 'without a language it is the default one of the account');
    assert.deepEqual([(await save('b', 'Deutsch', '2')).body.series[0].id, (await save('c', 'ja', '3')).body.series[0].id], [de.id, ja]);
    assert.equal(db.prepare('SELECT count(*) AS n FROM volumes WHERE manga_id = ?').get(ja).n, 1);
});

test('the undo of a new series puts it into the trash with what was added meanwhile', async () => {
    const res = await commit(admin, [{ series_key: 'k', volume_number: '1' }], { series: [{ key: 'k', title: 'Später ergänzt' }] });
    const id = res.body.series[0].id;
    await admin('POST', '/volumes', { manga_id: id, volume_number: '2', status: 'Fehlt' });
    assert.equal((await revert(admin, res.body.undo_token)).status, 200);
    assert.equal(db.prepare('SELECT 1 FROM mangas WHERE id = ?').get(id), undefined);
    const trash = db.prepare("SELECT id FROM trash WHERE kind = 'manga' AND ref_id = ?").get(id);
    assert.equal((await admin('POST', `/trash/${trash.id}/restore`)).status, 200);
    assert.equal(db.prepare('SELECT count(*) AS n FROM volumes WHERE manga_id = ?').get(id).n, 2);
});

test('a box and a special edition are entries of their own next to the regular volume', async () => {
    const one = await series({ 33: { status: 'Fehlt' } });
    const items = [
        { manga_id: one.id, volume_number: '33', type: 'special_edition', notes: "Collector's Edition", price: 15 },
        { manga_id: one.id, volume_number: '26-30', type: 'schuber', price: 45 }
    ];
    const res = await commit(admin, items);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual([res.body.saved, res.body.created], [2, 2]);
    const rows = db.prepare('SELECT type, volume_number, notes, status FROM volumes WHERE manga_id = ? ORDER BY id').all(one.id).map((v) => Object.values(v));
    assert.deepEqual(rows, [
        ['volume', '33', null, 'Fehlt'], ['special_edition', '33', "Collector's Edition", 'Vorhanden'], ['schuber', '26-30', null, 'Vorhanden']
    ]);
    assert.equal((await commit(admin, items)).body.skipped, 2, 'the same list again');
    const bad = await commit(admin, [{ manga_id: one.id, volume_number: '1', type: 'box' }]);
    assert.deepEqual([bad.status, bad.body.index], [400, 0]);
});
