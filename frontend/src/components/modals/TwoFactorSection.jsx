// "Anmeldung mit zweitem Faktor" in Einstellungen → Konto: the state of the own account (GET /api/auth/two-factor),
// "Einschalten" in three steps (password → connect the authenticator app → save the recovery codes), "Neue Codes
// erzeugen" and "Ausschalten". The server checks every step; codes are shown only in the answer that made them.
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Check, Copy, Download, KeyRound, RefreshCw, ShieldCheck, ShieldOff, Smartphone, TriangleAlert, X } from 'lucide-react';
import useDialogA11y from '../../hooks/useDialogA11y';
import { apiFetch, getApiBase, isAppMode, readJson } from '../../utils/api';
import { notify } from '../../utils/notify';
import { formatDay } from '../../utils/format';
import { encodeQr, qrPath } from '../../app/qr';
import {
  appCodeInput, groupedSecret, isPhoneLike, recoveryCodeInput, recoveryCodesFileName, recoveryCodesText, saveTextFile
} from '../../utils/twoFactor';
import { askConfirm } from './askConfirm';
import { SettingsSection } from './SettingsExtras';
import { serverText } from '../../i18n/serverText.js';
import { t, tn } from '../../i18n/index.js';

const LABEL = 'block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5';
const QR_BORDER = 4;

/** POST with a JSON body; resolves { ok, data, error } and never throws. */
async function send(path, body) {
  try {
    const res = await apiFetch(path, { method: 'POST', body });
    const data = (await readJson(res)) ?? {};
    return res.ok ? { ok: true, data } : { ok: false, data, error: serverText(data) || t('Das hat nicht geklappt. Bitte erneut versuchen.') };
  } catch (_) {
    return { ok: false, data: {}, error: t('Netzwerkfehler – bitte erneut versuchen.') };
  }
}

/** The server this browser or app talks to, for the saved codes ("Server: manga.example.de"). */
function serverName() {
  try {
    const base = isAppMode() ? getApiBase() : globalThis.location?.origin;
    return base ? new URL(base).host : '';
  } catch (_) {
    return '';
  }
}

function QrCode({ text }) {
  const modules = encodeQr(text);
  const size = modules.length + QR_BORDER * 2;
  return (
    <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label={t('QR-Code für die Authenticator-App')} className="w-44 h-44 shrink-0 rounded-xl bg-white" shapeRendering="crispEdges">
      <rect width={size} height={size} fill="#fff" />
      <path d={qrPath(modules, QR_BORDER)} fill="#000" />
    </svg>
  );
}

function ErrorBox({ text }) {
  if (!text) return null;
  return <div role="alert" className="bg-red-500/15 border border-red-500/40 text-red-300 p-3 rounded-xl text-sm">{text}</div>;
}

/** Six digits or fewer stay an app code; a letter or a seventh character makes it a recovery code ("3CF39-VBK3A"). */
const anyCodeInput = (raw) => (/^\d{0,6}$/.test(String(raw).replace(/[^A-Za-z0-9]/g, '')) ? appCodeInput(raw) : recoveryCodeInput(raw));

/** A code from the app (six digits) or, with `recovery`, also a recovery code: digits, letters and the dash. */
function CodeField({ id, value, onChange, recovery = false, inputRef, autoFocus = false, label }) {
  return (
    <div>
      <label htmlFor={id} className={LABEL}>{label}</label>
      <input
        id={id}
        ref={inputRef}
        type="text"
        inputMode={recovery ? 'text' : 'numeric'}
        autoComplete={recovery ? 'off' : 'one-time-code'}
        autoCapitalize="characters"
        autoCorrect="off"
        spellCheck={false}
        autoFocus={autoFocus}
        maxLength={recovery ? 13 : 8}
        className="input-field font-mono tracking-[0.2em] text-base"
        value={value}
        onChange={(e) => onChange(recovery ? anyCodeInput(e.target.value) : appCodeInput(e.target.value))}
      />
    </div>
  );
}

