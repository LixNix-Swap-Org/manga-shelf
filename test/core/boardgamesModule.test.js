// The module "Brettspiele" (core/modules/boardgames, beta): off by default, games with expansions, lending and owner, plays
// with winners and points, who wins, reminders for lent games, and what happens when a member leaves the shelf.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createMemoryCore } = require('./harness');

async function setup({ on = true } = {}) {
    const clock = { now: '2026-12-23T12:00:00Z' };
    const core = createMemoryCore({ now: () => new Date(clock.now) });
    const [admin, ed, vis] = ['admin', 'ed', 'vis'].map((n) => core.client(n));
    if (on) assert.equal((await admin('PUT', '/modules', { enabled: { boardgames: true } })).status, 200);
    const ids = Object.fromEntries(core.ctx.db.prepare('SELECT id, username FROM users').all().map((u) => [u.username, u.id]));
    const add = async (body, client = ed) => {
        const res = await client('POST', '/boardgames', body);
        assert.equal(res.status, 201, JSON.stringify(res.body));
        return res.body.game;
    };
    const play = async (game, body, client = ed) => {
        const res = await client('POST', `/boardgames/${game.id}/plays`, body);
        assert.equal(res.status, 201, JSON.stringify(res.body));
        return res.body.play;
    };
    return { core, clock, admin, ed, vis, ids, add, play };
}

const CATAN = { name: 'Catan', min_players: 3, max_players: 4, min_minutes: 75, max_minutes: 75, min_age: 10 };

test('off by default: the routes answer 404 MODULE_OFF, the data stays when it is switched off again', async () => {
    const { admin, ed, add } = await setup({ on: false });
    const off = await ed('GET', '/boardgames');
    assert.deepEqual([off.status, off.body.code], [404, 'MODULE_OFF']);
    await admin('PUT', '/modules', { enabled: { boardgames: true } });
    await add(CATAN);
    await admin('PUT', '/modules', { enabled: { boardgames: false } });
    assert.equal((await ed('GET', '/boardgames')).status, 404);
    await admin('PUT', '/modules', { enabled: { boardgames: true } });
    assert.equal((await ed('GET', '/boardgames')).body.games.length, 1);
});

test('a game keeps its fields, is changed field by field and refuses nonsense', async () => {
    const { ed, vis, ids, add } = await setup();
    const game = await add({ ...CATAN, image: '/uploads/catan.webp', notes: ' Regeln im Deckel ', bgg_id: 13, bgdb_slug: 'catan', ean: '4002051 682682' });
    assert.deepEqual([game.name, game.min_players, game.max_players, game.min_minutes, game.min_age, game.notes, game.owner_user_id, game.bgg_id, game.bgdb_slug, game.ean],
        ['Catan', 3, 4, 75, 10, 'Regeln im Deckel', ids.ed, 13, 'catan', '4002051682682']);
    const changed = (await ed('PUT', `/boardgames/${game.id}`, { max_minutes: 90, owner_user_id: null })).body.game;
    assert.deepEqual([changed.min_minutes, changed.max_minutes, changed.owner_user_id, changed.min_players, changed.ean], [75, 90, null, 3, '4002051682682']);
    for (const [body, field] of [[{ name: ' ' }, 'name'], [{ min_players: 5 }, 'max_players'], [{ max_minutes: 10 }, 'max_minutes'], [{ min_players: 'x' }, 'min_players'],
        [{ image: 'https://example.org/x.jpg' }, 'image'], [{ ean: '12' }, 'ean'], [{ min_age: 1.5 }, 'min_age']]) {
        const res = await ed('PUT', `/boardgames/${game.id}`, body);
        assert.deepEqual([res.status, res.body.field], [400, field], JSON.stringify(body));
    }
    assert.equal((await ed('POST', '/boardgames', { ...CATAN, owner_user_id: ids.admin })).status, 403, 'only an admin enters games for others');
    assert.equal((await vis('POST', '/boardgames', CATAN)).status, 403);
    assert.equal((await vis('GET', '/boardgames')).body.games.length, 1, 'a reader sees them');
});

