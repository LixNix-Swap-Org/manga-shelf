import { lazy, Suspense, useState, useEffect, useCallback, useId } from 'react';
import { BellRing, EyeOff, KeyRound, Server, Settings, SlidersHorizontal, User, X } from 'lucide-react';
import useDialogA11y from '../../hooks/useDialogA11y';
import useTabList from '../../hooks/useTabList';
import useAccountDefaults, { LENT_REMINDER_CHOICES, rememberAccountDefaults } from '../../hooks/useAccountDefaults';
import api, { apiFetch, isLocalMode, readJson, rememberToken } from '../../utils/api';
import { notify } from '../../utils/notify';
import { ANIME_SYNC_EVENT } from '../../utils/shareIntake';
import ApiKeyCard from './ApiKeyCard';
import FrameShelfSyncCard from './FrameShelfSyncCard';
import TmdbAttribution from '../TmdbAttribution';
import { WATCH_BUILD, watchAvailable } from '../../app/watch/watchState';
import { REMINDER_BUILD, canRemind, remindersAvailable } from '../../app/reminders/reminderState';
import { canWebPush } from '../../utils/webPush';
import LanguageSelect from '../common/LanguageSelect';
import { t, tn } from '../../i18n/index.js';
import { serverText } from '../../i18n/serverText.js';
import { markReopenAccount } from '../../i18n/preference.js';
import { useDefaultLanguage } from '../common/LanguagePill';
import { EDITION_LANGUAGES, languageName, setDefaultLanguage, withCurrent } from '../../utils/editions';
import { CalendarFeeds, DevicesSection, ResetViewField, SettingsHelp, SettingsSection, SettingsSubheading, SignedInAs, WhoSeesWhat } from './SettingsExtras';
import { OPEN_SYSTEM_EVENT } from '../../utils/adminNotices';

// apps only (feature-detected): the Crunchyroll history card and its sync code load on demand; other builds drop them
const CrunchyrollCard = WATCH_BUILD ? lazy(() => import('../../app/watch/CrunchyrollCard')) : null;
// apps with the LocalNotifications plugin only: the switch of the release-day reminders
const ReminderSwitch = REMINDER_BUILD ? lazy(() => import('../../app/reminders/ReminderSwitch')) : null;
// browsers: the same reminders by Web Push from the server (utils/webPush.js)
const WebPushSwitch = REMINDER_BUILD ? null : lazy(() => import('./WebPushSwitch'));

/** Own password change (PUT /api/auth/password): current password, new password twice. Other devices are logged out. */
function PasswordForm({ onClose }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (next !== repeat) {
      setError(t('Die beiden neuen Passwörter sind nicht gleich.'));
      return;
    }
    setSaving(true);
    try {
      const res = await apiFetch('/api/auth/password', {
        method: 'PUT',
        body: { current_password: current, new_password: next }
      });
      const data = (await readJson(res)) ?? {};
      if (res.ok) {
        rememberToken(data, { rotate: true });
        setDone(true);
      }
      else setError(serverText(data) || t('Das Passwort konnte nicht geändert werden.'));
    } catch (err) {
      setError(t('Netzwerkfehler'));
    } finally {
      setSaving(false);
    }
  };

  if (done) {
    return (
      <div className="space-y-4">
        <div className="bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 p-3.5 rounded-xl text-sm">
          {t('Dein Passwort wurde geändert. Auf anderen Geräten musst du dich neu anmelden.')}
        </div>
        <div className="flex justify-end">
          <button type="button" onClick={onClose} className="btn-primary text-sm">{t('Schließen')}</button>
        </div>
      </div>
    );
  }
  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {error && (
        <div role="alert" className="bg-red-500/15 border border-red-500/40 text-red-300 p-3 rounded-xl text-sm">{error}</div>
      )}
      <div>
        <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5" htmlFor="pw-current">{t('Aktuelles Passwort')}</label>
        <input id="pw-current" type="password" autoComplete="current-password" className="input-field" required value={current} onChange={(e) => setCurrent(e.target.value)} />
      </div>
      <div>
        <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5" htmlFor="pw-new">{t('Neues Passwort (mind. 8 Zeichen)')}</label>
        <input id="pw-new" type="password" autoComplete="new-password" className="input-field" required minLength={8} value={next} onChange={(e) => setNext(e.target.value)} />
      </div>
      <div>
        <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5" htmlFor="pw-repeat">{t('Neues Passwort wiederholen')}</label>
        <input id="pw-repeat" type="password" autoComplete="new-password" className="input-field" required minLength={8} value={repeat} onChange={(e) => setRepeat(e.target.value)} />
      </div>
      <div className="flex justify-end gap-3 pt-3 border-t border-slate-800">
        <button type="button" onClick={onClose} className="btn-secondary text-sm" disabled={saving}>{t('Abbrechen')}</button>
        <button type="submit" className="btn-primary text-sm" disabled={saving}>{saving ? t('Wird gespeichert...') : t('Passwort ändern')}</button>
      </div>
    </form>
  );
}

