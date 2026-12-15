// "Gekauft" on the shopping list waits out its undo time before it is sent, so the server's totals still count those
// volumes. The header, the publisher chips, the tab badge and the bottom bar take them off at once with this.

const DEFAULT_CURRENCY = 'EUR';
const isEuro = (item) => !item.currency || item.currency === DEFAULT_CURRENCY;
const round2 = (n) => Math.round(n * 100) / 100;

/**
 * The shopping list answer with `pendingIds` (volumes bought, not yet sent) taken off `items`, `total_missing` and
 * `total_cost` (euro prices only, like the server's total). The same object when nothing is pending or none of them is
 * listed.
 */
export function withoutPendingBuys(data, pendingIds) {
  if (!data || !pendingIds || pendingIds.size === 0) return data;
  const pending = (data.items || []).filter((item) => pendingIds.has(item.id));
  if (pending.length === 0) return data;
  const cost = pending.reduce((sum, item) => sum + (isEuro(item) ? Number(item.price) || 0 : 0), 0);
  return {
    ...data,
    items: data.items.filter((item) => !pendingIds.has(item.id)),
    total_missing: Math.max(0, (data.total_missing || 0) - pending.length),
    total_cost: Math.max(0, round2((data.total_cost || 0) - cost))
  };
}
