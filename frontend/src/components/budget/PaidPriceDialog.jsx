import { useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import useDialogA11y from '../../hooks/useDialogA11y';
import { currencySymbol, formatMoney } from '../../utils/format';
import { parsePriceInput } from '../detail/volumeEdit/editorUtils';
import { priceText } from './priceText';
import { t } from '../../i18n/index.js';

const MAX_PRICE = 10000;

/**
 * "Was hast du bezahlt?" ("Preis ändern" in the message after "Gekauft" or "Geliefert"). `price`: the amount shown at
 * first, `listPrice` the volume's own price. `onSave(price)` gets a number; closing changes nothing. On phones it is a
 * sheet at the bottom of the screen.
 */
export default function PaidPriceDialog({ name, price, listPrice = null, currency = 'EUR', onSave, onClose }) {
  const dialogRef = useDialogA11y(true);
  const [value, setValue] = useState(() => priceText(price));
  const [error, setError] = useState('');
  const submit = (e) => {
    e.preventDefault();
    const paid = parsePriceInput(value);
    if (paid === null || Number.isNaN(paid) || paid > MAX_PRICE) {
      setError(t('Bitte einen Betrag zwischen 0 und 10.000 eingeben.'));
      return;
    }
    onSave(paid);
  };
  const hasList = listPrice !== null && listPrice !== undefined;

  // in <body>: the glass panel around the caller would hold a fixed overlay inside itself (backdrop-filter)
  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="paid-price-title"
      tabIndex={-1}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        onClose();
      }}
      className="outline-none dialog-overlay max-sm:!items-end max-sm:!p-0 z-50 bg-black/75 backdrop-blur-sm animate-fade-in"
    >
      <form onSubmit={submit} noValidate className="dialog-box glass-panel sm:max-w-md rounded-3xl max-sm:rounded-b-none max-sm:mb-0 p-5 sm:p-6 max-sm:pb-[calc(1.25rem+env(safe-area-inset-bottom))] border border-slate-700/80 shadow-2xl space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id="paid-price-title" className="text-base font-bold text-white">{t('Was hast du bezahlt?')}</h2>
            <p className="text-xs text-slate-400 mt-0.5 break-words">{hasList ? t('{name}, Listenpreis {price}', { name, price: formatMoney(listPrice, currency) }) : name}</p>
          </div>
          <button type="button" onClick={onClose} aria-label={t('Schließen')} className="hit-44 text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-slate-800 transition-colors shrink-0">
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>
        <div className="flex items-center gap-2.5">
          <input
            id="paid-price-input"
            data-autofocus
            type="text"
            inputMode="decimal"
            autoComplete="off"
            aria-label={t('Bezahlter Preis')}
            value={value}
            onFocus={(e) => e.target.select()}
            onChange={(e) => { setValue(e.target.value); setError(''); }}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? 'paid-price-error' : undefined}
            className="input-field flex-1 min-w-0 text-lg font-mono font-bold"
          />
          <span className="text-base font-semibold text-slate-400" aria-hidden="true">{currencySymbol(currency || 'EUR')}</span>
          <button type="submit" className="btn-primary text-sm min-h-[44px]">{t('Speichern')}</button>
        </div>
        {error && <p id="paid-price-error" role="alert" className="text-xs text-rose-300">{error}</p>}
        <div className="flex flex-wrap gap-2">
          {hasList && <button type="button" onClick={() => onSave(listPrice)} className="btn-secondary text-xs min-h-[44px]">{t('Listenpreis')}</button>}
          <button type="button" onClick={() => onSave(0)} className="btn-secondary text-xs min-h-[44px]">{t('Geschenkt ({price})', { price: formatMoney(0, currency) })}</button>
        </div>
      </form>
    </div>,
    document.body
  );
}
