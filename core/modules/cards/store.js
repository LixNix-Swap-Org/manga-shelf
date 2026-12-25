// What the module "Karten" keeps of TCGdex: a set with its cards is stored once (importSet), a card's details and price
// follow one by one (refreshPrices): while somebody looks at the set, and once a night (services/scheduler.js cardPrices).
const tcgdex = require('./tcgdex');
const { pokemonOfJapanese, germanName, dexOfGerman } = require('./dexNames');
const { defaultVariant } = require('./values');

const HOUR_MS = 60 * 60 * 1000;
// a card somebody has: every night; a missing one: once a week
const OWNED_AGE_MS = 20 * HOUR_MS;
const MISSING_AGE_MS = 7 * 24 * HOUR_MS;

const nowIso = (ctx) => new Date(ctx.now()).toISOString();
const text = (value, max = 200) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null);
const euro = (value) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value * 100) / 100 : null);

/** Whether a card is one of the extra cards behind the regular numbers of its set (207/165, TG01/196). */
function isExtra(number, official) {
    if (!official) return false;
    return !/^\d+$/.test(String(number)) || Number(number) > official;
}

/** Stores a TCGdex set with its card list (or completes the stored one); answers the id of the card_sets row, or null. */
async function importSet(ctx, lang, sourceId) {
    const found = await tcgdex.set(ctx, lang, sourceId);
    if (!found || !text(found.name)) return null;
    const list = (Array.isArray(found.cards) ? found.cards : []).filter((c) => c && typeof c.id === 'string' && text(c.name));
    const english = lang === 'de' && list.some((c) => !c.image) ? await tcgdex.englishImages(ctx, sourceId) : {};
    const official = Number.isInteger(found.cardCount?.official) && found.cardCount.official > 0 ? found.cardCount.official : null;
    // a set whose numbers are all of the "extra" kind has no regular ones to set them apart from
    const extras = list.some((c) => !isExtra(c.localId, official));
    const now = nowIso(ctx);
    return ctx.db.transaction(() => {
        const fields = [text(found.name), text(found.serie?.name), text(found.releaseDate, 10), official, tcgdex.imageUrls(found.logo) ? `${found.logo}.webp` : null];
        let row = ctx.db.prepare("SELECT id FROM card_sets WHERE source = 'tcgdex' AND lang = ? AND source_id = ?").get(lang, sourceId);
        if (row) {
            ctx.db.prepare('UPDATE card_sets SET name = ?, series = ?, release_date = ?, official = ?, logo = ? WHERE id = ?').run(...fields, row.id);
        } else {
            const info = ctx.db.prepare(`INSERT INTO card_sets (name, series, release_date, official, logo, source, game, lang, source_id, created_at)
                VALUES (?, ?, ?, ?, ?, 'tcgdex', 'Pokémon', ?, ?, ?)`).run(...fields, lang, sourceId, now);
            row = { id: Number(info.lastInsertRowid) };
        }
        const insert = ctx.db.prepare(`INSERT INTO cards (set_id, source_id, number, position, extra, name, name_de, dex_id, image, image_large, image_lang, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (set_id, source_id) WHERE source_id IS NOT NULL DO UPDATE SET number = excluded.number, position = excluded.position, extra = excluded.extra, name = excluded.name,
                image = CASE WHEN excluded.image IS NOT NULL AND (cards.image IS NULL OR cards.image_lang = 'en') THEN excluded.image ELSE cards.image END,
                image_large = CASE WHEN excluded.image IS NOT NULL AND (cards.image IS NULL OR cards.image_lang = 'en') THEN excluded.image_large ELSE cards.image_large END,
                image_lang = CASE WHEN excluded.image IS NOT NULL AND (cards.image IS NULL OR cards.image_lang = 'en') THEN excluded.image_lang ELSE cards.image_lang END`);
        list.forEach((c, i) => {
            const own = tcgdex.imageUrls(c.image);
            const image = own || tcgdex.imageUrls(english[c.id]);
            const pokemon = lang === 'ja' ? pokemonOfJapanese(c.name) : null;
            insert.run(row.id, c.id, String(c.localId ?? ''), i + 1, extras && isExtra(c.localId, official) ? 1 : 0, text(c.name), pokemon ? pokemon.name : null,
                pokemon ? pokemon.dex : dexOfGerman(c.name), image ? image.small : null, image ? image.large : null, image ? (own ? lang : 'en') : null, now);
        });
        return row.id;
    });
}

