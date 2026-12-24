// Module "Brettspiele": "Was spielen wir heute?", the list, the page of a game, entering games and plays, lending, and the
// part in the shared tab "Mehr".
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import BoardgamesView from '../components/boardgames/BoardgamesView';
import MainViewSwitcher from '../components/dashboard/MainViewSwitcher';
import Toaster from '../components/common/Toaster';
import { drawGame, GAME_FILTERS, minuteChoices, minutesShort, namedGuests, nextGuest, playersShort, roomFor, suggestGames } from '../components/boardgames/gameHelpers';
import { viewSearch } from '../components/dashboard/dashboardShell';
import { fakeResponse } from './fakeResponse';

const MAX = { id: 1, username: 'max', role: 'admin' };
const SHELF = { id: 7, name: 'Regal', role: 'owner', people: [{ user_id: 1, username: 'max' }, { user_id: 2, username: 'lena' }] };
const TODAY = '2026-12-23';
const gameOf = (id, name, over = {}) => ({
  id, shelf_id: 7, shelf_name: 'Regal', base_id: null, name, image: null, min_players: 2, max_players: 4, min_minutes: 30, max_minutes: 45, min_age: 8, coop: false, wished: false,
  notes: null, owner_user_id: 1, owner_name: 'max', lent: false, lent_to_user_id: null, lent_to: null, lent_at: null, bgg_id: null, bgdb_slug: null, ean: null,
  plays: 0, year_plays: 0, last_played: null, expansions: [], ...over
});
const SIX = gameOf(20, 'Für 5 bis 6 Personen', { base_id: 2, min_players: 5, max_players: 6, expansions: undefined });
const CATAN = gameOf(2, 'Catan', { min_players: 3, max_players: 4, min_minutes: 75, max_minutes: 75, plays: 5, year_plays: 4, last_played: '2026-12-14', expansions: [SIX, { ...SIX, id: 21, name: 'Städte & Ritter', wished: true }] });
const AZUL = gameOf(1, 'Azul', { plays: 1, year_plays: 1, last_played: '2026-12-20' });
const CREW = gameOf(3, 'Die Crew', { min_players: 2, max_players: 5, min_minutes: null, max_minutes: 20, coop: true, plays: 1, last_played: '2026-08-01' });
const DORF = gameOf(4, 'Dorfromantik', { min_players: 1, max_players: 6, min_minutes: 30, max_minutes: 60, owner_user_id: null, owner_name: null });
const CODE = gameOf(5, 'Codenames', { min_players: 2, max_players: 8, lent: true, lent_to: 'Jonas', lent_at: '2026-12-01' });
const OPEN = gameOf(6, 'Kniffel', { min_players: null, max_players: null, min_minutes: null, max_minutes: null });
const GAMES = [AZUL, CATAN, CODE, CREW, DORF, OPEN];
const LIST = { today: TODAY, year: 2026, games: GAMES, guests: ['Tom'], totals: { games: 6, expansions: 1, year_plays: 5, plays: 7 } };
const person = (user_id, name, score = null, winner = false) => ({ user_id, name, score, winner });
const PLAYS = [
  { id: 95, played_on: '2026-12-14', minutes: 82, mode: 'versus', won: null, notes: null, players: [person(2, 'lena', 10, true), person(1, 'max', 8), person(null, 'Tom', 6.5)] },
  { id: 94, played_on: '2026-11-29', minutes: null, mode: 'versus', won: null, notes: null, players: [person(1, 'max', null, true), person(2, 'lena', null, true)] },
  { id: 93, played_on: '2026-11-15', minutes: null, mode: 'together', won: true, notes: null, players: [person(1, 'max'), person(2, 'lena')] },
  { id: 92, played_on: '2026-11-01', minutes: null, mode: 'versus', won: null, notes: null, players: [person(1, 'max'), person(2, null)] },
  { id: 91, played_on: '2025-11-01', minutes: null, mode: 'together', won: false, notes: null, players: [person(1, 'max')] }
].map((p) => ({ game_id: 2, ...p }));
const DETAIL = {
  today: TODAY, game: CATAN, plays: PLAYS, together: { plays: 2, won: 1 },
  wins: [{ user_id: 2, name: 'lena', wins: 2, plays: 2 }, { user_id: 1, name: 'max', wins: 1, plays: 2 }, { user_id: null, name: 'Tom', wins: 0, plays: 1 }]
};

