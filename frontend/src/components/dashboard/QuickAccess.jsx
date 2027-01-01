import { useLayoutEffect, useState } from 'react';
import { BookOpen, ChevronRight, Globe, SearchX, Tv } from 'lucide-react';
import CoverImage from '../common/CoverImage';
import { t, tn } from '../../i18n/index.js';
import { seriesSearch } from '../../utils/collectionHelpers';
import { prepareQuery } from '../../utils/search';
import { displayTitle, kindLabel, kindOf } from '../../utils/animeHelpers';
import { animeProgressLabel } from '../../utils/enumLabels';
import { animeSearchHits, ANIME_HIT_LIMIT } from './AnimeSearchHits';
import { langFor } from '../common/lang';

export const QUICK_SERIES_LIMIT = 6;
const COVER = 'w-[30px] h-[43px] rounded shrink-0';
export const QUICK_LISTBOX_ID = 'quick-access-list';
export const quickOptionId = (index) => `quick-access-option-${index}`;

const norm = (value) => String(value ?? '').toLocaleLowerCase();

/**
 * The series of the quick access for a query: the same search as the collection filter (accents, umlauts, word order
 * and one typo tolerated), title hits first, so the panel never says "Keine Treffer" while the filter finds the series.
 * A query without letters or digits (an emoji) falls back to plain text containment of title, alternative title, author.
 */
function quickSeries(mangas, query) {
  const prepared = prepareQuery(query);
  if (!prepared) {
    const q = norm(query).trim();
    return mangas.filter((m) => [m.title, m.alt_title, m.author].some((v) => norm(v).includes(q)));
  }
  const ranked = [];
  mangas.forEach((m, i) => {
    const rank = seriesSearch.rank(m, prepared);
    if (rank !== null) ranked.push({ m, rank, i });
  });
  return ranked.sort((a, b) => a.rank - b.rank || a.i - b.i).map((r) => r.m);
}

// my status of an anime hit: the colours of the anime tab
// i18n-ignore: stored status values
const PROGRESS_TONE = { Gesehen: 'text-emerald-300', Schaue: 'text-sky-300' };

const animeItem = (anime) => {
  const status = anime.my_progress?.status || null;
  return {
    key: `anime-${anime.id}`,
    kind: 'anime',
    label: displayTitle(anime),
    sub: [kindLabel(kindOf(anime)), anime.season_year].filter(Boolean).join(' · '),
    hint: status ? animeProgressLabel(status) : '',
    tone: PROGRESS_TONE[status] || 'text-slate-400',
    anime
  };
};

/**
 * The entries of the quick access for a query: series (see quickSeries; without a query the recently opened ones), up to
 * ANIME_HIT_LIMIT entries of the own anime list (`animeList`; `onAllAnime` adds "Alle im Anime-Tab" when there are more)
 * and the actions whose label or hint contains it (one with `needsSeries` only when a series matches). Returns
 * { sections, items } where items is the flat list in display order, each { key, kind: 'series' | 'anime' | 'action', label, sub?, hint, manga?, anime?, run? }.
 */
export function quickAccessEntries({ query = '', mangas = [], recentIds = [], actions = [], animeList = null, onAllAnime = null }) {
  const q = norm(query).trim();
  let series;
  let seriesTitle;
  if (q) {
    seriesTitle = t('Reihen');
    series = quickSeries(mangas, query).slice(0, QUICK_SERIES_LIMIT);
  } else {
    seriesTitle = t('Zuletzt geöffnet');
    const byId = new Map(mangas.map((m) => [m.id, m]));
    series = recentIds.map((id) => byId.get(id)).filter(Boolean);
  }
  const seriesItems = series.map((m) => ({
    key: `series-${m.id}`,
    kind: 'series',
    label: m.title || t('Ohne Titel'),
    sub: m.author || m.publisher || '',
    hint: '',
    manga: m
  }));
  const animeHits = q ? animeSearchHits(animeList, query) : [];
  const animeItems = animeHits.slice(0, ANIME_HIT_LIMIT).map(animeItem);
  if (animeHits.length > ANIME_HIT_LIMIT && onAllAnime) {
    animeItems.push({ key: 'anime-all', kind: 'action', label: t('Alle im Anime-Tab'), hint: tn('{n} Treffer', '{n} Treffer', animeHits.length), run: onAllAnime });
  }
  const actionItems = actions
    .filter((a) => (!q || norm(a.label).includes(q) || norm(a.hint).includes(q)) && (!a.needsSeries || series.length > 0))
    .map((a) => ({ key: `action-${a.id}`, kind: 'action', label: a.label, hint: a.hint || '', run: a.run }));
  const sections = [];
  if (seriesItems.length) sections.push({ id: 'series', title: seriesTitle, items: seriesItems });
  if (animeItems.length) sections.push({ id: 'anime', title: t('In deiner Anime-Liste'), items: animeItems });
  if (actionItems.length) sections.push({ id: 'actions', title: t('Aktionen'), items: actionItems });
  return { sections, items: sections.flatMap((section) => section.items) };
}

