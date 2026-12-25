import { useCallback, useEffect, useState } from 'react';
import { Minus, Pencil, Plus, Trash2 } from 'lucide-react';
import api from '../../utils/api';
import { notify } from '../../utils/notify';
import { askConfirm } from '../modals/askConfirm';
import { formatDate } from '../../utils/format';
import { languageName } from '../../utils/editions';
import { t, tn } from '../../i18n/index.js';
import CardFrame from './CardFrame';
import CardPicture from './CardPicture';
import CopyFields, { copyBody, copyForm } from './CopyFields';
import { cardName, copyLine, euro, gradeText, numberText, setName, variantName } from './cardLabels';

const stepButton = 'hit-44 w-9 h-9 flex items-center justify-center text-slate-200 hover:text-white disabled:opacity-40';

function PriceLines({ card }) {
  if (card.own) return null;
  const stand = card.price_date ? t('Stand {date}', { date: formatDate(card.price_date) }) : '';
  return (
    <p className="text-xs text-slate-400">
      {card.price_unclear && t('Preis unklar: der Durchschnitt liegt unter dem billigsten Angebot.')}
      {!card.price_unclear && card.price !== null && <>{t('Preis bei Cardmarket')} <span className="font-mono text-emerald-300">{euro(card.price)}</span></>}
      {!card.price_unclear && card.price === null && t('Für diese Karte gibt es keinen Preis.')}
      {card.price_reverse !== null && <> · {card.variants.includes('reverse') ? t('Reverse Holo') : t('Holo')} <span className="font-mono text-emerald-300">{euro(card.price_reverse)}</span></>}
      {stand && <> · {stand}</>}
    </p>
  );
}

/**
 * One card (wireframe board 5): picture, price, the copies with − and +, and the form "Weiteres Exemplar". The pencil of a
 * copy opens the same form for it. `onChanged` tells the view behind it to load again, `onEditCard` opens an own card's form.
 */
