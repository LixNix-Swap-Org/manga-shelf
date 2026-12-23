// CSV exchange: export of all series and volumes (GET /export/csv) and the import (POST /import/csv, dry run first).
const { normalizePublisher } = require('../lib/publishers');
const { setWish, adoptColumnWish } = require('../lib/wishes');
const { csvLines, joinCsv, parseCsv, mapCsvRows, matchKey, rowNote, CsvFormatError, SERIES_DETAIL_KEYS, SERIES_ROW_TYPE } = require('../csvExchange');
const { canonicalVolumeNumber } = require('../lib/volumeNumber');
const { inferVolumeType } = require('../lib/volumeType');
const { addOwner, syncOwnersWithStatus, markRead, OWNED_STATUS } = require('../lib/owners');
const { setChapterProgress } = require('../lib/marks');
const { HttpError, badRequest, msg } = require('../errors');
const { DEFAULT_CURRENCY, DEFAULT_LANGUAGE, isManualWorkKey, manualWorkKey } = require('../lib/language');
const { readProfile } = require('../lib/locales');
const access = require('../lib/access');
const { qstr } = require('../lib/query');
const { withStatementCache } = require('../ctx');

const DRY_RUN_ROLLBACK = Symbol('dry-run');
const MAX_IMPORT_ROWS = 20000;
// maxCellLength limits only the parser (DoS, an old data: cover still fits); cells longer than MAX_CELL_LENGTH are
// an error of their row, except volume covers, images and series columns (mapCsvRows)
const CSV_LIMITS = { maxRows: MAX_IMPORT_ROWS, maxCells: 100, maxCellLength: 2000000 };
const OTHERS_ONLY_OWNERS = msg('Besitz anderer Benutzer kann nur ein Admin importieren');
const VIEW_ONLY_SHELF = msg('Dieses Regal darfst du nur ansehen');
// Unknown names in one cell: report this many individually, the rest summarised
const MAX_NAME_WARNINGS = 5;

// Like parseFlag in core/lib/validate.js ("false"/"0"/"nein" are false), but absent = off
const isFlagSet = (val) => val !== undefined && val !== null && val !== false && val !== 0
    && !/^(false|0|no|nein|)$/i.test(String(val).trim());

const publisherKey = (name) => matchKey(normalizePublisher(name) || '');

// Series per block of the export; other requests get the event loop between blocks. Tests lower it.
const exportOptions = { seriesPerBlock: 50 };

const SERIES_DETAILS_SELECT = `
    SELECT id, status AS series_status, NULLIF(collecting, 'aktiv') AS series_collecting, total_volumes AS series_total,
           alt_title AS series_alt_title, language AS series_language, region AS series_region, currency AS series_currency,
           work_key AS series_work_key, tags AS series_tags, manga_passion_id AS series_mp_id,
           cover_image AS series_cover, banner_image AS series_banner, description AS series_description,
           NULLIF(format, 'print') AS series_format, total_chapters AS series_chapters,
           (SELECT GROUP_CONCAT(entry, ', ') FROM (
               SELECT u.username || ': ' || cp.chapters_read AS entry FROM shelf_chapter_progress cp JOIN users u ON u.id = cp.user_id
               WHERE cp.manga_id = mangas.id ORDER BY cp.user_id
           )) AS series_chapter_readers
    FROM mangas`;

// LEFT JOIN: series without volumes appear as a series row (type "Reihe", no volume number)
const EXPORT_SELECT = `
    SELECT m.id AS manga_id, m.shelf_id, m.title AS series, m.publisher AS series_publisher, NULLIF(TRIM(v.publisher), '') AS publisher, m.author,
           CASE WHEN v.id IS NULL THEN '${SERIES_ROW_TYPE}' ELSE v.type END AS type, v.volume_number, v.status, v.isbn,
           v.price, v.target_price, NULLIF(v.priority, 0) AS priority, v.buy_choice, v.release_date, v.release_year, v.purchase_date,
           v.condition, v.pages, v.notes, m.wish_priority AS series_wish,
           v.cover_image, v.images, v.manga_passion_volume_id AS mp_volume_id, v.language AS volume_language, v.sort_after,
           (SELECT GROUP_CONCAT(u.username, ', ') FROM shelf_volume_reads vr JOIN users u ON u.id = vr.user_id WHERE vr.volume_id = v.id) AS readers,
           (SELECT GROUP_CONCAT(username, ', ') FROM (SELECT u.username FROM volume_owners vo JOIN users u ON u.id = vo.user_id WHERE vo.volume_id = v.id ORDER BY vo.created_at, vo.rowid)) AS owners
    FROM mangas m LEFT JOIN volumes v ON v.manga_id = m.id`;

