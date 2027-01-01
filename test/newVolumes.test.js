const test = require('node:test');
const { mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Isolated DB; edition data is seeded into the Manga Passion cache and the network is stubbed to fail.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'manga-shelf-new-volumes-test-'));
process.env.DATA_DIR = dataDir;

const { db, closeDb, createCtx } = require('../db');
const { importNewVolumes, MAX_NEW_PER_RUN } = require('../core/mangaPassion/newVolumes');

const NOW = new Date('2026-12-04T10:00:00Z');
// The edition data marks a dated volume released by the wall clock (client.js prepareEditionResult), while each run
// here is given its own `now`. Hold the wall clock at NOW, so the dates below keep meaning the same on any test day.
mock.timers.enable({ apis: ['Date'], now: NOW });

const realFetch = global.fetch;
let fetched = [];
let answerSearch = false;
test.before(() => {
    global.fetch = async (url) => {
        fetched.push(String(url));
        if (answerSearch && String(url).includes('/editions?title=')) {
            return new Response(JSON.stringify({ 'hydra:member': [] }), { status: 200, headers: { 'content-type': 'application/ld+json' } });
        }
        throw new Error('offline in tests');
    };
});
test.after(() => {
    global.fetch = realFetch;
    mock.timers.reset();
    closeDb();
    fs.rmSync(dataDir, { recursive: true, force: true });
});

let nextEdition = 8000;
function seedEdition(volumes, edition = {}, { createdAt = Date.now() } = {}) {
    const id = nextEdition++;
    const data = { edition: { id, title: 'Testreihe', publisher: 'Carlsen Manga', total_volumes: null, author: 'X', ...edition }, volumes };
    db.prepare('INSERT OR REPLACE INTO manga_passion_cache (cache_key, json_data, created_at) VALUES (?, ?, ?)')
        .run(`mp_edition_vols_${id}`, JSON.stringify(data), createdAt);
    return id;
}
const ov = (n, release_date, extra = {}) => ({ id: 100000 + nextEdition * 100 + n, num: n, volume_number: String(n), title: null, price: 8, release_date, type: 0, ...extra });
function createManga({ edition = null, total = null, createdAt = '2025-06-01 12:00:00', collecting = 'aktiv', language = 'de', format = 'print', title = 'Reihe' } = {}) {
    return Number(db.prepare(`INSERT INTO mangas (title, publisher, total_volumes, manga_passion_id, created_at, collecting, language, format)
        VALUES (?, 'Carlsen Manga', ?, ?, ?, ?, ?, ?)`).run(title, total, edition, createdAt, collecting, language, format).lastInsertRowid);
}
const addVolume = (mangaId, n, status = 'Vorhanden', type = 'volume') =>
    db.prepare('INSERT INTO volumes (manga_id, volume_number, status, type) VALUES (?, ?, ?, ?)').run(mangaId, String(n), status, type);
const volumesOf = (id) => db.prepare("SELECT volume_number AS n, status FROM volumes WHERE manga_id = ? AND type = 'volume' ORDER BY CAST(volume_number AS INTEGER)").all(id)
    .map(v => `${v.n}:${v.status}`);
const watchOf = (id) => db.prepare('SELECT * FROM mp_volume_watch WHERE manga_id = ?').get(id);
const run = (now = NOW) => importNewVolumes(createCtx(), { now, pauseMs: 0 });