/** The ten recovery codes with "Kopieren", "Als Textdatei speichern" and the check box that "Fertig" waits for. */
function RecoveryCodes({ codes, username, saved, onSaved }) {
  const checkId = useId();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(codes.join('\n'));
      notify.success(t('Codes kopiert'));
    } catch (_) {
      notify.error(t('Kopieren nicht möglich – bitte die Codes markieren und kopieren.'));
    }
  };
  const save = () => saveTextFile(recoveryCodesText(codes, { username, server: serverName() }), recoveryCodesFileName(username));
  return (
    <div className="space-y-3">
      <div>
        <p className="text-sm font-semibold text-slate-100">{t('Deine Wiederherstellungscodes')}</p>
        <p className="text-xs text-slate-400 mt-1">{t('Ist dein Handy weg oder kaputt, meldest du dich mit einem dieser Codes an. Jeder Code geht genau einmal.')}</p>
      </div>
      <p className="flex items-start gap-2 rounded-lg border border-amber-700/50 bg-amber-950/30 p-2.5 text-xs text-amber-200">
        <TriangleAlert className="w-4 h-4 shrink-0 mt-px" aria-hidden="true" />
        <span>{t('Die Codes werden nur jetzt gezeigt. Speichere sie zum Beispiel im Passwort-Manager oder drucke sie aus.')}</span>
      </p>
      <ol id="two-factor-codes" className="grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-xl border border-slate-700/80 bg-slate-950/70 p-3 font-mono text-sm text-slate-100 text-center select-all">
        {codes.map((code) => <li key={code}>{code}</li>)}
      </ol>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={copy} className="btn-secondary text-xs inline-flex items-center justify-center gap-1.5">
          <Copy className="w-3.5 h-3.5" aria-hidden="true" /> {t('Kopieren')}
        </button>
        <button type="button" onClick={save} className="btn-secondary text-xs inline-flex items-center justify-center gap-1.5">
          <Download className="w-3.5 h-3.5" aria-hidden="true" /> {t('Als Textdatei speichern')}
        </button>
      </div>
      <label htmlFor={checkId} className="flex items-center gap-2 text-sm text-slate-200 cursor-pointer">
        <input id={checkId} type="checkbox" className="w-4 h-4 accent-brand-500" checked={saved} onChange={(e) => onSaved(e.target.checked)} />
        {t('Ich habe die Codes sicher aufbewahrt')}
      </label>
    </div>
  );
}

// i18n
const STEPS = ['Passwort', 'App verbinden', 'Codes sichern'];

