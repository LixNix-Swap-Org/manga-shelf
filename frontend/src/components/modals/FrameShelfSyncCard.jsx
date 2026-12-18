import { useId } from 'react';
import { RefreshCw } from 'lucide-react';
import { formatRelative } from '../../utils/format';
import { t } from '../../i18n/index.js';

/** Status line and controls for an external FrameShelf instance syncing this user's anime/TV/movie list. */
export default function FrameShelfSyncCard({
  sync, busy = false, headingLevel = 4, onToggle, onDisconnect, onRefresh
}) {
  const ids = useId();
  const Heading = `h${headingLevel}`;
  const connected = Boolean(sync?.connected);
  const enabled = Boolean(sync?.enabled);
  const hasError = Boolean(sync?.last_error);
  const lastAt = sync?.last_synced_at ? formatRelative(sync.last_synced_at) : null;
  const report = sync?.last_report || null;

  const badgeText = !connected
    ? t('nicht verbunden')
    : hasError
      ? t('Fehler')
      : enabled
        ? t('Aktiv')
        : t('FrameShelf-Sync pausiert');

  const badgeClass = !connected
    ? 'text-slate-400'
    : hasError
      ? 'text-rose-300'
      : enabled
        ? 'text-emerald-300'
        : 'text-amber-300';

  const dotClass = !connected
    ? 'bg-slate-500'
    : hasError
      ? 'bg-rose-400'
      : enabled
        ? 'bg-emerald-400'
        : 'bg-amber-400';

  return (
    <div
      className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 space-y-2.5"
      data-testid="frameshelf-sync-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className={`h-2 w-2 rounded-full shrink-0 ${dotClass}`} aria-hidden="true" />
          <Heading className="text-sm font-semibold text-slate-100 truncate">FrameShelf</Heading>
          <span className={`text-xs ${badgeClass}`}>{badgeText}</span>
        </div>
        {connected && (
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-labelledby={`${ids}-switch-label`}
            disabled={busy}
            onClick={() => onToggle && onToggle(!enabled)}
            className="inline-flex items-center gap-2 text-xs text-slate-300 disabled:opacity-50"
          >
            <span id={`${ids}-switch-label`}>{t('FrameShelf-Sync aktiv')}</span>
            <span
              aria-hidden="true"
              className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${enabled ? 'bg-emerald-500' : 'bg-slate-700'}`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform ${enabled ? 'translate-x-4' : 'translate-x-1'}`}
              />
            </span>
          </button>
        )}
      </div>

      {!connected ? (
        <p className="text-xs text-slate-400">
          {t('Verbinde FrameShelf dort unter Einstellungen mit dieser Instanz, um deinen Sync-Status hier zu sehen.')}
        </p>
      ) : (
        <div className="space-y-2 text-xs">
          {sync.instance_url && (
            <p className="text-slate-300 truncate font-mono">{sync.instance_url}</p>
          )}
          <p className="text-slate-400" aria-live="polite">
            {lastAt ? t('zuletzt abgeglichen {time}', { time: lastAt }) : t('noch nicht abgeglichen')}
            {report && (
              <>
                {' · '}
                {t('Neu: {created}, aktualisiert: {updated}, geholt: {pulled}, gesendet: {pushed}', {
                  created: report.created || 0,
                  updated: report.updated || 0,
                  pulled: report.pulled || 0,
                  pushed: report.pushed || 0
                })}
              </>
            )}
          </p>
          {hasError && (
            <p role="alert" className="text-rose-300">{sync.last_error}</p>
          )}
          <div className="flex flex-wrap gap-2 pt-0.5">
            {onRefresh && (
              <button type="button" className="btn-secondary text-[11px] py-1 px-2 inline-flex items-center gap-1" onClick={onRefresh} disabled={busy}>
                <RefreshCw className="w-3 h-3" aria-hidden="true" /> {t('Aktualisieren')}
              </button>
            )}
            {onDisconnect && (
              <button type="button" className="btn-secondary text-[11px] py-1 px-2" onClick={onDisconnect} disabled={busy}>
                {t('Entfernen')}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
