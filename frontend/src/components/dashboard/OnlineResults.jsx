import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, Globe, Library, Plus } from 'lucide-react';
import { lookupMangaUrl } from '../../hooks/useMangaData';
import { apiFetch, assetImgProps, readJson, TIMEOUTS } from '../../utils/api';
import { formatCount } from '../../utils/format';
import { mangaStatusLabel } from '../../utils/enumLabels';
import { editionDefaults, editionLanguage, getDefaultLanguage, languageName } from '../../utils/editions';
import { alsoOnLabels, hitToForm, lookupSourceLabels } from '../../utils/lookupPrefill';
import { matchHit, provisionalHits, retryAfterSeconds, visibleHits } from '../../utils/onlineMatch';
import { setCoverOrigin } from '../../utils/coverOrigin';
import { serverText } from '../../i18n/serverText.js';
import { t, tn } from '../../i18n/index.js';

const CACHE_TTL_MS = 60 * 1000;
const UNAVAILABLE_HOLD_MS = 30 * 1000;
const LOADING = { status: 'loading', hits: [] };
const entries = new Map();
let running = null;
let rateLimitedUntil = 0;
let lastSettled = null;

const cacheKey = (query, language) => `${language}|${query.toLowerCase()}`;

/** Forgets the remembered answers and rate limit and drops a running lookup (tests). */
export function clearOnlineAnswers() {
  running?.controller.abort();
  running = null;
  rateLimitedUntil = 0;
  lastSettled = null;
  entries.clear();
}

async function fetchHits(query, language, signal) {
  const res = await apiFetch(lookupMangaUrl(query, language), { timeout: TIMEOUTS.lookup, signal });
  const data = await readJson(res);
  if (res.ok) return Array.isArray(data) ? { hits: data } : { error: 'other' };
  if (res.status === 429) return { error: 'rate', seconds: retryAfterSeconds(res.headers?.get?.('retry-after')) };
  if (res.status === 503 && data?.code === 'SOURCES_UNAVAILABLE') return { error: 'unavailable' };
  return { error: 'other', message: serverText(data) };
}

function entryFor(key) {
  let entry = entries.get(key);
  if (!entry) {
    entry = { seq: -1, until: 0, view: LOADING, listeners: new Set() };
    entries.set(key, entry);
  }
  return entry;
}

function publish(entry, view, until) {
  entry.view = view;
  entry.until = until;
  entry.listeners.forEach((notify) => notify());
}

const rateView = (until) => ({ status: 'error', hits: [], error: 'rate', seconds: Math.max(1, Math.ceil((until - Date.now()) / 1000)) });

function rememberSettled(language, hits) {
  lastSettled = { language, hits };
}

function settle(entry, result, language) {
  const now = Date.now();
  if (result.hits) {
    rememberSettled(language, result.hits);
    const cover = result.hits.find((hit) => hit?.source === 'manga_passion' && hit.cover_image)?.cover_image;
    if (cover) setCoverOrigin(cover);
    publish(entry, { status: 'done', hits: result.hits }, now + CACHE_TTL_MS);
  } else if (result.error === 'rate') {
    rateLimitedUntil = now + result.seconds * 1000;
    publish(entry, rateView(rateLimitedUntil), rateLimitedUntil);
  } else {
    publish(entry, { status: 'error', hits: [], ...result }, result.error === 'unavailable' ? now + UNAVAILABLE_HOLD_MS : now);
  }
}

function dropRunning() {
  if (!running) return;
  running.controller.abort();
  const dropped = entries.get(running.key);
  if (dropped) dropped.seq = -1;
  running = null;
}

function startLookup(key, entry, query, language) {
  dropRunning();
  const job = { key, controller: new AbortController() };
  running = job;
  publish(entry, LOADING, 0);
  const finish = (result) => {
    if (running !== job) return;
    running = null;
    settle(entry, result, language);
  };
  fetchHits(query, language, job.controller.signal).then(finish, () => finish({ error: 'other' }));
}

function request(key, query, language, seq) {
  const entry = entryFor(key);
  if (seq <= entry.seq || running?.key === key) {
    entry.seq = Math.max(entry.seq, seq);
    return;
  }
  entry.seq = seq;
  const now = Date.now();
  if (now < entry.until && entry.view.error !== 'rate') {
    dropRunning();
    if (entry.view.status === 'done') rememberSettled(language, entry.view.hits);
    return;
  }
  if (now < rateLimitedUntil) publish(entry, rateView(rateLimitedUntil), rateLimitedUntil);
  else startLookup(key, entry, query, language);
}

