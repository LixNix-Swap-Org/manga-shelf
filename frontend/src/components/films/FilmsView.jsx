import { lazy, Suspense } from 'react';
import { Disc3, Layers, List, Moon, Ticket } from 'lucide-react';
import AnimeView from '../dashboard/AnimeView';
import { t } from '../../i18n/index.js';
import FilmCollection from './FilmCollection';
import FranchisesPanel from './FranchisesPanel';
import TonightPanel from './TonightPanel';

const CinemaPanel = lazy(() => import('../cinema/CinemaPanel'));

export const FILM_TABS = ['liste', 'sammlung', 'franchises', 'heute', 'kino'];
// i18n
const TAB_LABELS = { liste: 'Liste', sammlung: 'Sammlung', franchises: 'Franchises', heute: 'Heute Abend', kino: 'Im Kino' };
const TAB_ICONS = { liste: List, sammlung: Disc3, franchises: Layers, heute: Moon, kino: Ticket };

const tabClass = (active) => `flex items-center gap-1.5 px-3 py-1.5 [@media(pointer:coarse)]:py-2.5 rounded-lg text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 transition-all ${
  active ? 'bg-gradient-to-r from-brand-800 to-brand-700 text-white shadow' : 'text-slate-400 hover:text-white'
}`;

/**
 * The tab of the module "Filme & Serien" (beta, wireframe board 1): Liste (the shared list of films and TV shows, the
 * grid of the anime tab), Sammlung (copies), Franchises, "Heute Abend" and, with the module "Kinoprogramm" (`cinema`), "Im
 * Kino". `tab` comes from ?tab=, `onTab` changes it.
 */
export default function FilmsView({ tab, onTab, listProps, entries, user, canEdit, onOpenTitle, onWatch, addCopyFor = null, onAddCopyDone, cinema = false }) {
  const tabs = FILM_TABS.filter((id) => id !== 'kino' || cinema);
  const current = tabs.includes(tab) ? tab : 'liste';
  return (
    <div data-testid="films-view">
      {/* the name stands in the switch above (MainViewSwitcher) and not again here */}
      <div className="mb-4">
        <div role="tablist" aria-label={t('Bereich von Filme & Serien')} className="inline-flex items-center gap-1 bg-slate-900/90 border border-slate-800 p-1 rounded-xl max-w-full overflow-x-auto">
          {tabs.map((id) => {
            const Icon = TAB_ICONS[id];
            return (
              <button key={id} id={`btn-films-${id}`} type="button" role="tab" aria-selected={current === id} onClick={() => onTab(id)} className={tabClass(current === id)}>
                <Icon className="w-4 h-4 hidden sm:block" aria-hidden="true" /> {t(TAB_LABELS[id])}
              </button>
            );
          })}
        </div>
      </div>
      {current === 'liste' && <AnimeView {...listProps} mode="films" />}
      {current === 'sammlung' && <FilmCollection titles={listProps.list} user={user} canEdit={canEdit} onOpenTitle={onOpenTitle} addFor={addCopyFor} onAddForDone={onAddCopyDone} />}
      {current === 'franchises' && <FranchisesPanel entries={entries} canEdit={canEdit} onOpenTitle={onOpenTitle} />}
      {current === 'heute' && <TonightPanel user={user} canEdit={canEdit} onOpenTitle={onOpenTitle} onWatch={onWatch} />}
      {current === 'kino' && <Suspense fallback={null}><CinemaPanel entries={entries} onOpenTitle={onOpenTitle} /></Suspense>}
    </div>
  );
}
