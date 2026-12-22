// Ownership per user (POST /volumes/:id/owners): several people can own the same volume.
const {
    OWNED_STATUS, isLegacyReadStatus, addOwner, listOwners, syncStatusWithOwners, convertLegacyRead, purchaseDateFromRemainingOwners
} = require('../lib/owners');
const { hasCopy, hasOwner, claimHouseholdCopy, returnToHousehold, updateCopy, removeCopy, extraCopies, addExtraCopy } = require('../lib/copies');
const { resolveTargetUser, volumeAccess, canSeeUser } = require('../lib/access');
const { badRequest, notFound } = require('../errors');
const { VOLUME_STATUSES, isBlank, parsePrice, parseFlag, isValidDate, parseDate, parseCondition, parsePositiveInt } = require('../lib/validate');
const { FIELD_ERRORS, DATE_ERROR } = require('./volumes');
const { readLending } = require('./copies');
const { touchVolumes } = require('../lib/volumeChanges');

const MAX_EXTRA_COPIES = 4;
// the statuses a volume can have before somebody owns it; the undo of "owned" may bring them back
const NOT_OWNED_STATUSES = VOLUME_STATUSES.filter((s) => s !== OWNED_STATUS);
const BUY_CHOICES = ['skip', 'buy'];

/**
 * `extra_copies` of an undo body: [{ price, purchase_date, condition, lent_to_user_id, lent_to_name, lent_at }], checked.
 * A borrower account the caller may not see by name is not linked (the copy keeps the name as a person without an
 * account), like PUT /volumes/:id/copies/:copyId refuses it.
 */
function readExtraCopies(ctx, raw) {
    if (raw === undefined || raw === null) return [];
    if (!Array.isArray(raw) || raw.length > MAX_EXTRA_COPIES) throw badRequest('Ungültige weitere Exemplare');
    return raw.map((c) => {
        if (!c || typeof c !== 'object') throw badRequest('Ungültige weitere Exemplare');
        const price = parsePrice(c.price);
        const date = parseDate(c.purchase_date);
        const condition = parseCondition(c.condition);
        const lentAt = parseDate(c.lent_at);
        if (price.error || date.error || condition.error || lentAt.error) throw badRequest('Ungültige weitere Exemplare');
        const name = typeof c.lent_to_name === 'string' ? c.lent_to_name.trim().slice(0, 64) : null;
        const lentUser = Number.isInteger(c.lent_to_user_id) && canSeeUser(ctx, c.lent_to_user_id) ? c.lent_to_user_id : null;
        return {
            price: price.value ?? null, purchase_date: date.value ?? null, condition: condition.value ?? null,
            lent_to_user_id: lentUser, lent_to_name: name || null, lent_at: (lentUser || name) ? lentAt.value ?? null : null
        };
    });
}