function useOnlineLookup(query, seq, language) {
  const key = cacheKey(query, language);
  const subscribe = useCallback((notify) => {
    if (!query) return () => {};
    const entry = entryFor(key);
    entry.listeners.add(notify);
    return () => { entry.listeners.delete(notify); };
  }, [key, query]);
  const view = useSyncExternalStore(subscribe, () => entries.get(key)?.view ?? LOADING);
  useEffect(() => {
    if (query) request(key, query, language, seq);
  }, [key, query, language, seq]);
  return view;
}

function statusText(state, query) {
  if (state.status === 'loading') return t('Online-Suche läuft…');
  if (state.status === 'done') {
    const n = visibleHits(state.hits).length;
    return n > 0 ? tn('{n} online gefunden', '{n} online gefunden', n) : t('Online nichts gefunden zu „{q}“', { q: query });
  }
  if (state.error === 'rate') return t('Zu viele Online-Suchen – in {seconds} s wieder', { seconds: state.seconds });
  if (state.error === 'unavailable') return t('Online-Quellen gerade nicht erreichbar');
  return state.message || t('Fehler bei der Suche');
}

function SourceBadges({ hit }) {
  const mp = hit.source === 'manga_passion';
  return (
    <>
      {mp && (
        <span className="inline-flex items-center gap-0.5 bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 px-1 py-px rounded text-[10px] font-bold shrink-0">
          <Library className="w-3 h-3" aria-hidden="true" />{t('Manga Passion')}
        </span>
      )}
      {(mp ? alsoOnLabels(hit) : lookupSourceLabels(hit)).map((label) => (
        <span key={label} className="inline-flex items-center gap-0.5 bg-sky-500/20 text-sky-300 border border-sky-500/40 px-1 py-px rounded text-[10px] font-medium shrink-0">
          <Globe className="w-3 h-3" aria-hidden="true" />{label}
        </span>
      ))}
      {hit.format_label && (
        <span className="inline-flex items-center bg-amber-500/20 text-amber-200 border border-amber-500/40 px-1 py-px rounded text-[10px] font-medium shrink-0">{hit.format_label}</span>
      )}
    </>
  );
}

function MatchNote({ match }) {
  if (!match) return null;
  const { manga } = match;
  if (match.kind === 'owned') {
    return (
      <Link to={`/manga/${manga.id}`} className="text-xs font-semibold text-emerald-300 hover:text-white underline-offset-2 hover:underline">
        {t('In der Sammlung')}<span className="sr-only">: {manga.title}</span>
      </Link>
    );
  }
  if (match.kind === 'otherEdition') {
    return <p className="text-xs text-amber-200">{t('Andere Ausgabe vorhanden ({language})', { language: languageName(editionLanguage(manga)) })}</p>;
  }
  return (
    <Link to={`/manga/${manga.id}`} className="text-xs text-sky-300 hover:text-white underline-offset-2 hover:underline break-words">
      {t('Ähnlicher Titel: {title}', { title: manga.title })}
    </Link>
  );
}

function HitCard({ hit, match, canEdit, onAdd }) {
  const [coverFailed, setCoverFailed] = useState(false);
  const mp = hit.source === 'manga_passion';
  const canAdd = canEdit && match?.kind !== 'owned';
  return (
    <li className={`flex gap-3 p-3 rounded-xl border text-left ${mp
      ? 'bg-gradient-to-r from-emerald-950/30 to-slate-900/90 border-emerald-500/40'
      : 'bg-slate-900/80 border-slate-800'}`}
    >
      {hit.cover_image && !coverFailed ? (
        <img {...assetImgProps(hit.cover_image)} alt="" loading="lazy" onError={() => setCoverFailed(true)} className="w-12 h-[4.5rem] object-cover rounded shadow shrink-0" />
      ) : (
        <div aria-hidden="true" className="w-12 h-[4.5rem] bg-slate-800 rounded shrink-0 flex items-center justify-center text-slate-400">
          <BookOpen className="w-5 h-5" />
        </div>
      )}
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-1"><SourceBadges hit={hit} /></div>
        <h3 className="text-sm font-semibold text-white break-words">{hit.title}</h3>
        {hit.alt_title && hit.alt_title !== hit.title && <p className="text-[11px] text-slate-400 truncate">{hit.alt_title}</p>}
        <p className="text-[11px] text-slate-400 truncate">{hit.author || t('Unbekannt')}</p>
        <div className="flex flex-wrap gap-1 text-[10px]">
          {hit.publisher && (
            <span className="bg-purple-500/20 text-purple-300 border border-purple-500/30 px-1.5 py-0.5 rounded font-medium truncate max-w-[160px]">{hit.publisher}</span>
          )}
          {hit.total_volumes ? (
            <span className="bg-slate-800 text-slate-200 border border-slate-700/80 px-1.5 py-0.5 rounded font-bold">{formatCount(hit.total_volumes, 'Band', 'Bände')}</span>
          ) : null}
          {hit.status && <span className="bg-slate-800/80 px-1.5 py-0.5 rounded text-slate-400">{mangaStatusLabel(hit.status)}</span>}
        </div>
        {(match || canAdd) && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1">
            <MatchNote match={match} />
            {canAdd && (
              <button
                type="button"
                onClick={() => onAdd({ form: hitToForm(hit, editionDefaults()), volume: null, hit })}
                className="hit-44 btn-primary text-xs py-1.5 px-3 inline-flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" /> {t('Anlegen')}<span className="sr-only">: {hit.title}</span>
              </button>
            )}
          </div>
        )}
      </div>
    </li>
  );
}

