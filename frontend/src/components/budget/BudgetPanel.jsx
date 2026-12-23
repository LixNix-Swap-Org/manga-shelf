import { useState } from 'react';
import { ChevronRight, Clock, Coins, Lock, Pencil, TriangleExclamationPoint } from 'lucide-react';
import { formatEuro, formatMonth } from '../../utils/format';
import { t, tn } from '../../i18n/index.js';
import { rich } from '../../i18n/react.jsx';
import { BetaPill } from '../films/filmLabels';
import BudgetLimitDialog from './BudgetLimitDialog';

const monthName = (key) => formatMonth(key, { year: false });
const share = (part, whole) => `${Math.max(0, Math.min(100, (part / whole) * 100))}%`;

/** Spent, expected and what goes over the limit as one bar; without a limit relative to the largest month. */
export function BudgetBar({ month, limit, scale, className = 'h-2.5' }) {
  const total = month.spent + month.expected;
  const whole = limit === null ? scale : Math.max(limit, total);
  const over = limit === null ? 0 : Math.max(0, total - limit);
  const spent = Math.min(month.spent, total - over);
  return (
    <div aria-hidden="true" className={`flex overflow-hidden rounded-full bg-slate-800 ${className}`}>
      {whole > 0 && (
        <>
          <span className="bg-emerald-400" style={{ width: share(spent, whole) }} />
          <span className="bg-sky-500" style={{ width: share(total - over - spent, whole) }} />
          <span className="bg-amber-500" style={{ width: share(over, whole) }} />
        </>
      )}
    </div>
  );
}

const amountsText = (month) => (month.spent > 0
  ? t('{spent} ausgegeben, {expected} erwartet', { spent: formatEuro(month.spent), expected: formatEuro(month.expected) })
  : t('{expected} erwartet', { expected: formatEuro(month.expected) }));

function FreeText({ month, className = '' }) {
  if (month.free === null) return null;
  if (month.free >= 0) return <p className={`font-bold text-emerald-300 ${className}`}>{t('{amount} frei', { amount: formatEuro(month.free) })}</p>;
  return (
    <p className={`font-bold text-amber-400 inline-flex items-center gap-1.5 ${className}`}>
      <TriangleExclamationPoint className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> {t('{amount} über dem Limit', { amount: formatEuro(-month.free) })}
    </p>
  );
}

const Unpriced = ({ month }) => (month.unpriced > 0
  ? <p className="text-[11px] text-slate-400">{tn('{n} Band ohne Preis', '{n} Bände ohne Preis', month.unpriced)}</p>
  : null);

const LEGEND = [
  ['bg-emerald-400', () => t('ausgegeben')],
  ['bg-sky-500', () => t('erwartet')],
  ['bg-amber-500', () => t('über dem Limit')]
];

/**
 * "Mein Budget" on top of Radar → "Meine Vorbestellungen": this month and the next three against the own monthly limit
 * (`budget` of hooks/useBudget.js). `onShowOldOrders` leads to the orders whose month is over; they count in no month.
 */
