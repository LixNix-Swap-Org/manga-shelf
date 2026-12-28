// ISBN lookup: book metadata from DNB / K10plus / Google Books (ctx.http.fetchText) and the match against the user's
// collection.
const { normalizePublisher } = require('./lib/publishers');
const { normalizeIsbn, isbnLanguage } = require('./lib/isbn');
const { normalizeLanguage, DEFAULT_LANGUAGE } = require('./lib/language');
const { titleKey } = require('./mangaPassion/classify');
const { credentialsOf } = require('./sources/credentials');
const { inShelves } = require('./lib/access');
const { describeBook, volumeInBox, seriesNameIn, namesOf, boxKey } = require('./lib/bookEdition');
const { isNovelTitle, withoutNovelMarker, marcBookFormat, googleBookFormat } = require('./lib/bookFormat');

const log = (ctx) => ctx.log.child('isbn-lookup');

// MARC 21 wraps a leading article that is ignored when sorting in two control characters ("Der Herr"): DNB does this
// for "Der", "Die", "Das", "The", "A" ... They must never reach a title, a comparison or the screen.
const stripMarcControls = (text) => text.normalize('NFC').replace(/[-]/g, '');

const XML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const HTML_ENTITIES = {
    ...XML_ENTITIES, nbsp: ' ', mdash: '—', ndash: '–', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
    laquo: '«', raquo: '»', bdquo: '„', sbquo: '‚', middot: '·', bull: '•', times: '×', copy: '©', reg: '®', trade: '™'
};

// one pass only, so "&amp;lt;" becomes "&lt;" and not "<"; unknown named entities stay as they are
function decodeEntities(text, named) {
    return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
        if (e[0] === '#') {
            const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
            return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : m;
        }
        const lower = e.toLowerCase();
        return Object.prototype.hasOwnProperty.call(named, lower) ? named[lower] : m;
    });
}
const decodeXmlEntities = (text) => decodeEntities(text, XML_ENTITIES);
const decodeHtmlEntities = (text) => decodeEntities(text, HTML_ENTITIES);

/** "05" -> "5", "05.5" -> "5.5"; "0", "0.5" and anything not purely numeric stay as they are. */
function normalizeVolumeNumber(value) {
    if (value === undefined || value === null) return value;
    const s = String(value).trim();
    return /^\d+(\.\d+)?$/.test(s) ? s.replace(/^0+(?=\d)/, '') : s;
}

const numberIn = (text) => {
    const m = text ? text.match(/\d+(\.\d+)?/) : null;
    return m ? normalizeVolumeNumber(m[0]) : null;
};

function parsePages(raw) {
    if (!raw) return null;
    const counted = raw.match(/(\d+)\]?\s*(?:ungez(?:ählte|\.)?\s*)?(?:S\.|Seiten|p\.|pages)/i);
    if (counted) return parseInt(counted[1], 10);
    // "1 Online-Ressource", "1 Band (unpaginiert)": a count of units, not of pages
    const first = raw.match(/(\d+)\s*([^\s\d(]*)/);
    if (!first || /^(online|b[aä]nd|bd\b|bd\.)/i.test(first[2])) return null;
    return parseInt(first[1], 10);
}

function parseYear(raw) {
    if (!raw) return null;
    const m = raw.replace(/[[\]?]/g, '').match(/(?:1[5-9]|20)\d{2}/);
    return m ? parseInt(m[0], 10) : null;
}

/** "EUR 9,99", "kart. : DM 9.95, EUR 5.09", "7,00 EUR", "EUR 1.234,56" -> number; "EUR 6.20 (AT), EUR 5.95 (DE)" -> the German one. */
function parseEuroPrice(raw) {
    if (!raw) return null;
    const m = raw.match(/EUR\s*(\d[\d.,]*)\s*\(DE\)/i) || raw.match(/EUR\s*(\d[\d.,]*)/i) || raw.match(/(\d[\d.,]*)\s*(?:EUR|€)/i);
    if (!m) return null;
    let n = m[1].replace(/[.,]+$/, '');
    if (n.includes(',') && n.includes('.')) {
        const decimal = n.lastIndexOf(',') > n.lastIndexOf('.') ? ',' : '.';
        n = n.split(decimal === ',' ? '.' : ',').join('').replace(',', '.');
    } else {
        n = n.replace(',', '.');
    }
    const value = parseFloat(n);
    return Number.isFinite(value) ? value : null;
}

