import { useEffect } from 'react';
import { Library, ShoppingCart, Calendar, Tv, Clapperboard, GalleryHorizontalEnd, LayoutGrid, Dices } from 'lucide-react';
import { t, tc } from '../../i18n/index.js';
import { useIsNarrow } from '../common/BottomNav';
import { BetaPill } from '../films/filmLabels';

const tabClass = (active) => `flex items-center gap-1.5 sm:gap-2 px-1.5 min-[430px]:px-2.5 sm:px-4 py-2 [@media(pointer:coarse)]:py-3.5 rounded-xl text-[11px] min-[430px]:text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 transition-all ${
  active
    ? 'bg-gradient-to-r from-brand-800 to-brand-700 text-white shadow-lg shadow-brand-500/25'
    : 'text-slate-400 hover:text-white'
}`;

// the mode hint only next to the tabs (lg+); below it would squeeze them
const HINT_CLASS = 'hidden lg:flex min-w-0 items-center gap-2 text-xs text-slate-400';

/** Full label from sm on, a short one below; phones also drop the count pills (the bottom navigation shows them), so the
 * five tabs fit 360 px. The Anime-Radar tab keeps its full name on phones; the tab text shrinks below 430 px instead. */
const Label = ({ full, short }) => (
  <>
    <span className="hidden sm:inline">{full}</span>
    <span className="sm:hidden">{short}</span>
  </>
);

// "Filme & Serien", "Karten" and "Brettspiele" share the tab "Mehr" as soon as two of them are on: a sixth tab is all a
// tablet can hold
const MORE_VIEW_KEY = 'manga_shelf_more_view';
const MORE_VIEWS = ['films', 'cards', 'boardgames'];
const lastMoreView = (parts) => {
  let last = null;
  try { last = window.localStorage.getItem(MORE_VIEW_KEY); } catch (_) { /* private mode: the first part */ }
  return parts.includes(last) ? last : parts[0];
};
const morePartName = (view) => (view === 'films' ? t('Filme & Serien') : view === 'cards' ? tc('trading', 'Karten') : t('Brettspiele'));

const MORE_ICONS = { films: [Clapperboard, 'text-rose-300'], cards: [GalleryHorizontalEnd, 'text-sky-300'], boardgames: [Dices, 'text-teal-300'] };

/**
 * Tabs Sammlung / Einkaufsliste / Anime / Radar plus the mode hint next to them. Radar holds both calendars: the manga
 * releases (view `radar`) and the anime episodes (view `episodes`), switched by RadarKindSwitch. `onSelectView` is
 * Dashboard's setView (state, ?view= and the view's data in one place). `mangaCount` is null while the collection is not known.
 */
