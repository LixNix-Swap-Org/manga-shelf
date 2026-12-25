import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Coins, Lock, X } from 'lucide-react';
import useDialogA11y from '../../hooks/useDialogA11y';
import { notify } from '../../utils/notify';
import { formatEuro } from '../../utils/format';
import { parsePriceInput } from '../detail/volumeEdit/editorUtils';
import { priceText } from './priceText';
import { t } from '../../i18n/index.js';

const MAX_LIMIT = 10000;
// what counts as expected (`counts` of GET /api/budget)
// i18n
const KINDS = [
  { key: 'orders', label: 'Vorbestellt und bestellt', hint: 'mit Termin ab diesem Monat' },
  { key: 'upcoming', label: 'Erscheint bald', hint: 'Bände, die du kaufen willst' },
  { key: 'missing', label: 'Fehlende Bände mit Termin', hint: 'sonst zählen sie erst beim Kauf' }
];

/** "Monatslimit": the own limit in euro and what counts as expected; `save` of hooks/useBudget.js. */
export default function BudgetLimitDialog({ budget, save, onClose }) {
  const dialogRef = useDialogA11y(true);
  const [value, setValue] = useState(() => priceText(budget.limit));
  const [counts, setCounts] = useState(budget.counts);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const store = async (changes, message) => {
    setBusy(true);
    try {
      await save(changes);
      notify.success(message);
      onClose();
    } catch (err) {
      notify.error(err);
      setBusy(false);
    }
  };
  const submit = (e) => {
    e.preventDefault();
    // "1.200" is a plain way to type a limit; price fields refuse it, there it is more likely a slip ("7.999")
    const limit = parsePriceInput(/^\s*[1-9]\d{0,2}(\.\d{3})+\s*€?\s*$/.test(value) ? value.replace(/\./g, '') : value);
    if (limit === null || Number.isNaN(limit) || limit <= 0 || limit > MAX_LIMIT) {
      setError(t('Bitte einen Betrag über 0 € und bis 10.000 € eingeben.'));
      return;
    }
    store({ limit, ...counts }, t('Monatslimit gespeichert'));
  };

  // in <body>: the glass panel around the caller would hold a fixed overlay inside itself (backdrop-filter)
  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="budget-limit-title"
      tabIndex={-1}
      onClick={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || busy) return;
        e.preventDefault();
        onClose();
      }}
      className="outline-none dialog-overlay z-50 bg-black/75 backdrop-blur-sm animate-fade-in"
    >
      <form onSubmit={submit} noValidate className="dialog-box glass-panel max-w-md rounded-2xl sm:rounded-3xl p-5 sm:p-6 short:p-4 border border-slate-700/80 shadow-2xl space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 id="budget-limit-title" className="text-lg font-bold text-white flex items-center gap-2.5">
            <Coins className="w-5 h-5 text-sky-400" aria-hidden="true" /> {t('Monatslimit')}
          </h2>
          <button type="button" onClick={onClose} disabled={busy} aria-label={t('Schließen')} className="hit-44 text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-slate-800 transition-colors shrink-0">
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="budget-limit-input" className="block text-sm text-slate-200">{t('So viel möchte ich im Monat höchstens ausgeben')}</label>
          <div className="flex items-center gap-2.5">
            <input
              id="budget-limit-input"
              data-autofocus
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={value}
              onChange={(e) => { setValue(e.target.value); setError(''); }}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? 'budget-limit-error' : undefined}
              className="input-field !w-36 text-lg font-mono font-bold"
            />
            <span className="text-sm font-semibold text-slate-400">{t('€ pro Monat')}</span>
          </div>
          {error && <p id="budget-limit-error" role="alert" className="text-xs text-rose-300">{error}</p>}
          {budget.average !== null && <p className="text-xs text-slate-400">{t('In den letzten drei Monaten waren es im Schnitt {average}.', { average: formatEuro(budget.average) })}</p>}
        </div>

        <fieldset>
          <legend className="text-xs font-semibold text-slate-400 mb-1">{t('Das zählt als „erwartet“')}</legend>
          <div className="divide-y divide-slate-800 border-y border-slate-800">
            {KINDS.map((k) => (
              <label key={k.key} className="flex items-center justify-between gap-3 min-h-[52px] py-2 cursor-pointer">
                <span>
                  <span className="block text-sm font-semibold text-white">{t(k.label)}</span>
                  <span className="block text-xs text-slate-400">{t(k.hint)}</span>
                </span>
                <input
                  type="checkbox"
                  className="h-5 w-5 shrink-0 accent-brand-500"
                  checked={counts[k.key]}
                  onChange={(e) => setCounts((prev) => ({ ...prev, [k.key]: e.target.checked }))}
                />
              </label>
            ))}
          </div>
        </fieldset>

        <p className="text-xs text-slate-400 flex items-start gap-1.5">
          <Lock className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{t('Gilt für dein Konto und zählt nur deine Käufe. Andere im Regal sehen es nicht.')}</span>
        </p>

        <div className="flex flex-wrap items-center justify-between gap-2">
          {budget.limit !== null
            ? <button type="button" disabled={busy} onClick={() => store({ limit: null }, t('Monatslimit ausgeschaltet'))} className="btn-secondary text-xs min-h-[44px]">{t('Limit ausschalten')}</button>
            : <button type="button" disabled={busy} onClick={onClose} className="btn-secondary text-xs min-h-[44px]">{t('Abbrechen')}</button>}
          <button type="submit" disabled={busy} className="btn-primary text-sm min-h-[44px]">{t('Speichern')}</button>
        </div>
      </form>
    </div>,
    document.body
  );
}
