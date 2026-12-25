// The module "Karten" (core/modules/cards, beta): off by default, sets of the card database with progress, value and prices,
// copies as counts, "Schnell eintragen" and its undo, graded copies, own sets and cards of any game, search in two languages.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createMemoryCore } = require('./harness');
const tcgdex = require('../../core/modules/cards/tcgdex');
const store = require('../../core/modules/cards/store');
const { dexOfGerman, pokemonOfJapanese } = require('../../core/modules/cards/dexNames');

const IMG = 'https://assets.tcgdex.net/de/sv/tst';
const market = (trend, low, holo = 0) => ({ cardmarket: { updated: '2026-12-22T20:22:35.252Z', unit: 'EUR', trend, low, 'trend-holo': holo } });
const RAW = { normal: true, holo: false, reverse: true, firstEdition: false };

/** A small TCGdex: one German set (3 regular cards, 1 extra), its English twin, one Japanese set. */
function fakeTcgdex() {
    const calls = [];
    const state = { down: false, pikachu: 0.17 };
    const de = {
        id: 'tst', name: 'Testset', serie: { id: 'sv', name: 'Karmesin & Purpur' }, releaseDate: '2026-09-22', cardCount: { official: 3, total: 4 }, logo: `${IMG}/logo`,
        cards: [
            { id: 'tst-001', localId: '001', name: 'Pikachu', image: `${IMG}/001` }, { id: 'tst-002', localId: '002', name: 'Lavados' },
            { id: 'tst-003', localId: '003', name: 'Professors Forschung', image: `${IMG}/003` }, { id: 'tst-004', localId: '004', name: 'Lavados-ex', image: `${IMG}/004` }
        ]
    };
    const cards = {
        'de/tst-001': () => ({ rarity: 'Häufig', dexId: [25], variants: RAW, pricing: market(state.pikachu, 0.02, 1.33) }),
        'de/tst-002': () => ({ rarity: 'Selten', dexId: [146], variants: { normal: false, holo: true, reverse: false }, pricing: market(0.02, 1, 0) }),
        'de/tst-003': () => ({ rarity: 'None', variants: RAW, pricing: { cardmarket: null } }),
        'de/tst-004': () => ({ rarity: 'Doppelselten', dexId: [146], variants: { normal: false, holo: true, reverse: false }, pricing: market(12.5, 9) }),
        'ja/J1-006': () => ({ rarity: 'None', dexId: [146], illustrator: 'HYOGONOSUKE', variants: { normal: true }, pricing: market(0.02, 0.02) }),
        'ja/J1-007': () => ({ rarity: 'None', variants: { normal: true }, pricing: { cardmarket: null } })
    };
    const answers = {
        'de/sets': () => [{ id: 'tst', name: 'Testset', cardCount: { official: 3, total: 4 } }, { id: 'two', name: 'Zweites', cardCount: { official: 3, total: 3 } }, { id: 'A1a', name: 'Pocket', cardCount: { official: 68, total: 86 } }],
        'ja/sets': () => [{ id: 'J1', name: '30th CELEBRATION', cardCount: { official: 103, total: 103 } }, { id: 'CS1a', name: 'x', cardCount: { official: 1, total: 1 } }],
        'de/sets/tst': () => de,
        'en/sets/tst': () => ({ id: 'tst', cards: [{ id: 'tst-002', image: 'https://assets.tcgdex.net/en/sv/tst/002' }] }),
        'ja/sets/J1': () => ({ id: 'J1', name: '30th CELEBRATION', cardCount: { official: 103, total: 103 }, cards: [{ id: 'J1-006', localId: '006', name: 'ファイヤー' }, { id: 'J1-007', localId: '007', name: 'キャンプファイヤー' }] }),
        'de/cards?name=lavados': () => [{ id: 'tst-002', localId: '002', name: 'Lavados' }, { id: 'A1a-011', localId: '011', name: 'Lavados' }],
        'ja/cards?dexId=eq:146': () => [{ id: 'J1-006', localId: '006', name: 'ファイヤー' }],
        'de/cards?localId=2': () => [{ id: 'tst-002', localId: '002', name: 'Lavados' }, { id: 'zzz-2', localId: '2', name: 'Anderes' }],
        'de/cards?name=lavado': () => [{ id: 'tst-002', localId: '002', name: 'Lavados' }, { id: 'tst-009', localId: '009', name: 'Lavados & Kapu-Riki' }],
        'de/cards?localId=1': () => [{ id: 'tst-001', localId: '001', name: 'Pikachu' }, { id: 'two-1', localId: '1', name: 'Lavados' }],
        'de/cards?localId=tg': () => [{ id: 'tst-TG01', localId: 'TG01', name: 'Professors Forschung' }, { id: 'tst-TG10', localId: 'TG10', name: 'Hundemon' }],
        'ja/cards?localId=tg': () => [],
        'de/cards?dexId=eq:146': () => [{ id: 'tst-002', localId: '002', name: 'Lavados' }, { id: 'tst-004', localId: '004', name: 'Lavados-ex' }]
    };
    const fetch = async (url) => {
        const path = decodeURIComponent(String(url).replace('https://api.tcgdex.net/v2/', ''));
        calls.push(path);
        if (state.down) throw new TypeError('fetch failed');
        const one = /^(de|ja)\/cards\/(.+)$/.exec(path);
        const make = one ? cards[`${one[1]}/${one[2]}`] : answers[path.replace(/\?sort:.*$/, '')];
        return new Response(JSON.stringify(make ? make() : { status: 404 }), { status: make ? 200 : 404, headers: { 'content-type': 'application/json' } });
    };
    return { calls, state, http: { fetch } };
}

