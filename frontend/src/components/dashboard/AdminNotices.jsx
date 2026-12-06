import { useEffect, useState } from 'react';
import { CloudDownload, TriangleExclamationPoint, X } from 'lucide-react';
import { backupHidden, hideBackup, hideUpdate, loadAdminNotices, OPEN_SYSTEM_EVENT, updateHidden } from '../../utils/adminNotices';
import { formatDateTime, formatNumber } from '../../utils/format';
import { payloadText } from '../../i18n/serverText.js';
import { t } from '../../i18n/index.js';
import { APP_VERSION } from './dashboardShell';

/** Bytes as "850 MB" or "1,2 GB". */
function size(bytes) {
  const mb = (Number(bytes) || 0) / (1024 * 1024);
  return mb >= 1024 ? `${formatNumber(mb / 1024, 1)} GB` : `${formatNumber(Math.round(mb), 0)} MB`;
}

/** One sentence per backup problem (services/adminNotices.js backupProblems). */
function problemText(p) {
  if (p.kind === 'daily_failed') {
    return p.at
      ? t('Das tägliche Backup vom {date} hat den Wiederherstellungstest nicht bestanden.', { date: formatDateTime(p.at) })
      : t('Das letzte tägliche Backup hat den Wiederherstellungstest nicht bestanden.');
  }
  if (p.kind === 'daily_missing') {
    return p.at
      ? t('Das letzte geprüfte tägliche Backup ist vom {date}.', { date: formatDateTime(p.at) })
      : t('Es gibt noch kein tägliches Backup.');
  }
  if (p.kind === 'copy_failed') {
    const reason = payloadText(p, 'error');
    return reason ? t('Die Kopie an den zweiten Ort ist fehlgeschlagen: {reason}', { reason }) : t('Die Kopie an den zweiten Ort ist fehlgeschlagen.');
  }
  if (p.kind === 'disk_low') {
    return t(
      'Wenig Speicherplatz für Backups: noch {free} frei, empfohlen sind mindestens {needed} (ein Backup braucht etwa {backup}).',
      { free: size(p.free_bytes), needed: size(p.needed_bytes), backup: size(p.needed_bytes / 2) }
    );
  }
  return null;
}

/**
 * Start page of an admin (server only): an amber card when the backups have a problem (failed restore test, no verified
 * daily backup for two days, second location failing, little space) with "Backups öffnen", and a card when a newer
 * version is out with "Ansehen" (the system dialog). Both come from GET /api/system/notices; the server's daily check
 * finds the version without anyone opening the system page.
 */
export default function AdminNotices({ enabled = true, onOpenBackups }) {
  const [state, setState] = useState(null);
  const [, setHidden] = useState(0);

  useEffect(() => {
    if (!enabled) {
      setState(null);
      return undefined;
    }
    let alive = true;
    loadAdminNotices()
      .then((body) => { if (alive) setState(body && typeof body === 'object' ? body : null); })
      .catch(() => { if (alive) setState(null); });
    return () => { alive = false; };
  }, [enabled]);

  if (!enabled || !state) return null;
  const problems = (Array.isArray(state.backup) ? state.backup : []).filter((p) => problemText(p));
  const showBackup = problems.length > 0 && !backupHidden(problems);
  const latest = state.update && state.update.latest;
  const showUpdate = Boolean(latest) && !updateHidden(latest);
  if (!showBackup && !showUpdate) return null;
  const later = () => { hideBackup(problems); setHidden((n) => n + 1); };
  const skipVersion = () => { hideUpdate(latest); setHidden((n) => n + 1); };

  return (
    <div className="space-y-3 mb-6 sm:mb-8">
      {showBackup && (
        <section role="alert" aria-labelledby="admin-backup-title" data-testid="admin-backup-notice"
          className="rounded-2xl border border-amber-500/50 bg-amber-950/40 p-4 flex items-start gap-3 sm:gap-4">
          <span className="flex w-9 h-9 sm:w-10 sm:h-10 rounded-2xl bg-amber-500/20 border border-amber-500/40 items-center justify-center text-amber-300 shrink-0">
            <TriangleExclamationPoint className="w-5 h-5" aria-hidden="true" />
          </span>
          <div className="flex-1 min-w-0">
            <h3 id="admin-backup-title" className="text-sm sm:text-base font-bold text-white">{t('Problem mit den Backups')}</h3>
            <ul className="text-sm text-amber-100/90 mt-1 space-y-0.5">
              {problems.map((p) => <li key={p.kind}>{problemText(p)}</li>)}
            </ul>
            <div className="flex flex-wrap gap-2 mt-3">
              {onOpenBackups && <button type="button" onClick={onOpenBackups} className="btn-primary text-xs px-4 min-h-[44px]">{t('Backups öffnen')}</button>}
              <button type="button" onClick={later} className="btn-secondary text-xs px-4 min-h-[44px]">{t('Später')}</button>
            </div>
          </div>
          <button type="button" onClick={later} className="hidden sm:block hit-44 shrink-0 text-slate-400 hover:text-white p-1 rounded-lg" aria-label={t('Hinweis schließen')} title={t('Hinweis schließen')}>
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </section>
      )}
      {showUpdate && (
        <section aria-labelledby="admin-update-title" data-testid="admin-update-notice"
          className="rounded-2xl border border-sky-500/50 bg-sky-950/50 p-3 sm:p-4 flex items-start gap-3">
          <CloudDownload className="w-5 h-5 text-sky-300 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="flex-1 min-w-0 text-sm text-slate-100 space-y-1">
            <h3 id="admin-update-title" className="font-semibold text-white">{t('Neue Version verfügbar: {version}', { version: latest })}</h3>
            <p className="text-slate-300">{t('Du hast {current}. Unter System siehst du, was neu ist, und kannst das Update starten.', { current: APP_VERSION })}</p>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              <button type="button" onClick={() => window.dispatchEvent(new CustomEvent(OPEN_SYSTEM_EVENT))} aria-label={t('Update ansehen')} className="text-xs font-semibold text-sky-300 hover:text-sky-200 underline underline-offset-2 min-h-[32px]">{t('Ansehen')}</button>
            </div>
          </div>
          <button type="button" onClick={skipVersion} className="hit-44 shrink-0 text-slate-400 hover:text-white p-1 rounded-lg" aria-label={t('Hinweis für diese Version ausblenden')} title={t('Hinweis für diese Version ausblenden')}>
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </section>
      )}
    </div>
  );
}
