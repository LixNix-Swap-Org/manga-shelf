// The scan list of "Mehrere Bände scannen": what happens to each entry, the totals, the body of the save, the stored list.
import { describe, it, expect } from 'vitest';
import {
  buildCommit, classifyList, classifyStack, DEFAULT_STACK_OPTIONS, earlierAnswer, freeSeriesNames, loadStack, numberKey, openSiblings, readPriceInput, saveStack,
  seriesChoices, slimLookup, STACK_TTL_MS, stackTotals, takenSeries, withTypedNumber
} from '../utils/stackScan';
import { rememberScanMode, scanMode } from '../utils/scanMode';
import { matchingHit } from '../hooks/useStackScan';

const book = (title, number, extra = {}) => ({ title, volume_number: String(number), volume_number_known: true, price: 7.5, pages: 192, release_year: 2025, publisher: 'Carlsen', ...extra });
const manga = { id: 5, title: 'Jujutsu Kaisen', currency: 'EUR' };
const volume = (extra = {}) => ({ id: 50, volume_number: '9', status: 'Fehlt', price: 7, owned_by_me: false, owners: [], ...extra });
const entry = (isbn, data, extra = {}) => ({ isbn, state: 'done', data: slimLookup({ found: true, ...data }), ...extra });
const kind = (e, options) => {
  const item = classifyStack(e, options);
  return [item.kind, item.ready];
};
const people = [{ user_id: 1, username: 'max' }, { user_id: 2, username: 'lena', display_name: 'Lena' }];

describe('classifyStack', () => {
  it('names what saving does with an entry', () => {
    expect(kind({ isbn: '1', state: 'pending' })).toEqual(['pending', false]);
    expect(kind({ isbn: '1', state: 'offline' })).toEqual(['offline', false]);
    expect(kind({ isbn: '1', state: 'done', data: { found: false } })).toEqual(['unknown', false]);
    expect(kind(entry('1', { matched_manga: manga, matched_volume: volume(), book: {} }))).toEqual(['buy', true]);
    expect(kind(entry('1', { matched_manga: manga, book: book('Jujutsu Kaisen', 30) }))).toEqual(['add', true]);
    expect(kind(entry('1', { book: book('Kaiju No. 8', 1) }))).toEqual(['new', true]);
    expect(kind(entry('1', { matched_manga: manga, book: book('Jujutsu Kaisen', 1, { volume_number_known: false }) }))).toEqual(['check', false]);
    expect(kind(entry('1', { matched_candidates: [{ id: 1, title: 'A' }, { id: 2, title: 'B' }], book: book('A', 1) }))).toEqual(['check', false]);
  });

  it('follows "Für wen?" for volumes that are there already', () => {
    const mine = entry('1', { matched_manga: manga, matched_volume: volume({ status: 'Vorhanden', owned_by_me: true, owners: ['max'] }), book: {} });
    expect(kind(mine)).toEqual(['mine', false]);
    expect(kind({ ...mine, copy: true })).toEqual(['mine', true]);
    expect(kind(mine, { who: '2', people })).toEqual(['partner', false]);
    expect(kind({ ...mine, alsoMine: true }, { who: '2', people })).toEqual(['partner', true]);
    expect(kind({ ...mine, who: '2' }, { people })).toEqual(['partner', false]);
    const household = entry('1', { matched_manga: manga, matched_volume: volume({ status: 'Vorhanden' }), book: {} });
    expect(kind(household)).toEqual(['household', false]);
    expect(kind(household, { who: 'nobody' })).toEqual(['household', false]);
    const lenas = entry('1', { matched_manga: manga, matched_volume: volume({ status: 'Vorhanden', owners: [{ username: 'lena' }] }), book: {} });
    expect(kind(lenas, { who: '2', people })).toEqual(['mine', false]);
  });

  it('never saves into a shelf the person only reads', () => {
    const e = entry('1', { matched_manga: manga, matched_volume: volume(), book: {} });
    expect(kind(e, { readOnlySeries: new Set([5]) })).toEqual(['blocked', false]);
    expect(kind(entry('1', { matched_manga: { ...manga, can_edit: false }, book: book('X', 2) }))).toEqual(['blocked', false]);
  });

  it('takes the price of the volume, then of the catalogue (euro only), then the typed one', () => {
    const price = (e) => classifyStack(e).price;
    const stored = entry('1', { matched_manga: manga, matched_volume: volume(), book: book('J', 9) });
    expect(price(stored)).toBe(7);
    expect(price({ ...stored, price: '5.5' })).toBe(5.5);
    expect(price({ ...stored, price: '' })).toBeNull();
    expect(price(entry('1', { matched_manga: manga, matched_volume: volume({ price: null }), book: book('J', 9) }))).toBe(7.5);
    expect(price(entry('1', { matched_manga: { ...manga, currency: 'USD' }, book: book('J', 30) }))).toBeNull();
  });
});

