// The rows of the scan list and what stands under each title.
import { BookOpen, BookX, Check, ChevronRight, CircleCheck, CircleQuestionMark, LoaderCircle, TriangleExclamationPoint, WifiOff } from 'lucide-react';
import CoverImage from '../common/CoverImage';
import { formatMoney } from '../../utils/format';
import { statusLabel } from '../../utils/enumLabels';
import { FOR_ME } from '../../utils/volumeHelpers';
import { t } from '../../i18n/index.js';

const MISSING = 'Fehlt'; // i18n-ignore: stored status value
const TONES = { ok: 'text-emerald-300', new: 'text-sky-300', open: 'text-amber-300', off: 'text-slate-400' };

/** Why an entry waits: several series fit, one may fit, or only the number is missing. */
function checkText(candidates) {
  if (candidates.length > 1) return t('Passt zu mehreren Reihen');
  return candidates.length ? t('Vielleicht „{series}“, bitte prüfen', { series: candidates[0].title }) : t('Bandnummer fehlt');
}

/** Icon, colour and text of what saving does with an entry (utils/stackScan.js, classifyStack). */
export function entryMeta(item) {
  if (item.entry.error) return { icon: TriangleExclamationPoint, tone: 'open', text: item.entry.error };
  switch (item.kind) {
    case 'pending': return { icon: LoaderCircle, tone: 'off', text: t('Wird gesucht…'), spin: true };
    case 'offline': return { icon: WifiOff, tone: 'open', text: t('Noch nicht geprüft') };
    case 'unknown': return { icon: CircleQuestionMark, tone: 'open', text: t('Nicht gefunden') };
    case 'check': return { icon: CircleQuestionMark, tone: 'open', text: checkText(item.candidates || []) };
    case 'blocked': return { icon: BookX, tone: 'off', text: t('In diesem Regal darfst du nur lesen') };
    case 'double': return { icon: CircleCheck, tone: 'off', text: t('Steht schon in der Liste, zählt nur einmal') };
    case 'mine':
      if (item.copy) return { icon: Check, tone: 'ok', text: t('Bereit, weiteres Exemplar') };
      return { icon: CircleCheck, tone: 'off', text: item.who === FOR_ME ? t('Hast du schon, wird übersprungen') : t('Schon vorhanden, wird übersprungen') };
    case 'household': return { icon: CircleCheck, tone: 'off', text: t('Schon im Haushalt, wird übersprungen') };
    case 'partner':
      if (item.ready) return { icon: Check, tone: 'ok', text: t('Bereit, eigenes Exemplar') };
      return { icon: CircleCheck, tone: 'off', text: t('Hat schon {owners}, wird übersprungen', { owners: item.owners.join(', ') }) };
    case 'new': return { icon: BookOpen, tone: 'new', text: t('Neue Reihe, wird mit angelegt') };
    case 'add': return { icon: Check, tone: 'ok', text: t('Bereit, neu in der Reihe') };
    default:
      return { icon: Check, tone: 'ok', text: item.status === MISSING ? t('Bereit, fehlte dir noch') : t('Bereit, war „{status}“', { status: statusLabel(item.status) }) };
  }
}

export const entryName = (item) => [item.title, item.number].filter(Boolean).join(' ') || item.isbn;

export function EntryCover({ item, className = 'w-9 h-[3.25rem]' }) {
  return (
    <span className={`${className} rounded-md overflow-hidden bg-slate-950 border border-slate-800 shrink-0 flex items-center justify-center`}>
      <CoverImage src={item.cover} alt="" className="w-full h-full object-cover" fallback={<BookOpen className="w-4 h-4 text-slate-400" aria-hidden="true" />} />
    </span>
  );
}

export function EntryNote({ item, className = 'text-xs' }) {
  const { icon: Icon, tone, text, spin } = entryMeta(item);
  return (
    <span className={`flex items-center gap-1.5 min-w-0 ${className} ${TONES[tone]}`}>
      <Icon className={`w-3.5 h-3.5 shrink-0 ${spin ? 'animate-spin' : ''}`} aria-hidden="true" />
      <span className="truncate">{text}</span>
    </span>
  );
}

export function EntryRow({ item, onOpen }) {
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(item)}
        disabled={item.kind === 'pending'}
        className="w-full flex items-center gap-3 p-2 rounded-xl border border-slate-800 bg-slate-900/70 enabled:hover:border-slate-600 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
      >
        <EntryCover item={item} />
        <span className="flex-1 min-w-0">
          <span className="flex items-baseline gap-1.5 text-sm font-semibold text-white">
            <span className="truncate">{item.title || t('ISBN {isbn}', { isbn: item.isbn })}</span>
            {item.number && <span className="shrink-0 max-w-[60%] truncate">{item.number}</span>}
          </span>
          <EntryNote item={item} />
        </span>
        {item.ready && item.price !== null && <span className="text-sm text-slate-300 whitespace-nowrap tabular-nums">{formatMoney(item.price, item.currency)}</span>}
        <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
      </button>
    </li>
  );
}