const EXPORT_ORDER = 'ORDER BY m.title COLLATE NOCASE, m.id, COALESCE(v.number_sort, 0), v.volume_number, v.id';

/**
 * The caller's shelves with their name in the "Regal" column. Two shelves of one name get their id behind it
 * ("Manga (#7)"), so a file tells them apart.
 */
function shelvesOf(ctx) {
    const scope = access.inShelves('id', access.accessibleShelfIds(ctx));
    const shelves = ctx.db.prepare(`SELECT id, name FROM shelves WHERE ${scope.sql} ORDER BY id`).all(...scope.params);
    const seen = new Map();
    for (const s of shelves) seen.set(matchKey(s.name), (seen.get(matchKey(s.name)) || 0) + 1);
    return shelves.map(s => ({ ...s, label: seen.get(matchKey(s.name)) > 1 ? `${s.name} (#${s.id})` : s.name }));
}

/**
 * All series and volumes as CSV, built in blocks of series so a large collection does not hold the event loop.
 * A database reopened meanwhile (restore) fails the export instead of mixing two databases.
 */
async function exportCsv(ctx, { query } = {}) {
    const generation = ctx.db.generation();
    const scope = access.inShelves('shelf_id', access.requestedShelfIds(ctx, qstr(query && query.shelf_id)));
    const shelfLabels = new Map(shelvesOf(ctx).map(s => [s.id, s.label]));
    const order = ctx.db.prepare(`SELECT id FROM mangas WHERE ${scope.sql} ORDER BY title COLLATE NOCASE, id`).all(...scope.params).map(r => r.id);
    const statements = new Map();
    const prepared = (n) => {
        if (!statements.has(n)) {
            const marks = Array(n).fill('?').join(', ');
            statements.set(n, {
                rows: ctx.db.prepare(`${EXPORT_SELECT} WHERE m.id IN (${marks}) ${EXPORT_ORDER}`),
                details: ctx.db.prepare(`${SERIES_DETAILS_SELECT} WHERE id IN (${marks})`)
            });
        }
        return statements.get(n);
    };
    const size = Math.max(1, exportOptions.seriesPerBlock);
    const blocks = [];
    for (let i = 0; i < order.length; i += size) {
        if (i > 0) {
            await ctx.yield();
            if (ctx.db.generation() !== generation) throw new HttpError(503, 'Die Datenbank wurde während des Exports neu geöffnet', 'DB_REOPENED');
        }
        const ids = order.slice(i, i + size);
        const stmt = prepared(ids.length);
        const details = new Map(stmt.details.all(...ids).map(d => [d.id, d]));
        const rows = stmt.rows.all(...ids);
        let previous = null;
        for (const row of rows) {
            const own = row.manga_id !== previous ? details.get(row.manga_id) : null;
            for (const key of SERIES_DETAIL_KEYS) row[key] = own ? own[key] : null;
            row.series_shelf = shelfLabels.get(row.shelf_id) ?? null;
            previous = row.manga_id;
        }
        blocks.push(csvLines(rows));
    }
    return {
        headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="manga-shelf-${ctx.now().toISOString().slice(0, 10)}.csv"`
        },
        body: joinCsv(blocks)
    };
}

/**
 * The rows of the file per shelf: [{ shelfId, readOnly, records, errors }]. The "Regal" column names the shelf; rows
 * without one and names the caller has no shelf for go to `defaultId()`, a shelf the caller may only view changes nothing.
 */
function groupByShelf(ctx, { records, errors }, warnings, defaultId) {
    const shelves = shelvesOf(ctx);
    const editable = new Set(access.accessibleShelfIds(ctx, 'editor'));
    const holdsTitle = ctx.db.prepare('SELECT title FROM mangas WHERE shelf_id = ?');
    const titles = new Map();
    const holds = (shelfId, title) => {
        if (!titles.has(shelfId)) titles.set(shelfId, new Set(holdsTitle.all(shelfId).map(m => matchKey(m.title))));
        return titles.get(shelfId).has(matchKey(title));
    };
    const unknown = new Map();
    const shelfFor = (row) => {
        const key = matchKey(row.shelf);
        if (!key) return defaultId();
        const labelled = shelves.find(s => matchKey(s.label) === key);
        if (labelled) return labelled.id;
        // a name two shelves carry by now: the one that holds the series, else the first the caller may change
        const named = shelves.filter(s => matchKey(s.name) === key);
        if (named.length) return (named.find(s => holds(s.id, row.series)) || named.find(s => editable.has(s.id)) || named[0]).id;
        if (!unknown.has(key)) unknown.set(key, { line: row.line, name: row.shelf });
        return defaultId();
    };
    const groups = new Map();
    const groupOf = (row) => {
        const shelfId = shelfFor(row);
        if (!groups.has(shelfId)) groups.set(shelfId, { shelfId, readOnly: !editable.has(shelfId), records: [], errors: [] });
        return groups.get(shelfId);
    };
    for (const r of records) groupOf(r).records.push(r);
    const loose = [];
    for (const e of errors) (e.series_source ? groupOf(e.series_source).errors : loose).push(e);
    if (unknown.size) {
        const all = [...unknown.values()];
        const names = all.slice(0, MAX_NAME_WARNINGS).map(u => `„${u.name.slice(0, 60)}“`).join(', ') + (all.length > MAX_NAME_WARNINGS ? ', …' : '');
        warnings.push(rowNote(all[0].line, msg('Kein Regal von dir heißt so: {names}. Diese Reihen kommen in „{shelf}“.', {
            names, shelf: shelves.find(s => s.id === defaultId()).name
        })));
    }
    return { groups: [...groups.values()], loose };
}

/** Without a "Regal" column everything goes into one shelf: names the series that already stand in another one of the caller. */
function warnAboutOtherShelves(ctx, records, shelfId, warnings) {
    const scope = access.inShelves('shelf_id', access.accessibleShelfIds(ctx).filter(id => id !== shelfId));
    const elsewhere = new Set(ctx.db.prepare(`SELECT title FROM mangas WHERE ${scope.sql}`).all(...scope.params).map(m => matchKey(m.title)));
    if (!elsewhere.size) return;
    for (const m of ctx.db.prepare('SELECT title FROM mangas WHERE shelf_id = ?').all(shelfId)) elsewhere.delete(matchKey(m.title));
    const hits = new Map();
    for (const r of records) if (elsewhere.has(matchKey(r.series)) && !hits.has(matchKey(r.series))) hits.set(matchKey(r.series), r);
    if (!hits.size) return;
    const list = [...hits.values()];
    warnings.push(rowNote(list[0].line, msg('Schon in einem anderen Regal, hier würden sie doppelt angelegt: {titles} ({count})', {
        titles: list.slice(0, MAX_NAME_WARNINGS).map(r => `„${r.series.slice(0, 60)}“`).join(', ') + (list.length > MAX_NAME_WARNINGS ? ', …' : ''),
        count: list.length
    })));
}

// Body: { csv: "<text>", dry_run?: true, shelf_id?: n, one_shelf?: true }. Existing entries (series + type + number) are
// never changed. Every row goes to the shelf its "Regal" column names; shelf_id or one_shelf puts all into one shelf.
function importCsv(ctx, { body }) {
    const csv = body && body.csv;
    if (typeof csv !== 'string' || !csv.trim()) throw badRequest('CSV-Text fehlt');
    let rows;
    try {
        rows = parseCsv(csv, CSV_LIMITS);
    } catch (err) {
        if (err instanceof CsvFormatError) throw badRequest(err.detail || err.message, 'CSV_FORMAT', { line: err.line });
        throw err;
    }
    const mapped = mapCsvRows(rows);
    const { columns, warnings } = mapped;
    const dryRun = isFlagSet(body.dry_run);
    const targetId = access.targetShelfId(ctx, body.shelf_id);
    const chosen = body.shelf_id !== undefined && body.shelf_id !== null && body.shelf_id !== '';
    let groups;
    let loose = [];
    if (chosen || isFlagSet(body.one_shelf) || !columns.includes('series_shelf')) {
        groups = [{ shelfId: targetId, readOnly: false, records: mapped.records, errors: mapped.errors }];
        if (!chosen && !isFlagSet(body.one_shelf)) warnAboutOtherShelves(ctx, mapped.records, targetId, warnings);
    } else ({ groups, loose } = groupByShelf(ctx, mapped, warnings, () => targetId));

    // a manual key only means something in the database that made it: each one of the file gets a fresh key here
    const manualKeys = new Map();
    const importedWorkKey = (key) => {
        if (!isManualWorkKey(key)) return key ?? null;
        if (!manualKeys.has(key)) manualKeys.set(key, manualWorkKey(ctx.randomId()));
        return manualKeys.get(key);
    };
    const imports = groups.map(group => ({ group, ...prepareImport(ctx, group, { columns, dryRun, importedWorkKey }) }));
    const run = () => imports.forEach(i => i.run());
    if (dryRun) {
        // Dry run: writes nothing, still runs inside a transaction that is always rolled back, to be safe
        try {
            ctx.db.transaction(() => { run(); throw DRY_RUN_ROLLBACK; });
        } catch (err) {
            if (err !== DRY_RUN_ROLLBACK) throw err;
        }
    } else {
        ctx.db.transaction(run);
    }

    const result = { created_series: 0, updated_series: 0, created_volumes: 0, skipped_existing: 0, errors: [...loose], warnings };
    const shelfName = ctx.db.prepare('SELECT name FROM shelves WHERE id = ?');
    // where new rows go, for the preview
    const shelves = [];
    for (const { group, finish } of imports) {
        const part = finish();
        for (const key of ['created_series', 'updated_series', 'created_volumes', 'skipped_existing']) result[key] += part[key];
        result.errors.push(...part.errors);
        result.warnings.push(...part.warnings);
        if (part.created_series || part.created_volumes) {
            shelves.push({ id: group.shelfId, name: shelfName.get(group.shelfId).name, created_series: part.created_series, created_volumes: part.created_volumes });
        }
    }
    result.errors.sort((a, b) => a.line - b.line);
    result.warnings.sort((a, b) => a.line - b.line);
    // parallel to errors/warnings (their { line, message } entries keep their shape), for the client's catalog
    const msgsOf = (list) => list.map(e => e.message_msg ?? null);
    return { body: { success: true, dry_run: dryRun, ...result, shelves, errors_msg: msgsOf(result.errors), warnings_msg: msgsOf(result.warnings) } };
}

/**
 * The import of one shelf's rows: reads what the shelf holds, `run()` (inside the caller's transaction) writes the new
 * series and volumes, `finish()` returns the counts, row errors and warnings.
 */
function prepareImport(ctx, { shelfId, readOnly, records, errors }, { columns, dryRun, importedWorkKey }) {
    const bySeriesPublisher = columns.includes('series_publisher');
    // with a "Sprache" column, same-title editions in different languages stay apart
    const byLanguage = columns.includes('series_language');

    // Load titles, volumes and users once and compare in JS: SQLite LOWER() folds only ASCII (Ä would stay Ä)
    const seriesByTitle = new Map();
    for (const m of ctx.db.prepare("SELECT id, title, publisher, wish_priority, language, COALESCE(format, 'print') AS format FROM mangas WHERE shelf_id = ? ORDER BY id").all(shelfId)) {
        const key = matchKey(m.title);
        if (!seriesByTitle.has(key)) seriesByTitle.set(key, []);
        seriesByTitle.get(key).push({ id: m.id, pubKey: publisherKey(m.publisher), wish: m.wish_priority, language: m.language || DEFAULT_LANGUAGE, format: m.format });
    }
    const volumeKey = (mangaId, type, number) => `${mangaId}|${type}|${matchKey(canonicalVolumeNumber(number, type))}`;
    const labelKey = (mangaId, type, label) => `${mangaId}|${type}|=${matchKey(label)}`;
    const knownVolumes = new Set();
    // stored volumes once more by their own spelling: "3" as plain number, "Band 3" by its label
    const knownLabels = new Set();
    for (const v of ctx.db.prepare("SELECT manga_id, type, volume_number FROM volumes WHERE manga_id IN (SELECT id FROM mangas WHERE shelf_id = ?)").all(shelfId)) {
        knownVolumes.add(volumeKey(v.manga_id, v.type, v.volume_number));
        knownLabels.add(labelKey(v.manga_id, v.type, v.volume_number));
    }
    const volumesBeforeImport = new Set(knownVolumes);
    const usernames = new Map();
    // owners and readers come from the target shelf's members only; other accounts are named in a warning. A member
    // wins every name a member matches (exactly or case-folded), other accounts count only where no member does.
    const shelfMembers = new Set(ctx.db.prepare('SELECT user_id FROM shelf_members WHERE shelf_id = ?').all(shelfId).map(r => r.user_id));
    const directory = () => ({ exact: new Map(), folded: new Map() });
    const members = directory();
    const others = directory();
    // longest user name in sections of the owner cell ("Müller, Hans" = 2)
    let maxNameParts = 1;
    for (const u of ctx.db.prepare('SELECT id, username FROM users ORDER BY id').all()) {
        const into = shelfMembers.has(u.id) ? members : others;
        if (!into.exact.has(u.username.trim())) into.exact.set(u.username.trim(), u.id);
        const key = matchKey(u.username);
        if (!into.folded.has(key)) into.folded.set(key, u.id);
        usernames.set(u.id, u.username);
        maxNameParts = Math.max(maxNameParts, u.username.split(/[,|]/).length);
    }
    const lookup = ({ exact, folded }) => (name) => exact.get(name) ?? folded.get(matchKey(name));
    const findMember = lookup(members);
    const findOther = lookup(others);
    const isAdmin = ctx.user.role === 'admin';

    // The export writes the series fields only on the first row of a series: later rows of the same title inherit the
    // value of the row before them that named one (rows before the first such row take that first one)
    const sources = [...records.map(r => [r, r]), ...errors.filter(e => e.series_source).map(e => [e.series_source, e.record])]
        .sort((a, b) => a[0].line - b[0].line);
    const inherit = (named) => {
        const values = new Map();
        const first = new Map();
        for (const [source] of sources) if (named(source) && !first.has(matchKey(source.series))) first.set(matchKey(source.series), named(source));
        const current = new Map();
        for (const [source, record] of sources) {
            const title = matchKey(source.series);
            if (named(source)) current.set(title, named(source));
            const value = current.get(title) || first.get(title) || null;
            values.set(source, value);
            if (record && record !== source) values.set(record, value);
        }
        return values;
    };
    const rowLanguage = byLanguage ? inherit((source) => (source.series_meta && source.series_meta.language) || null) : new Map();
    const languageOf = (r) => rowLanguage.get(r) || null;
    // Print is an empty "Format" cell: a row with series fields of its own (the first row of a series in the export)
    // names its format, print without one; without a "Format" column every row is print
    // A hand-written file may repeat the series fields on every row and name the format only once: an empty cell then
    // keeps the format of the row before it with the same title and the same other series fields
    const ownsSeriesFields = (source) => Object.keys(source.series_meta || {}).some(field => field !== 'wish_priority');
    const seriesSignature = (source) => JSON.stringify(Object.entries(source.series_meta || {})
        .filter(([field]) => field !== 'format' && field !== 'wish_priority').sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    const namedFormat = new Map();
    if (columns.includes('series_format')) {
        const lastByTitle = new Map();
        for (const [source] of sources) {
            if (!ownsSeriesFields(source) || namedFormat.has(source)) continue;
            const title = matchKey(source.series);
            const signature = seriesSignature(source);
            const last = lastByTitle.get(title);
            const format = source.series_meta.format || (last && last.signature === signature ? last.format : 'print');
            lastByTitle.set(title, { format, signature });
            namedFormat.set(source, format);
        }
    }
    const rowFormat = columns.includes('series_format') ? inherit((source) => namedFormat.get(source) || null) : new Map();
    const formatOf = (r) => rowFormat.get(r) || 'print';

    // Without a "Reihenverlag" column only the title counts (lowest ID wins); with it title + publisher of the series.
    // A row without a known language matches any edition, as before. Only a series of the row's format matches, so a
    // print edition and a webtoon of one title stay apart.
    const findSeries = (r) => {
        const titled = seriesByTitle.get(matchKey(r.series));
        const language = languageOf(r);
        const format = formatOf(r);
        const list = titled && titled.filter(c => c.format === format && (!language || c.language === language));
        if (!list || !list.length) return null;
        if (!bySeriesPublisher) return list[0];
        const want = publisherKey(r.series_publisher);
        return list.find(c => c.pubKey === want) || (want ? list.find(c => !c.pubKey) : list[0]) || null;
    };
    const volumeExists = (series, r) => knownVolumes.has(volumeKey(series.id, r.type, r.volume_number))
        // Imported earlier without type detection ("Schuber 1" as a volume): do not create twice
        || (r.type_inferred && inferVolumeType({ volume_number: r.volume_number }) !== 'volume'
            && volumesBeforeImport.has(volumeKey(series.id, 'volume', r.volume_number)));

    // Name cell: at each position the longest section a member is called ("Müller, Hans" before "Müller"), then the
    // longest section another account is called
    const resolveNames = (raw) => {
        const parts = String(raw || '').split(/([,|])/);
        const count = Math.ceil(parts.length / 2);
        const ids = [];
        const unknown = [];
        const sectionAt = (i, find) => {
            for (let j = Math.min(count, i + maxNameParts) - 1; j >= i; j--) {
                const name = parts.slice(2 * i, 2 * j + 1).join('').trim();
                const id = name ? find(name) : undefined;
                if (id !== undefined) return { id, next: j + 1 };
            }
            return null;
        };
        for (let i = 0; i < count;) {
            const hit = sectionAt(i, findMember) || sectionAt(i, findOther);
            if (hit) {
                if (!ids.includes(hit.id)) ids.push(hit.id);
                i = hit.next;
                continue;
            }
            const name = parts[2 * i].trim();
            if (name) unknown.push(name);
            i++;
        }
        return { ids, unknown };
    };
    // Only admins may enter other users as owner or reader (like /volumes/:id/owners and /read), and only members
    const resolveUsers = (raw, r, unknownMsg, outsideMsg) => {
        const { ids: named, unknown } = resolveNames(raw);
        const ids = named.filter(id => shelfMembers.has(id));
        const allowed = isAdmin ? ids : ids.filter(id => id === ctx.user.id);
        const messages = [...unknown.map(unknownMsg), ...named.filter(id => !shelfMembers.has(id)).map(id => outsideMsg(usernames.get(id)))];
        if (allowed.length < ids.length) messages.push(msg('Andere Benutzer als dich selbst kann nur ein Admin eintragen (ignoriert)'));
        const shown = messages.length > MAX_NAME_WARNINGS + 1 ? messages.slice(0, MAX_NAME_WARNINGS) : messages;
        for (const message of shown) result.warnings.push(rowNote(r.line, message));
        if (shown.length < messages.length) {
            result.warnings.push(rowNote(r.line, msg('… und {count} weitere Hinweise zu dieser Zeile', { count: messages.length - shown.length })));
        }
        return allowed;
    };

    // Series fields of a new series: per field the first filled value from all rows of this series, also discarded ones
    const seriesMetaKey = (r) => matchKey(r.series) + (bySeriesPublisher ? '|' + publisherKey(r.series_publisher) : '')
        + (byLanguage ? '|' + (languageOf(r) || '') : '') + '|' + formatOf(r);
    const seriesMeta = new Map();
    const metaSources = [...records, ...errors.map(e => e.series_source).filter(Boolean)].sort((a, b) => a.line - b.line);
    for (const r of metaSources) {
        const key = seriesMetaKey(r);
        const merged = seriesMeta.get(key) || {};
        for (const [field, value] of Object.entries(r.series_meta || {})) if (merged[field] === undefined) merged[field] = value;
        seriesMeta.set(key, merged);
    }

    const insertManga = ctx.db.prepare(`
        INSERT INTO mangas (title, author, publisher, language, status, alt_title, tags, total_volumes, description, cover_image,
                            banner_image, manga_passion_id, wish_priority, collecting, updated_by, region, currency, work_key, shelf_id,
                            format, total_chapters)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    // the per-volume helpers (owners, reads) prepare the same few statements for every row; reuse them for this import
    const loopDb = withStatementCache(ctx.db);
    const defaultLanguage = readProfile(ctx.db, ctx.user.id).default_language;
    const updateWish = ctx.db.prepare('UPDATE mangas SET wish_priority = ?, updated_by = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?');
    const insertVolume = ctx.db.prepare(`
        INSERT INTO volumes (manga_id, volume_number, isbn, price, release_date, release_year, condition, pages, publisher,
                             purchase_date, status, notes, type, priority, target_price, cover_image, images, manga_passion_volume_id, language, sort_after,
                             buy_choice)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    // v2.19.1 kept "Band 3" next to "3" in one series; when a file carries both, each row stays a volume of its own
    // and is matched against stored volumes by its own spelling only
    const labelsByVolume = new Map();
    for (const r of records) {
        if (r.series_only) continue;
        const key = `${seriesMetaKey(r)}|${r.type}|${matchKey(r.volume_number)}`;
        if (!labelsByVolume.has(key)) labelsByVolume.set(key, new Set());
        labelsByVolume.get(key).add(matchKey(r.label));
    }
    const isPaired = (r) => {
        const labels = labelsByVolume.get(`${seriesMetaKey(r)}|${r.type}|${matchKey(r.volume_number)}`);
        return labels.size > 1 && labels.has(matchKey(r.volume_number));
    };

    const result = { created_series: 0, updated_series: 0, created_volumes: 0, skipped_existing: 0, errors: [], warnings: [] };
    const rowErrors = [];
    let placeholderId = 0;
    const createSeries = (r) => {
        const publisher = normalizePublisher(bySeriesPublisher ? r.series_publisher : r.publisher);
        const meta = seriesMeta.get(seriesMetaKey(r)) || {};
        const language = meta.language || languageOf(r) || defaultLanguage;
        const format = formatOf(r);
        const id = dryRun
            ? --placeholderId
            : Number(insertManga.run(
                r.series, r.author, publisher, language, meta.status || 'Laufend', meta.alt_title ?? null,
                meta.tags ?? null, meta.total_volumes ?? null, meta.description ?? null, meta.cover_image ?? null,
                // Manga Passion knows no webtoons
                meta.banner_image ?? null, format === 'webtoon' ? null : meta.manga_passion_id ?? null, meta.wish_priority ?? null,
                meta.collecting || 'aktiv', ctx.user.id,
                meta.region ?? null, meta.currency || DEFAULT_CURRENCY, importedWorkKey(meta.work_key), shelfId,
                format, meta.total_chapters ?? null
            ).lastInsertRowid);
        // the wish of the file becomes the importer's own (migration 57)
        if (!dryRun) adoptColumnWish(ctx.db, id, ctx.user.id);
        importChapters(r, id, meta);
        const entry = { id, pubKey: publisherKey(publisher), wish: meta.wish_priority ?? null, language, format };
        const key = matchKey(r.series);
        if (!seriesByTitle.has(key)) seriesByTitle.set(key, []);
        seriesByTitle.get(key).push(entry);
        result.created_series++;
        return entry;
    };

    // chapter progress of a new series ("Kapitel gelesen von"): the same name rules as the readers of a volume
    const importChapters = (r, mangaId, meta) => {
        for (const { name, chapters } of meta.chapter_readers || []) {
            const [userId] = resolveUsers(name, r, (unknown) => msg('Unbekannter Leser „{name}“ (ignoriert)', { name: unknown }),
                (outside) => msg('Leser „{name}“ gehört nicht zu diesem Regal (ignoriert)', { name: outside }));
            if (userId === undefined) continue;
            if (meta.total_chapters && chapters > meta.total_chapters) {
                result.warnings.push(rowNote(r.line, msg('Kapitelstand von „{name}“ liegt über der Gesamtkapitelzahl (ignoriert)', { name })));
                continue;
            }
            if (chapters > 0 && mangaId > 0) setChapterProgress(ctx.db, mangaId, userId, chapters);
        }
    };

    const run = () => {
        for (const record of records) {
            let r = record;
            let series = findSeries(r);
            if (r.series_only) {
                const wish = r.series_meta?.wish_priority;
                // a series row sets the wish of an existing series; otherwise existing series stay untouched
                if (!readOnly && series && wish !== undefined && wish !== series.wish) {
                    if (!dryRun && series.id > 0) {
                        updateWish.run(wish, ctx.user.id, series.id);
                        setWish(ctx.db, series.id, ctx.user.id, wish);
                    }
                    series.wish = wish;
                    result.updated_series++;
                } else if (series) result.skipped_existing++;
                else if (readOnly) rowErrors.push(rowNote(r.line, VIEW_ONLY_SHELF));
                else createSeries(r);
                continue;
            }
            const paired = isPaired(r);
            const ownLabel = paired && matchKey(r.label) !== matchKey(r.volume_number);
            if (paired) {
                if (series && knownLabels.has(labelKey(series.id, r.type, r.label))) {
                    result.skipped_existing++;
                    continue;
                }
            } else if (series && volumeExists(series, r)) {
                result.skipped_existing++;
                continue;
            }
            if (readOnly) {
                rowErrors.push(rowNote(r.line, VIEW_ONLY_SHELF));
                continue;
            }
            // A non-admin is never put in the place of the owners the file names
            if (!isAdmin && r.status === OWNED_STATUS) {
                const named = resolveNames(r.owners_raw).ids;
                if (named.length > 0 && !named.includes(ctx.user.id)) {
                    rowErrors.push(rowNote(r.line, OTHERS_ONLY_OWNERS));
                    continue;
                }
            }
            if (!series) series = createSeries(r);
            knownVolumes.add(volumeKey(series.id, r.type, r.volume_number));
            knownLabels.add(labelKey(series.id, r.type, r.label));
            if (ownLabel) {
                result.warnings.push(rowNote(r.line, msg('„{label}“ und „{number}“ stehen beide in der Datei: beide übernommen, „{label}“ unter dieser Bezeichnung', { label: r.label, number: r.volume_number })));
                r = { ...r, volume_number: r.label };
            }
            result.created_volumes++;

            const ownerIds = r.status === OWNED_STATUS
                ? resolveUsers(r.owners_raw, r, (name) => msg('Unbekannter Besitzer „{name}“ (ignoriert)', { name }),
                    (name) => msg('Besitzer „{name}“ gehört nicht zu diesem Regal (ignoriert)', { name }))
                : [];
            const readerIds = resolveUsers(r.readers_raw, r, (name) => msg('Unbekannter Leser „{name}“ (ignoriert)', { name }),
                (name) => msg('Leser „{name}“ gehört nicht zu diesem Regal (ignoriert)', { name }));
            if (r.mark_read) readerIds.push(...(ownerIds.length ? ownerIds : [ctx.user.id]));
            if (dryRun || series.id < 0) continue;

            const volumePublisher = normalizePublisher(r.publisher);
            const ins = insertVolume.run(series.id, r.volume_number, r.isbn, r.price, r.release_date, r.release_year, r.condition,
                r.pages, volumePublisher && publisherKey(volumePublisher) !== series.pubKey ? volumePublisher : null,
                r.purchase_date, r.status, r.notes, r.type, r.priority, r.target_price, r.cover_image, r.images, r.manga_passion_volume_id, r.language, r.sort_after,
                r.buy_choice ?? null);
            const newVolumeId = Number(ins.lastInsertRowid);
            for (const userId of ownerIds) {
                addOwner(loopDb, newVolumeId, userId, { price: r.price, purchase_date: r.purchase_date, condition: r.condition });
            }
            syncOwnersWithStatus(loopDb, newVolumeId, ctx.user.id);
            for (const userId of new Set(readerIds)) markRead(loopDb, newVolumeId, userId);
        }
    };
    const finish = () => {
        // Faulty rows whose volume already exists would be skipped anyway
        for (const e of errors) {
            const series = e.record ? findSeries(e.record) : null;
            if (series && volumeExists(series, e.record)) result.skipped_existing++;
            else result.errors.push(e);
        }
        result.errors.push(...rowErrors);
        return result;
    };
    return { run, finish };
}

module.exports = { exportCsv, importCsv, exportOptions, MAX_IMPORT_ROWS };
