import { useState } from 'react';
import { ChevronLeft, Dices, Plus, Shuffle, Trophy, UserPlus } from 'lucide-react';
import { t, tn } from '../../i18n/index.js';
import { chip } from '../cards/CardSetView';
import GameCard from './GameCard';
import { nextGuest, playerKey } from './gameHelpers';

const timeName = (minutes) => (minutes === null ? t('egal') : minutes < 60 ? t('{minutes} Min.', { minutes }) : t('{n} Std.', { n: minutes / 60 }));

function TimeChips({ times, value, onChange }) {
  return times.map((m) => <button key={m || 'any'} type="button" aria-pressed={value === m} onClick={() => onChange(m)} className={chip(value === m)}>{timeName(m)}</button>);
}

/** The bar of the PC and tablet page (wireframe board 1): how many people and how much time. `ask` is { count, minutes }. */
export function TonightBar({ ask, onAsk, open, onOpen, onClose }) {
  return (
    <section aria-labelledby="tonight-heading" className="rounded-2xl border border-sky-700 bg-sky-950/60 px-4 sm:px-5 py-4 mb-4 flex flex-wrap items-center gap-x-5 gap-y-3">
      <h3 id="tonight-heading" className="text-base font-bold text-white">{t('Was spielen wir heute?')}</h3>
      <div role="group" aria-label={t('Wie viele seid ihr?')} className="flex flex-wrap items-center gap-1.5">
        <span className="text-sm text-slate-300 mr-1" aria-hidden="true">{t('Wir sind')}</span>
        {[2, 3, 4, 5, 6].map((n) => <button key={n} type="button" aria-pressed={ask.count === n} onClick={() => onAsk({ ...ask, count: n })} className={chip(ask.count === n)}>{n === 6 ? '6+' : n}</button>)}
      </div>
      <div role="group" aria-label={t('Wie viel Zeit habt ihr?')} className="flex flex-wrap items-center gap-1.5">
        <span className="text-sm text-slate-300 mr-1" aria-hidden="true">{t('Zeit')}</span>
        <TimeChips times={[30, 60, null]} value={ask.minutes} onChange={(minutes) => onAsk({ ...ask, minutes })} />
      </div>
      {open
        ? <button type="button" onClick={onClose} className="btn-secondary text-sm px-4 py-2 ml-auto">{t('Alle Spiele zeigen')}</button>
        : <button id="btn-tonight" type="button" onClick={onOpen} className="btn-primary text-sm px-4 py-2 ml-auto flex items-center gap-2"><Dices className="w-4 h-4" aria-hidden="true" /> {t('Vorschläge zeigen')}</button>}
    </section>
  );
}

/** The fitting games with "Losen"; `drawnId` is the drawn game. */
export function TonightResults({ hits, today, drawnId, onDraw, onOpen, onPlay = null, grid }) {
  const drawn = hits.find((h) => h.game.id === drawnId)?.game || null;
  return (
    <section aria-label={t('Vorschläge')}>
      <div className="flex items-center justify-between gap-3 mb-3">
        <h3 className="text-base font-bold text-white" role="status">{tn('{n} Spiel passt', '{n} Spiele passen', hits.length)}</h3>
        {hits.length > 1 && <button id="btn-draw" type="button" onClick={onDraw} className="btn-primary text-sm px-4 py-2 flex items-center gap-2"><Shuffle className="w-4 h-4" aria-hidden="true" /> {t('Losen')}</button>}
      </div>
      <div aria-live="polite">
        {drawn && (
          <div data-testid="drawn-game" className="rounded-2xl border border-sky-600 bg-sky-950/60 px-4 py-3 mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="text-sm text-slate-200 min-w-0 flex-1 basis-40 break-words">{t('Heute gibt es:')} <strong className="text-white">{drawn.name}</strong></p>
            {onPlay && <button type="button" onClick={() => onPlay(drawn)} className="btn-secondary text-xs px-3 py-2 flex items-center gap-1.5"><Trophy className="w-4 h-4" aria-hidden="true" /> {t('Partie eintragen')}</button>}
          </div>
        )}
      </div>
      {hits.length ? (
        <ul id="tonight-grid" className={grid}>{hits.map(({ game, expansion }) => <GameCard key={game.id} game={game} today={today} expansion={expansion} drawn={game.id === drawnId} onOpen={onOpen} />)}</ul>
      ) : (
        <p className="text-sm text-slate-300 border border-dashed border-slate-700 rounded-2xl p-6 text-center">{t('Dafür passt keines deiner Spiele. Mit mehr Zeit oder einer anderen Personenzahl findet sich vielleicht eines.')}</p>
      )}
    </section>
  );
}