/** Tells a mounted anime tab the new sync state (switched off: its hint goes away). */
const announceListSync = (sync) => window.dispatchEvent(new CustomEvent(ANIME_SYNC_EVENT, {
  detail: { ran: false, changed: false, enabled: Boolean(sync.enabled), last_synced_at: sync.last_synced_at ?? null, last_error: sync.last_error ?? null }
}));

/**
 * Loads the guides and key states; `admin` adds the instance keys, `listSync` (editors) the AniList list sync state
 * (GET /api/anime/sync). Returns the cards' data and their actions (shared by the account dialog and the setup assistant).
 */
export function useApiKeys({ admin = false, user = true, listSync: withListSync = false } = {}) {
  const [guides, setGuides] = useState(null);
  const [userKeys, setUserKeys] = useState([]);
  const [instanceKeys, setInstanceKeys] = useState([]);
  const [listSync, setListSync] = useState(null);
  const [frameshelfSync, setFrameshelfSync] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(null);

  const load = useCallback(async () => {
    setError('');
    try {
      const [g, own, inst, sync] = await Promise.all([
        api.get('/api/sources/guides'),
        user ? api.get('/api/auth/api-keys') : Promise.resolve([]),
        admin ? api.get('/api/admin/api-keys') : Promise.resolve(null),
        // optional: an older server without the route simply shows no switch
        withListSync ? api.get('/api/anime/sync').catch(() => null) : Promise.resolve(null)
      ]);
      setGuides(Array.isArray(g) ? g : []);
      setUserKeys(Array.isArray(own) ? own : []);
      setInstanceKeys(Array.isArray(inst?.keys) ? inst.keys : []);
      setListSync(sync?.anilist || null);
      setFrameshelfSync(sync?.frameshelf || null);
      return sync?.anilist || null;
    } catch (err) {
      setError(err.message || t('Schlüssel konnten nicht geladen werden'));
      return null;
    }
  }, [admin, user, withListSync]);

  useEffect(() => { load(); }, [load]);

  const base = (scope) => (scope === 'instance' ? '/api/admin/api-keys' : '/api/auth/api-keys');
  const replace = (scope, entry) => (scope === 'instance' ? setInstanceKeys : setUserKeys)((list) => list.map((k) => (k.provider === entry.provider ? entry : k)));

  /** Resolves true when stored, else the error text for the card. */
  const save = async (scope, provider, secret, { allowBackground = false } = {}) => {
    setBusy(`${scope}:${provider}`);
    try {
      const body = scope === 'instance' ? { secret } : { secret, allow_background: allowBackground };
      replace(scope, await api.put(`${base(scope)}/${provider}`, body, { timeout: 30000 }));
      notify.success(t('Schlüssel geprüft und gespeichert'));
      return true;
    } catch (err) {
      return err.message || t('Schlüssel konnte nicht gespeichert werden');
    } finally {
      setBusy(null);
    }
  };

  const remove = async (scope, provider) => {
    setBusy(`${scope}:${provider}`);
    try {
      await api.del(`${base(scope)}/${provider}`);
      const sync = await load();
      // the server switches the list sync off with the key; the anime tab drops its hint
      if (scope === 'user' && provider === 'anilist' && sync) announceListSync(sync);
      notify.success(t('Schlüssel entfernt'));
    } catch (err) {
      notify.error(err);
    } finally {
      setBusy(null);
    }
  };

  const toggleBackground = async (provider, on) => {
    try {
      replace('user', await api.put(`/api/auth/api-keys/${provider}`, { allow_background: on }));
    } catch (err) {
      notify.error(err);
    }
  };

  /** PUT /api/anime/sync; the switch follows the answer (NO_TOKEN / TOKEN_REJECTED come back as a toast). */
  const toggleListSync = async (on) => {
    setBusy('sync:anilist');
    try {
      const data = await api.put('/api/anime/sync', { anilist: { enabled: on } }, { timeout: 30000 });
      if (data?.anilist) {
        setListSync(data.anilist);
        announceListSync(data.anilist);
      }
    } catch (err) {
      notify.error(err);
    } finally {
      setBusy(null);
    }
  };

  /** "Jetzt abgleichen": POST /api/anime/sync/run; a mounted anime tab reloads when something changed. */
  const runListSync = async () => {
    setBusy('sync:anilist');
    try {
      const data = await api.post('/api/anime/sync/run', {}, { timeout: 90000 });
      const result = data?.anilist;
      if (!result) return;
      setListSync((cur) => ({
        ...(cur || {}),
        last_synced_at: result.last_synced_at ?? cur?.last_synced_at ?? null,
        last_error: result.last_error ?? null,
        last_report: result.ran ? { pulled: result.pulled, pushed: result.pushed, not_in_list: result.not_in_list } : (cur?.last_report ?? null)
      }));
      window.dispatchEvent(new CustomEvent(ANIME_SYNC_EVENT, { detail: result }));
      if (result.last_error) notify.error(result.last_error);
      else if (result.ran) notify.success(t('AniList-Liste abgeglichen'));
      else notify.info(t('Gerade erst abgeglichen – in einer Minute geht es wieder.'));
    } catch (err) {
      notify.error(err);
    } finally {
      setBusy(null);
    }
  };

  const toggleFrameshelfSync = async (on) => {
    setBusy('sync:frameshelf');
    try {
      const data = await api.put('/api/anime/sync', { frameshelf: { enabled: on } });
      if (data?.frameshelf) setFrameshelfSync(data.frameshelf);
    } catch (err) {
      notify.error(err);
    } finally {
      setBusy(null);
    }
  };

  const disconnectFrameshelfSync = async () => {
    setBusy('sync:frameshelf');
    try {
      const data = await api.put('/api/anime/sync', { frameshelf: { disconnect: true } });
      if (data?.frameshelf) setFrameshelfSync(data.frameshelf);
    } catch (err) {
      notify.error(err);
    } finally {
      setBusy(null);
    }
  };

  const guideOf = (id) => (guides || []).find((g) => g.id === id);
  return {
    guides, guideOf, userKeys, instanceKeys, listSync, frameshelfSync, error, busy, save, remove, toggleBackground, toggleListSync, runListSync, toggleFrameshelfSync, disconnectFrameshelfSync, reload: load
  };
}