async function setup({ on = true } = {}) {
    tcgdex.pace.pauseMs = 0;
    const source = fakeTcgdex();
    const clock = { now: '2026-12-23T12:00:00Z' };
    const core = createMemoryCore({ now: () => new Date(clock.now), http: source.http });
    const [admin, ed, vis] = ['admin', 'ed', 'vis'].map((n) => core.client(n));
    if (on) assert.equal((await admin('PUT', '/modules', { enabled: { cards: true } })).status, 200);
    const addSet = async (client = ed, lang = 'de', id = 'tst') => {
        const res = await client('POST', '/cards/sets', { lang, source_id: id });
        assert.equal(res.status, 201, JSON.stringify(res.body));
        return res.body.set;
    };
    const cardsOf = async (setId, client = ed) => Object.fromEntries((await client('GET', `/cards/sets/${setId}`)).body.cards.map((c) => [c.number, c]));
    const loadPrices = (setId) => ed('POST', `/cards/sets/${setId}/prices`);
    return { core, admin, ed, vis, source, clock, addSet, cardsOf, loadPrices };
}

test('cards: 404 while the module is off, then an empty collection', async () => {
    const { admin, ed } = await setup({ on: false });
    const off = await ed('GET', '/cards/sets');
    assert.deepEqual([off.status, off.body.code], [404, 'MODULE_OFF']);
    await admin('PUT', '/modules', { enabled: { cards: true } });
    const list = await ed('GET', '/cards/sets');
    assert.deepEqual([list.status, list.body.sets, list.body.totals.cards], [200, [], 0]);
});

test('cards: the catalog leaves out Pocket and mislabelled sets, a set is loaded once with English stand-in images', async () => {
    const { ed, admin, source, addSet, cardsOf } = await setup();
    assert.deepEqual((await ed('GET', '/cards/catalog?lang=de')).body.sets.map((s) => [s.id, s.set_id]), [['tst', null], ['two', null]]);
    assert.deepEqual((await ed('GET', '/cards/catalog?lang=ja')).body.sets.map((s) => s.id), ['J1']);
    assert.equal((await ed('GET', '/cards/catalog?lang=fr')).status, 400);
    const set = await addSet();
    assert.deepEqual([set.name, set.total, set.extra_total, set.have, set.release_date, set.game], ['Testset', 3, 1, 0, '2026-09-22', 'Pokémon']);
    const cards = await cardsOf(set.id);
    assert.deepEqual([cards['001'].image, cards['001'].image_lang], [`${IMG}/001/low.webp`, 'de']);
    assert.deepEqual([cards['002'].image, cards['002'].image_lang], ['https://assets.tcgdex.net/en/sv/tst/002/low.webp', 'en']);
    assert.deepEqual([cards['003'].extra, cards['004'].extra], [false, true]);
    const before = source.calls.length;
    await addSet(admin);
    assert.equal(source.calls.length, before, 'a stored set is not asked for again');
    assert.equal((await ed('GET', '/cards/catalog?lang=de')).body.sets[0].set_id, set.id);
    assert.equal((await ed('POST', '/cards/sets', { lang: 'de', source_id: 'A1a' })).status, 404);
    assert.equal((await ed('POST', '/cards/sets', { lang: 'de', source_id: '../x' })).status, 404);
});

