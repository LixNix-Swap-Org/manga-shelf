// Which series a scanned book belongs to when its name only partly fits ("Blue Lock – Episode Nagi" and "Blue Lock").
// Manga Passion lists every German edition on its own and has no search by ISBN, so it is asked for the name the ISBN
// catalogue gave; the names the catalogues gave for the first volumes of the series say the same without a request.
const client = require('./mangaPassion/client');
const { titleKey } = require('./mangaPassion/classify');
const { isbnLanguage } = require('./lib/isbn');
const { namesOf, isOwnLine } = require('./lib/bookEdition');
const { isNovelTitle, withoutNovelMarker } = require('./lib/bookFormat');

// one scan waits for it
const searchTimeouts = { deadlineMs: 5000, requestTimeoutMs: 4000 };
const MAX_SERIES_SEARCHES = 3;
const ARTICLES = new Set(['the', 'a', 'an', 'der', 'die', 'das', 'ein', 'eine']);

/** Same words in any order, articles aside: "Boruto: Naruto next generation" = "Boruto – Naruto the next Generation". */
const wordsKey = (title) => titleKey(withoutNovelMarker(String(title || ''))).split(' ').filter((word) => word && !ARTICLES.has(word)).sort().join(' ');
const sameName = (a, b) => {
    const key = wordsKey(a);
    return Boolean(key) && (key === wordsKey(b) || key.replace(/ /g, '') === titleKey(b).replace(/ /g, ''));
};

/** The Manga Passion edition with one of these names; of several the one of a series, then the one of this publisher. */
function editionNamed(candidates, names, { novel = false, linked = new Set(), publisher = null } = {}) {
    const hits = candidates.filter((c) => isNovelTitle(c.title) === novel && names.some((name) => sameName(name, c.title)));
    return hits.find((c) => linked.has(c.id)) || hits.find((c) => publisher && c.publisher === publisher) || hits[0] || null;
}

/**
 * { same, other, title }: the ids of the series the book is a volume of, the ids of those it is not, and the name of its
 * edition at Manga Passion. A series in neither set stays open. `series`: [{ id, title, alt_title, manga_passion_id }],
 * `catalogueNames(id)`: the names the ISBN catalogues gave for volumes of a series. `searchSeries`: Manga Passion is also
 * asked for the series that stay open; an edition with the name of the series is another one than the book's.
 */
async function placeBook(ctx, book, isbn13, series, { catalogueNames = () => [], searchSeries = false } = {}) {
    const names = namesOf(book);
    const same = new Set(series.filter((s) => catalogueNames(s.id).some((name) => names.some((own) => titleKey(own) === titleKey(name)))).map((s) => s.id));
    const all = (ids, title = null) => ({ same: ids, other: new Set(series.map((s) => s.id).filter((id) => !ids.has(id))), title });
    if (same.size) return all(same);

    const language = isbnLanguage(isbn13);
    const novel = book.format === 'novel';
    const search = async (name) => (language && language !== 'de' ? { candidates: [] }
        : client.searchMangaPassionEditions(ctx, name, book.publisher || '', null, { ...searchTimeouts, signal: ctx.signal }));
    const found = await search(names[0]);
    const linked = new Set(series.map((s) => s.manga_passion_id).filter(Boolean));
    const edition = editionNamed(found.candidates, names, { novel, linked, publisher: book.publisher });
    const other = new Set();
    let searches = searchSeries ? MAX_SERIES_SEARCHES : 0;
    const isEditionToo = (candidates, titles) => Boolean(editionNamed(candidates.filter((c) => c.id !== edition.id), titles, { novel }));
    for (const s of series) {
        const titles = [s.title, s.alt_title].filter(Boolean);
        if (edition && s.manga_passion_id === edition.id) same.add(s.id);
        // the series is another edition there, by its link or by its name
        else if (edition && (s.manga_passion_id || isEditionToo(found.candidates, titles))) other.add(s.id);
        // Manga Passion does not know every edition ("One Piece Heroes-Edition"), but its name says that it is one
        else if (isOwnLine(names[0]) && !titles.some(isOwnLine)) other.add(s.id);
        // "Naruto" is not among the hits for "Boruto: Naruto next generation"
        else if (edition && searches-- > 0 && isEditionToo((await search(s.title)).candidates, titles)) other.add(s.id);
    }
    return same.size ? all(same, edition.title) : { same, other, title: edition?.title || null };
}

module.exports = { placeBook, searchTimeouts };
