// Parts of the settings dialog (AccountModal) that are not account fields of their own: the section heading with its
// scope mark, the help sentences, "Ansicht zurücksetzen", the overview "Wer sieht was", the calendar addresses and the
// devices of the account.
import { useEffect, useId, useRef, useState } from 'react';
import { CalendarPlus, LogOut, RotateCcw } from 'lucide-react';
import useAccountDefaults from '../../hooks/useAccountDefaults';
import { apiFetch, isAppMode, isLocalMode, readJson, rememberToken } from '../../utils/api';
import { notify } from '../../utils/notify';
import { resetViewPreferences } from '../../utils/viewReset';
import { setHelpTexts, useHelpTexts } from '../../utils/helpTexts';
import { markReopenAccount } from '../../i18n/preference.js';
import { serverText } from '../../i18n/serverText.js';
import { t } from '../../i18n/index.js';
import { roleBadgeClass, roleLabel } from '../dashboard/dashboardShell';
import { CalendarFeedPanel } from '../dashboard/radar/PersonalSummary';
import ConnectQr from '../common/ConnectQr';
import SettingsHelp from './SettingsHelp';
import SignInsList from './SignInsList';

export { SettingsHelp };

// i18n
const SCOPE_LABELS = {
  account: 'Dein Konto',
  browser: 'Dieser Browser',
  device: 'Dieses Gerät',
  you: 'Nur für dich',
  admins: 'Nur Admins',
  everyone: 'Gilt für alle ohne eigenen Schlüssel'
};

/**
 * The small mark beside a heading that says whom or what a setting is stored for: the account (on every device), this
 * browser, this device. Without a server everything stays on the device, so "Dein Konto" reads "Dieses Gerät" there.
 */
export function ScopePill({ scope }) {
  const key = scope === 'account' && isLocalMode() ? 'device' : scope;
  const label = SCOPE_LABELS[key];
  if (!label) return null;
  return (
    <span className="inline-flex items-center px-1.5 py-px rounded-full border border-slate-700 bg-slate-900 text-[10.5px] font-semibold normal-case tracking-normal text-slate-400" data-scope={key}>
      {t(label)}
    </span>
  );
}

/** Heading of a group inside a tab with its scope mark; every group but the first is set off by a line. */
export function SettingsSection({ title, scope, Icon = null, first = false, children }) {
  return (
    <section className={`space-y-3 ${first ? '' : 'pt-4 border-t border-slate-800'}`}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <h3 className="text-xs font-semibold text-slate-300 uppercase tracking-wider inline-flex items-center gap-1.5">
          {Icon && <Icon className="w-3.5 h-3.5 text-brand-400" aria-hidden="true" />}{title}
        </h3>
        {scope && <ScopePill scope={scope} />}
      </div>
      {children}
    </section>
  );
}

/** A heading inside a section ("Push-Mitteilungen", "Kalender-Abo") with its own scope mark. */
export function SettingsSubheading({ title, scope }) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <h4 className="text-[13px] font-bold text-slate-100">{title}</h4>
      {scope && <ScopePill scope={scope} />}
    </div>
  );
}

const reloadPage = () => window.location.reload();

/**
 * "Ansicht zurücksetzen": drops what this device remembers about sorting, filters and shelf size and loads the page
 * again without the filter parameters of the address; the dialog comes back on this tab.
 */
export function ResetViewField({ reload = reloadPage }) {
  const reset = () => {
    resetViewPreferences();
    markReopenAccount('general');
    try {
      window.history.replaceState(window.history.state, '', window.location.pathname);
    } catch (_) { /* the address stays */ }
    reload();
  };
  return (
    <SettingsSection title={t('Ansicht')} scope="device">
      <button type="button" id="btn-reset-view" onClick={reset} className="btn-secondary text-sm inline-flex items-center gap-2">
        <RotateCcw className="w-4 h-4" aria-hidden="true" /> {t('Ansicht zurücksetzen')}
      </button>
      <SettingsHelp
        text={t('Sortierung, Filter, Regalgröße und „Lücken zeigen“ auf Anfang.')}
        more={t('Die Seite lädt danach neu. Gemerkte Filter bleiben erhalten.')}
      />
      <HelpTextsField />
    </SettingsSection>
  );
}

