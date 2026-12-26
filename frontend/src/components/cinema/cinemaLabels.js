import { formatDate, formatDayMonth, formatTime, getLocale } from '../../utils/format';
import { ALL_FILTER, displayTitle, kindOf } from '../../utils/animeHelpers';
import { t } from '../../i18n/index.js';

// the versions a showing can carry (core/modules/cinema/visits.js TAGS)
export const ORIGINAL_TAGS = ['OV', 'OmU', 'OmeU'];
// i18n
const TAG_NAMES = { OV: 'Originalton', OmU: 'Original mit Untertiteln', OmeU: 'Original mit englischen Untertiteln', '3D': '3D' };
export const tagName = (tag) => (TAG_NAMES[tag] ? t(TAG_NAMES[tag]) : tag);
export const tagTone = (tag) => (ORIGINAL_TAGS.includes(tag) ? 'bg-emerald-500/20 text-emerald-200' : 'bg-indigo-500/30 text-indigo-200');

export const chipClass = (active) => `text-xs px-3 py-1.5 [@media(pointer:coarse)]:py-2.5 rounded-full border whitespace-nowrap shrink-0 ${
  active ? 'bg-brand-600/30 border-brand-500/60 text-white' : 'border-slate-700 text-slate-300 hover:text-white'}`;

/** "own:4" -> 4 for an own cinema or a showing typed in there, null for one of the programme. */
export const ownId = (key) => (/^own:\d+$/.test(String(key || '')) ? Number(String(key).slice(4)) : null);

/** A cinema of the CineStar chain; the others come from the server's own source files or are typed in. */
export const isCineStar = (key) => String(key || '').startsWith('cinestar:');

// showings carry the local time of the cinema ("2026-12-27T20:30"): it is shown as written, whatever the device's zone
const dayOf = (at) => String(at || '').slice(0, 10);
const noon = (day) => new Date(`${day}T12:00:00`);
export const timeText = (at) => {
  const [hours, minutes] = String(at || '').slice(11, 16).split(':').map(Number);
  return formatTime(new Date(2000, 0, 1, hours, minutes));
};
/** "Sonntag, 27. Dezember 2026, 20:30 Uhr". */
export const whenText = (at) => t('{day}, {time} Uhr', { day: formatDate(dayOf(at), { long: true }), time: timeText(at) });
/** The two lines of a day button: ["Heute", "26.12."] or ["So", "27.12."]. */
export const dayLabel = (day, today) => [
  day === today ? t('Heute') : new Intl.DateTimeFormat(getLocale(), { weekday: 'short' }).format(noon(day)),
  formatDayMonth(noon(day), noon(day)) // the strip is a week long, so the year goes without saying
];

const fold = (text) => String(text || '').normalize('NFKD').replace(/\p{M}/gu, '').replace(/ß/g, 'ss').toLowerCase().trim();
/** The cinemas whose city or name has every typed word; umlauts may be left out ("koln" finds Köln). */
export function findCinemas(cinemas, query) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return (cinemas || []).filter((cinema) => { const text = fold(`${cinema.city} ${cinema.name}`); return words.every((word) => text.includes(word)); });
}

/** The films on the own list that can stand in a cinema: suggestions while typing a title. */
export function findOwnFilms(entries, query, limit = 5) {
  const typed = fold(query);
  if (!typed) return [];
  return (entries || [])
    .filter((e) => (kindOf(e) === 'movie' || e.format === 'MOVIE') && e.my_progress?.status && e.my_progress.status !== 'Abgebrochen')
    .filter((e) => fold(`${displayTitle(e)} ${e.title || ''} ${e.title_english || ''}`).includes(typed))
    .slice(0, limit);
}

/**
 * The films of one day: [{ ...film, groups: [{ cinema, shows }] }] with the showings per cinema in the order of `cinemas`.
 * `cinema` is a key or ALL_FILTER; `mine` keeps the films on the own list, `original` the showings with original sound.
 */
export function filmsOfDay(data, day, { cinema = ALL_FILTER, mine = false, original = false } = {}) {
  return (data?.films || []).filter((film) => !mine || film.anime_id).map((film) => {
    const shows = film.shows.filter((show) => dayOf(show.at) === day && (cinema === ALL_FILTER || show.cinema === cinema)
      && (!original || show.tags.some((tag) => ORIGINAL_TAGS.includes(tag))));
    return { ...film, groups: data.cinemas.map((c) => ({ cinema: c, shows: shows.filter((s) => s.cinema === c.key) })).filter((g) => g.shows.length) };
  }).filter((film) => film.groups.length)
    // the own list first, then what runs most often
    .sort((a, b) => Boolean(b.anime_id) - Boolean(a.anime_id) || count(b) - count(a) || a.title.localeCompare(b.title));
}
const count = (film) => film.groups.reduce((n, g) => n + g.shows.length, 0);

/** The day the programme opens with: the first one something runs on. */
export const firstDay = (data) => data.days.find((day) => data.films.some((film) => film.shows.some((show) => dayOf(show.at) === day))) || data.today;
