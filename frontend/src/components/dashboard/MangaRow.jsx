import { memo } from 'react';
import { BookOpen, BuildingComplex, ChevronRight, Trash } from 'lucide-react';
import { Link } from 'react-router-dom';
import CoverImage from '../common/CoverImage';
import { getSeriesProgress, getChapterProgress, isWebtoon } from '../../utils/volumeHelpers';
import { getReadState } from '../../utils/collectionHelpers';
import { formatCount, formatMoney, formatNumber } from '../../utils/format';
import { langFor } from '../common/lang';
import { splitAuthors } from '../../utils/seriesMeta';
import { AuthorButtons } from './MangaCard';
import { t, tn } from '../../i18n/index.js';
import { mangaStatusLabel } from '../../utils/enumLabels.js';
import LanguagePill from '../common/LanguagePill';
import WebtoonPill from '../common/WebtoonPill';
import { editionCurrency, editionLanguage, editionRegion } from '../../utils/editions';

const COVER_FALLBACK = (
  <div className="w-full h-full flex items-center justify-center text-slate-700">
    <BookOpen className="w-4 h-4" />
  </div>
);

const hasPublisher = (manga) => Boolean(manga.publisher) && manga.publisher !== 'Unbekannt'; // i18n-ignore: stored placeholder value

/**
 * One row of the list view; `onDelete(event, id, title)` and `onAuthorClick(name)` must be stable for the memo to hold.
 * Between 640 and 1023 px the publisher sits in the second line (in front of the author while the list is sorted by
 * publisher, `publisherFirst`) and "Details" is an arrow button, so the table fits without scrolling sideways. On phones
 * status and progress stand under the title instead of in columns of their own, and the title itself opens the series.
 */
