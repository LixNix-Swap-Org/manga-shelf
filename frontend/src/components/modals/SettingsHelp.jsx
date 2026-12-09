import { useState } from 'react';
import { useHelpTexts } from '../../utils/helpTexts';
import { t } from '../../i18n/index.js';

/**
 * The grey explaining sentence under a setting. `text` is one short sentence; `more` the rest, which phones show only
 * after "Mehr" (tablets and PCs show it at once). Hidden with "Erklärtexte anzeigen" switched off on this device;
 * warnings and errors never go through here.
 */
export default function SettingsHelp({ id, text, more = '', className = '' }) {
  const on = useHelpTexts();
  const [open, setOpen] = useState(false);
  if (!on) return null;
  return (
    <p id={id} className={`text-xs text-slate-400 ${className}`} data-help="settings">
      {text}
      {more && (
        <>
          {' '}
          <span className={open ? '' : 'hidden sm:inline'} data-help-more="">{more}</span>
          {' '}
          <button
            type="button"
            className="sm:hidden font-semibold text-brand-300 hover:text-brand-200"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            {open ? t('Weniger') : t('Mehr')}
          </button>
        </>
      )}
    </p>
  );
}
