import { useId, useState } from 'react';
import api from '../../utils/api';
import { notify } from '../../utils/notify';
import { t } from '../../i18n/index.js';
import CardFrame from './CardFrame';
import { GAMES, setName } from './cardLabels';

const label = 'block text-xs font-semibold text-slate-300 mb-1';

/** Name, game and size of an own set. */
export default function EditSetDialog({ set, onClose, onSaved }) {
  const id = useId();
  const [form, setForm] = useState({ name: setName(set), game: set.game || '', official: set.official ? String(set.official) : '' });
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      // an unchanged name of "Eigene Karten" stays out, so the set keeps being the one for loose cards
      const { name, ...rest } = form;
      await api.put(`/api/cards/sets/${set.id}`, name.trim() === setName(set) ? rest : form);
      notify.success(t('Gespeichert'));
      onSaved();
    } catch (err) {
      notify.error(err);
      setBusy(false);
    }
  };
  return (
    <CardFrame title={t('Set bearbeiten')} onClose={onClose} size="max-w-md">
      <form onSubmit={save} className="space-y-3">
        <div>
          <label htmlFor={`${id}-name`} className={label}>{t('Name des Sets')}</label>
          <input id={`${id}-name`} className="input-field w-full" required maxLength={100} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor={`${id}-game`} className={label}>{t('Spiel')}</label>
            <input id={`${id}-game`} className="input-field w-full" maxLength={60} list={`${id}-games`} value={form.game} onChange={(e) => setForm({ ...form, game: e.target.value })} />
            <datalist id={`${id}-games`}>{GAMES.map((g) => <option key={g} value={g} />)}</datalist>
          </div>
          <div>
            <label htmlFor={`${id}-official`} className={label}>{t('Karten im Set, wenn bekannt')}</label>
            <input id={`${id}-official`} className="input-field w-full" inputMode="numeric" value={form.official} onChange={(e) => setForm({ ...form, official: e.target.value.replace(/\D/g, '').slice(0, 4) })} />
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="btn-secondary text-sm px-4 py-2">{t('Abbrechen')}</button>
          <button type="submit" disabled={busy || !form.name.trim()} className="btn-primary text-sm px-4 py-2 disabled:opacity-50">{t('Speichern')}</button>
        </div>
      </form>
    </CardFrame>
  );
}
