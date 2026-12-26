// The module "Kinoprogramm" (core/modules/cinema): off by default, the source read from answers in its own shape,
// everybody's own choice of cinemas, one film over several cinemas, the match with the own list, own cinemas with typed in
// showings, the calendar feed, and what happens while a cinema does not answer.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createMemoryCore } = require('./harness');
const { sha256Hex } = require('../../core/ical');
const { tagsOf } = require('../../core/modules/cinema/cinestar');
const { titleKey } = require('../../core/modules/cinema/program');
const { localAt, msOf } = require('../../core/modules/cinema/tools');
const { readUrl } = require('../../core/modules/cinema/visits');

const LIST = [
    { id: 41, name: 'CineStar Beispielstadt', city: 'Beispielstadt', ticketingLink: 'https://webticketing3.cinestar.de/?cinemaId=1234&movieSessionId=%SYSTEM_SESSION_ID%' },
    { id: 42, name: 'CineStar Musterhausen', city: 'Musterhausen', ticketingLink: 'https://evil.example/?x=%SYSTEM_SESSION_ID%' },
    { id: 43, name: 'CineStar Neudorf', city: 'Neudorf' }
];
const show = (id, datetime, attributes = ['2D'], extra = {}) => ({ id, datetime: `${datetime} CET`, fsk: 12, systemId: `23${id}`, attributes, ...extra });
const FIRST = [
    { _type: 'movie', title: 'Dune: Part Three', subtitle: 'Science Fiction', poster: 'https://www.cinestar.de/media/dune.jpg', attributes: { 0: '2D' }, showtimes: [
        show(1, '2026-12-26 11:00'), show(2, '2026-12-26 20:05', ['2D', 'AUDIO_OV', 'OV']), show(3, '2026-12-27 17:00', ['3D']), show(4, '2027-01-20 20:00')
    ] },
    { _type: 'event', title: 'Preview: Roland', subtitle: 'Sondervorstellung', poster: 'http://www.cinestar.de/insecure.jpg', showtimes: [show(5, '2026-12-28 19:30', ['2D', 'AUDIO_OmU', 'OV'])] }
];

const SECOND = [
    { _type: 'movie', title: 'DUNE - Part Three (OmU)', subtitle: 'Fantasy', poster: 'https://www.cinestar.de/media/other.jpg', showtimes: [show(6, '2026-12-26 21:10', ['OMU']), show(7, '2027-01-01 09:05')] },
    { _type: 'movie', title: 'Der Festländer', subtitle: 'Drama', showtimes: [show(8, '2026-12-26 23:20', ['3D', 'ATMOS'], { fsk: undefined })] }
];

const TOKEN = 'kino'.repeat(11);
const json = (value) => new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } });

/** A core at 26 December 2026, 15:00 in Germany, with both cinemas answering; `net` counts the calls and can switch them off. */
async function setup() {
    const net = { calls: [], down: false };
    const clock = { at: Date.parse('2026-12-26T14:00:00Z') };
    const http = {
        fetch: async (raw, init = {}) => {
            const url = new URL(raw);
            net.calls.push(`${init.method || 'GET'} ${url.hostname}${url.pathname}`);
            if (net.down) throw new TypeError('fetch failed');
            if (url.pathname === '/api/cinema/') return json(LIST);
            if (url.pathname === '/api/cinema/41/show/') return json(FIRST);
            if (url.pathname === '/api/cinema/42/show/') return json(SECOND);
            return new Response('', { status: 500 });
        }
    };
    const core = createMemoryCore({ http, now: () => new Date(clock.at) });
    const admin = core.client('admin');
    const vis = core.client('vis');
    assert.equal((await admin('PUT', '/modules', { enabled: { films: true, cinema: true } })).status, 200);
    return { core, net, clock, admin, vis };
}

test('cinema: off by default', async () => {
    const vis = createMemoryCore().client('vis');
    const entry = (await vis('GET', '/modules')).body.modules.find((m) => m.id === 'cinema');
    assert.deepEqual({ beta: entry.beta, enabled: entry.enabled }, { beta: true, enabled: false });
    const res = await vis('GET', '/cinema/program');
    assert.deepEqual([res.status, res.body.code], [404, 'MODULE_OFF']);
});

