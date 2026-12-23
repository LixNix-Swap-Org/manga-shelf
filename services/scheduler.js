// Backups (snapshots with retention and restore test), startup cleanup and the timers for daily jobs: backup,
// trash purge, metadata stripping, anime refresh and AniList list sync. Snapshots are ZIPs in data/backups with a JSON sidecar.
const fs = require('fs');
const path = require('path');
const { db, dataDir, dbPath, tempDir, uploadsDir, openRawDb, getConnectionGeneration, ensureDbOpen: liveConnection } = require('../db');
const log = require('../utils/logger').child('scheduler');
const { config, ENTRIES, KEEP_ALL } = require('../utils/config');
const lifecycle = require('./lifecycle');
const { cleanOrphanUploads, referencedUploadNames } = require('./uploadCleanup');
const zipTools = require('./backupArchive');
const disk = require('../utils/disk');
const updateLock = require('./update/lock');
const updateState = require('./update/state');

const APP_VERSION = require('../package.json').version;
const backupsDir = path.join(dataDir, 'backups');
if (!fs.existsSync(backupsDir)) {
    fs.mkdirSync(backupsDir, { recursive: true });
}

const DAILY_PREFIX = 'daily-auto';
const PRE_RESTORE_PREFIX = 'vor-wiederherstellung';
const PRE_UPDATE_PREFIX = 'vor-update';
const CHECK_INTERVAL_MS = 60 * 60 * 1000;

const CATEGORIES = [
    { category: 'daily', matches: (p) => p === DAILY_PREFIX, keep: 'backupKeepDaily' },
    { category: 'manual', matches: (p) => p === 'manual', keep: 'backupKeepManual' },
    { category: 'pre-restore', matches: (p) => p === PRE_RESTORE_PREFIX, keep: 'backupKeepPreRestore' },
    // db.js names them vor-update-v<from>-auf-v<to>
    { category: 'pre-update', matches: (p) => p === PRE_UPDATE_PREFIX || p.startsWith(PRE_UPDATE_PREFIX + '-'), keep: 'backupKeepPreUpdate' }
];

const SNAPSHOT_NAME = /^(.+)-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z\.zip$/;

/** { prefix, time } of a name written by createBackupSnapshot (`<prefix>-<ISO timestamp>.zip`), else null. */
function parseSnapshotName(filename) {
    const m = SNAPSHOT_NAME.exec(filename);
    if (!m) return null;
    const time = Date.parse(`${m[2]}T${m[3]}:${m[4]}:${m[5]}.${m[6]}Z`);
    return Number.isNaN(time) ? null : { prefix: m[1], time };
}

const categoryForPrefix = (prefix) => CATEGORIES.find(c => c.matches(prefix)) || null;

/** daily | manual | pre-restore | pre-update | other (copied in by hand, legacy names: never pruned). */
function categoryOf(filename) {
    const parsed = parseSnapshotName(filename);
    const cat = parsed && categoryForPrefix(parsed.prefix);
    return cat ? cat.category : 'other';
}

/** Snapshots kept for the category of `prefix` (BACKUP_KEEP_*, KEEP_ALL when invalid); null for names that are never pruned. */
function retentionFor(prefix) {
    const cat = categoryForPrefix(prefix);
    return cat ? config[cat.keep] : null;
}

const heldSnapshots = new Map();

/** Protects a snapshot from pruning while it is read (restore). Returns the release function. */
function holdSnapshot(filename) {
    heldSnapshots.set(filename, (heldSnapshots.get(filename) || 0) + 1);
    let released = false;
    return () => {
        if (released) return;
        released = true;
        const n = heldSnapshots.get(filename) - 1;
        if (n > 0) heldSnapshots.set(filename, n);
        else heldSnapshots.delete(filename);
    };
}

const isSnapshotHeld = (filename) => heldSnapshots.has(filename);

/** The backup an update still needs (update-state.json), or null; pruning and DELETE leave it alone. */
const updateBackup = () => updateState.heldBackup(dataDir);

function setting(key) {
    try {
        const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key);
        return row ? row.value : undefined;
    } catch (e) {
        return undefined;
    }
}

/** { hold, anchor } of the updater (state.heldBackups for this version), or null while state.js lacks it. */
function updateBackups() {
    if (['heldBackups', 'versionRecord', 'isDowngradeBackup'].some((name) => typeof updateState[name] !== 'function')) return null;
    return updateState.heldBackups(dataDir, { version: APP_VERSION, record: updateState.versionRecord(setting) });
}

function keptForUpdates(category) {
    const held = updateBackups();
    if (!held) return category === 'pre-update' ? null : new Set([updateBackup()].filter(Boolean));
    return new Set([...held.hold, ...(held.anchor ? [held.anchor] : [])]);
}

const sidecarPath = (filename) => path.join(backupsDir, filename.replace(/\.zip$/, '.json'));

/** { verified, error, verified_at, manifest } written next to a snapshot, or null (older snapshots have none). */
function readSidecar(filename) {
    try {
        const data = JSON.parse(fs.readFileSync(sidecarPath(filename), 'utf8'));
        return data && typeof data === 'object' ? data : null;
    } catch (e) {
        return null;
    }
}