describe('the list', () => {
  const list = [
    entry('4', { book: book('kaiju no. 8', '02') }),
    entry('3', { book: book('Kaiju No. 8', 2) }),
    entry('2', { book: book('Kaiju No. 8', 1) }),
    entry('1', { matched_manga: manga, matched_volume: volume(), book: {} }, { price: '6' })
  ];

  it('a Schuber or a special edition is an entry of its own next to the regular volume', () => {
    const special = [
      entry('3', { matched_manga: manga, book: book('Jujutsu Kaisen', 30) }),
      entry('2', { matched_manga: manga, book: book('Jujutsu Kaisen', 30, { volume_type: 'special_edition', edition: "Collector's Edition" }) }),
      entry('1', { matched_manga: manga, book: book('Jujutsu Kaisen', '26-30', { volume_type: 'schuber', price: 45 }) })
    ];
    const items = classifyList(special);
    expect(items.map((i) => [i.number, i.kind])).toEqual([['Band 30', 'add'], ['Band 30 (Collectors Edition)', 'add'], ['Schuber 26-30', 'add']]);
    const { body } = buildCommit(items, DEFAULT_STACK_OPTIONS);
    expect(body.items.map((i) => [i.volume_number, i.type, i.notes])).toEqual([
      ['26-30', 'schuber', undefined], ['30', 'special_edition', "Collector's Edition"], ['30', undefined, undefined]
    ]);
  });

  it('a number typed for a box makes it a regular volume, a special edition stays one', () => {
    const typed = (type, was, number) => withTypedNumber({ volume_type: type, volume_number: was, volume_number_known: true }, number).volume_type;
    expect(typed('schuber', '26-30', '30')).toBeUndefined();
    expect(typed('schuber', '26-30', '21-25')).toBe('schuber');
    expect(typed('schuber', '8', '9')).toBe('schuber');
    expect(typed('special_edition', '5', '6')).toBe('special_edition');
    expect(withTypedNumber(undefined, ' 4 ')).toMatchObject({ volume_number: '4', volume_number_known: true });
  });

  it('counts a second printing of a volume once, the first scan stays', () => {
    expect(classifyList(list).map((item) => item.kind)).toEqual(['double', 'new', 'new', 'buy']);
    expect(stackTotals(classifyList(list))).toEqual([{ currency: 'EUR', total: 21 }]);
  });

  it('builds one body: items in the order of scanning, each new series once', () => {
    const hits = new Map([['kaiju no 8', { alt_title: 'Kaijuu 8-gou', publisher: 'Kazé', manga_passion_id: 1966, total_volumes: '16', cover_image: 'https://x/1.jpg', format: 'print' }]]);
    const { body, entries } = buildCommit(classifyList(list), { ...DEFAULT_STACK_OPTIONS, shelfId: 3 }, { seriesHits: hits, userId: 1, today: '2026-12-25' });
    expect(entries.map((e) => e.isbn)).toEqual(['1', '2', '3']);
    expect(body.purchase_date).toBe('2026-12-25');
    expect(body.shelf_id).toBe(3);
    expect(body).not.toHaveProperty('owner_user_id');
    expect(body.items[0]).toEqual({ isbn: '1', volume_id: 50, price: 6 });
    expect(body.items[1]).toEqual({ isbn: '2', series_key: body.series[0].key, volume_number: '1', price: 7.5, pages: 192, release_year: 2025, publisher: 'Carlsen' });
    expect(body.series).toHaveLength(1);
    expect(body.series[0]).toMatchObject({ title: 'Kaiju No. 8', alt_title: 'Kaijuu 8-gou', publisher: 'Carlsen', manga_passion_id: 1966, total_volumes: 16, cover_image: 'https://x/1.jpg' });
  });

  it('keeps the German and the Japanese edition apart and names the language the ISBN tells', () => {
    const items = classifyList([
      entry('2', { book: book('Naruto', 1, { language: 'ja' }) }), entry('1', { book: book('Naruto', 1, { language: 'de' }) })
    ], DEFAULT_STACK_OPTIONS);
    expect(items.map((item) => item.kind)).toEqual(['new', 'new']);
    const { body } = buildCommit(items, DEFAULT_STACK_OPTIONS, { seriesHits: new Map([['naruto', { language: 'de', author: 'Kishimoto' }]]) });
    expect(body.series.map((s) => [s.key, s.language, s.author])).toEqual([['naruto', 'de', 'Kishimoto'], ['naruto|ja', 'ja', undefined]]);
  });

  it('names the person of the list and of a single entry', () => {
    const mixed = [
      entry('3', { matched_manga: manga, matched_volume: volume({ id: 53 }), book: {} }, { who: 'nobody' }),
      entry('2', { matched_manga: manga, matched_volume: volume({ id: 52 }), book: {} }, { who: 'me' }),
      entry('1', { matched_manga: manga, matched_volume: volume({ id: 51 }), book: {} }, { manual: true })
    ];
    const { body } = buildCommit(classifyList(mixed, { who: '2', people }), { ...DEFAULT_STACK_OPTIONS, who: '2', dated: false }, { userId: 1 });
    expect(body.owner_user_id).toBe(2);
    expect(body.purchase_date).toBeNull();
    // the volume's own price is left to the server
    expect(body.items).toEqual([{ isbn: '1', save_isbn: true, volume_id: 51 }, { isbn: '2', owner_user_id: 1, volume_id: 52 }, { isbn: '3', owner_user_id: null, volume_id: 53 }]);
  });
});