test('first look: volumes out before the series was created stay as they are, later and announced ones are added', async () => {
    const edition = seedEdition([
        ov(1, '2024-01-10'), ov(2, '2024-05-10'), ov(3, '2025-01-10'), ov(4, '2025-03-10'),
        ov(5, '2025-09-10'), ov(6, '2027-02-10'), ov(7, null)
    ]);
    const id = createManga({ edition, total: 5 });
    addVolume(id, 1);
    addVolume(id, 2);
    addVolume(id, 3, 'Fehlt');
    addVolume(id, 4, 'Fehlt');
    const report = await run();
    assert.deepEqual(volumesOf(id), ['1:Vorhanden', '2:Vorhanden', '3:Fehlt', '4:Fehlt', '5:Fehlt', '6:Erscheint bald']);
    assert.deepEqual(report.series.find(s => s.id === id).numbers, [5, 6]);
    assert.equal(watchOf(id).through_number, 6);
    assert.equal(watchOf(id).edition_id, edition);
    // the stored total the new volumes passed goes up
    assert.equal(db.prepare('SELECT total_volumes AS t FROM mangas WHERE id = ?').get(id).t, 6);
    const added = db.prepare("SELECT release_date, price, manga_passion_volume_id FROM volumes WHERE manga_id = ? AND volume_number = '5'").get(id);
    assert.equal(added.release_date, '2025-09-10');
    assert.equal(added.price, 8);
    assert.ok(added.manga_passion_volume_id);
});

test('later runs: a deleted placeholder is not added again, a newly dated volume is', async () => {
    const volumes = [ov(1, '2024-01-10'), ov(2, '2026-12-20'), ov(3, null)];
    const edition = seedEdition(volumes);
    const id = createManga({ edition });
    addVolume(id, 1);
    await run();
    assert.deepEqual(volumesOf(id), ['1:Vorhanden', '2:Erscheint bald']);

    db.prepare("DELETE FROM volumes WHERE manga_id = ? AND volume_number = '2'").run(id);
    volumes[2] = { ...volumes[2], release_date: '2027-04-01' };
    db.prepare('UPDATE manga_passion_cache SET json_data = ? WHERE cache_key = ?')
        .run(JSON.stringify({ edition: { id: edition, title: 'Testreihe', publisher: 'Carlsen Manga', author: 'X' }, volumes }), `mp_edition_vols_${edition}`);
    await run(new Date('2026-12-05T10:00:00Z'));
    assert.deepEqual(volumesOf(id), ['1:Vorhanden', '3:Erscheint bald']);
    assert.equal(watchOf(id).through_number, 3);
});

test('a volume the user adds raises what counts as known', async () => {
    const edition = seedEdition([ov(1, '2024-01-10'), ov(2, '2026-01-10'), ov(3, '2026-02-10')]);
    const id = createManga({ edition, createdAt: '2025-12-01 00:00:00' });
    addVolume(id, 1);
    addVolume(id, 3);
    await run();
    // 2 lies below the highest volume of the collection: it is a gap for the user to decide, not new
    assert.deepEqual(volumesOf(id), ['1:Vorhanden', '3:Vorhanden']);
    assert.equal(watchOf(id).through_number, 3);
});

test('another edition starts over with a first look', async () => {
    const first = seedEdition([ov(1, '2024-01-10'), ov(2, '2026-01-10')]);
    const second = seedEdition([ov(1, '2024-01-10'), ov(2, '2026-01-10'), ov(3, '2026-11-10')]);
    const id = createManga({ edition: first, createdAt: '2026-06-01 00:00:00' });
    addVolume(id, 1);
    addVolume(id, 2, 'Fehlt');
    await run();
    assert.deepEqual(volumesOf(id), ['1:Vorhanden', '2:Fehlt']);
    assert.equal(watchOf(id).through_number, 2);
    db.prepare('UPDATE mangas SET manga_passion_id = ? WHERE id = ?').run(second, id);
    await run(new Date('2026-12-05T10:00:00Z'));
    assert.deepEqual(volumesOf(id), ['1:Vorhanden', '2:Fehlt', '3:Fehlt']);
    assert.equal(watchOf(id).edition_id, second);
});

