// The one list of the core endpoints (paths below /api): the server mounts it into Express, the apps call it via dispatch().
// Row: { method, path, role, handler(ctx, input) -> { status?, body, headers? }, parse?, conditional?, limit? }
// role: public | auth | editor (not visitor/guest) | admin; conditional: ETag/304 for reads; limit: per-account budget.
const mangas = require('./handlers/mangas');
const snapshot = require('./handlers/snapshot');
const volumes = require('./handlers/volumes');
const owners = require('./handlers/owners');
const copies = require('./handlers/copies');
const scans = require('./handlers/scans');
const reads = require('./handlers/reads');
const chapters = require('./handlers/chapters');
const wishlist = require('./handlers/wishlist');
const stats = require('./handlers/stats');
const settings = require('./handlers/settings');
const shopping = require('./handlers/shopping');
const radar = require('./handlers/radar');
const todoHandler = require('./handlers/todo');
const activityHandler = require('./handlers/activity');
const savedFilters = require('./handlers/savedFilters');
const mangaPassion = require('./handlers/mangaPassion');
const lookup = require('./handlers/lookup');
const csv = require('./handlers/csv');
const anime = require('./handlers/anime');
const animeExtras = require('./handlers/animeExtras');
const watch = require('./handlers/watch');
const trash = require('./handlers/trash');
const publishers = require('./handlers/publishers');
const cleanup = require('./handlers/cleanup');
const shelves = require('./handlers/shelves');
const sharedShelf = require('./handlers/sharedShelf');
const newVolumesNotice = require('./handlers/newVolumesNotice');
const newSeasons = require('./anime/newSeasons');
const copy = require('./handlers/copy');
const modules = require('./modules');
const { guidesHandler } = require('./sources/guides');
const { listVolumeSearch } = require('./snapshot');
const { HttpError, AUTH_TEXTS, notFound } = require('./errors');
const access = require('./lib/access');
const { qstr } = require('./lib/query');

