import { useState } from 'react';
import { ChevronLeft, Handshake, Pencil, Plus, Trophy } from 'lucide-react';
import { notify } from '../../utils/notify';
import { formatDate, formatDayMonth, formatList, formatNumber } from '../../utils/format';
import { t, tn } from '../../i18n/index.js';
import { rich } from '../../i18n/react.jsx';
import GameBox from './GameBox';
import { giveBack } from './LendGameDialog';
import { dayOf, minutesShort, personName, playersLong } from './gameHelpers';

const PREVIEW = 4;
const panel = 'glass-panel rounded-2xl border border-slate-800 p-4 sm:p-5';

/** "Lena gewinnt gegen Max und Tom", or how a play against the game went. */
function PlayText({ play }) {
  const names = (list) => formatList(list.map((p) => personName(p.name)));
  const all = names(play.players);
  if (play.mode === 'together') {
    return play.won === null ? t('Gemeinsam gespielt: {names}', { names: all }) : play.won ? t('Gemeinsam gewonnen: {names}', { names: all }) : t('Gemeinsam verloren: {names}', { names: all });
  }
  const winners = play.players.filter((p) => p.winner);
  const others = play.players.filter((p) => !p.winner);
  if (!winners.length) return t('{names}, ohne Sieger', { names: all });
  const winner = <strong className="text-white">{names(winners)}</strong>;
  if (!others.length) return winners.length > 1 ? rich('{winner} gewinnen', { winner }) : rich('{winner} gewinnt', { winner });
  return winners.length > 1 ? rich('{winner} gewinnen gegen {others}', { winner, others: names(others) }) : rich('{winner} gewinnt gegen {others}', { winner, others: names(others) });
}

function PlayRow({ play, today, onEdit }) {
  const scores = play.players.filter((p) => p.score !== null);
  const text = (
    <>
      <span className="w-14 sm:w-20 shrink-0 text-slate-400">{formatDayMonth(dayOf(play.played_on), dayOf(today))}</span>
      <span className="min-w-0 flex-1 text-slate-200 break-words">
        <PlayText play={play} />
        {scores.length > 0 && <span className="block text-xs text-slate-400">{t('Punkte: {list}', { list: scores.map((p) => `${personName(p.name)} ${formatNumber(p.score, 2)}`).join(', ') })}</span>}
        {play.notes && <span className="block text-xs text-slate-400">{play.notes}</span>}
      </span>
      {play.minutes && <span className="shrink-0 text-slate-400">{t('{minutes} Min.', { minutes: formatNumber(play.minutes) })}</span>}
    </>
  );
  return (
    <li className="border-t border-slate-800">
      {onEdit
        ? <button type="button" onClick={() => onEdit(play)} title={t('Partie bearbeiten')} className="w-full text-left flex items-start gap-2 sm:gap-3 py-2.5 text-sm hover:bg-slate-800/40 rounded-lg">{text}<Pencil className="w-3.5 h-3.5 mt-1 shrink-0 text-slate-400" aria-hidden="true" /></button>
        : <div className="flex items-start gap-2 sm:gap-3 py-2.5 text-sm">{text}</div>}
    </li>
  );
}

function Wins({ wins, together }) {
  if (!wins.length && !together.plays) return null;
  const top = wins[0]?.wins || 1;
  return (
    <section aria-labelledby="wins-heading" className={panel}>
      <h3 id="wins-heading" className="text-base font-bold text-white mb-3">{t('Wer gewinnt?')}</h3>
      <ul className="space-y-2.5">
        {wins.map((w) => (
          <li key={w.user_id ? `u${w.user_id}` : `n${w.name}`} className="flex items-center gap-3 text-sm">
            <span className="w-20 shrink-0 font-semibold text-white truncate" title={personName(w.name)}>{personName(w.name)}</span>
            <span className="flex-1 h-2 rounded-full bg-slate-800 overflow-hidden" aria-hidden="true"><span className="block h-full rounded-full bg-sky-500" style={{ width: `${(w.wins / top) * 100}%` }} /></span>
            <span className="shrink-0 text-slate-300">{tn('{n} Sieg', '{n} Siege', w.wins)}</span>
          </li>
        ))}
      </ul>
      {together.plays > 0 && <p className={`text-sm text-slate-300 ${wins.length ? 'mt-3' : ''}`}>{t('Zusammen gegen das Spiel: {won} von {plays} gewonnen', { won: together.won, plays: together.plays })}</p>}
    </section>
  );
}

