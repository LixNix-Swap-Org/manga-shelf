// What an admin should know without opening the system page (server only): problems with the backups and a newer app
// version. GET /api/system/notices (routes/system.js) shows them on the start page of admins, the daily browser
// reminder (services/push.js, kind `admin`) sends them. Nothing here changes anything; it only reads.
const { dbPath } = require('../db');
const disk = require('../utils/disk');

const HOUR = 60 * 60 * 1000;
// a verified daily snapshot older than this is a problem (the daily run had a day and a half to make a new one)
const DAILY_STALE_MS = 48 * HOUR;
// a new server without any daily snapshot gets this long before it counts as missing
const FIRST_DAILY_GRACE_MS = 30 * HOUR;
// the next snapshot needs about 1.2 × (database + uploads) in the backups folder; below twice that it is time to act
const DISK_FACTOR = 2;

let updateSource = () => null;

/** routes/system.js hands in how to read its cached update check: () => { latest, url } | null. */
function setUpdateSource(fn) {
    updateSource = typeof fn === 'function' ? fn : () => null;
}

/** The newer version the cached update check found ({ latest, url }), or null (switched off, none, not checked yet). */
function updateNotice() {
    try {
        return updateSource() || null;
    } catch {
        return null;
    }
}

/** Bytes the next snapshot will need: database, its WAL and the uploads. */
function snapshotBytes() {
    const { listUploads } = require('./backupArchive');
    return disk.fileSize(dbPath) + disk.fileSize(`${dbPath}-wal`) + listUploads().reduce((sum, u) => sum + u.size, 0);
}

/**
 * The backup problems now: [{ kind, at?, detail?, free_bytes?, needed_bytes? }], kinds in this order:
 *   daily_failed  the newest daily snapshot failed its restore test (detail: the reason)
 *   daily_missing no verified daily snapshot for 48 h (`at` = the last one), or none at all on a server up for 30 h
 *   copy_failed   the copy into the second location failed after its last success (`error`, `error_msg` as in
 *                 copyStatus(): the reason, shown with the client's payloadText)
 *   disk_low      less free space in the backups folder than twice what the next snapshot needs
 * `now`, `uptimeMs`, `snapshots`, `copy`, `free` and `needed` only for tests.
 */
function backupProblems({ now = Date.now(), uptimeMs = process.uptime() * 1000, snapshots, copy, free, needed } = {}) {
    const scheduler = require('./scheduler');
    const list = snapshots || scheduler.listSnapshots();
    const daily = list.filter((s) => s.category === 'daily').sort((a, b) => b.time - a.time);
    const problems = [];
    const lastGood = daily.find((s) => s.verified === true) || null;
    const newest = daily[0] || null;
    if (newest && newest.verified === false) {
        problems.push({ kind: 'daily_failed', at: new Date(newest.time).toISOString(), detail: newest.verify_error || null });
    }
    if (lastGood ? now - lastGood.time > DAILY_STALE_MS : uptimeMs > FIRST_DAILY_GRACE_MS) {
        problems.push({ kind: 'daily_missing', at: lastGood ? new Date(lastGood.time).toISOString() : null });
    }
    const status = copy || require('./backupCopy').copyStatus(now);
    if (status && status.dir && status.error && !(status.ok_at && status.error_at && status.ok_at > status.error_at)) {
        problems.push({ kind: 'copy_failed', at: status.error_at || null, error: status.error, error_msg: status.error_msg || null });
    }
    const freeBytes = free === undefined ? disk.freeBytes(scheduler.backupsDir) : free;
    const neededBytes = needed === undefined ? Math.ceil(DISK_FACTOR * snapshotBytes()) : needed;
    if (Number.isFinite(freeBytes) && neededBytes > 0 && freeBytes < neededBytes) {
        problems.push({ kind: 'disk_low', free_bytes: freeBytes, needed_bytes: neededBytes });
    }
    return problems;
}

/** Everything for the start page of an admin: { backup: [...], update: { latest, url } | null }. */
function adminNotices(options = {}) {
    let backup = [];
    try {
        backup = backupProblems(options);
    } catch (e) {
        require('../utils/logger').child('admin-notices').warn('Backup-Zustand nicht lesbar:', e);
    }
    return { backup, update: updateNotice() };
}

module.exports = { backupProblems, adminNotices, updateNotice, setUpdateSource, DAILY_STALE_MS, FIRST_DAILY_GRACE_MS };