/** Open Library answers an unknown ISBN with a 1x1 placeholder unless `default=false` is set; with it a missing cover 404s. */
const openLibraryCover = (cleanIsbn) => `https://covers.openlibrary.org/b/isbn/${cleanIsbn}-L.jpg?default=false`;

const isbnIn = (text) => {
    const m = text ? text.match(/\d[\d-]{8,15}[\dXx]/) : null;
    return m ? normalizeIsbn(m[0].replace(/-/g, '')) : null;
};

const isbnFields = (record) => (record.match(/<datafield[^>]*tag="020"[^>]*>[\s\S]*?<\/datafield>/g) || []).map((f) => ({
    isbn: isbnIn((f.match(/code="[a9]"[^>]*>([^<]+)</) || [])[1]), box: /in Behältnis|Schuber/i.test(f.normalize('NFC'))
}));

const namesIsbn = (record, cleanIsbn) => isbnFields(record).some((f) => f.isbn && f.isbn === normalizeIsbn(cleanIsbn));

/**
 * Whether a record is about a box and only names the scanned volume as a part of it: the DNB lists "One Piece Sammelschuber
 * 10: Wa No Kuni - 100" under the ISBN of the box and under the one of the plain volume 100.
 */
function isPartOfBox(record, cleanIsbn) {
    const fields = isbnFields(record);
    const wanted = normalizeIsbn(cleanIsbn);
    return fields.some((f) => f.isbn === wanted && !f.box) && fields.some((f) => f.isbn && f.isbn !== wanted && f.box);
}

/**
 * Book data from a MARC21-XML answer. Only one record is read (a search can return several, e.g. paperback and e-book,
 * and mixing their fields would give a Frankenstein book): of those about the scanned book itself the one that knows its
 * number and price, because the DNB often lists a bare entry ("Haikyu!!", "Bd.45.2024") before the full one. XML entities
 * are decoded ("&amp;" -> "&").
 */
function parseMarc21Xml(xml, cleanIsbn, sourceName) {
    if (!xml || !xml.includes('<recordData>') && !xml.includes('<record>') && !/<record\b/.test(xml)) return null;
    const records = xml.match(/<record\b[^>]*>[\s\S]*?<\/record>/g) || [xml];
    const own = records.filter((r) => !isPartOfBox(r, cleanIsbn));
    if (!own.length) return parseRecord(records[0], cleanIsbn, sourceName, { partOfBox: true });

    // a later record counts only when it names the scanned ISBN itself
    const books = own.filter((r, i) => i === 0 || namesIsbn(r, cleanIsbn)).map((r) => parseRecord(r, cleanIsbn, sourceName)).filter(Boolean);
    const completeness = (b) => (b.volume_number_known ? 2 : 0) + (b.price !== null ? 1 : 0);
    const book = books.reduce((best, b) => (completeness(b) > completeness(best) ? b : best), books[0]);
    if (!book) return null;
    // one ISBN for volumes 1 and 2 (a double pack, two volumes in one book): the person says what it is
    const numbers = new Set(books.filter((b) => b.volume_type === 'volume' && b.volume_number_known).map((b) => b.volume_number));
    return book.volume_type === 'volume' && numbers.size > 1 ? { ...book, volume_number: '1', volume_number_known: false } : book;
}