test('expansions hang below their base game, may be wished for, and never have plays', async () => {
    const { ed, add } = await setup();
    const catan = await add(CATAN);
    const more = await add({ name: 'Für 5 bis 6 Personen', base_id: catan.id, min_players: 5, max_players: 6 });
    await add({ name: 'Städte & Ritter', base_id: catan.id, wished: true });
    const azul = await add({ name: 'Azul', wished: true });
    assert.equal(azul.wished, false, 'only an expansion can be wished for');
    const { games, totals } = (await ed('GET', '/boardgames')).body;
    assert.deepEqual(games.map((g) => g.name), ['Azul', 'Catan']);
    assert.deepEqual(games[1].expansions.map((e) => [e.name, e.wished]), [['Für 5 bis 6 Personen', false], ['Städte & Ritter', true]]);
    assert.deepEqual([totals.games, totals.expansions], [2, 1]);
    assert.equal((await ed('POST', '/boardgames', { name: 'x', base_id: more.id })).status, 400, 'no expansion of an expansion');
    assert.equal((await ed('PUT', `/boardgames/${catan.id}`, { base_id: azul.id })).status, 400, 'a game with expansions stays a base game');
    assert.equal((await ed('PUT', `/boardgames/${catan.id}`, { base_id: catan.id })).status, 404);
    assert.equal((await ed('POST', `/boardgames/${more.id}/plays`, { players: [{ name: 'Tom' }] })).status, 400);
    const refused = await ed('DELETE', `/boardgames/${catan.id}`);
    assert.deepEqual([refused.status, refused.body.code, refused.body.expansions, refused.body.plays], [409, 'BOARDGAME_IN_USE', 2, 0]);
    assert.equal((await ed('DELETE', `/boardgames/${catan.id}?force=1`)).status, 200);
    assert.deepEqual((await ed('GET', '/boardgames')).body.games.map((g) => g.name), ['Azul']);
});

test('plays: points, winners, guests, playing together, and who wins', async () => {
    const { ed, clock, ids, add, play } = await setup();
    const catan = await add(CATAN);
    const first = await play(catan, { played_on: '2026-12-14', minutes: 82, players: [{ user_id: ids.ed, score: '10', winner: true }, { user_id: ids.admin, score: 8.5 }, { name: ' Tom ' }] });
    assert.deepEqual(first.players, [{ user_id: ids.ed, name: 'ed', score: 10, winner: true }, { user_id: ids.admin, name: 'admin', score: 8.5, winner: false }, { user_id: null, name: 'Tom', score: null, winner: false }]);
    await play(catan, { played_on: '2025-06-01', players: [{ name: 'tom', winner: true }, { user_id: ids.ed }] });
    await play(catan, { players: [{ user_id: ids.ed }, { name: 'Lena' }] });
    const coop = await play(catan, { mode: 'together', won: true, players: [{ user_id: ids.ed, winner: true }, { name: 'Lena' }] });
    assert.deepEqual([coop.won, coop.players[0].winner, coop.played_on], [true, false, '2026-12-23']);
    const { plays, wins, together, game } = (await ed('GET', `/boardgames/${catan.id}`)).body;
    assert.deepEqual(plays.map((p) => p.played_on), ['2026-12-23', '2026-12-23', '2026-12-14', '2025-06-01']);
    assert.deepEqual(wins.map((w) => [w.name, w.wins, w.plays]), [['ed', 1, 2], ['Tom', 1, 2], ['admin', 0, 1]].sort((a, b) => b[1] - a[1] || a[2] - b[2] || a[0].localeCompare(b[0])), 'a play without a winner does not count');
    assert.deepEqual(together, { plays: 1, won: 1 });
    assert.deepEqual([game.plays, game.year_plays, game.last_played], [4, 3, '2026-12-23']);
    const listed = (await ed('GET', '/boardgames')).body;
    assert.deepEqual([listed.totals.year_plays, listed.year, listed.today], [3, 2026, '2026-12-23']);
    assert.deepEqual(listed.guests.map((g) => g.toLowerCase()), ['lena', 'tom']);
    for (const body of [{ players: [] }, { players: [{ name: 'Tom' }, { name: 'TOM' }] }, { played_on: '2026-12-24', players: [{ name: 'Tom' }] }, { players: [{ user_id: 999 }] },
        { players: [{ name: 'Tom', score: 'viel' }] }, { minutes: 0, players: [{ name: 'Tom' }] }, { mode: 'solo', players: [{ name: 'Tom' }] }]) {
        assert.equal((await ed('POST', `/boardgames/${catan.id}/plays`, body)).status, 400, JSON.stringify(body));
    }
    const typed = { '1.200': 1200, '1,200': 1200, '12.345.678': 400, '1.200,5': 1200.5, '1,200.5': 1200.5, '-1.200': -1200, '1 200': 1200, 1200: 1200, '12,5': 12.5, '12.5': 12.5, '0,125': 0.13, '1.20': 1.2, '1.2.3': 400 };
    for (const [score, stored] of Object.entries(typed)) {
        const answer = await ed('POST', `/boardgames/${catan.id}/plays`, { played_on: '2025-01-01', players: [{ name: 'Tom', score }] });
        assert.equal(answer.status === 201 ? answer.body.play.players[0].score : answer.status, stored, score);
    }
    assert.equal((await play(catan, { played_on: '2025-01-01', players: [{ name: 'Tom', score: 1.234 }] })).players[0].score, 1.23, 'a number is a number');
    // shortly after midnight in Berlin it is already the next day
    clock.now = '2026-12-23T23:30:00Z';
    assert.equal((await play(catan, { players: [{ name: 'Tom' }] })).played_on, '2026-12-24');
});