test('cards: prices come card by card; a trend below the lowest offer is unclear, the last price survives an outage', async () => {
    const { ed, core, source, clock, addSet, cardsOf, loadPrices } = await setup();
    const set = await addSet();
    assert.equal((await ed('GET', `/cards/sets/${set.id}`)).body.pending, 4);
    // entered before the card's details are here
    const early = await ed('POST', '/cards/copies', { entries: [{ card_id: (await cardsOf(set.id))['004'].id }] });
    const run = await loadPrices(set.id);
    assert.deepEqual([run.body.checked, run.body.pending], [4, 0]);
    let cards = await cardsOf(set.id);
    assert.deepEqual([cards['001'].price, cards['001'].price_reverse, cards['001'].price_date, cards['001'].default_variant], [0.17, 1.33, '2026-12-22', 'normal']);
    assert.deepEqual([cards['002'].price, cards['002'].price_unclear, cards['002'].default_variant], [null, true, 'holo']);
    assert.equal((await ed('GET', `/cards/${cards['004'].id}`)).body.copies[0].variant, 'holo', 'a card that only exists as holo');
    await ed('POST', '/cards/copies/take', { items: early.body.items });
    assert.deepEqual([cards['003'].price, cards['003'].checked, cards['003'].rarity], [null, true, null]);
    await ed('POST', '/cards/copies', { entries: [{ card_id: cards['001'].id }] });
    clock.now = '2026-12-24T12:00:00Z';
    source.state.pikachu = 0.25;
    source.state.down = true;
    const failed = await store.refreshPrices(core.ctx, { limit: 100 });
    assert.deepEqual([failed.checked, failed.stopped], [0, true]);
    assert.equal((await cardsOf(set.id))['001'].price, 0.17);
    source.state.down = false;
    const night = await store.refreshPrices(core.ctx, { limit: 100 });
    assert.equal(night.checked, 1, 'only the card somebody has; missing ones wait a week');
    cards = await cardsOf(set.id);
    assert.equal(cards['001'].price, 0.25);
    clock.now = '2026-12-31T12:00:00Z';
    assert.equal((await store.refreshPrices(core.ctx, { limit: 100 })).checked, 4);
});

test('cards: "Schnell eintragen" counts equal pieces, progress and value follow, "Rückgängig" takes them out again', async () => {
    const { ed, vis, addSet, cardsOf, loadPrices } = await setup();
    const set = await addSet();
    await loadPrices(set.id);
    const cards = await cardsOf(set.id);
    const entries = [{ card_id: cards['001'].id, count: 2 }, { card_id: cards['001'].id, variant: 'reverse' }, { card_id: cards['002'].id }, { card_id: cards['004'].id }];
    const first = await ed('POST', '/cards/copies', { language: 'de', condition: 'Near Mint', entries });
    assert.deepEqual([first.status, first.body.added], [201, 5]);
    const again = await ed('POST', '/cards/copies', { language: 'de', condition: 'Near Mint', entries: [{ card_id: cards['001'].id }] });
    assert.equal(again.body.items[0].copy_id, first.body.items[0].copy_id, 'an equal piece joins the count');
    let list = (await ed('GET', '/cards/sets')).body;
    // 3 × 0.17 + 1.33 + 12.50; the unclear Lavados counts as "ohne Preis"
    assert.deepEqual([list.sets[0].have, list.sets[0].have_extra, list.sets[0].copies, list.sets[0].doubles, list.sets[0].value, list.sets[0].unpriced, list.sets[0].complete], [2, 1, 6, 1, 14.34, 1, false]);
    assert.deepEqual([list.totals.cards, list.totals.copies, list.totals.price_date], [3, 6, '2026-12-22']);
    await ed('POST', '/cards/copies/take', { items: again.body.items });
    await ed('POST', '/cards/copies/take', { items: first.body.items });
    list = (await ed('GET', '/cards/sets')).body;
    assert.deepEqual([list.totals.cards, list.totals.copies, list.sets.length], [0, 0, 1]);
    assert.equal((await ed('POST', '/cards/copies', { entries: [] })).status, 400);
    assert.equal((await ed('POST', '/cards/copies', { entries: [{ card_id: cards['001'].id, count: 0 }] })).status, 400);
    assert.equal((await ed('POST', '/cards/copies', { entries: [{ card_id: 9999 }] })).status, 404);
    assert.equal((await vis('POST', '/cards/copies', { entries })).status, 403);
    assert.equal((await vis('GET', '/cards/sets')).status, 200);
});

