import { useCallback, useEffect, useMemo, useState } from 'react';
import { Disc3, Download, Plus, RefreshCw, UserRound } from 'lucide-react';
import api, { downloadFile } from '../../utils/api';
import { notify } from '../../utils/notify';
import { formatEuro } from '../../utils/format';
import CoverImage from '../common/CoverImage';
import { t } from '../../i18n/index.js';
import { MEDIA_FORMATS, FORMAT_TONES, formatName } from './filmLabels';
import FilmCopyDialog from './FilmCopyDialog';

const ALL = 'all';
const chip = (active) => `text-xs px-3 py-1.5 rounded-full border whitespace-nowrap shrink-0 ${active ? 'bg-brand-600/30 border-brand-500/60 text-white' : 'border-slate-700 text-slate-300 hover:text-white'}`;

/** Copies the undo of a removal sends again (the fields POST /api/films/copies takes). */
const restoreBody = (copy) => ({
  anime_id: copy.anime_id, shelf_id: copy.shelf_id, format: copy.format, owner_user_id: copy.owner_user_id, edition: copy.edition,
  steelbook: copy.steelbook, mediabook: copy.mediabook, boxset: copy.boxset, discs: copy.discs, ean: copy.ean, condition: copy.condition,
  store: copy.store, price: copy.price, purchase_date: copy.purchase_date, location: copy.location, notes: copy.notes,
  ...(copy.lent_to ? { lent: copy.lent_to_user_id ? { user_id: copy.lent_to_user_id, at: copy.lent_at } : { name: copy.lent_to, at: copy.lent_at } } : {})
});

/**
 * "Sammlung" of the module "Filme & Serien": every copy in the caller's shelves (digital, 4K UHD, Blu-ray, DVD) as a grid
 * with format, owner and lending, filtered by format and edition kind; a tap opens the copy, "Exemplar hinzufügen" adds
 * one. `addFor` (from the detail of a title without a copy) opens the empty form for that title.
 */
