// Volume covers right after volumes were added to a series linked to Manga Passion: "Neuer Manga" (step "Bände"),
// "Mehrere Bände anlegen" and "Bände automatisch ausfüllen" all end in POST /mangas/:id/autofill-volumes, which fills
// dates and prices at once but used to give only box sets a cover. The volumes' own covers now follow in the background
// (the answer does not wait for them), by the daily check's rules and into its files (volumeRefresh.js coverToFill: the
// edition's cover of a volume without a cover of its own, downloaded into the uploads as mp-cov-*). Unlike the daily
// check this covers every status, owned volumes too. A cover set meanwhile wins; a failed download leaves the cover empty,
// so the daily check (not-owned volumes) or the next autofill tries again instead of keeping a remote address.
const catalogWrite = require('../lib/catalogWrite');
const { getEditionDetailsAndVolumes, editionCached } = require('./client');
const { germanVolumes, downloadCovers } = require('./gaps');
const { officialEntry, coverToFill } = require('./volumeRefresh');

const log = (ctx) => ctx.log.child('manga-passion');

// series id -> { promise, again }: one fill per series at a time; a call while it runs makes it look once more afterwards
const running = new Map();

/** [{ id, cover }]: the volumes of the series that would get the remote cover `cover` from `officialVolumes`. */
function planCoverFill(ctx, mangaId, officialVolumes) {
  if (!Array.isArray(officialVolumes) || !officialVolumes.length) return [];
  const manga = ctx.db.prepare('SELECT id, language FROM mangas WHERE id = ?').get(mangaId);
  if (!manga) return [];
  const plans = [];
  for (const uv of germanVolumes(manga, ctx.db.prepare('SELECT * FROM volumes WHERE manga_id = ?').all(mangaId))) {
    const cover = coverToFill(uv, officialEntry(officialVolumes, uv));
    if (cover) plans.push({ id: uv.id, cover });
  }
  return plans;
}

/** Downloads and stores the covers of planCoverFill; resolves with the number of volumes that got one. */
async function fillVolumeCovers(ctx, mangaId, officialVolumes) {
  const plans = planCoverFill(ctx, mangaId, officialVolumes);
  if (!plans.length) return 0;
  const generation = ctx.db.generation();
  // no network inside the transaction
  const local = await downloadCovers(ctx, [...new Set(plans.map(p => p.cover))]);
  // a restore replaced the database meanwhile: these ids belong to the old one
  if (ctx.db.generation() !== generation) return 0;
  const update = ctx.db.prepare(`UPDATE volumes SET cover_image = ? WHERE id = ?
    AND (cover_image IS NULL OR TRIM(cover_image) = '')
    AND (local_fields IS NULL OR local_fields NOT LIKE '%"cover_image"%')`);
  let written = 0;
  ctx.db.transaction(() => {
    for (const p of plans) {
      const url = local.get(p.cover);
      if (!url) continue;
      // the empty check is part of the write: a cover somebody set during the download stays
      if (catalogWrite.track(ctx, 'volume', p.id, () => update.run(url, p.id).changes, { source: true })) written++;
    }
  });
  return written;
}

/**
 * Starts the cover fill of a series from its edition `editionId` and resolves, once the edition data is read from the
 * cache (the autofill just filled it), with the number of volumes waiting for a cover; the downloads go on in the background
 * without the caller (no user, no abort signal). 0 when there is nothing to fetch.
 */
async function startCoverFill(ctx, mangaId, editionId) {
  // the answer never waits for Manga Passion: without the edition in the cache the daily check fills the covers later
  if (!editionId || !editionCached(ctx, editionId)) return 0;
  let details;
  try {
    details = await getEditionDetailsAndVolumes(ctx, editionId);
  } catch (err) {
    log(ctx).warn(`Bandcover für Reihe ${mangaId}: Edition nicht lesbar:`, err);
    return 0;
  }
  const officialVolumes = details && !details.notFound ? details.volumes : null;
  const pending = planCoverFill(ctx, mangaId, officialVolumes).length;
  if (!pending) return 0;

  const host = { ...ctx, user: null, signal: undefined };
  const job = running.get(mangaId);
  if (job) {
    job.again = { host, officialVolumes };
    return pending;
  }
  const entry = { again: null, promise: null };
  const run = async (c, volumes) => {
    try {
      const written = await fillVolumeCovers(c, mangaId, volumes);
      if (written) log(c).info(`Bandcover für Reihe ${mangaId}: ${written} geladen`);
    } catch (err) {
      log(c).warn(`Bandcover für Reihe ${mangaId} konnten nicht geladen werden:`, err);
    }
    if (entry.again) {
      const next = entry.again;
      entry.again = null;
      await run(next.host, next.officialVolumes);
    }
  };
  running.set(mangaId, entry);
  entry.promise = run(host, officialVolumes).finally(() => running.delete(mangaId));
  return pending;
}

/** Resolves once every running cover fill is done (tests, a clean shutdown). */
function coverFillsSettled() {
  return Promise.all([...running.values()].map(e => e.promise)).then(() => undefined);
}

module.exports = { startCoverFill, fillVolumeCovers, planCoverFill, coverFillsSettled };