function MangaRow({ manga, canEdit, getStatusBadge, onDelete, onAuthorClick, className, publisherFirst = false }) {
  const { owned, total, extras, pct } = getSeriesProgress(manga);
  const readState = getReadState(manga);
  const authors = onAuthorClick ? splitAuthors(manga.author) : [];
  const chapters = isWebtoon(manga) ? getChapterProgress(manga) : null;
  const chaptersText = chapters && `${formatNumber(chapters.read, 1)}${chapters.total > 0 ? ` / ${formatNumber(chapters.total)}` : ''} ${t('Kap.')}`;
  const volumesText = `${owned} ${total > 0 ? `/ ${total}` : (owned === 1 ? t('Band') : t('Bde.'))}${extras > 0 ? ` +${extras}` : ''}`;
  const readText = readState.read > 0 ? t('({read} gelesen • {pct}%)', { read: readState.read, pct: readState.pct }) : t('(Ungelesen)');
  const publisherLine = hasPublisher(manga) ? (
    <span className="hidden sm:inline lg:hidden" data-testid="row-publisher">
      {publisherFirst ? <>{manga.publisher}<span aria-hidden="true"> · </span></> : <><span aria-hidden="true"> · </span>{manga.publisher}</>}
    </span>
  ) : null;

  return (
    <tr className={className}>
      <td className="py-2.5 pl-3 pr-0 sm:px-4 align-top sm:align-middle">
        <Link to={`/manga/${manga.id}`} aria-label={manga.title} className="block w-10 h-14 rounded-lg overflow-hidden bg-slate-950 border border-slate-800 shrink-0">
          <CoverImage
            src={manga.cover_image}
            className="w-full h-full object-cover group-hover:scale-105 transition-transform"
            fallback={COVER_FALLBACK}
          />
        </Link>
      </td>
      {/* a title or author without spaces may break anywhere, so the table never grows past its panel */}
      <td className="py-2.5 px-3 sm:px-4 [overflow-wrap:anywhere]">
        <div className="flex items-center gap-1.5 min-w-0">
          <Link to={`/manga/${manga.id}`} className="font-bold text-white hover:text-brand-400 transition-colors text-sm line-clamp-2 sm:line-clamp-1 min-w-0 break-words [overflow-wrap:anywhere]">
            {manga.title}
          </Link>
          <LanguagePill language={editionLanguage(manga)} region={editionRegion(manga)} />
          <WebtoonPill format={manga.format} />
        </div>
        <div className="text-slate-400 text-xs mt-0.5 [@media(pointer:coarse)]:mt-1.5 [@media(pointer:fine)]:line-clamp-1">
          {publisherFirst && publisherLine}
          {authors.length ? <AuthorButtons names={authors} onAuthorClick={onAuthorClick} buttonClassName="hit-44" /> : (manga.author || t('Kein Autor'))}
          {manga.alt_title && <span className="text-slate-400 ml-1.5">(<span lang={langFor(manga.alt_title)}>{manga.alt_title}</span>)</span>}
          {!publisherFirst && publisherLine}
        </div>
        <div className="sm:hidden mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1" data-testid="row-phone-progress">
          <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold uppercase tracking-wider border ${getStatusBadge(manga.status)}`}>
            {mangaStatusLabel(manga.status)}
          </span>
          <span className="font-bold text-white font-mono whitespace-nowrap">{chaptersText || volumesText}</span>
          {!chapters && <span className={`text-[10px] font-mono whitespace-nowrap ${readState.complete ? 'text-emerald-400 font-bold' : readState.read > 0 ? 'text-sky-300' : 'text-slate-400'}`}>{readText}</span>}
        </div>
      </td>
      <td className="py-2.5 px-4 hidden lg:table-cell text-slate-300 [overflow-wrap:anywhere]">
        {hasPublisher(manga) ? (
          <span className="flex items-center gap-1">
            <BuildingComplex className="w-3 h-3 text-brand-400 shrink-0" />
            <span>{manga.publisher}</span>
          </span>
        ) : (
          <>
            <span className="text-slate-400" aria-hidden="true">—</span>
            <span className="sr-only">{t('Kein Verlag')}</span>
          </>
        )}
      </td>
      <td className="py-2.5 px-4 hidden sm:table-cell">
        <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold uppercase tracking-wider border ${getStatusBadge(manga.status)}`}>
          {mangaStatusLabel(manga.status)}
        </span>
      </td>
      <td className="py-2.5 px-4 min-w-[9rem] hidden sm:table-cell">
        {chapters ? (
          <>
            <span className="font-bold text-white font-mono whitespace-nowrap">
              {chaptersText}
            </span>
            {chapters.pct !== null && (
              <div
                role="progressbar"
                aria-valuenow={chapters.pct}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuetext={tn('{read} von {n} Kapitel gelesen', '{read} von {n} Kapiteln gelesen', chapters.total, { read: formatNumber(chapters.read, 1) })}
                aria-label={t('Fortschritt')}
                className="w-24 h-1.5 bg-slate-900 rounded-full overflow-hidden border border-slate-800 mt-1"
              >
                <div className="h-full bg-gradient-to-r from-teal-500 to-sky-400 rounded-full" style={{ width: `${chapters.pct}%` }} />
              </div>
            )}
          </>
        ) : (
          <>
            <div className="flex flex-col items-start gap-0.5">
              <span className="font-bold text-white font-mono whitespace-nowrap">
                {volumesText}
              </span>
              <span className={`text-[10px] font-mono whitespace-nowrap ${readState.complete ? 'text-emerald-400 font-bold' : readState.read > 0 ? 'text-sky-300' : 'text-slate-400'}`}>{readText}</span>
            </div>
            {pct !== null && (
              <div
                role="progressbar"
                aria-valuenow={pct}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuetext={t('{owned} von {count}', { owned, count: formatCount(total, 'Band', 'Bänden') })}
                aria-label={t('Fortschritt')}
                className="w-24 h-1.5 bg-slate-900 rounded-full overflow-hidden border border-slate-800 mt-1"
              >
                <div className="h-full bg-gradient-to-r from-brand-500 to-emerald-400 rounded-full" style={{ width: `${pct}%` }} />
              </div>
            )}
          </>
        )}
      </td>
      <td className="py-2.5 px-4 text-right hidden lg:table-cell font-mono font-bold text-emerald-400">
        {manga.total_value > 0 ? formatMoney(manga.total_value, editionCurrency(manga)) : '—'}
      </td>
      <td className="py-2.5 pl-0 pr-3 sm:px-4 text-right">
        <div className="flex items-center justify-end gap-1.5">
          <Link to={`/manga/${manga.id}`} className="btn-secondary py-1 px-2.5 text-xs text-brand-400 hover:text-white hidden lg:inline-flex">
            {t('Details')}
          </Link>
          <Link
            to={`/manga/${manga.id}`}
            aria-label={t('Details zu {title}', { title: manga.title })}
            title={t('Details')}
            className="btn-secondary hidden sm:inline-flex lg:hidden items-center justify-center w-11 h-11 p-0 text-brand-400 hover:text-white"
          >
            <ChevronRight className="w-4 h-4" aria-hidden="true" />
          </Link>
          {canEdit && (
            <button
              type="button"
              onClick={(e) => onDelete(e, manga.id, manga.title)}
              className="hit-44 p-1.5 hover:bg-red-500/20 text-slate-400 hover:text-red-400 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
              title={t('Manga löschen')}
              aria-label={t('{title} löschen', { title: manga.title })}
            >
              <Trash className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </td>
    </tr>
  );
}

export default memo(MangaRow);