test('cards: a graded copy needs a grade, is worth only its own value and is one piece', async () => {
    const { ed, addSet, cardsOf, loadPrices } = await setup();
    const set = await addSet();
    await loadPrices(set.id);
    const id = (await cardsOf(set.id))['004'].id;
    assert.equal((await ed('POST', `/cards/${id}/copies`, { grader: 'PSA' })).body.field, 'grade');
    const psa = await ed('POST', `/cards/${id}/copies`, { grader: 'PSA', grade: '10', cert: '12345678', price: '40', photo: '/uploads/psa.jpg' });
    assert.equal(psa.status, 201, JSON.stringify(psa.body));
    assert.deepEqual([psa.body.copy.value, psa.body.copy.variant, psa.body.copy.owner_name], [null, 'holo', 'ed']);
    const path = `/cards/copies/${psa.body.copy.id}`;
    assert.equal((await ed('PUT', path, { count: 2 })).body.field, 'count');
    const valued = await ed('PUT', path, { own_value: '103,50', value_estimated: true });
    assert.deepEqual([valued.body.copy.value, valued.body.copy.value_estimated], [103.5, true]);
    const card = (await ed('GET', `/cards/${id}`)).body;
    assert.deepEqual([card.card.value, card.card.graded, card.copies.length, card.set.name], [103.5, true, 1, 'Testset']);
    // no longer graded: number and certificate go with the grader, the own value stays
    const raw = await ed('PUT', path, { grader: null });
    assert.deepEqual([raw.body.copy.grade, raw.body.copy.cert, raw.body.copy.value], [null, null, 103.5]);
    assert.deepEqual([(await ed('PUT', path, { own_value: null })).body.copy.value, (await ed('PUT', path, { photo: 'https://x/y.jpg' })).status], [12.5, 400]);
    const gone = await ed('DELETE', path);
    const back = await ed('POST', `/cards/${id}/copies`, gone.body.copy);
    assert.deepEqual([back.status, back.body.copy.price, back.body.copy.photo], [201, 40, '/uploads/psa.jpg']);
});

