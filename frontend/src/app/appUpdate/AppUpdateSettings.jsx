import { useEffect, useId, useState } from 'react';
import { CloudDownload, RefreshCw } from 'lucide-react';
import SettingsHelp from '../../components/modals/SettingsHelp';
import { SettingsSection } from '../../components/modals/SettingsExtras';
import { formatDateTime } from '../../utils/format';
import { getLanguage, t } from '../../i18n/index.js';
import { APP_UPDATE_CHANGED_EVENT, APP_UPDATE_OPEN_EVENT, appUpdateBridge, installedVersion, isNewer, readState, writeState } from './appUpdateState';
import { fetchLatest } from './appUpdateCheck';

/**
 * "App-Updates" in Einstellungen → Allgemein (Android app only, stored on this device): the switch of the daily check,
 * the installed version and the last check, "Jetzt prüfen", "Auf X aktualisieren" (opens the sheet of AppUpdateHost)
 * and a skipped version with "Wieder anzeigen".
 */
export default function AppUpdateSettings() {
  const ids = useId();
  const [native] = useState(() => appUpdateBridge());
  const [installed, setInstalled] = useState(null);
  const [state, setState] = useState(null);
  const [checking, setChecking] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!native) return undefined;
    let active = true;
    Promise.all([native.plugins.AppUpdate.info(), readState(native)]).then(([info, stored]) => {
      if (!active) return;
      setInstalled(installedVersion(info.versionName));
      setState(stored);
    }).catch(() => {});
    const onChanged = (e) => { if (e.detail) setState(e.detail); };
    window.addEventListener(APP_UPDATE_CHANGED_EVENT, onChanged);
    return () => {
      active = false;
      window.removeEventListener(APP_UPDATE_CHANGED_EVENT, onChanged);
    };
  }, [native]);

  if (!native) return null;

  const toggle = (enabled) => { writeState(native, { enabled }).catch(() => {}); };

  const checkNow = async () => {
    setChecking(true);
    setFailed(false);
    try {
      const { latest } = await fetchLatest({ installed, language: getLanguage() });
      await writeState(native, { checkedAt: Date.now(), latest });
    } catch (_) {
      setFailed(true);
    } finally {
      setChecking(false);
    }
  };

  const update = () => window.dispatchEvent(new CustomEvent(APP_UPDATE_OPEN_EVENT));
  const unskip = () => { writeState(native, { skipped: null, laterUntil: 0 }).catch(() => {}); };

  const newer = state && isNewer(state.latest, installed);
  return (
    <SettingsSection title={t('App-Updates')} scope="device" Icon={CloudDownload}>
      <div data-testid="app-update-settings" className="space-y-3">
        <div>
          <label className="flex items-center gap-2 min-h-11 text-xs font-semibold text-slate-300 cursor-pointer">
            <input type="checkbox" className="w-4 h-4 shrink-0" checked={Boolean(state?.enabled)} disabled={!state}
              aria-describedby={`${ids}-help`} onChange={(e) => toggle(e.target.checked)} />
            <span>{t('Beim Start nach neuen Versionen suchen')}</span>
          </label>
          <SettingsHelp id={`${ids}-help`} text={t('Höchstens einmal am Tag auf GitHub. Gibt es eine neuere App, fragt sie, ob du aktualisieren willst.')} />
        </div>
        <div className="rounded-xl bg-slate-950/60 border border-slate-800 px-3.5 py-2.5 text-xs text-slate-300 space-y-0.5" aria-live="polite">
          <p>{t('Installiert: {version}', { version: installed || '…' })}</p>
          <p>{state?.checkedAt ? t('Zuletzt geprüft: {time}', { time: formatDateTime(new Date(state.checkedAt)) }) : t('Noch nie geprüft')}</p>
          {newer && <p className="text-sky-300 font-semibold">{t('Neu verfügbar: {version}', { version: state.latest.version })}</p>}
          {state?.checkedAt > 0 && !newer && !failed && <p className="text-emerald-300">{t('Du hast die neueste Version.')}</p>}
          {failed && <p role="alert" className="text-amber-300">{t('Prüfen hat nicht geklappt. Bist du online?')}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={checkNow} disabled={checking || !installed} className="btn-secondary text-xs inline-flex items-center gap-2 min-h-11">
            <RefreshCw className={`w-4 h-4 ${checking ? 'animate-spin motion-reduce:animate-none' : ''}`} aria-hidden="true" />
            {t('Jetzt prüfen')}
          </button>
          {newer && (
            <button type="button" onClick={update} className="btn-primary text-xs min-h-11">{t('Auf {version} aktualisieren', { version: state.latest.version })}</button>
          )}
        </div>
        {state?.skipped && newer && state.skipped === state.latest.version && (
          <p className="text-xs text-slate-400">
            {t('Übersprungen: {version}', { version: state.skipped })}
            {' · '}
            <button type="button" onClick={unskip} className="font-semibold text-sky-300 hover:text-sky-200 underline underline-offset-2 min-h-8">{t('Wieder anzeigen')}</button>
          </p>
        )}
      </div>
    </SettingsSection>
  );
}
