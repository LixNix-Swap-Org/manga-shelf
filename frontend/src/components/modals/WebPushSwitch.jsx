import { useEffect, useId, useState } from 'react';
import { BellRing } from 'lucide-react';
import { notify } from '../../utils/notify';
import SettingsHelp from './SettingsHelp';
import { t } from '../../i18n/index.js';
import { disableWebPush, enableWebPush, readWebPushState, setWebPushPrefs, testWebPush, webPushSupport, WEB_PUSH_DEFAULTS } from '../../utils/webPush';

// i18n
export const WEB_PUSH_TEXTS = {
  toggle: 'Push-Mitteilungen in diesem Browser',
  help: 'Kommen auch bei geschlossenem Tab, zu allem, was du unten bei „Melden“ auswählst.',
  helpMore: 'Neue und angekündigte Bände, überfällige Vorbestellungen und Ausleihen, neue Anime-Folgen und -Staffeln; Admins auch Backup-Probleme und Updates.',
  test: 'prüft den Weg zu diesem Browser',
  adminsOnly: 'Nur für Admins',
  insecure: 'Geht nur, wenn Manga Shelf über HTTPS aufgerufen wird.',
  unsupported: 'Dieser Browser kann hier keine Mitteilungen empfangen. Auf dem iPhone geht es nur in der Web-App vom Home-Bildschirm.',
  denied: 'Mitteilungen sind für diese Seite blockiert – erlaube sie in den Website-Einstellungen des Browsers.',
  failed: 'Erinnerungen konnten nicht umgestellt werden',
  service: 'Der Push-Dienst des Browsers ist gerade nicht erreichbar. Bitte später erneut versuchen.',
  when: 'Wann',
  hour: 'Uhrzeit',
  weekend: 'Wochenende',
  what: 'Melden',
  prefsFailed: 'Auswahl konnte nicht gespeichert werden',
  gone: 'Der Push-Dienst kennt diesen Browser nicht mehr. Schalte die Erinnerungen bitte neu ein.'
};
// i18n
const MODE_LABELS = {
  day: 'Am Erscheinungstag',
  eve: 'Am Tag davor',
  week: 'Einmal pro Woche (montags)'
};
// i18n
const KIND_LABELS = {
  volumes: 'Neue Bände',
  announced: 'Neu angekündigte Bände',
  preorders: 'Vorbestellung überfällig',
  loans: 'Überfällige Ausleihen',
  episodes: 'Neue Anime-Folgen',
  seasons: 'Neue Anime-Staffeln',
  // admins only (backup problems, a new version), set off below the others
  admin: 'Hinweise für Admins'
};
// i18n
const ADMIN_KIND_HINT = '(Backup, Update)';
// i18n
const WEEKEND_LABELS = {
  same: 'wie unter der Woche',
  late: 'erst ab 11:00',
  off: 'keine Erinnerungen'
};

const HOURS = Array.from({ length: 24 }, (_, h) => h);

/**
 * Settings → Allgemein → Benachrichtigungen in a browser: the Web Push switch of the reminders (off by default, per browser). Greyed out with
 * the reason where the browser cannot do it. While on: "Wann" (release day, the day before, Mondays for the week),
 * "Uhrzeit" (server time zone), "Wochenende" (like weekdays, not before 11:00, none), what it reports (new volumes, new
 * episodes, overdue lendings, newly announced volumes, overdue pre-orders, new anime seasons and, for admins, backup
 * problems and a new version; at least one) and
 * "Test senden" to check the way to this browser.
 */
