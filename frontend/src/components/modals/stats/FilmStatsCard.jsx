import { Disc3 } from 'lucide-react';
import { formatEuro, formatNumber } from '../../../utils/format';
import { MEDIA_FORMATS, formatName, BetaPill } from '../../films/filmLabels';
import { t } from '../../../i18n/index.js';

function Tile({ label, value }) {
  return (
    <div className="rounded-xl bg-slate-900/80 border border-slate-800 py-2">
      <dt className="text-[10px] text-slate-400 uppercase tracking-wider">{label}</dt>
      <dd className="text-lg font-bold text-white font-mono">{value}</dd>
    </div>
  );
}

/**
 * The collection of the module "Filme & Serien" in the statistics (`modules.films` of GET /api/stats, only while the
 * module is on and a copy exists): copies, titles, spent, lent out now, then the copies per format.
 */
export default function FilmStatsCard({ films }) {
  if (!films || !films.copies) return null;
  const formats = MEDIA_FORMATS.filter((f) => f !== 'other' || films.by_format?.other);
  return (
    <div id="stats-films" className="p-5 rounded-2xl bg-slate-950/70 border border-slate-800">
      <h3 className="text-xs uppercase font-bold text-slate-400 tracking-wider mb-4 flex items-center gap-2">
        <Disc3 className="w-4 h-4 text-sky-300" aria-hidden="true" /> {t('Filme & Serien: Sammlung')} <BetaPill />
      </h3>
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center mb-4">
        <Tile label={t('Exemplare')} value={formatNumber(films.copies)} />
        <Tile label={t('Titel')} value={formatNumber(films.titles)} />
        <Tile label={t('Ausgegeben')} value={formatEuro(films.spent, { empty: '0 €' })} />
        <Tile label={t('Verliehen')} value={formatNumber(films.lent)} />
      </dl>
      <dl className={`grid gap-2 text-center ${formats.length > 4 ? 'grid-cols-3 sm:grid-cols-5' : 'grid-cols-2 sm:grid-cols-4'}`} data-testid="stats-film-formats">
        {formats.map((f) => <Tile key={f} label={formatName(f)} value={formatNumber(films.by_format?.[f] || 0)} />)}
      </dl>
    </div>
  );
}
