import { rememberScanMode } from '../../utils/scanMode';
import { t } from '../../i18n/index.js';

/** "Einzeln / Mehrere" at the top of both scanners; the choice is kept on this device. `onChange` gets the other mode. */
export default function ScanModeSwitch({ mode, onChange, className = '' }) {
  const option = (value, label) => (
    <button
      type="button"
      aria-pressed={mode === value}
      onClick={() => {
        if (mode === value) return;
        rememberScanMode(value);
        onChange(value);
      }}
      className={`flex-1 min-h-[44px] sm:min-h-[36px] px-4 rounded-lg text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${mode === value ? 'bg-indigo-600 text-white' : 'text-slate-300 hover:text-white hover:bg-slate-800'}`}
    >
      {label}
    </button>
  );
  return (
    <div role="group" aria-label={t('Scan-Art')} className={`flex gap-1 p-1 rounded-xl bg-slate-900 border border-slate-700/80 ${className}`}>
      {option('one', t('Einzeln'))}
      {option('multi', t('Mehrere'))}
    </div>
  );
}