/** The book of one MARC21 record; `partOfBox`: it is about a box and only names the scanned volume as a part of it. */
function parseRecord(record, cleanIsbn, sourceName, { partOfBox = false } = {}) {
    const getField = (tag, code) => {
        const fieldRegex = new RegExp(`<datafield[^>]*tag="${tag}"[^>]*>[\\s\\S]*?<\\/datafield>`, 'g');
        const matches = record.match(fieldRegex) || [];
        for (const f of matches) {
            const subRegex = new RegExp(`<subfield[^>]*code="${code}"[^>]*>([^<]+)<\\/subfield>`);
            const subMatch = f.match(subRegex);
            if (subMatch) return stripMarcControls(decodeXmlEntities(subMatch[1])).trim();
        }
        return null;
    };

    // Series and volume number live in 800/830/490 ("One piece", 60) while 245$a is the volume's own title ("Mein kleiner Bruder!")
    const fieldsOf = (tag) => record.match(new RegExp(`<datafield[^>]*tag="${tag}"[^>]*>[\\s\\S]*?<\\/datafield>`, 'g')) || [];
    const subOf = (fieldXml, code) => {
        const m = fieldXml.match(new RegExp(`<subfield[^>]*code="${code}"[^>]*>([^<]+)<\\/subfield>`));
        return m ? stripMarcControls(decodeXmlEntities(m[1])).trim() : null;
    };
    const allOf = (tag, code) => fieldsOf(tag).flatMap((f) => [...f.matchAll(new RegExp(`<subfield[^>]*code="${code}"[^>]*>([^<]+)<\\/subfield>`, 'g'))]
        .map((m) => stripMarcControls(decodeXmlEntities(m[1])).trim()));
    const seriesFields = (tag, nameCode) => fieldsOf(tag)
        .map(f => ({ name: subOf(f, nameCode), number: numberIn(subOf(f, 'v')) }))
        .filter(c => c.name);
    const series800 = seriesFields('800', 't');
    // DNB lists story arcs ("Marine Ford") and genres ("Action") without a number next to the numbered main series:
    // the series and its number always come from the same numbered field; an unnumbered 800 is only the last resort
    const chosenSeries = [...series800, ...seriesFields('830', 'a'), ...seriesFields('490', 'a')].find(c => c.number)
        || series800[0] || null;
    const series = chosenSeries ? chosenSeries.name.replace(/\s*[/:;,.]\s*$/, '') : null;
    const seriesNumberOnly = chosenSeries ? chosenSeries.number : null;

    let title = getField('245', 'a');
    if (title) title = title.replace(/\s*[/:]\s*$/, '').trim();

    // the structured series number (800/830/490 $v) wins; 245$n is free text ("Band 12.", "2021,16" = year, volume; "Bd.45.2024" = volume, year)
    let volumeNumber = seriesNumberOnly;
    if (!volumeNumber) {
        const raw = getField('245', 'n');
        if (raw) {
            const yearAndNumber = raw.match(/^\s*(?:19|20)\d{2}\s*[,;.]\s*(\d+(?:\.\d+)?)/);
            volumeNumber = yearAndNumber ? normalizeVolumeNumber(yearAndNumber[1]) : numberIn(raw.replace(/(\d)\.(?:19|20)\d{2}\s*$/, '$1'));
        }
    }

    const subtitle = getField('245', 'p');
    let author = getField('100', 'a');
    if (author) {
        const parts = author.split(',').map(s => s.trim());
        if (parts.length === 2) author = `${parts[1]} ${parts[0]}`;
    }

    let publisher = getField('264', 'b') || getField('260', 'b');
    if (publisher) publisher = normalizePublisher(publisher.replace(/\s*;\s*$/, '').trim());

    const releaseYear = parseYear(getField('264', 'c') || getField('260', 'c'));
    const pages = parsePages(getField('300', 'a'));
    const price = priceForIsbn(fieldsOf('020').map(f => ({
        isbn: subOf(f, 'a') || subOf(f, '9'),
        text: [subOf(f, 'c'), subOf(f, 'q')].filter(Boolean).join(' ')
    })), cleanIsbn);

    if (!title) return null;
    const described = (partOfBox && volumeInBox(title))
        || describeBook({ title, subtitle: getField('245', 'b'), statement: getField('250', 'a'), series, volumeNumber });
    const scanned = fieldsOf('020').find(f => isbnIn(subOf(f, 'a') || subOf(f, '9')) === normalizeIsbn(cleanIsbn));
    const boxed = scanned && described.volume_type !== 'schuber' ? boxOfIsbn({
        note: subOf(scanned, 'q'), text: subOf(scanned, 'c') || '', extent: getField('300', 'a'),
        title, series: described.series || title, number: volumeNumber
    }) : null;
    const entry = boxed || described;
    return {
        title,
        ...volumeFields(entry),
        series: entry.series,
        subtitle,
        author,
        publisher,
        release_year: releaseYear,
        // the record may describe one volume of the box
        pages: boxed ? null : pages,
        price,
        format: marcBookFormat(allOf),
        source: sourceName,
        cover_url: openLibraryCover(cleanIsbn)
    };
}

// "1" is only a placeholder for display; volume_number_known tells whether the catalogue said so
const volumeFields = (entry) => ({
    volume_number: entry.volume_number || '1',
    volume_number_known: Boolean(entry.volume_number),
    volume_type: entry.volume_type,
    ...(entry.edition ? { edition: entry.edition } : {})
});

