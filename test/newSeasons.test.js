// New seasons of anime in the collection (core/anime/newSeasons.js): the check learns what is there first, logs only
// sequels that are new, not over and of entries it had seen before; the anime tab's notice (GET /anime/new-seasons,
// POST /anime/new-seasons/seen) only shows them to accounts that watched the season before.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

let ctx;
let admin;
let editor;
let db;
let createCtx;
let newSeasons;

test.before(async () => {
    ctx = await startTestServer();
    admin = ctx.client();
    editor = ctx.client();
    assert.equal((await admin('POST', '/setup', { username: 'admin', password: 'password123' })).status, 200);
    assert.equal((await admin('POST', '/users', { username: 'ed', password: 'password123', role: 'editor' })).status, 200);
    assert.equal((await editor('POST', '/auth/login', { username: 'ed', password: 'password123' })).status, 200);
    ({ db, createCtx } = require('../db'));
    newSeasons = require('../core/anime/newSeasons');
});

test.after(async () => { await ctx.close(); });

const sequel = (id, title, extra = {}) => ({ relation: 'SEQUEL', kind: 'ANIME', anilist_id: id, mal_id: null, title, format: 'TV', status: 'NOT_YET_RELEASED', season_year: 2027, cover_url: 'https://img.example/c.jpg', ...extra });
const entry = (title, anilistId, relations = []) => Number(db.prepare('INSERT INTO animes (title, anilist_id, relations) VALUES (?, ?, ?)').run(title, anilistId, JSON.stringify(relations)).lastInsertRowid);
const setRelations = (id, relations) => db.prepare('UPDATE animes SET relations = ? WHERE id = ?').run(JSON.stringify(relations), id);
const userId = (name) => db.prepare('SELECT id FROM users WHERE username = ?').get(name).id;

test('the check: first only learns; a new season comes once; ended ones, films and a newly added entry\'s older seasons are no news', () => {
    const sys = createCtx();
    const a = entry('Basis A', 1001, [sequel(1002, 'Basis A 2', { status: 'FINISHED' })]);
    assert.equal(newSeasons.checkNewSeasons(sys, new Date('2031-01-01T10:00:00Z')), null, 'the first check only learns');
    assert.deepEqual(newSeasons.readLog(sys), []);

    setRelations(a, [
        sequel(1002, 'Basis A 2', { status: 'FINISHED' }),
        sequel(1003, 'Basis A 3'),
        sequel(1004, 'Basis A Film', { format: 'MOVIE' }),
        sequel(1005, 'Basis A Alt', { status: 'FINISHED' }),
        { ...sequel(1006, 'Prequel'), relation: 'PREQUEL' }
    ]);
    const logged = newSeasons.checkNewSeasons(sys, new Date('2031-01-02T10:00:00Z'));
    assert.deepEqual(logged.seasons.map((s) => s.title), ['Basis A 3']);
    assert.equal(logged.seasons[0].base_id, a);
    assert.equal(logged.seasons[0].base_title, 'Basis A');
    assert.equal(newSeasons.checkNewSeasons(sys, new Date('2031-01-02T11:00:00Z')), null, 'once');

    // a newly added entry whose sequel exists already: learned, not news
    entry('Basis B', 2001, [sequel(2002, 'Basis B 2', { status: 'RELEASING' })]);
    assert.equal(newSeasons.checkNewSeasons(sys, new Date('2031-01-03T10:00:00Z')), null);
    assert.equal(newSeasons.readLog(sys).length, 1);
});

test('the notice: only for accounts that watched the season before, until closed or the season is added', async () => {
    const a = db.prepare("SELECT id FROM animes WHERE title = 'Basis A'").get().id;
    db.prepare("INSERT INTO anime_progress (anime_id, user_id, status) VALUES (?, ?, 'Gesehen')").run(a, userId('ed'));
    db.prepare("INSERT INTO anime_progress (anime_id, user_id, status) VALUES (?, ?, 'Geplant')").run(a, userId('admin'));

    let res = await editor('GET', '/anime/new-seasons');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.seasons.map((s) => [s.title, s.anilist_id, s.base_title]), [['Basis A 3', 1003, 'Basis A']]);
    const runId = res.body.run_id;
    assert.ok(runId > 0);
    assert.deepEqual((await admin('GET', '/anime/new-seasons')).body.seasons, [], 'only planned, not watched');

    assert.equal((await editor('POST', '/anime/new-seasons/seen', { run_id: runId + 1 })).status, 400);
    assert.equal((await editor('POST', '/anime/new-seasons/seen', { run_id: 'x' })).status, 400);
    assert.equal((await editor('POST', '/anime/new-seasons/seen', { run_id: runId })).status, 200);
    assert.deepEqual((await editor('GET', '/anime/new-seasons')).body.seasons, []);

    // a later season, then the household adds it: gone from the notice
    setRelations(a, [sequel(1003, 'Basis A 3'), sequel(1007, 'Basis A 4')]);
    assert.ok(newSeasons.checkNewSeasons(createCtx(), new Date('2031-01-04T10:00:00Z')));
    res = await editor('GET', '/anime/new-seasons');
    assert.deepEqual(res.body.seasons.map((s) => s.title), ['Basis A 4']);
    entry('Basis A 4', 1007);
    assert.deepEqual((await editor('GET', '/anime/new-seasons')).body.seasons, []);
});

