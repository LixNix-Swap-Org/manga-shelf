import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ChevronRight, Circle, CircleCheck, CloudDownload, ExternalLink, LoaderCircle, ShieldCheck, TriangleExclamationPoint, X } from 'lucide-react';
import useDialogA11y, { onDialogsChange, openDialogCount } from '../../hooks/useDialogA11y';
import ChangelogInline from '../../components/whatsNew/ChangelogInline';
import { openExternal } from '../openExternal';
import { useLanguage } from '../../i18n/react.jsx';
import { getLanguage, t } from '../../i18n/index.js';
import { formatNumber } from '../../utils/format';
import {
  APP_UPDATE_CHANGED_EVENT, APP_UPDATE_OPEN_EVENT, LATER_MS, START_DELAY_MS, appUpdateBridge, checkDue, installedVersion, isNewer, megabytes,
  readState, shouldOffer, writeState
} from './appUpdateState';
import { RELEASES_PAGE, fetchChecksum, fetchLatest } from './appUpdateCheck';

// i18n
export const APP_UPDATE_ERRORS = {
  network: 'Download abgebrochen: keine Internetverbindung oder GitHub nicht erreichbar.',
  checksum: 'Die Datei ist beschädigt (Prüfsumme passt nicht). Versuch es noch einmal.',
  signature: 'Diese Datei ist mit einem anderen Schlüssel signiert als deine App. Android würde sie nicht installieren.',
  space: 'Zu wenig Speicher frei.',
  older: 'Diese Datei ist keine neuere Version von Manga Shelf.',
  failed: 'Etwas ist schiefgegangen. Versuch es noch einmal.'
};
const ERROR_OF_CODE = { too_big: 'failed', package: 'older', invalid: 'failed', missing: 'failed', busy: 'failed', not_allowed: 'failed' };
// with these the same file will never install: only the release page is offered
const FINAL_ERRORS = new Set(['signature', 'older']);
const SHOWN_TITLES = 3;

export const errorKind = (code) => {
  const kind = ERROR_OF_CODE[code] || code;
  return Object.prototype.hasOwnProperty.call(APP_UPDATE_ERRORS, kind) ? kind : 'failed';
};

/**
 * The installed version and the stored state, a check once a day (at start, a little later, and when the app comes
 * back to the foreground) and the sheet: "Neue Version verfügbar" → download and check → once "Einmal erlauben" →
 * the system installer. Mounted in App.jsx for the Android app only.
 */
