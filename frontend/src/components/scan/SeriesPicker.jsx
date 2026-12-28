// A series of the collection by typing: the field and up to four matches with cover and publisher under it.
import { useEffect, useId, useRef, useState } from 'react';
import { BookOpen, Check, ChevronRight } from 'lucide-react';
import CoverImage from '../common/CoverImage';
import { foldText } from '../../utils/search';
import { t } from '../../i18n/index.js';

const MAX_HITS = 4;

/** Series whose title or other title contains the text, those that start with it first. */
function seriesHits(mangas, text) {
  const key = foldText(text.trim());
  if (!key) return [];
  const rank = (m) => (foldText(m.title).startsWith(key) ? 0 : 1);
  return mangas
    .filter((m) => m.format !== 'webtoon' && [m.title, m.alt_title].some((name) => name && foldText(name).includes(key)))
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, MAX_HITS);
}

function SeriesRow({ manga, icon: Icon, tone }) {
  return (
    <span className="flex items-center gap-3 w-full min-w-0">
      <span className="w-7 h-10 rounded overflow-hidden bg-slate-950 border border-slate-800 shrink-0 flex items-center justify-center">
        <CoverImage src={manga.cover_image} alt="" className="w-full h-full object-cover" fallback={<BookOpen className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-slate-100 truncate">{manga.title}</span>
        {manga.publisher && <span className="block text-xs text-slate-400 truncate">{manga.publisher}</span>}
      </span>
      {Icon && <Icon className={`w-4 h-4 shrink-0 ${tone}`} aria-hidden="true" />}
    </span>
  );
}

/** `value`: the chosen series, typing on drops it again (`onPick(null)`); `arrows`: a tap goes to the series at once. */
export default function SeriesPicker({ mangas, value = null, onPick, arrows = false }) {
  const id = useId();
  const [text, setText] = useState(value?.title || '');
  const hits = value ? [] : seriesHits(mangas, text);
  // the tapped match is gone after the choice: the focus goes on to the chosen row, which also closes the phone keyboard
  const chosenRef = useRef(null);
  const picked = useRef(false);
  useEffect(() => {
    if (value && picked.current) chosenRef.current?.focus();
    picked.current = false;
  }, [value]);
  const nothing = Boolean(text.trim()) && !value && !hits.length;
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="sr-only">{t('Reihe in der Sammlung suchen')}</label>
      <input
        id={id}
        className="input-field"
        value={text}
        placeholder={t('Titel eintippen')}
        maxLength={300}
        autoComplete="off"
        onChange={(e) => {
          setText(e.target.value);
          if (value) onPick(null);
        }}
      />
      {value && <div ref={chosenRef} tabIndex={-1} className="px-2 py-1 rounded-lg outline-none"><SeriesRow manga={value} icon={Check} tone="text-emerald-300" /></div>}
      {hits.length > 0 && (
        <ul className="rounded-xl border border-slate-700 divide-y divide-slate-800 overflow-hidden">
          {hits.map((m) => (
            <li key={m.id}>
              <button
                type="button"
                onClick={() => {
                  picked.current = true;
                  setText(m.title);
                  onPick(m);
                }}
                className="w-full px-2 py-1.5 min-h-[48px] text-left bg-slate-900 hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-400"
              >
                <SeriesRow manga={m} icon={arrows ? ChevronRight : null} tone="text-slate-400" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <p role="status" className="text-xs text-slate-400">{nothing ? t('Keine Reihe mit diesem Titel in deiner Sammlung.') : ''}</p>
    </div>
  );
}
