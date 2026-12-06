import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Mail } from 'lucide-react';
import { notify } from '../../utils/notify';
import { acceptShelfInvite, declineShelfInvite, inviteRoleText, inviteTitle, loadShelfInvites, SHELF_INVITES_EVENT } from '../../utils/shelfInvites';
import { t, tn } from '../../i18n/index.js';

/**
 * Open invitations into shelves, on the start page above "Weiterlesen" (migration 64). One invitation shows in full with
 * "Ablehnen" and "Annehmen"; several show as one line that opens the shelves dialog, which lists them all. Hidden while
 * offline, while loading, on an error and without invitations. `onChanged` runs after an accepted invitation.
 */
export default function ShelfInvitesBanner({ enabled = true, onOpenShelves, onChanged }) {
  const [invites, setInvites] = useState([]);
  const [busy, setBusy] = useState(false);
  const headingId = useId();
  const alive = useRef(true);

  const load = useCallback(() => {
    if (!enabled) {
      setInvites([]);
      return;
    }
    loadShelfInvites()
      .then((list) => { if (alive.current) setInvites(list); })
      .catch(() => { if (alive.current) setInvites([]); });
  }, [enabled]);

  useEffect(() => {
    alive.current = true;
    load();
    const onVisible = () => { if (document.visibilityState === 'visible') load(); };
    window.addEventListener(SHELF_INVITES_EVENT, load);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive.current = false;
      window.removeEventListener(SHELF_INVITES_EVENT, load);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load]);

  if (!enabled || invites.length === 0) return null;

  const act = async (invite, accept) => {
    setBusy(true);
    try {
      if (accept) {
        await acceptShelfInvite(invite);
        notify.success(t('Du bist jetzt im Regal „{name}“.', { name: invite.shelf_name }));
        onChanged?.();
      } else {
        await declineShelfInvite(invite);
        notify.info(t('Einladung abgelehnt'));
      }
    } catch (err) {
      notify.error(err);
      load();
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  if (invites.length > 1) {
    return (
      <section id="shelf-invites" aria-labelledby={headingId} className="mb-6 sm:mb-8 rounded-2xl border border-sky-500/50 bg-sky-950/50 p-3 sm:p-4 flex flex-wrap items-center gap-3">
        <Mail className="w-5 h-5 text-sky-300 shrink-0" aria-hidden="true" />
        <h3 id={headingId} className="flex-1 min-w-[12rem] text-sm font-bold text-white">
          {tn('Eine Einladung zu einem Regal', '{n} Einladungen zu Regalen', invites.length)}
        </h3>
        <button type="button" id="btn-shelf-invites-open" className="btn-primary text-xs px-4 min-h-[44px]" aria-label={t('Regal-Einladungen ansehen')} onClick={onOpenShelves}>{t('Ansehen')}</button>
      </section>
    );
  }

  const invite = invites[0];
  return (
    <section id="shelf-invites" aria-labelledby={headingId} className="mb-6 sm:mb-8 rounded-2xl border border-sky-500/50 bg-sky-950/50 p-4 flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4">
      <div className="flex items-start gap-3 flex-1 min-w-0">
        <span className="hidden sm:flex w-10 h-10 rounded-2xl bg-sky-500/20 border border-sky-500/40 items-center justify-center text-sky-300 shrink-0">
          <Mail className="w-5 h-5" aria-hidden="true" />
        </span>
        <Mail className="sm:hidden w-5 h-5 mt-0.5 text-sky-300 shrink-0" aria-hidden="true" />
        <div className="min-w-0">
          <h3 id={headingId} className="text-sm font-extrabold text-white break-words [overflow-wrap:anywhere]">{inviteTitle(invite)}</h3>
          <p className="text-[13px] leading-relaxed text-slate-300 mt-1">{inviteRoleText(invite)}</p>
        </div>
      </div>
      <div className="flex gap-2 shrink-0">
        <button type="button" id="btn-shelf-invite-decline" className="btn-secondary text-sm flex-1 sm:flex-none px-4 min-h-[48px] sm:min-h-[44px]" disabled={busy} onClick={() => act(invite, false)}>
          {t('Ablehnen')}
        </button>
        <button type="button" id="btn-shelf-invite-accept" className="btn-primary text-sm flex-1 sm:flex-none px-5 min-h-[48px] sm:min-h-[44px]" disabled={busy} onClick={() => act(invite, true)}>
          {t('Annehmen')}
        </button>
      </div>
    </section>
  );
}
