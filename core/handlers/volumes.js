// Volumes: create (single and batch), edit, delete, bulk edit (POST /volumes, /volumes/batch, /volumes/bulk, PUT/DELETE /volumes/:id).
const { RELINKED_COLUMNS } = require('../lib/catalogMaintenance');
const { touchVolumes } = require('../lib/volumeChanges');
const { normalizePublisher } = require('../lib/publishers');
const { normalizeIsbn } = require('../lib/isbn');
const {
    OWNED_STATUS, isLegacyReadStatus, addOwner, markRead, syncOwnersWithStatus, syncStatusWithOwners, convertLegacyRead,
    purchaseDateFromRemainingOwners
} = require('../lib/owners');
const { MAX_VOLUME_NUMBER, canonicalVolumeNumber, volumeNumberOutOfRange } = require('../lib/volumeNumber');
const access = require('../lib/access');
const catalogWrite = require('../lib/catalogWrite');
const { resolveTargetUser } = access;
const { HttpError, msg, msgList, badRequest, forbidden, notFound, conflict } = require('../errors');
const { MAX_NOTES_LENGTH } = require('../csvExchange');
const { moveVolumeToTrash, moveMangaToTrash, forgetTrashedVolume } = require('../lib/trash');
const { addRead, removeRead } = require('../lib/marks');
const { hasOwner, removeCopy, followVolumeValue, setOwners, extraCopies, restoreExtraCopies, householdCopies, restoreHouseholdCopies } = require('../lib/copies');
const { parseLanguage } = require('../lib/language');
const lendRecent = require('../lib/lendRecent');
const { readLending } = require('./copies');
const {
    VOLUME_STATUSES, VOLUME_TYPES, BULK_SET_FIELDS, isBlank, parsePrice, parsePages, parseSortAfter, parseYear, parsePriority, isValidDate, parseDate,
    parseWholeNumber, parseIdList, parseBulkSet, parseFlag, isValidReadAt, isImageRef, parseCondition
} = require('../lib/validate');

const MAX_BATCH_VOLUMES = 300;

const STATUS_ERROR = msg('Ungültiger Status (erlaubt: {allowed})', { allowed: msgList(VOLUME_STATUSES) });
const TYPE_ERROR = msg('Ungültiger Typ (erlaubt: {allowed})', { allowed: VOLUME_TYPES.join(', ') });
const DATE_ERROR = 'Ungültiges Datum (erwartet: JJJJ-MM-TT)';
const SORT_AFTER_ERROR = 'Ungültige Position (Bandnummer von 0 bis 5000)';

/** Only a special stands after a regular volume; every other type keeps its place by its own number. */
const sortAfterFor = (type, value) => (type === 'special' ? value : null);
const FIELD_ERRORS = {
    price: 'Ungültiger Preis',
    target_price: 'Ungültiger Zielpreis',
    default_price: 'Ungültiger Preis',
    pages: 'Ungültige Seitenzahl',
    release_year: 'Ungültiges Erscheinungsjahr'
};

const parseStatus = (val, { allowEmpty }) => {
    if (val === undefined || val === null || val === '') return allowEmpty ? { value: OWNED_STATUS, read: false } : { error: true };
    if (isLegacyReadStatus(val)) return { value: OWNED_STATUS, read: true };
    return VOLUME_STATUSES.includes(val) ? { value: val, read: false } : { error: true };
};

// Empty means "not given"; anything else must be one of the four types (case and surrounding spaces do not matter)
const parseType = (val) => {
    if (isBlank(val)) return { value: null };
    const t = typeof val === 'string' ? val.trim().toLowerCase() : null;
    return VOLUME_TYPES.includes(t) ? { value: t } : { error: true };
};

const volumeKey = (num, type) => canonicalVolumeNumber(num, type).toLowerCase();

const NUMBER_RANGE_ERROR = msg('Ungültige Bandnummer (Zahl von 0 bis {max})', { max: MAX_VOLUME_NUMBER });

const parseVolumeNumber = (val, type) => {
    if (!(typeof val === 'string' || (typeof val === 'number' && Number.isFinite(val))) || String(val).trim() === '') {
        return { error: 'Gültige Bandnummer erforderlich' };
    }
    const s = String(val).trim();
    if (s.length > 80) return { error: 'Bandnummer ist zu lang (maximal 80 Zeichen)' };
    const value = canonicalVolumeNumber(s, type);
    // A plain number ("-5", "+3", "999999") has to be a real volume number; labels ("Artbook", "Schuber 2") stay free
    if (volumeNumberOutOfRange(value)) return { error: NUMBER_RANGE_ERROR };
    return { value };
};

/** Another entry of the series with the same type and number (case, spaces and a "Band " prefix ignored). */
function findDuplicate(ctx, mangaId, volumeNumber, type, excludeId = null) {
    const key = volumeKey(volumeNumber, type);
    const rows = ctx.db.prepare("SELECT id, status, volume_number, language FROM volumes WHERE manga_id = ? AND type = ?").all(mangaId, type);
    return rows.find(r => r.id !== excludeId && volumeKey(r.volume_number, type) === key) || null;
}

// The entry is named like getVolumeDisplayTitle() in the frontend (without the edition name from the notes): one text
// per wording, `plain` when the number already names the entry ("Band 3", "Schuber Box 1").
const DUPLICATE_TEXTS = {
    volume: 'Band {number} existiert bereits ({status}). Bitte den vorhandenen Eintrag bearbeiten.',
    schuber: 'Schuber {number} existiert bereits ({status}). Bitte den vorhandenen Eintrag bearbeiten.',
    special: 'Special {number} existiert bereits ({status}). Bitte den vorhandenen Eintrag bearbeiten.',
    special_edition: 'Special Edition {number} existiert bereits ({status}). Bitte den vorhandenen Eintrag bearbeiten.',
    plain: '{number} existiert bereits ({status}). Bitte den vorhandenen Eintrag bearbeiten.'
};
const entryLabelKind = (type, num) => {
    const lower = String(num).toLowerCase();
    if (type === 'schuber') return lower.includes('schuber') ? 'plain' : 'schuber';
    if (type === 'special') return /^(special|extra|sonderband)/.test(lower) ? 'plain' : 'special';
    if (type === 'special_edition') return 'special_edition';
    return lower.startsWith('band') ? 'plain' : 'volume';
};

const duplicateError = (type, volumeNumber, duplicate) => conflict(
    msg(DUPLICATE_TEXTS[entryLabelKind(type, volumeNumber)], { number: String(volumeNumber), status: msg(duplicate.status) }),
    'VOLUME_DUPLICATE',
    { existing_id: duplicate.id }
);

