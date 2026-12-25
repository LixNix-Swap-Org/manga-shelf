import { useEffect, useId, useMemo, useState } from 'react';
import { Check } from 'lucide-react';
import api from '../../utils/api';
import { notify } from '../../utils/notify';
import { askConfirm } from '../modals/askConfirm';
import { languageName } from '../../utils/editions';
import { t, tn } from '../../i18n/index.js';
import CardFrame from './CardFrame';
import CardPicture from './CardPicture';
import { CARD_CONDITIONS, CARD_LANGUAGES, cardName, euro, lastCondition, readNumbers, rememberCondition, setName, unitPrice, variantName } from './cardLabels';

const HOUSEHOLD = 'household';
const label = 'block text-xs font-semibold text-slate-300 mb-1';

/**
 * "Schnell eintragen" (wireframe board 4): the numbers of one set in one field, what they stand for below it. `detail` is
 * the open set ({ set, cards }); opened from the overview, a set is chosen first. `onDone(items)` after saving.
 */
export default function QuickEntryDialog({ detail = null, sets, shelves, shelfId, user, onClose, onDone }) {
  const id = useId();
  const choices = sets.filter((s) => s.total + s.extra_total > 0 && !s.loose);
  const [setId, setSetId] = useState(String(detail?.set.id || choices[0]?.id || ''));
  const [loaded, setLoaded] = useState(detail);
  const [text, setText] = useState('');
  const [language, setLanguage] = useState(detail?.set.lang || 'de');
  const [condition, setCondition] = useState(lastCondition);
  const [shelf, setShelf] = useState(String(shelfId || shelves[0]?.id || ''));
  const [owner, setOwner] = useState(String(user?.id ?? ''));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!setId || String(loaded?.set.id) === setId) return undefined;
    let current = true;
    api.get(`/api/cards/sets/${setId}`).then((answer) => {
      if (!current) return;
      setLoaded(answer);
      setLanguage(answer.set.lang || 'de');
    }, (err) => { if (current) notify.error(err); });
    return () => { current = false; };
  }, [setId, loaded]);

  const cards = String(loaded?.set.id) === setId ? loaded.cards : null;
  const read = useMemo(() => readNumbers(text, cards), [text, cards]);
  const count = read.entries.reduce((n, e) => n + e.count, 0);
  const people = (shelves.find((s) => String(s.id) === shelf)?.people || []).filter((p) => user?.role === 'admin' || p.user_id === user?.id);

  const close = async () => {
    if (busy) return;
    if (text.trim() && !(await askConfirm(t('Deine Eingaben wurden noch nicht gespeichert und gehen verloren.'), { title: t('Ungespeicherte Änderungen verwerfen?'), confirmLabel: t('Verwerfen') }))) return;
    onClose();
  };

  const save = async (e) => {
    e.preventDefault();
    if (!count || busy) return;
    setBusy(true);
    rememberCondition(condition);
    try {
      const answer = await api.post('/api/cards/copies', {
        shelf_id: Number(shelf) || undefined, language: language || null, condition: condition || null, owner_user_id: owner === HOUSEHOLD ? null : Number(owner) || undefined,
        // without an "r" the server picks how the card is printed; it may know more by now than this list
        entries: read.entries.map((x) => ({ card_id: x.card.id, variant: x.variant === 'reverse' ? 'reverse' : undefined, count: x.count }))
      });
      onDone(answer);
    } catch (err) {
      notify.error(err);
      setBusy(false);
    }
  };

  return (
    <CardFrame title={t('Schnell eintragen')} onClose={close} testId="card-quick-dialog">
      <form onSubmit={save} className="space-y-3">
        {!detail && (
          <div>
            <label htmlFor={`${id}-set`} className={label}>{t('Set')}</label>
            <select id={`${id}-set`} className="input-field w-full" value={setId} onChange={(e) => setSetId(e.target.value)}>
              {choices.map((s) => <option key={s.id} value={s.id}>{setName(s)}{s.lang === 'ja' ? ` (${s.code}, ${languageName('ja')})` : ''}</option>)}
            </select>
          </div>
        )}
        <div>
          <label htmlFor={`${id}-numbers`} className={label}>{loaded ? t('Nummern aus dem Set „{set}“', { set: setName(loaded.set) }) : t('Nummern')}</label>
          <input id={`${id}-numbers`} className="input-field w-full font-mono text-lg font-bold" value={text} onChange={(e) => setText(e.target.value)} placeholder="1 4 4 7r 25" autoComplete="off" autoFocus />
          <p className="text-xs text-slate-400 mt-1.5">{t('Die Nummer steht unten auf der Karte. Mit Leerzeichen trennen, ein r dahinter heißt Reverse Holo, zweimal dieselbe Nummer heißt zwei Stück.')}</p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor={`${id}-language`} className={label}>{t('Sprache für alle')}</label>
            <select id={`${id}-language`} className="input-field w-full" value={language} onChange={(e) => setLanguage(e.target.value)}>
              {CARD_LANGUAGES.map((code) => <option key={code} value={code}>{languageName(code)}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor={`${id}-condition`} className={label}>{t('Zustand für alle')}</label>
            <select id={`${id}-condition`} className="input-field w-full" value={condition} onChange={(e) => setCondition(e.target.value)}>
              {/* i18n-ignore: trade terms */}
              {CARD_CONDITIONS.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          {shelves.length > 1 && (
            <div>
              <label htmlFor={`${id}-shelf`} className={label}>{t('Regal')}</label>
              <select id={`${id}-shelf`} className="input-field w-full" value={shelf} onChange={(e) => { setShelf(e.target.value); setOwner(String(user?.id ?? '')); }}>
                {shelves.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
          )}
          {people.length > 1 && (
            <div>
              <label htmlFor={`${id}-owner`} className={label}>{t('Für wen?')}</label>
              <select id={`${id}-owner`} className="input-field w-full" value={owner} onChange={(e) => setOwner(e.target.value)}>
                {people.map((p) => <option key={p.user_id} value={p.user_id}>{p.user_id === user?.id ? t('Für mich') : p.username}</option>)}
                <option value={HOUSEHOLD}>{t('Gemeinsam')}</option>
              </select>
            </div>
          )}
        </div>
        {read.unknown.length > 0 && cards && <p role="status" className="text-sm text-amber-200">{t('Nicht in diesem Set: {numbers}', { numbers: [...new Set(read.unknown)].join(', ') })}</p>}
        {read.entries.length > 0 && (
          <ul className="divide-y divide-slate-800 border-y border-slate-800 max-h-[45vh] overflow-y-auto" data-testid="card-quick-list">
            {read.entries.map(({ card, variant, count: n }) => {
              const price = unitPrice(card, variant);
              return (
                <li key={`${card.id}:${variant}`} className="flex items-center gap-3 py-2">
                  <CardPicture card={card} className="w-9 shrink-0 text-[10px]" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-white truncate">{cardName(card)}</p>
                    <p className="text-xs text-slate-400"><span className="font-mono">{card.number}</span>{(card.checked || variant === 'reverse') && ` · ${variantName(variant)}`}</p>
                  </div>
                  <span className="font-mono text-sm text-slate-300">{n}×</span>
                  <span className="font-mono text-sm text-emerald-300 min-w-16 text-right">{price === null ? '–' : euro(price * n)}</span>
                </li>
              );
            })}
          </ul>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={close} disabled={busy} className="btn-secondary text-sm px-4 py-2">{t('Abbrechen')}</button>
          <button type="submit" disabled={busy || !count} className="btn-primary text-sm px-4 py-2 flex items-center gap-1.5 disabled:opacity-50">
            <Check className="w-4 h-4" aria-hidden="true" /> {count ? tn('{n} Karte eintragen', '{n} Karten eintragen', count) : t('Karten eintragen')}
          </button>
        </div>
      </form>
    </CardFrame>
  );
}
