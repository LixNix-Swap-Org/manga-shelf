import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Loader2, Plus } from 'lucide-react';
import api from '../../utils/api';
import { notify } from '../../utils/notify';
import { languageName } from '../../utils/editions';
import { t } from '../../i18n/index.js';
import CardPicture from './CardPicture';
import { chip } from './CardSetView';
import { cardName, numberText, setName } from './cardLabels';

const LOCAL_DEBOUNCE_MS = 250;
const ONLINE_DEBOUNCE_MS = 600; // one question per word, not per letter
const MIN_LETTERS = 3;
const NUMBER_ALONE = /^[A-Za-z]{0,4}\d{1,4}[a-z]?\s*\/?$/;
const WITH_SIZE = /^[A-Za-z]{0,4}\d{1,4}[a-z]?\s*\/\s*[A-Za-z]{0,4}\d{1,4}$/;
const JAPANESE = /[\u3040-\u30ff\u3400-\u9fff]/;

/** A card in both answers: the online search knows it by its TCGdex id, an own card only by its id here. */
const keyOf = (card) => (card.source_id ? `${card.lang || card.set.lang}:${card.source_id}` : `own:${card.id}`);

/** Why the whole card database is not asked for `q`, or null. */
function tooShort(q) {
  if (NUMBER_ALONE.test(q)) return t('Für die Suche in allen Pokémon-Karten bitte beide Zahlen angeben, z. B. 006/165.');
  if (WITH_SIZE.test(q) || q.length >= (JAPANESE.test(q) ? 2 : MIN_LETTERS)) return null;
  return t('Ab drei Buchstaben wird auch in allen Pokémon-Karten gesucht.');
}

function Row({ card, missing = false, busy, onOpen, onEnter }) {
  const lang = card.lang || card.set.lang;
  const number = numberText(card, card.set);
  const status = card.have > 0 ? t('{n}× eingetragen', { n: card.have }) : missing ? t('fehlt in deinem Set') : '';
  return (
    <li className="flex items-center gap-3 py-2 border-b border-slate-800 min-w-0">
      <CardPicture card={card} className="w-10 shrink-0 text-[10px]" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-white truncate">{cardName(card)}</p>
        <p className="text-xs text-slate-400 truncate">
          {number && <><span className="font-mono">{number}</span> · </>}{setName(card.set)}{lang === 'ja' && ` · ${languageName('ja')}`}
          {status && <span className={`block sm:inline ${card.have ? 'text-emerald-300' : 'text-amber-300'}`}><span className="hidden sm:inline text-slate-400" aria-hidden="true"> · </span>{status}</span>}
        </p>
      </div>
      {card.have > 0 ? (
        <button type="button" onClick={onOpen} aria-label={t('{name} öffnen', { name: cardName(card) })} className="btn-secondary text-xs px-3 py-2 [@media(pointer:coarse)]:py-3 flex items-center gap-1.5 shrink-0"><ArrowRight className="w-4 h-4" aria-hidden="true" /> {t('Öffnen')}</button>
      ) : onEnter && (
        <button type="button" disabled={busy} onClick={onEnter} aria-label={t('{name} eintragen', { name: `${cardName(card)} (${setName(card.set)})` })} className="btn-primary text-xs px-3 py-2 [@media(pointer:coarse)]:py-3 flex items-center gap-1.5 shrink-0 disabled:opacity-50">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Plus className="w-4 h-4" aria-hidden="true" />} {t('Eintragen')}
        </button>
      )}
    </li>
  );
}

/**
 * What the search field of the overview finds while somebody types: the own cards, and every Pokémon card in German and
 * Japanese. `onEnter(hit)` enters one card without its set, `onAddCard(card)` a missing one of an own set; both resolve once
 * `revision` has counted up. A card entered here keeps its place in the list until the next search.
 */
