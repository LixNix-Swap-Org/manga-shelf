import { useId, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Disc3, Trash2, X } from 'lucide-react';
import useDialogA11y from '../../hooks/useDialogA11y';
import api from '../../utils/api';
import { notify } from '../../utils/notify';
import { CONDITION_VALUES, conditionLabel } from '../../utils/enumLabels';
import { displayTitle, kindLabel } from '../../utils/animeHelpers';
import { t } from '../../i18n/index.js';
import { MEDIA_FORMATS, formatName } from './filmLabels';

const HOUSEHOLD = 'household';

const label = 'block text-xs font-semibold text-slate-300 mb-1';

function initialForm(copy, userId) {
  return {
    anime_id: copy?.anime_id ? String(copy.anime_id) : '',
    shelf_id: copy?.shelf_id ? String(copy.shelf_id) : '',
    format: copy?.format || '',
    owner: copy ? (copy.owner_user_id ? String(copy.owner_user_id) : HOUSEHOLD) : String(userId || ''),
    edition: copy?.edition || '',
    steelbook: Boolean(copy?.steelbook),
    mediabook: Boolean(copy?.mediabook),
    boxset: Boolean(copy?.boxset),
    discs: copy?.discs ? String(copy.discs) : '',
    ean: copy?.ean || '',
    condition: copy?.condition || '',
    store: copy?.store || '',
    price: copy?.price !== null && copy?.price !== undefined ? String(copy.price).replace('.', ',') : '',
    purchase_date: copy?.purchase_date || '',
    location: copy?.location || '',
    notes: copy?.notes || '',
    lent: copy?.lent_to || ''
  };
}

/**
 * "Zur Sammlung hinzufügen" / editing one copy of the module "Filme & Serien" (board 2 of the wireframe). A digital copy
 * only asks where it was bought and for how much; discs also ask edition, EAN, condition, place and lending.
 */