const NOTES_ERROR = msg('Notizen sind zu lang (maximal {max} Zeichen)', { max: MAX_NOTES_LENGTH });
const cleanNotes = (val) => {
    const text = val ? String(val).trim() : null;
    if (text && text.length > MAX_NOTES_LENGTH) throw badRequest(NOTES_ERROR, 'NOTES_TOO_LONG');
    return text || null;
};

// The free-text fields of a volume, with the limits of the series (core/handlers/mangas.js) and of a copy's condition.
// Each parser gives { value } (null when empty) or { error }; a number counts as text, an object or array never does.
const MAX_PUBLISHER_LENGTH = 300;
const MAX_COVER_LENGTH = 2048;
const MAX_ISBN_LENGTH = 13;
const CONDITION_ERROR = 'Ungültiger Zustand (höchstens 200 Zeichen)';
const PUBLISHER_ERROR = 'Ungültiger Verlagsname';
const ISBN_ERROR = 'Ungültiges ISBN-Format (muss 10 oder 13 Zeichen lang sein)';
const COVER_ERROR = msg('Cover ist zu lang (maximal {max} Zeichen)', { max: MAX_COVER_LENGTH });
const plainText = (val) => (typeof val === 'string' || (typeof val === 'number' && Number.isFinite(val)) ? String(val).trim() : null);
const VOLUME_TEXT_PARSERS = {
    condition: (val) => (parseCondition(val).error ? { error: CONDITION_ERROR } : parseCondition(val)),
    publisher: (val) => {
        if (isBlank(val)) return { value: null };
        const text = plainText(val);
        return text === null || text.length > MAX_PUBLISHER_LENGTH ? { error: PUBLISHER_ERROR } : { value: normalizePublisher(text) };
    },
    isbn: (val) => {
        if (isBlank(val)) return { value: null };
        const text = plainText(val);
        const isbn = text === null ? null : normalizeIsbn(text);
        return text === null || (isbn && isbn.length > MAX_ISBN_LENGTH) ? { error: ISBN_ERROR } : { value: isbn };
    },
    cover_image: (val) => {
        if (isBlank(val)) return { value: null };
        if (typeof val !== 'string' || val.trim().length > MAX_COVER_LENGTH) return { error: COVER_ERROR };
        return { value: val.trim() };
    }
};

/** The text fields of a POST body, checked; throws 400 with the first invalid one. */
function readVolumeTexts(body, keys = Object.keys(VOLUME_TEXT_PARSERS)) {
    const values = {};
    for (const key of keys) {
        const parsed = VOLUME_TEXT_PARSERS[key](body[key]);
        if (parsed.error) throw badRequest(parsed.error);
        values[key] = parsed.value;
    }
    return values;
}

const sameAsStored = (input, stored) => (isBlank(input) ? '' : String(input).trim()) === (isBlank(stored) ? '' : String(stored).trim());

// PUT: only changed values are validated; the app sends the whole row back (status toggle, cover pick) and old rows may hold odd values
function updatedField(body, key, stored, parse) {
    if (body[key] === undefined) return { value: stored };
    const parsed = parse(body[key]);
    if (parsed.error && sameAsStored(body[key], stored)) return { value: stored };
    return parsed;
}

/** The entries of a stored photo list (a JSON array of strings), [] for none or a damaged value. */
const storedImages = (stored) => {
    try {
        const list = JSON.parse(stored || '[]');
        return Array.isArray(list) ? list : [];
    } catch (e) {
        return [];
    }
};

// Photo list as a JSON array of strings, given as an array or a JSON string (empty = none). Every new entry must be an
// image reference (isImageRef); an entry the stored list already holds stays allowed, so an old row can still be saved.
const parseImagesInput = (val, stored = null) => {
    if (val === null || val === undefined || val === '') return { value: null };
    let list = val;
    if (typeof val === 'string') {
        try { list = JSON.parse(val); } catch (e) { return { error: true }; }
    }
    if (!Array.isArray(list) || list.length > 50 || !list.every(x => typeof x === 'string' && x.length <= 1000)) return { error: true };
    const kept = storedImages(stored);
    if (!list.every(x => isImageRef(x) || kept.includes(x))) return { error: true };
    return { value: JSON.stringify(list) };
};

const IMAGE_URL_ERROR = 'Ungültige Bild-URL';

/** Parses the numeric fields of a request body; returns { values } or { error }. */
function parseNumericFields(source, parsers) {
    const values = {};
    for (const [key, parse] of Object.entries(parsers)) {
        const parsed = parse(source[key]);
        if (parsed.error) return { error: FIELD_ERRORS[key] };
        values[key] = parsed.value;
    }
    return { values };
}

/** A volume's own language: a code or name; null/'' = the series language. { value } or { error }. */
function parseVolumeLanguage(value) {
    if (value === undefined || value === null || value === '') return { value: null };
    const parsed = parseLanguage(value);
    return parsed ? { value: parsed.language } : { error: true };
}
const VOLUME_LANGUAGE_ERROR = 'Unbekannte Sprache';

// whose copies owned volumes become: absent = the caller, null = nobody yet (a copy of the
// household), an id = that member of the shelf (another account than the caller only for admins, as for /owners)
function resolveVolumeOwner(ctx, body, shelfId) {
    if (!Object.prototype.hasOwnProperty.call(body, 'owner_user_id')) return ctx.user.id;
    return body.owner_user_id === null ? null : resolveTargetUser(ctx, body.owner_user_id === '' ? NaN : body.owner_user_id, shelfId);
}

