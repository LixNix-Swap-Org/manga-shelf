// What the daily check (core/mangaPassion/newVolumes.js) keeps up to date in a series it looks at, from the edition data it
// fetched anyway (no extra request): release dates of volumes not owned yet (a postponement moves the date, and a volume
// already switched to "Fehlt" whose new date lies ahead goes back to "Erscheint bald"), the empty cover, price and page
// count of those volumes, the price of an announced volume, and the series' publishing status and volume total.
// Owned volumes are never touched, nor a field a shelf set on its own (local_fields of the row, core/lib/catalogWrite.js).
// A date it sends to the catalog also reaches the same volume in other shelves (overlay trigger); those rows get the same
// status rule and their own "Termin verschoben" line (catalogSiblings). Owned ones there only take the edition's data.
const { inferVolumeType } = require('../lib/volumeType');
const catalogWrite = require('../lib/catalogWrite');
const { parseLocal } = require('../lib/catalogWrite');
const { matchOfficialVolume, linkedOfficialVolume } = require('./autofill');
const { germanVolumes, downloadCovers } = require('./gaps');

// statuses whose date matters (the radar, the push reminder, the release-day switch)
const PENDING = ['Erscheint bald', 'Vorbestellt', 'Bestellt'];
const NOT_OWNED = ['Fehlt', ...PENDING];
const KNOWN_SERIES_STATUS = ['Laufend', 'Abgeschlossen'];

const FULL_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_DATE = /^\d{4}-\d{2}$/;
// Manga Passion's placeholder for "no date yet" (2999-12-31) is not a date
const isKnownDate = (d) => (FULL_DATE.test(d) || MONTH_DATE.test(d)) && Number(d.slice(0, 4)) < 2100;

/**
 * How a stored release date follows the official one: null (nothing to do), { to, moved: false } (filled or made more
 * precise: an empty date, a month that got its day) or { to, moved: true } (another day or month: a postponement).
 * A month-only date on either side compares months, like the radar's date check (releases.js detectDateChanges).
 */
function dateUpdate(stored, official) {
  const next = String(official || '').trim();
  if (!isKnownDate(next)) return null;
  const s = String(stored || '').trim().slice(0, 10);
  if (!FULL_DATE.test(s) && !MONTH_DATE.test(s)) return { to: next, moved: false };
  if (FULL_DATE.test(s) && FULL_DATE.test(next)) return s === next ? null : { to: next, moved: true };
  if (s.slice(0, 7) === next.slice(0, 7)) return MONTH_DATE.test(s) && FULL_DATE.test(next) ? { to: next, moved: false } : null;
  return { to: next, moved: true };
}

/** Whether a date (YYYY-MM-DD or YYYY-MM) still lies ahead of `today` (YYYY-MM-DD): a month while it has not begun. */
function stillAhead(date, today) {
  if (FULL_DATE.test(date)) return date > today;
  if (MONTH_DATE.test(date)) return date > today.slice(0, 7);
  return false;
}

/** The official entry of a volume row: its stored link while that still fits, else the number match (autofill's rules). */
function officialEntry(officialVolumes, uv) {
  const type = inferVolumeType(uv);
  return linkedOfficialVolume(officialVolumes, uv, type)
    || matchOfficialVolume(officialVolumes, uv.volume_number, type, { notes: uv.notes, price: uv.price });
}

/**
 * The remote cover of the official entry `ov` for a volume row without a cover of its own (empty, and no cover the shelf
 * set or removed on its own), else null. Shared with the cover fill after adding volumes (core/mangaPassion/coverFill.js).
 */
function coverToFill(uv, ov, local = new Set(parseLocal(uv.local_fields))) {
  return ov && !uv.cover_image && !local.has('cover_image') && typeof ov.cover_image === 'string' && /^https?:\/\//i.test(ov.cover_image)
    ? ov.cover_image : null;
}

/**
 * The changes for the not-owned volumes of one series: [{ uv, set: { field: value }, moved?: { from, to }, cover? }].
 * `cover` is a remote URL still to download. Pure apart from reading nothing; `today` is YYYY-MM-DD in the app's zone.
 */
