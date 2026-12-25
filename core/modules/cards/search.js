// Search of the module "Karten" (both name the shelves that collect a set, `set.shelf_ids`):
//   GET /cards/search  ?q=, ?shelf_id=: { cards } in the sets and among the single cards of the shelves, those somebody has
//                      first, by name (also the German one of a Japanese card) or number ("25", "006/165")
//   GET /cards/online  ?q=: { total, counts, hits } in the whole card database, German and Japanese: a Pokémon found in one
//                      language brings its cards of the other one along, whose numbers differ. `have` and `card_id` tell what
//                      is entered already, `set.set_id` that the set is collected
const access = require('../../lib/access');
const { badRequest, HttpError } = require('../../errors');
const { qstr } = require('../../lib/query');
const tcgdex = require('./tcgdex');
const sets = require('./sets');
const { dexOfGerman, germanName, pokemonOfJapanese } = require('./dexNames');

const MAX_LOCAL = 120;
const MAX_ONLINE = 80; // per language, so the longer German list does not crowd out the Japanese one
const NUMBER = /^([A-Za-z]{0,4}\d{1,4}[a-z]?)(?:\s*\/\s*([A-Za-z]{0,4}\d{1,4}))?$/;
const JAPANESE = /[\u3040-\u30ff\u3400-\u9fff]/;

const plain = (number) => String(number || '').toLowerCase().replace(/^([a-z]*)0+(?=\d)/, '$1');

function readQuery(raw) {
    const q = (qstr(raw) || '').trim().slice(0, 80);
    if (!q) throw badRequest('Bitte einen Namen oder eine Nummer eingeben');
    const number = NUMBER.exec(q);
    if (!number) return { q, number: null };
    const card = plain(number[1]);
    // "TG01/TG30", "RC5/RC25": the total is that of the gallery, which the card database mostly counts in with its set
    return { q, number: { card, prefix: /^[a-z]*/.exec(card)[0], of: number[2] ? Number(number[2].replace(/\D/g, '')) : null } };
}

const fold = (text) => String(text || '').toLowerCase();

function local(ctx, { query }) {
    const { q, number } = readQuery(query.q);
    const shelfIds = access.requestedShelfIds(ctx, qstr(query.shelf_id));
    const rows = new Map(sets.setRows(ctx, shelfIds).map((s) => [s.id, s]));
    if (!rows.size) return { body: { cards: [] } };
    const own = access.inShelves('c.shelf_id', shelfIds);
    const copies = sets.groupBy(sets.copiesOf(ctx, shelfIds, null), (c) => c.card_id);
    const followers = sets.followersOf(ctx, shelfIds);
    const wanted = fold(q);
    const hits = ctx.db.prepare(`SELECT c.* FROM cards c WHERE c.set_id IN (${[...rows.keys()].map(() => '?').join(',')}) AND (c.shelf_id IS NULL OR ${own.sql}) ORDER BY c.position, c.id`)
        .all(...rows.keys(), ...own.params)
        .filter((c) => (number
            ? plain(c.number) === number.card && (number.of === null || number.prefix || rows.get(c.set_id).official === number.of)
            : fold(c.name).includes(wanted) || fold(c.name_de).includes(wanted)))
        // of a set nobody collects only what somebody has
        .filter((c) => rows.get(c.set_id).followed || copies.has(c.id))
        .sort((a, b) => copies.has(b.id) - copies.has(a.id))
        .slice(0, MAX_LOCAL);
    return {
        body: {
            cards: hits.map((c) => {
                const s = rows.get(c.set_id);
                return {
                    ...sets.shapeCard(c, copies.get(c.id) || []), source_id: c.source_id,
                    set: { id: s.id, name: s.name, official: s.official, lang: s.lang, loose: s.source === 'own' && s.source_id === sets.LOOSE_SOURCE_ID, shelf_ids: followers.get(s.id) || [] }
                };
            })
        }
    };
}

async function byNumber(ctx, number, cards) {
    const out = [];
    for (const lang of tcgdex.LANGS) {
        const fitting = new Set((await tcgdex.sets(ctx, lang)).filter((s) => s.official === number.of).map((s) => s.id));
        if (!fitting.size && !number.prefix) continue;
        // the source looks for a part of the number, so "TG" finds TG01 however many zeros were typed
        const found = (await cards(lang, `localId=${encodeURIComponent(number.prefix || number.card)}`)).filter((c) => plain(c.number) === number.card);
        const exact = found.filter((c) => fitting.has(c.set));
        out.push(...(exact.length || !number.prefix ? exact : found).map((c) => ({ ...c, lang })));
    }
    return out;
}