/** Online lookup hits for `query` with their relation to the collection; `embedded` inside the empty-shelf panel. */
/**
 * The online hits of `query` as the full list and the quick access show them: while a new search runs, the hits of the
 * previous one that still match what is typed stay (provisional). { state, hits, matches, loading, provisional, status }.
 */
function useOnlineHits({ query, seq, mangas, pending, typed }) {
  const language = getDefaultLanguage();
  const state = useOnlineLookup(query, seq, language);
  const hasQuery = Boolean(query);
  const loading = hasQuery && state.status === 'loading';
  const settled = lastSettled && lastSettled.language === language ? lastSettled.hits : null;
  const provisional = hasQuery && (pending || loading) && settled !== null;
  const filterText = String(typed ?? '').trim() || query;
  const hits = useMemo(
    () => (provisional ? provisionalHits(settled, filterText) : visibleHits(state.hits)),
    [provisional, settled, filterText, state.hits]
  );
  const matches = useMemo(() => hits.map((hit) => matchHit(hit, mangas, { language })), [hits, mangas, language]);
  let status = statusText(state, query);
  if (!hasQuery) status = t('Online-Suche läuft…');
  else if (provisional) status = hits.length > 0 ? t('Wird aktualisiert…') : t('Online-Suche läuft…');
  return { state, hits, matches, hasQuery, loading, provisional, status };
}

export const QUICK_ONLINE_LIMIT = 5;

/**
 * The "Online" section of the header's quick access (the phone panel covers the list below): up to five hits, a tap
 * creates the series prefilled (editors) or opens the series already in the collection; "Alle N Online-Treffer zeigen"
 * closes the panel and goes to the full list. `onChosen` closes the panel before any of that.
 */