/** The columns one TCGdex card answer fills. */
function detailColumns(card, lang, stored) {
    const market = card.pricing && card.pricing.cardmarket;
    const given = card.variants && typeof card.variants === 'object' ? card.variants : null;
    const variants = given ? ['normal', 'holo', 'reverse'].filter((v) => given[v] === true).concat(given.firstEdition === true ? ['first'] : []) : [];
    const out = {
        rarity: card.rarity && card.rarity !== 'None' ? text(card.rarity) : null,
        illustrator: text(card.illustrator),
        variants: variants.length ? JSON.stringify(variants) : null
    };
    const dex = Array.isArray(card.dexId) && Number.isInteger(card.dexId[0]) ? card.dexId[0] : null;
    if (lang === 'ja') {
        // the card itself knows its Pokémon better than its name does
        const guess = pokemonOfJapanese(stored.name);
        out.name_de = dex ? (guess && guess.dex === dex ? guess.name : germanName(dex)) : null;
        out.dex_id = dex;
    } else if (dex) out.dex_id = dex;
    const image = !stored.image && tcgdex.imageUrls(card.image);
    if (image) Object.assign(out, { image: image.small, image_large: image.large, image_lang: lang });
    if (market && market.unit === 'EUR' && euro(market.trend) !== null) {
        const second = euro(market['trend-holo']);
        Object.assign(out, {
            price: euro(market.trend), price_low: euro(market.low),
            // Cardmarket's second price is that of the reverse holo, or of the holo where a card is printed normal and holo
            price_reverse: !given || given.reverse || (given.normal && given.holo) ? second : null,
            price_date: /^\d{4}-\d{2}-\d{2}/.test(String(market.updated)) ? market.updated.slice(0, 10) : null
        });
    }
    return out;
}

const DUE = `
    FROM cards c JOIN card_sets s ON s.id = c.set_id
    WHERE s.source = 'tcgdex' AND c.source_id IS NOT NULL AND (
        c.checked_at IS NULL OR c.checked_at < ?
        OR (c.checked_at < ? AND EXISTS (SELECT 1 FROM card_copies k WHERE k.card_id = c.id)))
      AND (EXISTS (SELECT 1 FROM card_copies k WHERE k.card_id = c.id) OR EXISTS (SELECT 1 FROM card_shelf_sets f WHERE f.set_id = c.set_id))`;

const ages = (ctx) => {
    const now = new Date(ctx.now()).getTime();
    return [new Date(now - MISSING_AGE_MS).toISOString(), new Date(now - OWNED_AGE_MS).toISOString()];
};

/** How many cards of a set still wait for their details or a newer price. */
const pendingIn = (ctx, setId) => ctx.db.prepare(`SELECT count(*) AS n ${DUE} AND c.set_id = ?`).get(...ages(ctx), setId).n;

/**
 * Loads details and price of the cards that are due (those somebody has first), at most `limit`, one after the other.
 * A card TCGdex does not answer keeps its last price; an unreachable TCGdex ends the run.
 */
async function refreshPrices(ctx, { setId = null, cardId = null, limit, shouldStop = () => false } = {}) {
    const report = { checked: 0, priced: 0, failed: 0, stopped: false };
    const only = cardId ? ' AND c.id = ?' : setId ? ' AND c.set_id = ?' : '';
    const rows = ctx.db.prepare(`SELECT c.id, c.source_id, c.name, c.image, c.checked_at, s.lang ${DUE}${only}
        ORDER BY EXISTS (SELECT 1 FROM card_copies k WHERE k.card_id = c.id) DESC, c.checked_at IS NOT NULL, c.checked_at, c.position, c.id LIMIT ?`)
        .all(...ages(ctx), ...(only ? [cardId || setId] : []), limit);
    for (const row of rows) {
        if (shouldStop()) { report.stopped = true; break; }
        await tcgdex.nextTurn();
        let card;
        try {
            card = await tcgdex.card(ctx, row.lang, row.source_id);
        } catch (err) {
            report.failed += 1;
            // a refused or unreachable source: later; an answer that makes no sense only skips this card
            if (err.kind !== 'bad') { report.stopped = true; break; }
        }
        const set = card ? detailColumns(card, row.lang, row) : {};
        set.checked_at = nowIso(ctx);
        ctx.db.transaction(() => {
            ctx.db.prepare(`UPDATE cards SET ${Object.keys(set).map((name) => `${name} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(set), row.id);
            // entered before anybody knew how the card is printed, as "normal" for want of better: it is what the card comes in
            if (row.checked_at === null && defaultVariant(set) !== 'normal') {
                ctx.db.prepare("UPDATE card_copies SET variant = ? WHERE card_id = ? AND variant = 'normal'").run(defaultVariant(set), row.id);
            }
        });
        report.checked += 1;
        if (set.price) report.priced += 1;
    }
    return report;
}

module.exports = { importSet, refreshPrices, pendingIn, isExtra, detailColumns, nowIso };