export default function AppUpdateHost() {
  useLanguage();
  const [native] = useState(() => appUpdateBridge());
  const plugin = native?.plugins.AppUpdate;
  const [installed, setInstalled] = useState(null);
  const [latest, setLatest] = useState(null);
  const [ready, setReady] = useState(null);
  // null (closed) | offer | download | permission | install | error
  const [phase, setPhase] = useState(null);
  const [hidden, setHidden] = useState(false);
  const [progress, setProgress] = useState({ loaded: 0, total: 0 });
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState(null);
  const [denied, setDenied] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const busyRef = useRef(false);

  const open = phase !== null && !hidden;
  const close = useCallback(() => { setPhase(null); setHidden(false); setExpanded(false); setError(null); setDenied(false); }, []);

  // "Später" (also X, Back and Escape on the offer): again in a day
  const later = useCallback(() => {
    if (phaseRef.current === 'offer' && native) writeState(native, { laterUntil: Date.now() + LATER_MS }).catch(() => {});
    if (phaseRef.current === 'download') {
      setHidden(true);
      return;
    }
    close();
  }, [native, close]);

  const dialogRef = useDialogA11y(open, { onClose: later });
  const ids = useId();

  /** Shows the offer for `state` when it is due (or asked for), once no other dialog is open. */
  const offer = useCallback((state, own, waiting, { asked = false } = {}) => {
    if (!shouldOffer(state, own, Date.now(), { asked })) return;
    setLatest(state.latest);
    setReady(waiting === state.latest.version ? waiting : null);
    if (phaseRef.current !== null) return;
    const show = () => { if (phaseRef.current === null) setPhase('offer'); };
    if (asked || openDialogCount() === 0) {
      show();
      return;
    }
    const stop = onDialogsChange((count) => {
      if (count > 0) return;
      stop();
      show();
    });
  }, []);

  const run = useCallback(async ({ force = false, asked = false } = {}) => {
    if (!plugin || busyRef.current) return;
    busyRef.current = true;
    try {
      const info = await plugin.info();
      const own = installedVersion(info.versionName);
      setInstalled(own);
      let state = await readState(native);
      const now = Date.now();
      if (checkDue(state, now, force) || (state.latest && state.latest.language !== getLanguage() && isNewer(state.latest, own))) {
        setChecking(true);
        try {
          const { latest: found } = await fetchLatest({ installed: own, language: getLanguage() });
          state = await writeState(native, { checkedAt: Date.now(), latest: found });
        } catch (_) {
          // offline or GitHub unreachable: the next start tries again
        } finally {
          setChecking(false);
        }
      }
      // a checked file of an older or the running version is deleted natively; a stale one of another version too
      if (!isNewer(state.latest, own)) plugin.cleanup().catch(() => {});
      offer(state, own, info.ready, { asked });
    } catch (err) {
      console.warn('[App-Update]', err?.message || err);
    } finally {
      busyRef.current = false;
    }
  }, [plugin, native, offer]);

  useEffect(() => {
    if (!plugin) return undefined;
    const timer = setTimeout(() => run(), START_DELAY_MS);
    let handle = null;
    let gone = false;
    // a phone keeps the app for days: check again when it comes back and the last check is a day old
    native.plugins.App?.addListener?.('appStateChange', ({ isActive }) => { if (isActive && phaseRef.current === null) run(); })
      ?.then?.((h) => { if (gone) h.remove(); else handle = h; });
    const onOpen = (e) => run({ force: Boolean(e.detail?.force), asked: true });
    window.addEventListener(APP_UPDATE_OPEN_EVENT, onOpen);
    return () => {
      gone = true;
      clearTimeout(timer);
      handle?.remove?.();
      window.removeEventListener(APP_UPDATE_OPEN_EVENT, onOpen);
    };
  }, [plugin, native, run]);

  // the settings may skip, un-skip or switch the check off meanwhile
  useEffect(() => {
    const onChanged = (e) => { if (e.detail?.latest) setLatest(e.detail.latest); };
    window.addEventListener(APP_UPDATE_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(APP_UPDATE_CHANGED_EVENT, onChanged);
  }, []);

  const fail = (code) => {
    if (code === 'cancelled') {
      close();
      return;
    }
    setError(errorKind(code));
    setHidden(false);
    setPhase('error');
  };

  const install = async (version) => {
    try {
      const info = await plugin.info();
      if (!info.canInstall) {
        setHidden(false);
        setPhase('permission');
        return;
      }
      await plugin.install({ version });
      setHidden(false);
      setPhase('install');
    } catch (err) {
      fail(err?.code === 'missing' ? 'failed' : err?.code);
    }
  };

  const start = async () => {
    if (!latest) return;
    if (ready === latest.version) {
      await install(latest.version);
      return;
    }
    setProgress({ loaded: 0, total: latest.size || 0 });
    setPhase('download');
    let listener = null;
    try {
      const sha256 = await fetchChecksum(latest);
      listener = await plugin.addListener('progress', (e) => setProgress({ loaded: Number(e.loaded) || 0, total: Number(e.total) || 0 }));
      await plugin.download({ url: latest.apkUrl, sha256, version: latest.version });
      setReady(latest.version);
      await install(latest.version);
    } catch (err) {
      fail(err?.code || 'network');
    } finally {
      listener?.remove?.();
    }
  };

  const skip = () => {
    if (latest) writeState(native, { skipped: latest.version }).catch(() => {});
    plugin.cleanup().catch(() => {});
    close();
  };

  const allow = async () => {
    try {
      const { canInstall } = await plugin.openInstallSettings();
      if (!canInstall) {
        setDenied(true);
        return;
      }
      setDenied(false);
      await install(latest.version);
    } catch (err) {
      fail(err?.code);
    }
  };

  const cancelDownload = () => { plugin.cancel().catch(() => {}); };

  if (!plugin || !open || !latest) return null;

  const items = latest.items || [];
  const shownItems = expanded ? items : items.slice(0, SHOWN_TITLES);
  const totalMb = megabytes(progress.total || latest.size);
  const loadedMb = Math.min(totalMb, Math.floor((progress.loaded || 0) / (1024 * 1024) * 10) / 10);
  const percent = progress.total > 0 ? Math.min(100, Math.round((progress.loaded / progress.total) * 100)) : 0;
  const downloaded = percent >= 100;

  const iconBox = (Icon, tone = 'sky') => (
    <span className={`flex w-10 h-10 rounded-2xl border items-center justify-center shrink-0 ${tone === 'amber'
      ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
      : 'bg-sky-500/15 border-sky-500/45 text-sky-300'}`}
    >
      <Icon className="w-5 h-5" aria-hidden="true" />
    </span>
  );

  const step = (state, label) => (
    <li className="flex items-center gap-2.5 text-sm">
      {state === 'done' && <CircleCheck className="w-[18px] h-[18px] text-emerald-400 shrink-0" aria-hidden="true" />}
      {state === 'busy' && <LoaderCircle className="w-[18px] h-[18px] text-sky-300 animate-spin motion-reduce:animate-none shrink-0" aria-hidden="true" />}
      {state === 'todo' && <Circle className="w-[18px] h-[18px] text-slate-400 shrink-0" aria-hidden="true" />}
      <span className={state === 'todo' ? 'text-slate-400' : 'font-semibold text-slate-100'}>{label}</span>
    </li>
  );

  let title;
  let body;
  if (phase === 'offer') {
    title = (
      <>
        {iconBox(CloudDownload)}
        <div className="flex-1 min-w-0">
          <h2 id={`${ids}-title`} className="text-base font-bold text-white">{t('Neue Version verfügbar: {version}', { version: latest.version })}</h2>
          <p className="text-sm text-slate-300 mt-1">
            {ready === latest.version
              ? t('Du hast {current} · bereits geladen', { current: installed || '' })
              : t('Du hast {current} · Download {size} MB', { current: installed || '', size: formatNumber(megabytes(latest.size), 0) })}
          </p>
        </div>
        <button type="button" onClick={later} className="hit-44 shrink-0 -mt-1 -mr-1 p-1.5 rounded-lg text-slate-400 hover:text-white" aria-label={t('Später')} title={t('Später')}>
          <X className="w-5 h-5" aria-hidden="true" />
        </button>
      </>
    );
    body = (
      <>
        {items.length > 0 && (
          <div className="rounded-2xl bg-slate-950/60 border border-slate-800 px-4 py-3">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">{t('Was ist neu')}</h3>
            <ul className={`mt-2 space-y-1.5 text-sm text-slate-200 list-disc pl-4 ${expanded ? 'max-h-[40dvh] overflow-y-auto' : ''}`}>
              {shownItems.map((item, i) => (
                <li key={i}>
                  <span className={expanded ? 'font-semibold text-white' : ''}><ChangelogInline text={item.title} /></span>
                  {expanded && item.text && <span className="block text-slate-300 mt-0.5"><ChangelogInline text={item.text} /></span>}
                </li>
              ))}
            </ul>
            {(items.length > SHOWN_TITLES || items.some((i) => i.text)) && (
              <button type="button" onClick={() => setExpanded((v) => !v)} aria-expanded={expanded}
                className="inline-flex items-center gap-1 mt-2 min-h-[32px] text-sm font-semibold text-sky-300 hover:text-sky-200">
                {expanded ? t('Weniger zeigen') : t('Alles lesen')}
                <ChevronRight className={`w-4 h-4 transition-transform motion-reduce:transition-none ${expanded ? '-rotate-90' : ''}`} aria-hidden="true" />
              </button>
            )}
          </div>
        )}
        <p className="text-xs text-slate-400 leading-relaxed">{t('Deine Sammlung und deine Anmeldung bleiben erhalten. Android fragt am Ende noch einmal, ob du aktualisieren willst.')}</p>
        <div className="flex flex-col gap-2">
          <button type="button" onClick={start} data-autofocus className="btn-primary min-h-12">{ready === latest.version ? t('Jetzt installieren') : t('Jetzt aktualisieren')}</button>
          <button type="button" onClick={later} className="btn-secondary min-h-12">{t('Später')}</button>
          <button type="button" onClick={skip} className="min-h-10 text-sm font-medium text-slate-400 hover:text-slate-200 underline underline-offset-4">{t('Diese Version überspringen')}</button>
        </div>
      </>
    );
  } else if (phase === 'download') {
    title = (
      <>
        {iconBox(CloudDownload)}
        <div className="flex-1 min-w-0">
          <h2 id={`${ids}-title`} className="text-base font-bold text-white">{t('Update auf {version}', { version: latest.version })}</h2>
          <p className="text-sm text-slate-300 mt-1">{t('Du kannst die App solange weiter benutzen.')}</p>
        </div>
      </>
    );
    body = (
      <>
        <div>
          <div className="flex justify-between text-sm text-slate-300">
            <span>{t('{loaded} von {total} MB', { loaded: formatNumber(loadedMb, 1), total: formatNumber(totalMb, 0) })}</span>
            <span>{`${percent} %`}</span>
          </div>
          <div role="progressbar" aria-label={t('Herunterladen')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}
            className="mt-1.5 h-2 rounded-full bg-slate-800 overflow-hidden">
            <div className="h-full rounded-full bg-sky-500 transition-[width] motion-reduce:transition-none" style={{ width: `${percent}%` }} />
          </div>
        </div>
        <ul className="rounded-2xl bg-slate-950/60 border border-slate-800 px-4 py-3 space-y-2.5">
          {step(downloaded ? 'done' : 'busy', t('Herunterladen'))}
          {step(downloaded ? 'busy' : 'todo', t('Datei prüfen'))}
          {step('todo', t('Installieren'))}
        </ul>
        <div className="flex flex-col gap-2">
          <button type="button" onClick={cancelDownload} className="btn-secondary min-h-12">{t('Abbrechen')}</button>
          <button type="button" onClick={() => setHidden(true)} data-autofocus className="min-h-10 text-sm font-medium text-slate-400 hover:text-slate-200 underline underline-offset-4">{t('Im Hintergrund weiter')}</button>
        </div>
      </>
    );
  } else if (phase === 'permission') {
    title = (
      <>
        {iconBox(ShieldCheck)}
        <div className="flex-1 min-w-0">
          <h2 id={`${ids}-title`} className="text-base font-bold text-white">{t('Einmal erlauben')}</h2>
          <p className="text-sm text-slate-300 mt-1 leading-relaxed">{t('Damit Manga Shelf sich selbst aktualisieren kann, muss Android das einmal erlauben. Danach fragt es nicht mehr.')}</p>
        </div>
      </>
    );
    body = (
      <>
        <ol className="rounded-2xl bg-slate-950/60 border border-slate-800 py-3 pr-4 pl-8 list-decimal space-y-1 text-sm text-slate-200">
          <li>{t('Tippe unten auf „Zu den Einstellungen“.')}</li>
          <li>{t('Schalte dort den Schalter für Manga Shelf ein.')}</li>
          <li>{t('Geh zurück zur App. Das Update geht dann von selbst weiter.')}</li>
        </ol>
        {denied
          ? <p role="alert" className="text-sm text-amber-300">{t('Noch nicht erlaubt. Schalte den Schalter für Manga Shelf ein und komm zurück.')}</p>
          : <p className="text-xs text-slate-400 leading-relaxed">{t('Die Erlaubnis gilt nur für Manga Shelf. Du kannst sie in den Android-Einstellungen jederzeit wieder ausschalten.')}</p>}
        <div className="flex flex-col gap-2">
          <button type="button" onClick={allow} data-autofocus className="btn-primary min-h-12">{t('Zu den Einstellungen')}</button>
          <button type="button" onClick={close} className="btn-secondary min-h-12">{t('Abbrechen')}</button>
        </div>
      </>
    );
  } else if (phase === 'install') {
    title = (
      <>
        {iconBox(CloudDownload)}
        <div className="flex-1 min-w-0">
          <h2 id={`${ids}-title`} className="text-base font-bold text-white">{t('Android fragt jetzt nach')}</h2>
          <p className="text-sm text-slate-300 mt-1 leading-relaxed">{t('Tippe im Android-Fenster auf „Aktualisieren“. Danach startet die App neu, und du bleibst angemeldet.')}</p>
        </div>
      </>
    );
    body = (
      <div className="flex flex-col gap-2">
        <button type="button" onClick={() => install(latest.version)} className="btn-primary min-h-12">{t('Installation öffnen')}</button>
        <button type="button" onClick={close} data-autofocus className="btn-secondary min-h-12">{t('Schließen')}</button>
      </div>
    );
  } else {
    const final = FINAL_ERRORS.has(error);
    title = (
      <>
        {iconBox(TriangleExclamationPoint, 'amber')}
        <div className="flex-1 min-w-0">
          <h2 id={`${ids}-title`} className="text-base font-bold text-white">{t('Update hat nicht geklappt')}</h2>
          <p className="text-sm text-slate-300 mt-1">{t('Die App ist unverändert, es ist nichts verloren.')}</p>
        </div>
      </>
    );
    body = (
      <>
        <p role="alert" className="rounded-2xl bg-amber-950/40 border border-amber-500/50 px-4 py-3 text-sm text-amber-100">{t(APP_UPDATE_ERRORS[error || 'failed'])}</p>
        <div className="flex flex-col gap-2">
          {!final && <button type="button" onClick={start} data-autofocus className="btn-primary min-h-12">{t('Erneut versuchen')}</button>}
          <button type="button" onClick={() => openExternal(latest.page || RELEASES_PAGE)} className="btn-secondary min-h-12 inline-flex items-center justify-center gap-2">
            <ExternalLink className="w-4 h-4" aria-hidden="true" />
            {t('Release-Seite öffnen')}
          </button>
          <button type="button" onClick={close} className="min-h-10 text-sm font-medium text-slate-400 hover:text-slate-200">{t('Schließen')}</button>
        </div>
      </>
    );
  }

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={`${ids}-title`}
      tabIndex={-1}
      data-testid="app-update-sheet"
      data-phase={phase}
      data-checking={checking ? 'true' : undefined}
      onClick={(e) => { if (e.target === e.currentTarget && phase !== 'download') later(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') later(); }}
      className="outline-none fixed inset-0 z-[66] flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm animate-fade-in"
    >
      <section className="w-full sm:max-w-md max-h-[100dvh] overflow-y-auto bg-slate-900 border-t sm:border border-slate-800 rounded-t-3xl sm:rounded-3xl shadow-2xl px-5 pt-5 pb-[max(1.75rem,env(safe-area-inset-bottom))] sm:pb-6 flex flex-col gap-3.5">
        <div className="flex items-start gap-3">{title}</div>
        {body}
      </section>
    </div>
  );
}