/** One game (wireframe board 2): facts, plays, who wins and the expansions. An expansion shows its own facts and the way to its game. */
export default function GamePage({ detail, base = null, canEdit, onBack, onOpen, onPlay, onEditPlay, onLend, onEdit, onAddExpansion, onChanged }) {
  const { game, plays, wins, together, today } = detail;
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const expansion = game.base_id !== null;
  const minutes = minutesShort(game);
  const facts = [
    playersLong(game), minutes, game.min_age ? tn('ab {n} Jahr', 'ab {n} Jahren', game.min_age) : '', game.coop && t('zusammen gegen das Spiel'),
    game.owner_user_id === null ? t('gehört allen gemeinsam') : t('gehört {name}', { name: personName(game.owner_name) })
  ].filter(Boolean);
  const back = async () => {
    setBusy(true);
    try { await giveBack(game, onChanged); } catch (err) { notify.error(err); }
    setBusy(false);
  };
  const button = 'text-sm px-3 sm:px-4 py-2.5 flex-1 sm:flex-none whitespace-nowrap flex items-center justify-center gap-2';
  return (
    <section aria-labelledby="game-heading" className="pb-6">
      <button type="button" onClick={onBack} className="btn-secondary text-sm px-4 py-2 mb-4 inline-flex items-center gap-1.5 max-w-full"><ChevronLeft className="w-4 h-4 shrink-0" aria-hidden="true" /> <span className="truncate">{expansion && base ? base.name : t('Alle Spiele')}</span></button>
      <div className={`${panel} mb-4 flex flex-col sm:flex-row gap-4 sm:gap-6`}>
        <GameBox game={game} className="w-28 sm:w-44 lg:w-52 self-start" />
        <div className="min-w-0 flex-1 space-y-3">
          <h2 id="game-heading" className="text-xl sm:text-2xl font-bold text-white break-words">{game.name}</h2>
          {expansion && <p className="text-sm text-sky-300">{game.wished ? t('Erweiterung von {name}, auf der Wunschliste', { name: base?.name || '' }) : t('Erweiterung von {name}', { name: base?.name || '' })}</p>}
          <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-slate-200">{facts.map((f) => <li key={f}>{f}</li>)}</ul>
          {game.lent && <p className="text-sm text-violet-300">{game.lent_at ? t('Verliehen an {name} seit {date}', { name: personName(game.lent_to), date: formatDate(game.lent_at) }) : t('Verliehen an {name}', { name: personName(game.lent_to) })}</p>}
          {game.notes && <p className="text-sm text-slate-400 whitespace-pre-line break-words">{t('Notiz: {text}', { text: game.notes })}</p>}
          {canEdit && (
            <div className="flex flex-wrap gap-2 pt-1">
              {!expansion && <button id="btn-play-add" type="button" onClick={onPlay} className={`btn-primary ${button} basis-full sm:basis-auto`}><Trophy className="w-4 h-4" aria-hidden="true" /> {t('Partie eintragen')}</button>}
              {game.lent
                ? <button type="button" disabled={busy} onClick={back} className={`btn-secondary ${button}`}><Handshake className="w-4 h-4" aria-hidden="true" /> {t('Zurückbekommen')}</button>
                : !game.wished && <button type="button" onClick={onLend} className={`btn-secondary ${button}`}><Handshake className="w-4 h-4" aria-hidden="true" /> {t('Verleihen')}</button>}
              <button type="button" onClick={onEdit} className={`btn-secondary ${button}`}><Pencil className="w-4 h-4" aria-hidden="true" /> {t('Bearbeiten')}</button>
            </div>
          )}
        </div>
      </div>

      {!expansion && (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,4fr)] items-start">
          <section aria-labelledby="plays-heading" className={panel}>
            <h3 id="plays-heading" className="text-base font-bold text-white mb-3">{t('Partien')} {game.plays > 0 && <span className="font-normal text-slate-400">{t('{n} in diesem Jahr', { n: game.year_plays })}</span>}</h3>
            {plays.length
              ? <ul id="play-list">{(all ? plays : plays.slice(0, PREVIEW)).map((p) => <PlayRow key={p.id} play={p} today={today} onEdit={canEdit ? onEditPlay : null} />)}</ul>
              : <p className="text-sm text-slate-400">{t('Noch keine Partie eingetragen.')}</p>}
            {plays.length > PREVIEW && <button type="button" onClick={() => setAll(!all)} aria-expanded={all} className="mt-2 hit-44 text-sm font-semibold text-sky-300 hover:text-sky-200">{all ? t('Weniger zeigen') : t('Alle {n} zeigen', { n: plays.length })}</button>}
          </section>
          <div className="space-y-4">
            <Wins wins={wins} together={together} />
            {(game.expansions.length > 0 || canEdit) && (
              <section aria-labelledby="expansions-heading" className={panel}>
                <h3 id="expansions-heading" className="text-base font-bold text-white mb-3">{t('Erweiterungen')}</h3>
                <ul className="space-y-2">
                  {game.expansions.map((e) => (
                    <li key={e.id}>
                      <button type="button" onClick={() => onOpen(e.id)} className="w-full text-left flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/60 hover:border-slate-600 px-4 py-3 text-sm">
                        <span className="min-w-0 font-semibold text-white break-words">{e.name}</span>
                        <span className={`shrink-0 ${e.wished ? 'text-amber-200' : e.lent ? 'text-violet-300' : 'text-emerald-300'}`}>{e.wished ? t('auf der Wunschliste') : e.lent ? t('verliehen') : t('da')}</span>
                      </button>
                    </li>
                  ))}
                </ul>
                {canEdit && <button type="button" onClick={onAddExpansion} className={`btn-secondary text-xs px-3 py-2 flex items-center gap-1.5 ${game.expansions.length ? 'mt-3' : ''}`}><Plus className="w-4 h-4" aria-hidden="true" /> {t('Erweiterung hinzufügen')}</button>}
              </section>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
