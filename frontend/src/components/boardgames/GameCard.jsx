import { Clock, Users } from 'lucide-react';
import { t } from '../../i18n/index.js';
import GameBox from './GameBox';
import { lastPlayedText, minutesShort, ownerText, personName, playersShort } from './gameHelpers';

/** One game of the list. `expansion` names the expansion that is needed for the asked number of people, `drawn` marks the drawn one. */
export default function GameCard({ game, today, onOpen, expansion = '', drawn = false }) {
  const players = playersShort(game);
  const minutes = minutesShort(game);
  return (
    <li id={`game-${game.id}`} className="min-w-0 scroll-mt-28">
      <button type="button" onClick={() => onOpen(game.id)}
        className={`w-full h-full text-left flex items-center gap-3 sm:gap-3.5 rounded-2xl border p-3 sm:p-3.5 transition-colors ${drawn ? 'border-sky-400 bg-sky-950/70 ring-2 ring-sky-400/60' : 'border-slate-800 bg-slate-900/70 hover:border-slate-600'}`}>
        <GameBox game={game} className="w-20 sm:w-24" />
        <span className="min-w-0 flex-1 space-y-1">
          <span className="text-sm sm:text-base font-bold text-white break-words line-clamp-2">{game.name}</span>
          {(players || minutes) && (
            <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs sm:text-[13px] text-slate-300">
              {players && <span className="inline-flex items-center gap-1"><Users className="w-3.5 h-3.5" aria-hidden="true" /><span className="sr-only">{t('Personen:')}</span> {players}</span>}
              {minutes && <span className="inline-flex items-center gap-1"><Clock className="w-3.5 h-3.5" aria-hidden="true" /><span className="sr-only">{t('Dauer:')}</span> {minutes}</span>}
            </span>
          )}
          <span className={`block text-xs sm:text-[13px] ${game.last_played ? 'text-slate-400' : 'text-amber-200'}`}>{lastPlayedText(game, today)}</span>
          {expansion
            ? <span className="block text-xs text-sky-300 break-words">{t('mit „{name}“', { name: expansion })}</span>
            : <span className={`block text-xs break-words ${game.lent ? 'text-violet-300' : 'text-slate-400'}`}>{game.lent ? t('Verliehen an {name}', { name: personName(game.lent_to) }) : ownerText(game)}</span>}
        </span>
      </button>
    </li>
  );
}
