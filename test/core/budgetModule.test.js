// The module "Mein Budget" (core/modules/budget, beta): off by default, one limit per account that nobody else sees,
// this month and the next three from the own purchases and the coming volumes, old orders kept apart, the price paid.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createMemoryCore } = require('./harness');

async function setup() {
    const core = createMemoryCore({ now: () => new Date('2026-12-23T12:00:00Z') });
    const admin = core.client('admin');
    const ed = core.client('ed');
    const vis = core.client('vis');
    assert.equal((await admin('PUT', '/modules', { enabled: { budget: true } })).status, 200);
    const series = async (client, title, extra = {}) => {
        const res = await client('POST', '/mangas', { title, ...extra });
        assert.ok(res.status < 300, JSON.stringify(res.body));
        return res.body.id;
    };
    const volume = async (client, mangaId, number, fields) => {
        const res = await client('POST', '/volumes', { manga_id: mangaId, volume_number: String(number), ...fields });
        assert.ok(res.status < 300, JSON.stringify(res.body));
        return res.body.id;
    };
    return { core, admin, ed, vis, series, volume };
}

const month = (body, key) => body.months.find((m) => m.month === key);

test('budget: 404 while the module is off, no limit at first, a limit belongs to one account', async () => {
    const { admin, ed } = await setup();
    await admin('PUT', '/modules', { enabled: { budget: false } });
    const off = await ed('GET', '/budget');
    assert.deepEqual([off.status, off.body.code], [404, 'MODULE_OFF']);
    await admin('PUT', '/modules', { enabled: { budget: true } });
    const first = await ed('GET', '/budget');
    assert.deepEqual([first.body.limit, first.body.counts], [null, { orders: true, upcoming: true, missing: true }]);
    assert.deepEqual(first.body.months.map((m) => [m.month, m.free]), [['2026-12', null], ['2027-01', null], ['2027-02', null], ['2027-03', null]]);
    assert.deepEqual([first.body.history.length, first.body.history[0].month, first.body.history[11].month, first.body.average], [12, '2026-01', '2026-12', null]);
    const saved = await ed('PUT', '/budget', { limit: '90,00' });
    assert.deepEqual([saved.status, saved.body.limit, saved.body.months[0].free], [200, 90, 90]);
    assert.equal((await admin('GET', '/budget')).body.limit, null, 'nobody else gets it');
    // a part of the settings leaves the rest alone, null switches the limit off
    assert.deepEqual((await ed('PUT', '/budget', { missing: false })).body.limit, 90);
    const none = await ed('PUT', '/budget', { limit: null });
    assert.deepEqual([none.body.limit, none.body.counts.missing], [null, false]);
});

test('budget: refuses a wrong limit and an empty body', async () => {
    const { ed } = await setup();
    for (const body of [{ limit: 0 }, { limit: -5 }, { limit: 'viel' }, { limit: 10001 }, { orders: 1 }, {}]) {
        assert.equal((await ed('PUT', '/budget', body)).status, 400, JSON.stringify(body));
    }
    assert.equal((await ed('GET', '/budget')).body.limit, null);
});

test('budget: own purchases at the price paid, coming volumes by month, old and undated orders apart', async () => {
    const { ed, admin, series, volume } = await setup();
    const m = await series(ed, 'Vagabond');
    const usd = await series(ed, 'Berserk (US)', { currency: 'USD', language: 'en' });
    await ed('PUT', '/budget', { limit: 30 });
    const gone = await volume(ed, m, 1, { status: 'Fehlt', price: 10 });
    assert.equal((await ed('POST', `/volumes/${gone}/owners`, { owned: true, price: 4.5, purchase_date: '2026-12-05' })).status, 200);
    const gift = await volume(ed, m, 2, { status: 'Fehlt', price: 10 });
    await ed('POST', `/volumes/${gift}/owners`, { owned: true, price: 0, purchase_date: '2026-12-06' });
    const older = await volume(ed, m, 3, { status: 'Fehlt', price: 9 });
    await ed('POST', `/volumes/${older}/owners`, { owned: true, purchase_date: '2026-10' });
    const undated = await volume(ed, m, 4, { status: 'Fehlt', price: 9 });
    await ed('POST', `/volumes/${undated}/owners`, { owned: true });
    // somebody else's purchase on the same shelf is not mine
    const theirs = await volume(ed, m, 5, { status: 'Fehlt', price: 50 });
    await admin('POST', `/volumes/${theirs}/owners`, { owned: true, purchase_date: '2026-12-07' });
    const now = await volume(ed, m, 6, { status: 'Vorbestellt', price: 11, release_date: '2026-12-29' });
    await volume(ed, m, 7, { status: 'Bestellt', price: 12, release_date: '2027-01-08' });
    await volume(ed, m, 8, { status: 'Erscheint bald', price: 13, release_date: '2027-01-20' });
    await volume(ed, m, 9, { status: 'Fehlt', price: 7, release_date: '2027-01-31' });
    await volume(ed, m, 10, { status: 'Erscheint bald', release_date: '2027-02' });
    await volume(ed, m, 11, { status: 'Bestellt', price: 8, release_date: '2026-11-30' });
    await volume(ed, m, 12, { status: 'Bestellt', price: 8 });
    await volume(ed, m, 13, { status: 'Fehlt', price: 99 });
    await volume(ed, usd, 1, { status: 'Vorbestellt', price: 20, release_date: '2027-01-15' });
    const { body } = await ed('GET', '/budget');
    assert.deepEqual(month(body, '2026-12'), { month: '2026-12', spent: 4.5, bought: 2, expected: 11, volumes: 1, unpriced: 0, free: 14.5 });
    assert.deepEqual(month(body, '2027-01'), { month: '2027-01', spent: 0, bought: 0, expected: 32, volumes: 3, unpriced: 0, free: -2 });
    assert.deepEqual(month(body, '2027-02'), { month: '2027-02', spent: 0, bought: 0, expected: 0, volumes: 1, unpriced: 1, free: 30 });
    assert.deepEqual(body.expected_now, [{ id: now, price: 11 }]);
    assert.deepEqual([body.past_orders, body.undated_orders, body.without_date, body.other_currency], [{ volumes: 1, total: 8 }, 1, 1, 1]);
    assert.deepEqual([body.year, body.average], [{ year: 2026, spent: 13.5, volumes: 3 }, 3]);
    assert.deepEqual(body.history.filter((h) => h.volumes).map((h) => [h.month, h.spent]), [['2026-10', 9], ['2026-12', 4.5]]);
    // each kind can be left out
    const only = await ed('PUT', '/budget', { orders: false, missing: false });
    assert.deepEqual([month(only.body, '2027-01').expected, month(only.body, '2026-12').expected, only.body.past_orders.volumes], [13, 0, 0]);
});

