import { memo, useId } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, ChevronDown, Clock, Play, Plus, Tv } from 'lucide-react';
import CoverImage from '../common/CoverImage';
import { ownerColor } from '../detail/OwnerBadges';
import { langFor } from '../common/lang';
import { openLinkOutside } from '../../app/openExternal';
import {
  PROGRESS_STATUSES, displayTitle, formatYearLine, progressText, progressPercent, plusOneDisabled, countdownText, staleText,
  initials, sourceBadges, continueTarget, airedEpisodes, stillAiring, kindOf, seasonEpisodeText
} from '../../utils/animeHelpers';
import { languageName } from '../../utils/editions';
import { t, tn } from '../../i18n/index.js';
import { animeProgressLabel } from '../../utils/enumLabels.js';

// a component, so the text is translated at render time (never t() at module scope)
function CoverFallback() {
  return (
    <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-b from-slate-900 to-slate-950 p-4 text-center">
      <Tv className="w-10 h-10 mb-2 opacity-50 text-slate-400" aria-hidden="true" />
      <span className="text-xs text-slate-400">{t('Kein Cover')}</span>
    </div>
  );
}
const COVER_FALLBACK = <CoverFallback />;

const ANIME_TITLE_CLASS = 'line-clamp-2 break-words hyphens-auto [overflow-wrap:anywhere]';

/**
 * One anime in the grid: cover, title, my progress (bar, +1, status), next episode and who else watches it. Clicking
 * the cover or the title opens the detail dialog. Without `canEdit` (visitor, offline) there are no controls.
 */