function planVolumeChanges(userVolumes, officialVolumes, today) {
  const plans = [];
  for (const uv of userVolumes) {
    if (!NOT_OWNED.includes(uv.status)) continue;
    const ov = officialEntry(officialVolumes, uv);
    if (!ov) continue;
    const local = new Set(parseLocal(uv.local_fields));
    const set = {};
    let moved = null;

    if (!local.has('release_date')) {
      const change = dateUpdate(uv.release_date, ov.release_date);
      // a pending volume follows every change; a missing one only gets a date it lacks, or goes back when it moved ahead
      if (change && (PENDING.includes(uv.status) || !uv.release_date || (change.moved && stillAhead(change.to, today)))) {
        set.release_date = change.to;
        if (!local.has('release_year')) set.release_year = Number(change.to.slice(0, 4));
        if (change.moved) moved = { from: String(uv.release_date).trim(), to: change.to };
        if (uv.status === 'Fehlt' && change.moved && stillAhead(change.to, today)) set.status = 'Erscheint bald';
      }
    }
    if (ov.price && !local.has('price') && (!uv.price || (uv.status === 'Erscheint bald' && Number(uv.price) !== Number(ov.price)))) set.price = ov.price;
    if (ov.pages && !uv.pages && !local.has('pages')) set.pages = ov.pages;
    if (!uv.manga_passion_volume_id && ov.id && !local.has('manga_passion_volume_id')) set.manga_passion_volume_id = ov.id;
    const cover = coverToFill(uv, ov, local);
    if (Object.keys(set).length || cover) plans.push({ uv, set, moved, cover });
  }
  return plans;
}

/** Status and volume total of the series from its edition: { status?, total_volumes? } (only what changes), or {}. */
function planSeriesChanges(manga, edition, highestKnown = 0) {
  if (!edition) return {};
  const local = new Set(parseLocal(manga.local_fields));
  const out = {};
  if (KNOWN_SERIES_STATUS.includes(edition.status) && manga.status !== edition.status && !local.has('status')
      // a series the household marked paused or dropped on its own keeps that
      && (!manga.status || KNOWN_SERIES_STATUS.includes(manga.status))) {
    out.status = edition.status;
  }
  const total = Number(edition.total_volumes) || 0;
  const stored = Number(manga.total_volumes) || 0;
  const floor = Math.max(0, Number(highestKnown) || 0);
  if (!local.has('total_volumes')) {
    if (edition.status === 'Abgeschlossen') {
      if (total > 0 && total >= floor && total !== stored) out.total_volumes = total;
    } else if (stored > 0) {
      // keep an already-set total at least as high as every known volume (including announced ones); never set one from scratch on ongoing series
      const next = Math.max(total >= floor ? total : 0, floor);
      if (next > stored) out.total_volumes = next;
    }
  }
  return out;
}

/**
 * Rows of other series (other shelves) linked to the same catalog volume as `uv`: a new date sent to the catalog reaches
 * them through the overlay trigger (core/lib/catalog.js) before the daily check gets to their series, which then sees
 * nothing to change. So their status and "Termin verschoben" are settled here, right after the write.
 */
function catalogSiblings(ctx, uv) {
  if (uv.catalog_volume_id === null || uv.catalog_volume_id === undefined) return [];
  return ctx.db.prepare(`
    SELECT v.id, v.manga_id, v.status, v.release_date, m.title
    FROM volumes v JOIN mangas m ON m.id = v.manga_id
    WHERE v.catalog_volume_id = ? AND v.manga_id <> ?
  `).all(uv.catalog_volume_id, uv.manga_id);
}

/**
 * After the overlay trigger moved the date of `before` (a sibling row, see catalogSiblings): the same rules as for the
 * series' own volumes. A waiting volume reports the postponement, a missing one whose new date lies ahead goes back to
 * "Erscheint bald". Owned volumes only take the date (catalog design). Returns { moved?, reopened? }.
 */
