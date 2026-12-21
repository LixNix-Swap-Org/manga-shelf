import { Clapperboard, Disc3, Layers, List, Moon } from 'lucide-react';
import AnimeView from '../dashboard/AnimeView';
import { t } from '../../i18n/index.js';
import { BetaPill } from './filmLabels';
import FilmCollection from './FilmCollection';
import FranchisesPanel from './FranchisesPanel';
import TonightPanel from './TonightPanel';

export const FILM_TABS = ['liste', 'sammlung', 'franchises', 'heute'];
// i18n
const TAB_LABELS = { liste: 'Liste', sammlung: 'Sammlung', franchises: 'Franchises', heute: 'Heute Abend' };
const TAB_ICONS = { liste: List, sammlung: Disc3, franchises: Layers, heute: Moon };

const tabClass = (active) => `flex items-center gap-1.5 px-3 py-1.5 [@media(pointer:coarse)]:py-2.5 rounded-lg text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 transition-all ${
  active ? 'bg-gradient-to-r from-brand-800 to-brand-700 text-white shadow' : 'text-slate-400 hover:text-white'
}`;

/**
 * The tab of the module "Filme & Serien" (beta, wireframe board 1): Liste (the shared list of films and TV shows, the
 * grid of the anime tab), Sammlung (copies), Franchises and "Heute Abend". `tab` comes from ?filme=, `onTab` changes it.
 */
export default function FilmsView({ tab, onTab, listProps, entries, user, canEdit, onOpenTitle, onWatch, addCopyFor = null, onAddCopyDone }) {
  const current = FILM_TABS.includes(tab) ? tab : 'liste';
  return (
    <div data-testid="films-view">
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <p className="text-xs text-slate-400 flex items-center gap-1.5 mr-1"><Clapperboard className="w-4 h-4 text-rose-300" aria-hidden="true" /> {t('Filme & Serien')} <BetaPill /></p>
        <div role="tablist" aria-label={t('Bereich von Filme & Serien')} className="inline-flex items-center gap-1 bg-slate-900/90 border border-slate-800 p-1 rounded-xl max-w-full overflow-x-auto">
          {FILM_TABS.map((id) => {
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
    </div>
  );
}