/** The phone page (wireframe board 5): who is there and how much time. `party` is [{ user_id, name }], the people for the play later. */
export function TonightPage({ people, party, onParty, minutes, onMinutes, onBack, children }) {
  const [typed, setTyped] = useState(null);
  const chosen = new Set(party.map(playerKey));
  // the ones added by hand stay visible after being tapped away
  const [extra, setExtra] = useState(() => party.filter((p) => !people.some((x) => playerKey(x) === playerKey(p))));
  const all = [...people, ...extra.filter((p) => !people.some((x) => playerKey(x) === playerKey(p)))];
  const toggle = (person) => onParty(chosen.has(playerKey(person)) ? party.filter((p) => playerKey(p) !== playerKey(person)) : [...party, person]);
  const add = (name) => {
    const person = { user_id: null, name: name.trim() };
    if (!all.some((p) => playerKey(p) === playerKey(person))) setExtra([...extra, person]);
    if (!chosen.has(playerKey(person))) onParty([...party, person]);
    setTyped(null);
  };
  return (
    <div data-testid="tonight-page">
      <div className="flex items-center gap-3 mb-4">
        <button type="button" onClick={onBack} aria-label={t('Zurück zu allen Spielen')} className="btn-secondary w-11 h-11 !p-0 flex items-center justify-center shrink-0"><ChevronLeft className="w-5 h-5" aria-hidden="true" /></button>
        <h2 className="text-lg font-bold text-white">{t('Was spielen wir heute?')}</h2>
      </div>
      <fieldset className="mb-4">
        <legend className="text-xs font-semibold text-slate-300 mb-2">{t('Wer ist dabei?')}</legend>
        <div className="flex flex-wrap gap-2">
          {all.map((p) => <button key={playerKey(p)} type="button" aria-pressed={chosen.has(playerKey(p))} onClick={() => toggle(p)} className={`${chip(chosen.has(playerKey(p)))} max-w-full truncate`}>{p.name}</button>)}
          <button type="button" onClick={() => add(nextGuest(all))} className={`${chip(false)} flex items-center gap-1`}><Plus className="w-3.5 h-3.5" aria-hidden="true" /> {t('Gast')}</button>
          <button type="button" onClick={() => setTyped('')} aria-label={t('Person mit Namen dazu')} className={`${chip(false)} flex items-center`}><UserPlus className="w-4 h-4" aria-hidden="true" /></button>
        </div>
        {typed !== null && (
          <form onSubmit={(e) => { e.preventDefault(); if (typed.trim()) add(typed); }} className="flex gap-2 mt-2">
            <input aria-label={t('Name der Person')} className="input-field flex-1 min-w-0" autoFocus maxLength={64} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={t('Name der Person')} />
            <button type="submit" disabled={!typed.trim()} className="btn-secondary text-sm px-3">{t('Hinzufügen')}</button>
          </form>
        )}
      </fieldset>
      <fieldset className="mb-5">
        <legend className="text-xs font-semibold text-slate-300 mb-2">{t('Wie viel Zeit?')}</legend>
        <div className="flex flex-wrap gap-2"><TimeChips times={[30, 60, 120, null]} value={minutes} onChange={onMinutes} /></div>
      </fieldset>
      {children}
    </div>
  );
}