function writeSidecar(filename, data) {
    const target = sidecarPath(filename);
    const tmp = target + '.tmp';
    try {
        fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
        fs.renameSync(tmp, target);
    } catch (err) {
        try { fs.unlinkSync(tmp); } catch (e) { /* never written */ }
        throw err;
    }
}

/** Deletes a snapshot and its sidecar. Throws only when the ZIP itself cannot be deleted. */
function deleteSnapshot(filename) {
    fs.unlinkSync(path.join(backupsDir, filename));
    try { fs.unlinkSync(sidecarPath(filename)); } catch (e) { /* none */ }
}

/** Every .zip in backupsDir with its sidecar data, newest first (time from the name, else mtime). */
function listSnapshots() {
    let names;
    try { names = fs.readdirSync(backupsDir); } catch (e) { return []; }
    const list = [];
    for (const filename of names) {
        if (!filename.endsWith('.zip')) continue;
        let stat;
        try { stat = fs.statSync(path.join(backupsDir, filename)); } catch (e) { continue; }
        if (!stat.isFile()) continue;
        const parsed = parseSnapshotName(filename);
        const sidecar = readSidecar(filename);
        list.push({
            filename,
            size: stat.size,
            time: parsed ? parsed.time : stat.mtimeMs,
            category: categoryOf(filename),
            // a sidecar holding only the upload list (pre-update snapshots) says nothing about the restore test
            verified: sidecar && typeof sidecar.verified === 'boolean' ? sidecar.verified : null,
            verify_error: sidecar && sidecar.verified === false ? (sidecar.error || null) : null,
            manifest: sidecar && sidecar.manifest ? sidecar.manifest : null
        });
    }
    return list.sort((a, b) => b.time - a.time || (a.filename < b.filename ? 1 : -1));
}

/** Newest snapshot that passed its restore test, or null. */
function lastVerifiedSnapshot() {
    return listSnapshots().find(s => s.verified === true) || null;
}

/**
 * Which snapshots of one category to delete: the newest `keep` good ones stay. A failed one is kept only while it is
 * the newest, so hourly retries of a failing daily run cannot push out good snapshots.
 */
function selectForPruning(entries, keep) {
    const sorted = [...entries].sort((a, b) => b.time - a.time || (a.filename < b.filename ? 1 : -1));
    const remove = [];
    let good = 0;
    let keptFailed = false;
    for (const s of sorted) {
        if (s.verified === false) {
            if (good === 0 && !keptFailed) keptFailed = true;
            else remove.push(s.filename);
        } else if (good < keep) {
            good++;
        } else {
            remove.push(s.filename);
        }
    }
    return remove;
}

/**
 * Applies the retention of the category `prefix` belongs to (all vor-update-* names share one). Names that are
 * not `<prefix>-<timestamp>.zip` of a known category are never touched; snapshots being restored are skipped.
 */
function pruneBackups(prefix, maxSnapshots = retentionFor(prefix)) {
    const cat = prefix && categoryForPrefix(prefix);
    if (!cat || !maxSnapshots) return;
    const keepAll = maxSnapshots === KEEP_ALL;
    if (keepAll) {
        const variable = ENTRIES.find(e => e.key === cat.keep)?.name;
        log.warn(`[Backup] ${variable} ist ungültig: gute Snapshots der Art "${cat.category}" werden nicht gelöscht, bis der Wert korrigiert ist`);
    }
    try {
        const entries = listSnapshots().filter(s => s.category === cat.category);
        const failed = new Set(entries.filter(s => s.verified === false).map(s => s.filename));
        const forUpdates = keptForUpdates(cat.category);
        if (!forUpdates) return;
        // an invalid retention keeps every good snapshot, failed ones are still cut down to the newest
        for (const name of selectForPruning(entries, maxSnapshots).filter(n => !keepAll || failed.has(n))) {
            if (isSnapshotHeld(name) || forUpdates.has(name) || (cat.category === 'pre-update' && updateState.isDowngradeBackup(name))) {
                log.info('Keeping old snapshot while it is being restored or an update needs it:', name);
                continue;
            }
            try {
                deleteSnapshot(name);
            } catch (e) {
                log.warn('Could not delete old snapshot', name, e);
            }
        }
    } catch (e) {
        log.warn('Pruning old backups failed:', e);
    }
}

function sqlString(value) {
    return `'${value.replace(/'/g, "''")}'`;
}

const CACHE_TABLES = ['api_cache', 'manga_passion_cache'];
// node:sqlite's online backup (Node >= 22.16): copies page by page on the thread pool, so requests keep being answered
const sqlite = (() => { try { return require('node:sqlite'); } catch (e) { return null; } })();
const asyncBackup = sqlite && typeof sqlite.backup === 'function' ? sqlite.backup : null;
const BACKUP_PAGES_PER_STEP = 256;

/** Removes from a database copy what no backup carries: the legacy jwt_secret and the cache tables. */
function scrubCopy(conn, schemaName = 'main') {
    const tables = new Set(conn.prepare(`SELECT name FROM ${schemaName}.sqlite_master WHERE type = 'table'`).all().map(r => r.name));
    if (tables.has('app_settings')) conn.exec(`DELETE FROM ${schemaName}.app_settings WHERE key = 'jwt_secret'`);
    // answers of external services are fetched again on demand: they only make the archive bigger
    for (const cache of CACHE_TABLES) if (tables.has(cache)) conn.exec(`DELETE FROM ${schemaName}.${cache}`);
}

