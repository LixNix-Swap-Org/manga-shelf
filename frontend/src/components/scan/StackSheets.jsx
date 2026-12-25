// The small dialogs over the scan list: choices for the whole list, one entry, and the question before discarding.
import { useId, useState } from 'react';
import { X } from 'lucide-react';
import useDialogA11y from '../../hooks/useDialogA11y';
import { currencySymbol } from '../../utils/format';
import { editionLanguage } from '../../utils/editions';
import { foldText } from '../../utils/search';
import { FOR_ME, FOR_NOBODY } from '../../utils/volumeHelpers';
import { readPriceInput } from '../../utils/stackScan';
import { EntryCover, EntryNote, entryName } from './StackRows';
import { t, tn } from '../../i18n/index.js';

function Sheet({ title, onClose, children }) {
  const dialogRef = useDialogA11y(true, { onClose });
  const titleId = useId();
  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      tabIndex={-1}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key !== 'Escape') return;
        e.preventDefault();
        onClose();
      }}
      className="outline-none dialog-overlay z-[70] bg-black/70 animate-fade-in"
    >
      <div className="dialog-box glass-panel max-w-md rounded-2xl p-5 short:p-4 border border-slate-700/80 shadow-2xl space-y-4">
        <div className="flex items-start justify-between gap-3">
          <h2 id={titleId} className="text-lg font-bold text-white min-w-0 break-words">{title}</h2>
          <button type="button" onClick={onClose} aria-label={t('Schließen')} className="hit-44 text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-slate-800 transition-colors shrink-0">
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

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
    <Sheet title={t('Gilt für die ganze Liste')} onClose={onClose}>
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
      <button type="button" onClick={onClose} className="btn-primary w-full min-h-[44px] text-sm">{t('Übernehmen')}</button>
    </Sheet>
  );
}

/** Series and number by hand, for a barcode no catalogue knows or one that was taken for another volume. */
function ManualForm({ item, mangas, onResolve }) {
  const ids = useId();
  const { book = {}, matched_manga: matched } = item.entry.data || {};
  const [title, setTitle] = useState(matched?.title || item.title || '');
  const [number, setNumber] = useState(book.volume_number_known ? String(book.volume_number) : '');
  const [busy, setBusy] = useState(false);
  const named = mangas.filter((m) => m.format !== 'webtoon' && foldText(m.title) === foldText(title));
  // among several editions the one in the language of the ISBN
  const known = named.find((m) => book.language && editionLanguage(m) === book.language) || named[0];
  const submit = async (e) => {
    e.preventDefault();
    if (!title.trim() || !number.trim() || busy) return;
    setBusy(true);
    const manga = known || (matched && foldText(matched.title) === foldText(title) ? matched : null);
    await onResolve({ manga, title: title.trim(), number: number.trim() });
  };
  return (
    <form onSubmit={submit} className="space-y-3">
      {item.candidates?.length > 0 && (
        <Choices label={t('Welche Reihe ist es?')} options={item.candidates.map((c) => ({ value: c.title, text: c.title }))} value={title} onChange={setTitle} />
      )}
      <div>
        <label htmlFor={`${ids}-title`} className="block text-xs font-semibold text-slate-300 mb-1">{t('Reihe')}</label>
        <input id={`${ids}-title`} className="input-field" value={title} onChange={(e) => setTitle(e.target.value)} list={`${ids}-series`} maxLength={300} autoComplete="off" />
        <datalist id={`${ids}-series`}>{mangas.map((m) => <option key={m.id} value={m.title} />)}</datalist>
        {title.trim() && !known && <p className="mt-1 text-xs text-sky-300">{t('Diese Reihe hast du noch nicht. Sie wird beim Speichern mit angelegt.')}</p>}
      </div>
      <div>
        <label htmlFor={`${ids}-number`} className="block text-xs font-semibold text-slate-300 mb-1">{t('Bandnummer')}</label>
        <input id={`${ids}-number`} className="input-field" value={number} onChange={(e) => setNumber(e.target.value)} inputMode="decimal" maxLength={80} autoComplete="off" />
      </div>
      <p className="text-xs text-slate-400">{t('Die ISBN wird mitgespeichert, damit der Band beim nächsten Scan gefunden wird.')}</p>
      <button type="submit" disabled={busy || !title.trim() || !number.trim()} className="btn-primary w-full min-h-[44px] text-sm">{t('Übernehmen')}</button>
    </form>
  );
}

