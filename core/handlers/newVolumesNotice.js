// The start page notice "Neue Bände": what the daily check (core/mangaPassion/newVolumes.js) added or switched to
// "Fehlt" since this account last closed the notice. Per person: only series in the caller's shelves where the caller
// owns a copy, and only volumes still "Fehlt" or "Erscheint bald" (one bought since is no news), plus the postponements of
// volumes that still wait for their new date ("Termin verschoben", core/mangaPassion/volumeRefresh.js). Closing it stores the
// newest run id per account (app_settings `mp_new_volumes_seen:<id>`); the next run that changes something brings it back.
// Switched off in the settings (users.show_new_volumes) it stays empty for that account.
const access = require('../lib/access');
const { HttpError } = require('../errors');
const { readNewVolumesLog, seenKey } = require('../mangaPassion/newVolumes');

// more volumes than this, or the first run ever, show the large notice; otherwise one line
const LARGE_FROM = 6;

const readSeen = (ctx) => Number(ctx.db.prepare('SELECT value FROM app_settings WHERE key = ?').get(seenKey(ctx.user.id))?.value) || 0;

/**
 * GET /new-volumes/notice: { run_id, at, large, series: [{ manga_id, title, cover_image, volumes: [{ id, volume_number,
 * status, release_date, cover_image?, moved_from?, moved_only? }] }] }. A volume's `cover_image` is its own cover (only
 * when it has one). `moved_from` = the date before a postponement (the volume still waits: Erscheint bald, Vorbestellt
 * or Bestellt); `moved_only` = only the date changed, the volume is no new one.
 */
function notice(ctx) {
    const log = readNewVolumesLog(ctx);
    const latest = log.length ? log[log.length - 1] : null;
    const empty = { run_id: latest ? latest.id : 0, at: null, large: false, series: [] };
    // switched off in the settings (users.show_new_volumes, migration 67): nothing for this account
    const prefs = ctx.db.prepare('SELECT show_new_volumes FROM users WHERE id = ?').get(ctx.user.id);
    if (prefs && prefs.show_new_volumes === 0) return { body: empty };
    const unseen = log.filter((e) => e.id > readSeen(ctx));
    const news = new Set(unseen.flatMap((e) => [...(e.added || []), ...(e.released || [])]).filter(Number.isInteger));
    // postponements: the first stored date and the newest one per volume (moved twice since the notice was closed: one line)
    const moved = new Map();
    for (const e of unseen) {
        for (const m of e.moved || []) {
            if (!Number.isInteger(m.id)) continue;
            moved.set(m.id, { from: moved.has(m.id) ? moved.get(m.id).from : m.from, to: m.to });
        }
    }
    const ids = [...new Set([...news, ...moved.keys()])];
    if (!ids.length) return { body: empty };
    const scope = access.inShelves('m.shelf_id', access.accessibleShelfIds(ctx));
    const rows = ctx.db.prepare(`
        SELECT v.id, v.manga_id, v.volume_number, v.status, v.release_date, NULLIF(TRIM(v.cover_image), '') AS vol_cover, m.title, m.cover_image
        FROM volumes v JOIN mangas m ON m.id = v.manga_id
        WHERE v.id IN (${ids.map(() => '?').join(', ')}) AND v.status IN ('Fehlt', 'Erscheint bald', 'Vorbestellt', 'Bestellt') AND ${scope.sql}
          AND EXISTS (SELECT 1 FROM volume_copies c JOIN volumes o ON o.id = c.volume_id WHERE o.manga_id = m.id AND c.owner_user_id = ?)
        ORDER BY m.title COLLATE NOCASE, v.number_sort, v.id
    `).all(...ids, ...scope.params, ctx.user.id);
    const series = new Map();
    let count = 0;
    for (const r of rows) {
        const isNews = news.has(r.id) && (r.status === 'Fehlt' || r.status === 'Erscheint bald');
        const move = moved.get(r.id);
        // a postponement counts while the volume still waits for the new date (not bought, not moved back meanwhile)
        const isMoved = Boolean(move) && r.status !== 'Fehlt' && String(r.release_date || '') === move.to && move.from !== move.to;
        if (!isNews && !isMoved) continue;
        count++;
        if (!series.has(r.manga_id)) series.set(r.manga_id, { manga_id: r.manga_id, title: r.title, cover_image: r.cover_image, volumes: [] });
        const volume = { id: r.id, volume_number: r.volume_number, status: r.status, release_date: r.release_date };
        if (r.vol_cover) volume.cover_image = r.vol_cover;
        if (isMoved) volume.moved_from = move.from;
        if (isMoved && !isNews) volume.moved_only = true;
        series.get(r.manga_id).volumes.push(volume);
    }
    if (!count) return { body: empty };
    return {
        body: {
            run_id: latest.id,
            at: unseen[unseen.length - 1].at,
            large: unseen.some((e) => e.first) || count >= LARGE_FROM,
            series: [...series.values()]
        }
    };
}

/** POST /new-volumes/notice/seen { run_id }: the caller closed the notice up to this run. */
function markSeen(ctx, { body = {} } = {}) {
    const runId = Number(body.run_id);
    const log = readNewVolumesLog(ctx);
    const latest = log.length ? log[log.length - 1].id : 0;
    if (!Number.isFinite(runId) || runId <= 0 || runId > latest) throw new HttpError(400, 'Ungültiger Lauf', 'BAD_REQUEST');
    if (runId > readSeen(ctx)) ctx.db.prepare('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)').run(seenKey(ctx.user.id), String(runId));
    return { body: { success: true } };
}

module.exports = { notice, markSeen, LARGE_FROM };
