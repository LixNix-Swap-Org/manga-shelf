// "Wo du angemeldet bist" in Konto → Geräte (GET /api/auth/sessions, services/sessions.js): every browser and app signed in
// to this account, with "zuletzt aktiv", a bell where push or the app's reminders are on, and "Abmelden" per device (asks
// once; DELETE /api/auth/sessions/:id). Browsers that still get push without a live sign-in follow with "Entfernen".
import { useCallback, useEffect, useState } from 'react';
import { Bell, LogOut, Monitor, Smartphone } from 'lucide-react';
import { request } from '../../utils/api';
import { notify } from '../../utils/notify';
import { formatDay, formatRelative, formatTime } from '../../utils/format';
import { t } from '../../i18n/index.js';
import SettingsHelp from './SettingsHelp';

// the apps plan their reminders for this hour (app/reminders/reminderPlan.js REMINDER_HOUR; a test keeps both equal)
export const APP_REMINDER_HOUR = 9;
// "gerade aktiv" up to this age (the server writes "zuletzt aktiv" every 5 minutes)
const ACTIVE_MS = 6 * 60 * 1000;

// i18n
const MODE_LABELS = {
  day: 'Am Erscheinungstag',
  eve: 'Am Tag davor',
  week: 'Einmal pro Woche (montags)'
};

const hourText = (hour) => formatTime(new Date(2000, 0, 1, hour, 0));
const deviceName = (device) => device || t('Unbekannter Browser');
const isPhone = (device) => /Android|iOS/.test(device || '');

/** "gerade aktiv", "zuletzt aktiv vor 2 Std." */
export function activityText(session, now = Date.now()) {
  if (session.current || now - session.last_seen_at < ACTIVE_MS) return t('gerade aktiv');
  return t('zuletzt aktiv {when}', { when: formatRelative(session.last_seen_at, now) });
}

/** The bell line: push of this browser with its time, or the app's reminders; null without either. */
export function bellText(item) {
  if (item.push) {
    return t('Push an · {when}, {time}', { when: t(MODE_LABELS[item.push.mode] || MODE_LABELS.day), time: hourText(item.push.hour) });
  }
  if (item.reminders) return t('Erinnerungen an · {time}', { time: hourText(APP_REMINDER_HOUR) });
  return null;
}

function Bellline({ text }) {
  if (!text) return null;
  return (
    <p className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-amber-300">
      <Bell className="w-3 h-3" aria-hidden="true" /> {text}
    </p>
  );
}

function DeviceIcon({ device }) {
  const Icon = isPhone(device) ? Smartphone : Monitor;
  return <Icon className="w-4 h-4 mt-0.5 shrink-0 text-slate-400" aria-hidden="true" />;
}

function Confirm({ session, busy, onCancel, onConfirm }) {
  const name = deviceName(session.device);
  return (
    <div role="group" aria-label={t('{device} abmelden?', { device: name })} className="space-y-2 rounded-lg border border-amber-700/50 bg-amber-950/30 p-3">
      <p className="text-sm font-semibold text-slate-100">{t('{device} abmelden?', { device: name })}</p>
      <p className="text-xs text-slate-300">
        {session.app
          ? t('Die App fragt dort beim nächsten Öffnen wieder nach dem Passwort. Ihre Erinnerungen hören auf, sobald sie wieder online ist.')
          : t('Der Browser ist dann abgemeldet und bekommt keine Mitteilungen mehr.')}
      </p>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={onCancel} disabled={busy} className="btn-secondary text-xs">{t('Abbrechen')}</button>
        <button type="button" onClick={onConfirm} disabled={busy} className="btn-danger text-xs">{t('Abmelden')}</button>
      </div>
    </div>
  );
}

