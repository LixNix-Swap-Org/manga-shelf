// Quick access: the header search opens a list of series and actions; Ctrl+K focuses it.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import DashboardHeader from '../components/dashboard/DashboardHeader';
import QuickAccessPanel, { quickAccessEntries } from '../components/dashboard/QuickAccess';
import { getRecentSeries, rememberRecentSeries, RECENT_LIMIT } from '../utils/recentSeries';

const mangas = [
  { id: 1, title: 'One Piece', author: 'Eiichiro Oda', publisher: 'Carlsen' },
  { id: 2, title: 'Frieren', author: 'Kanehito Yamada', publisher: 'Egmont' },
  { id: 3, title: 'Spy x Family', author: 'Tatsuya Endo', publisher: 'Kazé' }
];

const props = (overrides = {}) => ({
  activeMainView: 'shelf',
  canEdit: true,
  handleBarcodeDetected: vi.fn(),
  handleInstallClick: vi.fn(),
  handleOpenCsvModal: vi.fn(),
  handleOpenModal: vi.fn(),
  handleOpenPasswordModal: vi.fn(),
  handleOpenRestoreModal: vi.fn(),
  handleOpenStats: vi.fn(),
  handleOpenUsersModal: vi.fn(),
  handleOpenTool: vi.fn(),
  isInstallable: false,
  isInstalledApp: false,
  isOfflineMode: false,
  isVisitor: false,
  mangas,
  mobileMenuOpen: false,
  onLogout: vi.fn(),
  onOpenSeries: vi.fn(),
  radarData: null,
  search: '',
  searchInputRef: { current: null },
  setMobileMenuOpen: vi.fn(),
  setSearch: vi.fn(),
  setView: vi.fn(),
  shoppingData: null,
  user: { id: 7, username: 'anna', role: 'editor' },
  ...overrides
});

beforeEach(() => { localStorage.clear(); });

describe('quickAccessEntries', () => {
  const actions = [{ id: 'stats', label: 'Statistiken', hint: 'Seite', run: vi.fn() }, { id: 'add', label: 'Neuer Manga', hint: 'Aktion', run: vi.fn() }];

  it('without a query: the recently opened series that still exist, then every action', () => {
    const { sections, items } = quickAccessEntries({ mangas, recentIds: [3, 99, 1], actions });
    expect(sections.map((s) => s.title)).toEqual(['Zuletzt geöffnet', 'Aktionen']);
    expect(items.map((i) => i.label)).toEqual(['Spy x Family', 'One Piece', 'Statistiken', 'Neuer Manga']);
  });

  it('with a query: series by title or author and the actions whose label or hint matches', () => {
    expect(quickAccessEntries({ query: 'oda', mangas, actions }).items.map((i) => i.label)).toEqual(['One Piece']);
    expect(quickAccessEntries({ query: 'FRIE', mangas, actions }).sections.map((s) => s.title)).toEqual(['Reihen']);
    expect(quickAccessEntries({ query: 'seite', mangas, actions }).items.map((i) => i.label)).toEqual(['Statistiken']);
    expect(quickAccessEntries({ query: 'zzz', mangas, actions }).sections).toEqual([]);
  });

  it('finds series like the collection filter: accents, umlauts written out, words in any order, title hits first', () => {
    const list = [
      { id: 1, title: 'Ōkami – Ärger über Übermut', author: 'Mika Abe', publisher: 'Kazé Manga' },
      { id: 2, title: 'Vagabond – Master Edition', author: 'Takehiko Inoue', publisher: 'Egmont Manga' },
      { id: 3, title: 'Real', author: 'Takehiko Inoue', publisher: 'Carlsen Manga', tags: 'Vagabond-Autor' },
      { id: 4, title: 'Vagabond', author: 'Takehiko Inoue', publisher: 'Egmont Manga' }
    ];
    const labels = (query) => quickAccessEntries({ query, mangas: list }).items.map((i) => i.label);
    expect(labels('okami')).toEqual(['Ōkami – Ärger über Übermut']);
    expect(labels('aerger')).toEqual(['Ōkami – Ärger über Übermut']);
    expect(labels('vagabond master')).toEqual(['Vagabond – Master Edition']);
    expect(labels('master vagabond')).toEqual(['Vagabond – Master Edition']);
    expect(labels('vagabond')).toEqual(['Vagabond – Master Edition', 'Vagabond', 'Real']);
    expect(labels('🐉')).toEqual([]);
  });
});

