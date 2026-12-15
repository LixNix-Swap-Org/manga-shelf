import { useEffect, useId, useRef, useState } from 'react';
import { ArrowRight, KeyRound, Smartphone } from 'lucide-react';
import { appCodeInput, isFullAppCode, recoveryCodeInput } from '../../utils/twoFactor';
import { t } from '../../i18n/index.js';

/**
 * The second sign-in step (code from the authenticator app, or a recovery code): the login page and the app's sign-in
 * for "Auf Server übertragen" / "Vom Server holen". `onSubmit(code)` resolves with an error text to show (the field
 * empties and takes the focus again) or nothing when the step is done; six typed digits send themselves.
 */
export default function SecondFactorForm({ onSubmit, onBack, compact = false }) {
  const [mode, setMode] = useState('app');
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef(null);
  const sentRef = useRef('');
  const fieldId = useId();
  const hintId = useId();
  const errorId = useId();
  const recovery = mode === 'recovery';

  // the field holds the focus: at the start, after a switch between app code and recovery code, after a wrong code
  useEffect(() => {
    if (!busy) inputRef.current?.focus();
  }, [mode, attempt, busy]);

  const send = async (code) => {
    if (busy) return;
    sentRef.current = code;
    setBusy(true);
    setError('');
    let refused;
    try {
      refused = (await onSubmit(code)) || '';
    } catch (err) {
      refused = err?.message || t('Verbindungsfehler zum Server');
    }
    if (refused) {
      setError(refused);
      setValue('');
      sentRef.current = '';
      setAttempt((n) => n + 1);
    }
    setBusy(false);
  };

  const change = (raw) => {
    const next = recovery ? recoveryCodeInput(raw) : appCodeInput(raw);
    setValue(next);
    // all six digits typed (or pasted): go on without a tap, once per code
    if (!recovery && isFullAppCode(next) && sentRef.current !== next) send(next);
  };

  const submit = (e) => {
    e.preventDefault();
    if (!value.trim()) {
      setError(t('Bitte den Code eingeben.'));
      setAttempt((n) => n + 1);
      return;
    }
    send(value);
  };

  const switchMode = () => {
    setMode(recovery ? 'app' : 'recovery');
    setValue('');
    setError('');
    sentRef.current = '';
  };

  const labelClass = compact
    ? 'block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1'
    : 'block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5';

  return (
    <div data-second-factor={mode}>
      {error && (
        <div key={attempt} id={errorId} role="alert" className={`bg-red-500/15 border border-red-500/40 text-red-300 rounded-xl text-sm text-center ${compact ? 'p-2.5 mb-3' : 'p-3.5 mb-5'}`}>
          {error}
        </div>
      )}
      <form onSubmit={submit} noValidate>
        <label htmlFor={fieldId} className={labelClass}>
          {recovery ? t('Wiederherstellungscode') : t('Bestätigungscode')}
        </label>
        <input
          id={fieldId}
          ref={inputRef}
          name={recovery ? 'recovery-code' : 'one-time-code'}
          type="text"
          inputMode={recovery ? 'text' : 'numeric'}
          autoComplete={recovery ? 'off' : 'one-time-code'}
          autoCapitalize={recovery ? 'characters' : 'none'}
          autoCorrect="off"
          spellCheck={false}
          maxLength={recovery ? 13 : 8}
          placeholder={recovery ? 'XXXXX-XXXXX' : undefined}
          className={`block w-full bg-slate-950/70 border border-slate-700/80 rounded-xl px-4 text-center font-mono text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-400 focus:border-brand-400 ${recovery ? 'py-2.5 text-lg tracking-[0.15em]' : 'py-2.5 text-2xl tracking-[0.3em]'}`}
          value={value}
          onChange={(e) => change(e.target.value)}
          disabled={busy}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${errorId} ${hintId}` : hintId}
        />
        <p id={hintId} className="mt-1.5 text-xs text-slate-400 leading-relaxed">
          {recovery
            ? t('Jeder Code geht nur einmal. Groß- und Kleinschreibung und der Strich sind egal.')
            : t('6 Ziffern, sie wechseln alle 30 Sekunden. Sind alle 6 getippt, geht es von selbst weiter.')}
        </p>
        <button
          type="submit"
          className={`btn-primary w-full flex items-center justify-center gap-2 text-sm ${compact ? 'mt-3 py-2.5' : 'mt-5 py-3 shadow-xl'}`}
          disabled={busy}
          aria-busy={busy || undefined}
        >
          {busy ? (
            <>
              <span className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" aria-hidden="true" />
              <span className="sr-only">{t('Anmeldung läuft…')}</span>
            </>
          ) : (
            <>{t('Bestätigen')} <ArrowRight className="w-4 h-4" aria-hidden="true" /></>
          )}
        </button>
      </form>
      <div className={`flex flex-col items-center gap-2.5 text-[13px] border-t border-slate-700/60 ${compact ? 'mt-4 pt-3' : 'mt-6 pt-4'}`}>
        {/* the icon stays in the line of text, so a wrapped label keeps it next to its first word */}
        <button type="button" onClick={switchMode} disabled={busy} className="font-semibold text-sky-300 hover:text-sky-200 text-center">
          {recovery
            ? <><Smartphone className="inline w-4 h-4 mr-1.5 -mt-0.5 align-middle" aria-hidden="true" />{t('Doch Code aus der App eingeben')}</>
            : <><KeyRound className="inline w-4 h-4 mr-1.5 -mt-0.5 align-middle" aria-hidden="true" />{t('Handy nicht dabei? Wiederherstellungscode verwenden')}</>}
        </button>
        {onBack && (
          <button type="button" onClick={onBack} disabled={busy} className="text-slate-400 hover:text-slate-200">
            {t('Zurück zur Anmeldung')}
          </button>
        )}
      </div>
    </div>
  );
}
