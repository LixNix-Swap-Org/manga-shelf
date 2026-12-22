// The module "Filme & Serien" (core/modules/films, beta) and the module switches (core/modules/index.js): off by default
// (404 MODULE_OFF), admin switch and personal hiding, copies per shelf with digital rules and lending, franchises with two
// orders, rewatch / "Abgebrochen bei", recap notes only for their writer, "Heute Abend" and OMDb ratings without a key.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createMemoryCore } = require('./harness');
const { omdbRatings } = require('../../core/modules/films/info');

async function setup() {
    const core = createMemoryCore({ now: () => new Date('2026-12-21T12:00:00Z') });
    const admin = core.client('admin');
    const ed = core.client('ed');
    const vis = core.client('vis');
    return { core, admin, ed, vis };
}

async function addEntry(client, title, kind, extra = {}) {
    const res = await client('POST', '/anime', { title, kind, episodes: kind === 'movie' ? 1 : 10, ...extra });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.id;
}

test('modules: films is off by default, only an admin switches it, everyone can hide it for themselves', async () => {
    const { admin, ed } = await setup();
    const first = await ed('GET', '/modules');
    assert.equal(first.status, 200);
    const films = first.body.modules.find((m) => m.id === 'films');
    assert.deepEqual({ enabled: films.enabled, beta: films.beta, shown: films.shown }, { enabled: false, beta: true, shown: false });
    assert.equal(first.body.modules.find((m) => m.id === 'anime').enabled, true);
    assert.equal(first.body.can_manage, false);
    const off = await ed('GET', '/films/copies');
    assert.equal(off.status, 404);
    assert.equal(off.body.code, 'MODULE_OFF');
    assert.equal((await ed('PUT', '/modules', { enabled: { films: true } })).status, 403);
    assert.equal((await admin('PUT', '/modules', { enabled: { nope: true } })).status, 400);
    const on = await admin('PUT', '/modules', { enabled: { films: true } });
    assert.equal(on.body.modules.find((m) => m.id === 'films').enabled, true);
    assert.equal((await ed('GET', '/films/copies')).status, 200);
    const hidden = await ed('PUT', '/modules/me', { hidden: ['films'] });
    const mine = hidden.body.modules.find((m) => m.id === 'films');
    assert.deepEqual({ enabled: mine.enabled, hidden: mine.hidden, shown: mine.shown }, { enabled: true, hidden: true, shown: false });
    // hiding is personal: the admin still sees it, and the routes still answer for the one who hid it
    assert.equal((await admin('GET', '/modules')).body.modules.find((m) => m.id === 'films').shown, true);
    assert.equal((await ed('GET', '/films/copies')).status, 200);
    assert.equal((await ed('PUT', '/modules/me', { hidden: ['x'] })).status, 400);
});

