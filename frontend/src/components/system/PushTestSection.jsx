// Admin push test (System → Push-Mitteilungen), only for testing and to be removed later: services/pushAdmin.js on the
// server lists everything to delete. Shows every subscribed browser, sends a test to one or all of them and today's
// reminder of the admin's own browsers as a preview.
import { useCallback, useEffect, useState } from 'react';
import { BellRing, Eye, RefreshCw, Send } from 'lucide-react';
import api from '../../utils/api';
import { notify } from '../../utils/notify';
import { formatDateTime, formatDay, formatTime } from '../../utils/format';
import { t, tn } from '../../i18n/index.js';
import { Facts, Section } from './SystemSection';

// i18n-ignore: product names, the same in every language
const SERVICE_NAMES = { google: 'Chrome', mozilla: 'Firefox', apple: 'Safari', microsoft: 'Edge' };

export const serviceName = (service) => SERVICE_NAMES[service] || t('anderer Push-Dienst');

/** Browser and system stored when push was switched on ("Chrome · Windows"); browsers from before only name the push service's browser. */
export const browserName = (b) => b?.device || serviceName(b?.service);

/** The last reminder day: 'heute', else the date; 'noch nie' without one. */
function lastLabel(lastDay, today) {
  if (!lastDay) return t('noch nie');
  if (lastDay === today) return t('heute');
  return formatDay(`${lastDay}T12:00:00`);
}

/** One line of a result: who, which browser, what the push service said. */
function resultLine(r) {
  const who = `${r.username} · ${browserName(r)}`;
  if (r.ok) {
    const sent = r.messages ? ` (${tn('{n} Mitteilung', '{n} Mitteilungen', r.messages)})` : '';
    return { tone: 'text-emerald-300', text: `${who} – ${t('zugestellt')}${sent}` };
  }
  if (r.gone) return { tone: 'text-amber-300', text: `${who} – ${t('Push-Dienst kennt den Browser nicht mehr, entfernt')}` };
  if (r.status) return { tone: 'text-rose-300', text: `${who} – ${t('Push-Dienst antwortet {status}', { status: r.status })}` };
  return { tone: 'text-rose-300', text: `${who} – ${t('Push-Dienst nicht erreichbar')}` };
}

const SendIcon = ({ spinning }) => (spinning
  ? <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
  : <Send className="w-3.5 h-3.5" aria-hidden="true" />);

/**
 * The "Push-Mitteilungen" card of the system page (admins): key, HTTPS, browsers and today's reminders; "Test an alle
 * Browser", a test per browser and "Heutige Erinnerung an mich", each with its result list below.
 */
