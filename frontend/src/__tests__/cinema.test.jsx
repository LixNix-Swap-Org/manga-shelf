// Module "Kinoprogramm": choosing cinemas, the programme by day, own cinemas with typed in showings, the own calendar, and
// the showings among "Film-Termine". Every cinema and town here is made up.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react';
import CinemaPanel from '../components/cinema/CinemaPanel';
import FilmsView from '../components/films/FilmsView';
import FilmReleasesView from '../components/films/FilmReleasesView';
import Toaster from '../components/common/Toaster';
import { dayLabel, filmsOfDay, findCinemas, findOwnFilms, firstDay, timeText, whenText } from '../components/cinema/cinemaLabels';
import { fakeResponse } from './fakeResponse';

const TODAY = '2026-12-26';
const SUN = '2026-12-27';
const show = (id, cinema, at, tags = [], over = {}) => ({ id, cinema, at, tags, url: `https://tickets.example/${id}`, visit_id: null, ...over });
const CINEMAS = [{ key: 'cinestar:1', name: 'CineStar Beispielstadt', city: 'Beispielstadt' }, { key: 'own:4', name: 'Kino am Markt', city: '', url: 'https://markt.example/programm' }];
const PROGRAM = {
  cinemas: CINEMAS, today: TODAY, days: [TODAY, SUN, '2026-12-28'], failed: [], old: [],
  films: [
    { title: 'Avengers', genre: 'Action', fsk: null, minutes: 150, poster: 'https://posters.example/a.jpg', anime_id: null,
      shows: ['14:00', '15:00', '16:00', '17:00', '18:00', '19:00', '20:00'].map((time, i) => show(`cinestar:1:${i}`, 'cinestar:1', `${SUN}T${time}`, i === 0 ? ['3D'] : [])) },
    { title: 'Dune', genre: 'Science Fiction', fsk: 12, minutes: 160, poster: null, anime_id: 5,
      shows: [show('cinestar:1:90', 'cinestar:1', `${SUN}T20:05`, ['OV']), show('own:7', 'own:4', `${SUN}T20:30`, ['OmU'], { url: 'https://markt.example/programm' })] }
  ]
};
const LIST = {
  cinemas: [{ key: 'cinestar:1', name: 'CineStar Beispielstadt', city: 'Beispielstadt' }, { key: 'cinestar:2', name: 'CineStar Neudorf', city: 'Neudörf' }],
  chosen: ['cinestar:1'], own: [{ id: 4, name: 'Kino am Markt', url: 'https://markt.example/programm' }]
};
const VISIT = { id: 31, show_id: 'cinestar:1:90', own_cinema_id: null, cinema_name: 'CineStar Beispielstadt', title: 'Dune', at: `${SUN}T20:05`, minutes: 160, tags: ['OV'], url: null, anime_id: 5, cover_image: null, in_calendar: true };
const ENTRIES = [
  { id: 5, title: 'Dune', kind: 'movie', my_progress: { status: 'Geplant' } },
  { id: 6, title: 'Dune Drifter', kind: 'movie', my_progress: { status: 'Abgebrochen' } },
  { id: 7, title: 'Dune Prophecy', kind: 'tv', my_progress: { status: 'Schaue' } }
];

let calls;
let answers;
beforeEach(() => {
  calls = [];
  answers = {
    'GET /api/cinema/program': PROGRAM,
    'GET /api/cinema/cinemas': LIST,
    'GET /api/cinema/visits': { visits: [VISIT] },
    'PUT /api/cinema/me': { ...LIST, chosen: ['cinestar:1', 'cinestar:2'] },
    'POST /api/cinema/own': { cinema: { id: 9, name: 'Filmpalast', url: null } },
    'DELETE /api/cinema/own/4': { cinema: LIST.own[0] },
    'POST /api/cinema/visits': { visit: VISIT },
    'PUT /api/cinema/visits/7': { visit: { ...VISIT, id: 7 } },
    'DELETE /api/cinema/visits/31': { visit: VISIT },
    'DELETE /api/cinema/visits/7': { visit: { ...VISIT, id: 7, show_id: null, own_cinema_id: 4, at: `${SUN}T20:30`, tags: ['OmU'], in_calendar: false } },
    'GET /api/films/releases': { events: [{ anime_id: 8, title: 'Panem', date: SUN, type: 'cinema', country: 'DE' }, { anime_id: 9, title: 'Disc-Film', date: '2026-12-29', type: 'disc', country: 'DE' }] }
  };
  vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
    const method = options.method || 'GET';
    const path = String(url).replace(/^https?:\/\/[^/]+/, '').split('?')[0];
    calls.push({ method, path, body: options.body ? JSON.parse(options.body) : null });
    const answer = answers[`${method} ${path}`];
    if (typeof answer === 'function') return answer();
    return answer ? fakeResponse(200, answer) : fakeResponse(404, { error: 'fehlt' });
  }));
  vi.stubGlobal('confirm', vi.fn(() => true));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const sent = (method, path) => calls.filter((c) => c.method === method && c.path === path);
