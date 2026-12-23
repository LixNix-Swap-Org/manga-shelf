import { useId, useState } from 'react';
import { Camera, Loader2, Trash2 } from 'lucide-react';
import FilePickerButton from '../common/FilePickerButton';
import CoverImage from '../common/CoverImage';
import { languageName, withCurrent } from '../../utils/editions';
import { prepareImageForUpload } from '../../utils/imageResize';
import { apiFetch, errorFromResponse, readJson } from '../../utils/api';
import { notify } from '../../utils/notify';
import { t } from '../../i18n/index.js';
import { CARD_CONDITIONS, CARD_LANGUAGES, GRADERS, VARIANTS, lastCondition, rememberCondition, variantName } from './cardLabels';

const HOUSEHOLD = 'household';
const label = 'block text-xs font-semibold text-slate-300 mb-1';
const money = (value) => (value === null || value === undefined ? '' : Number(value).toFixed(2).replace('.', ','));

/** The form state of a stored copy, or of a new one of `card`. */
export function copyForm({ copy = null, card = null, set = null, user, shelfId = null }) {
  return {
    count: String(copy?.count ?? 1),
    variant: copy?.variant || card?.default_variant || 'normal',
    language: copy ? copy.language || '' : set?.lang || 'de',
    condition: copy ? copy.condition || '' : lastCondition(),
    owner: copy ? (copy.owner_user_id === null ? HOUSEHOLD : String(copy.owner_user_id)) : String(user?.id ?? ''),
    shelf: String(copy?.shelf_id ?? shelfId ?? ''),
    price: money(copy?.price),
    purchase_date: copy?.purchase_date || '',
    own_value: money(copy?.own_value),
    value_estimated: Boolean(copy?.value_estimated),
    grader: copy?.grader || '',
    grade: copy?.grade || '',
    cert: copy?.cert || '',
    photo: copy?.photo || '',
    notes: copy?.notes || ''
  };
}

/** The request body of POST /cards/:id/copies and PUT /cards/copies/:id. */
export function copyBody(form) {
  rememberCondition(form.condition);
  return {
    count: Number(form.count) || 0, variant: form.variant, language: form.language || null, condition: form.condition || null,
    owner_user_id: form.owner === HOUSEHOLD ? null : Number(form.owner) || null,
    price: form.price, purchase_date: form.purchase_date, own_value: form.own_value, value_estimated: form.value_estimated,
    grader: form.grader || null, grade: form.grade || null, cert: form.cert || null, photo: form.photo || null, notes: form.notes
  };
}

/** A button that takes or picks a photo and uploads it; `value` is its /uploads address or '', `shape` that of the small preview. */
export function PhotoField({ value, onChange, text, shape = 'aspect-[63/88]' }) {
  const [busy, setBusy] = useState(false);
  const pick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    try {
      const body = new FormData();
      body.append('image', await prepareImageForUpload(file));
      const res = await apiFetch('/api/upload', { method: 'POST', body });
      if (!res.ok) throw await errorFromResponse(res, t('Fehler beim Hochladen'));
      const data = await readJson(res);
      if (data?.url) onChange(data.url);
    } catch (err) {
      notify.error(err, { fallback: t('Upload-Fehler') });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex items-center gap-3">
      {value && <CoverImage src={value} className={`w-12 ${shape} object-cover rounded-md border border-slate-700`} />}
      <FilePickerButton accept="image/*" onChange={pick} disabled={busy} className="btn-secondary text-xs px-3 py-2 flex items-center gap-1.5">
        {busy ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Camera className="w-4 h-4" aria-hidden="true" />}
        {busy ? t('Wird hochgeladen…') : value ? t('Anderes Foto') : text}
      </FilePickerButton>
      {value && (
        <button type="button" onClick={() => onChange('')} className="hit-44 text-slate-400 hover:text-white p-1" aria-label={t('Foto entfernen')}><Trash2 className="w-4 h-4" aria-hidden="true" /></button>
      )}
    </div>
  );
}

/**
 * The fields of one copy (wireframe board 5): variant, language, condition, owner, price paid and grading; "Mehr Angaben"
 * holds count, own value, purchase date, photo and note. `photo` false where the card itself asks for one.
 */