describe('stored list and small helpers', () => {
  const memory = () => {
    const map = new Map();
    return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: (k) => map.delete(k), map };
  };

  it('keeps the unsaved list per account; what was still searched is checked again', () => {
    const storage = memory();
    const options = { who: 'nobody', dated: false, shelfId: '3' };
    saveStack(storage, { entries: [{ isbn: '2', state: 'pending' }, entry('1', { book: book('A', 1) })], options }, { userId: 1, now: 1000 });
    const back = loadStack(storage, { userId: 1, now: 2000 });
    expect(back.entries.map((e) => [e.isbn, e.state])).toEqual([['2', 'offline'], ['1', 'done']]);
    expect(back.options).toEqual(options);
    expect(loadStack(storage, { userId: 2, now: 2000 }).entries).toEqual([]);
    expect(loadStack(storage, { userId: 1, now: 2000 + STACK_TTL_MS }).entries).toEqual([]);
    saveStack(storage, { entries: [], options }, { userId: 1 });
    expect(storage.map.size).toBe(0);
    storage.setItem('mangashelf_stack_scan', '{kaputt');
    expect(loadStack(storage, { userId: 1 }).entries).toEqual([]);
  });

  it('reads typed prices and compares volume numbers', () => {
    expect([' 7,50 € ', '', '8', '1.200', 'x', '-3'].map(readPriceInput)).toEqual(['7.50', '', '8', null, null, null]);
    expect(numberKey('05')).toBe(numberKey(5));
    expect(numberKey('Band 5')).toBe('5');
    expect(numberKey('Artbook')).toBe('artbook');
  });

  it('remembers the mode on this device', () => {
    const storage = memory();
    expect(scanMode(storage)).toBe('one');
    rememberScanMode('multi', storage);
    expect(scanMode(storage)).toBe('multi');
    expect(scanMode({ getItem: () => { throw new Error('blocked'); } })).toBe('one');
  });

  it('takes the edition of the publisher, a single edition also under its old publisher name', () => {
    const mp = (id, publisher, title = 'Blue') => ({ source: 'manga_passion', manga_passion_id: id, title, publisher });
    expect(matchingHit([mp(1, 'Tokyopop'), mp(2, 'Carlsen Manga')], 'blue', 'Carlsen Manga').manga_passion_id).toBe(2);
    expect(matchingHit([mp(1, 'Tokyopop'), mp(2, 'Carlsen Manga')], 'blue', 'Egmont')).toBeNull();
    expect(matchingHit([mp(1, 'Kazé Manga')], 'Blue', 'Crunchyroll').manga_passion_id).toBe(1);
    expect(matchingHit([mp(1, 'Tokyopop', 'Blue Lock')], 'Blue', 'Tokyopop')).toBeNull();
    expect(matchingHit(null, 'Blue', '')).toBeNull();
  });
});

