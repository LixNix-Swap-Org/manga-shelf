import { useEffect, useId, useState } from 'react';
import { Copy, ExternalLink, Link2 } from 'lucide-react';
import api from '../../utils/api';
import { notify } from '../../utils/notify';
import { formatRelative } from '../../utils/format';
import { feedAddress } from '../dashboard/radar/PersonalSummary';
import { t } from '../../i18n/index.js';

/**
 * "Zum Ansehen teilen" in the shelves dialog, for a Verwalter (migration 64): one read-only link per shelf for people
 * without an account (GET/POST/DELETE /api/shelves/:id/share-link; the page is GET /api/shelves/shared?token=…). The page
 * shows series and volumes, nothing personal, and nothing on it changes anything. A new link replaces the old one.
 */
export default function ShelfSharePanel({ shelf }) {
  const ids = useId();
  const path = `/api/shelves/${shelf.id}/share-link`;
  const [state, setState] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmRenew, setConfirmRenew] = useState(false);

  useEffect(() => {
    let alive = true;
    setState(null);
    setError('');
    api.get(path, { fallback: t('Ansichtslink konnte nicht geladen werden') })
      .then((data) => { if (alive) setState(data); })
      .catch((err) => { if (alive) setError(err?.message || t('Ansichtslink konnte nicht geladen werden')); });
    return () => { alive = false; };
  }, [path]);

  const act = async (fn, success) => {
    setBusy(true);
    setConfirmRenew(false);
    try {
      setState(await fn());
      setError('');
      if (success) notify.success(success);
    } catch (err) {
      notify.error(err, { fallback: t('Ansichtslink konnte nicht geändert werden') });
    } finally {
      setBusy(false);
    }
  };
  const create = (renew) => act(() => api.post(path, {}),
    renew ? t('Neuer Link erzeugt – der alte funktioniert nicht mehr') : t('Ansichtslink für „{name}“ erzeugt', { name: shelf.name }));
  const revoke = () => act(async () => {
    await api.del(path);
    return { active: false };
  }, t('Regal „{name}“ wird nicht mehr geteilt', { name: shelf.name }));

  const address = feedAddress(state);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address);
      notify.success(t('Link kopiert'));
    } catch (_) {
      notify.info(t('Kopieren nicht möglich – bitte den Link im Feld markieren und kopieren.'));
    }
  };

  return (
    <section aria-labelledby={`${ids}-title`} id="shelf-share" className="rounded-xl border border-slate-700/80 bg-slate-950/50 p-3 space-y-2.5 text-xs">
      <div className="flex items-center gap-2">
        <Link2 className="w-4 h-4 text-sky-300 shrink-0" aria-hidden="true" />
        <h3 id={`${ids}-title`} className="flex-1 text-xs font-bold text-slate-200">{t('Zum Ansehen teilen')}</h3>
        {state && <span className={`font-bold ${state.active ? 'text-emerald-400' : 'text-slate-400'}`}>{state.active ? t('An') : t('Aus')}</span>}
      </div>
      <p className="text-slate-300 leading-relaxed">
        {t('Wer den Link hat, sieht die Reihen und Bände dieses Regals ohne Konto. Nicht sichtbar: Preise, Notizen, wer was besitzt oder gelesen hat, Verleihungen und Wunschlisten. Über den Link lässt sich nichts ändern.')}
      </p>
      {error && <p role="alert" className="text-rose-300">{error}</p>}
      {!state && !error && <p role="status" className="text-slate-400">{t('Wird geladen…')}</p>}
      {state && !state.active && (
        <button type="button" id="btn-shelf-share-create" className="btn-primary text-xs inline-flex items-center gap-1.5" disabled={busy} onClick={() => create(false)}>
          <Link2 className="w-3.5 h-3.5" aria-hidden="true" /> {t('Link erzeugen')}
        </button>
      )}
      {state?.active && (
        <div className="space-y-2">
          {address ? (
            <>
              <label htmlFor={`${ids}-url`} className="sr-only">{t('Ansichtslink')}</label>
              <div className="flex flex-wrap gap-2">
                <input id={`${ids}-url`} readOnly value={address} onFocus={(e) => e.target.select()}
                  className="input-field text-base sm:text-xs basis-full sm:basis-0 flex-1 min-w-0 font-mono" />
                <button type="button" className="btn-primary text-xs inline-flex items-center gap-1.5" onClick={copy}>
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" /> {t('Kopieren')}
                </button>
                <a href={address} target="_blank" rel="noreferrer" className="btn-secondary text-xs inline-flex items-center gap-1.5">
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" /> {t('Ansehen')}
                </a>
              </div>
            </>
          ) : (
            <p className="text-amber-300">{t('Der Link lässt sich nicht mehr anzeigen (der Server-Schlüssel hat sich geändert). Bitte neu erzeugen.')}</p>
          )}
          <p className="text-slate-400">
            {state.last_used_at ? t('Zuletzt angesehen {time}.', { time: formatRelative(state.last_used_at) }) : t('Noch nicht angesehen.')}
          </p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {confirmRenew ? (
              <span className="inline-flex flex-wrap items-center gap-2" role="group" aria-label={t('Neuen Link erzeugen?')}>
                <span className="text-amber-200">{t('Der alte Link hört sofort auf zu funktionieren.')}</span>
                <button type="button" className="btn-primary text-xs" disabled={busy} onClick={() => create(true)}>{t('Neu erzeugen')}</button>
                <button type="button" className="btn-secondary text-xs" onClick={() => setConfirmRenew(false)}>{t('Abbrechen')}</button>
              </span>
            ) : (
              <button type="button" id="btn-shelf-share-renew" className="min-h-[44px] font-semibold text-slate-300 hover:text-white" disabled={busy} onClick={() => setConfirmRenew(true)}>{t('Neuen Link erzeugen')}</button>
            )}
            <button type="button" id="btn-shelf-share-revoke" className="min-h-[44px] font-semibold text-rose-300 hover:text-rose-200" disabled={busy} onClick={revoke}>{t('Teilen beenden')}</button>
          </div>
        </div>
      )}
    </section>
  );
}
