// The small dialogs over the scan list: choices for the whole list, one entry, and the question before discarding.
import { useId, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { currencySymbol } from '../../utils/format';
import { FOR_ME, FOR_NOBODY } from '../../utils/volumeHelpers';
import { openSiblings, readPriceInput, takenSeries } from '../../utils/stackScan';
import { EntryCover, EntryNote, entryName } from './StackRows';
import ScanSheet, { SheetFooter } from './ScanSheet';
import StackSeriesForm from './StackSeriesForm';
import { t, tn } from '../../i18n/index.js';

function Choices({ label, options, value, onChange }) {
  return (
    <div role="group" aria-label={label} className="space-y-1.5">
      <p className="text-xs font-semibold text-slate-300">{label}</p>
      <div className="flex flex-wrap gap-2">
        {options.map(({ value: choice, text }) => (
          <button
            key={String(choice)}
            type="button"
            aria-pressed={choice === value}
            onClick={() => onChange(choice)}
            className={`min-h-[44px] sm:min-h-[36px] px-3 rounded-xl text-sm border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${choice === value ? 'bg-indigo-600 border-indigo-500 text-white font-semibold' : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-500'}`}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

/** For whom, with or without today's date, and the shelf of new series; each choice applies at once. */
export function OptionsSheet({ options, setOptions, ownerChoices, shelves, onClose }) {
  const set = (fields) => setOptions((prev) => ({ ...prev, ...fields }));
  return (
    <ScanSheet title={t('Gilt für die ganze Liste')} onClose={onClose}>
      {ownerChoices.length > 0 && <Choices label={t('Für wen?')} options={ownerChoices} value={options.who} onChange={(who) => set({ who })} />}
      <div className="space-y-1.5">
        <Choices
          label={t('Kaufdatum')}
          options={[{ value: true, text: t('Heute') }, { value: false, text: t('Ohne Datum') }]}
          value={options.dated}
          onChange={(dated) => set({ dated })}
        />
        <p className="text-xs text-slate-400">{t('„Ohne Datum“ passt, wenn du Bände einscannst, die schon länger bei dir stehen. Sonst zählen alle als heute gekauft, auch im Budget und im Jahresrückblick.')}</p>
      </div>
      {shelves.length > 1 && (
        <Choices
          label={t('Regal für neue Reihen')}
          options={shelves.map((s) => ({ value: String(s.id), text: s.name }))}
          value={options.shelfId}
          onChange={(shelfId) => set({ shelfId })}
        />
      )}
      <SheetFooter>
        <button type="button" onClick={onClose} className="btn-primary w-full min-h-[48px] text-sm">{t('Übernehmen')}</button>
      </SheetFooter>
    </ScanSheet>
  );
}

/** What "Übernehmen" would do with series and number as chosen now. */
function Outcome({ icon: Icon, tone, text }) {
  return (
    <span className={`flex items-center gap-1.5 text-sm ${tone}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">{text}</span>
    </span>
  );
}

/** One entry: price, owner, a new series' title, a further copy, series and number by hand; "Aus der Liste nehmen". */
export function EntrySheet({ item, scan, mangas, readOnlySeries, shelf, ownerChoices, onClose }) {
  const ids = useId();
  const { entry } = item;
  const [price, setPrice] = useState(item.price === null ? '' : String(item.price).replace('.', ','));
  const [seriesTitle, setSeriesTitle] = useState(item.title);
  const [manual, setManual] = useState(['unknown', 'check'].includes(item.kind));
  const parsed = readPriceInput(price);
  const renamed = item.kind === 'new' && seriesTitle.trim() !== item.title;
  const taken = renamed ? takenSeries(mangas, seriesTitle, { shelfId: shelf?.id, language: entry.data?.book?.language }) : null;
  const blocked = parsed === null || Boolean(taken) || (item.kind === 'new' && !seriesTitle.trim());
  const patch = (fields) => scan.patch(entry.isbn, fields);
  const done = (action) => () => {
    action();
    onClose();
  };
  const submit = (e) => {
    e.preventDefault();
    if (blocked) return;
    // an untouched field keeps following the volume's own price
    const before = item.price === null ? '' : String(item.price);
    if (parsed !== before) patch({ price: parsed });
    patch({ error: undefined });
    if (renamed) scan.renameSeries(item.seriesKey, seriesTitle.trim());
    onClose();
  };
  // `outcome`: what the form for series and number would do now; without one, what the list says
  const head = (outcome) => (
    <div className="flex items-center gap-3">
      <EntryCover item={item} className="w-14 h-20" />
      <div className="min-w-0 space-y-1">
        <div role={manual ? 'status' : undefined}>
          {outcome
            ? <Outcome {...outcome} />
            : <EntryNote item={item} className="text-sm [&>span]:whitespace-normal" />}
        </div>
        <p className="text-xs text-slate-400">{t('ISBN {isbn}', { isbn: item.isbn })}</p>
        {item.elsewhere && <p className="text-xs text-amber-300">{item.elsewhere}</p>}
      </div>
    </div>
  );
  return (
    <ScanSheet title={item.title ? entryName(item) : t('Welcher Band ist das?')} onClose={onClose}>
      {manual ? (
        <StackSeriesForm
          item={item}
          mangas={mangas}
          readOnlySeries={readOnlySeries}
          shelf={shelf}
          siblings={openSiblings(scan.items, item)}
          head={head}
          onResolve={async (targets, answer) => {
            await scan.resolve(targets, answer);
            onClose();
          }}
        />
      ) : head(null)}

      {!manual && item.ready && (
        <form id={`${ids}-entry`} onSubmit={submit} className="space-y-3">
          {item.kind === 'new' && (
            <div>
              <label htmlFor={`${ids}-series`} className="block text-xs font-semibold text-slate-300 mb-1">{t('Name der neuen Reihe')}</label>
              <input id={`${ids}-series`} className="input-field" value={seriesTitle} onChange={(e) => setSeriesTitle(e.target.value)} maxLength={300} autoComplete="off" aria-invalid={taken ? true : undefined} aria-describedby={taken ? `${ids}-taken` : undefined} />
              {taken && <p id={`${ids}-taken`} role="alert" className="mt-1 text-xs text-amber-300">{t('„{title}“ hast du schon in deiner Sammlung.', { title: taken.title })}</p>}
            </div>
          )}
          <div>
            <label htmlFor={`${ids}-price`} className="block text-xs font-semibold text-slate-300 mb-1">{t('Bezahlter Preis ({currency})', { currency: currencySymbol(item.currency) })}</label>
            <input
              id={`${ids}-price`}
              className="input-field"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              inputMode="decimal"
              autoComplete="off"
              aria-invalid={parsed === null || undefined}
              aria-describedby={parsed === null ? `${ids}-price-error` : undefined}
            />
            {parsed === null && <p id={`${ids}-price-error`} role="alert" className="mt-1 text-xs text-red-400">{t('Ungültiger Preis')}</p>}
          </div>
          {ownerChoices.length > 0 && !item.copy && (
            <Choices label={t('Für wen?')} options={ownerChoices} value={item.who} onChange={(who) => patch({ who })} />
          )}
          <SheetFooter>
            <button type="submit" form={`${ids}-entry`} disabled={blocked} className="btn-primary w-full min-h-[48px] text-sm">{t('Übernehmen')}</button>
          </SheetFooter>
        </form>
      )}

      <div className="flex flex-col gap-2">
        {!manual && item.kind === 'mine' && !item.copy && (
          <button type="button" onClick={done(() => patch({ copy: true }))} className="btn-primary min-h-[44px] text-sm">{t('Als weiteres Exemplar eintragen')}</button>
        )}
        {!manual && item.kind === 'partner' && !item.ready && item.who !== FOR_NOBODY && (
          <button type="button" onClick={done(() => patch({ alsoMine: true }))} className="btn-primary min-h-[44px] text-sm">
            {item.who === FOR_ME ? t('Auch für mich eintragen') : t('Trotzdem eintragen')}
          </button>
        )}
        {item.kind === 'offline' && (
          <button type="button" onClick={done(() => scan.recheck())} className="btn-primary min-h-[44px] text-sm">{t('Erneut prüfen')}</button>
        )}
        {!manual && entry.state === 'done' && (
          <button type="button" onClick={() => setManual(true)} className="btn-secondary min-h-[44px] text-sm">{t('Reihe oder Band ändern')}</button>
        )}
        <button type="button" onClick={done(() => scan.takeOut(entry.isbn, item.number || item.title || t('ISBN {isbn}', { isbn: item.isbn })))} className="self-start mt-1 min-h-[44px] -ml-2 px-2 rounded-lg inline-flex items-center gap-2 text-sm font-medium text-red-300 hover:text-red-200 hover:bg-red-950/40">
          <Trash2 className="w-4 h-4" aria-hidden="true" /> {t('Aus der Liste nehmen')}
        </button>
      </div>
    </ScanSheet>
  );
}

export function DiscardSheet({ count, onDiscard, onClose }) {
  return (
    <ScanSheet title={tn('Liste mit {n} Band verwerfen?', 'Liste mit {n} Bänden verwerfen?', count)} onClose={onClose}>
      <p className="text-sm text-slate-300">{t('Davon wird nichts gespeichert. Deine Sammlung bleibt, wie sie ist.')}</p>
      <div className="flex flex-col gap-2">
        <button type="button" onClick={onDiscard} className="btn-danger min-h-[44px] text-sm">{t('Ja, verwerfen')}</button>
        <button type="button" onClick={onClose} className="btn-secondary min-h-[44px] text-sm">{t('Abbrechen')}</button>
      </div>
    </ScanSheet>
  );
}