test('cards: own sets and own cards of any game belong to their shelf', async () => {
    const { ed, admin, vis, addSet } = await setup();
    const loose = await ed('POST', '/cards/own', { name: 'Blauäugiger w. Drache', number: 'LOB-001', rarity: 'Ultra Rare', image: '/uploads/drache.jpg', copy: { count: 1, own_value: '25', condition: 'Excellent' } });
    assert.equal(loose.status, 201, JSON.stringify(loose.body));
    assert.deepEqual([loose.body.card.have, loose.body.card.value, loose.body.copy.condition], [1, 25, 'Excellent']);
    const own = await ed('POST', '/cards/sets', { name: 'Legend of Blue Eyes', game: 'Yu-Gi-Oh!', official: 126 });
    assert.deepEqual([own.status, own.body.set.total, own.body.set.game, own.body.set.own], [201, 126, 'Yu-Gi-Oh!', true]);
    await ed('POST', '/cards/own', { set_id: own.body.set.id, name: 'Dunkler Magier', number: '5' });
    const listed = (await ed('GET', '/cards/sets')).body.sets;
    assert.deepEqual(listed.map((s) => [s.name, s.loose, s.have, s.total]).sort(), [['Eigene Karten', true, 1, 1], ['Legend of Blue Eyes', false, 0, 126]]);
    // a promo the database does not know goes into the set, but not into its progress
    const set = await addSet();
    const promo = await ed('POST', '/cards/own', { set_id: set.id, name: 'Lavados Promo', number: '149', copy: {} });
    assert.equal(promo.status, 201);
    const after = (await ed('GET', `/cards/sets/${set.id}`)).body;
    assert.deepEqual([after.set.total, after.set.have, after.set.have_extra, after.cards.at(-1).own], [3, 0, 1, true]);
    // somebody without the shelf sees neither the card nor the set
    const shelf = (await admin('POST', '/shelves', { name: 'Admin privat' })).body;
    const shelfId = shelf.id || shelf.shelf?.id;
    const secret = (await admin('POST', '/cards/sets', { name: 'Geheim', shelf_id: shelfId })).body.set;
    const secretCard = (await admin('POST', '/cards/own', { set_id: secret.id, shelf_id: shelfId, name: 'Geheime Karte', copy: {} })).body.card;
    for (const [method, path] of [['GET', `/cards/sets/${secret.id}`], ['PUT', `/cards/sets/${secret.id}`], ['DELETE', `/cards/sets/${secret.id}`], ['GET', `/cards/${secretCard.id}`],
        ['PUT', `/cards/own/${secretCard.id}`], ['DELETE', `/cards/own/${secretCard.id}`], ['POST', `/cards/${secretCard.id}/copies`]]) {
        assert.equal((await ed(method, path, { name: 'x' })).status, 404, `${method} ${path}`);
    }
    assert.deepEqual((await ed('GET', '/cards/search?q=geheim')).body.cards, []);
    assert.equal((await vis('PUT', `/cards/own/${promo.body.card.id}`, { name: 'x' })).status, 403);
    assert.equal((await ed('PUT', `/cards/own/${promo.body.card.id}`, { name: 'Lavados (Promo)' })).body.card.name, 'Lavados (Promo)');
    const refused = await ed('DELETE', `/cards/own/${promo.body.card.id}`);
    assert.deepEqual([refused.status, refused.body.code, refused.body.count], [409, 'CARDS_IN_SET', 1]);
    assert.equal((await ed('DELETE', `/cards/own/${promo.body.card.id}?force=1`)).status, 200);
});

test('cards: taking a set off a shelf asks first and leaves other shelves alone', async () => {
    const { ed, admin, vis, addSet, cardsOf } = await setup();
    const set = await addSet();
    const cards = await cardsOf(set.id);
    await ed('POST', '/cards/copies', { entries: [{ card_id: cards['001'].id, count: 3 }] });
    const shelf = (await admin('POST', '/shelves', { name: 'Admin privat' })).body;
    const shelfId = shelf.id || shelf.shelf?.id;
    await admin('POST', '/cards/copies', { shelf_id: shelfId, entries: [{ card_id: cards['002'].id }] });
    const refused = await ed('DELETE', `/cards/sets/${set.id}`);
    assert.deepEqual([refused.status, refused.body.code, refused.body.count], [409, 'CARDS_IN_SET', 3]);
    assert.equal((await vis('DELETE', `/cards/sets/${set.id}`)).status, 403);
    assert.equal((await ed('DELETE', `/cards/sets/${set.id}?force=1`)).body.copies, 3);
    assert.equal((await ed('GET', `/cards/sets/${set.id}`)).status, 404);
    const mine = (await admin('GET', '/cards/sets')).body.sets;
    assert.deepEqual([mine.length, mine[0].have], [1, 1]);
});

