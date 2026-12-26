import api from '../../utils/api';
import { notify, UNDO_MS } from '../../utils/notify';
import { t } from '../../i18n/index.js';
import { ownId } from './cinemaLabels';

const undo = (onChanged, run) => ({
  duration: UNDO_MS,
  action: { label: t('Rückgängig'), onClick: () => run().then(onChanged, (err) => notify.error(err)) }
});
/** The fields POST /api/cinema/visits takes, from a visit the server answered. */
const fieldsOf = (visit) => ({
  own_cinema_id: visit.own_cinema_id, title: visit.title, date: visit.at.slice(0, 10), time: visit.at.slice(11), tags: visit.tags,
  in_calendar: visit.in_calendar, ...(visit.anime_id ? { anime_id: visit.anime_id } : {})
});

/** Puts a showing of the programme (or an own entry) into the calendar. */
export async function noteShow(show, onChanged) {
  const own = ownId(show.id);
  const { visit } = own ? await api.put(`/api/cinema/visits/${own}`, { in_calendar: true }) : await api.post('/api/cinema/visits', { show_id: show.id });
  notify.success(t('Steht in deinem Kalender'), undo(onChanged, () => (own ? api.put(`/api/cinema/visits/${own}`, { in_calendar: false }) : api.del(`/api/cinema/visits/${visit.id}`))));
  onChanged();
}

/** Takes a noted showing out of the calendar; an own entry stays in the programme of its cinema. */
export async function dropVisit({ id, own, showId }, onChanged) {
  if (own) await api.put(`/api/cinema/visits/${id}`, { in_calendar: false });
  else await api.del(`/api/cinema/visits/${id}`);
  notify.success(t('Aus deinem Kalender genommen'), undo(onChanged, () => (own ? api.put(`/api/cinema/visits/${id}`, { in_calendar: true }) : api.post('/api/cinema/visits', { show_id: showId }))));
  onChanged();
}

/** Deletes an own entry. */
export async function deleteOwnShow(id, onChanged) {
  const { visit } = await api.del(`/api/cinema/visits/${id}`);
  notify.success(t('„{title}“ gelöscht', { title: visit.title }), undo(onChanged, () => api.post('/api/cinema/visits', fieldsOf(visit))));
  onChanged();
}
