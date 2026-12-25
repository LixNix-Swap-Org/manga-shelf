// CSV exchange over several shelves (column "Regal"), one-volume series without a number, the trash's final day.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer, joinShelf } = require('./helpers');

const PW = 'password123';
let ctx;
let admin;
let db;

test.before(async () => {
    ctx = await startTestServer();
    admin = ctx.client();
    assert.equal((await admin('POST', '/setup', { username: 'admin', password: PW })).status, 200);
    db = require('../db').db;
});

test.after(async () => { await ctx.close(); });

test.beforeEach(() => require('../middleware/rateLimit').resetRateLimits());

async function ok(promise) {
    const res = await promise;
    assert.ok(res.status === 200 || res.status === 201, `${res.status} ${JSON.stringify(res.body)}`);
    return res.body;
}

async function account(username) {
    const { user } = await ok(admin('POST', '/users', { username, password: PW, role: 'editor', shelf_mode: 'personal' }));
    const client = ctx.client();
    await ok(client('POST', '/auth/login', { username, password: PW }));
    client.id = user.id;
    client.shelf = (await client('GET', '/shelves')).body.shelves.find(s => s.role === 'owner');
    return client;
}

const newShelf = async (client, name) => (await ok(client('POST', '/shelves', { name }))).id;

async function series(client, shelfId, title, numbers = ['1'], extra = {}) {
    const { id } = await ok(client('POST', '/mangas', { title, shelf_id: shelfId, ...extra }));
    for (const number of numbers) await ok(client('POST', '/volumes', { manga_id: id, volume_number: number, status: 'Vorhanden', price: 7 }));
    return id;
}

// with the BOM, as the browser saves the file
const exported = async (client) => Buffer.from(await (await fetch(ctx.base + '/export/csv', { headers: { Cookie: client.cookie } })).arrayBuffer()).toString('utf8');
const titlesOf = (shelfId) => db.prepare('SELECT title FROM mangas WHERE shelf_id = ? ORDER BY title').all(shelfId).map(r => r.title);
const seriesCount = () => db.prepare('SELECT count(*) AS n FROM mangas').get().n;

test('the own export of several shelves imported again creates nothing', async () => {
    const mia = await account('mia');
    const second = await newShelf(mia, 'Mia Wohnzimmer');
    await series(mia, mia.shelf.id, 'Dandadan', ['1', '2']);
    await series(mia, second, 'Dandadan', ['1'], { total_volumes: 9 });
    await series(mia, second, 'Naruto', ['1']);
    const csv = await exported(mia);
    assert.ok(csv.split('\r\n')[0].endsWith(';Regal;Gelesen von;Besitzer'));
    const before = seriesCount();
    const preview = await ok(mia('POST', '/import/csv', { csv, dry_run: true }));
    assert.deepEqual([preview.created_series, preview.created_volumes, preview.skipped_existing, preview.errors, preview.warnings, preview.shelves], [0, 0, 4, [], [], []]);
    await ok(mia('POST', '/import/csv', { csv }));
    assert.equal(seriesCount(), before);

    // a deleted series comes back into the shelf it was in; the preview names the shelf
    db.prepare('DELETE FROM mangas WHERE shelf_id = ?').run(second);
    const again = await ok(mia('POST', '/import/csv', { csv }));
    assert.deepEqual(again.shelves, [{ id: second, name: 'Mia Wohnzimmer', created_series: 2, created_volumes: 2 }]);
    assert.deepEqual([titlesOf(mia.shelf.id), titlesOf(second)], [['Dandadan'], ['Dandadan', 'Naruto']]);
    assert.equal(db.prepare("SELECT total_volumes FROM mangas WHERE shelf_id = ? AND title = 'Dandadan'").get(second).total_volumes, 9, 'series fields stay with their shelf');
});

test('two shelves of one name stay apart; a name that two shelves carry by now finds the one with the series', async () => {
    const tom = await account('tom');
    const a = await newShelf(tom, 'Keller');
    const b = await newShelf(tom, 'keller');
    await series(tom, a, 'Bleach');
    await series(tom, b, 'Berserk');
    const csv = await exported(tom);
    assert.ok(csv.includes(`;Keller (#${a});`) && csv.includes(`;keller (#${b});`));
    const res = await ok(tom('POST', '/import/csv', { csv }));
    assert.deepEqual([res.created_series, res.warnings], [0, []]);
    const plain = await ok(tom('POST', '/import/csv', { csv: 'Reihe;Bandnummer;Regal\nBerserk;2;KELLER\nNeu;1;Keller\n' }));
    assert.deepEqual(plain.shelves.map(s => [s.id, s.created_series, s.created_volumes]), [[b, 0, 1], [a, 1, 1]]);
});

