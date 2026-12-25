// TCGdex (api.tcgdex.net, no key): sets and cards of the Pokémon TCG in German and Japanese with the Cardmarket price of
// each card in euro. It names no rate limit and asks for considerate use, so a set is loaded once and kept, and prices
// come one card at a time through a shared pause (nextTurn). The digital sets of "Pokémon TCG Pocket" are left out.
const { requestJson } = require('../../anime/request');
const cache = require('../../anime/cache');

const BASE = 'https://api.tcgdex.net/v2';
const LANGS = ['de', 'ja'];
const POCKET_SERIES = 'tcgp';
const POCKET_SET = /^(P-[AB]|[AB]\d+[a-z]?)$/;
// 15 ids of the Japanese list all carry the name and size of another set (triplet beat): nobody could pick the right one
const BROKEN_JA_SET = /^CS/;
const DAY_MS = 24 * 60 * 60 * 1000;
const LIST_TIMEOUT_MS = 20000;

const pace = { pauseMs: 450 };
let nextAt = 0;

/** Waits for the next free slot of the price requests (about two per second, whoever asks). */
async function nextTurn() {
    const now = Date.now();
    const at = Math.max(now, nextAt);
    nextAt = at + pace.pauseMs;
    if (at > now) await new Promise((resolve) => setTimeout(resolve, at - now));
}

const get = async (ctx, path, timeoutMs) => (await requestJson(ctx, `${BASE}/${path}`, { headers: { Accept: 'application/json' } }, { label: 'TCGdex', timeoutMs })).json;

const usable = (lang, id) => typeof id === 'string' && !(lang === 'de' && POCKET_SET.test(id)) && !(lang === 'ja' && BROKEN_JA_SET.test(id));
const count = (value) => (Number.isInteger(value) && value > 0 ? value : null);

/** Every set of a language, newest first: [{ id, name, official, total }]; cached for a day, a stale list when offline. */
async function sets(ctx, lang) {
    const key = `tcgdex:sets:${lang}`;
    const hit = cache.read(ctx, key);
    if (hit) return hit.value;
    let json;
    try {
        json = await get(ctx, `${lang}/sets?sort:field=releaseDate&sort:order=DESC`, LIST_TIMEOUT_MS);
    } catch (err) {
        const old = cache.read(ctx, key, { allowStale: true });
        if (old) return old.value;
        throw err;
    }
    const list = (Array.isArray(json) ? json : []).filter((s) => s && usable(lang, s.id) && s.name)
        .map((s) => ({ id: s.id, name: String(s.name), official: count(s.cardCount?.official), total: count(s.cardCount?.total) }));
    cache.write(ctx, key, list, DAY_MS);
    return list;
}

/** One set with its card list, or null for an unknown one and for a set of the Pocket app. */
async function set(ctx, lang, id) {
    if (!usable(lang, id)) return null;
    let json;
    try {
        json = await get(ctx, `${lang}/sets/${encodeURIComponent(id)}`, LIST_TIMEOUT_MS);
    } catch (err) {
        if (err.kind === 'notfound') return null;
        throw err;
    }
    if (!json || json.serie?.id === POCKET_SERIES) return null;
    return json;
}

/** The images of the English set with the same id, by card id; {} when it cannot be loaded (they are only a stand-in). */
async function englishImages(ctx, id) {
    try {
        const json = await get(ctx, `en/sets/${encodeURIComponent(id)}`, LIST_TIMEOUT_MS);
        return Object.fromEntries((json?.cards || []).filter((c) => c && c.image).map((c) => [c.id, c.image]));
    } catch (_) {
        return {};
    }
}

/** One card with price and variants; null when TCGdex no longer knows it. */
async function card(ctx, lang, id) {
    try {
        return await get(ctx, `${lang}/cards/${encodeURIComponent(id)}`);
    } catch (err) {
        if (err.kind === 'notfound') return null;
        throw err;
    }
}

const cardsKey = (lang, filter) => `tcgdex:cards:${lang}:${filter}`;
/** The answer of `cards` that is still fresh, or null. */
const cachedCards = (ctx, lang, filter) => cache.read(ctx, cardsKey(lang, filter))?.value || null;

/** Cards of a language by a filter ("name=lavados", "dexId=eq:146"): [{ id, set, number, name, image }], without Pocket; cached for an hour. */
async function cards(ctx, lang, filter) {
    const known = cachedCards(ctx, lang, filter);
    if (known) return known;
    const json = await get(ctx, `${lang}/cards?${filter}`, LIST_TIMEOUT_MS);
    const list = (Array.isArray(json) ? json : []).map((c) => {
        const id = String(c?.id || '');
        const number = String(c?.localId ?? '');
        const setId = number && id.endsWith(`-${number}`) ? id.slice(0, -number.length - 1) : id.slice(0, id.lastIndexOf('-'));
        return { id, set: setId, number, name: String(c?.name || ''), image: c?.image || null };
    }).filter((c) => c.id && c.set && c.name && usable(lang, c.set));
    // the search asks while somebody types, so an answer serves an hour
    cache.write(ctx, cardsKey(lang, filter), list, cache.TTL.search);
    return list;
}

const IMAGE_BASE = /^https:\/\/assets\.tcgdex\.net\/[A-Za-z0-9./_-]+$/;
/** The two sizes of an image TCGdex names without an ending; null for anything that is no TCGdex image. */
const imageUrls = (base) => (typeof base === 'string' && IMAGE_BASE.test(base) ? { small: `${base}/low.webp`, large: `${base}/high.webp` } : null);

module.exports = { LANGS, sets, set, englishImages, card, cards, cachedCards, imageUrls, nextTurn, pace };