describe('recent series', () => {
  it('keeps the newest first, once each, per account and at most RECENT_LIMIT', () => {
    for (let id = 1; id <= RECENT_LIMIT + 2; id++) rememberRecentSeries(7, id);
    rememberRecentSeries(7, 3);
    expect(getRecentSeries(7)).toEqual([3, 7, 6, 5, 4]);
    expect(getRecentSeries(8)).toEqual([]);
    rememberRecentSeries(7, 'x');
    expect(getRecentSeries(7)).toHaveLength(RECENT_LIMIT);
  });
});

describe('quick access in the header', () => {
  it('focusing the search opens the list; a series opens its page and an action runs', () => {
    rememberRecentSeries(7, 2);
    const p = props();
    render(<DashboardHeader {...p} />);
    const input = screen.getByRole('combobox', { name: 'Sammlung durchsuchen' });
    expect(input.getAttribute('aria-expanded')).toBe('false');
    fireEvent.focus(input);
    expect(input.getAttribute('aria-expanded')).toBe('true');
    const list = screen.getByRole('listbox', { name: 'Schnellzugriff' });
    expect(within(list).getByRole('group', { name: 'Zuletzt geöffnet' }).textContent).toMatch('Frieren');
    fireEvent.click(within(list).getByRole('option', { name: /Frieren/ }));
    expect(p.onOpenSeries).toHaveBeenCalledWith(2);
    fireEvent.focus(input);
    fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: /Statistiken/ }));
    expect(p.handleOpenStats).toHaveBeenCalledTimes(1);
  });

  it('arrow keys move through the matches and Enter opens the active one; the typed query is cleared', () => {
    const p = props({ search: 'piece' });
    render(<DashboardHeader {...p} />);
    const input = document.getElementById('main-search-input');
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(input.getAttribute('aria-activedescendant')).toBe('quick-access-option-0');
    expect(document.getElementById('quick-access-option-0').getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(p.onOpenSeries).toHaveBeenCalledWith(1);
    expect(p.setSearch).toHaveBeenCalledWith('');
  });

  it('Enter without a chosen entry opens the only series hit; with several hits it keeps the search as before', () => {
    const one = props({ search: 'piece' });
    const { unmount } = render(<DashboardHeader {...one} />);
    let input = document.getElementById('main-search-input');
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(one.onOpenSeries).toHaveBeenCalledTimes(1);
    expect(one.onOpenSeries).toHaveBeenCalledWith(1);
    unmount();

    // "a" finds Frieren, Spy x Family and One Piece's author: no single hit, nothing opens
    const many = props({ search: 'a' });
    render(<DashboardHeader {...many} />);
    input = document.getElementById('main-search-input');
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(many.onOpenSeries).not.toHaveBeenCalled();
    expect(many.setSearch).not.toHaveBeenCalled();
  });

  it('readers get no "Neuer Manga"; the views and Verwaltung entries are listed', () => {
    render(<DashboardHeader {...props({ canEdit: false, user: { id: 7, username: 'anna', role: 'viewer' } })} />);
    fireEvent.focus(document.getElementById('main-search-input'));
    const labels = screen.getAllByRole('option').map((o) => o.textContent);
    expect(labels.some((l) => l.startsWith('Neuer Manga'))).toBe(false);
    expect(labels.some((l) => l.startsWith('Radar'))).toBe(true);
    expect(labels.some((l) => l.startsWith('Einkaufsliste'))).toBe(true);
  });

  it('Ctrl+K and Cmd+K focus the search and open the list, not while a dialog is open', () => {
    const searchInputRef = { current: null };
    render(<DashboardHeader {...props({ searchInputRef })} />);
    const input = document.getElementById('main-search-input');
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(document.activeElement).toBe(input);
    expect(input.getAttribute('aria-expanded')).toBe('true');
    input.blur();
    fireEvent.keyDown(window, { key: 'K', metaKey: true });
    expect(document.activeElement).toBe(input);
    input.blur();
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    document.body.appendChild(dialog);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(document.activeElement).not.toBe(input);
    dialog.remove();
  });
});

