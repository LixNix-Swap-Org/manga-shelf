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