test('behind: a series with an open gap from before it was created gets nothing new until the gap is filled', async () => {
    const edition = seedEdition([
        ov(1, '2024-01-10'), ov(2, '2024-05-10'), ov(3, '2025-01-10'), ov(4, '2025-09-10'), ov(5, '2027-02-10')
    ]);
    const id = createManga({ edition, createdAt: '2025-06-01 12:00:00' });
    addVolume(id, 1);
    const report = await run();
    // 2 and 3 were out when the series was created and are no rows: 4 on the shopping list would skip them
    assert.deepEqual(volumesOf(id), ['1:Vorhanden']);
    assert.ok(report.behind >= 1);
    assert.equal(report.series.find(s => s.id === id), undefined);
    assert.equal(watchOf(id), undefined, 'no saved state: every run looks again');
    // the user takes the gap over ("Alle auf Einkaufsliste"): from now on the newer volumes come by themselves
    addVolume(id, 2, 'Fehlt');
    addVolume(id, 3, 'Fehlt');
    await run();
    assert.deepEqual(volumesOf(id), ['1:Vorhanden', '2:Fehlt', '3:Fehlt', '4:Fehlt', '5:Erscheint bald']);
    assert.equal(watchOf(id).through_number, 5);
});

test('paused, dropped, foreign-language, webtoon and empty series are left alone', async () => {
    const edition = seedEdition([ov(1, '2024-01-10'), ov(2, '2027-01-10')]);
    const ids = [
        createManga({ edition, collecting: 'pausiert' }),
        createManga({ edition, collecting: 'abgebrochen' }),
        createManga({ edition, language: 'en' }),
        createManga({ edition, format: 'webtoon' })
    ];
    for (const id of ids) addVolume(id, 1);
    const empty = createManga({ edition });
    await run();
    for (const id of ids) {
        assert.deepEqual(volumesOf(id), ['1:Vorhanden']);
        assert.equal(watchOf(id), undefined);
    }
    assert.deepEqual(volumesOf(empty), []);
});

test('an edition that cannot be loaded completely decides nothing', async () => {
    // older than the cache lifetime and Manga Passion is unreachable: the stale copy is not used for adding volumes
    const edition = seedEdition([ov(1, '2024-01-10'), ov(2, '2026-11-10')], {}, { createdAt: Date.now() - 2 * 24 * 60 * 60 * 1000 });
    const id = createManga({ edition });
    addVolume(id, 1);
    await run();
    assert.deepEqual(volumesOf(id), ['1:Vorhanden']);
    assert.equal(watchOf(id), undefined);
});

test('at most MAX_NEW_PER_RUN volumes per series and run; the rest follows the next day', async () => {
    const count = MAX_NEW_PER_RUN + 5;
    const edition = seedEdition(Array.from({ length: count }, (_, i) => ov(i + 1, i === 0 ? '2024-01-10' : '2026-03-01')));
    const id = createManga({ edition, createdAt: '2025-01-01 00:00:00' });
    addVolume(id, 1);
    await run();
    assert.equal(volumesOf(id).length, MAX_NEW_PER_RUN + 1);
    await run(new Date('2026-12-05T10:00:00Z'));
    assert.equal(volumesOf(id).length, count);
});

test('a series without an edition is searched at most once a week', async () => {
    const id = createManga({ title: 'Ganz unbekannte Reihe' });
    addVolume(id, 1);
    fetched = [];
    await run();
    assert.ok(fetched.some(u => u.includes('/editions?title=')), 'searched Manga Passion');
    // the search failed (offline): nothing is stored, the next run tries again
    assert.equal(watchOf(id), undefined);

    // a search that found nothing is remembered for a week
    answerSearch = true;
    fetched = [];
    await run();
    assert.ok(watchOf(id).link_checked_at);
    fetched = [];
    await run(new Date(NOW.getTime() + 24 * 60 * 60 * 1000));
    assert.equal(fetched.filter(u => u.includes('/editions?title=')).length, 0);
    assert.equal(watchOf(id).link_checked_at, NOW.toISOString());
    const weekLater = new Date(NOW.getTime() + 8 * 24 * 60 * 60 * 1000);
    await run(weekLater);
    assert.equal(watchOf(id).link_checked_at, weekLater.toISOString(), 'searched again after a week');
    answerSearch = false;
});

