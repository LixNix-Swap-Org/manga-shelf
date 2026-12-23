import { useCallback, useEffect, useId, useState } from 'react';
import { Clapperboard, Disc3, Eye, Layers, NotebookPen, RotateCcw, Trash2 } from 'lucide-react';
import api from '../../utils/api';
import { notify } from '../../utils/notify';
import { formatNumber } from '../../utils/format';
import { askConfirm } from '../modals/askConfirm';
import { t } from '../../i18n/index.js';
import { BetaPill, formatName } from './filmLabels';
import { rewatchUndo } from './rewatchUndo';

const section = 'mt-5 border-t border-slate-800 pt-4';

/** IMDb, Rotten Tomatoes and Metacritic as chips; nothing without OMDB_API_KEY or an IMDb ID. */
function RatingChips({ animeId }) {
  const [data, setData] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    api.get(`/api/films/entries/${animeId}/ratings`, { signal: controller.signal }).then(setData).catch(() => {});
    return () => controller.abort();
  }, [animeId]);
  const r = data?.ratings;
  if (!r) return null;
  const chips = [
    r.imdb && { key: 'imdb', label: 'IMDb', value: `${formatNumber(r.imdb.rating, 1)}${r.imdb.votes ? ` · ${t('Stimmen: {count}', { count: formatNumber(r.imdb.votes) })}` : ''}` },
    r.rotten_tomatoes && { key: 'rt', label: 'Rotten Tomatoes', value: r.rotten_tomatoes }, // i18n-ignore: brand name
    r.metacritic && { key: 'mc', label: 'Metacritic', value: r.metacritic } // i18n-ignore: brand name
  ].filter(Boolean);
  if (!chips.length) return null;
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label={t('Bewertungen')} data-testid="film-ratings">
      {chips.map((c) => (
        <li key={c.key} className="text-xs px-2.5 py-1 rounded-full border border-amber-500/40 bg-amber-500/10 text-amber-100">
          <span className="font-bold">{c.label}</span> {c.value}{/* i18n-ignore: brand names */}
        </li>
      ))}
    </ul>
  );
}

function RecapItem({ recap, canEdit, onDelete }) {
  const [shown, setShown] = useState(recap.spoiler_free);
  return (
    <li className="p-3 rounded-xl border border-slate-800 bg-slate-900/60 space-y-1">
      <div className="flex items-center gap-2 text-xs">
        <span className="font-semibold text-slate-200">{recap.season_number ? t('Staffel {n}', { n: recap.season_number }) : t('Allgemein')}</span>
        <span className={recap.spoiler_free ? 'text-emerald-300' : 'text-rose-300'}>{recap.spoiler_free ? t('spoilerfrei') : t('mit Spoilern')}</span>
        {canEdit && <button type="button" onClick={onDelete} className="ml-auto hit-44 text-slate-400 hover:text-rose-300" aria-label={t('Notiz löschen')}><Trash2 className="w-3.5 h-3.5" aria-hidden="true" /></button>}
      </div>
      {shown ? <p className="text-sm text-slate-200 whitespace-pre-line">{recap.body}</p> : (
        <button type="button" onClick={() => setShown(true)} className="text-xs text-brand-300 flex items-center gap-1"><Eye className="w-3.5 h-3.5" aria-hidden="true" /> {t('Anzeigen')}</button>
      )}
    </li>
  );
}

/**
 * The part of the anime dialog that the module "Filme & Serien" adds for a film or TV show (board 3): OMDb ratings,
 * franchises, the own copies, "Abgebrochen bei", "Neu anfangen" (rewatch) and recap notes per season. `onDirtyChange`
 * says whether a recap or "Abgebrochen bei" is typed but not saved, so the dialog asks before it closes.
 */