test('Bug B: deleting an anime for all remembers it so the next check does not re-report it as a new season', async () => {
    const sys = createCtx();
    const s1 = entry('Slime S4', 3001, [sequel(3002, 'Slime S4 Part 2')]);
    db.prepare("INSERT INTO anime_progress (anime_id, user_id, status) VALUES (?, ?, 'Gesehen')").run(s1, userId('admin'));
    // baseline check learns existing entry
    newSeasons.checkNewSeasons(sys, new Date('2031-02-01T10:00:00Z'));

    // add Part 2, run a check while it is in collection, then delete Part 2 "für alle"
    const s2 = entry('Slime S4 Part 2', 3002);
    newSeasons.checkNewSeasons(sys, new Date('2031-02-02T10:00:00Z'));
    assert.equal((await admin('DELETE', `/anime/${s2}`)).status, 200);
    assert.equal(newSeasons.checkNewSeasons(sys, new Date('2031-02-03T10:00:00Z')), null, 'deleted sequel must not reappear');
    assert.deepEqual((await admin('GET', '/anime/new-seasons')).body.seasons, []);

    // add Part 3 and delete it "für alle" BEFORE any check runs while it exists
    const s3 = entry('Slime S4 Part 3', 3003);
    setRelations(s1, [sequel(3002, 'Slime S4 Part 2'), sequel(3003, 'Slime S4 Part 3')]);
    assert.equal((await admin('DELETE', `/anime/${s3}`)).status, 200);
    assert.equal(newSeasons.checkNewSeasons(sys, new Date('2031-02-04T10:00:00Z')), null, 'added-then-deleted sequel must not appear');

    // logged notice entry is also removed when the household adds and immediately deletes it "für alle"
    setRelations(s1, [sequel(3002, 'Slime S4 Part 2'), sequel(3003, 'Slime S4 Part 3'), sequel(3004, 'Slime S4 Part 4')]);
    const logged = newSeasons.checkNewSeasons(sys, new Date('2031-02-05T10:00:00Z'));
    assert.equal(logged.seasons.length, 1);
    assert.equal((await admin('GET', '/anime/new-seasons')).body.seasons.length, 1);
    const s4 = entry('Slime S4 Part 4', 3004);
    assert.equal((await admin('DELETE', `/anime/${s4}`)).status, 200);
    assert.deepEqual((await admin('GET', '/anime/new-seasons')).body.seasons, [], 'deleted logged season leaves notice');
});