let activeCopies = 0;
let copiesIdle = [];

/** Resolves once no database copy runs (a restore waits for it before it swaps the file). */
function databaseCopiesSettled() {
    return activeCopies === 0 ? Promise.resolve() : new Promise(resolve => copiesIdle.push(resolve));
}

/**
 * Writes a consistent copy of the live database to a temp file and resolves with its path; the caller deletes it. With
 * node:sqlite's backup() the copy runs in steps without blocking the server, else (Node < 22.16, better-sqlite3) as one
 * VACUUM INTO. A legacy jwt_secret row is removed from the copy (secure_delete), so a backup cannot sign tokens; the
 * cache tables are emptied (their zeroed pages compress to almost nothing in the ZIP).
 */
async function copyDatabaseToTemp() {
    fs.mkdirSync(tempDir, { recursive: true });
    const target = path.join(tempDir, `backup-db-${Date.now()}-${Math.round(Math.random() * 1e9)}.db`);
    const removeCopy = () => {
        for (const file of [target, target + '-journal', target + '-wal', target + '-shm']) {
            try { fs.unlinkSync(file); } catch (e) { /* not there */ }
        }
    };
    activeCopies++;
    try {
        const live = liveConnection();
        if (asyncBackup && live instanceof sqlite.DatabaseSync) {
            await asyncBackup(live, target, { rate: BACKUP_PAGES_PER_STEP });
            const copy = openRawDb(target);
            try {
                copy.exec('PRAGMA journal_mode = DELETE; PRAGMA secure_delete = ON;');
                scrubCopy(copy);
            } finally {
                copy.close();
            }
            for (const file of [target + '-wal', target + '-shm']) {
                try { fs.unlinkSync(file); } catch (e) { /* not there */ }
            }
        } else {
            // a VACUUM INTO that fails halfway (disk full) leaves a partial copy and its journal behind
            db.exec(`VACUUM INTO ${sqlString(target)}`);
            db.exec(`ATTACH DATABASE ${sqlString(target)} AS backup_copy`);
            try {
                db.exec('PRAGMA backup_copy.journal_mode = DELETE');
                db.exec('PRAGMA backup_copy.secure_delete = ON');
                scrubCopy(db, 'backup_copy');
            } finally {
                db.exec('DETACH DATABASE backup_copy');
            }
        }
    } catch (err) {
        removeCopy();
        throw err;
    } finally {
        activeCopies--;
        if (activeCopies === 0) {
            const waiting = copiesIdle;
            copiesIdle = [];
            for (const resolve of waiting) resolve();
        }
    }
    return target;
}

/** Zips the database copy, the uploads (if any) and manifest.json into `file`. Settles only after the file is closed. */
function writeSnapshotArchive(file, dbCopy, manifest, uploads) {
    return new Promise((resolve, reject) => {
        const output = fs.createWriteStream(file);
        const archive = zipTools.createArchive();
        let failure = null;
        const fail = (err) => {
            if (failure) return;
            failure = err;
            archive.abort();
            output.destroy();
        };

        output.on('error', fail);
        archive.on('error', fail);
        archive.on('warning', (err) => {
            // an upload deleted while the archive is written is not worth failing the snapshot for
            if (err && err.code === 'ENOENT') log.warn('Snapshot skipped a file that disappeared:', err.message);
            else fail(err);
        });
        output.on('close', () => (failure ? reject(failure) : resolve()));
        archive.pipe(output);

        archive.file(dbCopy, { name: 'manga.db' });
        if (uploads) zipTools.appendUploads(archive, uploads);
        archive.append(JSON.stringify(manifest, null, 2), { name: zipTools.MANIFEST_NAME });
        archive.finalize().catch(fail);
    });
}

const SNAPSHOT_SPACE_FACTOR = 1.2;

/** Uploads the database copy references; undefined when it cannot be read (the cleanup then reads the ZIP itself). */
function uploadNamesOf(dbFile) {
    try {
        const conn = openRawDb(dbFile, { readOnly: true });
        try { return referencedUploadNames(conn); } finally { conn.close(); }
    } catch (err) {
        log.warn('Could not list the uploads of the snapshot database:', err);
        return undefined;
    }
}

/**
 * Creates a ZIP snapshot of manga.db (and uploads/ unless `includeUploads` is false) with a manifest.json.
 * Written as `<name>.zip.part`, restore-tested, then renamed after the sidecar; a failed test keeps verified: false.
 */