/** The list sync props of the personal AniList card (none for other providers or without the sync state). */
export function listSyncProps(keys, provider) {
  if (provider !== 'anilist' || !keys.listSync) return {};
  return {
    listSync: keys.listSync,
    listSyncBusy: keys.busy === 'sync:anilist',
    onToggleListSync: keys.toggleListSync,
    onRunListSync: keys.runListSync
  };
}

const LABEL = 'block text-xs font-semibold text-slate-300 mb-1.5';

/** A personal or instance key as a collapsed row (ApiKeyCard with `collapsible`). */
function keyRow(keys, scope, state) {
  const guide = keys.guideOf(state.provider);
  if (!guide) return null;
  return (
    <ApiKeyCard
      key={`${scope}:${state.provider}`}
      guide={guide}
      state={state}
      scope={scope}
      collapsible
      headingLevel={4}
      busy={keys.busy === `${scope}:${state.provider}`}
      onSave={(secret, opts) => keys.save(scope, state.provider, secret, opts)}
      onRemove={() => keys.remove(scope, state.provider)}
      onToggleBackground={scope === 'user' ? (on) => keys.toggleBackground(state.provider, on) : undefined}
      {...(scope === 'user' ? listSyncProps(keys, state.provider) : {})}
    />
  );
}

/**
 * Admins with a server: the instance keys live in System → Quellen; here only their state and the way there. Without a
 * server (no System dialog) they stay here as rows.
 */