const panel = () => render(<><CinemaPanel entries={ENTRIES} onOpenTitle={() => {}} /><Toaster /></>);

describe('cinemaLabels', () => {
  it('names days and times as the cinema has them', () => {
    expect(dayLabel(TODAY, TODAY)).toEqual(['Heute', '26.12.']);
    expect(dayLabel(SUN, TODAY)).toEqual(['So', '27.12.']);
    expect(dayLabel('2027-01-01', TODAY)[1]).toBe('01.01.');
    expect(timeText(`${SUN}T20:30`)).toBe('20:30');
    expect(whenText(`${SUN}T20:30`)).toBe('Sonntag, 27. Dezember 2026, 20:30 Uhr');
  });

  it('finds cinemas by town or name, also without umlauts, and films of the own list that can run in a cinema', () => {
    expect(findCinemas(LIST.cinemas, 'neudorf').map((c) => c.key)).toEqual(['cinestar:2']);
    expect(findCinemas(LIST.cinemas, 'cinestar beispiel').map((c) => c.key)).toEqual(['cinestar:1']);
    expect(findCinemas(LIST.cinemas, '')).toHaveLength(2);
    expect(findOwnFilms(ENTRIES, 'dune').map((e) => e.id)).toEqual([5]);
    expect(findOwnFilms(ENTRIES, ' ')).toEqual([]);
  });

  it('groups a day by film and cinema, the own list first', () => {
    const films = filmsOfDay(PROGRAM, SUN);
    expect(films.map((f) => f.title)).toEqual(['Dune', 'Avengers']);
    expect(films[0].groups.map((g) => g.cinema.name)).toEqual(['CineStar Beispielstadt', 'Kino am Markt']);
    expect(filmsOfDay(PROGRAM, SUN, { original: true }).map((f) => f.title)).toEqual(['Dune']);
    expect(filmsOfDay(PROGRAM, SUN, { cinema: 'own:4' })[0].groups).toHaveLength(1);
    expect(filmsOfDay(PROGRAM, TODAY)).toEqual([]);
    expect(firstDay(PROGRAM)).toBe(SUN);
    expect(firstDay({ ...PROGRAM, films: [] })).toBe(TODAY);
  });
});

