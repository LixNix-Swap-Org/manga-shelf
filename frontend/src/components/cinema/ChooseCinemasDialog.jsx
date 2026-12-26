import { useEffect, useId, useState } from 'react';
import { Check, Pencil, Plus, Search, X } from 'lucide-react';
import api from '../../utils/api';
import { notify } from '../../utils/notify';
import { t, tn } from '../../i18n/index.js';
import CardFrame from '../cards/CardFrame';
import { askConfirm } from '../modals/askConfirm';
import OwnCinemaDialog from './OwnCinemaDialog';
import { findCinemas, isCineStar } from './cinemaLabels';

const small = 'btn-secondary text-xs px-3 py-2 inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50';

/**
 * "Kinos wählen": the own cinemas, the search over every cinema with a programme and the way to an own one. Every tap
 * counts at once. `onClose(changed)`: whether the programme has to be loaded again.
 */
export default function ChooseCinemasDialog({ onClose }) {
  const id = useId();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  const [own, setOwn] = useState(null); // {} = a new own cinema, { id, name, url } = that one
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    setError('');
    api.get('/api/cinema/cinemas').then(
      (answer) => { if (current) setData(answer); },
      (err) => { if (current) setError(err?.message || t('Laden fehlgeschlagen')); }
    );
    return () => { current = false; };
  }, [attempt]);

  const run = async (work) => {
    setBusy(true);
    try {
      await work();
      setChanged(true);
    } catch (err) {
      notify.error(err);
    } finally {
      setBusy(false);
    }
  };
  const choose = (keys) => run(async () => setData(await api.put('/api/cinema/me', { cinemas: keys })));
  const removeOwn = async (cinema) => {
    const sure = await askConfirm(t('Die Filme, die du dort eingetragen hast, werden mit gelöscht.'), { title: t('„{name}“ löschen?', { name: cinema.name }), confirmLabel: t('Löschen') });
    if (!sure) return;
    run(async () => {
      await api.del(`/api/cinema/own/${cinema.id}`);
      setData((prev) => ({ ...prev, own: prev.own.filter((c) => c.id !== cinema.id) }));
    });
  };

  if (own) {
    return (
      <OwnCinemaDialog
        cinema={own.id ? own : null}
        onClose={() => setOwn(null)}
        onSaved={(cinema) => {
          setData((prev) => ({ ...prev, own: [...prev.own.filter((c) => c.id !== cinema.id), cinema] }));
          setChanged(true);
          setOwn(null);
        }}
      />
    );
  }

  const chosen = data?.chosen || [];
  const mine = data ? chosen.map((key) => data.cinemas.find((c) => c.key === key) || { key, name: isCineStar(key) ? 'CineStar' : t('Kino'), city: '' }) : [];
  const chain = (data?.cinemas || []).filter((c) => isCineStar(c.key)).length;
  const found = findCinemas(data?.cinemas, query);
  return (
    <CardFrame title={t('Kinos wählen')} onClose={() => onClose(changed)} testId="cinema-choose-dialog">
      {error && (
        <div role="alert" className="text-sm text-rose-300 flex items-center gap-3">
          <span>{error}</span><button type="button" onClick={() => setAttempt(attempt + 1)} className="btn-secondary text-xs py-1 px-2">{t('Erneut versuchen')}</button>
        </div>
      )}
      {!data && !error && <p role="status" className="text-sm text-slate-400">{t('Wird geladen…')}</p>}
      {data && (
        <>
          {(mine.length > 0 || data.own.length > 0) && (
            <section aria-labelledby={`${id}-mine`}>
              <h3 id={`${id}-mine`} className="text-xs font-semibold text-slate-300 pb-2 border-b border-slate-800">{t('Deine Kinos')}</h3>
              <ul className="divide-y divide-slate-800">
                {mine.map((c) => (
                  <Row key={c.key} name={c.name} hint={c.city}>
                    <button type="button" disabled={busy} aria-label={t('{name} entfernen', { name: c.name })} onClick={() => choose(chosen.filter((key) => key !== c.key))} className={small}><X className="w-4 h-4" aria-hidden="true" /> {t('Entfernen')}</button>
                  </Row>
                ))}
                {data.own.map((c) => (
                  <Row key={`own-${c.id}`} name={c.name} hint={t('Eigenes Kino')}>
                    <button type="button" disabled={busy} aria-label={t('{name} bearbeiten', { name: c.name })} onClick={() => setOwn(c)} className="btn-secondary p-2 [@media(pointer:coarse)]:p-3 shrink-0"><Pencil className="w-4 h-4" aria-hidden="true" /></button>
                    <button type="button" disabled={busy} aria-label={t('{name} entfernen', { name: c.name })} onClick={() => removeOwn(c)} className={small}><X className="w-4 h-4" aria-hidden="true" /> {t('Entfernen')}</button>
                  </Row>
                ))}
              </ul>
            </section>
          )}
          {data.cinemas.length > 0 ? (
            <section className="space-y-2">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
                <label htmlFor={`${id}-query`} className="sr-only">{t('Kino suchen')}</label>
                <input id={`${id}-query`} type="search" className="input-field w-full !pl-9" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('Stadt oder Kino suchen')} />
              </div>
              {!found.length && <p className="text-sm text-slate-400 py-2">{t('Dazu gibt es kein Kino mit Programm.')}</p>}
              <ul className="divide-y divide-slate-800 max-h-[36vh] overflow-y-auto">
                {found.map((c) => (
                  <Row key={c.key} name={c.name} hint={c.city}>
                    {chosen.includes(c.key)
                      ? <span className="text-xs font-semibold text-emerald-300 flex items-center gap-1.5"><Check className="w-4 h-4" aria-hidden="true" /> {t('Schon da')}</span>
                      : <button type="button" disabled={busy} aria-label={t('{name} hinzufügen', { name: c.name })} onClick={() => choose([...chosen, c.key])} className={small}><Plus className="w-4 h-4" aria-hidden="true" /> {t('Hinzufügen')}</button>}
                  </Row>
                ))}
              </ul>
            </section>
          ) : (
            <p className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2">{t('Die Liste der Kinos ist gerade nicht erreichbar. Eigene Kinos gehen trotzdem.')}</p>
          )}
          <div className="rounded-xl bg-slate-950/50 border border-slate-800 p-3 flex flex-wrap items-center gap-3">
            <p className="text-xs text-slate-400 flex-1 min-w-[12rem]">{t('Dein Kino ist nicht dabei? Dann leg es selbst an.')}</p>
            <button type="button" disabled={busy} onClick={() => setOwn({})} className={small}><Plus className="w-4 h-4" aria-hidden="true" /> {t('Eigenes Kino')}</button>
          </div>
          {chain > 0 && <p className="text-[11px] text-slate-400">{tn('Ein Programm gibt es für {n} CineStar-Kino.', 'Programme gibt es für {n} CineStar-Kinos.', chain)}</p>}
        </>
      )}
    </CardFrame>
  );
}

function Row({ name, hint, children }) {
  return (
    <li className="flex items-center gap-3 py-2.5 pr-1">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-white break-words">{name}</p>
        {hint && <p className="text-xs text-slate-400">{hint}</p>}
      </div>
      {children}
    </li>
  );
}
