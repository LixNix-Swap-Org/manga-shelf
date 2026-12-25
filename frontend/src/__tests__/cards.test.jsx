// Module "Karten": overview, set with filters and quick add, "Schnell eintragen", card dialog with graded copies, own cards,
// and the shared tab "Mehr".
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import CardsView from '../components/cards/CardsView';
import MainViewSwitcher from '../components/dashboard/MainViewSwitcher';
import Toaster from '../components/common/Toaster';
import { missingText, readNumbers } from '../components/cards/cardLabels';
import { viewSearch } from '../components/dashboard/dashboardShell';
import { fakeResponse } from './fakeResponse';

const MAX = { id: 1, username: 'max', role: 'admin' };
const SHELF = { id: 7, name: 'Regal', role: 'owner', people: [{ user_id: 1, username: 'max' }] };
const setOf = (over = {}) => ({
  id: 3, own: false, loose: false, game: 'Pokémon', lang: 'de', name: '151', series: 'KP', release_date: '2023-09-22', code: 'sv03.5', official: 3, logo: null,
  shelf_id: null, shelf_name: null, total: 3, extra_total: 1, have: 1, have_extra: 0, complete: false, copies: 2, doubles: 1, value: 0.5, unpriced: 0, ...over
});
const cardOf = (number, name, over = {}) => ({
  id: Number(number), set_id: 3, own: false, shelf_id: null, number, position: Number(number), extra: false, name, name_de: null, rarity: null, illustrator: null,
  image: null, image_large: null, image_lang: null, variants: ['normal'], default_variant: 'normal', price: 0.25, price_unclear: false, price_reverse: null,
  price_date: '2026-12-22', checked: true, have: 0, value: 0, graded: false, ...over
});
const CARDS = [
  cardOf('001', 'Bisasam', { have: 2, value: 0.5 }), cardOf('002', 'Bisaknosp', { variants: ['normal', 'reverse'], price_reverse: 1.5 }),
  cardOf('003', 'Bisaflor-ex', { price: null, price_unclear: true }), cardOf('004', 'Glumanda', { extra: true, price: 40 })
];
const LIST = { sets: [setOf()], totals: { sets: 1, complete: 0, cards: 1, copies: 2, value: 0.5, unpriced: 0 }, people: SHELF.people };
const COPY = {
  id: 90, card_id: 1, shelf_id: 7, shelf_name: 'Regal', count: 1, variant: 'normal', language: 'ja', condition: 'Near Mint', owner_user_id: 1, owner_name: 'max', price: null,
  purchase_date: null, own_value: 28, value_estimated: true, grader: 'PSA', grade: '10', cert: '164327979', photo: null, notes: '', value: 28
};

let calls;
let answers;
beforeEach(() => {
  window.scrollTo = vi.fn();
  calls = [];
  answers = {
    'GET /api/shelves': { shelves: [SHELF] },
    'GET /api/cards/sets': LIST,
    'GET /api/cards/sets/3': { set: setOf(), cards: CARDS, pending: 0, people: SHELF.people },
    'POST /api/cards/copies': { added: 1, items: [{ copy_id: 5, count: 1 }] },
    'POST /api/cards/copies/take': { ok: true }
  };
  vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
    const method = options.method || 'GET';
    const path = String(url).replace(/^https?:\/\/[^/]+/, '');
    calls.push({ method, path, body: options.body ? JSON.parse(options.body) : null });
    const answer = answers[`${method} ${path.split('?')[0]}`];
    return answer ? fakeResponse(200, answer) : fakeResponse(404, { error: 'fehlt' });
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});
const show = (entry = '/?view=cards', props = {}) => render(<MemoryRouter initialEntries={[entry]}><CardsView user={MAX} canEdit {...props} /><Toaster /></MemoryRouter>);
const sent = (method, path) => calls.filter((c) => c.method === method && c.path.split('?')[0] === path).map((c) => c.body);