test('films copies: per shelf, digital keeps no disc fields, lending, a foreign shelf answers 404, visitors only read', async () => {
    const { admin, ed, vis } = await setup();
    await admin('PUT', '/modules', { enabled: { films: true } });
    const dune = await addEntry(ed, 'Dune: Part Two', 'movie');
    const anime = await addEntry(ed, 'Frieren', 'anime');
    assert.equal((await ed('POST', '/films/copies', { anime_id: anime, format: 'bluray' })).body.code, 'MEDIA_KIND');
    assert.equal((await ed('POST', '/films/copies', { anime_id: dune, format: 'vhs' })).body.code, 'MEDIA_FORMAT');
    const disc = await ed('POST', '/films/copies', { anime_id: dune, format: 'uhd', steelbook: true, discs: 2, ean: '4 006680 100961', condition: 'Neuwertig', price: '29,99', location: 'Regal 2' });
    assert.equal(disc.status, 201, JSON.stringify(disc.body));
    assert.deepEqual({ format: disc.body.copy.format, steelbook: disc.body.copy.steelbook, ean: disc.body.copy.ean, price: disc.body.copy.price, owner: disc.body.copy.owner_name },
        { format: 'uhd', steelbook: true, ean: '4006680100961', price: 29.99, owner: 'ed' });
    const digital = await ed('POST', '/films/copies', { anime_id: dune, format: 'digital', store: 'Apple TV', price: 13.99, ean: '4006680100961', location: 'x', discs: 1 });
    assert.deepEqual({ ean: digital.body.copy.ean, location: digital.body.copy.location, discs: digital.body.copy.discs, store: digital.body.copy.store },
        { ean: null, location: null, discs: null, store: 'Apple TV' });
    assert.equal((await ed('PUT', `/films/copies/${digital.body.copy.id}`, { lent: { name: 'Lea' } })).body.copy.lent_to, null, 'digital copies are never lent');
    const lent = await ed('PUT', `/films/copies/${disc.body.copy.id}`, { lent: { name: 'Lea' } });
    assert.deepEqual({ to: lent.body.copy.lent_to, at: lent.body.copy.lent_at }, { to: 'Lea', at: '2026-12-21' });
    const back = await ed('PUT', `/films/copies/${disc.body.copy.id}`, { lent: null });
    assert.equal(back.body.copy.lent_to, null);
    const list = await vis('GET', '/films/copies');
    assert.equal(list.status, 200);
    assert.equal((await vis('PUT', `/films/copies/${disc.body.copy.id}`, { notes: 'x' })).status, 403);
    // a shelf the caller is not a member of
    const own = (await admin('POST', '/shelves', { name: 'Admin privat' })).body;
    const shelfId = own.id || own.shelf?.id;
    const foreign = await admin('POST', '/films/copies', { anime_id: dune, format: 'dvd', shelf_id: shelfId });
    assert.equal(foreign.status, 201, JSON.stringify(foreign.body));
    assert.equal((await ed('PUT', `/films/copies/${foreign.body.copy.id}`, { notes: 'x' })).status, 404);
    assert.equal((await ed('GET', '/films/copies')).body.items.some((c) => c.id === foreign.body.copy.id), false);
    const removed = await ed('DELETE', `/films/copies/${disc.body.copy.id}`);
    assert.equal(removed.body.copy.format, 'uhd');
    assert.equal((await ed('GET', '/films/copies')).body.items.length, 1);
});

test('franchises: two orders over the same titles, duplicates and foreign orders refused', async () => {
    const { admin, ed } = await setup();
    await admin('PUT', '/modules', { enabled: { films: true } });
    const a = await addEntry(ed, 'Rogue One', 'movie');
    const b = await addEntry(ed, 'Episode IV', 'movie');
    const c = await addEntry(ed, 'Andor', 'tv');
    const made = await ed('POST', '/films/franchises', { name: 'Star Wars', items: [{ anime_id: b }, { anime_id: a, entry_kind: 'spinoff' }, { anime_id: c, entry_kind: 'spinoff' }], chronological: [c, a, b] });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const items = made.body.franchise.items;
    assert.deepEqual(items.map((i) => [i.anime_id, i.release_order, i.chronological_order]), [[b, 1, 3], [a, 2, 2], [c, 3, 1]]);
    assert.equal((await ed('POST', '/films/franchises', { name: 'X', items: [{ anime_id: a }, { anime_id: a }] })).status, 400);
    assert.equal((await ed('PUT', `/films/franchises/${made.body.franchise.id}`, { items: [{ anime_id: a }], chronological: [b] })).status, 400);
    const renamed = await ed('PUT', `/films/franchises/${made.body.franchise.id}`, { name: 'Star Wars Saga', default_order: 'chronological' });
    assert.deepEqual([renamed.body.franchise.name, renamed.body.franchise.default_order, renamed.body.franchise.items.length], ['Star Wars Saga', 'chronological', 3]);
    const detail = await ed('GET', `/films/entries/${c}`);
    assert.deepEqual(detail.body.franchises.map((f) => f.name), ['Star Wars Saga']);
    assert.equal((await ed('DELETE', `/films/franchises/${made.body.franchise.id}`)).status, 200);
    assert.equal((await ed('GET', '/films/franchises')).body.items.length, 0);
});

