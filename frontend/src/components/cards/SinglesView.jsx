import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Loader2, Plus } from 'lucide-react';
import api from '../../utils/api';
import { languageName } from '../../utils/editions';
import { t } from '../../i18n/index.js';
import CardPicture from './CardPicture';
import { cardName, numberText } from './cardLabels';

/**
 * "Einzelne Karten": the cards whose set nobody here collects. "Set sammeln" (`onCollect(card, shelf)`) turns the set of one
 * into a collected one, for a shelf the reader may change.
 */
export default function SinglesView({ scope, revision, editable, canEdit, onBack, onOpenCard, onCollect }) {
  const [cards, setCards] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(null);

  const load = useCallback(async (signal) => {
    try {
      setCards((await api.get(`/api/cards/singles${scope ? `?${scope}` : ''}`, { signal })).cards);
      setError('');
    } catch (err) {
      if (!signal?.aborted) setError(err?.message || t('Laden fehlgeschlagen'));
    }
  }, [scope]);
  useEffect(() => {
    const abort = new AbortController();
    load(abort.signal);
    return () => abort.abort();
  }, [load, revision]);

  const collect = async (card, shelf) => {
    setBusy(card.id);
    await onCollect(card, shelf);
    setBusy(null);
  };
  return (
    <section aria-labelledby="card-singles-heading" className="pb-6">
      <button type="button" onClick={onBack} className="hit-44 text-sm text-slate-300 hover:text-white mb-3 flex items-center gap-1.5"><ArrowLeft className="w-4 h-4" aria-hidden="true" /> {t('Alle Sets')}</button>
      <h2 id="card-singles-heading" className="text-lg font-bold text-white">{t('Einzelne Karten')}</h2>
      <p className="text-xs text-slate-400 mt-1 mb-4">{t('Karten, deren Set du nicht sammelst. Sie zählen nirgends als fehlend.')}</p>
      {error && (
        <div role="alert" className="text-sm text-rose-300 flex flex-wrap items-center gap-3">
          <span>{error}</span><button type="button" onClick={() => load()} className="btn-secondary text-xs py-1 px-2">{t('Erneut versuchen')}</button>
        </div>
      )}
      {!cards && !error && <p role="status" className="text-sm text-slate-400">{t('Wird geladen…')}</p>}
      {cards && !cards.length && <p className="text-sm text-slate-400">{t('Hier ist keine Karte.')}</p>}
      {cards?.length > 0 && (
        <ul id="card-singles" className="grid gap-x-6 sm:grid-cols-2 xl:grid-cols-3">
          {cards.map((card) => {
            const shelf = canEdit && editable.find((s) => card.shelf_ids.includes(s.id));
            return (
              <li key={card.id} className="flex items-center gap-3 py-3 border-b border-slate-800 min-w-0">
                <button type="button" onClick={() => onOpenCard(card)} className="flex items-center gap-3 min-w-0 flex-1 text-left rounded-lg">
                  <CardPicture card={card} className="w-14 shrink-0 text-xs" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-white truncate">{cardName(card)}</span>
                    <span className="block text-xs text-slate-400 truncate"><span className="font-mono">{numberText(card, card.set)}</span> · {card.set.name}{card.set.lang === 'ja' && ` · ${languageName('ja')}`}</span>
                    <span className="block text-xs text-emerald-300 truncate mt-0.5">{[`${card.have}×`, card.conditions.join(', ')].filter(Boolean).join(' · ')}</span>
                  </span>
                </button>
                {shelf && (
                  <button type="button" disabled={busy !== null} onClick={() => collect(card, shelf)} aria-label={t('Set {name} sammeln', { name: card.set.name })} className="btn-secondary text-xs px-3 py-2 [@media(pointer:coarse)]:py-3 flex items-center gap-1.5 shrink-0 disabled:opacity-50">
                    {busy === card.id ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Plus className="w-4 h-4" aria-hidden="true" />} {t('Set sammeln')}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
