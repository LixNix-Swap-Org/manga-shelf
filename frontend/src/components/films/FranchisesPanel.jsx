import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Clapperboard, Layers, Plus, Trash2, X } from 'lucide-react';
import api from '../../utils/api';
import { notify } from '../../utils/notify';
import { displayTitle, kindLabel } from '../../utils/animeHelpers';
import { animeProgressLabel } from '../../utils/enumLabels';
import CoverImage from '../common/CoverImage';
import ConfirmDialog from '../modals/ConfirmDialog';
import { t } from '../../i18n/index.js';
import { ENTRY_KINDS, entryKindName } from './filmLabels';

const orderKey = (order) => (order === 'chronological' ? 'chronological_order' : 'release_order');
const sortItems = (items, order) => [...items].sort((a, b) => a[orderKey(order)] - b[orderKey(order)]);

/** The body of PUT /api/films/franchises/:id for items in release order plus their story order. */
function itemsBody(items) {
  const release = sortItems(items, 'release');
  const story = sortItems(items, 'chronological');
  return { items: release.map((i) => ({ anime_id: i.anime_id, entry_kind: i.entry_kind })), chronological: story.map((i) => i.anime_id) };
}

/**
 * "Franchises" of the module "Filme & Serien": ordered lists across films, shows and anime (board 4). The order switch
 * shows release or story order; editors move entries in the order shown, add titles of the list and set their kind.
 */