/**
 * The price of the scanned book: a record often lists a box set or the other binding in a second 020, so the field
 * whose ISBN is the scanned one wins; a field without an ISBN is used only when no field names this ISBN.
 */
function priceForIsbn(fields, cleanIsbn) {
    const wanted = normalizeIsbn(cleanIsbn);
    const priced = fields.map(f => ({ ...f, key: isbnIn(f.isbn), price: parseEuroPrice(f.text) })).filter(f => f.price !== null);
    const own = priced.find(f => f.key && f.key === wanted);
    if (own) return own.price;
    const generic = priced.find(f => !f.key && !/B[aä]nde|Behältnis|Schuber/i.test(f.text));
    return generic ? generic.price : null;
}

/**
 * The box a scanned ISBN stands for when the title does not say so: the DNB notes it at the ISBN ("Bände 16-20", "Box",
 * "Gesamtwerk") or in the extent ("Marine Ford", 8 Bände). null: a book of its own, also one that comes with a box.
 */
function boxOfIsbn({ note, text, extent, title, series, number }) {
    if (!/Behältnis|Schuber/i.test(text)) return null;
    const range = /^Bände\s+(\d+)\s*[-–]\s*(\d+)/i.exec(note || '');
    const box = (value, edition = null) => ({ volume_type: 'schuber', volume_number: value, series, edition });
    if (range) return box(`${Number(range[1])}-${Number(range[2])}`);
    if (/^(?:Box|Gesamtwerk)$/i.test(note || '')) return box('Schuber');
    if (!(parseInt(/^(\d+)\s+Bände/i.exec(extent || '')?.[1], 10) > 1)) return null;
    return box(number || 'Schuber', series && title !== series ? `${title.replace(/^Episode of /i, '')} Sammelschuber` : null);
}