/** One entry: price, owner, a new series' title, a further copy, series and number by hand; "Aus der Liste nehmen". */
export function EntrySheet({ item, scan, mangas, ownerChoices, onClose }) {
  const ids = useId();
  const { entry } = item;
  const [price, setPrice] = useState(item.price === null ? '' : String(item.price).replace('.', ','));
  const [seriesTitle, setSeriesTitle] = useState(item.title);
  const [manual, setManual] = useState(['unknown', 'check'].includes(item.kind));
  const parsed = readPriceInput(price);
  const patch = (fields) => scan.patch(entry.isbn, fields);
  const done = (action) => () => {
    action();
    onClose();
  };
  const submit = (e) => {
    e.preventDefault();
    if (parsed === null || (item.kind === 'new' && !seriesTitle.trim())) return;
    // an untouched field keeps following the volume's own price
    const before = item.price === null ? '' : String(item.price);
    if (parsed !== before) patch({ price: parsed });
    patch({ error: undefined });
    if (item.kind === 'new' && seriesTitle.trim() !== item.title) scan.renameSeries(item.seriesKey, seriesTitle.trim());
    onClose();
  };
  return (
    <Sheet title={item.title ? entryName(item) : t('Welcher Band ist das?')} onClose={onClose}>
      <div className="flex items-center gap-3">
        <EntryCover item={item} className="w-14 h-20" />
        <div className="min-w-0 space-y-1">
          <EntryNote item={item} className="text-sm [&>span]:whitespace-normal" />
          <p className="text-xs text-slate-400">{t('ISBN {isbn}', { isbn: item.isbn })}</p>
          {item.elsewhere && <p className="text-xs text-amber-300">{item.elsewhere}</p>}
        </div>
      </div>

      {manual && (
        <ManualForm
          item={item}
          mangas={mangas}
          onResolve={async (value) => {
            await scan.resolve(entry.isbn, value);
            onClose();
          }}
        />
      )}

      {!manual && item.ready && (
        <form onSubmit={submit} className="space-y-3">
          {item.kind === 'new' && (
            <div>
              <label htmlFor={`${ids}-series`} className="block text-xs font-semibold text-slate-300 mb-1">{t('Name der neuen Reihe')}</label>
              <input id={`${ids}-series`} className="input-field" value={seriesTitle} onChange={(e) => setSeriesTitle(e.target.value)} maxLength={300} autoComplete="off" />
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
          <button type="submit" disabled={parsed === null} className="btn-primary w-full min-h-[44px] text-sm">{t('Übernehmen')}</button>
        </form>
      )}

      <div className="flex flex-col gap-2">
        {item.kind === 'mine' && !item.copy && (
          <button type="button" onClick={done(() => patch({ copy: true }))} className="btn-primary min-h-[44px] text-sm">{t('Als weiteres Exemplar eintragen')}</button>
        )}
        {item.kind === 'partner' && !item.ready && item.who !== FOR_NOBODY && (
          <button type="button" onClick={done(() => patch({ alsoMine: true }))} className="btn-primary min-h-[44px] text-sm">
            {item.who === FOR_ME ? t('Auch für mich eintragen') : t('Trotzdem eintragen')}
          </button>
        )}
        {item.kind === 'offline' && (
          <button type="button" onClick={done(() => scan.recheck())} className="btn-primary min-h-[44px] text-sm">{t('Erneut prüfen')}</button>
        )}
        {!manual && entry.state === 'done' && (
          <button type="button" onClick={() => setManual(true)} className="btn-secondary min-h-[44px] text-sm">{t('Es ist ein anderer Band')}</button>
        )}
        <button type="button" onClick={done(() => scan.remove(entry.isbn))} className="btn-secondary min-h-[44px] text-sm">{t('Aus der Liste nehmen')}</button>
      </div>
    </Sheet>
  );
}

export function DiscardSheet({ count, onDiscard, onClose }) {
  return (
    <Sheet title={tn('Liste mit {n} Band verwerfen?', 'Liste mit {n} Bänden verwerfen?', count)} onClose={onClose}>
      <p className="text-sm text-slate-300">{t('Davon wird nichts gespeichert. Deine Sammlung bleibt, wie sie ist.')}</p>
      <div className="flex flex-col gap-2">
        <button type="button" onClick={onDiscard} className="btn-danger min-h-[44px] text-sm">{t('Ja, verwerfen')}</button>
        <button type="button" onClick={onClose} className="btn-secondary min-h-[44px] text-sm">{t('Abbrechen')}</button>
      </div>
    </Sheet>
  );
}