test('a viewer\'s shelf is never written, an unknown shelf name goes to the own shelf with one notice', async () => {
    const eva = await account('eva');
    const kai = await account('kai');
    const shared = await newShelf(eva, 'Evas Sammlung');
    const id = await series(eva, shared, 'Akira', ['1']);
    assert.equal((await joinShelf(eva, kai, shared, { user_id: kai.id, role: 'viewer' })).status, 201);
    const csv = await exported(kai);
    const same = await ok(kai('POST', '/import/csv', { csv }));
    assert.deepEqual([same.created_series, same.skipped_existing, same.errors], [0, 1, []]);

    const res = await ok(kai('POST', '/import/csv', {
        csv: 'Reihe;Bandnummer;Regal;Reihen-Wunsch\nAkira;2;Evas Sammlung;\nAkira;;Evas Sammlung;3\nNeu;;Evas Sammlung;\nGantz;1;Dachboden;\nGantz;2;dachboden;\n'
    }));
    assert.deepEqual(res.errors.map(e => [e.line, e.message]), [[2, 'Dieses Regal darfst du nur ansehen'], [4, 'Dieses Regal darfst du nur ansehen']]);
    assert.deepEqual([titlesOf(shared), titlesOf(kai.shelf.id)], [['Akira'], ['Gantz']]);
    assert.equal(db.prepare('SELECT wish_priority FROM mangas WHERE id = ?').get(id).wish_priority, null);
    assert.deepEqual(res.warnings.map(w => w.line), [5]);
    assert.match(res.warnings[0].message, /„Dachboden“\. Diese Reihen kommen in „/);

    // the name of a shelf that belongs to somebody else says nothing about it
    const foreign = await ok(kai('POST', '/import/csv', { csv: 'Reihe;Bandnummer;Regal\nFremd;1;Keller\n', dry_run: true }));
    assert.match(foreign.warnings[0].message, /Kein Regal von dir heißt so: „Keller“/);
});

test('shelf_id and one_shelf put every row into one shelf; a file without "Regal" warns about series of another shelf', async () => {
    const jan = await account('jan');
    const other = await newShelf(jan, 'Jan zwei');
    await series(jan, other, 'Vagabond');
    const old = await ok(jan('POST', '/import/csv', { csv: 'Reihe;Bandnummer\nVagabond;1\nVagabond;2\nRe:Zero;1\n', dry_run: true }));
    assert.deepEqual(old.warnings.map(w => [w.line, w.message]), [[2, 'Schon in einem anderen Regal, hier würden sie doppelt angelegt: „Vagabond“ (1)']]);
    assert.deepEqual(old.shelves, [{ id: jan.shelf.id, name: jan.shelf.name, created_series: 2, created_volumes: 3 }]);

    const file = 'Reihe;Bandnummer;Regal\nEins;1;Jan zwei\n';
    const single = await ok(jan('POST', '/import/csv', { csv: file, one_shelf: true, dry_run: true }));
    assert.deepEqual([single.shelves[0].id, single.warnings], [jan.shelf.id, []]);
    const chosen = await ok(jan('POST', '/import/csv', { csv: 'Reihe;Bandnummer;Regal\nEins;1;Woanders\n', shelf_id: other, dry_run: true }));
    assert.deepEqual([chosen.shelves[0].id, chosen.warnings], [other, []]);
});

test('the volume of a one-volume series counts without a number too (Manga Passion: "Special")', async () => {
    const { getSeriesProgress, getVolumeProgressCounts } = await import('../frontend/src/utils/volumeHelpers.js');
    const lea = await account('lea');
    const completed = async () => (await ok(lea('GET', '/stats'))).summary.completed_series;
    const add = async (title, total, volumes) => {
        const { id } = await ok(lea('POST', '/mangas', { title, total_volumes: total, shelf_id: lea.shelf.id }));
        for (const [volume_number, type, status] of volumes) await ok(lea('POST', '/volumes', { manga_id: id, volume_number, type, status }));
        return id;
    };
    const cases = [
        ['Look Back', 1, [['Special', 'special', 'Vorhanden']], { owned: 1, total: 1, extras: 0, pct: 100 }],
        ['Emanon', 1, [['Einzelband', 'volume', 'Vorhanden'], ['Artbook', 'special', 'Vorhanden']], { owned: 1, total: 1, extras: 1, pct: 100 }],
        ['Eri offen', 1, [['Special', 'special', 'Fehlt']], { owned: 0, total: 1, extras: 0, pct: 0 }],
        ['Eins fehlt', 1, [['1', 'volume', 'Fehlt'], ['Artbook', 'special', 'Vorhanden']], { owned: 0, total: 1, extras: 1, pct: 0 }],
        ['Nur Schuber', 1, [['Schuber 1', 'schuber', 'Vorhanden']], { owned: 0, total: 1, extras: 1, pct: 0 }],
        ['Zwei Bände', 2, [['1', 'volume', 'Vorhanden'], ['Special', 'special', 'Vorhanden']], { owned: 1, total: 2, extras: 1, pct: 50 }],
        ['Ohne Gesamtzahl', null, [['Special', 'special', 'Vorhanden']], { owned: 0, total: 0, extras: 1, pct: null }]
    ];
    const before = await completed();
    for (const [title, total, volumes, expected] of cases) {
        const id = await add(title, total, volumes);
        const row = (await ok(lea('GET', '/mangas'))).find(m => m.id === id);
        const detail = await ok(lea('GET', `/mangas/${id}`));
        assert.deepEqual(getSeriesProgress(row), expected, `${title}: list`);
        assert.deepEqual(getSeriesProgress({ ...getVolumeProgressCounts(detail.volumes, detail.total_volumes), total_volumes: total }), expected, `${title}: detail`);
    }
    assert.equal(await completed(), before + 2);
});

test('the trash names the final day in the app\'s time zone', async () => {
    const id = await series(admin, undefined, 'Kurz nach Mitternacht', []);
    const { trash_id: trashId } = await ok(admin('DELETE', `/mangas/${id}`));
    const purgeAt = async (deletedAt) => {
        db.prepare('UPDATE trash SET deleted_at = ? WHERE id = ?').run(deletedAt, trashId);
        return (await ok(admin('GET', '/trash'))).items.find(i => i.id === trashId).purge_at;
    };
    // 00:30 on the 2nd in Berlin is 23:30 on the 1st in UTC
    assert.equal(await purgeAt('2026-12-01 23:30:00'), '2027-01-01');
    assert.equal(await purgeAt('2026-12-01 12:00:00'), '2026-12-31');
});
