import { Link, useInRouterContext } from 'react-router-dom';
import { ChevronRight, Tv } from 'lucide-react';
import { displayTitle, kindLabel, progressText } from '../../utils/animeHelpers';
import { animeProgressLabel } from '../../utils/enumLabels';
import { formatName, BetaPill } from '../films/filmLabels';
import CoverImage from '../common/CoverImage';
import { formatCount } from '../../utils/format';
import { t } from '../../i18n/index.js';

/** The anime or films tab with the entry's dialog open. */
export const relatedPath = (item) => `/?${new URLSearchParams({ view: item.module === 'films' ? 'films' : 'anime', entry: String(item.id) })}`;

const statusText = (item) => {
  if (!item.my_status) return t('Nicht auf deiner Liste');
  const status = animeProgressLabel(item.my_status);
  return item.my_episodes > 0 && item.episodes > 1 ? `${status} · ${progressText(item.my_episodes, item.episodes)}` : status;
};

function Entry({ item }) {
  const inRouter = useInRouterContext();
  const formats = (item.copies || []).map(formatName).join(', ');
  const body = (
    <>
      <span className="w-10 h-14 shrink-0 rounded-lg overflow-hidden bg-slate-950 border border-slate-800 flex items-center justify-center">
        <CoverImage src={[item.cover_image]} alt="" className="w-full h-full object-cover" fallback={<Tv className="w-4 h-4 text-slate-400" aria-hidden="true" />} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-white truncate">{displayTitle(item)}</span>
        <span className="block text-[11px] text-slate-400 truncate">{[kindLabel(item.kind), item.season_year].filter(Boolean).join(' · ')}</span>
        <span className="block text-[11px] text-slate-300 truncate">{statusText(item)}</span>
        {formats && <span className="block text-[11px] text-emerald-300 truncate">{t('In der Sammlung: {formats}', { formats })}</span>}
      </span>
      {inRouter && <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />}
    </>
  );
  const box = 'flex items-center gap-3 min-w-0 rounded-2xl border border-slate-800 bg-slate-950/50 p-2.5';
  return inRouter
    ? <Link to={relatedPath(item)} className={`${box} hover:border-slate-600 transition-colors`}>{body}</Link>
    : <div className={box}>{body}</div>;
}

/** "Dazu gehört" on the page of a series (items of hooks/useRelatedEntries.js), as `strip` in its head or as the list in "Infos". */
export default function RelatedEntries({ items, strip = false, onShowInfo = null }) {
  return strip ? <RelatedStrip items={items} onShowInfo={onShowInfo} /> : <RelatedList items={items} />;
}

/** Tab "Infos": every entry of the series' work in the modules that are on. */
function RelatedList({ items }) {
  return (
    <div id="detail-related">
      <h2 className="text-xs uppercase font-bold text-slate-400 tracking-wider mb-2 flex items-center gap-2">{t('Dazu gehört')} <BetaPill /></h2>
      <ul className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5">
        {items.map((item) => <li key={`${item.module}-${item.id}`} className="min-w-0"><Entry item={item} /></li>)}
      </ul>
    </div>
  );
}

const STRIP = 2;

/** In the head of the series page: the first entries beside each other from md on, one line that opens "Infos" below. */
function RelatedStrip({ items, onShowInfo }) {
  const kinds = [...new Set(items.map((i) => kindLabel(i.kind)))].join(', ');
  return (
    <div id="detail-related-strip" className={onShowInfo ? 'mb-6' : 'hidden md:block mb-6'}>
      {onShowInfo && (
        <button type="button" onClick={onShowInfo} className="hit-44 md:hidden max-w-full inline-flex items-center gap-1.5 text-xs font-semibold text-brand-300 hover:text-brand-200">
          <Tv className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{t('Dazu gehört: {kinds}', { kinds })}</span>
          <ChevronRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        </button>
      )}
      <div className="hidden md:block">
        <p className="text-xs font-semibold text-slate-400 mb-2">{t('Dazu gehört')}</p>
        <ul className="grid grid-cols-1 lg:grid-cols-2 gap-2.5 max-w-3xl">
          {items.slice(0, STRIP).map((item) => <li key={`${item.module}-${item.id}`} className="min-w-0"><Entry item={item} /></li>)}
        </ul>
        {items.length > STRIP && onShowInfo && (
          <button type="button" onClick={onShowInfo} className="mt-1.5 text-xs font-semibold text-brand-300 hover:text-brand-200">
            {t('Alle {count} unter „Infos“', { count: formatCount(items.length, 'Eintrag', 'Einträge') })}
          </button>
        )}
      </div>
    </div>
  );
}
