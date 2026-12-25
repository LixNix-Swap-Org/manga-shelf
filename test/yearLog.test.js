// The year log (migration 74, core/lib/yearLog.js): chapters, episodes, finished anime, lendings and purchases of copies
// that went, written so the year recap of GET /stats/year still has them in December.
const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { startTestServer } = require('./helpers');
const schema = require('../core/schema');

let ctx;
let admin;
let editor;
let lena;
let db;
const ids = {};
const YEAR = new Date().getFullYear();
const NO_FILMS = { movies: 0, shows: 0, episodes: 0, minutes: 0 };

test.before(async () => {
    ctx = await startTestServer();
    admin = ctx.client();
    editor = ctx.client();
    lena = ctx.client();
    assert.equal((await admin('POST', '/setup', { username: 'admin', password: 'password123' })).status, 200);
    ids.ed = (await admin('POST', '/users', { username: 'ed', password: 'password123', role: 'editor' })).body.user.id;
    ids.lena = (await admin('POST', '/users', { username: 'lena', password: 'password123', role: 'editor' })).body.user.id;
    assert.equal((await editor('POST', '/auth/login', { username: 'ed', password: 'password123' })).status, 200);
    assert.equal((await lena('POST', '/auth/login', { username: 'lena', password: 'password123' })).status, 200);
    db = require('../db').db;
});

test.after(async () => { await ctx.close(); });

async function series(title, numbers, { owned = true, format } = {}) {
    const { id } = (await editor('POST', '/mangas', { title, ...(format ? { format } : {}) })).body;
    const volumes = [];
    for (const n of numbers) {
        assert.equal((await editor('POST', '/volumes', { manga_id: id, volume_number: String(n), status: 'Fehlt', price: 7 })).status, 200);
    }
    for (const v of (await editor('GET', `/mangas/${id}`)).body.volumes) {
        if (owned) assert.equal((await editor('POST', `/volumes/${v.id}/owners`, { owned: true, purchase_date: `${YEAR}-03-04` })).status, 200);
        volumes.push(v.id);
    }
    return { mangaId: id, volumes };
}