test('cinema: everybody chooses their own cinemas from the list', async () => {
    const { admin, vis, net } = await setup();
    const first = await vis('GET', '/cinema/cinemas');
    assert.deepEqual(first.body.cinemas, [{ key: 'cinestar:41', name: 'CineStar Beispielstadt', city: 'Beispielstadt' }, { key: 'cinestar:42', name: 'CineStar Musterhausen', city: 'Musterhausen' }, { key: 'cinestar:43', name: 'CineStar Neudorf', city: 'Neudorf' }]);
    assert.deepEqual([first.body.chosen, first.body.own], [[], []]);
    assert.deepEqual((await vis('PUT', '/cinema/me', { cinemas: ['cinestar:43', 'cinestar:43'] })).body.chosen, ['cinestar:43']);
    assert.deepEqual((await admin('GET', '/cinema/cinemas')).body.chosen, []);
    for (const cinemas of [null, 'cinestar:41', [41], ['cinestar:999'], ['../x']]) assert.equal((await vis('PUT', '/cinema/me', { cinemas })).status, 400, JSON.stringify(cinemas));
    assert.equal(net.calls.length, 1, 'the list is asked for once');
    const empty = await admin('GET', '/cinema/program');
    assert.deepEqual([empty.body.cinemas, empty.body.films, empty.body.days.length], [[], [], 7]);
    assert.equal(net.calls.length, 1, 'nothing chosen, nothing asked');
});

test('cinema: the programme of two cinemas, one entry per film, matched with the own list', async () => {
    const { admin, vis, net } = await setup();
    const added = await vis('POST', '/anime', { title: 'Dune 3', title_english: 'Dune - Part Three', kind: 'movie', episodes: 1 });
    assert.ok([201, 403].includes(added.status));
    const dune = await admin('POST', '/anime', { title: 'Dune: Part Three', kind: 'movie', episodes: 1, status: 'Geplant' });
    assert.equal(dune.status, 201, JSON.stringify(dune.body));
    await admin('PUT', '/cinema/me', { cinemas: ['cinestar:41', 'cinestar:42'] });
    const { status, body } = await admin('GET', '/cinema/program');
    assert.equal(status, 200, JSON.stringify(body));
    assert.deepEqual([body.today, body.days.at(-1), body.failed, body.old], ['2026-12-26', '2027-01-01', [], []]);
    assert.deepEqual(body.films.map((f) => f.title), ['Dune: Part Three', 'Preview: Roland', 'Der Festländer']);
    const [first, roland, third] = body.films;
    assert.deepEqual([first.genre, first.fsk, first.minutes, first.poster, first.anime_id], ['Science Fiction', 12, null, 'https://www.cinestar.de/media/dune.jpg', dune.body.id]);
    // 11:00 is over, 20 January is beyond the seven days
    assert.deepEqual(first.shows.map((s) => [s.cinema, s.at, s.tags.join(' ')]), [
        ['cinestar:41', '2026-12-26T20:05', 'OV'], ['cinestar:42', '2026-12-26T21:10', 'OmU'], ['cinestar:41', '2026-12-27T17:00', '3D'], ['cinestar:42', '2027-01-01T09:05', '']
    ]);
    assert.equal(first.shows[0].url, 'https://webticketing3.cinestar.de/?cinemaId=1234&movieSessionId=232');
    assert.equal(first.shows[1].url, null, 'no link to a foreign address');
    assert.deepEqual([roland.genre, roland.poster, roland.anime_id, roland.shows[0].tags], ['', null, null, ['OmU']]);
    assert.deepEqual([third.fsk, third.poster, third.shows[0].tags], [null, null, ['3D']]);
    const calls = net.calls.length;
    await admin('GET', '/cinema/program');
    assert.equal(net.calls.length, calls, 'the second time from the cache');
});

