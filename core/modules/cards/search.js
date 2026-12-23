// Search of the module "Karten":
//   GET /cards/search  ?q=, ?shelf_id=: { cards } in the sets of the shelves, by name (also the German one of a Japanese card)
//                      or number ("25", "006/165")
//   GET /cards/online  ?q=: { hits } in the whole card database, German and Japanese: a Pokémon found in one language brings
//                      its cards of the other one along, whose numbers differ
const access = require('../../lib/access');
const { badRequest } = require('../../errors');
const { qstr } = require('../../lib/query');
const tcgdex = require('./tcgdex');
const sets = require('./sets');
const { dexOfGerman, pokemonOfJapanese } = require('./dexNames');

const MAX_LOCAL = 120;
const MAX_ONLINE = 80;
const NUMBER = /^([A-Za-z]{0,4}\d{1,4}[a-z]?)(?:\s*\/\s*([A-Za-z]{0,4}\d{1,4}))?$/;
const JAPANESE = /[\u3040-\u30ff\u3400-\u9fff]/;

const plain = (number) => String(number || '').toLowerCase().replace(/^([a-z]*)0+(?=\d)/, '$1');

function readQuery(raw) {
    const q = (qstr(raw) || '').trim().slice(0, 80);
    if (!q) throw badRequest('Bitte einen Namen oder eine Nummer eingeben');
    const number = NUMBER.exec(q);
    return { q, number: number ? { card: plain(number[1]), of: number[2] ? Number(number[2].replace(/\D/g, '')) : null } : null };
}

const fold = (text) => String(text || '').toLowerCase();

function local(ctx, { query }) {
    const { q, number } = readQuery(query.q);
    const shelfIds = access.requestedShelfIds(ctx, qstr(query.shelf_id));
    const rows = new Map(sets.setRows(ctx, shelfIds).map((s) => [s.id, s]));
    if (!rows.size) return { body: { cards: [] } };
    const own = access.inShelves('c.shelf_id', shelfIds);
    const wanted = fold(q);
    const hits = ctx.db.prepare(`SELECT c.* FROM cards c WHERE c.set_id IN (${[...rows.keys()].map(() => '?').join(',')}) AND (c.shelf_id IS NULL OR ${own.sql}) ORDER BY c.position, c.id`)
        .all(...rows.keys(), ...own.params)
        .filter((c) => (number
            ? plain(c.number) === number.card && (number.of === null || rows.get(c.set_id).official === number.of)
            : fold(c.name).includes(wanted) || fold(c.name_de).includes(wanted)))
        .slice(0, MAX_LOCAL);
    const ids = new Set(hits.map((c) => c.id));
    const copies = sets.groupBy(sets.copiesOf(ctx, shelfIds, null).filter((c) => ids.has(c.card_id)), (c) => c.card_id);
    return {
        body: {
            cards: hits.map((c) => {
                const s = rows.get(c.set_id);
                return { ...sets.shapeCard(c, copies.get(c.id) || []), set: { id: s.id, name: s.name, official: s.official, lang: s.lang, loose: s.source === 'own' && s.source_id === sets.LOOSE_SOURCE_ID } };
            })
        }
    };
}

async function byNumber(ctx, number) {
    const out = [];
    for (const lang of tcgdex.LANGS) {
        const fitting = new Set((await tcgdex.sets(ctx, lang)).filter((s) => s.official === number.of).map((s) => s.id));
        if (!fitting.size) continue;
        const found = await tcgdex.cards(ctx, lang, `localId=${encodeURIComponent(number.card)}`);
        out.push(...found.filter((c) => fitting.has(c.set) && plain(c.number) === number.card).map((c) => ({ ...c, lang })));
    }
    return out;
}

async function online(ctx, { query }) {
    const { q, number } = readQuery(query.q);
    if (number && number.of === null) throw badRequest('Für die Suche nach einer Nummer bitte beide Zahlen angeben, z. B. 006/165', 'CARD_NUMBER');
    if (!number && q.length < 2) throw badRequest('Bitte mindestens zwei Zeichen eingeben');
    if (ctx.limit) await ctx.limit('lookup');
    let hits;
    try {
        if (number) hits = await byNumber(ctx, number);
        else if (JAPANESE.test(q)) hits = (await tcgdex.cards(ctx, 'ja', `name=${encodeURIComponent(q)}`)).map((c) => ({ ...c, lang: 'ja' }));
        else hits = (await tcgdex.cards(ctx, 'de', `name=${encodeURIComponent(q)}`)).map((c) => ({ ...c, lang: 'de' }));
        // the Pokémon of the hits in the other language, as long as they agree on one
        const dexes = new Set(hits.slice(0, MAX_ONLINE).map((c) => (c.lang === 'ja' ? pokemonOfJapanese(c.name)?.dex : dexOfGerman(c.name))).filter(Boolean));
        const dex = number || !dexes.size ? [...dexes][0] : dexOfGerman(q) || pokemonOfJapanese(q)?.dex;
        if (dex) {
            const seen = new Set(hits.map((c) => `${c.lang}:${c.id}`));
            const langs = number ? tcgdex.LANGS : [JAPANESE.test(q) ? 'de' : 'ja'];
            for (const lang of langs) {
                const more = await tcgdex.cards(ctx, lang, `dexId=eq:${dex}`);
                hits.push(...more.filter((c) => !seen.has(`${lang}:${c.id}`)).map((c) => ({ ...c, lang, related: true })));
            }
        }
    } catch (_) {
        throw sets.unavailable();
    }
    const names = {};
    const here = {};
    const followed = sets.setRows(ctx, access.requestedShelfIds(ctx, qstr(query.shelf_id)));
    for (const lang of tcgdex.LANGS) {
        const all = await tcgdex.sets(ctx, lang).catch(() => []);
        names[lang] = new Map(all.map((s, i) => [s.id, { ...s, order: i }]));
        here[lang] = new Map(followed.filter((s) => s.lang === lang && s.source === 'tcgdex').map((s) => [s.source_id, s.id]));
    }
    const listed = hits.filter((c) => names[c.lang].has(c.set))
        .sort((a, b) => Boolean(a.related) - Boolean(b.related) || (a.lang === b.lang ? names[a.lang].get(a.set).order - names[b.lang].get(b.set).order : a.lang < b.lang ? -1 : 1));
    return {
        body: {
            total: listed.length,
            hits: listed.slice(0, MAX_ONLINE).map((c) => {
                const s = names[c.lang].get(c.set);
                const pokemon = c.lang === 'ja' ? pokemonOfJapanese(c.name) : null;
                return {
                    source_id: c.id, lang: c.lang, number: c.number, name: c.name, name_de: pokemon ? pokemon.name : null, image: tcgdex.imageUrls(c.image)?.small || null,
                    related: Boolean(c.related), set: { source_id: s.id, name: s.name, official: s.official, set_id: here[c.lang].get(s.id) ?? null }
                };
            })
        }
    };
}

module.exports = { local, online };
