import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarX2, Clapperboard, RefreshCw } from 'lucide-react';
import api from '../../utils/api';
import { formatDate } from '../../utils/format';
import { animeProgressLabel } from '../../utils/enumLabels';
import { notify } from '../../utils/notify';
import CoverImage from '../common/CoverImage';
import { t } from '../../i18n/index.js';
import { tagName, timeText } from '../cinema/cinemaLabels';
import { dropVisit } from '../cinema/visitActions';
import { releaseTypeName } from './filmLabels';

const TYPES = ['cinema', 'digital', 'disc'];
const TONES = { cinema: 'bg-rose-500/20 text-rose-200 border-rose-500/40', digital: 'bg-sky-500/20 text-sky-200 border-sky-500/40', disc: 'bg-blue-500/20 text-blue-200 border-blue-500/40' };
const chip = (active) => `text-xs px-3 py-1.5 rounded-full border whitespace-nowrap ${active ? 'bg-brand-600/30 border-brand-500/60 text-white' : 'border-slate-700 text-slate-300 hover:text-white'}`;

/**
 * "Film-Termine" in the Radar tab (module "Filme & Serien", board 6): the next 60 days of cinema, streaming/digital and
 * disc releases of the films on the own list (or of every film in the list), from TMDb, for Germany where known. With
 * `cinema` (module "Kinoprogramm") the showings this account put into its calendar stand among them.
 */
