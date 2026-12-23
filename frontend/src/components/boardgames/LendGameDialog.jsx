import { useState } from 'react';
import api from '../../utils/api';
import { notify, UNDO_MS } from '../../utils/notify';
import useLendRecent from '../../hooks/useLendRecent';
import { t } from '../../i18n/index.js';
import CardFrame from '../cards/CardFrame';
import { chip } from '../cards/CardSetView';
import { lendChips } from '../films/FilmCopyDialog';
import { personName } from './gameHelpers';

/** Gives a lent game back at once, with undo. */
export async function giveBack(game, onChanged) {
  const lent = { ...(game.lent_to_user_id ? { user_id: game.lent_to_user_id } : { name: game.lent_to }), at: game.lent_at };
  await api.put(`/api/boardgames/${game.id}`, { lent: null });
  notify.success(t('{title}: von {name} zurückbekommen', { title: game.name, name: personName(game.lent_to) }), {
    duration: UNDO_MS,
    action: { label: t('Rückgängig'), onClick: () => api.put(`/api/boardgames/${game.id}`, { lent }).then(onChanged, (err) => notify.error(err)) }
  });
  onChanged();
}

/** To whom a game is lent: one tap on somebody, or a typed name. */
export default function LendGameDialog({ game, people, user, onClose, onChanged }) {
  const recent = useLendRecent(user);
  const chips = lendChips(recent, people, game.owner_user_id);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const lend = async (lent) => {
    setBusy(true);
    try {
      const answer = await api.put(`/api/boardgames/${game.id}`, { lent });
      notify.success(t('{title}: an {name} verliehen', { title: game.name, name: personName(answer.game.lent_to) }), {
        duration: UNDO_MS,
        action: { label: t('Rückgängig'), onClick: () => api.put(`/api/boardgames/${game.id}`, { lent: null }).then(onChanged, (err) => notify.error(err)) }
      });
      recent.refresh();
      onChanged();
      onClose();
    } catch (err) {
      notify.error(err);
      setBusy(false);
    }
  };
  return (
    <CardFrame title={t('„{title}“ verleihen', { title: game.name })} onClose={() => { if (!busy) onClose(); }} size="max-w-md" testId="lend-game-dialog">
      {chips.length > 0 && (
        <div role="group" aria-label={t('An wen?')} className="flex flex-wrap gap-2">
          {chips.map((c) => <button key={c.key} type="button" disabled={busy} onClick={() => lend(c.lent)} className={chip(false)}>{c.name}</button>)}
        </div>
      )}
      <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) lend({ name: name.trim() }); }} className="flex gap-2">
        <input aria-label={t('Name der Person')} className="input-field flex-1 min-w-0" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} placeholder={chips.length ? t('Andere Person …') : t('Name der Person')} />
        <button type="submit" disabled={busy || !name.trim()} className="btn-primary text-sm px-4">{t('Verleihen')}</button>
      </form>
      <p className="text-xs text-slate-400">{t('Gleiche Leihfrist und Erinnerung wie bei Manga-Bänden. Verliehene Spiele schlägt „Was spielen wir heute?“ nicht vor.')}</p>
    </CardFrame>
  );
}
