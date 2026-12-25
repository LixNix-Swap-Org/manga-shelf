// The module "Brettspiele" (beta): the board games of a shelf with players, time, age, owner, expansions and lending
// (games.js), the plays with points and winners (plays.js) and lent games in the core's reminders (loans.js). "Was spielen
// wir heute?" is worked out in the frontend from GET /boardgames. Everything is typed in by hand: bgg_id, bgdb_slug and ean
// are there for a later online search, which only fills what is still empty.
// Off by default; while off, every route here answers 404 MODULE_OFF (core/modules/index.js).
const games = require('./games');
const plays = require('./plays');
const loans = require('./loans');

const routes = [
    { method: 'GET', path: '/boardgames', role: 'auth', handler: games.list },
    { method: 'POST', path: '/boardgames', role: 'editor', handler: games.create },
    { method: 'PUT', path: '/boardgames/plays/:id', role: 'editor', handler: plays.update },
    { method: 'DELETE', path: '/boardgames/plays/:id', role: 'editor', handler: plays.remove },
    { method: 'GET', path: '/boardgames/:id', role: 'auth', handler: games.one },
    { method: 'PUT', path: '/boardgames/:id', role: 'editor', handler: games.update },
    { method: 'DELETE', path: '/boardgames/:id', role: 'editor', handler: games.remove },
    { method: 'POST', path: '/boardgames/:id/plays', role: 'editor', handler: plays.create }
];

const hooks = { todoLent: loans.todoLent, overdueLoans: loans.overdueLoans, lentCopies: loans.lentCopies, memberLeft: loans.memberLeft, memberBack: loans.memberBack };

module.exports = { id: 'boardgames', name: 'Brettspiele', beta: true, defaultOn: false, routes, hooks };
