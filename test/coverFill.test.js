const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Volume covers right after volumes were added (core/mangaPassion/coverFill.js). Isolated DB; the edition data is seeded
// into the Manga Passion cache, images come from a stub instead of the network.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'manga-shelf-cover-fill-test-'));
process.env.DATA_DIR = dataDir;

const { db, closeDb, createCtx } = require('../db');
const { md5Hex } = require('../core/lib/md5');
const { startCoverFill, fillVolumeCovers, coverFillsSettled } = require('../core/mangaPassion/coverFill');
const { autofillVolumes } = require('../core/handlers/mangaPassion');

const realFetch = global.fetch;
test.before(() => {
    // Manga Passion itself is never asked: everything comes from the cache
    global.fetch = async () => { throw new Error('offline in tests'); };
});
test.after(async () => {
    await coverFillsSettled();
    global.fetch = realFetch;
    closeDb();
    fs.rmSync(dataDir, { recursive: true, force: true });
});

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(1200, 7)]);
const coverUrl = (n, edition) => `https://media.manga-passion.de/covers/${edition}/band-${n}.jpg`;
const localName = (url) => `/uploads/mp-cov-${md5Hex(url).slice(0, 16)}.jpg`;

let nextEdition = 7100;
function seedEdition(volumes, { title = 'Coverreihe' } = {}) {
    const id = nextEdition++;
    const data = { edition: { id, title, publisher: 'Carlsen Manga', total_volumes: volumes.length, author: 'X' }, volumes };
    db.prepare('INSERT OR REPLACE INTO manga_passion_cache (cache_key, json_data, created_at) VALUES (?, ?, ?)')
        .run(`mp_edition_vols_${id}`, JSON.stringify(data), Date.now());
    return id;
}
const ov = (n, edition, extra = {}) => ({
    id: edition * 100 + n, num: n, volume_number: String(n), title: null, price: 8, release_date: '2024-01-10',
    cover_image: coverUrl(n, edition), ...extra
});
function createManga(edition, { title = 'Coverreihe', language = 'de' } = {}) {
    return Number(db.prepare(`INSERT INTO mangas (title, publisher, manga_passion_id, language) VALUES (?, 'Carlsen Manga', ?, ?)`)
        .run(title, edition, language).lastInsertRowid);
}
const addVolume = (mangaId, n, status = 'Vorhanden', extra = {}) => Number(db.prepare(
    'INSERT INTO volumes (manga_id, volume_number, status, type, cover_image, language) VALUES (?, ?, ?, ?, ?, ?)'
).run(mangaId, String(n), status, 'volume', extra.cover_image ?? null, extra.language ?? null).lastInsertRowid);
const coverOf = (id) => db.prepare('SELECT cover_image FROM volumes WHERE id = ?').get(id).cover_image;

/** ctx whose image downloads go to `fetchImage(url)`; records every requested URL in `asked`. */
function ctxWith(fetchImage, extra = {}) {
    const asked = [];
    const base = createCtx();
    const ctx = createCtx({
        http: { ...base.http, fetchImage: async (url) => { asked.push(url); return fetchImage(url); } },
        ...extra
    });
    return { ctx, asked };
}
const okImage = async () => ({ buffer: JPEG });

test('every volume without a cover gets the edition cover, owned ones too; own, removed and foreign-language covers stay', async () => {
    const edition = seedEdition([1, 2, 3, 4, 5].map(n => ov(n, nextEdition)));
    const id = createManga(edition);
    const owned = addVolume(id, 1, 'Vorhanden');
    const missing = addVolume(id, 2, 'Fehlt');
    const own = addVolume(id, 3, 'Vorhanden', { cover_image: '/uploads/eigenes.jpg' });
    const removed = addVolume(id, 4, 'Vorhanden');
    db.prepare(`UPDATE volumes SET local_fields = '["cover_image"]' WHERE id = ?`).run(removed);
    const english = addVolume(id, 5, 'Vorhanden', { language: 'en' });

    const { ctx, asked } = ctxWith(okImage);
    const written = await fillVolumeCovers(ctx, id, JSON.parse(db.prepare('SELECT json_data FROM manga_passion_cache WHERE cache_key = ?').get(`mp_edition_vols_${edition}`).json_data).volumes);

    assert.equal(written, 2);
    assert.deepEqual(asked.sort(), [coverUrl(1, edition), coverUrl(2, edition)]);
    assert.equal(coverOf(owned), localName(coverUrl(1, edition)));
    assert.equal(coverOf(missing), localName(coverUrl(2, edition)));
    assert.equal(coverOf(own), '/uploads/eigenes.jpg');
    assert.equal(coverOf(removed), null);
    assert.equal(coverOf(english), null);
    assert.ok(fs.existsSync(path.join(dataDir, 'uploads', path.basename(localName(coverUrl(1, edition))))));
    // the same files and the same catalog write as the daily check: a source value in the catalog
    const entry = db.prepare('SELECT cv.cover_image, cv.source_fields FROM catalog_volumes cv JOIN volumes v ON v.catalog_volume_id = cv.id WHERE v.id = ?').get(owned);
    assert.equal(entry.cover_image, localName(coverUrl(1, edition)));
    assert.match(entry.source_fields, /cover_image/);
    assert.equal(db.prepare('SELECT local_fields FROM volumes WHERE id = ?').get(owned).local_fields, null);
});

