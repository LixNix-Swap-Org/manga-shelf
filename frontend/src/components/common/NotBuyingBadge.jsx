// Grey "Nicht kaufen" pill of a missing volume that is kept off the shopping list (volumes.buy_choice 'skip', migration 71).
import { Ban } from 'lucide-react';
import { t } from '../../i18n/index.js';

/** Whether the volume is set to "Nicht kaufen": only a volume still to buy carries the choice. */
export const isNotBuying = (vol) => vol?.buy_choice === 'skip' && (vol.status === 'Fehlt' || vol.status === 'Erscheint bald');

export default function NotBuyingBadge({ vol, className = '' }) {
  if (!isNotBuying(vol)) return null;
  return (
    <span
      data-not-buying
      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md font-bold text-slate-300 bg-slate-800/80 border border-slate-600/60 text-[10px] ${className}`}
      title={t('Steht nicht auf der Einkaufsliste')}
    >
      <Ban className="w-3 h-3 text-slate-400" aria-hidden="true" />
      {t('Nicht kaufen')}
    </span>
  );
}
