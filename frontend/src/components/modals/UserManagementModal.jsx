import { useState, useEffect, useRef, useId } from 'react';
import { Users, UserPlus, Shield, ShieldOff, User, Lock, X, Trash, KeyRound, RefreshCw, Library } from 'lucide-react';
import useDialogA11y from '../../hooks/useDialogA11y';
import { apiFetch, failureText, rememberToken } from '../../utils/api';
import { formatDay } from '../../utils/format';
import { parseUtcTimestamp } from './statsFormat';
import { t, tn } from '../../i18n/index.js';
import { serverText } from '../../i18n/serverText.js';
import ConfirmDialog from './ConfirmDialog';

const MIN_PASSWORD_LENGTH = 8;
const EMPTY_USER = {
  username: '',
  password: '',
  role: 'editor',
  shelf_mode: 'household',
  share_with_user_id: '',
  share_role: 'editor'
};
// i18n
const SESSION_EXPIRED = 'Deine Sitzung ist abgelaufen oder ungültig. Bitte lade die Seite neu und melde dich an.';
// i18n
const ROLE_LABELS = { admin: 'Admin', editor: 'Editor', visitor: 'Gast', guest: 'Gast' };
// i18n
const ROLE_OPTIONS = [
  ['editor', 'Editor'],
  ['visitor', 'Gast'],
  ['admin', 'Admin']
];

// where a new account starts (POST /api/users shelf_mode); 'household' only for an owner of the household shelf, no
// shelf of its own for a read-only account (it could not fill it; the server refuses that too)
const SHELF_MODES = ['household', 'personal', 'share_same', 'share_mutual'];
const OWN_SHELF_MODES = new Set(['personal', 'share_mutual']);
// i18n
const SHELF_MODE_TEXT = {
  household: { title: 'Haushaltsregal', text: 'Wird Mitglied der gemeinsamen Sammlung „{name}“, die alle im Haushalt sehen (Standard).' },
  personal: { title: 'Eigenes Regal', text: 'Startet mit einer eigenen, leeren Sammlung. Nur das neue Konto sieht sie in der App, auch Admins nicht; Backups enthalten sie trotzdem.' },
  share_same: { title: 'Regal eines Benutzers mitnutzen', text: 'Wird Mitglied im Regal des gewählten Benutzers; das geht nur bei Regalen, die dir gehören.' },
  share_mutual: { title: 'Gegenseitig mit dir teilen', text: 'Bekommt ein eigenes Regal und Zugriff auf deins; du bekommst Zugriff auf das neue Regal.' }
};

// i18n
const CONFIRM_HINT = 'Bei Administratorkonten ist dein eigenes Passwort nötig. Falsche Eingaben zählen wie fehlgeschlagene Anmeldungen.';
const CONFIRM_CODES = new Set(['WRONG_PASSWORD', 'TOO_MANY_ATTEMPTS']);

const isReadOnlyRole = (role) => role === 'visitor' || role === 'guest';
const isConfirmError = (data) => CONFIRM_CODES.has(data?.code);
const roleLabel = (role) => (ROLE_LABELS[role] ? t(ROLE_LABELS[role]) : role);
const formatCreated = (value) => {
  const date = parseUtcTimestamp(value);
  return (date && formatDay(date)) || t('unbekannt');
};

async function readJson(res) {
  try {
    return JSON.parse(await res.text());
  } catch (_) {
    return null;
  }
}

function errorMessage(res, data, fallback) {
  if (res.status === 401) return t(SESSION_EXPIRED);
  const server = serverText(data);
  if (server) return server;
  return failureText(fallback, res.status);
}

function ConfirmPasswordField({ id, username, value, onChange, error, inputRef, autoFocus = false, labelClassName }) {
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;
  return (
    <div>
      <label htmlFor={id} className={labelClassName}>{t('Passwort zur Bestätigung')}</label>
      <input type="text" name="username" autoComplete="username" value={username || ''} readOnly hidden className="text-base" />
      <input
        id={id}
        ref={inputRef}
        name="current-password"
        type="password"
        autoComplete="current-password"
        required
        autoFocus={autoFocus}
        className="input-field text-base sm:text-xs py-1.5"
        value={value}
        onChange={e => onChange(e.target.value)}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={error ? `${errorId} ${hintId}` : hintId}
      />
      {error && <p id={errorId} role="alert" className="mt-1 text-[11px] text-red-300">{error}</p>}
      <p id={hintId} className="mt-1 text-[10px] text-slate-400">{t(CONFIRM_HINT)}</p>
    </div>
  );
}

