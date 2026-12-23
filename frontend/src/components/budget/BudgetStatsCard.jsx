import { useState } from 'react';
import { ChevronRight, TriangleExclamationPoint } from 'lucide-react';
import { fmtEuro, countLabel, monthLabel, monthShort } from '../modals/statsFormat';
import { t, tn } from '../../i18n/index.js';
import { BetaPill } from '../films/filmLabels';

const summary = (m) => `${monthLabel(m.month)}: ${fmtEuro(m.spent)} · ${countLabel(m.volumes, 'Band', 'Bände')}`;

/**
 * The own spending in Statistik → Finanzen (module "Mein Budget", `budget` of hooks/useBudget.js): this month, this year
 * and the last 12 months with the limit as a line. Own copies at the price paid, on every shelf; the card below
 * (SpendingCard) stays the shelf's list prices. `onFixDates` opens "Sammlung aufräumen".
 */
export default function BudgetStatsCard({ budget, onFixDates }) {
  const [selected, setSelected] = useState(null);
  if (!budget) return null;
  const { limit, months: [now], history, year, without_date: withoutDate } = budget;
  const max = Math.max(1, limit ?? 0, ...history.map((m) => m.spent)) * 1.08;
  const over = limit === null ? 0 : history.filter((m) => m.spent > limit).length;
  const active = history.find((m) => m.month === selected) || history[history.length - 1];
  return (
    <section id="stats-budget" aria-labelledby="stats-budget-title" className="p-5 rounded-2xl bg-slate-950/70 border border-slate-800 space-y-4">
      <div>
        <h3 id="stats-budget-title" className="text-sm font-bold text-white flex items-center gap-2">{t('Meine Ausgaben')} <BetaPill /></h3>
        <p className="text-[11px] text-slate-400 mt-0.5">{t('Deine Käufe in allen Regalen zum bezahlten Preis, nur für dich sichtbar.')}</p>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <div className="p-4 rounded-2xl border border-sky-500/30 bg-slate-900/60">
          <p className="text-xs font-bold text-sky-300">{t('Dieser Monat')}</p>
          <p className="text-2xl font-extrabold text-white font-mono mt-1">{fmtEuro(now.spent)}</p>
          <p className="text-[11px] text-slate-400 mt-1">
            {limit === null
              ? t('dazu {expected} erwartet', { expected: fmtEuro(now.expected) })
              : t('von {limit}, dazu {expected} erwartet', { limit: fmtEuro(limit), expected: fmtEuro(now.expected) })}
          </p>
        </div>
        <div className="p-4 rounded-2xl border border-emerald-500/30 bg-slate-900/60">
          <p className="text-xs font-bold text-emerald-300">{t('Dieses Jahr')}</p>
          <p className="text-2xl font-extrabold text-white font-mono mt-1">{fmtEuro(year.spent)}</p>
          <p className="text-[11px] text-slate-400 mt-1">{countLabel(year.volumes, 'Band', 'Bände')}</p>
        </div>
      </div>

      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <p className="text-[11px] text-slate-400">{t('Letzte 12 Monate')}</p>
          {limit !== null && (
            <p className="text-[11px] text-slate-300 flex items-center gap-2">
              <span aria-hidden="true" className="w-5 border-t-2 border-dashed border-slate-300" /> {t('Limit {limit}', { limit: fmtEuro(limit) })}
            </p>
          )}
        </div>
        <div className="relative">
          <div className="flex items-end gap-1.5 h-32" role="group" aria-label={t('Meine Ausgaben je Monat')}>
            {history.map((m) => {
              const isActive = m.month === active.month;
              const isOver = limit !== null && m.spent > limit;
              return (
                <button
                  key={m.month}
                  type="button"
                  aria-label={isOver ? `${summary(m)}, ${t('über dem Limit')}` : summary(m)}
                  aria-pressed={isActive}
                  title={summary(m)}
                  onClick={() => setSelected(m.month)}
                  onFocus={() => setSelected(m.month)}
                  className="flex-1 flex flex-col justify-end h-full min-w-0 rounded outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                >
                  <span
                    aria-hidden="true"
                    className={`block w-full rounded-t ${isOver ? 'bg-amber-500' : 'bg-emerald-400'} ${isActive ? '' : 'opacity-70'}`}
                    style={{ height: `${(m.spent / max) * 100}%`, minHeight: m.volumes ? 3 : 0 }}
                  />
                </button>
              );
            })}
          </div>
          {limit !== null && <span aria-hidden="true" data-testid="budget-limit-line" className="pointer-events-none absolute inset-x-0 border-t-2 border-dashed border-slate-300/80" style={{ bottom: `${(limit / max) * 100}%` }} />}
        </div>
        <div aria-hidden="true" className="flex gap-1.5 mt-1">
          {history.map((m) => <span key={m.month} className={`flex-1 min-w-0 text-center text-[9px] ${m.month === active.month ? 'text-emerald-300 font-semibold' : 'text-slate-400'}`}>{monthShort(m.month)}</span>)}
        </div>
        <p className="text-[11px] text-slate-300 mt-2 font-mono" aria-live="polite">{summary(active)}</p>
        {over > 0 && <p className="text-[11px] text-amber-300 mt-1">{tn('{n} von 12 Monaten lag über dem Limit.', '{n} von 12 Monaten lagen über dem Limit.', over)}</p>}
      </div>

      {withoutDate > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/60 px-3.5 py-2.5 text-xs text-slate-300">
          <p className="flex items-start gap-2 min-w-0 flex-1 basis-48">
            <TriangleExclamationPoint className="w-4 h-4 shrink-0 text-amber-400" aria-hidden="true" />
            <span>{tn('{n} Exemplar von dir hat kein Kaufdatum und fehlt hier. Neue Käufe zählen automatisch mit.', '{n} Exemplare von dir haben kein Kaufdatum und fehlen hier. Neue Käufe zählen automatisch mit.', withoutDate)}</span>
          </p>
          {onFixDates && <button type="button" onClick={onFixDates} className="btn-secondary text-xs min-h-[44px] inline-flex items-center gap-1.5 shrink-0">{t('Kaufdaten nachtragen')} <ChevronRight className="w-4 h-4" aria-hidden="true" /></button>}
        </div>
      )}
    </section>
  );
}
