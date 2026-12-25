import { useEffect, useId, useRef, useState } from 'react';
import { Clapperboard, Dices, Moon, Play } from 'lucide-react';
import api from '../../utils/api';
import { notify } from '../../utils/notify';
import { kindLabel } from '../../utils/animeHelpers';
import CoverImage from '../common/CoverImage';
import { t, tn } from '../../i18n/index.js';
import { formatName, runtimeText } from './filmLabels';

const DURATIONS = [null, 90, 120, 150, 180];
const chip = (active) => `text-xs px-3 py-1.5 rounded-full border whitespace-nowrap ${active ? 'bg-brand-600/30 border-brand-500/60 text-white' : 'border-slate-700 text-slate-300 hover:text-white'}`;

/** Why a suggestion fits, as short lines (the reasons of POST /api/films/tonight). */
function reasonLines(reasons) {
  const lines = [];
  if (reasons.wanted_by_me) lines.push(t('Auf deiner Liste'));
  if (reasons.wanted_by?.length) lines.push(t('Auf der Liste von {names}', { names: reasons.wanted_by.join(', ') }));
  if (reasons.owned_format) lines.push(t('In eurer Sammlung ({format})', { format: formatName(reasons.owned_format) }));
  if (reasons.lent_out) lines.push(t('Euer Exemplar ist gerade verliehen'));
  if (reasons.seen_by_me) lines.push(t('Von dir schon gesehen'));
  if (reasons.seen_by?.length) lines.push(t('Schon gesehen: {names}', { names: reasons.seen_by.join(', ') }));
  const runtime = runtimeText(reasons.minutes);
  if (runtime) lines.push(runtime);
  return lines;
}

/**
 * "Heute Abend" of the module "Filme & Serien" (board 5): who watches along, how long it may take, films or shows, and
 * the suggestions of the server with their reasons. "Jetzt schauen" sets the own status to "Schaue"; a title the caller
 * has already seen starts again (rewatch), so the count stays right.
 */