export default function FilmExtras({ anime, canEdit, onReload, onOpenCollection, onDirtyChange }) {
  const ids = useId();
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [dropSeason, setDropSeason] = useState('');
  const [dropEpisode, setDropEpisode] = useState('');
  const [recap, setRecap] = useState({ season: '', body: '', spoilerFree: true });
  const isShow = anime.kind === 'tv';
  const status = anime.my_progress?.status;

  const load = useCallback(async () => {
    try {
      const answer = await api.get(`/api/films/entries/${anime.id}`);
      setData(answer);
      setDropSeason(answer.dropped_season ? String(answer.dropped_season) : '');
      setDropEpisode(answer.dropped_episode ? String(answer.dropped_episode) : '');
    } catch (err) {
      notify.error(err);
    }
  }, [anime.id]);
  useEffect(() => { load(); }, [load]);

  const dirty = Boolean(recap.body.trim()) || Boolean(data && (dropSeason !== String(data.dropped_season || '') || dropEpisode !== String(data.dropped_episode || '')));
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  const run = async (fn) => {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      notify.error(err);
    } finally {
      setBusy(false);
    }
  };
  const reload = async () => {
    await load();
    onReload?.();
  };
  const rewatch = async () => {
    // a show half way through would lose its place: ask first; the toast takes it back either way
    const watched = anime.my_progress?.episodes_watched || 0;
    if (isShow && status !== 'Gesehen' && watched > 0 && !(await askConfirm(t('Dein Stand geht zurück auf Folge 0 (bisher {count} gesehen).', { count: watched }), {
      title: t('Neu anfangen'), confirmLabel: t('Neu anfangen'), danger: false
    }))) return;
    await run(async () => {
      const answer = await api.post(`/api/films/entries/${anime.id}/rewatch`);
      notify.success(t('Neu angefangen ({count}. Mal)', { count: answer.rewatch_count + 1 }), rewatchUndo(anime.id, answer, reload));
      await reload();
    });
  };
  const saveDropped = () => run(async () => {
    await api.put(`/api/films/entries/${anime.id}/dropped`, { season: dropSeason || null, episode: dropEpisode || null });
    notify.success(t('Gespeichert'));
    await load();
  });
  const addRecap = (e) => {
    e.preventDefault();
    if (!recap.body.trim()) return;
    run(async () => {
      await api.post(`/api/films/entries/${anime.id}/recaps`, { season_number: recap.season || null, body: recap.body, spoiler_free: recap.spoilerFree });
      setRecap({ season: '', body: '', spoilerFree: true });
      await load();
    });
  };
  const deleteRecap = (note) => run(async () => {
    await api.del(`/api/films/recaps/${note.id}`);
    notify.success(t('Notiz gelöscht'), {
      action: {
        onClick: () => run(async () => {
          await api.post(`/api/films/entries/${anime.id}/recaps`, { season_number: note.season_number, body: note.body, spoiler_free: note.spoiler_free });
          await load();
        })
      }
    });
    await load();
  });

  return (
    <section className={section} aria-labelledby={`${ids}-heading`} data-testid="film-extras">
      <h3 id={`${ids}-heading`} className="text-sm font-bold text-white mb-2 flex items-center gap-2"><Clapperboard className="w-4 h-4 text-rose-300" aria-hidden="true" /> {t('Filme & Serien')} <BetaPill /></h3>
      <div className="space-y-4">
        <RatingChips animeId={anime.id} />
        {data?.franchises?.length > 0 && (
          <p className="text-xs text-slate-300 flex flex-wrap items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-violet-300" aria-hidden="true" />
            {data.franchises.map((f) => <span key={f.id} className="px-2 py-0.5 rounded-full border border-violet-500/40 bg-violet-500/10">{t('{name}: Teil {n} von {total}', { name: f.name, n: f.release_order, total: f.size })}</span>)}
          </p>
        )}

        <div>
          <h4 className="text-xs font-semibold text-slate-300 mb-1.5 flex items-center gap-1.5"><Disc3 className="w-3.5 h-3.5 text-sky-300" aria-hidden="true" /> {t('In der Sammlung')}</h4>
          {data && !data.copies.length && <p className="text-xs text-slate-400">{t('Noch kein Exemplar.')}</p>}
          <ul className="space-y-1">
            {(data?.copies || []).map((c) => (
              <li key={c.id} className="text-xs text-slate-200">
                <span className="font-semibold">{formatName(c.format)}</span>
                {[c.steelbook ? t('Steelbook') : null, c.mediabook ? t('Mediabook') : null, c.edition].filter(Boolean).map((x) => ` · ${x}`).join('')}
                {' · '}{c.owner_name || t('Gemeinsam')}{c.lent_to ? ` · ${t('verliehen an {name}', { name: c.lent_to })}` : ''}
              </li>
            ))}
          </ul>
          {onOpenCollection && data && (canEdit && !data.copies.length
            ? <button type="button" onClick={() => onOpenCollection(anime.id)} className="hit-44 text-xs text-brand-300 mt-1">{t('Exemplar hinzufügen')}</button>
            : data.copies.length > 0 && <button type="button" onClick={() => onOpenCollection(null)} className="hit-44 text-xs text-brand-300 mt-1">{t('In der Sammlung ansehen')}</button>)}
        </div>

        {canEdit && data?.on_list && (
          <div className="flex flex-wrap items-end gap-3">
            {isShow && (status === 'Abgebrochen' || data.dropped_season || data.dropped_episode) && (
              <fieldset className="flex items-end gap-2">
                <legend className="text-xs font-semibold text-slate-300 mb-1">{t('Abgebrochen bei')}</legend>
                <label className="text-[11px] text-slate-400">{t('Staffel')}
                  <input className="input-field text-base sm:text-xs py-1 w-16 block" inputMode="numeric" value={dropSeason} onChange={(e) => setDropSeason(e.target.value.replace(/\D/g, ''))} />
                </label>
                <label className="text-[11px] text-slate-400">{t('Folge')}
                  <input className="input-field text-base sm:text-xs py-1 w-16 block" inputMode="numeric" value={dropEpisode} onChange={(e) => setDropEpisode(e.target.value.replace(/\D/g, ''))} />
                </label>
                <button type="button" onClick={saveDropped} disabled={busy} className="btn-secondary text-xs px-3 py-1.5">{t('Merken')}</button>
              </fieldset>
            )}
            {(status === 'Gesehen' || status === 'Abgebrochen' || data.rewatch_count > 0) && (
              <button type="button" onClick={rewatch} disabled={busy} className="btn-secondary text-xs px-3 py-1.5 flex items-center gap-1.5">
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" /> {t('Neu anfangen')}
              </button>
            )}
            {data.rewatch_count > 0 && <span className="text-xs text-slate-400">{t('{count}× neu angefangen', { count: data.rewatch_count })}</span>}
          </div>
        )}

        <div>
          <h4 className="text-xs font-semibold text-slate-300 mb-1.5 flex items-center gap-1.5"><NotebookPen className="w-3.5 h-3.5 text-emerald-300" aria-hidden="true" /> {t('Meine Recaps')}</h4>
          <p className="text-[11px] text-slate-400 mb-2">{t('Nur für dich: Was bisher geschah, damit du nach einer Pause weißt, wo du warst.')}</p>
          <ul className="space-y-2">
            {(data?.recaps || []).map((r) => <RecapItem key={r.id} recap={r} canEdit={canEdit} onDelete={() => deleteRecap(r)} />)}
          </ul>
          {canEdit && (
            <form onSubmit={addRecap} className="mt-2 space-y-2">
              <label htmlFor={`${ids}-recap`} className="sr-only">{t('Neue Notiz')}</label>
              <textarea id={`${ids}-recap`} className="input-field text-base sm:text-sm w-full" rows={2} maxLength={5000} value={recap.body} onChange={(e) => setRecap((r) => ({ ...r, body: e.target.value }))} placeholder={t('Was ist passiert?')} />
              <div className="flex flex-wrap items-center gap-3">
                {isShow && (
                  <label className="text-xs text-slate-400 flex items-center gap-1.5">{t('Staffel')}
                    <input className="input-field text-base sm:text-xs py-1 !w-16" inputMode="numeric" value={recap.season} onChange={(e) => setRecap((r) => ({ ...r, season: e.target.value.replace(/\D/g, '') }))} />
                  </label>
                )}
                <label className="text-xs text-slate-200 flex items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-brand-500" checked={recap.spoilerFree} onChange={(e) => setRecap((r) => ({ ...r, spoilerFree: e.target.checked }))} /> {t('spoilerfrei')}</label>
                <button type="submit" disabled={busy || !recap.body.trim()} className="btn-secondary text-xs px-3 py-1.5 ml-auto">{t('Notiz speichern')}</button>
              </div>
            </form>
          )}
        </div>
      </div>
    </section>
  );
}
