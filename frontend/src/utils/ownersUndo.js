// The undo of one POST /api/volumes/:id/owners answer, shared by the editor's owners field and the quick un-own.
const hasKey = (obj, key) => Boolean(obj) && Object.prototype.hasOwnProperty.call(obj, key);

/**
 * Body that reverses one owners answer: an un-own comes back with the removed row's price and date, a buy goes again;
 * both put the volume's purchase date back (previous_purchase_date). Taking ownership back also restores the status from
 * before ("Vorbestellt" stays ordered) and gives a claimed copy back to the household. null when the answer cannot be
 * reversed.
 */
export function ownersUndoBody(data, wasOwned, target = {}) {
  const restoreDate = hasKey(data, 'previous_purchase_date') ? { previous_purchase_date: data.previous_purchase_date ?? null } : {};
  if (!wasOwned) {
    return {
      owned: false,
      ...target,
      ...(data?.previous_status ? { previous_status: data.previous_status } : {}),
      ...(data?.previous_buy_choice ? { previous_buy_choice: data.previous_buy_choice } : {}),
      ...(data?.claimed_household ? { to_household: true } : {}),
      ...restoreDate
    };
  }
  const removed = data?.removed_owner;
  if (!removed) return null;
  const lent = removed.lent_to_user_id
    ? { user_id: removed.lent_to_user_id, ...(removed.lent_at ? { at: removed.lent_at } : {}) }
    : (removed.lent_to_name ? { name: removed.lent_to_name, ...(removed.lent_at ? { at: removed.lent_at } : {}) } : null);
  return {
    owned: true,
    ...target,
    // an empty value counts too: without it the server would fill in the volume's own
    ...Object.fromEntries(['price', 'purchase_date', 'condition'].filter((key) => hasKey(removed, key)).map((key) => [key, removed[key] ?? null])),
    ...(lent ? { lent } : {}),
    // further copies of the person come back too (migration 56)
    ...(Array.isArray(data.removed_extra_copies) && data.removed_extra_copies.length ? { extra_copies: data.removed_extra_copies } : {}),
    ...restoreDate
  };
}