test('a play is changed and removed, and the removed one can be sent back', async () => {
    const { ed, vis, ids, add, play } = await setup();
    const azul = await add({ name: 'Azul' });
    const one = await play(azul, { players: [{ user_id: ids.ed }, { name: 'Tom', winner: true }] });
    const changed = (await ed('PUT', `/boardgames/plays/${one.id}`, { played_on: '2026-12-01', players: [{ user_id: ids.ed, winner: true }] })).body.play;
    assert.deepEqual([changed.played_on, changed.players.length, changed.players[0].winner], ['2026-12-01', 1, true]);
    assert.equal((await vis('DELETE', `/boardgames/plays/${one.id}`)).status, 403);
    const { play: removed } = (await ed('DELETE', `/boardgames/plays/${one.id}`)).body;
    assert.equal((await ed('GET', `/boardgames/${azul.id}`)).body.plays.length, 0);
    const back = await play(azul, removed);
    assert.deepEqual({ ...back, id: 0 }, { ...removed, id: 0 });
});

test('lending: to an account or a name, remembered for the next time, reminded and listed like a manga', async () => {
    const { ed, admin, clock, ids, add } = await setup();
    const game = await add({ name: 'Codenames', lent: { name: 'Jonas' } });
    assert.deepEqual([game.lent, game.lent_to, game.lent_at], [true, 'Jonas', '2026-12-23']);
    assert.equal((await ed('GET', '/lend/recent')).body.items[0].name, 'Jonas');
    assert.equal((await ed('PUT', `/boardgames/${game.id}`, { lent: { user_id: ids.ed } })).status, 400, 'not to its owner');
    assert.equal((await ed('PUT', `/boardgames/${game.id}`, { lent: { user_id: ids.admin } })).body.game.lent_to, 'admin');
    assert.deepEqual((await admin('GET', '/copies/lent')).body.modules.boardgames.borrowed.map((c) => [c.title, c.link]), [['Codenames', `/?view=boardgames&game=${game.id}`]]);
    clock.now = '2027-04-23T12:00:00Z';
    const item = (await ed('GET', '/todo')).body.items.find((i) => i.module === 'boardgames');
    assert.deepEqual([item.title, item.lent_to, item.days, item.boardgame_id], ['Codenames', 'admin', 121, game.id]);
    // what "Zurückbekommen" and its undo send
    assert.equal((await ed('PUT', item.copies[0].path.replace('/api', ''), { lent: null })).body.game.lent, false);
    assert.equal((await ed('PUT', item.copies[0].path.replace('/api', ''), { lent: item.copies[0].lent })).body.game.lent_at, '2026-12-23');
});

test('a member who leaves takes their games along; the undo brings games, plays and expansions back', async () => {
    const { core, ed, admin, ids, add, play } = await setup();
    const catan = await add(CATAN);
    const mine = await add({ name: 'Seefahrer', base_id: catan.id }, admin);
    await add({ name: 'Händler & Barbaren', base_id: catan.id, wished: true }, admin);
    const azul = await add({ name: 'Azul' }, admin);
    await play(catan, { players: [{ user_id: ids.ed, winner: true }, { user_id: ids.admin }] });
    await play(azul, { players: [{ user_id: ids.ed, winner: true }, { user_id: ids.admin }] });
    const before = JSON.stringify([(await ed('GET', '/boardgames')).body.games, (await ed('GET', `/boardgames/${catan.id}`)).body.plays]);
    const ctx = core.ctx;
    const { memberLeft, memberBack } = require('../../core/modules/boardgames/loans');
    const saved = JSON.parse(JSON.stringify(memberLeft(ctx, 1, ids.ed)));
    const left = (await admin('GET', '/boardgames')).body.games;
    assert.deepEqual(left.map((g) => [g.name, g.id === mine.id]), [['Azul', false], ['Seefahrer', true]], 'the expansion of the admin stays');
    assert.equal((await admin('GET', `/boardgames/${azul.id}`)).body.plays.length, 1, 'plays of other games stay');
    assert.equal(memberBack(ctx, 1, saved), 2);
    assert.equal(JSON.stringify([(await ed('GET', '/boardgames')).body.games, (await ed('GET', `/boardgames/${catan.id}`)).body.plays]), before);
    assert.equal(memberLeft(ctx, 1, ids.vis), null);
    assert.equal(memberBack(ctx, 1, null), 0);
});

test('games of a foreign shelf cannot be seen, changed or used', async () => {
    const { core, ed, vis, admin, add } = await setup();
    const game = await add(CATAN);
    core.ctx.db.prepare("DELETE FROM shelf_members WHERE user_id = (SELECT id FROM users WHERE username = 'admin')").run();
    assert.equal((await admin('GET', `/boardgames/${game.id}`)).status, 404);
    assert.equal((await admin('PUT', `/boardgames/${game.id}`, { name: 'x' })).status, 404);
    assert.equal((await admin('POST', `/boardgames/${game.id}/plays`, { players: [{ name: 'x' }] })).status, 404);
    assert.equal((await vis('PUT', `/boardgames/${game.id}`, { name: 'x' })).status, 403);
    assert.equal((await ed('GET', '/boardgames/abc')).status, 404);
});