test('cinema: a cinema that does not answer keeps its last programme for a day, and does not hide the others', async () => {
    const { admin, net, clock } = await setup();
    await admin('PUT', '/cinema/me', { cinemas: ['cinestar:41', 'cinestar:43'] });
    const first = (await admin('GET', '/cinema/program')).body;
    assert.deepEqual([first.failed, first.old, first.films.length], [['cinestar:43'], [], 2]);
    net.down = true;
    clock.at += 4 * 60 * 60 * 1000;
    const later = (await admin('GET', '/cinema/program')).body;
    assert.deepEqual([later.failed, later.old, later.films.length], [['cinestar:43'], ['cinestar:41'], 2]);
    const calls = net.calls.length;
    await admin('GET', '/cinema/program');
    assert.equal(net.calls.length, calls, 'not asked again within five minutes');
    net.down = false;
    clock.at += 6 * 60 * 1000;
    assert.deepEqual((await admin('GET', '/cinema/program')).body.old, []);
});

test('cinema: several people at once ask a cinema only once', async () => {
    const { admin, vis, net } = await setup();
    await admin('PUT', '/cinema/me', { cinemas: ['cinestar:41'] });
    await vis('PUT', '/cinema/me', { cinemas: ['cinestar:41'] });
    await Promise.all([admin('GET', '/cinema/program'), vis('GET', '/cinema/program'), admin('GET', '/cinema/program')]);
    assert.equal(net.calls.filter((c) => c.endsWith('/41/show/')).length, 1);
});