export default function FranchisesPanel({ entries, canEdit, onOpenTitle }) {
  const ids = useId();
  const [items, setItems] = useState(null);
  const [selected, setSelected] = useState(null);
  const [order, setOrder] = useState(null);
  const [newName, setNewName] = useState('');
  const [adding, setAdding] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const data = await api.get('/api/films/franchises');
      setItems(data.items || []);
    } catch (err) {
      setError(err?.message || t('Laden fehlgeschlagen'));
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const current = (items || []).find((f) => f.id === selected) || (items || [])[0] || null;
  const shownOrder = order || current?.default_order || 'release';
  // the shared list knows the own status of now (changed in the detail dialog or the list), the answer the one of its load
  const statusNow = useMemo(() => new Map((entries || []).map((e) => [e.id, e.my_progress?.status || null])), [entries]);
  const rows = useMemo(() => (current ? sortItems(current.items, shownOrder)
    .map((r) => (statusNow.has(r.anime_id) ? { ...r, my_status: statusNow.get(r.anime_id) } : r)) : []), [current, shownOrder, statusNow]);
  const candidates = useMemo(() => (entries || []).filter((e) => !current?.items.some((i) => i.anime_id === e.id))
    .sort((a, b) => displayTitle(a).localeCompare(displayTitle(b), 'de')), [entries, current]);

  const replace = (franchise) => setItems((prev) => (prev || []).map((f) => (f.id === franchise.id ? franchise : f)));
  const save = async (body, id = current.id, onSaved) => {
    setBusy(true);
    try {
      const answer = await api.put(`/api/films/franchises/${id}`, body);
      replace(answer.franchise);
      onSaved?.();
    } catch (err) {
      notify.error(err);
    } finally {
      setBusy(false);
    }
  };

  const create = async (e) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setBusy(true);
    try {
      const answer = await api.post('/api/films/franchises', { name: newName.trim() });
      setItems((prev) => [...(prev || []), answer.franchise].sort((a, b) => a.name.localeCompare(b.name, 'de')));
      setSelected(answer.franchise.id);
      setNewName('');
    } catch (err) {
      notify.error(err);
    } finally {
      setBusy(false);
    }
  };

  const move = (index, delta) => {
    const next = rows.map((r) => ({ ...r }));
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    next.forEach((r, i) => { r[orderKey(shownOrder)] = i + 1; });
    save(itemsBody(next));
  };
  const setKind = (animeId, entryKind) => save(itemsBody(current.items.map((i) => (i.anime_id === animeId ? { ...i, entry_kind: entryKind } : i))));
  const drop = (animeId) => {
    const rest = current.items.filter((i) => i.anime_id !== animeId).map((i) => ({ ...i }));
    ['release_order', 'chronological_order'].forEach((key) => [...rest].sort((a, b) => a[key] - b[key]).forEach((r, i) => { r[key] = i + 1; }));
    const { id } = current;
    const before = itemsBody(current.items);
    save(itemsBody(rest), id, () => notify.success(t('Aus der Franchise genommen'), { action: { onClick: () => save(before, id) } }));
  };
  const add = () => {
    const id = Number(adding);
    if (!id) return;
    const n = current.items.length + 1;
    const entry = entries.find((e) => e.id === id);
    const kind = entry?.kind === 'movie' ? 'movie' : 'main';
    save(itemsBody([...current.items, { anime_id: id, entry_kind: kind, release_order: n, chronological_order: n }]));
    setAdding('');
  };
  const remove = async () => {
    setBusy(true);
    try {
      await api.del(`/api/films/franchises/${current.id}`);
      setItems((prev) => prev.filter((f) => f.id !== current.id));
      setSelected(null);
    } catch (err) {
      notify.error(err);
    } finally {
      setBusy(false);
      setConfirmDelete(false);
    }
  };

  return (
    <section aria-labelledby={`${ids}-heading`} className="pb-6 grid gap-4 lg:grid-cols-[260px_1fr]">
      <div className="space-y-3">
        <h2 id={`${ids}-heading`} className="text-lg font-bold text-white flex items-center gap-2"><Layers className="w-5 h-5 text-violet-300" aria-hidden="true" /> {t('Franchises')}</h2>
        {error && (
          <div role="alert" className="text-sm text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3 py-2 flex flex-wrap items-center gap-3">
            <span>{error}</span>
            <button type="button" onClick={load} className="btn-secondary text-xs py-1 px-2">{t('Erneut versuchen')}</button>
          </div>
        )}
        {!items && !error && <p className="text-sm text-slate-400" role="status">{t('Wird geladen…')}</p>}
        {items && !items.length && <p className="text-sm text-slate-400">{t('Noch keine Franchise. Lege eine an und sortiere ihre Filme und Serien.')}</p>}
        <ul className="space-y-1">
          {(items || []).map((f) => (
            <li key={f.id}>
              <button type="button" aria-current={current?.id === f.id ? 'true' : undefined} onClick={() => { setSelected(f.id); setOrder(null); }}
                className={`w-full text-left px-3 py-2 rounded-xl border text-sm ${current?.id === f.id ? 'bg-brand-600/20 border-brand-500/50 text-white' : 'border-slate-800 text-slate-300 hover:text-white'}`}>
                {f.name} <span className="font-mono text-xs text-slate-400">{f.items.length}</span>
              </button>
            </li>
          ))}
        </ul>
        {canEdit && (
          <form onSubmit={create} className="flex gap-2">
            <label htmlFor={`${ids}-new`} className="sr-only">{t('Name der Franchise')}</label>
            <input id={`${ids}-new`} className="input-field text-base sm:text-sm flex-1 min-w-0" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder={t('Neue Franchise')} maxLength={120} />
            <button type="submit" disabled={busy || !newName.trim()} className="btn-secondary text-xs px-3" aria-label={t('Franchise anlegen')}><Plus className="w-4 h-4" aria-hidden="true" /></button>
          </form>
        )}
      </div>

      {current && (
        <div className="space-y-3 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-bold text-white mr-auto">{current.name}</h3>
            <div role="group" aria-label={t('Reihenfolge')} className="inline-flex items-center gap-1 bg-slate-900/90 border border-slate-800 p-1 rounded-xl">
              {[['release', t('Veröffentlichung')], ['chronological', t('Chronologisch')]].map(([id, text]) => (
                <button key={id} type="button" aria-pressed={shownOrder === id} onClick={() => setOrder(id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${shownOrder === id ? 'bg-gradient-to-r from-brand-800 to-brand-700 text-white' : 'text-slate-400 hover:text-white'}`}>{text}</button>
              ))}
            </div>
            {canEdit && (
              <button type="button" onClick={() => setConfirmDelete(true)} disabled={busy} className="hit-44 btn-secondary text-xs px-2.5 py-2 text-rose-200" title={t('Franchise löschen')}>
                <Trash2 className="w-4 h-4" aria-hidden="true" /><span className="sr-only">{t('Franchise löschen')}</span>
              </button>
            )}
          </div>
          {!rows.length && <p className="text-sm text-slate-400">{t('Noch keine Titel in dieser Franchise.')}</p>}
          <ol className="space-y-2">
            {rows.map((r, index) => (
              <li key={r.anime_id} className="flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-2 p-2 rounded-xl border border-slate-800 bg-slate-900/60">
                <span className="w-6 text-center font-mono text-sm text-slate-400">{index + 1}</span>
                <div className="w-10 aspect-[2/3] rounded-md overflow-hidden bg-slate-950 shrink-0"><CoverImage src={r.cover_image} className="w-full h-full object-cover" fallback={<span className="w-full h-full flex items-center justify-center"><Clapperboard className="w-4 h-4 text-slate-400" aria-hidden="true" /></span>} /></div>
                <button type="button" className="min-w-0 flex-1 text-left max-sm:min-h-[44px]" onClick={() => onOpenTitle?.(r.anime_id)}>
                  <p className="text-sm font-semibold text-white line-clamp-2 sm:line-clamp-1">{r.title}</p>
                  <p className="text-[11px] text-slate-400">{[kindLabel(r.kind), r.season_year, r.my_status ? animeProgressLabel(r.my_status) : null].filter(Boolean).join(' · ')}</p>
                </button>
                {canEdit ? (
                  // phones: kind and arrows get a line of their own, so the title keeps the width
                  <div className="flex items-center gap-3 max-sm:w-full max-sm:justify-end max-sm:gap-6 max-sm:pr-2 shrink-0">
                    <label htmlFor={`${ids}-kind-${r.anime_id}`} className="sr-only">{t('Art')}</label>
                    <select id={`${ids}-kind-${r.anime_id}`} className="input-field text-base sm:text-xs py-1 px-2 !w-auto max-sm:mr-auto" value={r.entry_kind} disabled={busy} onChange={(e) => setKind(r.anime_id, e.target.value)}>
                      {ENTRY_KINDS.map((k) => <option key={k} value={k}>{entryKindName(k)}</option>)}
                    </select>
                    <button type="button" disabled={busy || index === 0} onClick={() => move(index, -1)} aria-label={t('Nach oben')} className="hit-44 text-slate-400 hover:text-white disabled:opacity-30"><ArrowUp className="w-4 h-4" aria-hidden="true" /></button>
                    <button type="button" disabled={busy || index === rows.length - 1} onClick={() => move(index, 1)} aria-label={t('Nach unten')} className="hit-44 text-slate-400 hover:text-white disabled:opacity-30"><ArrowDown className="w-4 h-4" aria-hidden="true" /></button>
                    <button type="button" disabled={busy} onClick={() => drop(r.anime_id)} aria-label={t('Aus der Franchise nehmen')} className="hit-44 text-slate-400 hover:text-rose-300"><X className="w-4 h-4" aria-hidden="true" /></button>
                  </div>
                ) : <span className="text-[11px] text-slate-400">{entryKindName(r.entry_kind)}</span>}
              </li>
            ))}
          </ol>
          {canEdit && (
            <div className="flex gap-2">
              <label htmlFor={`${ids}-add`} className="sr-only">{t('Titel hinzufügen')}</label>
              <select id={`${ids}-add`} className="input-field text-base sm:text-sm flex-1 min-w-0" value={adding} onChange={(e) => setAdding(e.target.value)}>
                <option value="">{t('Titel aus der Liste hinzufügen…')}</option>
                {candidates.map((e) => <option key={e.id} value={e.id}>{displayTitle(e)}{e.season_year ? ` (${e.season_year})` : ''} · {kindLabel(e.kind || 'anime')}</option>)}
              </select>
              <button type="button" onClick={add} disabled={busy || !adding} className="btn-secondary text-xs px-3 flex items-center gap-1"><Plus className="w-4 h-4" aria-hidden="true" /> {t('Hinzufügen')}</button>
            </div>
          )}
        </div>
      )}
      <ConfirmDialog
        isOpen={confirmDelete}
        title={t('Franchise löschen?')}
        message={t('Die Titel selbst bleiben in der Liste.')}
        busy={busy}
        onConfirm={remove}
        onCancel={() => setConfirmDelete(false)}
      />
    </section>
  );
}
