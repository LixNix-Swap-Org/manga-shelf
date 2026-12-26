import { useId, useState } from 'react';
import { Check } from 'lucide-react';
import api from '../../utils/api';
import { displayTitle } from '../../utils/animeHelpers';
import { notify, UNDO_MS } from '../../utils/notify';
import { t } from '../../i18n/index.js';
import CardFrame from '../cards/CardFrame';
import { askConfirm } from '../modals/askConfirm';
import { chipClass, findOwnFilms } from './cinemaLabels';

const label = 'block text-xs font-semibold text-slate-300 mb-1';

/**
 * "Film eintragen": a showing in an own cinema, new (`day` is suggested) or, with `entry` { id, title, at, tags, anime_id,
 * in_calendar }, a stored one. `films` are the entries of the own list for the suggestions. `onSaved(day)`.
 */
export default function ShowingFormDialog({ cinema, day, today, entry = null, films, onClose, onSaved, onChanged }) {
  const id = useId();
  const [form, setForm] = useState({
    title: entry?.title || '', anime_id: entry?.anime_id || null, date: entry?.at.slice(0, 10) || day, time: entry?.at.slice(11) || '',
    tags: entry?.tags || [], in_calendar: entry ? entry.in_calendar : true
  });
  const [picking, setPicking] = useState(false); // the suggestions are open while the title is being typed
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const change = (patch) => { setTouched(true); setForm((prev) => ({ ...prev, ...patch })); };
  const has = (tag) => form.tags.includes(tag);
  // one version of the sound at a time; 3D goes with each
  const sound = (tag) => change({ tags: [...(tag ? [tag] : []), ...form.tags.filter((x) => x === '3D')] });
  const hits = picking ? findOwnFilms(films, form.title) : [];

  const close = async () => {
    if (busy) return;
    if (touched && !(await askConfirm(t('Deine Eingaben wurden noch nicht gespeichert und gehen verloren.'), { title: t('Ungespeicherte Änderungen verwerfen?'), confirmLabel: t('Verwerfen') }))) return;
    onClose();
  };
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const { anime_id: animeId, ...rest } = form;
    const body = { ...rest, ...(animeId ? { anime_id: animeId } : {}) };
    try {
      if (entry) {
        await api.put(`/api/cinema/visits/${entry.id}`, body);
        notify.success(t('Gespeichert'));
      } else {
        const { visit } = await api.post('/api/cinema/visits', { ...body, own_cinema_id: cinema.id });
        notify.success(t('„{title}“ eingetragen', { title: visit.title }), {
          duration: UNDO_MS,
          action: { label: t('Rückgängig'), onClick: () => api.del(`/api/cinema/visits/${visit.id}`).then(onChanged, (err) => notify.error(err)) }
        });
      }
      onSaved(form.date);
    } catch (err) {
      setError(err?.message || t('Speichern fehlgeschlagen'));
      setBusy(false);
    }
  };

  return (
    <CardFrame title={entry ? t('Eintrag ändern') : t('Film eintragen')} onClose={close} testId="cinema-showing-form">
      <form className="space-y-4" onSubmit={save}>
        <p className="text-sm text-slate-400 !-mt-2">{cinema.name}</p>
        <div>
          <label htmlFor={`${id}-title`} className={label}>{t('Film')}</label>
          <input id={`${id}-title`} className="input-field w-full" required maxLength={200} autoComplete="off" value={form.title} onChange={(e) => { setPicking(true); change({ title: e.target.value, anime_id: null }); }} />
          {hits.length > 0 && (
            <ul aria-label={t('Vorschläge')} className="mt-1 rounded-xl border border-slate-700 bg-slate-950/80 divide-y divide-slate-800 overflow-hidden">
              {hits.map((film) => (
                <li key={film.id}>
                  <button type="button" onClick={() => { setPicking(false); change({ title: displayTitle(film), anime_id: film.id }); }} className="w-full text-left px-3 py-2.5 text-sm text-white hover:bg-slate-800 flex items-center justify-between gap-2">
                    <span className="min-w-0 break-words">{displayTitle(film)}</span><OnList />
                  </button>
                </li>
              ))}
              <li><button type="button" onClick={() => setPicking(false)} className="w-full text-left px-3 py-2.5 text-sm text-slate-300 hover:bg-slate-800 break-words">{t('„{title}“ so übernehmen', { title: form.title.trim() })}</button></li>
            </ul>
          )}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor={`${id}-date`} className={label}>{t('Tag')}</label>
            <input id={`${id}-date`} type="date" className="input-field w-full" required min={entry ? undefined : today} value={form.date} onChange={(e) => change({ date: e.target.value })} />
          </div>
          <div>
            <label htmlFor={`${id}-time`} className={label}>{t('Uhrzeit')}</label>
            <input id={`${id}-time`} type="time" className="input-field w-full" required value={form.time} onChange={(e) => change({ time: e.target.value })} />
          </div>
        </div>
        <div role="group" aria-labelledby={`${id}-version`}>
          <span id={`${id}-version`} className={label}>{t('Fassung')}</span>
          <div className="flex flex-wrap gap-1.5">
            <button type="button" aria-pressed={!form.tags.some((x) => x !== '3D')} onClick={() => sound(null)} className={chipClass(!form.tags.some((x) => x !== '3D'))}>{t('Deutsch')}</button>
            {['OV', 'OmU'].map((tag) => <button key={tag} type="button" aria-pressed={has(tag)} onClick={() => sound(tag)} className={chipClass(has(tag))}>{tag}</button>)}
            <button type="button" aria-pressed={has('3D')} onClick={() => change({ tags: has('3D') ? form.tags.filter((x) => x !== '3D') : [...form.tags, '3D'] })} className={chipClass(has('3D'))}>3D</button>
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-200 w-fit [@media(pointer:coarse)]:py-2">
          <input type="checkbox" className="h-4 w-4 accent-brand-500" checked={form.in_calendar} onChange={(e) => change({ in_calendar: e.target.checked })} /> {t('In meinen Kalender')}
        </label>
        {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={close} className="btn-secondary text-sm px-4 py-2">{t('Abbrechen')}</button>
          <button type="submit" disabled={busy || !form.title.trim()} className="btn-primary text-sm px-4 py-2 disabled:opacity-50">{entry ? t('Speichern') : t('Eintragen')}</button>
        </div>
      </form>
    </CardFrame>
  );
}

export function OnList() {
  return <span className="text-xs text-amber-300 font-semibold inline-flex items-center gap-1 shrink-0"><Check className="w-3.5 h-3.5" aria-hidden="true" /> {t('Auf deiner Liste')}</span>;
}