const rows = (kind, userId = ids.ed) => db.prepare('SELECT * FROM year_log WHERE kind = ? AND user_id = ? ORDER BY id').all(kind, userId);
const firstCopy = (volumeId) => db.prepare('SELECT * FROM volume_copies WHERE volume_id = ? ORDER BY id').get(volumeId);
const year = async (client = editor, query = '') => {
    const res = await client('GET', `/stats/year?year=${YEAR}${query}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body;
};
const clearLog = () => db.prepare('DELETE FROM year_log').run();

test('chapters read add up per day, a correction on the same day takes them back', async () => {
    clearLog();
    const { mangaId } = await series('Solo Webtoon', [], { owned: false, format: 'webtoon' });
    assert.equal((await editor('PUT', `/mangas/${mangaId}/chapters`, { chapters_read: 10 })).status, 200);
    assert.equal((await editor('PUT', `/mangas/${mangaId}/chapters`, { add: 3 })).status, 200);
    assert.deepEqual(rows('chapters').map((r) => [r.amount, r.title]), [[13, 'Solo Webtoon']]);
    // the undo of +3 sets 10 again
    assert.equal((await editor('PUT', `/mangas/${mangaId}/chapters`, { chapters_read: 10 })).status, 200);
    assert.equal(rows('chapters')[0].amount, 10);
    // back to 0 removes today's row; a lower chapter never goes below zero or into earlier days
    assert.equal((await editor('PUT', `/mangas/${mangaId}/chapters`, { chapters_read: 0 })).status, 200);
    assert.equal(rows('chapters').length, 0);
    assert.equal((await editor('PUT', `/mangas/${mangaId}/chapters`, { chapters_read: 4 })).status, 200);
    assert.equal((await year()).chapters.read, 4);
});

test('episodes, minutes and finished anime; a slip back on the same day is taken back, the undo of a removal counts nothing', async () => {
    clearLog();
    const created = await editor('POST', '/anime', { title: 'Jahresanime', episodes: 12 });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const { id } = created.body;
    db.prepare('UPDATE animes SET duration = 24 WHERE id = ?').run(id);
    assert.equal((await editor('PUT', `/anime/${id}/progress`, { episodes_watched: 5 })).status, 200);
    assert.equal((await editor('PUT', `/anime/${id}/progress`, { episodes_watched: 12 })).status, 200);
    assert.deepEqual(rows('episodes').map((r) => [r.amount, r.minutes]), [[12, 288]]);
    assert.equal(rows('anime_done').length, 1, '12 of 12 is "Gesehen"');
    let body = await year();
    assert.deepEqual(body.watched, { episodes: 12, minutes: 288, finished: 1, films: NO_FILMS });

    // a slip: back to 11 the same day takes one episode and the "Gesehen" back
    assert.equal((await editor('PUT', `/anime/${id}/progress`, { episodes_watched: 11 })).status, 200);
    assert.equal(rows('episodes')[0].amount, 11);
    assert.equal(rows('anime_done').length, 0);
    assert.equal((await editor('PUT', `/anime/${id}/progress`, { episodes_watched: 12 })).status, 200);

    // "Von deiner Liste entfernt" and its undo: the old state comes back without counting again
    assert.equal((await editor('DELETE', `/anime/${id}/progress`)).status, 200);
    assert.equal((await editor('PUT', `/anime/${id}/progress`, { status: 'Gesehen', episodes_watched: 12, restore: true })).status, 200);
    body = await year();
    assert.deepEqual(body.watched, { episodes: 12, minutes: 288, finished: 1, films: NO_FILMS });

    // another account sees the figures only while ed shares the anime list
    assert.equal((await lena('GET', `/stats/year?year=${YEAR}&user_id=${ids.ed}`)).body.watched.episodes, 12);
    assert.equal((await editor('PUT', '/auth/profile', { share_anime_activity: false })).status, 200);
    assert.equal((await lena('GET', `/stats/year?year=${YEAR}&user_id=${ids.ed}`)).body.watched, undefined);
    assert.equal((await year()).watched.episodes, 12, 'the own answer keeps them');
    assert.equal((await editor('PUT', '/auth/profile', { share_anime_activity: true })).status, 200);
});

test('films and shows count apart from anime, and a finished title stays finished when its entry is deleted', async () => {
    clearLog();
    const add = async (title, kind, episodes, duration) => {
        const { id } = (await editor('POST', '/anime', { title, kind, episodes })).body;
        db.prepare('UPDATE animes SET duration = ? WHERE id = ?').run(duration, id);
        assert.equal((await editor('PUT', `/anime/${id}/progress`, { episodes_watched: episodes })).status, 200);
        return id;
    };
    const anime = await add('Kinoanime', 'anime', 2, 24);
    const film = await add('Kinofilm', 'movie', 1, 120);
    const show = await add('Serie', 'tv', 3, 50);
    const expected = { episodes: 2, minutes: 48, finished: 1, films: { movies: 1, shows: 1, episodes: 3, minutes: 270 } };
    assert.deepEqual(rows('anime_done').map((r) => r.media), ['anime', 'movie', 'tv']);
    assert.deepEqual((await year()).watched, expected);
    for (const id of [anime, film, show]) assert.equal((await admin('DELETE', `/anime/${id}`)).status, 200);
    assert.deepEqual(rows('anime_done').map((r) => r.anime_id), [null, null, null]);
    assert.deepEqual((await year()).watched, expected, 'the figures outlive the entries');
    // the same film added again and watched again: still one film
    await add('Kinofilm', 'movie', 1, 120);
    assert.equal((await year()).watched.films.movies, 1);
});

test('a synced history is dated as watched: an old AniList pull counts in its own year', () => {
    clearLog();
    const { writeProgress } = require('../core/anime/progress');
    const { createCtx } = require('../db');
    const id = db.prepare("INSERT INTO animes (title, episodes) VALUES ('Alter Verlauf', 24)").run().lastInsertRowid;
    const c = createCtx({ user: { id: ids.ed, role: 'editor' } });
    writeProgress(c, Number(id), ids.ed, { episodes_watched: 24 }, { monotonic: true, logAt: Date.UTC(YEAR - 3, 5, 1) });
    assert.deepEqual(rows('episodes').map((r) => [r.day.slice(0, 4), r.amount]), [[String(YEAR - 3), 24]]);
    assert.equal(rows('anime_done')[0].day.slice(0, 4), String(YEAR - 3));
});

test('lendings: every path writes one row, the undo of a lending takes it back, a return ends it', async () => {
    clearLog();
    const { volumes: [a, b, c] } = await series('Leihjahr', [1, 2, 3]);
    assert.equal((await editor('PUT', `/volumes/${a}/copies/${firstCopy(a).id}`, { lent: { name: 'Tom' } })).status, 200);
    assert.equal((await editor('PUT', `/volumes/${b}/copies/${firstCopy(b).id}`, { lent: { user_id: ids.lena } })).status, 200);
    assert.deepEqual(rows('lent').map((r) => [r.volume_id, r.person_name, r.person_user_id, r.ended_day]), [[a, 'Tom', null, null], [b, 'lena', ids.lena, null]]);

    // bulk lending and its undo (seconds later: an undo, so the row goes)
    const bulk = await editor('POST', '/volumes/bulk', { ids: [c], lend: { name: 'Tom' } });
    assert.equal(bulk.status, 200);
    assert.equal(rows('lent').length, 3);
    assert.equal((await editor('POST', '/volumes/bulk', { revert: bulk.body.undo_token })).status, 200);
    assert.equal(rows('lent').length, 2);

    // a return after a while ends the row and keeps it
    db.prepare("UPDATE year_log SET at = datetime('now', '-1 day') WHERE kind = 'lent'").run();
    assert.equal((await editor('PUT', `/volumes/${a}/copies/${firstCopy(a).id}`, { lent: null })).status, 200);
    const tom = rows('lent').find((r) => r.volume_id === a);
    assert.ok(tom.ended_day, 'given back');

    const body = await year();
    assert.equal(body.lent.volumes, 2);
    assert.equal(body.lent.people, 2);
    assert.ok(['Tom', 'lena'].includes(body.lent.top.name));
    assert.equal(body.lent.top.volumes, 1);
    // another account sees the counts, not whom ed lent to
    const other = (await lena('GET', `/stats/year?year=${YEAR}&user_id=${ids.ed}`)).body;
    assert.equal(other.lent.volumes, 2);
    assert.equal(other.lent.top, null);
});

test('a lent copy that goes to the trash and comes back keeps one lending row', async () => {
    clearLog();
    const { mangaId, volumes: [v] } = await series('Leihpapierkorb', [1]);
    assert.equal((await editor('PUT', `/volumes/${v}/copies/${firstCopy(v).id}`, { lent: { name: 'Mia' } })).status, 200);
    db.prepare("UPDATE year_log SET at = datetime('now', '-1 day') WHERE kind = 'lent'").run();
    assert.equal((await editor('DELETE', `/mangas/${mangaId}`)).status, 200);
    assert.ok(rows('lent')[0].ended_day, 'the copy went');
    const entry = db.prepare("SELECT id FROM trash WHERE kind = 'manga' AND ref_id = ?").get(mangaId);
    assert.equal((await editor('POST', `/trash/${entry.id}/restore`)).status, 200);
    const lent = rows('lent');
    assert.equal(lent.length, 1, JSON.stringify(lent));
    assert.equal(lent[0].ended_day, null, 'open again with its copy');
});

test('a lent copy of the household is the lending of whoever takes it over', async () => {
    clearLog();
    const { volumes: [v] } = await series('Haushalt', [1], { owned: false });
    assert.equal((await editor('PUT', `/volumes/${v}`, { status: 'Vorhanden', owner_user_id: null })).status, 200);
    assert.equal((await editor('PUT', `/volumes/${v}/copies/${firstCopy(v).id}`, { lent: { name: 'Mia' } })).status, 200);
    assert.equal(rows('lent').length, 0, 'nobody is named');
    const take = (body) => editor('POST', `/volumes/${v}/owners`, body);
    assert.equal((await take({ owned: true })).status, 200);
    assert.deepEqual(rows('lent').map((r) => [r.volume_id, r.person_name, r.ended_day]), [[v, 'Mia', null]]);
    assert.equal((await take({ owned: false, to_household: true })).status, 200);
    assert.equal(rows('lent').length, 0, 'the undo takes it back');
    assert.equal((await take({ owned: true })).status, 200);
    db.prepare("UPDATE year_log SET at = datetime('now', '-1 day')").run();
    assert.equal((await editor('PUT', `/volumes/${v}/copies/${firstCopy(v).id}`, { lent: null })).status, 200);
    assert.ok(rows('lent')[0].ended_day);
});

test('the sum bought is what was paid, before and after the copy goes', async () => {
    clearLog();
    const before = (await year()).bought.total;
    const { volumes: [v] } = await series('Teurer', [1]);
    assert.equal((await editor('PUT', `/volumes/${v}/copies/${firstCopy(v).id}`, { price: 15 })).status, 200);
    assert.equal((await year()).bought.total, before + 15);
    assert.equal((await editor('DELETE', `/volumes/${v}`)).status, 200);
    assert.equal((await year()).bought.total, before + 15);
});

test('years with nothing but hidden anime do not show to others', async () => {
    db.prepare("INSERT INTO year_log (user_id, kind, day, amount, title) VALUES (?, 'episodes', '2019-05-01', 3, 'x')").run(ids.ed);
    const years = async (client) => (await client('GET', `/stats/year?user_id=${ids.ed}`)).body.years;
    const share = (value) => db.prepare('UPDATE users SET share_anime_activity = ? WHERE id = ?').run(value, ids.ed);
    const was = db.prepare('SELECT share_anime_activity AS s FROM users WHERE id = ?').get(ids.ed).s;
    share(0);
    assert.deepEqual([(await years(admin)).includes(2019), (await years(editor)).includes(2019)], [false, true]);
    share(1);
    assert.equal((await years(admin)).includes(2019), true);
    share(was);
    db.prepare("DELETE FROM year_log WHERE day = '2019-05-01'").run();
});

test('purchases of copies that went still count in their year, unless a copy is back', async () => {
    clearLog();
    const before = (await year()).bought.volumes;
    const { volumes: [v1, v2, v3] } = await series('Verkauft', [1, 2, 3]);
    assert.equal((await year()).bought.volumes, before + 3);

    // v1 sold: status back to "Fehlt" drops the copy, the purchase stays in the year
    assert.equal((await editor('PUT', `/volumes/${v1}`, { status: 'Fehlt' })).status, 200);
    assert.equal(rows('gone').length, 1);
    assert.equal((await year()).bought.volumes, before + 3);

    // v2 un-owned by mistake and owned again: one purchase, not two
    assert.equal((await editor('POST', `/volumes/${v2}/owners`, { owned: false })).status, 200);
    assert.equal((await editor('POST', `/volumes/${v2}/owners`, { owned: true, purchase_date: `${YEAR}-03-04` })).status, 200);
    assert.equal((await year()).bought.volumes, before + 3);

    // v3 given to lena ("Für wen?"): it is her purchase now, not ed's as well
    db.prepare('UPDATE year_log SET at = datetime(\'now\', \'-1 day\')').run();
    const { setOwners } = require('../core/lib/copies');
    setOwners(db, v3, [{ user_id: ids.lena, purchase_date: `${YEAR}-03-04` }]);
    assert.equal((await year()).bought.volumes, before + 2);
    assert.equal((await year(lena)).bought.volumes, 1);

    // with a shelf filter only the copies there count
    const shelfId = db.prepare('SELECT shelf_id FROM mangas m JOIN volumes v ON v.manga_id = m.id WHERE v.id = ?').get(v1).shelf_id;
    assert.equal((await year(editor, `&shelf_id=${shelfId}`)).bought.volumes, before + 1);
});

test('a copy without a purchase date that goes is remembered with the day it was entered, a slip is not', async () => {
    clearLog();
    const { mangaId, volumes: [a, b, c] } = await series('Verschenkt', [1, 2, 3], { owned: false });
    for (const v of [a, b, c]) assert.equal((await editor('POST', `/volumes/${v}/owners`, { owned: true })).status, 200);
    const before = (await year()).bought.volumes;
    // ticked by mistake and taken back at once
    assert.equal((await editor('POST', `/volumes/${a}/owners`, { owned: false })).status, 200);
    assert.equal(rows('gone').length, 0);
    // entered last year, given away one by one and with the series
    db.prepare('UPDATE volume_copies SET created_at = ? WHERE volume_id IN (?, ?)').run(`${YEAR - 1}-05-06 10:00:00`, b, c);
    assert.equal((await editor('POST', `/volumes/${b}/owners`, { owned: false })).status, 200);
    assert.equal((await editor('DELETE', `/mangas/${mangaId}`)).status, 200);
    const today = db.prepare("SELECT date('now') AS d").get().d;
    assert.deepEqual(rows('gone').map((r) => [r.volume_id, r.day, r.added_day, r.purchase_day]), [[b, today, `${YEAR - 1}-05-06`, null], [c, today, `${YEAR - 1}-05-06`, null]]);
    assert.equal((await year()).bought.volumes, before, 'without a purchase date it is no purchase');
});

test('a deleted series writes its copies first (the cascade finds no volume row)', async () => {
    clearLog();
    const before = (await year()).bought.volumes;
    const { mangaId } = await series('Weg', [1, 2]);
    assert.equal((await year()).bought.volumes, before + 2);
    assert.equal((await editor('DELETE', `/mangas/${mangaId}`)).status, 200);
    const gone = rows('gone');
    assert.deepEqual(gone.map((r) => [r.title, r.purchase_day, r.price, r.currency]), [['Weg', `${YEAR}-03-04`, 7, 'EUR'], ['Weg', `${YEAR}-03-04`, 7, 'EUR']]);
    assert.equal((await year()).bought.volumes, before + 2, 'the purchases stay in the year');
    // back from the trash: the copies are there again, so the purchases count once, through them
    const entry = db.prepare("SELECT id FROM trash WHERE kind = 'manga' AND ref_id = ?").get(mangaId);
    assert.equal((await editor('POST', `/trash/${entry.id}/restore`)).status, 200);
    const after = await year();
    const live = db.prepare(`SELECT count(*) AS n FROM volume_copies c JOIN volumes v ON v.id = c.volume_id JOIN mangas m ON m.id = v.manga_id
        WHERE m.title = 'Weg' AND c.owner_user_id = ?`).get(ids.ed).n;
    assert.equal(live, 2);
    assert.equal(after.bought.volumes, before + 2);
});

test('deleting the account takes its log along, a borrower account only leaves its name', async () => {
    const temp = (await admin('POST', '/users', { username: 'kurz', password: 'password123', role: 'editor' })).body.user.id;
    db.prepare("INSERT INTO year_log (user_id, kind, day, amount) VALUES (?, 'chapters', '2026-01-01', 3)").run(temp);
    db.prepare("INSERT INTO year_log (user_id, kind, day, person_user_id, person_name) VALUES (?, 'lent', '2026-01-01', ?, 'kurz')").run(ids.ed, temp);
    assert.equal((await admin('DELETE', `/users/${temp}`)).status, 200);
    assert.equal(db.prepare('SELECT count(*) AS n FROM year_log WHERE user_id = ?').get(temp).n, 0);
    const kept = db.prepare("SELECT person_user_id, person_name FROM year_log WHERE user_id = ? AND day = '2026-01-01'").get(ids.ed);
    assert.deepEqual({ ...kept }, { person_user_id: null, person_name: 'kurz' });
});

test('migration 74 starts the log from the open lendings of personal copies', () => {
    const conn = new DatabaseSync(':memory:');
    schema.applySchema(conn);
    conn.prepare("INSERT INTO users (id, username, password_hash, role) VALUES (1, 'max', 'x', 'admin')").run();
    conn.prepare("INSERT INTO mangas (id, title) VALUES (1, 'Reihe')").run();
    conn.prepare("INSERT INTO volumes (id, manga_id, volume_number, status) VALUES (1, 1, '1', 'Fehlt'), (2, 1, '2', 'Fehlt')").run();
    conn.exec('DROP TRIGGER trg_year_log_lent_ins; DELETE FROM year_log;');
    conn.prepare("INSERT INTO volume_copies (volume_id, owner_user_id, lent_to_name, lent_at) VALUES (1, 1, 'Tom', '2026-10-01')").run();
    conn.prepare('INSERT INTO volume_copies (volume_id, owner_user_id) VALUES (2, 1)').run();
    const migration = schema.migrationList().find((m) => m.name === 'add_year_log');
    migration.up(conn);
    migration.up(conn);
    const logged = conn.prepare('SELECT kind, day, volume_id, title, person_name FROM year_log').all().map((r) => ({ ...r }));
    assert.deepEqual(logged, [{ kind: 'lent', day: '2026-10-01', volume_id: 1, title: 'Reihe', person_name: 'Tom' }]);
});

test('migration 79 renews the lending triggers of a beta database', () => {
    const conn = new DatabaseSync(':memory:');
    schema.applySchema(conn);
    const trigger = () => conn.prepare("SELECT sql FROM sqlite_master WHERE name = 'trg_year_log_lent_upd'").get().sql;
    const now = trigger();
    assert.match(now, /lent_to_name, owner_user_id ON/);
    conn.exec(`DROP TRIGGER trg_year_log_lent_upd; ${now.replace(', owner_user_id ON', ' ON')};`);
    const migration = schema.migrationList().find((m) => m.version === 79);
    migration.up(conn);
    migration.up(conn);
    assert.equal(trigger(), now);
});