function create(ctx, { body }) {
    const {
        manga_id,
        volume_number,
        release_date = null,
        purchase_date = null,
        status,
        notes = null,
        images = null,
        type,
        priority = 0
    } = body;

    const mId = access.parseId(manga_id);
    if (!mId) {
        throw badRequest('Gültige manga_id und Bandnummer erforderlich');
    }
    const st = parseStatus(status, { allowEmpty: true });
    if (st.error) throw badRequest(STATUS_ERROR);

    const prio = parsePriority(priority);
    if (prio === null) throw badRequest('Ungültige Priorität (0 bis 3)');

    // An absent type means a regular volume; an unknown one is an error rather than a guess
    const ty = parseType(type);
    if (ty.error) throw badRequest(TYPE_ERROR);
    const volType = ty.value || 'volume';

    const num = parseVolumeNumber(volume_number, volType);
    if (num.error) throw badRequest(num.error);
    const volNumStr = num.value;

    if (!isValidDate(release_date) || !isValidDate(purchase_date)) {
        throw badRequest(DATE_ERROR);
    }
    const numeric = parseNumericFields(body, { price: parsePrice, target_price: parsePrice, pages: parsePages, release_year: parseYear });
    if (numeric.error) throw badRequest(numeric.error);

    const sortAfter = parseSortAfter(body.sort_after);
    if (sortAfter.error) throw badRequest(SORT_AFTER_ERROR);

    const notesVal = cleanNotes(notes);
    const { isbn, condition, publisher, cover_image: coverImage } = readVolumeTexts(body);
    const language = parseVolumeLanguage(body.language);
    if (language.error) throw badRequest(VOLUME_LANGUAGE_ERROR, 'LANGUAGE_INVALID');
    if (coverImage && !isImageRef(coverImage)) throw badRequest(IMAGE_URL_ERROR);
    let imagesVal = null;
    if (images) {
        const parsedImages = parseImagesInput(images);
        if (parsedImages.error) throw badRequest('Ungültige Bilderliste');
        imagesVal = parsedImages.value;
    } else if (coverImage) {
        imagesVal = JSON.stringify([coverImage]);
    }

    const shelfId = access.mangaAccess(ctx, mId, 'editor');
    const ownerId = resolveVolumeOwner(ctx, body, shelfId);

    // The same type + number twice is almost always a double click or a repeated entry; edit the existing one instead
    const duplicate = findDuplicate(ctx, mId, volNumStr, volType);
    if (duplicate) throw duplicateError(volType, volNumStr, duplicate);

    const stmt = ctx.db.prepare(`
        INSERT INTO volumes (manga_id, volume_number, isbn, price, release_date, release_year, condition, pages, publisher, purchase_date, status, notes, cover_image, images, type, priority, target_price, language, sort_after)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const { price, target_price, pages, release_year } = numeric.values;
    const rDate = isBlank(release_date) ? null : String(release_date).trim();
    const year = release_year ?? (rDate ? Number(rDate.slice(0, 4)) : null);
    let newVolumeId = null;
    ctx.db.transaction(() => {
        const result = stmt.run(
            mId,
            volNumStr,
            isbn,
            price,
            rDate,
            year,
            condition,
            pages,
            publisher,
            isBlank(purchase_date) ? null : String(purchase_date).trim(),
            st.value,
            notesVal,
            coverImage,
            imagesVal,
            volType,
            prio,
            target_price,
            language.value,
            sortAfterFor(volType, sortAfter.value)
        );
        newVolumeId = Number(result.lastInsertRowid);
        syncOwnersWithStatus(ctx.db, newVolumeId, ownerId);
        if (st.read) markRead(ctx.db, newVolumeId, ownerId ?? ctx.user.id);
        touchVolumes(ctx, newVolumeId);
    });

    return { body: { success: true, id: newVolumeId } };
}

// Batch add regular volumes (e.g. 1 to 20); numbers that already exist as a regular volume are skipped
function createBatch(ctx, { body }) {
    const {
        manga_id,
        from,
        to,
        status,
        release_date = null
    } = body;
    const mId = access.parseId(manga_id);
    const start = parseWholeNumber(from);
    const end = parseWholeNumber(to);

    if (!mId || start === null || end === null || start < 1 || start > end || end > MAX_VOLUME_NUMBER || end - start + 1 > MAX_BATCH_VOLUMES) {
        throw badRequest(msg('Ungültiger Bereich (maximal {max_volumes} Bände, positive Zahlen)', { max_volumes: MAX_BATCH_VOLUMES }));
    }
    const st = parseStatus(status, { allowEmpty: true });
    if (st.error) throw badRequest(STATUS_ERROR);
    if (!isValidDate(release_date)) throw badRequest(DATE_ERROR);
    const numeric = parseNumericFields(body, { default_price: parsePrice, release_year: parseYear });
    if (numeric.error) throw badRequest(numeric.error);
    const { publisher: pub, condition: cond } = readVolumeTexts(body, ['publisher', 'condition']);

    const shelfId = access.mangaAccess(ctx, mId, 'editor');
    const ownerId = resolveVolumeOwner(ctx, body, shelfId);

    // Special editions, Schuber and Specials carry their own numbers and never block a regular volume
    const existing = ctx.db.prepare("SELECT volume_number FROM volumes WHERE manga_id = ? AND type = 'volume'").all(mId);
    const existingSet = new Set(existing.map(v => volumeKey(v.volume_number, 'volume')));

    const insertStmt = ctx.db.prepare(`
        INSERT INTO volumes (manga_id, volume_number, status, price, publisher, condition, release_date, release_year, type)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'volume')
    `);

    const rDate = isBlank(release_date) ? null : String(release_date).trim();
    const { default_price: price, release_year: year } = numeric.values;
    let created = 0;
    const skipped = [];

    ctx.db.transaction(() => {
        for (let i = start; i <= end; i++) {
            if (existingSet.has(String(i))) {
                skipped.push(String(i));
                continue;
            }
            const volumeId = Number(insertStmt.run(mId, String(i), st.value, price, pub, cond, rDate, year).lastInsertRowid);
            syncOwnersWithStatus(ctx.db, volumeId, ownerId);
            if (st.read) markRead(ctx.db, volumeId, ownerId ?? ctx.user.id);
            touchVolumes(ctx, volumeId);
            created++;
        }
    });

    return { body: { success: true, created, skipped } };
}

function update(ctx, { params, body }) {
    const vol = ctx.db.prepare('SELECT * FROM volumes WHERE id = ?').get(params.id);
    if (!vol) throw notFound('Band');

    let status = vol.status;
    if (body.status !== undefined && body.status !== vol.status) {
        const st = parseStatus(body.status, { allowEmpty: false });
        if (st.error) throw badRequest(STATUS_ERROR);
        status = st.value;
    }
    // A legacy 'Gelesen' (sent or still stored) becomes 'Vorhanden' plus a read entry for the editing user
    const markAsRead = isLegacyReadStatus(body.status) || isLegacyReadStatus(status);
    if (isLegacyReadStatus(status)) status = OWNED_STATUS;

    let volType = vol.type || 'volume';
    if (body.type !== undefined) {
        const ty = parseType(body.type);
        if (ty.error && !sameAsStored(body.type, vol.type)) throw badRequest(TYPE_ERROR);
        if (ty.value) volType = ty.value;
    }

    let volume_number = vol.volume_number;
    if (body.volume_number !== undefined && !sameAsStored(body.volume_number, vol.volume_number)) {
        const num = parseVolumeNumber(body.volume_number, volType);
        if (num.error) throw badRequest(num.error);
        volume_number = num.value;
    } else if (volType !== (vol.type || 'volume')) {
        volume_number = canonicalVolumeNumber(vol.volume_number, volType) || vol.volume_number;
    }

    const dates = {};
    for (const key of ['release_date', 'purchase_date']) {
        const parsed = updatedField(body, key, vol[key], parseDate);
        if (parsed.error) throw badRequest(DATE_ERROR);
        dates[key] = parsed.value;
    }
    const numbers = {};
    for (const [key, parse] of Object.entries({ price: parsePrice, target_price: parsePrice, pages: parsePages, release_year: parseYear })) {
        const parsed = updatedField(body, key, vol[key], parse);
        if (parsed.error) throw badRequest(FIELD_ERRORS[key]);
        numbers[key] = parsed.value;
    }
    const { release_date, purchase_date } = dates;
    const { price, target_price, pages, release_year } = numbers;

    const texts = {};
    for (const [key, parse] of Object.entries(VOLUME_TEXT_PARSERS)) {
        const parsed = updatedField(body, key, vol[key], parse);
        if (parsed.error) throw badRequest(parsed.error);
        texts[key] = parsed.value;
    }
    const { isbn, condition } = texts;
    const publisher = body.publisher !== undefined ? texts.publisher : normalizePublisher(vol.publisher);
    // a longer legacy note sent back unchanged does not block other edits
    const notes = body.notes === undefined || sameAsStored(body.notes, vol.notes) ? vol.notes : cleanNotes(body.notes);

    const priority = body.priority !== undefined ? parsePriority(body.priority) : (vol.priority || 0);
    if (priority === null) throw badRequest('Ungültige Priorität (0 bis 3)');
    // an owned or ordered status ends the choice in the same write (trigger of migration 71)
    let buyChoice = vol.buy_choice ?? null;
    if (body.buy_choice !== undefined) {
        const parsed = parseBuyChoice(body.buy_choice);
        if (parsed.error) throw badRequest(BUY_CHOICE_ERROR);
        buyChoice = parsed.value;
    }
    const language = body.language !== undefined ? parseVolumeLanguage(body.language) : { value: vol.language ?? null };
    if (language.error) throw badRequest(VOLUME_LANGUAGE_ERROR, 'LANGUAGE_INVALID');
    const sortAfter = updatedField(body, 'sort_after', vol.sort_after ?? null, parseSortAfter);
    if (sortAfter.error) throw badRequest(SORT_AFTER_ERROR);

    let imagesVal = vol.images;
    if (body.images !== undefined) {
        const parsedImages = parseImagesInput(body.images, vol.images);
        if (parsedImages.error) throw badRequest('Ungültige Bilderliste');
        imagesVal = parsedImages.value;
    }
    // a new cover must be an image reference; the stored one (or one of the stored photos) sent back stays allowed
    if (!isBlank(body.cover_image) && !sameAsStored(body.cover_image, vol.cover_image) && !isImageRef(String(body.cover_image))
        && !storedImages(vol.images).includes(String(body.cover_image).trim())) {
        throw badRequest(IMAGE_URL_ERROR);
    }

    let cover_image = texts.cover_image;

    if (!cover_image && imagesVal) {
        try {
            const parsed = JSON.parse(imagesVal);
            if (Array.isArray(parsed) && parsed.length > 0) cover_image = parsed[0];
        } catch (e) {}
    }

    // Renumbering or retyping must not collide with another entry of the same series (same rule as POST)
    if (volType !== (vol.type || 'volume') || volumeKey(volume_number, volType) !== volumeKey(vol.volume_number, volType)) {
        const duplicate = findDuplicate(ctx, vol.manga_id, volume_number, volType, vol.id);
        if (duplicate) throw duplicateError(volType, volume_number, duplicate);
    }

    const stmt = ctx.db.prepare(`
        UPDATE volumes SET 
            volume_number = ?, isbn = ?, price = ?, release_date = ?, release_year = ?, 
            condition = ?, pages = ?, publisher = ?, purchase_date = ?, 
            status = ?, notes = ?, cover_image = ?, images = ?, type = ?, priority = ?, target_price = ?, language = ?, sort_after = ?,
            buy_choice = ?
        WHERE id = ?
    `);

    const ownerId = Object.prototype.hasOwnProperty.call(body, 'owner_user_id')
        ? resolveVolumeOwner(ctx, body, access.volumeAccess(ctx, vol.id, 'editor'))
        : ctx.user.id;
    ctx.db.transaction(() => {
        // Owner rows copied the volume's price/date/condition; those still holding the old value follow the correction,
        // a different value set per owner stays
        for (const [column, next] of [['price', price], ['purchase_date', purchase_date], ['condition', condition]]) {
            if (next !== vol[column]) followVolumeValue(ctx.db, vol.id, column, vol[column], next);
        }
        stmt.run(volume_number, isbn, price, release_date, release_year, condition, pages, publisher, purchase_date, status, notes, cover_image, imagesVal, volType, priority, target_price, language.value, sortAfterFor(volType, sortAfter.value ?? null), buyChoice, vol.id);
        // the edition fields go to the catalog or stay local to this shelf (core/lib/catalogWrite.js)
        catalogWrite.commit(ctx, 'volume', vol);
        syncOwnersWithStatus(ctx.db, vol.id, ownerId);
        if (markAsRead && status === OWNED_STATUS) markRead(ctx.db, vol.id, ctx.user.id);
        touchVolumes(ctx, vol.id);
    });

    return { body: { success: true } };
}

// volumes.buy_choice (migration 71): 'skip' = "Nicht kaufen", 'buy' = "Doch kaufen" against a setting, empty = the default
const BUY_CHOICES = ['skip', 'buy'];
const BUY_CHOICE_ERROR = 'Ungültige Kaufentscheidung (erlaubt: skip, buy oder leer)';
// only a volume that is still to buy has a purchase to decide on; buying or ordering ends the choice (trigger of migration 71)
const BUY_CHOICE_STATUSES = ['Fehlt', 'Erscheint bald'];
const BUY_CHOICE_STATUS_ERROR = 'Nur ein fehlender Band kann auf „Nicht kaufen“ stehen';

const parseBuyChoice = (val) => {
    if (isBlank(val)) return { value: null };
    const choice = typeof val === 'string' ? val.trim() : null;
    return BUY_CHOICES.includes(choice) ? { value: choice } : { error: true };
};

/** PUT /volumes/:id/buy-choice { choice }: "Nicht kaufen" ('skip'), "Doch kaufen" ('buy') or back to the default (empty). */
function setBuyChoice(ctx, { params, body }) {
    const vol = ctx.db.prepare('SELECT id, status, buy_choice FROM volumes WHERE id = ?').get(params.id);
    if (!vol) throw notFound('Band');
    const choice = parseBuyChoice(body?.choice);
    if (choice.error) throw badRequest(BUY_CHOICE_ERROR);
    if (choice.value && !BUY_CHOICE_STATUSES.includes(vol.status)) throw badRequest(BUY_CHOICE_STATUS_ERROR);
    if ((vol.buy_choice ?? null) !== choice.value) {
        ctx.db.transaction(() => {
            ctx.db.prepare('UPDATE volumes SET buy_choice = ? WHERE id = ?').run(choice.value, vol.id);
            touchVolumes(ctx, vol.id);
        });
    }
    return { body: { success: true, buy_choice: choice.value } };
}

/** POST /volumes/:id/catalog-reset { fields? }: the volume takes the catalog values of its local fields (all or the named ones) again. */
function catalogReset(ctx, { params, body }) {
    const fields = catalogWrite.readResetFields(body, 'volume');
    let local = null;
    ctx.db.transaction(() => {
        local = catalogWrite.reset(ctx, 'volume', Number(params.id), fields);
        if (local !== null) touchVolumes(ctx, Number(params.id));
    });
    if (local === null) throw notFound('Band');
    return { body: { success: true, local_fields: local } };
}

function remove(ctx, { params }) {
    const vol = ctx.db.prepare('SELECT manga_id FROM volumes WHERE id = ?').get(params.id);
    if (!vol) throw notFound('Band');

    let trashId = null;
    ctx.db.transaction(() => {
        trashId = moveVolumeToTrash(ctx, params.id);
    });

    return { body: { success: true, trash_id: trashId } };
}

const MAX_BULK_IDS = 500;
const READ_AT_ERROR = 'Ungültiger Lesezeitpunkt (erwartet: JJJJ-MM-TT HH:MM:SS, UTC)';
const BULK_FIELD_ERRORS = {
    status: STATUS_ERROR,
    price: FIELD_ERRORS.price,
    target_price: FIELD_ERRORS.target_price,
    purchase_date: DATE_ERROR,
    release_date: DATE_ERROR,
    condition: 'Ungültiger Zustand (höchstens 200 Zeichen)',
    priority: 'Ungültige Priorität (0 bis 3)'
};
const OWNER_COLUMNS = ['price', 'purchase_date', 'condition'];

/** owners: { add: [userId], remove: [userId] }; each id passes the same check as the owners route. */
function parseOwnerOps(ctx, owners) {
    if (owners === undefined || owners === null) return null;
    if (typeof owners !== 'object' || Array.isArray(owners)) throw badRequest('Ungültige Besitzer-Änderung');
    const list = (key) => {
        const raw = owners[key];
        if (raw === undefined || raw === null) return [];
        const ids = Array.isArray(raw) ? raw : [raw];
        if (ids.length > 50) throw badRequest('Ungültige Besitzer-Änderung');
        return [...new Set(ids.map((id) => resolveTargetUser(ctx, id)))];
    };
    const add = list('add');
    const remove = list('remove');
    if (add.length === 0 && remove.length === 0) return null;
    if (add.some((id) => remove.includes(id))) throw badRequest('Ein Benutzer kann nicht gleichzeitig Besitzer werden und abgeben');
    return { add, remove };
}

/** read: { user_id?, read, read_at? } for one reader (others only for admins). */
function parseReadOp(ctx, read) {
    if (read === undefined || read === null) return null;
    if (typeof read !== 'object' || Array.isArray(read) || read.read === undefined) throw badRequest('Ungültige Lese-Änderung');
    const readAt = isBlank(read.read_at) ? null : read.read_at;
    if (readAt !== null && !isValidReadAt(readAt)) throw badRequest(READ_AT_ERROR);
    return { userId: resolveTargetUser(ctx, read.user_id), read: parseFlag(read.read), readAt: readAt && readAt.trim() };
}

const ownerRows = (ctx, volumeId) => ctx.db.prepare(
    'SELECT user_id, price, purchase_date, condition, created_at, lent_to_user_id, lent_to_name, lent_at FROM volume_owners WHERE volume_id = ? ORDER BY created_at, rowid'
).all(volumeId);

// buy_choice is no bulk field, but marking owned ends it (migration 71): the undo brings it back with the status
const BULK_UNDO_FIELDS = [...BULK_SET_FIELDS, 'buy_choice'];
// a scan list may also have stored an ISBN (undoSnapshot); the snapshot of a bulk edit does not carry it
const REVERT_FIELDS = [...BULK_UNDO_FIELDS, 'isbn'];
const BULK_SNAPSHOT_COLUMNS = ['manga_id', ...BULK_UNDO_FIELDS];

/**
 * What the undo of a field edit needs: the fields a bulk edit may change, the owner rows and the reader's read row;
 * a change of reads only (readOnly) keeps just the read row.
 */
function bulkSnapshot(ctx, vol, { readUser, readOnly = false }) {
    const entry = readOnly
        ? { id: vol.id, deleted: false, read_only: true }
        : { id: vol.id, deleted: false, volume: Object.fromEntries(BULK_SNAPSHOT_COLUMNS.map((key) => [key, vol[key] ?? null])), owners: ownerRows(ctx, vol.id),
            extra_copies: extraCopies(ctx.db, vol.id), household: householdCopies(ctx.db, vol.id) };
    if (readUser) {
        entry.read_user = readUser;
        entry.reads = ctx.db.prepare('SELECT user_id, read_at FROM shelf_volume_reads WHERE volume_id = ? AND user_id = ?').all(vol.id, readUser);
    }
    return entry;
}

/** The undo entry of one volume for another writer (core/handlers/scans.js); `extra` names further columns it may change. */
function undoSnapshot(ctx, volumeId, extra = []) {
    const vol = ctx.db.prepare('SELECT * FROM volumes WHERE id = ?').get(volumeId);
    const entry = bulkSnapshot(ctx, vol, {});
    for (const column of extra) entry.volume[column] = vol[column] ?? null;
    return entry;
}

/** Applies `set` to one volume: owner rows that still hold the old price/date/condition follow (as PUT does). */
function applyBulkSet(ctx, vol, set) {
    const keys = Object.keys(set);
    if (keys.length === 0) return;
    for (const column of OWNER_COLUMNS) {
        if (column in set && set[column] !== vol[column]) followVolumeValue(ctx.db, vol.id, column, vol[column], set[column]);
    }
    ctx.db.prepare(`UPDATE volumes SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => set[k]), vol.id);
    catalogWrite.commit(ctx, 'volume', vol);
    if ('status' in set) syncOwnersWithStatus(ctx.db, vol.id, ctx.user.id);
}

