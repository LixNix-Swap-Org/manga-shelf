// The module "Kinoprogramm" (beta): what runs in the cinemas a person chose, as the tab "Im Kino" of "Filme & Serien".
// CineStar (cinestar.js, every cinema of the chain) brings its programme; any other cinema is typed in by hand with its
// showings (visits.js), or comes from a source file the server's owner put into the data folder (extra.js). The source is unofficial and may stop answering. Who chose which cinema is nobody else's business:
// it stays with the account, and neither other accounts nor the log get to see it.
// Off by default; while off, every route here answers 404 MODULE_OFF (core/modules/index.js).
const programs = require('./program');
const visits = require('./visits');

const routes = [
    { method: 'GET', path: '/cinema/cinemas', role: 'auth', handler: programs.listCinemas },
    { method: 'PUT', path: '/cinema/me', role: 'auth', handler: programs.choose },
    { method: 'GET', path: '/cinema/program', role: 'auth', handler: programs.program },
    { method: 'POST', path: '/cinema/own', role: 'auth', handler: visits.createOwn },
    { method: 'PUT', path: '/cinema/own/:id', role: 'auth', handler: visits.updateOwn },
    { method: 'DELETE', path: '/cinema/own/:id', role: 'auth', handler: visits.removeOwn },
    { method: 'GET', path: '/cinema/visits', role: 'auth', handler: visits.listVisits },
    { method: 'POST', path: '/cinema/visits', role: 'auth', handler: visits.createVisit },
    { method: 'PUT', path: '/cinema/visits/:id', role: 'auth', handler: visits.updateVisit },
    { method: 'DELETE', path: '/cinema/visits/:id', role: 'auth', handler: visits.removeVisit }
];

module.exports = { id: 'cinema', name: 'Kinoprogramm', beta: true, defaultOn: false, routes, hooks: { calendarEvents: visits.calendarEvents } };
