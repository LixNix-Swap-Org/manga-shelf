// The module "Dazu gehört" (core/modules/related, beta): entries of the series' work from the modules that are on, with the
// caller's own progress and the formats in their shelves; hidden links and foreign shelves stay out.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createMemoryCore } = require('./harness');

async function setup() {
    const core = createMemoryCore({ now: () => new Date('2026-12-21T12:00:00Z') });
    const [admin, ed, vis] = ['admin', 'ed', 'vis'].map((name) => core.client(name));
    await admin('PUT', '/modules', { enabled: { related: true, films: true } });
    const manga = (await ed('POST', '/mangas', { title: 'Frieren' })).body.id;
    const add = async (title, kind, extra = {}) => {
        const res = await ed('POST', '/anime', { title, kind, episodes: 12, manga_id: manga, ...extra });
        assert.equal(res.status, 201, JSON.stringify(res.body));
        return res.body.id;
    };
    return { core, admin, ed, vis, manga, add };
}

test('related: off by default, then the linked entries with the own progress and the owned formats', async () => {
    const { admin, ed, vis, manga, add } = await setup();
    await admin('PUT', '/modules', { enabled: { related: false } });
    const off = await ed('GET', `/related/mangas/${manga}`);
    assert.deepEqual([off.status, off.body.code], [404, 'MODULE_OFF']);
    await admin('PUT', '/modules', { enabled: { related: true } });
    assert.deepEqual((await ed('GET', `/related/mangas/${manga}`)).body, { items: [] });
    const anime = await add('Frieren (Anime)', 'anime', { season_year: 2023 });
    const movie = await add('Frieren (Film)', 'movie', { season_year: 2025, episodes: 1 });
    await ed('POST', '/anime', { title: 'Etwas anderes', kind: 'anime' });
    assert.equal((await ed('PUT', `/anime/${anime}/progress`, { status: 'Schaue', episodes_watched: 5 })).status, 200);
    assert.equal((await ed('POST', '/films/copies', { anime_id: movie, format: 'uhd' })).status, 201);
    const items = (await ed('GET', `/related/mangas/${manga}`)).body.items;
    assert.deepEqual(items.map((i) => [i.module, i.id, i.kind, i.my_status, i.copies]), [['anime', anime, 'anime', 'Schaue', undefined], ['films', movie, 'movie', items[1].my_status, ['uhd']]]);
    assert.equal(items[0].my_episodes, 5);
    const other = (await vis('GET', `/related/mangas/${manga}`)).body.items;
    assert.equal(other[0].my_status, null, "another account's progress is not shown");
});

test('related: a hidden module adds nothing, films stay with the anime list while their module is off', async () => {
    const { admin, ed, manga, add } = await setup();
    const movie = await add('Film', 'movie');
    await add('Serie', 'anime');
    await ed('PUT', '/modules/me', { hidden: ['anime'] });
    assert.deepEqual((await ed('GET', `/related/mangas/${manga}`)).body.items.map((i) => i.id), [movie]);
    await ed('PUT', '/modules/me', { hidden: [] });
    await admin('PUT', '/modules', { enabled: { films: false } });
    const items = (await ed('GET', `/related/mangas/${manga}`)).body.items;
    assert.deepEqual([items.length, items.every((i) => i.module === 'anime')], [2, true]);
});

test('related: a link the shelf hides is gone, a foreign or unknown series is 404', async () => {
    const { admin, ed, manga, add } = await setup();
    const anime = await add('Serie', 'anime');
    const shelf = (await admin('POST', '/shelves', { name: 'Admin privat' })).body;
    const foreign = (await admin('POST', '/mangas', { title: 'Privat', shelf_id: shelf.id || shelf.shelf?.id })).body.id;
    assert.equal((await ed('GET', `/related/mangas/${foreign}`)).status, 404);
    assert.equal((await ed('GET', '/related/mangas/99999')).status, 404);
    assert.equal((await ed('PUT', `/anime/${anime}`, { manga_id: null })).status, 200);
    assert.deepEqual((await ed('GET', `/related/mangas/${manga}`)).body.items, []);
});
