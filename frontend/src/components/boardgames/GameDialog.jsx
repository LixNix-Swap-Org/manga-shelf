import { useId, useState } from 'react';
import { Trash2 } from 'lucide-react';
import api from '../../utils/api';
import { notify } from '../../utils/notify';
import { askConfirm } from '../modals/askConfirm';
import { t, tn } from '../../i18n/index.js';
import CardFrame from '../cards/CardFrame';
import { PhotoField } from '../cards/CopyFields';
import { personName } from './gameHelpers';

const HOUSEHOLD = 'household';
const label = 'block text-xs font-semibold text-slate-300 mb-1';
const NUMBERS = ['min_players', 'max_players', 'min_minutes', 'max_minutes', 'min_age'];

const initialForm = (game, baseId, user) => ({
  name: game?.name || '', image: game?.image || '', base: String(game?.base_id || baseId || ''),
  ...Object.fromEntries(NUMBERS.map((n) => [n, game?.[n] === null || game?.[n] === undefined ? '' : String(game[n])])),
  coop: Boolean(game?.coop), wished: Boolean(game?.wished), notes: game?.notes || '',
  owner: game ? (game.owner_user_id === null ? HOUSEHOLD : String(game.owner_user_id)) : String(user?.id ?? '')
});

/** Asks before a game goes and says what goes with it; true once it is deleted. */
export async function deleteGame(game, plays) {
  const expansions = game.expansions?.length || 0;
  const lost = [
    plays > 0 && tn('{n} eingetragene Partie', '{n} eingetragene Partien', plays), expansions > 0 && tn('{n} Erweiterung', '{n} Erweiterungen', expansions)
  ].filter(Boolean);
  const text = lost.length ? t('Damit werden auch gelöscht: {list}. Das lässt sich nicht rückgängig machen.', { list: lost.join(', ') }) : t('Das lässt sich nicht rückgängig machen.');
  if (!(await askConfirm(text, { title: t('„{name}“ löschen?', { name: game.name }), confirmLabel: t('Löschen') }))) return false;
  await api.del(`/api/boardgames/${game.id}?force=1`);
  notify.success(t('{name} gelöscht', { name: game.name }));
  return true;
}

/**
 * "Spiel hinzufügen" and "Bearbeiten" (wireframe board 3): only the name is needed. `bases` are the games an expansion can
 * belong to, `baseId` starts as an expansion of that game.
 */
