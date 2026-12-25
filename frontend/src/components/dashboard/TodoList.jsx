import { useEffect, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { ListChecks } from 'lucide-react';
import { apiFetch, get } from '../../utils/api';
import { notify, notifyResponseError, UNDO_MS } from '../../utils/notify';
import { t, tn } from '../../i18n/index.js';

export const TODO_PREVIEW = 3;

// i18n
const KIND_LABEL = { elsewhere: 'Anderes Regal', overdue: 'Erschienen?', lent: 'Verliehen', gap: 'Lücke' };
const KIND_CLASS = {
  elsewhere: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  overdue: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  lent: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
  gap: 'bg-amber-500/15 text-amber-300 border-amber-500/30'
};

/**
 * Volume numbers as a short list: three or more consecutive whole numbers become a range ("21–113"), everything else
 * (two in a row, 12.5, specials) stays as it is, in the given order.
 */
export function compactVolumes(volumes) {
  const out = [];
  let run = [];
  const flush = () => {
    if (run.length >= 3) out.push(`${run[0]}–${run[run.length - 1]}`);
    else out.push(...run.map(String));
    run = [];
  };
  for (const v of volumes || []) {
    const s = String(v).trim();
    const n = /^\d+$/.test(s) ? Number(s) : null;
    if (n !== null && run.length && n === run[run.length - 1] + 1) {
      run.push(n);
    } else {
      flush();
      if (n !== null) run.push(n);
      else out.push(s);
    }
  }
  flush();
  return out.join(', ');
}

/** The sentence of one entry of GET /api/todo. */
export function todoText(item) {
  const title = item.title || t('Ohne Titel');
  const one = item.count === 1;
  const volume = item.volumes?.[0] ?? '';
  const volumes = compactVolumes(item.volumes);
  if (item.kind === 'elsewhere') {
    return one
      ? t('{title}: Band {volume} steht schon im Regal „{shelf}“', { title, volume, shelf: item.shelf_name })
      : t('{title}: Bände {volumes} stehen schon im Regal „{shelf}“', { title, volumes, shelf: item.shelf_name });
  }
  if (item.kind === 'overdue') {
    return one
      ? t('{title}: Band {volume} sollte erschienen sein', { title, volume })
      : t('{title}: Bände {volumes} sollten erschienen sein', { title, volumes });
  }
  if (item.kind === 'lent') {
    // the server lists lendings older than the account's period (two weeks to a year): weeks below a month, else months
    const days = Number(item.days) || 0;
    const vars = { title, volume, volumes, name: item.lent_to || '' };
    // a lent item of a module (a disc of "Filme & Serien") names no volumes
    if (!item.volumes?.length) {
      return days < 30
        ? tn('{title}: seit {n} Woche an {name} verliehen', '{title}: seit {n} Wochen an {name} verliehen', Math.max(1, Math.floor(days / 7)), vars)
        : tn('{title}: seit {n} Monat an {name} verliehen', '{title}: seit {n} Monaten an {name} verliehen', Math.floor(days / 30), vars);
    }
    if (days < 30) {
      const weeks = Math.max(1, Math.floor(days / 7));
      return one
        ? tn('{title}: Band {volume} seit {n} Woche an {name} verliehen', '{title}: Band {volume} seit {n} Wochen an {name} verliehen', weeks, vars)
        : tn('{title}: Bände {volumes} seit {n} Woche an {name} verliehen', '{title}: Bände {volumes} seit {n} Wochen an {name} verliehen', weeks, vars);
    }
    const months = Math.floor(days / 30);
    return one
      ? tn('{title}: Band {volume} seit {n} Monat an {name} verliehen', '{title}: Band {volume} seit {n} Monaten an {name} verliehen', months, vars)
      : tn('{title}: Bände {volumes} seit {n} Monat an {name} verliehen', '{title}: Bände {volumes} seit {n} Monaten an {name} verliehen', months, vars);
  }
  return one
    ? t('{title}: Band {volume} fehlt', { title, volume })
    : tn('{title}: {n} Band fehlt ({volumes})', '{title}: {n} Bände fehlen ({volumes})', item.count, { title, volumes });
}

const isGap = (item) => item.kind === 'gap';

/**
 * GET /api/todo split for the list: `tasks` to act on (owned elsewhere, overdue orders, long lendings) and the gaps, which
 * the shopping list already holds and show as one line ("12 Reihen mit fehlenden Bänden") until the list is expanded.
 * The server sorts gaps last and cuts at 100, so with a gap in the answer every task is in it.
 */
export function splitTodo(body) {
  const items = Array.isArray(body?.items) ? body.items : [];
  const total = Number(body?.total) || items.length;
  const tasks = items.filter((item) => !isGap(item));
  const gaps = items.filter(isGap);
  return { items, tasks, gaps, taskCount: gaps.length ? tasks.length : total, gapSeries: gaps.length ? total - tasks.length : 0 };
}

const ACTION = 'shrink-0 text-xs font-semibold px-2 py-1.5 rounded-lg hit-44 disabled:opacity-60';

/**
 * "Zu erledigen" on the shelf: the open points of the collection from GET /api/todo (volumes owned in another shelf,
 * orders that should be out, copies lent out for months), each linking to its series, the first TODO_PREVIEW shown;
 * the gaps are one line with a way to the shopping list and are listed one by one only with "Alle … zeigen".
 * A long lending in a shelf the user edits (`canEdit`, the entry carries `copies`) is given back right here, with undo.
 * Hidden offline, on an error and when nothing is open. `reloadKey` reloads it (the dashboard passes its data time);
 * `onCount` gets the number of tasks (gaps not counted), `onChanged` runs after a giving back or its undo.
 */
export default function TodoList({ enabled = true, shelfId = null, reloadKey, onCount, canEdit = false, onShowShopping, onChanged }) {
  const [data, setData] = useState(null);
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(null);
  const [reloadTick, setReloadTick] = useState(0);
  const headingId = useId();

  useEffect(() => {
    if (!enabled) {
      setData(null);
      onCount?.(0);
      return undefined;
    }
    const controller = new AbortController();
    const query = shelfId ? `?shelf_id=${encodeURIComponent(shelfId)}` : '';
    get(`/api/todo${query}`, { signal: controller.signal })
      .then((body) => {
        if (controller.signal.aborted) return;
        const split = splitTodo(body);
        setData(split);
        onCount?.(split.taskCount);
      })
      .catch(() => { if (!controller.signal.aborted) { setData(null); onCount?.(0); } });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onCount is a callback, not an input
  }, [enabled, shelfId, reloadKey, reloadTick]);

  const changed = () => {
    setReloadTick((n) => n + 1);
    onChanged?.();
  };

  /** PUT each copy with `lent`, in order; the copies that went through (a failure is shown and stops). */
  const putLent = async (copies, lent) => {
    const done = [];
    try {
      for (const copy of copies) {
        // a module's copy names its own PUT (`path`); a manga copy is PUT under its volume
        const url = copy.path || `/api/volumes/${copy.volume_id}/copies/${copy.copy_id}`;
        const res = await apiFetch(url, { method: 'PUT', body: { lent: lent(copy) } });
        if (!res.ok) { await notifyResponseError(res, t('Fehler beim Speichern')); break; }
        done.push(copy);
      }
    } catch (err) {
      notify.error(err);
    }
    return done;
  };

  const giveBack = async (item, key) => {
    setBusy(key);
    const done = await putLent(item.copies, () => null);
    setBusy(null);
    if (!done.length) return;
    changed();
    const title = item.title || t('Ohne Titel');
    const name = item.lent_to || '';
    const text = !item.volumes?.length
      ? t('{title}: von {name} zurückbekommen', { title, name })
      : done.length === 1 && item.count === 1
      ? t('{title}: Band {volume} von {name} zurückbekommen', { title, volume: item.volumes?.[0] ?? '', name })
      : tn('{title}: {n} Band von {name} zurückbekommen', '{title}: {n} Bände von {name} zurückbekommen', done.length, { title, name });
    notify.success(text, {
      duration: UNDO_MS,
      action: {
        label: t('Rückgängig'),
        onClick: async () => {
          const again = await putLent(done, (copy) => copy.lent);
          if (again.length) {
            notify.info(t('Rückgabe rückgängig gemacht'));
            changed();
          }
        }
      }
    });
  };

  if (!data || !data.items.length) return null;
  const shown = expanded ? [...data.tasks, ...data.gaps] : data.tasks.slice(0, TODO_PREVIEW);
  const gapLine = !expanded && data.gapSeries > 0;
  return (
    <section id="todo-list" tabIndex={-1} aria-labelledby={headingId} className="mb-6 sm:mb-8 rounded-2xl border border-amber-500/35 bg-amber-500/[0.06] p-3 sm:p-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400">
      <h3 id={headingId} className="text-sm font-bold text-amber-300 flex items-center gap-1.5 mb-2">
        <ListChecks className="w-4 h-4" aria-hidden="true" /> {data.taskCount > 0 ? t('Zu erledigen ({count})', { count: data.taskCount }) : t('Zu erledigen')}
      </h3>
      <ul className="space-y-1.5">
        {shown.map((item) => {
          const key = `${item.kind}-${item.module || 'manga'}-${item.manga_id ?? item.anime_id ?? item.boardgame_id}-${item.lent_to ?? ''}`;
          const title = item.title || t('Ohne Titel');
          const canGiveBack = canEdit && item.kind === 'lent' && Array.isArray(item.copies) && item.copies.length > 0;
          return (
            <li key={key} className="flex items-center gap-2.5 min-h-[40px] text-sm">
              <span className={`shrink-0 text-[11px] font-semibold px-2 py-0.5 rounded-full border ${KIND_CLASS[item.kind] || KIND_CLASS.gap}`}>{t(KIND_LABEL[item.kind] || KIND_LABEL.gap)}</span>
              <span className="min-w-0 flex-1 text-slate-200 line-clamp-2 sm:line-clamp-1 break-words" title={todoText(item)}>{todoText(item)}</span>
              <span className="shrink-0 flex items-center gap-1 [@media(pointer:coarse)]:gap-5">
              {canGiveBack && (
                <button
                  type="button"
                  onClick={() => giveBack(item, key)}
                  disabled={busy !== null}
                  aria-label={t('Zurückbekommen: „{title}“ von {name}', { title, name: item.lent_to || '' })}
                  className={`${ACTION} text-violet-300 hover:text-violet-200 hover:bg-slate-800/60`}
                >
                  {t('Zurückbekommen')}
                </button>
              )}
              <Link to={item.link || `/manga/${item.manga_id}`} aria-label={t('„{title}“ öffnen', { title })} className={`${ACTION} text-sky-400 hover:text-sky-300 hover:bg-slate-800/60`}>
                {t('Öffnen')}
              </Link>
              </span>
            </li>
          );
        })}
        {gapLine && (
          <li className="flex items-center gap-2.5 min-h-[40px] text-sm">
            <span className={`shrink-0 text-[11px] font-semibold px-2 py-0.5 rounded-full border ${KIND_CLASS.gap}`}>{t(KIND_LABEL.gap)}</span>
            <span className="min-w-0 flex-1 text-slate-200 line-clamp-2 sm:line-clamp-1 break-words">
              {tn('{n} Reihe mit fehlenden Bänden', '{n} Reihen mit fehlenden Bänden', data.gapSeries)}
            </span>
            {onShowShopping && (
              <button type="button" onClick={onShowShopping} aria-label={t('Einkaufsliste öffnen')} className={`${ACTION} text-emerald-300 hover:text-emerald-200 hover:bg-slate-800/60`}>
                {t('Einkaufsliste')}
              </button>
            )}
          </li>
        )}
      </ul>
      {(expanded || data.items.length > shown.length) && (
        <button type="button" onClick={() => setExpanded((v) => !v)} aria-expanded={expanded} className="hit-44 mt-2 text-xs font-semibold text-amber-300 hover:text-amber-200">
          {expanded ? t('Weniger zeigen') : t('Alle {count} zeigen', { count: data.items.length })}
        </button>
      )}
    </section>
  );
}