describe('CardsView', () => {
  it('names itself for screen readers only, sums up in one line and asks for the chosen shelf and person', async () => {
    answers['GET /api/shelves'] = { shelves: [SHELF, { id: 8, name: 'Lenas Regal', role: 'viewer', people: [] }] };
    answers['GET /api/cards/sets'] = { ...LIST, people: [...SHELF.people, { user_id: 2, username: 'lena' }] };
    show();
    await screen.findByRole('button', { name: /151/ });
    expect(screen.getByRole('heading', { level: 2, name: 'Karten' }).className).toBe('sr-only');
    expect(document.getElementById('card-totals').textContent).toMatch(/^1 Set · 1 verschiedene Karte · 2 mit doppelten · Wert ungefähr 0,50/);
    fireEvent.click(await screen.findByRole('button', { name: 'Regal und Person: Alle Regale · Alle Personen' }));
    expect(screen.getByText('Zeigt nur die Karten dieser Person.')).toBeTruthy();
    const shelf = screen.getByLabelText('Regal filtern');
    expect([...shelf.options].map((o) => o.textContent)).toEqual(['Alle Regale', 'Regal', 'Lenas Regal']);
    fireEvent.change(shelf, { target: { value: '7' } });
    fireEvent.change(screen.getByLabelText('Person filtern'), { target: { value: '2' } });
    await waitFor(() => expect(calls.at(-1).path).toBe('/api/cards/sets?shelf_id=7&owner=2'));
    expect(screen.getByRole('button', { name: 'Regal und Person: Regal · lena' })).toBeTruthy();
  });

  it('lists the sets with progress and opens one', async () => {
    show();
    const tile = await screen.findByRole('button', { name: /151/ });
    expect(tile.textContent).toContain('1 von 3');
    fireEvent.click(tile);
    expect(await screen.findByRole('heading', { name: '151' })).toBeTruthy();
    // the extra cards wait behind their switch
    expect(screen.queryByText('Glumanda')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Mit Extra-Karten' }));
    expect(screen.getByText('Glumanda')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Doppelt/ }));
    expect(screen.queryByText('Bisaknosp')).toBeNull();
    expect(screen.getByText('Bisasam')).toBeTruthy();
  });

  it('an address that names no set says so instead of showing every set', async () => {
    show('/?view=cards&set=gibt-es-nicht');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Set nicht gefunden');
    expect(screen.queryByRole('heading', { name: /Karten/ })).toBeNull();
    fireEvent.click(within(alert).getByRole('button', { name: 'Alle Sets' }));
    expect(await screen.findByRole('heading', { name: /Karten/ })).toBeTruthy();
  });

  it('a set that is gone says so, also when the list arrives later', async () => {
    const quick = globalThis.fetch;
    let listed = false;
    vi.stubGlobal('fetch', async (url, options) => {
      if (!String(url).endsWith('/api/cards/sets')) return quick(url, options);
      await new Promise((done) => setTimeout(done, 60));
      listed = true;
      return quick(url, options);
    });
    show('/?view=cards&set=99');
    expect(await screen.findByRole('alert')).toBeTruthy();
    await waitFor(() => expect(listed).toBe(true));
    await new Promise((done) => setTimeout(done, 30));
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.queryByText('Wird geladen…')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Alle Sets' }));
    expect(await screen.findByRole('button', { name: /151/ })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('"+" enters one card, "Rückgängig" takes it out', async () => {
    show('/?view=cards&set=3');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Bisaknosp eintragen' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Bisaknosp eintragen' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Rückgängig' }));
    await waitFor(() => expect(sent('POST', '/api/cards/copies/take')).toEqual([{ items: [{ copy_id: 5, count: 1 }] }]));
    expect(sent('POST', '/api/cards/copies')[0].entries).toEqual([{ card_id: 2 }]);
  });

  it('"Schnell eintragen" reads numbers, names the unknown ones and sends equal cards once', async () => {
    show('/?view=cards&set=3');
    fireEvent.click(await screen.findByRole('button', { name: 'Schnell eintragen' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: '1 1 2r 99' } });
    expect(within(dialog).getByText('Nicht in diesem Set: 99')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: '3 Karten eintragen' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent('POST', '/api/cards/copies')[0]).toMatchObject({ language: 'de', condition: 'Near Mint', entries: [{ card_id: 1, count: 2 }, { card_id: 2, variant: 'reverse', count: 1 }] });
  });

  it('"Schnell eintragen" asks before typed numbers are lost', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    show('/?view=cards&set=3');
    fireEvent.click(await screen.findByRole('button', { name: 'Schnell eintragen' }));
    const field = within(screen.getByRole('dialog')).getByRole('textbox');
    fireEvent.change(field, { target: { value: '1 2' } });
    fireEvent.keyDown(field, { key: 'Escape' });
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
    expect(field.value).toBe('1 2');
    ask.mockReturnValue(true);
    fireEvent.keyDown(field, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    ask.mockRestore();
  });

  it('shows a graded copy with its own, estimated value and saves a new one', async () => {
    answers['GET /api/cards/1'] = { card: CARDS[0], set: setOf(), copies: [COPY], people: SHELF.people };
    answers['POST /api/cards/1/copies'] = { copy: { ...COPY, id: 91 } };
    show('/?view=cards&set=3');
    fireEvent.click(await screen.findByRole('button', { name: '001, Bisasam, 2×' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('PSA 10')).toBeTruthy();
    expect(within(dialog).getByText('geschätzt')).toBeTruthy();
    expect(within(dialog).getByText('Zertifikat 164327979')).toBeTruthy();
    // one certificate, one card
    expect(within(dialog).getByRole('button', { name: 'Eine Karte mehr' }).disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Weiteres Exemplar' }));
    fireEvent.change(within(dialog).getByLabelText('Bewertet'), { target: { value: 'PSA' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hinzufügen' }));
    expect(await screen.findByText('Bitte die Note angeben')).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('Note'), { target: { value: '8' } });
    fireEvent.change(within(dialog).getByLabelText('Eigener Wert je Stück'), { target: { value: '12,50' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hinzufügen' }));
    await waitFor(() => expect(sent('POST', '/api/cards/1/copies')).toHaveLength(1));
    expect(sent('POST', '/api/cards/1/copies')[0]).toMatchObject({ grader: 'PSA', grade: '8', own_value: '12,50', shelf_id: 7 });
  });

  it('the form of a copy asks before "Abbrechen" or another copy drops what was changed', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    answers['GET /api/cards/1'] = { card: CARDS[0], set: setOf(), copies: [COPY, { ...COPY, id: 91, cert: '', count: 2, notes: 'zweite' }], people: SHELF.people };
    answers['DELETE /api/cards/copies/90'] = { copy: COPY };
    show('/?view=cards&set=3');
    fireEvent.click(await screen.findByRole('button', { name: '001, Bisasam, 2×' }));
    const dialog = await screen.findByRole('dialog');
    const pencils = await within(dialog).findAllByRole('button', { name: 'Exemplar bearbeiten' });
    const cancel = () => fireEvent.click(within(dialog).getByRole('button', { name: 'Abbrechen' }));
    fireEvent.click(pencils[1]);
    cancel();
    await waitFor(() => expect(within(dialog).queryByLabelText('Notiz')).toBeNull());
    expect(ask).not.toHaveBeenCalled();

    fireEvent.click(pencils[1]);
    fireEvent.change(within(dialog).getByLabelText('Notiz'), { target: { value: 'neu' } });
    cancel();
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
    fireEvent.click(pencils[0]);
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
    // removing the other copy leaves the form alone
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Eine Karte weniger' })[0]);
    await waitFor(() => expect(sent('DELETE', '/api/cards/copies/90')).toHaveLength(1));
    expect(await screen.findByText('Bisasam ausgetragen')).toBeTruthy();
    expect(within(dialog).getByLabelText('Notiz').value).toBe('neu');

    ask.mockReturnValue(true);
    cancel();
    await waitFor(() => expect(within(dialog).queryByLabelText('Notiz')).toBeNull());
    expect(sent('PUT', '/api/cards/copies/91')).toHaveLength(0);
    ask.mockRestore();
  });

  it('creates an own card of any game', async () => {
    answers['POST /api/cards/own'] = { card: { ...cardOf('', 'Dunkler Magier'), id: 50, set_id: 8, own: true, shelf_id: 7 }, copy: COPY };
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Eigene Karte' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Name der Karte'), { target: { value: 'Dunkler Magier' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Eintragen' }));
    await waitFor(() => expect(sent('POST', '/api/cards/own')).toHaveLength(1));
    expect(sent('POST', '/api/cards/own')[0]).toMatchObject({ name: 'Dunkler Magier', set_id: null, shelf_id: 7, copy: { count: 1, owner_user_id: 1 } });
  });

  it('a reader sees everything and changes nothing', async () => {
    answers['GET /api/shelves'] = { shelves: [{ ...SHELF, role: 'viewer' }] };
    show('/?view=cards&set=3');
    expect(await screen.findByText('Bisasam')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /eintragen$/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Set entfernen' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Fehlliste' })).toBeTruthy();
  });

  it('loads prices in steps until none is left', async () => {
    answers['GET /api/cards/sets/3'] = { ...answers['GET /api/cards/sets/3'], pending: 12 };
    let left = 12;
    Object.defineProperty(answers, 'POST /api/cards/sets/3/prices', { get: () => { left = Math.max(0, left - 8); return { checked: 8, pending: left, failed: 0, busy: false }; } });
    show('/?view=cards&set=3');
    expect(await screen.findByText(/Preise werden geladen/)).toBeTruthy();
    await waitFor(() => expect(sent('POST', '/api/cards/sets/3/prices').length).toBeGreaterThanOrEqual(2));
  });
});

describe('the search and single cards', () => {
  const hitOf = (id, set, over = {}) => ({ source_id: id, lang: 'de', number: '011', name: 'Lavados', name_de: null, image: null, related: false, card_id: null, have: 0, set: { source_id: set, name: set, official: 128, set_id: null, shelf_ids: [] }, ...over });
  const EMPTY = { sets: [], singles: { sets: 0, cards: 0, copies: 0, value: 0, unpriced: 0 }, totals: { sets: 0, complete: 0, cards: 0, copies: 0, value: 0, unpriced: 0 }, people: SHELF.people };
  const HITS = [
    hitOf('a-011', '30 Jahre'), hitOf('b-146', '151', { number: '146', set: { source_id: 'b', name: '151', official: 165, set_id: 3, shelf_ids: [8] } }),
    hitOf('j-1', 'JP', { lang: 'ja', name: 'ファイヤー', name_de: 'Lavados', related: true }), hitOf('own-1', 'Fatale Flammen', { have: 1, card_id: 77 })
  ];
  const online = (hits) => ({ total: hits.length, counts: { de: hits.filter((h) => h.lang === 'de').length, ja: hits.filter((h) => h.lang === 'ja').length }, hits });
  const OWN = { ...cardOf('014', 'Lavados', { have: 1 }), id: 77, source_id: 'own-1', set: { id: 9, name: 'Fatale Flammen', official: 94, lang: 'de', loose: false, shelf_ids: [] } };
  const type = async (text) => fireEvent.change(await screen.findByRole('searchbox', { name: 'Karte suchen' }), { target: { value: text } });
  const region = (name) => screen.findByRole('region', { name }, { timeout: 3000 });

  it('an empty collection can be searched at once, a hit is entered without its set and keeps its place', async () => {
    answers['GET /api/shelves'] = { shelves: [SHELF, { ...SHELF, id: 8, name: 'Zweites' }] };
    answers['GET /api/cards/sets'] = EMPTY;
    answers['GET /api/cards/search'] = { cards: [OWN] };
    answers['GET /api/cards/online'] = online(HITS);
    answers['POST /api/cards/singles'] = { added: 1, items: [{ copy_id: 6, count: 1 }], card: {} };
    show();
    expect(await screen.findByText(/^Such oben nach einem Pokémon/)).toBeTruthy();
    await type('Lavados');
    const all = await region('Alle Pokémon-Karten');
    await within(all).findByText('30 Jahre', { exact: false });
    expect(within(all).getByRole('heading').textContent).toBe('Alle Pokémon-Karten 4');
    expect(within(all).getAllByRole('listitem')).toHaveLength(3);
    expect(within(all).getAllByText('fehlt in deinem Set')).toHaveLength(1);
    const own = screen.getByRole('region', { name: 'In deinen Karten' });
    expect(own.textContent).toContain('1× eingetragen');
    // by language
    fireEvent.click(within(all).getByRole('button', { name: 'Japanisch 1' }));
    expect(within(all).getAllByRole('listitem')).toHaveLength(1);
    fireEvent.click(within(all).getByRole('button', { name: 'Alle' }));
    // enter one; the next answers know it
    answers['GET /api/cards/online'] = online(HITS.map((h) => (h.source_id === 'a-011' ? { ...h, have: 1, card_id: 78 } : h)));
    fireEvent.click(within(all).getByRole('button', { name: 'Lavados (30 Jahre) eintragen' }));
    expect(await screen.findByText('Lavados (30 Jahre) eingetragen')).toBeTruthy();
    expect(sent('POST', '/api/cards/singles')).toEqual([{ lang: 'de', set: '30 Jahre', card: 'a-011', shelf_id: 7, language: 'de', condition: 'Near Mint' }]);
    await waitFor(() => expect(within(all).getAllByRole('listitem')[0].textContent).toContain('1× eingetragen'));
    expect(within(own).getAllByRole('listitem')).toHaveLength(1);
    // "Rückgängig" turns it back
    answers['GET /api/cards/online'] = online(HITS);
    fireEvent.click(screen.getByRole('button', { name: 'Rückgängig' }));
    await waitFor(() => expect(sent('POST', '/api/cards/copies/take')).toEqual([{ items: [{ copy_id: 6, count: 1 }] }]));
    await waitFor(() => expect(within(all).getByRole('button', { name: 'Lavados (30 Jahre) eintragen' })).toBeTruthy());
    // a card of a collected set goes to the shelf that collects it
    fireEvent.click(within(all).getByRole('button', { name: 'Lavados (151) eintragen' }));
    await waitFor(() => expect(sent('POST', '/api/cards/singles')[1]?.shelf_id).toBe(8));
  });

  it('asks the whole database only for a name of three letters or a full number, and again after an error', async () => {
    answers['GET /api/cards/search'] = { cards: [] };
    show();
    await type('25');
    expect(await screen.findByText(/bitte beide Zahlen angeben/)).toBeTruthy();
    await type('La');
    expect(await screen.findByText(/^Ab drei Buchstaben/)).toBeTruthy();
    await new Promise((done) => setTimeout(done, 700));
    expect(calls.some((c) => c.path.startsWith('/api/cards/online'))).toBe(false);
    await type('Lavados');
    const all = await region('Alle Pokémon-Karten');
    expect(await within(all).findByRole('alert', {}, { timeout: 3000 })).toBeTruthy();
    answers['GET /api/cards/online'] = online([]);
    fireEvent.click(within(all).getByRole('button', { name: 'Erneut versuchen' }));
    expect(await within(all).findByText(/^Nichts gefunden/, {}, { timeout: 3000 })).toBeTruthy();
  });

  it('without a connection only the own cards are searched', async () => {
    answers['GET /api/cards/search'] = { cards: [OWN] };
    show('/?view=cards', { offline: true });
    await type('Lavados');
    expect(await region('In deinen Karten')).toBeTruthy();
    expect(screen.getByText(/^Ohne Verbindung/)).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Alle Pokémon-Karten' })).toBeNull();
  });

  it('single cards have a tile and a page, "Set sammeln" collects the set in the shelf that holds the card', async () => {
    answers['GET /api/shelves'] = { shelves: [{ ...SHELF, id: 5, name: 'Erstes' }, SHELF] };
    answers['GET /api/cards/sets'] = { ...EMPTY, singles: { sets: 2, cards: 3, copies: 3, value: 0, unpriced: 3 }, totals: { ...EMPTY.totals, cards: 3, copies: 3 } };
    answers['GET /api/cards/singles'] = { cards: [{ ...OWN, set: { id: 9, name: 'Fatale Flammen', official: 94, lang: 'de', code: 'me02' }, shelf_ids: [7], conditions: ['Near Mint'] }], people: [] };
    answers['POST /api/cards/sets'] = { set: setOf() };
    show();
    const tile = await screen.findByRole('button', { name: /^Einzelne Karten/ });
    expect(tile.textContent).toBe('Einzelne Karten aus 2 Sets3 Karten');
    expect(document.getElementById('card-totals').textContent).toMatch(/^3 verschiedene Karten · Wert/); // no "mit doppelten" without a double
    fireEvent.click(tile);
    expect(await screen.findByRole('heading', { name: 'Einzelne Karten' })).toBeTruthy();
    expect((await screen.findByRole('listitem')).textContent).toContain('014/94 · Fatale Flammen1× · Near Mint');
    fireEvent.click(await screen.findByRole('button', { name: 'Set Fatale Flammen sammeln' }));
    expect(await screen.findByRole('heading', { name: '151' })).toBeTruthy();
    expect(sent('POST', '/api/cards/sets')).toEqual([{ lang: 'de', source_id: 'me02', shelf_id: 7 }]);
  });

  it('taking the last piece of a single card out closes its dialog', async () => {
    answers['GET /api/cards/singles'] = { cards: [{ ...OWN, set: { id: 9, name: 'Fatale Flammen', official: 94, lang: 'de', code: 'me02' }, shelf_ids: [7], conditions: [] }], people: [] };
    answers['GET /api/cards/77'] = { card: OWN, set: setOf({ id: 9, single: true }), copies: [{ ...COPY, id: 91, card_id: 77, grader: null, cert: null }], people: SHELF.people };
    answers['DELETE /api/cards/copies/91'] = { copy: { ...COPY, id: 91, card_id: 77 } };
    show('/?view=cards&set=einzeln');
    fireEvent.click(await screen.findByRole('button', { name: /Lavados/ }));
    fireEvent.click(await within(await screen.findByRole('dialog')).findByRole('button', { name: 'Eine Karte weniger' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText('Lavados ausgetragen')).toBeTruthy();
  });
});

describe('card texts', () => {
  it('reads numbers with and without zeros, slashes and a trailing r', () => {
    const read = readNumbers('1, 001 2/3 2r x', CARDS);
    expect(read.entries.map((e) => [e.card.id, e.variant, e.count])).toEqual([[1, 'normal', 2], [2, 'normal', 1], [2, 'reverse', 1]]);
    expect(read.unknown).toEqual(['x']);
  });
  it('writes the missing list as text', () => {
    expect(missingText(setOf(), CARDS.slice(1, 3))).toBe('Mir fehlen aus „151“ noch 2 Karten:\n002 Bisaknosp\n003 Bisaflor-ex');
  });
  it('a view change leaves the open set', () => {
    expect(viewSearch('?view=cards&set=3', 'cards')).toBe('?view=cards');
  });
});

describe('the shared tab "Mehr"', () => {
  const bar = (props) => render(<MainViewSwitcher activeMainView="shelf" onSelectView={props.onSelectView || vi.fn()} mangaCount={1} shoppingData={null} radarData={null} {...props} />);
  it('one module alone keeps its own tab', () => {
    bar({ showCards: true });
    expect(document.getElementById('btn-nav-cards')).toBeTruthy();
    expect(document.getElementById('btn-nav-more')).toBeNull();
    cleanup();
    bar({ showFilms: true });
    expect(document.getElementById('btn-nav-films')).toBeTruthy();
  });
  it('both share one that opens the part used last', () => {
    const onSelectView = vi.fn();
    bar({ showFilms: true, showCards: true, onSelectView });
    expect(document.getElementById('btn-nav-films')).toBeNull();
    fireEvent.click(document.getElementById('btn-nav-more'));
    expect(onSelectView).toHaveBeenLastCalledWith('films');
    cleanup();
    bar({ showFilms: true, showCards: true, activeMainView: 'cards', onSelectView });
    expect(document.getElementById('btn-more-cards').getAttribute('aria-pressed')).toBe('true');
    cleanup();
    bar({ showFilms: true, showCards: true, onSelectView });
    fireEvent.click(document.getElementById('btn-nav-more'));
    expect(onSelectView).toHaveBeenLastCalledWith('cards');
  });
  it('on a phone a single part shows its name, two show their switch', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
    bar({ showCards: true, activeMainView: 'cards' });
    expect(document.getElementById('more-view-name').textContent).toMatch(/^ ?Karten/);
    cleanup();
    bar({ showCards: true });
    expect(document.getElementById('more-view-name')).toBeNull();
    cleanup();
    bar({ showCards: true, showFilms: true, activeMainView: 'cards' });
    expect(document.getElementById('more-view-name')).toBeNull();
    expect(document.getElementById('btn-more-cards').getAttribute('aria-pressed')).toBe('true');
  });
});