export function QuickOnlineHits({ query, seq = 0, mangas = [], canEdit = false, onAdd, onOpenSeries, onShowAll, onChosen, pending = false, typed = '' }) {
  const { state, hits, matches, hasQuery, loading, provisional, status } = useOnlineHits({ query, seq, mangas, pending, typed });
  const shown = hits.slice(0, QUICK_ONLINE_LIMIT);
  const busy = loading || pending;
  const error = hasQuery && !provisional && state.status === 'error';
  return (
    <section id="quick-access-online" aria-labelledby="quick-access-online-title" aria-busy={busy || undefined} className="pb-2">
      <div id="quick-access-online-title" className="flex items-center gap-1.5 px-4 pt-2 pb-1 text-[11px] font-bold uppercase tracking-wider text-slate-400">
        <Globe className="w-3 h-3 text-sky-400" aria-hidden="true" />
        {canEdit ? t('Online · Tippen legt an') : t('Online')}
      </div>
      {(busy || error || shown.length === 0) && (
        <p role="status" aria-live="polite" className={`px-4 py-1.5 text-xs ${error ? 'text-amber-300' : 'text-slate-400'}`}>{status}</p>
      )}
      {shown.length > 0 && (
        <ul>
          {shown.map((hit, i) => {
            const match = matches[i];
            const owned = match?.kind === 'owned';
            const act = owned
              ? () => { onChosen?.(); onOpenSeries?.(match.manga.id); }
              : (canEdit ? () => { onChosen?.(); onAdd({ form: hitToForm(hit, editionDefaults()), volume: null, hit }); } : null);
            const meta = [hit.publisher || hit.author, hit.total_volumes ? formatCount(hit.total_volumes, 'Band', 'Bände') : (hit.status ? mangaStatusLabel(hit.status) : null)]
              .filter(Boolean).join(' · ');
            const mp = hit.source === 'manga_passion';
            const content = (
              <>
                <QuickCover hit={hit} />
                <span className="min-w-0 flex-1 flex flex-col">
                  <span className="line-clamp-2 break-words text-sm font-medium text-slate-100">{hit.title}</span>
                  <span className="truncate text-xs text-slate-400">{owned ? t('In der Sammlung') : meta}</span>
                </span>
                <span className={`shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded border ${mp
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                  : 'bg-sky-500/20 text-sky-300 border-sky-500/40'}`}
                >
                  {mp ? t('Manga Passion') : (lookupSourceLabels(hit)[0] || hit.source_label)}
                </span>
                {act && !owned && <Plus className="w-4 h-4 text-sky-400 shrink-0" aria-hidden="true" />}
              </>
            );
            const row = 'w-full flex items-center gap-3 px-4 min-h-[52px] py-1.5 text-left';
            return (
              <li key={hit.id ?? `${hit.source}-${hit.title}-${i}`}>
                {act ? (
                  <button type="button" onClick={act} className={`${row} hover:bg-slate-800/70 focus-visible:bg-slate-800/70 focus:outline-none`}>
                    {content}
                    {!owned && <span className="sr-only">{t('Anlegen')}</span>}
                  </button>
                ) : (
                  <div className={row}>{content}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {hits.length > 0 && onShowAll && (
        <div className="px-4 pt-2">
          <button
            type="button"
            id="btn-quick-access-online-all"
            onClick={() => { onChosen?.(); onShowAll(); }}
            className="w-full min-h-[48px] rounded-xl border border-sky-700/60 bg-sky-950/60 text-sky-300 text-sm font-semibold hover:bg-sky-900/60"
          >
            {tn('Den Online-Treffer zeigen', 'Alle {n} Online-Treffer zeigen', hits.length)}
          </button>
        </div>
      )}
    </section>
  );
}

function QuickCover({ hit }) {
  const [failed, setFailed] = useState(false);
  if (hit.cover_image && !failed) {
    return <img {...assetImgProps(hit.cover_image)} alt="" loading="lazy" onError={() => setFailed(true)} className="w-7 h-10 rounded object-cover shrink-0" />;
  }
  return (
    <span aria-hidden="true" className="w-7 h-10 rounded bg-slate-800 flex items-center justify-center text-slate-400 shrink-0">
      <BookOpen className="w-3.5 h-3.5" />
    </span>
  );
}

export default function OnlineResults({ query, seq = 0, mangas = [], canEdit = false, onAdd, embedded = false, focusRequest = null, pending = false, typed = '' }) {
  const { state, hits, matches, hasQuery, loading, provisional, status } = useOnlineHits({ query, seq, mangas, pending, typed });
  const headingId = useId();
  const focusRef = useRef(null);

  useEffect(() => {
    if (!focusRequest?.current) return;
    focusRequest.current = false;
    focusRef.current?.focus();
  }, [focusRequest]);

  const showList = hasQuery && (provisional || !loading) && hits.length > 0;
  const showSkeleton = loading && !provisional;
  const Wrapper = embedded ? 'div' : 'section';
  const labelled = !embedded && hasQuery;

  return (
    <Wrapper id="online-results" aria-labelledby={labelled ? headingId : undefined} aria-busy={loading || pending || undefined} className={embedded ? 'text-left scroll-mt-24' : 'mt-8 scroll-mt-24'}>
      {labelled && (
        <h2 id={headingId} ref={focusRef} tabIndex={-1} className="flex items-center gap-2 text-sm font-bold text-slate-200 mb-2 focus:outline-none">
          <Globe className="w-4 h-4 text-sky-400" aria-hidden="true" /> {t('Online-Treffer zu „{q}“', { q: query })}
        </h2>
      )}
      <p
        role="status"
        aria-live="polite"
        ref={embedded ? focusRef : undefined}
        tabIndex={embedded ? -1 : undefined}
        className={`text-xs mb-3 focus:outline-none ${hasQuery && !provisional && state.status === 'error' ? 'text-amber-300' : 'text-slate-400'}`}
      >
        {status}
      </p>
      {showSkeleton && (
        <div aria-hidden="true" className={`grid gap-3 ${embedded ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-3'}`}>
          {[0, 1, 2].map((i) => <div key={i} className="h-24 rounded-xl border border-slate-800 bg-slate-800/50 animate-pulse" />)}
        </div>
      )}
      {showList && (
        <ul className={`grid gap-3 ${embedded ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-3'}`}>
          {hits.map((hit, i) => (
            <HitCard key={hit.id ?? `${hit.source}-${hit.title}-${i}`} hit={hit} match={matches[i]} canEdit={canEdit} onAdd={onAdd} />
          ))}
        </ul>
      )}
    </Wrapper>
  );
}