export default function UserManagementModal({ isOpen, onClose, currentUser }) {
  const [usersList, setUsersList] = useState([]);
  const [usersLoaded, setUsersLoaded] = useState(false);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [listError, setListError] = useState('');
  const [userError, setUserError] = useState('');
  const [userSuccess, setUserSuccess] = useState('');
  const [newUser, setNewUser] = useState(EMPTY_USER);
  const [creatingUser, setCreatingUser] = useState(false);
  const [pendingIds, setPendingIds] = useState({});
  const [resetTargetId, setResetTargetId] = useState(null);
  const [resetPassword, setResetPassword] = useState('');
  const [promoteTargetId, setPromoteTargetId] = useState(null);
  const [factorTargetId, setFactorTargetId] = useState(null);
  const factorOpenerRef = useRef(null);
  const factorFormRef = useRef(null);
  // the user list scrolls in a short box: an opened question shows its buttons too
  useEffect(() => {
    if (factorTargetId !== null) factorFormRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [factorTargetId]);
  const [rowConfirm, setRowConfirm] = useState('');
  const [rowConfirmError, setRowConfirmError] = useState('');
  const [createConfirm, setCreateConfirm] = useState('');
  const [createConfirmError, setCreateConfirmError] = useState('');
  const rowConfirmRef = useRef(null);
  const createConfirmRef = useRef(null);
  const promoteOpenerRef = useRef(null);
  const usersRequestRef = useRef(0);
  const fieldId = useId();
  // the caller's shelves: the household option needs the owner role in the default shelf (the server checks it too)
  const [ownShelves, setOwnShelves] = useState(null);
  const defaultShelf = Array.isArray(ownShelves) ? ownShelves.find((s) => s.is_default) || null : null;
  const householdAllowed = !Array.isArray(ownShelves) || defaultShelf?.role === 'owner';
  const shelfModes = SHELF_MODES.filter((mode) => (mode !== 'household' || householdAllowed)
    && !(isReadOnlyRole(newUser.role) && OWN_SHELF_MODES.has(mode)));
  const shelfMode = shelfModes.includes(newUser.shelf_mode) ? newUser.shelf_mode : shelfModes[0];
  const sharing = shelfMode === 'share_same' || shelfMode === 'share_mutual';

  const setPending = (id, value) => setPendingIds(prev => {
    const next = { ...prev };
    if (value) next[id] = value; else delete next[id];
    return next;
  });

  const showResult = (error, success = '') => {
    setUserError(error);
    setUserSuccess(success);
  };

  const rejectConfirm = (inputRef, setError, message) => {
    setError(message);
    inputRef.current?.focus();
  };

  const clearRowConfirm = () => {
    setRowConfirm('');
    setRowConfirmError('');
  };

  const closePromote = () => {
    setPromoteTargetId(null);
    clearRowConfirm();
  };

  const fetchUsers = async () => {
    const id = ++usersRequestRef.current;
    setLoadingUsers(true);
    setListError('');
    try {
      const res = await apiFetch('/api/users');
      const data = await readJson(res);
      if (id !== usersRequestRef.current) return;
      if (res.ok && Array.isArray(data)) {
        setUsersList(data);
        setUsersLoaded(true);
      } else {
        setListError(res.ok ? t('Benutzerliste konnte nicht geladen werden.') : errorMessage(res, data, t('Benutzerliste konnte nicht geladen werden')));
      }
    } catch (_) {
      if (id === usersRequestRef.current) setListError(t('Netzwerkfehler beim Laden der Benutzerliste.'));
    } finally {
      if (id === usersRequestRef.current) setLoadingUsers(false);
    }
  };

  useEffect(() => {
    usersRequestRef.current++;
    if (isOpen) {
      showResult('');
      setNewUser(EMPTY_USER);
      setUsersList([]);
      setUsersLoaded(false);
      setListError('');
      setPendingIds({});
      setResetTargetId(null);
      setResetPassword('');
      setPromoteTargetId(null);
      clearRowConfirm();
      setCreateConfirm('');
      setCreateConfirmError('');
      fetchUsers();
      setOwnShelves(null);
      let active = true;
      apiFetch('/api/shelves')
        .then(async (res) => (res.ok ? readJson(res) : null))
        .then((data) => { if (active && Array.isArray(data?.shelves)) setOwnShelves(data.shelves); })
        .catch(() => {});
      return () => { active = false; };
    }
    return undefined;
  }, [isOpen]);

  const handleCreateUser = async (e) => {
    e.preventDefault();
    setCreateConfirmError('');
    if (!newUser.username.trim() || !newUser.password) {
      showResult(t('Bitte Benutzername und Passwort eingeben.'));
      return;
    }
    if (newUser.password.length < MIN_PASSWORD_LENGTH) {
      showResult(tn('Passwort muss mindestens {n} Zeichen lang sein.', 'Passwort muss mindestens {n} Zeichen lang sein.', MIN_PASSWORD_LENGTH));
      return;
    }

    if (shelfMode === 'share_same' && !newUser.share_with_user_id) {
      showResult(t('Bitte wähle einen Benutzer zum Teilen aus.'));
      return;
    }

    const confirming = newUser.role === 'admin';
    if (confirming && !createConfirm) {
      showResult('');
      rejectConfirm(createConfirmRef, setCreateConfirmError, t('Bitte das aktuelle Passwort eingeben'));
      return;
    }

    const payload = {
      username: newUser.username.trim(),
      password: newUser.password,
      role: newUser.role,
      shelf_mode: shelfMode,
      share_with_user_id: shelfMode === 'share_same' ? newUser.share_with_user_id : shelfMode === 'share_mutual' ? currentUser?.id : undefined,
      share_role: sharing ? (isReadOnlyRole(newUser.role) ? 'viewer' : newUser.share_role) : undefined
    };

    setCreatingUser(true);
    showResult('');

    try {
      const res = await apiFetch('/api/users', {
        method: 'POST',
        body: confirming ? { ...payload, current_password: createConfirm } : payload
      });
      const data = await readJson(res);
      if (res.ok) {
        showResult('', t('Benutzer „{username}“ erfolgreich angelegt!', { username: newUser.username.trim() }));
        setNewUser(EMPTY_USER);
        setCreateConfirm('');
        await fetchUsers();
      } else if (confirming && isConfirmError(data)) {
        rejectConfirm(createConfirmRef, setCreateConfirmError, errorMessage(res, data, t('Fehler beim Erstellen des Benutzers')));
      } else {
        showResult(errorMessage(res, data, t('Fehler beim Erstellen des Benutzers')));
      }
    } catch (_) {
      showResult(t('Netzwerkfehler beim Erstellen des Benutzers.'));
    } finally {
      setCreatingUser(false);
    }
  };

  const handleRoleChange = async (target, role, currentPassword = null) => {
    if (role === target.role) return;
    const confirming = currentPassword !== null;
    showResult('');
    setPending(target.id, 'role');
    try {
      const res = await apiFetch(`/api/users/${target.id}`, {
        method: 'PUT',
        body: confirming ? { role, current_password: currentPassword } : { role }
      });
      const data = await readJson(res);
      if (res.ok) {
        const newRole = data?.user?.role || role;
        setUsersList(prev => prev.map(u => (u.id === target.id ? { ...u, role: newRole } : u)));
        if (confirming) closePromote();
        showResult('', t('Rolle von „{username}“ ist jetzt {role}.', { username: target.username, role: roleLabel(newRole) }));
      } else if (confirming && isConfirmError(data)) {
        rejectConfirm(rowConfirmRef, setRowConfirmError, errorMessage(res, data, t('Rolle konnte nicht geändert werden')));
      } else {
        if (confirming) closePromote();
        showResult(errorMessage(res, data, t('Rolle konnte nicht geändert werden')));
        if (res.status === 404 || res.status === 409) fetchUsers();
      }
    } catch (_) {
      showResult(t('Netzwerkfehler beim Ändern der Rolle.'));
    } finally {
      setPending(target.id, null);
    }
  };

  const handleRoleSelect = (target, role, select) => {
    if (role === 'admin' && target.role !== 'admin') {
      showResult('');
      setResetTargetId(null);
      setResetPassword('');
      setFactorTargetId(null);
      clearRowConfirm();
      promoteOpenerRef.current = select;
      setPromoteTargetId(target.id);
      return;
    }
    if (promoteTargetId === target.id) closePromote();
    handleRoleChange(target, role);
  };

  const cancelPromote = () => {
    closePromote();
    promoteOpenerRef.current?.focus();
  };

  const handlePromote = (e, target) => {
    e.preventDefault();
    setRowConfirmError('');
    if (!rowConfirm) {
      rejectConfirm(rowConfirmRef, setRowConfirmError, t('Bitte das aktuelle Passwort eingeben'));
      return;
    }
    handleRoleChange(target, 'admin', rowConfirm);
  };

  const openReset = (target) => {
    setResetTargetId(prev => (prev === target.id ? null : target.id));
    setResetPassword('');
    setFactorTargetId(null);
    closePromote();
  };

  // "Zweiten Faktor zurücksetzen": only for another account with the second factor on, always with the own password
  const openFactorReset = (target, button) => {
    showResult('');
    setResetTargetId(null);
    setResetPassword('');
    closePromote();
    factorOpenerRef.current = button;
    setFactorTargetId(prev => (prev === target.id ? null : target.id));
  };

  const closeFactorReset = (refocus = true) => {
    setFactorTargetId(null);
    clearRowConfirm();
    if (refocus) factorOpenerRef.current?.focus();
  };

  const handleFactorReset = async (e, target) => {
    e.preventDefault();
    setRowConfirmError('');
    if (!rowConfirm) {
      rejectConfirm(rowConfirmRef, setRowConfirmError, t('Bitte das aktuelle Passwort eingeben'));
      return;
    }
    setPending(target.id, 'two-factor');
    try {
      const res = await apiFetch(`/api/users/${target.id}/two-factor/reset`, { method: 'POST', body: { current_password: rowConfirm } });
      const data = await readJson(res);
      if (res.ok) {
        setUsersList(prev => prev.map(u => (u.id === target.id ? { ...u, two_factor: false } : u)));
        closeFactorReset(false);
        showResult('', t('Der zweite Faktor von „{username}“ ist aus. {username} meldet sich jetzt nur mit dem Passwort an.', { username: target.username }));
      } else if (isConfirmError(data)) {
        rejectConfirm(rowConfirmRef, setRowConfirmError, errorMessage(res, data, t('Der zweite Faktor konnte nicht zurückgesetzt werden.')));
      } else {
        closeFactorReset(false);
        showResult(errorMessage(res, data, t('Der zweite Faktor konnte nicht zurückgesetzt werden.')));
        if (res.status === 404 || res.status === 409) fetchUsers();
      }
    } catch (_) {
      showResult(t('Netzwerkfehler – bitte erneut versuchen.'));
    } finally {
      setPending(target.id, null);
    }
  };

  const closeReset = () => {
    setResetTargetId(null);
    setResetPassword('');
    clearRowConfirm();
  };

  const handleResetPassword = async (e, target) => {
    e.preventDefault();
    const confirming = target.role === 'admin';
    setRowConfirmError('');
    if (resetPassword.length < MIN_PASSWORD_LENGTH) {
      showResult(tn('Passwort muss mindestens {n} Zeichen lang sein.', 'Passwort muss mindestens {n} Zeichen lang sein.', MIN_PASSWORD_LENGTH));
      return;
    }
    showResult('');
    if (confirming && !rowConfirm) {
      rejectConfirm(rowConfirmRef, setRowConfirmError, t('Bitte das aktuelle Passwort eingeben'));
      return;
    }
    setPending(target.id, 'password');
    try {
      const res = await apiFetch(`/api/users/${target.id}`, {
        method: 'PUT',
        body: confirming ? { password: resetPassword, current_password: rowConfirm } : { password: resetPassword }
      });
      const data = await readJson(res);
      if (res.ok) {
        // only an own reset answers with a token: it revokes the old one, and the app build continues with the new one
        rememberToken(data, { rotate: true });
        closeReset();
        showResult('', t('Neues Passwort für „{username}“ gesetzt. {username} wurde auf allen Geräten abgemeldet.', { username: target.username }));
      } else if (confirming && isConfirmError(data)) {
        rejectConfirm(rowConfirmRef, setRowConfirmError, errorMessage(res, data, t('Passwort konnte nicht zurückgesetzt werden')));
      } else {
        showResult(errorMessage(res, data, t('Passwort konnte nicht zurückgesetzt werden')));
        if (res.status === 404 || res.status === 409) fetchUsers();
      }
    } catch (_) {
      showResult(t('Netzwerkfehler beim Zurücksetzen des Passworts.'));
    } finally {
      setPending(target.id, null);
    }
  };

  const [deleteTarget, setDeleteTarget] = useState(null);

  const handleDeleteUser = async (target) => {
    showResult('');
    setPending(target.id, 'delete');
    try {
      const res = await apiFetch(`/api/users/${target.id}`, { method: 'DELETE' });
      const data = await readJson(res);
      if (res.ok) {
        setUsersList(prev => prev.filter(u => u.id !== target.id));
        if (resetTargetId === target.id) closeReset();
        if (promoteTargetId === target.id) closePromote();
        if (factorTargetId === target.id) closeFactorReset(false);
        showResult('', t('Benutzer „{username}“ wurde gelöscht.', { username: target.username }));
      } else {
        showResult(errorMessage(res, data, t('Fehler beim Löschen des Benutzers')));
        if (res.status === 404) fetchUsers();
      }
    } catch (_) {
      showResult(t('Netzwerkfehler beim Löschen des Benutzers.'));
    } finally {
      setPending(target.id, null);
    }
  };

  const dialogRef = useDialogA11y(isOpen);
  if (!isOpen) return null;

  const countLabel = listError ? ' (?)' : usersLoaded ? ` (${usersList.length})` : '';

  return (
    <div
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={t('Benutzerverwaltung')}
      tabIndex={-1}
      className="outline-none dialog-overlay z-50 bg-black/75 backdrop-blur-sm animate-fade-in"
    >
      <div className="dialog-box glass-panel max-w-2xl rounded-2xl sm:rounded-3xl p-5 sm:p-8 short:p-4 border border-slate-700/80 shadow-2xl relative">

        <div className="flex items-center justify-between mb-6 pb-4 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-purple-500/20 border border-purple-500/40 text-purple-400 flex items-center justify-center">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-xl font-bold text-white">{t('Benutzerverwaltung')}</h2>
              <p className="text-xs text-slate-400">{t('Verwalte Zugänge und lege neue Benutzer an')}</p>
            </div>
          </div>
          <button
            id="btn-close-users-modal-x"
            type="button"
            onClick={onClose}
            aria-label={t('Schließen')}
            className="hit-44 shrink-0 text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {userError && (
          <div role="alert" className="bg-red-500/15 border border-red-500/40 text-red-300 p-3.5 rounded-xl mb-5 text-sm flex items-center gap-2">
            <span>{userError}</span>
          </div>
        )}
        <div
          role="status"
          className={userSuccess ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 p-3.5 rounded-xl mb-5 text-sm flex items-center gap-2' : 'sr-only'}
        >
          {userSuccess && <span>{userSuccess}</span>}
        </div>

        <div className="bg-slate-950/60 p-4 sm:p-5 rounded-2xl border border-slate-800 mb-6">
          <h3 className="text-sm font-bold text-white mb-3 flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-brand-400" /> {t('Neuen Benutzer anlegen')}
          </h3>

          <form onSubmit={handleCreateUser} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor={`${fieldId}-name`} className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1">
                  {t('Benutzername')}
                </label>
                <input
                  id={`${fieldId}-name`}
                  name="new-user-name"
                  type="text"
                  placeholder={t('z.B. alex')}
                  autoComplete="off"
                  className="input-field text-base sm:text-xs py-2"
                  required
                  value={newUser.username}
                  onChange={e => setNewUser({ ...newUser, username: e.target.value })}
                />
              </div>

              <div>
                <label htmlFor={`${fieldId}-password`} className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1">
                  {t('Passwort')}
                </label>
                <input
                  id={`${fieldId}-password`}
                  name="new-user-password"
                  type="password"
                  placeholder={t('Mind. 8 Zeichen')}
                  autoComplete="new-password"
                  minLength={MIN_PASSWORD_LENGTH}
                  className="input-field text-base sm:text-xs py-2"
                  required
                  value={newUser.password}
                  onChange={e => setNewUser({ ...newUser, password: e.target.value })}
                />
              </div>

              <div className="sm:col-span-2">
                <label htmlFor={`${fieldId}-role`} className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1">
                  {t('Rolle')}
                </label>
                <select
                  id={`${fieldId}-role`}
                  className="input-field bg-slate-950 text-base sm:text-xs py-2 w-full"
                  value={newUser.role}
                  onChange={e => {
                    setNewUser({ ...newUser, role: e.target.value });
                    setCreateConfirm('');
                    setCreateConfirmError('');
                  }}
                >
                  <option value="editor">{t('Editor (Mangas verwalten)')}</option>
                  <option value="visitor">{t('Gast (Nur Lesezugriff)')}</option>
                  <option value="admin">{t('Administrator (Vollzugriff)')}</option>
                </select>
              </div>
            </div>

            <div className="pt-3 pb-1 border-t border-slate-800/80 space-y-3">
              <fieldset>
                <legend className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                  <Library className="w-3.5 h-3.5 text-brand-400" aria-hidden="true" />
                  {t('Sammlung / Regal-Zuordnung')}
                </legend>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {shelfModes.map((mode) => (
                    <label key={mode} className={`flex items-start gap-2.5 p-3 rounded-xl border text-xs cursor-pointer transition-all ${shelfMode === mode ? 'bg-brand-500/15 border-brand-500/50 text-slate-100 shadow-sm' : 'bg-slate-900/50 border-slate-800 text-slate-400 hover:text-slate-300 hover:border-slate-700'}`}>
                      <input
                        type="radio"
                        name="shelf_mode"
                        value={mode}
                        checked={shelfMode === mode}
                        onChange={() => setNewUser({ ...newUser, shelf_mode: mode })}
                        className="mt-0.5 text-brand-600 focus:ring-brand-500"
                      />
                      <div className="min-w-0">
                        <span className="font-semibold block text-white">{t(SHELF_MODE_TEXT[mode].title)}</span>
                        <span className="text-[11px] text-slate-400 leading-snug block mt-0.5">{t(SHELF_MODE_TEXT[mode].text, { name: defaultShelf?.name || t('Sammlung') })}</span>
                      </div>
                    </label>
                  ))}
                </div>
              </fieldset>

              {sharing && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-xl bg-slate-950/80 border border-slate-800 animate-fade-in">
                  {shelfMode === 'share_same' ? (
                    <div>
                      <label htmlFor={`${fieldId}-share-user`} className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1">
                        {t('Benutzer zum Teilen')}
                      </label>
                      <select
                        id={`${fieldId}-share-user`}
                        className="input-field bg-slate-900 text-base sm:text-xs py-1.5"
                        value={newUser.share_with_user_id}
                        onChange={e => setNewUser({ ...newUser, share_with_user_id: e.target.value })}
                        required
                      >
                        <option value="">{t('Benutzer auswählen...')}</option>
                        {[...usersList].sort((a, b) => (b.id === currentUser?.id) - (a.id === currentUser?.id)).map(u => (
                          <option key={u.id} value={u.id}>{u.id === currentUser?.id ? t('{username} (du)', { username: u.username }) : `${u.username} (${roleLabel(u.role)})`}</option>
                        ))}
                      </select>
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-300 self-center">{t('Geteilt wird mit dir ({username}).', { username: currentUser?.username || '' })}</p>
                  )}

                  <div>
                    <label htmlFor={`${fieldId}-share-role`} className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1">
                      {t('Rechte im geteilten Regal')}
                    </label>
                    <select
                      id={`${fieldId}-share-role`}
                      className="input-field bg-slate-900 text-base sm:text-xs py-1.5"
                      value={newUser.role === 'visitor' ? 'viewer' : newUser.share_role}
                      disabled={newUser.role === 'visitor'}
                      onChange={e => setNewUser({ ...newUser, share_role: e.target.value })}
                    >
                      <option value="editor">{t('Bearbeiter (Schreib- & Leserechte)')}</option>
                      <option value="viewer">{t('Leser / Gast (Reiner Lesezugriff)')}</option>
                    </select>
                    {newUser.role === 'visitor' && (
                      <p className="text-[10px] text-slate-400 mt-1">{t('Als Gast immer auf reinen Lesezugriff beschränkt.')}</p>
                    )}
                  </div>
                </div>
              )}
            </div>

            {newUser.role === 'admin' && (
              <div className="sm:max-w-xs">
                <ConfirmPasswordField
                  id={`${fieldId}-create-confirm`}
                  username={currentUser?.username}
                  value={createConfirm}
                  onChange={setCreateConfirm}
                  error={createConfirmError}
                  inputRef={createConfirmRef}
                  labelClassName="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1"
                />
              </div>
            )}

            <div className="flex justify-end pt-1">
              <button
                type="submit"
                className="btn-primary text-xs py-2 px-4 flex items-center gap-1.5"
                disabled={creatingUser}
              >
                {creatingUser ? (
                  <div aria-hidden="true" className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                ) : (
                  <UserPlus className="w-3.5 h-3.5" />
                )}
                {t('Benutzer erstellen')}
              </button>
            </div>
          </form>
        </div>

        <div>
          <h3 className="text-sm font-bold text-slate-200 mb-3 flex items-center gap-2">
            <Users className="w-4 h-4 text-slate-400" /> {t('Registrierte Benutzer')}{countLabel}
          </h3>

          {listError ? (
            <div role="alert" className="p-4 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 text-xs space-y-3 text-center">
              <p>{t('Die Benutzerliste konnte nicht geladen werden: {listError}', { listError })}</p>
              <button type="button" onClick={fetchUsers} disabled={loadingUsers} className="btn-secondary text-xs py-1.5 px-3 inline-flex items-center gap-1.5">
                <RefreshCw className={`w-3.5 h-3.5 ${loadingUsers ? 'animate-spin' : ''}`} aria-hidden="true" /> {t('Erneut laden')}
              </button>
            </div>
          ) : loadingUsers && !usersLoaded ? (
            <div aria-busy="true" className="p-6 text-center text-slate-400 text-xs">{t('Lade Benutzerliste...')}</div>
          ) : (
            <div className="space-y-2 max-h-60 overflow-y-auto overflow-x-hidden custom-scrollbar pr-1">
              {usersList.map(u => {
                const isSelf = u.id === currentUser?.id;
                const pending = pendingIds[u.id];
                const resetOpen = resetTargetId === u.id;
                const promoteOpen = promoteTargetId === u.id;
                const factorOpen = factorTargetId === u.id && Boolean(u.two_factor);
                const resetButtons = (
                  <>
                    <button type="submit" disabled={Boolean(pending)} className="btn-primary text-xs py-1.5 px-3">
                      {t('Zurücksetzen')}
                    </button>
                    <button type="button" onClick={closeReset} className="btn-secondary text-xs py-1.5 px-3">
                      {t('Abbrechen')}
                    </button>
                  </>
                );

                return (
                  <div key={u.id} className="p-3 rounded-xl bg-slate-900/60 border border-slate-800 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div className={`w-8 h-8 shrink-0 rounded-lg flex items-center justify-center font-bold text-xs ${
                          u.role === 'admin'
                            ? 'bg-purple-500/20 text-purple-300 border border-purple-500/30'
                            : isReadOnlyRole(u.role)
                            ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                            : 'bg-sky-500/20 text-sky-300 border border-sky-500/30'
                        }`}>
                          {u.role === 'admin' ? (
                            <Shield className="w-4 h-4" />
                          ) : isReadOnlyRole(u.role) ? (
                            <Lock className="w-4 h-4" />
                          ) : (
                            <User className="w-4 h-4" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-bold text-white truncate" title={u.username}>{u.username}</span>
                            {isSelf && (
                              <span className="shrink-0 text-[10px] bg-slate-800 text-slate-400 px-1.5 py-0.5 rounded border border-slate-700">
                                {t('Du')}
                              </span>
                            )}
                            {u.two_factor && (
                              <span className="shrink-0 text-[10px] font-bold bg-emerald-500/15 text-emerald-300 px-1.5 py-0.5 rounded border border-emerald-600/40" title={t('Anmeldung mit zweitem Faktor ist an')}>
                                {t('2FA')}
                              </span>
                            )}
                          </div>
                          <span className="text-[10px] text-slate-400">
                            {t('Erstellt am {date}', { date: formatCreated(u.created_at) })}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 [@media(pointer:coarse)]:gap-5 shrink-0 ml-auto">
                        {isSelf ? (
                          <span
                            className={`text-[10px] px-2.5 py-0.5 rounded-full font-bold uppercase tracking-wider border ${
                              u.role === 'admin'
                                ? 'bg-purple-500/20 text-purple-300 border-purple-500/40'
                                : isReadOnlyRole(u.role)
                                ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                                : 'bg-sky-500/20 text-sky-300 border-sky-500/40'
                            }`}
                            title={t('Die eigene Rolle kann hier nicht geändert werden')}
                          >
                            {roleLabel(u.role)}
                          </span>
                        ) : (
                          <select
                            aria-label={t('Rolle von {username}', { username: u.username })}
                            value={promoteOpen ? 'admin' : u.role}
                            disabled={Boolean(pending)}
                            onChange={e => handleRoleSelect(u, e.target.value, e.target)}
                            className="input-field bg-slate-950 text-base sm:text-[11px] py-1 px-2 w-auto"
                          >
                            {ROLE_OPTIONS.map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
                            {!ROLE_LABELS[u.role] || u.role === 'guest'
                              ? <option value={u.role}>{u.role === 'guest' ? t('Gast (alte Rolle)') : u.role}</option>
                              : null}
                          </select>
                        )}

                        {!isSelf && u.two_factor && (
                          <button
                            type="button"
                            onClick={e => openFactorReset(u, e.currentTarget)}
                            disabled={Boolean(pending)}
                            aria-expanded={factorOpen}
                            aria-label={t('Zweiten Faktor von {username} zurücksetzen', { username: u.username })}
                            title={t('Zweiten Faktor zurücksetzen')}
                            className="hit-44 p-1.5 hover:bg-slate-700/60 text-slate-400 hover:text-white rounded-lg transition-colors"
                          >
                            <ShieldOff className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        )}

                        {!isSelf && (
                          <button
                            type="button"
                            onClick={() => openReset(u)}
                            disabled={Boolean(pending)}
                            aria-expanded={resetOpen}
                            aria-label={t('Passwort von {username} zurücksetzen', { username: u.username })}
                            title={t('Passwort zurücksetzen')}
                            className="hit-44 p-1.5 hover:bg-slate-700/60 text-slate-400 hover:text-white rounded-lg transition-colors"
                          >
                            <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        )}

                        {!isSelf && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(u)}
                            disabled={Boolean(pending)}
                            className="hit-44 p-1.5 hover:bg-red-500/20 text-slate-400 hover:text-red-400 rounded-lg transition-colors"
                            title={t('Benutzer „{username}“ löschen', { username: u.username })}
                            aria-label={t('Benutzer {username} löschen', { username: u.username })}
                          >
                            <Trash className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>

                    {resetOpen && (
                      <form onSubmit={e => handleResetPassword(e, u)} className="mt-3 pt-3 border-t border-slate-800 space-y-2">
                        <label htmlFor={`${fieldId}-reset-${u.id}`} className="block text-[11px] font-semibold text-slate-400">
                          {t('Neues Passwort für {username}', { username: u.username })}
                        </label>
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            id={`${fieldId}-reset-${u.id}`}
                            type="password"
                            autoComplete="new-password"
                            placeholder={t('Neues Passwort')}
                            className="input-field text-base sm:text-xs py-1.5 flex-1 min-w-0"
                            value={resetPassword}
                            onChange={e => setResetPassword(e.target.value)}
                            autoFocus
                          />
                          {u.role !== 'admin' && resetButtons}
                        </div>
                        {u.role === 'admin' && (
                          <>
                            <ConfirmPasswordField
                              id={`${fieldId}-reset-confirm-${u.id}`}
                              username={currentUser?.username}
                              value={rowConfirm}
                              onChange={setRowConfirm}
                              error={rowConfirmError}
                              inputRef={rowConfirmRef}
                              labelClassName="block text-[11px] font-semibold text-slate-400 mb-1"
                            />
                            <div className="flex flex-wrap items-center gap-2">{resetButtons}</div>
                          </>
                        )}
                        <p className="text-[10px] text-slate-400">
                          {t('Mindestens {minPasswordLength} Zeichen. {username} wird danach auf allen Geräten abgemeldet.', { minPasswordLength: MIN_PASSWORD_LENGTH, username: u.username })}
                        </p>
                      </form>
                    )}

                    {factorOpen && (
                      <form
                        ref={factorFormRef}
                        onSubmit={e => handleFactorReset(e, u)}
                        onKeyDown={e => {
                          if (e.key !== 'Escape') return;
                          e.preventDefault();
                          e.stopPropagation();
                          closeFactorReset();
                        }}
                        className="mt-3 pt-3 border-t border-slate-800 space-y-2"
                      >
                        <p className="text-[11px] text-slate-300">
                          {t('Zweiten Faktor von „{username}“ ausschalten? {username} meldet sich danach nur mit dem Passwort an und kann den zweiten Faktor neu einrichten. Bestehende Anmeldungen bleiben.', { username: u.username })}
                        </p>
                        <ConfirmPasswordField
                          id={`${fieldId}-factor-${u.id}`}
                          username={currentUser?.username}
                          value={rowConfirm}
                          onChange={setRowConfirm}
                          error={rowConfirmError}
                          inputRef={rowConfirmRef}
                          autoFocus
                          labelClassName="block text-[11px] font-semibold text-slate-400 mb-1"
                        />
                        <div className="flex flex-wrap items-center gap-2">
                          <button type="submit" disabled={Boolean(pending)} className="btn-danger text-xs py-1.5 px-3">
                            {t('Zurücksetzen')}
                          </button>
                          <button type="button" onClick={() => closeFactorReset()} className="btn-secondary text-xs py-1.5 px-3">
                            {t('Abbrechen')}
                          </button>
                        </div>
                      </form>
                    )}

                    {promoteOpen && (
                      <form
                        onSubmit={e => handlePromote(e, u)}
                        onKeyDown={e => {
                          if (e.key !== 'Escape') return;
                          e.preventDefault();
                          e.stopPropagation();
                          cancelPromote();
                        }}
                        className="mt-3 pt-3 border-t border-slate-800 space-y-2"
                      >
                        <p className="text-[11px] font-semibold text-slate-300">
                          {t('Rolle von „{username}“ auf Admin ändern', { username: u.username })}
                        </p>
                        <ConfirmPasswordField
                          id={`${fieldId}-promote-${u.id}`}
                          username={currentUser?.username}
                          value={rowConfirm}
                          onChange={setRowConfirm}
                          error={rowConfirmError}
                          inputRef={rowConfirmRef}
                          autoFocus
                          labelClassName="block text-[11px] font-semibold text-slate-400 mb-1"
                        />
                        <div className="flex flex-wrap items-center gap-2">
                          <button type="submit" disabled={Boolean(pending)} className="btn-primary text-xs py-1.5 px-3">
                            {t('Bestätigen')}
                          </button>
                          <button type="button" onClick={cancelPromote} className="btn-secondary text-xs py-1.5 px-3">
                            {t('Abbrechen')}
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          <p className="text-[10px] text-slate-400 mt-2">{t('Dein eigenes Passwort änderst du im Kontomenü oben rechts („Einstellungen“, Reiter „Konto“).')}</p>
        </div>

        <div className="flex justify-end pt-5 mt-5 border-t border-slate-800">
          <button
            id="btn-close-users-modal"
            type="button"
            onClick={onClose}
            className="btn-secondary text-xs"
          >
            {t('Schließen')}
          </button>
        </div>

      </div>

      <ConfirmDialog
        isOpen={deleteTarget !== null}
        title={t('Benutzer {username} löschen', { username: deleteTarget?.username ?? '' })}
        message={t('Möchtest du den Benutzer „{username}“ wirklich löschen? Sein Lesestatus wird gelöscht; Bände, die nur dieser Benutzer besitzt, gehen an einen Verwalter oder ein anderes Mitglied ihres Regals über. Ist dort niemand mehr, gelten sie als „Fehlt“.', { username: deleteTarget?.username ?? '' })}
        confirmLabel={t('Löschen')}
        cancelLabel={t('Abbrechen')}
        onConfirm={() => {
          const target = deleteTarget;
          setDeleteTarget(null);
          if (target) handleDeleteUser(target);
        }}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
