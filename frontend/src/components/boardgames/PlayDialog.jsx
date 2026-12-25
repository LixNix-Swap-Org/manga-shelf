import { useId, useState } from 'react';
import { Check, Trash2, Trophy, X } from 'lucide-react';
import api from '../../utils/api';
import { notify, UNDO_MS } from '../../utils/notify';
import { askConfirm } from '../modals/askConfirm';
import { t } from '../../i18n/index.js';
import CardFrame from '../cards/CardFrame';
import { chip } from '../cards/CardSetView';
import { minuteChoices, nextGuest, personName, playerKey } from './gameHelpers';

const label = 'block text-xs font-semibold text-slate-300 mb-1.5';
const scoreText = (score) => (score === null || score === undefined ? '' : String(score).replace('.', ','));
const rowOf = (p) => ({ user_id: p.user_id || null, name: p.name, score: scoreText(p.score), winner: Boolean(p.winner) });

/**
 * "Partie eintragen" (wireframe board 6): who played, with points and a trophy for whoever won, or everybody together against
 * the game. `play` edits a stored one; without `game` it asks which of `games`. `party` are the people of "Was spielen wir heute?".
 */
export default function PlayDialog({ game: given = null, games = [], play = null, party = null, shelves, guests = [], today, user, onClose, onSaved }) {
  const id = useId();
  const [gameId, setGameId] = useState(String(given?.id || ''));
  const game = given || games.find((g) => String(g.id) === gameId) || null;
  const membersOf = (g) => (g ? shelves.find((s) => s.id === g.shelf_id)?.people || [] : []).map((p) => ({ user_id: p.user_id, name: p.username }));
  const members = membersOf(game);
  const start = () => {
    if (play) return play.players.map(rowOf);
    const list = party?.length ? party : [{ user_id: user?.id, name: user?.username }];
    // somebody of another shelf cannot stand in a play of this one with their account
    return list.filter((p) => !p.user_id || !game || members.some((m) => m.user_id === p.user_id)).map(rowOf);
  };
  const [players, setPlayers] = useState(start);
  const [mode, setMode] = useState(play?.mode || (given?.coop ? 'together' : 'versus'));
  const [won, setWon] = useState(play ? play.won : null);
  const [date, setDate] = useState(play?.played_on || today);
  const [minutes, setMinutes] = useState(play?.minutes ? String(play.minutes) : '');
  const choices = minuteChoices(game);
  const [typedMinutes, setTypedMinutes] = useState(Boolean(play?.minutes && !choices.includes(play.minutes)));
  const [notes, setNotes] = useState(play?.notes || '');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);
  const here = new Set(players.map(playerKey));
  const others = [...members, ...guests.map((g) => ({ user_id: null, name: g }))].filter((p) => !here.has(playerKey(p)));
  const touch = (set) => (value) => { setTouched(true); set(value); };
  const edit = (index, patch) => touch(setPlayers)(players.map((p, i) => (i === index ? { ...p, ...patch } : p)));
  const add = (person) => { if (!here.has(playerKey(person))) touch(setPlayers)([...players, rowOf(person)]); };
  const pickGame = (value) => {
    setGameId(value);
    const next = games.find((g) => String(g.id) === value);
    if (!next) return;
    const allowed = new Set(membersOf(next).map((m) => m.user_id));
    setPlayers(players.filter((p) => !p.user_id || allowed.has(p.user_id)));
    setMode(next.coop ? 'together' : 'versus');
  };

  const close = async () => {
    if (busy) return;
    if (touched && !(await askConfirm(t('Deine Eingaben wurden noch nicht gespeichert und gehen verloren.'), { title: t('Ungespeicherte Änderungen verwerfen?'), confirmLabel: t('Verwerfen') }))) return;
    onClose();
  };
  const remove = async () => {
    setBusy(true);
    try {
      const { play: removed } = await api.del(`/api/boardgames/plays/${play.id}`);
      notify.success(t('Partie gelöscht'), {
        duration: UNDO_MS,
        action: { label: t('Rückgängig'), onClick: () => api.post(`/api/boardgames/${game.id}/plays`, removed).then(() => onSaved(game), (err) => notify.error(err)) }
      });
      onSaved(game);
      onClose();
    } catch (err) {
      notify.error(err);
      setBusy(false);
    }
  };
  const save = async (e) => {
    e.preventDefault();
    // a name typed but not added yet still counts
    const pending = name.trim() && !here.has(playerKey({ name })) ? [rowOf({ name: name.trim() })] : [];
    const list = [...players, ...pending];
    if (!game) return notify.error(t('Bitte ein Spiel wählen'));
    if (!list.length) return notify.error(t('Bitte mindestens eine Person angeben'));
    setBusy(true);
    const versus = mode === 'versus';
    const body = {
      played_on: date || today, minutes: minutes || null, mode, won: versus ? null : won, notes,
      players: list.map((p) => ({ ...(p.user_id ? { user_id: p.user_id } : { name: p.name }), score: versus ? p.score : null, winner: versus && p.winner }))
    };
    try {
      if (play) {
        await api.put(`/api/boardgames/plays/${play.id}`, body);
        notify.success(t('Gespeichert'));
      } else {
        const answer = await api.post(`/api/boardgames/${game.id}/plays`, body);
        notify.success(t('Partie {name} eingetragen', { name: game.name }), {
          duration: UNDO_MS,
          action: { label: t('Rückgängig'), onClick: () => api.del(`/api/boardgames/plays/${answer.play.id}`).then(() => onSaved(game), (err) => notify.error(err)) }
        });
      }
      onSaved(game);
      onClose();
    } catch (err) {
      notify.error(err);
      setBusy(false);
    }
    return undefined;
  };

  return (
    <CardFrame title={play ? t('Partie bearbeiten') : game ? t('Partie {name}', { name: game.name }) : t('Partie eintragen')} onClose={close} testId="play-dialog">
      <form onSubmit={save} className="space-y-4">
        <div className="grid sm:grid-cols-2 gap-3">
          {!given && (
            <div>
              <label htmlFor={`${id}-game`} className={label}>{t('Spiel')}</label>
              <select id={`${id}-game`} className="input-field w-full" required value={gameId} onChange={(e) => pickGame(e.target.value)}>
                <option value="">{t('Bitte wählen…')}</option>
                {games.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
            </div>
          )}
          <div>
            <label htmlFor={`${id}-date`} className={label}>{t('Gespielt am')}</label>
            <input id={`${id}-date`} type="date" className="input-field w-full" required max={today} value={date} onChange={(e) => touch(setDate)(e.target.value)} />
          </div>
        </div>
        <div role="group" aria-label={t('Art der Partie')} className="flex flex-wrap gap-2">
          {[['versus', t('Gegeneinander')], ['together', t('Zusammen gegen das Spiel')]].map(([value, text]) => (
            <button key={value} type="button" aria-pressed={mode === value} onClick={() => touch(setMode)(value)} className={chip(mode === value)}>{text}</button>
          ))}
        </div>
        <fieldset>
          <legend className={label}>{mode === 'versus' ? t('Punkte und wer gewonnen hat') : t('Wer war dabei?')}</legend>
          <ul className="space-y-2">
            {players.map((p, i) => {
              const shown = personName(p.name);
              const win = mode === 'versus' && p.winner;
              return (
                <li key={playerKey(p)} className={`flex items-center gap-2 rounded-xl border px-3 py-2 ${win ? 'border-amber-500/80 bg-amber-500/10' : 'border-slate-800 bg-slate-950/60'}`}>
                  <span className="min-w-0 flex-1 text-sm font-semibold text-white break-words">{shown}</span>
                  {mode === 'versus' && (
                    <>
                      <input aria-label={t('Punkte von {name}', { name: shown })} className="input-field !w-20 text-center !px-2" inputMode="decimal" maxLength={10} value={p.score} onChange={(e) => edit(i, { score: e.target.value })} placeholder={t('Punkte')} />
                      <button type="button" aria-pressed={p.winner} aria-label={t('{name} hat gewonnen', { name: shown })} onClick={() => edit(i, { winner: !p.winner })}
                        className={`w-11 h-11 shrink-0 rounded-xl border flex items-center justify-center ${p.winner ? 'border-amber-400 bg-amber-700 text-white' : 'border-slate-700 text-slate-400 hover:text-white'}`}>
                        <Trophy className="w-5 h-5" aria-hidden="true" />
                      </button>
                    </>
                  )}
                  <button type="button" aria-label={t('{name} entfernen', { name: shown })} onClick={() => touch(setPlayers)(players.filter((_, n) => n !== i))} className="hit-44 text-slate-400 hover:text-white p-1 shrink-0"><X className="w-4 h-4" aria-hidden="true" /></button>
                </li>
              );
            })}
          </ul>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span className="text-xs text-slate-400">{t('Person dazu:')}</span>
            {others.map((p) => <button key={playerKey(p)} type="button" onClick={() => add(p)} className={`${chip(false)} max-w-full truncate`}>{p.name}</button>)}
            <button type="button" onClick={() => add({ name: nextGuest([...players, ...others]) })} className={chip(false)}>{t('Gast')}</button>
          </div>
          <div className="mt-2 flex gap-2">
            <input aria-label={t('Name der Person')} className="input-field flex-1 min-w-0" maxLength={64} value={name} onChange={(e) => touch(setName)(e.target.value)} placeholder={t('Anderer Name')}
              onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) { e.preventDefault(); add({ name: name.trim() }); setName(''); } }} />
            <button type="button" disabled={!name.trim()} onClick={() => { add({ name: name.trim() }); setName(''); }} className="btn-secondary text-sm px-3">{t('Hinzufügen')}</button>
          </div>
        </fieldset>
        {mode === 'together' && (
          <div role="group" aria-label={t('Ergebnis')} className="flex flex-wrap gap-2">
            {[[true, t('Wir haben gewonnen')], [false, t('Das Spiel hat gewonnen')]].map(([value, text]) => (
              <button key={String(value)} type="button" aria-pressed={won === value} onClick={() => touch(setWon)(won === value ? null : value)} className={chip(won === value)}>{text}</button>
            ))}
          </div>
        )}
        <fieldset>
          <legend className={label}>{t('Dauer (kannst du weglassen)')}</legend>
          <div className="flex flex-wrap items-center gap-2">
            {choices.map((n) => (
              <button key={n} type="button" aria-pressed={!typedMinutes && minutes === String(n)} onClick={() => { setTypedMinutes(false); touch(setMinutes)(!typedMinutes && minutes === String(n) ? '' : String(n)); }} className={chip(!typedMinutes && minutes === String(n))}>{t('{minutes} Min.', { minutes: n })}</button>
            ))}
            <button type="button" aria-pressed={typedMinutes} onClick={() => setTypedMinutes(!typedMinutes)} className={chip(typedMinutes)}>{t('andere')}</button>
            {typedMinutes && <input aria-label={t('Dauer in Minuten')} className="input-field !w-24" inputMode="numeric" value={minutes} onChange={(e) => touch(setMinutes)(e.target.value.replace(/\D/g, '').slice(0, 4))} />}
          </div>
        </fieldset>
        <div>
          <label htmlFor={`${id}-notes`} className={label}>{t('Notiz')}</label>
          <input id={`${id}-notes`} className="input-field w-full" maxLength={2000} value={notes} onChange={(e) => touch(setNotes)(e.target.value)} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {play && <button type="button" onClick={remove} disabled={busy} className="btn-secondary text-sm px-3 py-2 flex items-center gap-1.5 text-rose-200 border-rose-500/40"><Trash2 className="w-4 h-4" aria-hidden="true" /> {t('Partie löschen')}</button>}
          <button type="submit" disabled={busy} className="btn-primary text-sm px-4 py-2.5 flex-1 sm:flex-none sm:ml-auto flex items-center justify-center gap-2"><Check className="w-4 h-4" aria-hidden="true" /> {t('Partie speichern')}</button>
        </div>
      </form>
    </CardFrame>
  );
}
