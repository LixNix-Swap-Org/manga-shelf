// Daily check for new volumes: the regular volumes Manga Passion newly lists for a German print series that is still
// being collected are added on their own ("Fehlt" once released, "Erscheint bald" before), so they reach the shopping
// list, the radar and the push reminders without anyone opening the series. Runs in the server's scheduler
// (services/scheduler.js); the state per series is in mp_volume_watch (migration 66).
const { getEditionDetailsAndVolumes, editionCached, searchMangaPassionEditions, linkRecommendedEdition, toEditionId } = require('./client');
const { classifyOfficialVolume, isOfficialReleased } = require('./classify');
const gapsLib = require('./gaps');
const catalogWrite = require('../lib/catalogWrite');
const { inferVolumeType, volumeNumberOf } = require('../lib/volumeType');
const { isMpLanguage, MP_LANGUAGE } = require('../lib/language');
const { zonedToday, monthKeyOf } = require('../radar');
const volumeRefresh = require('./volumeRefresh');

const log = (ctx) => ctx.log.child('manga-passion');

// a series without an edition is searched again after this long (the search costs up to a few requests)
const LINK_RETRY_MS = 7 * 24 * 60 * 60 * 1000;
// more new volumes than this in one run means a wrong edition or a series nobody kept up to date: the rest follows the
// next day, so a mistake never floods the shopping list at once
const MAX_NEW_PER_RUN = 20;
// between two series that had to ask Manga Passion
const PAUSE_MS = 1500;
// app_settings: the runs that changed something, for the start page notice (core/handlers/newVolumesNotice.js)
const LOG_KEY = 'mp_new_volumes_log';
const LOG_MAX = 30;
/** app_settings key of the newest run an account has closed the notice for. */
const seenKey = (userId) => `mp_new_volumes_seen:${userId}`;

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

/** Series the check looks at: German print series whose collecting state is "aktiv" and that hold a regular volume. */
function watchedSeries(ctx) {
  return ctx.db.prepare(`
    SELECT m.id, m.title, m.publisher, m.total_volumes, m.manga_passion_id, m.language, m.created_at,
           w.edition_id AS watch_edition, w.through_number, w.link_checked_at
    FROM mangas m
    LEFT JOIN mp_volume_watch w ON w.manga_id = m.id
    WHERE COALESCE(m.language, ?) = ? AND COALESCE(m.format, 'print') <> 'webtoon'
      AND COALESCE(m.collecting, 'aktiv') = 'aktiv'
      AND EXISTS (SELECT 1 FROM volumes v WHERE v.manga_id = m.id AND COALESCE(v.type, 'volume') = 'volume')
    ORDER BY m.id
  `).all(MP_LANGUAGE, MP_LANGUAGE);
}

/** Highest plain number among the regular volumes of the series (its own language only), 0 without one. */
function highestUserVolume(ctx, manga) {
  const volumes = gapsLib.germanVolumes(manga, ctx.db.prepare('SELECT volume_number, type, notes, language FROM volumes WHERE manga_id = ?').all(manga.id));
  let highest = 0;
  for (const v of volumes) {
    if (inferVolumeType(v) !== 'volume') continue;
    const n = volumeNumberOf(v);
    if (n !== null && n > highest) highest = n;
  }
  return highest;
}

/** The regular, plainly numbered volumes of an edition (a double volume "10 & 11" counts as 10 and 11). */
function regularOfficialVolumes(volumes) {
  return (volumes || []).filter(ov => classifyOfficialVolume(ov) === 'volume'
    && /^\d+$/.test(String(ov.volume_number || '').trim()) && Number.isInteger(ov.num) && ov.num > 0);
}

/** SQLite's CURRENT_TIMESTAMP ("YYYY-MM-DD HH:MM:SS", UTC) as a Date; null when unreadable. */
function sqliteDate(value) {
  if (!value) return null;
  const d = new Date(String(value).replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(String(value)) ? '' : 'Z'));
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Number up to which the series counts as known. Saved state wins while it is about the same edition. On the first look
 * it is the higher of the highest volume in the collection and the highest volume that was already out when the series
 * was created: what came out before that was the user's own choice and stays a gap, what came later is new.
 */
function knownThrough(row, officialRegular, highestUser) {
  if (hasSavedState(row)) return Math.max(Number(row.through_number), highestUser);
  return Math.max(highestUser, releasedAtCreation(row, officialRegular));
}

