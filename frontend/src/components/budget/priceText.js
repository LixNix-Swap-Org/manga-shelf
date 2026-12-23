import { formatNumber } from '../../utils/format';

/** A price for an input field: two decimals, the decimal sign of the language, no thousands separator ('' for none). */
export function priceText(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '';
  return Number(value).toFixed(2).replace('.', formatNumber(1.5, 1).charAt(1));
}