test('cards: the owner filter, and a member who leaves takes the own cards along (undo included)', async () => {
    const { core, ed, admin, addSet, cardsOf } = await setup();
    const set = await addSet();
    const cards = await cardsOf(set.id);
    await ed('POST', '/cards/copies', { entries: [{ card_id: cards['001'].id }] });
    await admin('POST', '/cards/copies', { entries: [{ card_id: cards['001'].id }, { card_id: cards['002'].id }], owner_user_id: null });
    const list = async (query) => (await admin('GET', `/cards/sets${query}`)).body.totals.cards;
    assert.deepEqual([await list(''), await list('?owner=2'), await list('?owner=1')], [2, 1, 0]);
    assert.equal((await ed('POST', '/cards/copies', { owner_user_id: 1, entries: [{ card_id: cards['001'].id }] })).status, 403);
    const { memberLeft, memberBack } = require('../../core/modules/cards').hooks;
    const shelfId = core.conn.prepare('SELECT shelf_id FROM card_copies LIMIT 1').get().shelf_id;
    const saved = memberLeft(core.ctx, shelfId, 2);
    assert.deepEqual([saved.length, await list('?owner=2')], [1, 0]);
    assert.equal(memberBack(core.ctx, shelfId, JSON.parse(JSON.stringify(saved))), 1);
    assert.equal(await list('?owner=2'), 1);
});

test('cards: Japanese cards show the German name, the search finds both languages and numbers', async () => {
    const { ed, source, addSet, cardsOf, loadPrices } = await setup();
    const ja = await addSet(ed, 'ja', 'J1');
    let cards = await cardsOf(ja.id);
    assert.deepEqual([cards['006'].name_de, cards['007'].name_de], ['Lavados', null]);
    await loadPrices(ja.id);
    cards = await cardsOf(ja.id);
    assert.deepEqual([cards['006'].name_de, cards['006'].illustrator, cards['006'].price, cards['006'].price_reverse], ['Lavados', 'HYOGONOSUKE', 0.02, null]);
    await addSet();
    const numbers = async (q) => (await ed('GET', `/cards/search?q=${encodeURIComponent(q)}`)).body.cards.map((c) => `${c.set.lang} ${c.number}`).sort();
    assert.deepEqual(await numbers('lavados'), ['de 002', 'de 004', 'ja 006']);
    assert.deepEqual(await numbers('2'), ['de 002']);
    assert.deepEqual(await numbers('006/103'), ['ja 006']);
    assert.deepEqual(await numbers('006/165'), []);
    const online = async (q) => (await ed('GET', `/cards/online?q=${encodeURIComponent(q)}`)).body.hits;
    assert.deepEqual((await online('lavados')).map((h) => [h.lang, h.number, h.set.name, h.related]), [['de', '002', 'Testset', false], ['ja', '006', '30th CELEBRATION', true]]);
    assert.deepEqual((await online('002/3')).map((h) => `${h.lang} ${h.number}`), ['de 002', 'de 004', 'ja 006']);
    // a part of the name finds the same Pokémon, a number two sets use for different Pokémon brings no others along
    assert.deepEqual((await online('lavado')).map((h) => `${h.lang} ${h.number}`), ['de 002', 'de 009', 'ja 006']);
    assert.deepEqual((await online('001/3')).map((h) => h.name), ['Pikachu', 'Lavados']);
    assert.deepEqual((await online('TG1/TG30')).map((h) => h.number), ['TG01'], 'a gallery is counted in with its set');
    assert.equal((await ed('GET', '/cards/online?q=25')).body.code, 'CARD_NUMBER');
    const { counts, total } = (await ed('GET', '/cards/online?q=lavados')).body;
    assert.deepEqual([total, counts], [2, { de: 1, ja: 1 }]);
    source.state.down = true;
    assert.equal((await online('lavados')).length, 2, 'an answer serves an hour');
    const down = await ed('GET', '/cards/online?q=glurak');
    assert.deepEqual([down.status, down.body.code], [502, 'CARDS_SOURCE']);
});

