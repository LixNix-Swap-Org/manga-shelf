// Shelf invitations and the shelf's view link (migration 64): nobody is put into a shelf unasked, and the view link for
// people without an account shows the shelf read-only and nothing personal; it opens no other door.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

const PW = 'password123';
let ctx;
let admin;
let anna;
let ben;
let gast;
let ids;

test.before(async () => {
    ctx = await startTestServer();
    admin = ctx.client();
    anna = ctx.client();
    ben = ctx.client();
    gast = ctx.client();
    assert.equal((await admin('POST', '/setup', { username: 'admin', password: PW })).status, 200);
    ids = {};
    for (const [name, role, client] of [['anna', 'editor', anna], ['ben', 'editor', ben], ['gast', 'visitor', gast]]) {
        const res = await admin('POST', '/users', { username: name, password: PW, role, ...(role === 'editor' ? { separate_shelf: true } : {}) });
        assert.equal(res.status, 200, JSON.stringify(res.body));
        ids[name] = res.body.user.id;
        assert.equal((await client('POST', '/auth/login', { username: name, password: PW })).status, 200);
    }
});

test.after(async () => { await ctx.close(); });

test.beforeEach(() => require('../middleware/rateLimit').resetRateLimits());

const newShelf = async (client, name) => {
    const res = await client('POST', '/shelves', { name });
    assert.equal(res.status, 201);
    return res.body.id;
};
const shelfIds = async (client) => (await client('GET', '/shelves')).body.shelves.map((s) => s.id);
const invitesOf = async (client) => (await client('GET', '/shelves/invites')).body.invites;

test('an invitation is no membership until it is accepted; then the shelf and its role are there', async () => {
    const shelf = await newShelf(anna, 'Familie');
    const seriesId = (await anna('POST', '/mangas', { title: 'Nur im Regal', shelf_id: shelf })).body.id;

    const invited = await anna('POST', `/shelves/${shelf}/members`, { username: 'ben', role: 'editor' });
    assert.equal(invited.status, 201, JSON.stringify(invited.body));
    assert.equal(invited.body.invited, 'ben');
    assert.deepEqual(invited.body.members.map((m) => m.username), ['anna'], 'ben is not a member yet');
    assert.deepEqual(invited.body.invites.map((i) => [i.username, i.role, i.invited_by]), [['ben', 'editor', 'anna']]);

    // before accepting, ben sees nothing of the shelf
    assert.equal((await shelfIds(ben)).includes(shelf), false);
    assert.equal((await ben('GET', `/mangas/${seriesId}`)).status, 404);
    assert.equal((await ben('GET', `/shelves/${shelf}`)).status, 404);

    const mine = await invitesOf(ben);
    assert.equal(mine.length, 1);
    assert.deepEqual([mine[0].shelf_id, mine[0].shelf_name, mine[0].role, mine[0].invited_by, mine[0].series_count], [shelf, 'Familie', 'editor', 'anna', 1]);
    assert.deepEqual(await invitesOf(anna), [], 'the inviting side has no invitation of its own');

    // nobody else can accept or drop it
    assert.equal((await anna('POST', `/shelves/invites/${mine[0].id}/accept`)).status, 404);
    assert.equal((await gast('DELETE', `/shelves/invites/${mine[0].id}`)).status, 404);
    assert.equal((await admin('DELETE', `/shelves/invites/${mine[0].id}`)).status, 404, 'an admin outside the shelf neither');

    const accepted = await ben('POST', `/shelves/invites/${mine[0].id}/accept`);
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
    assert.deepEqual([accepted.body.shelf.id, accepted.body.shelf.role], [shelf, 'editor']);
    assert.ok((await shelfIds(ben)).includes(shelf));
    assert.equal((await ben('GET', `/mangas/${seriesId}`)).status, 200);
    assert.deepEqual(await invitesOf(ben), []);
    const detail = (await anna('GET', `/shelves/${shelf}`)).body;
    assert.deepEqual([detail.members.map((m) => m.username).sort(), detail.invites], [['anna', 'ben'], []]);
    assert.equal((await ben('POST', `/shelves/invites/${mine[0].id}/accept`)).status, 404, 'an invitation is used once');
});

