// The module "Karten" (beta): trading cards by set. Pokémon sets in German and Japanese come from TCGdex with a price per
// card (tcgdex.js, store.js); own sets and own cards hold any other game. A card can be entered without its set (singles.js).
// Copies per shelf and person with variant, language, condition, count, price paid, grade and own value (copies.js, values.js).
// Off by default; while off, every route here answers 404 MODULE_OFF and the nightly price run (cardPrices) pauses.
const sets = require('./sets');
const copies = require('./copies');
const own = require('./own');
const search = require('./search');
const singles = require('./singles');

const routes = [
    { method: 'GET', path: '/cards/sets', role: 'auth', handler: sets.list },
    { method: 'POST', path: '/cards/sets', role: 'editor', handler: sets.create },
    { method: 'GET', path: '/cards/sets/:id', role: 'auth', handler: sets.one },
    { method: 'PUT', path: '/cards/sets/:id', role: 'editor', handler: sets.update },
    { method: 'DELETE', path: '/cards/sets/:id', role: 'editor', handler: sets.remove },
    { method: 'POST', path: '/cards/sets/:id/prices', role: 'auth', handler: sets.prices },
    { method: 'GET', path: '/cards/singles', role: 'auth', handler: singles.list },
    { method: 'POST', path: '/cards/singles', role: 'editor', handler: singles.create },
    { method: 'GET', path: '/cards/catalog', role: 'auth', handler: sets.catalog },
    { method: 'GET', path: '/cards/search', role: 'auth', handler: search.local },
    { method: 'GET', path: '/cards/online', role: 'auth', handler: search.online },
    { method: 'POST', path: '/cards/copies', role: 'editor', handler: copies.addMany },
    { method: 'POST', path: '/cards/copies/take', role: 'editor', handler: copies.take },
    { method: 'PUT', path: '/cards/copies/:id', role: 'editor', handler: copies.update },
    { method: 'DELETE', path: '/cards/copies/:id', role: 'editor', handler: copies.remove },
    { method: 'POST', path: '/cards/own', role: 'editor', handler: own.create },
    { method: 'PUT', path: '/cards/own/:id', role: 'editor', handler: own.update },
    { method: 'DELETE', path: '/cards/own/:id', role: 'editor', handler: own.remove },
    { method: 'GET', path: '/cards/:id', role: 'auth', handler: copies.card },
    { method: 'POST', path: '/cards/:id/copies', role: 'editor', handler: copies.create }
];

// a member's copies go with them when they leave a shelf, and come back with the undo
const hooks = { memberLeft: copies.memberLeft, memberBack: copies.memberBack };

module.exports = { id: 'cards', name: 'Karten', beta: true, defaultOn: false, routes, hooks, jobs: ['cardPrices'] };