const routes = [
    { method: 'GET', path: '/mangas', role: 'auth', conditional: true, handler: mangas.list },
    { method: 'POST', path: '/mangas', role: 'editor', handler: mangas.create },
    // before /mangas/:id; the list leaves the search text out, the dashboard loads it on demand
    { method: 'GET', path: '/mangas/volume-search', role: 'auth', conditional: true, handler: (ctx, { query }) => ({ body: listVolumeSearch(ctx, access.requestedShelfIds(ctx, qstr(query.shelf_id))) }) },
    // also before /mangas/:id: a series from another shelf of the caller (catalog stage c2, core/handlers/copy.js)
    { method: 'GET', path: '/mangas/copy-candidates', role: 'editor', handler: copy.candidates },
    { method: 'POST', path: '/mangas/copy', role: 'editor', handler: copy.copySeries },
    { method: 'GET', path: '/mangas/:id', role: 'auth', conditional: true, handler: mangas.detail },
    // the 30 MB copy never lands in the HTTP cache; the client sends If-None-Match by hand
    { method: 'GET', path: '/offline-snapshot', role: 'auth', conditional: { cacheControl: 'private, no-store' }, handler: snapshot.offlineSnapshot },
    { method: 'PUT', path: '/mangas/:id', role: 'editor', handler: mangas.update },
    { method: 'POST', path: '/mangas/:id/catalog-reset', role: 'editor', handler: mangas.catalogReset },
    { method: 'DELETE', path: '/mangas/:id', role: 'editor', handler: mangas.remove },
    { method: 'POST', path: '/mangas/:id/editions', role: 'editor', handler: mangas.createEdition },
    { method: 'PUT', path: '/mangas/:id/work', role: 'editor', handler: mangas.linkWork },
    { method: 'GET', path: '/mangas/:id/volume-sources', role: 'editor', handler: copy.volumeSources },
    { method: 'POST', path: '/mangas/:id/volumes/copy', role: 'editor', handler: copy.copyVolumes },
    // the caller's own chapter of a webtoon; viewer rights in the shelf are enough, like reading marks
    { method: 'PUT', path: '/mangas/:id/chapters', role: 'editor', handler: chapters.setChapters },
    { method: 'PUT', path: '/mangas/:id/wish', role: 'editor', handler: wishlist.setOwnWish },
    // family and friends without an account: the token (POST /wishlist/share-token in routes/system.js) is the credential
    { method: 'GET', path: '/wishlist/shared', role: 'public', handler: wishlist.sharedWishlist },
    { method: 'GET', path: '/mangas/:id/shelf-move', role: 'editor', handler: shelves.movePreview },
    { method: 'PUT', path: '/mangas/:id/shelf', role: 'editor', handler: shelves.moveManga },
    { method: 'GET', path: '/users/directory', role: 'editor', handler: shelves.directory },
    { method: 'GET', path: '/shelves', role: 'auth', handler: shelves.list },
    { method: 'POST', path: '/shelves', role: 'editor', handler: shelves.create },
    // admins: shelves they are no member of (name, Verwalter, counts; no content)
    { method: 'GET', path: '/shelves/others', role: 'admin', handler: shelves.others },
    // invitations into a shelf (migration 64): the invited person accepts or declines, a Verwalter can take one back
    { method: 'GET', path: '/shelves/invites', role: 'auth', handler: shelves.myInvites },
    { method: 'POST', path: '/shelves/invites/:id/accept', role: 'auth', handler: shelves.acceptInvite },
    { method: 'DELETE', path: '/shelves/invites/:id', role: 'auth', handler: shelves.dropInvite },
    // people without an account: the shelf's view link (POST /shelves/:id/share-link in routes/system.js) is the credential
    { method: 'GET', path: '/shelves/shared', role: 'public', handler: sharedShelf.sharedShelf },
    { method: 'GET', path: '/shelves/:id', role: 'auth', handler: shelves.detail },
    { method: 'PUT', path: '/shelves/:id', role: 'editor', handler: shelves.update },
    { method: 'DELETE', path: '/shelves/:id', role: 'editor', handler: shelves.remove },
    { method: 'POST', path: '/shelves/:id/members', role: 'editor', handler: shelves.addMember },
    { method: 'PUT', path: '/shelves/:id/members/:userId', role: 'editor', handler: shelves.setMemberRole },
    { method: 'DELETE', path: '/shelves/:id/members/:userId', role: 'auth', handler: shelves.removeMember },
    // takes back a removal from a shelf (or leaving it) or a move of a series, with the copies that went
    { method: 'POST', path: '/shelves/undo', role: 'auth', handler: shelves.undo },
    { method: 'GET', path: '/mangas/:id/gaps', role: 'auth', handler: mangaPassion.gaps },
    { method: 'POST', path: '/mangas/:id/sync-edition', role: 'editor', handler: mangaPassion.syncEdition },
    { method: 'POST', path: '/mangas/:id/batch-import-gaps', role: 'editor', handler: mangaPassion.batchImportGaps },
    { method: 'POST', path: '/mangas/:id/autofill-volumes', role: 'editor', handler: mangaPassion.autofillVolumes },

    { method: 'POST', path: '/volumes', role: 'editor', handler: volumes.create },
    { method: 'POST', path: '/volumes/batch', role: 'editor', handler: volumes.createBatch },
    { method: 'POST', path: '/volumes/bulk', role: 'editor', handler: volumes.bulk },
    { method: 'POST', path: '/scans/commit', role: 'editor', handler: scans.commit },
    { method: 'PUT', path: '/volumes/:id', role: 'editor', handler: volumes.update },
    // "Nicht kaufen" / "Doch kaufen" on the shopping list (volumes.buy_choice, migration 71)
    { method: 'PUT', path: '/volumes/:id/buy-choice', role: 'editor', handler: volumes.setBuyChoice },
    { method: 'POST', path: '/volumes/:id/catalog-reset', role: 'editor', handler: volumes.catalogReset },
    { method: 'DELETE', path: '/volumes/:id', role: 'editor', handler: volumes.remove },
    { method: 'POST', path: '/volumes/:id/owners', role: 'editor', handler: owners.toggleOwner },
    { method: 'POST', path: '/volumes/:id/copies', role: 'editor', handler: copies.addCopy },
    { method: 'PUT', path: '/volumes/:id/copies/:copyId', role: 'editor', handler: copies.updateCopy },
    { method: 'DELETE', path: '/volumes/:id/copies/:copyId', role: 'editor', handler: copies.removeCopy },
    { method: 'GET', path: '/copies/lent', role: 'auth', handler: copies.lentCopies },
    { method: 'GET', path: '/lend/recent', role: 'auth', handler: copies.recentBorrowers },
    { method: 'POST', path: '/volumes/:id/read', role: 'editor', handler: reads.toggleRead },
    { method: 'POST', path: '/volumes/batch-read', role: 'editor', handler: reads.batchRead },
    { method: 'GET', path: '/volumes/lookup', role: 'editor', limit: 'lookup', handler: mangaPassion.volumeLookup },

    // the anime block of /stats follows the anime list
    { method: 'GET', path: '/stats', role: 'auth', conditional: { scopes: ['collection', 'anime'] }, handler: stats.stats },
    { method: 'PUT', path: '/stats/settings', role: 'admin', handler: (ctx, input) => stats.clearStartDate(ctx, input) || settings.updateSettings(ctx, input) },
    { method: 'GET', path: '/users/:id/stats', role: 'auth', handler: reads.userStats },
    { method: 'GET', path: '/stats/reading', role: 'auth', handler: stats.reading },
    { method: 'GET', path: '/stats/year', role: 'auth', handler: stats.yearReview },

    { method: 'GET', path: '/tags', role: 'auth', handler: mangas.tags },
    { method: 'GET', path: '/trash', role: 'auth', handler: trash.list },
    { method: 'POST', path: '/trash/:id/restore', role: 'editor', handler: trash.restore },
    { method: 'DELETE', path: '/trash/:id', role: 'editor', handler: trash.remove },
    { method: 'DELETE', path: '/trash', role: 'admin', handler: trash.empty },
    { method: 'GET', path: '/publishers', role: 'auth', handler: publishers.list },
    { method: 'POST', path: '/publishers/merge', role: 'admin', handler: publishers.merge },
    { method: 'DELETE', path: '/publishers/aliases/:alias', role: 'admin', handler: publishers.removeAlias },
    { method: 'GET', path: '/maintenance/quality', role: 'auth', handler: cleanup.quality },
    { method: 'POST', path: '/maintenance/fix', role: 'editor', handler: cleanup.fix },

    { method: 'GET', path: '/shopping-list', role: 'auth', conditional: true, handler: shopping.shoppingList },
    { method: 'GET', path: '/release-radar', role: 'auth', conditional: true, handler: radar.releaseRadar },
    // the start page notice about volumes the daily check added or switched to "Fehlt" (core/mangaPassion/newVolumes.js)
    { method: 'GET', path: '/new-volumes/notice', role: 'auth', handler: newVolumesNotice.notice },
    { method: 'POST', path: '/new-volumes/notice/seen', role: 'auth', handler: newVolumesNotice.markSeen },
    { method: 'GET', path: '/dashboard-summary', role: 'auth', conditional: true, handler: radar.dashboardSummary },
    { method: 'GET', path: '/todo', role: 'auth', handler: todoHandler.todo },
    { method: 'GET', path: '/activity', role: 'auth', handler: activityHandler.activity },
    { method: 'GET', path: '/saved-filters', role: 'auth', handler: savedFilters.list },
    { method: 'POST', path: '/saved-filters', role: 'auth', handler: savedFilters.add },
    { method: 'DELETE', path: '/saved-filters/:id', role: 'auth', handler: savedFilters.remove },
    { method: 'GET', path: '/release-radar/changes', role: 'auth', handler: radar.dateChanges },
    // calendar apps send no session: the per-user feed token in the query is the credential
    { method: 'GET', path: '/radar/feed.ics', role: 'public', handler: radar.calendarFeed },
    { method: 'GET', path: '/manga-passion/releases', role: 'auth', handler: mangaPassion.monthlyReleases },
    { method: 'POST', path: '/manga-passion/import', role: 'editor', handler: mangaPassion.importRelease },
    { method: 'GET', path: '/manga-passion/editions', role: 'auth', limit: 'lookup', handler: mangaPassion.editions },

    { method: 'GET', path: '/lookup/manga', role: 'auth', limit: 'lookup', handler: lookup.lookupManga },
    { method: 'POST', path: '/upload-remote', role: 'editor', limit: 'remoteImage', handler: lookup.uploadRemote },
    { method: 'GET', path: '/lookup/isbn', role: 'auth', handler: lookup.lookupIsbn },

    { method: 'GET', path: '/export/csv', role: 'auth', handler: csv.exportCsv },
    { method: 'POST', path: '/import/csv', role: 'editor', handler: csv.importCsv },

    // calendar apps send no session: the anime feed token (POST /anime/feed-token in routes/system.js) is the credential
    { method: 'GET', path: '/anime/feed.ics', role: 'public', handler: animeExtras.calendarFeed },
    { method: 'GET', path: '/anime/history', role: 'auth', handler: animeExtras.history },
    { method: 'GET', path: '/anime/discover/season', role: 'auth', limit: 'lookup', handler: animeExtras.discoverSeason },
    { method: 'GET', path: '/anime/discover/recommendations', role: 'auth', limit: 'lookup', handler: animeExtras.discoverRecommendations },
    { method: 'GET', path: '/anime/search', role: 'auth', limit: 'lookup', handler: anime.search },
    { method: 'GET', path: '/anime/sources', role: 'auth', handler: anime.sources },
    { method: 'GET', path: '/anime', role: 'auth', handler: anime.list },
    // new seasons of anime the caller watched (core/anime/newSeasons.js): the notice of the anime tab and closing it
    { method: 'GET', path: '/anime/new-seasons', role: 'auth', handler: newSeasons.notice },
    { method: 'POST', path: '/anime/new-seasons/seen', role: 'auth', handler: newSeasons.markSeen },
    { method: 'POST', path: '/anime', role: 'editor', handler: anime.create },
    // before /anime/:id; the page fetch inside counts against 'lookup' only when it happens
    { method: 'POST', path: '/anime/resolve-link', role: 'editor', handler: anime.resolveLink },
    // results the app read from the user's streaming history on the device; never cookies or tokens
    { method: 'POST', path: '/anime/watch-sync', role: 'editor', handler: watch.sync },
    { method: 'POST', path: '/anime/watch-sync/undo', role: 'editor', handler: watch.undo },
    { method: 'GET', path: '/anime/sync', role: 'editor', handler: anime.syncState },
    { method: 'PUT', path: '/anime/sync', role: 'editor', handler: anime.syncUpdate },
    { method: 'POST', path: '/anime/sync/run', role: 'editor', handler: anime.syncRun },
    { method: 'GET', path: '/anime/:id', role: 'auth', handler: anime.detail },
    { method: 'GET', path: '/anime/:id/ratings', role: 'auth', handler: anime.ratings },
    { method: 'PUT', path: '/anime/:id', role: 'editor', handler: anime.update },
    { method: 'DELETE', path: '/anime/:id', role: 'editor', handler: anime.remove },
    { method: 'PUT', path: '/anime/:id/progress', role: 'editor', handler: anime.updateProgress },
    { method: 'POST', path: '/anime/:id/watched', role: 'editor', handler: anime.markWatched },
    { method: 'DELETE', path: '/anime/:id/progress', role: 'editor', handler: anime.removeProgress },
    { method: 'POST', path: '/anime/:id/refresh', role: 'editor', handler: anime.refresh },
    { method: 'GET', path: '/anime/:id/season-suggestion', role: 'editor', limit: 'lookup', handler: anime.seasonSuggestion },
    { method: 'GET', path: '/anime/:id/season-chain', role: 'auth', limit: 'lookup', handler: anime.seasonChainLive },
    { method: 'GET', path: '/mangas/:id/adaptations', role: 'auth', limit: 'lookup', handler: anime.adaptations },
    { method: 'GET', path: '/export/anime.csv', role: 'auth', handler: anime.exportCsv },
    { method: 'GET', path: '/sources/guides', role: 'auth', handler: guidesHandler },

    // built-in modules ("Bereiche", core/modules): their switches, then the routes of every module (404 while it is off)
    ...modules.routes,
    ...modules.moduleRoutes()
];