async function online(ctx, { query }) {
    const { q, number } = readQuery(query.q);
    if (number && number.of === null) throw badRequest('Für die Suche nach einer Nummer bitte beide Zahlen angeben, z. B. 006/165', 'CARD_NUMBER');
    if (!number && q.length < 2) throw badRequest('Bitte mindestens zwei Zeichen eingeben');
    // only what TCGdex is really asked for counts against the limit, once per search
    let counted = false;
    const cards = async (lang, filter) => {
        if (!counted && ctx.limit && !tcgdex.cachedCards(ctx, lang, filter)) {
            counted = true;
            await ctx.limit('lookup');
        }
        return tcgdex.cards(ctx, lang, filter);
    };
    let hits;
    try {
        if (number) hits = await byNumber(ctx, number, cards);
        else if (JAPANESE.test(q)) hits = (await cards('ja', `name=${encodeURIComponent(q)}`)).map((c) => ({ ...c, lang: 'ja' }));
        else hits = (await cards('de', `name=${encodeURIComponent(q)}`)).map((c) => ({ ...c, lang: 'de' }));
        // the Pokémon of the hits in the other language, as long as it is clear which one is meant: the name typed, else the
        // only one whose name holds what was typed ("lavado"); a number has to name the same one in every set
        const dexes = new Set(hits.slice(0, MAX_ONLINE).map((c) => (c.lang === 'ja' ? pokemonOfJapanese(c.name)?.dex : dexOfGerman(c.name))).filter(Boolean));
        const named = number ? null : dexOfGerman(q) || pokemonOfJapanese(q)?.dex;
        const meant = number || JAPANESE.test(q) ? [...dexes] : [...dexes].filter((d) => fold(germanName(d)).includes(fold(q)));
        const dex = dexes.size ? named || (meant.length === 1 ? meant[0] : null) : null;
        if (dex) {
            const seen = new Set(hits.map((c) => `${c.lang}:${c.id}`));
            const langs = number ? tcgdex.LANGS : [JAPANESE.test(q) ? 'de' : 'ja'];
            for (const lang of langs) {
                const more = await cards(lang, `dexId=eq:${dex}`);
                hits.push(...more.filter((c) => !seen.has(`${lang}:${c.id}`)).map((c) => ({ ...c, lang, related: true })));
            }
        }
    } catch (err) {
        if (err instanceof HttpError) throw err;
        throw sets.unavailable();
    }
    const names = {};
    const here = {};
    const shelfIds = access.requestedShelfIds(ctx, qstr(query.shelf_id));
    const followed = sets.followedSets(ctx, shelfIds);
    const followers = sets.followersOf(ctx, shelfIds);
    const scope = access.inShelves('k.shelf_id', shelfIds);
    const owned = new Map(ctx.db.prepare(`SELECT s.lang, c.source_id, c.id, sum(k.count) AS have FROM card_copies k JOIN cards c ON c.id = k.card_id JOIN card_sets s ON s.id = c.set_id
        WHERE s.source = 'tcgdex' AND c.source_id IS NOT NULL AND ${scope.sql} GROUP BY c.id`).all(...scope.params).map((r) => [`${r.lang}:${r.source_id}`, r]));
    for (const lang of tcgdex.LANGS) {
        const all = await tcgdex.sets(ctx, lang).catch(() => []);
        names[lang] = new Map(all.map((s, i) => [s.id, { ...s, order: i }]));
        here[lang] = new Map(followed.filter((s) => s.lang === lang && s.source === 'tcgdex').map((s) => [s.source_id, s.id]));
    }
    const listed = hits.filter((c) => names[c.lang].has(c.set))
        .sort((a, b) => Boolean(a.related) - Boolean(b.related) || (a.lang === b.lang ? names[a.lang].get(a.set).order - names[b.lang].get(b.set).order : a.lang < b.lang ? -1 : 1));
    const shown = {};
    return {
        body: {
            total: listed.length,
            counts: Object.fromEntries(tcgdex.LANGS.map((lang) => [lang, listed.filter((c) => c.lang === lang).length])),
            hits: listed.filter((c) => (shown[c.lang] = (shown[c.lang] || 0) + 1) <= MAX_ONLINE).map((c) => {
                const s = names[c.lang].get(c.set);
                const pokemon = c.lang === 'ja' ? pokemonOfJapanese(c.name) : null;
                const setId = here[c.lang].get(s.id) ?? null;
                const mine = owned.get(`${c.lang}:${c.id}`);
                return {
                    source_id: c.id, lang: c.lang, number: c.number, name: c.name, name_de: pokemon ? pokemon.name : null, image: tcgdex.imageUrls(c.image)?.small || null,
                    related: Boolean(c.related), card_id: mine ? mine.id : null, have: mine ? mine.have : 0,
                    set: { source_id: s.id, name: s.name, official: s.official, set_id: setId, shelf_ids: followers.get(setId) || [] }
                };
            })
        }
    };
}

module.exports = { local, online };