function StepRow({ step }) {
  return (
    <ol className="flex flex-wrap gap-1.5 mb-4 text-[11px] font-semibold" aria-label={t('Schritte')}>
      {STEPS.map((label, i) => {
        const done = i < step;
        const current = i === step;
        return (
          <li
            key={label}
            aria-current={current ? 'step' : undefined}
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 ${current ? 'border-brand-400 bg-brand-700/40 text-white' : done ? 'border-emerald-700/60 text-emerald-300' : 'border-slate-700 text-slate-400'}`}
          >
            {i + 1} · {t(label)}{done && <Check className="w-3 h-3" aria-hidden="true" />}
          </li>
        );
      })}
    </ol>
  );
}

/** A dialog over the settings: Escape stays here (the settings dialog below would close on it too). */
function Dialog({ titleId, title, onClose, returnFocusRef, children }) {
  const dialogRef = useDialogA11y(true, { returnFocusRef, onClose });
  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        onClose();
      }}
      className="outline-none dialog-overlay z-50 bg-black/75 backdrop-blur-sm animate-fade-in text-left"
    >
      <div className="dialog-box glass-panel w-full max-w-md rounded-2xl sm:rounded-3xl p-5 sm:p-6 short:p-4 border border-slate-700/80 shadow-2xl">
        <div className="flex items-center justify-between gap-3 mb-4">
          <h2 id={titleId} className="text-lg font-bold text-white">{title}</h2>
          <button type="button" onClick={onClose} aria-label={t('Schließen')} className="hit-44 text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-slate-800">
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Closing while the codes are on screen and the box is not ticked asks once. */
async function mayCloseCodes(saved) {
  if (saved) return true;
  return askConfirm(t('Die Codes werden danach nicht mehr gezeigt. Hast du sie gespeichert?'), {
    title: t('Codes gespeichert?'),
    confirmLabel: t('Ja, schließen'),
    danger: false
  });
}

/** "Zweiten Faktor einschalten": 1 password, 2 connect the app (QR code, link on phones, key by hand) and check a code, 3 codes. */
function SetupDialog({ username, onClose, onEnabled, returnFocusRef }) {
  const [step, setStep] = useState(0);
  const [password, setPassword] = useState('');
  const [setup, setSetup] = useState(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState([]);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const codeRef = useRef(null);
  const ids = useId();
  const phone = isPhoneLike();

  const close = async () => {
    if (step === 2 && !(await mayCloseCodes(saved))) return;
    onClose();
  };

  const start = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const result = await send('/api/auth/two-factor/setup', { current_password: password });
    setBusy(false);
    if (!result.ok) { setError(result.error); return; }
    setPassword('');
    setSetup(result.data);
    setStep(1);
  };

  const confirm = async (e) => {
    e.preventDefault();
    if (!code) { setError(t('Bitte den Code eingeben.')); codeRef.current?.focus(); return; }
    setBusy(true);
    setError('');
    const result = await send('/api/auth/two-factor/enable', { code });
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      setCode('');
      // the setup is gone (expired or started elsewhere): back to the password
      if (result.data?.code === 'TWO_FACTOR_SETUP_EXPIRED' || result.data?.code === 'TWO_FACTOR_NO_SETUP') { setSetup(null); setStep(0); }
      else codeRef.current?.focus();
      return;
    }
    setSetup(null);
    setCodes(result.data.recovery_codes || []);
    setStep(2);
    onEnabled();
  };

  const copyKey = async () => {
    try {
      await navigator.clipboard.writeText(setup.secret);
      notify.success(t('Schlüssel kopiert'));
    } catch (_) {
      notify.error(t('Kopieren nicht möglich – bitte den Schlüssel markieren und kopieren.'));
    }
  };

  return (
    <Dialog titleId={`${ids}-title`} title={t('Zweiten Faktor einschalten')} onClose={close} returnFocusRef={returnFocusRef}>
      <StepRow step={step} />
      {step === 0 && (
        <form onSubmit={start} className="space-y-4">
          <p className="text-sm text-slate-300">{t('Bitte dein Passwort eingeben.')}</p>
          <ErrorBox text={error} />
          <input type="text" name="username" autoComplete="username" value={username || ''} readOnly hidden className="text-base" />
          <div>
            <label htmlFor={`${ids}-pw`} className={LABEL}>{t('Passwort')}</label>
            <input id={`${ids}-pw`} type="password" autoComplete="current-password" className="input-field" required autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          <div className="flex justify-end gap-3 pt-3 border-t border-slate-800">
            <button type="button" onClick={close} className="btn-secondary text-sm" disabled={busy}>{t('Abbrechen')}</button>
            <button type="submit" className="btn-primary text-sm" disabled={busy || !password}>{busy ? t('Wird geprüft…') : t('Weiter')}</button>
          </div>
        </form>
      )}
      {step === 1 && setup && (
        <form onSubmit={confirm} className="space-y-4">
          <p className="text-sm text-slate-300">
            {phone
              ? t('Tippe auf „In Authenticator-App öffnen“. Die App zeigt danach „Manga Shelf ({username})“ mit 6 Ziffern.', { username: setup.account })
              : t('Öffne deine Authenticator-App, tippe auf „+“ und scanne diesen Code. Die App zeigt danach „Manga Shelf ({username})“ mit 6 Ziffern.', { username: setup.account })}
          </p>
          {phone ? (
            <a href={setup.otpauth_url} className="btn-primary text-sm w-full inline-flex items-center justify-center gap-2">
              <Smartphone className="w-4 h-4" aria-hidden="true" /> {t('In Authenticator-App öffnen')}
            </a>
          ) : (
            <div className="flex justify-center"><QrCode text={setup.otpauth_url} /></div>
          )}
          <details className="rounded-xl border border-slate-800 bg-slate-950/50 px-3 py-2 text-xs text-slate-300" open={phone || undefined}>
            <summary className="cursor-pointer font-semibold text-slate-200">{t('Scannen geht nicht?')}</summary>
            <p className="mt-2">{t('Den Schlüssel von Hand eintragen (Art: zeitbasiert):')}</p>
            <p id="two-factor-key" className="mt-1.5 font-mono text-sm text-slate-100 tracking-wider select-all">
              {/* groups of four wrap as a whole, never in the middle */}
              {groupedSecret(setup.secret).split(' ').map((group, i) => <span key={i} className="inline-block whitespace-nowrap mr-[0.6em]">{group}</span>)}
            </p>
            <button type="button" onClick={copyKey} className="btn-secondary text-xs mt-2 inline-flex items-center gap-1.5">
              <Copy className="w-3.5 h-3.5" aria-hidden="true" /> {t('Schlüssel kopieren')}
            </button>
          </details>
          <ErrorBox text={error} />
          <div>
            <CodeField id={`${ids}-code`} inputRef={codeRef} value={code} onChange={setCode} label={t('Code aus der App')} />
            <p className="mt-1.5 text-xs text-slate-400">{t('Damit prüfen wir, dass die App richtig eingerichtet ist. Erst danach ist der zweite Faktor an.')}</p>
          </div>
          <div className="flex justify-end gap-3 pt-3 border-t border-slate-800">
            <button type="button" onClick={close} className="btn-secondary text-sm" disabled={busy}>{t('Abbrechen')}</button>
            <button type="submit" className="btn-primary text-sm" disabled={busy}>{busy ? t('Wird geprüft…') : t('Prüfen und weiter')}</button>
          </div>
        </form>
      )}
      {step === 2 && (
        <div className="space-y-4">
          <p className="flex items-center gap-2 rounded-lg border border-emerald-700/50 bg-emerald-950/30 p-2.5 text-sm font-semibold text-emerald-300">
            <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" /> {t('Der zweite Faktor ist jetzt an.')}
          </p>
          <RecoveryCodes codes={codes} username={username} saved={saved} onSaved={setSaved} />
          <div className="flex justify-end pt-3 border-t border-slate-800">
            <button type="button" onClick={onClose} className="btn-primary text-sm" disabled={!saved}>{t('Fertig')}</button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

/** The ten new codes of "Neue Codes erzeugen". */
function NewCodesDialog({ codes, username, onClose, returnFocusRef }) {
  const [saved, setSaved] = useState(false);
  const ids = useId();
  const close = async () => {
    if (await mayCloseCodes(saved)) onClose();
  };
  return (
    <Dialog titleId={`${ids}-title`} title={t('Neue Wiederherstellungscodes')} onClose={close} returnFocusRef={returnFocusRef}>
      <div className="space-y-4">
        <p className="text-sm text-slate-300">{t('Die alten Codes gehen ab jetzt nicht mehr.')}</p>
        <RecoveryCodes codes={codes} username={username} saved={saved} onSaved={setSaved} />
        <div className="flex justify-end pt-3 border-t border-slate-800">
          <button type="button" onClick={onClose} className="btn-primary text-sm" disabled={!saved}>{t('Fertig')}</button>
        </div>
      </div>
    </Dialog>
  );
}

function StatePill({ on }) {
  return on ? (
    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-600/50 bg-emerald-500/15 px-2 py-0.5 text-xs font-bold text-emerald-300">
      <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" /> {t('An')}
    </span>
  ) : (
    <span className="inline-flex items-center rounded-full border border-slate-700 bg-slate-900 px-2 py-0.5 text-xs font-bold text-slate-400">{t('Aus')}</span>
  );
}

/** "Neue Codes erzeugen" (a code) or "Ausschalten" (password and a code) unfolded under the state. */
function AskPanel({ kind, username, onCancel, onDone }) {
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const codeRef = useRef(null);
  const ids = useId();
  const off = kind === 'disable';

  const submit = async (e) => {
    e.preventDefault();
    if (!code) { setError(t('Bitte den Code eingeben.')); codeRef.current?.focus(); return; }
    setBusy(true);
    setError('');
    const result = off
      ? await send('/api/auth/two-factor/disable', { current_password: password, code })
      : await send('/api/auth/two-factor/recovery-codes', { code });
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      setCode('');
      codeRef.current?.focus();
      return;
    }
    onDone(result.data);
  };

  return (
    <form
      onSubmit={submit}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onCancel(); } }}
      aria-label={off ? t('Zweiten Faktor ausschalten') : t('Neue Codes erzeugen')}
      className={`space-y-3 rounded-lg border p-3 ${off ? 'border-amber-700/50 bg-amber-950/30' : 'border-slate-700 bg-slate-950/50'}`}
    >
      <p className="text-sm font-semibold text-slate-100">
        {off ? t('Wirklich ausschalten? Danach reicht wieder das Passwort allein.') : t('Alle alten Codes werden ungültig. Bitte den Code aus der App eingeben.')}
      </p>
      <ErrorBox text={error} />
      {off && (
        <div>
          <input type="text" name="username" autoComplete="username" value={username || ''} readOnly hidden className="text-base" />
          <label htmlFor={`${ids}-pw`} className={LABEL}>{t('Passwort')}</label>
          <input id={`${ids}-pw`} type="password" autoComplete="current-password" className="input-field" required autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
      )}
      <CodeField
        id={`${ids}-code`}
        inputRef={codeRef}
        value={code}
        onChange={setCode}
        recovery={off}
        autoFocus={!off}
        label={off ? t('Code oder Wiederherstellungscode') : t('Code aus der App')}
      />
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={onCancel} className="btn-secondary text-xs" disabled={busy}>{t('Abbrechen')}</button>
        <button type="submit" className={`${off ? 'btn-danger' : 'btn-primary'} text-xs`} disabled={busy}>
          {off ? t('Ausschalten') : t('Neue Codes erzeugen')}
        </button>
      </div>
    </form>
  );
}

export default function TwoFactorSection({ user }) {
  const [state, setState] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [setupOpen, setSetupOpen] = useState(false);
  const [asking, setAsking] = useState(null); // 'codes' | 'disable'
  const [newCodes, setNewCodes] = useState(null);
  const switchRef = useRef(null);
  const codesRef = useRef(null);

  const load = useCallback(async () => {
    setLoadError('');
    try {
      const res = await apiFetch('/api/auth/two-factor');
      // a server from before the second factor: nothing to show
      if (res.status === 404) { setState({ unsupported: true }); return; }
      const data = await readJson(res);
      if (!res.ok || !data) throw new Error(serverText(data) || t('Der Stand konnte nicht geladen werden.'));
      setState(data);
    } catch (err) {
      setLoadError(err?.message || t('Der Stand konnte nicht geladen werden.'));
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const on = Boolean(state?.enabled);
  // nothing until the server answered: a server from before the second factor shows no section at all
  if (state?.unsupported || (!state && !loadError)) return null;
  const left = state?.recovery_left ?? 0;
  const total = state?.recovery_total ?? 10;

  const done = (data) => {
    const kind = asking;
    setAsking(null);
    if (kind === 'disable') {
      setState(data);
      notify.success(t('Der zweite Faktor ist aus. Die Anmeldung braucht wieder nur das Passwort.'));
      switchRef.current?.focus();
    } else {
      setNewCodes(data.recovery_codes || []);
      load();
    }
  };

  return (
    <SettingsSection title={t('Anmeldung mit zweitem Faktor')} scope="account">
      <div id="settings-two-factor" className="space-y-3">
        {loadError && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-xs text-red-300">
            <span>{loadError}</span>
            <button type="button" onClick={load} className="btn-secondary text-xs inline-flex items-center gap-1.5">
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" /> {t('Erneut laden')}
            </button>
          </div>
        )}
        {state && !on && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <StatePill on={false} />
              <span className="text-sm text-slate-300">{t('Anmeldung nur mit Passwort')}</span>
            </div>
            <p className="text-xs text-slate-400">{t('Zusätzlich zum Passwort fragt die Anmeldung nach einem Code aus einer Authenticator-App auf deinem Handy (zum Beispiel Google Authenticator, Microsoft Authenticator, Aegis oder 2FAS). Wer nur dein Passwort kennt, kommt dann nicht mehr in dein Konto.')}</p>
            <p className="text-xs text-slate-400">{t('Geräte, auf denen du schon angemeldet bist, bleiben angemeldet. Neue Anmeldungen fragen nach dem Code, auch in der Handy- und Desktop-App.')}</p>
            <button ref={switchRef} type="button" id="btn-two-factor-on" onClick={() => setSetupOpen(true)} className="btn-primary text-xs inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" /> {t('Einschalten')}
            </button>
          </>
        )}
        {state && on && (
          <>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <StatePill on />
              <span className="text-xs text-slate-400">
                {state.enabled_at
                  ? t('seit {date} · Code aus der Authenticator-App', { date: formatDay(state.enabled_at) })
                  : t('Code aus der Authenticator-App')}
              </span>
            </div>
            {state.app_code_works === false && (
              <p role="alert" className="flex items-start gap-2 rounded-lg border border-amber-700/50 bg-amber-950/30 p-2.5 text-xs text-amber-200">
                <TriangleAlert className="w-4 h-4 shrink-0 mt-px" aria-hidden="true" />
                <span>{t('Der Code aus der App lässt sich auf diesem Server nicht mehr prüfen (zum Beispiel nach einem Backup von einem anderen Server). Melde dich mit einem Wiederherstellungscode an, schalte den zweiten Faktor aus und richte ihn neu ein.')}</span>
              </p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <p className="text-xs text-slate-300 min-w-0 flex-1 basis-48">
                {t('Wiederherstellungscodes:')} <span className={`font-semibold ${state.recovery_low ? 'text-amber-300' : 'text-slate-100'}`}>{t('noch {left} von {total}', { left, total })}</span>
              </p>
              <button ref={codesRef} type="button" id="btn-two-factor-codes" onClick={() => setAsking(asking === 'codes' ? null : 'codes')} disabled={Boolean(asking) && asking !== 'codes'} aria-expanded={asking === 'codes'} className="btn-secondary text-xs inline-flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5" aria-hidden="true" /> {t('Neue Codes erzeugen')}
              </button>
            </div>
            {state.recovery_low && (
              <p className="flex items-start gap-2 rounded-lg border border-amber-700/50 bg-amber-950/30 p-2.5 text-xs text-amber-200">
                <TriangleAlert className="w-4 h-4 shrink-0 mt-px" aria-hidden="true" />
                <span>{tn('Nur noch {n} Wiederherstellungscode übrig. Erzeuge neue, bevor du sie brauchst.', 'Nur noch {n} Wiederherstellungscodes übrig. Erzeuge neue, bevor du sie brauchst.', left)}</span>
              </p>
            )}
            {asking === 'codes' && <AskPanel kind="codes" username={user?.username} onCancel={() => { setAsking(null); codesRef.current?.focus(); }} onDone={done} />}
            <div className="flex justify-end">
              <button ref={switchRef} type="button" id="btn-two-factor-off" onClick={() => setAsking(asking === 'disable' ? null : 'disable')} disabled={Boolean(asking) && asking !== 'disable'} aria-expanded={asking === 'disable'} className="btn-secondary text-xs inline-flex items-center gap-1.5">
                <ShieldOff className="w-3.5 h-3.5" aria-hidden="true" /> {t('Ausschalten')}
              </button>
            </div>
            {asking === 'disable' && <AskPanel kind="disable" username={user?.username} onCancel={() => { setAsking(null); switchRef.current?.focus(); }} onDone={done} />}
          </>
        )}
      </div>
      {setupOpen && (
        <SetupDialog
          username={user?.username}
          returnFocusRef={switchRef}
          onEnabled={load}
          onClose={() => setSetupOpen(false)}
        />
      )}
      {newCodes && (
        <NewCodesDialog codes={newCodes} username={user?.username} returnFocusRef={codesRef} onClose={() => setNewCodes(null)} />
      )}
    </SettingsSection>
  );
}
