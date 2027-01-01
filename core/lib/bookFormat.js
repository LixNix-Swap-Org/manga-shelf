// Light novel or manga: many titles exist as both ("Overlord"), often from the same publisher, and catalogues give the two the
// same title. `format` of a catalogue book is 'novel', 'comic' or null (the record does not say).

// "Light Novel" (Carlsen: "Nippon Novel") anywhere, or "Novel" / "Roman" as a part of its own: "Sword Art Online - Novel 19", "Titel (Roman)".
// Not "Graphic Novel" and not a title that only contains the word ("Novel Lovers", "Der Roman der Woche").
const NOVEL_MARKER = /[\s\-–—:,.(|]*(?:\b(?:light|nippon)[\s-]?novels?\b|(?:[-–—:(|]\s*)(?:novel|roman)\b(?=\s*(?:\d|\)|$)))\)?/i;

const isNovelTitle = (title) => NOVEL_MARKER.test(String(title || ''));

/** The title without its marker, for the comparison: "Overlord – Light Novel" -> "Overlord". */
const withoutNovelMarker = (title) => String(title || '').replace(NOVEL_MARKER, ' ').replace(/\s+/g, ' ').trim();

// "Solo Leveling: Ragnarok. Roman": the DNB sets the novels apart as a part of the series, Manga Passion calls them "Solo Leveling: Ragnarok Roman"
const NOVEL_PART = /\.\s*(novel|roman)\s*$/i;
const isNovelPart = (title) => NOVEL_PART.test(String(title || ''));

/** Name for the novel next to a manga series of the same title, spelled like the editions at Manga Passion. */
const novelTitle = (title) => {
    if (isNovelPart(title)) return title.replace(NOVEL_PART, ' $1');
    return isNovelTitle(title) ? title : `${title} – Light Novel`;
};

/**
 * Format of a MARC 21 record. `values(tag, code)` lists all values of a subfield. A picture content type settles it, then a
 * title that says so, then the genre "Comic" (Kazé's novels have it too). The keywords (653) also praise a manga as "Light
 * Novel" (its source), so they count last and never against the subject group 741.5 (comics), where the DNB files some
 * novels too.
 */
function marcBookFormat(values) {
    const content = values('336', 'b');
    if (content.includes('sti')) return 'comic';
    if (content.length && !content.includes('txt')) return null; // audio book
    const names = [...values('245', 'a'), ...values('245', 'n'), ...values('245', 'p'), ...values('490', 'a'), ...values('800', 't'), ...values('830', 'a')];
    if (names.some(isNovelTitle) || values('245', 'c').some((text) => /^(?:light novel|roman) von\b/i.test(text))) return 'novel';
    if (values('655', 'a').some((genre) => /^(?:comics?|mangas?)$/i.test(genre))) return 'comic';
    const subjects = [...values('082', 'a'), ...values('084', 'a')];
    const keywords = values('653', 'a').map((word) => word.toLowerCase());
    // "Solo Leveling Roman 07" with the keyword "Roman"; without it the word may belong to the title
    if (keywords.includes('roman') && /\broman\b/i.test(values('245', 'a').join(' '))) return 'novel';
    const named = keywords.some((word) => ['light novel', 'light novels', 'novel', 'roman'].includes(word));
    // B: the DNB's mark for fiction. Publishers file manga e-books there too, so it only counts for a printed book
    const fiction = subjects.includes('B');
    if (subjects.includes('741.5')) return named || fiction ? null : 'comic';
    const online = values('300', 'a').some((extent) => /online/i.test(extent));
    return named || (fiction && !online) ? 'novel' : null;
}

/** Google Books knows comics as a category; its "Fiction" also stands at manga and says nothing. */
function googleBookFormat({ title, subtitle, categories }) {
    if (isNovelTitle(title) || isNovelTitle(subtitle)) return 'novel';
    return (Array.isArray(categories) ? categories : []).some((name) => /comics|manga/i.test(name)) ? 'comic' : null;
}

module.exports = { isNovelTitle, withoutNovelMarker, isNovelPart, novelTitle, marcBookFormat, googleBookFormat };