/**
 * "Erklärtexte anzeigen": the explaining sentences under the headings of the shopping list and the radar and the grey
 * sentences of these settings, on this device.
 */
export function HelpTextsField() {
  const id = useId();
  const on = useHelpTexts();
  return (
    <div className="space-y-1 pt-1">
      <label htmlFor={`${id}-help`} className="flex items-center gap-2 text-xs font-semibold text-slate-300">
        <input id={`${id}-help`} type="checkbox" className="h-4 w-4 shrink-0 accent-brand-500" checked={on} onChange={(e) => setHelpTexts(e.target.checked)} />
        {t('Erklärtexte anzeigen')}
      </label>
      <SettingsHelp
        text={t('Die grauen Erklärsätze in der App, auch hier in den Einstellungen.')}
        more={t('Ausgeschaltet ist die Seite vor allem auf dem Handy kompakter.')}
      />
    </div>
  );
}

/** "Wer sieht was": what the other accounts see of this one; the anime rows follow the two settings above. */
export function WhoSeesWhat({ offline = false }) {
  const stored = useAccountDefaults({ enabled: !offline });
  const shelfMates = t('Mitglieder deiner Regale');
  const onlyYou = t('Nur du');
  const ratings = { public: t('Alle Konten, mit deinem Namen'), anonymous: t('Alle Konten, ohne Namen'), private: onlyYou };
  const rows = [
    [t('Sammlung, Besitz und Gelesen'), shelfMates],
    [t('Wunschliste'), shelfMates],
    [t('Anime-Liste'), stored.shareAnime === false ? onlyYou : t('Alle Konten, mit deinem Namen')],
    [t('Neue Anime-Bewertungen'), ratings[stored.animeVisibility] || ratings.public],
    [t('Anime-Notizen'), onlyYou]
  ];
  return (
    <SettingsSection title={t('Wer sieht was')} scope="account">
      <dl id="settings-who-sees" className="rounded-xl border border-slate-800 bg-slate-950/50 divide-y divide-slate-800 text-xs">
        {rows.map(([what, who]) => (
          <div key={what} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-3.5 py-2.5">
            <dt className="font-semibold text-slate-300">{what}</dt>
            <dd className="text-slate-400">{who}</dd>
          </div>
        ))}
      </dl>
    </SettingsSection>
  );
}

/**
 * "Kalender-Abo" in "Benachrichtigungen": the two personal calendar addresses (the same panels as in the radar and the
 * anime calendar).
 */
export function CalendarFeeds() {
  const [open, setOpen] = useState(null);
  const toggle = (which) => setOpen((cur) => (cur === which ? null : which));
  const button = (which, label) => (
    <button
      type="button"
      id={`btn-settings-feed-${which}`}
      aria-expanded={open === which}
      onClick={() => toggle(which)}
      className={`btn-secondary text-xs inline-flex items-center gap-1.5 ${open === which ? 'text-white border-brand-500/60' : ''}`}
    >
      <CalendarPlus className="w-3.5 h-3.5" aria-hidden="true" /> {label}
    </button>
  );
  return (
    <div className="space-y-2" data-testid="settings-calendar">
      <SettingsSubheading title={t('Kalender-Abo')} scope="account" />
      <SettingsHelp
        text={t('Erscheinungstermine und neue Folgen im eigenen Kalender.')}
        more={t('Dieselben Adressen findest du auch im Radar und im Anime-Kalender.')}
      />
      <div className="flex flex-wrap gap-2">
        {button('radar', t('Manga-Termine'))}
        {button('anime', t('Anime-Folgen'))}
      </div>
      {open && <CalendarFeedPanel key={open} anime={open === 'anime'} />}
    </div>
  );
}

