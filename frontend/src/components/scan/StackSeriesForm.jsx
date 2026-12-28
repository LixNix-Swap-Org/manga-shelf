// Series and number of one entry by hand: for a barcode no catalogue knows, a book that may belong to a series, or one the
// scan put into the wrong series.
import { useId, useState } from 'react';
import { BookOpen, Check, CircleQuestionMark, TriangleExclamationPoint } from 'lucide-react';
import CoverImage from '../common/CoverImage';
import { formatList } from '../../utils/format';
import { editionLanguage } from '../../utils/editions';
import { catalogTitle, freeSeriesNames, seriesChoices, seriesNamed, takenSeries } from '../../utils/stackScan';
import SeriesPicker from './SeriesPicker';
import { SheetFooter } from './ScanSheet';
import { t, tn } from '../../i18n/index.js';

const NEW = 'new';
const OTHER = 'other';
const MAX_NAMED = 3; // further volumes named one by one, more are only counted

/** One way to go on, as a radio card; what belongs to it (`children`) stands inside while it is chosen. */
function ChoiceCard({ name, active, onChoose, cover, title, note, autoFocus, children }) {
  const id = useId();
  return (
    <div className={`rounded-xl border transition-colors ${active ? 'border-brand-500/60 bg-brand-500/10' : 'border-slate-800 bg-slate-950/50 hover:border-slate-600'}`}>
      <label htmlFor={id} className="flex items-center gap-3 min-h-[48px] px-3 py-2 cursor-pointer">
        <input id={id} type="radio" name={name} checked={active} onChange={onChoose} data-autofocus={autoFocus || undefined} className="h-5 w-5 shrink-0 accent-brand-500" />
        {cover !== undefined && (
          <span className="w-8 h-11 rounded-md overflow-hidden bg-slate-950 border border-slate-800 shrink-0 flex items-center justify-center">
            <CoverImage src={cover} alt="" className="w-full h-full object-cover" fallback={<BookOpen className="w-4 h-4 text-slate-400" aria-hidden="true" />} />
          </span>
        )}
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-slate-100 break-words">{title}</span>
          {note && <span className="block text-xs text-slate-400 line-clamp-2 break-words">{note}</span>}
        </span>
      </label>
      {active && children && <div className="px-3 pb-3 space-y-2">{children}</div>}
    </div>
  );
}

