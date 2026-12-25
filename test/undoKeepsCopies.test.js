// Taking something back restores exactly what was there: the trash keeps the household's copies with their own price,
// date, condition and lending, and the undo of an owners toggle keeps an order, "Nicht kaufen" and the household copy.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

let ctx;
let admin;
let db;
let ownersUndoBody;
let count = 0;

test.before(async () => {
    ctx = await startTestServer();
    admin = ctx.client();
    assert.equal((await admin('POST', '/setup', { username: 'admin', password: 'password123' })).status, 200);
    db = require('../db').db;
    ({ ownersUndoBody } = await import('../frontend/src/utils/ownersUndo.js'));
});

test.after(async () => { await ctx.close(); });

const copiesOf = (volumeId) => db.prepare(`SELECT id, owner_user_id, purchase_price, purchase_date, condition, lent_to_name, lent_at
    FROM volume_copies WHERE volume_id = ? ORDER BY id`).all(volumeId);
const volumeOf = (id) => db.prepare('SELECT status, purchase_date, buy_choice, price FROM volumes WHERE id = ?').get(id);

async function addVolume(fields) {
    const series = (await admin('POST', '/mangas', { title: `Reihe ${++count}` })).body.id;
    const res = await admin('POST', '/volumes', { manga_id: series, volume_number: '1', price: 7, ...fields });
    assert.equal(res.status, 200);
    return { series, id: res.body.id };
}

async function lentHouseholdVolume() {
    const volume = await addVolume({ status: 'Vorhanden', owner_user_id: null });
    db.prepare(`UPDATE volume_copies SET purchase_price = 3, purchase_date = '2026-03-01', condition = NULL,
        lent_to_name = 'Tom', lent_at = '2026-06-01' WHERE volume_id = ?`).run(volume.id);
    return volume;
}

test('trash: a household copy comes back with its own values and lending and stays the household\'s', async () => {
    const { series, id } = await lentHouseholdVolume();
    const before = copiesOf(id);
    assert.equal(before.length, 1);

    const single = await admin('DELETE', `/volumes/${id}`);
    assert.equal((await admin('POST', `/trash/${single.body.trash_id}/restore`)).status, 200);
    assert.deepEqual(copiesOf(id), before, 'one volume');

    const whole = await admin('DELETE', `/mangas/${series}`);
    assert.equal((await admin('POST', `/trash/${whole.body.trash_id}/restore`)).status, 200);
    assert.deepEqual(copiesOf(id), before, 'the whole series');

    const bulk = await admin('POST', '/volumes/bulk', { ids: [id], delete: true });
    assert.equal((await admin('POST', '/volumes/bulk', { revert: bulk.body.undo_token })).status, 200);
    assert.deepEqual(copiesOf(id), before, 'the undo of a bulk delete');
});

test('trash: an entry of an older version without household copies still goes to the restoring admin', async () => {
    const { id } = await lentHouseholdVolume();
    const { trash_id: trashId } = (await admin('DELETE', `/volumes/${id}`)).body;
    db.prepare("UPDATE trash SET payload = json_remove(payload, '$.household') WHERE id = ?").run(trashId);
    assert.equal((await admin('POST', `/trash/${trashId}/restore`)).status, 200);
    assert.deepEqual(copiesOf(id).map((c) => c.owner_user_id), [1]);
});

const toggleAndUndo = async (id, owned) => {
    const res = await admin('POST', `/volumes/${id}/owners`, { owned });
    assert.equal(res.status, 200);
    return admin('POST', `/volumes/${id}/owners`, ownersUndoBody(res.body, !owned));
};

for (const status of ['Vorbestellt', 'Bestellt', 'Erscheint bald', 'Fehlt']) {
    test(`owners undo: "${status}" is still there after a mistaken "owned"`, async () => {
        const { id } = await addVolume({ status });
        if (status === 'Fehlt') assert.equal((await admin('PUT', `/volumes/${id}/buy-choice`, { choice: 'skip' })).status, 200);
        const before = volumeOf(id);
        const undo = await toggleAndUndo(id, true);
        assert.equal(undo.status, 200);
        assert.equal(undo.body.status, status, 'the answer names it, the editor shows it');
        assert.deepEqual(volumeOf(id), before);
        assert.deepEqual(copiesOf(id), []);
    });
}

test('owners undo: a claimed copy goes back to the household', async () => {
    const { id } = await lentHouseholdVolume();
    const before = copiesOf(id);
    assert.equal((await toggleAndUndo(id, true)).status, 200);
    assert.deepEqual(copiesOf(id), before);
    assert.equal(volumeOf(id).status, 'Vorhanden');
});

test('owners undo: empty price, date and condition of the removed copy stay empty', async () => {
    const { id } = await addVolume({ status: 'Vorhanden', condition: 'Neu', purchase_date: '2026-01-01' });
    db.prepare('UPDATE volume_copies SET purchase_price = NULL, purchase_date = NULL, condition = NULL WHERE volume_id = ?').run(id);
    const strip = (rows) => rows.map(({ id: _id, ...row }) => row);
    const before = strip(copiesOf(id));
    assert.equal((await toggleAndUndo(id, false)).status, 200);
    assert.deepEqual(strip(copiesOf(id)), before);
    assert.equal(volumeOf(id).purchase_date, '2026-01-01');
});

test('volume numbers: "01" and "1,5" are the same volumes as "1" and "1.5"', async () => {
    const { series } = await addVolume({ status: 'Fehlt' });
    const add = (volume_number, type) => admin('POST', '/volumes', { manga_id: series, volume_number, type, status: 'Fehlt' });
    assert.equal((await add('01')).status, 409);
    assert.equal((await add('1,5')).status, 200);
    assert.equal((await add('1.5')).status, 409);
    assert.equal((await add('0')).status, 200, 'volume 0 stays a number');
    assert.equal((await add('Artbook 01')).status, 200, 'labels stay as typed');
    const rows = db.prepare("SELECT volume_number, number_sort FROM volumes WHERE manga_id = ? AND number_sort IS NOT NULL ORDER BY number_sort").all(series);
    assert.deepEqual(rows.map((r) => [r.volume_number, r.number_sort]), [['0', 0], ['1', 1], ['1.5', 1.5]]);
});
