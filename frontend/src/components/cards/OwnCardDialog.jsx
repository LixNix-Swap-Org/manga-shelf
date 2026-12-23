import { useId, useState } from 'react';
import api from '../../utils/api';
import { notify } from '../../utils/notify';
import { askConfirm } from '../modals/askConfirm';
import { languageName } from '../../utils/editions';
import { t } from '../../i18n/index.js';
import CardFrame from './CardFrame';
import CopyFields, { PhotoField, copyBody, copyForm } from './CopyFields';
import { setName } from './cardLabels';

const label = 'block text-xs font-semibold text-slate-300 mb-1';

/**
 * An own card: of another game, or one the card database does not know. New, it is entered as owned at once (unless the
 * box is cleared); `card` edits an existing one. `setId` is the set it starts in, '' the loose own cards.
 */
export default function OwnCardDialog({ card = null, sets, setId = '', shelves, shelfId, user, onClose, onSaved }) {
  const id = useId();
  const [fields, setFields] = useState({ name: card?.name || '', number: card?.number || '', rarity: card?.rarity || '', image: card?.image || '', set: String(setId || '') });
  const [have, setHave] = useState(true);
  const chosen = sets.find((s) => String(s.id) === fields.set) || null;
  const fitting = chosen?.shelf_id ? shelves.filter((s) => s.id === chosen.shelf_id) : shelves;
  const [form, setForm] = useState(() => copyForm({ set: chosen, user, shelfId: chosen?.shelf_id || shelfId || shelves[0]?.id }));
  const [busy, setBusy] = useState(false);
  const change = (name) => (e) => setFields({ ...fields, [name]: e.target.value });

  const close = async () => {
    if (busy) return;
    const dirty = card
      ? ['name', 'number', 'rarity', 'image'].some((n) => fields[n] !== (card[n] || ''))
      : Boolean(fields.name.trim() || fields.number.trim() || fields.image);
    if (dirty && !(await askConfirm(t('Deine Eingaben wurden noch nicht gespeichert und gehen verloren.'), { title: t('Ungespeicherte Änderungen verwerfen?'), confirmLabel: t('Verwerfen') }))) return;
    onClose();
  };

  const save = async (e) => {
    e.preventDefault();
    if (!card && have && form.grader && !form.grade.trim()) { notify.error(t('Bitte die Note angeben')); return; }
    setBusy(true);
    const body = { name: fields.name, number: fields.number, rarity: fields.rarity, image: fields.image || null };
    try {
      if (card) {
        await api.put(`/api/cards/own/${card.id}`, body);
        notify.success(t('Gespeichert'));
        onSaved(null);
      } else {
        const shelf = chosen?.shelf_id || Number(form.shelf) || undefined;
        const answer = await api.post('/api/cards/own', { ...body, set_id: chosen ? chosen.id : null, shelf_id: shelf, ...(have ? { copy: copyBody(form) } : {}) });
        notify.success(t('{name} eingetragen', { name: answer.card.name }));
        onSaved(answer.card);
      }
    } catch (err) {
      notify.error(err);
      setBusy(false);
    }
  };

  return (
    <CardFrame title={card ? t('Karte bearbeiten') : t('Eigene Karte')} onClose={close} testId="own-card-dialog">
      <form onSubmit={save} className="space-y-3">
        {!card && <p className="text-xs text-slate-400">{t('Für jede Karte, die nicht in der Kartendatenbank steht: andere Spiele, neue Promos, Sammelbilder.')}</p>}
        <div>
          <label htmlFor={`${id}-name`} className={label}>{t('Name der Karte')}</label>
          <input id={`${id}-name`} className="input-field w-full" required maxLength={150} value={fields.name} onChange={change('name')} autoFocus={!card} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor={`${id}-number`} className={label}>{t('Nummer, wenn es eine gibt')}</label>
            <input id={`${id}-number`} className="input-field w-full" maxLength={20} value={fields.number} onChange={change('number')} placeholder={t('z. B. LOB-001')} />
          </div>
          <div>
            <label htmlFor={`${id}-rarity`} className={label}>{t('Seltenheit')}</label>
            <input id={`${id}-rarity`} className="input-field w-full" maxLength={60} value={fields.rarity} onChange={change('rarity')} placeholder={t('z. B. Ultra Rare')} />
          </div>
          {!card && (
            <div className="col-span-2">
              <label htmlFor={`${id}-set`} className={label}>{t('Set')}</label>
              <select id={`${id}-set`} className="input-field w-full" value={fields.set} onChange={(e) => {
                setFields({ ...fields, set: e.target.value });
                const next = sets.find((s) => String(s.id) === e.target.value);
                if (next?.shelf_id) setForm({ ...form, shelf: String(next.shelf_id) });
              }}>
                <option value="">{t('Ohne Set (Eigene Karten)')}</option>
                {sets.filter((s) => !s.loose).map((s) => <option key={s.id} value={s.id}>{setName(s)}{s.lang === 'ja' ? ` (${s.code}, ${languageName('ja')})` : ''}</option>)}
              </select>
            </div>
          )}
        </div>
        <PhotoField value={fields.image} onChange={(url) => setFields({ ...fields, image: url })} text={t('Foto der Karte')} />
        {!card && (
          <label className="flex items-center gap-2 text-sm text-slate-200">
            <input type="checkbox" className="h-4 w-4 accent-brand-500" checked={have} onChange={(e) => setHave(e.target.checked)} /> {t('Ich habe diese Karte')}
          </label>
        )}
        {!card && have && <CopyFields form={form} onChange={setForm} shelves={fitting} user={user} photo={false} />}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={close} disabled={busy} className="btn-secondary text-sm px-4 py-2">{t('Abbrechen')}</button>
          <button type="submit" disabled={busy || !fields.name.trim()} className="btn-primary text-sm px-4 py-2 disabled:opacity-50">{card ? t('Speichern') : t('Eintragen')}</button>
        </div>
      </form>
    </CardFrame>
  );
}
