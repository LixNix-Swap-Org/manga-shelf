// "Wo du angemeldet bist" in Konto → Geräte (components/modals/SignInsList.jsx).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { fakeResponse } from './fakeResponse';
import { recordToasts } from './toastLog';
import SignInsList, { APP_REMINDER_HOUR, activityText, bellText, groupBellText, groupSignIns } from '../components/modals/SignInsList';
import { REMINDER_HOUR } from '../app/reminders/reminderPlan';

const NOW = Date.UTC(2026, 11, 7, 12, 0);
const HOUR = 3600 * 1000;

const answer = () => ({
  sessions: [
    { id: 4, current: true, device: 'Chrome · Windows', app: false, created_at: Date.UTC(2026, 11, 2, 9), last_seen_at: NOW, push: { hour: 9, mode: 'day' }, reminders: null },
    { id: 3, current: false, device: 'App · Android', app: true, created_at: Date.UTC(2026, 10, 14, 9), last_seen_at: NOW - 2 * HOUR, push: null, reminders: true },
    { id: 2, current: false, device: 'Firefox · Linux', app: false, created_at: Date.UTC(2026, 10, 30, 9), last_seen_at: NOW - 3 * 24 * HOUR, push: null, reminders: null }
  ],
  push_only: [{ id: 9, device: null, hour: 18, mode: 'eve', last_day: null }]
});

function serve({ list = answer, del = () => fakeResponse(200, { success: true }) } = {}) {
  const fetchMock = vi.fn(async (url, init = {}) => {
    const method = init.method || 'GET';
    if (url === '/api/auth/sessions' && method === 'GET') return fakeResponse(200, list());
    if (method === 'DELETE') return del(url);
    return fakeResponse(404, { error: 'Nicht gefunden' });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

let toasts;
beforeEach(() => { toasts = recordToasts(); });
afterEach(() => {
  toasts.stop();
  vi.unstubAllGlobals();
});

const rows = async () => within(await screen.findByRole('list', { name: 'Wo du angemeldet bist' })).getAllByRole('listitem');

describe('SignInsList', () => {
  it('lists every sign-in with activity, since when and the bell; this device has no button', async () => {
    serve();
    render(<SignInsList now={NOW} />);
    const items = await rows();
    expect(items).toHaveLength(4);
    expect(items[0].textContent).toContain('Chrome · Windows');
    expect(items[0].textContent).toContain('Dieses Gerät');
    expect(items[0].textContent).toContain('gerade aktiv · angemeldet seit 02.12.2026');
    expect(items[0].textContent).toContain('Push an · Am Erscheinungstag, 09:00');
    expect(within(items[0]).queryByRole('button')).toBeNull();
    expect(items[0].textContent).toContain('Abmelden über das Menü');
    expect(items[1].textContent).toContain('App · Android');
    expect(items[1].textContent).toContain('Erinnerungen an · 09:00');
    expect(items[1].textContent).toContain('zuletzt aktiv vor 2 Std.');
    expect(items[2].textContent).not.toContain('an ·');
    expect(items[3].textContent).toContain('Unbekannter Browser');
    expect(items[3].textContent).toContain('nicht mehr angemeldet, bekommt aber noch Mitteilungen');
    expect(items[3].textContent).toContain('Push an · Am Tag davor, 18:00');
  });

  it('"Abmelden" asks once, then ends that sign-in and loads the list again', async () => {
    let loads = 0;
    const fetchMock = serve({ list: () => { loads++; return answer(); } });
    render(<SignInsList now={NOW} />);
    await rows();
    fireEvent.click(screen.getByRole('button', { name: 'App · Android abmelden' }));
    const ask = screen.getByRole('group', { name: 'App · Android abmelden?' });
    expect(ask.textContent).toContain('fragt dort beim nächsten Öffnen wieder nach dem Passwort');
    fireEvent.click(within(ask).getByRole('button', { name: 'Abbrechen' }));
    expect(screen.queryByRole('group')).toBeNull();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Firefox · Linux abmelden' }));
    const again = screen.getByRole('group', { name: 'Firefox · Linux abmelden?' });
    expect(again.textContent).toContain('bekommt keine Mitteilungen mehr');
    fireEvent.click(within(again).getByRole('button', { name: 'Abmelden' }));
    await waitFor(() => expect(toasts.messages('success')).toContain('Firefox · Linux ist abgemeldet.'));
    expect(fetchMock.mock.calls.find(([, init]) => init?.method === 'DELETE')[0]).toBe('/api/auth/sessions/2');
    expect(loads).toBe(2);
  });

  it('a browser with push but no sign-in can be removed; failures say so', async () => {
    const fetchMock = serve({ del: (url) => (url.startsWith('/api/push/') ? fakeResponse(200, { success: true }) : fakeResponse(404, { error: 'Anmeldung nicht gefunden' })) });
    render(<SignInsList now={NOW} />);
    await rows();
    fireEvent.click(screen.getByRole('button', { name: 'Mitteilungen an Unbekannter Browser beenden' }));
    await waitFor(() => expect(toasts.messages('success')).toContain('Unbekannter Browser bekommt keine Mitteilungen mehr.'));
    expect(fetchMock.mock.calls.find(([, init]) => init?.method === 'DELETE')[0]).toBe('/api/push/subscriptions/9');

    fireEvent.click(screen.getByRole('button', { name: 'App · Android abmelden' }));
    fireEvent.click(within(screen.getByRole('group')).getByRole('button', { name: 'Abmelden' }));
    await waitFor(() => expect(toasts.messages('error').join(' ')).toContain('Anmeldung nicht gefunden'));
  });

  it('a failed load says so', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => fakeResponse(500, { error: 'kaputt' })));
    render(<SignInsList now={NOW} />);
    expect(await screen.findByText('Die Anmeldungen konnten nicht geladen werden.')).toBeTruthy();
  });

  it('helpers: activity, bell, and the app hour matches the planner', () => {
    expect(APP_REMINDER_HOUR).toBe(REMINDER_HOUR);
    expect(activityText({ current: false, last_seen_at: NOW - 60 * 1000 }, NOW)).toBe('gerade aktiv');
    expect(activityText({ current: false, last_seen_at: NOW - 30 * 60 * 1000 }, NOW)).toBe('zuletzt aktiv vor 30 Min.');
    expect(bellText({ push: null, reminders: false })).toBeNull();
    expect(bellText({ push: { hour: 7, mode: 'week' } })).toBe('Push an · Einmal pro Woche (montags), 07:00');
  });
});