export default function BudgetPanel({ budget, save, onShowOldOrders }) {
  const [editing, setEditing] = useState(false);
  if (!budget) return null;
  const { limit, months, past_orders: past, undated_orders: undated, other_currency: foreign } = budget;
  const [now, ...next] = months;
  const scale = Math.max(...months.map((m) => m.spent + m.expected));
  const hasLimit = limit !== null;
  const notes = [
    undated > 0 && tn('{n} Bestellung ohne Termin zählt hier nicht mit.', '{n} Bestellungen ohne Termin zählen hier nicht mit.', undated),
    foreign > 0 && t('Bände in anderen Währungen zählen nicht mit.')
  ].filter(Boolean);

  return (
    <section id="budget-panel" aria-labelledby="budget-title" className="glass-panel p-4 sm:p-6 rounded-2xl border border-slate-800/80 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 sm:gap-4 min-w-0">
          <div className="hidden sm:flex w-12 h-12 rounded-2xl bg-sky-500/10 border border-sky-500/30 items-center justify-center shrink-0">
            <Coins className="w-6 h-6 text-sky-400" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 id="budget-title" className="text-lg font-bold text-white flex flex-wrap items-center gap-2">{t('Mein Budget')} <BetaPill /></h2>
            <p className="text-xs text-slate-400 mt-0.5 flex items-start gap-1.5">
              <Lock className="w-3 h-3 mt-0.5 shrink-0" aria-hidden="true" />
              <span>{hasLimit ? t('Limit {limit} pro Monat, nur für dich sichtbar', { limit: formatEuro(limit) }) : t('Noch kein Limit, nur für dich sichtbar')}</span>
            </p>
          </div>
        </div>
        <button
          type="button"
          id="btn-budget-limit"
          onClick={() => setEditing(true)}
          className={`${hasLimit ? 'btn-secondary text-slate-300' : 'btn-primary'} text-xs min-h-[44px] flex items-center gap-1.5 shrink-0`}
        >
          <Pencil className="w-4 h-4" aria-hidden="true" />
          {hasLimit
            ? <span className="max-sm:sr-only">{t('Limit ändern')}</span>
            : <span>{t('Limit festlegen')}</span>}
        </button>
      </div>

      {/* phones: the running month large, the others as rows */}
      <div className="sm:hidden space-y-3" data-testid="budget-phone">
        <div className="space-y-1.5">
          <p className="text-xs text-slate-400">{monthName(now.month)}</p>
          {hasLimit ? (
            <p className="text-sm text-slate-200">
              {now.free >= 0
                ? rich('{amount} noch frei von {limit}', { amount: <strong className="text-2xl font-extrabold font-mono text-emerald-300">{formatEuro(now.free)}</strong>, limit: formatEuro(limit) })
                : rich('{amount} über dem Limit von {limit}', { amount: <strong className="text-2xl font-extrabold font-mono text-amber-400">{formatEuro(-now.free)}</strong>, limit: formatEuro(limit) })}
            </p>
          ) : <p className="text-2xl font-extrabold font-mono text-white">{formatEuro(now.spent + now.expected)}</p>}
          <BudgetBar month={now} limit={limit} scale={scale} className="h-3" />
          <p className="text-xs text-slate-400">{amountsText(now)}</p>
          <Unpriced month={now} />
        </div>
        <ul className="divide-y divide-slate-800/80 border-t border-slate-800/80">
          {next.map((m) => (
            <li key={m.month} className="py-2.5 space-y-1.5">
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <span className="text-sm font-semibold text-white">{monthName(m.month)} <span className="ml-1 font-mono font-normal text-slate-300">{formatEuro(m.spent + m.expected)}</span></span>
                <FreeText month={m} />
              </div>
              <BudgetBar month={m} limit={limit} scale={scale} className="h-2" />
              <Unpriced month={m} />
            </li>
          ))}
        </ul>
      </div>

      <ul className="hidden sm:grid grid-cols-2 xl:grid-cols-4 gap-3.5" data-testid="budget-months">
        {months.map((m, i) => (
          <li key={m.month} data-month={m.month} className={`rounded-2xl border p-4 space-y-2.5 bg-slate-950/50 ${i === 0 ? 'border-sky-500/60' : 'border-slate-800'}`}>
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-sm font-bold text-white">
                {monthName(m.month)}
                {i === 0 && <span className="ml-2 text-[11px] font-normal text-slate-400">{t('läuft')}</span>}
                {i === months.length - 1 && <span className="ml-2 text-[11px] font-normal text-slate-400">{t('bisher bekannt')}</span>}
              </h3>
              <span className="font-mono font-bold text-white">{formatEuro(m.spent + m.expected)}</span>
            </div>
            <BudgetBar month={m} limit={limit} scale={scale} />
            <p className="text-xs text-slate-400">{amountsText(m)}</p>
            <Unpriced month={m} />
            <FreeText month={m} className="text-xs" />
          </li>
        ))}
      </ul>

      <ul className="hidden sm:flex flex-wrap gap-4 text-xs text-slate-300">
        {LEGEND.slice(0, hasLimit ? 3 : 2).map(([color, label]) => (
          <li key={color} className="flex items-center gap-1.5"><span aria-hidden="true" className={`w-2.5 h-2.5 rounded-sm ${color}`} /> {label()}</li>
        ))}
      </ul>

      {past.volumes > 0 && (
        <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-100">
          <p className="flex items-start gap-2.5 min-w-0 flex-1 basis-48">
            <Clock className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              {rich('{orders} zählen hier nicht mit. Schon angekommen?', {
                orders: <strong>{tn('{n} Bestellung mit Termin in der Vergangenheit', '{n} Bestellungen mit Termin in der Vergangenheit', past.volumes)}</strong>
              })}
            </span>
          </p>
          <button type="button" id="btn-budget-old-orders" onClick={onShowOldOrders} className="btn-secondary text-xs min-h-[44px] text-amber-100 inline-flex items-center gap-1.5 shrink-0">
            {t('Durchgehen')} <ChevronRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}
      {notes.length > 0 && <p className="text-[11px] text-slate-400">{notes.join(' ')}</p>}

      {editing && <BudgetLimitDialog budget={budget} save={save} onClose={() => setEditing(false)} />}
    </section>
  );
}
