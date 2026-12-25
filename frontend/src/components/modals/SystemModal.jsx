import { useCallback, useEffect, useRef, useState } from 'react';
import { Archive, CircleCheck, Database, HardDrive, KeyRound, LogOut, RefreshCw, Server, Sparkles, TriangleExclamationPoint, X } from 'lucide-react';
import useDialogA11y from '../../hooks/useDialogA11y';
import api, { TIMEOUTS, rememberToken } from '../../utils/api';
import { notify } from '../../utils/notify';
import { formatCount, formatDateTime, formatNumber, formatRelative } from '../../utils/format';
import ApiKeyCard from './ApiKeyCard';
import { ScopePill } from './SettingsExtras';
import TmdbAttribution from '../TmdbAttribution';
import { Facts, Section } from '../system/SystemSection';
import UpdateSection from '../system/UpdateSection';
// push test: admin push test, only for testing (services/pushAdmin.js says how to remove it)
import PushTestSection from '../system/PushTestSection';
import ModulesSection from '../system/ModulesSection';
import { useApiKeys } from './AccountModal';
import { t, tn } from '../../i18n/index.js';
import { payloadText } from '../../i18n/serverText.js';
import { SameDiskHint } from './backup/SecondLocation';

const GB = 1024 * 1024 * 1024;
const MB = 1024 * 1024;

/** '512 KB', '3,4 MB', '1,25 GB'; '–' when unknown. */
export function formatBytes(bytes) {
  const n = Number(bytes);
  if (bytes === null || bytes === undefined || !Number.isFinite(n)) return '–';
  if (n >= GB) return `${formatNumber(n / GB, 2, { fixed: true })} GB`;
  if (n >= MB) return `${formatNumber(n / MB, 1, { fixed: true })} MB`;
  return `${formatNumber(Math.ceil(n / 1024))} KB`;
}