test('invitation rules: once per person, members and unknown names refused, only a Verwalter invites, read-only accounts as readers', async () => {
    const shelf = await newShelf(anna, 'Regeln');
    assert.equal((await anna('POST', `/shelves/${shelf}/members`, { username: 'ben', role: 'viewer' })).status, 201);
    const again = await anna('POST', `/shelves/${shelf}/members`, { username: 'ben', role: 'editor' });
    assert.deepEqual([again.status, again.body.code], [409, 'SHELF_INVITE_EXISTS']);
    assert.deepEqual([(await anna('POST', `/shelves/${shelf}/members`, { username: 'anna' })).body.code], ['SHELF_MEMBER_EXISTS']);
    assert.equal((await anna('POST', `/shelves/${shelf}/members`, { username: 'niemand' })).status, 404);
    assert.equal((await anna('POST', `/shelves/${shelf}/members`, { username: 'gast', role: 'editor' })).body.code, 'SHELF_ROLE_CAPPED');

    // ben accepts as a reader and still cannot invite anybody
    const invite = (await invitesOf(ben)).find((i) => i.shelf_id === shelf);
    assert.equal((await ben('POST', `/shelves/invites/${invite.id}/accept`)).status, 200);
    assert.equal((await ben('POST', `/shelves/${shelf}/members`, { username: 'gast' })).status, 403);
    assert.equal((await ben('GET', `/shelves/${shelf}`)).body.invites.length, 0, 'a reader does not see the open invitations');

    // a visitor account joins as reader
    assert.equal((await anna('POST', `/shelves/${shelf}/members`, { username: 'gast', role: 'viewer' })).status, 201);
    const forGast = (await invitesOf(gast)).find((i) => i.shelf_id === shelf);
    assert.equal(forGast.role, 'viewer');
    assert.equal((await gast('POST', `/shelves/invites/${forGast.id}/accept`)).status, 200);
    assert.equal((await gast('GET', '/shelves')).body.shelves.find((s) => s.id === shelf).role, 'viewer');
});

test('declining, taking back and deleting the shelf remove the invitation', async () => {
    const shelf = await newShelf(anna, 'Weg damit');
    await anna('POST', `/shelves/${shelf}/members`, { username: 'ben', role: 'viewer' });
    let invite = (await invitesOf(ben)).find((i) => i.shelf_id === shelf);
    assert.equal((await ben('DELETE', `/shelves/invites/${invite.id}`)).status, 200);
    assert.equal((await shelfIds(ben)).includes(shelf), false);
    assert.deepEqual((await anna('GET', `/shelves/${shelf}`)).body.invites, []);

    await anna('POST', `/shelves/${shelf}/members`, { username: 'ben', role: 'viewer' });
    invite = (await invitesOf(ben)).find((i) => i.shelf_id === shelf);
    assert.equal((await anna('DELETE', `/shelves/invites/${invite.id}`)).status, 200, 'the Verwalter takes it back');
    assert.equal((await invitesOf(ben)).some((i) => i.shelf_id === shelf), false);
    assert.equal((await ben('POST', `/shelves/invites/${invite.id}/accept`)).status, 404);

    await anna('POST', `/shelves/${shelf}/members`, { username: 'ben', role: 'viewer' });
    assert.equal((await anna('DELETE', `/shelves/${shelf}`)).status, 200);
    assert.equal((await invitesOf(ben)).some((i) => i.shelf_id === shelf), false, 'the invitation goes with the shelf');
});

test('an invitation counts only while its sender is still a Verwalter of the shelf', async () => {
    const shelf = await newShelf(anna, 'Abgesetzt');
    // ben joins as a second Verwalter and invites gast
    await anna('POST', `/shelves/${shelf}/members`, { username: 'ben', role: 'owner' });
    const forBen = (await invitesOf(ben)).find((i) => i.shelf_id === shelf);
    assert.equal((await ben('POST', `/shelves/invites/${forBen.id}/accept`)).status, 200);
    assert.equal((await ben('POST', `/shelves/${shelf}/members`, { username: 'gast', role: 'viewer' })).status, 201);
    const planted = (await invitesOf(gast)).find((i) => i.shelf_id === shelf);
    assert.ok(planted);

    // anna makes ben an editor: his invitation is void, nobody sees it and it cannot be accepted
    assert.equal((await anna('PUT', `/shelves/${shelf}/members/${ids.ben}`, { role: 'editor' })).status, 200);
    assert.equal((await invitesOf(gast)).some((i) => i.shelf_id === shelf), false, 'not offered to gast any more');
    assert.deepEqual((await anna('GET', `/shelves/${shelf}`)).body.invites, [], 'not listed for the Verwalter');
    assert.equal((await gast('POST', `/shelves/invites/${planted.id}/accept`)).status, 404);
    assert.equal((await shelfIds(gast)).includes(shelf), false);

    // anna can invite gast herself; that invitation counts
    assert.equal((await anna('POST', `/shelves/${shelf}/members`, { username: 'gast', role: 'viewer' })).status, 201, 'the void one is no conflict');
    assert.equal((await invitesOf(gast)).filter((i) => i.shelf_id === shelf).length, 1);
    assert.equal((await anna('DELETE', `/shelves/invites/${(await invitesOf(gast)).find((i) => i.shelf_id === shelf).id}`)).status, 200);

    // a Verwalter taken out of the shelf: what he sent before goes with him
    assert.equal((await anna('PUT', `/shelves/${shelf}/members/${ids.ben}`, { role: 'owner' })).status, 200);
    assert.equal((await ben('POST', `/shelves/${shelf}/members`, { username: 'gast', role: 'viewer' })).status, 201);
    const second = (await invitesOf(gast)).find((i) => i.shelf_id === shelf);
    assert.equal((await anna('DELETE', `/shelves/${shelf}/members/${ids.ben}`)).status, 200);
    assert.equal((await gast('POST', `/shelves/invites/${second.id}/accept`)).status, 404);
    assert.equal((await shelfIds(gast)).includes(shelf), false);
});

