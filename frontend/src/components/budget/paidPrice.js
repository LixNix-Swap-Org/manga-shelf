import api from '../../utils/api';
import { notify } from '../../utils/notify';
import { t } from '../../i18n/index.js';

/**
 * Stores the price really paid for the copy bought last, the own one or that of `buyerId`; tells the user either way.
 * Resolves true when stored.
 */
export async function storePaidPrice(volumeId, price, buyerId = null) {
  try {
    await api.put(`/api/budget/purchases/${volumeId}`, { price, ...(buyerId === null ? {} : { user_id: buyerId }) });
    notify.success(t('Kaufpreis gespeichert'));
    return true;
  } catch (err) {
    notify.error(err);
    return false;
  }
}

/**
 * What is left of this month's limit after the buys the budget does not know yet (`unbooked`: id -> euro): a volume that
 * was expected this month only counts the difference. null without a limit.
 */
export function freeAfter(budget, unbooked) {
  if (!budget || budget.limit === null) return null;
  const expected = new Map(budget.expected_now.map((e) => [e.id, e.price]));
  let free = budget.months[0].free;
  for (const [id, price] of unbooked) free -= price - (expected.get(id) ?? 0);
  return Math.round(free * 100) / 100;
}