test('rewatch, "Abgebrochen bei" and recaps: own progress only, notes stay with their writer', async () => {
    const { admin, ed } = await setup();
    await admin('PUT', '/modules', { enabled: { films: true } });
    const show = await addEntry(ed, 'Severance', 'tv');
    assert.equal((await admin('POST', `/films/entries/${show}/rewatch`)).body.code, 'NOT_ON_LIST');
    await ed('PUT', `/anime/${show}/progress`, { status: 'Abgebrochen', episodes_watched: 4 });
    const drop = await ed('PUT', `/films/entries/${show}/dropped`, { season: 1, episode: 4 });
    assert.deepEqual([drop.body.dropped_season, drop.body.dropped_episode], [1, 4]);
    assert.equal((await ed('PUT', `/films/entries/${show}/dropped`, { season: 0 })).status, 400);
    const again = await ed('POST', `/films/entries/${show}/rewatch`);
    assert.deepEqual([again.body.rewatch_count, again.body.status, again.body.previous.status], [1, 'Schaue', 'Abgebrochen']);
    const entry = (await ed('GET', `/films/entries/${show}`)).body;
    assert.deepEqual([entry.rewatch_count, entry.dropped_season, entry.on_list], [1, null, true]);
    // the undo puts everything back once; not for someone else, and not after another change
    const token = again.body.undo_token;
    await admin('PUT', `/anime/${show}/progress`, { status: 'Geplant' });
    assert.equal((await admin('POST', `/films/entries/${show}/rewatch`, { undo_token: token })).status, 410);
    assert.equal((await ed('POST', `/films/entries/${show}/rewatch`, { undo_token: token })).body.undone, true);
    const back = (await ed('GET', `/films/entries/${show}`)).body;
    assert.deepEqual([back.rewatch_count, back.dropped_season, back.dropped_episode], [0, 1, 4]);
    const mine = (await ed('GET', `/anime/${show}`)).body.my_progress;
    assert.deepEqual([mine.status, mine.episodes_watched], ['Abgebrochen', 4]);
    assert.equal((await ed('POST', `/films/entries/${show}/rewatch`, { undo_token: token })).status, 410);
    const second = await ed('POST', `/films/entries/${show}/rewatch`);
    await ed('PUT', `/anime/${show}/progress`, { episodes_watched: 2 });
    assert.equal((await ed('POST', `/films/entries/${show}/rewatch`, { undo_token: second.body.undo_token })).status, 409);
    const note = await ed('POST', `/films/entries/${show}/recaps`, { season_number: 1, body: 'Mark arbeitet bei Lumon.', spoiler_free: false });
    assert.equal(note.status, 201);
    assert.equal(note.body.recap.spoiler_free, false);
    assert.equal((await admin('GET', `/films/entries/${show}`)).body.recaps.length, 0);
    assert.equal((await admin('PUT', `/films/recaps/${note.body.recap.id}`, { body: 'x' })).status, 404);
    assert.equal((await ed('PUT', `/films/recaps/${note.body.recap.id}`, { body: 'Neu' })).body.recap.body, 'Neu');
    assert.equal((await ed('POST', `/films/entries/${show}/recaps`, { body: '' })).status, 400);
    assert.equal((await ed('DELETE', `/films/recaps/${note.body.recap.id}`)).status, 200);
});