/** '2 Tage, 3 Std.' / '5 Std., 12 Min.' / '4 Min.'. */
export function formatUptime(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const days = Math.floor(s / 86400);
  const hours = Math.floor((s % 86400) / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  if (days > 0) return t('{days}, {hours} Std.', { days: formatCount(days, 'Tag', 'Tage'), hours });
  if (hours > 0) return t('{hours} Std., {minutes} Min.', { hours, minutes });
  return t('{minutes} Min.', { minutes });
}

// i18n
const HEALTH_TEXT = { ok: 'In Ordnung', degraded: 'Eingeschränkt', error: 'Fehler' };
// i18n
const CHECK_TEXT = {
  disk: { low: 'wenig freier Speicher', unknown: 'freier Speicher unbekannt' },
  backup: { missing: 'kein geprüfter Snapshot', stale: 'letzter geprüfter Snapshot älter als 48 Std.', pending: 'noch kein geprüfter Snapshot' },
  db: { error: 'Datenbank nicht erreichbar' },
  writable: { error: 'Datenverzeichnis nicht beschreibbar' }
};

function healthNotes(health) {
  const notes = [];
  for (const [key, texts] of Object.entries(CHECK_TEXT)) {
    const text = texts[health?.checks?.[key]];
    if (text) notes.push(t(text));
  }
  if (health?.checks?.restoring) notes.push(t('Wiederherstellung läuft'));
  return notes;
}

/** A destructive action asks once more inline (no window.confirm). */
function ConfirmButton({ id, label, confirmLabel, question, busy, disabled, onConfirm, Icon }) {
  const [asking, setAsking] = useState(false);
  const confirmRef = useRef(null);
  const openerRef = useRef(null);
  const wasAsking = useRef(false);
  useEffect(() => {
    if (asking) confirmRef.current?.focus();
    else if (wasAsking.current) openerRef.current?.focus();
    wasAsking.current = asking;
  }, [asking]);
  if (!asking) {
    return (
      <button ref={openerRef} type="button" id={id} className="btn-secondary text-xs inline-flex items-center gap-1.5" disabled={busy || disabled} onClick={() => setAsking(true)}>
        {busy ? <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Icon className="w-3.5 h-3.5" aria-hidden="true" />} {label}
      </button>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-xs" role="group" aria-label={question}>
      <span className="text-amber-200">{question}</span>
      <button ref={confirmRef} type="button" className="btn-primary text-xs !bg-rose-700 hover:!bg-rose-800" onClick={() => { setAsking(false); onConfirm(); }}>{confirmLabel}</button>
      <button type="button" className="btn-secondary text-xs" onClick={() => setAsking(false)}>{t('Abbrechen')}</button>
    </span>
  );
}

function poolText(state) {
  if (!state) return '–';
  if (state.enabled === false) return t('abgeschaltet');
  const parts = [
    tn('{n} Anfrage in der letzten Stunde', '{n} Anfragen in der letzten Stunde', state.used_last_hour || 0),
    t('Limit {limit}/Min.', { limit: formatNumber(state.limit) })
  ];
  if (state.paused_until && state.paused_until > Date.now()) parts.push(t('pausiert'));
  if (state.circuit && state.circuit !== 'closed') parts.push(t('vorübergehend abgeschaltet'));
  return parts.join(' · ');
}

function SourcesSection({ info }) {
  const keys = useApiKeys({ admin: true, user: false });
  const [pool, setPool] = useState(null);
  const [poolError, setPoolError] = useState(false);

  useEffect(() => {
    let alive = true;
    api.get('/api/anime/sources')
      .then((data) => { if (alive) setPool(data); })
      .catch(() => { if (alive) setPoolError(true); });
    return () => { alive = false; };
  }, []);

  const withKeys = info?.sources?.users_with_keys;
  return (
    <Section id="system-sources-title" title={t('Quellen')} Icon={KeyRound}>
      <Facts rows={[
        [t('AniList (gemeinsamer Pool)'), poolError ? t('nicht verfügbar') : poolText(pool?.anilist)],
        [pool?.mal?.adapter === 'mal' ? t('MyAnimeList (Instanz)') : t('MyAnimeList (Jikan, Pool)'), poolError ? t('nicht verfügbar') : poolText(pool?.mal)],
        [t('Benutzer mit eigenem Schlüssel'), withKeys === null || withKeys === undefined ? '–' : formatNumber(withKeys)]
      ]} />
      {keys.error && <p role="alert" className="text-xs text-rose-300">{keys.error}</p>}
      {!keys.error && keys.instanceKeys.length > 0 && (
        <div className="space-y-2" data-testid="system-instance-keys">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-1">
            <h4 className="text-xs font-semibold text-slate-300">{t('Schlüssel für alle')}</h4>
            <ScopePill scope="everyone" />
          </div>
          {keys.instanceKeys.map((state) => {
            const guide = keys.guideOf(state.provider);
            return guide ? (
              <ApiKeyCard
                key={state.provider}
                guide={guide}
                state={state}
                scope="instance"
                collapsible
                headingLevel={5}
                busy={keys.busy === `instance:${state.provider}`}
                onSave={(secret) => keys.save('instance', state.provider, secret)}
                onRemove={() => keys.remove('instance', state.provider)}
              />
            ) : null;
          })}
          <p className="text-xs text-slate-400">{t('Eine Umgebungsvariable hat Vorrang. Wer einen eigenen Schlüssel hinterlegt, nutzt zuerst diesen.')}</p>
        </div>
      )}
      {keys.guideOf('tmdb') && <TmdbAttribution />}
    </Section>
  );
}

/**
 * Admin system page: version and update, health, storage, backups ("Backup jetzt"), orphaned uploads
 * ("Waisen aufräumen"), sessions ("Alle Sitzungen beenden"), the sources (pool use, instance keys) and the push test.
 */
export default function SystemModal({ isOpen, onClose, section = null }) {
  const dialogRef = useDialogA11y(isOpen);
  const [info, setInfo] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(null);
  const [scrolled, setScrolled] = useState(false);

  const load = useCallback(async ({ refresh = false, silent = false } = {}) => {
    if (!silent) {
      setLoading(true);
      setLoadError('');
    }
    try {
      setInfo(await api.get(`/api/system${refresh ? '?refresh=1' : ''}`, { fallback: t('Systemdaten konnten nicht geladen werden') }));
    } catch (err) {
      if (!silent) setLoadError(err?.message || t('Systemdaten konnten nicht geladen werden'));
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) load();
  }, [isOpen, load]);

  // opened for one part ("System öffnen" in Einstellungen → Dienste: 'sources'): scroll to it once it is there
  const scrolledTo = useRef(null);
  useEffect(() => {
    if (!isOpen || !section || !info || scrolledTo.current === section) return;
    const el = document.getElementById(`system-${section}-title`);
    if (!el) return;
    scrolledTo.current = section;
    el.scrollIntoView?.({ block: 'start' });
    // the cards load on their own (keys, pool, push test) and grow after this first scroll, which then stops short of
    // the part: keep it at the top while the dialog grows, for a few seconds or until the person scrolls or types
    const overlay = dialogRef.current;
    const box = overlay?.firstElementChild;
    if (!box || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => el.scrollIntoView?.({ block: 'start' }));
    observer.observe(box);
    const USER_EVENTS = ['wheel', 'touchstart', 'keydown', 'pointerdown'];
    const stop = () => {
      observer.disconnect();
      clearTimeout(timer);
      USER_EVENTS.forEach((type) => overlay.removeEventListener(type, stop));
    };
    const timer = setTimeout(stop, 3000);
    USER_EVENTS.forEach((type) => overlay.addEventListener(type, stop, { passive: true }));
    return stop;
  }, [isOpen, section, info, dialogRef]);

  if (!isOpen) return null;

  const run = async (name, action) => {
    setBusy(name);
    try {
      await action();
    } catch (err) {
      notify.error(err, { fallback: t('Aktion fehlgeschlagen') });
    } finally {
      setBusy(null);
    }
  };

  const backupNow = () => run('backup', async () => {
    const result = await api.post('/api/backups/create', {}, { timeout: TIMEOUTS.long, fallback: t('Snapshot konnte nicht erstellt werden') });
    if (result?.warning) notify.error(payloadText(result, 'warning'));
    else notify.success(t('Snapshot erstellt und geprüft'));
    await load();
  });

  const cleanOrphans = () => run('orphans', async () => {
    const result = await api.post('/api/system/orphans/clean', {}, { timeout: TIMEOUTS.long, fallback: t('Aufräumen fehlgeschlagen') });
    if (result?.skipped) notify.info(t('Nichts gelöscht: die Bildliste eines Sicherungs-Snapshots ist nicht lesbar (Details im Server-Log).'));
    else notify.success(t('{files} entfernt ({size})', { files: formatCount(result?.removed || 0, 'verwaiste Datei', 'verwaiste Dateien'), size: formatBytes(result?.bytes || 0) }));
    await load();
  });

  const endSessions = () => run('sessions', async () => {
    const result = await api.post('/api/system/sessions/end-all', {}, { fallback: t('Sitzungen konnten nicht beendet werden') });
    rememberToken(result, { rotate: true });
    notify.success(t('Alle Sitzungen beendet ({count}). Du bleibst auf diesem Gerät angemeldet.', { count: formatCount(result?.users || 0, 'Benutzer', 'Benutzer') }));
  });

  const requestClose = () => {
    if (!busy) onClose();
  };

  const db = info?.database;
  const storage = info?.storage;
  const backups = info?.backups;
  const orphans = info?.orphans;
  const update = info?.update;
  const notes = healthNotes(info?.health);
  const status = info?.health?.status;

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="system-modal-title"
      data-busy={busy ? 'true' : undefined}
      tabIndex={-1}
      onClick={(e) => { if (e.target === e.currentTarget) requestClose(); }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        requestClose();
      }}
      onScroll={(e) => { if (e.target === e.currentTarget) setScrolled(e.currentTarget.scrollTop > 0); }}
      className="outline-none dialog-overlay z-50 bg-black/75 backdrop-blur-sm animate-fade-in"
    >
      <div className="dialog-box glass-panel max-w-2xl rounded-2xl sm:rounded-3xl px-5 pb-5 sm:px-7 sm:pb-7 short:px-4 short:pb-4 border border-slate-700/80 shadow-2xl space-y-4">
        {/* stays put while the long page scrolls, like the head of the settings */}
        <div
          data-testid="system-head"
          className={`dialog-sticky-head short:static z-10 -mx-5 px-5 sm:-mx-7 sm:px-7 short:-mx-4 short:px-4 pt-5 sm:pt-7 short:pt-4 rounded-t-2xl sm:rounded-t-3xl transition-shadow ${scrolled ? 'bg-slate-900 shadow-[0_10px_18px_-8px_rgba(0,0,0,0.85)]' : ''}`}
        >
        <div className="flex items-center justify-between pb-4 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-brand-500/15 border border-brand-500/40 text-brand-300 flex items-center justify-center">
              <Server className="w-5 h-5" aria-hidden="true" />
            </div>
            <h2 id="system-modal-title" className="text-xl font-bold text-white">{t('System')}</h2>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => { if (!loading) load({ refresh: true }); }}
              aria-disabled={loading || undefined}
              aria-label={t('Neu laden')}
              title={t('Neu laden (zählt verwaiste Bilder neu)')}
              className="text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-slate-800 transition-colors aria-disabled:opacity-40 aria-disabled:cursor-default"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={requestClose}
              disabled={Boolean(busy)}
              data-autofocus
              aria-label={t('Schließen')}
              className="hit-44 text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-slate-800 transition-colors disabled:opacity-40"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>
        </div>
        </div>

        {loadError && (
          <div role="alert" className="text-sm text-rose-300 flex items-center justify-between gap-3">
            <span>{loadError}</span>
            <button type="button" className="btn-secondary text-xs" onClick={() => load()}>{t('Erneut versuchen')}</button>
          </div>
        )}
        {!info && !loadError && <p role="status" className="text-sm text-slate-400">{t('Wird geladen…')}</p>}

        {info && (
          <>
            {update && update.enabled !== false && (
              <UpdateSection
                update={update}
                instanceId={info.instance_id || null}
                platform={info.platform}
                busy={busy}
                onBusyChange={setBusy}
                onReload={load}
              />
            )}

            <Section id="system-overview-title" title={t('Server')} Icon={Server}>
              <p className={`text-xs flex items-center gap-1.5 ${status === 'ok' ? 'text-emerald-300' : status === 'error' ? 'text-rose-300' : 'text-amber-300'}`} data-testid="system-health">
                {status === 'ok' ? <CircleCheck className="w-3.5 h-3.5" aria-hidden="true" /> : <TriangleExclamationPoint className="w-3.5 h-3.5" aria-hidden="true" />}
                {HEALTH_TEXT[status] ? t(HEALTH_TEXT[status]) : t('Unbekannt')}{notes.length ? `: ${notes.join(', ')}` : ''}
              </p>
              <Facts rows={[
                [t('Version'), update?.checked_at && !update.available ? t('v{version} (aktuell)', { version: info.version }) : `v${info.version}`],
                ['Node.js', info.node],
                [t('Läuft seit'), formatUptime(info.uptime)],
                [t('Arbeitsspeicher'), formatBytes(info.memory_rss)],
                [t('Datenverzeichnis'), <code key="dir" className="break-all">{info.data_dir}</code>],
                [t('Schema'), db
                  ? (db.schema_version !== db.latest_schema_version
                    ? t('v{version} (erwartet v{expected})', { version: db.schema_version, expected: db.latest_schema_version })
                    : `v${db.schema_version}`)
                  : '–']
              ]} />
            </Section>

            <Section id="system-storage-title" title={t('Speicher')} Icon={HardDrive}>
              <Facts rows={[
                [t('Datenbank'), db ? `${formatBytes(db.bytes)}${db.wal_bytes ? ` + ${formatBytes(db.wal_bytes)} WAL` : ''}` : '–'],
                [t('Bilder (Uploads)'), storage ? `${formatNumber(storage.uploads.count)} · ${formatBytes(storage.uploads.bytes)}` : '–'],
                [t('Snapshots'), backups ? `${formatNumber(backups.count)} · ${formatBytes(backups.bytes)}` : '–'],
                [t('Frei auf dem Datenträger'), storage
                  ? (storage.total_bytes
                    ? t('{free} von {total}', { free: formatBytes(storage.free_bytes), total: formatBytes(storage.total_bytes) })
                    : formatBytes(storage.free_bytes))
                  : '–'],
                db?.counts && [t('Inhalt'), [
                  tn('{n} Reihe', '{n} Reihen', db.counts.mangas),
                  tn('{n} Band', '{n} Bände', db.counts.volumes),
                  db.counts.animes ? tn('{n} Anime', '{n} Anime', db.counts.animes) : null,
                  formatCount(db.counts.users, 'Benutzer', 'Benutzer')
                ].filter(Boolean).join(' · ')]
              ]} />
            </Section>

            <Section
              id="system-backups-title"
              title={t('Backups')}
              Icon={Archive}
              actions={(
                <button type="button" id="btn-system-backup" className="btn-primary text-xs inline-flex items-center gap-1.5" disabled={Boolean(busy)} onClick={backupNow}>
                  {busy === 'backup' ? <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Database className="w-3.5 h-3.5" aria-hidden="true" />} {t('Backup jetzt')}
                </button>
              )}
            >
              <Facts rows={[
                [t('Letzter geprüfter Snapshot'), backups?.last_verified ? `${formatDateTime(backups.last_verified.created_at)} (${formatRelative(backups.last_verified.created_at)})` : t('keiner')],
                backups?.last_failed && [t('Letzter Fehlschlag'), `${formatDateTime(backups.last_failed.created_at)}${backups.last_failed.verify_error ? ` – ${backups.last_failed.verify_error}` : ''}`],
                backups?.schedule && [t('Automatisch'), `${t('täglich ab {hour} Uhr ({timeZone})', { hour: backups.schedule.hour, timeZone: backups.schedule.time_zone })}${backups.daily_due ? ` · ${t('heute noch offen')}` : ''}`],
                backups?.copy && [t('Zweiter Speicherort'), !backups.copy.dir
                  ? t('nicht eingerichtet')
                  : backups.copy.error
                    ? `${backups.copy.dir} – ${t('Kopie fehlgeschlagen')}`
                    : `${backups.copy.dir}${backups.copy.ok_at ? ` · ${t('Letzte Kopie: {when}', { when: formatDateTime(backups.copy.ok_at) })}` : ''}`],
                info.jobs?.running?.length > 0 && [t('Läuft gerade'), info.jobs.running.join(', ')]
              ]} />
              {backups?.copy?.same_disk_hint && <SameDiskHint className="mt-3" elsewhere />}
            </Section>

            <Section
              id="system-orphans-title"
              title={t('Verwaiste Bilder')}
              Icon={Sparkles}
              actions={(
                <ConfirmButton
                  id="btn-system-orphans"
                  label={t('Waisen aufräumen')}
                  confirmLabel={t('Ja, löschen')}
                  question={t('{count} endgültig löschen?', { count: formatCount(orphans?.count || 0, 'Datei', 'Dateien') })}
                  busy={busy === 'orphans'}
                  disabled={Boolean(busy) || !orphans?.count || orphans?.skipped}
                  onConfirm={cleanOrphans}
                  Icon={Sparkles}
                />
              )}
            >
              <p className="text-xs text-slate-300" data-testid="system-orphans">
                {orphans?.count === null || orphans?.count === undefined
                  ? t('Konnte nicht gezählt werden.')
                  : t('{count} ohne Verwendung ({size}), älter als 7 Tage.', { count: formatCount(orphans.count, 'Bild', 'Bilder'), size: formatBytes(orphans.bytes) })}
                {orphans?.skipped ? ` ${t('Aufräumen ist gesperrt: die Bildliste eines Sicherungs-Snapshots ist nicht lesbar.')}` : ''}
              </p>
            </Section>

            <Section
              id="system-sessions-title"
              title={t('Sitzungen')}
              Icon={LogOut}
              actions={(
                <ConfirmButton
                  id="btn-system-sessions"
                  label={t('Alle Sitzungen beenden')}
                  confirmLabel={t('Ja, beenden')}
                  question={t('Alle Geräte aller Benutzer abmelden?')}
                  busy={busy === 'sessions'}
                  disabled={Boolean(busy)}
                  onConfirm={endSessions}
                  Icon={LogOut}
                />
              )}
            >
              <p className="text-xs text-slate-400">{t('Meldet jeden Benutzer auf allen Geräten ab (z. B. nach einem verlorenen Handy). Du bleibst auf diesem Gerät angemeldet.')}</p>
            </Section>

            <SourcesSection info={info} />

            <ModulesSection />

            {/* push test */}
            <PushTestSection />
          </>
        )}
      </div>
    </div>
  );
}