/**
 * Owner changes of one volume, with the same follow-up rules as POST /volumes/:id/owners. `purchase` (price, date,
 * condition of a bulk "set") belongs to the newly added owners; the volume takes it only when this makes it owned.
 */
function applyOwnerOps(ctx, volumeId, { add, remove }, purchase = {}) {
    convertLegacyRead(ctx.db, volumeId, add[0] ?? ctx.user.id);
    const hadOwners = hasOwner(ctx.db, volumeId);
    const vol = ctx.db.prepare('SELECT price, purchase_date, condition FROM volumes WHERE id = ?').get(volumeId);
    const given = OWNER_COLUMNS.filter((column) => purchase[column] !== undefined && purchase[column] !== null);
    const details = { ...vol, ...Object.fromEntries(given.map((column) => [column, purchase[column]])) };
    // an existing owner keeps the price and date of the own purchase
    for (const userId of add) addOwner(ctx.db, volumeId, userId, details);
    let removed = false;
    for (const userId of remove) {
        if (removeCopy(ctx.db, volumeId, userId)) removed = true;
    }
    const status = syncStatusWithOwners(ctx.db, volumeId);
    if (removed && status === OWNED_STATUS) purchaseDateFromRemainingOwners(ctx.db, volumeId);
    if (!hadOwners && status === OWNED_STATUS && given.length) {
        catalogWrite.track(ctx, 'volume', volumeId, () => ctx.db.prepare(`UPDATE volumes SET ${given.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`)
            .run(...given.map((c) => details[c]), volumeId));
    }
}