function settleSibling(ctx, before, today) {
  const after = ctx.db.prepare('SELECT status, release_date FROM volumes WHERE id = ?').get(before.id);
  if (!after || after.release_date === before.release_date || !NOT_OWNED.includes(after.status)) return {};
  const change = dateUpdate(before.release_date, after.release_date);
  if (!change || !change.moved) return {};
  const out = { moved: { id: before.id, from: String(before.release_date).trim(), to: change.to, manga_id: before.manga_id, title: before.title } };
  if (after.status === 'Fehlt') {
    if (!stillAhead(change.to, today)) return {};
    if (ctx.db.prepare("UPDATE volumes SET status = 'Erscheint bald' WHERE id = ? AND status = 'Fehlt'").run(before.id).changes) out.reopened = before.id;
  }
  return out;
}

/**
 * Applies the refresh to one series. `details` is the complete, current edition answer; returns
 * { volumes: number of volumes changed, moved: [{ id, from, to, manga_id?, title? }], reopened: [ids back to
 * "Erscheint bald"], series: {…} }. A moved or reopened volume of another shelf (same catalog volume) carries its own
 * manga_id and title.
 */
async function refreshSeries(ctx, mangaId, details, { today, highestUser = 0, highestKnown = highestUser }) {
  const result = { volumes: 0, moved: [], reopened: [], series: {} };
  const manga = ctx.db.prepare('SELECT * FROM mangas WHERE id = ?').get(mangaId);
  if (!manga || !details) return result;
  const userVolumes = germanVolumes(manga, ctx.db.prepare('SELECT * FROM volumes WHERE manga_id = ?').all(mangaId));
  const plans = planVolumeChanges(userVolumes, details.volumes || [], today);
  const seriesSet = planSeriesChanges(manga, details.edition, Math.max(highestUser, highestKnown));
  if (!plans.length && !Object.keys(seriesSet).length) return result;

  // covers are downloaded before the transaction (no network inside it); a failed download keeps the remote URL
  const urls = [...new Set(plans.map(p => p.cover).filter(Boolean))];
  const local = urls.length ? await downloadCovers(ctx, urls) : new Map();

  ctx.db.transaction(() => {
    for (const p of plans) {
      const set = { ...p.set };
      if (p.cover) set.cover_image = local.get(p.cover) || p.cover;
      const fields = Object.keys(set);
      if (!fields.length) continue;
      const siblings = 'release_date' in set ? catalogSiblings(ctx, p.uv) : [];
      // the volume may have been bought meanwhile: the status check is part of the write
      const changes = catalogWrite.track(ctx, 'volume', p.uv.id, () => ctx.db.prepare(
        `UPDATE volumes SET ${fields.map(f => `${f} = ?`).join(', ')} WHERE id = ? AND status = ?`
      ).run(...fields.map(f => set[f]), p.uv.id, p.uv.status).changes, { source: true });
      if (!changes) continue;
      result.volumes++;
      if (p.moved) result.moved.push({ id: p.uv.id, from: p.moved.from, to: p.moved.to });
      if (set.status === 'Erscheint bald') result.reopened.push(p.uv.id);
      for (const s of siblings) {
        const settled = settleSibling(ctx, s, today);
        if (settled.moved) result.moved.push(settled.moved);
        if (settled.reopened) result.reopened.push(settled.reopened);
      }
    }
    const sFields = Object.keys(seriesSet);
    if (sFields.length) {
      catalogWrite.track(ctx, 'series', mangaId, () => ctx.db.prepare(
        // no updated_at: it belongs to updated_by, so "Aktivität" and "Zuletzt geändert von" would name the last editor
        `UPDATE mangas SET ${sFields.map(f => `${f} = ?`).join(', ')} WHERE id = ?`
      ).run(...sFields.map(f => seriesSet[f]), mangaId), { source: true });
      result.series = seriesSet;
    }
  });
  return result;
}

module.exports = { refreshSeries, planVolumeChanges, planSeriesChanges, dateUpdate, stillAhead, officialEntry, coverToFill };