/** "Angemeldet als" with the role, as in the account menu. */
export function SignedInAs({ user }) {
  return (
    <div id="settings-signed-in" className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/50 px-3.5 py-2.5 text-xs">
      <span className="text-slate-400 truncate">{t('Angemeldet als:')} <span className="font-semibold text-slate-100">{user?.username}</span></span>
      <span className={`${roleBadgeClass(user)} border text-[10px] px-1.5 py-px rounded font-mono font-bold uppercase shrink-0`}>{roleLabel(user)}</span>
    </div>
  );
}

/**
 * "Geräte": the QR code for the app (browser build, editors and admins: the footer entry), "Wo du angemeldet bist"
 * (SignInsList.jsx) and "Auf anderen Geräten abmelden" (asks first, like a single device in the list; POST
 * /api/auth/logout-others; this device stays signed in, the app takes its new token from the answer).
 */
export function DevicesSection({ user }) {
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [listKey, setListKey] = useState(0);
  const canConnect = !isAppMode() && (user?.role === 'admin' || user?.role === 'editor');
  const triggerRef = useRef(null);
  const cancelRef = useRef(null);
  const askedOnce = useRef(false);
  // the question takes the focus; "Abbrechen" or the answer hands it back to the button
  useEffect(() => {
    if (asking) { askedOnce.current = true; cancelRef.current?.focus(); }
    else if (askedOnce.current) triggerRef.current?.focus();
  }, [asking]);

  const logoutOthers = async () => {
    setAsking(false);
    setBusy(true);
    try {
      const res = await apiFetch('/api/auth/logout-others', { method: 'POST', body: {} });
      const data = (await readJson(res)) ?? {};
      if (!res.ok) {
        notify.error(serverText(data) || t('Abmelden fehlgeschlagen'));
        return;
      }
      rememberToken(data, { rotate: true });
      notify.success(t('Alle anderen Geräte sind abgemeldet.'));
      setListKey((k) => k + 1);
    } catch (_) {
      notify.error(t('Netzwerkfehler – bitte erneut versuchen.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingsSection title={t('Geräte')} scope="account">
      {canConnect && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <p className="text-xs text-slate-400 min-w-0 flex-1 basis-56">{t('Die Manga-Shelf-App auf Handy oder Desktop mit diesem Server verbinden.')}</p>
          <ConnectQr id="settings-connect-app" buttonClass="btn-secondary text-xs inline-flex items-center gap-1.5" />
        </div>
      )}
      <SignInsList key={listKey} />
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="text-xs text-slate-400 min-w-0 flex-1 basis-56">{t('Beendet deine Anmeldung auf allen anderen Geräten. Dieses Gerät bleibt angemeldet.')}</p>
        <button ref={triggerRef} type="button" id="btn-logout-others" onClick={() => setAsking(true)} disabled={busy || asking} aria-expanded={asking} className="btn-secondary text-xs inline-flex items-center gap-1.5">
          <LogOut className="w-3.5 h-3.5" aria-hidden="true" /> {t('Auf anderen Geräten abmelden')}
        </button>
      </div>
      {asking && (
        <div role="group" aria-label={t('Alle anderen Geräte abmelden?')} className="space-y-2 rounded-lg border border-amber-700/50 bg-amber-950/30 p-3">
          <p className="text-sm font-semibold text-slate-100">{t('Alle anderen Geräte abmelden?')}</p>
          <p className="text-xs text-slate-300">{t('Dort musst du dich neu anmelden, und Mitteilungen an diese Geräte hören auf. Dieses Gerät bleibt angemeldet.')}</p>
          <div className="grid grid-cols-2 gap-2">
            <button ref={cancelRef} type="button" onClick={() => setAsking(false)} className="btn-secondary text-xs">{t('Abbrechen')}</button>
            <button type="button" id="btn-logout-others-confirm" onClick={logoutOthers} className="btn-danger text-xs">{t('Abmelden')}</button>
          </div>
        </div>
      )}
    </SettingsSection>
  );
}