function InstanceKeys({ keys, onOpenSystem }) {
  if (!keys.instanceKeys.length) return null;
  if (isLocalMode()) {
    return (
      <SettingsSection title={t('Für alle (Instanz)')}>
        <div className="space-y-2" data-testid="instance-keys">
          {keys.instanceKeys.map((state) => keyRow(keys, 'instance', state))}
        </div>
      </SettingsSection>
    );
  }
  const names = (list) => list.map((k) => keys.guideOf(k.provider)?.name).filter(Boolean).join(', ');
  // a key with an error (unreadable after a new server secret, refused by the service) is not "Verbunden"
  const set = keys.instanceKeys.filter((k) => k.configured && !k.last_error);
  const failing = keys.instanceKeys.filter((k) => k.configured && k.last_error);
  const unset = keys.instanceKeys.filter((k) => !k.configured);
  return (
    <SettingsSection title={t('Schlüssel für alle')} scope="admins">
      <div className="rounded-xl border border-slate-800 bg-slate-950/50 px-3.5 py-3 space-y-2" data-testid="instance-keys">
        <p className="text-xs text-slate-300">{t('Die Server-Schlüssel für alle ohne eigenen Schlüssel stellst du unter System → Quellen ein.')}</p>
        <p className="text-xs text-slate-400" data-testid="instance-keys-state">
          {[
            set.length ? t('Verbunden: {names}', { names: names(set) }) : null,
            unset.length ? t('Nicht verbunden: {names}', { names: names(unset) }) : null
          ].filter(Boolean).join(' · ')}
        </p>
        {failing.length > 0 && (
          <p className="text-xs text-rose-300" data-testid="instance-keys-failing">
            {t('Mit Fehler: {names}, bitte unter System → Quellen prüfen', { names: names(failing) })}
          </p>
        )}
        <button type="button" id="btn-settings-open-system" onClick={onOpenSystem} className="btn-secondary text-xs inline-flex items-center gap-1.5">
          <Server className="w-3.5 h-3.5" aria-hidden="true" /> {t('System öffnen')}
        </button>
      </div>
    </SettingsSection>
  );
}

/** "Dienste": the own keys as rows (apps: the Crunchyroll history), for admins the instance keys or the way to them. */
function KeyCards({ isAdmin, canEdit, onOpenSystem }) {
  const keys = useApiKeys({ admin: isAdmin, listSync: canEdit });
  if (keys.error) return <p role="alert" className="text-sm text-rose-300">{keys.error}</p>;
  if (!keys.guides) return <p className="text-sm text-slate-400" role="status">{t('Wird geladen…')}</p>;
  return (
    <div className="space-y-4">
      <SettingsSection title={t('Deine Schlüssel')} scope="you" first>
        <SettingsHelp
          text={isLocalMode()
            ? t('Freiwillig: ohne eigenen Schlüssel laufen Suche und Daten über den gemeinsamen Zugang, nur mit dessen Limit.')
            : t('Freiwillig. Zuerst gilt dein eigener Schlüssel, dann der des Servers, sonst der gemeinsame Zugang.')}
          more={t('Gespeicherte Schlüssel werden verschlüsselt abgelegt und nie wieder angezeigt.')}
        />
        <div className="space-y-2">
          {keys.userKeys.map((state) => keyRow(keys, 'user', state))}
          {CrunchyrollCard && canEdit && watchAvailable() && (
            <Suspense fallback={null}>
              <CrunchyrollCard headingLevel={4} />
            </Suspense>
          )}
          {canEdit && keys.frameshelfSync && (
            <FrameShelfSyncCard
              sync={keys.frameshelfSync}
              busy={keys.busy === 'sync:frameshelf'}
              headingLevel={4}
              onToggle={keys.toggleFrameshelfSync}
              onDisconnect={keys.disconnectFrameshelfSync}
              onRefresh={keys.reload}
            />
          )}
        </div>
      </SettingsSection>
      {isAdmin && <InstanceKeys keys={keys} onOpenSystem={onOpenSystem} />}
      {keys.guideOf('tmdb') && <TmdbAttribution />}
    </div>
  );
}

/**
 * Default edition language of the collection (users.default_language): series in it get no language pill, new series
 * start in it. Saved at once with PUT /api/auth/profile.
 */