export default function FilmCopyDialog({ copy = null, titles, shelves, user, onClose, onSaved, onRemoved }) {
  const ids = useId();
  const [form, setForm] = useState(() => initialForm(copy, user?.id));
  const [busy, setBusy] = useState(false);
  const dialogRef = useDialogA11y(true, { onClose: () => { if (!busy) onClose(); } });
  const set = (name, value) => setForm((prev) => ({ ...prev, [name]: value }));
  const editable = useMemo(() => (shelves || []).filter((s) => s.role === 'owner' || s.role === 'editor'), [shelves]);
  const shelf = editable.find((s) => String(s.id) === form.shelf_id) || editable[0] || null;
  const admin = user?.role === 'admin';
  const people = (shelf?.people || []).filter((p) => admin || p.user_id === user?.id);
  const digital = form.format === 'digital';

  const save = async (e) => {
    e.preventDefault();
    if (!form.anime_id) return notify.error(t('Bitte einen Film oder eine Serie wählen'));
    if (!form.format) return notify.error(t('Bitte ein Format wählen'));
    const body = {
      format: form.format,
      owner_user_id: form.owner === HOUSEHOLD ? null : Number(form.owner) || null,
      edition: form.edition, store: form.store, price: form.price, purchase_date: form.purchase_date, notes: form.notes
    };
    if (!digital) {
      Object.assign(body, {
        steelbook: form.steelbook, mediabook: form.mediabook, boxset: form.boxset, discs: form.discs, ean: form.ean,
        condition: form.condition, location: form.location
      });
      const lentBefore = copy?.lent_to || '';
      if (form.lent.trim() !== lentBefore) body.lent = form.lent.trim() ? { name: form.lent.trim() } : null;
    }
    setBusy(true);
    try {
      const answer = copy
        ? await api.put(`/api/films/copies/${copy.id}`, body)
        : await api.post('/api/films/copies', { ...body, anime_id: Number(form.anime_id), shelf_id: shelf ? shelf.id : undefined });
      notify.success(copy ? t('Gespeichert') : t('Zur Sammlung hinzugefügt'));
      onSaved(answer.copy);
    } catch (err) {
      notify.error(err);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      const answer = await api.del(`/api/films/copies/${copy.id}`);
      onRemoved(answer.copy);
    } catch (err) {
      notify.error(err);
      setBusy(false);
    }
  };

  return createPortal(
    <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={`${ids}-title`} tabIndex={-1}
      onClick={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}
      className="outline-none dialog-overlay z-50 bg-black/80 backdrop-blur-sm animate-fade-in">
      <form onSubmit={save} className="dialog-box glass-panel max-w-2xl rounded-2xl sm:rounded-3xl border border-slate-700/80 shadow-2xl p-5 sm:p-7 space-y-4" data-testid="film-copy-dialog">
        <div className="flex items-start justify-between gap-3">
          <h2 id={`${ids}-title`} className="text-lg font-bold text-white flex items-center gap-2">
            <Disc3 className="w-5 h-5 text-sky-300" aria-hidden="true" /> {copy ? t('Exemplar bearbeiten') : t('Zur Sammlung hinzufügen')}
          </h2>
          <button type="button" onClick={onClose} aria-label={t('Schließen')} className="hit-44 text-slate-400 hover:text-white p-1"><X className="w-5 h-5" aria-hidden="true" /></button>
        </div>

        <div>
          <label htmlFor={`${ids}-title-pick`} className={label}>{t('Film oder Serie')}</label>
          {copy ? (
            <p className="text-sm text-white font-semibold">{copy.title}</p>
          ) : (
            <select id={`${ids}-title-pick`} className="input-field w-full" value={form.anime_id} onChange={(e) => set('anime_id', e.target.value)} required>
              <option value="">{t('Bitte wählen…')}</option>
              {titles.map((x) => <option key={x.id} value={x.id}>{displayTitle(x)}{x.season_year ? ` (${x.season_year})` : ''} · {kindLabel(x.kind)}</option>)}
            </select>
          )}
          {!copy && !titles.length && <p className="text-xs text-slate-400 mt-1">{t('Lege den Titel zuerst unter „Liste“ an.')}</p>}
        </div>

        <fieldset>
          <legend className={label}>{t('Format')}</legend>
          <div className="flex flex-wrap gap-1.5">
            {MEDIA_FORMATS.map((f) => (
              <button key={f} type="button" aria-pressed={form.format === f} onClick={() => set('format', f)}
                className={`text-xs px-3 py-1.5 rounded-full border ${form.format === f ? 'bg-brand-600/30 border-brand-500/60 text-white' : 'border-slate-700 text-slate-300 hover:text-white'}`}>
                {formatName(f)}
              </button>
            ))}
          </div>
          {digital && <p className="text-xs text-slate-400 mt-1.5">{t('Digital fragt nur, wo du es gekauft hast und was es gekostet hat.')}</p>}
        </fieldset>

        <div className="grid gap-3 sm:grid-cols-2">
          {!copy && editable.length > 1 && (
            <div>
              <label htmlFor={`${ids}-shelf`} className={label}>{t('Regal')}</label>
              <select id={`${ids}-shelf`} className="input-field w-full" value={shelf ? String(shelf.id) : ''} onChange={(e) => set('shelf_id', e.target.value)}>
                {editable.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
          )}
          <div>
            <label htmlFor={`${ids}-owner`} className={label}>{t('Für wen?')}</label>
            <select id={`${ids}-owner`} className="input-field w-full" value={form.owner} onChange={(e) => set('owner', e.target.value)}>
              {people.map((p) => <option key={p.user_id} value={p.user_id}>{p.user_id === user?.id ? t('Für mich') : p.username}</option>)}
              {copy && copy.owner_user_id && !people.some((p) => p.user_id === copy.owner_user_id) && <option value={copy.owner_user_id}>{copy.owner_name || t('Andere Person')}</option>}
              <option value={HOUSEHOLD}>{t('Gemeinsam')}</option>
            </select>
          </div>
          <div>
            <label htmlFor={`${ids}-store`} className={label}>{t('Gekauft bei')}</label>
            <input id={`${ids}-store`} className="input-field w-full" value={form.store} onChange={(e) => set('store', e.target.value)} placeholder={digital ? t('z. B. Apple TV, Amazon') : t('z. B. Saturn, Amazon')} />
          </div>
          <div>
            <label htmlFor={`${ids}-price`} className={label}>{t('Preis')}</label>
            <input id={`${ids}-price`} className="input-field w-full" inputMode="decimal" value={form.price} onChange={(e) => set('price', e.target.value)} placeholder="9,99" />
          </div>
          <div>
            <label htmlFor={`${ids}-date`} className={label}>{t('Kaufdatum')}</label>
            <input id={`${ids}-date`} type="date" className="input-field w-full" value={form.purchase_date} onChange={(e) => set('purchase_date', e.target.value)} />
          </div>
          {!digital && (
            <>
              <div>
                <label htmlFor={`${ids}-edition`} className={label}>{t('Edition')}</label>
                <input id={`${ids}-edition`} className="input-field w-full" value={form.edition} onChange={(e) => set('edition', e.target.value)} placeholder={t('z. B. Limited Collector’s Edition')} />
              </div>
              <div>
                <label htmlFor={`${ids}-discs`} className={label}>{t('Discs')}</label>
                <input id={`${ids}-discs`} className="input-field w-full" inputMode="numeric" value={form.discs} onChange={(e) => set('discs', e.target.value.replace(/\D/g, ''))} />
              </div>
              <div>
                <label htmlFor={`${ids}-ean`} className={label}>{t('EAN')}</label>
                <input id={`${ids}-ean`} className="input-field w-full" inputMode="numeric" value={form.ean} onChange={(e) => set('ean', e.target.value)} />
              </div>
              <div>
                <label htmlFor={`${ids}-condition`} className={label}>{t('Zustand')}</label>
                <select id={`${ids}-condition`} className="input-field w-full" value={form.condition} onChange={(e) => set('condition', e.target.value)}>
                  <option value="">–</option>
                  {CONDITION_VALUES.map((c) => <option key={c} value={c}>{conditionLabel(c)}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor={`${ids}-location`} className={label}>{t('Lagerort')}</label>
                <input id={`${ids}-location`} className="input-field w-full" value={form.location} onChange={(e) => set('location', e.target.value)} placeholder={t('z. B. Wohnzimmer, Regal 2')} />
              </div>
              <div>
                <label htmlFor={`${ids}-lent`} className={label}>{t('Verliehen an')}</label>
                <input id={`${ids}-lent`} className="input-field w-full" value={form.lent} onChange={(e) => set('lent', e.target.value)} placeholder={t('Name, leer = nicht verliehen')} />
              </div>
              <fieldset className="sm:col-span-2 flex flex-wrap gap-4">
                <legend className="sr-only">{t('Ausgabe')}</legend>
                {[['steelbook', t('Steelbook')], ['mediabook', t('Mediabook')], ['boxset', t('Boxset')]].map(([name, text]) => (
                  <label key={name} className="flex items-center gap-2 text-sm text-slate-200">
                    <input type="checkbox" className="h-4 w-4 accent-brand-500" checked={form[name]} onChange={(e) => set(name, e.target.checked)} /> {text}
                  </label>
                ))}
              </fieldset>
            </>
          )}
          <div className="sm:col-span-2">
            <label htmlFor={`${ids}-notes`} className={label}>{t('Notiz')}</label>
            <textarea id={`${ids}-notes`} className="input-field w-full" rows={2} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          {copy ? (
            <button type="button" onClick={remove} disabled={busy} className="btn-secondary text-xs px-3 py-2 flex items-center gap-1.5 text-rose-200 border-rose-500/40">
              <Trash2 className="w-4 h-4" aria-hidden="true" /> {t('Aus der Sammlung entfernen')}
            </button>
          ) : <span />}
          <div className="flex gap-2">
            <button type="button" onClick={onClose} disabled={busy} className="btn-secondary text-xs px-4 py-2">{t('Abbrechen')}</button>
            <button type="submit" disabled={busy} className="btn-primary text-xs px-4 py-2">{copy ? t('Speichern') : t('Hinzufügen')}</button>
          </div>
        </div>
      </form>
    </div>,
    document.body
  );
}