export default function CardDialog({ cardId, shelves, shelfId, user, canEdit, onClose, onChanged, onEditCard }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(null); // null | 'new' | copy
  const [form, setForm] = useState(null);
  const [untouched, setUntouched] = useState(null); // the form as it was opened
  const query = shelfId ? `?shelf_id=${shelfId}` : '';

  const load = useCallback(async () => {
    try {
      const answer = await api.get(`/api/cards/${cardId}${query}`);
      setData(answer);
      setError('');
      return answer;
    } catch (err) {
      setError(err?.message || t('Laden fehlgeschlagen'));
      return null;
    }
  }, [cardId, query]);
  const startNew = useCallback((answer) => {
    // an own card fits only in its own shelf
    const fresh = copyForm({ card: answer.card, set: answer.set, user, shelfId: answer.card.shelf_id || shelfId });
    setEditing('new');
    setForm(fresh);
    setUntouched(fresh);
  }, [user, shelfId]);
  useEffect(() => {
    let current = true;
    load().then((answer) => { if (current && answer && canEdit && !answer.copies.length) startNew(answer); });
    return () => { current = false; };
  }, [load, startNew, canEdit]);

  const changed = Boolean(editing && form) && Object.keys(form).some((name) => form[name] !== untouched[name]);
  /** Runs `next`, which drops the open form; asks first when something in it was changed. */
  const leaveForm = async (next) => {
    if (changed && !(await askConfirm(t('Deine Eingaben wurden noch nicht gespeichert und gehen verloren.'), { title: t('Ungespeicherte Änderungen verwerfen?'), confirmLabel: t('Verwerfen') }))) return;
    next();
  };

  const run = async (work) => {
    setBusy(true);
    try {
      await work();
      await load();
      onChanged();
    } catch (err) {
      notify.error(err);
    } finally {
      setBusy(false);
    }
  };
  const restore = (copy) => async () => {
    try {
      await api.post(`/api/cards/${copy.card_id}/copies`, copy);
      await load();
      onChanged();
    } catch (err) {
      notify.error(err);
    }
  };
  const takeBack = (copy) => async () => {
    try {
      await api.post('/api/cards/copies/take', { items: [{ copy_id: copy.id, count: copy.count }] });
      await load();
      onChanged();
    } catch (err) {
      notify.error(err);
    }
  };
  const remove = (copy) => run(async () => {
    const answer = await api.del(`/api/cards/copies/${copy.id}`);
    // what is typed for another copy stays
    const keepForm = changed && editing.id !== copy.id;
    if (!keepForm) setEditing(null);
    notify.success(t('{name} ausgetragen', { name: cardName(data.card) }), { action: { onClick: restore(answer.copy) } });
    // the last piece of a single card: nothing of it is left to show here
    if (data.set.single && data.copies.length === 1 && !keepForm) onClose();
  });
  const setCount = (copy, count) => (count < 1 ? remove(copy) : run(() => api.put(`/api/cards/copies/${copy.id}`, { count })));

  const save = (e) => {
    e.preventDefault();
    if (form.grader && !form.grade.trim()) return notify.error(t('Bitte die Note angeben'));
    return run(async () => {
      const body = copyBody(form);
      const target = formShelves.find((s) => String(s.id) === form.shelf) || formShelves[0];
      if (editing === 'new') {
        const { copy } = await api.post(`/api/cards/${cardId}/copies`, { ...body, shelf_id: target?.id });
        notify.success(t('{name} eingetragen', { name: cardName(data.card) }), { action: { onClick: takeBack(copy) } });
      } else {
        await api.put(`/api/cards/copies/${editing.id}`, body);
        notify.success(t('Gespeichert'));
      }
      setEditing(null);
    });
  };

  const removeCard = async () => {
    const pieces = data.copies.reduce((n, c) => n + c.count, 0);
    const ok = await askConfirm(pieces ? tn('Mit ihr wird {n} eingetragenes Exemplar gelöscht.', 'Mit ihr werden {n} eingetragene Exemplare gelöscht.', pieces) : t('Das lässt sich nicht rückgängig machen.'), {
      title: t('„{name}“ löschen?', { name: cardName(data.card) }), confirmLabel: t('Löschen')
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api.del(`/api/cards/own/${cardId}?force=1`);
      onChanged();
      onClose();
    } catch (err) {
      notify.error(err);
      setBusy(false);
    }
  };

  const startEdit = (copy) => {
    const stored = copyForm({ copy, user });
    setEditing(copy);
    setForm(stored);
    setUntouched(stored);
  };
  const close = () => leaveForm(onClose);

  const card = data?.card;
  const editableIds = new Set(shelves.map((s) => s.id));
  const formShelves = card?.shelf_id ? shelves.filter((s) => s.id === card.shelf_id) : shelves;
  return (
    <CardFrame title={card ? cardName(card) : t('Karte')} onClose={close} testId="card-dialog">
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      {!data && !error && <p role="status" className="text-sm text-slate-400">{t('Wird geladen…')}</p>}
      {data && (
        <>
          <div className="flex gap-4">
            <CardPicture card={card} large loading="eager" className="w-32 sm:w-44 shrink-0 self-start" />
            <div className="min-w-0 space-y-1.5">
              <p className="text-sm text-slate-300 font-mono">{numberText(card, data.set)}</p>
              {card.name_de && <p className="text-sm text-slate-200" lang="ja">{card.name}</p>}
              <p className="text-sm text-slate-300">{[setName(data.set), data.set.lang === 'ja' && languageName('ja'), card.rarity].filter(Boolean).join(', ')}</p>
              {card.have > 0 && (
                <p className="text-sm text-slate-300">
                  {tn('{n} Stück eingetragen', '{n} Stück eingetragen', card.have)}{card.value > 0 && <>, {t('ungefähr')} <strong className="text-emerald-300 font-mono">{euro(card.value)}</strong></>}
                </p>
              )}
              <PriceLines card={card} />
              {card.image_lang === 'en' && data.set.lang !== 'en' && <p className="text-xs text-amber-200">{t('Bild englisch')}</p>}
              {canEdit && card.own && editableIds.has(card.shelf_id) && (
                <div className="flex flex-wrap gap-2 pt-1">
                  <button type="button" onClick={() => leaveForm(() => onEditCard(card))} className="btn-secondary text-xs px-3 py-1.5 flex items-center gap-1.5"><Pencil className="w-3.5 h-3.5" aria-hidden="true" /> {t('Karte bearbeiten')}</button>
                  <button type="button" onClick={removeCard} disabled={busy} className="btn-secondary text-xs px-3 py-1.5 flex items-center gap-1.5 text-rose-200 border-rose-500/40"><Trash2 className="w-3.5 h-3.5" aria-hidden="true" /> {t('Karte löschen')}</button>
                </div>
              )}
            </div>
          </div>

          {data.copies.length > 0 && (
            <section aria-label={t('Eingetragene Exemplare')} className="space-y-2">
              <h3 className="text-sm font-semibold text-slate-200">{t('Eingetragene Exemplare')}</h3>
              <ul className="space-y-2">
                {data.copies.map((copy) => {
                  const mine = canEdit && editableIds.has(copy.shelf_id);
                  return (
                    <li key={copy.id} className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-950/50 px-3 py-2.5">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-white flex flex-wrap items-center gap-x-2">
                          {variantName(copy.variant)}
                          {copy.grader && <span className="text-[11px] font-bold px-1.5 py-0.5 rounded-md border border-amber-500/60 bg-amber-500/15 text-amber-200">{gradeText(copy)}</span>}
                          {copy.value !== null && <span className="font-mono text-emerald-300">{euro(copy.value)}</span>}
                          {copy.value !== null && copy.value_estimated && <span className="text-xs font-normal text-slate-400">{t('geschätzt')}</span>}
                          {copy.value === null && <span className="text-xs font-normal text-slate-400">{copy.grader ? t('ohne eigenen Wert') : t('ohne Preis')}</span>}
                        </p>
                        <p className="text-xs text-slate-400">{copyLine(copy, { user, shelf: shelves.length > 1 })}</p>
                        {(copy.cert || copy.notes) && <p className="text-xs text-slate-400 break-words">{[copy.cert && t('Zertifikat {number}', { number: copy.cert }), copy.notes].filter(Boolean).join(' · ')}</p>}
                      </div>
                      {mine && (
                        <button type="button" disabled={busy} onClick={() => leaveForm(() => startEdit(copy))} aria-label={t('Exemplar bearbeiten')} className={stepButton}><Pencil className="w-4 h-4" aria-hidden="true" /></button>
                      )}
                      {mine ? (
                        <div className="flex items-center rounded-xl border border-slate-700 bg-slate-950">
                          <button type="button" disabled={busy} onClick={() => setCount(copy, copy.count - 1)} aria-label={t('Eine Karte weniger')} className={stepButton}><Minus className="w-4 h-4" aria-hidden="true" /></button>
                          <span className="font-mono font-bold text-white min-w-5 text-center">{copy.count}</span>
                          <button type="button" disabled={busy || Boolean(copy.cert) || copy.count >= 999} onClick={() => setCount(copy, copy.count + 1)} aria-label={t('Eine Karte mehr')} className={stepButton}><Plus className="w-4 h-4" aria-hidden="true" /></button>
                        </div>
                      ) : <span className="font-mono font-bold text-white">{copy.count}×</span>}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {canEdit && !editing && formShelves.length > 0 && (
            <button type="button" onClick={() => startNew(data)} className="btn-secondary text-sm px-4 py-2 flex items-center gap-1.5"><Plus className="w-4 h-4" aria-hidden="true" /> {t('Weiteres Exemplar')}</button>
          )}
          {editing && form && formShelves.length > 0 && (
            <form onSubmit={save} className="rounded-2xl border border-brand-700/70 bg-brand-950/20 p-3 sm:p-4 space-y-3" data-testid="card-copy-form">
              <h3 className="text-sm font-bold text-white">{editing !== 'new' ? t('Exemplar bearbeiten') : data.copies.length ? t('Weiteres Exemplar') : t('Karte eintragen')}</h3>
              <CopyFields key={editing === 'new' ? 'new' : editing.id} form={form} onChange={setForm} copy={editing === 'new' ? null : editing} shelves={formShelves} user={user} />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => leaveForm(() => (data.copies.length ? setEditing(null) : onClose()))} className="btn-secondary text-sm px-4 py-2">{t('Abbrechen')}</button>
                <button type="submit" disabled={busy} className="btn-primary text-sm px-4 py-2">{editing === 'new' ? t('Hinzufügen') : t('Speichern')}</button>
              </div>
            </form>
          )}
        </>
      )}
    </CardFrame>
  );
}