function DefaultLanguageField({ offline }) {
  const id = useId();
  const current = useDefaultLanguage();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const save = async (code) => {
    setSaving(true);
    setError('');
    try {
      const res = await apiFetch('/api/auth/profile', { method: 'PUT', body: { default_language: code } });
      const data = await readJson(res);
      if (!res.ok) {
        setError(serverText(data) || t('Speichern fehlgeschlagen'));
        return;
      }
      setDefaultLanguage(data?.user?.default_language || code);
      notify.success(t('Standardsprache: {language}', { language: languageName(data?.user?.default_language || code) }));
    } catch (_) {
      setError(t('Netzwerkfehler – bitte erneut versuchen.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <label htmlFor={`${id}-default-language`} className={LABEL}>{t('Standardsprache deiner Ausgaben')}</label>
      <select
        id={`${id}-default-language`}
        className="input-field bg-slate-950"
        value={current}
        disabled={saving || offline}
        onChange={(e) => save(e.target.value)}
      >
        {withCurrent(EDITION_LANGUAGES, current).map((code) => <option key={code} value={code}>{languageName(code)}</option>)}
      </select>
      <SettingsHelp
        className="mt-1.5"
        text={t('Neue Reihen starten in dieser Sprache.')}
        more={t('Reihen in anderen Sprachen tragen ein Sprachkürzel (z. B. EN) und lassen sich in der Sammlung nach Sprache filtern.')}
      />
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
    </div>
  );
}

/**
 * Who sees the ratings you give to shared anime (users.default_anime_visibility, read fresh from GET /api/auth/me as
 * `user.default_anime_visibility`); single ratings can differ.
 */
function DefaultVisibilityField({ offline }) {
  const id = useId();
  const stored = useAccountDefaults({ fresh: true, enabled: !offline });
  const [picked, setPicked] = useState(null);
  const [saving, setSaving] = useState(false);
  const value = picked ?? stored.animeVisibility ?? 'public';

  const save = async (next) => {
    setPicked(next);
    setSaving(true);
    try {
      const res = await apiFetch('/api/auth/profile', { method: 'PUT', body: { default_anime_visibility: next } });
      const data = await readJson(res);
      if (!res.ok) {
        notify.error(serverText(data) || t('Speichern fehlgeschlagen'));
        return;
      }
      rememberAccountDefaults({ ...data?.user, default_anime_visibility: data?.user?.default_anime_visibility || next });
    } catch (_) {
      notify.error(t('Netzwerkfehler – bitte erneut versuchen.'));
    } finally {
      setPicked(null);
      setSaving(false);
    }
  };

  return (
    <div>
      <label htmlFor={`${id}-visibility`} className={LABEL}>{t('Sichtbarkeit deiner Anime-Bewertungen')}</label>
      <select id={`${id}-visibility`} className="input-field bg-slate-950" value={value} disabled={saving || offline || !stored.loaded} onChange={(e) => save(e.target.value)}>
        <option value="public">{t('Alle mit Namen')}</option>
        <option value="anonymous">{t('Alle anonym')}</option>
        <option value="private">{t('Nur ich')}</option>
      </select>
      <SettingsHelp
        className="mt-1.5"
        text={t('Gilt für neue Bewertungen. Bei jedem Anime lässt sich das einzeln ändern.')}
        more={t('Notizen sieht nie jemand außer dir. Jede Note zählt ohne Namen im Community-Schnitt mit, auch mit „Nur ich“.')}
      />
    </div>
  );
}

/**
 * A yes/no setting of the account (PUT /api/auth/profile with `field`); `storedKey` is its name in useAccountDefaults.
 * The box follows the server's answer, on an error it goes back.
 */
function ProfileSwitch({ offline, field, storedKey, label, hint, more = '' }) {
  const id = useId();
  const stored = useAccountDefaults({ fresh: true, enabled: !offline });
  const [picked, setPicked] = useState(null);
  const [saving, setSaving] = useState(false);
  const checked = picked ?? stored[storedKey] ?? true;

  const save = async (next) => {
    setPicked(next);
    setSaving(true);
    try {
      const res = await apiFetch('/api/auth/profile', { method: 'PUT', body: { [field]: next } });
      const data = await readJson(res);
      if (!res.ok) {
        notify.error(serverText(data) || t('Speichern fehlgeschlagen'));
        return;
      }
      rememberAccountDefaults({ ...data?.user, [field]: typeof data?.user?.[field] === 'boolean' ? data.user[field] : next });
    } catch (_) {
      notify.error(t('Netzwerkfehler – bitte erneut versuchen.'));
    } finally {
      setPicked(null);
      setSaving(false);
    }
  };

  return (
    <div className="space-y-1">
      <label htmlFor={`${id}-${field}`} className="flex items-center gap-2 text-xs font-semibold text-slate-300">
        <input id={`${id}-${field}`} type="checkbox" className="h-4 w-4 accent-brand-500" checked={checked} disabled={saving || offline || !stored.loaded} onChange={(e) => save(e.target.checked)} />
        {label}
      </label>
      <SettingsHelp text={hint} more={more} />
    </div>
  );
}

/**
 * Whether the other accounts see by name what you watch, plan and have seen, your episodes, your line in the anime
 * statistics and the name on your public ratings (users.share_anime_activity, on by default). Hidden from admins too.
 */
const ShareAnimeField = ({ offline }) => (
  <ProfileSwitch
    offline={offline}
    field="share_anime_activity"
    storedKey="shareAnime"
    label={t('Meine Anime-Liste mit Namen zeigen')}
    hint={t('Andere sehen dann, was du schaust, planst und gesehen hast.')}
    more={t('Ausgeschaltet sieht das niemand außer dir, auch Admins nicht; deine Noten zählen trotzdem ohne Namen im Schnitt mit.')}
  />
);

/** Whether the shelf shows "Zu erledigen" (users.show_todo, on by default); only for this account, on every device. */
const ShowTodoField = ({ offline }) => (
  <ProfileSwitch
    offline={offline}
    field="show_todo"
    storedKey="showTodo"
    label={t('„Zu erledigen“ in der Sammlung zeigen')}
    hint={t('Lücken, fällige Vorbestellungen und lange Ausleihen auf einen Blick.')}
    more={t('Dazu Bände aus anderen Regalen. Ausgeschaltet verschwindet die Liste nur für dich; die Hinweise an den Reihen bleiben.')}
  />
);

/** Whether the start page shows the notice about volumes the daily check added (users.show_new_volumes, on by default). */
const ShowNewVolumesField = ({ offline }) => (
  <ProfileSwitch
    offline={offline}
    field="show_new_volumes"
    storedKey="showNewVolumes"
    label={t('Hinweis auf neue Bände anzeigen')}
    hint={t('Der Server legt neue und angekündigte Bände deiner Reihen täglich selbst an.')}
    more={t('Ausgeschaltet kommt dazu kein Hinweis mehr auf der Startseite; die Bände stehen trotzdem in Radar und Einkaufsliste.')}
  />
);

/**
 * Whether special editions stand on the own shopping list (users.shop_special_editions, on by default); off, they go under
 * "Nicht kaufen" and are no gaps for this account. Schuber stay; "Doch kaufen" brings a single one back.
 */
const ShopSpecialEditionsField = ({ offline }) => (
  <ProfileSwitch
    offline={offline}
    field="shop_special_editions"
    storedKey="shopSpecialEditions"
    label={t('Sonderausgaben auf die Einkaufsliste')}
    hint={t('Special, Limited und Collector’s Editions.')}
    more={t('Ausgeschaltet stehen sie bei dir unter „Nicht kaufen“, zählen nicht zur Summe, und der Lücken-Hinweis bietet sie nicht mehr an. Schuber bleiben; mit „Doch kaufen“ holst du eine einzelne zurück.')}
  />
);

/**
 * After how many days a lent copy shows up in "Zu erledigen" (users.lent_reminder_days, 90 by default); only for this
 * account. Disabled while the list itself is switched off.
 */
function LentReminderField({ offline }) {
  const id = useId();
  const stored = useAccountDefaults({ fresh: true, enabled: !offline });
  const [picked, setPicked] = useState(null);
  const [saving, setSaving] = useState(false);
  const value = picked ?? stored.lentReminderDays ?? 90;
  const listOff = stored.showTodo === false;

  const save = async (next) => {
    setPicked(next);
    setSaving(true);
    try {
      const res = await apiFetch('/api/auth/profile', { method: 'PUT', body: { lent_reminder_days: next } });
      const data = await readJson(res);
      if (!res.ok) {
        notify.error(serverText(data) || t('Speichern fehlgeschlagen'));
        return;
      }
      rememberAccountDefaults({ ...data?.user, lent_reminder_days: data?.user?.lent_reminder_days || next });
    } catch (_) {
      notify.error(t('Netzwerkfehler – bitte erneut versuchen.'));
    } finally {
      setPicked(null);
      setSaving(false);
    }
  };

  const label = (days) => {
    if (days % 365 === 0) return tn('{n} Jahr', '{n} Jahre', days / 365);
    if (days % 30 === 0) return tn('{n} Monat', '{n} Monate', days / 30);
    return tn('{n} Woche', '{n} Wochen', days / 7);
  };

  return (
    <div>
      <label htmlFor={`${id}-lent`} className={LABEL}>{t('Ausleihfrist')}</label>
      <select id={`${id}-lent`} className="input-field bg-slate-950" value={value} disabled={saving || offline || !stored.loaded || listOff} onChange={(e) => save(Number(e.target.value))}>
        {LENT_REMINDER_CHOICES.map((days) => <option key={days} value={days}>{label(days)}</option>)}
      </select>
      {listOff
        ? <p className="text-xs text-amber-300 mt-1.5">{t('Schalte „Zu erledigen“ ein, damit die Erinnerung erscheint.')}</p>
        : <SettingsHelp className="mt-1.5" text={t('Danach erscheint ein verliehener Band unter „Zu erledigen“.')} />}
    </div>
  );
}

/**
 * "Allgemein": the UI language of this account (the switch remounts the page, the dialog reopens on this tab), the
 * language of new editions, what the collection and the shopping list show, "Benachrichtigungen" (apps: the reminder switch, browsers: Web
 * Push; the calendar addresses) and the view of this device. Every section carries the mark of where it is stored.
 */
function GeneralTab({ user = null, offline = false, onShowDevices = null }) {
  const reminders = ReminderSwitch && canRemind(user) && remindersAvailable();
  const webPush = WebPushSwitch && !offline && canWebPush(user);
  const feeds = !offline && !isLocalMode();
  return (
    <div className="space-y-4">
      <SettingsSection title={t('Sprache')} scope="account" first>
        <div>
          <LanguageSelect stacked label={t('Sprache der App')} beforeChange={() => markReopenAccount('general')} />
          <SettingsHelp className="mt-1.5" text={t('„Gerätesprache“ folgt dem Gerät, auf dem du gerade bist.')} />
        </div>
        <DefaultLanguageField offline={offline} />
      </SettingsSection>
      <SettingsSection title={t('Sammlung')} scope="account">
        <ShowTodoField offline={offline} />
        <LentReminderField offline={offline} />
        {!isLocalMode() && <ShowNewVolumesField offline={offline} />}
      </SettingsSection>
      <SettingsSection title={t('Einkaufsliste')} scope="account">
        <ShopSpecialEditionsField offline={offline} />
      </SettingsSection>
      {(reminders || webPush || feeds) && (
        <SettingsSection title={t('Benachrichtigungen')} Icon={BellRing}>
          {reminders && (
            <div className="space-y-1">
              <SettingsSubheading title={t('Erinnerungen')} scope="device" />
              <Suspense fallback={null}>
                <ReminderSwitch />
              </Suspense>
            </div>
          )}
          {webPush && (
            <div className="space-y-1">
              <SettingsSubheading title={t('Push-Mitteilungen')} scope="browser" />
              <Suspense fallback={null}>
                <WebPushSwitch isAdmin={user?.role === 'admin'} />
              </Suspense>
            </div>
          )}
          {feeds && <CalendarFeeds />}
          {onShowDevices && feeds && (reminders || webPush) && (
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2" data-testid="settings-devices-hint">
              <p className="text-xs text-slate-400 min-w-0 flex-1 basis-56">{t('Welche Geräte Mitteilungen bekommen, siehst du unter Konto → Geräte.')}</p>
              <button type="button" onClick={onShowDevices} className="btn-secondary text-xs">{t('Zu den Geräten')}</button>
            </div>
          )}
        </SettingsSection>
      )}
      <ResetViewField />
    </div>
  );
}

/** "Privatsphäre": the two anime settings and, with other accounts around, the overview of who sees what. */
function PrivacyTab({ offline = false }) {
  return (
    <div className="space-y-4">
      <SettingsSection title={t('Anime')} scope="account" first>
        <DefaultVisibilityField offline={offline} />
        <ShareAnimeField offline={offline} />
      </SettingsSection>
      {!isLocalMode() && <WhoSeesWhat offline={offline} />}
    </div>
  );
}

/** "Konto" (with a server only): who is signed in, the own password and the devices of the account. */
function AccountTab({ user, onClose }) {
  return (
    <div className="space-y-4">
      <SignedInAs user={user} />
      <SettingsSection title={t('Passwort ändern')} scope="account" first>
        <PasswordForm onClose={onClose} />
      </SettingsSection>
      {!user?.offline && <DevicesSection user={user} />}
    </div>
  );
}

// i18n
const TABS = [
  { id: 'general', label: 'Allgemein', Icon: SlidersHorizontal },
  { id: 'privacy', label: 'Privatsphäre', Icon: EyeOff },
  { id: 'services', label: 'Dienste', Icon: KeyRound },
  { id: 'account', label: 'Konto', Icon: User }
];
// without a server there is no account to sign in to: no password, no other devices
const LOCAL_TABS = TABS.filter((t) => t.id !== 'account');

/**
 * Settings dialog ("Einstellungen" in the account menu and in "Verwaltung"): Allgemein (with "Benachrichtigungen": push
 * and calendar addresses), Privatsphäre, Dienste (personal API keys; admins the way to the instance keys in System →
 * Quellen) and Konto (password, devices).
 */
export default function AccountModal({ isOpen, onClose, user, initialTab = 'general' }) {
  const tabs = isLocalMode() ? LOCAL_TABS : TABS;
  const offline = Boolean(user?.offline);
  const [chosen, setTab] = useState(initialTab);
  const tab = tabs.some((t) => t.id === chosen) ? chosen : tabs[0].id;
  const dialogRef = useDialogA11y(isOpen);
  // the head (title and tabs) stays at the top while the overlay scrolls; once content runs under it, it turns opaque
  // with a shadow (at rest it stays see-through, so it matches the glass panel)
  const [scrolled, setScrolled] = useState(false);
  // another tab starts at its beginning: a long tab scrolled down would otherwise open the next one in the middle
  const selectTab = useCallback((key) => {
    setTab(key);
    const overlay = dialogRef.current;
    if (overlay && overlay.scrollTop > 0) overlay.scrollTop = 0;
  }, [dialogRef]);
  const { tabListProps, tabProps, panelProps } = useTabList({ tabs: tabs.map((t) => t.id), selected: tab, onSelect: selectTab, prefix: 'account' });

  useEffect(() => {
    if (isOpen) setTab(initialTab);
  }, [isOpen, initialTab]);

  // "System öffnen" (admins, Dienste): this dialog closes, the system dialog opens at "Quellen"
  const openSystem = () => {
    onClose();
    window.dispatchEvent(new CustomEvent(OPEN_SYSTEM_EVENT, { detail: { section: 'sources' } }));
  };

  if (!isOpen) return null;

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={t('Einstellungen')}
      tabIndex={-1}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}
      onScroll={(e) => { if (e.target === e.currentTarget) setScrolled(e.currentTarget.scrollTop > 0); }}
      className="outline-none dialog-overlay z-50 bg-black/75 backdrop-blur-sm animate-fade-in"
    >
      {/* always at the top (not centred like other dialogs): the tabs differ in height, so a centred box moved its head
          and tabs with every switch. Phones right under the safe area, larger screens 2rem lower. */}
      <div className="dialog-box mt-0 sm:mt-8 short:mt-0 glass-panel max-w-xl rounded-2xl sm:rounded-3xl px-5 pb-5 sm:px-8 sm:pb-8 short:px-4 short:pb-4 border border-slate-700/80 shadow-2xl">
        <div
          data-testid="settings-head"
          className={`dialog-sticky-head short:static z-10 -mx-5 px-5 sm:-mx-8 sm:px-8 short:-mx-4 short:px-4 pt-5 sm:pt-8 short:pt-4 pb-5 short:pb-3 rounded-t-2xl sm:rounded-t-3xl transition-shadow ${scrolled ? 'bg-slate-900 shadow-[0_10px_18px_-8px_rgba(0,0,0,0.85)]' : ''}`}
        >
        <div className="flex items-center justify-between mb-4 pb-4 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-brand-500/20 border border-brand-500/40 text-brand-400 flex items-center justify-center">
              <Settings className="w-5 h-5" aria-hidden="true" />
            </div>
            <h2 className="text-xl font-bold text-white">{t('Einstellungen')}</h2>
          </div>
          <button type="button" onClick={onClose} aria-label={t('Schließen')} className="hit-44 shrink-0 text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-slate-800 transition-colors">
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div {...tabListProps} aria-label={t('Bereich')} className={`grid ${tabs.length === 4 ? 'grid-cols-[repeat(4,auto)]' : 'grid-cols-[repeat(3,auto)]'} sm:flex gap-1 bg-slate-900/80 border border-slate-800 p-1 rounded-xl sm:w-fit`}>
          {tabs.map(({ id, label, Icon }) => (
            <button
              key={id}
              {...tabProps(id)}
              // phones: icon above the word, so the four tabs fit in one row (each column as wide as its word plus an
              // equal share of the rest, so a long word such as "Privatsphäre" still fits 360 px)
              className={`min-w-0 min-h-11 sm:min-h-0 text-[11px] sm:text-xs font-semibold px-1 sm:px-3 py-1.5 rounded-lg inline-flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 ${tab === id ? 'bg-brand-700 text-white' : 'text-slate-400 hover:text-white'}`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> <span className="max-w-full truncate">{t(label)}</span>
            </button>
          ))}
        </div>
        </div>

        <div {...panelProps}>
          {tab === 'account' ? <AccountTab user={user} onClose={onClose} />
            : tab === 'privacy' ? <PrivacyTab offline={offline} />
              : tab === 'services' ? <KeyCards isAdmin={user?.role === 'admin'} canEdit={!offline && (user?.role === 'admin' || user?.role === 'editor')} onOpenSystem={openSystem} />
                : <GeneralTab user={user} offline={offline} onShowDevices={tabs.some((x) => x.id === 'account') ? () => setTab('account') : null} />}
        </div>
      </div>
    </div>
  );
}