export default function GameDialog({ game = null, baseId = null, bases, shelves, shelfId = null, user, onClose, onSaved, onDeleted }) {
  const id = useId();
  const [initial] = useState(() => initialForm(game, baseId, user));
  const [form, setForm] = useState(initial);
  const [shelf, setShelf] = useState(() => String(game?.shelf_id || bases.find((b) => b.id === baseId)?.shelf_id || shelfId || shelves[0]?.id || ''));
  const [busy, setBusy] = useState(false);
  const change = (name) => (e) => setForm({ ...form, [name]: e.target.value });
  const digits = (name, max) => (e) => setForm({ ...form, [name]: e.target.value.replace(/\D/g, '').slice(0, max) });
  const people = (shelves.find((s) => String(s.id) === shelf)?.people || []).filter((p) => user?.role === 'admin' || p.user_id === user?.id);
  const fitting = bases.filter((b) => String(b.shelf_id) === shelf && b.id !== game?.id);
  // a game with plays or expansions of its own stays a base game
  const mayExpand = !game || game.base_id !== null || (!game.plays && !game.expansions?.length);
  const dirty = Object.keys(initial).some((n) => form[n] !== initial[n]);

  const close = async () => {
    if (busy) return;
    if (dirty && !(await askConfirm(t('Deine Eingaben wurden noch nicht gespeichert und gehen verloren.'), { title: t('Ungespeicherte Änderungen verwerfen?'), confirmLabel: t('Verwerfen') }))) return;
    onClose();
  };
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    const body = {
      name: form.name, image: form.image || null, base_id: Number(form.base) || null, coop: form.coop, wished: Boolean(form.base) && form.wished, notes: form.notes,
      owner_user_id: form.owner === HOUSEHOLD ? null : Number(form.owner) || null, ...Object.fromEntries(NUMBERS.map((n) => [n, form[n] === '' ? null : Number(form[n])]))
    };
    try {
      const answer = game ? await api.put(`/api/boardgames/${game.id}`, body) : await api.post('/api/boardgames', { ...body, shelf_id: Number(shelf) || undefined });
      notify.success(game ? t('Gespeichert') : t('{name} hinzugefügt', { name: answer.game.name }));
      onSaved(answer.game);
    } catch (err) {
      notify.error(err);
      setBusy(false);
    }
  };
  const remove = async () => {
    setBusy(true);
    try {
      if (await deleteGame(game, game.plays)) onDeleted();
      else setBusy(false);
    } catch (err) {
      notify.error(err);
      setBusy(false);
    }
  };

  const number = (name, text, max, placeholder) => (
    <div>
      <label htmlFor={`${id}-${name}`} className={label}>{text}</label>
      <input id={`${id}-${name}`} className="input-field w-full" inputMode="numeric" value={form[name]} onChange={digits(name, max)} placeholder={placeholder} />
    </div>
  );
  return (
    <CardFrame title={game ? t('Spiel bearbeiten') : form.base ? t('Erweiterung hinzufügen') : t('Spiel hinzufügen')} onClose={close} testId="game-dialog">
      <form onSubmit={save} className="space-y-3">
        <div>
          <label htmlFor={`${id}-name`} className={label}>{t('Name')}</label>
          <input id={`${id}-name`} className="input-field w-full" required maxLength={150} autoFocus={!game} value={form.name} onChange={change('name')} placeholder={t('z. B. Zug um Zug')} />
        </div>
        <PhotoField value={form.image} onChange={(image) => setForm({ ...form, image })} text={t('Foto der Schachtel')} shape="aspect-square" />
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {number('min_players', t('Personen von'), 2, '2')}
          {number('max_players', t('Personen bis'), 2, '5')}
          {number('min_minutes', t('Minuten von'), 4, '30')}
          {number('max_minutes', t('Minuten bis'), 4, '60')}
          {number('min_age', t('Alter ab'), 2, '8')}
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-200">
          <input type="checkbox" className="h-4 w-4 accent-brand-500" checked={form.coop} onChange={(e) => setForm({ ...form, coop: e.target.checked })} /> {t('Alle spielen zusammen gegen das Spiel')}
        </label>
        <div className="grid sm:grid-cols-2 gap-3">
          {!game && shelves.length > 1 && (
            <div>
              <label htmlFor={`${id}-shelf`} className={label}>{t('Regal')}</label>
              <select id={`${id}-shelf`} className="input-field w-full" value={shelf} onChange={(e) => { setShelf(e.target.value); setForm({ ...form, base: '', owner: String(user?.id ?? '') }); }}>
                {shelves.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
          )}
          <div>
            <label htmlFor={`${id}-owner`} className={label}>{t('Wem gehört es?')}</label>
            <select id={`${id}-owner`} className="input-field w-full" value={form.owner} onChange={change('owner')}>
              {people.map((p) => <option key={p.user_id} value={p.user_id}>{p.user_id === user?.id ? t('Mir') : p.username}</option>)}
              {game && game.owner_user_id !== null && !people.some((p) => p.user_id === game.owner_user_id) && <option value={game.owner_user_id}>{personName(game.owner_name)}</option>}
              <option value={HOUSEHOLD}>{t('Gemeinsam')}</option>
            </select>
          </div>
          {mayExpand && fitting.length > 0 && (
            <div>
              <label htmlFor={`${id}-base`} className={label}>{t('Erweiterung von')}</label>
              <select id={`${id}-base`} className="input-field w-full" value={form.base} onChange={change('base')}>
                <option value="">{t('Eigenes Spiel, keine Erweiterung')}</option>
                {fitting.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </div>
          )}
        </div>
        {form.base && !game?.lent && (
          <label className="flex items-center gap-2 text-sm text-slate-200">
            <input type="checkbox" className="h-4 w-4 accent-brand-500" checked={form.wished} onChange={(e) => setForm({ ...form, wished: e.target.checked })} /> {t('Steht erst auf der Wunschliste')}
          </label>
        )}
        <div>
          <label htmlFor={`${id}-notes`} className={label}>{t('Notiz')}</label>
          <textarea id={`${id}-notes`} className="input-field w-full" rows={2} maxLength={2000} value={form.notes} onChange={change('notes')} placeholder={t('z. B. Regeln liegen im Deckel')} />
        </div>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {game && <button type="button" onClick={remove} disabled={busy} className="btn-secondary text-sm px-3 py-2 flex items-center gap-1.5 text-rose-200 border-rose-500/40"><Trash2 className="w-4 h-4" aria-hidden="true" /> {t('Löschen')}</button>}
          <button type="button" onClick={close} disabled={busy} className="btn-secondary text-sm px-4 py-2 ml-auto">{t('Abbrechen')}</button>
          <button type="submit" disabled={busy || !form.name.trim()} className="btn-primary text-sm px-4 py-2">{game ? t('Speichern') : t('Hinzufügen')}</button>
        </div>
      </form>
    </CardFrame>
  );
}