/** Sets one reader's state; "read" only counts for owned volumes (as batch-read). Returns false when skipped. */
function applyReadOp(ctx, volumeId, { userId, read, readAt }) {
    if (!read) {
        removeRead(ctx.db, volumeId, userId);
        return true;
    }
    const status = ctx.db.prepare('SELECT status FROM volumes WHERE id = ?').get(volumeId)?.status;
    if (status !== OWNED_STATUS) return false;
    addRead(ctx.db, volumeId, userId, readAt || undefined);
    return true;
}

// The undo data of a bulk edit stays on the host (ctx.undo); the client only gets a token bound to its user. The store
// is bounded by entries and by the approximate JSON size of the snapshots, oldest first.
const UNDO_TTL_MS = 10 * 60 * 1000;
const UNDO_PER_USER = 20;
const UNDO_TOTAL = 200;
const UNDO_BYTES_PER_USER = 8 * 1024 * 1024;
const UNDO_BYTES_TOTAL = 32 * 1024 * 1024;

function rememberUndo(ctx, previous, minRole = 'editor') {
    const store = ctx.undo;
    const now = ctx.now().getTime();
    const bytes = JSON.stringify(previous).length;
    if (bytes > UNDO_BYTES_PER_USER) return {};
    for (const [token, entry] of store) {
        if (entry.expires <= now) store.delete(token);
    }
    const mine = [...store].filter(([, entry]) => entry.userId === ctx.user.id);
    let mineBytes = mine.reduce((sum, [, entry]) => sum + (entry.bytes || 0), 0);
    while (mine.length && (mine.length >= UNDO_PER_USER || mineBytes + bytes > UNDO_BYTES_PER_USER)) {
        const [token, entry] = mine.shift();
        mineBytes -= entry.bytes || 0;
        store.delete(token);
    }
    let totalBytes = 0;
    for (const entry of store.values()) totalBytes += entry.bytes || 0;
    while (store.size && (store.size >= UNDO_TOTAL || totalBytes + bytes > UNDO_BYTES_TOTAL)) {
        const [token, entry] = store.entries().next().value;
        totalBytes -= entry.bytes || 0;
        store.delete(token);
    }
    const token = ctx.randomId();
    const expires = now + UNDO_TTL_MS;
    store.set(token, { userId: ctx.user.id, expires, generation: ctx.db.generation(), previous, bytes, minRole });
    return { undo_token: token, undo_expires_at: new Date(expires).toISOString() };
}

