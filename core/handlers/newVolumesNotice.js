// The start page notice "Neue Bände": what the daily check (core/mangaPassion/newVolumes.js) added or switched to
// "Fehlt" since this account last closed the notice. Per person: only series in the caller's shelves where the caller
// owns a copy, and only volumes still "Fehlt" or "Erscheint bald" (one bought since is no news). Closing it stores the
// newest run id per account (app_settings `mp_new_volumes_seen:<id>`); the next run that changes something brings it back.
// Switched off in the settings (users.show_new_volumes) it stays empty for that account.
const access = require('../lib/access');
const { HttpError } = require('../errors');
const { readNewVolumesLog, seenKey } = require('../mangaPassion/newVolumes');

// more volumes than this, or the first run ever, show the large notice; otherwise one line
const LARGE_FROM = 6;

const readSeen = (ctx) => Number(ctx.db.prepare('SELECT value FROM app_settings WHERE key = ?').get(seenKey(ctx.user.id))?.value) || 0;

/** GET /new-volumes/notice: { run_id, at, large, series: [{ manga_id, title, cover_image, volumes: [{ id, volume_number, status, release_date }] }] } */
function notice(ctx) {
    const log = readNewVolumesLog(ctx);
    const latest = log.length ? log[log.length - 1] : null;
    const empty = { run_id: latest ? latest.id : 0, at: null, large: false, series: [] };
    // switched off in the settings (users.show_new_volumes, migration 67): nothing for this account
    const prefs = ctx.db.prepare('SELECT show_new_volumes FROM users WHERE id = ?').get(ctx.user.id);
    if (prefs && prefs.show_new_volumes === 0) return { body: empty };
    const unseen = log.filter((e) => e.id > readSeen(ctx));
    const ids = [...new Set(unseen.flatMap((e) => [...(e.added || []), ...(e.released || [])]))].filter(Number.isInteger);
    if (!ids.length) return { body: empty };
    const scope = access.inShelves('m.shelf_id', access.accessibleShelfIds(ctx));
    const rows = ctx.db.prepare(`
        SELECT v.id, v.manga_id, v.volume_number, v.status, v.release_date, m.title, m.cover_image
        FROM volumes v JOIN mangas m ON m.id = v.manga_id
        WHERE v.id IN (${ids.map(() => '?').join(', ')}) AND v.status IN ('Fehlt', 'Erscheint bald') AND ${scope.sql}
          AND EXISTS (SELECT 1 FROM volume_copies c JOIN volumes o ON o.id = c.volume_id WHERE o.manga_id = m.id AND c.owner_user_id = ?)
        ORDER BY m.title COLLATE NOCASE, v.number_sort, v.id
    `).all(...ids, ...scope.params, ctx.user.id);
    const series = new Map();
    for (const r of rows) {
        if (!series.has(r.manga_id)) series.set(r.manga_id, { manga_id: r.manga_id, title: r.title, cover_image: r.cover_image, volumes: [] });
        series.get(r.manga_id).volumes.push({ id: r.id, volume_number: r.volume_number, status: r.status, release_date: r.release_date });
    }
    return {
        body: {
            run_id: latest.id,
            at: unseen[unseen.length - 1].at,
            large: unseen.some((e) => e.first) || rows.length >= LARGE_FROM,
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