export default function TonightPanel({ user, canEdit, onOpenTitle, onWatch }) {
  const ids = useId();
  const [people, setPeople] = useState([]);
  const [picked, setPicked] = useState([]);
  const [maxMinutes, setMaxMinutes] = useState(null);
  const [kinds, setKinds] = useState(['movie', 'tv']);
  const [unseen, setUnseen] = useState(false);
  const [owned, setOwned] = useState(false);
  const [tags, setTags] = useState('');
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [lucky, setLucky] = useState(null);

  useEffect(() => {
    api.get('/api/shelves').then((data) => {
      const seen = new Map();
      for (const shelf of data.shelves || []) for (const p of shelf.people || []) if (p.user_id !== user?.id) seen.set(p.user_id, p.username);
      setPeople([...seen].map(([id, username]) => ({ id, username })).sort((a, b) => a.username.localeCompare(b.username, 'de')));
    }).catch(() => setPeople([]));
  }, [user?.id]);

  const ask = async () => {
    setBusy(true);
    setLucky(null);
    try {
      const includeTags = tags.split(',').map((x) => x.trim()).filter(Boolean);
      setResult(await api.post('/api/films/tonight', {
        user_ids: picked, kinds, max_minutes: maxMinutes, unseen_only: unseen, owned_only: owned, include_tags: includeTags
      }));
    } catch (err) {
      notify.error(err);
    } finally {
      setBusy(false);
    }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the first suggestions without any choice
  useEffect(() => { ask(); }, []);

  const togglePerson = (id) => setPicked((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  const toggleKind = (kind) => setKinds((prev) => (prev.includes(kind) ? (prev.length > 1 ? prev.filter((k) => k !== kind) : prev) : [...prev, kind]));
  const items = result?.items || [];
  const cards = useRef(new Map());
  // the pick is often below the fold (always on a phone): bring it into view and hand it the focus; never the same twice
  const pickRandom = () => {
    const pool = items.length > 1 ? items.filter((i) => i.anime_id !== lucky) : items;
    const id = pool[Math.floor(Math.random() * pool.length)].anime_id;
    setLucky(id);
    const card = cards.current.get(id);
    card?.querySelector('button')?.focus({ preventScroll: true });
    card?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  };

  return (
    <section aria-labelledby={`${ids}-heading`} className="pb-6 space-y-4">
      <h2 id={`${ids}-heading`} className="text-lg font-bold text-white flex items-center gap-2"><Moon className="w-5 h-5 text-indigo-300" aria-hidden="true" /> {t('Heute Abend')}</h2>
      <div className="p-4 rounded-2xl bg-slate-900/50 border border-slate-800 space-y-3">
        {people.length > 0 && (
          <div role="group" aria-label={t('Wer schaut mit?')} className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-slate-400 mr-1">{t('Wer schaut mit?')}</span>
            <span className={chip(true)}>{t('Ich')}</span>
            {people.map((p) => <button key={p.id} type="button" aria-pressed={picked.includes(p.id)} onClick={() => togglePerson(p.id)} className={chip(picked.includes(p.id))}>{p.username}</button>)}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <div role="group" aria-label={t('Was?')} className="flex gap-1.5">
            <button type="button" aria-pressed={kinds.includes('movie')} onClick={() => toggleKind('movie')} className={chip(kinds.includes('movie'))}>{t('Filme')}</button>
            <button type="button" aria-pressed={kinds.includes('tv')} onClick={() => toggleKind('tv')} className={chip(kinds.includes('tv'))}>{t('Serien')}</button>
          </div>
          <label htmlFor={`${ids}-max`} className="text-xs text-slate-400">{t('Höchstens')}</label>
          <select id={`${ids}-max`} className="input-field text-base sm:text-xs py-1.5 !w-auto" value={maxMinutes ?? ''} onChange={(e) => setMaxMinutes(e.target.value ? Number(e.target.value) : null)}>
            {DURATIONS.map((d) => <option key={d ?? 'any'} value={d ?? ''}>{d ? runtimeText(d) : t('beliebig lang')}</option>)}
          </select>
          <label htmlFor={`${ids}-tags`} className="sr-only">{t('Tags oder Genres')}</label>
          <input id={`${ids}-tags`} className="input-field text-base sm:text-xs py-1.5 !w-48" value={tags} onChange={(e) => setTags(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !busy) ask(); }} placeholder={t('Tags, z. B. Komödie')} />
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2 text-xs text-slate-200"><input type="checkbox" className="h-4 w-4 accent-brand-500" checked={unseen} onChange={(e) => setUnseen(e.target.checked)} /> {t('Nur, was keiner von uns gesehen hat')}</label>
          <label className="flex items-center gap-2 text-xs text-slate-200"><input type="checkbox" className="h-4 w-4 accent-brand-500" checked={owned} onChange={(e) => setOwned(e.target.checked)} /> {t('Nur, was wir besitzen (Disc oder digital)')}</label>
          <div className="ml-auto flex gap-2">
            <button type="button" onClick={pickRandom} disabled={!items.length} className="btn-secondary text-xs px-3 py-2 flex items-center gap-1.5"><Dices className="w-4 h-4" aria-hidden="true" /> {t('Zufällig wählen')}</button>
            <button type="button" onClick={ask} disabled={busy} className="btn-primary text-xs px-4 py-2">{t('Vorschläge holen')}</button>
          </div>
        </div>
        {result?.hidden_users?.length > 0 && (
          <p className="text-xs text-amber-300">{t('{names} zeigt die eigene Liste nicht; ihre Wünsche fehlen hier.', { names: result.hidden_users.map((u) => u.username).join(', ') })}</p>
        )}
      </div>

      {result?.unknown_minutes > 0 && <p className="text-xs text-slate-400">{tn('{n} Titel ohne bekannte Laufzeit ist nicht dabei.', '{n} Titel ohne bekannte Laufzeit sind nicht dabei.', result.unknown_minutes)}</p>}
      {result && !items.length && <p className="text-sm text-slate-400">{t('Nichts gefunden. Setzt Titel auf „Geplant“ oder tragt ein, was ihr besitzt.')}</p>}
      <ol className="grid gap-3 md:grid-cols-2">
        {items.map((item) => (
          <li key={item.anime_id} ref={(el) => { if (el) cards.current.set(item.anime_id, el); else cards.current.delete(item.anime_id); }} className={`flex gap-3 p-3 rounded-2xl border bg-slate-900/60 ${lucky === item.anime_id ? 'border-amber-400 ring-2 ring-amber-400/40' : 'border-slate-800'}`}>
            <div className="w-16 self-start aspect-[2/3] rounded-lg overflow-hidden bg-slate-950 shrink-0"><CoverImage src={item.cover_image} className="w-full h-full object-cover" fallback={<span className="w-full h-full flex items-center justify-center"><Clapperboard className="w-5 h-5 text-slate-400" aria-hidden="true" /></span>} /></div>
            <div className="min-w-0 flex-1 space-y-1">
              <button type="button" onClick={() => onOpenTitle?.(item.anime_id)} className="text-sm font-semibold text-white text-left hover:underline">{item.title}</button>
              <p className="text-[11px] text-slate-400">{[kindLabel(item.kind), item.season_year].filter(Boolean).join(' · ')}</p>
              <ul className="text-xs text-slate-300 space-y-0.5">{reasonLines(item.reasons).map((line) => <li key={line}>{line}</li>)}</ul>
              {canEdit && (
                <button type="button" onClick={() => onWatch?.(item.anime_id, { again: Boolean(item.reasons.seen_by_me) })} className="btn-secondary text-xs px-2.5 py-1.5 mt-1 flex items-center gap-1.5"><Play className="w-3.5 h-3.5" aria-hidden="true" /> {t('Jetzt schauen')}</button>
              )}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