function AnimeCard({ anime, canEdit, onOpen, onPlusOne, onStatusChange, userId, now = new Date() }) {
  const titleId = useId();
  const mine = anime.my_progress;
  const watched = mine?.episodes_watched || 0;
  const aired = airedEpisodes(anime);
  const percent = progressPercent(watched, anime.episodes, aired);
  const airing = stillAiring(anime);
  const kind = kindOf(anime);
  const movie = kind === 'movie';
  const countdown = countdownText(anime.next_airing, now, kind);
  const stale = staleText(anime, now.getTime());
  const others = (anime.progress_users || []).filter((p) => p.user_id !== userId);
  const title = displayTitle(anime);
  const disabled = plusOneDisabled(mine, anime.episodes);
  const next = continueTarget(anime, { search: false });
  const episodeAt = seasonEpisodeText(anime, watched);
  const audio = mine?.audio_language || null;
  const subtitle = mine?.subtitle_language || null;
  const languageText = audio ? (subtitle ? t('{language} · Untertitel: {name}', { language: languageName(audio), name: languageName(subtitle) }) : languageName(audio)) : null;

  return (
    <article
      aria-labelledby={titleId}
      data-anime-id={anime.id}
      className="glass-card rounded-2xl overflow-hidden border border-slate-800 flex flex-col h-full"
    >
      <button
        type="button"
        onClick={() => onOpen(anime)}
        className="aspect-[2/3] bg-slate-950 relative overflow-hidden text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-400"
        aria-label={t('{title} öffnen', { title })}
      >
        <CoverImage src={anime.cover_image} className="w-full h-full object-cover" fallback={COVER_FALLBACK} />
        <span aria-hidden="true" className="absolute top-2 left-2 right-2 flex flex-wrap gap-1 pointer-events-none">
          {sourceBadges(anime).map((label) => (
            <span key={label} className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-slate-950/85 border border-slate-700 text-slate-200">{label}</span>
          ))}
          {anime.manual && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-slate-950/85 border border-slate-700 text-slate-300">{t('manuell')}</span>}
        </span>
      </button>

      <div className="p-3 flex flex-col gap-2 flex-1 min-w-0">
        <div className="min-w-0">
          <h3 id={titleId} lang={langFor(title) || 'de'} className="text-sm font-bold text-white leading-snug">
            <button type="button" onClick={() => onOpen(anime)} className="block max-w-full text-left hover:text-brand-300">
              <span className={ANIME_TITLE_CLASS}>{title}</span>
            </button>
          </h3>
          <p className="text-[11px] text-slate-400 flex items-center gap-1.5 mt-0.5 min-w-0">
            <span className="truncate">{formatYearLine(anime) || '–'}</span>
            {anime.manga_id && (
              <Link to={`/manga/${anime.manga_id}`} className="hit-44 text-brand-300 hover:text-brand-200 shrink-0" title={t('Zur verknüpften Reihe')} aria-label={t('Zur verknüpften Reihe')}>
                <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            )}
          </p>
        </div>

        <div>
          <div className="flex items-center justify-between text-[11px] text-slate-300 mb-1">
            <span className="min-w-0 flex items-center gap-1.5">
              <span className="min-w-0">{mine ? animeProgressLabel(mine.status) : t('Nicht auf meiner Liste')}</span>
              {audio && (
                <span role="img" className="shrink-0 text-[9px] font-bold px-1 rounded bg-slate-800 border border-slate-700 text-slate-200" aria-label={languageText} title={languageText}>
                  {audio.toUpperCase()}
                </span>
              )}
            </span>
            {!movie && (
              <span className="font-mono whitespace-nowrap shrink-0 ml-2" aria-label={anime.episodes > 0 ? tn('{watched} von {n} Folge gesehen', '{watched} von {n} Folgen gesehen', anime.episodes, { watched, n: anime.episodes }) : aired ? t('{watched} von bisher {aired} ausgestrahlten Folgen gesehen', { watched, aired }) : t('{watched} von unbekannt vielen Folgen gesehen', { watched })}>
                {episodeAt || progressText(watched, anime.episodes, aired)}
              </span>
            )}
          </div>
          {!movie && (
            <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden" aria-hidden="true">
              <div className="h-full bg-gradient-to-r from-brand-600 to-sky-400" style={{ width: `${percent ?? (watched > 0 ? 100 : 0)}%`, opacity: percent === null && watched > 0 ? 0.4 : 1 }} />
            </div>
          )}
        </div>

        {countdown && (
          <p className="text-[11px] text-sky-300 flex items-center gap-1">
            <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
            <span>{countdown}</span>
            {anime.next_airing?.estimated && <span className="text-[10px] px-1 rounded bg-slate-800 text-slate-300" title={t('Aus dem Sendeplatz geschätzt')}>{t('geschätzt')}</span>}
          </p>
        )}
        {stale && <p className="text-[10px] text-slate-400">{stale}</p>}

        {others.length > 0 && (
          <div className="flex items-center gap-1 flex-wrap" role="img" aria-label={t('Schauen auch: {names}', { names: others.map((o) => o.username).join(', ') })}>
            {others.map((o) => (
              <span
                key={o.user_id}
                aria-hidden="true"
                title={tn('{username}: {status}, {n} Folge', '{username}: {status}, {n} Folgen', o.episodes_watched, { username: o.username, status: animeProgressLabel(o.status), n: o.episodes_watched })}
                className="px-1 h-4 min-w-4 rounded-full text-[9px] font-bold flex items-center justify-center text-slate-950"
                style={{ background: ownerColor(o.user_id) }}
              >
                {initials(o.username)}
              </span>
            ))}
          </div>
        )}

        {next && (
          <a
            href={next.url}
            target="_blank"
            rel="noreferrer noopener"
            onClick={(e) => openLinkOutside(e, { preferApp: true })}
            aria-label={`${next.label}: ${title}`}
            className="hit-44 mt-auto btn-secondary text-[11px] leading-tight py-1.5 px-2 flex items-center justify-center gap-1 min-w-0"
          >
            <Play className="w-3 h-3 shrink-0" aria-hidden="true" />
            <span className="text-center">{next.label}</span>{/* i18n-ignore: continueTarget() translates the label */}
          </a>
        )}

        {canEdit && (
          <div className={`${next ? '' : 'mt-auto '}flex items-center gap-1.5 pt-1`}>
            {!movie && (
              <button
                type="button"
                onClick={() => onPlusOne(anime)}
                disabled={disabled}
                className="btn-primary text-xs max-sm:text-sm py-1.5 px-2.5 max-sm:h-10 max-sm:px-3.5 flex items-center justify-center gap-1 shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
                aria-label={t('{title}: eine Folge mehr gesehen', { title })}
                title={t('Eine Folge mehr gesehen')}
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />1
              </button>
            )}
            <label className="sr-only" htmlFor={`${titleId}-status`}>{t('Status für {title}', { title })}</label>
            {/* phones and tablets (below 1280 px, where the card is too narrow for "Status wählen"): a short "Status" button
                (the card names the status above); the native select lies invisible on top of it, so a tap opens the same
                list as before. Wide screens keep the visible select. */}
            <div className="relative min-w-0 flex-1">
              <select
                id={`${titleId}-status`}
                value={mine?.status || ''}
                onChange={(e) => onStatusChange(anime, e.target.value)}
                className="peer input-field text-base sm:text-xs py-1.5 px-2 min-w-0 w-full max-xl:absolute max-xl:inset-0 max-xl:z-10 max-xl:h-full max-xl:opacity-0 max-xl:cursor-pointer"
              >
                {!mine && <option value="">{t('Status wählen')}</option>}
                {PROGRESS_STATUSES.map((s) => {
                  const locked = airing && s === 'Gesehen';
                  return <option key={s} value={s} disabled={locked} title={locked ? t('Läuft noch') : undefined}>{animeProgressLabel(s)}</option>;
                })}
              </select>
              <span
                aria-hidden="true"
                data-status-button
                className="xl:hidden flex items-center justify-center gap-1 h-10 sm:h-8 rounded-lg bg-slate-950/70 border border-slate-700/80 text-sm sm:text-xs text-slate-200 peer-focus-visible:ring-2 peer-focus-visible:ring-brand-400 peer-hover:border-slate-600"
              >
                {t('Status')}
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              </span>
            </div>
          </div>
        )}
      </div>
    </article>
  );
}

export default memo(AnimeCard);
