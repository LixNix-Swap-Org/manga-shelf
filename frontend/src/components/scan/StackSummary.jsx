// The overview after "Fertig": everything that will be saved at a glance, open volumes first. Only its button saves.
import { FOR_ME } from '../../utils/volumeHelpers';
import { isOpenKind } from '../../utils/stackScan';
import { EntryCover, EntryRow, entryName } from './StackRows';
import { t, tn } from '../../i18n/index.js';

export default function StackSummary({ items, total, whoText, options, onOpen, onDiscard }) {
  const ready = items.filter((item) => item.ready);
  const open = items.filter((item) => !item.ready && isOpenKind(item));
  const pending = items.filter((item) => item.kind === 'pending');
  const skipped = items.filter((item) => !item.ready && !isOpenKind(item) && item.kind !== 'pending');
  const newSeries = [...new Map(ready.filter((item) => item.kind === 'new').map((item) => [item.seriesKey, item.title])).values()];
  const section = (title, list, tone = 'text-slate-300') => list.length > 0 && (
    <section className="space-y-2">
      <h3 className={`text-sm font-bold ${tone}`}>{title}</h3>
      <ul className="space-y-2">{list.map((item) => <EntryRow key={item.isbn} item={item} onOpen={onOpen} />)}</ul>
    </section>
  );
  return (
    <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 pb-4 space-y-5">
      <div>
        <h2 className="text-xl font-bold text-white">{ready.length ? tn('{n} Band bereit', '{n} Bände bereit', ready.length) : t('Noch nichts bereit')}</h2>
        <p className="mt-1 text-sm text-slate-300">
          {ready.length
            ? [total, options.who !== FOR_ME ? whoText : '', options.dated ? t('gekauft heute') : t('ohne Kaufdatum')].filter(Boolean).join(' · ')
            : t('Scanne weiter oder trage die offenen Bände ein.')}
        </p>
        <p className="mt-1 text-sm text-slate-400">{t('Noch ist nichts gespeichert.')}</p>
        {newSeries.length > 0 && <p className="mt-2 text-sm text-sky-300">{t('Neu angelegt werden: {series}', { series: newSeries.join(', ') })}</p>}
      </div>
      {section(t('Wird gesucht…'), pending)}
      {section(t('Noch offen, wird nicht gespeichert'), open, 'text-amber-300')}
      {ready.length > 0 && (
        <ul className="grid grid-cols-4 sm:grid-cols-6 lg:grid-cols-8 gap-3">
          {ready.map((item) => (
            <li key={item.isbn}>
              <button type="button" onClick={() => onOpen(item)} className="w-full text-left rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400">
                <EntryCover item={item} className="w-full aspect-[2/3]" />
                <span className="mt-1 block text-xs text-slate-200 line-clamp-2 break-words">{entryName(item)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {section(t('Wird übersprungen'), skipped)}
      <button type="button" onClick={onDiscard} className="btn-danger text-sm min-h-[44px]">{t('Liste verwerfen')}</button>
    </div>
  );
}