/** Whether the check already took over volumes of the series' current edition (else it is the first look). */
function hasSavedState(row) {
  return row.through_number !== null && row.through_number !== undefined && Number(row.watch_edition) === Number(row.manga_passion_id);
}

/** The highest regular volume that was already out when the series was created (0 when none or the date is unreadable). */
function releasedAtCreation(row, officialRegular) {
  const created = sqliteDate(row.created_at);
  let releasedThen = 0;
  if (created) {
    for (const ov of officialRegular) {
      if (ov.release_date && isOfficialReleased(ov.release_date, created) && ov.num > releasedThen) releasedThen = ov.num;
    }
  }
  return releasedThen;
}

/**
 * Behind: on the first look, volumes that were out when the series was created are missing above the user's highest
 * regular volume (no row at all, not even "Fehlt"). Such a series gets nothing new: a volume 13 on the shopping list
 * while 4 to 12 are an open gap makes no sense, so the user decides about the gap first (gap banner, "Alle auf
 * Einkaufsliste"). Once those volumes are rows, the next run takes over the newer ones.
 */
function behindAtFirstLook(row, officialRegular, highestUser) {
  return !hasSavedState(row) && releasedAtCreation(row, officialRegular) > highestUser;
}

function saveWatch(ctx, mangaId, fields) {
  ctx.db.prepare(`
    INSERT INTO mp_volume_watch (manga_id, edition_id, through_number, checked_at, link_checked_at)
    VALUES (@manga_id, @edition_id, @through_number, @checked_at, @link_checked_at)
    ON CONFLICT(manga_id) DO UPDATE SET
      edition_id = COALESCE(@edition_id, edition_id),
      through_number = CASE WHEN @edition_id IS NULL THEN through_number ELSE @through_number END,
      checked_at = COALESCE(@checked_at, checked_at),
      link_checked_at = COALESCE(@link_checked_at, link_checked_at)
  `).run({ manga_id: mangaId, edition_id: null, through_number: null, checked_at: null, link_checked_at: null, ...fields });
}

/**
 * Looks for an edition of a series without one; stores it only when the match is unambiguous (like the gap check).
 * Returns the edition id or null; `asked` says whether Manga Passion was asked.
 */
async function findEdition(ctx, row, now, signal) {
  const last = row.link_checked_at ? Date.parse(row.link_checked_at) : NaN;
  if (Number.isFinite(last) && now.getTime() - last < LINK_RETRY_MS) return { editionId: null, asked: false };
  const searchRes = await searchMangaPassionEditions(ctx, row.title, row.publisher, row.total_volumes, { signal });
  if (searchRes.unavailable) return { editionId: null, asked: true, unavailable: true };
  const manga = { id: row.id, manga_passion_id: null };
  const linked = linkRecommendedEdition(ctx, manga, searchRes);
  saveWatch(ctx, row.id, { link_checked_at: now.toISOString() });
  const editionId = linked.confident || linked.superseded ? toEditionId(manga.manga_passion_id) : null;
  return { editionId, asked: true, linked: Boolean(editionId && !linked.superseded) };
}

/** Raises a stored total that the new volumes passed (Manga Passion is a source: the catalog takes it for everyone). */
function raiseTotal(ctx, row, highest, editionTotal) {
  const current = ctx.db.prepare('SELECT total_volumes, local_fields FROM mangas WHERE id = ?').get(row.id);
  if (!current) return;
  if (catalogWrite.parseLocal(current.local_fields).includes('total_volumes')) return;
  const stored = Number(current.total_volumes) || 0;
  if (!stored || highest <= stored) return;
  const total = Math.max(highest, Number(editionTotal) || 0);
  catalogWrite.track(ctx, 'series', row.id,
    () => ctx.db.prepare('UPDATE mangas SET total_volumes = ? WHERE id = ? AND total_volumes = ?').run(total, row.id, stored), { source: true });
}

/** "YYYY-MM-DD" of a local-midnight Date (zonedToday). */
const dayKeyOf = (d) => `${monthKeyOf(d)}-${String(d.getDate()).padStart(2, '0')}`;

/** Whether a release date has come by `today` (YYYY-MM-DD): a day from that day on, a month or a year once it is over. */
function releaseHasCome(date, today) {
  const value = String(date || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10) <= today;
  if (/^\d{4}-\d{2}$/.test(value)) return value < today.slice(0, 7);
  if (/^\d{4}$/.test(value)) return value < today.slice(0, 4);
  return false;
}