function toggleOwner(ctx, { params, body }) {
    const volumeId = parsePositiveInt(params.id);
    const vol = ctx.db.prepare('SELECT id, manga_id, status, price, purchase_date, condition, buy_choice FROM volumes WHERE id = ?').get(volumeId);
    if (!vol) throw notFound('Band');
    // Everyone changes only their own ownership; admins may enter it for others who belong to the volume's shelf
    const targetUserId = resolveTargetUser(ctx, body.user_id, volumeAccess(ctx, volumeId, 'editor'));
    const ownerPrice = parsePrice(body.price);
    if (ownerPrice.error) throw badRequest(FIELD_ERRORS.price);
    if (!isValidDate(body.purchase_date)) throw badRequest(DATE_ERROR);
    const hasCondition = Object.prototype.hasOwnProperty.call(body, 'condition');
    const ownerCondition = hasCondition ? parseCondition(body.condition) : null;
    if (ownerCondition?.error) throw badRequest('Ungültiger Zustand');
    const hasLent = Object.prototype.hasOwnProperty.call(body, 'lent');
    const ownerLent = hasLent ? readLending(ctx, body.lent, targetUserId) : null;
    // undo of a toggle: the volume date as the earlier answer reported it (previous_purchase_date)
    const restoreDate = Object.prototype.hasOwnProperty.call(body, 'previous_purchase_date') ? parseDate(body.previous_purchase_date) : null;
    if (restoreDate?.error) throw badRequest(DATE_ERROR);
    // undo of "owned": the status and "Nicht kaufen"/"Doch kaufen" from before (previous_status, previous_buy_choice), or
    // the copy goes back to the household it was claimed from (claimed_household)
    const restoreStatus = NOT_OWNED_STATUSES.includes(body.previous_status) ? body.previous_status : null;
    const restoreChoice = BUY_CHOICES.includes(body.previous_buy_choice) ? body.previous_buy_choice : null;
    const toHousehold = parseFlag(body.to_household ?? false);
    // undo of a toggle: the further copies the earlier answer reported (removed_extra_copies, migration 56)
    const restoreExtras = readExtraCopies(ctx, body.extra_copies);

    let status;
    let removedOwner = null;
    let removedExtras = [];
    let claimedHousehold = false;
    ctx.db.transaction(() => {
        const isOwner = () => hasCopy(ctx.db, volumeId, targetUserId);
        const wasOwner = isOwner();
        const hadOwners = hasOwner(ctx.db, volumeId);
        const wantOwned = body.owned !== undefined ? parseFlag(body.owned) : !wasOwner;
        const hasExplicitPrice = ownerPrice.value !== null && ownerPrice.value !== undefined;
        const hasExplicitDate = !isBlank(body.purchase_date);
        // an undo names the removed copy's price and date; empty ones there stay empty instead of taking the volume's
        const exact = (key) => restoreDate !== null && Object.prototype.hasOwnProperty.call(body, key);
        const ownerPriceValue = exact('price') ? ownerPrice.value ?? null : ownerPrice.value ?? vol.price;
        const ownerDate = hasExplicitDate ? String(body.purchase_date).trim() : (exact('purchase_date') ? null : vol.purchase_date);
        const ownerCondValue = hasCondition ? ownerCondition.value : vol.condition;
        // a legacy 'Gelesen' row is converted while its owners are still there (else the target becomes its owner)
        convertLegacyRead(ctx.db, volumeId, targetUserId);
        const ownsNow = isOwner();
        if (wantOwned && !wasOwner) {
            if (ownsNow) {
                updateCopy(ctx.db, volumeId, targetUserId, {
                    price: ownerPriceValue,
                    purchase_date: ownerDate,
                    ...(hasCondition ? { condition: ownerCondValue } : {})
                });
            } else if (!hasOwner(ctx.db, volumeId) && claimHouseholdCopy(ctx.db, volumeId, targetUserId)) {
                claimedHousehold = true;
                const copy = ctx.db.prepare('SELECT purchase_price, purchase_date, condition FROM volume_copies WHERE volume_id = ? AND owner_user_id = ?')
                    .get(volumeId, targetUserId);
                updateCopy(ctx.db, volumeId, targetUserId, {
                    price: hasExplicitPrice ? ownerPrice.value : (copy?.purchase_price ?? vol.price),
                    purchase_date: hasExplicitDate ? ownerDate : (copy?.purchase_date ?? vol.purchase_date),
                    condition: hasCondition ? ownerCondValue : (copy?.condition ?? vol.condition)
                });
            } else {
                addOwner(ctx.db, volumeId, targetUserId, {
                    price: ownerPriceValue,
                    purchase_date: ownerDate,
                    condition: ownerCondValue,
                    ...(ownerLent || {})
                });
            }
            if (ownerLent) {
                ctx.db.prepare('UPDATE volume_copies SET lent_to_user_id = ?, lent_to_name = ?, lent_at = ? WHERE volume_id = ? AND owner_user_id = ?')
                    .run(ownerLent.lent_to_user_id, ownerLent.lent_to_name, ownerLent.lent_at, volumeId, targetUserId);
            }
        } else if (!wantOwned && ownsNow && toHousehold && returnToHousehold(ctx.db, volumeId, targetUserId)) {
            // the household's copy stays where it is, only nobody is named any more
        } else if (!wantOwned && ownsNow) {
            removedOwner = ctx.db.prepare(
                'SELECT user_id, price, purchase_date, condition, lent_to_user_id, lent_to_name, lent_at FROM volume_owners WHERE volume_id = ? AND user_id = ?'
            ).get(volumeId, targetUserId);
            removedExtras = extraCopies(ctx.db, volumeId).filter(c => c.owner_user_id === targetUserId).map(c => ({
                price: c.purchase_price, purchase_date: c.purchase_date, condition: c.condition,
                lent_to_user_id: c.lent_to_user_id, lent_to_name: c.lent_to_name, lent_at: c.lent_at
            }));
            removeCopy(ctx.db, volumeId, targetUserId);
        }
        if (wantOwned && !wasOwner && restoreExtras.length && isOwner()) {
            for (const c of restoreExtras) addExtraCopy(ctx.db, volumeId, targetUserId, c);
        }
        status = syncStatusWithOwners(ctx.db, volumeId);
        touchVolumes(ctx, volumeId);
        if (removedOwner && status === OWNED_STATUS) purchaseDateFromRemainingOwners(ctx.db, volumeId);
        // stats, CSV and the edit form read volumes.purchase_date: the first purchase fills it, never overwrites it
        const becameOwned = wantOwned && !hadOwners && vol.status !== OWNED_STATUS && !isLegacyReadStatus(vol.status);
        if (becameOwned && status === OWNED_STATUS && !isBlank(ownerDate)) {
            ctx.db.prepare("UPDATE volumes SET purchase_date = ? WHERE id = ? AND (purchase_date IS NULL OR TRIM(purchase_date) = '')")
                .run(ownerDate, volumeId);
        }
        if (removedOwner && status !== OWNED_STATUS && restoreStatus) {
            ctx.db.prepare('UPDATE volumes SET status = ?, buy_choice = ? WHERE id = ?').run(restoreStatus, restoreChoice, volumeId);
            status = restoreStatus;
        }
        if (restoreDate) ctx.db.prepare('UPDATE volumes SET purchase_date = ? WHERE id = ?').run(restoreDate.value, volumeId);
    });

    const owners = listOwners(ctx.db, volumeId);
    return {
        body: {
            success: true,
            status,
            owners,
            owned_by_me: owners.some(o => o.user_id === ctx.user.id),
            purchase_date: ctx.db.prepare('SELECT purchase_date FROM volumes WHERE id = ?').get(volumeId)?.purchase_date ?? null,
            previous_purchase_date: vol.purchase_date,
            previous_status: vol.status,
            previous_buy_choice: vol.buy_choice ?? null,
            claimed_household: claimedHousehold,
            removed_owner: removedOwner,
            removed_extra_copies: removedExtras
        }
    };
}

module.exports = { toggleOwner };