const GOOGLE_BOOKS_SOURCE = 'Google Books';
const EXPLICIT_VOLUME = /(?:^|[\s,.:(-])(?:Band|Bd\.?|Vol\.?|Volume)\s*(\d+(?:\.\d+)?)\b/i;

/** Volume number of a Google Books entry: "Band 3" / "Vol. 3" in title or subtitle, the series number, a trailing number. */
function googleVolumeNumber(vi) {
    for (const text of [vi.title, vi.subtitle]) {
        const m = (text || '').match(EXPLICIT_VOLUME);
        if (m) return normalizeVolumeNumber(m[1]);
    }
    const display = String(vi.seriesInfo?.bookDisplayNumber ?? '').trim();
    if (/^\d+(\.\d+)?$/.test(display)) return normalizeVolumeNumber(display);
    const trailing = (vi.title || '').match(/\S\s+(\d+)$/);
    return trailing ? normalizeVolumeNumber(trailing[1]) : null;
}

function bookFromGoogleBooks(gbData, cleanIsbn) {
    if (!gbData.items || gbData.items.length === 0) return null;
    const vi = gbData.items[0].volumeInfo || {};
    const name = seriesNameIn(vi.title);
    const entry = describeBook({ title: vi.title || '', subtitle: vi.subtitle || null, volumeNumber: googleVolumeNumber(vi) });

    let year = null;
    if (vi.publishedDate) {
        const yMatch = vi.publishedDate.match(/\d{4}/);
        if (yMatch) year = parseInt(yMatch[0], 10);
    }

    return {
        title: vi.title || 'Unbekannter Titel',
        ...volumeFields(entry),
        series: name && name !== vi.title ? name : null,
        subtitle: vi.subtitle || null,
        author: vi.authors && vi.authors.length > 0 ? vi.authors.join(', ') : null,
        publisher: vi.publisher ? normalizePublisher(vi.publisher) : null,
        release_year: year,
        pages: vi.pageCount || null,
        price: null,
        format: googleBookFormat(vi),
        source: GOOGLE_BOOKS_SOURCE,
        cover_url: vi.imageLinks?.thumbnail ? vi.imageLinks.thumbnail.replace('http://', 'https://') : openLibraryCover(cleanIsbn)
    };
}

/**
 * DNB and K10plus together (DNB's book wins), Google Books only after both: book | null. `onSettled({ complete, answered })`
 * says whether every asked catalogue answered without error or timeout, and whether any did (false: all of them failed,
 * so "not found" is not known). `fetchText` is injectable for tests.
 */
async function lookupBookByIsbn(ctx, cleanIsbn, { fetchText = ctx.http.fetchText, onSettled = () => {} } = {}) {
    const isbn = encodeURIComponent(cleanIsbn);
    let complete = true;
    let answered = false;
    const catalogue = (url, source, label) => Promise.resolve()
        .then(() => fetchText(url, 6000))
        .then((xml) => { answered = true; return parseMarc21Xml(xml, cleanIsbn, source); })
        .catch((err) => {
            complete = false;
            log(ctx).warn(`${label} request failed or timed out:`, err && err.message);
            return null;
        });
    const settle = (book) => {
        onSettled({ complete: Boolean(book) || complete, answered: Boolean(book) || answered });
        return book;
    };

    const dnb = catalogue(`https://services.dnb.de/sru/dnb?version=1.1&operation=searchRetrieve&query=isbn%3D${isbn}&recordSchema=MARC21-xml&maximumRecords=5`,
        'DNB (Deutsche Nationalbibliothek)', 'DNB');
    const k10plus = catalogue(`https://sru.k10plus.de/opac-de-627?version=1.1&operation=searchRetrieve&recordSchema=marcxml&maximumRecords=5&query=pica.isb%3D${isbn}`,
        'K10plus (Gemeinsamer Bibliotheksverbund)', 'K10plus');
    const fromDnb = await dnb;
    if (fromDnb) return settle(fromDnb);
    const fromK10plus = await k10plus;
    if (fromK10plus) return settle(fromK10plus);

    try {
        const data = JSON.parse(await fetchGoogleBooks(ctx, fetchText, isbn));
        answered = true;
        const book = bookFromGoogleBooks(data, cleanIsbn);
        if (book) return settle(book);
    } catch (err) {
        complete = false;
        log(ctx).warn('Google Books request failed:', err.message);
    }
    return settle(null);
}

async function googleBooksKey(ctx) {
    try {
        const key = await credentialsOf(ctx).instance('google_books');
        return key && typeof key.secret === 'string' && key.secret ? key.secret : null;
    } catch (err) {
        log(ctx).warn('Google Books key unreadable:', err.message);
        return null;
    }
}

const httpStatusOf = (err) => Number(err && err.status) || Number((/^HTTP (\d{3})\b/.exec(err && err.message) || [])[1]) || 0;

/** The key never reaches a log line, even when a host puts the URL into its error message. */
function withoutKey(err, key) {
    if (err && typeof err.message === 'string') {
        for (const form of [encodeURIComponent(key), key]) err.message = err.message.split(form).join('***');
    }
    return err;
}

/** Tells the credential provider about the instance key's outcome; a provider failure never breaks the lookup. */
async function reportKey(ctx, ok, message) {
    try {
        const creds = credentialsOf(ctx);
        if (ok) await creds.used(null, 'google_books', true);
        else await creds.failed(null, 'google_books', message);
    } catch (err) {
        log(ctx).warn('Google Books key state not saved:', err && err.message);
    }
}

const KEY_INVALID_REASONS = new Set(['keyinvalid', 'api_key_invalid']);
const KEY_QUOTA_REASONS = new Set(['dailylimitexceeded', 'userratelimitexceeded', 'ratelimitexceeded', 'quotaexceeded', 'rate_limit_exceeded', 'resource_exhausted']);

/**
 * What a refused keyed request says about the key: 'invalid' (switch it off), 'quota' (skip it for the day) or 'other'.
 * Google's error body (passed as err.body) decides; without it a 400 means an invalid key, 403/429 a quota or rate limit.
 */
function googleKeyVerdict(status, body) {
    let error = null;
    try { error = body ? JSON.parse(body).error : null; } catch (e) { /* not JSON */ }
    if (!error || typeof error !== 'object') return status === 400 ? 'invalid' : 'quota';
    const reasons = [...(Array.isArray(error.errors) ? error.errors : []), ...(Array.isArray(error.details) ? error.details : [])]
        .map(e => String((e && e.reason) || '').toLowerCase());
    if (typeof error.status === 'string') reasons.push(error.status.toLowerCase());
    if (reasons.some(r => KEY_INVALID_REASONS.has(r)) || /api key not valid/i.test(String(error.message || ''))) return 'invalid';
    if (reasons.some(r => KEY_QUOTA_REASONS.has(r)) || status === 429) return 'quota';
    return 'other';
}

// instance keys over quota until the next Pacific midnight, when Google resets the daily quota (process memory only)
const skippedKeys = new Map();

function nextPacificMidnight(now) {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Los_Angeles', hourCycle: 'h23', hour: 'numeric', minute: 'numeric', second: 'numeric'
    }).formatToParts(now).map(p => [p.type, Number(p.value)]));
    const elapsed = ((parts.hour * 60 + parts.minute) * 60 + parts.second) * 1000 + now.getMilliseconds();
    return now.getTime() - elapsed + 24 * 60 * 60 * 1000;
}

