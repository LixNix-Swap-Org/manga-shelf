import { useEffect, useId, useMemo, useState } from 'react';
import { Check, Plus, Search } from 'lucide-react';
import api from '../../utils/api';
import { notify } from '../../utils/notify';
import { languageName } from '../../utils/editions';
import { t, tn } from '../../i18n/index.js';
import CardFrame from './CardFrame';
import { GAMES } from './cardLabels';

const NEWEST = 12;
const FOUND = 60;
const label = 'block text-xs font-semibold text-slate-300 mb-1';
const tab = (active) => `px-3 py-1.5 [@media(pointer:coarse)]:py-2.5 rounded-lg text-xs sm:text-sm font-semibold ${active ? 'bg-gradient-to-r from-brand-800 to-brand-700 text-white shadow' : 'text-slate-400 hover:text-white'}`;

/**
 * "Set hinzufügen" (wireframe board 3): the German or Japanese Pokémon sets, newest first, or an own set of any game.
 * `onAdded(set)` with the set that is now in the shelf.
 */
export default function AddSetDialog({ shelves, shelfId, start = 'de', onClose, onAdded }) {
  const id = useId();
  const [kind, setKind] = useState(start); // de | ja | own
  const [lists, setLists] = useState({});
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(null);
  const [own, setOwn] = useState({ name: '', game: '', official: '' });
  const [shelf, setShelf] = useState(String(shelfId || shelves[0]?.id || ''));

  useEffect(() => {
    if (kind === 'own' || lists[kind]) return undefined;
    let current = true;
    setError('');
    api.get(`/api/cards/catalog?lang=${kind}${shelf ? `&shelf_id=${shelf}` : ''}`).then(
      (answer) => { if (current) setLists((prev) => ({ ...prev, [answer.lang]: answer.sets })); },
      (err) => { if (current) setError(err?.message || t('Laden fehlgeschlagen')); }
    );
    return () => { current = false; };
  }, [kind, lists, shelf]);

  const add = async (body, key) => {
    setAdding(key);
    try {
      onAdded((await api.post('/api/cards/sets', { ...body, shelf_id: Number(shelf) || undefined })).set);
    } catch (err) {
      notify.error(err);
      setAdding(null);
    }
  };

  const sets = lists[kind] || null;
  const wanted = query.trim().toLowerCase();
  const found = useMemo(() => (sets || []).filter((s) => s.name.toLowerCase().includes(wanted) || s.id.toLowerCase() === wanted), [sets, wanted]);
  const shown = wanted ? found.slice(0, FOUND) : (sets || []).slice(0, NEWEST);

  return (
    <CardFrame title={t('Set hinzufügen')} onClose={onClose} testId="card-add-set-dialog">
      <div role="group" aria-label={t('Welche Sets')} className="inline-flex flex-wrap items-center gap-1 bg-slate-900/90 border border-slate-800 p-1 rounded-xl">
        <button type="button" aria-pressed={kind === 'de'} onClick={() => setKind('de')} className={tab(kind === 'de')}>{t('Pokémon {language}', { language: languageName('de') })}</button>
        <button type="button" aria-pressed={kind === 'ja'} onClick={() => setKind('ja')} className={tab(kind === 'ja')}>{t('Pokémon {language}', { language: languageName('ja') })}</button>
        <button type="button" aria-pressed={kind === 'own'} onClick={() => setKind('own')} className={tab(kind === 'own')}>{t('Eigenes Set')}</button>
      </div>
      {shelves.length > 1 && (
        <div>
          <label htmlFor={`${id}-shelf`} className={label}>{t('Regal')}</label>
          <select id={`${id}-shelf`} className="input-field w-full" value={shelf} onChange={(e) => { setShelf(e.target.value); setLists({}); }}>
            {shelves.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
      )}
      {kind === 'own' ? (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); add(own, 'own'); }}>
          <p className="text-xs text-slate-400">{t('Für andere Spiele oder Sets, die in der Kartendatenbank fehlen. Die Karten trägst du selbst ein, gern mit Foto.')}</p>
          <div>
            <label htmlFor={`${id}-name`} className={label}>{t('Name des Sets')}</label>
            <input id={`${id}-name`} className="input-field w-full" required maxLength={100} value={own.name} onChange={(e) => setOwn({ ...own, name: e.target.value })} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor={`${id}-game`} className={label}>{t('Spiel')}</label>
              <input id={`${id}-game`} className="input-field w-full" maxLength={60} list={`${id}-games`} value={own.game} onChange={(e) => setOwn({ ...own, game: e.target.value })} placeholder={t('z. B. Yu-Gi-Oh!')} />
              <datalist id={`${id}-games`}>{GAMES.map((g) => <option key={g} value={g} />)}</datalist>
            </div>
            <div>
              <label htmlFor={`${id}-official`} className={label}>{t('Karten im Set, wenn bekannt')}</label>
              <input id={`${id}-official`} className="input-field w-full" inputMode="numeric" value={own.official} onChange={(e) => setOwn({ ...own, official: e.target.value.replace(/\D/g, '').slice(0, 4) })} />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className="btn-secondary text-sm px-4 py-2">{t('Abbrechen')}</button>
            <button type="submit" disabled={adding !== null || !own.name.trim()} className="btn-primary text-sm px-4 py-2 disabled:opacity-50">{t('Set anlegen')}</button>
          </div>
        </form>
      ) : (
        <>
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
            <label htmlFor={`${id}-query`} className="sr-only">{t('Set suchen')}</label>
            <input id={`${id}-query`} type="search" className="input-field w-full !pl-9" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={kind === 'ja' ? t('Set suchen, z. B. 151 oder M6a') : t('Set suchen, z. B. Karmesin')} />
          </div>
          {error && (
            <div role="alert" className="text-sm text-rose-300 flex items-center gap-3">
              <span>{error}</span><button type="button" onClick={() => setLists({ ...lists })} className="btn-secondary text-xs py-1 px-2">{t('Erneut versuchen')}</button>
            </div>
          )}
          {!sets && !error && <p role="status" className="text-sm text-slate-400">{t('Wird geladen…')}</p>}
          {sets && (
            <section>
              <h3 className="text-xs font-semibold text-slate-300 pb-2 border-b border-slate-800">{wanted ? t('Treffer') : t('Neueste Sets')}</h3>
              {!shown.length && <p className="text-sm text-slate-400 py-3">{t('Kein Set gefunden.')}</p>}
              <ul className="divide-y divide-slate-800 max-h-[50vh] overflow-y-auto">
                {shown.map((s) => (
                  <li key={s.id} className="flex items-center gap-3 py-2.5 pr-1">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-white break-words" lang={kind === 'ja' ? 'ja' : undefined}>{s.name}</p>
                      <p className="text-xs text-slate-400"><span className="font-mono">{s.id}</span>{(s.official || s.total) && <> · {tn('{n} Karte', '{n} Karten', s.official || s.total)}</>}</p>
                    </div>
                    {s.set_id ? (
                      <span className="text-xs font-semibold text-emerald-300 flex items-center gap-1.5"><Check className="w-4 h-4" aria-hidden="true" /> {t('Schon da')}</span>
                    ) : (
                      <button type="button" disabled={adding !== null} onClick={() => add({ lang: kind, source_id: s.id }, s.id)} aria-label={t('{name} hinzufügen', { name: s.name })} className="btn-secondary text-xs px-3 py-2 flex items-center gap-1.5 disabled:opacity-50">
                        <Plus className="w-4 h-4" aria-hidden="true" /> {adding === s.id ? t('Wird geladen…') : t('Hinzufügen')}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </CardFrame>
  );
}
