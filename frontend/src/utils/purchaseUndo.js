// The shopping list on a phone keeps a bought volume for 30 s in its place with "Rückgängig". Leaving the list earlier books
// the purchases, and one message for all of them offers the undo from wherever the user is now.
import api from './api';
import { notify } from './notify';
import { ownersUndoBody } from './ownersUndo';
import { withVolumesBack } from './shoppingQueue';
import { invalidateIsbnIndex, updateShoppingCache } from './offlineStore';
import { applyChangeToCaches, getOutbox, isPurchaseEntry, outboxScope } from './outbox';
import { releaseRemindersChanged } from '../app/reminders/reminderState';
import { PURCHASE_UNDONE_EVENT } from '../appShell';
import { t, tn } from '../i18n/index.js';

const boughtText = (buys) => (buys.length === 1
  ? t('„{title} {volume}“ als gekauft markiert', { title: buys[0].title, volume: buys[0].volume })
  : tn('{n} Band gekauft', '{n} Bände gekauft', buys.length));

/** Takes one booked purchase back: out of the outbox while it waits there, else on the server. */
async function takeBack(buy, user) {
  const scope = outboxScope(user?.id);
  const outbox = getOutbox();
  const household = buy.targetUserId === null;
  const other = !household && buy.targetUserId !== undefined && String(buy.targetUserId) !== String(user?.id);
  const buyer = household ? null : String(other ? buy.targetUserId : user?.id);
  const waiting = outbox.list(scope).find((e) => isPurchaseEntry(e) && String(e.volumeId) === String(buy.volumeId)
    && (e.targetUserId === null ? household : String(e.targetUserId) === buyer));
  if (waiting) {
    await outbox.discard(waiting);
  } else if (household) {
    // the household's copy belongs to nobody: without it the volume is missing again
    // i18n-ignore: stored status value
    await api.put(`/api/volumes/${buy.volumeId}`, { status: 'Fehlt', purchase_date: null });
  } else {
    // i18n-ignore: stored status value
    await api.post(`/api/volumes/${buy.volumeId}/owners`, ownersUndoBody({ previous_status: 'Fehlt', ...buy.answer }, false, other ? { user_id: buy.targetUserId } : {}));
  }
  const change = household
    ? { kind: 'status', value: 'Fehlt', volumeId: buy.volumeId } // i18n-ignore: stored status value
    : { kind: 'owned', value: false, volumeId: buy.volumeId, ...(other ? { targetUserId: buy.targetUserId } : {}) };
  await applyChangeToCaches({ user, mangaId: buy.mangaId, change }).catch(() => false);
}

/**
 * One message for the purchases booked on leaving the list. `buys`: [{ volumeId, mangaId, title, volume, targetUserId
 * (undefined = own, null = household), run (promise of 'ok' | 'queued' | 'failed'), answer (the server's answer, set by
 * the time `run` is through) }]; `list`: the list as it was, so an undo puts the volumes back into their places offline too.
 */
export function offerPurchaseUndo(buys, { user, list }) {
  if (!buys.length) return null;
  const settled = Promise.all(buys.map(async (buy) => {
    const status = await Promise.resolve(buy.run).catch(() => 'failed');
    return status === 'failed' ? null : buy;
  })).then((done) => done.filter(Boolean));

  const undo = async () => {
    const booked = await settled;
    const back = new Set();
    let failure = null;
    for (const buy of booked) {
      try {
        await takeBack(buy, user);
        back.add(buy.volumeId);
      } catch (err) {
        failure = failure || err;
      }
    }
    if (failure) notify.error(failure, { fallback: t('Rückgängig machen fehlgeschlagen') });
    if (!back.size) return;
    updateShoppingCache((cached) => withVolumesBack(cached, list, back));
    invalidateIsbnIndex();
    releaseRemindersChanged();
    window.dispatchEvent(new CustomEvent(PURCHASE_UNDONE_EVENT, { detail: { volumeIds: back, list } }));
  };

  const toastId = notify.success(boughtText(buys), { action: { label: t('Rückgängig'), onClick: undo } });
  // a refused purchase said so itself; the message then names what was really booked
  settled.then((booked) => {
    if (!booked.length) notify.dismiss(toastId);
    else if (booked.length < buys.length) notify.update(toastId, boughtText(booked));
  });
  return toastId;
}