/**
 * Top of the phone panel when the header scrolls with the page (short: screens, e.g. the phone app with the keyboard
 * open): right below the search field, so the panel never covers what is typed. null while the header is sticky, then
 * the panel starts below it (--sticky-header-h).
 */
function useTopBelowField(narrow, anchorRef) {
  const [top, setTop] = useState(null);
  useLayoutEffect(() => {
    if (!narrow) return undefined;
    const update = () => {
      const headerHeight = parseFloat(window.getComputedStyle(document.documentElement).getPropertyValue('--sticky-header-h'));
      const field = anchorRef?.current?.parentElement;
      setTop(headerHeight > 0 || !field ? null : Math.max(0, Math.ceil(field.getBoundingClientRect().bottom) + 4));
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, { passive: true });
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update);
    };
  }, [narrow, anchorRef]);
  return top;
}

/**
 * The panel of the quick access below the header search: a listbox the search field controls (combobox). On phones
 * it covers the screen below the header and has a "Schließen" button. Entries are chosen with a click or, from the
 * search field, with the arrow keys and Enter; a pointer press does not move the focus out of the search field.
 * `showAll` ({ count, onShow? }) adds a button on phones that closes the panel and shows the filtered collection below it
 * (`onShow` also switches to the collection when the panel was opened on another view).
 * `anchorRef` is the search field; on short screens the phone panel starts below it. `online` ({ section, query,
 * onSearchOnline }) adds the online hits below the listbox (`section`, already rendered), or with the globe off a button
 * that searches online once for `query`. `query` is what is typed, `animeSearched` whether the anime list was searched
 * too: only then the panel says that nothing matches anywhere.
 */