test('scheduler: the check runs once a day from one hour after the backup hour, as a tracked job', async (t) => {
    const newVolumes = require('../core/mangaPassion/newVolumes');
    const lifecycle = require('../services/lifecycle');
    const { runNewVolumesIfDue } = require('../services/scheduler');
    db.prepare("DELETE FROM app_settings WHERE key = 'mp_new_volumes_day'").run();
    let calls = 0;
    let release;
    t.mock.method(newVolumes, 'importNewVolumes', () => {
        calls++;
        return new Promise((resolve) => { release = () => resolve({ checked: 1, added: 0, linked: 0, failed: 0, stopped: false, series: [] }); });
    });
    const schedule = { hour: 3, timeZone: 'UTC' };
    assert.equal(await runNewVolumesIfDue(new Date('2026-12-04T03:30:00Z'), schedule), null, 'not before 4:00');
    const running = runNewVolumesIfDue(new Date('2026-12-04T04:10:00Z'), schedule);
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(lifecycle.runningJobs(), ['Neue Bände']);
    release();
    assert.equal((await running).checked, 1);
    assert.equal(await runNewVolumesIfDue(new Date('2026-12-04T09:00:00Z'), schedule), null, 'once a day');
    const next = runNewVolumesIfDue(new Date('2026-12-05T05:00:00Z'), schedule);
    await new Promise((r) => setImmediate(r));
    release();
    await next;
    assert.equal(calls, 2);
});

const addDated = (mangaId, n, status, releaseDate) =>
    db.prepare('INSERT INTO volumes (manga_id, volume_number, status, type, release_date) VALUES (?, ?, ?, ?, ?)').run(mangaId, String(n), status, 'volume', releaseDate);
const statusOf = (id) => Object.fromEntries(db.prepare("SELECT volume_number AS n, status FROM volumes WHERE manga_id = ? ORDER BY CAST(volume_number AS INTEGER)").all(id).map(v => [v.n, v.status]));

test('release day: announced volumes become "Fehlt" once their day has come, pre-orders and later ones stay', async () => {
    // no edition and a foreign language: the series is never asked about, the switch needs no Manga Passion answer
    const id = createManga({ title: 'Erscheinungstag', language: 'en' });
    addDated(id, 1, 'Erscheint bald', '2026-12-03');
    addDated(id, 2, 'Erscheint bald', '2026-12-04');
    addDated(id, 3, 'Erscheint bald', '2026-12-05');
    addDated(id, 4, 'Erscheint bald', '2026-11');
    addDated(id, 5, 'Erscheint bald', '2026-12');
    addDated(id, 6, 'Erscheint bald', '2025');
    addDated(id, 7, 'Erscheint bald', null);
    addDated(id, 8, 'Vorbestellt', '2026-12-01');
    addDated(id, 9, 'Bestellt', '2026-12-01');
    addDated(id, 10, 'Erscheint bald', 'bald');
    const report = await run();
    assert.deepEqual(statusOf(id), {
        1: 'Fehlt', 2: 'Fehlt', 3: 'Erscheint bald', 4: 'Fehlt', 5: 'Erscheint bald', 6: 'Fehlt', 7: 'Erscheint bald',
        8: 'Vorbestellt', 9: 'Bestellt', 10: 'Erscheint bald'
    });
    assert.deepEqual(report.released.filter(v => v.manga_id === id).map(v => v.volume_number), ['1', '2', '4', '6']);
    assert.ok(report.released.every(v => v.title));
    // a second run the same day changes nothing more
    const again = await run();
    assert.equal(again.released.filter(v => v.manga_id === id).length, 0);
});

test('release day follows the app time zone: 23:30 UTC on Dec 4 is already Dec 5 in Berlin', async () => {
    const id = createManga({ title: 'Zeitzone', language: 'en' });
    addDated(id, 1, 'Erscheint bald', '2026-12-05');
    await run(new Date('2026-12-04T23:30:00Z'));
    assert.equal(statusOf(id)['1'], 'Fehlt');
    const id2 = createManga({ title: 'Zeitzone 2', language: 'en' });
    addDated(id2, 1, 'Erscheint bald', '2026-12-06');
    await run(new Date('2026-12-05T22:59:00Z'));
    assert.equal(statusOf(id2)['1'], 'Erscheint bald');
});