export default function MainViewSwitcher({
  activeMainView, onSelectView, mangaCount, animeCount = 0, filmCount = 0, shoppingData, radarData, showAnime = true, showFilms = false, showCards = false, showBoardgames = false
}) {
  const isRadar = activeMainView === 'radar' || activeMainView === 'episodes' || activeMainView === 'filmdates';
  const kinds = { showAnime, showFilms };
  const isMore = MORE_VIEWS.includes(activeMainView);
  const parts = MORE_VIEWS.filter((view) => ({ films: showFilms, cards: showCards, boardgames: showBoardgames })[view]);
  const shared = parts.length > 1;
  // "Mehr" opens the part used last
  useEffect(() => {
    if (!isMore) return;
    try { window.localStorage.setItem(MORE_VIEW_KEY, activeMainView); } catch (_) { /* private mode: the first part next time */ }
  }, [isMore, activeMainView]);
  // phones switch views in the bottom navigation (Anime: the header button), so the tabs would only repeat it
  // tablets: with the sixth tab the counts of Anime and "Filme & Serien" and the beta mark wait for lg, else Radar is cut
  const narrow = useIsNarrow();
  if (narrow) {
    if (isRadar) return <RadarKindSwitch activeMainView={activeMainView} onSelectView={onSelectView} top {...kinds} />;
    if (!isMore) return null;
    if (shared) return <MoreKindSwitch activeMainView={activeMainView} onSelectView={onSelectView} parts={parts} top />;
    // a single part has no switch, so its name stands here once
    const [Icon, tone] = MORE_ICONS[activeMainView];
    return (
      <p id="more-view-name" className="mb-4 flex items-center gap-2 text-sm font-semibold text-white">
        <Icon className={`w-4 h-4 ${tone}`} aria-hidden="true" /> {morePartName(activeMainView)} <BetaPill />
      </p>
    );
  }
  return (
    <>
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-3 mb-6">
        <nav aria-label={t('Hauptansicht')} className="flex items-center max-w-full shrink-0 overflow-x-auto overscroll-x-contain bg-slate-900/90 border border-slate-800 p-1 rounded-2xl shadow-inner">
          <button
            id="btn-nav-shelf"
            type="button"
            aria-current={activeMainView === 'shelf' ? 'page' : undefined}
            onClick={() => onSelectView('shelf')}
            className={tabClass(activeMainView === 'shelf')}
          >
            <Library className="w-4 h-4 hidden sm:block" aria-hidden="true" />
            <span>{mangaCount === null ? t('Sammlung') : t('Sammlung ({mangaCount})', { mangaCount })}</span>
          </button>
          <button
            id="btn-nav-shopping"
            type="button"
            aria-current={activeMainView === 'shopping' ? 'page' : undefined}
            onClick={() => onSelectView('shopping')}
            className={tabClass(activeMainView === 'shopping')}
          >
            <ShoppingCart className="w-4 h-4 text-emerald-400 hidden sm:block" aria-hidden="true" />
            {/* i18n-ignore: both props are translated */}
            <Label full={t('Einkaufsliste')} short={t('Einkauf')} />
            {shoppingData && shoppingData.total_missing > 0 && (
              <span className="bg-emerald-500/30 text-emerald-300 text-[11px] font-mono px-2 py-0.5 rounded-full font-bold hidden sm:inline">
                {shoppingData.total_missing}
              </span>
            )}
          </button>
          {showAnime && (
          <button
            id="btn-nav-anime"
            type="button"
            aria-current={activeMainView === 'anime' ? 'page' : undefined}
            onClick={() => onSelectView('anime')}
            className={tabClass(activeMainView === 'anime')}
          >
            <Tv className="w-4 h-4 text-fuchsia-400 hidden sm:block" aria-hidden="true" />
            <span>{t('Anime')}</span>
            {animeCount > 0 && (
              <span className={`bg-fuchsia-500/30 text-fuchsia-200 text-[11px] font-mono px-2 py-0.5 rounded-full font-bold hidden ${parts.length ? 'lg:inline' : 'sm:inline'}`}>
                {animeCount}
              </span>
            )}
          </button>
          )}
          {shared && (
            <button
              id="btn-nav-more"
              type="button"
              aria-current={isMore ? 'page' : undefined}
              onClick={() => onSelectView(isMore ? activeMainView : lastMoreView(parts))}
              className={tabClass(isMore)}
            >
              <LayoutGrid className="w-4 h-4 text-rose-300 hidden sm:block" aria-hidden="true" />
              <span>{t('Mehr')}</span>
              <BetaPill className="hidden lg:inline" />
            </button>
          )}
          {showCards && !shared && (
            <button
              id="btn-nav-cards"
              type="button"
              aria-current={activeMainView === 'cards' ? 'page' : undefined}
              onClick={() => onSelectView('cards')}
              className={tabClass(activeMainView === 'cards')}
            >
              <GalleryHorizontalEnd className="w-4 h-4 text-sky-300 hidden sm:block" aria-hidden="true" />
              <span>{tc('trading', 'Karten')}</span>
              <BetaPill className="hidden lg:inline" />
            </button>
          )}
          {showBoardgames && !shared && (
            <button
              id="btn-nav-boardgames"
              type="button"
              aria-current={activeMainView === 'boardgames' ? 'page' : undefined}
              onClick={() => onSelectView('boardgames')}
              className={tabClass(activeMainView === 'boardgames')}
            >
              <Dices className="w-4 h-4 text-teal-300 hidden sm:block" aria-hidden="true" />
              <span>{t('Brettspiele')}</span>
              <BetaPill className="hidden lg:inline" />
            </button>
          )}
          {showFilms && !shared && (
            <button
              id="btn-nav-films"
              type="button"
              aria-current={activeMainView === 'films' ? 'page' : undefined}
              onClick={() => onSelectView('films')}
              className={tabClass(activeMainView === 'films')}
            >
              <Clapperboard className="w-4 h-4 text-rose-300 hidden sm:block" aria-hidden="true" />
              {/* i18n-ignore: both props are translated */}
              <Label full={t('Filme & Serien')} short={t('Filme')} />
              {filmCount > 0 && (
                <span className="bg-rose-500/25 text-rose-100 text-[11px] font-mono px-2 py-0.5 rounded-full font-bold hidden lg:inline">
                  {filmCount}
                </span>
              )}
              <BetaPill className="hidden lg:inline" />
            </button>
          )}
          <button
            id="btn-nav-radar"
            type="button"
            aria-current={isRadar ? 'page' : undefined}
            onClick={() => onSelectView('radar')}
            className={tabClass(isRadar)}
          >
            <Calendar className="w-4 h-4 text-sky-400 hidden sm:block" aria-hidden="true" />
            <span>{t('Radar')}</span>
            {radarData && radarData.total_releases > 0 && (
              <span className="bg-sky-500/30 text-sky-300 text-[11px] font-mono px-2 py-0.5 rounded-full font-bold hidden sm:inline">
                {radarData.total_releases}
              </span>
            )}
          </button>
        </nav>

        {activeMainView === 'shopping' && (
          <div className={HINT_CLASS}>
            <span aria-hidden="true" className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
            <span>{t('Laden-Modus: Fehlende Bände abhaken & direkt einbuchen')}</span>
          </div>
        )}

        {activeMainView === 'anime' && (
          <div className={HINT_CLASS}>
            <span aria-hidden="true" className="w-2 h-2 rounded-full bg-fuchsia-400 animate-pulse"></span>
            <span>{t('Anime-Modus: Folgen zählen, Daten von AniList & MyAnimeList')}</span>
          </div>
        )}

        {activeMainView === 'episodes' && (
          <div className={HINT_CLASS}>
            <span aria-hidden="true" className="w-2 h-2 rounded-full bg-amber-400 animate-pulse"></span>
            <span>{t('Neue Folgen deiner Anime und ihre Manga-Reihen')}</span>
          </div>
        )}

        {activeMainView === 'radar' && (
          <div className={HINT_CLASS}>
            <span aria-hidden="true" className="w-2 h-2 rounded-full bg-sky-400 animate-pulse"></span>
            <span>{t('Kalender-Modus: Vorbestellungen & Neuerscheinungen im Blick')}</span>
          </div>
        )}
      </div>
      {isRadar && <RadarKindSwitch activeMainView={activeMainView} onSelectView={onSelectView} {...kinds} />}
      {shared && isMore && <MoreKindSwitch activeMainView={activeMainView} onSelectView={onSelectView} parts={parts} />}
    </>
  );
}