function keySkipped(ctx, key) {
    const until = skippedKeys.get(key);
    if (until === undefined) return false;
    if (ctx.now().getTime() < until) return true;
    skippedKeys.delete(key);
    return false;
}

/**
 * With the instance key when one is set. A refused key gets one retry without it: an invalid key is marked as failed
 * (last_error, so it is not sent again), a key over its quota or rate limit is skipped until Google's daily reset.
 */
async function fetchGoogleBooks(ctx, fetchText, isbn) {
    const url = `https://www.googleapis.com/books/v1/volumes?q=isbn:${isbn}`;
    const key = await googleBooksKey(ctx);
    if (!key || keySkipped(ctx, key)) return fetchText(url, 6000);
    let text;
    try {
        text = await fetchText(`${url}&key=${encodeURIComponent(key)}`, 6000);
    } catch (err) {
        const status = httpStatusOf(err);
        if (status !== 400 && status !== 403 && status !== 429) throw withoutKey(err, key);
        const verdict = googleKeyVerdict(status, typeof err.body === 'string' ? err.body : null);
        if (verdict === 'invalid') {
            log(ctx).warn(`Google Books refused the instance key (HTTP ${status}); it is switched off, retrying without it`);
            await reportKey(ctx, false, `Google Books lehnt den Schlüssel ab (HTTP ${status})`);
        } else if (verdict === 'quota') {
            log(ctx).warn(`Google Books: the instance key is over its quota or rate limit (HTTP ${status}); skipped until the daily reset`);
            skippedKeys.set(key, nextPacificMidnight(ctx.now()));
        } else {
            log(ctx).warn(`Google Books answered HTTP ${status} to the keyed request; retrying without the key`);
        }
        return fetchText(url, 6000);
    }
    await reportKey(ctx, true);
    return text;
}

// How well a catalogue title (or series name) fits a series (0 - 100): 100 = same words, otherwise the shorter title
// (at least 4 letters) must appear in the longer on word boundaries, weighted by coverage; weaker fallback: all
// (at least two) words of the shorter appear in the longer. "Berserk" fits "Berserk Deluxe", "One" not "One Piece".
function titleMatchScore(bookTitles, manga) {
    let best = 0;
    for (const bookTitle of [].concat(bookTitles)) {
        const book = titleKey(bookTitle);
        if (!book) continue;
        for (const raw of [manga.title, manga.alt_title]) {
            const key = titleKey(raw);
            if (!key) continue;
            if (key === book) return 100;
            const [short, long] = key.length <= book.length ? [key, book] : [book, key];
            if (short.length >= 4 && (` ${long} `).includes(` ${short} `)) {
                best = Math.max(best, Math.round(80 * short.length / long.length));
            } else {
                // own short names ("Behemoth Kätzchen" for a long German title): at least two words, all of them in the title
                const shortWords = short.split(' ').filter(w => w.length >= 4);
                const longWords = new Set(long.split(' '));
                if (shortWords.length >= 2 && shortWords.length === short.split(' ').length && shortWords.every(w => longWords.has(w))) {
                    best = Math.max(best, Math.round(50 * short.length / long.length));
                }
            }
        }
    }
    return best;
}

/**
 * Which kind of exact hit a series is (higher = closer): the book title is the series title (4), the catalogue series is
 * the series title (3), the book title (2) or the catalogue series (1) is its alternative title, no exact hit (0).
 */
function exactMatchRank(book, manga) {
    const bookTitles = book.titles.map(titleKey);
    const bookSeries = titleKey(book.series);
    const title = titleKey(manga.title);
    const alt = titleKey(manga.alt_title);
    if (title && bookTitles.includes(title)) return 4;
    if (title && title === bookSeries) return 3;
    if (alt && bookTitles.includes(alt)) return 2;
    if (alt && alt === bookSeries) return 1;
    return 0;
}