test('Heute Abend: what the group wants or owns, without what someone saw, within the time limit', async () => {
    const { core, admin, ed } = await setup();
    await admin('PUT', '/modules', { enabled: { films: true } });
    const long = await addEntry(ed, 'Lang', 'movie');
    const short = await addEntry(ed, 'Kurz', 'movie');
    const seen = await addEntry(ed, 'Gesehen', 'movie');
    const owned = await addEntry(ed, 'Im Regal', 'movie');
    await admin('PUT', '/anime/' + long + '/progress', { status: 'Geplant' });
    await admin('PUT', '/anime/' + seen + '/progress', { status: 'Gesehen' });
    // manual entries carry no running time; the sources fill animes.duration (minutes)
    core.run('UPDATE animes SET duration = 170 WHERE id = ?', long);
    core.run('UPDATE animes SET duration = 95 WHERE id = ?', short);
    await admin('PUT', '/anime/' + short + '/progress', { status: 'Geplant' });
    await ed('POST', '/films/copies', { anime_id: owned, format: 'bluray' });
    await ed('DELETE', `/anime/${owned}/progress`);
    const all = await ed('POST', '/films/tonight', { user_ids: [1] });
    assert.equal(all.status, 200);
    const titles = all.body.items.map((i) => i.title);
    assert.deepEqual(titles.slice(0, 2), ['Kurz', 'Lang'], 'both want them');
    assert.ok(titles.includes('Im Regal'));
    assert.deepEqual(all.body.items[1].reasons.wanted_by, ['admin'], 'the others by name');
    assert.equal(all.body.items[1].reasons.wanted_by_me, true);
    const unseen = await ed('POST', '/films/tonight', { user_ids: [1], unseen_only: true });
    assert.equal(unseen.body.items.some((i) => i.title === 'Gesehen'), false);
    const ownedOnly = await ed('POST', '/films/tonight', { user_ids: [1], owned_only: true });
    assert.deepEqual(ownedOnly.body.items.map((i) => i.title), ['Im Regal']);
    assert.equal(ownedOnly.body.items[0].reasons.owned_format, 'bluray');
    const quick = await ed('POST', '/films/tonight', { user_ids: [1], max_minutes: 120 });
    assert.equal(quick.body.items.some((i) => i.title === 'Lang'), false);
    assert.equal(quick.body.items[0].title, 'Kurz');
    assert.deepEqual([quick.body.items.length, quick.body.unknown_minutes], [1, 2], 'a title without a running time is counted, not suggested');
    assert.equal(quick.body.items[0].reasons.minutes, 95);
    assert.equal((await ed('POST', '/films/tonight', { kinds: ['anime'] })).status, 400);

    // a lent disc is not in the house; a title someone gave up is no idea only because it stands in the shelf
    const copyId = (await ed('GET', '/films/copies')).body.items.find((c) => c.anime_id === owned).id;
    await ed('PUT', `/films/copies/${copyId}`, { lent: { name: 'Tom' } });
    assert.equal((await ed('POST', '/films/tonight', { user_ids: [1] })).body.items.some((i) => i.title === 'Im Regal'), false);
    await ed('PUT', `/anime/${owned}/progress`, { status: 'Geplant' });
    const lent = (await ed('POST', '/films/tonight', { user_ids: [1] })).body.items.find((i) => i.title === 'Im Regal');
    assert.equal(lent.reasons.owned_format, null);
    assert.equal(lent.reasons.lent_out, true);
    await ed('PUT', `/films/copies/${copyId}`, { lent: null });
    await ed('PUT', `/anime/${owned}/progress`, { status: 'Abgebrochen' });
    assert.equal((await ed('POST', '/films/tonight', { user_ids: [1] })).body.items.some((i) => i.title === 'Im Regal'), false);
    await ed('PUT', `/anime/${owned}/progress`, { status: 'Gesehen' });
    assert.equal((await ed('POST', '/films/tonight', { user_ids: [1] })).body.items.find((i) => i.title === 'Im Regal').reasons.seen_by_me, true);
});

test('Heute Abend: genres match in German and English, a title that is not out yet is left out unless it is in the shelf', async () => {
    const { core, admin, ed } = await setup();
    await admin('PUT', '/modules', { enabled: { films: true } });
    const add = async (title, genres, start) => {
        const id = await addEntry(ed, title, 'movie');
        await ed('PUT', `/anime/${id}/progress`, { status: 'Geplant' });
        core.run('UPDATE animes SET genres = ?, start_date = ? WHERE id = ?', genres, start, id);
        return id;
    };
    await add('Paddington', 'Comedy, Family', '2014-11-28');
    await add('Loki', 'Drama, Sci-Fi & Fantasy', '2021-06-09');
    await add('Der Untergang', 'Historie, Krieg', '2004-09-16');
    const next = await add('Dune: Part Three', 'Science Fiction, Adventure', '2026-12-31');
    const ask = async (body) => (await ed('POST', '/films/tonight', body)).body.items.map((i) => i.title);
    assert.deepEqual(await ask({}), ['Der Untergang', 'Loki', 'Paddington']);
    for (const tag of ['Komödie', 'comedy', 'Familie']) assert.deepEqual(await ask({ include_tags: [tag] }), ['Paddington'], tag);
    for (const tag of ['Science-Fiction', 'sci-fi', 'Fantasy']) assert.deepEqual(await ask({ include_tags: [tag] }), ['Loki'], tag);
    for (const tag of ['War', 'Historisch', 'history']) assert.deepEqual(await ask({ include_tags: [tag] }), ['Der Untergang'], tag);
    assert.deepEqual(await ask({ exclude_tags: ['Komödie', 'Krieg'] }), ['Loki']);
    await ed('POST', '/films/copies', { anime_id: next, format: 'digital' });
    assert.ok((await ask({})).includes('Dune: Part Three'), 'a copy in the shelf can be watched');
});

