import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Library, Mail, Pencil, Trash2 } from 'lucide-react';
import ToolDialog from './ToolDialog';
import ConfirmDialog from './ConfirmDialog';
import api, { isLocalMode } from '../../utils/api';
import { notify, UNDO_MS } from '../../utils/notify';
import { formatCount } from '../../utils/format';
import { invalidateShelves } from '../../utils/shelfScope';
import { acceptShelfInvite, declineShelfInvite, inviteRoleText, loadShelfInvites, SHELF_INVITES_EVENT } from '../../utils/shelfInvites';
import ShelfSharePanel from './ShelfSharePanel';
import { t } from '../../i18n/index.js';

const SHELF_UNDO_MS = UNDO_MS;

const ROLES = ['owner', 'editor', 'viewer'];
const ROLE_LABEL = {
  // the role is "owner" in the code; the label says Verwalter (manages members and the shelf)
  owner: () => t('Verwalter'),
  editor: () => t('Bearbeiter'),
  viewer: () => t('Leser')
};

const isReadOnlyAccount = (role) => role === 'visitor' || role === 'guest';

/** Roles a member may hold: a read-only account is a viewer only (its row says so, or the server refused a higher role). */
const rolesFor = (member, capped) => (isReadOnlyAccount(member.app_role) || capped.has(member.user_id) ? ['viewer'] : ROLES);

/**
 * The question before a removal (`self`: leaving): the member's ownership marks in the shelf go with the membership.
 * Reading marks and chapter progress stay (they belong to the catalog volume) and show again after rejoining.
 * `member.marks.owned` comes with GET /api/shelves/:id; without it the text stays general.
 */
export function memberRemovalText(member, { self = false } = {}) {
  const marks = member?.marks;
  const known = Boolean(marks) && Number.isFinite(Number(marks.owned));
  const none = known && Number(marks.owned) === 0;
  const owned = known ? formatCount(marks.owned, 'Band', 'Bände') : '';
  if (self) {
    if (none) return t('Du verlierst den Zugriff auf dieses Regal. Wirklich verlassen?');
    if (known) return t('Du verlierst den Zugriff auf dieses Regal, und deine Besitzmarkierungen darin werden gelöscht ({owned}). Bände, die danach niemand mehr besitzt, gelten als „Fehlt“. Deine Lesemarkierungen bleiben erhalten und erscheinen wieder, wenn du erneut Mitglied wirst. Wirklich verlassen?', { owned });
    return t('Du verlierst den Zugriff auf dieses Regal, und deine Besitzmarkierungen darin werden gelöscht. Bände, die danach niemand mehr besitzt, gelten als „Fehlt“. Deine Lesemarkierungen bleiben erhalten. Wirklich verlassen?');
  }
  const name = member?.username || '';
  if (none) return t('„{name}“ aus diesem Regal entfernen? {name} besitzt hier keine Bände; die Lesemarkierungen bleiben erhalten.', { name });
  if (known) return t('„{name}“ aus diesem Regal entfernen? Die Besitzmarkierungen von {name} in diesem Regal werden gelöscht ({owned}). Bände, die danach niemand mehr besitzt, gelten als „Fehlt“. Die Lesemarkierungen bleiben erhalten. Direkt danach lässt sich das 30 Sekunden lang rückgängig machen.', { name, owned });
  return t('„{name}“ aus diesem Regal entfernen? Die Besitzmarkierungen von {name} in diesem Regal werden gelöscht. Bände, die danach niemand mehr besitzt, gelten als „Fehlt“. Die Lesemarkierungen bleiben erhalten. Direkt danach lässt sich das 30 Sekunden lang rückgängig machen.', { name });
}

/**
 * Regale (shelves): every collection has members with a role. Owners rename, share and delete a shelf; everybody can
 * leave a shelf they do not own. `onChanged` runs after anything that changes what the shelf list shows.
 */