const MIN_LEAD = 15;
// how many series with a partly fitting name are looked at ("One Piece", "One Piece Party", "One Piece Episode A" ...)
const MAX_PARTIAL = 8;
const VOLUME_COLUMNS = 'id, manga_id, volume_number, status, isbn, price, publisher, pages, release_year';
const VOLUME_COLUMNS_V = VOLUME_COLUMNS.split(', ').map(c => `v.${c}`).join(', ');

/**
 * Whether a series is an edition in another language than the book (`language` of its ISBN, null: unknown). The ISBNs of
 * its volumes say more than its own language: one like the book's makes it the same edition, and a series that stands at
 * the default language, which may only never have been changed, needs a volume that proves it.
 */
function inOtherLanguage(db, { manga, language: seriesLanguage }, language) {
    const own = normalizeLanguage(seriesLanguage);
    if (!language || own === language) return false;
    const printed = new Set(db.prepare("SELECT isbn FROM volumes WHERE manga_id = ? AND isbn LIKE '978%'").all(manga.id).map(v => isbnLanguage(v.isbn)));
    return !printed.has(language) && (own !== DEFAULT_LANGUAGE || printed.has(own));
}

// Finds the series / volume of the collection a book belongs to: the same ISBN on a stored volume (certain), else the
// best clearly standing-out title match (exact hits ranked own title, alt title, publisher; a tie gives candidates) among
// the series in the language of the ISBN (inOtherLanguage: the German Naruto is no volume of the Japanese one),
// then the volume by number, only when the catalogue really knew it. Returns { manga, volume, reason, candidates,
// number_in_title }; number_in_title = the number is part of the series name ("Eyeshield 21"), so the volume is unknown.
//
// A light novel and the manga of the same title are two series: with a book.format the series of the other kind are left
// out. What a series is says its title or `seriesFormat(id)` ('novel', 'comic', null: unknown). A novel is never put into a
// series of unknown kind unasked: that one becomes a candidate and is listed in `unsure`. `novel_beside` = a novel next to
// such a series that needs a name of its own; a single novel with a title of its own ("Lycoris Recoil: Ganz normale Tage") has one.
//
// A name that only partly fits ("Blue Lock – Episode Nagi" and "Blue Lock") is no match either: these series become
// candidates and are listed in `partial`. `placed` ({ same, other }: sets of series ids, core/bookSeries.js) says which
// of them the book does belong to, and which it does not.
const NOT_PLACED = { same: new Set(), other: new Set() };

/** The stored volume a book is: the same type, and its number ("05" = "5", "Schuber 26-30" = "26-30"). */
function volumeOfBook(db, mangaId, book) {
    const type = book.volume_type || 'volume';
    const keyOf = type === 'schuber' ? boxKey : (value) => String(normalizeVolumeNumber(value ?? '')).toLowerCase();
    const wanted = keyOf(book.volume_number);
    const rows = db.prepare(`SELECT id, volume_number, notes FROM volumes WHERE manga_id = ? AND type = ? ORDER BY id`).all(mangaId, type)
        .filter(row => keyOf(row.volume_number) === wanted);
    const row = rows.find(r => book.edition && titleKey(r.notes) === titleKey(book.edition)) || rows[0];
    return row ? db.prepare(`SELECT ${VOLUME_COLUMNS} FROM volumes WHERE id = ?`).get(row.id) : null;
}