/**
 * Announced volumes ("Erscheint bald") whose release day has come are missing from then on: they become "Fehlt", so
 * they reach the shopping list and "Zu erledigen" like any gap. The day is the app's time zone (APP_TIMEZONE). Pre-ordered
 * and ordered volumes keep their status (they have the "Schon angekommen?" reminder). Needs no Manga Passion answer.
 * Returns the volumes it changed: [{ id, manga_id, title, volume_number }].
 */
function releaseDueVolumes(ctx, now = ctx.now()) {
  const today = dayKeyOf(zonedToday(now, ctx.config ? ctx.config.appTimeZone : undefined));
  const due = ctx.db.prepare(`
    SELECT v.id, v.manga_id, v.volume_number, v.release_date, m.title
    FROM volumes v JOIN mangas m ON m.id = v.manga_id
    WHERE v.status = 'Erscheint bald' AND v.release_date IS NOT NULL AND TRIM(v.release_date) <> ''
    ORDER BY m.title, v.number_sort, v.id
  `).all().filter((v) => releaseHasCome(v.release_date, today));
  if (!due.length) return [];
  const update = ctx.db.prepare("UPDATE volumes SET status = 'Fehlt' WHERE id = ? AND status = 'Erscheint bald'");
  const changed = [];
  ctx.db.transaction(() => {
    for (const v of due) if (update.run(v.id).changes) changed.push({ id: v.id, manga_id: v.manga_id, title: v.title, volume_number: v.volume_number });
  });
  return changed;
}

/** One series: { added, linked, asked, behind, numbers, refreshed }. Throws only on unexpected errors. */
async function checkSeries(ctx, row, { now, signal, today = dayKeyOf(zonedToday(now, ctx.config ? ctx.config.appTimeZone : undefined)) }) {
  const result = { added: 0, ids: [], linked: false, asked: false, numbers: [], refreshed: null };
  let editionId = toEditionId(row.manga_passion_id);
  if (!editionId) {
    const found = await findEdition(ctx, row, now, signal);
    result.asked = found.asked;
    if (!found.editionId) return result;
    editionId = found.editionId;
    result.linked = found.linked;
    row = { ...row, manga_passion_id: editionId };
  }

  if (!editionCached(ctx, editionId)) result.asked = true;
  const details = await getEditionDetailsAndVolumes(ctx, editionId);
  // only a complete, current list may decide what is new
  if (!details || details.notFound || details.incomplete || details.stale || !details.volumes?.length) return result;

  const manga = ctx.db.prepare('SELECT id, language FROM mangas WHERE id = ?').get(row.id);
  if (!manga || !isMpLanguage(manga.language)) return result;
  const official = regularOfficialVolumes(details.volumes);
  const highestUser = highestUserVolume(ctx, manga);
  const highestDatedOfficial = official.reduce((m, ov) => (ov.release_date && ov.num > m ? ov.num : m), 0);
  const highestKnown = Math.max(highestUser, highestDatedOfficial);
  // the volumes already in the series follow the edition first: moved dates, covers and prices that came later, the
  // series status (core/mangaPassion/volumeRefresh.js); a series the user is behind on gets that too
  result.refreshed = await volumeRefresh.refreshSeries(ctx, row.id, details, { today, highestUser, highestKnown });
  // a series the user is behind on stays as it is, with no saved state, so every run looks again
  if (behindAtFirstLook(row, official, highestUser)) {
    result.behind = true;
    return result;
  }
  const through = knownThrough(row, official, highestUser);

  // dated entries only: "not announced yet" placeholders (no date) wait until Manga Passion gives them one
  const fresh = [...new Map(official
    .filter(ov => ov.num > through && ov.release_date)
    .map(ov => [ov.num, ov])).values()]
    .sort((a, b) => a.num - b.num)
    .slice(0, MAX_NEW_PER_RUN);

  let newThrough = through;
  if (fresh.length) {
    const imported = await gapsLib.batchImportGaps(ctx, row.id, fresh.map(ov => String(ov.num)), 'Fehlt', editionId);
    result.added = imported.imported_count;
    result.ids = imported.imported_ids || [];
    result.numbers = fresh.map(ov => ov.num);
    newThrough = Math.max(through, ...result.numbers);
    raiseTotal(ctx, row, newThrough, details.edition?.total_volumes);
  }
  saveWatch(ctx, row.id, { edition_id: editionId, through_number: newThrough, checked_at: now.toISOString() });
  return result;
}