// Shelf access in front of the handlers: a series or volume of a shelf the caller does not belong to answers 404, a
// viewer who writes gets 403. Lists filter by shelf inside their handlers; bodies with several ids check them there.
const GUARDS = [
    { re: /^\/mangas\/(\d+)\/chapters$/, check: (ctx, input, row, id) => access.mangaAccess(ctx, id, 'viewer') },
    { re: /^\/mangas\/(\d+)\/wish$/, check: (ctx, input, row, id) => access.mangaAccess(ctx, id, 'viewer') },
    { re: /^\/mangas\/(?!volume-search$)(\d+)(\/|$)/, check: (ctx, input, row, id) => access.mangaAccess(ctx, id, row.method === 'GET' ? 'viewer' : 'editor') },
    { re: /^\/volumes\/(\d+)\/read$/, check: (ctx, input, row, id) => access.volumeAccess(ctx, id, 'viewer') },
    { re: /^\/volumes\/(\d+)(\/|$)/, check: (ctx, input, row, id) => access.volumeAccess(ctx, id, 'editor') }
];

for (const row of routes) {
    const guard = GUARDS.find(g => g.re.test(row.path.replace(/:id/g, '1')));
    const bodyManga = row.method === 'POST' && (row.path === '/volumes' || row.path === '/volumes/batch');
    if (!guard && !bodyManga) continue;
    const handler = row.handler;
    row.handler = (ctx, input) => {
        if (guard) {
            // "1x" or "+1" would skip the check and still reach a handler that parses it to 1
            if (input.params.id !== undefined) {
                if (!/^\d+$/.test(String(input.params.id))) throw notFound(row.path.startsWith('/volumes') ? 'Band' : 'Manga');
                guard.check(ctx, input, row, input.params.id);
            }
        } else if (input.body && input.body.manga_id !== undefined && access.parseId(input.body.manga_id)) {
            // the handlers parse manga_id with the same parseId and check the series again themselves
            access.mangaAccess(ctx, access.parseId(input.body.manga_id), 'editor');
        }
        return handler(ctx, input);
    };
}