test('films: a title is only deleted for everybody while nobody else has a copy or a recap; the detail names what goes with it', async () => {
    const { core, admin, ed } = await setup();
    await admin('PUT', '/modules', { enabled: { films: true } });
    const film = await addEntry(admin, 'Dune', 'movie');
    await admin('DELETE', `/anime/${film}/progress`);
    assert.equal((await ed('GET', `/anime/${film}`)).body.can_delete_for_all, true);
    assert.equal((await ed('GET', `/anime/${film}`)).body.delete_loses, undefined);
    const mine = (await ed('POST', '/films/copies', { anime_id: film, format: 'dvd' })).body.copy;
    await ed('POST', `/films/entries/${film}/recaps`, { body: 'Sand' });
    assert.deepEqual((await ed('GET', `/anime/${film}`)).body.delete_loses, { copies: 1, recaps: 1 });
    const adminId = core.users.find((u) => u.username === 'admin').id;
    await admin('POST', '/films/copies', { anime_id: film, format: 'uhd', shelf_id: mine.shelf_id, owner_user_id: adminId });
    const seen = (await ed('GET', `/anime/${film}`)).body;
    assert.deepEqual([seen.can_delete_for_all, seen.delete_loses], [false, undefined]);
    // the data of a switched-off module is protected as well
    await admin('PUT', '/modules', { enabled: { films: false } });
    assert.equal((await ed('DELETE', `/anime/${film}`)).body.code, 'ANIME_IN_USE');
    assert.equal((await admin('DELETE', `/anime/${film}`)).status, 200);
});

test('films copies: a too long text names its field, and the borrower cannot become the owner', async () => {
    const { core, admin, ed } = await setup();
    await admin('PUT', '/modules', { enabled: { films: true } });
    const film = await addEntry(ed, 'Dune', 'movie');
    const long = await ed('POST', '/films/copies', { anime_id: film, format: 'dvd', location: 'x'.repeat(201) });
    assert.deepEqual([long.status, long.body.error, long.body.field], [400, '„Lagerort“ ist zu lang (höchstens 200 Zeichen)', 'location']);
    const adminId = core.users.find((u) => u.username === 'admin').id;
    const copy = (await ed('POST', '/films/copies', { anime_id: film, format: 'dvd', owner_user_id: null, lent: { user_id: adminId } })).body.copy;
    const owner = await admin('PUT', `/films/copies/${copy.id}`, { owner_user_id: adminId });
    assert.deepEqual([owner.status, owner.body.error], [400, 'Ein Exemplar kann nicht an seinen Besitzer verliehen werden']);
    assert.equal((await admin('PUT', `/films/copies/${copy.id}`, { owner_user_id: adminId, lent: null })).status, 200);
});

test('ratings without OMDB_API_KEY say so; the OMDb answer is read into IMDb, Rotten Tomatoes and Metacritic', async () => {
    const { admin, ed } = await setup();
    await admin('PUT', '/modules', { enabled: { films: true } });
    const film = await addEntry(ed, 'Ohne Schlüssel', 'movie');
    const res = await ed('GET', `/films/entries/${film}/ratings`);
    assert.deepEqual(res.body, { configured: false, imdb_id: null, ratings: null });
    assert.deepEqual(omdbRatings({ Response: 'True', imdbRating: '8.5', imdbVotes: '612,345', Ratings: [{ Source: 'Rotten Tomatoes', Value: '92%' }, { Source: 'Metacritic', Value: '79/100' }] }),
        { imdb: { rating: 8.5, votes: 612345 }, rotten_tomatoes: '92%', metacritic: '79/100' });
    assert.equal(omdbRatings({ Response: 'False', Error: 'Movie not found!' }), null);
    const releases = await ed('GET', '/films/releases');
    assert.deepEqual([releases.status, releases.body.reason, releases.body.events], [200, 'no_key', []]);
    assert.equal((await ed('GET', '/films/releases?from=2026-01-01&to=2026-12-31')).status, 400);
});