/**
 * First turns announced volumes whose day has come into "Fehlt" (releaseDueVolumes), then checks every watched series
 * once. opts: { now, shouldStop, pauseMs, signal }. Resolves with
 * { released: [{ id, manga_id, title, volume_number }], checked, added, linked, behind, failed, stopped, series: [{ id, title, numbers }] }.
 */
async function importNewVolumes(ctx, opts = {}) {
  const now = opts.now || ctx.now();
  const shouldStop = opts.shouldStop || (() => false);
  const pauseMs = opts.pauseMs ?? PAUSE_MS;
  const today = dayKeyOf(zonedToday(now, ctx.config ? ctx.config.appTimeZone : undefined));
  const report = {
    released: [], checked: 0, added: 0, addedIds: [], linked: 0, behind: 0, failed: 0, stopped: false, series: [],
    refreshed: 0, moved: [], reopened: [], seriesChanged: []
  };
  const rows = watchedSeries(ctx);
  for (const row of rows) {
    if (shouldStop()) {
      report.stopped = true;
      break;
    }
    try {
      const r = await checkSeries(ctx, row, { now, signal: opts.signal, today });
      report.checked++;
      if (r.refreshed) {
        report.refreshed += r.refreshed.volumes;
        // a volume of another shelf (same catalog volume) keeps its own series
        report.moved.push(...r.refreshed.moved.map(m => ({ manga_id: row.id, title: row.title, ...m })));
        report.reopened.push(...r.refreshed.reopened);
        if (Object.keys(r.refreshed.series).length) report.seriesChanged.push({ id: row.id, title: row.title, ...r.refreshed.series });
      }
      if (r.linked) report.linked++;
      if (r.behind) report.behind++;
      if (r.added) {
        report.added += r.added;
        report.addedIds.push(...r.ids);
        report.series.push({ id: row.id, title: row.title, numbers: r.numbers });
      }
      if (r.asked && pauseMs > 0) await sleep(pauseMs);
    } catch (err) {
      report.failed++;
      log(ctx).warn(`Neue Bände für Reihe ${row.id} konnten nicht geprüft werden:`, err);
    }
  }
  // the release-day switch comes after the dates were brought up to date: a postponed volume keeps "Erscheint bald".
  // A run cut short leaves it to the next one (repeated within the hour), so no unchecked series switches on an old date
  if (!report.stopped) report.released = releaseDueVolumes(ctx, now);
  report.logged = recordNewVolumesRun(ctx, report, now);
  return report;
}

/** The logged runs, oldest first: [{ id, at, first, added: [volume ids], released: [volume ids], moved?: [{ id, from, to }] }]. */
function readNewVolumesLog(ctx) {
  const row = ctx.db.prepare('SELECT value FROM app_settings WHERE key = ?').get(LOG_KEY);
  if (!row) return [];
  try {
    const list = JSON.parse(row.value);
    return Array.isArray(list) ? list.filter((e) => e && Number.isFinite(e.id)) : [];
  } catch {
    return [];
  }
}

/**
 * Logs a run that added volumes or switched announced ones to "Fehlt" (the last LOG_MAX), for the start page notice.
 * `first` marks the first run ever logged: the notice shows it large. Returns the entry, or null when nothing changed.
 */
function recordNewVolumesRun(ctx, report, now) {
  const added = (report.addedIds || []).filter(Number.isInteger);
  const released = (report.released || []).map((v) => v.id).filter(Number.isInteger);
  // a postponement is news for whoever waits for the volume ("Termin verschoben"); a date that only got its day is not
  const moved = (report.moved || []).filter((m) => Number.isInteger(m.id)).map((m) => ({ id: m.id, from: m.from, to: m.to }));
  if (!added.length && !released.length && !moved.length) return null;
  const log = readNewVolumesLog(ctx);
  const last = log.length ? log[log.length - 1].id : 0;
  // `first` (the large notice) belongs to the first run that added or switched volumes, never to a postponement alone
  const first = added.length + released.length > 0 && !log.some((e) => (e.added || []).length || (e.released || []).length);
  const entry = { id: Math.max(now.getTime(), last + 1), at: now.toISOString(), first, added, released };
  if (moved.length) entry.moved = moved;
  ctx.db.prepare('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)').run(LOG_KEY, JSON.stringify([...log, entry].slice(-LOG_MAX)));
  return entry;
}

module.exports = { importNewVolumes, readNewVolumesLog, recordNewVolumesRun, seenKey, releaseDueVolumes, releaseHasCome, checkSeries, knownThrough, behindAtFirstLook, watchedSeries, MAX_NEW_PER_RUN, LINK_RETRY_MS };
