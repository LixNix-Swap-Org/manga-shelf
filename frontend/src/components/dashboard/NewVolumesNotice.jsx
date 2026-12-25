import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BellPlus, CalendarClock, Check, X } from 'lucide-react';
import ToolDialog from '../modals/ToolDialog';
import CoverImage from '../common/CoverImage';
import { closeNewVolumesNotice, loadNewVolumesNotice, shortList, splitNotice, volumeRuns } from '../../utils/newVolumesNotice';
import { formatDate } from '../../utils/format';
import { statusLabel } from '../../utils/enumLabels.js';
import { notify } from '../../utils/notify';
import { t, tn } from '../../i18n/index.js';

const MONTH_ONLY = /^\d{4}-\d{2}$/;

/**
 * Start page notice about volumes the server's daily check added or switched to "Fehlt" (wireframe approved by Max,
 * Dec 5): large after the first run or many volumes, with "Ansehen" (a list in tabs), "Einkaufsliste" and
 * "Ausblenden"; one line on later days. Only series where this account owns volumes; closing is per account. A volume
 * whose date Manga Passion moved shows up under "Verschoben" with the earlier and the new date.
 */
export default function NewVolumesNotice({ enabled = true, onShowShopping }) {
  const [notice, setNotice] = useState(null);
  const [listOpen, setListOpen] = useState(false);
  const [tab, setTab] = useState(null);
  const headingId = useId();
  const alive = useRef(true);
  const navigate = useNavigate();

  const load = useCallback(() => {
    if (!enabled) {
      setNotice(null);
      return;
    }
    loadNewVolumesNotice()
      .then((body) => { if (alive.current) setNotice(body && Array.isArray(body.series) && body.series.length ? body : null); })
      .catch(() => { if (alive.current) setNotice(null); });
  }, [enabled]);

  useEffect(() => {
    alive.current = true;
    load();
    return () => { alive.current = false; };
  }, [load]);

  if (!notice) return null;
  const { released, announced, moved } = splitNotice(notice.series);
  const total = released.length + announced.length;
  // a month alone reads as "Februar 2027", and "auf den" only fits a day ("vom 20.12.2026 auf Februar 2027")
  const when = (d) => formatDate(d, { long: MONTH_ONLY.test(String(d || '').trim()) });
  const movedLabel = (v) => (MONTH_ONLY.test(String(v.release_date || '').trim())
    ? t('vom {from} auf {to}', { from: when(v.moved_from), to: when(v.release_date) })
    : t('vom {from} auf den {to}', { from: when(v.moved_from), to: when(v.release_date) }));

  const close = async () => {
    const runId = notice.run_id;
    setNotice(null);
    setListOpen(false);
    try {
      await closeNewVolumesNotice(runId);
    } catch (err) {
      notify.error(err);
    }
  };
  const openList = () => {
    setTab(released.length ? 'released' : (announced.length ? 'announced' : 'moved'));
    setListOpen(true);
  };

  const list = listOpen && (
    <ToolDialog id="new-volumes-list" title={t('Neu dazugekommen')} subtitle={t('Vom täglichen Abgleich mit Manga Passion')} Icon={BellPlus} onClose={() => setListOpen(false)} width="max-w-xl">
      <div role="tablist" aria-label={t('Neu dazugekommen')} className="flex flex-wrap gap-2 mb-3">
        {released.length > 0 && (
          <button type="button" role="tab" aria-selected={tab === 'released'} onClick={() => setTab('released')}
            className={`min-h-[40px] px-3 rounded-full border text-sm font-semibold ${tab === 'released' ? 'bg-brand-700 text-white border-brand-700 shadow-sm' : 'border-slate-700 text-slate-200 hover:bg-slate-800'}`}>
            {t('Erschienen ({n})', { n: released.length })}
          </button>
        )}
        {announced.length > 0 && (
          <button type="button" role="tab" aria-selected={tab === 'announced'} onClick={() => setTab('announced')}
            className={`min-h-[40px] px-3 rounded-full border text-sm font-semibold ${tab === 'announced' ? 'bg-brand-700 text-white border-brand-700 shadow-sm' : 'border-slate-700 text-slate-200 hover:bg-slate-800'}`}>
            {t('Angekündigt ({n})', { n: announced.length })}
          </button>
        )}
        {moved.length > 0 && (
          <button type="button" role="tab" aria-selected={tab === 'moved'} onClick={() => setTab('moved')}
            className={`min-h-[40px] px-3 rounded-full border text-sm font-semibold ${tab === 'moved' ? 'bg-brand-700 text-white border-brand-700 shadow-sm' : 'border-slate-700 text-slate-200 hover:bg-slate-800'}`}>
            {t('Verschoben ({n})', { n: moved.length })}
          </button>
        )}
      </div>
      <ul role="tabpanel" className="divide-y divide-slate-800">
        {tab === 'moved' && moved.map((v) => (
          <li key={v.id}>
            <button type="button" onClick={() => { setListOpen(false); navigate(`/manga/${v.series.manga_id}`); }}
              className="w-full flex items-center gap-3 py-2.5 text-left hover:bg-slate-800/60 rounded-lg px-1">
              <CoverImage src={[v.cover_image, v.series.cover_image]} alt="" className="w-9 h-12 rounded object-cover bg-slate-800 shrink-0" />
              <span className="flex-1 min-w-0">
                <span className="block font-semibold text-white truncate">{v.series.title}</span>
                <span className="block text-xs text-slate-400">{tn('Band {numbers}', 'Bände {numbers}', 1, { numbers: v.volume_number })} · {movedLabel(v)}</span>
              </span>
              <span className="shrink-0 text-[11px] font-bold rounded-full px-2 py-0.5 bg-slate-700/60 text-slate-200">{statusLabel(v.status)}</span>
            </button>
          </li>
        ))}
        {tab !== 'moved' && notice.series.map((s) => {
          const vols = s.volumes.filter((v) => !v.moved_only && (tab === 'released' ? v.status === 'Fehlt' : v.status !== 'Fehlt'));
          if (!vols.length) return null;
          const first = vols.find((v) => v.release_date);
          const when = first ? formatDate(first.release_date) : '';
          return (
            <li key={s.manga_id}>
              <button type="button" onClick={() => { setListOpen(false); navigate(`/manga/${s.manga_id}`); }}
                className="w-full flex items-center gap-3 py-2.5 text-left hover:bg-slate-800/60 rounded-lg px-1">
                <CoverImage src={s.cover_image} alt="" className="w-9 h-12 rounded object-cover bg-slate-800 shrink-0" />
                <span className="flex-1 min-w-0">
                  <span className="block font-semibold text-white truncate">{s.title}</span>
                  <span className="block text-xs text-slate-400">
                    {tn('Band {numbers}', 'Bände {numbers}', vols.length, { numbers: volumeRuns(vols.map((v) => v.volume_number)) })}
                    {when && ` · ${tab === 'released' ? t('seit {date}', { date: when }) : t('ab {date}', { date: when })}`}
                  </span>
                </span>
                <span className={`shrink-0 text-[11px] font-bold rounded-full px-2 py-0.5 ${tab === 'released' ? 'bg-amber-500/20 text-amber-200' : 'bg-violet-500/25 text-violet-200'}`}>
                  {statusLabel(tab === 'released' ? 'Fehlt' : 'Erscheint bald')}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </ToolDialog>
  );

  if (!notice.large) {
    return (
      <>
        <section id="new-volumes-notice" aria-labelledby={headingId} className="mb-6 sm:mb-8 rounded-2xl border border-sky-500/50 bg-sky-950/50 p-3 sm:p-4 flex items-start gap-3">
          <Check className="w-5 h-5 text-sky-300 shrink-0 mt-0.5" aria-hidden="true" />
          <div id={headingId} className="flex-1 min-w-0 text-sm text-slate-100 space-y-1">
            {released.length > 0 && (
              <p>{tn('{n} Band ist erschienen und steht jetzt auf der Einkaufsliste: {titles}', '{n} Bände sind erschienen und stehen jetzt auf der Einkaufsliste: {titles}', released.length, { titles: shortList(released) })}</p>
            )}
            {announced.length > 0 && (
              <p>{tn('{n} neuer Band ist angekündigt: {titles}', '{n} neue Bände sind angekündigt: {titles}', announced.length, { titles: shortList(announced) })}</p>
            )}
            {moved.length > 0 && (
              <p className="flex items-start gap-1.5">
                <CalendarClock className="w-4 h-4 text-sky-300 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{tn('{n} Termin hat sich verschoben: {titles}', '{n} Termine haben sich verschoben: {titles}', moved.length, { titles: shortList(moved) })}</span>
              </p>
            )}
            <button type="button" onClick={openList} aria-label={total > 0 ? t('Neue Bände ansehen') : t('Verschobene Termine ansehen')} className="text-xs font-semibold text-sky-300 hover:text-sky-200 underline underline-offset-2">{t('Ansehen')}</button>
          </div>
          <button type="button" onClick={close} className="hit-44 shrink-0 text-slate-400 hover:text-white p-1 rounded-lg" aria-label={t('Hinweis schließen')} title={t('Hinweis schließen')}>
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </section>
        {list}
      </>
    );
  }

  return (
    <>
      <section id="new-volumes-notice" aria-labelledby={headingId} className="mb-6 sm:mb-8 rounded-2xl border border-sky-500/50 bg-sky-950/50 p-4 flex items-start gap-3 sm:gap-4">
        <span className="flex w-9 h-9 sm:w-10 sm:h-10 rounded-2xl bg-sky-500/20 border border-sky-500/40 items-center justify-center text-sky-300 shrink-0">
          <BellPlus className="w-5 h-5" aria-hidden="true" />
        </span>
        <div className="flex-1 min-w-0">
          <h3 id={headingId} className="text-sm sm:text-base font-bold text-white">
            {total > 0
              ? tn('{n} neuer Band ist von selbst dazugekommen', '{n} neue Bände sind von selbst dazugekommen', total)
              : tn('{n} Termin hat sich verschoben', '{n} Termine haben sich verschoben', moved.length)}
          </h3>
          <p className="text-sm text-slate-200 mt-1">
            {tn('Aus {n} Reihe, von der du Bände hast.', 'Aus {n} Reihen, von denen du Bände hast.', notice.series.length)}
            {released.length > 0 && <> {tn('{n} ist schon erschienen und steht auf der Einkaufsliste.', '{n} sind schon erschienen und stehen auf der Einkaufsliste.', released.length)}</>}
            {announced.length > 0 && <> {tn('{n} ist angekündigt und steht im Radar.', '{n} sind angekündigt und stehen im Radar.', announced.length)}</>}
            {total > 0 && moved.length > 0 && <> {tn('{n} Termin hat sich verschoben.', '{n} Termine haben sich verschoben.', moved.length)}</>}
          </p>
          <div className="flex flex-wrap gap-2 mt-3">
            <button type="button" id="btn-new-volumes-open" onClick={openList} aria-label={total > 0 ? t('Neue Bände ansehen') : t('Verschobene Termine ansehen')} className="btn-primary text-xs px-4 min-h-[44px]">{t('Ansehen')}</button>
            {released.length > 0 && onShowShopping && (
              <button type="button" onClick={onShowShopping} className="hidden sm:inline-flex btn-secondary text-xs px-4 min-h-[44px] items-center">{t('Einkaufsliste')}</button>
            )}
            <button type="button" onClick={close} className="btn-secondary text-xs px-4 min-h-[44px]">{t('Ausblenden')}</button>
          </div>
        </div>
        <button type="button" onClick={close} className="hidden sm:block hit-44 shrink-0 text-slate-400 hover:text-white p-1 rounded-lg" aria-label={t('Hinweis schließen')} title={t('Hinweis schließen')}>
          <X className="w-5 h-5" aria-hidden="true" />
        </button>
      </section>
      {list}
    </>
  );
}