const DAY = 24 * HOUR;
const session = (id, device, extra = {}) => ({ id, current: false, device, app: false, created_at: NOW - id * DAY, last_seen_at: NOW - id * HOUR, push: null, reminders: null, ...extra });
// this device, five more "Chrome · Windows" (one of them before this device in the answer), two apps, one Firefox
const crowded = () => ({
  sessions: [
    session(2, 'Chrome · Windows'),
    { ...session(1, 'Chrome · Windows', { push: { hour: 9, mode: 'day' } }), current: true, last_seen_at: NOW },
    session(3, 'App · Android', { app: true, reminders: true }),
    session(4, 'Chrome · Windows', { push: { hour: 18, mode: 'eve' } }),
    session(5, 'Firefox · Linux'),
    session(6, 'Chrome · Windows'),
    session(7, 'App · Android', { app: true, reminders: true }),
    session(8, 'Chrome · Windows'),
    session(9, 'Chrome · Windows')
  ],
  push_only: []
});

describe('SignInsList: sign-ins of the same name', () => {
  it('this device stays alone on top; the others of one name are one row with count, newest activity, oldest start and bell', async () => {
    serve({ list: crowded });
    render(<SignInsList now={NOW} />);
    const items = await rows();
    expect(items).toHaveLength(4);
    expect(items[0].textContent).toContain('Dieses Gerät');
    const [windows, apps, firefox] = items.slice(1);
    expect(windows.textContent).toContain('Chrome · Windows');
    expect(windows.textContent).toContain('5 Anmeldungen');
    expect(windows.textContent).toContain('zuletzt aktiv vor 2 Std. · älteste seit 28.11.2026');
    expect(windows.textContent).toContain('Push an, nicht bei allen · Am Tag davor, 18:00');
    expect(apps.textContent).toContain('2 Anmeldungen');
    expect(apps.textContent).toContain('Erinnerungen an · 09:00');
    expect(apps.textContent).not.toContain('nicht bei allen');
    expect(firefox.textContent).not.toContain('Anmeldungen');
    expect(within(firefox).getByRole('button', { name: 'Firefox · Linux abmelden' })).toBeTruthy();
  });

  it('"Einzeln zeigen" lists the sign-ins of the row, each with its own "Abmelden"', async () => {
    const fetchMock = serve({ list: crowded });
    render(<SignInsList now={NOW} />);
    const windows = (await rows())[1];
    const toggle = within(windows).getByRole('button', { name: 'Einzeln zeigen' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.textContent).toContain('Einzeln ausblenden');
    const single = within(windows).getByRole('list', { name: 'Anmeldungen von Chrome · Windows' });
    const each = within(single).getAllByRole('listitem');
    expect(each).toHaveLength(5);
    expect(each[1].textContent).toContain('Push an · Am Tag davor, 18:00');
    fireEvent.click(within(each[0]).getByRole('button', { name: 'Chrome · Windows abmelden' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Chrome · Windows abmelden?' })).getByRole('button', { name: 'Abmelden' }));
    await waitFor(() => expect(toasts.messages('success')).toContain('Chrome · Windows ist abgemeldet.'));
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'DELETE').map(([url]) => url)).toEqual(['/api/auth/sessions/2']);
  });

  it('"Alle abmelden" asks once, then ends every sign-in of the row and loads the list again; a failure says so', async () => {
    let loads = 0;
    const fetchMock = serve({
      list: () => { loads++; return crowded(); },
      del: (url) => (url.endsWith('/6') && loads > 1 ? fakeResponse(500, { error: 'kaputt' }) : fakeResponse(200, { success: true }))
    });
    render(<SignInsList now={NOW} />);
    const windows = (await rows())[1];
    fireEvent.click(within(windows).getByRole('button', { name: 'Alle Anmeldungen von Chrome · Windows abmelden' }));
    const ask = screen.getByRole('group', { name: 'Alle Anmeldungen von Chrome · Windows abmelden?' });
    expect(ask.textContent).toContain('die Mitteilungen an diese Browser hören auf');
    fireEvent.click(within(ask).getByRole('button', { name: 'Abbrechen' }));
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false);

    fireEvent.click(within(windows).getByRole('button', { name: 'Alle Anmeldungen von Chrome · Windows abmelden' }));
    fireEvent.click(within(screen.getByRole('group')).getByRole('button', { name: 'Alle abmelden' }));
    await waitFor(() => expect(toasts.messages('success')).toContain('Alle Anmeldungen von Chrome · Windows sind abgemeldet.'));
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'DELETE').map(([url]) => url))
      .toEqual(['/api/auth/sessions/2', '/api/auth/sessions/4', '/api/auth/sessions/6', '/api/auth/sessions/8', '/api/auth/sessions/9']);
    expect(loads).toBe(2);

    const apps = (await rows())[2];
    fireEvent.click(within(apps).getByRole('button', { name: 'Alle Anmeldungen von App · Android abmelden' }));
    expect(screen.getByRole('group').textContent).toContain('Die Apps fragen dort beim nächsten Öffnen wieder nach dem Passwort');
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    fireEvent.click(within((await rows())[1]).getByRole('button', { name: 'Alle Anmeldungen von Chrome · Windows abmelden' }));
    fireEvent.click(within(screen.getByRole('group')).getByRole('button', { name: 'Alle abmelden' }));
    await waitFor(() => expect(toasts.messages('error')).toContain('Nicht alle Anmeldungen von Chrome · Windows konnten abgemeldet werden.'));
    expect(loads).toBe(3);
  });

  it('helpers: grouping keeps apps and browsers apart and the order of first sight', () => {
    const groups = groupSignIns([
      session(1, 'Chrome · Android'),
      session(2, null),
      session(3, 'Chrome · Android', { app: true }),
      session(4, null),
      { ...session(5, 'Chrome · Android'), current: true },
      session(6, 'Chrome · Android')
    ]);
    expect(groups.map((g) => g.sessions.map((s) => s.id))).toEqual([[5], [1, 6], [2, 4], [3]]);
    expect(groupBellText([session(1, 'x'), session(2, 'x')])).toBeNull();
    expect(groupBellText([session(1, 'x', { push: { hour: 7, mode: 'week' } }), session(2, 'x', { push: { hour: 9, mode: 'day' } })]))
      .toBe('Push an · Einmal pro Woche (montags), 07:00');
    expect(groupBellText([session(1, 'x', { app: true }), session(2, 'x', { app: true, reminders: true })])).toBe('Erinnerungen an, nicht bei allen · 09:00');
  });
});
