// "Mehrere Bände scannen": the collected list is saved in one go (POST /scans/commit). All or nothing: one transaction for
// new series, new volumes and copies; the first entry that cannot be saved rolls everything back and is named in the error.
const access = require('../lib/access');
const catalogWrite = require('../lib/catalogWrite');
const { hasAnyCopy, hasCopy } = require('../lib/copies');
const { OWNED_STATUS } = require('../lib/owners');
const { normalizeIsbn, isValidIsbn } = require('../lib/isbn');
const { normalizeLanguage } = require('../lib/language');
const { isBlank, isValidDate, parsePrice } = require('../lib/validate');
const { touchVolumes } = require('../lib/volumeChanges');
const { HttpError, badRequest, msg } = require('../errors');
const mangas = require('./mangas');
const volumes = require('./volumes');
const { toggleOwner } = require('./owners');
const { addCopy } = require('./copies');

const MAX_SCAN_ITEMS = 200;
const SERIES_FIELDS = [
    'alt_title', 'author', 'publisher', 'language', 'status', 'tags', 'total_volumes', 'description', 'cover_image',
    'manga_passion_id', 'work_key'
];
const VOLUME_FIELDS = ['type', 'notes', 'pages', 'release_year', 'publisher', 'cover_image'];

const given = (obj, keys) => Object.fromEntries(keys.filter((key) => !isBlank(obj[key])).map((key) => [key, obj[key]]));
const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** The series of the list by its key; each one needs a key of its own. */
function readSeries(raw) {
    const list = raw === undefined || raw === null ? [] : raw;
    if (!Array.isArray(list) || list.length > MAX_SCAN_ITEMS) throw badRequest('Ungültige Liste neuer Reihen', 'SCAN_SERIES');
    const byKey = new Map();
    for (const entry of list) {
        const key = isObject(entry) && typeof entry.key === 'string' ? entry.key.trim() : '';
        if (!key || byKey.has(key)) throw badRequest('Ungültige Liste neuer Reihen', 'SCAN_SERIES');
        byKey.set(key, entry);
    }
    return byKey;
}

/** Whose copy an entry becomes: its own owner_user_id, else the one of the whole list (absent = the caller, null = household). */
function ownerField(body, item) {
    const source = [item, body].find((obj) => Object.prototype.hasOwnProperty.call(obj, 'owner_user_id'));
    return source ? { owner_user_id: source.owner_user_id } : {};
}

function scannedIsbn(raw) {
    if (isBlank(raw)) return null;
    if (!isValidIsbn(String(raw))) throw badRequest('Ungültige ISBN', 'SCAN_ISBN');
    return normalizeIsbn(String(raw));
}

/**
 * A copy of a volume that is in the series already. Returns null when there is nothing to do: the person has it, or it
 * stands in the household without a name. `copy: true` ("zweites Exemplar") adds one more copy of the person's own and
 * returns its id for the undo.
 */
function saveExisting(ctx, volumeId, item, { owner, purchaseDate }) {
    const shelfId = access.volumeAccess(ctx, volumeId, 'editor');
    const vol = ctx.db.prepare('SELECT status FROM volumes WHERE id = ?').get(volumeId);
    const forHousehold = owner.owner_user_id === null;
    const userId = forHousehold ? null : access.resolveTargetUser(ctx, owner.owner_user_id, shelfId);
    const price = isBlank(item.price) ? {} : { price: item.price };
    const params = { id: volumeId };

    if (item.copy === true && !forHousehold) {
        const { body } = addCopy(ctx, { params, body: { user_id: userId, purchase_date: purchaseDate, ...price } });
        return { copyId: body.copy.id };
    }
    const household = hasAnyCopy(ctx.db, volumeId)
        && !ctx.db.prepare('SELECT 1 FROM volume_owners WHERE volume_id = ? LIMIT 1').get(volumeId);
    if (forHousehold ? vol.status === OWNED_STATUS : household || hasCopy(ctx.db, volumeId, userId)) return null;
    if (forHousehold) {
        volumes.update(ctx, { params, body: { status: OWNED_STATUS, owner_user_id: null, purchase_date: purchaseDate, ...price } });
    } else {
        toggleOwner(ctx, { params, body: { user_id: userId, owned: true, purchase_date: purchaseDate, ...price } });
    }
    return {};
}

/** Keeps a scanned ISBN no catalogue knows, so the next scan finds the volume; an ISBN that is there stays. */
function keepIsbn(ctx, volumeId, isbn) {
    const stored = ctx.db.prepare('SELECT isbn FROM volumes WHERE id = ?').get(volumeId);
    if (!isbn || !isBlank(stored.isbn)) return;
    catalogWrite.track(ctx, 'volume', volumeId, () => ctx.db.prepare('UPDATE volumes SET isbn = ? WHERE id = ?').run(isbn, volumeId));
    touchVolumes(ctx, volumeId);
}

/**
 * The series a scan names: created once, or the one of that shelf with the same title in the same language (a repeated save
 * after a lost answer). The German edition never lands in the Japanese one.
 */
function seriesOf(ctx, entry, shelfId) {
    const title = typeof entry.title === 'string' ? entry.title.trim() : '';
    const language = normalizeLanguage(entry.language, mangas.defaultLanguageOf(ctx));
    const same = title && ctx.db.prepare("SELECT id, language FROM mangas WHERE shelf_id = ? AND lower(title) = lower(?) AND format = 'print' ORDER BY id")
        .all(shelfId, title).find((row) => normalizeLanguage(row.language) === language);
    if (same) return { id: same.id, title, created: false };
    const { body } = mangas.create(ctx, { body: { ...given(entry, SERIES_FIELDS), title: entry.title, shelf_id: shelfId } });
    return { id: body.id, title, created: true };
}