// POST /volumes/bulk: one change for up to 500 volumes in one transaction.
// { ids, set?, owners?: { add, remove }, read?: { user_id, read, read_at }, delete?: true } or { revert: undo_token }.
// With owners.add, price/purchase_date/condition of `set` describe that purchase (see applyOwnerOps).
// Answers with the changed ids, the unknown ones (not_found) and `undo_token`, which a later { revert } takes.
function bulk(ctx, { body }) {
    if (body.revert !== undefined) return revertBulk(ctx, body.revert);
    const ids = parseIdList(body.ids, MAX_BULK_IDS);
    if (ids.error) throw badRequest(msg('Ungültige Auswahl (1 bis {max_ids} Band-IDs)', { max_ids: MAX_BULK_IDS }), 'BULK_IDS');
    if (body.lend !== undefined) return bulkLend(ctx, ids.value, body);
    const set = parseBulkSet(body.set);
    if (set.error) throw badRequest(Object.prototype.hasOwnProperty.call(BULK_FIELD_ERRORS, set.error) ? BULK_FIELD_ERRORS[set.error] : msg('Unbekanntes Feld: {field}', { field: set.error }), 'BULK_FIELD', { field: set.error });
    const owners = parseOwnerOps(ctx, body.owners);
    const read = parseReadOp(ctx, body.read);
    const remove = body.delete === true || body.delete === 'true';
    const changes = Object.keys(set.value).length > 0 || owners || read;
    if (remove && changes) throw badRequest('Löschen lässt sich nicht mit anderen Änderungen verbinden');
    if (!remove && !changes) throw badRequest('Keine Änderung angegeben');
    if ('status' in set.value && owners) throw badRequest('Status und Besitzer bitte getrennt ändern');

    // own reading marks need viewer rights only, like POST /volumes/:id/read; everything else needs editor
    const readOnly = Boolean(read) && !owners && Object.keys(set.value).length === 0;
    const minRole = readOnly ? 'viewer' : 'editor';
    const select = ctx.db.prepare('SELECT v.*, m.shelf_id AS _shelf_id FROM volumes v JOIN mangas m ON m.id = v.manga_id WHERE v.id = ?');
    const allowed = new Set(access.accessibleShelfIds(ctx, minRole));
    // a volume of a shelf the caller may not change this way counts as unknown (404 rule)
    const selected = ids.value.map((id) => select.get(id)).filter((v) => v && allowed.has(v._shelf_id));
    const found = new Set(selected.map((v) => v.id));
    const missing = ids.value.filter((id) => !found.has(id));
    if (selected.length === 0) throw notFound('Band');
    // somebody else's marks only within shelves that person belongs to
    const others = new Set([...(owners ? [...owners.add, ...owners.remove] : []), ...(read ? [read.userId] : [])].filter((id) => id !== Number(ctx.user.id)));
    for (const shelf of new Set(selected.map((v) => v._shelf_id))) {
        for (const userId of others) if (!access.isMember(ctx.db, shelf, userId)) throw notFound('Benutzer');
    }
    const rows = selected.map(({ _shelf_id, ...v }) => v);

    const previous = [];
    const readSkipped = [];
    ctx.db.transaction(() => {
        for (const vol of rows) {
            if (remove) {
                // the trash keeps the row, owners and reads; the undo only remembers where
                previous.push({ id: vol.id, deleted: true, trash_id: moveVolumeToTrash(ctx, vol.id) });
                continue;
            }
            previous.push(bulkSnapshot(ctx, vol, { readUser: read?.userId, readOnly }));
            if (owners?.add.length) {
                const purchase = Object.fromEntries(OWNER_COLUMNS.filter((c) => c in set.value).map((c) => [c, set.value[c]]));
                const rest = Object.fromEntries(Object.entries(set.value).filter(([c]) => !(c in purchase)));
                applyBulkSet(ctx, vol, rest);
                applyOwnerOps(ctx, vol.id, owners, purchase);
            } else {
                applyBulkSet(ctx, vol, set.value);
                if (owners) applyOwnerOps(ctx, vol.id, owners);
            }
            if (read && !applyReadOp(ctx, vol.id, read)) readSkipped.push(vol.id);
            // reading marks are each person's own; a change of fields or owners is a change of the volume
            if (owners || Object.keys(set.value).length) touchVolumes(ctx, vol.id);
        }
    });

    const answer = { success: true, updated: rows.length, ids: rows.map((v) => v.id), not_found: missing, ...rememberUndo(ctx, previous, minRole) };
    if (remove) answer.deleted = true;
    if (readSkipped.length) answer.read_skipped = readSkipped;
    return { body: answer };
}

