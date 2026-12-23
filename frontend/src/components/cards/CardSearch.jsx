import { useEffect, useState } from 'react';
import { ArrowRight, Globe, Loader2, Plus } from 'lucide-react';
import api from '../../utils/api';
import { notify } from '../../utils/notify';
import { languageName } from '../../utils/editions';
import { t } from '../../i18n/index.js';
import CardPicture from './CardPicture';
import { CardTile, GRID } from './CardSetView';
import { cardName, setName } from './cardLabels';

const DEBOUNCE_MS = 250;

/**
 * What the search field of the overview finds: the cards of the own sets while typing, and on request the whole card
 * database in German and Japanese. `onOpenHit(hit)` adds the hit's set if needed and opens the card.
 */
export default function CardSearch({ query, shelfId, revision, canEdit, online, onOpenCard, onAddCard, onOpenHit, busyCard }) {
  const [cards, setCards] = useState(null);
  const [remote, setRemote] = useState(null); // { q, hits, total } of the last online search
  const [asking, setAsking] = useState(false);
  const [opening, setOpening] = useState(null);
  const q = query.trim();
  const scope = shelfId ? `&shelf_id=${shelfId}` : '';

  useEffect(() => {
    const abort = new AbortController();
    const timer = setTimeout(() => {
      api.get(`/api/cards/search?q=${encodeURIComponent(q)}${scope}`, { signal: abort.signal }).then(
        (answer) => setCards(answer.cards),
        (err) => { if (!abort.signal.aborted) { setCards([]); notify.error(err); } }
      );
    }, DEBOUNCE_MS);
    return () => { clearTimeout(timer); abort.abort(); };
  }, [q, scope, revision]);

  const ask = async () => {
    setAsking(true);
    try {
      setRemote({ q, ...(await api.get(`/api/cards/online?q=${encodeURIComponent(q)}${scope}`, { timeout: 60000 })) });
    } catch (err) {
      notify.error(err);
    } finally {
      setAsking(false);
    }
  };
  const openHit = async (hit) => {
    setOpening(`${hit.lang}:${hit.source_id}`);
    await onOpenHit(hit);
    setOpening(null);
  };
  const hits = remote?.q === q ? remote.hits : null;
  const hitList = (list) => (
    <ul className="grid gap-x-6 sm:grid-cols-2 xl:grid-cols-3">
      {list.map((hit) => {
        const key = `${hit.lang}:${hit.source_id}`;
        return (
          <li key={key} className="flex items-center gap-3 py-2 border-b border-slate-800 min-w-0">
            <CardPicture card={hit} className="w-10 shrink-0 text-[10px]" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-white truncate">{cardName(hit)}</p>
              <p className="text-xs text-slate-400 truncate"><span className="font-mono">{hit.number}{hit.set.official ? `/${hit.set.official}` : ''}</span> · {hit.set.name}{hit.lang === 'ja' && ` · ${languageName('ja')}`}</p>
            </div>
            {(hit.set.set_id || canEdit) && (
              <button type="button" disabled={opening !== null} onClick={() => openHit(hit)} className="btn-secondary text-xs px-3 py-2 flex items-center gap-1.5 shrink-0 disabled:opacity-50">
                {opening === key ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : hit.set.set_id ? <ArrowRight className="w-4 h-4" aria-hidden="true" /> : <Plus className="w-4 h-4" aria-hidden="true" />}
                {hit.set.set_id ? t('Öffnen') : t('Set hinzufügen')}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
  return (
    <div className="space-y-6">
      <section aria-label={t('Treffer in deinen Sets')}>
        <h3 className="text-sm font-semibold text-slate-200 mb-3">{t('In deinen Sets')} {cards && <span className="font-mono text-slate-400">{cards.length}</span>}</h3>
        {cards && !cards.length && <p className="text-sm text-slate-400">{t('Keine Karte in deinen Sets gefunden.')}</p>}
        {cards?.length > 0 && (
          <ul className={GRID}>
            {cards.map((card) => <CardTile key={card.id} card={card} onOpen={onOpenCard} onAdd={canEdit ? onAddCard : null} busy={busyCard === card.id} note={setName(card.set)} />)}
          </ul>
        )}
      </section>
      {online && (
        <section aria-label={t('Treffer in der Kartendatenbank')}>
          {!hits && (
            <button type="button" onClick={ask} disabled={asking} className="btn-secondary text-sm px-4 py-2 flex items-center gap-2">
              {asking ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Globe className="w-4 h-4" aria-hidden="true" />} {asking ? t('Wird gesucht…') : t('In allen Pokémon-Sets suchen (deutsch und japanisch)')}
            </button>
          )}
          {hits && (
            <>
              <h3 className="text-sm font-semibold text-slate-200 mb-2">{t('In allen Pokémon-Sets')}</h3>
              {!hits.length && <p className="text-sm text-slate-400">{t('Auch dort ist nichts zu finden. Du kannst sie als eigene Karte eintragen.')}</p>}
              {hitList(hits.filter((h) => !h.related))}
              {hits.some((h) => h.related) && (
                <>
                  <h3 className="text-sm font-semibold text-slate-200 mt-5 mb-2">{t('Andere Karten mit demselben Pokémon')}</h3>
                  {hitList(hits.filter((h) => h.related))}
                </>
              )}
              {remote.total > hits.length && <p className="text-xs text-slate-400 mt-2">{t('Es gibt noch mehr Treffer. Such genauer, z. B. mit dem ganzen Namen.')}</p>}
            </>
          )}
        </section>
      )}
    </div>
  );
}
