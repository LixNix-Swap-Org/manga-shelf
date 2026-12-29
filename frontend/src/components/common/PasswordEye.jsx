// The eye at the end of a password field (sign-in, first setup): shows what was typed, so a typo on a phone is seen.
import { Eye, EyeOff } from 'lucide-react';
import { t } from '../../i18n/index.js';

export default function PasswordEye({ shown, onToggle, controls, className = '' }) {
  const Icon = shown ? EyeOff : Eye;
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={shown}
      aria-controls={controls}
      aria-label={t('Passwort anzeigen')}
      title={shown ? t('Passwort verbergen') : t('Passwort anzeigen')}
      className={`hit-44 shrink-0 rounded-lg p-1.5 text-slate-400 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${className}`}
    >
      <Icon className="w-4 h-4" aria-hidden="true" />
    </button>
  );
}