// the caller's first own copy of a volume that is not lent (the one the owner menu offers too)
const FREE_OWN_COPY = `SELECT id FROM volume_copies WHERE volume_id = ? AND owner_user_id = ?
    AND lent_to_user_id IS NULL AND lent_to_name IS NULL ORDER BY created_at, id LIMIT 1`;

/**
 * { ids, lend: { user_id } | { name } }: lends the caller's first free own copy of each volume to that person, from today
 * (readLending: the same rules as PUT /volumes/:id/copies/:copyId). Volumes without such a copy (somebody else's, or the
 * own one lent already) are left alone and listed in `lend_skipped`; `updated` counts the lent ones. The undo takes back
 * exactly these lendings, as long as the copy is still lent the same way. Not combined with other changes.
 */
function bulkLend(ctx, ids, body) {
    const others = ['set', 'owners', 'read'].filter((key) => body[key] !== undefined && body[key] !== null);
    if (others.length || body.delete === true || body.delete === 'true') throw badRequest('Verleihen lässt sich nicht mit anderen Änderungen verbinden');
    if (!body.lend || typeof body.lend !== 'object' || Array.isArray(body.lend)) throw badRequest('Ungültige Angabe zum Verleihen');
    const lending = readLending(ctx, body.lend, ctx.user.id);
    const select = ctx.db.prepare('SELECT v.id, m.shelf_id FROM volumes v JOIN mangas m ON m.id = v.manga_id WHERE v.id = ?');
    const allowed = new Set(access.accessibleShelfIds(ctx, 'editor'));
    const selected = ids.map((id) => select.get(id)).filter((v) => v && allowed.has(v.shelf_id));
    const found = new Set(selected.map((v) => v.id));
    const missing = ids.filter((id) => !found.has(id));
    if (selected.length === 0) throw notFound('Band');
    const freeCopy = ctx.db.prepare(FREE_OWN_COPY);
    const lend = ctx.db.prepare('UPDATE volume_copies SET lent_to_user_id = ?, lent_to_name = ?, lent_at = ? WHERE id = ?');
    const previous = [];
    const skipped = [];
    ctx.db.transaction(() => {
        for (const vol of selected) {
            const copy = freeCopy.get(vol.id, ctx.user.id);
            if (!copy) {
                skipped.push(vol.id);
                continue;
            }
            lend.run(lending.lent_to_user_id, lending.lent_to_name, lending.lent_at, copy.id);
            touchVolumes(ctx, vol.id);
            previous.push({ id: vol.id, lend_copy: copy.id, lending: { ...lending } });
        }
        if (previous.length) lendRecent.rememberLending(ctx, ctx.user.id, lending);
    });
    const lentIds = previous.map((p) => p.id);
    const answer = { success: true, updated: lentIds.length, ids: lentIds, not_found: missing, lend_skipped: skipped };
    return { body: previous.length ? { ...answer, ...rememberUndo(ctx, previous) } : answer };
}

/** The stored undo of this caller; a client-made snapshot is refused, an unknown, used or expired token is gone (410). */
function takeUndo(ctx, token) {
    if (typeof token !== 'string' || token.trim() === '' || token.length > 100) {
        throw badRequest('Ungültige Rückgängig-Daten (erwartet: undo_token der Sammelbearbeitung)', 'BULK_REVERT');
    }
    const found = ctx.undo.get(token);
    // a token of POST /shelves/undo (it has a kind) is no bulk edit, and stays for its own endpoint
    const entry = found && found.previous && found.previous.kind ? null : found;
    if (!entry || entry.expires <= ctx.now().getTime() || entry.generation !== ctx.db.generation()) {
        if (entry) ctx.undo.delete(token);
        throw new HttpError(410, 'Rückgängig ist nicht mehr möglich (abgelaufen oder schon ausgeführt)', 'BULK_UNDO_EXPIRED');
    }
    if (entry.userId !== ctx.user.id) throw forbidden('Nur wer die Sammelbearbeitung gemacht hat, kann sie rückgängig machen', 'BULK_UNDO_FORBIDDEN');
    return entry;
}

// the copies change without passing through "no copy", which would make the volume 'Fehlt' and drop its purchase date;
// `household: false` when owners were there and none may come back (the volume becomes 'Fehlt', as before copies)
function restoreOwners(ctx, volumeId, owners, { household = true } = {}) {
    setOwners(ctx.db, volumeId, owners, { household });
}

function restoreReads(ctx, volumeId, reads) {
    for (const r of reads) addRead(ctx.db, volumeId, r.user_id, r.read_at ?? undefined, { replace: true });
}