test('lent discs: "Zu erledigen" and the overdue push list them; leaving a shelf takes the own copies, the undo brings them back', async () => {
    const { core, admin, ed } = await setup();
    const { withUser } = require('../../core/ctx');
    const { overdueLoans } = require('../../services/push');
    const dune = await addEntry(ed, 'Dune: Part Two', 'movie');
    await admin('PUT', '/modules', { enabled: { films: true } });
    const disc = (await ed('POST', '/films/copies', { anime_id: dune, format: 'bluray', lent: { name: 'Lea', at: '2026-08-01' } })).body.copy;
    assert.equal(disc.lent_to, 'Lea');
    const fresh = (await ed('POST', '/films/copies', { anime_id: dune, format: 'dvd', lent: { name: 'Tom' } })).body.copy;
    assert.equal(fresh.lent_to, 'Tom');
    // the lending feeds "Zuletzt" (GET /lend/recent), as a manga lending does
    assert.deepEqual((await ed('GET', '/lend/recent')).body.items.slice(0, 2).map((i) => i.name), ['Tom', 'Lea']);

    const todo = (await ed('GET', '/todo')).body.items.filter((i) => i.module === 'films');
    assert.equal(todo.length, 1, 'only the lending older than the loan period (90 days)');
    assert.deepEqual({ kind: todo[0].kind, title: todo[0].title, to: todo[0].lent_to, days: todo[0].days, link: todo[0].link, volumes: todo[0].volumes },
        { kind: 'lent', title: 'Dune: Part Two', to: 'Lea', days: 142, link: '/?view=films&tab=sammlung', volumes: [] });
    assert.deepEqual(todo[0].copies, [{ copy_id: disc.id, path: `/api/films/copies/${disc.id}`, lent: { name: 'Lea', at: '2026-08-01' } }]);
    const edUser = core.users.find((u) => u.username === 'ed');
    const loans = overdueLoans(withUser(core.ctx, edUser), '2026-12-21');
    assert.deepEqual(loans.map((l) => ({ title: l.title, name: l.name, numbers: l.numbers, overdueOn: l.overdueOn })),
        [{ title: 'Dune: Part Two', name: 'Lea', numbers: [], overdueOn: '2026-10-30' }]);
    // "Verliehen & ausgeliehen" names them too, for the lender and for an account that borrowed one
    const visUser = core.users.find((u) => u.username === 'vis');
    const forVis = (await ed('POST', '/films/copies', { anime_id: dune, format: 'uhd', lent: { user_id: visUser.id } })).body.copy;
    const lentOut = (await ed('GET', '/copies/lent')).body;
    assert.deepEqual([lentOut.lent_out, lentOut.modules.films.lent_out.map((c) => [c.title, c.format, c.lent_to, c.link])],
        [[], [['Dune: Part Two', 'bluray', 'Lea', '/?view=films&tab=sammlung'], ['Dune: Part Two', 'dvd', 'Tom', '/?view=films&tab=sammlung'], ['Dune: Part Two', 'uhd', 'vis', '/?view=films&tab=sammlung']]]);
    assert.deepEqual((await core.client('vis')('GET', '/copies/lent')).body.modules.films.borrowed.map((c) => c.copy_id), [forVis.id]);
    await ed('DELETE', `/films/copies/${forVis.id}`);
    // hidden by the person: gone for them, still on for the others
    await ed('PUT', '/modules/me', { hidden: ['films'] });
    assert.equal((await ed('GET', '/todo')).body.items.some((i) => i.module === 'films'), false);
    assert.equal((await ed('GET', '/copies/lent')).body.modules, undefined);
    assert.equal(overdueLoans(withUser(core.ctx, edUser), '2026-12-21').length, 0);
    await ed('PUT', '/modules/me', { hidden: [] });
    // switched off: neither list names discs any more
    await admin('PUT', '/modules', { enabled: { films: false } });
    assert.equal((await ed('GET', '/todo')).body.items.some((i) => i.module === 'films'), false);
    assert.equal(overdueLoans(withUser(core.ctx, edUser), '2026-12-21').length, 0);

    // leaving the shelf takes ed's copies there even while the module is off; the undo brings them back with their lending
    const left = await ed('DELETE', `/shelves/${disc.shelf_id}/members/${edUser.id}`);
    assert.equal(left.status, 200, JSON.stringify(left.body));
    assert.equal(core.conn.prepare('SELECT count(*) AS n FROM media_copies WHERE owner_user_id = ?').get(edUser.id).n, 0);
    const undone = await ed('POST', '/shelves/undo', { undo_token: left.body.undo_token });
    assert.equal(undone.status, 200, JSON.stringify(undone.body));
    const back = core.conn.prepare('SELECT id, lent_to_name, lent_at FROM media_copies WHERE owner_user_id = ? ORDER BY id').all(edUser.id);
    assert.deepEqual(back.map((r) => ({ ...r })), [{ id: disc.id, lent_to_name: 'Lea', lent_at: '2026-08-01' }, { id: fresh.id, lent_to_name: 'Tom', lent_at: '2026-12-21' }]);
});