export default function CopyFields({ form, onChange, copy = null, shelves, user, photo = true }) {
  const id = useId();
  const set = (name) => (e) => onChange({ ...form, [name]: e.target.value });
  const shelf = shelves.find((s) => String(s.id) === form.shelf) || shelves[0] || null;
  const people = (shelf?.people || []).filter((p) => user?.role === 'admin' || p.user_id === user?.id);
  const graded = Boolean(form.grader);
  const [typed, setTyped] = useState(Boolean(form.grader && !GRADERS.includes(form.grader)));
  const [more, setMore] = useState(() => Boolean(copy && (copy.own_value !== null || copy.purchase_date || copy.photo || copy.notes)));
  const pickGrader = (e) => {
    const value = e.target.value;
    setTyped(value === 'other');
    onChange({ ...form, grader: value === 'other' ? '' : value, count: value ? '1' : form.count });
  };
  return (
    <div className="space-y-3">
      <div className="grid gap-3 grid-cols-2 sm:grid-cols-3">
        <div>
          <label htmlFor={`${id}-variant`} className={label}>{t('Variante')}</label>
          <select id={`${id}-variant`} className="input-field w-full" value={form.variant} onChange={set('variant')}>
            {VARIANTS.map((v) => <option key={v} value={v}>{variantName(v)}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-language`} className={label}>{t('Sprache')}</label>
          <select id={`${id}-language`} className="input-field w-full" value={form.language} onChange={set('language')}>
            <option value="">–</option>
            {withCurrent(CARD_LANGUAGES, form.language).map((code) => <option key={code} value={code}>{languageName(code)}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-condition`} className={label}>{t('Zustand')}</label>
          <select id={`${id}-condition`} className="input-field w-full" value={form.condition} onChange={set('condition')}>
            <option value="">–</option>
            {withCurrent(CARD_CONDITIONS, form.condition).map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        {!copy && shelves.length > 1 && (
          <div>
            <label htmlFor={`${id}-shelf`} className={label}>{t('Regal')}</label>
            <select id={`${id}-shelf`} className="input-field w-full" value={shelf ? String(shelf.id) : ''} onChange={(e) => onChange({ ...form, shelf: e.target.value, owner: String(user?.id ?? '') })}>
              {shelves.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
        )}
        <div>
          <label htmlFor={`${id}-owner`} className={label}>{t('Für wen?')}</label>
          <select id={`${id}-owner`} className="input-field w-full" value={form.owner} onChange={set('owner')}>
            {people.map((p) => <option key={p.user_id} value={p.user_id}>{p.user_id === user?.id ? t('Für mich') : p.username}</option>)}
            {copy && copy.owner_user_id !== null && !people.some((p) => p.user_id === copy.owner_user_id) && <option value={copy.owner_user_id}>{copy.owner_name || t('Andere Person')}</option>}
            <option value={HOUSEHOLD}>{t('Gemeinsam')}</option>
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-price`} className={label}>{t('Bezahlt, wenn du magst')}</label>
          <input id={`${id}-price`} className="input-field w-full" inputMode="decimal" value={form.price} onChange={set('price')} placeholder={t('z. B. 1,50')} />
        </div>
        <div>
          <label htmlFor={`${id}-grader`} className={label}>{t('Bewertet')}</label>
          <select id={`${id}-grader`} className="input-field w-full" value={typed ? 'other' : form.grader} onChange={pickGrader}>
            <option value="">{t('Nein')}</option>
            {GRADERS.map((g) => <option key={g} value={g}>{g}</option>)}
            <option value="other">{t('Andere Firma')}</option>
          </select>
        </div>
        {typed && (
          <div>
            <label htmlFor={`${id}-grader-name`} className={label}>{t('Name der Firma')}</label>
            <input id={`${id}-grader-name`} className="input-field w-full" maxLength={30} value={form.grader} onChange={set('grader')} />
          </div>
        )}
        {graded && (
          <>
            <div>
              <label htmlFor={`${id}-grade`} className={label}>{t('Note')}</label>
              <input id={`${id}-grade`} className="input-field w-full" maxLength={20} value={form.grade} onChange={set('grade')} placeholder={t('z. B. 10 oder 9,5')} />
            </div>
            <div>
              <label htmlFor={`${id}-cert`} className={label}>{t('Zertifikatsnummer')}</label>
              <input id={`${id}-cert`} className="input-field w-full" maxLength={40} value={form.cert} onChange={set('cert')} />
            </div>
          </>
        )}
        {(graded || more) && (
          <div>
            <label htmlFor={`${id}-value`} className={label}>{t('Eigener Wert je Stück')}</label>
            <input id={`${id}-value`} className="input-field w-full" inputMode="decimal" value={form.own_value} onChange={set('own_value')} placeholder={t('z. B. 25,00')} />
          </div>
        )}
      </div>
      {(graded || more) && (
        <>
          {form.own_value.trim() !== '' && (
            <label className="flex items-center gap-2 text-sm text-slate-200">
              <input type="checkbox" className="h-4 w-4 accent-brand-500" checked={form.value_estimated} onChange={(e) => onChange({ ...form, value_estimated: e.target.checked })} /> {t('Der Wert ist nur geschätzt')}
            </label>
          )}
          <p className="text-xs text-slate-400">{graded ? t('Bewertete Karten zählen nur mit deinem eigenen Wert, der normale Kartenpreis passt dort nicht.') : t('Dein eigener Wert zählt statt des Preises von Cardmarket.')}</p>
        </>
      )}
      {more ? (
        <div className="grid gap-3 grid-cols-2 sm:grid-cols-3">
          {!graded && (
            <div>
              <label htmlFor={`${id}-count`} className={label}>{t('Anzahl')}</label>
              <input id={`${id}-count`} className="input-field w-full" inputMode="numeric" value={form.count} onChange={(e) => onChange({ ...form, count: e.target.value.replace(/\D/g, '').slice(0, 3) })} />
            </div>
          )}
          <div>
            <label htmlFor={`${id}-date`} className={label}>{t('Kaufdatum')}</label>
            <input id={`${id}-date`} type="date" className="input-field w-full" value={form.purchase_date} onChange={set('purchase_date')} />
          </div>
          <div className="col-span-2 sm:col-span-3">
            <label htmlFor={`${id}-notes`} className={label}>{t('Notiz')}</label>
            <textarea id={`${id}-notes`} rows={2} maxLength={2000} className="input-field w-full" value={form.notes} onChange={set('notes')} />
          </div>
          {photo && <div className="col-span-2 sm:col-span-3"><PhotoField value={form.photo} onChange={(url) => onChange({ ...form, photo: url })} text={t('Eigenes Foto')} /></div>}
        </div>
      ) : (
        <button type="button" onClick={() => setMore(true)} className="hit-44 text-xs font-semibold text-sky-300 hover:text-sky-200">{photo ? t('Mehr Angaben: Anzahl, eigener Wert, Foto, Notiz') : t('Mehr Angaben: Anzahl, eigener Wert, Notiz')}</button>
      )}
    </div>
  );
}
