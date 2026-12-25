// The module "Filme & Serien" (beta): a collection of films and TV shows per shelf (digital, 4K UHD, Blu-ray, DVD),
// franchises, "Heute Abend", rewatching, "Abgebrochen bei", recap notes, OMDb ratings and "Film-Termine". Films and
// shows are animes rows of kind movie/tv, so their list, progress and ratings stay the shared /anime/* engine.
// Off by default; while off, every route here answers 404 MODULE_OFF (core/modules/index.js).
const copies = require('./copies');
const franchises = require('./franchises');
const watch = require('./watch');
const info = require('./info');
const loans = require('./loans');

const routes = [
    { method: 'GET', path: '/films/copies', role: 'auth', handler: copies.list },
    { method: 'POST', path: '/films/copies', role: 'editor', handler: copies.create },
    { method: 'PUT', path: '/films/copies/:id', role: 'editor', handler: copies.update },
    { method: 'DELETE', path: '/films/copies/:id', role: 'editor', handler: copies.remove },
    { method: 'GET', path: '/films/export.csv', role: 'auth', handler: copies.exportCsv },
    { method: 'GET', path: '/films/franchises', role: 'auth', handler: franchises.list },
    { method: 'POST', path: '/films/franchises', role: 'editor', handler: franchises.create },
    { method: 'PUT', path: '/films/franchises/:id', role: 'editor', handler: franchises.update },
    { method: 'DELETE', path: '/films/franchises/:id', role: 'editor', handler: franchises.remove },
    { method: 'POST', path: '/films/tonight', role: 'auth', handler: watch.tonight },
    { method: 'GET', path: '/films/releases', role: 'auth', handler: info.releases },
    { method: 'GET', path: '/films/entries/:id', role: 'auth', handler: watch.entry },
    { method: 'GET', path: '/films/entries/:id/ratings', role: 'auth', handler: info.ratings },
    { method: 'POST', path: '/films/entries/:id/rewatch', role: 'editor', handler: watch.rewatch },
    { method: 'PUT', path: '/films/entries/:id/dropped', role: 'editor', handler: watch.dropped },
    { method: 'POST', path: '/films/entries/:id/recaps', role: 'editor', handler: watch.addRecap },
    { method: 'PUT', path: '/films/recaps/:id', role: 'editor', handler: watch.updateRecap },
    { method: 'DELETE', path: '/films/recaps/:id', role: 'editor', handler: watch.removeRecap }
];

// lent discs in "Zu erledigen" and the overdue-loan push; a member's copies go with them when they leave a shelf
// and a block in the statistics; related: films and shows of a series for "Dazu gehört"; lentCopies: the discs in "Verliehen & ausgeliehen"; the CSV export of the copies is GET /films/export.csv
const hooks = { todoLent: loans.todoLent, overdueLoans: loans.overdueLoans, memberLeft: loans.memberLeft, memberBack: loans.memberBack, stats: copies.stats, lentCopies: loans.lentCopies, entryUse: loans.entryUse, related: copies.related };

module.exports = { id: 'films', name: 'Filme & Serien', beta: true, defaultOn: false, kinds: ['movie', 'tv'], routes, hooks };