describe('series named by hand', () => {
  const book = (number, extra = {}) => ({ title: `Solo Leveling ${number}`, series: 'Solo Leveling', volume_number: String(number), volume_number_known: true, ...extra });
  const guess = (number) => slimLookup({ found: true, book: book(number), matched_candidates: [{ id: 47, title: 'Solo Leveling' }] });
  const answer = { manga: null, title: 'Solo Leveling – Light Novel', number: '1' };

  it('an answer counts for later volumes the lookup is not sure about, not for a certain one', () => {
    const entries = [{ isbn: 'b', state: 'pending' }, { isbn: 'a', state: 'done', catalogName: 'SOLO LEVELING', answer, data: { found: true, book: book(1, { series: answer.title }) } }];
    expect(earlierAnswer(entries, 'b', guess(2))).toEqual({ ...answer, number: '2' });
    expect(earlierAnswer(entries, 'b', { ...guess(2), matched_manga: { id: 47 } })).toBeNull();
    expect(earlierAnswer(entries, 'b', slimLookup({ found: true, book: book(2) }))).toBeNull();
    expect(earlierAnswer(entries, 'b', slimLookup({ found: true, book: book(2, { series: 'Solo Leveling: Ragnarok' }), matched_candidates: [{ id: 47 }] }))).toBeNull();
    expect(earlierAnswer(entries, 'b', slimLookup({ found: true, book: book(2, { volume_number_known: false }), matched_candidates: [{ id: 47 }] }))).toBeNull();
    entries[1].answer = { ...answer, single: true };
    expect(earlierAnswer(entries, 'b', guess(2))).toBeNull();
  });

  it('an entry looked up again keeps its own answer until its ISBN is stored', () => {
    const entries = [{ isbn: 'a', state: 'pending', catalogName: 'Solo Leveling', answer: { ...answer, single: true } }];
    expect(earlierAnswer(entries, 'a', { found: false })).toMatchObject(answer);
    expect(earlierAnswer(entries, 'a', { ...guess(1), matched_manga: { id: 47 } })).toMatchObject(answer);
    expect(earlierAnswer(entries, 'a', { ...guess(1), matched_volume: { id: 1 } })).toBeNull();
  });

  it('offers the series of the scan, also after an answer', () => {
    expect(seriesChoices(guess(1))).toEqual([{ id: 47, title: 'Solo Leveling' }]);
    expect(seriesChoices({ candidates: [], choices: [{ id: 47 }], matched_manga: { id: 5 } })).toEqual([{ id: 47 }]);
    expect(seriesChoices({ candidates: [], matched_manga: { id: 5 } })).toEqual([{ id: 5 }]);
    expect(seriesChoices(undefined)).toEqual([]);
  });

  it('finds the other open volumes of the series', () => {
    const items = classifyList([
      { isbn: 'a', state: 'done', data: guess(1) }, { isbn: 'b', state: 'done', data: guess(2) },
      { isbn: 'c', state: 'done', data: slimLookup({ found: true, book: book(3, { volume_number_known: false }), matched_candidates: [{ id: 47 }] }) },
      { isbn: 'd', state: 'done', data: slimLookup({ found: true, book: book(1, { series: 'Overlord' }), matched_candidates: [{ id: 8 }] }) }
    ], {});
    expect(openSiblings(items, items[0]).map((x) => x.isbn)).toEqual(['b']);
    expect(openSiblings(items, items[3])).toEqual([]);
  });

  it('knows a taken name by shelf and language', () => {
    const mangas = [{ id: 1, title: 'Solo Leveling', shelf_id: 1, language: 'de' }, { id: 2, title: 'Tower of God', shelf_id: 1, format: 'webtoon' }];
    expect(takenSeries(mangas, ' solo leveling ', { shelfId: 1 }).id).toBe(1);
    expect(takenSeries(mangas, 'Solo Leveling', { shelfId: '1', language: 'de' }).id).toBe(1);
    expect(takenSeries(mangas, 'Solo Leveling', { shelfId: 2 })).toBeNull();
    expect(takenSeries(mangas, 'Solo Leveling', { shelfId: 1, language: 'ja' })).toBeNull();
    expect(takenSeries(mangas, 'Tower of God', { shelfId: 1 })).toBeNull();
    expect(takenSeries(mangas, '', { shelfId: 1 })).toBeNull();
  });

  it('suggests free names the catalogue supports', () => {
    const taken = { title: 'Solo Leveling', publisher: 'Altraverse' };
    expect(freeSeriesNames('Solo Leveling', taken, { format: 'novel', publisher: 'Altraverse' })).toEqual(['Solo Leveling – Light Novel']);
    expect(freeSeriesNames('Solo Leveling', taken, { format: 'comic', publisher: 'Altraverse' })).toEqual([]);
    expect(freeSeriesNames('Solo Leveling', taken, { format: 'comic', publisher: 'Carlsen Manga' })).toEqual([expect.stringMatching(/^Solo Leveling \(Carlsen/)]);
    expect(freeSeriesNames('Solo Leveling Roman', taken, {})).toEqual([]);
  });
});