test('a failed download leaves the cover empty, so the daily check or the next autofill tries again', async () => {
    const edition = seedEdition([ov(1, nextEdition), ov(2, nextEdition)]);
    const id = createManga(edition);
    const a = addVolume(id, 1, 'Fehlt');
    const b = addVolume(id, 2, 'Fehlt');
    const { ctx } = ctxWith(async (url) => {
        if (url.endsWith('band-2.jpg')) throw new Error('timeout');
        return { buffer: JPEG };
    });
    const volumes = [ov(1, edition), ov(2, edition)];
    assert.equal(await fillVolumeCovers(ctx, id, volumes), 1);
    assert.equal(coverOf(a), localName(coverUrl(1, edition)));
    assert.equal(coverOf(b), null, 'no remote address is stored');
});

test('a cover set during the download wins, and a restore during the download writes nothing', async () => {
    const edition = seedEdition([ov(1, nextEdition)]);
    const id = createManga(edition);
    const vol = addVolume(id, 1, 'Fehlt');
    const { ctx } = ctxWith(async () => {
        db.prepare("UPDATE volumes SET cover_image = '/uploads/von-hand.jpg' WHERE id = ?").run(vol);
        return { buffer: JPEG };
    });
    assert.equal(await fillVolumeCovers(ctx, id, [ov(1, edition)]), 0);
    assert.equal(coverOf(vol), '/uploads/von-hand.jpg');

    // another edition: the first one's cover file exists now and would be reused without a download
    const second = seedEdition([ov(1, nextEdition)]);
    const other = addVolume(createManga(second, { title: 'Coverreihe B' }), 1, 'Fehlt');
    let generation = 1;
    const base = createCtx();
    const restoring = createCtx({
        db: { ...base.db, generation: () => generation },
        http: { ...base.http, fetchImage: async () => { generation = 2; return { buffer: JPEG }; } }
    });
    const otherManga = db.prepare('SELECT manga_id FROM volumes WHERE id = ?').get(other).manga_id;
    assert.equal(await fillVolumeCovers(restoring, otherManga, [ov(1, second)]), 0);
    assert.equal(coverOf(other), null);
});

test('startCoverFill answers with the count at once and fetches in the background; without cached edition data nothing starts', async () => {
    const edition = seedEdition([ov(1, nextEdition), ov(2, nextEdition), ov(3, nextEdition)]);
    const id = createManga(edition);
    const ids = [addVolume(id, 1), addVolume(id, 2, 'Fehlt'), addVolume(id, 3, 'Erscheint bald')];
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const { ctx, asked } = ctxWith(async () => { await gate; return { buffer: JPEG }; });

    assert.equal(await startCoverFill(ctx, id, edition), 3);
    assert.ok(ids.every(v => coverOf(v) === null), 'the answer does not wait for the covers');
    // a second call while it runs adds no second download run now
    assert.equal(await startCoverFill(ctx, id, edition), 3);
    release();
    await coverFillsSettled();
    assert.deepEqual(ids.map(coverOf), [1, 2, 3].map(n => localName(coverUrl(n, edition))));
    assert.equal(new Set(asked).size, 3);

    const uncached = createManga(999999, { title: 'Ohne Cache' });
    addVolume(uncached, 1);
    assert.equal(await startCoverFill(ctx, uncached, 999999), 0);
    assert.equal(await startCoverFill(ctx, uncached, null), 0);
});

test('POST /mangas/:id/autofill-volumes fills dates at once and names the covers still on their way', async () => {
    const edition = seedEdition([ov(1, nextEdition), ov(2, nextEdition)]);
    const id = createManga(edition);
    const ids = [addVolume(id, 1), addVolume(id, 2, 'Fehlt')];
    const { ctx } = ctxWith(okImage, { user: { id: 1, username: 'admin', role: 'admin' } });

    const { body } = await autofillVolumes(ctx, { params: { id: String(id) }, body: {} });
    assert.equal(body.success, true);
    assert.equal(body.updated_count, 2);
    assert.equal(body.covers_pending, 2);
    assert.equal(db.prepare('SELECT release_date FROM volumes WHERE id = ?').get(ids[0]).release_date, '2024-01-10');
    await coverFillsSettled();
    assert.deepEqual(ids.map(coverOf), [1, 2].map(n => localName(coverUrl(n, edition))));

    // everything has its cover now: the next autofill starts nothing
    const again = await autofillVolumes(ctx, { params: { id: String(id) }, body: {} });
    assert.equal(again.body.covers_pending, 0);
});
