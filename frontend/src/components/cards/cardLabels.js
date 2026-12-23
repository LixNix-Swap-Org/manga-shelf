import { t, tn } from '../../i18n/index.js';
import { formatEuro } from '../../utils/format';
import { languageName } from '../../utils/editions';

// variants of card_copies (core/modules/cards/values.js VARIANTS)
export const VARIANTS = ['normal', 'holo', 'reverse', 'first', 'other'];
// i18n
const VARIANT_LABELS = { normal: 'Normal', holo: 'Holo', reverse: 'Reverse Holo', first: '1. Edition', other: 'Andere Variante' };
export const variantName = (variant) => (VARIANT_LABELS[variant] ? t(VARIANT_LABELS[variant]) : variant);

// the grades card traders use everywhere (Cardmarket), the same words in every language
// i18n-ignore: trade terms
export const CARD_CONDITIONS = ['Mint', 'Near Mint', 'Excellent', 'Good', 'Light Played', 'Played', 'Poor'];
export const DEFAULT_CONDITION = 'Near Mint'; // i18n-ignore: trade term
// companies that grade cards; any other name can be typed
// i18n-ignore: company names
export const GRADERS = ['PSA', 'CGC', 'BGS', 'SGC', 'TAG', 'ACE', 'GSG', 'AOG'];
export const CARD_LANGUAGES = ['de', 'en', 'ja', 'fr', 'it', 'es', 'pt', 'ko', 'zh', 'nl', 'pl', 'ru'];
// games offered for an own set; any other name can be typed
// i18n-ignore: product names
export const GAMES = ['Pokémon', 'Yu-Gi-Oh!', 'Magic: The Gathering', 'One Piece', 'Disney Lorcana', 'Dragon Ball', 'Digimon', 'Star Wars', 'Panini'];

export const setName = (set) => (set?.loose ? t('Eigene Karten') : set?.name || '');
export const cardName = (card) => card.name_de || card.name;
/** "025/165" for a numbered card of a set with a printed size, else the number alone. */
export const numberText = (card, set) => (card.number ? `${card.number}${set?.official && !card.own ? `/${set.official}` : ''}` : '');

export const euro = (value) => formatEuro(value, { empty: '' });

/** The price of one ungraded piece, or null: the same rules as core/modules/cards/values.js unitPrice. */
export function unitPrice(card, variant) {
  const list = card.variants || [];
  if (variant === 'reverse') return list.length && !list.includes('reverse') ? null : card.price_reverse;
  if (variant === 'holo' && list.includes('normal') && !list.includes('reverse')) return card.price_reverse;
  if (variant === 'first' || variant === 'other') return null;
  return card.price;
}

export const gradeText = (copy) => (copy.grader ? `${copy.grader} ${copy.grade || ''}`.trim() : '');

/** "Deutsch, Near Mint, für Max": what tells one copy from the next. */
export function copyLine(copy, { user, shelf = false } = {}) {
  const owner = copy.owner_user_id === null ? t('gemeinsam') : copy.owner_user_id === user?.id ? t('für mich') : copy.owner_name ? t('für {name}', { name: copy.owner_name }) : '';
  return [copy.language && languageName(copy.language), copy.condition, owner, shelf && copy.shelf_name].filter(Boolean).join(', ');
}

const plain = (number) => String(number || '').toLowerCase().replace(/^([a-z]*)0+(?=\d)/, '$1');

/**
 * The numbers of "Schnell eintragen": "1 4 4 7r 25/165" against the cards of a set. Equal entries are counted together:
 * { entries: [{ card, variant, count }], unknown: ['999'] }. A trailing r means Reverse Holo.
 */
export function readNumbers(text, cards) {
  const byNumber = new Map();
  for (const card of cards || []) {
    const key = plain(card.number);
    // an own card may repeat a number of the list: the list wins
    if (key && !byNumber.has(key)) byNumber.set(key, card);
  }
  const entries = new Map();
  const unknown = [];
  for (const raw of String(text || '').split(/[\s,;]+/).filter(Boolean)) {
    const token = raw.replace(/\/.*?(r?)$/i, '$1');
    let card = byNumber.get(plain(token));
    let reverse = false;
    if (!card && /r$/i.test(token)) {
      card = byNumber.get(plain(token.slice(0, -1)));
      reverse = Boolean(card);
    }
    if (!card) {
      unknown.push(raw);
      continue;
    }
    const variant = reverse ? 'reverse' : card.default_variant;
    const key = `${card.id}:${variant}`;
    const entry = entries.get(key) || { card, variant, count: 0 };
    entry.count += 1;
    entries.set(key, entry);
  }
  return { entries: [...entries.values()], unknown };
}

/** The list "Als Text kopieren" of what a set still lacks. */
export function missingText(set, cards) {
  const head = tn('Mir fehlt aus „{set}“ noch {n} Karte:', 'Mir fehlen aus „{set}“ noch {n} Karten:', cards.length, { set: setName(set) });
  return [head, ...cards.map((c) => [c.number, cardName(c)].filter(Boolean).join(' '))].join('\n');
}

const CONDITION_KEY = 'mangashelf_card_condition';
/** The condition chosen last on this device, for the next card. */
export function lastCondition() {
  try {
    const value = window.localStorage.getItem(CONDITION_KEY);
    return CARD_CONDITIONS.includes(value) ? value : DEFAULT_CONDITION;
  } catch (_) {
    return DEFAULT_CONDITION;
  }
}
export function rememberCondition(value) {
  if (!CARD_CONDITIONS.includes(value)) return;
  try { window.localStorage.setItem(CONDITION_KEY, value); } catch (_) { /* storage unavailable */ }
}