// { revert: undo_token } restores exactly what that bulk edit changed: fields, owner rows, reads, and deleted volumes
// (from their trash entry). Volumes gone meanwhile, without trash entry or now in a shelf the caller may no longer
// change are in not_found; a deleted volume whose type and number were taken again is a per-entry conflict, and the
// answer is 409 when nothing could be restored.
function revertBulk(ctx, token) {
    const { previous, minRole = 'editor' } = takeUndo(ctx, token);
    const current = ctx.db.prepare('SELECT * FROM volumes WHERE id = ?');
    const shelfOf = ctx.db.prepare('SELECT shelf_id FROM mangas WHERE id = ?');
    const allowed = new Set(access.accessibleShelfIds(ctx, minRole));
    // the series' shelf as it is now, null when the caller lost that right meanwhile (removed, demoted, series moved)
    const allowedShelf = (mangaId) => {
        const row = shelfOf.get(mangaId);
        return row && allowed.has(row.shelf_id) ? row.shelf_id : null;
    };
    const member = ctx.db.prepare('SELECT 1 FROM shelf_members WHERE shelf_id = ? AND user_id = ?');
    // marks come back for members of that shelf only (an account deleted meanwhile is a member of none)
    const members = (rows, shelfId) => (Array.isArray(rows) ? rows : []).filter((row) => member.get(shelfId, row.user_id));
    const putOwners = (volumeId, owners, shelfId, extras = [], household = []) => {
        const all = Array.isArray(owners) ? owners : [];
        const kept = members(all, shelfId);
        restoreOwners(ctx, volumeId, kept, { household: all.length === 0 });
        // the household's copy comes back as it was: its own price, date, condition and lending
        if (all.length === 0) restoreHouseholdCopies(ctx.db, volumeId, household);
        // further copies of a person (migration 56) come back with their first one
        restoreExtraCopies(ctx.db, (Array.isArray(extras) ? extras : []).filter((c) => c.volume_id === volumeId));
        if (kept.length < all.length) syncStatusWithOwners(ctx.db, volumeId);
    };
    const trashEntry = ctx.db.prepare("SELECT payload FROM trash WHERE id = ? AND kind = 'volume' AND ref_id = ?");
    // a deleted volume comes back from its trash entry; emptied or restored meanwhile means nothing to restore
    const trashedVolume = (snap) => {
        const entry = snap.trash_id ? trashEntry.get(snap.trash_id, snap.id) : null;
        if (!entry) return null;
        try {
            const payload = JSON.parse(entry.payload);
            return payload?.volume?.id === snap.id ? payload : null;
        } catch {
            return null;
        }
    };
    const volumeColumns = new Set(ctx.db.prepare('PRAGMA table_info(volumes)').all().map((c) => c.name));
    const userExists = ctx.db.prepare('SELECT 1 AS ok FROM users WHERE id = ?');
    volumeColumns.delete('number_sort');
    for (const column of RELINKED_COLUMNS.volumes) volumeColumns.delete(column);

    const restored = [];
    const conflicts = [];
    const missing = [];
    ctx.db.transaction(() => {
        // a deleted volume only comes back with an id the table really handed out
        const sequence = Number(ctx.db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'volumes'").get()?.seq ?? 0);
        for (const snap of previous) {
            // a scan list created it: it goes to the trash, with everything that was added to it meanwhile
            if (snap.created_series) {
                if (allowedShelf(snap.created_series) && moveMangaToTrash(ctx, snap.created_series)) restored.push(...snap.ids);
                else missing.push(...snap.ids);
                continue;
            }
            const stored = current.get(snap.id);
            if (snap.created) {
                if (stored && allowedShelf(stored.manga_id) && moveVolumeToTrash(ctx, snap.id)) restored.push(snap.id);
                else missing.push(snap.id);
                continue;
            }
            if (stored) {
                const shelfId = allowedShelf(stored.manga_id);
                if (!shelfId) {
                    missing.push(snap.id);
                    continue;
                }
                // a bulk lending: the copy comes back unless it changed meanwhile (given back, lent anew, gone)
                if (snap.lend_copy) {
                    const l = snap.lending || {};
                    const back = ctx.db.prepare(`UPDATE volume_copies SET lent_to_user_id = NULL, lent_to_name = NULL, lent_at = NULL
                        WHERE id = ? AND volume_id = ? AND lent_to_user_id IS ? AND lent_to_name IS ? AND lent_at IS ?`)
                        .run(snap.lend_copy, snap.id, l.lent_to_user_id ?? null, l.lent_to_name ?? null, l.lent_at ?? null).changes;
                    if (back) {
                        touchVolumes(ctx, snap.id);
                        restored.push(snap.id);
                    } else missing.push(snap.id);
                    continue;
                }
                // a deleted volume that is back already (trash restore) stays as it is
                if (!snap.deleted) {
                    if (!snap.read_only) {
                        const keys = REVERT_FIELDS.filter((k) => k in snap.volume && (snap.volume[k] ?? null) !== (stored[k] ?? null));
                        if (keys.length) {
                            ctx.db.prepare(`UPDATE volumes SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => snap.volume[k] ?? null), snap.id);
                            catalogWrite.commit(ctx, 'volume', stored);
                        }
                        putOwners(snap.id, snap.owners, shelfId, snap.extra_copies, snap.household);
                        // further copies a scan list added (setOwners leaves a person's further copies alone)
                        for (const copyId of snap.added_copies || []) {
                            ctx.db.prepare('DELETE FROM volume_copies WHERE id = ? AND volume_id = ?').run(copyId, snap.id);
                        }
                        touchVolumes(ctx, snap.id);
                    }
                    if (snap.read_user) {
                        removeRead(ctx.db, snap.id, snap.read_user);
                        restoreReads(ctx, snap.id, members(snap.reads, shelfId).filter((r) => r.user_id === snap.read_user));
                    }
                }
                restored.push(snap.id);
                continue;
            }
            const trashed = snap.deleted ? trashedVolume(snap) : null;
            const row = trashed?.volume;
            const shelfId = row && snap.id <= sequence ? allowedShelf(row.manga_id) : null;
            if (!shelfId) {
                missing.push(snap.id);
                continue;
            }
            const type = row.type || 'volume';
            const duplicate = findDuplicate(ctx, row.manga_id, row.volume_number, type);
            if (duplicate) {
                const err = duplicateError(type, row.volume_number, duplicate);
                conflicts.push({ id: snap.id, status: 409, code: err.code, error: err.message, msg: err.extra.msg, params: err.extra.params, existing_id: duplicate.id });
                continue;
            }
            const columns = Object.keys(row).filter((k) => volumeColumns.has(k));
            // "Zuletzt geändert von" may name an account deleted meanwhile
            const value = (k) => (k === 'updated_by' && row[k] && !userExists.get(row[k]) ? null : row[k]);
            ctx.db.prepare(`INSERT INTO volumes (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...columns.map(value));
            putOwners(snap.id, trashed.owners, shelfId, trashed.extra_copies, trashed.household);
            restoreReads(ctx, snap.id, members(trashed.reads, shelfId));
            forgetTrashedVolume(ctx, snap.id);
            restored.push(snap.id);
        }
    });
    ctx.undo.delete(token);

    const answer = { success: restored.length > 0, restored, conflicts, not_found: missing };
    if (restored.length === 0 && conflicts.length > 0) return { status: 409, body: { ...answer, error: conflicts[0].error, code: 'VOLUME_DUPLICATE', msg: conflicts[0].msg, params: conflicts[0].params } };
    return { body: answer };
}

module.exports = {
    create, createBatch, update, setBuyChoice, catalogReset, remove, bulk, rememberUndo, undoSnapshot, parseStatus, parseType, findDuplicate, duplicateError, FIELD_ERRORS, TYPE_ERROR, DATE_ERROR, MAX_BULK_IDS, UNDO_TTL_MS, UNDO_PER_USER,
    UNDO_BYTES_PER_USER, UNDO_BYTES_TOTAL
};