// ----- view link

const pageUrl = (token, q) => `${ctx.base}/shelves/shared?token=${encodeURIComponent(token)}${q ? `&q=${encodeURIComponent(q)}` : ''}`;
const tokenOf = (state) => new URL(state.url).searchParams.get('token');

async function sharedSetup() {
    const shelf = await newShelf(anna, 'Zum Zeigen');
    const series = async (title, extra = {}) => (await anna('POST', '/mangas', { title, shelf_id: shelf, publisher: 'Carlsen', author: 'Autorin', total_volumes: 3, ...extra })).body.id;
    const shown = await series('Frieren <b>Spezial</b>', { status: 'Laufend' });
    await anna('POST', '/volumes', { manga_id: shown, volume_number: '1', status: 'Vorhanden', price: 12.34, notes: 'GEHEIME NOTIZ', condition: 'Gut' });
    await anna('POST', '/volumes', { manga_id: shown, volume_number: '2', status: 'Vorbestellt', price: 9.99 });
    await anna('POST', '/volumes', { manga_id: shown, volume_number: '3', status: 'Fehlt' });
    const other = await series('Berserk');
    await anna('POST', '/volumes', { manga_id: other, volume_number: '1', status: 'Vorhanden' });
    const wished = await series('Nur gewünscht');
    assert.equal((await anna('PUT', `/mangas/${wished}/wish`, { priority: 3 })).status, 200);
    return { shelf, shown, other, wished };
}

test('the view link: only a Verwalter makes it; it shows the shelf without anything personal', async () => {
    const { shelf } = await sharedSetup();
    await anna('POST', `/shelves/${shelf}/members`, { username: 'ben', role: 'editor' });
    const inv = (await invitesOf(ben)).find((i) => i.shelf_id === shelf);
    await ben('POST', `/shelves/invites/${inv.id}/accept`);
    assert.equal((await ben('POST', `/shelves/${shelf}/share-link`)).status, 403, 'an editor of the shelf is no Verwalter');
    assert.equal((await gast('POST', `/shelves/${shelf}/share-link`)).status, 404, 'outside the shelf it does not exist');
    assert.equal((await ctx.client()('POST', `/shelves/${shelf}/share-link`)).status, 401);

    assert.equal((await anna('GET', `/shelves/${shelf}/share-link`)).body.active, false);
    // only a plain id names the shelf (Gemini audit BUG-03: parseInt read "4abc" as 4)
    for (const bad of [`${shelf}abc`, `${shelf}.0`, `0${shelf}x`, '0']) {
        assert.equal((await anna('GET', `/shelves/${bad}/share-link`)).status, 404, bad);
        assert.equal((await anna('POST', `/shelves/${bad}/share-link`)).status, 404, bad);
        assert.equal((await anna('DELETE', `/shelves/${bad}/share-link`)).status, 404, bad);
    }
    const made = await anna('POST', `/shelves/${shelf}/share-link`);
    assert.equal(made.status, 200);
    assert.match(made.body.path, /^\/api\/shelves\/shared\?token=[A-Za-z0-9_-]{43}$/);
    assert.equal((await anna('GET', `/shelves/${shelf}/share-link`)).body.url, made.body.url, 'the link can be shown again');

    const res = await fetch(pageUrl(tokenOf(made.body)));
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/html/);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
    const html = await res.text();
    assert.match(html, /Regal „Zum Zeigen“/);
    assert.match(html, /Frieren &lt;b&gt;Spezial&lt;\/b&gt;/, 'titles are escaped');
    assert.match(html, /Berserk/);
    assert.match(html, /1 von 3/);
    assert.match(html, /Band 1<\/span><span class="have">vorhanden/);
    assert.match(html, /Band 2<\/span><span class="ordered">bestellt/);
    assert.match(html, /Band 3<\/span><span class="missing">fehlt/);
    assert.match(html, /2 Reihen · 2 Bände/);
    assert.doesNotMatch(html, /Nur gewünscht/, 'a wished series without an owned volume is the wishlist, not shown');
    for (const secret of ['12,34', '12.34', '9,99', 'GEHEIME NOTIZ', 'Gut', 'anna', 'ben', 'gelesen', 'Wunsch']) {
        assert.equal(html.includes(secret), false, `the page must not show "${secret}"`);
    }

    const found = await (await fetch(pageUrl(tokenOf(made.body), 'berS'))).text();
    assert.match(found, /Berserk/);
    assert.doesNotMatch(found, /Frieren/);
    assert.match(await (await fetch(pageUrl(tokenOf(made.body), '100%_'))).text(), /Keine Reihe passt/);
});