export default function CardSearch({ query, shelfId, revision, canEdit, online, onOpenCard, onAddCard, onEnter }) {
  const [cards, setCards] = useState(null);
  const [answer, setAnswer] = useState(null); // { ask, hits, counts, total, mine } of the last online search; mine = entered before it
  const [error, setError] = useState(null); // { ask, text }
  const [attempt, setAttempt] = useState(0);
  const [lang, setLang] = useState('all');
  const [busy, setBusy] = useState([]);
  const answered = useRef(null);
  const q = query.trim();
  const scope = shelfId ? `&shelf_id=${shelfId}` : '';
  const ask = `${encodeURIComponent(q)}${scope}`;
  const hint = online ? tooShort(q) : null;
  const asks = online && !hint;

  useEffect(() => {
    const abort = new AbortController();
    const timer = setTimeout(() => {
      api.get(`/api/cards/search?q=${ask}`, { signal: abort.signal }).then(
        (found) => setCards(found.cards),
        (err) => { if (!abort.signal.aborted) { setCards([]); notify.error(err); } }
      );
    }, LOCAL_DEBOUNCE_MS);
    return () => { clearTimeout(timer); abort.abort(); };
  }, [ask, revision]);

  useEffect(() => {
    if (!asks) return undefined;
    const abort = new AbortController();
    const again = answered.current?.ask === ask; // only the counts have changed
    const timer = setTimeout(() => {
      api.get(`/api/cards/online?q=${ask}`, { signal: abort.signal, timeout: 60000 }).then(
        (found) => {
          const mine = again ? answered.current.mine : new Set(found.hits.filter((h) => h.have).map(keyOf));
          answered.current = { ...found, ask, mine };
          if (!again) setLang('all');
          setAnswer(answered.current);
          setError(null);
        },
        (err) => { if (!abort.signal.aborted && !again) setError({ ask, text: err?.message || t('Laden fehlgeschlagen') }); }
      );
    }, again ? 0 : ONLINE_DEBOUNCE_MS);
    return () => { clearTimeout(timer); abort.abort(); };
  }, [ask, asks, revision, attempt]);

  const found = asks && answer?.ask === ask ? answer : null;
  const failed = asks && error?.ask === ask ? error.text : '';
  const inDatabase = new Set((found?.hits || []).map(keyOf));
  const own = (cards || []).filter((c) => c.have > 0 && (!inDatabase.has(keyOf(c)) || found.mine.has(keyOf(c))));
  const listedOwn = new Set(own.map(keyOf));
  // cards of the same Pokémon may stand in the shelf under another number
  const alsoOwn = (found?.hits || []).filter((h) => h.have > 0 && found.mine.has(keyOf(h)) && !listedOwn.has(keyOf(h)));
  const hits = (found?.hits || []).filter((h) => !(h.have > 0 && found.mine.has(keyOf(h))) && (lang === 'all' || h.lang === lang));
  const missing = !asks || found || failed ? (cards || []).filter((c) => !c.have && !inDatabase.has(keyOf(c))) : [];

  const enter = (card, work) => async () => {
    const key = keyOf(card);
    setBusy((list) => [...list, key]);
    await work(card);
    setBusy((list) => list.filter((k) => k !== key));
  };
  const list = (rows, work = null) => (
    <ul className="grid gap-x-6 sm:grid-cols-2 xl:grid-cols-3">
      {rows.map((card) => (
        <Row
          key={keyOf(card)}
          card={card}
          missing={Boolean(card.set.set_id) || work === onAddCard}
          busy={busy.includes(keyOf(card))}
          onOpen={() => onOpenCard({ id: card.card_id || card.id })}
          onEnter={canEdit && work ? enter(card, work) : null}
        />
      ))}
    </ul>
  );
  const heading = 'text-sm font-semibold text-slate-200';
  const count = (n) => <span className="font-mono text-slate-400">{n}</span>;
  return (
    <div className="space-y-5">
      {own.length + alsoOwn.length > 0 && (
        <section aria-label={t('In deinen Karten')}>
          <h3 className={`${heading} mb-1`}>{t('In deinen Karten')} {count(own.length + alsoOwn.length)}</h3>
          {list([...own, ...alsoOwn])}
        </section>
      )}
      {missing.length > 0 && (
        <section aria-label={t('Fehlt in deinen Sets')}>
          <h3 className={`${heading} mb-1`}>{t('Fehlt in deinen Sets')} {count(missing.length)}</h3>
          {list(missing, onAddCard)}
        </section>
      )}
      {asks ? (
        <section aria-label={t('Alle Pokémon-Karten')} aria-busy={!found && !failed}>
          <div className="flex flex-wrap items-center gap-2 mb-2">
            <h3 className={`${heading} mr-1 w-full sm:w-auto`}>{t('Alle Pokémon-Karten')} {found && count(found.total)}</h3>
            {found && found.counts.de > 0 && found.counts.ja > 0 && (
              <div role="group" aria-label={t('Sprache der Karten')} className="flex flex-wrap gap-2">
                <button type="button" aria-pressed={lang === 'all'} onClick={() => setLang('all')} className={chip(lang === 'all')}>{t('Alle')}</button>
                {['de', 'ja'].map((code) => <button key={code} type="button" aria-pressed={lang === code} onClick={() => setLang(code)} className={chip(lang === code)}>{languageName(code)} {found.counts[code]}</button>)}
              </div>
            )}
          </div>
          {!found && !failed && <p role="status" className="text-sm text-slate-400 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> {t('Wird gesucht…')}</p>}
          {failed && (
            <div role="alert" className="text-sm text-rose-300 flex flex-wrap items-center gap-3">
              <span>{failed}</span><button type="button" onClick={() => { setError(null); setAttempt((n) => n + 1); }} className="btn-secondary text-xs py-1 px-2">{t('Erneut versuchen')}</button>
            </div>
          )}
          {found && !found.total && <p className="text-sm text-slate-400">{t('Nichts gefunden. Du kannst die Karte als eigene Karte eintragen.')}</p>}
          {found && (
            <>
              {/* a number finds one card and, below, the others of its Pokémon; a name finds them all at once */}
              {list(WITH_SIZE.test(q) ? hits.filter((h) => !h.related) : hits, onEnter)}
              {WITH_SIZE.test(q) && hits.some((h) => h.related) && (
                <>
                  <h3 className={`${heading} mt-5 mb-2`}>{t('Andere Karten mit demselben Pokémon')}</h3>
                  {list(hits.filter((h) => h.related), onEnter)}
                </>
              )}
              {found.total > found.hits.length && <p className="text-xs text-slate-400 mt-2">{t('Es gibt noch mehr Treffer. Such genauer, z. B. mit dem ganzen Namen.')}</p>}
            </>
          )}
        </section>
      ) : (
        <>
          {cards && !cards.length && <p className="text-sm text-slate-400">{t('Keine Karte in deinen Sets gefunden.')}</p>}
          {hint && <p className="text-sm text-slate-400">{hint}</p>}
          {!online && <p className="text-sm text-slate-400">{t('Ohne Verbindung durchsucht die App nur deine eigenen Karten.')}</p>}
        </>
      )}
    </div>
  );
}
