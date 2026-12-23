// The module "Dazu gehört" (beta): what else there is to a manga series on its page. It keeps no data of its own: the
// modules that have entries of the series' work answer their hook `related` (core/modules/index.js), so a module that is
// off or hidden adds nothing. The links are those of the anime list (core/lib/animeLinks.js); this page only reads them.
//   GET /related/mangas/:id   { items: [{ module, id, kind, title, …, my_status, my_episodes, copies? }] }
// Off by default; while off, the route answers 404 MODULE_OFF.
const access = require('../../lib/access');
const { animesOfSeries } = require('../../lib/animeLinks');

function ofSeries(ctx, { params }) {
    access.mangaAccess(ctx, params.id);
    const animeIds = animesOfSeries(ctx, access.parseId(params.id));
    const answers = animeIds.length ? require('../index').runHook(ctx, 'related', [{ animeIds }]) : [];
    return { body: { items: answers.flatMap(({ id, value }) => value.map((item) => ({ module: id, ...item }))) } };
}

const routes = [{ method: 'GET', path: '/related/mangas/:id', role: 'auth', handler: ofSeries }];

module.exports = { id: 'related', name: 'Dazu gehört', beta: true, defaultOn: false, routes };
