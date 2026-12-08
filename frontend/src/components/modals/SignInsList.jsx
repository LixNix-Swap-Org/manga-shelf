// "Wo du angemeldet bist" in Konto → Geräte (GET /api/auth/sessions, services/sessions.js): every browser and app signed in
// to this account, with "zuletzt aktiv", a bell where push or the app's reminders are on, and "Abmelden" per device (asks
// once; DELETE /api/auth/sessions/:id). Browsers that still get push without a live sign-in follow with "Entfernen".
// Other sign-ins with the same name ("Chrome · Windows", app or browser) are one row with their count, the newest
// activity and "Alle abmelden" (asks once, then one DELETE each); "Einzeln zeigen" lists them with their own button.
import { useCallback, useEffect, useState } from 'react';
import { Bell, ChevronDown, ChevronUp, LogOut, Monitor, Smartphone } from 'lucide-react';
import { request } from '../../utils/api';
import { notify } from '../../utils/notify';
import { formatDay, formatRelative, formatTime } from '../../utils/format';
import { t, tn } from '../../i18n/index.js';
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

/**
 * The rows of the list: this device alone first, then the other sign-ins in their order with those of the same name
 * and kind (browser or app) together, at the place of the first one. `{ key, sessions }`; one session = a plain row.
 */
export function groupSignIns(sessions) {
  const groups = [];
  const byName = new Map();
  for (const session of sessions) {
    if (session.current) {
      groups.unshift({ key: `s${session.id}`, sessions: [session] });
      continue;
    }
    const name = `${session.app ? 'app' : 'web'}|${session.device || ''}`;
    const group = byName.get(name);
    if (group) group.sessions.push(session);
    else {
      const fresh = { key: `g${session.id}`, sessions: [session] };
      byName.set(name, fresh);
      groups.push(fresh);
    }
  }
  return groups;
}

/** The bell line of a group: the newest bell of its sign-ins, "nicht bei allen" when some have none. */
export function groupBellText(sessions) {
  const ringing = sessions.filter((s) => bellText(s));
  if (!ringing.length) return null;
  if (ringing.length === sessions.length) return bellText(ringing[0]);
  const [first] = ringing;
  if (first.push) {
    return t('Push an, nicht bei allen · {when}, {time}', { when: t(MODE_LABELS[first.push.mode] || MODE_LABELS.day), time: hourText(first.push.hour) });
  }
  return t('Erinnerungen an, nicht bei allen · {time}', { time: hourText(APP_REMINDER_HOUR) });
}

const newestSeen = (sessions) => sessions.reduce((best, s) => (s.last_seen_at > best.last_seen_at ? s : best), sessions[0]);
const oldestCreated = (sessions) => Math.min(...sessions.map((s) => s.created_at));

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

function GroupConfirm({ group, busy, onCancel, onConfirm }) {
  const [first] = group.sessions;
  const name = deviceName(first.device);
  return (
    <div role="group" aria-label={t('Alle Anmeldungen von {device} abmelden?', { device: name })} className="mt-2 space-y-2 rounded-lg border border-amber-700/50 bg-amber-950/30 p-3">
      <p className="text-sm font-semibold text-slate-100">{t('Alle Anmeldungen von {device} abmelden?', { device: name })}</p>
      <p className="text-xs text-slate-300">
        {first.app
          ? t('Die Apps fragen dort beim nächsten Öffnen wieder nach dem Passwort. Ihre Erinnerungen hören auf, sobald sie wieder online sind.')
          : t('Dort fragt Manga Shelf beim nächsten Öffnen wieder nach dem Passwort, und die Mitteilungen an diese Browser hören auf.')}
      </p>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={onCancel} disabled={busy} className="btn-secondary text-xs">{t('Abbrechen')}</button>
        <button type="button" onClick={onConfirm} disabled={busy} className="btn-danger text-xs">{t('Alle abmelden')}</button>
      </div>
    </div>
  );
}

