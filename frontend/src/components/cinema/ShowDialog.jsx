import { useState } from 'react';
import { CalendarCheck2, CalendarPlus, ExternalLink, Pencil, Ticket, Trash2 } from 'lucide-react';
import { openLinkOutside } from '../../app/openExternal';
import { notify } from '../../utils/notify';
import { t } from '../../i18n/index.js';
import CardFrame from '../cards/CardFrame';
import { isCineStar, ownId, tagName, whenText } from './cinemaLabels';
import { deleteOwnShow, dropVisit, noteShow } from './visitActions';

const wide = 'w-full text-sm py-3 flex items-center justify-center gap-2 disabled:opacity-50';

/** One showing: tickets at the cinema (or its page), the own calendar and, for an own entry, changing and deleting it. */
export default function ShowDialog({ film, show, cinema, onClose, onChanged, onEdit }) {
  const [busy, setBusy] = useState(false);
  const own = ownId(show.id);
  const run = async (work) => {
    setBusy(true);
    try {
      await work();
      onClose();
    } catch (err) {
      notify.error(err);
      setBusy(false);
    }
  };
  return (
    <CardFrame title={film.title} onClose={onClose} testId="cinema-show-dialog">
      <div className="!mt-1">
        <p className="text-sm text-slate-200">{whenText(show.at)}</p>
        <p className="text-sm text-slate-400">{[cinema.name, ...show.tags.map(tagName)].join(', ')}</p>
      </div>
      <div className="space-y-2.5">
        {show.url && (
          <a href={show.url} target="_blank" rel="noopener noreferrer" onClick={openLinkOutside} className={`btn-primary ${wide}`}>
            {own ? <ExternalLink className="w-4 h-4 shrink-0" aria-hidden="true" /> : <Ticket className="w-4 h-4 shrink-0" aria-hidden="true" />}
            {own ? t('Seite von {name} öffnen', { name: cinema.name }) : t('Karten bei {name} kaufen', { name: isCineStar(cinema.key) ? 'CineStar' : cinema.name })}
          </a>
        )}
        {show.visit_id ? (
          <>
            <p className="text-sm font-semibold text-emerald-300 flex items-center justify-center gap-2 pt-1"><CalendarCheck2 className="w-4 h-4" aria-hidden="true" /> {t('Steht in deinem Kalender')}</p>
            <button type="button" disabled={busy} onClick={() => run(() => dropVisit({ id: show.visit_id, own: Boolean(own), showId: show.id }, onChanged))} className={`btn-secondary ${wide}`}>{t('Aus dem Kalender nehmen')}</button>
          </>
        ) : (
          <button type="button" disabled={busy} onClick={() => run(() => noteShow(show, onChanged))} className={`btn-secondary ${wide}`}><CalendarPlus className="w-4 h-4" aria-hidden="true" /> {t('In meinen Kalender')}</button>
        )}
        {own && (
          <div className="grid grid-cols-2 gap-2.5">
            <button type="button" disabled={busy} onClick={onEdit} className={`btn-secondary ${wide}`}><Pencil className="w-4 h-4" aria-hidden="true" /> {t('Ändern')}</button>
            <button type="button" disabled={busy} onClick={() => run(() => deleteOwnShow(own, onChanged))} className={`btn-secondary !text-rose-300 ${wide}`}><Trash2 className="w-4 h-4" aria-hidden="true" /> {t('Löschen')}</button>
          </div>
        )}
      </div>
      {!show.visit_id && <p className="text-[11px] text-slate-400">{t('Der Termin steht dann im Radar unter „Film-Termine“ und in deinem Kalender-Abo.')}</p>}
    </CardFrame>
  );
}
