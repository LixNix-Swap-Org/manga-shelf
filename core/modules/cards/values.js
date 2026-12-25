// What a card and a copy are worth. Cardmarket's trend is a price for an ungraded card whatever its state and language, so
// a graded copy only counts with its own value, and a trend below the cheapest offer is shown as "Preis unklar".

const VARIANTS = ['normal', 'holo', 'reverse', 'first', 'other'];

function variantsOf(card) {
    try {
        const list = JSON.parse(card.variants || 'null');
        return Array.isArray(list) ? list : [];
    } catch (_) {
        return [];
    }
}

/** The variant a card is entered as when nobody says otherwise. */
const defaultVariant = (card) => {
    const list = variantsOf(card);
    return list.length && !list.includes('normal') && list.includes('holo') ? 'holo' : 'normal';
};

const isUnclear = (card) => card.price !== null && card.price_low !== null && card.price < card.price_low;

/** The price of one ungraded piece, or null (unknown, unclear, or a variant nobody lists a price for). */
function unitPrice(card, variant) {
    const list = variantsOf(card);
    if (variant === 'reverse') return list.length && !list.includes('reverse') ? null : card.price_reverse;
    if (variant === 'holo' && list.includes('normal') && !list.includes('reverse')) return card.price_reverse;
    if (variant === 'first' || variant === 'other') return null;
    return isUnclear(card) ? null : card.price;
}

/** The value of one piece of a copy, or null. */
function pieceValue(card, copy) {
    if (copy.own_value !== null) return copy.own_value;
    return copy.grader ? null : unitPrice(card, copy.variant);
}

const cents = (value) => Math.round(value * 100) / 100;

module.exports = { VARIANTS, variantsOf, defaultVariant, isUnclear, unitPrice, pieceValue, cents };