test('release day: an announced volume the daily check added becomes "Fehlt" on a later day', async () => {
    const edition = seedEdition([ov(1, '2024-01-10'), ov(2, '2026-12-20')]);
    const id = createManga({ edition });
    addVolume(id, 1);
    await run();
    assert.deepEqual(volumesOf(id), ['1:Vorhanden', '2:Erscheint bald']);
    const later = await run(new Date('2026-12-21T09:00:00Z'));
    assert.deepEqual(volumesOf(id), ['1:Vorhanden', '2:Fehlt']);
    assert.deepEqual(later.released.filter(v => v.manga_id === id).map(v => v.volume_number), ['2']);
});

// ---- keeping the volumes already in a series up to date (core/mangaPassion/volumeRefresh.js) ----

const volumeRow = (mangaId, n) => db.prepare("SELECT status, release_date, release_year, price, pages, cover_image, manga_passion_volume_id FROM volumes WHERE manga_id = ? AND volume_number = ?").get(mangaId, String(n));
const reseed = (id, volumes, edition = {}) => db.prepare('INSERT OR REPLACE INTO manga_passion_cache (cache_key, json_data, created_at) VALUES (?, ?, ?)')
    .run(`mp_edition_vols_${id}`, JSON.stringify({ edition: { id, title: 'Testreihe', publisher: 'Carlsen Manga', total_volumes: null, author: 'X', ...edition }, volumes }), Date.now());

test('postponed: an announced volume takes the new date and stays "Erscheint bald" past the old one; cover, price and pages follow', async () => {
    const edition = seedEdition([ov(1, '2024-01-10'), ov(2, '2026-12-20', { price: null })]);
    const id = createManga({ edition, title: 'Verschoben' });
    addVolume(id, 1);
    await run();
    assert.deepEqual(volumesOf(id), ['1:Vorhanden', '2:Erscheint bald']);
    const mpId = 100000 + edition * 100 + 2;
    reseed(edition, [ov(1, '2024-01-10'), { ...ov(2, '2027-02-10', { price: 9.5, pages: 192, cover_image: 'https://media.manga-passion.de/cover2.jpg' }), id: mpId }]);
    const report = await run(new Date('2026-12-21T09:00:00Z'));
    const v = volumeRow(id, 2);
    assert.equal(v.status, 'Erscheint bald');
    assert.equal(v.release_date, '2027-02-10');
    assert.equal(v.release_year, 2027);
    assert.equal(v.price, 9.5);
    assert.equal(v.pages, 192);
    // offline in tests: the download fails and the remote URL is kept (the cover cache serves it)
    assert.equal(v.cover_image, 'https://media.manga-passion.de/cover2.jpg');
    assert.deepEqual(report.moved.filter(m => m.manga_id === id).map(m => [m.from, m.to]), [['2026-12-20', '2027-02-10']]);
    assert.equal(report.released.filter(r => r.manga_id === id).length, 0);
    assert.deepEqual(report.logged.moved.map(m => m.to), ['2027-02-10']);
});

test('postponed: a pre-order follows the new date, an owned volume and a date the shelf set itself stay', async () => {
    const edition = seedEdition([ov(1, '2026-11-10'), ov(2, '2026-12-10'), ov(3, '2027-01-10')]);
    const id = createManga({ edition, title: 'Vorbestellt verschoben' });
    db.prepare("INSERT INTO volumes (manga_id, volume_number, status, type, release_date) VALUES (?, '1', 'Vorhanden', 'volume', '2026-11-10')").run(id);
    addDated(id, 2, 'Vorbestellt', '2026-12-10');
    addDated(id, 3, 'Erscheint bald', '2027-01-10');
    db.prepare("UPDATE volumes SET local_fields = '[\"release_date\"]' WHERE manga_id = ? AND volume_number = '3'").run(id);
    reseed(edition, [ov(1, '2026-11-20'), ov(2, '2027-01-15'), ov(3, '2027-03-01')]);
    await run();
    assert.equal(volumeRow(id, 1).release_date, '2026-11-10');
    assert.equal(volumeRow(id, 2).release_date, '2027-01-15');
    assert.equal(volumeRow(id, 2).status, 'Vorbestellt');
    assert.equal(volumeRow(id, 3).release_date, '2027-01-10');
});

