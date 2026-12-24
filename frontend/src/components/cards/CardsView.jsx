import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { GalleryHorizontalEnd, Keyboard, Plus, Search } from 'lucide-react';
import api from '../../utils/api';
import { notify } from '../../utils/notify';
import { languageName } from '../../utils/editions';
import { afterDialogEntriesDropped } from '../../hooks/useDialogA11y';
import CoverImage from '../common/CoverImage';
import { t, tc, tn } from '../../i18n/index.js';
import { BetaPill } from '../films/filmLabels';
import AddSetDialog from './AddSetDialog';
import CardDialog from './CardDialog';
import CardSearch from './CardSearch';
import CardSetView, { Progress, Tile } from './CardSetView';
import EditSetDialog from './EditSetDialog';
import OwnCardDialog from './OwnCardDialog';
import QuickEntryDialog from './QuickEntryDialog';
import { cardName, euro, lastCondition, setName } from './cardLabels';

const TONES = ['from-blue-800', 'from-rose-800', 'from-amber-800', 'from-teal-800', 'from-violet-800', 'from-emerald-800', 'from-slate-600'];

function SetTile({ set, onOpen }) {
  const year = set.release_date ? set.release_date.slice(0, 4) : '';
  return (
    <li>
      <button type="button" onClick={() => onOpen(set.id)} className="w-full h-full text-left flex items-center gap-3 sm:gap-4 rounded-2xl border border-slate-800 bg-slate-900/70 hover:border-slate-600 p-3 sm:p-4 transition-colors">
        <span className={`w-14 h-14 sm:w-16 sm:h-16 shrink-0 rounded-xl border border-slate-700 bg-gradient-to-b ${TONES[set.id % TONES.length]} to-slate-950 flex items-center justify-center p-1`}>
          <CoverImage src={set.logo} className="max-w-full max-h-full object-contain" fallback={<GalleryHorizontalEnd className="w-6 h-6 text-white" aria-hidden="true" />} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm sm:text-base font-bold text-white break-words" lang={set.lang === 'ja' ? 'ja' : undefined}>
            {setName(set)} <span className="text-xs font-normal text-slate-400">{[set.lang === 'ja' && set.code, year, set.lang === 'ja' && languageName('ja'), set.own && !set.loose && set.game].filter(Boolean).join(', ')}</span>
          </span>
          <span className="flex items-baseline justify-between gap-2 mt-0.5">
            <span className={`text-xs sm:text-sm ${set.complete ? 'text-emerald-300' : 'text-slate-300'}`}>
              {set.loose ? tn('{n} Karte', '{n} Karten', set.have) : set.complete ? tn('komplett, {n} Karte', 'komplett, {n} Karten', set.total) : t('{have} von {total}', { have: set.have, total: set.total })}
            </span>
            <span className="text-xs sm:text-sm font-mono text-emerald-300">{set.value > 0 ? euro(set.value) : ''}</span>
          </span>
          {!set.loose && <Progress have={set.have} total={set.total} done={set.complete} className="mt-2" />}
        </span>
      </button>
    </li>
  );
}

/** The set of ?set=: its id, null without one, NaN for an address that names no set. */
const setIdOf = (search) => {
  const raw = new URLSearchParams(search).get('set');
  if (!raw) return null;
  return /^\d+$/.test(raw) ? Number(raw) : NaN;
};

/**
 * The tab of the module "Karten" (beta): every set with its progress (wireframe board 1), the open set in ?set= so Back
 * leaves it, the search, and the dialogs to add sets and cards.
 */