describe('CinemaPanel', () => {
  it('asks for cinemas first and adds one with a tap', async () => {
    answers['GET /api/cinema/program'] = { ...PROGRAM, cinemas: [], films: [] };
    answers['GET /api/cinema/cinemas'] = { ...LIST, chosen: [], own: [] };
    panel();
    expect(await screen.findByText('Welche Kinos besuchst du?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Kinos wählen' }));
    const dialog = await screen.findByTestId('cinema-choose-dialog');
    fireEvent.change(await within(dialog).findByLabelText('Kino suchen'), { target: { value: 'Neudorf' } });
    expect(within(dialog).queryByText('CineStar Beispielstadt')).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'CineStar Neudorf hinzufügen' }));
    await waitFor(() => expect(sent('PUT', '/api/cinema/me')[0].body).toEqual({ cinemas: ['cinestar:2'] }));
    expect(await within(dialog).findByText('Deine Kinos')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Schließen' }));
    await waitFor(() => expect(sent('GET', '/api/cinema/program')).toHaveLength(2));
  });

  it('adds an own cinema and asks before one goes with its films', async () => {
    panel();
    fireEvent.click(await screen.findByRole('button', { name: 'Kinos wählen' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Eigenes Kino' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Filmpalast' } });
    fireEvent.click(screen.getByRole('button', { name: 'Kino anlegen' }));
    expect(await screen.findByRole('button', { name: 'Filmpalast bearbeiten' })).toBeTruthy();
    expect(sent('POST', '/api/cinema/own')[0].body).toEqual({ name: 'Filmpalast', url: '' });
    fireEvent.click(screen.getByRole('button', { name: 'Kino am Markt entfernen' }));
    await waitFor(() => expect(sent('DELETE', '/api/cinema/own/4')).toHaveLength(1));
    expect(window.confirm).toHaveBeenCalledWith('Die Filme, die du dort eingetragen hast, werden mit gelöscht.');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Kino am Markt entfernen' })).toBeNull());
  });

  it('opens with the first day something runs on, filters, and shows the rest of the times on demand', async () => {
    panel();
    const films = () => screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    await screen.findByText('Avengers');
    expect(films()).toEqual(['Dune', 'Avengers']);
    expect(screen.getByRole('button', { name: 'So 27.12.' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByRole('button', { name: '20:00' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '+ 1 weitere' }));
    expect(screen.getByRole('button', { name: '20:00' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Nur meine Liste 1' }));
    expect(films()).toEqual(['Dune']);
    fireEvent.click(screen.getByRole('button', { name: 'Heute 26.12.' }));
    expect(screen.getByText('An diesem Tag passt nichts zu deiner Auswahl.')).toBeTruthy();
    // a poster from outside never tells the site where it is shown
    fireEvent.click(screen.getByRole('button', { name: 'So 27.12.' }));
    fireEvent.click(screen.getByRole('button', { name: 'Nur meine Liste 1' }));
    expect(document.querySelector('img[src="https://posters.example/a.jpg"]').getAttribute('referrerpolicy')).toBe('no-referrer');
  });

  it('links to the tickets and puts a showing into the calendar, with undo', async () => {
    panel();
    fireEvent.click(await screen.findByRole('button', { name: /20:05/ }));
    const dialog = screen.getByTestId('cinema-show-dialog');
    expect(within(dialog).getByText('CineStar Beispielstadt, Originalton')).toBeTruthy();
    const link = within(dialog).getByRole('link', { name: 'Karten bei CineStar kaufen' });
    expect(link.getAttribute('href')).toBe('https://tickets.example/cinestar:1:90');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(within(dialog).queryByRole('button', { name: 'Löschen' })).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'In meinen Kalender' }));
    await waitFor(() => expect(sent('POST', '/api/cinema/visits')[0].body).toEqual({ show_id: 'cinestar:1:90' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Rückgängig' }));
    await waitFor(() => expect(sent('DELETE', '/api/cinema/visits/31')).toHaveLength(1));
  });

  it('types a film into an own cinema, with a suggestion from the own list', async () => {
    panel();
    expect((await screen.findByRole('link', { name: 'Programm von Kino am Markt öffnen' })).getAttribute('href')).toBe('https://markt.example/programm');
    fireEvent.click(screen.getByRole('button', { name: 'Film eintragen' }));
    fireEvent.change(screen.getByLabelText('Film'), { target: { value: 'dun' } });
    fireEvent.click(within(screen.getByRole('list', { name: 'Vorschläge' })).getByRole('button', { name: /^Dune/ }));
    expect(screen.queryByRole('list', { name: 'Vorschläge' })).toBeNull();
    expect(screen.getByLabelText('Tag').value).toBe(SUN);
    fireEvent.change(screen.getByLabelText('Uhrzeit'), { target: { value: '18:45' } });
    fireEvent.click(screen.getByRole('button', { name: 'OmU' }));
    fireEvent.click(screen.getByRole('button', { name: '3D' }));
    fireEvent.click(screen.getByRole('button', { name: 'OV' }));
    fireEvent.click(screen.getByRole('button', { name: 'Eintragen' }));
    await waitFor(() => expect(sent('POST', '/api/cinema/visits')[0].body)
      .toEqual({ title: 'Dune', anime_id: 5, date: SUN, time: '18:45', tags: ['OV', '3D'], in_calendar: true, own_cinema_id: 4 }));
    await waitFor(() => expect(screen.queryByTestId('cinema-showing-form')).toBeNull());
  });

  it('changes and deletes an own entry; the undo brings it back as it was', async () => {
    panel();
    fireEvent.click(await screen.findByRole('button', { name: /20:30/ }));
    expect(screen.getByRole('link', { name: 'Seite von Kino am Markt öffnen' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Ändern' }));
    expect(screen.getByLabelText('Uhrzeit').value).toBe('20:30');
    expect(screen.getByLabelText('In meinen Kalender').checked).toBe(false);
    fireEvent.change(screen.getByLabelText('Uhrzeit'), { target: { value: '21:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(sent('PUT', '/api/cinema/visits/7')[0].body).toMatchObject({ title: 'Dune', time: '21:00', tags: ['OmU'], in_calendar: false }));
    await waitFor(() => expect(screen.queryByTestId('cinema-showing-form')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: /20:30/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Löschen' }));
    await waitFor(() => expect(sent('DELETE', '/api/cinema/visits/7')).toHaveLength(1));
    fireEvent.click(await screen.findByRole('button', { name: 'Rückgängig' }));
    await waitFor(() => expect(sent('POST', '/api/cinema/visits')[0].body)
      .toEqual({ own_cinema_id: 4, title: 'Dune', date: SUN, time: '20:30', tags: ['OmU'], in_calendar: false, anime_id: 5 }));
  });

  it('says which cinema does not answer, and offers another try without any answer', async () => {
    answers['GET /api/cinema/program'] = { ...PROGRAM, failed: ['cinestar:1'], films: [] };
    panel();
    expect(await screen.findByText(/Gerade kein Programm von: CineStar Beispielstadt\./)).toBeTruthy();
    cleanup();
    answers['GET /api/cinema/program'] = null;
    panel();
    const alert = await screen.findByRole('alert');
    answers['GET /api/cinema/program'] = PROGRAM;
    fireEvent.click(within(alert).getByRole('button', { name: 'Erneut versuchen' }));
    expect(await screen.findByText('Avengers')).toBeTruthy();
  });
});

describe('where the module shows', () => {
  const props = { onTab: () => {}, entries: [], user: null, canEdit: false, onOpenTitle: () => {}, onWatch: () => {}, listProps: { list: [], loaded: true, canEdit: false, user: null, sources: [], onRetry: () => {} } };
  it('brings the tab "Im Kino" only while it is on', async () => {
    const view = render(<FilmsView {...props} tab="kino" cinema />);
    expect(screen.getByRole('tab', { name: 'Im Kino' }).getAttribute('aria-selected')).toBe('true');
    expect(await screen.findByText('Avengers')).toBeTruthy();
    view.rerender(<FilmsView {...props} tab="kino" />);
    expect(screen.queryByRole('tab', { name: 'Im Kino' })).toBeNull();
    expect(screen.getByRole('tab', { name: 'Liste' }).getAttribute('aria-selected')).toBe('true');
  });

  it('puts the own showings among "Film-Termine" and takes one out again', async () => {
    render(<><FilmReleasesView onOpenTitle={() => {}} cinema /><Toaster /></>);
    await screen.findByText('Dein Termin');
    await screen.findByText('Panem');
    const rows = screen.getAllByRole('listitem').filter((li) => li.querySelector('time'));
    expect(rows).toHaveLength(3);
    expect(rows[0].textContent).toContain('20:05 Uhr');
    expect(rows[0].textContent).toContain('CineStar Beispielstadt · Originalton');
    fireEvent.click(screen.getByRole('button', { name: 'Dune aus dem Kalender nehmen' }));
    await waitFor(() => expect(sent('DELETE', '/api/cinema/visits/31')).toHaveLength(1));
  });

  it('asks for no showings while the module is off', async () => {
    render(<FilmReleasesView onOpenTitle={() => {}} />);
    await screen.findByText('Panem');
    expect(sent('GET', '/api/cinema/visits')).toHaveLength(0);
  });
});
