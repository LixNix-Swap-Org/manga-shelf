// Covers the account modal, including local mode and source guides.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'module';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { fakeResponse } from './fakeResponse';

const mode = vi.hoisted(() => ({ local: false }));
vi.mock('../utils/api', async (importOriginal) => ({ ...(await importOriginal()), isLocalMode: () => mode.local }));

import AccountModal from '../components/modals/AccountModal';
import { setOpenExternal } from '../app/openExternal';
import { keyFormatError, stepLink, listSyncText } from '../components/modals/ApiKeyCard';
import { recordToasts } from './toastLog';
import { ANIME_SYNC_EVENT } from '../utils/shareIntake';

// the real guides as the server sends them (GET /api/sources/guides)
const GUIDES = JSON.parse(JSON.stringify(createRequire(import.meta.url)('../../../core/sources/guides.js').GUIDES));
const TOKEN = `eyJ0eXAiOiJKV1QifQ.${'a'.repeat(80)}.${'b'.repeat(30)}`;
const state = (provider, extra = {}) => ({ provider, configured: false, from_env: false, label: null, last4: null, allow_background: false, last_ok_at: null, last_error: null, ...extra });

function serve(extra = () => undefined) {
  const fetchMock = vi.fn(async (url, init = {}) => {
    const custom = extra(url, init);
    if (custom) return custom;
    if (url === '/api/sources/guides') return fakeResponse(200, GUIDES);
    if (url === '/api/auth/api-keys') return fakeResponse(200, [state('anilist'), state('mal')]);
    if (url === '/api/admin/api-keys') return fakeResponse(200, { keys: [state('mal', { configured: true, from_env: true, label: 'aus der Umgebung gesetzt' }), state('google_books')], users_with_keys: 1 });
    if (url === '/api/auth/api-keys/anilist' && init.method === 'PUT') return fakeResponse(200, state('anilist', { configured: true, label: 'kim-al', last4: TOKEN.slice(-4) }));
    return fakeResponse(404, { error: 'Nicht gefunden' });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

/** Opens the collapsed row of a key (its heading holds the button) and returns the row. */
const expandKey = async (name, scope = document.body) => {
  const heading = await within(scope).findByRole('heading', { name });
  const toggle = within(heading).getByRole('button', { name });
  if (toggle.getAttribute('aria-expanded') !== 'true') fireEvent.click(toggle);
  return heading.closest('section');
};

const openKeys = async (user, props = {}) => {
  render(<AccountModal isOpen onClose={vi.fn()} user={user} initialTab="services" {...props} />);
  return expandKey('AniList');
};

afterEach(() => {
  vi.unstubAllGlobals();
  mode.local = false;
});

describe('AccountModal: API keys', () => {
  it('the keys tab carries the TMDB notice for every user', async () => {
    serve();
    await openKeys({ id: 2, role: 'editor' });
    expect(screen.getByTestId('tmdb-attribution').textContent).toContain('nicht von TMDB unterstützt oder zertifiziert');
  });

  it('sends the secret only to PUT /api/auth/api-keys/:provider and empties the field after success', async () => {
    const fetchMock = serve();
    const card = await openKeys({ id: 2, role: 'editor' });
    const field = within(card).getByLabelText(/Zugriffstoken/);
    expect(field.getAttribute('type')).toBe('password');
    expect(field.getAttribute('autocomplete')).toBe('off');
    fireEvent.change(field, { target: { value: TOKEN } });
    fireEvent.click(within(card).getByLabelText('Auch für automatische Aktualisierungen verwenden'));
    fireEvent.click(within(card).getByRole('button', { name: 'Prüfen & speichern' }));
    await waitFor(() => expect(within(card).getByTestId('key-state').textContent).toMatch(/verbunden als kim-al/));
    expect(field.value).toBe('');
    const withSecret = fetchMock.mock.calls.filter(([, init]) => init?.body && String(init.body).includes(TOKEN));
    expect(withSecret).toHaveLength(1);
    expect(withSecret[0][0]).toBe('/api/auth/api-keys/anilist');
    expect(withSecret[0][1].method).toBe('PUT');
    expect(JSON.parse(withSecret[0][1].body)).toEqual({ secret: TOKEN, allow_background: true });
  });

  it('the format check blocks the request; the sign-in link comes from the client id', async () => {
    const fetchMock = serve();
    const card = await openKeys({ id: 2, role: 'editor' });
    fireEvent.change(within(card).getByLabelText(/Zugriffstoken/), { target: { value: 'kurz' } });
    fireEvent.click(within(card).getByRole('button', { name: 'Prüfen & speichern' }));
    expect(within(card).getByRole('alert').textContent).toMatch(/drei durch Punkte getrennte Teile/);
    expect(fetchMock.mock.calls.some(([u, i]) => u.startsWith('/api/auth/api-keys/') && i?.method === 'PUT')).toBe(false);

    fireEvent.click(within(card).getByRole('button', { name: /Schritt-für-Schritt-Anleitung/ }));
    expect(within(card).getByRole('link', { name: /anilist\.co\/settings\/developer/ }).getAttribute('target')).toBe('_blank');
    expect(within(card).getByText('https://anilist.co/api/v2/oauth/pin')).toBeTruthy();
    expect(within(card).queryByTestId('authorize-link')).toBeNull();
    fireEvent.change(within(card).getByLabelText('Client-ID'), { target: { value: '4242' } });
    expect(within(card).getByTestId('authorize-link').getAttribute('href')).toBe('https://anilist.co/api/v2/oauth/authorize?client_id=4242&response_type=token');
    expect(within(card).getByText(/Zugriff auf dein AniList-Konto/)).toBeTruthy();
  });

  it('keys are closed rows with their state; a tap opens the guide and the field', async () => {
    serve();
    render(<AccountModal isOpen onClose={vi.fn()} user={{ id: 2, role: 'editor' }} initialTab="services" />);
    const heading = await screen.findByRole('heading', { name: 'MyAnimeList' });
    const row = heading.closest('section');
    const toggle = within(heading).getByRole('button', { name: 'MyAnimeList' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(within(row).getByTestId('key-state').textContent).toBe('nicht verbunden');
    expect(document.getElementById(toggle.getAttribute('aria-describedby')).textContent).toBe('nicht verbunden');
    expect(within(row).queryByRole('button', { name: 'Prüfen & speichern' })).toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(within(row).getByRole('button', { name: 'Prüfen & speichern' })).toBeTruthy();
    expect(screen.getByText('Nur für dich')).toBeTruthy();
  });

  it('admins see the state of the instance keys and the way to System → Quellen, others do not', async () => {
    serve();
    const onClose = vi.fn();
    const opened = [];
    const onOpen = (e) => opened.push(e.detail);
    window.addEventListener('mangashelf:open-system', onOpen);
    try {
      await openKeys({ id: 1, role: 'admin' }, { onClose });
      const instance = await screen.findByTestId('instance-keys');
      expect(screen.getByRole('heading', { name: 'Schlüssel für alle' })).toBeTruthy();
      expect(within(instance).getByTestId('instance-keys-state').textContent).toBe('Verbunden: MyAnimeList · Nicht verbunden: Google Books');
      expect(within(instance).queryByTestId('instance-keys-failing')).toBeNull();
      // the keys themselves are no longer here, only in the system dialog
      expect(screen.queryByRole('heading', { name: 'Google Books' })).toBeNull();
      fireEvent.click(within(instance).getByRole('button', { name: 'System öffnen' }));
      expect(onClose).toHaveBeenCalled();
      expect(opened).toEqual([{ section: 'sources' }]);
    } finally {
      window.removeEventListener('mangashelf:open-system', onOpen);
    }
  });

  it('an instance key with an error is not "Verbunden" but a red line of its own', async () => {
    serve((url) => (url === '/api/admin/api-keys'
      ? fakeResponse(200, { keys: [
        state('mal', { configured: true, last4: 'beef' }),
        state('tmdb', { configured: true, last4: 'cafe', last_error: 'Schlüssel nicht mehr lesbar, bitte neu eintragen' }),
        state('google_books')
      ], users_with_keys: 0 })
      : undefined));
    await openKeys({ id: 1, role: 'admin' });
    const instance = await screen.findByTestId('instance-keys');
    expect(within(instance).getByTestId('instance-keys-state').textContent).toBe('Verbunden: MyAnimeList · Nicht verbunden: Google Books');
    const failing = within(instance).getByTestId('instance-keys-failing');
    expect(failing.textContent).toBe('Mit Fehler: TMDB, bitte unter System → Quellen prüfen');
    expect(failing.className).toContain('text-rose-300');
  });

  it('card headings follow the outline (h4 under the section h3 below the dialog h2) and regions have unique names', async () => {
    serve();
    await openKeys({ id: 1, role: 'admin' });
    await screen.findByTestId('instance-keys');
    expect(screen.getByRole('heading', { name: 'Einstellungen' }).tagName).toBe('H2');
    expect(screen.getByRole('heading', { name: 'Deine Schlüssel' }).tagName).toBe('H3');
    expect(screen.getByRole('heading', { name: 'AniList' }).tagName).toBe('H4');
    const names = screen.getAllByRole('region').map((r) => r.getAttribute('aria-label')).filter(Boolean);
    expect(names).toEqual(expect.arrayContaining(['AniList (persönlich)', 'MyAnimeList (persönlich)']));
    expect(new Set(names).size).toBe(names.length);
  });

  it('visitors keep their own keys but get no instance section', async () => {
    const fetchMock = serve();
    await openKeys({ id: 3, role: 'visitor' });
    expect(screen.queryByTestId('instance-keys')).toBeNull();
    expect(fetchMock.mock.calls.some(([u]) => u === '/api/admin/api-keys')).toBe(false);
  });

  it('shows the refusal of the provider without storing anything', async () => {
    serve((url, init) => (url === '/api/auth/api-keys/anilist' && init.method === 'PUT' ? fakeResponse(400, { error: 'AniList lehnt den Token ab (401)' }) : undefined));
    const card = await openKeys({ id: 2, role: 'editor' });
    const field = within(card).getByLabelText(/Zugriffstoken/);
    fireEvent.change(field, { target: { value: TOKEN } });
    fireEvent.click(within(card).getByRole('button', { name: 'Prüfen & speichern' }));
    expect((await within(card).findByRole('alert')).textContent).toBe('AniList lehnt den Token ab (401)');
    expect(field.value).toBe(TOKEN);
    expect(within(card).getByTestId('key-state').textContent).toBe('nicht verbunden');
  });

  it('format helpers match core/sources/guides.js', () => {
    expect(keyFormatError(GUIDES[1], '0123456789abcdef0123456789abcdef')).toBeNull();
    expect(keyFormatError(GUIDES[1], '')).toBe('Bitte Client-ID eingeben.');
    expect(stepLink(GUIDES[0].steps.find((st) => st.linkTemplate), { client_id: 'x1' }, GUIDES[0].steps)).toBeNull();
  });
});

describe('AccountModal: AniList list sync', () => {
  const sync = (extra = {}) => ({ anilist: { enabled: false, external_user_id: null, last_synced_at: null, last_error: null, last_report: null, available: true, ...extra } });
  const withSync = (handlers = {}) => serve((url, init) => {
    if (url === '/api/auth/api-keys') return fakeResponse(200, [state('anilist', { configured: true, label: 'kim-al' }), state('mal')]);
    const key = `${init.method || 'GET'} ${url}`;
    return handlers[key] ? handlers[key](init) : undefined;
  });

  it('the switch sits in the configured personal AniList card only; switching it on sends PUT /api/anime/sync', async () => {
    const fetchMock = withSync({
      'GET /api/anime/sync': () => fakeResponse(200, sync()),
      'PUT /api/anime/sync': () => fakeResponse(200, sync({ enabled: true, external_user_id: 77 }))
    });
    const card = await openKeys({ id: 2, role: 'editor' });
    const box = await within(card).findByLabelText('AniList-Liste abgleichen');
    expect(box.getAttribute('aria-describedby')).toBeTruthy();
    expect(document.getElementById(box.getAttribute('aria-describedby')).textContent).toMatch(/nie rückwärts/);
    expect(screen.getAllByLabelText('AniList-Liste abgleichen')).toHaveLength(1);
    expect(within(card).queryByRole('button', { name: /Jetzt abgleichen/ })).toBeNull();
    fireEvent.click(box);
    expect(await within(card).findByText('noch nicht abgeglichen')).toBeTruthy();
    expect(box.checked).toBe(true);
    const put = fetchMock.mock.calls.find(([u, i]) => u === '/api/anime/sync' && i?.method === 'PUT');
    expect(JSON.parse(put[1].body)).toEqual({ anilist: { enabled: true } });
  });

  it('a refused switch shows the server message and stays off; visitors never ask for the sync state', async () => {
    const toasts = recordToasts();
    try {
      withSync({
        'GET /api/anime/sync': () => fakeResponse(200, sync()),
        'PUT /api/anime/sync': () => fakeResponse(400, { error: 'AniList lehnt den Token ab – bitte im Konto neu eintragen', code: 'TOKEN_REJECTED' })
      });
      const card = await openKeys({ id: 2, role: 'editor' });
      const box = await within(card).findByLabelText('AniList-Liste abgleichen');
      fireEvent.click(box);
      await waitFor(() => expect(toasts.messages('error')).toEqual(['AniList lehnt den Token ab – bitte im Konto neu eintragen']));
      expect(box.checked).toBe(false);
    } finally {
      toasts.stop();
    }
    const fetchMock = withSync({ 'GET /api/anime/sync': () => fakeResponse(200, sync()) });
    document.body.innerHTML = '';
    await openKeys({ id: 3, role: 'visitor' });
    expect(fetchMock.mock.calls.some(([u]) => u === '/api/anime/sync')).toBe(false);
    expect(screen.queryByLabelText('AniList-Liste abgleichen')).toBeNull();
  });

  it('"Jetzt abgleichen" runs the sync, shows when it ran and tells the anime tab', async () => {
    const events = [];
    const onSync = (e) => events.push(e.detail);
    window.addEventListener(ANIME_SYNC_EVENT, onSync);
    try {
      const now = Date.now();
      const fetchMock = withSync({
        'GET /api/anime/sync': () => fakeResponse(200, sync({ enabled: true, last_synced_at: now - 3 * 3600000, last_report: { pulled: 0, pushed: 0, not_in_list: 0 } })),
        'POST /api/anime/sync/run': () => fakeResponse(200, { anilist: { ran: true, pulled: 2, pushed: 1, not_in_list: 3, changed: true, last_synced_at: now, last_error: null } })
      });
      const card = await openKeys({ id: 2, role: 'editor' });
      expect(await within(card).findByText(/^zuletzt abgeglichen vor 3 Std/)).toBeTruthy();
      fireEvent.click(within(card).getByRole('button', { name: /Jetzt abgleichen/ }));
      expect(await within(card).findByText('zuletzt abgeglichen gerade eben · 3 Einträge von AniList nicht in der Liste')).toBeTruthy();
      const run = fetchMock.mock.calls.find(([u]) => u === '/api/anime/sync/run');
      expect(JSON.parse(run[1].body)).toEqual({});
      expect(events).toEqual([expect.objectContaining({ ran: true, changed: true })]);
    } finally {
      window.removeEventListener(ANIME_SYNC_EVENT, onSync);
    }
  });

  it('switching the sync off, or removing the AniList key, tells the anime tab the new state', async () => {
    const events = [];
    const onSync = (e) => events.push(e.detail);
    window.addEventListener(ANIME_SYNC_EVENT, onSync);
    try {
      let current = sync({ enabled: true, external_user_id: 77, last_error: 'AniList lehnt den Token ab – bitte im Konto neu eintragen' });
      let configured = true;
      serve((url, init) => {
        const key = `${init.method || 'GET'} ${url}`;
        if (key === 'GET /api/auth/api-keys') return fakeResponse(200, [state('anilist', { configured, label: configured ? 'kim-al' : null }), state('mal')]);
        if (key === 'GET /api/anime/sync') return fakeResponse(200, current);
        if (key === 'PUT /api/anime/sync') {
          current = sync({ enabled: JSON.parse(init.body).anilist.enabled, external_user_id: 77 });
          return fakeResponse(200, current);
        }
        if (key === 'DELETE /api/auth/api-keys/anilist') {
          configured = false;
          current = sync({ enabled: false });
          return fakeResponse(200, { success: true, removed: true });
        }
        return undefined;
      });
      const card = await openKeys({ id: 2, role: 'editor' });
      const box = await within(card).findByLabelText('AniList-Liste abgleichen');
      fireEvent.click(box);
      await waitFor(() => expect(events).toEqual([{ ran: false, changed: false, enabled: false, last_synced_at: null, last_error: null }]));
      fireEvent.click(box);
      await waitFor(() => expect(events.at(-1)).toMatchObject({ enabled: true }));
      fireEvent.click(within(card).getByRole('button', { name: 'Entfernen' }));
      await waitFor(() => expect(events).toHaveLength(3));
      expect(events.at(-1)).toMatchObject({ enabled: false, last_error: null });
    } finally {
      window.removeEventListener(ANIME_SYNC_EVENT, onSync);
    }
  });

  it('a sync that AniList switched off keeps its reason visible next to the switch', async () => {
    withSync({ 'GET /api/anime/sync': () => fakeResponse(200, sync({ enabled: false, last_error: 'AniList lehnt den Token ab – bitte im Konto neu eintragen' })) });
    const card = await openKeys({ id: 2, role: 'editor' });
    const line = await within(card).findByText('AniList lehnt den Token ab – bitte im Konto neu eintragen');
    expect(line.className).toContain('text-rose-300');
    expect(within(card).queryByRole('button', { name: /Jetzt abgleichen/ })).toBeNull();
  });

  it('the state line shows a paused sync in its own words', () => {
    expect(listSyncText({ last_error: 'AniList lehnt den Token ab', last_synced_at: 1 })).toBe('AniList lehnt den Token ab');
    expect(listSyncText({ last_synced_at: null })).toBe('noch nicht abgeglichen');
    expect(listSyncText({ last_synced_at: 1_000_000 - 5 * 60000, last_report: { not_in_list: 1 } }, 1_000_000)).toMatch(/^zuletzt abgeglichen vor 5 Min.* · 1 Eintrag von AniList nicht in der Liste$/);
  });
});

describe('AccountModal: tabs', () => {
  it('follows the ARIA tabs pattern: panel, roving tabIndex, arrow keys, Home and End', async () => {
    serve();
    render(<AccountModal isOpen onClose={vi.fn()} user={{ id: 2, role: 'editor' }} />);
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent.trim())).toEqual(['Allgemein', 'Privatsphäre', 'Dienste', 'Konto']);
    const general = screen.getByRole('tab', { name: 'Allgemein' });
    const privacy = screen.getByRole('tab', { name: 'Privatsphäre' });
    const services = screen.getByRole('tab', { name: 'Dienste' });
    const account = screen.getByRole('tab', { name: 'Konto' });
    const panel = screen.getByRole('tabpanel');
    expect(general.getAttribute('aria-controls')).toBe(panel.id);
    expect(services.getAttribute('aria-controls')).toBe(panel.id);
    expect(panel.getAttribute('aria-labelledby')).toBe(general.id);
    expect([general.tabIndex, privacy.tabIndex]).toEqual([0, -1]);
    expect(screen.getByRole('combobox', { name: 'Sprache der App' })).toBeTruthy();

    fireEvent.keyDown(general, { key: 'ArrowRight' });
    expect(privacy.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(privacy);
    expect([general.tabIndex, privacy.tabIndex]).toEqual([-1, 0]);
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(privacy.id);
    expect(screen.getByLabelText('Sichtbarkeit deiner Anime-Bewertungen')).toBeTruthy();

    fireEvent.keyDown(privacy, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(services);
    expect(await screen.findByRole('heading', { name: 'AniList' })).toBeTruthy();
    fireEvent.keyDown(services, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(account);
    expect(screen.getByLabelText('Aktuelles Passwort')).toBeTruthy();
    fireEvent.keyDown(account, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(general);
    fireEvent.keyDown(general, { key: 'End' });
    expect(document.activeElement).toBe(account);
    fireEvent.keyDown(account, { key: 'Home' });
    expect(document.activeElement).toBe(general);
    fireEvent.keyDown(general, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(account);
    fireEvent.keyDown(account, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(services);
    fireEvent.keyDown(services, { key: 'Enter' });
    expect(services.getAttribute('aria-selected')).toBe('true');
  });

  it('stands at the top with a head that stays put; another tab starts at its beginning, the head casts a shadow once scrolled', () => {
    serve();
    render(<AccountModal isOpen onClose={vi.fn()} user={{ id: 2, role: 'editor' }} />);
    const overlay = screen.getByRole('dialog', { name: 'Einstellungen' });
    const head = screen.getByTestId('settings-head');
    // not centred: the box starts at the top on every tab, title and tabs inside the sticky head
    expect(overlay.firstElementChild.className).toMatch(/(^|\s)mt-0(\s|$)/);
    expect(head.className).toContain('dialog-sticky-head');
    expect(within(head).getByRole('heading', { name: 'Einstellungen' })).toBeTruthy();
    expect(within(head).getByRole('tablist')).toBeTruthy();
    expect(head.className).not.toContain('shadow-');

    overlay.scrollTop = 400;
    fireEvent.scroll(overlay);
    expect(head.className).toContain('shadow-');
    fireEvent.click(screen.getByRole('tab', { name: 'Konto' }));
    expect(overlay.scrollTop).toBe(0);
    fireEvent.scroll(overlay);
    expect(head.className).not.toContain('shadow-');
  });
});

describe('AccountModal without a server (local mode)', () => {
  it('has no account tab, opens on the first tab even when asked for the account; no calendar addresses, no overview', async () => {
    mode.local = true;
    serve();
    render(<AccountModal isOpen onClose={vi.fn()} user={{ id: 1, role: 'admin' }} initialTab="account" />);
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent.trim())).toEqual(['Allgemein', 'Privatsphäre', 'Dienste']);
    expect(screen.getByRole('tab', { name: 'Allgemein' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.queryByLabelText('Aktuelles Passwort')).toBeNull();
    expect(screen.getByRole('dialog').getAttribute('aria-label')).toBe('Einstellungen');
    fireEvent.click(screen.getByRole('tab', { name: 'Privatsphäre' }));
    expect(screen.queryByRole('heading', { name: 'Wer sieht was' })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Dienste' }));
    expect(await screen.findByRole('heading', { name: 'AniList' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Kalender-Abo' })).toBeNull();
    // no System dialog without a server: the instance keys stay here as rows
    const instance = await screen.findByTestId('instance-keys');
    expect(screen.getByRole('heading', { name: 'Für alle (Instanz)' })).toBeTruthy();
    const books = await expandKey('Google Books', instance);
    expect(within(books).getByRole('button', { name: 'Prüfen & speichern' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'System öffnen' })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Allgemein' }));
    expect(screen.getAllByText('Dieses Gerät').length).toBeGreaterThan(0);
    expect(screen.queryByText('Dein Konto')).toBeNull();
  });

  it('with a server the dialog opens on "Allgemein" and the password sits on "Konto"', () => {
    serve();
    render(<AccountModal isOpen onClose={vi.fn()} user={{ id: 1, username: 'kim', role: 'editor' }} />);
    expect(screen.getByRole('tab', { name: 'Allgemein' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.queryByLabelText('Aktuelles Passwort')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Konto' }));
    expect(screen.getByLabelText('Aktuelles Passwort')).toBeTruthy();
    expect(document.getElementById('settings-signed-in').textContent).toBe('Angemeldet als: kimEditor');
  });
});

describe('ApiKeyCard guide links', () => {
  it('open through openExternal (the shells use the system browser); modified clicks stay with the browser', async () => {
    serve();
    const opened = [];
    setOpenExternal((url) => opened.push(url));
    try {
      const card = await openKeys({ id: 2, role: 'editor' });
      fireEvent.click(within(card).getByRole('button', { name: /Schritt-für-Schritt-Anleitung/ }));
      const guide = within(card).getByRole('link', { name: /anilist\.co\/settings\/developer/ });
      expect(fireEvent.click(guide)).toBe(false);
      expect(opened).toEqual([guide.href]);
      fireEvent.change(within(card).getByLabelText('Client-ID'), { target: { value: '4242' } });
      fireEvent.click(within(card).getByTestId('authorize-link'));
      expect(opened[1]).toBe('https://anilist.co/api/v2/oauth/authorize?client_id=4242&response_type=token');
      expect(fireEvent.click(guide, { ctrlKey: true })).toBe(true);
      expect(opened).toHaveLength(2);
    } finally {
      setOpenExternal((url) => { globalThis.window?.open?.(url, '_blank', 'noopener,noreferrer'); });
    }
  });
});