test('postponed: a volume already switched to "Fehlt" whose new date lies ahead goes back to "Erscheint bald"', async () => {
    const edition = seedEdition([ov(1, '2024-01-10'), ov(2, '2027-04-01')]);
    const id = createManga({ edition, title: 'Zurück' });
    addVolume(id, 1);
    addDated(id, 2, 'Fehlt', '2026-12-01');
    const report = await run();
    assert.equal(volumeRow(id, 2).status, 'Erscheint bald');
    assert.equal(volumeRow(id, 2).release_date, '2027-04-01');
    assert.equal(report.reopened.length >= 1, true);
    // a missing volume whose date only moved within the past stays missing
    const edition2 = seedEdition([ov(1, '2024-01-10'), ov(2, '2026-11-15')]);
    const id2 = createManga({ edition: edition2, title: 'Bleibt' });
    addVolume(id2, 1);
    addDated(id2, 2, 'Fehlt', '2026-11-01');
    await run();
    assert.equal(volumeRow(id2, 2).status, 'Fehlt');
    assert.equal(volumeRow(id2, 2).release_date, '2026-11-01');
});

test('postponed: the same edition in another shelf gets the same status rule and its own "Termin verschoben"', async () => {
    // the date reaches the other shelf's row through the catalog before its series is checked (Gemini audit BUG-01)
    db.prepare("INSERT OR IGNORE INTO shelves (id, name) VALUES (2, 'Zweites Regal')").run();
    const edition = seedEdition([ov(1, '2024-01-10'), ov(2, '2026-12-01'), ov(3, '2026-12-20'), ov(4, '2026-12-28')]);
    const first = createManga({ edition, title: 'Zwei Regale' });
    const second = Number(db.prepare(`INSERT INTO mangas (title, publisher, manga_passion_id, created_at, collecting, language, format, shelf_id)
        VALUES ('Zwei Regale', 'Carlsen Manga', ?, '2025-06-01 12:00:00', 'aktiv', 'de', 'print', 2)`).run(edition).lastInsertRowid);
    for (const id of [first, second]) {
        addVolume(id, 1);
        addDated(id, 2, 'Fehlt', '2026-12-01');
    }
    addDated(first, 3, 'Erscheint bald', '2026-12-20');
    addDated(second, 3, 'Vorbestellt', '2026-12-20');
    addDated(first, 4, 'Erscheint bald', '2026-12-28');
    addDated(second, 4, 'Vorhanden', '2026-12-28');
    const idOf = (mangaId, n) => db.prepare('SELECT id FROM volumes WHERE manga_id = ? AND volume_number = ?').get(mangaId, String(n)).id;
    assert.equal(db.prepare('SELECT catalog_volume_id AS c FROM volumes WHERE id = ?').get(idOf(first, 2)).c,
        db.prepare('SELECT catalog_volume_id AS c FROM volumes WHERE id = ?').get(idOf(second, 2)).c, 'one catalog volume for both shelves');
    reseed(edition, [ov(1, '2024-01-10'), ov(2, '2027-02-10'), ov(3, '2027-01-15'), ov(4, '2027-03-01')]);
    const report = await run();
    for (const id of [first, second]) {
        assert.deepEqual([volumeRow(id, 2).status, volumeRow(id, 2).release_date], ['Erscheint bald', '2027-02-10'], `shelf of series ${id}`);
    }
    assert.equal(volumeRow(second, 3).status, 'Vorbestellt');
    assert.equal(volumeRow(second, 3).release_date, '2027-01-15');
    // an owned volume elsewhere takes the edition's date (catalog), but no status and no notice line
    assert.equal(volumeRow(second, 4).status, 'Vorhanden');
    const moved = (mangaId) => report.moved.filter(m => m.manga_id === mangaId).map(m => [m.id, m.from, m.to]).sort((a, b) => a[0] - b[0]);
    assert.deepEqual(moved(first), [[idOf(first, 2), '2026-12-01', '2027-02-10'], [idOf(first, 3), '2026-12-20', '2027-01-15'], [idOf(first, 4), '2026-12-28', '2027-03-01']]);
    assert.deepEqual(moved(second), [[idOf(second, 2), '2026-12-01', '2027-02-10'], [idOf(second, 3), '2026-12-20', '2027-01-15']]);
    assert.ok(report.reopened.includes(idOf(second, 2)));
    const logged = new Set(report.logged.moved.map(m => m.id));
    assert.ok(logged.has(idOf(second, 2)) && logged.has(idOf(second, 3)), 'the other shelf gets its "Termin verschoben" lines');
    // a second run changes nothing more
    const again = await run(new Date('2026-12-05T10:00:00Z'));
    assert.equal(again.moved.filter(m => [first, second].includes(m.manga_id)).length, 0);
});