const parseEntryId = (raw) => {
    const id = access.parseId(raw);
    if (!id) throw badRequest('Ungültiger Eintrag in der Scan-Liste', 'SCAN_ITEM');
    return id;
};

/**
 * POST /scans/commit { items, series?, owner_user_id?, purchase_date?, shelf_id? }: saves the scanned volumes as bought.
 * An item names a volume (`volume_id`), or a series (`manga_id`, or `series_key` of an entry of `series`) and
 * `volume_number`; plus `type` (absent: a regular volume), notes, isbn, price, pages, release_year, publisher, cover_image, `copy` (one more copy of an own
 * volume), `save_isbn` (typed in by hand) and an owner_user_id of its own. `skipped` counts the ones that were there
 * already. `undo_token` works with POST /volumes/bulk { revert }.
 */
function commit(ctx, { body }) {
    const { items } = body;
    if (!Array.isArray(items) || !items.length || items.length > MAX_SCAN_ITEMS) {
        throw badRequest(msg('Ungültige Scan-Liste (1 bis {max} Bände)', { max: MAX_SCAN_ITEMS }), 'SCAN_ITEMS');
    }
    if (!isValidDate(body.purchase_date)) throw badRequest(volumes.DATE_ERROR);
    const purchaseDate = isBlank(body.purchase_date) ? null : String(body.purchase_date).trim();
    const seriesByKey = readSeries(body.series);
    const usedKeys = new Set(items.filter(isObject).map((item) => item.series_key).filter((key) => !isBlank(key)));
    const shelfId = usedKeys.size ? access.targetShelfId(ctx, body.shelf_id) : null;

    const series = new Map();
    const previous = new Map();
    const createdIds = new Map();
    const saved = [];
    let created = 0;
    let skipped = 0;

    const saveItem = (item) => {
        if (!isObject(item)) throw badRequest('Ungültiger Eintrag in der Scan-Liste', 'SCAN_ITEM');
        const owner = ownerField(body, item);
        const isbn = scannedIsbn(item.isbn);
        if (parsePrice(item.price).error) throw badRequest(volumes.FIELD_ERRORS.price);
        let volumeId;
        let mangaId = null;
        if (!isBlank(item.volume_id)) {
            volumeId = parseEntryId(item.volume_id);
        } else {
            if (!isBlank(item.series_key)) {
                const entry = seriesByKey.get(item.series_key);
                if (!entry) throw badRequest('Ungültiger Eintrag in der Scan-Liste', 'SCAN_ITEM');
                if (!series.has(item.series_key)) series.set(item.series_key, seriesOf(ctx, entry, shelfId));
                mangaId = series.get(item.series_key).id;
            } else {
                mangaId = parseEntryId(item.manga_id);
            }
            access.mangaAccess(ctx, mangaId, 'editor');
            const type = volumes.parseType(item.type);
            if (type.error) throw badRequest(volumes.TYPE_ERROR);
            if (isBlank(item.volume_number)) throw badRequest('Gültige Bandnummer erforderlich');
            volumeId = volumes.findDuplicate(ctx, mangaId, String(item.volume_number), type.value || 'volume')?.id ?? null;
        }

        if (volumeId === null) {
            const res = volumes.create(ctx, { body: {
                ...given(item, VOLUME_FIELDS), ...owner, manga_id: mangaId, volume_number: item.volume_number, isbn,
                price: item.price, purchase_date: purchaseDate, status: OWNED_STATUS
            } });
            created++;
            createdIds.set(res.body.id, mangaId);
            saved.push(res.body.id);
            return;
        }
        access.volumeAccess(ctx, volumeId, 'editor');
        const before = previous.has(volumeId) || createdIds.has(volumeId) ? null : volumes.undoSnapshot(ctx, volumeId, ['isbn']);
        const done = saveExisting(ctx, volumeId, item, { owner, purchaseDate });
        if (!done) {
            skipped++;
            return;
        }
        if (item.save_isbn === true) keepIsbn(ctx, volumeId, isbn);
        if (before) previous.set(volumeId, { ...before, added_copies: [] });
        if (done.copyId) previous.get(volumeId)?.added_copies.push(done.copyId);
        saved.push(volumeId);
    };

    ctx.db.transaction(() => {
        items.forEach((item, index) => {
            try {
                saveItem(item);
            } catch (err) {
                // the client marks the entry; nothing of the list is stored
                if (err instanceof HttpError) err.extra = { ...(err.extra || {}), index };
                throw err;
            }
        });
    });

    const newSeries = [...series].map(([key, entry]) => ({ key, ...entry }));
    const undo = [...previous.values()];
    const ownSeries = new Set(newSeries.filter((entry) => entry.created).map((entry) => entry.id));
    for (const id of ownSeries) {
        undo.push({ created_series: id, ids: [...createdIds].filter(([, mangaId]) => mangaId === id).map(([volumeId]) => volumeId) });
    }
    for (const [id, mangaId] of createdIds) if (!ownSeries.has(mangaId)) undo.push({ id, created: true });
    const answer = {
        success: true, saved: saved.length, ids: [...new Set(saved)], created, skipped, series: newSeries,
        manga_ids: [...new Set(createdIds.values())]
    };
    return { body: undo.length ? { ...answer, ...volumes.rememberUndo(ctx, undo) } : answer };
}

module.exports = { commit, MAX_SCAN_ITEMS };