async function createBackupSnapshot(prefix = 'manga-shelf-backup', { includeUploads = true } = {}) {
    fs.mkdirSync(backupsDir, { recursive: true });
    const uploads = includeUploads ? zipTools.listUploads() : null;
    const uploadBytes = uploads ? uploads.reduce((sum, u) => sum + u.size, 0) : 0;
    const dbBytes = disk.fileSize(dbPath) + disk.fileSize(dbPath + '-wal');
    disk.ensureFreeSpace(backupsDir, Math.ceil(SNAPSHOT_SPACE_FACTOR * (dbBytes + uploadBytes)), 'snapshot');

    const dbCopy = await copyDatabaseToTemp();
    const created = new Date();
    const filename = `${prefix}-${created.toISOString().replace(/[:.]/g, '-')}.zip`;
    const category = categoryOf(filename);
    const targetFile = path.join(backupsDir, filename);
    const partFile = targetFile + '.part';

    let manifest;
    let check;
    try {
        manifest = await zipTools.manifestForCopy(dbCopy, { category, createdAt: created.toISOString(), uploads });
        await writeSnapshotArchive(partFile, dbCopy, manifest, uploads);
        check = await zipTools.verifyArchive(partFile, manifest);
        const sidecar = { verified: check.verified, error: check.error, verified_at: check.verified_at, manifest };
        // a DB-only snapshot is undone with the files still in uploads/: the orphan cleanup must keep them
        if (!uploads) sidecar.referenced_uploads = uploadNamesOf(dbCopy);
        writeSidecar(filename, sidecar);
        fs.renameSync(partFile, targetFile);
    } catch (err) {
        try { fs.unlinkSync(partFile); } catch (e) { /* never created */ }
        try { fs.unlinkSync(sidecarPath(filename)); } catch (e) { /* never written */ }
        throw err;
    } finally {
        try { fs.unlinkSync(dbCopy); } catch (e) { /* temp file already gone */ }
    }
    if (!check.verified) log.error(`Snapshot ${filename} failed its restore test: ${check.error}`);

    pruneBackups(prefix);
    if (check.verified) copyToSecondLocation();

    // Only the automatic daily run tidies up: the fresh snapshot just taken still holds every file
    if (prefix === DAILY_PREFIX && check.verified) {
        try { cleanOrphanUploads(); } catch (e) { log.warn('Cleaning orphaned uploads failed:', e); }
    }

    return {
        filename,
        size: fs.statSync(targetFile).size,
        created_at: created.toISOString(),
        category,
        verified: check.verified,
        verify_error: check.error,
        manifest
    };
}

/**
 * Copies the verified snapshots into the second backup location (services/backupCopy.js) in the background: a shutdown
 * waits for it, a failure is stored for the Backups dialog and never fails the snapshot.
 */
function copyToSecondLocation() {
    const backupCopy = require('./backupCopy');
    if (!backupCopy.copyTarget().dir) return null;
    return lifecycle.trackJob('Backup-Kopie', backupCopy.syncCopies())
        .catch((e) => log.warn('[Backup] Kopie in den zweiten Speicherort fehlgeschlagen:', e));
}

/** Daily window: BACKUP_HOUR (0-23, default 3) in BACKUP_TIMEZONE (default Europe/Berlin, UTC when unknown). */
function backupSchedule() {
    return { hour: config.backupHour, timeZone: config.backupTimeZone };
}