let calls;
let answers;
let narrow;
beforeEach(() => {
  narrow = false;
  window.scrollTo = vi.fn();
  window.matchMedia = vi.fn((query) => ({ matches: narrow && query.includes('max-width'), media: query, addEventListener() {}, removeEventListener() {} }));
  calls = [];
  answers = {
    'GET /api/shelves': { shelves: [SHELF] },
    'GET /api/boardgames': LIST,
    'GET /api/boardgames/2': DETAIL,
    'GET /api/boardgames/4': { today: TODAY, game: DORF, plays: [], wins: [], together: { plays: 0, won: 0 } },
    'GET /api/lend/recent': { items: [{ user_id: null, name: 'Jonas' }] },
    'POST /api/boardgames': { game: gameOf(9, 'Zug um Zug') },
    'PUT /api/boardgames/2': { game: { ...CATAN, lent: true, lent_to: 'Jonas' } },
    'POST /api/boardgames/2/plays': { play: { id: 99 } },
    'POST /api/boardgames/4/plays': { play: { id: 98 } },
    'PUT /api/boardgames/plays/95': { play: PLAYS[0] },
    'DELETE /api/boardgames/plays/95': { success: true, play: PLAYS[0] },
    'DELETE /api/boardgames/plays/99': { success: true }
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
  delete window.matchMedia;
  window.localStorage.clear();
});
const show = (entry = '/?view=boardgames', props = {}) => render(<MemoryRouter initialEntries={[entry]}><BoardgamesView user={MAX} canEdit {...props} /><Toaster /></MemoryRouter>);
const sent = (method, path) => calls.filter((c) => c.method === method && c.path.split('?')[0] === path).map((c) => c.body);
const names = (id) => [...document.querySelectorAll(`#${id} > li`)].map((li) => li.querySelector('.font-bold.text-white').textContent);

describe('gameHelpers', () => {
  it('suggests what fits, never played first, then the one waiting longest; lent games stay out', () => {
    const suggested = (options) => suggestGames(GAMES, options).map((h) => h.game.name);
    expect(suggested({ count: 4, minutes: 60 })).toEqual(['Dorfromantik', 'Die Crew', 'Azul', 'Kniffel']);
    expect(suggested({ count: 4, minutes: null })).toEqual(['Dorfromantik', 'Die Crew', 'Catan', 'Azul', 'Kniffel']);
    expect(suggested({ count: 6, orMore: true, minutes: null })).toEqual(['Dorfromantik', 'Catan', 'Kniffel']);
    expect(suggested({ count: 7, orMore: false })).toEqual(['Kniffel']);
  });

  it('an expansion makes room only when it is there', () => {
    expect(roomFor(CATAN, 5)).toBe('Für 5 bis 6 Personen');
    expect(roomFor(CATAN, 4)).toBe('');
    expect(roomFor(CATAN, 2)).toBeNull();
    expect(roomFor({ ...CATAN, expansions: [{ ...SIX, wished: true }] }, 5)).toBeNull();
    expect(roomFor({ ...CATAN, expansions: [{ ...SIX, lent: true }] }, 5)).toBeNull();
  });

  it('draws another game than the last one, filters and names lengths', () => {
    const hits = suggestGames(GAMES, { count: 4, minutes: 60 });
    expect(drawGame(hits, 4, () => 0)).toBe(3);
    expect(drawGame(hits.slice(0, 1), 4, () => 0)).toBe(4);
    expect(drawGame([])).toBeNull();
    expect(GAMES.filter((g) => GAME_FILTERS.two(g)).map((g) => g.name)).toEqual(['Azul', 'Codenames', 'Die Crew', 'Dorfromantik']);
    expect(GAMES.filter((g) => GAME_FILTERS.short(g)).map((g) => g.name)).toEqual(['Die Crew']);
    expect(GAMES.filter((g) => GAME_FILTERS.long(g, TODAY)).map((g) => g.name)).toEqual(['Codenames', 'Die Crew', 'Dorfromantik', 'Kniffel']);
    expect(minuteChoices(CATAN)).toEqual([60, 75, 90]);
    expect(minuteChoices(CREW)).toEqual([15, 20, 25]);
    expect(minuteChoices(DORF)).toEqual([30, 45, 60]);
    expect(minuteChoices(gameOf(1, 'x', { min_minutes: 5, max_minutes: 5 }))).toEqual([5, 10]);
    expect([playersShort(CATAN), playersShort({ min_players: 2 }), playersShort({ max_players: 2 }), minutesShort(AZUL), minutesShort(OPEN)]).toEqual(['3–4', 'ab 2', 'bis 2', '30–45 Min.', '']);
    expect(namedGuests(['Tom', 'Gast', 'gast 2', 'Gastón'])).toEqual(['Tom', 'Gastón']);
    expect(nextGuest([{ name: 'gast' }, { name: 'Gast 2' }])).toBe('Gast 3');
  });

  it('leaving the tab drops the open game', () => {
    expect(viewSearch('?view=boardgames&game=3&tonight=1', 'cards')).toBe('?view=cards');
  });
});

describe('BoardgamesView', () => {
  it('lists, searches (also in expansions) and filters', async () => {
    show();
    await screen.findByRole('button', { name: /Azul/ });
    expect(document.getElementById('game-totals').textContent).toMatch(/^6 Spiele · 1 Erweiterung · 5 Partien 2026 · \d lange nicht gespielt$/);
    expect(screen.getByRole('heading', { level: 2, name: 'Brettspiele' }).className).toBe('sr-only');
    expect(screen.getByRole('button', { name: /Codenames/ }).textContent).toContain('Verliehen an Jonas');
    expect(screen.getByRole('button', { name: /Dorfromantik/ }).textContent).toMatch(/noch nie gespielt.*Gemeinsam/);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Spiel suchen' }), { target: { value: 'stadte' } });
    expect(names('game-grid')).toEqual(['Catan']);
    fireEvent.click(screen.getByRole('button', { name: 'Bis 30 Min.' }));
    expect(screen.getByText('Kein Spiel für diese Auswahl.')).toBeTruthy();
  });

  it('"Was spielen wir heute?" on the PC: suggestions, "Losen" and back to all games', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Vorschläge zeigen' }));
    expect(screen.getByText('4 Spiele passen')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '6+' }));
    fireEvent.click(screen.getByRole('button', { name: 'egal' }));
    expect(names('tonight-grid')).toEqual(['Dorfromantik', 'Catan', 'Kniffel']);
    expect(screen.getByText('mit „Für 5 bis 6 Personen“')).toBeTruthy();
    // a filter is about all games, so it leaves the suggestions
    fireEvent.click(screen.getByRole('button', { name: 'Zu zweit' }));
    expect(document.getElementById('tonight-grid')).toBeNull();
    expect(document.getElementById('game-grid')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Vorschläge zeigen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Losen' }));
    fireEvent.click(within(screen.getByTestId('drawn-game')).getByRole('button', { name: 'Partie eintragen' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('on phones it is a page: the chosen people go into the play', async () => {
    narrow = true;
    answers['GET /api/boardgames'] = { ...LIST, games: [DORF, CATAN] };
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Was spielen wir heute?' }));
    await screen.findByTestId('tonight-page');
    expect(screen.getByRole('button', { name: 'max' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'lena' }));
    fireEvent.click(screen.getByRole('button', { name: 'Gast' }));
    expect(names('tonight-grid')).toEqual(['Dorfromantik']);
    fireEvent.click(screen.getByRole('button', { name: /Dorfromantik/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Partie eintragen' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'lena hat gewonnen' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '45 Min.' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Partie speichern' }));
    await waitFor(() => expect(sent('POST', '/api/boardgames/4/plays')).toEqual([{
      played_on: TODAY, minutes: '45', mode: 'versus', won: null, notes: '',
      players: [{ user_id: 1, score: '', winner: false }, { user_id: 2, score: '', winner: true }, { name: 'Gast', score: '', winner: false }]
    }]));
  });

  it('the page of a game: plays in words, who wins, expansions', async () => {
    show('/?view=boardgames&game=2');
    expect(await screen.findByRole('heading', { name: 'Catan' })).toBeTruthy();
    const plays = () => [...document.querySelectorAll('#play-list > li')].map((li) => li.textContent);
    expect(plays()).toHaveLength(4);
    expect(plays()[0]).toBe('14.12.lena gewinnt gegen max und TomPunkte: lena 10, max 8, Tom 6,582 Min.');
    expect(plays()[1]).toContain('max und lena gewinnen');
    expect(plays()[2]).toContain('Gemeinsam gewonnen: max und lena');
    expect(plays()[3]).toContain('max und Jemand, ohne Sieger');
    fireEvent.click(screen.getByRole('button', { name: 'Alle 5 zeigen' }));
    expect(plays()[4]).toContain('01.11.2025Gemeinsam verloren: max');
    expect(screen.getByText('2 Siege')).toBeTruthy();
    expect(screen.getByText('Zusammen gegen das Spiel: 1 von 2 gewonnen')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Städte & Ritter/ }).textContent).toContain('auf der Wunschliste');
  });

  it('a game that is gone says so, also when the list arrives later', async () => {
    const quick = globalThis.fetch;
    let listed = false;
    vi.stubGlobal('fetch', async (url, options) => {
      if (!String(url).endsWith('/api/boardgames')) return quick(url, options);
      await new Promise((done) => setTimeout(done, 60));
      listed = true;
      return quick(url, options);
    });
    show('/?view=boardgames&game=99');
    expect(await screen.findByRole('alert')).toBeTruthy();
    await waitFor(() => expect(listed).toBe(true));
    await new Promise((done) => setTimeout(done, 30));
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.queryByText('Wird geladen…')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Alle Spiele' }));
    expect(await screen.findByText('Azul', { selector: '.font-bold.text-white' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a new play starts with the people of the last one; undo removes it', async () => {
    show('/?view=boardgames&game=2');
    fireEvent.click(await screen.findByRole('button', { name: 'Partie eintragen' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Punkte von lena' }), { target: { value: '10,5' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tom entfernen' }));
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Name der Person' }), { target: { value: 'Nico' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Partie speichern' }));
    await waitFor(() => expect(sent('POST', '/api/boardgames/2/plays')[0].players).toEqual([
      { user_id: 2, score: '10,5', winner: false }, { user_id: 1, score: '', winner: false }, { name: 'Nico', score: '', winner: false }
    ]));
    fireEvent.click(await screen.findByRole('button', { name: 'Rückgängig' }));
    await waitFor(() => expect(sent('DELETE', '/api/boardgames/plays/99')).toHaveLength(1));
  });

  it('a stored play is changed, or deleted with undo', async () => {
    show('/?view=boardgames&game=2');
    fireEvent.click(await screen.findByRole('button', { name: /lena gewinnt gegen/ }));
    let dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('textbox', { name: 'Dauer in Minuten' }).value).toBe('82');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Zusammen gegen das Spiel' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Das Spiel hat gewonnen' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Partie speichern' }));
    await waitFor(() => expect(sent('PUT', '/api/boardgames/plays/95')[0]).toMatchObject({ mode: 'together', won: false, minutes: '82', played_on: '2026-12-14' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: /lena gewinnt gegen/ }));
    dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Partie löschen' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Rückgängig' }));
    await waitFor(() => expect(sent('POST', '/api/boardgames/2/plays')[0].players[0]).toEqual(person(2, 'lena', 10, true)));
  });

  it('lends with one tap and takes it back', async () => {
    show('/?view=boardgames&game=2');
    fireEvent.click(await screen.findByRole('button', { name: 'Verleihen' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Jonas' }));
    await waitFor(() => expect(sent('PUT', '/api/boardgames/2')).toEqual([{ lent: { name: 'Jonas' } }]));
    fireEvent.click(await screen.findByRole('button', { name: 'Rückgängig' }));
    await waitFor(() => expect(sent('PUT', '/api/boardgames/2')[1]).toEqual({ lent: null }));
  });

  it('adds a game with the given numbers and opens it', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Spiel hinzufügen' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Name' }), { target: { value: 'Zug um Zug' } });
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Personen bis' }), { target: { value: '5x' } });
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Wem gehört es?' }), { target: { value: 'household' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hinzufügen' }));
    await waitFor(() => expect(sent('POST', '/api/boardgames')).toEqual([{
      name: 'Zug um Zug', image: null, base_id: null, coop: false, wished: false, notes: '', owner_user_id: null,
      min_players: null, max_players: 5, min_minutes: null, max_minutes: null, min_age: null, shelf_id: 7
    }]));
    await waitFor(() => expect(calls.some((c) => c.path === '/api/boardgames/9')).toBe(true));
  });

  it('a reader sees everything but no buttons to change it', async () => {
    show('/?view=boardgames&game=2', { canEdit: false });
    await screen.findByRole('heading', { name: 'Catan' });
    for (const name of ['Partie eintragen', 'Verleihen', 'Bearbeiten', 'Erweiterung hinzufügen']) expect(screen.queryByRole('button', { name })).toBeNull();
  });
});

describe('the tab "Mehr"', () => {
  const tabs = (props) => render(<MainViewSwitcher activeMainView="shelf" onSelectView={() => {}} mangaCount={1} {...props} />);
  it('one tab alone, shared from two on, only with the parts that are on', () => {
    tabs({ showBoardgames: true });
    expect(document.getElementById('btn-nav-boardgames')).toBeTruthy();
    expect(document.getElementById('btn-nav-more')).toBeNull();
    cleanup();
    tabs({ showBoardgames: true, showCards: true, activeMainView: 'boardgames' });
    expect(document.getElementById('btn-nav-boardgames')).toBeNull();
    expect(document.getElementById('btn-more-films')).toBeNull();
    expect(document.getElementById('btn-more-boardgames').getAttribute('aria-pressed')).toBe('true');
    cleanup();
    // the remembered part is off now
    const onSelectView = vi.fn();
    tabs({ showFilms: true, showCards: true, onSelectView });
    fireEvent.click(document.getElementById('btn-nav-more'));
    expect(onSelectView).toHaveBeenCalledWith('films');
  });
});
