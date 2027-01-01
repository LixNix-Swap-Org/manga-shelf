import { scanSeriesTitle } from '../../utils/scanHelpers';
import { t } from '../../i18n/index.js';
import { payloadText, serverText } from '../../i18n/serverText.js';
import { MODULE_VIEWS } from '../../modules/index.js';

// Vite always defines it; the guard keeps tests that render without Vite's define working.
export const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev';

// the core's views, then the views of the modules (frontend/src/modules: anime, episodes, films, filmdates, cards, boardgames)
export const MAIN_VIEWS = ['shelf', 'shopping', 'radar', ...MODULE_VIEWS];

const readView = (search) => {
  try {
    return new URLSearchParams(search || '').get('view');
  } catch (_) {
    return null;
  }
};

/** `?view=` of a start URL: a main view, or 'stats' (opens the statistics dialog over the shelf). */
export const parseInitialView = (search) => {
  const view = readView(search);
  if (view !== 'shelf' && MAIN_VIEWS.includes(view)) return { mainView: view, openStats: false };
  return { mainView: 'shelf', openStats: view === 'stats' };
};

/**
 * Query string for a main view; other parameters (the shelf filters) are kept, the shelf has no `view`, and `add`
 * (open the anime dialog for a series on arrival), `tab` (a part of the films tab), `set` (the open card set), `game` and `tonight` (board games) never survive a view change.
 */
export const viewSearch = (search, view) => {
  let params;
  try {
    params = new URLSearchParams(search || '');
  } catch (_) {
    params = new URLSearchParams();
  }
  params.delete('add');
  // `tab` (a part of the films tab) belongs to the link that opened it
  params.delete('tab');
  params.delete('entry');
  // `set` is the open set of the cards tab
  params.delete('set');
  // `game` is the open board game, `tonight` the phone page "Was spielen wir heute?"
  params.delete('game');
  params.delete('tonight');
  if (view === 'shelf' || !MAIN_VIEWS.includes(view)) params.delete('view');
  else params.set('view', view);
  const query = params.toString();
  return query ? `?${query}` : '';
};

/** Header quick toggles: a second tap on the active view returns to the shelf. */
export const nextQuickView = (current, target) => (current === target ? 'shelf' : target);

export const formatBadgeCount = (n) => {
  const value = Number(n) || 0;
  return value > 99 ? '99+' : String(value);
};

const isVisitorRole = (role) => role === 'visitor' || role === 'guest';

/** Visible role name; offline mode demotes everybody to read-only and says so. */
export const roleLabel = (user) => {
  if (!user) return '';
  if (user.offline) return t('Offline');
  if (user.role === 'admin') return t('Admin');
  if (user.role === 'editor') return t('Editor');
  if (isVisitorRole(user.role)) return t('Gast');
  return user.role ? String(user.role) : '';
};

export const roleBadgeClass = (user) => {
  if (!user || user.offline || isVisitorRole(user.role)) return 'bg-amber-500/20 text-amber-300 border-amber-500/40';
  if (user.role === 'admin') return 'bg-brand-500/20 text-brand-300 border-brand-500/40';
  return 'bg-sky-500/20 text-sky-300 border-sky-500/40';
};

// i18n
export const SCAN_OFFLINE_MESSAGE = 'Die ISBN-Suche braucht eine Verbindung zum Server.';
// i18n
export const SCAN_FAILED_MESSAGE = 'ISBN-Suche fehlgeschlagen (Server nicht erreichbar).';

/**
 * Dashboard action for an /api/lookup/isbn answer: navigate (a certain series), choose (one or more that may fit), prefill (unknown, editor),
 * notice (unknown, read-only user), notFound, error.
 */
export const scanDashboardAction = ({ ok, data, canEdit }) => {
  if (!ok || !data) {
    return { type: 'error', message: serverText(data) || t(SCAN_FAILED_MESSAGE) };
  }
  // the scanned volume itself (matched_volume) lets the series open right at it
  if (data.found && data.matched_manga) return { type: 'navigate', manga: data.matched_manga, volume: data.matched_volume || null };
  const candidates = Array.isArray(data.matched_candidates) ? data.matched_candidates.filter((c) => c && c.id != null) : [];
  // a single candidate is a guess as well (a light novel next to a manga of unknown kind, a spin-off): the person decides
  if (candidates.length > 0) return { type: 'choose', candidates, book: data.book || null };
  if (data.found && data.book) {
    if (canEdit) return { type: 'prefill', book: data.book };
    const name = scanSeriesTitle(data.book);
    return { type: 'notice', message: name ? t('Nicht in der Sammlung: {name}', { name }) : t('Diese Reihe ist nicht in der Sammlung.') };
  }
  return {
    type: 'notFound',
    message: payloadText(data, 'message') || t('Keine Daten zu dieser ISBN gefunden.'),
    canAdd: Boolean(canEdit)
  };
};