const defaultParse = ({ params, query, body }) => ({ params: params || {}, query: query || {}, body: body || {} });

const ROLES = ['public', 'auth', 'editor', 'admin'];

/** null when `user` may call a row of `role`, else the HttpError the server's auth middleware answers with. */
function roleError(role, user) {
    if (role === 'public') return null;
    if (!user) return new HttpError(401, AUTH_TEXTS.AUTH_REQUIRED, 'AUTH_REQUIRED');
    if (role === 'admin' && user.role !== 'admin') return new HttpError(403, AUTH_TEXTS.FORBIDDEN, 'FORBIDDEN');
    if (role === 'editor' && (user.role === 'visitor' || user.role === 'guest')) return new HttpError(403, AUTH_TEXTS.READ_ONLY, 'READ_ONLY');
    return null;
}

const compiled = routes.map(row => {
    const names = [];
    const pattern = row.path.replace(/:([A-Za-z_]+)/g, (_, name) => {
        names.push(name);
        return '([^/]+)';
    });
    return { row, names, re: new RegExp(`^${pattern}/?$`, 'i') };
});

/** The row and path parameters for a request below /api ("/mangas/7"), or null. */
function matchRoute(method, path) {
    const m = String(method).toUpperCase();
    const wanted = m === 'HEAD' ? 'GET' : m;
    for (const { row, names, re } of compiled) {
        if (row.method !== wanted) continue;
        const hit = re.exec(path);
        if (!hit) continue;
        const params = {};
        names.forEach((name, i) => { params[name] = decodeURIComponent(hit[i + 1]); });
        return { row, params };
    }
    return null;
}