test('cinema: a showing goes into the calendar once and leaves it again', async () => {
    const { admin, vis } = await setup();
    await admin('PUT', '/cinema/me', { cinemas: ['cinestar:41'] });
    const made = await admin('POST', '/cinema/visits', { show_id: 'cinestar:41:2', title: 'made up', url: 'https://evil.example' });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const { visit } = made.body;
    assert.deepEqual([visit.title, visit.at, visit.cinema_name, visit.tags, visit.in_calendar], ['Dune: Part Three', '2026-12-26T20:05', 'CineStar Beispielstadt', ['OV'], true]);
    assert.match(visit.url, /^https:\/\/webticketing3\.cinestar\.de\//);
    assert.deepEqual([(await admin('POST', '/cinema/visits', { show_id: 'cinestar:41:2' })).body.visit.id], [visit.id]);
    assert.equal((await admin('GET', '/cinema/program')).body.films[0].shows[0].visit_id, visit.id);
    assert.equal((await admin('GET', '/cinema/visits')).body.visits.length, 1);
    assert.equal((await vis('GET', '/cinema/visits')).body.visits.length, 0);
    assert.equal((await vis('DELETE', `/cinema/visits/${visit.id}`)).status, 404);
    assert.equal((await admin('PUT', `/cinema/visits/${visit.id}`, { title: 'x' })).status, 400);
    for (const id of ['cinestar:41:999', 'nope', 'cinestar:999:1']) assert.equal((await admin('POST', '/cinema/visits', { show_id: id })).status, 404, id);
    assert.equal((await admin('DELETE', `/cinema/visits/${visit.id}`)).body.visit.show_id, 'cinestar:41:2');
    assert.equal((await admin('GET', '/cinema/visits')).body.visits.length, 0);
});

test('cinema: an own cinema with typed in showings, only for its owner', async () => {
    const { core, admin, vis } = await setup();
    const own = (await admin('POST', '/cinema/own', { name: ' Kino  am Markt ', url: 'kino.example/programm' })).body.cinema;
    assert.deepEqual([own.name, own.url], ['Kino am Markt', 'https://kino.example/programm']);
    for (const bad of [{ name: '' }, { name: 'x'.repeat(81) }, { name: 'x', url: 'javascript:alert(1)' }, { name: 'x', url: 'https://a:b@kino.example' }, { name: 'x', url: 'kein kino' }]) {
        assert.equal((await admin('POST', '/cinema/own', bad)).status, 400, JSON.stringify(bad));
    }
    const dune = (await admin('POST', '/anime', { title: 'Dune: Part Three', kind: 'movie', episodes: 1, status: 'Geplant' })).body.id;
    const entry = { own_cinema_id: own.id, title: 'dune part three', date: '2027-01-15', time: '20:30', tags: ['OmU'] };
    for (const bad of [{ title: ' ' }, { date: '2027-02-30' }, { date: '15.1.2027' }, { time: '24:00' }, { tags: ['X'] }, { anime_id: 999 }]) {
        assert.equal((await admin('POST', '/cinema/visits', { ...entry, ...bad })).status, 400, JSON.stringify(bad));
    }
    const { visit } = (await admin('POST', '/cinema/visits', entry)).body;
    assert.deepEqual([visit.anime_id, visit.at, visit.url, visit.in_calendar], [dune, '2027-01-15T20:30', 'https://kino.example/programm', true]);
    assert.equal((await vis('POST', '/cinema/visits', entry)).status, 404, 'not in the cinema of somebody else');
    assert.equal((await vis('PUT', `/cinema/own/${own.id}`, { name: 'x' })).status, 404);
    const program = (await admin('GET', '/cinema/program')).body;
    assert.equal(program.days.at(-1), '2027-01-15', 'a day further ahead gets its place in the strip');
    assert.deepEqual([program.films[0].anime_id, program.films[0].shows[0].cinema], [dune, `own:${own.id}`]);
    assert.deepEqual((await vis('GET', '/cinema/program')).body.films, []);
    const changed = (await admin('PUT', `/cinema/visits/${visit.id}`, { time: '9:15', in_calendar: false })).body.visit;
    assert.deepEqual([changed.at, changed.title, changed.tags, changed.in_calendar, changed.anime_id], ['2027-01-15T09:15', 'dune part three', ['OmU'], false, dune]);
    assert.equal((await admin('PUT', `/cinema/visits/${visit.id}`, { title: 'Roland' })).body.visit.anime_id, null, 'another film is no longer the one on the list');
    assert.equal((await admin('PUT', `/cinema/own/${own.id}`, { name: 'Markt-Kino' })).body.cinema.url, 'https://kino.example/programm');
    assert.equal((await admin('DELETE', `/cinema/own/${own.id}`)).status, 200);
    assert.equal(core.ctx.db.prepare('SELECT count(*) AS n FROM cinema_visits').get().n, 0, 'its showings go along');
});

test('cinema: noted showings stand in the calendar feed with their time, while the module is on', async () => {
    const { core, admin } = await setup();
    core.ctx.db.prepare("INSERT INTO calendar_feeds (token_hash, user_id, scope, created_at) VALUES (?, 1, 'radar', '2026-12-26')").run(sha256Hex(TOKEN));
    const own = (await admin('POST', '/cinema/own', { name: 'Kino am Markt' })).body.cinema;
    await admin('POST', '/cinema/visits', { own_cinema_id: own.id, title: 'Roland', date: '2026-12-27', time: '20:30', tags: ['OmU'] });
    await admin('POST', '/cinema/visits', { own_cinema_id: own.id, title: 'Nur gemerkt', date: '2026-12-27', time: '18:00', in_calendar: false });
    const feed = async () => (await admin.raw('GET', `/radar/feed.ics?token=${TOKEN}`)).text;
    const text = await feed();
    assert.match(text, /SUMMARY:Kino: Roland\r\n/);
    assert.match(text, /DTSTART:20261227T193000Z\r\nDTEND:20261227T213000Z\r\n/);
    assert.match(text, /LOCATION:Kino am Markt\r\n/);
    assert.doesNotMatch(text, /Nur gemerkt/);
    await admin('PUT', '/modules', { enabled: { cinema: false } });
    assert.doesNotMatch(await feed(), /Roland/);
});

test('cinema: reading the source', () => {
    assert.deepEqual(tagsOf({ 0: '3D', 1: 'AUDIO_OmeU', 2: 'OV' }), ['OmeU', '3D']);
    assert.equal(titleKey('Die Tribute von Panem  - Sunrise on the Reaping'), titleKey('Die Tribute von Panem: Sunrise on the Reaping'));
    assert.equal(titleKey('Happy Family Preview: Das NEINhorn'), titleKey('Das Neinhorn'));
    assert.equal(titleKey('Drive - Best of Cinema'), titleKey('Drive'));
    assert.notEqual(titleKey('進撃の巨人'), titleKey('鬼滅の刃'));
    assert.equal(new Date(msOf('2026-07-01T20:15')).toISOString(), '2026-07-01T18:15:00.000Z');
    assert.equal(localAt(Date.parse('2026-12-31T23:30:00Z')), '2027-01-01T00:30');
    assert.equal(readUrl('localhost.example:8080/x'), 'https://localhost.example:8080/x');
});

test('cinema: a source file of the server brings more cinemas; what it answers is checked', async () => {
    const good = { title: '  Dune:  Part Three ', genre: 'Fantasy', fsk: 12, minutes: 150, poster: 'https://filme.example/dune.jpg', shows: [
        { id: 'A1', at: '2026-12-26T18:30', tags: ['OmU', 'IMAX'], url: 'https://karten.example/A1' },
        { id: 'A2', at: '2026-12-27T18:30', url: 'javascript:alert(1)' },
        { id: '../x', at: '2026-12-27T20:00' }, { id: 'A3', at: 'morgen' }, null
    ] };
    const asked = [];
    let answer = [good, { title: 'Ohne Zeiten', shows: [] }, { shows: good.shows }, null];
    const source = {
        id: 'beispiel', cinemas: [{ id: 1, name: 'Kino Beispiel', city: 'Beispielstadt' }, { id: 2, name: 'Kleines Haus' }],
        async program({ cinema, today, fetch, userAgent }) { asked.push([cinema.name, today, typeof fetch, userAgent]); if (answer instanceof Error) throw answer; return answer; }
    };
    const { core, admin, net } = await setup();
    core.ctx.config = { ...core.ctx.config, appVersion: '9.9.9', cinemaSources: [source] };
    net.down = true;
    const list = (await admin('GET', '/cinema/cinemas')).body.cinemas;
    assert.deepEqual(list, [{ key: 'beispiel:2', name: 'Kleines Haus', city: '' }, { key: 'beispiel:1', name: 'Kino Beispiel', city: 'Beispielstadt' }], 'they do not need the other list');
    assert.equal((await admin('PUT', '/cinema/me', { cinemas: ['beispiel:1'] })).status, 200);
    const { body } = await admin('GET', '/cinema/program');
    assert.deepEqual(body.films.map((f) => [f.title, f.genre, f.fsk, f.minutes, f.poster]), [['Dune: Part Three', 'Fantasy', 12, 150, 'https://filme.example/dune.jpg']]);
    assert.deepEqual(body.films[0].shows, [
        { id: 'beispiel:1:A1', at: '2026-12-26T18:30', tags: ['OmU'], url: 'https://karten.example/A1', visit_id: null, cinema: 'beispiel:1' },
        { id: 'beispiel:1:A2', at: '2026-12-27T18:30', tags: [], url: null, visit_id: null, cinema: 'beispiel:1' }
    ]);
    assert.deepEqual(asked, [['Kino Beispiel', '2026-12-26', 'function', 'MangaShelf/9.9.9']], 'asked once, then kept');
    const noted = await admin('POST', '/cinema/visits', { show_id: 'beispiel:1:A1' });
    assert.deepEqual([noted.status, noted.body.visit.cinema_name, noted.body.visit.minutes], [201, 'Kino Beispiel', 150]);

    answer = new Error('Seite sieht anders aus');
    await admin('PUT', '/cinema/me', { cinemas: ['beispiel:2'] });
    assert.deepEqual((await admin('GET', '/cinema/program')).body.failed, ['beispiel:2']);
    core.ctx.config = { ...core.ctx.config, cinemaSources: [] };
    const gone = (await admin('GET', '/cinema/program')).body;
    assert.deepEqual([gone.failed, gone.cinemas], [['beispiel:2'], [{ key: 'beispiel:2', name: 'Kino', city: '' }]], 'the file is gone, the choice stays');
});