export default function SignInsList({ now }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(false);
  const [asking, setAsking] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const answer = await request('GET', '/api/auth/sessions');
      setData({ sessions: Array.isArray(answer?.sessions) ? answer.sessions : [], pushOnly: Array.isArray(answer?.push_only) ? answer.push_only : [] });
      setError(false);
    } catch (_) {
      setError(true);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const signOut = async (session) => {
    setBusy(true);
    try {
      await request('DELETE', `/api/auth/sessions/${session.id}`);
      notify.success(t('{device} ist abgemeldet.', { device: deviceName(session.device) }));
      setAsking(null);
      await load();
    } catch (e) {
      notify.error(e?.message || t('Abmelden fehlgeschlagen'));
    } finally {
      setBusy(false);
    }
  };

  const removePush = async (sub) => {
    setBusy(true);
    try {
      await request('DELETE', `/api/push/subscriptions/${sub.id}`);
      notify.success(t('{device} bekommt keine Mitteilungen mehr.', { device: deviceName(sub.device) }));
      await load();
    } catch (e) {
      notify.error(e?.message || t('Entfernen fehlgeschlagen'));
    } finally {
      setBusy(false);
    }
  };

  const at = now ?? Date.now();
  return (
    <div className="space-y-2" data-testid="signins">
      <h4 className="text-[13px] font-bold text-slate-100">{t('Wo du angemeldet bist')}</h4>
      <SettingsHelp
        text={t('Jeder Browser und jede App, in denen du gerade angemeldet bist.')}
        more={t('Kennst du ein Gerät nicht, melde es ab und ändere dein Passwort. „Abmelden“ stoppt auch die Mitteilungen an dieses Gerät.')}
      />
      {error && <p className="text-xs text-rose-300">{t('Die Anmeldungen konnten nicht geladen werden.')}</p>}
      {!error && !data && <p role="status" className="text-xs text-slate-400">{t('Wird geladen…')}</p>}
      {data && (
        <ul className="rounded-xl border border-slate-800 bg-slate-950/50 divide-y divide-slate-800" aria-label={t('Wo du angemeldet bist')}>
          {data.sessions.map((s) => (
            <li key={`s${s.id}`} className="px-3.5 py-2.5 space-y-2">
              <div className="flex flex-wrap sm:flex-nowrap items-start gap-x-3 gap-y-0.5">
                <DeviceIcon device={s.device} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-slate-100 flex flex-wrap items-center gap-x-2 gap-y-1">
                    {deviceName(s.device)}
                    {s.current && <span className="text-[10.5px] font-semibold text-brand-300 border border-brand-800 rounded-full px-1.5 py-px">{t('Dieses Gerät')}</span>}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    {activityText(s, at)} · {t('angemeldet seit {date}', { date: formatDay(s.created_at) })}
                  </p>
                  <Bellline text={bellText(s)} />
                </div>
                {s.current
                  // phones: its own line below, so name and date keep the width
                  ? <span className="w-full pl-7 text-[11px] text-slate-500 sm:w-auto sm:pl-0 sm:shrink-0 sm:max-w-[9rem] sm:text-right sm:text-slate-400">{t('Abmelden über das Menü')}</span>
                  : asking !== s.id && (
                    <button type="button" onClick={() => setAsking(s.id)} disabled={busy} aria-label={t('{device} abmelden', { device: deviceName(s.device) })} className="btn-secondary text-xs inline-flex items-center gap-1.5 shrink-0">
                      <LogOut className="w-3.5 h-3.5" aria-hidden="true" /> {t('Abmelden')}
                    </button>
                  )}
              </div>
              {asking === s.id && <Confirm session={s} busy={busy} onCancel={() => setAsking(null)} onConfirm={() => signOut(s)} />}
            </li>
          ))}
          {data.pushOnly.map((p) => (
            <li key={`p${p.id}`} className="px-3.5 py-2.5 flex items-start gap-3">
              <DeviceIcon device={p.device} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-slate-100">{deviceName(p.device)}</p>
                <p className="text-[11px] text-slate-400">{t('nicht mehr angemeldet, bekommt aber noch Mitteilungen')}</p>
                <Bellline text={bellText({ push: p })} />
              </div>
              <button type="button" onClick={() => removePush(p)} disabled={busy} aria-label={t('Mitteilungen an {device} beenden', { device: deviceName(p.device) })} className="btn-secondary text-xs shrink-0">
                {t('Entfernen')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