test('the view link changes nothing and opens no other door', async () => {
    const { shelf, shown } = await sharedSetup();
    const made = (await anna('POST', `/shelves/${shelf}/share-link`)).body;
    const token = tokenOf(made);
    const html = await (await fetch(pageUrl(token))).text();
    assert.doesNotMatch(html, /<script/i, 'no script on the page');
    assert.doesNotMatch(html, /method="post"/i, 'no form that writes');
    assert.match(html, /<form method="get" action="\/api\/shelves\/shared"/);

    // the shared address itself only answers GET
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
        const res = await fetch(pageUrl(token), { method, headers: { 'Content-Type': 'application/json' }, body: '{}' });
        assert.ok([401, 404, 405].includes(res.status), `${method} → ${res.status}`);
    }
    // the token is no session: not as a bearer token, not as a query parameter, not as a cookie
    const tries = [
        ['GET', `/mangas/${shown}`], ['PUT', `/mangas/${shown}`], ['DELETE', `/mangas/${shown}`], ['GET', '/mangas'], ['GET', `/shelves/${shelf}`],
        ['POST', '/volumes'], ['POST', `/shelves/${shelf}/members`], ['POST', `/shelves/${shelf}/share-link`], ['GET', '/offline-snapshot']
    ];
    for (const [method, path] of tries) {
        for (const init of [
            { headers: { Authorization: `Bearer ${token}` } },
            { headers: { Cookie: `token=${token}` } },
            {}
        ]) {
            const url = `${ctx.base}${path}${path.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;
            const res = await fetch(url, { method, ...init, headers: { 'Content-Type': 'application/json', ...init.headers }, ...(method === 'GET' ? {} : { body: JSON.stringify({ title: 'Geändert', manga_id: shown, volume_number: '9', username: 'gast' }) }) });
            assert.equal(res.status, 401, `${method} ${path} with ${JSON.stringify(init.headers || 'query')} → ${res.status}`);
        }
    }
    assert.equal((await anna('GET', `/mangas/${shown}`)).body.title, 'Frieren <b>Spezial</b>', 'nothing changed');
    assert.equal((await anna('GET', `/mangas/${shown}`)).body.volumes.length, 3);
});

test('a new link stops the old one, stopping ends it, and a token of another kind never opens a shelf', async () => {
    const { shelf } = await sharedSetup();
    const first = tokenOf((await anna('POST', `/shelves/${shelf}/share-link`)).body);
    const second = tokenOf((await anna('POST', `/shelves/${shelf}/share-link`)).body);
    assert.equal((await fetch(pageUrl(first))).status, 404);
    assert.equal((await fetch(pageUrl(second))).status, 200);
    const wish = tokenOf((await anna('POST', '/wishlist/share-token')).body);
    assert.equal((await fetch(pageUrl(wish))).status, 404, 'a wishlist token is no shelf link');
    for (const bad of ['', 'kurz', 'x'.repeat(200), `${second}'`]) assert.equal((await fetch(pageUrl(bad))).status, 404, bad);

    const stopped = await anna('DELETE', `/shelves/${shelf}/share-link`);
    assert.deepEqual([stopped.status, stopped.body.removed], [200, 1]);
    const gone = await fetch(pageUrl(second));
    assert.equal(gone.status, 404);
    assert.match(await gone.text(), /Dieser Link gilt nicht mehr/);
    assert.equal((await anna('GET', `/shelves/${shelf}/share-link`)).body.active, false);
});