test('films: the statistics block and the CSV export of the copies', async () => {
    const { admin, ed } = await setup();
    const dune = await addEntry(ed, 'Dune: Part Two', 'movie');
    await ed('POST', '/anime', { title: 'Keine Kopie', kind: 'movie', episodes: 1 });
    assert.equal((await ed('GET', '/stats')).body.modules, undefined, 'off: no block');
    await admin('PUT', '/modules', { enabled: { films: true } });
    const bare = (await ed('GET', '/stats')).body;
    assert.deepEqual([bare.modules.films.copies, bare.modules.films.list.total, bare.modules.films.list.by_kind.movie], [0, 2, 2], 'the list counts without a copy');
    assert.equal(bare.anime, undefined, 'films leave the anime numbers to the anime');
    await addEntry(ed, 'Frieren', 'anime');
    assert.deepEqual((await ed('GET', '/stats')).body.anime.by_kind, { anime: 1, tv: 0, movie: 0 });
    // hidden by the person: the films stand in the anime tab again, so the anime block counts them
    await ed('PUT', '/modules/me', { hidden: ['films'] });
    const hidden = (await ed('GET', '/stats')).body;
    assert.deepEqual([hidden.modules, hidden.anime.total], [undefined, 3]);
    await ed('PUT', '/modules/me', { hidden: [] });
    await ed('POST', '/films/copies', { anime_id: dune, format: 'uhd', steelbook: true, price: '29,99', lent: { name: 'Lea' } });
    await ed('POST', '/films/copies', { anime_id: dune, format: 'digital', price: 13.99, store: 'Apple TV; Store', owner_user_id: null });
    const block = (await ed('GET', '/stats')).body.modules.films;
    const { list, ...copies } = block;
    assert.equal(list.total, 2);
    assert.deepEqual(copies, { copies: 2, titles: 1, by_format: { digital: 1, uhd: 1, bluray: 0, dvd: 0, other: 0 }, spent: 43.98, lent: 1 });
    const csv = await ed.raw('GET', '/films/export.csv');
    assert.equal(csv.status, 200);
    const lines = csv.text.replace(/^\ufeff/, '').trim().split('\r\n');
    assert.equal(lines[0], 'Titel;Art;Jahr;Format;Edition;Ausgabe;Discs;EAN;Zustand;Gekauft bei;Preis;Kaufdatum;Lagerort;Für wen;Verliehen an;Verliehen seit;Regal;Notiz');
    assert.equal(lines.length, 3);
    assert.ok(lines.some((l) => l.startsWith('Dune: Part Two;Film;;4K UHD;;Steelbook;;;;;29,99;;;ed;Lea;2026-12-21;')), csv.text);
    assert.ok(lines.some((l) => l.includes(';Digital;') && l.includes('"Apple TV; Store";13,99') && l.includes(';Gemeinsam;')), csv.text);
});
