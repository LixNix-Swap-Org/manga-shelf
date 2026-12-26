// CineStar for the module "Kinoprogramm": the JSON behind their own app, without a key and without any promise that it
// stays. One list of all their cinemas, one programme per cinema.
const { requestJson, SourceError } = require('../../anime/request');
const { parseUrl } = require('./tools');

const BASE = 'https://www.cinestar.de';
const LABEL = 'CineStar';
const TIMEOUT_MS = 12000;
// "2027-01-02 20:15 CET": the clock of the cinema, whatever the zone name says
const DATETIME = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})\b/;

const get = async (ctx, path) => (await requestJson(ctx, `${BASE}/api/cinema/${path}?appVersion=1.5.3`, {
    headers: { Accept: 'application/json', 'User-Agent': `MangaShelf/${(ctx.config && ctx.config.appVersion) || 'dev'}` }
}, { label: LABEL, timeoutMs: TIMEOUT_MS })).json;

const text = (value) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');

/** An https address of one of the hosts, else null. */
function safeUrl(value, hosts) {
    const url = typeof value === 'string' ? parseUrl(value) : null;
    return url && url.protocol === 'https:' && hosts.some((h) => url.hostname === h || url.hostname.endsWith(`.${h}`)) ? url.href : null;
}

/** [{ key, name, city, ticket }] of every CineStar cinema; `ticket` is the address of a showing with its number left open. */
async function cinemas(ctx) {
    const list = await get(ctx, '');
    const out = (Array.isArray(list) ? list : []).filter((c) => c && Number.isInteger(c.id) && text(c.name)).map((c) => ({
        key: `cinestar:${c.id}`,
        name: text(c.name),
        city: text(c.city),
        ticket: safeUrl(c.ticketingLink, ['cinestar.de', 'filmpalast.net'])
    }));
    if (!out.length) throw new SourceError('bad', `${LABEL}: ungültige Antwort (keine Kinos)`);
    return out;
}

function tagsOf(attributes) {
    const have = new Set((Array.isArray(attributes) ? attributes : Object.values(attributes || {})).map((a) => String(a).toUpperCase()));
    const has = (...names) => names.some((n) => have.has(n));
    const version = has('AUDIO_OMU', 'OMU') ? 'OmU' : has('AUDIO_OMEU', 'OMEU') ? 'OmeU' : has('AUDIO_OV', 'OV') ? 'OV' : null;
    return [version, has('3D') ? '3D' : null].filter(Boolean);
}

/** The buy page of a showing: only the open number of their own address is filled in. */
function ticketUrl(cinema, systemId) {
    if (!cinema.ticket || !/^[A-Za-z0-9_-]{1,40}$/.test(String(systemId || ''))) return null;
    return cinema.ticket.includes('%SYSTEM_SESSION_ID%') ? cinema.ticket.replace('%SYSTEM_SESSION_ID%', String(systemId)) : cinema.ticket;
}

/** [{ title, genre, fsk, minutes, poster, shows: [{ id, at, tags, url }] }] */
async function program(ctx, cinema) {
    const id = Number(cinema.key.split(':')[1]);
    const list = await get(ctx, `${id}/show/`);
    if (!Array.isArray(list)) throw new SourceError('bad', `${LABEL}: ungültige Antwort (kein Programm)`);
    return list.filter((film) => film && text(film.title)).map((film) => {
        const shows = [];
        let fsk = null;
        for (const show of Array.isArray(film.showtimes) ? film.showtimes : []) {
            const when = show && DATETIME.exec(String(show.datetime || ''));
            if (!when || !Number.isInteger(show.id)) continue;
            if (Number.isInteger(show.fsk)) fsk = show.fsk;
            shows.push({ id: `${cinema.key}:${show.id}`, at: `${when[1]}T${when[2]}`, tags: tagsOf(show.attributes), url: ticketUrl(cinema, show.systemId) });
        }
        return { title: text(film.title), genre: film._type === 'event' ? '' : text(film.subtitle), fsk, minutes: null, poster: safeUrl(film.poster, ['cinestar.de']), shows };
    }).filter((film) => film.shows.length);
}

module.exports = { cinemas, program, tagsOf, ticketUrl };
