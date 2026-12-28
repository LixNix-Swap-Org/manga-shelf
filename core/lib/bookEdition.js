// What a scanned book is besides a plain volume: a box ("Blue Lock – Band 26-30 im Sammelschuber"), a special edition of
// a volume ("Band 33 – Collector's Edition"), or a volume of another edition of the series ("One Piece Heroes-Edition 1").
// Read from the title of a catalogue record; whether it belongs to a series of the collection decides matchCollection.

const RANGE = /(?<!\d)(\d{1,3})\s*(?:-|–|bis|und|&|\+)\s*(\d{1,3})(?!\d)/iu;
const BOX = /(?<!\p{L})(?:\p{L}*schuber|slipcase|sammelbox)(?!\p{L})/iu;
// "Band 30 mit Sammelschuber", "08 + Sammelschuber", "Metal Edition mit Box 01", "Band 7 im Schuber": the volume, and a box with it
const WITH_BOX = /(?:\+|(?<!\p{L})(?:mit|inkl\.?|inklusive|im)(?!\p{L}))[^–—:(]*?(?:schuber|slipcase|sammelbox|(?<!\p{L})box)(?!\p{L})/iu;
// the longer word first: "Spirou & Fantasio Schuber: Leerschuber V"
const BOX_NAME = /(?=(?:.*?(?<!\p{L})(\p{L}+schuber|slipcase|sammelbox)|.*?(schuber))(?:\s+(\d+|[IVX]+)(?![\p{L}\d]))?)/iu;
// "One Piece Sammelschuber 10: Wa No Kuni - 100": what the box itself is called, without the number of its last volume
const BOX_TITLE = /(?:schuber|slipcase|sammelbox)(?:\s+(?:\d+|[IVX]+))?\s*[:–-]\s*(\p{L}[^(:]*?)(?:\s+[-–]\s*\d+)?\s*(?:\(.*)?$/iu;
const PACK = /(?<!\p{L})(?:doppelpack|double[- ]pack|starter[- ]?(?:pack|set)|\p{L}*bundle|sparpaket)(?!\p{L})/iu;
const SPECIAL = /(?<!\p{L})(?:(?:collector['’`]?s?|limited|special)[- ]edition|limitierte[- ](?:edition|ausgabe|sonderausgabe)|variant[- ](?:cover|edition))(?!\p{L})/iu;
// an edition with volumes of its own; "2. Edition" and "Deutsche Ausgabe" are none
const LINE = /(?<!\p{L})(?:(?!(?:collector['’`]?s?|limited|special|limitierte|variant|first|second|1st|2nd|deutsche|german|new|neue)[- ])\p{L}{3,}[- ](?:edition|collection)|deluxe|massiv|gigantik)(?!\p{L})/iu;

const NUMBERED = /(?<!\p{L})(?:band|bände|bd\.?|vol\.?|part)\s*(\d+(?:\.\d+)?)/iu;
// where the name of the series ends: at the volume number, the box or the special edition
const TAIL = /[\s,:(–—-]*(?:(?<!\p{L})(?:band|bände|bd\.?|vol\.?)\s*\d|(?<!\d)\d+\s*(?:[-–]\s*\d+\s*)?(?:(?:mit|im)(?!\p{L})|\+)|(?<!\p{L})(?:\p{L}*schuber|slipcase|sammelbox|doppelpack|starter[- ]?(?:pack|set)|(?:collectors\s+)?double[- ]pack|(?:einstiegs)?bundle)(?!\p{L})|(?<!\p{L})(?:mit|im)\s+(?:\p{L}+\s+)*(?:schuber|box)(?!\p{L})|(?<!\p{L})(?:(?:collector['’`]?s?|limited|special)[- ]edition|limitierte[- ])).*$/iu;

const plainNumber = (text) => String(text).replace(/^0+(?=\d)/, '');

const isEmptyBox = (text) => /(?<!\p{L})(?:leer(?!\p{L})|leer(?:er)?[- ]?schuber)/iu.test(text);

/** What a box is called: "Wa No Kuni Sammelschuber", "Sammelbox 4", "Sammelschuber"; null when it is only a "Schuber". */
function boxName(title, text) {
    const [, compound, plain, count] = BOX_NAME.exec(text) || [];
    // "Sammelschuber 9: Whole Cake Island (leer, für die Bände 81-90)"
    const word = isEmptyBox(text) ? 'Leerschuber' : compound || plain || 'Schuber';
    const own = BOX_TITLE.exec(title)?.[1].trim();
    // "Spirou & Fantasio Schuber: Leerschuber V" and "Haikyu!! Sammelbox 4 – Band 31-40 im Schuber" name no more than the box
    if (own && !BOX.test(own) && !NUMBERED.test(own) && !RANGE.test(own)) return `${own} ${word}`;
    if (/^sammelbox$/iu.test(word) && count) return `${word} ${count}`;
    return /^schuber$/iu.test(word) ? null : word;
}

/** The name of the series in a book title: "Demon Slayer - Kimetsu no Yaiba 16 mit Schuber" -> "Demon Slayer - Kimetsu no Yaiba". */
function seriesNameIn(title, volumeNumber = null) {
    const full = String(title || '').normalize('NFC').trim();
    const text = full.replace(/^(?:doppelpack|starter[- ]?set)\s*:\s*/iu, '');
    let name = text.replace(TAIL, '').trim();
    // "Kaiju No. 8 – Band 8": the volume number is gone already
    const last = /\d/.test(text.slice(name.length)) ? null : /^(.*\S)\s+(\d+)$/u.exec(name);
    // "Eyeshield 21" keeps its number; "Berserk Master Edition 09" and the number the catalogue gives go
    if (last && (/^0\d/.test(last[2]) || new RegExp(`${LINE.source}$`, 'iu').test(last[1])
        || (volumeNumber !== null && plainNumber(last[2]) === String(volumeNumber)))) name = last[1];
    return name.replace(/[\s,:(–—-]+$/u, '') || full;
}

/**
 * { volume_type, volume_number, series, edition } of a catalogue title: the type of the volume row it stands for
 * ('volume' | 'schuber' | 'special_edition'), its number (null: not known), the name of its series and what the special
 * edition or the box is called (it becomes the note of the volume row). `subtitle` is often advertising, so only a short one is read.
 */
function describeBook({ title, subtitle = null, statement = null, series = null, volumeNumber = null }) {
    const short = subtitle && subtitle.length <= 45 ? subtitle : '';
    const text = [title, short].filter(Boolean).join(' ').normalize('NFC');
    const line = LINE.exec(text)?.[0] || null;
    const own = seriesNameIn(title, volumeNumber);
    // "One Piece Heroes-Edition 1" stands in the catalogue series "One Piece": its volume 1 is another book
    let name = series;
    if (line && !(series && LINE.test(series))) name = LINE.test(own) ? own : `${own} ${line}`;
    else if (!series && own !== String(title || '').trim()) name = own;

    const inText = NUMBERED.exec(text) || (line && /(?:edition|collection|deluxe|massiv|gigantik)\s+(?:mit\s+box\s+)?(\d+)(?!\d)/iu.exec(text))
        || /\s(0\d+)(?!\d)/.exec(text) || (WITH_BOX.test(text) && /(?<!\d)(\d+)\s*(?:mit|im|\+)/iu.exec(text)) || null;
    const number = volumeNumber ?? (inText ? plainNumber(inText[1]) : null);
    const is = (volumeType, value, edition = null) => ({ volume_type: volumeType, volume_number: value, series: name, edition });

    const range = RANGE.exec(text);
    const several = range && Number(range[2]) > Number(range[1]) ? `${plainNumber(range[1])}-${plainNumber(range[2])}` : null;
    // two volumes in one wrapper are neither volume 1 nor a box: the person says what it is
    if (PACK.test(text)) return is('volume', null);
    if (BOX.test(text) || WITH_BOX.test(text)) {
        const called = boxName(String(title || '').normalize('NFC'), text);
        // an empty box holds no volumes: its own number, else the last one it is for, as Manga Passion numbers them
        if (several && isEmptyBox(text)) return is('schuber', plainNumber(/^\d+$/.exec(BOX_NAME.exec(text)?.[3] || '')?.[0] || range[2]), called);
        if (several) return is('schuber', several, called);
        if (WITH_BOX.test(text) && number !== null) return is('volume', number);
        // "Second Knight (Collector's Edition mit Schuber)": a volume whose number nobody named
        if (/(?<!\p{L})(?:mit|inkl\.?|inklusive)(?!\p{L})/iu.test(WITH_BOX.exec(text)?.[0] || '') && !/(?<!\p{L})bände(?!\p{L})/iu.test(text)) return is('volume', null);
        const box = BOX_NAME.exec(text) || [];
        const word = box[1] || box[2] || 'Schuber';
        // "Schuber mit Band 24" is volume 24 with the box; "Leerschuber" has no number and is named by the word
        if (/schuber\s+mit\s+band\s+\d/iu.test(text) && number !== null) return is('volume', number);
        if (/^\d+$/.test(box[3] || '')) return is('schuber', plainNumber(box[3]), called);
        const label = [word, box[3]].filter(Boolean).join(' ');
        return is('schuber', label, called === word ? null : called);
    }
    const special = SPECIAL.exec(`${text} ${statement || ''}`);
    // "Chainsaw Man 12 Limited Edition": nobody named the 12 as its number, so the person is asked for it
    if (special) return is('special_edition', number, special[0].replace(/[’`]/g, "'"));
    return is('volume', number);
}

/** The volume a record of its box stands for: "One Piece Sammelschuber 10: Wa No Kuni - 100" -> volume 100 of "One Piece"; null without a number. */
function volumeInBox(title) {
    const number = /[-–]\s*(\d+)\s*$/u.exec(title)?.[1];
    return number ? { volume_type: 'volume', volume_number: plainNumber(number), series: seriesNameIn(title), edition: null } : null;
}

/** The names a book goes by when it is compared with a series; a "Vagabond 15" of the "Vagabond Master Edition" is no "Vagabond". */
function namesOf(book) {
    const own = seriesNameIn(book.title, book.volume_number_known ? book.volume_number : null);
    if (book.series && LINE.test(book.series) && !LINE.test(own)) return [book.series];
    // "Chainsaw Man 24": a number the catalogue did not name as one, so the name counts without it and the number stays open
    const bare = book.volume_number_known ? null : own.replace(/\s+\d{1,3}$/u, '');
    return [...new Set([book.series, book.title, own, bare].filter(Boolean))];
}

/** Whether a title names an edition with volumes of its own ("… Deluxe", "… Master Edition"). */
const isOwnLine = (title) => LINE.test(String(title || ''));

/** Comparable number of a box: "Schuber 26–30", "26-30" -> "26-30"; "Schuber 8" -> "8"; a name stays a name. */
function boxKey(value) {
    const text = String(value ?? '').trim().toLowerCase();
    const range = /(\d+)\s*[-–]\s*(\d+)/.exec(text);
    if (range) return `${plainNumber(range[1])}-${plainNumber(range[2])}`;
    const number = /^(?:\p{L}*schuber|sammelbox|box)?\s*(\d+)$/u.exec(text);
    return number ? plainNumber(number[1]) : text;
}

module.exports = { describeBook, volumeInBox, seriesNameIn, namesOf, isOwnLine, boxKey };
