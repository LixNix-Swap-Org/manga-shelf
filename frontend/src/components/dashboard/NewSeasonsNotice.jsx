import { useEffect, useState } from 'react';
import { Check, Plus, Tv, X } from 'lucide-react';
import CoverImage from '../common/CoverImage';
import api from '../../utils/api';
import { airingStatusLabel } from '../../utils/animeHelpers';
import { notify } from '../../utils/notify';
import { t, tn } from '../../i18n/index.js';

const titleOf = (s) => (s.title_de || s.title ? (s.title_de || s.title) : t('Neue Staffel von {title}', { title: s.base_title }));

/**
 * Anime tab (server only): new seasons of anime this account watched or is watching that the server's daily look at the
 * stored relations found (GET /api/anime/new-seasons, core/anime/newSeasons.js). "Zur Liste" adds a season (editors),
 * X closes the notice for this account (POST /api/anime/new-seasons/seen).
 */
export default function NewSeasonsNotice({ enabled = true, canEdit = false, onAdd, onOpenId }) {
  const [notice, setNotice] = useState(null);
  const [added, setAdded] = useState({});
  const [busy, setBusy] = useState(null);

  useEffect(() => {
    if (!enabled) {
      setNotice(null);
      return undefined;
    }
    let alive = true;
    api.get('/api/anime/new-seasons')
      .then((body) => { if (alive) setNotice(body && Array.isArray(body.seasons) && body.seasons.length ? body : null); })
      .catch(() => { if (alive) setNotice(null); });
    return () => { alive = false; };
  }, [enabled]);

  if (!enabled || !notice) return null;
  const keyOf = (s) => s.anilist_id || `mal-${s.mal_id}`;

  const close = async () => {
    const runId = notice.run_id;
    setNotice(null);
    try {
      await api.post('/api/anime/new-seasons/seen', { run_id: runId });
    } catch (err) {
      notify.error(err);
    }
  };
  const add = async (s) => {
    const key = keyOf(s);
    setBusy(key);
    try {
      const detail = await onAdd({
        anilist_id: s.anilist_id || undefined,
        mal_id: s.mal_id || undefined,
        ...(s.title_de ? { title_de: s.title_de } : {})
      });
      setAdded((old) => ({ ...old, [key]: detail?.id || true }));
      const savedTitle = (detail && (detail.title_de || detail.title)) || titleOf(s);
      notify.success(t('„{title}“ ist jetzt in deiner Liste', { title: savedTitle }));
    } catch (err) {
      notify.error(err);
    } finally {
      setBusy(null);
    }
  };

  return (
    <section aria-labelledby="new-seasons-title" data-testid="new-seasons-notice"
      className="mb-4 rounded-2xl border border-fuchsia-500/45 bg-fuchsia-950/30 p-3 sm:p-4">
      <div className="flex items-start gap-2.5 sm:gap-3">
        <Tv className="w-5 h-5 text-fuchsia-300 shrink-0 mt-0.5" aria-hidden="true" />
        <h3 id="new-seasons-title" className="flex-1 min-w-0 text-sm sm:text-base font-bold text-white">
          {tn('{n} neue Staffel zu einem Anime, den du schaust oder gesehen hast', '{n} neue Staffeln zu Anime, die du schaust oder gesehen hast', notice.seasons.length)}
        </h3>
        <button type="button" onClick={close} className="hit-44 shrink-0 text-slate-400 hover:text-white p-1 rounded-lg -mt-1 -mr-1" aria-label={t('Hinweis schließen')} title={t('Hinweis schließen')}>
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
      <ul className="mt-2.5 grid gap-2 sm:grid-cols-2">
        {notice.seasons.map((s) => {
          const key = keyOf(s);
          const entryId = added[key];
          const status = airingStatusLabel(s.status);
          const title = titleOf(s);
          return (
            <li key={key} className="flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-3 rounded-xl bg-slate-900/60 border border-slate-800 p-2.5 sm:p-2">
              <div className="flex items-start gap-3 flex-1 min-w-0">
                <CoverImage src={s.cover_url} alt="" className="w-10 h-14 rounded object-cover bg-slate-800 shrink-0" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-white line-clamp-2 break-words">{title}</p>
                  <p className="text-xs text-slate-400 break-words">
                    {[t('Fortsetzung von {title}', { title: s.base_title }), status, s.season_year].filter(Boolean).join(' · ')}
                  </p>
                </div>
              </div>
              {entryId ? (
                <button type="button" onClick={() => (typeof entryId === 'number' && onOpenId ? onOpenId(entryId) : null)}
                  className="w-full sm:w-auto justify-center shrink-0 text-xs text-emerald-300 inline-flex items-center gap-1.5 hover:underline min-h-[40px] sm:min-h-[36px]">
                  <Check className="w-3.5 h-3.5" aria-hidden="true" /> {t('In deiner Liste')}
                </button>
              ) : canEdit && onAdd && (
                <button type="button" disabled={busy === key} onClick={() => add(s)}
                  aria-label={t('{title} zur Liste hinzufügen', { title })}
                  className="w-full sm:w-auto justify-center shrink-0 btn-secondary text-xs py-1.5 px-2.5 inline-flex items-center gap-1.5 disabled:opacity-60 min-h-[40px] sm:min-h-[36px]">
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" /> {t('Zur Liste')}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
