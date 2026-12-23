import { Dices } from 'lucide-react';
import CoverImage from '../common/CoverImage';

const TONES = ['bg-blue-700', 'bg-amber-700', 'bg-indigo-700', 'bg-teal-700', 'bg-rose-700', 'bg-slate-600', 'bg-orange-700', 'bg-lime-700'];

/** The own photo of a box, or a coloured box with the name while there is none. `className` sets the size. */
export default function GameBox({ game, className = '', named = true }) {
  return (
    <span className={`relative block shrink-0 aspect-square rounded-xl overflow-hidden border border-slate-700/70 ${className}`} aria-hidden="true">
      <CoverImage src={game.image} className="w-full h-full object-cover" fallback={(
        <span className={`w-full h-full flex flex-col items-center justify-center gap-1 p-1.5 text-white ${TONES[game.id % TONES.length]}`}>
          <Dices className="w-2/5 h-2/5 opacity-90" />
          {named && <span className="text-[11px] leading-tight font-bold text-center line-clamp-2 break-words hyphens-auto max-w-full">{game.name}</span>}
        </span>
      )} />
    </span>
  );
}
