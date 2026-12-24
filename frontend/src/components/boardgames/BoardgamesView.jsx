import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Dices, Plus, Search, Trophy } from 'lucide-react';
import api from '../../utils/api';
import { afterDialogEntriesDropped } from '../../hooks/useDialogA11y';
import { useIsNarrow } from '../common/BottomNav';
import { t, tn } from '../../i18n/index.js';
import ShelfPersonChip from '../dashboard/ShelfPersonChip';
import { chip } from '../cards/CardSetView';
import GameCard from './GameCard';
import GameDialog from './GameDialog';
import GamePage from './GamePage';
import LendGameDialog from './LendGameDialog';
import PlayDialog from './PlayDialog';
import { TonightBar, TonightPage, TonightResults } from './Tonight';
import { drawGame, GAME_FILTERS, isLongAgo, namedGuests, playerKey, suggestGames } from './gameHelpers';

const GRID = 'grid gap-3 sm:gap-4 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4';
const fold = (text) => String(text || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

/**
 * The tab of the module "Brettspiele" (beta): the list with search and "Was spielen wir heute?" (wireframe board 1, on phones
 * its own page behind ?tonight=1), the open game in ?game= so Back leaves it, and the dialogs for games, plays and lending.
 */
export default function BoardgamesView({ user, canEdit, offline = false, refreshKey = 0 }) {
  const location = useLocation();
  const navigate = useNavigate();
  const narrow = useIsNarrow();
  const params = new URLSearchParams(location.search);
  const openId = /^\d+$/.test(params.get('game') || '') ? Number(params.get('game')) : null;
  const [data, setData] = useState(null);
  const [detail, setDetail] = useState(null);
  const [listError, setListError] = useState('');
  const [detailError, setDetailError] = useState(''); // apart, so a list that loads fine does not hide it
  const [shelves, setShelves] = useState([]);
  const [shelfId, setShelfId] = useState(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [asking, setAsking] = useState(false);
  const [ask, setAsk] = useState({ count: 4, minutes: 60 });
  const [party, setParty] = useState(null); // the people of the phone page, kept for the play that follows
  const [drawnId, setDrawnId] = useState(null);
  const [dialog, setDialog] = useState(null); // { kind: 'game' | 'play' | 'lend', ... }
  const sequence = useRef(0);
  const tonight = narrow && params.get('tonight') === '1' && !openId;

  const loadList = useCallback(async () => {
    try {
      setData(await api.get(`/api/boardgames${shelfId ? `?shelf_id=${shelfId}` : ''}`));
      setListError('');
    } catch (err) {
      setListError(err?.message || t('Laden fehlgeschlagen'));
    }
  }, [shelfId]);
  const loadDetail = useCallback(async () => {
    if (!openId) return;
    const mine = ++sequence.current;
    try {
      const answer = await api.get(`/api/boardgames/${openId}`);
      // a slower answer to an earlier question never replaces a newer one
      if (mine === sequence.current) { setDetail(answer); setDetailError(''); }
    } catch (err) {
      if (mine === sequence.current) { setDetail(null); setDetailError(err?.message || t('Laden fehlgeschlagen')); }
    }
  }, [openId]);
  const refresh = useCallback(() => Promise.all([loadList(), loadDetail()]), [loadList, loadDetail]);
  useEffect(() => { loadList(); }, [loadList]);
  useEffect(() => { setDetailError(''); loadDetail(); }, [loadDetail]);
  useEffect(() => { api.get('/api/shelves').then((answer) => setShelves(answer.shelves || []), () => {}); }, []);
  // pull to refresh on phones
  useEffect(() => { if (refreshKey) refresh(); }, [refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps -- only the key asks

  const editable = shelves.filter((s) => s.role === 'owner' || s.role === 'editor');
  const mayEdit = canEdit && !offline && editable.length > 0;
  const mayEditGame = (game) => mayEdit && editable.some((s) => s.id === game.shelf_id);
  const games = useMemo(() => data?.games || [], [data]);
  const guests = useMemo(() => namedGuests(data?.guests), [data]);
  const today = data?.today;
  const playable = games.filter(mayEditGame);
  const error = (openId && detailError) || listError;
  const shown = openId && detail?.game.id === openId ? detail : null;

  const go = useCallback((changes) => {
    const next = new URLSearchParams(location.search);
    for (const [name, value] of Object.entries(changes)) {
      if (value) next.set(name, String(value));
      else next.delete(name);
    }
    // a dialog closing now takes its own history entry back first
    afterDialogEntriesDropped(() => {
      navigate({ search: `?${next}` });
      window.scrollTo(0, 0);
    });
  }, [location.search, navigate]);
  const open = (id) => go({ game: id });

  // who can be tapped on the phone page: everybody on the shown shelves, then the last guests
  const people = useMemo(() => {
    const seen = new Set();
    const list = shelves.filter((s) => !shelfId || s.id === shelfId).flatMap((s) => (s.people || []).map((p) => ({ user_id: p.user_id, name: p.username })));
    return [...list, ...guests.map((name) => ({ user_id: null, name }))].filter((p) => {
      const key = playerKey(p);
      return seen.has(key) ? false : seen.add(key);
    });
  }, [shelves, shelfId, guests]);
  const present = party || people.filter((p) => p.user_id === user?.id);
  const hits = useMemo(
    () => suggestGames(games, tonight ? { count: present.length, minutes: ask.minutes } : { count: ask.count, orMore: ask.count === 6, minutes: ask.minutes }),
    [games, tonight, present.length, ask]
  );
  const change = (next) => { setAsk(next); setDrawnId(null); };
  const draw = () => {
    const id = drawGame(hits, drawnId);
    setDrawnId(id);
    window.requestAnimationFrame(() => document.getElementById(`game-${id}`)?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }));
  };
  const results = (
    <TonightResults hits={hits} today={today} drawnId={drawnId} onDraw={draw} onOpen={open} grid={GRID}
      onPlay={(game) => setDialog({ kind: 'play', game })} />
  );

  const typed = fold(query.trim());
  const list = games.filter((g) => GAME_FILTERS[filter](g, today) && (!typed || [g, ...g.expansions].some((x) => fold(x.name).includes(typed))));
  const longAgo = games.filter((g) => isLongAgo(g, today)).length;
  const shelfChip = shelves.length > 1 && (
    <ShelfPersonChip tall shelves={shelves} shelfFilter={shelfId ? String(shelfId) : 'ALL'} setShelfFilter={(value) => setShelfId(Number(value) || null)} userId={user?.id} />
  );
  const totals = data && [
    tn('{n} Spiel', '{n} Spiele', data.totals.games),
    data.totals.expansions > 0 && tn('{n} Erweiterung', '{n} Erweiterungen', data.totals.expansions),
    tn('{n} Partie {year}', '{n} Partien {year}', data.totals.year_plays, { year: data.year }),
    longAgo > 0 && t('{n} lange nicht gespielt', { n: longAgo })
  ].filter(Boolean).join(' · ');
  // searching and filtering is about the whole list, so it takes the place of the suggestions
  const search = (text) => { setQuery(text); setAsking(false); };
  const choose = (id) => { setFilter(id); setAsking(false); };
  const dialogGame = dialog?.game || null;

  return (
    <div data-testid="boardgames-view">
      {error && (
        <div role="alert" className="text-sm text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3 py-2 mb-4 flex flex-wrap items-center gap-3">
          <span>{error}</span>
          <button type="button" onClick={refresh} className="btn-secondary text-xs py-1 px-2">{t('Erneut versuchen')}</button>
          {openId && <button type="button" onClick={() => go({ game: null })} className="btn-secondary text-xs py-1 px-2">{t('Alle Spiele')}</button>}
        </div>
      )}
      {!error && (openId ? !shown : !data) && <p role="status" className="text-sm text-slate-400">{t('Wird geladen…')}</p>}
      {shown && (
        <GamePage
          detail={shown}
          base={games.find((g) => g.id === shown.game.base_id) || null}
          canEdit={mayEditGame(shown.game)}
          onBack={() => go({ game: shown.game.base_id })}
          onOpen={open}
          onPlay={() => setDialog({ kind: 'play', game: shown.game, players: party ? null : shown.plays[0]?.players })}
          onEditPlay={(play) => setDialog({ kind: 'play', game: shown.game, play })}
          onLend={() => setDialog({ kind: 'lend', game: shown.game })}
          onEdit={() => setDialog({ kind: 'game', game: shown.game })}
          onAddExpansion={() => setDialog({ kind: 'game', baseId: shown.game.id })}
          onChanged={refresh}
        />
      )}
      {!openId && data && tonight && (
        <TonightPage people={people} party={present} onParty={(next) => { setParty(next); setDrawnId(null); }} minutes={ask.minutes} onMinutes={(minutes) => change({ ...ask, minutes })} onBack={() => go({ tonight: null })}>
          {results}
        </TonightPage>
      )}
      {!openId && data && !tonight && (
        <section aria-labelledby="boardgames-heading" className="pb-6">
          {/* the visible name stands in the switch above (MainViewSwitcher) */}
          <h2 id="boardgames-heading" className="sr-only">{t('Brettspiele')}</h2>
          {games.length > 0 && (
            <>
              <div className="flex flex-wrap items-center gap-2 mb-3">
                <div className="relative flex-1 basis-full lg:basis-60 min-w-0">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
                  <input id="game-search" type="search" aria-label={t('Spiel suchen')} className="input-field w-full !pl-9" value={query} onChange={(e) => search(e.target.value)} placeholder={t('Spiel suchen')} />
                </div>
                {shelfChip}
                <div role="group" aria-label={t('Spiele filtern')} className="flex flex-wrap gap-1.5 max-sm:order-last max-sm:w-full">
                  {[['all', t('Alle')], ['two', t('Zu zweit')], ['short', t('Bis 30 Min.')], ['long', t('Lange nicht gespielt')]].map(([id, text]) => (
                    <button key={id} type="button" aria-pressed={filter === id} onClick={() => choose(id)} className={chip(filter === id)}>{text}</button>
                  ))}
                </div>
                {mayEdit && (
                  <div className="flex gap-2 shrink-0 sm:ml-auto lg:ml-0">
                    {playable.length > 0 && <button id="btn-play-any" type="button" onClick={() => setDialog({ kind: 'play' })} className="btn-secondary text-xs sm:text-sm px-2 sm:px-3 py-2.5 sm:py-2 whitespace-nowrap flex items-center justify-center gap-1.5"><Trophy className="w-4 h-4 hidden sm:block" aria-hidden="true" /> {t('Partie eintragen')}</button>}
                    <button id="btn-game-add" type="button" onClick={() => setDialog({ kind: 'game' })} aria-label={t('Spiel hinzufügen')} className="btn-primary text-xs sm:text-sm px-2 sm:px-3 py-2.5 sm:py-2 whitespace-nowrap flex items-center gap-1.5"><Plus className="w-4 h-4" aria-hidden="true" /> <span className="hidden sm:inline">{t('Spiel hinzufügen')}</span><span className="sm:hidden" aria-hidden="true">{t('Spiel')}</span></button>
                  </div>
                )}
              </div>
              <p id="game-totals" className="text-xs text-slate-400 mb-4">{totals}</p>
              {narrow
                ? <button id="btn-tonight-phone" type="button" onClick={() => go({ tonight: 1 })} className="w-full rounded-2xl border border-sky-700 bg-sky-950/60 text-white font-semibold text-sm py-3.5 mb-4 flex items-center justify-center gap-2"><Dices className="w-5 h-5 text-sky-300" aria-hidden="true" /> {t('Was spielen wir heute?')}</button>
                : <TonightBar ask={ask} onAsk={change} open={asking} onOpen={() => { setAsking(true); setDrawnId(null); }} onClose={() => setAsking(false)} />}
            </>
          )}

          {asking && !narrow && games.length > 0 ? results : games.length > 0 ? (
            <>
              {list.length
                ? <ul id="game-grid" className={GRID}>{list.map((g) => <GameCard key={g.id} game={g} today={today} onOpen={open} />)}</ul>
                : <p className="text-sm text-slate-400">{t('Kein Spiel für diese Auswahl.')}</p>}
            </>
          ) : (
            <>
              {shelfChip && <div className="flex mb-4">{shelfChip}</div>}
              <div className="text-center py-14 px-6 border border-dashed border-slate-700 rounded-3xl">
                <Dices className="w-10 h-10 mx-auto text-slate-400 mb-3" aria-hidden="true" />
                <p className="text-slate-200 font-semibold">{t('Noch keine Brettspiele')}</p>
                <p className="text-sm text-slate-400 mt-1">{t('Trag deine Spiele mit Personenzahl und Dauer ein. Dann schlägt dir „Was spielen wir heute?“ passende vor.')}</p>
                {mayEdit && <button id="btn-game-add" type="button" onClick={() => setDialog({ kind: 'game' })} className="btn-primary text-sm px-4 py-2 mt-4 inline-flex items-center gap-1.5"><Plus className="w-4 h-4" aria-hidden="true" /> {t('Spiel hinzufügen')}</button>}
              </div>
            </>
          )}
        </section>
      )}

      {dialog?.kind === 'game' && (
        <GameDialog game={dialogGame} baseId={dialog.baseId || null} bases={games} shelves={editable} shelfId={editable.some((s) => s.id === shelfId) ? shelfId : null} user={user}
          onClose={() => setDialog(null)}
          onSaved={(game) => { setDialog(null); refresh(); if (!dialogGame && !dialog.baseId && !openId && game.base_id === null) open(game.id); }}
          onDeleted={() => { const baseId = dialogGame.base_id; setDialog(null); loadList(); go({ game: baseId }); }} />
      )}
      {dialog?.kind === 'lend' && <LendGameDialog game={dialogGame} people={shelves.find((s) => s.id === dialogGame.shelf_id)?.people || []} user={user} onClose={() => setDialog(null)} onChanged={refresh} />}
      {dialog?.kind === 'play' && (
        <PlayDialog game={dialogGame} games={playable} play={dialog.play || null}
          party={dialog.players ? dialog.players.map((p) => ({ user_id: p.user_id, name: p.name })) : party}
          shelves={shelves} guests={guests} today={today} user={user} onClose={() => setDialog(null)} onSaved={refresh} />
      )}
    </div>
  );
}
