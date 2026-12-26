import { useId, useState } from 'react';
import api from '../../utils/api';
import { t } from '../../i18n/index.js';
import CardFrame from '../cards/CardFrame';

const label = 'block text-xs font-semibold text-slate-300 mb-1';

/** "Eigenes Kino": name and link of a cinema without a programme in the app. `onSaved(cinema)`. */
export default function OwnCinemaDialog({ cinema, onClose, onSaved }) {
  const id = useId();
  const [form, setForm] = useState({ name: cinema?.name || '', url: cinema?.url || '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      onSaved((cinema ? await api.put(`/api/cinema/own/${cinema.id}`, form) : await api.post('/api/cinema/own', form)).cinema);
    } catch (err) {
      setError(err?.message || t('Speichern fehlgeschlagen'));
      setBusy(false);
    }
  };
  return (
    <CardFrame title={t('Eigenes Kino')} onClose={onClose} testId="cinema-own-dialog">
      <form className="space-y-4" onSubmit={save}>
        <p className="text-xs text-slate-400">{t('Für dieses Kino holt die App kein Programm. Du öffnest es über den Link und trägst ein, was du sehen möchtest.')}</p>
        <div>
          <label htmlFor={`${id}-name`} className={label}>{t('Name')}</label>
          <input id={`${id}-name`} className="input-field w-full" required maxLength={80} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </div>
        <div>
          <label htmlFor={`${id}-url`} className={label}>{t('Link zum Programm, wenn du magst')}</label>
          <input id={`${id}-url`} className="input-field w-full" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={500} value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} />
        </div>
        {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="btn-secondary text-sm px-4 py-2">{t('Abbrechen')}</button>
          <button type="submit" disabled={busy || !form.name.trim()} className="btn-primary text-sm px-4 py-2 disabled:opacity-50">{cinema ? t('Speichern') : t('Kino anlegen')}</button>
        </div>
      </form>
    </CardFrame>
  );
}