function matchCollection(db, book, isbn13, shelfIds = null, { seriesFormat = () => null, placed = NOT_PLACED } = {}) {
    // shelfIds limits the match to these shelves (null: the whole database)
    const scope = shelfIds ? inShelves('m.shelf_id', shelfIds) : { sql: '1', params: [] };
    const byIsbn = isbn13 ? db.prepare(`SELECT ${VOLUME_COLUMNS_V} FROM volumes v JOIN mangas m ON m.id = v.manga_id WHERE v.isbn = ? AND ${scope.sql} ORDER BY CASE WHEN v.status = 'Vorhanden' THEN 1 ELSE 0 END, v.id LIMIT 1`).get(isbn13, ...scope.params) : null;
    if (byIsbn) {
        const manga = db.prepare('SELECT id, title, alt_title, publisher, cover_image, currency FROM mangas WHERE id = ?').get(byIsbn.manga_id);
        return { manga: manga || null, volume: byIsbn, reason: 'isbn', candidates: [], number_in_title: false, unsure: [], partial: [], novel_beside: false };
    }

    const isNovel = book.format === 'novel';
    const plain = isNovel ? withoutNovelMarker : (title) => title;
    const names = namesOf(book).map(plain);
    const plainBook = { titles: names.filter(name => name !== plain(book.series) || name === plain(book.title)), series: plain(book.series) };
    const kindOf = (m) => ([m.title, m.alt_title].some(isNovelTitle) ? 'novel' : seriesFormat(m.id));
    const bookPublisher = normalizePublisher(book.publisher);
    const bookLanguage = isbnLanguage(isbn13);
    const byTitle = db.prepare(`SELECT m.id, m.title, m.alt_title, m.publisher, m.cover_image, m.currency, m.catalog_series_id, m.language FROM mangas m WHERE ${scope.sql} ORDER BY m.id`).all(...scope.params)
        .map(({ catalog_series_id: catalogId, language, ...m }) => {
            const plainSeries = { title: plain(m.title), alt_title: plain(m.alt_title) };
            return {
                manga: m,
                language,
                catalogId: catalogId ?? null,
                score: placed.same.has(m.id) ? 101 : titleMatchScore(names, plainSeries),
                rank: exactMatchRank(plainBook, plainSeries),
                samePublisher: bookPublisher && normalizePublisher(m.publisher) === bookPublisher ? 1 : 0
            };
        })
        .filter(s => s.score > 0 && !placed.other.has(s.manga.id) && !inOtherLanguage(db, s, bookLanguage))
        .map(s => ({ ...s, kind: book.format ? kindOf(s.manga) : null }));
    const sameKind = byTitle.filter(s => !book.format || !s.kind || s.kind === book.format);
    const bestNovel = Math.max(0, ...sameKind.filter(s => s.kind === 'novel').map(s => s.score));
    const allScored = sameKind.filter(s => !isNovel || s.kind || s.score > bestNovel)
        .sort((a, b) => b.score - a.score || b.rank - a.rank || b.samePublisher - a.samePublisher);
    const seenEditions = new Set();
    const scored = allScored.filter(s => {
        if (s.catalogId === null) return true;
        if (seenEditions.has(s.catalogId)) return false;
        seenEditions.add(s.catalogId);
        return true;
    });
    const [top, second] = scored;
    const unclear = top && second && (top.score < 100
        ? top.score - second.score < MIN_LEAD
        : second.score === top.score && second.rank === top.rank && second.samePublisher === top.samePublisher);
    const unsure = isNovel && top && !top.kind;
    const partial = top && top.score < 100 ? scored.filter(s => s.score < 100).slice(0, MAX_PARTIAL).map(s => s.manga.id) : [];
    if (!top || unclear || unsure || partial.length) {
        return {
            manga: null, volume: null, reason: null, candidates: scored.slice(0, 3).map(s => s.manga), number_in_title: false,
            unsure: isNovel ? scored.filter(s => !s.kind).map(s => s.manga.id) : [],
            partial,
            novel_beside: isNovel && (Boolean(unsure) || (!top && byTitle.length > 0))
                && (book.volume_number_known || byTitle.some(s => s.score >= 100))
        };
    }

    const numberInTitle = book.source === GOOGLE_BOOKS_SOURCE && book.volume_number_known &&
        [top.manga.title, top.manga.alt_title].some(t => {
            const key = titleKey(t);
            return key && key === titleKey(book.title) && normalizeVolumeNumber(key.split(' ').pop()) === normalizeVolumeNumber(book.volume_number);
        });

    let matchedManga = top.manga;
    let volume = null;
    if (book.volume_number_known && !numberInTitle) {
        const sameEdition = top.catalogId !== null
            ? allScored.filter(s => s.catalogId === top.catalogId).map(s => s.manga)
            : [top.manga];
        const matches = [];
        for (const m of sameEdition) {
            const v = volumeOfBook(db, m.id, book);
            if (v) matches.push({ manga: m, volume: v });
        }
        const picked = matches.find(x => x.volume.status !== 'Vorhanden') || matches[0];
        if (picked) {
            matchedManga = picked.manga;
            volume = picked.volume;
        }
    }
    return { manga: matchedManga, volume, reason: 'title', candidates: [], number_in_title: numberInTitle, unsure: [], partial: [], novel_beside: false };
}

module.exports = {
    stripMarcControls, parseMarc21Xml, lookupBookByIsbn, matchCollection, titleMatchScore,
    decodeXmlEntities, decodeHtmlEntities, normalizeVolumeNumber, googleKeyVerdict
};