export default function PushTestSection({ env = globalThis }) {
  const [info, setInfo] = useState(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(null);
  const [result, setResult] = useState(null);

  const load = useCallback(async () => {
    try {
      setInfo(await api.get('/api/push/admin'));
      setFailed(false);
    } catch (_) {
      setFailed(true);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const run = async (name, label, action) => {
    setBusy(name);
    try {
      const answer = await action();
      setResult({ label, at: new Date(), results: Array.isArray(answer?.results) ? answer.results : [] });
      if (answer?.results?.some((r) => r.gone)) await load();
    } catch (e) {
      notify.error(e, { fallback: t('Test-Mitteilung konnte nicht gesendet werden') });
    } finally {
      setBusy(null);
    }
  };

  const testAll = () => run('all', t('Test an alle Browser'), () => api.post('/api/push/admin/test', {}));
  const testOne = (b) => run(`one:${b.id}`, t('Test an {name}', { name: `${b.username} · ${browserName(b)}` }), () => api.post('/api/push/admin/test', { id: b.id }));
  const preview = () => run('preview', t('Heutige Erinnerung an mich'), () => api.post('/api/push/admin/preview', {}));

  const browsers = info?.browsers || [];
  const own = browsers.some((b) => b.own);
  const secure = Boolean(env?.isSecureContext ?? env?.window?.isSecureContext);
  const lastRun = info?.last_run;
  // rendered twice (beside the heading from 640 px, under it on phones); only one of the two is visible
  const buttons = (extra) => (
    <>
      <button type="button" className={`btn-secondary text-xs inline-flex items-center gap-1.5 !px-3 !py-2 ${extra}`} disabled={Boolean(busy) || !own} onClick={preview}>
        {busy === 'preview' ? <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Eye className="w-3.5 h-3.5" aria-hidden="true" />} {t('Heutige Erinnerung an mich')}
      </button>
      <button type="button" className={`btn-primary text-xs inline-flex items-center gap-1.5 !px-3 !py-2 ${extra}`} disabled={Boolean(busy) || !browsers.length} onClick={testAll}>
        <SendIcon spinning={busy === 'all'} /> {t('Test an alle Browser')}
      </button>
    </>
  );
  return (
    <Section
      id="system-push-title"
      title={t('Push-Mitteilungen')}
      Icon={BellRing}
      busy={Boolean(busy)}
      actions={<div className="hidden sm:flex flex-wrap justify-end gap-2">{buttons('')}</div>}
    >
      {/* phones: the buttons under the heading, one per row */}
      <div className="flex sm:hidden flex-col gap-2">{buttons('w-full justify-center min-h-11')}</div>
      {failed && <p role="alert" className="text-xs text-rose-300">{t('Push-Daten konnten nicht geladen werden')}</p>}
      {!info && !failed && <p role="status" className="text-xs text-slate-400">{t('Wird geladen…')}</p>}
      {info && (
        <>
          <Facts rows={[
            [t('Push-Schlüssel'), <span key="key" className={info.key ? 'text-emerald-300' : 'text-rose-300'}>{info.key ? t('eingerichtet') : t('fehlt')}</span>],
            [t('HTTPS'), <span key="https" className={secure ? 'text-emerald-300' : 'text-amber-300'}>{secure ? t('ja') : t('nein, Push geht nur über HTTPS')}</span>],
            [t('Angemeldete Browser'), browsers.length
              ? t('{browsers} bei {users}', { browsers: tn('{n} Browser', '{n} Browser', browsers.length), users: tn('{n} Benutzer', '{n} Benutzern', info.users) })
              : t('keine')],
            [t('Erinnerungen heute'), t('{done} von {all} erinnert', { done: info.reminded_today, all: info.active })],
            [t('Letzter Lauf'), lastRun?.at
              ? `${formatDateTime(lastRun.at)} · ${tn('{n} gesendet', '{n} gesendet', lastRun.sent || 0)}`
              : t('noch keiner')],
            info.time_zone && [t('Zeitzone'), info.time_zone]
          ]} />

          {browsers.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-slate-300">{t('Browser')}</p>
              <ul className="space-y-1.5" data-testid="push-browsers">
                {browsers.map((b) => (
                  <li key={b.id} className="flex items-center gap-2 px-2 py-1.5 rounded-xl bg-slate-800/35">
                    <div className="flex-1 min-w-0 sm:grid sm:grid-cols-[minmax(0,1.1fr)_minmax(0,1.6fr)_minmax(0,1.6fr)] sm:gap-2 sm:items-center text-xs">
                      <p className="font-semibold text-white truncate">{b.username}</p>
                      <p className="text-slate-300 truncate">{browserName(b)}</p>
                      <p className="text-slate-400 sm:text-slate-300">
                        {`${b.hour}:00 · ${t('zuletzt {when}', { when: lastLabel(b.last_day, info.today) })}`}
                        {!b.active && <span className="text-amber-300">{` · ${t('ruht (keine Bearbeiter-Rolle)')}`}</span>}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => testOne(b)}
                      disabled={Boolean(busy)}
                      aria-label={t('Test an {name}', { name: `${b.username} · ${browserName(b)}` })}
                      title={t('Test an diesen Browser')}
                      className="hit-44 shrink-0 w-11 h-9 inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-300 hover:text-white hover:border-slate-600 disabled:opacity-50"
                    >
                      <SendIcon spinning={busy === `one:${b.id}`} />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {result && (
            <div role="status" className="space-y-1 p-3 rounded-xl border border-slate-800 bg-slate-950/60" data-testid="push-result">
              <p className="text-xs font-semibold text-slate-300">{`${t('Ergebnis „{label}“', { label: result.label })} · ${formatTime(result.at)}`}</p>
              {result.results.length === 0 && <p className="text-xs text-slate-400">{t('Kein Browser angemeldet')}</p>}
              {result.results.map((r) => {
                const line = resultLine(r);
                return <p key={r.id} className={`text-xs ${line.tone}`}>{line.text}{/* i18n-ignore: resultLine() translates the texts */}</p>;
              })}
            </div>
          )}

          <p className="text-xs text-slate-400">
            {t('„Test an alle Browser“ schickt jedem angemeldeten Browser die Mitteilung „Erinnerungen sind eingeschaltet“ und zeigt, ob sie beim Push-Dienst ankam. „Heutige Erinnerung an mich“ schickt nur an deine eigenen Browser, was heute in deiner Erinnerung stünde, auch wenn sie heute schon kam. Am Ablauf der echten Erinnerungen ändert beides nichts.')}
          </p>
        </>
      )}
    </Section>
  );
}
