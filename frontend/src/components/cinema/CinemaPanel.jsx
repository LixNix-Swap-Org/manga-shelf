import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarCheck2, ExternalLink, Film, Plus, SlidersHorizontal, Ticket } from 'lucide-react';
import api from '../../utils/api';
import { openLinkOutside } from '../../app/openExternal';
import { ALL_FILTER } from '../../utils/animeHelpers';
import { formatList } from '../../utils/format';
import { t } from '../../i18n/index.js';
import CoverImage from '../common/CoverImage';
import ChooseCinemasDialog from './ChooseCinemasDialog';
import ShowDialog from './ShowDialog';
import ShowingFormDialog, { OnList } from './ShowingFormDialog';
import { chipClass, dayLabel, filmsOfDay, firstDay, isCineStar, ownId, tagTone, timeText } from './cinemaLabels';

// how many showings of a film one cinema shows before "+ n weitere": on a phone and from the sm breakpoint on
const FEW = 4;
const MORE = 6;

/**
 * "Im Kino" (module "Kinoprogramm", part of the films tab): what runs in the cinemas this account chose, day by day, and
 * the showings typed in for own cinemas. `entries` is the shared list; its films on the own list are the suggestions.
 */
export default function CinemaPanel({ entries, onOpenTitle }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [picked, setPicked] = useState(null);
  const [cinema, setCinema] = useState(ALL_FILTER);
  const [mine, setMine] = useState(false);
  const [original, setOriginal] = useState(false);
  const [open, setOpen] = useState(null); // 'choose' | { film, show, cinema } | { add: cinema } | { edit: entry, at: cinema }
  const latest = useRef(0);

  const load = useCallback(async () => {
    const ticket = ++latest.current;
    setError('');
    try {
      const answer = await api.get('/api/cinema/program');
      if (ticket === latest.current) setData(answer);
    } catch (err) {
      if (ticket === latest.current) setError(err?.message || t('Laden fehlgeschlagen'));
    }
  }, []);
  useEffect(() => { load(); return () => { latest.current += 1; }; }, [load]);

  const day = data?.days.includes(picked) ? picked : data ? firstDay(data) : null;
  const place = data?.cinemas.some((c) => c.key === cinema) ? cinema : ALL_FILTER;
  const films = useMemo(() => (data ? filmsOfDay(data, day, { cinema: place, mine, original }) : []), [data, day, place, mine, original]);
  const mineCount = useMemo(() => (data ? filmsOfDay(data, day, { cinema: place, mine: true, original }).length : 0), [data, day, place, original]);
  const nameOf = (key) => data.cinemas.find((c) => c.key === key)?.name || key;
  const chooser = <button type="button" onClick={() => setOpen('choose')} className="btn-secondary text-xs sm:text-sm px-3 py-2 inline-flex items-center gap-2 sm:ml-auto"><SlidersHorizontal className="w-4 h-4" aria-hidden="true" /> {t('Kinos wählen')}</button>;

  let body;
  if (!data) {
    body = error ? null : <p role="status" className="text-sm text-slate-400">{t('Wird geladen…')}</p>;
  } else if (!data.cinemas.length) {
    body = (
      <div className="rounded-2xl border border-slate-800 bg-slate-900/80 px-5 py-10 text-center space-y-3">
        <Ticket className="w-10 h-10 text-sky-300 mx-auto" aria-hidden="true" />
        <h3 className="text-lg font-bold text-white">{t('Welche Kinos besuchst du?')}</h3>
        <p className="text-sm text-slate-400 max-w-md mx-auto">{t('Wähle deine Kinos, dann siehst du hier, was läuft. Deine Auswahl gilt nur für dich.')}</p>
        <button type="button" onClick={() => setOpen('choose')} className="btn-primary text-sm px-4 py-2.5 inline-flex items-center gap-2"><SlidersHorizontal className="w-4 h-4" aria-hidden="true" /> {t('Kinos wählen')}</button>
      </div>
    );
  } else {
    const own = data.cinemas.filter((c) => ownId(c.key) && (place === ALL_FILTER || place === c.key));
    body = (
      <>
        <div className="flex flex-wrap items-center gap-2">
          {data.cinemas.length > 1 && (
            <div role="group" aria-label={t('Welches Kino')} className="flex gap-1.5 overflow-x-auto max-w-full">
              {[{ key: ALL_FILTER, name: t('Alle Kinos') }, ...data.cinemas].map((c) => <button key={c.key} type="button" aria-pressed={place === c.key} onClick={() => setCinema(c.key)} className={chipClass(place === c.key)}>{c.name}</button>)}
            </div>
          )}
          <div role="group" aria-label={t('Welche Filme')} className="flex gap-1.5">
            <button type="button" aria-pressed={mine} onClick={() => setMine(!mine)} className={chipClass(mine)}>{t('Nur meine Liste {count}', { count: mineCount })}</button>
            <button type="button" aria-pressed={original} onClick={() => setOriginal(!original)} className={chipClass(original)}>{t('Originalton')}</button>
          </div>
          {chooser}
        </div>
        <div role="group" aria-label={t('Welcher Tag')} className="flex gap-1.5 overflow-x-auto pb-1">
          {data.days.map((d) => {
            const [name, date] = dayLabel(d, data.today);
            return (
              <button key={d} type="button" aria-pressed={d === day} onClick={() => setPicked(d)}
                className={`w-[4.5rem] sm:w-20 shrink-0 rounded-xl border py-1.5 text-center ${d === day ? 'bg-brand-600/30 border-brand-500/60 text-white' : 'border-slate-800 bg-slate-900/60 text-slate-300 hover:text-white'}`}>
                <span className="block text-sm font-bold">{name}</span> <span className="block text-xs">{date}</span>
              </button>
            );
          })}
        </div>
        {data.failed.length > 0 && <p className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2">{t('Gerade kein Programm von: {names}. Versuch es in ein paar Minuten noch einmal.', { names: formatList(data.failed.map(nameOf)) })}</p>}
        {data.old.length > 0 && <p className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2">{t('Älterer Stand von: {names}. Das Kino antwortet gerade nicht.', { names: formatList(data.old.map(nameOf)) })}</p>}
        {own.map((c) => (
          <div key={c.key} className="rounded-xl border border-slate-800 bg-slate-900/80 px-3 py-2.5 flex flex-wrap items-center gap-2">
            <div className="mr-auto min-w-0"><p className="text-sm font-semibold text-white break-words">{c.name}</p><p className="text-xs text-slate-400">{t('Eigenes Kino. Hier trägst du Filme selbst ein.')}</p></div>
            {c.url && <a href={c.url} target="_blank" rel="noopener noreferrer" onClick={openLinkOutside} aria-label={t('Programm von {name} öffnen', { name: c.name })} className="btn-secondary text-xs px-3 py-2 inline-flex items-center gap-1.5"><ExternalLink className="w-4 h-4" aria-hidden="true" /> {t('Programm öffnen')}</a>}
            <button type="button" onClick={() => setOpen({ add: c })} className="btn-primary text-xs px-3 py-2 inline-flex items-center gap-1.5"><Plus className="w-4 h-4" aria-hidden="true" /> {t('Film eintragen')}</button>
          </div>
        ))}
        {!films.length && <p className="text-sm text-slate-400 py-6 text-center">{mine || original ? t('An diesem Tag passt nichts zu deiner Auswahl.') : t('Für diesen Tag steht nichts im Programm.')}</p>}
        <div className="grid lg:grid-cols-2 gap-3">
          {films.map((film) => <FilmCard key={`${day}-${film.title}`} film={film} onOpenTitle={onOpenTitle} onShow={(show, c) => setOpen({ film, show, cinema: c })} />)}
        </div>
        {data.cinemas.some((c) => isCineStar(c.key)) && <p className="text-[11px] text-slate-400">{t('Programm von CineStar, ohne Gewähr. Karten kaufst du direkt beim Kino.')}</p>}
      </>
    );
  }

  const cinemaOf = (c) => ({ id: ownId(c.key), name: c.name });
  const form = open?.add || open?.edit ? (
    <ShowingFormDialog
      cinema={cinemaOf(open.add || open.at)}
      day={day}
      today={data.today}
      entry={open.edit || null}
      films={entries}
      onClose={() => setOpen(null)}
      onChanged={load}
      onSaved={(date) => { setOpen(null); setPicked(date); load(); }}
    />
  ) : null;
  return (
    <section aria-label={t('Im Kino')} className="space-y-3 pb-6" data-testid="cinema-panel">
      {error && (
        <div role="alert" className="text-sm text-rose-300 flex flex-wrap items-center gap-3">
          <span>{error}</span><button type="button" onClick={load} className="btn-secondary text-xs py-1 px-2">{t('Erneut versuchen')}</button>
        </div>
      )}
      {body}
      {open === 'choose' && <ChooseCinemasDialog onClose={(changed) => { setOpen(null); if (changed) load(); }} />}
      {open?.show && (
        <ShowDialog
          film={open.film}
          show={open.show}
          cinema={open.cinema}
          onClose={() => setOpen(null)}
          onChanged={load}
          onEdit={() => setOpen({ edit: { id: ownId(open.show.id), title: open.film.title, anime_id: open.film.anime_id, at: open.show.at, tags: open.show.tags, in_calendar: Boolean(open.show.visit_id) }, at: open.cinema })}
        />
      )}
      {form}
    </section>
  );
}

function FilmCard({ film, onShow, onOpenTitle }) {
  const meta = [film.genre, film.fsk !== null && film.fsk !== undefined ? t('ab {age}', { age: film.fsk }) : null].filter(Boolean).join(' · ');
  return (
    <article className="rounded-2xl border border-slate-800 bg-slate-900/80 p-3 sm:p-4 flex gap-3 sm:gap-4">
      <Poster film={film} />
      <div className="min-w-0 flex-1 space-y-2">
        <div>
          <h3 className="text-sm sm:text-base font-bold text-white break-words">
            {film.anime_id && onOpenTitle ? <button type="button" onClick={() => onOpenTitle(film.anime_id)} className="text-left hover:text-brand-200">{film.title}</button> : film.title}
          </h3>
          <p className="text-xs text-slate-400 flex flex-wrap gap-x-2">{meta && <span>{meta}</span>}{film.anime_id && <OnList />}</p>
        </div>
        {film.groups.map((group) => <Shows key={group.cinema.key} group={group} onShow={onShow} />)}
      </div>
    </article>
  );
}

// the picture of the own list (through the server's cover cache), else the poster from the cinema's site
function Poster({ film }) {
  const frame = 'w-16 sm:w-24 aspect-[2/3] self-start rounded-lg shrink-0 overflow-hidden bg-slate-950';
  const empty = <div className="w-full h-full flex items-center justify-center text-slate-400"><Film className="w-6 h-6" aria-hidden="true" /></div>;
  const [broken, setBroken] = useState(false);
  if (film.cover_image) return <div className={frame}><CoverImage src={film.cover_image} className="w-full h-full object-cover" fallback={empty} /></div>;
  return (
    <div className={frame}>
      {film.poster && !broken ? <img src={film.poster} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" className="w-full h-full object-cover" onError={() => setBroken(true)} /> : empty}
    </div>
  );
}

function Shows({ group: { cinema, shows }, onShow }) {
  const [all, setAll] = useState(false);
  const more = 'text-xs text-slate-300 underline px-1 [@media(pointer:coarse)]:py-2.5';
  return (
    <div role="group" aria-label={cinema.name}>
      <p className="text-xs font-semibold text-slate-200 mb-1.5 break-words">{cinema.name}</p>
      <div className="flex flex-wrap gap-1.5 items-center">
        {shows.map((show, i) => (all || i < MORE) && (
          <button key={show.id} type="button" onClick={() => onShow(show, cinema)}
            className={`${!all && i >= FEW ? 'hidden sm:inline-flex' : 'inline-flex'} items-center gap-1.5 rounded-lg border bg-slate-800/80 text-slate-100 hover:border-slate-500 font-mono text-sm font-semibold px-2.5 py-1.5 [@media(pointer:coarse)]:py-2.5 ${show.visit_id ? 'border-emerald-500/60' : 'border-slate-700'}`}>
            {timeText(show.at)}
            {show.tags.map((tag) => <span key={tag} className={`text-[10px] font-sans font-bold px-1.5 py-0.5 rounded ${tagTone(tag)}`}>{tag}</span>)}
            {show.visit_id && <><CalendarCheck2 className="w-3.5 h-3.5 text-emerald-300" aria-hidden="true" /><span className="sr-only">{t('Steht in deinem Kalender')}</span></>}
          </button>
        ))}
        {!all && shows.length > FEW && <button type="button" onClick={() => setAll(true)} className={`${more} sm:hidden`}>{t('+ {n} weitere', { n: shows.length - FEW })}</button>}
        {!all && shows.length > MORE && <button type="button" onClick={() => setAll(true)} className={`${more} max-sm:hidden`}>{t('+ {n} weitere', { n: shows.length - MORE })}</button>}
      </div>
    </div>
  );
}