test('dates: a month that gets its day is filled without counting as a postponement; the same month stays', async () => {
    const edition = seedEdition([ov(1, '2024-01-10'), ov(2, '2027-02-14'), ov(3, '2027-03')]);
    const id = createManga({ edition, title: 'Genauer' });
    addVolume(id, 1);
    addDated(id, 2, 'Erscheint bald', '2027-02');
    addDated(id, 3, 'Erscheint bald', '2027-03-05');
    addDated(id, 4, 'Erscheint bald', null);
    reseed(edition, [ov(1, '2024-01-10'), ov(2, '2027-02-14'), ov(3, '2027-03'), ov(4, '2027-05-02')]);
    const report = await run();
    assert.equal(volumeRow(id, 2).release_date, '2027-02-14');
    assert.equal(volumeRow(id, 3).release_date, '2027-03-05');
    assert.equal(volumeRow(id, 4).release_date, '2027-05-02');
    assert.equal(report.moved.filter(m => m.manga_id === id).length, 0);
});

test('series: a finished edition sets the status and its final volume count; paused by hand stays', async () => {
    const edition = seedEdition([ov(1, '2024-01-10'), ov(2, '2024-05-10')], { status: 'Abgeschlossen', total_volumes: 2 });
    const id = createManga({ edition, total: 12, title: 'Fertig' });
    db.prepare("UPDATE mangas SET status = 'Laufend' WHERE id = ?").run(id);
    addVolume(id, 1);
    addVolume(id, 2);
    const report = await run();
    assert.deepEqual({ ...db.prepare('SELECT status, total_volumes FROM mangas WHERE id = ?').get(id) }, { status: 'Abgeschlossen', total_volumes: 2 });
    assert.ok(report.seriesChanged.some(s => s.id === id));
    const edition2 = seedEdition([ov(1, '2024-01-10')], { status: 'Laufend', total_volumes: 4 });
    const id2 = createManga({ edition: edition2, total: null, title: 'Pausiert' });
    db.prepare("UPDATE mangas SET status = 'Pausiert' WHERE id = ?").run(id2);
    addVolume(id2, 1);
    await run();
    assert.deepEqual({ ...db.prepare('SELECT status, total_volumes FROM mangas WHERE id = ?').get(id2) }, { status: 'Pausiert', total_volumes: null });
});

