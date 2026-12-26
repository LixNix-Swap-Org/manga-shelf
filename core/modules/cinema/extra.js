// Cinemas from the source files of the server's owner (<DATA_DIR>/cinema-sources/*.js, services/cinemaSources.js, handed in
// as ctx.config.cinemaSources). A file brings the cinemas it knows and their programme:
//   module.exports = {
//       id: 'beispiel',                                       // a-z, 0-9, "-"; the first part of its cinema keys
//       cinemas: [{ id: 1, name: 'Kino Beispiel', city: 'Beispielstadt' }],
//       async program({ cinema, today, fetch, userAgent }) {  // cinema: one of the above, today: "YYYY-MM-DD"
//           return [{ title, genre, fsk, minutes, poster, shows: [{ id, at: 'YYYY-MM-DDTHH:MM', tags: ['OmU', '3D'], url }] }];
//       }
//   };
// What it answers is checked here field by field; anything else is dropped.
const { SourceError } = require('../../anime/request');
const { timeoutSignal } = require('../../lib/signals');
const { TAGS, msOf, parseUrl } = require('./tools');

const TIMEOUT_MS = 20000;
const SOURCE_ID = /^[a-z][a-z0-9-]{1,30}$/;
const RESERVED = ['cinestar', 'own'];

const text = (value, max = 200) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const count = (value, max) => (Number.isInteger(value) && value >= 0 && value <= max ? value : null);
const secureUrl = (value) => {
    const url = typeof value === 'string' && value.length <= 1000 ? parseUrl(value) : null;
    return url && url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
};

/** Why a loaded file is no source, or null. */
function sourceProblem(source) {
    if (!source || typeof source !== 'object') return 'module.exports fehlt';
    if (!SOURCE_ID.test(String(source.id || '')) || RESERVED.includes(source.id)) return 'id fehlt oder ist ungültig';
    if (typeof source.program !== 'function') return 'program() fehlt';
    if (!Array.isArray(source.cinemas) || !source.cinemas.length || source.cinemas.some((c) => !c || count(c.id, 999999) === null || !text(c.name))) return 'cinemas fehlt oder ist ungültig';
    return null;
}

const sourcesOf = (ctx) => (ctx.config && ctx.config.cinemaSources) || [];

/** [{ key, name, city }] of every source file. */
const cinemas = (ctx) => sourcesOf(ctx).flatMap((source) => source.cinemas.map((c) => ({ key: `${source.id}:${c.id}`, name: text(c.name, 80), city: text(c.city, 80) })));

function checkedFilm(film, key) {
    const title = film && text(film.title);
    if (!title) return null;
    const shows = (Array.isArray(film.shows) ? film.shows : [])
        .filter((s) => s && /^[A-Za-z0-9]{1,40}$/.test(String(s.id)) && Number.isFinite(msOf(String(s.at))))
        .map((s) => ({ id: `${key}:${s.id}`, at: s.at, tags: TAGS.filter((tag) => Array.isArray(s.tags) && s.tags.includes(tag)), url: secureUrl(s.url) }));
    return shows.length ? { title, genre: text(film.genre, 80), fsk: count(film.fsk, 18), minutes: count(film.minutes, 1000), poster: secureUrl(film.poster), shows } : null;
}

/** The films of one cinema in the shape of cinestar.js program(). */
async function program(ctx, cinema, today) {
    const [sourceId, id] = cinema.key.split(':');
    const source = sourcesOf(ctx).find((s) => s.id === sourceId);
    if (!source) throw new SourceError('bad', `${sourceId}: Quelldatei fehlt`);
    const answer = await source.program({
        cinema: source.cinemas.find((c) => c.id === Number(id)),
        today,
        fetch: (url, init = {}) => ctx.http.fetch(url, { signal: timeoutSignal(TIMEOUT_MS), ...init }),
        userAgent: `MangaShelf/${(ctx.config && ctx.config.appVersion) || 'dev'}`
    });
    if (!Array.isArray(answer)) throw new SourceError('bad', `${sourceId}: ungültige Antwort (kein Programm)`);
    return answer.map((film) => checkedFilm(film, cinema.key)).filter(Boolean);
}

module.exports = { cinemas, program, sourceProblem };