test('budget: "Nicht kaufen" and shelves the caller only reads are not expected', async () => {
    const { ed, admin, vis, series, volume } = await setup();
    const m = await series(ed, 'Dandadan');
    const skipped = await volume(ed, m, 1, { status: 'Erscheint bald', price: 7, release_date: '2027-01-12' });
    await volume(ed, m, 2, { status: 'Erscheint bald', price: 8, release_date: '2027-01-12' });
    await ed('PUT', `/volumes/${skipped}/buy-choice`, { choice: 'skip' });
    assert.equal(month((await ed('GET', '/budget')).body, '2027-01').expected, 8);
    assert.equal(month((await vis('GET', '/budget')).body, '2027-01').expected, 0, 'a visitor buys nothing there');
    const own = (await admin('POST', '/shelves', { name: 'Admin privat' })).body;
    const foreign = await series(admin, 'Geheim', { shelf_id: own.id || own.shelf?.id });
    await volume(admin, foreign, 1, { status: 'Vorbestellt', price: 40, release_date: '2027-01-12' });
    assert.equal(month((await ed('GET', '/budget')).body, '2027-01').expected, 8);
});

test('budget: the price paid goes to the own copy only', async () => {
    const { ed, admin, vis, series, volume } = await setup();
    const m = await series(ed, 'One Piece');
    const v = await volume(ed, m, 109, { status: 'Vorbestellt', price: 7, release_date: '2026-12-20' });
    assert.equal((await ed('PUT', `/budget/purchases/${v}`, { price: 5 })).status, 404, 'no copy yet');
    await ed('PUT', `/volumes/${v}`, { status: 'Vorhanden', purchase_date: '2026-12-23' });
    assert.equal((await ed('PUT', `/budget/purchases/${v}`, { price: '5,50' })).status, 200);
    assert.equal((await ed('GET', '/budget')).body.months[0].spent, 5.5);
    assert.equal((await ed('PUT', `/budget/purchases/${v}`, { price: 'x' })).status, 400);
    assert.equal((await ed('PUT', `/budget/purchases/${v}`, {})).status, 400);
    assert.equal((await admin('PUT', `/budget/purchases/${v}`, { price: 1 })).status, 404, "somebody else's copy stays");
    assert.equal((await vis('PUT', `/budget/purchases/${v}`, { price: 1 })).status, 403);
    assert.equal((await ed('GET', '/budget')).body.months[0].spent, 5.5);
});

test('budget: the price paid goes to the person it was bought for and to the copy bought last', async () => {
    const { core, ed, admin, series, volume } = await setup();
    const m = await series(ed, 'One Piece');
    const v = await volume(ed, m, 110, { status: 'Fehlt', price: 7 });
    const own = (client, body = {}) => client('POST', `/volumes/${v}/owners`, { owned: true, purchase_date: '2026-12-23', ...body });
    assert.equal((await own(admin)).status, 200);
    assert.equal((await own(admin, { user_id: 2 })).status, 200);
    const paid = () => core.conn.prepare('SELECT owner_user_id AS who, purchase_price AS price FROM volume_copies WHERE volume_id = ? ORDER BY id').all(v).map((c) => [c.who, c.price]);
    assert.equal((await admin('PUT', `/budget/purchases/${v}`, { price: 5, user_id: 2 })).status, 200);
    assert.deepEqual(paid(), [[1, 7], [2, 5]], "the admin's own copy keeps its price");
    assert.equal((await ed('PUT', `/budget/purchases/${v}`, { price: 1, user_id: 1 })).status, 403);
    assert.equal((await admin('POST', `/volumes/${v}/copies`, { purchase_date: '2026-12-24' })).status, 200);
    assert.equal((await admin('PUT', `/budget/purchases/${v}`, { price: 3 })).status, 200);
    assert.deepEqual(paid(), [[1, 7], [2, 5], [1, 3]]);
});