test('Bug C: localizeSequelTitle derives English and German titles without mangling subtitles or numbers, and POST /anime uses it when AniList lacks english', async () => {
    const slimeBase = {
        title: 'That Time I Got Reincarnated as a Slime Season 4',
        title_de: 'Meine Wiedergeburt als Schleim in einer anderen Welt – Staffel 4',
        title_english: 'That Time I Got Reincarnated as a Slime Season 4',
        title_romaji: 'Tensei Shitara Slime Datta Ken 4th Season Part 1 & 2'
    };
    assert.deepEqual(
        newSeasons.localizeSequelTitle({
            title: 'Tensei Shitara Slime Datta Ken 4th Season Part 3',
            title_english: null,
            title_romaji: 'Tensei Shitara Slime Datta Ken 4th Season Part 3'
        }, slimeBase),
        {
            title: 'That Time I Got Reincarnated as a Slime Season 4 Part 3',
            title_de: 'Meine Wiedergeburt als Schleim in einer anderen Welt – Staffel 4 Teil 3'
        }
    );

    // non-season subtitle stays untouched; bare title numbers ("100") stay intact while Roman numerals ("II") map
    assert.deepEqual(
        newSeasons.localizeSequelTitle({ title: 'Tensei Shitara Slime Datta Ken: Coleus no Yume', title_english: null, title_romaji: 'Tensei Shitara Slime Datta Ken: Coleus no Yume' }, slimeBase),
        { title: 'Tensei Shitara Slime Datta Ken: Coleus no Yume', title_de: null }
    );
    assert.deepEqual(
        newSeasons.localizeSequelTitle(
            { title: 'Mob Psycho 100 II', title_english: 'Mob Psycho 100 II', title_romaji: 'Mob Psycho 100 II' },
            { title: 'Mob Psycho 100', title_de: 'Mob Psycho 100 DE', title_english: 'Mob Psycho 100', title_romaji: 'Mob Psycho 100' }
        ),
        { title: 'Mob Psycho 100 II', title_de: 'Mob Psycho 100 DE Staffel 2' }
    );

    // seasonsFor re-localizes an already-logged Romaji entry using the live predecessor row
    const sys = createCtx();
    const baseId = Number(db.prepare(`
        INSERT INTO animes (title, title_de, title_english, title_romaji, anilist_id, relations)
        VALUES (?, ?, ?, ?, ?, ?)
    `).run(
        slimeBase.title, slimeBase.title_de, slimeBase.title_english, slimeBase.title_romaji, 4001,
        JSON.stringify([sequel(4002, 'Tensei Shitara Slime Datta Ken 4th Season Part 3', { title_romaji: 'Tensei Shitara Slime Datta Ken 4th Season Part 3' })])
    ).lastInsertRowid);
    db.prepare("INSERT INTO anime_progress (anime_id, user_id, status) VALUES (?, ?, 'Schaue')").run(baseId, userId('admin'));
    const existingLog = newSeasons.readLog(sys);
    const syntheticId = (existingLog.length ? existingLog[existingLog.length - 1].id : 0) + 1000;
    db.prepare('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)').run(
        'anime_new_seasons_log',
        JSON.stringify([...existingLog, { id: syntheticId, at: '2031-02-06T10:00:00Z', seasons: [{ base_id: baseId, base_title: slimeBase.title_de, anilist_id: 4002, mal_id: null, title: 'Tensei Shitara Slime Datta Ken 4th Season Part 3', format: 'TV', status: 'NOT_YET_RELEASED' }] }])
    );
    const live = newSeasons.seasonsFor(sys, userId('admin'), syntheticId - 1);
    assert.equal(live[0].title, 'That Time I Got Reincarnated as a Slime Season 4 Part 3');
    assert.equal(live[0].title_de, 'Meine Wiedergeburt als Schleim in einer anderen Welt – Staffel 4 Teil 3');

    // POST /anime inherits English and German titles when AniList only has Romaji, and preserves official English when given
    const gateway = require('../core/anime/gateway');
    const { emptyMeta } = require('../core/anime/normalize');
    const animeHandler = require('../core/handlers/anime');
    const origGetAnime = gateway.getAnime;
    gateway.getAnime = async (_ctx, ref) => emptyMeta({
        anilist_id: ref.anilist_id,
        mal_id: null,
        kind: 'anime',
        title: ref.anilist_id === 4002
            ? { romaji: 'Tensei Shitara Slime Datta Ken 4th Season Part 3', english: null, native: null, preferred: 'Tensei Shitara Slime Datta Ken 4th Season Part 3' }
            : { romaji: 'Tensei Shitara Slime Datta Ken 4th Season Part 4', english: 'Official Slime Part 4', native: null, preferred: 'Official Slime Part 4' },
        synonyms: [], format: 'TV', status: 'NOT_YET_RELEASED',
        relations: [{ relation: 'PREQUEL', kind: 'ANIME', anilist_id: 4001, mal_id: null }],
        urls: {}
    });
    try {
        const userCtx = createCtx({ user: { id: userId('admin'), username: 'admin', role: 'admin' } });
        const createdRomaji = await animeHandler.create(userCtx, { body: { anilist_id: 4002 } });
        assert.equal(createdRomaji.status, 201);
        assert.equal(createdRomaji.body.title, 'That Time I Got Reincarnated as a Slime Season 4 Part 3');
        assert.equal(createdRomaji.body.title_de, 'Meine Wiedergeburt als Schleim in einer anderen Welt – Staffel 4 Teil 3');

        const createdEn = await animeHandler.create(userCtx, { body: { anilist_id: 4003 } });
        assert.equal(createdEn.status, 201);
        assert.equal(createdEn.body.title, 'Official Slime Part 4');
    } finally {
        gateway.getAnime = origGetAnime;
    }
});