const kindClass = (active) => `px-3 py-1.5 [@media(pointer:coarse)]:py-2.5 rounded-lg text-xs sm:text-sm font-semibold transition-all ${
  active ? 'bg-gradient-to-r from-brand-800 to-brand-700 text-white shadow' : 'text-slate-400 hover:text-white'
}`;

/** The parts of the shared tab "Mehr" that are on. */
export function MoreKindSwitch({ activeMainView, onSelectView, parts, top = false }) {
  return (
    <div role="group" aria-label={t('Was „Mehr“ zeigt')} className={`${top ? 'mb-4' : '-mt-3 mb-6'} inline-flex flex-wrap items-center gap-1 bg-slate-900/90 border border-slate-800 p-1 rounded-xl`}>
      {parts.map((view) => (
        <button key={view} id={`btn-more-${view}`} type="button" aria-pressed={activeMainView === view} onClick={() => onSelectView(view)} className={kindClass(activeMainView === view)}>
          {morePartName(view)}
        </button>
      ))}
    </div>
  );
}

/**
 * Manga releases, anime episodes or film dates inside the Radar tab: the calendars that used to be tabs. Anime-Folgen
 * only while the module "Anime" is shown, Film-Termine only with "Filme & Serien".
 */
export function RadarKindSwitch({ activeMainView, onSelectView, top = false, showAnime = true, showFilms = false }) {
  if (!showAnime && !showFilms) return null;
  return (
    <div role="group" aria-label={t('Was der Radar zeigt')} className={`${top ? '-mt-4 mb-2.5 flex [&>*]:flex-auto [&>*]:px-1.5' : '-mt-3 mb-6 inline-flex'} items-center gap-1 bg-slate-900/90 border border-slate-800 p-1 rounded-xl`}>
      <button id="btn-radar-manga" type="button" aria-pressed={activeMainView === 'radar'} onClick={() => onSelectView('radar')} className={kindClass(activeMainView === 'radar')}>
        {t('Manga-Termine')}
      </button>
      {showAnime && (
        <button id="btn-radar-anime" type="button" aria-pressed={activeMainView === 'episodes'} onClick={() => onSelectView('episodes')} className={kindClass(activeMainView === 'episodes')}>
          {t('Anime-Folgen')}
        </button>
      )}
      {showFilms && (
        <button id="btn-radar-films" type="button" aria-pressed={activeMainView === 'filmdates'} onClick={() => onSelectView('filmdates')} className={kindClass(activeMainView === 'filmdates')}>
          {t('Film-Termine')}
        </button>
      )}
    </div>
  );
}
