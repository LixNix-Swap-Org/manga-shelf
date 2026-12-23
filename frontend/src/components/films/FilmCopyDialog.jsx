import { useId, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Disc3, Trash2, X } from 'lucide-react';
import useDialogA11y from '../../hooks/useDialogA11y';
import api from '../../utils/api';
import { askConfirm } from '../modals/askConfirm';
import useLendRecent from '../../hooks/useLendRecent';
import { formatDate } from '../../utils/format';
import { notify } from '../../utils/notify';
import { CONDITION_VALUES, conditionLabel } from '../../utils/enumLabels';
import { displayTitle, kindLabel } from '../../utils/animeHelpers';
import { t } from '../../i18n/index.js';
import { MEDIA_FORMATS, formatName } from './filmLabels';

const HOUSEHOLD = 'household';

const label = 'block text-xs font-semibold text-slate-300 mb-1';

// 12.5 -> "12,50", 9 -> "9"
const priceText = (value) => (Number.isInteger(Number(value)) ? String(value) : Number(value).toFixed(2).replace('.', ','));

function initialForm(copy, userId, titleId) {
  return {
    anime_id: copy?.anime_id || titleId ? String(copy?.anime_id || titleId) : '',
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
    price: copy?.price !== null && copy?.price !== undefined ? priceText(copy.price) : '',
    purchase_date: copy?.purchase_date || '',
    location: copy?.location || '',
    notes: copy?.notes || '',
    // null = not lent; { user_id } or { name } = the borrower; `keep` while the stored lending stays as it is
    lend: copy?.lent_to ? 'keep' : null
  };
}

// how many people the "Verleihen" box offers as one-tap chips ("Zuletzt" first, then the shelf's other people)
const LEND_CHIPS = 5;

/**
 * The one-tap borrowers of the box: the person lent to last and the last names without an account (useLendRecent, the
 * same list as the manga owner menu), then the shelf's other accounts; never the copy's owner. [{ key, name, lent }]
 */
export function lendChips(recent, people, ownerId) {
  const out = [];
  const seen = new Set();
  const add = (key, name, lent) => {
    if (!name || seen.has(key) || out.length >= LEND_CHIPS) return;
    seen.add(key);
    out.push({ key, name, lent });
  };
  const owner = ownerId ? Number(ownerId) : null;
  if (recent?.last && !(recent.last.user_id && Number(recent.last.user_id) === owner)) {
    const l = recent.last;
    add(l.user_id ? `u${l.user_id}` : `n${l.name.toLowerCase()}`, l.name, l.user_id ? { user_id: l.user_id } : { name: l.name });
  }
  for (const name of recent?.names || []) add(`n${name.toLowerCase()}`, name, { name });
  for (const p of people || []) if (Number(p.user_id) !== owner) add(`u${p.user_id}`, p.username, { user_id: p.user_id });
  return out;
}

/**
 * "Zur Sammlung hinzufügen" / editing one copy of the module "Filme & Serien" (board 2 of the wireframe). A digital copy
 * only asks where it was bought and for how much; discs also ask edition, EAN, condition, place and lending.
 */