export default function ShelvesModal({ onClose, user, onChanged }) {
  const [shelves, setShelves] = useState(null);
  const [error, setError] = useState(null);
  const [name, setName] = useState('');
  const [open, setOpen] = useState(null);
  const [members, setMembers] = useState([]);
  // open invitations of the open shelf (for its Verwalter) and the caller's own
  const [invites, setInvites] = useState([]);
  const [myInvites, setMyInvites] = useState([]);
  const [newMember, setNewMember] = useState('');
  const [newRole, setNewRole] = useState('viewer');
  const [busy, setBusy] = useState(false);
  const [shelfToDelete, setShelfToDelete] = useState(null);
  const [memberToRemove, setMemberToRemove] = useState(null);
  const [directory, setDirectory] = useState([]);
  const [editName, setEditName] = useState('');
  const [editColor, setEditColor] = useState('#6366f1');
  const [renaming, setRenaming] = useState(false);
  const [capped, setCapped] = useState(() => new Set());
  const [refocus, setRefocus] = useState(0);
  const [others, setOthers] = useState([]);
  const openRef = useRef(null);
  const listRef = useRef(null);
  const membersHeadingRef = useRef(null);
  const nameRef = useRef(null);
  const listId = useId();
  const renameId = useId();
  const colorId = useId();
  const nameId = useId();
  const memberId = useId();
  const roleId = useId();
  const othersId = useId();
  const invitesId = useId();
  const canCreate = user?.role === 'admin' || user?.role === 'editor';

  const load = useCallback(async () => {
    setError(null);
    try {
      setShelves((await api.get('/api/shelves')).shelves);
    } catch (e) {
      setError(e?.message || t('Regale konnten nicht geladen werden.'));
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  const loadMyInvites = useCallback(() => {
    loadShelfInvites().then(setMyInvites).catch(() => setMyInvites([]));
  }, []);
  useEffect(() => {
    loadMyInvites();
    window.addEventListener(SHELF_INVITES_EVENT, loadMyInvites);
    return () => window.removeEventListener(SHELF_INVITES_EVENT, loadMyInvites);
  }, [loadMyInvites]);
  // admins: the shelves they are no member of (name, Verwalter and counts only), so a private shelf is not unknown to them
  const isAdmin = user?.role === 'admin';
  useEffect(() => {
    if (!isAdmin) return undefined;
    let active = true;
    api.get('/api/shelves/others').then((d) => { if (active) setOthers(d?.shelves || []); }).catch(() => {});
    return () => { active = false; };
  }, [isAdmin, shelves]);

  const closeShelf = () => {
    openRef.current = null;
    setOpen(null);
  };

  // answers for a shelf that is no longer the open one (a quick second click) are dropped
  const openShelf = async (shelf) => {
    openRef.current = shelf.id;
    setOpen(shelf.id);
    setMembers([]);
    setInvites([]);
    setRenaming(false);
    setEditName(shelf.name);
    setEditColor(shelf.color || '#6366f1');
    try {
      const detail = await api.get(`/api/shelves/${shelf.id}`);
      if (openRef.current !== shelf.id) return;
      setMembers(detail.members || []);
      setInvites(detail.invites || []);
      if (shelf.role === 'owner') {
        const dir = await api.get('/api/users/directory').catch(() => null);
        if (openRef.current === shelf.id) setDirectory(dir?.users || []);
      }
    } catch (e) {
      if (openRef.current !== shelf.id) return;
      notify.error(e);
      if (e?.status === 404) {
        closeShelf();
        invalidateShelves();
        load();
      }
    }
  };

  const run = async (action, success) => {
    setBusy(true);
    try {
      const result = await action();
      if (success) notify.success(success);
      invalidateShelves();
      onChanged?.();
      await load();
      return result ?? true;
    } catch (e) {
      notify.error(e);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const create = (e) => {
    e.preventDefault();
    const typed = name.trim();
    if (!typed) return;
    // a failed request keeps the name for another try
    run(() => api.post('/api/shelves', { name: typed }), t('Regal angelegt'))
      .then((res) => { if (res !== null) setName((current) => (current.trim() === typed ? '' : current)); });
  };

  const addMember = (e) => {
    e.preventDefault();
    if (!newMember.trim() || open === null) return;
    // nobody is put into a shelf unasked: the person gets an invitation and joins once they accept it
    run(async () => {
      const res = await api.post(`/api/shelves/${open}/members`, { username: newMember.trim(), role: newRole });
      setMembers(res.members || []);
      setInvites(res.invites || []);
      setNewMember('');
      notify.success(t('Einladung an {name} verschickt', { name: res.invited || newMember.trim() }));
    });
  };

  const withdrawInvite = (invite) => run(async () => {
    await api.del(`/api/shelves/invites/${invite.id}`);
    setInvites((list) => list.filter((i) => i.id !== invite.id));
  }, t('Einladung an {name} zurückgezogen', { name: invite.username }));

  const answerInvite = (invite, accept) => run(async () => {
    if (accept) {
      await acceptShelfInvite(invite);
      notify.success(t('Du bist jetzt im Regal „{name}“.', { name: invite.shelf_name }));
    } else {
      await declineShelfInvite(invite);
      notify.info(t('Einladung abgelehnt'));
    }
    setMyInvites((list) => list.filter((i) => i.id !== invite.id));
  });

  const setRole = (member, role) => run(async () => {
    try {
      const res = await api.put(`/api/shelves/${open}/members/${member.user_id}`, { role });
      setMembers(res.members || []);
    } catch (e) {
      if (e?.code === 'SHELF_ROLE_CAPPED') setCapped((prev) => new Set(prev).add(member.user_id));
      throw e;
    }
  });

  const saveShelf = (e) => {
    e.preventDefault();
    if (!editName.trim() || open === null) return;
    run(() => api.put(`/api/shelves/${open}`, { name: editName.trim(), color: editColor }), t('Regal gespeichert'))
      .then((res) => { if (res !== null) setRenaming(false); });
  };

  // the answer carries an undo token: for 10 s the toast takes the removal back, with the copies that went
  const removeMember = (member) => run(async () => {
    const shelfId = open;
    const own = member.user_id === user?.id;
    const res = await api.del(`/api/shelves/${shelfId}/members/${member.user_id}`);
    if (own) closeShelf();
    else setMembers(res.members || []);
    const token = typeof res?.undo_token === 'string' && res.undo_token ? res.undo_token : null;
    const text = own ? t('Du hast das Regal verlassen.') : t('{name} ist kein Mitglied mehr.', { name: member.username });
    notify.success(text, token ? {
      duration: SHELF_UNDO_MS,
      action: { label: t('Rückgängig'), onClick: () => undoRemoval(token, shelfId) }
    } : undefined);
  });

  const undoRemoval = (token, shelfId) => run(async () => {
    const res = await api.post('/api/shelves/undo', { undo_token: token });
    if (openRef.current === shelfId && res?.members) setMembers(res.members);
  }, t('Rückgängig gemacht'));

  // the question closes first, so focus goes back into this dialog; once the row is gone it moves to the member list
  const handleConfirmRemove = async () => {
    const target = memberToRemove;
    if (!target) return;
    setMemberToRemove(null);
    await removeMember(target);
    setRefocus((n) => n + 1);
  };

  useEffect(() => {
    if (!refocus) return;
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return;
    const target = membersHeadingRef.current?.isConnected ? membersHeadingRef.current : (listRef.current?.querySelector('button') || nameRef.current);
    target?.focus();
  }, [refocus]);

  const candidates = directory.filter((u) => !members.some((m) => m.user_id === u.id) && !invites.some((i) => i.user_id === u.id));

  const removeShelf = (shelf) => {
    setShelfToDelete(shelf);
  };

  const handleConfirmDelete = async () => {
    if (!shelfToDelete) return;
    const target = shelfToDelete;
    setShelfToDelete(null);
    const res = await run(() => api.del(`/api/shelves/${target.id}`), t('Regal gelöscht'));
    if (res) closeShelf();
    // members who had no other shelf got an empty one of their own
    const names = (res?.personal_shelves || []).filter((n) => n !== user?.username);
    if (names.length) notify.info(t('{names} hatten kein anderes Regal und haben jetzt ein eigenes, leeres.', { names: names.join(', ') }));
    setRefocus((n) => n + 1);
  };

  const current = shelves?.find((s) => s.id === open) || null;
  const ownerTotal = members.filter((m) => m.role === 'owner').length;
  const soleOwner = (m) => m.user_id === user?.id && m.role === 'owner' && ownerTotal <= 1;

  return (
    <ToolDialog id="shelves-modal" title={t('Regale')} subtitle={t('Sammlungen teilen und trennen')} Icon={Library} onClose={onClose} busy={busy}>
      {error && <p role="alert" className="text-sm text-red-300 mb-3">{error}</p>}
      {myInvites.length > 0 && (
        <section aria-labelledby={invitesId} id="shelf-invites-list" className="mb-5 rounded-2xl border border-sky-500/40 bg-sky-950/40 p-3 space-y-2">
          <h3 id={invitesId} className="text-xs font-bold text-slate-200">{t('Einladungen ({n})', { n: myInvites.length })}</h3>
          <ul className="divide-y divide-slate-800">
            {myInvites.map((invite) => (
              <li key={invite.id} className="py-2 first:pt-0 last:pb-0 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: invite.color }} aria-hidden="true" />
                <span className="flex-1 min-w-[12rem] text-sm text-slate-100">
                  <span className="font-semibold break-words [overflow-wrap:anywhere]">„{invite.shelf_name}“</span>
                  <span className="text-xs text-slate-400"> · {invite.invited_by ? t('von {name}', { name: invite.invited_by }) : null}{invite.invited_by ? ' · ' : ''}{t('als {role}', { role: ROLE_LABEL[invite.role]?.() || invite.role })} · {formatCount(invite.series_count, 'Reihe', 'Reihen')}</span>
                  <span className="block text-[11px] text-slate-400 mt-0.5">{inviteRoleText(invite)}</span>
                </span>
                <span className="flex gap-2 ml-auto">
                  <button type="button" className="btn-secondary text-xs px-3 min-h-[40px]" disabled={busy} onClick={() => answerInvite(invite, false)}>{t('Ablehnen')}</button>
                  <button type="button" className="btn-primary text-xs px-3 min-h-[40px]" disabled={busy} onClick={() => answerInvite(invite, true)}>{t('Annehmen')}</button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {canCreate && (
        <form onSubmit={create} className="flex gap-2 mb-5">
          <label htmlFor={nameId} className="sr-only">{t('Neues Regal')}</label>
          <input id={nameId} ref={nameRef} className="input-field flex-1" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder={t('Neues Regal')} />
          <button type="submit" className="btn-primary text-xs px-4 py-2" disabled={busy || !name.trim()}>{t('Anlegen')}</button>
        </form>
      )}
      <ul ref={listRef} className="space-y-2">
        {(shelves || []).map((shelf) => (
          <li key={shelf.id} className="rounded-2xl border border-slate-700/80 bg-slate-900/60">
            <button type="button" onClick={() => (open === shelf.id ? closeShelf() : openShelf(shelf))} aria-expanded={open === shelf.id}
              className="w-full flex items-center gap-3 p-3 text-left">
              <span className="w-3 h-3 rounded-full shrink-0" style={{ background: shelf.color }} aria-hidden="true" />
              <span className="font-bold text-white truncate flex-1">{shelf.name}</span>
              <span className="text-xs text-slate-400">{ROLE_LABEL[shelf.role]?.() || shelf.role} · {formatCount(shelf.series_count, 'Reihe', 'Reihen')}</span>
            </button>
            {current?.id === shelf.id && (
              <div className="px-3 pb-3 space-y-3">
                {shelf.role === 'owner' && (renaming ? (
                  <form onSubmit={saveShelf} className="flex flex-wrap items-center gap-2">
                    <label htmlFor={renameId} className="sr-only">{t('Name des Regals')}</label>
                    <input id={renameId} className="input-field flex-1 min-w-[8rem]" value={editName} maxLength={80} onChange={(e) => setEditName(e.target.value)} />
                    <label htmlFor={colorId} className="sr-only">{t('Farbe')}</label>
                    <input id={colorId} type="color" className="h-9 w-10 shrink-0 rounded-lg bg-transparent" value={editColor} onChange={(e) => setEditColor(e.target.value)} />
                    <button type="submit" className="btn-primary text-xs px-3 py-2" disabled={busy || !editName.trim()}>{t('Speichern')}</button>
                    <button type="button" className="btn-secondary text-xs px-3 py-2" onClick={() => setRenaming(false)} disabled={busy}>{t('Abbrechen')}</button>
                  </form>
                ) : (
                  <button type="button" className="btn-secondary text-xs px-3 py-2 flex items-center gap-1.5" onClick={() => setRenaming(true)} disabled={busy}>
                    <Pencil className="w-3.5 h-3.5" aria-hidden="true" /> {t('Umbenennen')}
                  </button>
                ))}
                <h3 ref={membersHeadingRef} tabIndex={-1} className="text-xs font-bold text-slate-300 focus:outline-none">{t('Mitglieder')}</h3>
                <ul className="space-y-1.5">
                  {members.map((m) => (
                    <li key={m.user_id} className="flex items-center gap-2 text-sm">
                      <span className="flex-1 truncate text-slate-200">{m.username}</span>
                      {shelf.role === 'owner' && !soleOwner(m) && rolesFor(m, capped).length > 1 ? (
                        <select className="input-field !w-auto shrink-0 text-xs py-1" value={m.role} aria-label={`${m.username}: ${t('Rolle')}`} onChange={(e) => setRole(m, e.target.value)} disabled={busy}>
                          {rolesFor(m, capped).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]()}</option>)}
                        </select>
                      ) : <span className="text-xs text-slate-400">{ROLE_LABEL[m.role]?.() || m.role}</span>}
                      {(shelf.role === 'owner' || m.user_id === user?.id) && !soleOwner(m) && (
                        <button type="button" className="hit-44 text-slate-400 hover:text-red-300 p-1" onClick={() => setMemberToRemove(m)} disabled={busy}
                          aria-label={`${m.username}: ${t('Entfernen')}`} title={t('Entfernen')}>
                          <Trash2 className="w-4 h-4" aria-hidden="true" />
                        </button>
                      )}
                    </li>
                  ))}
                  {shelf.role === 'owner' && invites.map((invite) => (
                    <li key={`invite-${invite.id}`} className="flex items-center gap-2 text-sm rounded-xl border border-dashed border-amber-600/70 bg-amber-900/20 px-2.5 py-1">
                      <Mail className="w-4 h-4 text-amber-300 shrink-0" aria-hidden="true" />
                      <span className="flex-1 min-w-0 text-slate-200">
                        <span className="truncate">{invite.username}</span>
                        <span className="text-xs font-semibold text-amber-200"> · {t('Eingeladen als {role}, wartet auf Antwort', { role: ROLE_LABEL[invite.role]?.() || invite.role })}</span>
                      </span>
                      <button type="button" className="min-h-[44px] px-2 text-xs font-semibold text-rose-300 hover:text-rose-200 shrink-0" onClick={() => withdrawInvite(invite)} disabled={busy}
                        aria-label={`${invite.username}: ${t('Einladung zurückziehen')}`}>
                        {t('Zurückziehen')}
                      </button>
                    </li>
                  ))}
                </ul>
                {members.some(soleOwner) && (
                  <p className="text-[11px] text-slate-400">{t('Du bist der einzige Verwalter dieses Regals. Gib zuerst jemand anderem die Rolle „{role}“, bevor du deine Rolle änderst oder das Regal verlässt.', { role: ROLE_LABEL.owner() })}</p>
                )}
                {shelf.role === 'owner' && (
                  <>
                    <form onSubmit={addMember} className="flex flex-wrap gap-2">
                      <label htmlFor={memberId} className="sr-only">{t('Benutzername')}</label>
                      <input id={memberId} className="input-field flex-1 min-w-[8rem]" value={newMember} onChange={(e) => setNewMember(e.target.value)} placeholder={t('Benutzername')} list={listId} autoComplete="off" />
                      <datalist id={listId}>
                        {candidates.map((u) => <option key={u.id} value={u.username} />)}
                      </datalist>
                      <label htmlFor={roleId} className="sr-only">{t('Rolle')}</label>
                      <select id={roleId} className="input-field w-auto" value={newRole} onChange={(e) => setNewRole(e.target.value)}>
                        {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]()}</option>)}
                      </select>
                      <button type="submit" className="btn-primary text-xs px-3 py-2 flex items-center gap-1.5" disabled={busy || !newMember.trim()}>
                        <Mail className="w-3.5 h-3.5" aria-hidden="true" /> {t('Einladen')}
                      </button>
                    </form>
                    <p className="text-[11px] text-slate-400">{t('Die Person bekommt eine Einladung und sieht das Regal erst, wenn sie annimmt. Erst danach seht ihr gegenseitig euren Lesestand bei Reihen dieses Regals.')}</p>
                    {!isLocalMode() && <ShelfSharePanel shelf={shelf} />}
                    {!shelf.is_default && (
                      <button type="button" className="btn-secondary text-xs px-3 py-2 text-red-300" onClick={() => removeShelf(shelf)} disabled={busy}>{t('Regal löschen')}</button>
                    )}
                  </>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
      {isAdmin && others.length > 0 && (
        <section aria-labelledby={othersId} className="mt-5">
          <h3 id={othersId} className="text-xs font-bold text-slate-300">{t('Andere Regale')}</h3>
          <p className="text-[11px] text-slate-400 mt-0.5 mb-2">{t('Regale, in denen du kein Mitglied bist. Du siehst nur Name, Verwalter und Anzahl der Reihen, nicht den Inhalt.')}</p>
          <ul className="space-y-1.5">
            {others.map((shelf) => (
              <li key={shelf.id} className="flex items-center gap-3 rounded-xl border border-slate-800 px-3 py-2 text-sm">
                <span className="w-3 h-3 rounded-full shrink-0" style={{ background: shelf.color }} aria-hidden="true" />
                <span className="font-semibold text-slate-200 truncate flex-1">{shelf.name}</span>
                <span className="text-xs text-slate-400 text-right">
                  {shelf.managers?.length ? t('Verwalter: {names}', { names: shelf.managers.join(', ') }) : t('ohne Verwalter')} · {formatCount(shelf.series_count, 'Reihe', 'Reihen')}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {memberToRemove && (
        <ConfirmDialog
          isOpen
          title={memberToRemove.user_id === user?.id ? t('Regal verlassen') : t('Mitglied entfernen')}
          message={memberRemovalText(memberToRemove, { self: memberToRemove.user_id === user?.id })}
          confirmLabel={memberToRemove.user_id === user?.id ? t('Verlassen') : t('Entfernen')}
          cancelLabel={t('Abbrechen')}
          busy={busy}
          onConfirm={handleConfirmRemove}
          onCancel={() => setMemberToRemove(null)}
        />
      )}
      {shelfToDelete && (
        <ConfirmDialog
          isOpen={Boolean(shelfToDelete)}
          title={t('Regal löschen')}
          message={t('Regal „{name}“ wirklich löschen? Was von diesem Regal noch im Papierkorb liegt, wird dabei endgültig gelöscht.', { name: shelfToDelete.name })}
          confirmLabel={t('Löschen')}
          cancelLabel={t('Abbrechen')}
          busy={busy}
          onConfirm={handleConfirmDelete}
          onCancel={() => setShelfToDelete(null)}
        />
      )}
    </ToolDialog>
  );
}