describe('phone panel position', () => {
  const sections = [{ id: 'actions', title: 'Aktionen', items: [{ key: 'action-add', kind: 'action', label: 'Reihe hinzufügen', hint: '', run: () => {} }] }];
  const anchor = () => {
    const field = document.createElement('div');
    const input = document.createElement('input');
    field.appendChild(input);
    field.getBoundingClientRect = () => ({ top: 70, bottom: 118.4, left: 0, right: 390, width: 390, height: 48.4 });
    return { current: input };
  };
  const renderPanel = (anchorRef) => render(
    <QuickAccessPanel sections={sections} activeIndex={-1} onChoose={() => {}} onHover={() => {}} onClose={() => {}} narrow anchorRef={anchorRef} />
  );

  it('starts below the sticky header, and right below the search field while the header scrolls with the page', () => {
    const root = document.documentElement;
    root.style.setProperty('--sticky-header-h', '127px');
    const sticky = renderPanel(anchor());
    expect(document.getElementById('quick-access').style.top).toBe('');
    sticky.unmount();
    // short: screens (e.g. the phone app with the keyboard open): the header is static, the panel must not cover the field
    root.style.setProperty('--sticky-header-h', '0px');
    renderPanel(anchor());
    expect(document.getElementById('quick-access').style.top).toBe('123px');
    root.style.removeProperty('--sticky-header-h');
  });
});