export default function WebPushSwitch({ env = globalThis, isAdmin = false }) {
  const ids = useId();
  const [support] = useState(() => webPushSupport(env));
  const [enabled, setEnabled] = useState(support === 'ok' ? null : false);
  const [denied, setDenied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [prefs, setPrefs] = useState(() => ({ ...WEB_PUSH_DEFAULTS }));

  useEffect(() => {
    if (support !== 'ok') return undefined;
    let active = true;
    readWebPushState()
      .then((state) => {
        if (!active) return;
        setEnabled(state.subscribed);
        setPrefs(state.prefs);
      })
      .catch(() => { if (active) setEnabled(false); });
    return () => { active = false; };
  }, [support]);

  const toggle = async (on) => {
    setBusy(true);
    setDenied(false);
    try {
      const result = on ? await enableWebPush() : await disableWebPush();
      setEnabled(Boolean(result.enabled));
      if (result.enabled) setPrefs(result.prefs || { ...WEB_PUSH_DEFAULTS });
      if (result.denied) setDenied(true);
      if (result.unsupported) notify.error(t(WEB_PUSH_TEXTS.unsupported));
    } catch (e) {
      // the browser's own subscribe() failures (no push service, blocked) are DOMExceptions without a server answer
      if (e?.name === 'AbortError' || e?.name === 'NotAllowedError' || e?.name === 'InvalidStateError') notify.error(t(WEB_PUSH_TEXTS.service));
      else notify.error(e, { fallback: t(WEB_PUSH_TEXTS.failed) });
    } finally {
      setBusy(false);
    }
  };

  const change = async (patch) => {
    const before = prefs;
    setPrefs({ ...prefs, ...patch });
    setBusy(true);
    try {
      if (!(await setWebPushPrefs(patch))) setPrefs(before);
    } catch (e) {
      setPrefs(before);
      notify.error(e, { fallback: t(WEB_PUSH_TEXTS.prefsFailed) });
    } finally {
      setBusy(false);
    }
  };

  const sendTest = async () => {
    setBusy(true);
    try {
      const result = await testWebPush();
      if (result.gone) {
        setEnabled(false);
        notify.error(t(WEB_PUSH_TEXTS.gone));
      } else if (result.ok) notify.success(t('Test-Mitteilung gesendet'));
      else notify.error(t('Test-Mitteilung konnte nicht gesendet werden'));
    } catch (e) {
      notify.error(e, { fallback: t('Test-Mitteilung konnte nicht gesendet werden') });
    } finally {
      setBusy(false);
    }
  };

  const reason = support === 'insecure' ? WEB_PUSH_TEXTS.insecure : support === 'unsupported' ? WEB_PUSH_TEXTS.unsupported : null;
  // "Hinweise für Admins" only where the account can get them, set off below the others
  const kinds = Object.entries(KIND_LABELS).filter(([kind]) => kind !== 'admin');
  const adminKind = isAdmin ? ['admin', KIND_LABELS.admin] : null;
  const kindsOn = [...kinds, ...(adminKind ? [adminKind] : [])].filter(([k]) => prefs[k]).map(([k]) => k);
  const kindBox = ([kind, label], hint = '') => (
    <label key={kind} className="flex items-center gap-2 min-h-9 cursor-pointer">
      <input
        type="checkbox"
        className="w-4 h-4 shrink-0"
        checked={Boolean(prefs[kind])}
        // at least one stays on: a reminder that reports nothing would only look switched on
        disabled={busy || (prefs[kind] && kindsOn.length === 1)}
        onChange={(e) => change({ [kind]: e.target.checked })}
      />
      <span>{t(label)}{hint && <span className="text-slate-400 font-normal"> {t(hint)}</span>}</span>
    </label>
  );
  const select = (key, value, onChange, options) => (
    <label className="block min-w-0">
      <span className="block text-xs font-semibold text-slate-300 mb-1.5">{t(WEB_PUSH_TEXTS[key])}</span>
      <select className="input-field bg-slate-950 !px-3 !py-2" value={value} disabled={busy} onChange={onChange}>
        {options}
      </select>
    </label>
  );
  return (
    <div data-testid="web-push">
      <label className={`flex items-center gap-2 min-h-11 text-xs font-semibold ${reason ? 'text-slate-400 opacity-70 cursor-not-allowed' : 'text-slate-300 cursor-pointer'}`}>
        <input
          type="checkbox"
          className="w-4 h-4 shrink-0"
          checked={Boolean(enabled)}
          disabled={Boolean(reason) || enabled === null || busy}
          aria-describedby={`${ids}-help${reason ? ` ${ids}-reason` : ''}${denied ? ` ${ids}-denied` : ''}`}
          onChange={(e) => toggle(e.target.checked)}
        />
        <span>{t(WEB_PUSH_TEXTS.toggle)}</span>
      </label>
      <SettingsHelp id={`${ids}-help`} text={t(WEB_PUSH_TEXTS.help)} more={t(WEB_PUSH_TEXTS.helpMore)} />
      {reason && <p id={`${ids}-reason`} className="text-xs text-amber-300 mt-1">{t(reason)}</p>}
      {denied && <p id={`${ids}-denied`} role="alert" className="text-xs text-amber-300 mt-1">{t(WEB_PUSH_TEXTS.denied)}</p>}
      {enabled && (
        <div className="mt-3 ml-1 pl-4 border-l border-slate-800 space-y-4">
          {/* phones: one below the other ("wie unter der Woche" does not fit half a row); wider: "Wann", then two side by side */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-3">
            <div className="sm:col-span-2">
              {select('when', prefs.mode, (e) => change({ mode: e.target.value }),
                Object.entries(MODE_LABELS).map(([mode, label]) => <option key={mode} value={mode}>{t(label)}</option>))}
            </div>
            {select('hour', prefs.hour, (e) => change({ hour: Number(e.target.value) }),
              HOURS.map((h) => <option key={h} value={h}>{`${h}:00`}</option>))}
            {select('weekend', prefs.weekend, (e) => change({ weekend: e.target.value }),
              Object.entries(WEEKEND_LABELS).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>))}
          </div>
          <fieldset className="text-xs text-slate-300">
            <legend className="block text-xs font-semibold text-slate-300 mb-1">{t(WEB_PUSH_TEXTS.what)}</legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 sm:gap-x-4">
              {kinds.map((entry) => kindBox(entry))}
            </div>
            {adminKind && (
              <div className="mt-2">
                <p className="text-[11px] font-semibold text-slate-400">{t(WEB_PUSH_TEXTS.adminsOnly)}</p>
                {kindBox(adminKind, ADMIN_KIND_HINT)}
              </div>
            )}
          </fieldset>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <button
              type="button"
              onClick={sendTest}
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-9 rounded-lg border border-slate-700 bg-slate-900 text-xs text-slate-300 hover:text-white hover:border-slate-600 disabled:opacity-50"
            >
              <BellRing className="w-3.5 h-3.5" aria-hidden="true" />
              {t('Test senden')}
            </button>
            <span className="text-xs text-slate-400">{t(WEB_PUSH_TEXTS.test)}</span>
          </div>
        </div>
      )}
    </div>
  );
}
