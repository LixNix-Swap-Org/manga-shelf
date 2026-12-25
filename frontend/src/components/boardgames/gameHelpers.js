// What the views of the module "Brettspiele" work out from GET /api/boardgames: texts of a game and "Was spielen wir heute?".
import { formatDayMonth, formatNumber } from '../../utils/format.js';
import { t, tn } from '../../i18n/index.js';

/** After so many days without a play a game counts as "Lange nicht gespielt". */
export const LONG_AGO_DAYS = 90;

/** 'YYYY-MM-DD' as a local day (new Date(text) would be UTC and show the day before west of Greenwich). */
export function dayOf(text) {
  const [y, m, d] = String(text || '').split('-').map(Number);
  return y && m && d ? new Date(y, m - 1, d) : null;
}

export const daysSince = (day, today) => Math.round((dayOf(today) - dayOf(day)) / 86400000);
export const isLongAgo = (game, today) => !game.last_played || daysSince(game.last_played, today) > LONG_AGO_DAYS;

const range = (from, to) => (from && to && from !== to ? `${formatNumber(from)}–${formatNumber(to)}` : formatNumber(to || from));

/** "2–4", "3", "ab 2", "bis 6"; '' when nothing is entered. */
export function playersShort({ min_players: min, max_players: max }) {
  if (min && !max) return t('ab {n}', { n: min });
  if (max && !min) return t('bis {n}', { n: max });
  return range(min, max);
}
/** "30–45 Min."; '' when nothing is entered. */
export function minutesShort({ min_minutes: min, max_minutes: max }) {
  return min || max ? t('{minutes} Min.', { minutes: range(min, max) }) : '';
}

/** "3 bis 4 Personen", "2 Personen", "ab 2 Personen". */
export function playersLong({ min_players: min, max_players: max }) {
  if (!min && !max) return '';
  if (min && !max) return tn('ab {n} Person', 'ab {n} Personen', min);
  if (max && !min) return tn('bis {n} Person', 'bis {n} Personen', max);
  return min === max ? tn('{n} Person', '{n} Personen', max) : t('{min} bis {max} Personen', { min, max });
}

/** Names of an account the reader may not see come as null. */
export const personName = (name) => name || t('Jemand');
export const ownerText = (game) => (game.owner_user_id === null ? t('Gemeinsam') : personName(game.owner_name));
export function lastPlayedText(game, today) {
  if (!game.last_played) return t('noch nie gespielt');
  return game.last_played === today ? t('zuletzt heute') : t('zuletzt {date}', { date: formatDayMonth(dayOf(game.last_played), dayOf(today)) });
}

const known = (item) => Boolean(item.min_players || item.max_players);
const holds = (item, count, orMore) => (item.max_players || Infinity) >= count && (orMore || (item.min_players || 1) <= count);

/**
 * Whether `count` people (`orMore`: at least so many) can play: null = no, '' = with the game alone, else the name of the
 * expansion that makes room for them. A game without a number of players fits everybody.
 */
export function roomFor(game, count, orMore = false) {
  if (!count || !known(game) || holds(game, count, orMore)) return '';
  const extra = (game.expansions || []).find((e) => !e.wished && !e.lent && known(e) && holds(e, count, orMore));
  return extra ? extra.name : null;
}

/** The time a game takes at most; null when nobody entered it. */
export const longestMinutes = (game) => game.max_minutes || game.min_minutes || null;

/**
 * "Was spielen wir heute?": the games that are in the house, have room for `count` people and fit into `minutes` (null =
 * any), never played ones first, then the one waiting longest. Games without players or time come last: they may not fit.
 * [{ game, expansion }]
 */
export function suggestGames(games, { count = null, orMore = false, minutes = null } = {}) {
  const unsure = (game) => (count && !known(game)) || (minutes && !longestMinutes(game)) ? 1 : 0;
  return games
    .filter((game) => !game.lent && (!minutes || (longestMinutes(game) || 0) <= minutes))
    .map((game) => ({ game, expansion: roomFor(game, count, orMore) }))
    .filter((hit) => hit.expansion !== null)
    .sort((a, b) => unsure(a.game) - unsure(b.game) || (a.game.last_played || '').localeCompare(b.game.last_played || '') || a.game.name.localeCompare(b.game.name));
}

/** One of `hits` at random, another one than `lastId` when there is a choice. */
export function drawGame(hits, lastId = null, random = Math.random) {
  const pool = hits.length > 1 ? hits.filter((h) => h.game.id !== lastId) : hits;
  return pool.length ? pool[Math.floor(random() * pool.length)].game.id : null;
}

/** The filter chips above the list; a game without players or time is no answer to them. */
export const GAME_FILTERS = {
  all: () => true,
  two: (game) => known(game) && roomFor(game, 2) === '',
  short: (game) => longestMinutes(game) !== null && longestMinutes(game) <= 30,
  long: (game, today) => isLongAgo(game, today)
};

/** Three lengths of a play to tap, around what the box says. */
export function minuteChoices(game) {
  const from = game?.min_minutes || game?.max_minutes;
  const to = game?.max_minutes || game?.min_minutes;
  if (!from) return [30, 60, 90];
  if (from !== to) return [...new Set([from, Math.round((from + to) / 10) * 5, to])].sort((a, b) => a - b);
  const step = to <= 25 ? 5 : 15;
  return [to - step, to, to + step].filter((n) => n > 0);
}

/** A stable key of a player: an account or a name. */
export const playerKey = (p) => (p.user_id ? `u${p.user_id}` : `n${String(p.name).trim().toLowerCase()}`);
/** The last guests worth offering by name: not the nameless "Gast", "Gast 2", which have a button of their own. */
export const namedGuests = (names) => {
  const plain = t('Gast').toLowerCase();
  return (names || []).filter((name) => name.toLowerCase().replace(/\s*\d+$/, '') !== plain);
};
/** "Gast", "Gast 2", … : the next name that is still free among `players`. */
export function nextGuest(players) {
  const taken = new Set(players.map(playerKey));
  for (let n = 1; ; n++) {
    const name = n === 1 ? t('Gast') : t('Gast {n}', { n });
    if (!taken.has(playerKey({ name }))) return name;
  }
}