export default function FilmCollection({ titles, user, canEdit, onOpenTitle, addFor = null, onAddForDone }) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const [shelves, setShelves] = useState([]);
  const [format, setFormat] = useState(ALL);
  const [special, setSpecial] = useState(ALL);
  const [editing, setEditing] = useState(null);

  const load = useCallback(async () => {
    setError('');
    try {
      const [copies, shelfList] = await Promise.all([api.get('/api/films/copies'), api.get('/api/shelves').catch(() => ({ shelves: [] }))]);
      setItems(copies.items || []);
      setShelves(shelfList.shelves || []);
    } catch (err) {
      setError(err?.message || t('Laden fehlgeschlagen'));
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  // the form needs the shelves, so it waits for the first load
  useEffect(() => {
    if (!addFor || !items) return;
    if (canEdit) setEditing({ newFor: addFor });
    onAddForDone?.();
  }, [addFor, items, canEdit, onAddForDone]);

  const counts = useMemo(() => {
    const out = { [ALL]: (items || []).length };
    for (const c of items || []) out[c.format] = (out[c.format] || 0) + 1;
    return out;
  }, [items]);
  const shown = useMemo(() => (items || []).filter((c) => (format === ALL || c.format === format)
    && (special === ALL || (special === 'steelbook' && c.steelbook) || (special === 'mediabook' && c.mediabook) || (special === 'lent' && c.lent_to))), [items, format, special]);
  const value = useMemo(() => shown.reduce((sum, c) => sum + (Number(c.price) || 0), 0), [shown]);

  const saved = (copy) => {
    setEditing(null);
    setItems((prev) => {
      const rest = (prev || []).filter((c) => c.id !== copy.id);
      return [...rest, copy].sort((a, b) => String(a.title).localeCompare(String(b.title), 'de') || a.id - b.id);
    });
  };
  const removed = (copy) => {
    setEditing(null);
    setItems((prev) => (prev || []).filter((c) => c.id !== copy.id));
    notify.success(t('Aus der Sammlung entfernt'), {
      action: {
        onClick: async () => {
          try {
            const answer = await api.post('/api/films/copies', restoreBody(copy));
            saved(answer.copy);
          } catch (err) {
            notify.error(err);
          }
        }
      }
    });
  };

  return (
    <section aria-labelledby="films-collection-heading" className="pb-6">
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <h2 id="films-collection-heading" className="text-lg font-bold text-white flex items-center gap-2">
          <Disc3 className="w-5 h-5 text-sky-300" aria-hidden="true" /> {t('Sammlung')}
        </h2>
        {items && items.length > 0 && (
          <p className="text-xs text-slate-400">{t('Exemplare: {count} · Wert: {value}', { count: shown.length, value: formatEuro(value, { empty: '0 €' }) })}</p>
        )}
        <div className="ml-auto flex gap-2">
          {items && items.length > 0 && (
            <button type="button" onClick={() => downloadFile('/api/films/export.csv').catch((err) => notify.error(err))} title={t('Als CSV exportieren')} className="hit-44 btn-secondary text-xs py-2 px-2.5">
              <Download className="w-4 h-4" aria-hidden="true" /><span className="sr-only">{t('Als CSV exportieren')}</span>
            </button>
          )}
          <button type="button" onClick={load} title={t('Aktualisieren')} className="hit-44 btn-secondary text-xs py-2 px-2.5"><RefreshCw className="w-4 h-4" aria-hidden="true" /><span className="sr-only">{t('Aktualisieren')}</span></button>
          {canEdit && (
            <button id="btn-film-copy-add" type="button" onClick={() => setEditing('new')} className="btn-primary text-xs py-2 px-3 flex items-center gap-1.5">
              <Plus className="w-4 h-4" aria-hidden="true" /> {t('Exemplar hinzufügen')}
            </button>
          )}
        </div>
      </div>

      <div role="group" aria-label={t('Nach Format filtern')} className="flex gap-1.5 overflow-x-auto pb-1 mb-2">
        <button type="button" aria-pressed={format === ALL} onClick={() => setFormat(ALL)} className={chip(format === ALL)}>{t('Alle')} <span className="font-mono text-slate-400">{counts[ALL] || 0}</span></button>
        {MEDIA_FORMATS.filter((f) => f !== 'other' || counts.other).map((f) => (
          <button key={f} type="button" aria-pressed={format === f} onClick={() => setFormat(f)} className={chip(format === f)}>{formatName(f)} <span className="font-mono text-slate-400">{counts[f] || 0}</span></button>
        ))}
      </div>
      <div role="group" aria-label={t('Nach Ausgabe filtern')} className="flex gap-1.5 overflow-x-auto pb-1 mb-4">
        {[[ALL, t('Alle Ausgaben')], ['steelbook', t('Steelbook')], ['mediabook', t('Mediabook')], ['lent', t('Verliehen')]].map(([id, text]) => (
          <button key={id} type="button" aria-pressed={special === id} onClick={() => setSpecial(id)} className={chip(special === id)}>{text}</button>
        ))}
      </div>

      {error && (
        <div role="alert" className="text-sm text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3 py-2 mb-4 flex items-center gap-3">
          <span>{error}</span>
          <button type="button" onClick={load} className="btn-secondary text-xs py-1 px-2">{t('Erneut versuchen')}</button>
        </div>
      )}
      {!items && !error && <p className="text-sm text-slate-400" role="status">{t('Wird geladen…')}</p>}
      {items && !items.length && (
        <div className="text-center py-16 px-6 border border-dashed border-slate-700 rounded-3xl">
          <Disc3 className="w-10 h-10 mx-auto text-slate-400 mb-3" aria-hidden="true" />
          <p className="text-slate-200 font-semibold">{t('Noch nichts in der Sammlung')}</p>
          <p className="text-sm text-slate-400 mt-1">{t('Trag hier ein, was du digital oder auf Disc besitzt.')}</p>
        </div>
      )}
      {items && items.length > 0 && !shown.length && <p className="text-sm text-slate-400">{t('Keine Treffer für diese Auswahl.')}</p>}

      {shown.length > 0 && (
        <ul id="film-copy-grid" className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 2xl:grid-cols-6 gap-3 sm:gap-4">
          {shown.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => (canEdit ? setEditing(c) : onOpenTitle?.(c.anime_id))}
                className="w-full text-left rounded-2xl overflow-hidden border border-slate-800 bg-slate-900/70 hover:border-slate-600 transition-colors">
                <div className="relative aspect-[2/3] bg-slate-950">
                  <CoverImage src={c.cover_image} className="w-full h-full object-cover" fallback={<span className="w-full h-full flex items-center justify-center"><Disc3 className="w-8 h-8 text-slate-400" aria-hidden="true" /></span>} />
                  <span className={`absolute top-2 left-2 text-[10px] font-bold px-2 py-0.5 rounded-md border ${FORMAT_TONES[c.format] || FORMAT_TONES.other}`}>{formatName(c.format)}</span>
                  {c.lent_to && <span className="absolute top-2 right-2 text-[10px] font-bold px-2 py-0.5 rounded-md border bg-slate-950/85 text-amber-200 border-amber-500/60">{t('Verliehen')}</span>}
                </div>
                <div className="p-2.5 space-y-1">
                  <p className="text-sm font-semibold text-white line-clamp-2">{c.title}</p>
                  <p className="text-[11px] text-slate-400 truncate">
                    {[c.season_year, c.steelbook ? t('Steelbook') : null, c.mediabook ? t('Mediabook') : null, c.boxset ? t('Boxset') : null, c.edition].filter(Boolean).join(' · ') || '\u00a0'}
                  </p>
                  <p className="text-[11px] text-slate-300 flex items-center gap-1 truncate">
                    <UserRound className="w-3 h-3 shrink-0" aria-hidden="true" /> {c.owner_name || t('Gemeinsam')}
                    {c.lent_to ? <span className="text-amber-200 truncate"> · {t('bei {name}', { name: c.lent_to })}</span> : null}
                  </p>
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}

      {editing && (
        <FilmCopyDialog
          copy={editing === 'new' || editing.newFor ? null : editing}
          initialTitleId={editing.newFor || null}
          titles={titles}
          shelves={shelves}
          user={user}
          onClose={() => setEditing(null)}
          onSaved={saved}
          onRemoved={removed}
        />
      )}
    </section>
  );
}
