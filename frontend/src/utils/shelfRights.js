// Who may change what. Two levels decide a write: the account role (admin and editor write, a guest never) and the role in
// the shelf of the entry (a viewer of a shelf only looks). Lists that mix shelves (shopping list, trash, "Sammlung
// aufräumen") get `can_edit` per entry from the server; a button that writes shows only when both allow it, so the server
// never has to refuse a tap.

/** Admin or editor account: may write in shelves where it is owner or editor. */
export const canEditAccount = (user) => Boolean(user) && (user.role === 'admin' || user.role === 'editor');

/** `canEdit` (the account may write) and the entry's shelf allows it (`can_edit` from the server; missing = allowed). */
export const canEditEntry = (canEdit, entry) => Boolean(canEdit) && entry?.can_edit !== false;