/** Query string ("?a=1&a=2") as Express' simple parser reads it: repeated keys become arrays. */
function parseQuery(search) {
    const query = {};
    for (const [key, value] of new URLSearchParams(String(search || '').replace(/^\?/, ''))) {
        if (!Object.prototype.hasOwnProperty.call(query, key)) query[key] = value;
        else query[key] = [].concat(query[key], value);
    }
    return query;
}

/**
 * In-process call of a core endpoint with the caller in ctx.user: { method, url: '/mangas/7?x=1', body }.
 * Resolves with { status, body, headers }; rejects with an HttpError (404 for an unknown path, 401/403 by role).
 */
async function dispatch(ctx, { method, url, body }) {
    const [path, search = ''] = String(url).split('?');
    const match = matchRoute(method, path);
    if (!match) throw new HttpError(404, 'Nicht gefunden', 'NOT_FOUND');
    const denied = roleError(match.row.role, ctx.user);
    if (denied) throw denied;
    if (match.row.limit) await ctx.limit(match.row.limit);
    const input = (match.row.parse || defaultParse)({ params: match.params, query: parseQuery(search), body: body ?? {} });
    const result = await match.row.handler(ctx, input);
    return { status: result.status || 200, body: result.body, headers: result.headers || {} };
}

module.exports = { routes, ROLES, roleError, defaultParse, matchRoute, parseQuery, dispatch };