export default function FilmReleasesView({ onOpenTitle, cinema = false }) {
  const [scope, setScope] = useState('list');
  const [types, setTypes] = useState(TYPES);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [visits, setVisits] = useState([]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await api.get(`/api/films/releases?scope=${scope}`));
    } catch (err) {
      setError(err?.message || t('Laden fehlgeschlagen'));
    } finally {
      setLoading(false);
    }
  }, [scope]);
  useEffect(() => { load(); }, [load]);
  // the own showings are an extra: without them the releases still show
  const loadVisits = useCallback(async () => {
    if (!cinema) { setVisits([]); return; }
    try { setVisits((await api.get('/api/cinema/visits')).visits); } catch (_) { /* the last list stays */ }
  }, [cinema]);
  useEffect(() => { loadVisits(); }, [loadVisits]);
  const refresh = () => { load(); loadVisits(); };
  const drop = (visit) => dropVisit({ id: visit.id, own: Boolean(visit.own_cinema_id), showId: visit.show_id }, loadVisits).catch((err) => notify.error(err));

  const events = useMemo(() => [
    ...(types.includes('cinema') ? visits : []).map((visit) => ({ visit, date: visit.at.slice(0, 10) })),
    ...(data?.events || []).filter((e) => types.includes(e.type))
  ].sort((a, b) => a.date.localeCompare(b.date)), [data, types, visits]);
  const toggle = (type) => setTypes((prev) => (prev.includes(type) ? (prev.length > 1 ? prev.filter((x) => x !== type) : prev) : [...prev, type]));

  return (
    <section aria-labelledby="film-releases-heading" className="pb-6 space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="film-releases-heading" className="text-lg font-bold text-white flex items-center gap-2 mr-auto"><Clapperboard className="w-5 h-5 text-rose-300" aria-hidden="true" /> {t('Film-Termine')}</h2>
        <div role="group" aria-label={t('Welche Termine')} className="flex gap-1.5">
          {TYPES.map((type) => <button key={type} type="button" aria-pressed={types.includes(type)} onClick={() => toggle(type)} className={chip(types.includes(type))}>{releaseTypeName(type)}</button>)}
        </div>
        <label className="flex items-center gap-2 text-xs text-slate-200 ml-2">
          <input type="checkbox" className="h-4 w-4 accent-brand-500" checked={scope === 'list'} onChange={(e) => setScope(e.target.checked ? 'list' : 'all')} /> {t('Nur aus meiner Liste')}
        </label>
        <button type="button" onClick={refresh} title={t('Aktualisieren')} className="hit-44 btn-secondary text-xs py-2 px-2.5"><RefreshCw className={`w-4 h-4${loading ? ' animate-spin' : ''}`} aria-hidden="true" /><span className="sr-only">{t('Aktualisieren')}</span></button>
      </div>
      {data?.reason === 'no_key' && <p className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2">{t('Für Film-Termine braucht es einen TMDB-Schlüssel (Einstellungen → Dienste).')}</p>}
      {data?.reason === 'unavailable' && <p className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2">{t('TMDB antwortet gerade nicht; ein Teil der Termine fehlt.')}</p>}
      {data?.pending > 0 && data?.reason !== 'no_key' && <p className="text-xs text-slate-400">{t('Weitere Filme folgen beim nächsten Laden ({count}).', { count: data.pending })}</p>}
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      {!data && !error && <p className="text-sm text-slate-400" role="status">{t('Wird geladen…')}</p>}
      {data && !events.length && !error && !data.reason && <p className="text-sm text-slate-400">{t('Keine Termine in den nächsten 60 Tagen.')}</p>}
      <ol className="space-y-2">
        {events.map((e) => (e.visit ? <VisitRow key={`visit-${e.visit.id}`} visit={e.visit} onOpenTitle={onOpenTitle} onDrop={drop} /> : (
          <li key={`${e.anime_id}-${e.type}-${e.date}`} className="flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-1.5 p-2.5 rounded-xl border border-slate-800 bg-slate-900/60">
            <time dateTime={e.date} className="w-20 sm:w-24 shrink-0 text-xs font-mono text-slate-300">{formatDate(e.date)}</time>
            <div className="w-9 aspect-[2/3] rounded overflow-hidden bg-slate-950 shrink-0"><CoverImage src={e.cover_image} className="w-full h-full object-cover" /></div>
            <button type="button" onClick={() => onOpenTitle?.(e.anime_id)} className="min-w-0 flex-1 basis-[7.5rem] text-left">
              <p className="text-sm font-semibold text-white break-words sm:truncate" title={e.title}>{e.title}</p>
              <p className="text-[11px] text-slate-400">{[e.my_status ? animeProgressLabel(e.my_status) : null, e.country && e.country !== 'DE' ? e.country : null].filter(Boolean).join(' · ')}</p>
            </button>
            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border shrink-0 max-sm:ml-auto ${TONES[e.type]}`}>{releaseTypeName(e.type)}</span>
          </li>
        )))}
      </ol>
      <p className="text-[11px] text-slate-400">{t('Daten von TMDB. Termine für Deutschland, sonst für die USA.')}</p>
    </section>
  );
}

/** A showing the person put into the own calendar ("Im Kino"). */
function VisitRow({ visit, onOpenTitle, onDrop }) {
  const text = (
    <>
      <p className="text-sm font-semibold text-white break-words sm:truncate" title={visit.title}>{visit.title}</p>
      <p className="text-[11px] text-slate-400">{[visit.cinema_name, ...visit.tags.map(tagName)].join(' · ')}</p>
    </>
  );
  return (
    <li className="flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-1.5 p-2.5 rounded-xl border border-emerald-500/40 bg-emerald-500/5">
      <time dateTime={visit.at} className="w-20 sm:w-24 shrink-0 text-xs font-mono text-slate-300">{formatDate(visit.at.slice(0, 10))}<span className="block font-bold text-white">{t('{time} Uhr', { time: timeText(visit.at) })}</span></time>
      <div className="w-9 aspect-[2/3] rounded overflow-hidden bg-slate-950 shrink-0"><CoverImage src={visit.cover_image} className="w-full h-full object-cover" /></div>
      {visit.anime_id
        ? <button type="button" onClick={() => onOpenTitle?.(visit.anime_id)} className="min-w-0 flex-1 basis-[7.5rem] text-left">{text}</button>
        : <div className="min-w-0 flex-1 basis-[7.5rem]">{text}</div>}
      <span className="text-[10px] font-bold px-2 py-0.5 rounded-md border shrink-0 max-sm:ml-auto bg-emerald-500/20 text-emerald-200 border-emerald-500/40">{t('Dein Termin')}</span>
      <button type="button" onClick={() => onDrop(visit)} title={t('Aus dem Kalender nehmen')} aria-label={t('{title} aus dem Kalender nehmen', { title: visit.title })} className="hit-44 text-slate-400 hover:text-white p-1 shrink-0"><CalendarX2 className="w-4 h-4" aria-hidden="true" /></button>
    </li>
  );
}
