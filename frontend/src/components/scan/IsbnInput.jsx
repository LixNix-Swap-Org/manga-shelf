// Field to type an ISBN in the scanners: for a book without a readable barcode, a camera that does not start, and
// hand-held scanners on a PC.
import { useId, useState } from 'react';
import { Keyboard } from 'lucide-react';
import { t } from '../../i18n/index.js';

/** onSubmit(value) may return an error text: it is shown and the typed value stays. `handheld` adds the USB scanner hint. */
export default function IsbnInput({ onSubmit, inputRef, className = '', handheld = false, autoFocus = false }) {
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const errorId = useId();
  return (
    <form
      className={className}
      onSubmit={(e) => {
        e.preventDefault();
        if (!value.trim()) return;
        const problem = onSubmit(value);
        if (typeof problem === 'string') {
          setError(problem);
          return;
        }
        setValue('');
      }}
    >
      <div className="flex gap-2">
        <input
          ref={inputRef}
          className="input-field"
          value={value}
          onChange={(e) => { setValue(e.target.value); setError(''); }}
          aria-label={t('ISBN eintippen')}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={error ? errorId : undefined}
          placeholder={t('ISBN eintippen')}
          inputMode="numeric"
          autoComplete="off"
          autoFocus={autoFocus}
          maxLength={20}
        />
        <button type="submit" className="btn-secondary text-sm shrink-0">{t('Eintragen')}</button>
      </div>
      {error && <p id={errorId} role="alert" className="mt-1.5 text-xs text-amber-300">{error}</p>}
      {handheld && <p className="mt-1.5 text-xs text-slate-400 hidden lg:flex items-center gap-1.5"><Keyboard className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> {t('Geht auch mit einem Handscanner am USB-Anschluss.')}</p>}
    </form>
  );
}
