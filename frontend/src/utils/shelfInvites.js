// Shelf invitations (migration 63): the caller's open invitations, accepting and declining. The start page banner
// (ShelfInvitesBanner) and the shelves dialog (ShelvesModal) both use these and tell each other through SHELF_INVITES_EVENT.
import api from './api.js';
import { invalidateShelves } from './shelfScope.js';
import { t, tn } from '../i18n/index.js';

/** Fired on window after an invitation was accepted or declined here, so the other place reloads its list. */
export const SHELF_INVITES_EVENT = 'mangashelf:shelf-invites';

const announce = () => {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(SHELF_INVITES_EVENT));
};

export const loadShelfInvites = async () => (await api.get('/api/shelves/invites')).invites || [];

export async function acceptShelfInvite(invite) {
  const res = await api.post(`/api/shelves/invites/${invite.id}/accept`, {});
  invalidateShelves();
  announce();
  return res;
}

export async function declineShelfInvite(invite) {
  await api.del(`/api/shelves/invites/${invite.id}`);
  announce();
}

/** What the role means for the invited person, with what the members then see. */
export function inviteRoleText(invite) {
  const n = Number(invite?.series_count) || 0;
  if (n === 0) {
    if (invite?.role === 'owner') return t('Als Verwalter: du kannst Reihen in dieses noch leere Regal legen und Leute einladen. Die Mitglieder sehen dann deinen Lesestand bei seinen Reihen.');
    if (invite?.role === 'editor') return t('Als Bearbeiter: du kannst Reihen in dieses noch leere Regal legen. Die Mitglieder sehen dann deinen Lesestand bei seinen Reihen.');
    return t('Als Leser: du siehst die Reihen dieses Regals, sobald es welche hat. Die Mitglieder sehen dann deinen Lesestand bei diesen Reihen.');
  }
  if (invite?.role === 'owner') {
    return tn('Als Verwalter: du kannst die Reihe ändern und Leute einladen. Die Mitglieder sehen dann deinen Lesestand bei dieser Reihe.',
      'Als Verwalter: du kannst die {n} Reihen ändern und Leute einladen. Die Mitglieder sehen dann deinen Lesestand bei diesen Reihen.', n);
  }
  if (invite?.role === 'editor') {
    return tn('Als Bearbeiter: du kannst die Reihe dieses Regals ändern. Die Mitglieder sehen dann deinen Lesestand bei dieser Reihe.',
      'Als Bearbeiter: du kannst die {n} Reihen dieses Regals ändern. Die Mitglieder sehen dann deinen Lesestand bei diesen Reihen.', n);
  }
  return tn('Als Leser: du siehst die Reihe dieses Regals. Die Mitglieder sehen dann deinen Lesestand bei dieser Reihe.',
    'Als Leser: du siehst die {n} Reihen dieses Regals. Die Mitglieder sehen dann deinen Lesestand bei diesen Reihen.', n);
}

/** "ed lädt dich in das Regal „Familie“ ein" (or without a name when the inviting account is gone). */
export function inviteTitle(invite) {
  return invite?.invited_by
    ? t('{name} lädt dich in das Regal „{shelf}“ ein', { name: invite.invited_by, shelf: invite.shelf_name })
    : t('Einladung in das Regal „{shelf}“', { shelf: invite?.shelf_name || '' });
}