export default function FilmCopyDialog({ copy = null, initialTitleId = null, titles, shelves, user, onClose, onSaved, onRemoved }) {
  const ids = useId();
  const [initial] = useState(() => initialForm(copy, user?.id, initialTitleId));
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  const set = (name, value) => setForm((prev) => ({ ...prev, [name]: value }));
  const editable = useMemo(() => (shelves || []).filter((s) => s.role === 'owner' || s.role === 'editor'), [shelves]);
  const shelf = editable.find((s) => String(s.id) === form.shelf_id) || editable[0] || null;
  const admin = user?.role === 'admin';
  const people = (shelf?.people || []).filter((p) => admin || p.user_id === user?.id);
  const digital = form.format === 'digital';
  const recent = useLendRecent(user);
  const [otherName, setOtherName] = useState(null); // the typed name of "Andere Person …" while its field is open
  const ownerId = form.owner === HOUSEHOLD ? null : form.owner;
  const chips = lendChips(recent, shelf?.people || [], ownerId);
  const dirty = Boolean(otherName?.trim()) || Object.keys(initial).some((name) => form[name] !== initial[name]);
  // also covers "Zurückbekommen": it only counts with "Speichern"
  const close = async () => {
    if (busy) return;
    if (dirty && !(await askConfirm(t('Deine Eingaben wurden noch nicht gespeichert und gehen verloren.'), {
      title: t('Ungespeicherte Änderungen verwerfen?'), confirmLabel: t('Verwerfen')
    }))) return;
    onClose();
  };
  const dialogRef = useDialogA11y(true, { onClose: close });
  const lendName = form.lend === 'keep' ? copy?.lent_to : form.lend ? (form.lend.name || chips.find((c) => c.lent.user_id === form.lend.user_id)?.name || '') : '';

  // what "Digital" does not keep, by name, as the form holds it now
  const lostToDigital = () => [
    form.steelbook && t('Steelbook'), form.mediabook && t('Mediabook'), form.boxset && t('Boxset'), form.discs && t('Discs'), form.ean && t('EAN'),
    form.condition && t('Zustand'), form.location && t('Lagerort'), (form.lend || otherName?.trim()) && t('Verliehen an {name}', { name: lendName || otherName.trim() })
  ].filter(Boolean);

  const save = async (e) => {
    e.preventDefault();
    if (!form.anime_id) return notify.error(t('Bitte einen Film oder eine Serie wählen'));
    if (!form.format) return notify.error(t('Bitte ein Format wählen'));
    const lost = digital ? lostToDigital() : [];
    if (lost.length && !(await askConfirm(t('„Digital“ behält diese Angaben nicht: {list}.', { list: lost.join(', ') }), {
      title: t('Auf „Digital“ umstellen?'), confirmLabel: t('Trotzdem speichern')
    }))) return undefined;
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
      const typed = otherName !== null ? otherName.trim() : '';
      if (typed) body.lent = { name: typed };
      else if (form.lend !== 'keep' && (form.lend || copy?.lent_to)) body.lent = form.lend || null;
    }
    setBusy(true);
    try {
      const answer = copy
        ? await api.put(`/api/films/copies/${copy.id}`, body)
        : await api.post('/api/films/copies', { ...body, anime_id: Number(form.anime_id), shelf_id: shelf ? shelf.id : undefined });
      notify.success(copy ? t('Gespeichert') : t('Zur Sammlung hinzugefügt'));
      if (body.lent) recent.refresh();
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
      onClick={(e) => { if (e.target === e.currentTarget) close(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }}
      className="outline-none dialog-overlay z-50 bg-black/80 backdrop-blur-sm animate-fade-in">
      <form onSubmit={save} className="dialog-box glass-panel max-w-2xl rounded-2xl sm:rounded-3xl border border-slate-700/80 shadow-2xl p-5 sm:p-7 space-y-4" data-testid="film-copy-dialog">
        <div className="flex items-start justify-between gap-3">
          <h2 id={`${ids}-title`} className="text-lg font-bold text-white flex items-center gap-2">
            <Disc3 className="w-5 h-5 text-sky-300" aria-hidden="true" /> {copy ? t('Exemplar bearbeiten') : t('Zur Sammlung hinzufügen')}
          </h2>
          <button type="button" onClick={close} aria-label={t('Schließen')} className="hit-44 text-slate-400 hover:text-white p-1"><X className="w-5 h-5" aria-hidden="true" /></button>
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
            <input id={`${ids}-store`} maxLength={200} className="input-field w-full" value={form.store} onChange={(e) => set('store', e.target.value)} placeholder={digital ? t('z. B. Apple TV, Amazon') : t('z. B. Saturn, Amazon')} />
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
                <input id={`${ids}-edition`} maxLength={200} className="input-field w-full" value={form.edition} onChange={(e) => set('edition', e.target.value)} placeholder={t('z. B. Limited Collector’s Edition')} />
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
                <input id={`${ids}-location`} maxLength={200} className="input-field w-full" value={form.location} onChange={(e) => set('location', e.target.value)} placeholder={t('z. B. Wohnzimmer, Regal 2')} />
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
          {!digital && (
            <fieldset className="sm:col-span-2 rounded-xl border border-slate-700/70 bg-slate-950/40 p-3" data-testid="film-lend">
              <legend className="px-1 text-xs font-semibold text-slate-300">{t('Verleihen')}</legend>
              {form.lend ? (
                <div className="flex flex-wrap items-center gap-2 text-sm text-slate-200">
                  <span>
                    {form.lend === 'keep' && copy?.lent_at
                      ? t('Verliehen an {name} seit {date}', { name: lendName, date: formatDate(copy.lent_at) })
                      : t('Wird an {name} verliehen', { name: lendName })}
                  </span>
                  <button type="button" onClick={() => set('lend', null)} className="btn-secondary text-xs px-3 py-1.5 ml-auto">
                    {form.lend === 'keep' ? t('Zurückbekommen') : t('Doch nicht verleihen')}
                  </button>
                </div>
              ) : otherName !== null ? (
                <div className="flex flex-wrap items-center gap-2">
                  <label htmlFor={`${ids}-lend-name`} className="sr-only">{t('Name')}</label>
                  <input id={`${ids}-lend-name`} className="input-field text-base sm:text-sm !w-auto flex-1 min-w-[10rem]" value={otherName} autoFocus
                    onChange={(e) => setOtherName(e.target.value)} placeholder={t('Name der Person')} maxLength={100} />
                  <button type="button" onClick={() => setOtherName(null)} className="btn-secondary text-xs px-3 py-1.5">{t('Abbrechen')}</button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  {chips.length > 0 && <span className="text-xs text-slate-400">{t('Zuletzt:')}</span>}
                  {chips.map((c) => (
                    <button key={c.key} type="button" onClick={() => set('lend', c.lent)}
                      className="text-xs px-3 py-1.5 rounded-full border border-slate-700 text-slate-200 hover:text-white hover:border-slate-500">
                      {c.name}
                    </button>
                  ))}
                  <button type="button" onClick={() => setOtherName('')} className="text-xs font-semibold text-sky-300 hover:text-sky-200 ml-auto">
                    {t('Andere Person …')}
                  </button>
                </div>
              )}
              <p className="text-xs text-slate-400 mt-2">{t('Gleiche Leihfrist und Erinnerung wie bei Manga-Bänden.')}</p>
            </fieldset>
          )}
          <div className="sm:col-span-2">
            <label htmlFor={`${ids}-notes`} className={label}>{t('Notiz')}</label>
            <textarea id={`${ids}-notes`} maxLength={2000} className="input-field w-full" rows={2} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          {copy ? (
            <button type="button" onClick={remove} disabled={busy} className="btn-secondary text-xs px-3 py-2 flex items-center gap-1.5 text-rose-200 border-rose-500/40">
              <Trash2 className="w-4 h-4" aria-hidden="true" /> {t('Aus der Sammlung entfernen')}
            </button>
          ) : <span />}
          <div className="flex gap-2">
            <button type="button" onClick={close} disabled={busy} className="btn-secondary text-xs px-4 py-2">{t('Abbrechen')}</button>
            <button type="submit" disabled={busy} className="btn-primary text-xs px-4 py-2">{copy ? t('Speichern') : t('Hinzufügen')}</button>
          </div>
        </div>
      </form>
    </div>,
    document.body
  );
}