/** Several sign-ins of one name: count, newest activity, oldest start, "Alle abmelden", "Einzeln zeigen". */
function GroupRow({ group, at, busy, asking, setAsking, open, onToggle, onSignOut, onSignOutAll }) {
  const { sessions } = group;
  const [first] = sessions;
  const name = deviceName(first.device);
  const listId = `signins-${group.key}`;
  const askingAll = asking === group.key;
  const allButton = !askingAll && (
    <button type="button" onClick={() => setAsking(group.key)} disabled={busy} aria-label={t('Alle Anmeldungen von {device} abmelden', { device: name })} className="btn-secondary text-xs inline-flex items-center gap-1.5 shrink-0">
      <LogOut className="w-3.5 h-3.5" aria-hidden="true" /> {t('Alle abmelden')}
    </button>
  );
  const toggle = (
    <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={listId} className="min-h-8 inline-flex items-center gap-1 text-xs font-semibold text-brand-300 hover:text-brand-200">
      {open ? <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" /> : <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />}
      {open ? t('Einzeln ausblenden') : t('Einzeln zeigen')}
    </button>
  );
  return (
    <li className="px-3.5 py-2.5" data-testid="signin-group">
      {/* phones: toggle and button share the row under the text, so name and dates keep the width; from 640 px the
          button sits at the right of the first row and the toggle under the text */}
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1">
        <div className="row-start-1 col-start-1"><DeviceIcon device={first.device} /></div>
        <div className="row-start-1 col-start-2 col-span-2 sm:col-span-1 min-w-0">
          <p className="text-sm font-semibold text-slate-100 flex flex-wrap items-center gap-x-2 gap-y-1">
            {name}
            <span className="text-[10.5px] font-bold text-slate-200 bg-slate-800 border border-slate-700 rounded-full px-1.5 py-px">{tn('{n} Anmeldung', '{n} Anmeldungen', sessions.length)}</span>
          </p>
          <p className="text-[11px] text-slate-400">
            {activityText(newestSeen(sessions), at)} · {t('älteste seit {date}', { date: formatDay(oldestCreated(sessions)) })}
          </p>
          <Bellline text={groupBellText(sessions)} />
        </div>
        <div className="row-start-2 col-start-2 justify-self-start self-center">{toggle}</div>
        {allButton && <div className="row-start-2 col-start-3 self-center sm:row-start-1 sm:self-start">{allButton}</div>}
      </div>
      {askingAll && <GroupConfirm group={group} busy={busy} onCancel={() => setAsking(null)} onConfirm={() => onSignOutAll(group)} />}
      {open && (
        <ul id={listId} className="mt-2 ml-7 border-l border-slate-800" aria-label={t('Anmeldungen von {device}', { device: name })}>
          {sessions.map((s) => (
            <li key={s.id} className="pl-3 py-1.5 space-y-2">
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] text-slate-400">{activityText(s, at)} · {t('angemeldet seit {date}', { date: formatDay(s.created_at) })}</p>
                  <Bellline text={bellText(s)} />
                </div>
                {asking !== s.id && (
                  <button type="button" onClick={() => setAsking(s.id)} disabled={busy} aria-label={t('{device} abmelden', { device: name })} className="btn-secondary text-xs inline-flex items-center gap-1.5 shrink-0">
                    <LogOut className="w-3.5 h-3.5" aria-hidden="true" /> {t('Abmelden')}
                  </button>
                )}
              </div>
              {asking === s.id && <Confirm session={s} busy={busy} onCancel={() => setAsking(null)} onConfirm={() => onSignOut(s)} />}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

export default function SignInsList({ now }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(false);
  const [asking, setAsking] = useState(null);
  const [busy, setBusy] = useState(false);
  const [openGroups, setOpenGroups] = useState(() => new Set());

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

  // one DELETE per sign-in of the group; the list is loaded again either way, so what failed stays visible
  const signOutAll = async (group) => {
    setBusy(true);
    let failed = 0;
    for (const session of group.sessions) {
      try {
        await request('DELETE', `/api/auth/sessions/${session.id}`);
      } catch (_) {
        failed++;
      }
    }
    const name = deviceName(group.sessions[0].device);
    if (failed) notify.error(t('Nicht alle Anmeldungen von {device} konnten abgemeldet werden.', { device: name }));
    else notify.success(t('Alle Anmeldungen von {device} sind abgemeldet.', { device: name }));
    setAsking(null);
    try {
      await load();
    } finally {
      setBusy(false);
    }
  };

  const toggleGroup = (key) => setOpenGroups((current) => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  });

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
          {groupSignIns(data.sessions).map((group) => {
            if (group.sessions.length > 1) {
              return (
                <GroupRow
                  key={group.key}
                  group={group}
                  at={at}
                  busy={busy}
                  asking={asking}
                  setAsking={setAsking}
                  open={openGroups.has(group.key)}
                  onToggle={() => toggleGroup(group.key)}
                  onSignOut={signOut}
                  onSignOutAll={signOutAll}
                />
              );
            }
            const [s] = group.sessions;
            return (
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
                  ? <span className="w-full pl-7 text-[11px] text-slate-400 sm:w-auto sm:pl-0 sm:shrink-0 sm:max-w-[9rem] sm:text-right">{t('Abmelden über das Menü')}</span>
                  : asking !== s.id && (
                    <button type="button" onClick={() => setAsking(s.id)} disabled={busy} aria-label={t('{device} abmelden', { device: deviceName(s.device) })} className="btn-secondary text-xs inline-flex items-center gap-1.5 shrink-0">
                      <LogOut className="w-3.5 h-3.5" aria-hidden="true" /> {t('Abmelden')}
                    </button>
                  )}
              </div>
              {asking === s.id && <Confirm session={s} busy={busy} onCancel={() => setAsking(null)} onConfirm={() => signOut(s)} />}
            </li>
            );
          })}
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