test('series total_volumes: ongoing series stay unset when empty, never drop below announced volumes, and respect local_fields', async () => {
    // ongoing series with unset total_volumes: do not fill in edition.total_volumes (even when edition says 8 while 9-14 are announced)
    const ongoingEd = seedEdition([ov(1, '2024-01-10'), ov(9, '2027-02-01'), ov(14, '2027-06-01')], { status: 'Laufend', total_volumes: 8 });
    const ongoingUnset = createManga({ edition: ongoingEd, total: null, title: 'Kuroko' });
    addVolume(ongoingUnset, 1);
    await run();
    assert.equal(db.prepare('SELECT total_volumes AS t FROM mangas WHERE id = ?').get(ongoingUnset).t, null);

    // ongoing series with an already-stored total below announced volumes: raise to the highest known volume (14)
    const ongoingStoredEd = seedEdition([ov(1, '2024-01-10'), ov(9, '2027-02-01'), ov(14, '2027-06-01')], { status: 'Laufend', total_volumes: 8 });
    const ongoingStored = createManga({ edition: ongoingStoredEd, total: 5, title: 'Kuroko Stored' });
    addVolume(ongoingStored, 1);
    await run();
    assert.equal(db.prepare('SELECT total_volumes AS t FROM mangas WHERE id = ?').get(ongoingStored).t, 14);

    // finished series whose edition.total_volumes is smaller than an announced volume: keep stored total instead of shrinking below known volumes
    const finishedBadEd = seedEdition([ov(1, '2024-01-10'), ov(10, '2027-02-01')], { status: 'Abgeschlossen', total_volumes: 8 });
    const finishedBad = createManga({ edition: finishedBadEd, total: 10, title: 'Zu klein' });
    addVolume(finishedBad, 1);
    await run();
    assert.equal(db.prepare('SELECT total_volumes AS t FROM mangas WHERE id = ?').get(finishedBad).t, 10);

    // finished series with unset total_volumes >= highest known volume: takes the final count
    const finishedOkEd = seedEdition([ov(1, '2024-01-10'), ov(10, '2024-06-01')], { status: 'Abgeschlossen', total_volumes: 12 });
    const finishedOk = createManga({ edition: finishedOkEd, total: null, title: 'Komplett' });
    addVolume(finishedOk, 1);
    await run();
    assert.equal(db.prepare('SELECT total_volumes AS t FROM mangas WHERE id = ?').get(finishedOk).t, 12);

    // manual local_fields lock protects total_volumes in both planSeriesChanges and raiseTotal
    const lockedEd = seedEdition([ov(1, '2024-01-10'), ov(5, '2026-12-20')], { status: 'Laufend', total_volumes: 6 });
    const locked = createManga({ edition: lockedEd, total: 3, title: 'Manuell' });
    addVolume(locked, 1);
    db.prepare("UPDATE mangas SET local_fields = '[\"total_volumes\"]' WHERE id = ?").run(locked);
    await run();
    assert.equal(db.prepare('SELECT total_volumes AS t FROM mangas WHERE id = ?').get(locked).t, 3);
});

test('a run cut short switches nothing to "Fehlt": the next run does it after the dates are current', async () => {
    const id = createManga({ title: 'Abbruch', language: 'en' });
    addDated(id, 1, 'Erscheint bald', '2026-12-01');
    const report = await importNewVolumes(createCtx(), { now: NOW, pauseMs: 0, shouldStop: () => true });
    assert.equal(report.stopped, true);
    assert.equal(statusOf(id)['1'], 'Erscheint bald');
    await run();
    assert.equal(statusOf(id)['1'], 'Fehlt');
});

test('the daily check is nobody\'s edit: "Zuletzt geändert von" keeps its date and person', async () => {
    const editor = Number(db.prepare("INSERT INTO users (username, password_hash, role) VALUES ('lena', 'x', 'editor')").run().lastInsertRowid);
    const edition = seedEdition([ov(1, '2024-01-10'), ov(2, '2026-11-10')], { status: 'Abgeschlossen', total_volumes: 2 });
    const id = createManga({ edition, total: 1, title: 'Unberührt' });
    addVolume(id, 1);
    db.prepare("UPDATE mangas SET status = 'Laufend', updated_at = '2026-10-01 08:00:00', updated_by = ? WHERE id = ?").run(editor, id);
    await run();
    const after = db.prepare('SELECT status, total_volumes, updated_at, updated_by FROM mangas WHERE id = ?').get(id);
    assert.deepEqual({ ...after }, { status: 'Abgeschlossen', total_volumes: 2, updated_at: '2026-10-01 08:00:00', updated_by: editor });
    assert.deepEqual(volumesOf(id), ['1:Vorhanden', '2:Fehlt']);
});