/** Calendar date (YYYY-MM-DD) and hour of `date` in `timeZone`. */
function localParts(date, timeZone) {
    const parts = {};
    const format = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
    for (const p of format.formatToParts(date)) parts[p.type] = p.value;
    return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

/**
 * True when the local time has reached the daily hour and `snapshots` (listSnapshots() entries) hold no verified
 * daily snapshot taken on the current local day. Manual, unverified and unchecked snapshots do not count.
 */
function needsDailyBackup(snapshots, now = new Date(), schedule = backupSchedule()) {
    const today = localParts(now, schedule.timeZone);
    if (today.hour < schedule.hour) return false;
    return !snapshots.some((s) => {
        const parsed = parseSnapshotName(s.filename);
        return parsed && parsed.prefix === DAILY_PREFIX && s.verified === true
            && localParts(new Date(parsed.time), schedule.timeZone).date === today.date;
    });
}

let dailyRun = null;

/** Creates today's daily snapshot when due; concurrent calls share one run. Resolves to true if it made one. */
function runDailyBackupIfDue(now = new Date(), schedule = backupSchedule()) {
    if (dailyRun) return dailyRun;
    dailyRun = (async () => {
        if (updateLock.isUpdateRunning()) {
            log.info('[Auto-Backup] Update läuft, der tägliche Snapshot folgt beim nächsten Durchlauf');
            return false;
        }
        if (!needsDailyBackup(listSnapshots(), now, schedule)) return false;
        log.info('[Auto-Backup] Creating daily automatic manga shelf backup snapshot...');
        // a shutdown waits for it (up to 8 s) instead of leaving a .zip.part behind
        const snapshot = await lifecycle.trackJob('Täglicher Snapshot', createBackupSnapshot(DAILY_PREFIX));
        if (snapshot.verified) log.info('[Auto-Backup] Daily automatic backup completed successfully.');
        return true;
    })().finally(() => { dailyRun = null; });
    return dailyRun;
}

/**
 * Removes what a crash can leave behind: database copies, staged restores, temp copies, half-written snapshots and
 * orphan sidecars. Startup only. manga.db.bak stays: after a failed restore it can be the only good copy.
 */
function sweepTempArtefacts() {
    const candidates = [];
    const collect = (dir, pattern) => {
        let names;
        try { names = fs.readdirSync(dir); } catch (e) { return; }
        for (const name of names) {
            if (pattern.test(name)) candidates.push(path.join(dir, name));
        }
    };
    collect(tempDir, /^((backup-db|verify|inspect|vor-update-db)-.*\.db(-wal|-shm|-journal)?|restore-.*\.(zip|part)|restore-uploads-.+|manga-shelf-db-check-.+)$/);
    collect(dataDir, /^manga\.db\.(restore-tmp(-wal|-shm|-journal)?|bak\.tmp)$/);
    collect(backupsDir, /\.(zip\.part|json\.tmp)$/);
    collect(uploadsDir, /^\.strip-.+\.tmp$/);
    let staging = 0;
    try {
        staging = require('./update').sweepStaging();
    } catch (e) {
        log.warn('Could not remove leftover update downloads (temp/update)', e);
    }
    try {
        for (const name of fs.readdirSync(backupsDir)) {
            if (name.endsWith('.json') && !fs.existsSync(path.join(backupsDir, name.slice(0, -5) + '.zip'))) {
                candidates.push(path.join(backupsDir, name));
            }
        }
    } catch (e) { /* no backups dir */ }

    let removed = staging;
    let bytes = 0;
    for (const file of candidates) {
        try {
            const stat = fs.lstatSync(file);
            if (stat.isDirectory() && /^(restore-uploads|manga-shelf-db-check)-/.test(path.basename(file))) {
                fs.rmSync(file, { recursive: true, force: true });
            } else if (stat.isFile() || stat.isSymbolicLink()) {
                fs.unlinkSync(file);
                bytes += stat.size;
            } else {
                continue;
            }
            removed++;
        } catch (e) {
            log.warn('Could not remove leftover temp file', file, e);
        }
    }
    if (removed) log.info(`Removed ${removed} leftover temp files and folders (${Math.round(bytes / 1024)} KB in files)`);
    if (fs.existsSync(path.join(dataDir, 'manga.db.bak'))) {
        log.warn('data/manga.db.bak exists: rollback copy of an interrupted restore. Restores stay blocked until it is dealt with: run "node scripts/admin.js rollback-aufraeumen" (Docker: "docker exec -it -u node manga-shelf node scripts/admin.js rollback-aufraeumen") or the console command "rollback-aufraeumen".');
    }
    return { removed, bytes };
}

const STRIP_DONE_KEY = 'uploads_metadata_stripped';
const STRIP_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const STRIP_CHUNK = 20;

/**
 * One-time pass over uploads stored before metadata stripping existed: removes EXIF/GPS in place and records
 * completion in app_settings. Yields between chunks; `shouldStop` ends it early. Resolves { done, files, stripped }.
 */
async function stripExistingUploadsOnce({ shouldStop = () => false } = {}) {
    const { stripImageFile } = require('../middleware/upload');
    if (db.prepare('SELECT 1 AS ok FROM app_settings WHERE key = ?').get(STRIP_DONE_KEY)) return { done: true, files: 0, stripped: 0 };
    let names;
    try { names = fs.readdirSync(uploadsDir); } catch (e) { names = []; }
    const files = names.filter(n => !n.startsWith('.') && STRIP_EXTS.has(path.extname(n).toLowerCase()));
    let stripped = 0;
    for (let i = 0; i < files.length; i++) {
        if (i % STRIP_CHUNK === 0) {
            await new Promise(resolve => setImmediate(resolve));
            if (shouldStop()) return { done: false, files: i, stripped };
        }
        try {
            if (await stripImageFile(path.join(uploadsDir, files[i]))) stripped++;
        } catch (e) {
            if (e.code !== 'ENOENT') log.warn('Could not strip metadata from upload', files[i], e);
        }
    }
    db.prepare('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)').run(STRIP_DONE_KEY, new Date().toISOString());
    if (stripped) log.info(`Removed metadata from ${stripped} of ${files.length} existing uploads`);
    return { done: true, files: files.length, stripped };
}

/** Deletes trash entries older than 30 days for good; returns the number of entries removed. */
function purgeTrashIfDue(now = new Date()) {
    const { purgeTrash } = require('../core/handlers/trash');
    const { TRASH_RETENTION_DAYS } = require('../core/lib/trash');
    const { createCtx } = require('../db');
    const removed = purgeTrash(createCtx({ now: () => now }), { days: TRASH_RETENTION_DAYS });
    if (removed) log.info(`[Papierkorb] ${removed} Einträge älter als ${TRASH_RETENTION_DAYS} Tage endgültig gelöscht`);
    return removed;
}

const DB_MAINTENANCE_INTERVAL_MS = 24 * 60 * 60 * 1000;
let dbMaintenance = { at: 0, generation: null };

/**
 * Once a day and after every reopen of the database (restore): planner statistics (PRAGMA optimize analyses only the
 * tables whose size changed enough, each on a sample), the Manga Passion cache pruned, and an integrity log of foreign
 * key violations and series outside every shelf (nothing is repaired). Returns the report, or null when not due.
 */
function runDatabaseMaintenanceIfDue(now = Date.now()) {
    const generation = getConnectionGeneration();
    if (dbMaintenance.generation === generation && now - dbMaintenance.at < DB_MAINTENANCE_INTERVAL_MS) return null;
    dbMaintenance = { at: now, generation };
    const started = process.hrtime.bigint();
    db.exec('PRAGMA analysis_limit = 1000; PRAGMA optimize = 0x10002;');
    const { pruneCache } = require('../core/mangaPassion/client');
    const { createCtx } = require('../db');
    const prunedCacheRows = pruneCache(createCtx(), { force: true });
    // catalog entries no row shows and nobody has marks on (core/lib/catalogMaintenance.js)
    const catalog = require('../core/lib/catalogMaintenance').purgeOrphans(createCtx());
    const violations = db.prepare('SELECT "table" AS name, count(*) AS n FROM pragma_foreign_key_check GROUP BY "table" ORDER BY "table"').all();
    const outsideShelves = db.prepare('SELECT count(*) AS n FROM mangas WHERE shelf_id IS NULL OR shelf_id NOT IN (SELECT id FROM shelves)').get().n;
    const report = { ms: Math.round(Number(process.hrtime.bigint() - started) / 1e6), prunedCacheRows, catalog, violations, outsideShelves };
    if (violations.length) log.warn(`[Datenbank] Verletzte Fremdschlüssel: ${violations.map(v => `${v.name} ${v.n}`).join(', ')} (PRAGMA foreign_key_check)`);
    if (outsideShelves) log.warn(`[Datenbank] ${outsideShelves} Reihen liegen in keinem Regal und sind für niemanden sichtbar`);
    if (prunedCacheRows) log.info(`[Datenbank] ${prunedCacheRows} veraltete Manga-Passion-Cache-Einträge gelöscht`);
    if (catalog.series || catalog.volumes) log.info(`[Katalog] ${catalog.series} Reihen und ${catalog.volumes} Bände ohne Regal und ohne Markierungen gelöscht`);
    log.debug(`[Datenbank] Wartung in ${report.ms} ms`);
    return report;
}

const ANIME_REFRESH_DAY_KEY = 'anime_refresh_day';
// spreads the daily sweep's groups of 50 over the hour after the backup
const ANIME_GROUP_PAUSE_MS = 60 * 1000;
let animeRun = null;

/**
 * Anime metadata (core/anime/gateway.js refreshDue): every hour the entries whose next episode has aired, once a day
 * (one hour after the backup hour) all due entries. Resolves with the gateway's report, or null when nothing ran.
 */
function runAnimeRefreshIfDue(now = new Date(), schedule = backupSchedule(), { shouldStop = () => false, pauseMs = ANIME_GROUP_PAUSE_MS } = {}) {
    if (animeRun) return animeRun;
    animeRun = (async () => {
        const gateway = require('../core/anime/gateway');
        const { createCtx } = require('../db');
        const local = localParts(now, schedule.timeZone);
        const done = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(ANIME_REFRESH_DAY_KEY);
        const daily = local.hour >= Math.min(23, schedule.hour + 1) && (!done || done.value !== local.date);
        const stop = () => shouldStop() || lifecycle.isShuttingDown();
        // a shutdown waits for the running group (up to 8 s); the next group is not started
        const report = await lifecycle.trackJob(daily ? 'Anime-Tageslauf' : 'Anime-Aktualisierung',
            gateway.refreshDue(createCtx(), { onlyAiring: !daily, pauseMs: daily ? pauseMs : 0, shouldStop: stop }));
        if (lifecycle.isShuttingDown()) return report;
        if (daily && !report.stopped) db.prepare('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)').run(ANIME_REFRESH_DAY_KEY, local.date);
        if (report.updated || report.missing) log.info(`[Anime] ${report.updated} Einträge aktualisiert${report.missing ? `, ${report.missing} nicht gefunden` : ''}${daily ? ' (täglicher Lauf)' : ''}`);
        return report;
    })().finally(() => { animeRun = null; });
    return animeRun;
}

const NEW_VOLUMES_DAY_KEY = 'mp_new_volumes_day';
let newVolumesRun = null;

/**
 * New volumes of the series being collected (core/mangaPassion/newVolumes.js): once a day, one hour after the backup
 * hour (before the push reminders, so a volume added in the morning is announced the same day). A run cut short by a
 * shutdown is repeated at the next check. Resolves with the report, or null when it was not due.
 */
function runNewVolumesIfDue(now = new Date(), schedule = backupSchedule(), { shouldStop = () => false, pauseMs } = {}) {
    if (newVolumesRun) return newVolumesRun;
    const local = localParts(now, schedule.timeZone);
    const done = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(NEW_VOLUMES_DAY_KEY);
    if (local.hour < Math.min(23, schedule.hour + 1) || (done && done.value === local.date)) return Promise.resolve(null);
    newVolumesRun = (async () => {
        const newVolumes = require('../core/mangaPassion/newVolumes');
        const { createCtx } = require('../db');
        const stop = () => shouldStop() || lifecycle.isShuttingDown();
        const report = await lifecycle.trackJob('Neue Bände', newVolumes.importNewVolumes(createCtx(), { now, shouldStop: stop, pauseMs }));
        if (!report.stopped) db.prepare('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)').run(NEW_VOLUMES_DAY_KEY, local.date);
        if (report.released && report.released.length) {
            const byTitle = new Map();
            for (const v of report.released) byTitle.set(v.title, [...(byTitle.get(v.title) || []), v.volume_number]);
            const list = [...byTitle].map(([title, numbers]) => `${title} (${numbers.join(', ')})`).join('; ');
            log.info(`[Erschienen] ${report.released.length} angekündigte Bände stehen jetzt auf „Fehlt“: ${list}`);
        }
        if (report.added) {
            const list = report.series.map(s => `${s.title} (${s.numbers.join(', ')})`).join('; ');
            log.info(`[Manga Passion] ${report.added} neue Bände angelegt: ${list}`);
        }
        if (report.linked) log.info(`[Manga Passion] ${report.linked} Reihen mit ihrer Edition verknüpft`);
        if (report.moved && report.moved.length) {
            log.info(`[Manga Passion] ${report.moved.length} Termine verschoben: ${report.moved.map(m => `${m.title} (${m.from} → ${m.to})`).join('; ')}`);
        }
        if (report.refreshed) log.info(`[Manga Passion] ${report.refreshed} Bände mit Termin, Cover, Preis oder Seitenzahl ergänzt`);
        if (report.seriesChanged && report.seriesChanged.length) {
            log.info(`[Manga Passion] Reihenstatus oder Bandzahl übernommen: ${report.seriesChanged.map(s => s.title).join('; ')}`);
        }
        log.debug(`[Manga Passion] Neue Bände: ${report.checked} Reihen geprüft, ${report.behind || 0} mit offener Lücke übersprungen, ${report.failed} Fehler`);
        return report;
    })().finally(() => { newVolumesRun = null; });
    return newVolumesRun;
}

let listSyncRun = null;

/**
 * AniList list sync (core/anime/listSync.js runDue) of every enabled user whose last sync is older than 6 h and who
 * allowed background use of their key. Resolves with { due, ran }.
 */
function runAnimeListSyncIfDue({ shouldStop = () => false } = {}) {
    if (listSyncRun) return listSyncRun;
    listSyncRun = (async () => {
        const listSync = require('../core/anime/listSync');
        const { createCtx } = require('../db');
        const stop = () => shouldStop() || lifecycle.isShuttingDown();
        const report = await lifecycle.trackJob('AniList-Abgleich', listSync.runDue(createCtx(), { shouldStop: stop }));
        if (report.ran) log.info(`[Anime] AniList-Listen von ${report.ran} Benutzer${report.ran === 1 ? '' : 'n'} abgeglichen`);
        return report;
    })().finally(() => { listSyncRun = null; });
    return listSyncRun;
}

/**
 * New seasons of anime in the collection (core/anime/newSeasons.js): a database-only look at the stored relations after the
 * anime sweeps; logs sequels no earlier check knew. Returns the logged entry or null.
 */
function runNewSeasonsCheck(now = new Date()) {
    const { createCtx } = require('../db');
    const entry = require('../core/anime/newSeasons').checkNewSeasons(createCtx(), now);
    if (entry) log.info(`[Anime] Neue Staffeln: ${entry.seasons.map(s => s.title || s.base_title).join('; ')}`);
    return entry;
}

const CARD_PRICES_DAY_KEY = 'card_prices_day';
// at about two requests a second a full night takes a quarter of an hour; the rest follows the next night
const CARD_PRICES_PER_NIGHT = 1800;
let cardPricesRun = null;

/**
 * Prices of the trading cards (module "Karten", core/modules/cards/store.js): once a day, two hours after the backup hour,
 * those somebody has, then missing ones older than a week. Resolves with the report, or null when it was not due.
 */
function runCardPricesIfDue(now = new Date(), schedule = backupSchedule(), { shouldStop = () => false } = {}) {
    if (cardPricesRun) return cardPricesRun;
    const local = localParts(now, schedule.timeZone);
    const done = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(CARD_PRICES_DAY_KEY);
    if (local.hour < Math.min(23, schedule.hour + 2) || (done && done.value === local.date)) return Promise.resolve(null);
    cardPricesRun = (async () => {
        const { createCtx } = require('../db');
        const stop = () => shouldStop() || lifecycle.isShuttingDown();
        const report = await lifecycle.trackJob('Kartenpreise', require('../core/modules/cards/store').refreshPrices(createCtx(), { limit: CARD_PRICES_PER_NIGHT, shouldStop: stop }));
        // an unreachable TCGdex is asked again at the next hourly check
        if (!report.stopped) db.prepare('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)').run(CARD_PRICES_DAY_KEY, local.date);
        if (report.checked) log.info(`[Karten] ${report.checked} Karten geprüft, ${report.priced} mit Preis`);
        if (report.failed) log.warn('[Karten] Die Kartendatenbank TCGdex war nicht erreichbar, die letzten Preise bleiben stehen');
        return report;
    })().finally(() => { cardPricesRun = null; });
    return cardPricesRun;
}

/** Browser push of the release-day reminders (services/push.js), from 9:00 local time once a day; after the anime refresh. */
function runPushRemindersIfDue({ now = new Date(), shouldStop = () => false } = {}) {
    const { createCtx } = require('../db');
    const stop = () => shouldStop() || lifecycle.isShuttingDown();
    return lifecycle.trackJob('Push-Erinnerungen',
        require('./push').runPushRemindersIfDue({ db, createCtx, now, timeZone: config.appTimeZone || backupSchedule().timeZone, shouldStop: stop }));
}

/**
 * Starts the daily backup: a check 10 s after boot, then hourly, snapshots once BACKUP_HOUR has passed with no
 * verified one for the local day (so restarts cannot skip a day). Returns a stop function that clears the timers.
 */
function initScheduler() {
    sweepTempArtefacts();
    let stopped = false;
    let booted = false;
    stripExistingUploadsOnce({ shouldStop: () => stopped })
        .catch(e => log.warn('Stripping metadata from existing uploads failed:', e));
    const check = async () => {
        if (updateLock.isUpdateRunning()) return;
        try {
            await runDailyBackupIfDue();
        } catch (e) {
            log.error('[Auto-Backup] Daily backup failed:', e);
        }
        // once after the start: snapshots written while the server was off (vor-update-*) and copies that failed before
        if (!booted) {
            booted = true;
            await copyToSecondLocation();
        }
        try {
            purgeTrashIfDue();
        } catch (e) {
            log.warn('[Papierkorb] Aufräumen fehlgeschlagen:', e);
        }
        let maintained = null;
        try {
            maintained = runDatabaseMaintenanceIfDue();
        } catch (e) {
            log.warn('[Datenbank] Wartung fehlgeschlagen:', e);
        }
        // once a day with the maintenance: cached covers no row names any more (services/coverCache.js)
        if (maintained) {
            try {
                require('./coverCache').pruneUnused();
            } catch (e) {
                log.warn('[Cover] Aufräumen des Zwischenspeichers fehlgeschlagen:', e);
            }
        }
        try {
            await runNewVolumesIfDue(new Date(), backupSchedule(), { shouldStop: () => stopped });
        } catch (e) {
            log.warn('[Manga Passion] Prüfung auf neue Bände fehlgeschlagen:', e);
        }
        try {
            await runAnimeRefreshIfDue(new Date(), backupSchedule(), { shouldStop: () => stopped });
        } catch (e) {
            log.warn('[Anime] Aktualisierung fehlgeschlagen:', e);
        }
        // a job a module names in its manifest pauses while an admin switched that module off (core/modules
        // jobEnabled); the refresh above also keeps films and TV shows current, so no module owns it
        const { jobEnabled } = require('../core/modules');
        const moduleCtx = require('../db').createCtx();
        try {
            if (jobEnabled(moduleCtx, 'animeListSync')) await runAnimeListSyncIfDue({ shouldStop: () => stopped });
        } catch (e) {
            log.warn('[Anime] AniList-Abgleich fehlgeschlagen:', e);
        }
        try {
            if (jobEnabled(moduleCtx, 'newSeasons')) runNewSeasonsCheck();
        } catch (e) {
            log.warn('[Anime] Prüfung auf neue Staffeln fehlgeschlagen:', e);
        }
        // before the reminders: an admin's reminder names a new version (services/adminNotices.js)
        try {
            await require('../routes/system').backgroundUpdateCheck();
        } catch (e) {
            log.debug('[Update] Prüfung im Hintergrund fehlgeschlagen:', e);
        }
        try {
            await runPushRemindersIfDue({ shouldStop: () => stopped });
        } catch (e) {
            log.warn('[Push] Erinnerungen fehlgeschlagen:', e);
        }
        // last: a night with many cards takes minutes
        try {
            if (jobEnabled(moduleCtx, 'cardPrices')) await runCardPricesIfDue(new Date(), backupSchedule(), { shouldStop: () => stopped });
        } catch (e) {
            log.warn('[Karten] Preise laden fehlgeschlagen:', e);
        }
    };
    const first = setTimeout(check, 10000);
    const interval = setInterval(check, CHECK_INTERVAL_MS);
    return () => {
        stopped = true;
        clearTimeout(first);
        clearInterval(interval);
    };
}

module.exports = {
    runPushRemindersIfDue,
    copyToSecondLocation,
    backupsDir,
    DAILY_PREFIX,
    PRE_RESTORE_PREFIX,
    PRE_UPDATE_PREFIX,
    parseSnapshotName,
    categoryOf,
    retentionFor,
    copyDatabaseToTemp,
    databaseCopiesSettled,
    createBackupSnapshot,
    listSnapshots,
    lastVerifiedSnapshot,
    readSidecar,
    deleteSnapshot,
    selectForPruning,
    pruneBackups,
    holdSnapshot,
    isSnapshotHeld,
    updateBackup,
    updateBackups,
    backupSchedule,
    localParts,
    needsDailyBackup,
    runDailyBackupIfDue,
    runAnimeRefreshIfDue,
    runNewVolumesIfDue,
    runAnimeListSyncIfDue,
    runNewSeasonsCheck,
    runCardPricesIfDue,
    purgeTrashIfDue,
    runDatabaseMaintenanceIfDue,
    sweepTempArtefacts,
    stripExistingUploadsOnce,
    initScheduler
};