export default function CardsView({ user, canEdit, offline = false, refreshKey = 0 }) {
  const location = useLocation();
  const navigate = useNavigate();
  const setParam = setIdOf(location.search);
  const badSet = Number.isNaN(setParam);
  const openId = badSet ? null : setParam;
  const [data, setData] = useState(null);
  const [detail, setDetail] = useState(null);
  const [listError, setListError] = useState('');
  const [detailError, setDetailError] = useState(''); // apart, so a list that loads fine does not hide it
  const [shelves, setShelves] = useState([]);
  const [shelfId, setShelfId] = useState(null);
  const [owner, setOwner] = useState('all');
  const [query, setQuery] = useState('');
  const [dialog, setDialog] = useState(null); // { kind: 'set' | 'quick' | 'own' | 'editSet' | 'editCard', ... }
  const [cardId, setCardId] = useState(null);
  const [busyCard, setBusyCard] = useState(null);
  const [revision, setRevision] = useState(0);
  const sequence = useRef(0);

  const scope = new URLSearchParams();
  if (shelfId) scope.set('shelf_id', String(shelfId));
  if (owner !== 'all') scope.set('owner', owner);
  const scopeText = scope.toString();

  const loadList = useCallback(async () => {
    try {
      setData(await api.get(`/api/cards/sets${scopeText ? `?${scopeText}` : ''}`));
      setListError('');
    } catch (err) {
      setListError(err?.message || t('Laden fehlgeschlagen'));
    }
  }, [scopeText]);
  const loadDetail = useCallback(async () => {
    if (!openId) return null;
    const mine = ++sequence.current;
    try {
      const answer = await api.get(`/api/cards/sets/${openId}${scopeText ? `?${scopeText}` : ''}`);
      // a slower answer to an earlier question never replaces a newer one
      if (mine === sequence.current) { setDetail(answer); setDetailError(''); }
      return answer;
    } catch (err) {
      if (mine === sequence.current) { setDetail(null); setDetailError(err?.message || t('Laden fehlgeschlagen')); }
      return null;
    }
  }, [openId, scopeText]);

  useEffect(() => { loadList(); }, [loadList]);
  useEffect(() => { setDetailError(''); loadDetail(); }, [loadDetail]);
  useEffect(() => { api.get('/api/shelves').then((answer) => setShelves(answer.shelves || []), () => {}); }, []);

  const editable = shelves.filter((s) => (s.role === 'owner' || s.role === 'editor') && (!shelfId || s.id === shelfId));
  const mayEdit = canEdit && !offline && editable.length > 0;
  const error = (badSet && t('Set nicht gefunden')) || (openId && detailError) || listError;
  const shown = openId && detail?.set.id === openId ? detail : null;
  const people = data?.people || [];

  const go = useCallback((id) => {
    const params = new URLSearchParams(location.search);
    if (id) params.set('set', String(id));
    else params.delete('set');
    // a dialog closing now takes its own history entry back first
    afterDialogEntriesDropped(() => {
      navigate({ search: `?${params}` });
      window.scrollTo(0, 0);
    });
  }, [location.search, navigate]);
  const refresh = useCallback(async () => {
    setRevision((n) => n + 1);
    await Promise.all([loadList(), loadDetail()]);
  }, [loadList, loadDetail]);

  // pull to refresh on phones
  useEffect(() => { if (refreshKey) refresh(); }, [refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps -- only the key asks

  const takeBack = (answer) => async () => {
    try {
      await api.post('/api/cards/copies/take', { items: answer.items });
      await refresh();
    } catch (err) {
      notify.error(err);
    }
  };
  const addOne = async (card) => {
    setBusyCard(card.id);
    try {
      const lang = card.set?.lang || shown?.set.lang || 'de';
      const answer = await api.post('/api/cards/copies', {
        shelf_id: card.shelf_id || editable[0]?.id, language: lang, condition: lastCondition(), entries: [{ card_id: card.id }]
      });
      notify.success(t('{name} eingetragen', { name: cardName(card) }), { action: { onClick: takeBack(answer) } });
      await refresh();
    } catch (err) {
      notify.error(err);
    } finally {
      setBusyCard(null);
    }
  };
  const quickDone = async (answer) => {
    setDialog(null);
    notify.success(tn('{n} Karte eingetragen', '{n} Karten eingetragen', answer.added), { action: { onClick: takeBack(answer) } });
    await refresh();
  };
  const openHit = async (hit) => {
    try {
      let id = hit.set.set_id;
      if (!id) {
        id = (await api.post('/api/cards/sets', { lang: hit.lang, source_id: hit.set.source_id, shelf_id: editable[0]?.id })).set.id;
        notify.success(t('{name} hinzugefügt', { name: hit.set.name }));
      }
      const answer = await api.get(`/api/cards/sets/${id}`);
      const card = answer.cards.find((c) => c.number === hit.number && !c.own);
      go(id);
      loadList();
      if (card) setCardId(card.id);
    } catch (err) {
      notify.error(err);
    }
  };

  const filters = (shelves.length > 1 || people.length > 1) && (
    <div className="flex gap-2 mb-4 [&>*]:min-w-0 [&>*]:flex-1 sm:[&>*]:flex-none">
      {shelves.length > 1 && (
        <select aria-label={t('Regal')} className="input-field sm:!w-auto text-sm py-2" value={shelfId || ''} onChange={(e) => setShelfId(Number(e.target.value) || null)}>
          <option value="">{t('Alle Regale')}</option>
          {shelves.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      )}
      {people.length > 1 && (
        <select aria-label={t('Wessen Karten')} className="input-field sm:!w-auto text-sm py-2" value={owner} onChange={(e) => setOwner(e.target.value)}>
          <option value="all">{t('Karten von allen')}</option>
          {people.map((p) => <option key={p.user_id} value={String(p.user_id)}>{p.user_id === user?.id ? t('Nur meine Karten') : t('Karten von {name}', { name: p.username })}</option>)}
        </select>
      )}
    </div>
  );

  return (
    <div data-testid="cards-view">
      {error && (
        <div role="alert" className="text-sm text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3 py-2 mb-4 flex flex-wrap items-center gap-3">
          <span>{error}</span>
          {!badSet && <button type="button" onClick={refresh} className="btn-secondary text-xs py-1 px-2">{t('Erneut versuchen')}</button>}
          {(openId || badSet) && <button type="button" onClick={() => go(null)} className="btn-secondary text-xs py-1 px-2">{t('Alle Sets')}</button>}
        </div>
      )}
      {badSet ? null : openId ? (
        <>
          {!shown && !error && <p role="status" className="text-sm text-slate-400">{t('Wird geladen…')}</p>}
          {shown && (
            <>
              {filters}
              <CardSetView
                detail={shown}
                reload={loadDetail}
                canEdit={mayEdit}
                online={!offline}
                editable={!shown.set.shelf_id || editable.some((s) => s.id === shown.set.shelf_id)}
                shelfId={shelfId}
                busyCard={busyCard}
                onBack={() => go(null)}
                onOpenCard={(card) => setCardId(card.id)}
                onAddCard={addOne}
                onQuick={() => setDialog({ kind: 'quick', detail: shown })}
                onOwnCard={() => setDialog({ kind: 'own', setId: shown.set.loose ? '' : shown.set.id })}
                onEditSet={() => setDialog({ kind: 'editSet', set: shown.set })}
                onRemoved={() => { go(null); loadList(); }}
              />
            </>
          )}
        </>
      ) : (
        <section aria-labelledby="cards-heading" className="pb-6">
          <div className="sm:glass-panel sm:rounded-2xl sm:border sm:border-slate-800 sm:p-5 mb-4 flex flex-wrap items-center gap-3 sm:gap-4">
            <span className="hidden sm:flex w-12 h-12 rounded-xl border border-sky-800 bg-sky-950 items-center justify-center shrink-0"><GalleryHorizontalEnd className="w-6 h-6 text-sky-300" aria-hidden="true" /></span>
            <div className="min-w-0 flex-1 basis-40">
              <h2 id="cards-heading" className="text-lg sm:text-xl font-bold text-white flex items-center gap-2">{tc('trading', 'Karten')} <BetaPill /></h2>
              {data && <p className="text-xs sm:text-sm text-slate-400">{tn('{n} Set', '{n} Sets', data.totals.sets)}{data.totals.complete > 0 && <>, {tn('{n} davon komplett', '{n} davon komplett', data.totals.complete)}</>}</p>}
            </div>
            {data && data.totals.copies > 0 && (
              <div className="flex flex-wrap gap-2 w-full sm:w-auto [&>*]:flex-1 sm:[&>*]:flex-none">
                <Tile label={t('Verschiedene Karten')} value={data.totals.cards} />
                <Tile label={t('Mit doppelten')} value={data.totals.copies} />
                <Tile label={t('Wert ungefähr')} value={euro(data.totals.value) || '0 €'} tone="text-emerald-300" />
              </div>
            )}
          </div>

          {data && (data.sets.length > 0 || query) && (
            <div className="flex flex-wrap gap-2 mb-4">
              <div className="relative flex-1 basis-full lg:basis-60 min-w-0">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
                <input id="card-search" type="search" aria-label={t('Karte suchen')} className="input-field w-full !pl-9" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('Name oder Nummer, z. B. Glurak oder 006/165')} />
              </div>
              {mayEdit && (
                <div className="flex gap-2 w-full lg:w-auto">
                  {data.sets.some((s) => s.total > 0 && !s.loose) && <button type="button" onClick={() => setDialog({ kind: 'quick' })} className="btn-secondary text-xs sm:text-sm px-2 sm:px-3 py-2.5 sm:py-2 flex-1 sm:flex-none whitespace-nowrap flex items-center justify-center gap-1.5"><Keyboard className="w-4 h-4 hidden sm:block" aria-hidden="true" /> {t('Schnell eintragen')}</button>}
                  <button type="button" onClick={() => setDialog({ kind: 'own', setId: '' })} className="btn-secondary text-xs sm:text-sm px-2 sm:px-3 py-2.5 sm:py-2 flex-1 sm:flex-none whitespace-nowrap flex items-center justify-center gap-1.5"><Plus className="w-4 h-4 hidden sm:block" aria-hidden="true" /> {t('Eigene Karte')}</button>
                  <button id="btn-card-set-add" type="button" aria-label={t('Set hinzufügen')} onClick={() => setDialog({ kind: 'set' })} className="btn-primary text-xs sm:text-sm px-2 sm:px-3 py-2.5 sm:py-2 flex-1 sm:flex-none whitespace-nowrap flex items-center justify-center gap-1.5"><Plus className="w-4 h-4" aria-hidden="true" /> <span className="hidden sm:inline">{t('Set hinzufügen')}</span><span className="sm:hidden" aria-hidden="true">{t('Set')}</span></button>
                </div>
              )}
            </div>
          )}
          {filters}
          {!data && !error && <p role="status" className="text-sm text-slate-400">{t('Wird geladen…')}</p>}
          {query.trim() ? (
            <CardSearch query={query} shelfId={shelfId} revision={revision} canEdit={mayEdit} online={!offline} onOpenCard={(card) => setCardId(card.id)} onAddCard={addOne} onOpenHit={openHit} busyCard={busyCard} />
          ) : data && data.sets.length > 0 ? (
            <>
              <ul id="card-set-grid" className="grid gap-3 sm:gap-4 md:grid-cols-2 xl:grid-cols-3">{data.sets.map((set) => <SetTile key={set.id} set={set} onOpen={go} />)}</ul>
              <p className="text-xs text-slate-400 mt-4">
                {t('Wert: Trendpreis von Cardmarket über TCGdex, einmal am Tag aktualisiert. Zustand und Sprache sind darin nicht eingerechnet.')}
                {data.totals.unpriced > 0 && <> {tn('{n} Karte ohne Preis ist nicht mitgezählt.', '{n} Karten ohne Preis sind nicht mitgezählt.', data.totals.unpriced)}</>}
              </p>
            </>
          ) : data && (
            <div className="text-center py-14 px-6 border border-dashed border-slate-700 rounded-3xl">
              <GalleryHorizontalEnd className="w-10 h-10 mx-auto text-slate-400 mb-3" aria-hidden="true" />
              <p className="text-slate-200 font-semibold">{t('Noch keine Karten')}</p>
              <p className="text-sm text-slate-400 mt-1">{t('Füge ein Pokémon-Set hinzu und trag ein, was du hast. Karten anderer Spiele legst du als eigene Karten an.')}</p>
              {mayEdit && (
                <div className="flex flex-wrap justify-center gap-2 mt-4">
                  <button id="btn-card-set-add" type="button" onClick={() => setDialog({ kind: 'set' })} className="btn-primary text-sm px-4 py-2 flex items-center gap-1.5"><Plus className="w-4 h-4" aria-hidden="true" /> {t('Set hinzufügen')}</button>
                  <button type="button" onClick={() => setDialog({ kind: 'own', setId: '' })} className="btn-secondary text-sm px-4 py-2 flex items-center gap-1.5"><Plus className="w-4 h-4" aria-hidden="true" /> {t('Eigene Karte')}</button>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {dialog?.kind === 'set' && <AddSetDialog shelves={editable} shelfId={shelfId} onClose={() => setDialog(null)} onAdded={(set) => { setDialog(null); loadList(); go(set.id); }} />}
      {dialog?.kind === 'quick' && <QuickEntryDialog detail={dialog.detail || null} sets={data?.sets || []} shelves={editable} shelfId={shelfId} user={user} onClose={() => setDialog(null)} onDone={quickDone} />}
      {dialog?.kind === 'editSet' && <EditSetDialog set={dialog.set} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); refresh(); }} />}
      {cardId && <CardDialog cardId={cardId} shelves={canEdit && !offline ? editable : []} shelfId={shelfId} user={user} canEdit={mayEdit} onClose={() => setCardId(null)} onChanged={refresh} onEditCard={(card) => { setCardId(null); setDialog({ kind: 'editCard', card }); }} />}
      {(dialog?.kind === 'own' || dialog?.kind === 'editCard') && (
        <OwnCardDialog
          card={dialog.card || null}
          setId={dialog.setId || ''}
          sets={data?.sets || []}
          shelves={editable}
          shelfId={shelfId}
          user={user}
          onClose={() => setDialog(null)}
          onSaved={(card) => {
            const back = dialog.card?.id || null;
            setDialog(null);
            refresh();
            if (back) setCardId(back);
            else if (card && !openId) go(card.set_id);
          }}
        />
      )}
    </div>
  );
}
