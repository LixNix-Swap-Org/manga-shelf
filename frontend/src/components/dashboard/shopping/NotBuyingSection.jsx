// "Nicht kaufen" at the end of the shopping list: missing volumes kept off the list and its sum (volumes.buy_choice 'skip',
// migration 71), and special editions the account's setting hides (users.shop_special_editions, tag "Einstellung").
// Folded by default; "Doch kaufen" brings one back.
import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { Ban, ChevronDown, RefreshCw } from 'lucide-react';
import { getVolumeDisplayTitle } from '../../../utils/volumeHelpers';
import { formatMoney } from '../../../utils/format';
import { editionCurrency } from '../../../utils/editions';
import { publisherLabel } from '../../../utils/shareList';
import CoverImage from '../../common/CoverImage';
import { FROM_SHOPPING } from './ShoppingSections';
import { t } from '../../../i18n/index.js';
import { canEditEntry } from '../../../utils/shelfRights';

const MINI_COVER_FALLBACK = <span className="block w-8 h-12 rounded bg-slate-800 border border-slate-700/60" />;

export default function NotBuyingSection({ items, canEdit, isOfflineMode, restoring, onRestore }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <section id="shop-not-buying" className="mt-8">
      <h3 className="text-sm font-bold text-slate-200">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls={`${id}-list`}
          className="hit-44 inline-flex items-center gap-2 rounded-lg hover:text-white"
        >
          <Ban className="w-4 h-4 text-slate-400" aria-hidden="true" />
          {t('Nicht kaufen')}
          <span className="text-xs font-normal text-slate-400">({items.length})</span>
          <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>
      </h3>
      {open && (
        <>
          <p className="text-xs text-slate-400 mt-1 mb-3">{t('Diese Bände fehlen weiter in der Reihe, stehen aber nicht auf der Liste und zählen nicht zur Summe.')}</p>
          <ul id={`${id}-list`} className="divide-y divide-slate-800/80 rounded-2xl border border-slate-800 bg-slate-950/60">
            {items.map((item) => {
              const busy = restoring.has(item.id);
              const volume = getVolumeDisplayTitle(item);
              const price = item.price > 0 ? formatMoney(item.price, editionCurrency(item)) : '';
              return (
                <li key={item.id} className="flex items-center gap-3 px-3 py-2 text-xs">
                  <CoverImage src={[item.vol_cover, item.manga_cover]} className="w-8 h-12 object-cover rounded border border-slate-800 shrink-0" fallback={MINI_COVER_FALLBACK} />
                  <div className="min-w-0 flex-1">
                    <Link to={`/manga/${item.manga_id}`} state={FROM_SHOPPING} className="font-semibold text-slate-100 hover:text-brand-300 break-words">
                      {item.manga_title} · {volume}
                    </Link>
                    {item.reason === 'setting' && (
                      <span
                        data-setting-tag
                        title={t('Ausgeblendet über Einstellungen → Einkaufsliste')}
                        className="ml-1.5 inline-block align-middle px-1.5 py-px rounded border border-slate-600/70 bg-slate-800/80 text-[10px] font-medium text-slate-300"
                      >
                        {t('Einstellung')}
                      </span>
                    )}
                    <span className="block text-slate-400 truncate">
                      {publisherLabel(item.effective_publisher)}{price ? ` · ${price}` : ''}
                    </span>
                  </div>
                  {canEditEntry(canEdit, item) && (
                    <button
                      type="button"
                      onClick={() => onRestore(item)}
                      disabled={busy || isOfflineMode}
                      aria-busy={busy || undefined}
                      aria-label={t('Doch kaufen: {title} {volume}', { title: item.manga_title, volume })}
                      title={isOfflineMode ? t('Nur online möglich') : t('Wieder auf die Einkaufsliste')}
                      className="hit-44 shrink-0 px-2.5 py-1.5 rounded-lg border border-emerald-500/40 text-emerald-300 hover:bg-emerald-700 hover:text-white font-semibold disabled:opacity-50 disabled:hover:bg-transparent flex items-center gap-1"
                    >
                      {busy && <RefreshCw className="w-3 h-3 animate-spin" aria-hidden="true" />}
                      {t('Doch kaufen')}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          {items.some((item) => item.reason === 'setting') && (
            <p className="text-xs text-slate-400 mt-2" data-setting-note>
              {t('„Doch kaufen“ holt eine einzelne Sonderausgabe zurück auf die Liste, auch wenn der Haken in den Einstellungen aus bleibt.')}
            </p>
          )}
        </>
      )}
    </section>
  );
}