describe('quick access panel with online search', () => {
  const sections = [];
  it('globe on: the online section follows and the empty text only speaks of the collection', () => {
    render(<QuickAccessPanel sections={sections} activeIndex={-1} onChoose={() => {}} onHover={() => {}} onClose={() => {}} narrow
      online={{ section: <section aria-label="online-hits">Treffer</section>, query: 'Baki', onSearchOnline: null }} />);
    expect(screen.getByText('Keine Treffer in deiner Sammlung.')).toBeTruthy();
    expect(screen.getByRole('region', { name: 'online-hits' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Online nach „Baki“ suchen' })).toBeNull();
  });

  it('globe off: a button searches online once for the query', () => {
    const onSearchOnline = vi.fn();
    render(<QuickAccessPanel sections={sections} activeIndex={-1} onChoose={() => {}} onHover={() => {}} onClose={() => {}} narrow
      online={{ section: null, query: 'Baki', onSearchOnline }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Online nach „Baki“ suchen' }));
    expect(onSearchOnline).toHaveBeenCalledTimes(1);
  });

  it('says that nothing matches anywhere only when the anime list was searched too', () => {
    const panel = (over) => <QuickAccessPanel sections={sections} activeIndex={-1} onChoose={() => {}} onHover={() => {}} onClose={() => {}} narrow query="Baki" {...over} />;
    const { rerender } = render(panel({}));
    expect(screen.getByText('Keine Treffer in deiner Sammlung.')).toBeTruthy();
    rerender(panel({ animeSearched: true }));
    expect(screen.getByText('Keine Treffer für „Baki“')).toBeTruthy();
    expect(screen.getByText('Weder in deiner Sammlung noch in deiner Anime-Liste.')).toBeTruthy();
    // globe on: one line, the online hits follow right below
    rerender(panel({ animeSearched: true, online: { section: <section aria-label="online-hits">Treffer</section>, query: 'Baki', onSearchOnline: null } }));
    expect(screen.queryByText('Keine Treffer für „Baki“')).toBeNull();
    expect(screen.getByText('Weder in deiner Sammlung noch in deiner Anime-Liste.')).toBeTruthy();
  });
});

describe('quick access: hits of the own anime list', () => {
  const entry = (id, title, over = {}) => ({ id, title, kind: 'anime', season_year: 2020 + id, my_progress: null, ...over });
  const animeList = [
    entry(2, 'BLUE LOCK', { my_progress: { status: 'Gesehen' } }), entry(4, 'BLUE LOCK Season 2', { my_progress: { status: 'Schaue' } }),
    entry(3, 'Frieren: Beyond Journey’s End'), entry(5, 'Heat', { kind: 'movie', season_year: 1995 })
  ];

  it('stand between the series and the actions, with kind, year and my status', () => {
    const { sections, items } = quickAccessEntries({ query: 'blue lock', mangas: [], animeList });
    expect(sections.map((s) => s.title)).toEqual(['In deiner Anime-Liste']);
    expect(items.map((i) => [i.kind, i.label, i.sub, i.hint])).toEqual([
      ['anime', 'BLUE LOCK', 'Anime · 2022', 'Gesehen'], ['anime', 'BLUE LOCK Season 2', 'Anime · 2024', 'Schaue']
    ]);
    const both = quickAccessEntries({ query: 'frieren', mangas: [{ id: 1, title: 'Frieren' }], animeList, actions: [{ id: 'x', label: 'Frieren öffnen', run: () => {} }] });
    expect(both.sections.map((s) => s.id)).toEqual(['series', 'anime', 'actions']);
    expect(quickAccessEntries({ query: 'heat', animeList }).items[0].sub).toBe('Film · 1995');
    // without a query and from an unloaded list there is no such section
    expect(quickAccessEntries({ query: '', animeList }).sections).toEqual([]);
    expect(quickAccessEntries({ query: 'blue lock', animeList: null }).sections).toEqual([]);
  });

  it('more than six hits end with "Alle im Anime-Tab"', () => {
    const onAllAnime = vi.fn();
    const many = Array.from({ length: 8 }, (_, i) => entry(i + 1, `Naruto ${i + 1}`));
    const { items } = quickAccessEntries({ query: 'naruto', animeList: many, onAllAnime });
    expect(items).toHaveLength(7);
    expect([items[6].label, items[6].hint]).toEqual(['Alle im Anime-Tab', '8 Treffer']);
    items[6].run();
    expect(onAllAnime).toHaveBeenCalledTimes(1);
  });

  it('only anime hits: the panel names what is missing, a tap or Enter on the only hit opens the anime', () => {
    const p = props({ search: 'blue lock', mangas: [], animeList, onOpenAnime: vi.fn() });
    const { unmount } = render(<DashboardHeader {...p} />);
    const input = document.getElementById('main-search-input');
    fireEvent.focus(input);
    expect(screen.getByText('Als Manga hast du „blue lock“ noch nicht in der Sammlung.')).toBeTruthy();
    expect(screen.queryByText(/Keine Treffer/)).toBeNull();
    // two hits: Enter opens none of them
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(p.onOpenAnime).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('option', { name: /BLUE LOCK Season 2/ }));
    expect(p.onOpenAnime).toHaveBeenCalledWith(animeList[1]);
    unmount();

    const one = props({ search: 'heat', mangas: [], animeList, onOpenAnime: vi.fn() });
    render(<DashboardHeader {...one} />);
    fireEvent.focus(document.getElementById('main-search-input'));
    fireEvent.keyDown(document.getElementById('main-search-input'), { key: 'Enter' });
    expect(one.onOpenAnime).toHaveBeenCalledWith(animeList[3]);
  });
});