test('cards: a single card of the online search is entered without its set, "Set sammeln" takes it into the set', async () => {
    const { core, ed, vis, admin, source, cardsOf } = await setup();
    const hit = async (client = ed) => (await client('GET', '/cards/online?q=lavados')).body.hits[0];
    assert.deepEqual([(await hit()).have, (await hit()).card_id], [0, null]);
    const add = (body = {}, client = ed) => client('POST', '/cards/singles', { lang: 'de', set: 'tst', card: 'tst-002', language: 'de', condition: 'Near Mint', ...body });
    assert.equal((await add({}, vis)).status, 403);
    const one = await add();
    assert.deepEqual([one.status, one.body.added, one.body.card.have, one.body.card.checked], [201, 1, 1, true], 'its details came along');
    assert.equal(source.calls.filter((c) => /^de\/cards\//.test(c)).length, 1, 'only this card is asked for');
    const list = async (client = ed) => (await client('GET', '/cards/sets')).body;
    let all = await list();
    assert.deepEqual([all.sets.length, all.totals.sets, all.totals.cards, all.singles.sets, all.singles.cards, all.singles.unpriced], [0, 0, 1, 1, 1, 1]);
    // the rest of its set is missing nowhere, and the set can still be added
    assert.deepEqual((await ed('GET', '/cards/search?q=lavados')).body.cards.map((c) => [c.number, c.have]), [['002', 1]]);
    assert.equal((await ed('GET', '/cards/catalog?lang=de')).body.sets[0].set_id, null);
    const found = await hit();
    assert.deepEqual([found.have, found.card_id, found.set.set_id], [1, one.body.card.id, null]);
    const singles = async (query = '') => (await ed('GET', `/cards/singles${query}`)).body.cards;
    const [single] = await singles();
    assert.deepEqual([single.number, single.set.name, single.set.official, single.set.code, single.conditions, single.shelf_ids.length], ['002', 'Testset', 3, 'tst', ['Near Mint'], 1]);
    assert.equal((await singles('?owner=1')).length, 0);
    // a second piece joins it, also from the card's own dialog, and it stays a single card
    await add();
    assert.equal((await ed('POST', `/cards/${single.id}/copies`, { condition: 'Good' })).status, 201);
    all = await list();
    assert.deepEqual([all.sets.length, all.singles.copies], [0, 3]);
    // the undo of the last piece leaves nothing behind
    core.conn.prepare('DELETE FROM card_copies').run();
    const again = await add();
    await ed('POST', '/cards/copies/take', { items: again.body.items });
    all = await list();
    assert.deepEqual([all.sets.length, all.singles.cards, (await singles()).length, (await hit()).have], [0, 0, 0, 0]);
    await add();
    const set = (await ed('POST', '/cards/sets', { lang: 'de', source_id: 'tst' })).body.set;
    assert.deepEqual([set.have, set.total], [1, 3]);
    all = await list();
    assert.deepEqual([all.sets.length, all.singles.cards], [1, 0]);
    // in a collected set the search just ticks the card off
    await add({ card: 'tst-004' });
    assert.equal((await cardsOf(set.id))['004'].have, 1);
    // another shelf without the set keeps it as a single card of its own
    const shelf = (await admin('POST', '/shelves', { name: 'Admin privat' })).body;
    await add({ shelf_id: shelf.id || shelf.shelf?.id }, admin);
    assert.equal((await admin('GET', `/cards/singles?shelf_id=${shelf.id || shelf.shelf?.id}`)).body.cards.length, 1);
    assert.equal((await add({ card: 'tst-999' })).status, 404);
    assert.equal((await add({ lang: 'fr' })).status, 404);
    assert.equal((await add({ card: null })).status, 404);
    assert.equal((await add({ language: 'quatsch!' })).status, 400);
});

test('cards: Pokémon names in German and Japanese card names', () => {
    assert.deepEqual(['Team Rockets Lavados-ex', 'Galar-Lavados V', 'Mew-ex', 'Mewtu', 'Professors Forschung'].map(dexOfGerman), [146, 146, 151, 150, null]);
    assert.deepEqual(['ロケット団のファイヤーex', 'ガラル ファイヤーV', 'キャンプファイヤー', 'アローラ ナッシー', 'メガニウム'].map((n) => pokemonOfJapanese(n)?.name ?? null),
        ['Lavados-ex', 'Galar-Lavados V', null, 'Alola-Kokowei', 'Meganie']);
});