/** The name of the new series; when it is taken (`clash`), why that does not work and names that are free. */
function NewSeriesName({ id, title, setTitle, clash, names }) {
  return (
    <>
      <label htmlFor={id} className="block text-xs font-semibold text-slate-300">{t('Name der neuen Reihe')}</label>
      <input
        id={id}
        className={`input-field ${clash ? '!border-amber-400/70' : ''}`}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        maxLength={300}
        autoComplete="off"
        aria-invalid={clash ? true : undefined}
        aria-describedby={clash ? `${id}-clash` : undefined}
      />
      {clash && (
        <div className="space-y-2">
          <p id={`${id}-clash`} role="alert" className="flex items-start gap-1.5 text-sm text-amber-300">
            <TriangleExclamationPoint className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            <span>{t('„{title}“ hast du schon in deiner Sammlung.', { title: clash.title })}{names.length > 0 && ` ${t('Wie wäre es mit:')}`}</span>
          </p>
          {names.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {names.map((name) => (
                <button key={name} type="button" onClick={() => setTitle(name)} className="min-h-[44px] px-4 rounded-full border border-brand-400/60 bg-brand-500/15 hover:bg-brand-500/25 text-sm font-semibold text-sky-200 text-left">{name}</button>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );
}

const siblingText = (siblings) => (siblings.length > MAX_NAMED
  ? tn('Auch für {n} anderen Band dieser Reihe übernehmen', 'Auch für die {n} anderen Bände dieser Reihe übernehmen', siblings.length)
  : t('Auch für {volumes} dieser Reihe übernehmen', { volumes: formatList(siblings.map((x) => x.number)) }));

/**
 * `siblings`: open entries of the same book series, one answer may count for all of them. `head(outcome)` renders what
 * stands above: `outcome` ({ icon, tone, text } or null) says what "Übernehmen" would do now, not what the scan had
 * guessed. `onResolve(targets, answer)` as `resolve` of useStackScan.js takes them.
 */
export default function StackSeriesForm({ item, mangas, readOnlySeries, shelf, siblings, onResolve, head }) {
  const id = useId();
  const { book = {}, matched_manga: matched } = item.entry.data || {};
  const catalogName = catalogTitle(item.entry) || item.title;
  // a new series the scan or a person decided on; blocked: nothing can be added to the series that was found
  const startsNew = item.kind === 'blocked' || (!matched && !['check', 'unknown'].includes(item.kind));
  const listed = item.kind === 'blocked' ? [] : seriesChoices(item.entry.data);
  const options = listed.map((c) => ({ ...c, ...mangas.find((m) => m.id === c.id) }));
  const asCards = item.kind !== 'unknown' && (options.length > 0 || startsNew);
  const matchedListed = Boolean(matched) && options.some((o) => o.id === matched.id);

  const [pick, setPick] = useState(startsNew ? NEW : matchedListed ? matched.id : matched ? OTHER : null);
  const [title, setTitle] = useState(item.kind === 'blocked' ? catalogName : item.title);
  const [other, setOther] = useState(matched && !matchedListed && !startsNew ? matched : null);
  const [number, setNumber] = useState(book.volume_number_known ? String(book.volume_number) : '');
  const [all, setAll] = useState(true);
  const [busy, setBusy] = useState(false);
  const choose = (value) => {
    if (value === NEW && pick !== NEW) setTitle(catalogName);
    setPick(value);
  };

  const named = seriesNamed(mangas, title);
  // among several editions the one in the language of the ISBN
  const known = (book.language && named.find((m) => editionLanguage(m) === book.language)) || named[0] || null;
  const clash = asCards && pick === NEW ? takenSeries(mangas, title, { shelfId: shelf?.id, language: book.language }) : null;
  const chosen = pick === OTHER ? other : options.find((o) => o.id === pick) || null;
  const manga = asCards ? chosen : known;
  const open = asCards && !manga && pick !== NEW;

  let missing = '';
  if (open) missing = pick === OTHER ? t('Such oben die Reihe aus deiner Sammlung aus.') : t('Wähle oben aus, zu welcher Reihe der Band gehört.');
  else if (clash) missing = t('Gib der neuen Reihe erst einen anderen Namen.');
  else if (!manga && !title.trim()) missing = t('Der Name der Reihe fehlt.');
  else if (!number.trim()) missing = t('Bandnummer fehlt');

  let outcome = null;
  if (asCards && !open) {
    if (clash) outcome = { tone: 'text-amber-300', icon: TriangleExclamationPoint, text: t('Name schon vergeben') };
    else if (missing) outcome = { tone: 'text-amber-300', icon: CircleQuestionMark, text: missing };
    else if (manga) outcome = { tone: 'text-emerald-300', icon: Check, text: t('Kommt zu „{title}“', { title: manga.title }) };
    else outcome = { tone: 'text-sky-300', icon: BookOpen, text: t('Neue Reihe, wird mit angelegt') };
  }

  const submit = async (e) => {
    e.preventDefault();
    if (missing || busy) return;
    setBusy(true);
    const targets = [item, ...(all ? siblings : [])].map((x) => ({ isbn: x.isbn, number: x === item ? number.trim() : String(x.entry.data.book.volume_number) }));
    await onResolve(targets, { manga, title: manga ? manga.title : title.trim(), single: (siblings.length > 0 && !all) || undefined });
  };
  const card = (value) => ({ name: `${id}-pick`, active: pick === value, onChoose: () => choose(value) });
  return (
    <>
      {head(outcome)}
      <form id={`${id}-form`} onSubmit={submit} className="space-y-4">
        {asCards ? (
          <fieldset className="space-y-2">
            <legend className="text-xs font-semibold text-slate-300 mb-2">{t('Welche Reihe ist es?')}</legend>
            {options.map((o, i) => (
              <ChoiceCard key={o.id} {...card(o.id)} cover={o.cover_image || null} title={o.title} note={[o.publisher, t('in deiner Sammlung')].filter(Boolean).join(' · ')} autoFocus={pick ? pick === o.id : i === 0} />
            ))}
            <ChoiceCard {...card(NEW)} title={t('Neue Reihe anlegen')} note={pick === NEW ? '' : catalogName} autoFocus={pick === NEW}>
              <NewSeriesName id={`${id}-title`} title={title} setTitle={setTitle} clash={clash} names={clash ? freeSeriesNames(title.trim(), clash, book) : []} />
            </ChoiceCard>
            <ChoiceCard {...card(OTHER)} title={t('Andere Reihe aus der Sammlung')} autoFocus={pick === OTHER}>
              <SeriesPicker mangas={readOnlySeries?.size ? mangas.filter((m) => !readOnlySeries.has(m.id)) : mangas} value={other} onPick={setOther} />
            </ChoiceCard>
          </fieldset>
        ) : (
          <div>
            <label htmlFor={`${id}-title`} className="block text-xs font-semibold text-slate-300 mb-1">{t('Reihe')}</label>
            <input id={`${id}-title`} className="input-field" value={title} onChange={(e) => setTitle(e.target.value)} list={`${id}-series`} maxLength={300} autoComplete="off" />
            <datalist id={`${id}-series`}>{mangas.map((m) => <option key={m.id} value={m.title} />)}</datalist>
            {title.trim() && !known && <p className="mt-1 text-xs text-sky-300">{t('Diese Reihe hast du noch nicht. Sie wird beim Speichern mit angelegt.')}</p>}
          </div>
        )}
        <div className={asCards ? 'flex items-center justify-between gap-3' : ''}>
          <label htmlFor={`${id}-number`} className={`block text-xs font-semibold text-slate-300 ${asCards ? '' : 'mb-1'}`}>{t('Bandnummer')}</label>
          <input id={`${id}-number`} className={`input-field ${asCards ? 'max-w-[9rem]' : ''}`} value={number} onChange={(e) => setNumber(e.target.value)} inputMode="decimal" maxLength={80} autoComplete="off" />
        </div>
        {!asCards && <p className="text-xs text-slate-400">{t('Die ISBN wird mitgespeichert, damit der Band beim nächsten Scan gefunden wird.')}</p>}
      </form>
      <SheetFooter>
        <div className="space-y-2">
          {siblings.length > 0 && (
            <label className="flex group-data-[typing]:hidden items-center gap-3 min-h-[44px] text-sm text-slate-200 cursor-pointer">
              <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} className="w-5 h-5 shrink-0 accent-brand-500" />
              <span>{siblingText(siblings)}</span>
            </label>
          )}
          {missing && <p className="text-xs font-medium text-amber-300">{missing}</p>}
          <button type="submit" form={`${id}-form`} disabled={busy || Boolean(missing)} className="btn-primary w-full min-h-[48px] text-sm">{t('Übernehmen')}</button>
        </div>
      </SheetFooter>
    </>
  );
}