export default function QuickAccessPanel({
  sections, activeIndex, onChoose, onHover, onClose, narrow, showAll = null, anchorRef = null, online = null, query = '', animeSearched = false
}) {
  let index = -1;
  const has = (id) => sections.some((section) => section.id === id);
  const onlyAnime = has('anime') && !has('series');
  const top = useTopBelowField(narrow, anchorRef);
  const frame = narrow
    ? 'fixed inset-x-0 bottom-0 top-[var(--sticky-header-h,64px)] z-50 bg-slate-950 overflow-y-auto overscroll-contain'
    : 'absolute left-0 right-0 top-full mt-2 z-50 max-h-[70vh] overflow-y-auto rounded-2xl border border-slate-700/80 bg-slate-900 shadow-2xl';
  return (
    <div id="quick-access" className={frame} style={top === null ? undefined : { top }} onMouseDown={(e) => e.preventDefault()}>
      {narrow && (
        <div className="flex justify-end px-4 pt-2">
          <button type="button" id="btn-quick-access-close" onClick={onClose} className="min-h-[44px] px-2 text-sm font-semibold text-sky-400">
            {t('Schließen')}
          </button>
        </div>
      )}
      {/* phones: right under "Schließen", so the way to the full list never needs scrolling */}
      {narrow && showAll && showAll.count > 0 && (
        <div className="px-4 pt-1 pb-2">
          <button
            type="button"
            id="btn-quick-access-show-all"
            onClick={showAll.onShow || onClose}
            className="w-full min-h-[48px] rounded-xl border border-sky-700/60 bg-sky-950/60 text-sky-300 text-sm font-semibold hover:bg-sky-900/60"
          >
            {tn('Den Treffer in der Sammlung zeigen', 'Alle {n} Treffer in der Sammlung zeigen', showAll.count)}
          </button>
        </div>
      )}
      <div id={QUICK_LISTBOX_ID} role="listbox" aria-label={t('Schnellzugriff')} className="py-2">
        {sections.length === 0 && (animeSearched && query && !online?.section ? (
          <div id="quick-access-nothing" className="px-8 pt-6 pb-4 text-center">
            <SearchX className="w-8 h-8 mx-auto mb-3 text-slate-400" aria-hidden="true" />
            <p className="text-[15px] font-bold text-white break-words">{t('Keine Treffer für „{q}“', { q: query })}</p>
            <p className="mt-1.5 text-sm text-slate-400">{t('Weder in deiner Sammlung noch in deiner Anime-Liste.')}</p>
          </div>
        ) : (
          <p className="px-4 py-3 text-sm text-slate-400">{animeSearched ? t('Weder in deiner Sammlung noch in deiner Anime-Liste.') : t('Keine Treffer in deiner Sammlung.')}</p>
        ))}
        {sections.map((section) => (
          <div key={section.id} role="group" aria-labelledby={`quick-access-${section.id}`}>
            <div id={`quick-access-${section.id}`} className="px-4 pt-2 pb-1 text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              {section.id === 'anime' && <Tv className="w-3.5 h-3.5 text-fuchsia-400" aria-hidden="true" />}
              {section.title}
            </div>
            {section.items.map((item) => {
              index += 1;
              const i = index;
              const active = i === activeIndex;
              return (
                <div
                  key={item.key}
                  id={quickOptionId(i)}
                  role="option"
                  aria-selected={active}
                  onClick={() => onChoose(item)}
                  onMouseMove={() => onHover(i)}
                  className={`flex items-center gap-3 px-4 min-h-[44px] py-1.5 cursor-pointer text-sm ${active ? 'bg-brand-600/25 text-white' : 'text-slate-200 hover:bg-slate-800/70'}`}
                >
                  {item.kind !== 'action' ? (
                    <CoverImage
                      src={(item.manga || item.anime).cover_image}
                      className={`${COVER} object-cover`}
                      fallback={<span className={`${COVER} bg-slate-800 flex items-center justify-center text-slate-400`}>{item.anime ? <Tv className="w-3.5 h-3.5" aria-hidden="true" /> : <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />}</span>}
                    />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-brand-300 shrink-0" aria-hidden="true" />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium" lang={item.anime ? langFor(item.label) || undefined : undefined}>{item.label}{/* i18n-ignore: translated where the entry is made */}</span>
                    {item.sub && <span className="block truncate text-xs text-slate-400">{item.sub}{/* i18n-ignore: translated where the entry is made */}</span>}
                  </span>
                  {item.hint && <span className={`text-xs truncate max-w-[45%] ${item.anime ? `font-semibold ${item.tone}` : 'text-slate-400'}`}>{item.hint}{/* i18n-ignore: translated where the entry is made */}</span>}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      {onlyAnime && query && (
        <p id="quick-access-no-manga" className="mx-4 pt-3 pb-2.5 border-t border-slate-800 text-sm text-slate-400 break-words">{t('Als Manga hast du „{q}“ noch nicht in der Sammlung.', { q: query })}</p>
      )}
      {online?.section}
      {online && !online.section && online.onSearchOnline && (
        <div className="px-4 pb-3">
          <button
            type="button"
            id="btn-quick-access-search-online"
            onClick={online.onSearchOnline}
            className="w-full min-h-[48px] px-3 rounded-xl border border-sky-700/60 bg-sky-950/60 text-sky-300 text-sm font-semibold hover:bg-sky-900/60 flex items-center justify-center gap-2"
          >
            <Globe className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 truncate">{t('Online nach „{q}“ suchen', { q: online.query })}</span>
          </button>
        </div>
      )}
      {!narrow && (
        <div className="border-t border-slate-800 px-4 py-2 text-[11px] text-slate-400">{t('↑↓ wählen · Enter öffnen · Esc schließen')}</div>
      )}
    </div>
  );
}
